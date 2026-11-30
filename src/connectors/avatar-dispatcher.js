/**
 * Avatar Auto-Reply Dispatcher: per-chat debounce batching, singleflight dispatch,
 * and Worker DSH Session lifecycle (via shared `worker-session.js`).
 *
 * Outbound delivery is strictly tool-driven (zero magic keywords, zero UAT fake streaming):
 * - The Avatar Worker explicitly calls `feishu_im(action="send", identity="user", ...)`
 *   when it decides to reply (defaults to Card 2.0), or simply finishes without calling the
 *   tool to stay silent.
 * - `feishu_im` reports self-sent user messages back through `beginSelfSend` /
 *   `recordSelfMessage` / `releaseSelfSend` so `UserAvatarPoller` never mistakes
 *   the Avatar's own replies for manual Owner takeover.
 */
import { createHash } from 'node:crypto';
import {
  fetchMessageImagePart,
  fetchQuotedMessageSummary,
  formatQuotedMessage,
  renderFeishuSystemContext,
} from '../core/message-codec.js';
import { AVATAR_MAX_BATCH_SIZE, AVATAR_MAX_RECENT_IDS } from './avatar-store.js';
import {
  applyLiveWorkerConfig,
  provisionWorkerSession,
  resolveEffectiveWorker,
} from './worker-session.js';

const MAX_BATCH_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGES_PER_BATCH = 6;
const MAX_QUOTES_PER_BATCH = 5;

function formatClock(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  const now = new Date();
  const hhmmss = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  return d.toDateString() === now.toDateString()
    ? hhmmss
    : `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hhmmss}`;
}

function stripAttachedImagePlaceholders(rawText, attachedKeys, allKeys = []) {
  let out = String(rawText ?? '');
  if (!attachedKeys?.size) return out.trim();
  for (const key of attachedKeys) {
    out = out
      .replaceAll(`[图片 image_key=${key}]`, '')
      .replaceAll(`[图片:${key}]`, '');
  }
  if (allKeys.length > 0 && allKeys.every((k) => attachedKeys.has(k))) {
    out = out.replace(/\[图片\]/g, '');
  }
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

export function renderAvatarBatchText(messages, imageNotes = new Map(), quotedMap = new Map(), attachedKeysByMsg = new Map()) {
  return messages.map((m) => {
    const who = m.senderName || m.senderId || '未知';
    const ts = formatClock(m.createTimeMs);
    const notes = imageNotes.get(m.messageId) ?? [];
    const attached = attachedKeysByMsg.get(m.messageId);
    const quote = m.parentId ? quotedMap.get(m.parentId) : null;
    const formattedQuote = formatQuotedMessage(quote);
    const header = `[${ts ? `${ts} ` : ''}${who} · ${m.messageId}]`;
    const cleanedText = stripAttachedImagePlaceholders(m.text, attached, m.imageKeys ?? []);
    const mainText = cleanedText || (attached?.size || notes.length ? '' : `[${m.msgType}]`);
    const body = [
      formattedQuote,
      mainText,
      ...notes,
    ].filter(Boolean).join('\n');
    return body ? `${header}\n${body}` : header;
  }).join('\n\n');
}

export class AvatarDispatcher {
  #core;
  #store;
  #harness;
  #logger;
  #now;
  #setTimeout;
  #clearTimeout;
  #timers = new Map();        // chatId -> debounce timer
  #scheduledAt = new Map();   // chatId -> epoch ms
  #inflight = new Map();      // chatId -> dispatch Promise
  #sendingChats = new Map();  // chatId -> in-flight avatar user-send count
  #recentSelfIds = new Map(); // chatId -> Set<messageId>
  #lastErrors = new Map();    // chatId -> latest dispatch error string
  #userNameCache = new Map(); // openId -> { name, expiresAt }
  #paused = false;
  #disposed = false;

  constructor({
    core,
    store,
    harness,
    logger = console,
    now = () => Date.now(),
    setTimeout: setTimeoutImpl = setTimeout,
    clearTimeout: clearTimeoutImpl = clearTimeout,
  }) {
    this.#core = core;
    this.#store = store;
    this.#harness = harness;
    this.#logger = logger;
    this.#now = now;
    this.#setTimeout = setTimeoutImpl;
    this.#clearTimeout = clearTimeoutImpl;
  }

  status(chatId) {
    return {
      dispatching: this.#inflight.has(chatId),
      scheduledAt: this.#scheduledAt.get(chatId) ?? null,
      lastError: this.#lastErrors.get(chatId) ?? null,
    };
  }

  getLastError(chatId) {
    return this.#lastErrors.get(chatId) ?? null;
  }

  clearError(chatId) {
    this.#lastErrors.delete(chatId);
  }

  /** Whether `sessionId` belongs to a managed Avatar Worker session. */
  isAvatarSession(sessionId) {
    return Boolean(this.#store.findChatBySession(sessionId));
  }

  chatIdForSession(sessionId) {
    return this.#store.findChatBySession(sessionId)?.chatId ?? '';
  }

  /** Mark an in-flight Avatar `feishu_im(send, identity="user")` call to prevent poll race. */
  beginSelfSend(chatId) {
    if (!chatId) return;
    this.#sendingChats.set(chatId, (this.#sendingChats.get(chatId) ?? 0) + 1);
  }

  releaseSelfSend(chatId) {
    if (!chatId) return;
    const left = (this.#sendingChats.get(chatId) ?? 1) - 1;
    if (left <= 0) this.#sendingChats.delete(chatId);
    else this.#sendingChats.set(chatId, left);
  }

  /** Record a `message_id` sent by an Avatar Worker so poller never treats it as manual owner takeover. */
  async recordSelfMessage(chatId, messageId) {
    if (!chatId || !messageId) return;
    let mem = this.#recentSelfIds.get(chatId);
    if (!mem) {
      mem = new Set();
      this.#recentSelfIds.set(chatId, mem);
    }
    mem.add(messageId);
    if (mem.size > AVATAR_MAX_RECENT_IDS) {
      mem.delete(mem.values().next().value);
    }
    if (this.#store.state.chats[chatId]) {
      await this.#store.updateChatState(chatId, (cur) => {
        const nextIds = cur.recentIds.includes(messageId)
          ? cur.recentIds
          : [...cur.recentIds, messageId].slice(-AVATAR_MAX_RECENT_IDS);
        return { recentIds: nextIds };
      }).catch(() => undefined);
    }
  }

  isSendingTo(chatId) {
    return (this.#sendingChats.get(chatId) ?? 0) > 0;
  }

  isSelfMessage(chatId, messageId) {
    return Boolean(chatId && messageId && this.#recentSelfIds.get(chatId)?.has(messageId));
  }

  pause() {
    this.#paused = true;
    for (const timer of this.#timers.values()) this.#clearTimeout(timer);
    this.#timers.clear();
    this.#scheduledAt.clear();
  }

  resume() {
    this.#paused = false;
    for (const entry of Object.values(this.#store.state.chats)) {
      if (entry.pending.length > 0 && this.#store.isChatMonitored(entry.chatId)) {
        this.schedule(entry.chatId);
      }
    }
  }

  /** Cancel any pending debounce timer for `chatId` without interrupting an already running turn. */
  cancel(chatId) {
    const timer = this.#timers.get(chatId);
    if (timer) {
      this.#clearTimeout(timer);
      this.#timers.delete(chatId);
    }
    this.#scheduledAt.delete(chatId);
  }

  schedule(chatId) {
    if (this.#disposed || this.#paused) return;
    if (!this.#store.isChatMonitored(chatId)) {
      this.cancel(chatId);
      return;
    }
    const entry = this.#store.state.chats[chatId];
    if (!entry || entry.pending.length === 0) {
      this.cancel(chatId);
      return;
    }

    const { debounceMs, maxWaitMs } = this.#store.config;
    const now = this.#now();
    const firstAt = entry.firstPendingAt ?? now;
    const remainingMax = Math.max(0, (firstAt + maxWaitMs) - now);
    const delay = entry.pending.length >= AVATAR_MAX_BATCH_SIZE
      ? 0
      : Math.min(debounceMs, remainingMax);

    this.cancel(chatId);
    if (delay <= 0) {
      void this.flush(chatId);
      return;
    }
    this.#scheduledAt.set(chatId, now + delay);
    const timer = this.#setTimeout(() => {
      this.#timers.delete(chatId);
      this.#scheduledAt.delete(chatId);
      void this.flush(chatId);
    }, delay);
    timer?.unref?.();
    this.#timers.set(chatId, timer);
  }

  async flush(chatId, { force = false } = {}) {
    if (this.#disposed) return { dispatched: 0 };
    this.cancel(chatId);
    if (!force && !this.#store.isChatMonitored(chatId)) {
      return { dispatched: 0, skipped: 'not_monitored' };
    }
    const existing = this.#inflight.get(chatId);
    if (existing) return existing;

    const run = this.#dispatchOnce(chatId).finally(() => {
      if (this.#inflight.get(chatId) === run) this.#inflight.delete(chatId);
    });
    this.#inflight.set(chatId, run);
    return run;
  }

  #resolveEffectiveWorker(chatId) {
    const cfg = this.#store.config;
    const app = this.#core.configStore.app;
    return resolveEffectiveWorker(cfg.chatWorkers?.[chatId], cfg.worker, app);
  }

  async applyLiveWorkerConfig(chatId) {
    const st = this.#store.state.chats[chatId];
    if (!st?.sessionId) return;
    await applyLiveWorkerConfig({
      harness: this.#harness,
      sessionId: st.sessionId,
      worker: this.#resolveEffectiveWorker(chatId),
    });
  }

  async #ensureWorkerSession(entry) {
    if (entry.sessionId && !this.#harness.isSessionArchived(entry.sessionId)) {
      return entry.sessionId;
    }
    const label = entry.title || entry.chatId.slice(-6);
    const sessionId = await provisionWorkerSession({
      harness: this.#harness,
      dshHome: this.#core.paths?.home,
      worker: this.#resolveEffectiveWorker(entry.chatId),
      title: label,
    });
    await this.#store.updateChatState(entry.chatId, () => ({ sessionId }));
    return sessionId;
  }

  async #resolveQuotedSenderName(senderId, senderType, batch) {
    if (!senderId) return '';
    const app = this.#core.configStore?.app;
    if (senderType === 'app' || (app?.botOpenId && senderId === app.botOpenId)) {
      return app?.botName || '机器人';
    }
    const ownerInfo = this.#core.userAuth?.status?.()?.user;
    const ownerOpenId = this.#store.state.ownerOpenId || ownerInfo?.openId || '';
    if (ownerOpenId && senderId === ownerOpenId) {
      return ownerInfo?.name || '我';
    }
    const fromBatch = batch.find((m) => m.senderId === senderId && m.senderName)?.senderName;
    if (fromBatch) return fromBatch;
    const cached = this.#userNameCache.get(senderId);
    if (cached && this.#now() < cached.expiresAt) return cached.name;
    let name = '';
    try {
      const res = await this.#core.client.request({
        method: 'GET',
        path: `/open-apis/contact/v3/users/${encodeURIComponent(senderId)}`,
        params: { user_id_type: 'open_id' },
        identity: 'user',
      });
      name = String(res?.data?.user?.name ?? res?.data?.user?.en_name ?? '').trim();
    } catch {}
    this.#userNameCache.set(senderId, { name, expiresAt: this.#now() + (name ? 10 * 60_000 : 60_000) });
    return name;
  }

  async #loadBatchQuotes(messages) {
    const quotedMap = new Map();
    const ids = [...new Set(messages.map((m) => m.parentId).filter(Boolean))].slice(0, MAX_QUOTES_PER_BATCH);
    if (!ids.length) return quotedMap;
    await Promise.all(ids.map(async (id) => {
      const quote = await fetchQuotedMessageSummary(this.#core.client, id, {
        identity: 'user',
        resolveSenderName: (sid, stype) => this.#resolveQuotedSenderName(sid, stype, messages),
      });
      if (quote) quotedMap.set(id, quote);
    }));
    return quotedMap;
  }

  async #loadBatchImages(messages) {
    const imageParts = [];
    const imageNotes = new Map();
    const attachedKeysByMsg = new Map();
    let count = 0;

    for (const msg of messages) {
      const keys = msg.imageKeys ?? [];
      if (!keys.length) continue;
      const notes = [];
      const attached = new Set();
      for (const key of keys) {
        if (count >= MAX_IMAGES_PER_BATCH) {
          notes.push(`[图片 image_key=${key} 未附带：超过单批图片上限]`);
          continue;
        }
        const img = await fetchMessageImagePart(this.#core.client, {
          messageId: msg.messageId,
          imageKey: key,
          identity: 'user',
          harness: this.#harness,
          maxBytes: MAX_BATCH_IMAGE_BYTES,
          namePrefix: 'feishu-avatar',
        });
        if (!img) {
          notes.push(`[图片 image_key=${key} 未附带：拉取失败或格式不支持]`);
          continue;
        }
        count += 1;
        attached.add(key);
        imageParts.push(img);
      }
      if (attached.size) attachedKeysByMsg.set(msg.messageId, attached);
      if (notes.length) imageNotes.set(msg.messageId, notes);
    }
    return { imageParts, imageNotes, attachedKeysByMsg };
  }

  async #dispatchOnce(chatId) {
    const entry = this.#store.state.chats[chatId];
    if (!entry || entry.pending.length === 0) return { dispatched: 0 };

    const batch = entry.pending.slice(0, AVATAR_MAX_BATCH_SIZE);
    const batchIds = batch.map((m) => m.messageId);
    const batchIdSet = new Set(batchIds);

    try {
      const sessionId = await this.#ensureWorkerSession(entry);
      const [{ imageParts, imageNotes, attachedKeysByMsg }, quotedMap] = await Promise.all([
        this.#loadBatchImages(batch),
        this.#loadBatchQuotes(batch),
      ]);
      const text = renderAvatarBatchText(batch, imageNotes, quotedMap, attachedKeysByMsg);
      const parts = [{ type: 'text', text }, ...imageParts];
      const digest = createHash('sha256').update(`${chatId}:${batchIds.join(',')}`).digest('hex').slice(0, 16);
      const requestId = `feishu-avatar-${digest}`;

      await this.#harness.prompt(sessionId, parts, { mode: 'queue', requestId });

      // Remove only the dispatched IDs; preserve any messages that arrived concurrently.
      const now = this.#now();
      this.#lastErrors.delete(chatId);
      await this.#store.updateChatState(chatId, (cur) => {
        const remaining = cur.pending.filter((m) => !batchIdSet.has(m.messageId));
        return {
          pending: remaining,
          firstPendingAt: remaining.length > 0 ? (cur.firstPendingAt ?? now) : null,
          lastDispatchAt: now,
        };
      });

      const after = this.#store.state.chats[chatId];
      if (after?.pending.length > 0 && !this.#paused && this.#store.isChatMonitored(chatId)) {
        this.schedule(chatId);
      }
      return { dispatched: batch.length, sessionId, requestId };
    } catch (err) {
      const msg = err?.message || String(err);
      this.#lastErrors.set(chatId, msg);
      this.#logger.warn?.(`[feishu-im] avatar dispatch failed (${chatId}):`, msg);
      return { dispatched: 0, error: msg };
    }
  }

  /** Clean Markdown session context strictly scoped to Avatar Worker Sessions. */
  contextForSession(sessionId) {
    const entry = this.#store.findChatBySession(sessionId);
    if (!entry) return '';
    const app = this.#core.configStore.app;
    const ownerOpenId = this.#store.state.ownerOpenId || this.#core.userAuth?.status()?.user?.openId || '';
    const uniqueSkills = [...new Set([
      ...(app?.boundSkills?.avatarDefault ?? app?.boundSkills?.default ?? []),
      ...(app?.boundSkills?.chats?.[entry.chatId] ?? []),
    ])];

    const channelKind = entry.chatType === 'group' ? 'Group' : 'P2P';
    const title = typeof entry.title === 'string' && entry.title.trim() ? entry.title.trim() : '';
    const channelLabel = title
      ? `${channelKind} · ${title} (${entry.chatId})`
      : `${channelKind} (${entry.chatId})`;

    return renderFeishuSystemContext({
      mode: 'avatar',
      session: [
        ['chat', channelLabel],
        ['owner', ownerOpenId],
      ],
      delivery: `Plain text stays internal; call \`feishu_im(action="send", identity="user", chatId="${entry.chatId}", content=...)\` to send one final Card 2.0 reply, or finish without calling it to stay silent (use \`identity="bot"\` only to notify Owner).`,
      prioritySkills: uniqueSkills,
    });
  }

  dispose() {
    this.#disposed = true;
    this.pause();
    this.#sendingChats.clear();
    this.#recentSelfIds.clear();
    this.#lastErrors.clear();
  }
}
