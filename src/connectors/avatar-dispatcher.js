/**
 * Avatar Auto-Reply Dispatcher: per-chat debounce batching, pre-flight freshness checks,
 * serialized fail-closed outbound guard, recent-context injection (initial & post-resume),
 * exponential backoff retries, deleted-session recovery, and Worker DSH Session lifecycle
 * (via shared `worker-session.js`).
 *
 * Outbound delivery is strictly tool-driven (zero magic keywords, zero UAT fake streaming):
 * - The Avatar Worker explicitly calls `feishu_im(action="send", identity="user", ...)`
 *   when it decides to reply (defaults to Card 2.0), or simply finishes without calling the
 *   tool to stay silent.
 * - Before executing automatic outbound writes, tools call `guardAvatarOutbound` /
 *   `runWithAvatarOutboundGuard` to verify neither the source Avatar session chat nor the
 *   target chat has been suspended (and that preflight freshness verification succeeded).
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
const MIN_PREFLIGHT_BACKOFF_MS = 1_000;
const MAX_PREFLIGHT_BACKOFF_MS = 300_000;
const DEFAULT_PREFLIGHT_RETRY_DELAY_MS = 0;
const MAX_RECENT_CONTEXT_MESSAGES = 20;
const MAX_CONTEXT_MSG_CHARS = 500;
const MAX_CONTEXT_BLOCK_CHARS = 10_000;
const MAX_LAST_MANUAL_ENTRIES = 500;
const AMBIGUOUS_SNIPPET_MAX_CHARS = 64;
const AMBIGUOUS_MIN_PREFIX_MATCH_CHARS = 16;
const TERMINAL_TURN_EVENTS = new Set(['turn/end', 'turn/error', 'turn/cancelled', 'turn/aborted']);
const RECENT_CONTEXT_TAG_RE = /<\/?recent_chat_context\b[^>]*>/gi;

function isRateLimitError(err) {
  return Boolean(
    err?.type === 'rate_limit'
    || err?.subtype === 'throttled'
    || err?.subtype === 'rate_limited'
    || err?.status === 429,
  );
}

function clampBackoffMs(ms, fallback = RETRY_BACKOFF_MS[0]) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(MAX_PREFLIGHT_BACKOFF_MS, Math.max(MIN_PREFLIGHT_BACKOFF_MS, Math.round(n)));
}

function normalizeSnippet(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

function normalizeMediaKeys(imageKey, imageKeys) {
  const out = new Set();
  if (typeof imageKey === 'string' && imageKey.trim()) out.add(imageKey.trim());
  if (Array.isArray(imageKeys)) {
    for (const k of imageKeys) {
      if (typeof k === 'string' && k.trim()) out.add(k.trim());
    }
  }
  return [...out];
}

function isOwnerManualSource(source) {
  // ONLY `feishu-avatar-*` prompts are automated Avatar turns; `feishu-bridge-*`,
  // `feishu-bridge-ctrl-*`, and direct DSH Web/CLI owner prompts are manual owner turns.
  return Boolean(
    source?.kind === 'user'
    && typeof source.rpcId === 'string'
    && source.rpcId
    && !source.rpcId.startsWith('feishu-avatar-')
    && (source.principal == null || source.principal.kind === 'owner'),
  );
}

function sessionIdOf(session) {
  if (typeof session === 'string') return session;
  return session?.id ?? session?.sessionId ?? '';
}

function escapeRecentContextTags(text) {
  return String(text ?? '').replace(RECENT_CONTEXT_TAG_RE, (tag) => tag.replace(/</g, '&lt;').replace(/>/g, '&gt;'));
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

/**
 * Render up to 20 recent historical messages as a bounded, read-only background context block
 * prepended to an Avatar Worker prompt on initial/rebuilt sessions or first dispatch after resume.
 */
export function renderRecentContextBlock(messages, { reason = 'initial', syncWindow = null } = {}) {
  if (!Array.isArray(messages) || messages.length === 0) return '';
  const recent = messages.slice(-MAX_RECENT_CONTEXT_MESSAGES);
  const tagReason = reason === 'resume' ? 'resume' : 'initial';
  const guidance = tagReason === 'resume'
    ? '以下为恢复监听前的最近历史消息（包含挂起期间主人已亲自处理的对话，仅作只读背景上下文参考，切勿重复回复或重复执行其中的请求；仅需针对下方新消息作答）：'
    : '以下为该会话的最近历史消息（仅作只读背景上下文参考，切勿重复回复或重复执行其中的请求；仅需针对下方新消息作答）：';

  const openTag = `<recent_chat_context reason="${tagReason}">\n${guidance}\n`;
  const closeTag = '\n</recent_chat_context>';
  const hasWindow = Boolean(syncWindow && (syncWindow.fromMs != null || syncWindow.toMs != null));
  const winFrom = syncWindow?.fromMs != null ? Number(syncWindow.fromMs) : null;
  const winTo = syncWindow?.toMs != null ? Number(syncWindow.toMs) : null;

  const formatted = recent.map((m) => {
    const ts = formatClock(m.createTimeMs);
    const rawWho = m.senderName || m.senderId || (m.isOwner ? '我' : '未知');
    const who = escapeRecentContextTags(String(rawWho).replace(/[\r\n]+/g, ' ').trim()) || '未知';
    const tags = [];
    if (m.isOwner) tags.push('[主人]');
    const msgMs = Number(m.createTimeMs) || 0;
    if (
      hasWindow
      && msgMs > 0
      && (winFrom == null || !Number.isFinite(winFrom) || msgMs >= winFrom)
      && (winTo == null || !Number.isFinite(winTo) || msgMs <= winTo)
    ) {
      tags.push('[挂起期间]');
    }
    const rawBody = String(m.text ?? '').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
      || `[${m.msgType || 'text'}]`;
    const clipped = rawBody.length > MAX_CONTEXT_MSG_CHARS
      ? `${rawBody.slice(0, MAX_CONTEXT_MSG_CHARS)}…`
      : rawBody;
    const safeBody = escapeRecentContextTags(clipped);
    const safeId = m.messageId ? escapeRecentContextTags(String(m.messageId).replace(/[\r\n]+/g, ' ').trim()) : '';
    const idPart = safeId ? ` · ${safeId}` : '';
    const tagPart = tags.length ? ` ${tags.join('')}` : '';
    return `[${ts ? `${ts} ` : ''}${who}${tagPart}${idPart}] ${safeBody}`;
  });

  // Keep newest messages when enforcing the total character budget.
  const omitReserve = 40;
  const maxBodyChars = Math.max(0, MAX_CONTEXT_BLOCK_CHARS - openTag.length - closeTag.length);
  const kept = [];
  let used = 0;
  for (let i = formatted.length - 1; i >= 0; i -= 1) {
    const line = formatted[i];
    const sep = kept.length > 0 ? 1 : 0;
    const budget = i > 0 ? Math.max(0, maxBodyChars - omitReserve) : maxBodyChars;
    if (used + sep + line.length > budget) {
      if (kept.length === 0 && maxBodyChars > 1) {
        kept.push(`${line.slice(0, maxBodyChars - 1)}…`);
      }
      break;
    }
    kept.push(line);
    used += sep + line.length;
  }
  kept.reverse();
  const omitted = formatted.length - kept.length;
  if (omitted > 0) {
    const notice = `...（更早的 ${omitted} 条历史已省略）`;
    if (used + 1 + notice.length <= maxBodyChars) {
      kept.unshift(notice);
    }
  }
  return `${openTag}${kept.join('\n')}${closeTag}`;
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
  #preflightRetryDelayMs;
  #preflightHook = null;            // (chatId) => Promise<PreflightResult>
  #resumeHook = null;               // (chatId, opts) => Promise<any>
  #recentMessagesHook = null;       // (chatId, opts) => Promise<{ ok, messages, error?, rateLimited? }>
  #suspendSessionHook = null;       // (sessionId) => number | void | Promise<number | void>
  #timers = new Map();              // chatId -> debounce / retry timer
  #scheduledAt = new Map();         // chatId -> epoch ms
  #inflight = new Map();            // chatId -> dispatch Promise
  #outboundChains = new Map();      // chatId -> tail Promise (separate from store.withChatLock to avoid deadlock)
  #sendingChats = new Map();        // chatId -> in-flight avatar user-send count
  #recentSelfIds = new Map();       // chatId -> Set<messageId>
  #manualTurns = new Set();         // sessionId strings currently running a direct Owner prompt
  #lastTurnWasManual = new Map();   // sessionId -> boolean (inherited by source.kind === 'retry')
  #ambiguousSelfSends = new Map();  // chatId -> Array<{ startedAt, expiresAt, snippet, msgType, imageKeys, fileKey }>
  #lastErrors = new Map();          // chatId -> latest dispatch error string
  #retryAttempts = new Map();       // chatId -> consecutive failure count
  #ownerSpokeWatermark = new Map(); // chatId -> Feishu server ownerSpokeAt snapshot at latest dispatch
  #pendingInitialContext = new Set(); // sessionId strings awaiting first successful prompt()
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
    preflightRetryDelayMs = DEFAULT_PREFLIGHT_RETRY_DELAY_MS,
  }) {
    this.#core = core;
    this.#store = store;
    this.#harness = harness;
    this.#logger = logger;
    this.#now = now;
    this.#setTimeout = setTimeoutImpl;
    this.#clearTimeout = clearTimeoutImpl;
    this.#preflightRetryDelayMs = Math.max(0, Number(preflightRetryDelayMs) || 0);
  }

  /** Register poller pre-flight hook used before dispatch and right before outbound writes. */
  setPreflightHook(fn) {
    this.#preflightHook = typeof fn === 'function' ? fn : null;
  }

  /** Register poller resume hook used by forced `flush(chatId, { force: true })`. */
  setResumeHook(fn) {
    this.#resumeHook = typeof fn === 'function' ? fn : null;
  }

  /** Register poller recent-messages hook used to inject up to 20 background messages. */
  setRecentMessagesHook(fn) {
    this.#recentMessagesHook = typeof fn === 'function' ? fn : null;
  }

  /** Register hook invoked with `sessionId` when a chat is suspended during an auto turn. */
  setSuspendSessionHook(fn) {
    this.#suspendSessionHook = typeof fn === 'function' ? fn : null;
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

  isChatSuspended(chatId) {
    return this.#store.isChatSuspended(chatId);
  }

  #rememberLastTurnManual(sessionId, isManual) {
    if (!sessionId) return;
    if (this.#lastTurnWasManual.has(sessionId)) this.#lastTurnWasManual.delete(sessionId);
    this.#lastTurnWasManual.set(sessionId, Boolean(isManual));
    while (this.#lastTurnWasManual.size > MAX_LAST_MANUAL_ENTRIES) {
      const oldest = this.#lastTurnWasManual.keys().next().value;
      if (oldest === undefined) break;
      this.#lastTurnWasManual.delete(oldest);
    }
  }

  #inferLastUserWasManual(session) {
    const events = typeof session?.snapshotEvents === 'function'
      ? session.snapshotEvents()
      : (Array.isArray(session?.events) ? session.events : null);
    if (!Array.isArray(events)) return false;
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const evt = events[i];
      if (evt?.type !== 'user/message') continue;
      const src = evt.data?.source;
      if (src?.kind === 'user') return isOwnerManualSource(src);
    }
    return false;
  }

  /** Track input as DSH admits it to the model, after it leaves the queue. */
  dispatchSessionEvent(session, event) {
    const sessionId = sessionIdOf(session);
    if (!sessionId || !event) return;
    if (event.type === 'turn/start' || TERMINAL_TURN_EVENTS.has(event.type)) {
      this.#manualTurns.delete(sessionId);
      return;
    }
    if (event.type !== 'user/message' || event.surfaceOp !== 'append' || !this.isAvatarSession(sessionId)) return;
    const source = event.data?.source;

    if (source?.kind === 'user') {
      // DSH omits the Owner principal. Our own Bot and Avatar prompts use `feishu-` request IDs.
      const manual = isOwnerManualSource(source);
      this.#rememberLastTurnManual(sessionId, manual);
      if (manual) this.#manualTurns.add(sessionId);
      else this.#manualTurns.delete(sessionId);
      return;
    }

    if (source?.kind === 'retry') {
      const principalAllowed = source.principal == null || source.principal.kind === 'owner';
      const inherited = principalAllowed
        ? (this.#lastTurnWasManual.has(sessionId)
          ? this.#lastTurnWasManual.get(sessionId)
          : this.#inferLastUserWasManual(session))
        : false;
      if (inherited) this.#manualTurns.add(sessionId);
      else this.#manualTurns.delete(sessionId);
    }
  }

  isManualTurn(session) {
    const sessionId = sessionIdOf(session);
    return Boolean(sessionId && this.#manualTurns.has(sessionId));
  }

  isAvatarAutoTurn(session) {
    const sessionId = sessionIdOf(session);
    return Boolean(sessionId && this.isAvatarSession(sessionId) && !this.#manualTurns.has(sessionId));
  }

  /** Mark an in-flight Avatar `identity="user"` send to prevent poll takeover race. */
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

  #localBlockReason(chatId) {
    const st = this.#store.state.chats[chatId];
    if (st?.suspendedAt) {
      return {
        allowed: false,
        reason: 'owner_takeover',
        chatId,
        suspendedAt: st.suspendedAt,
        suspendReason: st.suspendReason ?? 'owner_takeover',
      };
    }
    if (this.#ownerSpokeWatermark.has(chatId)) {
      const watermark = this.#ownerSpokeWatermark.get(chatId) ?? 0;
      if (st?.ownerSpokeAt && st.ownerSpokeAt > watermark) {
        return {
          allowed: false,
          reason: 'owner_takeover',
          chatId,
          suspendedAt: st.suspendedAt ?? null,
          suspendReason: st.suspendReason ?? 'owner_takeover',
        };
      }
    }
    return null;
  }

  async #invokePreflight(chatId) {
    if (!this.#preflightHook) {
      return { status: 'no_hook', ok: true };
    }
    try {
      const res = await this.#preflightHook(chatId);
      if (!res || typeof res !== 'object') {
        return {
          status: 'error',
          ok: false,
          reason: 'invalid_response',
          error: 'empty preflight response',
          retryAfterMs: null,
        };
      }
      if (res.status === 'ok' || (res.ok === true && !res.skipped)) {
        return { ...res, status: 'ok', ok: true };
      }
      if (res.status === 'backoff' || res.reason === 'backoff' || res.reason === 'rate_limit' || res.rateLimited) {
        const retryAfterMs = res.retryAfterMs
          ?? (res.backoffUntil ? Math.max(0, res.backoffUntil - this.#now()) : null);
        return {
          ...res,
          status: 'backoff',
          ok: false,
          reason: res.reason || 'backoff',
          retryAfterMs,
        };
      }
      if (res.reason === 'suspended' || res.suspended === true) {
        return { ...res, status: 'skipped', ok: false, reason: 'suspended' };
      }
      if (res.status === 'error' || res.reason === 'poll_failed') {
        return {
          ...res,
          status: 'error',
          ok: false,
          reason: res.reason || 'poll_failed',
          error: res.error || 'preflight failed',
          retryAfterMs: res.retryAfterMs ?? null,
        };
      }
      if (res.status === 'skipped' || res.skipped === true) {
        return { ...res, status: 'skipped', ok: false, reason: res.reason || 'skipped' };
      }
      return {
        ...res,
        status: 'error',
        ok: false,
        reason: res.reason || 'poll_failed',
        error: res.error || 'preflight failed',
        retryAfterMs: res.retryAfterMs ?? null,
      };
    } catch (err) {
      if (isRateLimitError(err)) {
        const retryAfterMs = Number.isFinite(Number(err?.retryAfterSeconds))
          ? Number(err.retryAfterSeconds) * 1000
          : null;
        return {
          status: 'backoff',
          ok: false,
          reason: 'rate_limit',
          error: err?.message || String(err),
          retryAfterMs,
        };
      }
      return {
        status: 'error',
        ok: false,
        reason: 'poll_failed',
        error: err?.message || String(err),
        retryAfterMs: null,
      };
    }
  }

  #sleep(ms) {
    if (!ms || ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = this.#setTimeout(resolve, ms);
      timer?.unref?.();
    });
  }

  /**
   * Automatic outbound guard for a single `chatId`.
   * Checks local suspension & watermark first; when `preflight: true`, refreshes via poller.
   * Retries once on transient non-backoff error, never retries on backoff/429, and fails closed
   * with `{ allowed: false, reason: 'preflight_unavailable' }` when freshness cannot be verified.
   */
  async checkSendAllowed(chatId, { preflight = true, allowUnmonitored = true } = {}) {
    if (!chatId) return { allowed: true };
    if (this.#disposed) {
      return { allowed: false, reason: 'preflight_unavailable', chatId, detail: 'disposed' };
    }

    const preBlocked = this.#localBlockReason(chatId);
    if (preBlocked) return preBlocked;

    if (preflight && this.#preflightHook) {
      let pf = await this.#invokePreflight(chatId);
      if (pf.status === 'error') {
        if (this.#preflightRetryDelayMs > 0) {
          await this.#sleep(this.#preflightRetryDelayMs);
        }
        if (this.#disposed) {
          return { allowed: false, reason: 'preflight_unavailable', chatId, detail: 'disposed' };
        }
        const midBlocked = this.#localBlockReason(chatId);
        if (midBlocked) return midBlocked;
        pf = await this.#invokePreflight(chatId);
      }

      if (pf.reason === 'suspended' || pf.suspended === true || pf.ownerSpoke === true) {
        return this.#localBlockReason(chatId) ?? {
          allowed: false,
          reason: 'owner_takeover',
          chatId,
          suspendedAt: pf.suspendedAt ?? null,
          suspendReason: pf.suspendReason ?? 'owner_takeover',
        };
      }
      if (pf.status === 'backoff') {
        return {
          allowed: false,
          reason: 'preflight_unavailable',
          chatId,
          detail: pf.error || pf.reason || 'backoff',
          ...(pf.retryAfterMs != null ? { retryAfterMs: pf.retryAfterMs } : {}),
        };
      }
      if (pf.status === 'error') {
        return {
          allowed: false,
          reason: 'preflight_unavailable',
          chatId,
          detail: pf.error || pf.reason || 'poll_failed',
        };
      }
      if (pf.status === 'skipped' && !(allowUnmonitored && pf.reason === 'not_monitored')) {
        return {
          allowed: false,
          reason: 'preflight_unavailable',
          chatId,
          detail: pf.reason || 'skipped',
        };
      }
    }

    const postBlocked = this.#localBlockReason(chatId);
    if (postBlocked) return postBlocked;

    // Never leave newly discovered messages from preflight unscheduled when still actively monitored.
    const st = this.#store.state.chats[chatId];
    if (
      (st?.pending?.length ?? 0) > 0
      && !this.isScheduledOrActive(chatId)
      && !this.hasExhaustedRetries(chatId)
      && this.#store.isChatMonitored(chatId)
    ) {
      this.schedule(chatId);
    }
    return { allowed: true };
  }

  /**
   * Unified outbound guard checking BOTH source Avatar `sessionChatId` and `targetChatId`
   * for automatic Avatar turns (`isAvatarSession && !isManualTurn`).
   * Pass `preflight: false` for lightweight in-memory suspension checks (e.g. non-IM writes).
   */
  async guardAvatarOutbound(session, { targetChatId = '', preflight = true } = {}) {
    if (!this.isAvatarAutoTurn(session)) return { allowed: true };
    const sourceChatId = this.chatIdForSession(sessionIdOf(session));
    const cleanTarget = typeof targetChatId === 'string' ? targetChatId.trim() : '';
    const targets = [...new Set([sourceChatId, cleanTarget].filter(Boolean))];
    for (const cid of targets) {
      const check = await this.checkSendAllowed(cid, {
        preflight,
        allowUnmonitored: cid !== sourceChatId,
      });
      if (!check.allowed) return check;
    }
    return { allowed: true };
  }

  #withOutboundLock(chatId, fn) {
    if (!chatId) return Promise.resolve().then(fn);
    const prev = this.#outboundChains.get(chatId) ?? Promise.resolve();
    const run = prev.then(fn);
    const tail = run.catch(() => undefined).finally(() => {
      if (this.#outboundChains.get(chatId) === tail) this.#outboundChains.delete(chatId);
    });
    this.#outboundChains.set(chatId, tail);
    return run;
  }

  #withOutboundLocks(chatIds, fn) {
    const uniqueSorted = [...new Set(
      chatIds
        .filter((id) => typeof id === 'string' && id.trim())
        .map((id) => id.trim()),
    )].sort();
    if (uniqueSorted.length === 0) return Promise.resolve().then(fn);
    const acquire = (idx) => (
      idx >= uniqueSorted.length
        ? fn()
        : this.#withOutboundLock(uniqueSorted[idx], () => acquire(idx + 1))
    );
    return acquire(0);
  }

  /**
   * Execute an outbound write serialized per `chatId` (sorted lock order to avoid AB/BA deadlock,
   * dedicated chain separate from `store.withChatLock` to avoid preflight re-entrancy deadlock).
   * - Auto turns run `guardAvatarOutbound` inside the lock before executing `fn`.
   * - When `trackSelfSend: true` inside an Avatar session (auto OR manual), wraps `fn` in
   *   `beginSelfSend`/`releaseSelfSend` for `selfSendChatId` (defaults to `targetChatId` when omitted).
   */
  async runWithAvatarOutboundGuard(
    session,
    { targetChatId = '', trackSelfSend = false, selfSendChatId, preflight = true } = {},
    fn,
  ) {
    const sessionId = sessionIdOf(session);
    const isAvatar = Boolean(sessionId && this.isAvatarSession(sessionId));
    const sourceChatId = isAvatar ? this.chatIdForSession(sessionId) : '';
    const cleanTarget = typeof targetChatId === 'string' ? targetChatId.trim() : '';
    const rawSelf = selfSendChatId === undefined ? cleanTarget : selfSendChatId;
    const cleanSelf = typeof rawSelf === 'string' ? rawSelf.trim() : '';
    const lockIds = isAvatar ? [sourceChatId, cleanTarget, cleanSelf] : [cleanTarget, cleanSelf];

    return this.#withOutboundLocks(lockIds, async () => {
      if (this.isAvatarAutoTurn(session)) {
        const check = await this.guardAvatarOutbound(session, { targetChatId: cleanTarget, preflight });
        if (!check.allowed) {
          return { blocked: true, check };
        }
      }
      const trackingId = trackSelfSend && isAvatar ? cleanSelf : '';
      if (trackingId) this.beginSelfSend(trackingId);
      try {
        const result = await fn();
        return { blocked: false, result };
      } finally {
        if (trackingId) this.releaseSelfSend(trackingId);
      }
    });
  }

  /**
   * Called by poller when a chat transitions into suspended state (owner takeover or manual pause).
   * Keeps any already-running turn alive, cancels debounce timers, dismisses pending auto-turn
   * approval/question interactions, and removes unstarted queued `feishu-avatar-*` prompts.
   */
  async onChatSuspended(chatId) {
    if (!chatId) return { removedQueued: 0, dismissedInteractions: 0 };
    this.cancel(chatId);
    const sessionId = this.#store.state.chats[chatId]?.sessionId;
    if (!sessionId) return { removedQueued: 0, dismissedInteractions: 0 };

    let dismissedInteractions = 0;
    if (!this.isManualTurn(sessionId) && this.#suspendSessionHook) {
      try {
        const n = await this.#suspendSessionHook(sessionId);
        if (typeof n === 'number') dismissedInteractions = n;
      } catch (err) {
        this.#logger.warn?.(`[feishu-im] dismiss interactions failed (${sessionId}):`, err?.message || String(err));
      }
    }

    let removedQueued = 0;
    if (typeof this.#harness?.removeQueuedPrompts === 'function') {
      try {
        removedQueued = await this.#harness.removeQueuedPrompts(sessionId, { rpcIdPrefix: 'feishu-avatar-' });
      } catch (err) {
        this.#logger.warn?.(`[feishu-im] remove queued avatar prompts failed (${sessionId}):`, err?.message || String(err));
      }
    }
    return { removedQueued, dismissedInteractions };
  }

  /** Clear turn dispatch watermark when a suspended chat is manually resumed. */
  clearTurnWatermark(chatId) {
    if (!chatId) return;
    this.#ownerSpokeWatermark.delete(chatId);
  }

  /** Clear cached error and retry counters for `chatId` (used on suspend/resume/remove). */
  clearRetryState(chatId) {
    if (!chatId) return;
    this.#lastErrors.delete(chatId);
    this.#retryAttempts.delete(chatId);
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
   * Empty fingerprints (no text snippet and no media keys) are dropped so they can never
   * wildcard-match a real manual Owner takeover.
   */
  recordAmbiguousSelfSend(chatId, {
    elapsedMs = 0,
    text = '',
    msgType = '',
    imageKey = '',
    imageKeys = [],
    fileKey = '',
  } = {}) {
    if (!chatId) return;
    const snippet = normalizeSnippet(text).slice(0, AMBIGUOUS_SNIPPET_MAX_CHARS);
    const normType = String(msgType ?? '').trim().toLowerCase();
    const normImageKeys = normalizeMediaKeys(imageKey, imageKeys);
    const normFileKey = String(fileKey ?? '').trim();

    if (!snippet && normImageKeys.length === 0 && !normFileKey) return;

    const now = this.#now();
    const safeElapsed = Number.isFinite(Number(elapsedMs)) && Number(elapsedMs) > 0 ? Number(elapsedMs) : 0;
    const list = (this.#ambiguousSelfSends.get(chatId) ?? []).filter((e) => e.expiresAt > now);
    list.push({
      startedAt: Math.max(0, now - safeElapsed - 2_000),
      expiresAt: now + 60_000,
      snippet,
      msgType: normType,
      imageKeys: normImageKeys,
      fileKey: normFileKey,
    });
    this.#ambiguousSelfSends.set(chatId, list.slice(-5));
  }

  /**
   * Match and consume a prior ambiguous self-send so poller doesn't misclassify it as Owner takeover.
   * Conservatively returns `false` when both snippet and media keys are absent.
   */
  consumeAmbiguousSelfSend(chatId, {
    createTimeMs = 0,
    text = '',
    msgType = '',
    imageKey = '',
    imageKeys = [],
    fileKey = '',
  } = {}) {
    if (!chatId) return false;
    const list = this.#ambiguousSelfSends.get(chatId);
    if (!list?.length) return false;
    const now = this.#now();
    const active = list.filter((e) => e.expiresAt > now);
    const norm = normalizeSnippet(text);
    const inType = String(msgType ?? '').trim().toLowerCase();
    const inImageKeys = new Set(normalizeMediaKeys(imageKey, imageKeys));
    const inFileKey = String(fileKey ?? '').trim();

    const idx = active.findIndex((e) => {
      if (createTimeMs && (createTimeMs < e.startedAt || createTimeMs > e.expiresAt)) return false;
      if (!e.snippet && !e.imageKeys.length && !e.fileKey) return false;
      if (e.msgType && inType && e.msgType !== inType) return false;
      if (e.imageKeys.length > 0 && !e.imageKeys.some((k) => inImageKeys.has(k))) return false;
      if (e.fileKey && e.fileKey !== inFileKey) return false;
      if (e.snippet) {
        if (!norm) return false;
        const prefix = norm.slice(0, AMBIGUOUS_SNIPPET_MAX_CHARS);
        const minLen = Math.min(e.snippet.length, AMBIGUOUS_MIN_PREFIX_MATCH_CHARS);
        if (!norm.includes(e.snippet) && !(norm.length >= minLen && e.snippet.includes(prefix))) {
          return false;
        }
      }
      return true;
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
    const delay = entry.pending.length >= AVATAR_MAX_BATCH_SIZE
      ? 0
      : Math.min(debounceMs, remainingMax);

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

    let shouldReschedule = false;
    const run = this.#dispatchOnce(chatId, { force })
      .then((res) => {
        shouldReschedule = Boolean(res?.dispatched > 0);
        return res;
      })
      .finally(() => {
        if (this.#inflight.get(chatId) === run) this.#inflight.delete(chatId);
        if (
          shouldReschedule
          && !this.#disposed
          && !this.#paused
          && !this.isScheduledOrActive(chatId)
          && this.#store.isChatMonitored(chatId)
          && (this.#store.state.chats[chatId]?.pending?.length ?? 0) > 0
        ) {
          this.schedule(chatId);
        }
      });
    this.#inflight.set(chatId, run);
    return run;
  }

  #resolveEffectiveWorker(chatId) {
    const cfg = this.#store.config;
    return resolveEffectiveWorker(cfg.chatWorkers?.[chatId], cfg.worker);
  }

  async applyLiveWorkerConfig(chatId) {
    const st = this.#store.state.chats[chatId];
    if (!st?.sessionId) return;
    await applyLiveWorkerConfig({
      harness: this.#harness,
      sessionId: st.sessionId,
      worker: this.#resolveEffectiveWorker(chatId),
      silentPermission: true,
    });
  }

  async #ensureWorkerSession(entry, { forceNew = false } = {}) {
    if (!forceNew && entry.sessionId && !this.#harness.isSessionArchived(entry.sessionId)) {
      return { sessionId: entry.sessionId, created: false };
    }
    const label = entry.title || entry.chatId.slice(-6);
    const sessionId = await provisionWorkerSession({
      harness: this.#harness,
      dshHome: this.#core.paths?.home,
      worker: this.#resolveEffectiveWorker(entry.chatId),
      title: label,
    });
    if (entry.sessionId && entry.sessionId !== sessionId) {
      this.#pendingInitialContext.delete(entry.sessionId);
    }
    this.#pendingInitialContext.add(sessionId);
    await this.#store.updateChatState(entry.chatId, () => ({ sessionId }));
    return { sessionId, created: true };
  }

  async #loadRecentContext(chatId, { reason = 'initial', syncWindow = null, toMs = null, excludeIds = [] } = {}) {
    if (!this.#recentMessagesHook) {
      return { ok: false, block: '', fetched: false };
    }
    try {
      const res = await this.#recentMessagesHook(chatId, {
        limit: MAX_RECENT_CONTEXT_MESSAGES,
        fromMs: null,
        toMs: toMs || null,
        excludeIds,
      });
      if (!res || res.ok !== true || !Array.isArray(res.messages)) {
        this.#logger.warn?.(
          `[feishu-im] avatar recent context fetch failed (${chatId}):`,
          res?.error || 'unavailable',
        );
        return { ok: false, block: '', fetched: true };
      }
      const excludeSet = new Set(excludeIds);
      const filtered = res.messages.filter((m) => m?.messageId && !excludeSet.has(m.messageId));
      return {
        ok: true,
        block: renderRecentContextBlock(filtered, { reason, syncWindow }),
        fetched: true,
      };
    } catch (err) {
      this.#logger.warn?.(
        `[feishu-im] avatar recent context fetch failed (${chatId}):`,
        err?.message || String(err),
      );
      return { ok: false, block: '', fetched: true };
    }
  }

  async #resumeForForcedFlush(chatId) {
    if (!this.#resumeHook) {
      throw new Error(`avatar resume hook is not configured for forced flush (${chatId})`);
    }
    await this.#resumeHook(chatId, { preservePending: true });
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
    const beforePreflight = this.#store.state.chats[chatId];
    if (!force && beforePreflight?.suspendedAt) {
      return { dispatched: 0, skipped: 'suspended' };
    }

    // 1. Pre-flight freshness check: catches Owner replies sent during the debounce blind window
    //    AND folds in extra colleague messages. Never blindly dispatch when unverifiable.
    if (!force && this.#preflightHook) {
      const pf = await this.#invokePreflight(chatId);
      if (pf.reason === 'suspended' || pf.suspended === true || pf.ownerSpoke === true) {
        return { dispatched: 0, skipped: 'suspended' };
      }
      if (pf.reason === 'not_monitored') {
        return { dispatched: 0, skipped: 'not_monitored' };
      }
      if (pf.status === 'backoff') {
        const delayMs = clampBackoffMs(pf.retryAfterMs);
        this.#lastErrors.set(chatId, pf.error || 'rate limit backoff');
        if (
          !this.#disposed
          && !this.#paused
          && this.#store.isChatMonitored(chatId)
          && (this.#store.state.chats[chatId]?.pending?.length ?? 0) > 0
        ) {
          this.#scheduleWithDelay(chatId, delayMs);
        }
        return { dispatched: 0, skipped: 'preflight_backoff', retryAfterMs: delayMs };
      }
      if (pf.status !== 'ok') {
        const msg = pf.error || pf.reason || 'preflight unavailable';
        this.#lastErrors.set(chatId, msg);
        const attempt = (this.#retryAttempts.get(chatId) ?? 0) + 1;
        this.#retryAttempts.set(chatId, attempt);
        this.#logger.warn?.(`[feishu-im] avatar preflight failed (${chatId}, attempt ${attempt}):`, msg);
        if (
          !this.#disposed
          && !this.#paused
          && attempt <= RETRY_BACKOFF_MS.length
          && this.#store.isChatMonitored(chatId)
          && (this.#store.state.chats[chatId]?.pending?.length ?? 0) > 0
        ) {
          this.#scheduleWithDelay(chatId, RETRY_BACKOFF_MS[attempt - 1]);
        }
        return { dispatched: 0, skipped: 'preflight_unavailable', error: msg, attempt };
      }
    }

    const entry = this.#store.state.chats[chatId];
    if (!entry) return { dispatched: 0 };
    if (!force && entry.suspendedAt) {
      return { dispatched: 0, skipped: 'suspended' };
    }
    if (entry.pending.length === 0) return { dispatched: 0 };

    const batch = entry.pending.slice(0, AVATAR_MAX_BATCH_SIZE);
    const batchIds = batch.map((m) => m.messageId);
    const batchIdSet = new Set(batchIds);
    const batchMaxMs = batch.reduce((max, m) => Math.max(max, Number(m.createTimeMs) || 0), 0);

    try {
      // Manual forced flush lifts suspension via shared `resumeChat` hook (preserving pending).
      if (force && entry.suspendedAt) {
        await this.#resumeForForcedFlush(chatId);
      }

      const liveEntry = this.#store.state.chats[chatId] ?? entry;
      const ensured = await this.#ensureWorkerSession(liveEntry);
      let { sessionId } = ensured;
      const pendingSync = (this.#store.state.chats[chatId] ?? liveEntry).pendingContextSync ?? null;
      const needsContext = ensured.created || this.#pendingInitialContext.has(sessionId) || Boolean(pendingSync);

      const [{ imageParts, imageNotes, attachedKeysByMsg }, quotedMap, initialContext] = await Promise.all([
        this.#loadBatchImages(batch),
        this.#loadBatchQuotes(batch),
        needsContext
          ? this.#loadRecentContext(chatId, {
            reason: pendingSync ? 'resume' : 'initial',
            syncWindow: pendingSync,
            toMs: batchMaxMs || pendingSync?.toMs || null,
            excludeIds: batchIds,
          })
          : Promise.resolve({ ok: false, block: '', fetched: false }),
      ]);
      let contextResult = initialContext;

      // Re-check suspension right before prompting in case Owner spoke or paused while loading media.
      const latestBeforePrompt = this.#store.state.chats[chatId];
      if (!force && latestBeforePrompt?.suspendedAt) {
        return { dispatched: 0, skipped: 'suspended' };
      }
      if (force && latestBeforePrompt?.suspendedAt) {
        await this.#resumeForForcedFlush(chatId);
      }

      const batchText = renderAvatarBatchText(batch, imageNotes, quotedMap, attachedKeysByMsg);
      const buildParts = (block) => [{ type: 'text', text: block ? `${block}\n\n${batchText}` : batchText }, ...imageParts];
      const digest = createHash('sha256').update(`${chatId}:${batchIds.join(',')}`).digest('hex').slice(0, 16);
      const requestId = `feishu-avatar-${digest}`;

      // Record Feishu-server `ownerSpokeAt` watermark (avoids local vs Feishu clock skew).
      const ownerWatermark = this.#store.state.chats[chatId]?.ownerSpokeAt ?? 0;
      this.#ownerSpokeWatermark.set(chatId, ownerWatermark);

      let syncToClear = pendingSync;
      try {
        await this.#harness.prompt(sessionId, buildParts(contextResult.block), { mode: 'queue', requestId });
      } catch (promptErr) {
        if (!isSessionNotFoundError(promptErr)) throw promptErr;
        // Auto-recover when the bound DSH Session was deleted (not archived) by the user.
        this.#logger.warn?.(`[feishu-im] avatar session missing (${sessionId}), recreating for ${chatId}`);
        ({ sessionId } = await this.#ensureWorkerSession(this.#store.state.chats[chatId] ?? liveEntry, { forceNew: true }));
        if (!contextResult.fetched) {
          const rebuildSync = this.#store.state.chats[chatId]?.pendingContextSync ?? pendingSync;
          syncToClear = rebuildSync;
          contextResult = await this.#loadRecentContext(chatId, {
            reason: rebuildSync ? 'resume' : 'initial',
            syncWindow: rebuildSync,
            toMs: batchMaxMs || rebuildSync?.toMs || null,
            excludeIds: batchIds,
          });
        }
        await this.#harness.prompt(sessionId, buildParts(contextResult.block), { mode: 'queue', requestId });
      }

      // Remove only the dispatched IDs; preserve any messages that arrived concurrently.
      // Clear initial-context marker after prompt succeeds; clear `pendingContextSync` only when
      // prompt succeeded AND context fetch returned `ok: true`.
      this.#pendingInitialContext.delete(sessionId);
      const now = this.#now();
      const shouldClearSync = Boolean(syncToClear && contextResult.ok);
      this.#lastErrors.delete(chatId);
      this.#retryAttempts.delete(chatId);
      await this.#store.updateChatState(chatId, (cur) => {
        const remaining = cur.pending.filter((m) => !batchIdSet.has(m.messageId));
        const patch = {
          pending: remaining,
          firstPendingAt: remaining.length > 0 ? (cur.firstPendingAt ?? now) : null,
          lastDispatchAt: now,
        };
        if (shouldClearSync && cur.pendingContextSync?.toMs === syncToClear.toMs) {
          patch.pendingContextSync = null;
        }
        return patch;
      });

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
    const ownerOpenId = this.#store.state.ownerOpenId || this.#core.userAuth?.status()?.user?.openId || '';
    const uniqueSkills = [...new Set(this.#core.configStore.boundSkills?.avatarDefault ?? [])];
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
    this.#outboundChains.clear();
    this.#sendingChats.clear();
    this.#recentSelfIds.clear();
    this.#manualTurns.clear();
    this.#lastTurnWasManual.clear();
    this.#ambiguousSelfSends.clear();
    this.#lastErrors.clear();
    this.#retryAttempts.clear();
    this.#ownerSpokeWatermark.clear();
    this.#pendingInitialContext.clear();
    this.#preflightHook = null;
    this.#resumeHook = null;
    this.#recentMessagesHook = null;
    this.#suspendSessionHook = null;
  }
}
