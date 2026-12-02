/**
 * Avatar Auto-Reply Dispatcher: per-chat debounce batching, pre-flight freshness checks,
 * last-second owner-takeover send guard, exponential backoff retries, deleted-session recovery,
 * and Worker DSH Session lifecycle (via shared `worker-session.js`).
 *
 * Outbound delivery is strictly tool-driven (zero magic keywords, zero UAT fake streaming):
 * - The Avatar Worker explicitly calls `feishu_im(action="send", identity="user", ...)`
 *   when it decides to reply (defaults to Card 2.0), or simply finishes without calling the
 *   tool to stay silent.
 * - Before sending an automatic reply, `feishu_im` calls `checkSendAllowed(chatId)` to verify the Owner
 *   has not taken over the conversation while the Worker was thinking; if Owner replied,
 *   the send is blocked immediately.
 */
import { createHash } from 'node:crypto';
import {
  fetchMessageImagePart,
  fetchQuotedMessageSummary,
  formatQuotedMessage,
  renderFeishuSystemContext,
} from '../core/message-codec.js';
import { AVATAR_MAX_BATCH_SIZE, AVATAR_MAX_RECENT_IDS } from './avatar-store.js';
import { isSessionNotFoundError } from './harness.js';
import {
  applyLiveWorkerConfig,
  provisionWorkerSession,
  resolveEffectiveWorker,
} from './worker-session.js';

const MAX_BATCH_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGES_PER_BATCH = 6;
const MAX_QUOTES_PER_BATCH = 5;
const RETRY_BACKOFF_MS = [5_000, 15_000, 45_000, 120_000, 300_000];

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
  #preflightHook = null;            // (chatId) => Promise<{ ownerSpoke, addedCount, takeoverUntil }>
  #timers = new Map();              // chatId -> debounce / retry timer
  #scheduledAt = new Map();         // chatId -> epoch ms
  #inflight = new Map();            // chatId -> dispatch Promise
  #sendingChats = new Map();        // chatId -> in-flight avatar user-send count
  #recentSelfIds = new Map();       // chatId -> Set<messageId>
  #manualTurns = new WeakSet();     // DSH sessions running a direct Owner prompt
  #ambiguousSelfSends = new Map();  // chatId -> Array<{ startedAt, expiresAt, snippet }>
  #lastErrors = new Map();          // chatId -> latest dispatch error string
  #retryAttempts = new Map();       // chatId -> consecutive failure count
  #ownerSpokeWatermark = new Map(); // chatId -> Feishu server ownerSpokeAt snapshot at latest dispatch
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

  /** Register poller pre-flight hook used before dispatch and right before outbound send. */
  setPreflightHook(fn) {
    this.#preflightHook = typeof fn === 'function' ? fn : null;
  }

  status(chatId) {
    return {
      dispatching: this.#inflight.has(chatId),
      scheduledAt: this.#scheduledAt.get(chatId) ?? null,
      lastError: this.#lastErrors.get(chatId) ?? null,
      retryCount: this.#retryAttempts.get(chatId) ?? 0,
    };
  }

  isScheduledOrActive(chatId) {
    return this.#timers.has(chatId) || this.#inflight.has(chatId);
  }

  hasExhaustedRetries(chatId) {
    return (this.#retryAttempts.get(chatId) ?? 0) > RETRY_BACKOFF_MS.length;
  }

  /** Whether `sessionId` belongs to a managed Avatar Worker session. */
  isAvatarSession(sessionId) {
    return Boolean(this.#store.findChatBySession(sessionId));
  }

  chatIdForSession(sessionId) {
    return this.#store.findChatBySession(sessionId)?.chatId ?? '';
  }

  /** Track input as DSH admits it to the model, after it leaves the queue. */
  dispatchSessionEvent(session, event) {
    if (!session || !event) return;
    if (event.type === 'turn/start' || event.type === 'turn/end') {
      this.#manualTurns.delete(session);
      return;
    }
    if (event.type !== 'user/message' || event.surfaceOp !== 'append' || !this.isAvatarSession(session.id)) return;
    const source = event.data?.source;
    if (source?.kind !== 'user' && source?.kind !== 'retry') return;

    // DSH omits the Owner principal. Our own Bot and Avatar prompts use Feishu request IDs.
    if (source.kind === 'user'
      && typeof source.rpcId === 'string' && source.rpcId && !source.rpcId.startsWith('feishu-')
      && (source.principal == null || source.principal.kind === 'owner')) {
      this.#manualTurns.add(session);
    } else {
      this.#manualTurns.delete(session);
    }
  }

  isManualTurn(session) {
    return this.#manualTurns.has(session);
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

  /**
   * Automatic reply guard called by `feishu_im(action="send", identity="user")` before
   * dispatching to Feishu. Refreshes the chat once to detect manual Owner takeover that occurred
   * while the Avatar Worker was thinking, and blocks the send if the Owner already replied.
   */
  async checkSendAllowed(chatId) {
    if (!chatId || this.#disposed) return { allowed: true };
    if (this.#preflightHook) {
      await this.#preflightHook(chatId).catch(() => undefined);
    }
    const st = this.#store.state.chats[chatId];
    // Never leave newly discovered messages discovered during preflight unscheduled.
    if (
      (st?.pending?.length ?? 0) > 0
      && !this.isScheduledOrActive(chatId)
      && !this.hasExhaustedRetries(chatId)
      && this.#store.isChatMonitored(chatId)
    ) {
      this.schedule(chatId);
    }
    const now = this.#now();
    const takeoverUntil = st?.ownerTakeoverUntil ?? 0;
    if (takeoverUntil > now) {
      return { allowed: false, reason: 'owner_takeover', ownerTakeoverUntil: takeoverUntil };
    }
    if (this.#ownerSpokeWatermark.has(chatId)) {
      const watermark = this.#ownerSpokeWatermark.get(chatId) ?? 0;
      if (st?.ownerSpokeAt && st.ownerSpokeAt > watermark) {
        return { allowed: false, reason: 'owner_takeover', ownerTakeoverUntil: takeoverUntil || null };
      }
    }
    return { allowed: true };
  }

  /** Clear turn dispatch watermark when the user manually resumes a chat from takeover cooldown. */
  clearTurnWatermark(chatId) {
    if (!chatId) return;
    this.#ownerSpokeWatermark.delete(chatId);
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

  /**
   * Record a short-lived fingerprint when an Avatar user-send fails with a transport/timeout
   * error (where Feishu may still have delivered the message without returning `message_id`).
   */
  recordAmbiguousSelfSend(chatId, { elapsedMs = 0, text = '' } = {}) {
    if (!chatId) return;
    const now = this.#now();
    const safeElapsed = Number.isFinite(Number(elapsedMs)) && Number(elapsedMs) > 0 ? Number(elapsedMs) : 0;
    const snippet = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 64);
    const list = (this.#ambiguousSelfSends.get(chatId) ?? []).filter((e) => e.expiresAt > now);
    list.push({
      startedAt: Math.max(0, now - safeElapsed - 2_000),
      expiresAt: now + 60_000,
      snippet,
    });
    this.#ambiguousSelfSends.set(chatId, list.slice(-5));
  }

  /** Match and consume a prior ambiguous self-send so poller doesn't misclassify it as Owner takeover. */
  consumeAmbiguousSelfSend(chatId, { createTimeMs = 0, text = '' } = {}) {
    if (!chatId) return false;
    const list = this.#ambiguousSelfSends.get(chatId);
    if (!list?.length) return false;
    const now = this.#now();
    const active = list.filter((e) => e.expiresAt > now);
    const norm = String(text ?? '').replace(/\s+/g, ' ').trim();
    const idx = active.findIndex((e) => {
      if (createTimeMs && (createTimeMs < e.startedAt || createTimeMs > e.expiresAt)) return false;
      if (!e.snippet) return true;
      if (!norm) return false;
      return norm.includes(e.snippet) || e.snippet.includes(norm.slice(0, 64));
    });
    if (idx === -1) {
      if (active.length) this.#ambiguousSelfSends.set(chatId, active);
      else this.#ambiguousSelfSends.delete(chatId);
      return false;
    }
    active.splice(idx, 1);
    if (active.length) this.#ambiguousSelfSends.set(chatId, active);
    else this.#ambiguousSelfSends.delete(chatId);
    return true;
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

  /** Cancel any pending debounce/retry timer for `chatId` without interrupting an already running turn. */
  cancel(chatId) {
    const timer = this.#timers.get(chatId);
    if (timer) {
      this.#clearTimeout(timer);
      this.#timers.delete(chatId);
    }
    this.#scheduledAt.delete(chatId);
  }

  #scheduleWithDelay(chatId, delayMs) {
    this.cancel(chatId);
    if (this.#disposed || this.#paused) return;
    if (delayMs <= 0) {
      void this.flush(chatId);
      return;
    }
    this.#scheduledAt.set(chatId, this.#now() + delayMs);
    const timer = this.#setTimeout(() => {
      this.#timers.delete(chatId);
      this.#scheduledAt.delete(chatId);
      void this.flush(chatId);
    }, delayMs);
    timer?.unref?.();
    this.#timers.set(chatId, timer);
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
    const baseDelay = entry.pending.length >= AVATAR_MAX_BATCH_SIZE
      ? 0
      : Math.min(debounceMs, remainingMax);
    const takeoverRemaining = entry.ownerTakeoverUntil && entry.ownerTakeoverUntil > now
      ? (entry.ownerTakeoverUntil - now)
      : 0;
    const delay = Math.max(baseDelay, takeoverRemaining);

    this.#scheduleWithDelay(chatId, delay);
  }

  async flush(chatId, { force = false } = {}) {
    if (this.#disposed) return { dispatched: 0 };
    this.cancel(chatId);
    if (!force && !this.#store.isChatMonitored(chatId)) {
      return { dispatched: 0, skipped: 'not_monitored' };
    }
    const existing = this.#inflight.get(chatId);
    if (existing) return existing;

    const run = this.#dispatchOnce(chatId, { force }).finally(() => {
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

  async #ensureWorkerSession(entry, { forceNew = false } = {}) {
    if (!forceNew && entry.sessionId && !this.#harness.isSessionArchived(entry.sessionId)) {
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
    if (fromBatch) {
      this.#core.contactCache?.prime?.(senderId, fromBatch);
      return fromBatch;
    }
    if (this.#core.contactCache?.resolve) {
      return this.#core.contactCache.resolve(senderId, { identity: 'user' });
    }
    try {
      const res = await this.#core.client.request({
        method: 'GET',
        path: `/open-apis/contact/v3/users/${encodeURIComponent(senderId)}`,
        params: { user_id_type: 'open_id' },
        identity: 'user',
      });
      return String(res?.data?.user?.name ?? res?.data?.user?.en_name ?? '').trim();
    } catch {
      return '';
    }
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

  async #dispatchOnce(chatId, { force = false } = {}) {
    // 1. Pre-flight freshness check: catches Owner replies sent during the debounce blind window
    //    AND folds in any extra colleague messages sent before dispatch.
    if (!force && this.#preflightHook) {
      try {
        await this.#preflightHook(chatId);
      } catch (err) {
        this.#logger.warn?.(`[feishu-im] avatar preflight failed (${chatId}):`, err?.message || String(err));
      }
    }

    const entry = this.#store.state.chats[chatId];
    if (!entry || entry.pending.length === 0) return { dispatched: 0 };

    // During the Owner takeover hold window, keep post-owner messages buffered in `pending`
    // and defer dispatch until `ownerTakeoverUntil` expires (unless manually forced).
    const nowBefore = this.#now();
    if (!force && entry.ownerTakeoverUntil && entry.ownerTakeoverUntil > nowBefore) {
      this.schedule(chatId);
      return { dispatched: 0, deferredUntil: entry.ownerTakeoverUntil };
    }

    const batch = entry.pending.slice(0, AVATAR_MAX_BATCH_SIZE);
    const batchIds = batch.map((m) => m.messageId);
    const batchIdSet = new Set(batchIds);

    try {
      let sessionId = await this.#ensureWorkerSession(entry);
      const [{ imageParts, imageNotes, attachedKeysByMsg }, quotedMap] = await Promise.all([
        this.#loadBatchImages(batch),
        this.#loadBatchQuotes(batch),
      ]);

      // Re-check takeover right before prompting in case a poll landed while loading images/quotes.
      const latestBeforePrompt = this.#store.state.chats[chatId];
      if (!force && latestBeforePrompt?.ownerTakeoverUntil && latestBeforePrompt.ownerTakeoverUntil > this.#now()) {
        this.schedule(chatId);
        return { dispatched: 0, deferredUntil: latestBeforePrompt.ownerTakeoverUntil };
      }

      // Manual forced flush explicitly releases the active takeover hold window so the
      // Worker's outbound `feishu_im(send)` is not immediately blocked by the old cooldown.
      if (force && latestBeforePrompt?.ownerTakeoverUntil) {
        await this.#store.updateChatState(chatId, () => ({ ownerTakeoverUntil: null })).catch(() => undefined);
      }

      const text = renderAvatarBatchText(batch, imageNotes, quotedMap, attachedKeysByMsg);
      const parts = [{ type: 'text', text }, ...imageParts];
      const digest = createHash('sha256').update(`${chatId}:${batchIds.join(',')}`).digest('hex').slice(0, 16);
      const requestId = `feishu-avatar-${digest}`;

      // Record Feishu-server `ownerSpokeAt` watermark (avoids local vs Feishu clock skew).
      const ownerWatermark = this.#store.state.chats[chatId]?.ownerSpokeAt ?? 0;
      this.#ownerSpokeWatermark.set(chatId, ownerWatermark);

      try {
        await this.#harness.prompt(sessionId, parts, { mode: 'queue', requestId });
      } catch (promptErr) {
        if (!isSessionNotFoundError(promptErr)) throw promptErr;
        // Auto-recover when the bound DSH Session was deleted (not archived) by the user.
        this.#logger.warn?.(`[feishu-im] avatar session missing (${sessionId}), recreating for ${chatId}`);
        sessionId = await this.#ensureWorkerSession(entry, { forceNew: true });
        await this.#harness.prompt(sessionId, parts, { mode: 'queue', requestId });
      }

      // Remove only the dispatched IDs; preserve any messages that arrived concurrently.
      const now = this.#now();
      this.#lastErrors.delete(chatId);
      this.#retryAttempts.delete(chatId);
      await this.#store.updateChatState(chatId, (cur) => {
        const remaining = cur.pending.filter((m) => !batchIdSet.has(m.messageId));
        return {
          pending: remaining,
          firstPendingAt: remaining.length > 0 ? (cur.firstPendingAt ?? now) : null,
          lastDispatchAt: now,
          ...(cur.ownerTakeoverUntil && cur.ownerTakeoverUntil <= now ? { ownerTakeoverUntil: null } : {}),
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
      const attempt = (this.#retryAttempts.get(chatId) ?? 0) + 1;
      this.#retryAttempts.set(chatId, attempt);
      this.#logger.warn?.(`[feishu-im] avatar dispatch failed (${chatId}, attempt ${attempt}):`, msg);

      // Schedule bounded exponential backoff retry so transient errors never strand pending messages.
      if (
        !this.#disposed
        && !this.#paused
        && attempt <= RETRY_BACKOFF_MS.length
        && this.#store.isChatMonitored(chatId)
        && (this.#store.state.chats[chatId]?.pending?.length ?? 0) > 0
      ) {
        const delayMs = RETRY_BACKOFF_MS[attempt - 1];
        this.#scheduleWithDelay(chatId, delayMs);
      }
      return { dispatched: 0, error: msg, attempt };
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
    const kind = entry.chatType === 'group' ? 'Group' : 'P2P';
    const chatLabel = entry.title
      ? `${kind} · ${entry.title} (${entry.chatId})`
      : `${kind} (${entry.chatId})`;

    return renderFeishuSystemContext({
      mode: 'avatar',
      session: [
        ['chat', chatLabel],
        ['owner', ownerOpenId],
      ],
      delivery: `To reply, call \`feishu_im(action="send", identity="user", chatId="${entry.chatId}", ...)\` once. Use \`content\` for a brief reply or \`card\` for a custom Card 2.0 layout. To stay silent, finish without sending.`,
      prioritySkills: uniqueSkills,
    });
  }

  dispose() {
    this.#disposed = true;
    this.pause();
    this.#inflight.clear();
    this.#sendingChats.clear();
    this.#recentSelfIds.clear();
    this.#ambiguousSelfSends.clear();
    this.#lastErrors.clear();
    this.#retryAttempts.clear();
    this.#ownerSpokeWatermark.clear();
    this.#preflightHook = null;
  }
}
