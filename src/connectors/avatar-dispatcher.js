/**
 * Avatar Auto-Reply Dispatcher: per-chat debounce batching, singleflight delivery,
 * Worker DSH Session lifecycle, and minimal per-session source context.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AVATAR_MAX_BATCH_SIZE, AVATAR_MAX_RECENT_IDS } from './avatar-store.js';
import { sanitizeCardMarkdown, sniffImageMediaType } from '../tools/im.js';

const MAX_BATCH_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGES_PER_BATCH = 6;
const STREAM_THROTTLE_MS = 450;
const MAX_POST_EDITS = 18;
export const NO_REPLY_TOKEN = '[NO_REPLY]';

function buildAvatarStreamCard(markdown, { streaming = false } = {}) {
  const safe = sanitizeCardMarkdown(markdown || '…');
  return {
    schema: '2.0',
    config: { update_multi: true, wide_screen_mode: true },
    body: {
      elements: [
        { tag: 'markdown', content: streaming ? `${safe} ▍` : safe },
      ],
    },
  };
}

function buildPostMarkdownContent(markdown) {
  return {
    zh_cn: {
      content: [[{ tag: 'md', text: String(markdown ?? '') }]],
    },
  };
}

function extractAssistantMessageText(message) {
  if (!message || typeof message !== 'object') return '';
  if (typeof message.content === 'string') return message.content;
  if (Array.isArray(message.content)) {
    return message.content
      .filter((p) => p && (p.type === 'text' || p.type === 'output_text') && typeof p.text === 'string')
      .map((p) => p.text)
      .join('');
  }
  return '';
}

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

export function renderAvatarBatchText(messages, imageNotes = new Map()) {
  const lines = [
    '[飞书分身新消息批次]',
    '以下为本批新收到的消息（前文不足请用 feishu_im(action="history", identity="user", chatId) 按需补查）：',
    '',
  ];
  messages.forEach((m, idx) => {
    const who = m.senderName || m.senderId || '未知';
    const ts = formatClock(m.createTimeMs);
    const notes = imageNotes.get(m.messageId) ?? [];
    const header = `${idx + 1}. ${who}${ts ? ` · ${ts}` : ''}（${m.messageId}）`;
    const body = [m.text?.trim() || `[${m.msgType}]`, ...notes].filter(Boolean).join('\n   ');
    lines.push(`${header}\n   ${body}`);
  });
  return lines.join('\n');
}

export class AvatarDispatcher {
  #core;
  #store;
  #harness;
  #logger;
  #now;
  #setTimeout;
  #clearTimeout;
  #timers = new Map();       // chatId -> timer
  #scheduledAt = new Map();  // chatId -> epoch ms
  #inflight = new Map();     // chatId -> Promise
  #activeTurns = new Map();  // sessionId -> AvatarStreamTurn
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
    };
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
      if (entry.pending.length > 0) this.schedule(entry.chatId);
    }
  }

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

  async flush(chatId) {
    if (this.#disposed) return { dispatched: 0 };
    this.cancel(chatId);
    const existing = this.#inflight.get(chatId);
    if (existing) return existing;

    const run = this.#dispatchOnce(chatId).finally(() => {
      if (this.#inflight.get(chatId) === run) this.#inflight.delete(chatId);
    });
    this.#inflight.set(chatId, run);
    return run;
  }

  async #readDefaultWorkspaceId() {
    const dshHome = this.#core.paths?.home;
    if (!dshHome) return null;
    try {
      const raw = JSON.parse(await readFile(join(dshHome, 'storages', 'workspace.json'), 'utf8'));
      const id = raw?.global?.defaultWorkspaceId;
      return typeof id === 'string' && id ? id : null;
    } catch {
      return null;
    }
  }

  #resolveEffectiveWorker(chatId) {
    const cfg = this.#store.config;
    const app = this.#core.configStore.app;
    const cw = cfg.chatWorkers?.[chatId] ?? null;
    const dw = cfg.worker ?? {};
    const workspace = cw?.workspace ?? dw.workspace ?? app?.workspace ?? null;
    const model = cw?.model ?? dw.model ?? app?.model ?? null;
    const reasoningEffort = cw?.reasoningEffort ?? cw?.model?.reasoningEffort
      ?? dw.reasoningEffort ?? dw.model?.reasoningEffort
      ?? app?.reasoningEffort ?? app?.model?.reasoningEffort ?? null;
    const agentPreset = cw?.agentPreset ?? dw.agentPreset ?? app?.agentPreset ?? null;
    const permissionPreset = cw?.permissionPreset ?? dw.permissionPreset ?? app?.permissionPreset ?? null;
    return { workspace, model, reasoningEffort, agentPreset, permissionPreset };
  }

  async applyLiveWorkerConfig(chatId) {
    const st = this.#store.state.chats[chatId];
    if (!st?.sessionId || this.#harness.isSessionArchived(st.sessionId)) return;
    const eff = this.#resolveEffectiveWorker(chatId);
    if (eff.model || eff.reasoningEffort) {
      const sel = eff.model
        ? { ...eff.model, ...(eff.reasoningEffort ? { reasoningEffort: eff.reasoningEffort } : {}) }
        : { reasoningEffort: eff.reasoningEffort };
      await this.#harness.selectModel?.(st.sessionId, sel).catch(() => undefined);
    }
    if (eff.permissionPreset) {
      await this.#harness.setPermission?.(st.sessionId, eff.permissionPreset).catch(() => undefined);
    }
  }

  async #ensureWorkerSession(entry) {
    if (entry.sessionId && !this.#harness.isSessionArchived(entry.sessionId)) {
      return entry.sessionId;
    }

    const eff = this.#resolveEffectiveWorker(entry.chatId);
    const workspaceId = eff.workspace
      ? await this.#harness.ensureWorkspace(eff.workspace).catch(() => null)
      : await this.#readDefaultWorkspaceId();

    const sessionId = await this.#harness.createSession({
      ...(workspaceId ? { workspaceId } : {}),
      ...(eff.workspace && !workspaceId ? { cwd: eff.workspace } : {}),
      ...(eff.agentPreset ? { agentPreset: eff.agentPreset } : {}),
    });

    const label = entry.title || entry.chatId.slice(-6);
    await this.#harness.renameSession(sessionId, `飞书分身 · ${label}`).catch(() => undefined);

    if (eff.model || eff.reasoningEffort) {
      const sel = eff.model
        ? { ...eff.model, ...(eff.reasoningEffort ? { reasoningEffort: eff.reasoningEffort } : {}) }
        : { reasoningEffort: eff.reasoningEffort };
      await this.#harness.selectModel(sessionId, sel).catch(() => undefined);
    }

    if (eff.permissionPreset) {
      await this.#harness.setPermission(sessionId, eff.permissionPreset).catch(() => undefined);
    }

    await this.#store.updateChatState(entry.chatId, () => ({ sessionId }));
    return sessionId;
  }

  async #loadBatchImages(messages) {
    const imageParts = [];
    const imageNotes = new Map();
    let count = 0;

    for (const msg of messages) {
      const keys = msg.imageKeys ?? [];
      if (!keys.length) continue;
      const notes = [];
      for (const key of keys) {
        if (count >= MAX_IMAGES_PER_BATCH) {
          notes.push(`[图片 ${key} 未附带：超过单批图片上限]`);
          continue;
        }
        try {
          const resp = await this.#core.client.call(
            (sdk, opt) => sdk.im.v1.messageResource.get(
              { path: { message_id: msg.messageId, file_key: key }, params: { type: 'image' } },
              opt,
            ),
            { identity: 'user' },
          );
          const streamOrBuf = typeof resp?.getReadableStream === 'function'
            ? resp.getReadableStream()
            : (Buffer.isBuffer(resp) ? resp : resp?.data);
          let buf = null;
          if (Buffer.isBuffer(streamOrBuf)) {
            buf = streamOrBuf;
          } else if (streamOrBuf && typeof streamOrBuf[Symbol.asyncIterator] === 'function') {
            const chunks = [];
            let total = 0;
            for await (const ch of streamOrBuf) {
              const b = Buffer.isBuffer(ch) ? ch : Buffer.from(ch);
              total += b.length;
              if (total > MAX_BATCH_IMAGE_BYTES) throw new Error('图片超过大小限制');
              chunks.push(b);
            }
            buf = Buffer.concat(chunks);
          }
          const mediaType = sniffImageMediaType(buf);
          if (!buf || !mediaType || buf.length > MAX_BATCH_IMAGE_BYTES) {
            notes.push(`[图片 ${key} 未附带：格式或大小不支持]`);
            continue;
          }
          const name = `feishu-avatar-${msg.messageId}-${key}`;
          await this.#harness.validateImage?.({ data: buf, mediaType, name });
          count += 1;
          imageParts.push({ type: 'image', mediaType, data: buf.toString('base64'), name });
          notes.push(`[图片已附带为第 ${count} 张图]`);
        } catch (err) {
          notes.push(`[图片 ${key} 未附带：${err?.message || '拉取失败'}]`);
        }
      }
      if (notes.length) imageNotes.set(msg.messageId, notes);
    }
    return { imageParts, imageNotes };
  }

  async #dispatchOnce(chatId) {
    const entry = this.#store.state.chats[chatId];
    if (!entry || entry.pending.length === 0) return { dispatched: 0 };

    const batch = entry.pending.slice(0, AVATAR_MAX_BATCH_SIZE);
    const batchIds = batch.map((m) => m.messageId);
    const batchIdSet = new Set(batchIds);

    try {
      const sessionId = await this.#ensureWorkerSession(entry);
      const { imageParts, imageNotes } = await this.#loadBatchImages(batch);
      const text = renderAvatarBatchText(batch, imageNotes);
      const parts = [{ type: 'text', text }, ...imageParts];
      const digest = createHash('sha256').update(`${chatId}:${batchIds.join(',')}`).digest('hex').slice(0, 16);
      const requestId = `feishu-avatar-${digest}`;

      this.#beginTurn(sessionId, { chatId });
      await this.#harness.prompt(sessionId, parts, { mode: 'queue', requestId });

      // Remove only the dispatched IDs; preserve any messages that arrived concurrently.
      const now = this.#now();
      await this.#store.updateChatState(chatId, (cur) => {
        const remaining = cur.pending.filter((m) => !batchIdSet.has(m.messageId));
        return {
          pending: remaining,
          firstPendingAt: remaining.length > 0 ? (cur.firstPendingAt ?? now) : null,
          lastDispatchAt: now,
          lastError: null,
        };
      });

      const after = this.#store.state.chats[chatId];
      if (after?.pending.length > 0 && !this.#paused) {
        this.schedule(chatId);
      }
      return { dispatched: batch.length, sessionId, requestId };
    } catch (err) {
      const msg = err?.message || String(err);
      this.#logger.warn?.(`[feishu-im] avatar dispatch failed (${chatId}):`, msg);
      await this.#store.updateChatState(chatId, () => ({ lastError: msg })).catch(() => undefined);
      return { dispatched: 0, error: msg };
    }
  }

  #beginTurn(sessionId, { chatId }) {
    const prev = this.#activeTurns.get(sessionId);
    if (prev?.throttleTimer) this.#clearTimeout(prev.throttleTimer);
    this.#activeTurns.set(sessionId, {
      sessionId,
      chatId,
      buffer: '',
      fallbackText: '',
      started: false,
      suppressed: false,
      ended: false,
      mode: 'card',        // 'card' (interactive + PATCH) | 'post' (post + PUT fallback)
      messageId: null,
      editCount: 0,
      lastFlushedText: '',
      throttleTimer: null,
      queue: Promise.resolve(),
    });
  }

  async #recordSelfMessageId(chatId, messageId) {
    if (!chatId || !messageId) return;
    await this.#store.updateChatState(chatId, (cur) => {
      const nextIds = cur.recentIds.includes(messageId)
        ? cur.recentIds
        : [...cur.recentIds, messageId].slice(-AVATAR_MAX_RECENT_IDS);
      return { recentIds: nextIds };
    }).catch(() => undefined);
  }

  async #sendOrUpdateTurn(turn, text, { final = false } = {}) {
    const bodyText = text.trim();
    if (!bodyText) return;
    if (!final && bodyText === turn.lastFlushedText) return;

    if (!turn.messageId) {
      // First send: prefer Card 2.0 interactive card as user so recipients clearly see AI streaming
      try {
        const res = await this.#core.client.request({
          method: 'POST',
          path: '/open-apis/im/v1/messages',
          params: { receive_id_type: 'chat_id' },
          body: {
            receive_id: turn.chatId,
            msg_type: 'interactive',
            content: JSON.stringify(buildAvatarStreamCard(bodyText, { streaming: !final })),
          },
          identity: 'user',
        });
        turn.messageId = res?.data?.message_id ?? null;
        turn.mode = 'card';
        turn.lastFlushedText = bodyText;
        await this.#recordSelfMessageId(turn.chatId, turn.messageId);
        return;
      } catch (err) {
        this.#logger.warn?.('[feishu-im] avatar interactive stream send failed, falling back to post:', err?.message || err);
      }

      // Single-level fallback: post markdown message as user
      try {
        const res = await this.#core.client.request({
          method: 'POST',
          path: '/open-apis/im/v1/messages',
          params: { receive_id_type: 'chat_id' },
          body: {
            receive_id: turn.chatId,
            msg_type: 'post',
            content: JSON.stringify(buildPostMarkdownContent(bodyText)),
          },
          identity: 'user',
        });
        turn.messageId = res?.data?.message_id ?? null;
        turn.mode = 'post';
        turn.lastFlushedText = bodyText;
        await this.#recordSelfMessageId(turn.chatId, turn.messageId);
      } catch (err) {
        this.#logger.warn?.('[feishu-im] avatar fallback post send failed:', err?.message || err);
      }
      return;
    }

    // Subsequent streaming or final update
    if (turn.mode === 'card') {
      try {
        await this.#core.client.request({
          method: 'PATCH',
          path: `/open-apis/im/v1/messages/${encodeURIComponent(turn.messageId)}`,
          body: {
            content: JSON.stringify(buildAvatarStreamCard(bodyText, { streaming: !final })),
          },
          identity: 'user',
        });
        turn.lastFlushedText = bodyText;
      } catch (err) {
        this.#logger.warn?.('[feishu-im] avatar card patch failed:', err?.message || err);
      }
      return;
    }

    // Post fallback: Feishu caps PUT edits at 20 per message; keep <= 18 mid-stream + 1 final
    if (!final && turn.editCount >= MAX_POST_EDITS) return;
    if (turn.editCount >= MAX_POST_EDITS + 1) return;
    try {
      await this.#core.client.request({
        method: 'PUT',
        path: `/open-apis/im/v1/messages/${encodeURIComponent(turn.messageId)}`,
        body: {
          msg_type: 'post',
          content: JSON.stringify(buildPostMarkdownContent(bodyText)),
        },
        identity: 'user',
      });
      turn.editCount += 1;
      turn.lastFlushedText = bodyText;
    } catch (err) {
      this.#logger.warn?.('[feishu-im] avatar post edit failed:', err?.message || err);
    }
  }

  #enqueueTurnUpdate(turn, { final = false } = {}) {
    const snapshot = turn.buffer || turn.fallbackText;
    turn.queue = turn.queue
      .then(() => this.#sendOrUpdateTurn(turn, snapshot, { final }))
      .catch(() => undefined);
    return turn.queue;
  }

  #scheduleTurnThrottle(turn) {
    if (turn.throttleTimer || turn.ended || turn.suppressed) return;
    turn.throttleTimer = this.#setTimeout(() => {
      turn.throttleTimer = null;
      if (!turn.ended && !turn.suppressed) {
        void this.#enqueueTurnUpdate(turn, { final: false });
      }
    }, STREAM_THROTTLE_MS);
    turn.throttleTimer?.unref?.();
  }

  /** Host `agent/assistant-stream` hook for Avatar Worker sessions. */
  dispatchAssistantStream(agent, frame) {
    const sessionId = agent?.session?.id ?? agent?.sessionId ?? null;
    if (!sessionId) return;
    const turn = this.#activeTurns.get(sessionId);
    if (!turn || turn.ended || turn.suppressed) return;

    let delta = '';
    if (frame?.type === 'chunk') {
      const ch = frame.chunk;
      if (ch?.type === 'text-delta' && typeof ch.text === 'string') delta = ch.text;
    } else if (frame?.type === 'text-delta' && typeof frame.text === 'string') {
      delta = frame.text;
    }
    if (!delta) return;

    turn.buffer += delta;
    const trimmed = turn.buffer.trimStart();
    if (!trimmed) return;

    if (!turn.started) {
      if (NO_REPLY_TOKEN.startsWith(trimmed)) return; // still matching potential [NO_REPLY] prefix
      if (trimmed.startsWith(NO_REPLY_TOKEN)) {
        turn.suppressed = true;
        return;
      }
      turn.started = true;
      void this.#enqueueTurnUpdate(turn, { final: false });
      return;
    }

    this.#scheduleTurnThrottle(turn);
  }

  /** Host `session/event` hook for Avatar Worker sessions. */
  dispatchSessionEvent(session, event) {
    const sessionId = session?.id ?? session?.sessionId ?? null;
    if (!sessionId) return;
    const turn = this.#activeTurns.get(sessionId);
    if (!turn || turn.ended) return;

    if (event?.type === 'assistant/message') {
      const text = extractAssistantMessageText(event?.data?.message ?? event?.message);
      if (text) turn.fallbackText = text;
      return;
    }

    if (event?.type === 'turn/end' || event?.type === 'turn/error' || event?.type === 'turn/aborted') {
      turn.ended = true;
      if (turn.throttleTimer) {
        this.#clearTimeout(turn.throttleTimer);
        turn.throttleTimer = null;
      }
      this.#activeTurns.delete(sessionId);

      if (turn.suppressed) return;
      const finalText = (turn.buffer || turn.fallbackText).trim();
      if (!finalText || finalText.startsWith(NO_REPLY_TOKEN)) return;

      turn.buffer = finalText;
      turn.started = true;
      void this.#enqueueTurnUpdate(turn, { final: true });
    }
  }

  /**
   * Clean Markdown session context strictly scoped to Avatar Worker Sessions.
   */
  contextForSession(sessionId) {
    const entry = this.#store.findChatBySession(sessionId);
    if (!entry) return '';
    const app = this.#core.configStore.app;
    const ownerOpenId = this.#store.state.ownerOpenId || this.#core.userAuth?.status()?.user?.openId || '';
    const uniqueSkills = [...new Set([
      'feishu-avatar',
      ...(app?.boundSkills?.default ?? []),
      ...(app?.boundSkills?.chats?.[entry.chatId] ?? []),
    ])].filter((s) => s !== 'feishu-avatar-reply');

    const channelKind = entry.chatType === 'group' ? 'Group' : 'P2P';
    const title = typeof entry.title === 'string' && entry.title.trim() ? entry.title.trim() : '';
    const channelLabel = title
      ? `${channelKind} · ${title} (\`${entry.chatId}\`)`
      : `${channelKind} (\`${entry.chatId}\`)`;

    return [
      '## Feishu Session Context (Personal Avatar)',
      `- Channel: ${channelLabel}`,
      ...(ownerOpenId ? [`- Owner: \`${ownerOpenId}\``] : []),
      `- Delivery: Your direct reply streams automatically to this chat as an AI card (distinguishing AI from manual human messages). Output \`${NO_REPLY_TOKEN}\` to stay silent or after escalating to Owner via \`feishu_im(action="send", identity="bot")\`.`,
      `- Priority skills: ${uniqueSkills.map((s) => `\`${s}\``).join(', ')}`,
    ].join('\n');
  }

  dispose() {
    this.#disposed = true;
    this.pause();
    for (const turn of this.#activeTurns.values()) {
      if (turn.throttleTimer) this.#clearTimeout(turn.throttleTimer);
    }
    this.#activeTurns.clear();
  }
}
