/**
 * User Message Poller for Feishu Avatar Auto-Reply.
 *
 * Architecture highlights:
 * - Zero-write-storm persistence: `lastPollAt`, `lastSuccessPollAt`, `lastError`, and mute cache
 *   stay in memory; `avatar-state.json` is written ONLY when durable state (`cursorMs`, `cursorIds`,
 *   `pending`, `recentIds`, `pendingContextSync`, `sessionId`, `title`, `suspendedAt`,
 *   `suspendReason`, `ownerSpokeAt`, or newly discovered `botP2pIds`) actually changes.
 * - Per-chat serialization (`store.withChatLock`) + Delta atomic state merge across `#pollChat`,
 *   `preflightChat`, `suspendChat`, `resumeChat`, `resumeAllSuspended`, and `removeGroup`.
 * - 3-way bounded concurrent polling with immediate 429 AbortController circuit-breaker,
 *   Rank-Diff + Top-3 hot P2P polling, in-batch parent sender map before API lookup, and
 *   persisted app/bot P2P filtering (`botP2pIds`, cap 200).
 * - Explicit Owner takeover suspend (distinguishing `owner_initiated` P2P starts from
 *   `owner_takeover` and `manual`): once a manual Owner message is detected, that chat is
 *   immediately suspended (`suspendedAt` persisted, `pending` cleared, timers cancelled, queued
 *   auto prompts evicted via `dispatcher.onChatSuspended`) and completely excluded from polling
 *   until explicitly resumed in the Console or DSH session window (in-flight turns are NOT cancelled).
 * - Server-anchored resume: `resumeChat` fetches the latest Feishu message (`ByCreateTimeDesc`,
 *   `page_size=1`) to anchor `cursorMs` / `resumedAt` / `cursorIds` / `recentIds` immune to local
 *   clock skew, and records `pendingContextSync` so the next dispatch injects recent conversation context.
 */
import {
  extractInteractiveCardText,
  extractMessageContent,
  stripCardImagePlaceholders,
} from '../core/message-codec.js';
import { assertNonControlPreset } from '../core/store.js';
import {
  AVATAR_MAX_BOT_P2P_IDS,
  AVATAR_MAX_CURSOR_IDS,
  AVATAR_MAX_GROUPS,
  AVATAR_MAX_PENDING_PER_CHAT,
  AVATAR_MAX_RECENT_IDS,
  AVATAR_SUSPEND_REASONS,
} from './avatar-store.js';

const ACTIVE_P2P_PAGE_SIZE = 30;
const MAX_POLL_PAGES = 3;
const POLL_CONCURRENCY = 3;
const MUTE_BATCH_SIZE = 100;
const MUTE_CACHE_TTL_MS = 3 * 60_000;
const HOT_CHAT_WINDOW_MS = 10 * 60_000;
const TOP_HOT_P2P_COUNT = 3;
const COLD_P2P_STRIDE = 6;
const WARM_GROUP_STRIDE = 1;
const MAX_PARENT_CACHE = 200;
const P2P_STATE_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const OWNER_INITIATED_RETENTION_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_P2P_STATE_ENTRIES = 100;
const DEFAULT_RECENT_LIMIT = 20;

const VALID_SUSPEND_REASONS = new Set(Object.values(AVATAR_SUSPEND_REASONS));
const MEDIA_ONLY_MSG_TYPES = new Set(['image', 'file', 'audio', 'media']);

function notConfiguredError(message) {
  return Object.assign(new Error(message), { code: 'not_configured' });
}

function isAbortError(err) {
  return Boolean(err && (err.name === 'AbortError' || err.code === 'ABORT_ERR'));
}

function parseRawContentJson(msg) {
  const raw = msg?.body?.content;
  if (!raw || typeof raw !== 'string') return null;
  try { return JSON.parse(raw); } catch { return null; }
}

function extractOwnerFingerprintPayload(msg, createTimeMs) {
  const msgType = String(msg?.msg_type ?? '').trim().toLowerCase();
  const extracted = extractMessageContent(msg);
  const imageKeys = Array.isArray(extracted.imageKeys) ? extracted.imageKeys : [];
  const fileKey = typeof extracted.fileKey === 'string' ? extracted.fileKey : '';
  let imageKey = msgType === 'image' ? (imageKeys[0] ?? '') : '';

  let text = '';
  if (!MEDIA_ONLY_MSG_TYPES.has(msgType)) {
    if (msgType === 'interactive') {
      const parsed = parseRawContentJson(msg);
      text = parsed
        ? stripCardImagePlaceholders(extractInteractiveCardText(parsed, '', 1200))
        : '';
      if (!text && imageKeys.length > 0) imageKey = imageKeys[0];
    } else if (msgType === 'post') {
      text = stripCardImagePlaceholders(extracted.text);
      if (!text && imageKeys.length > 0) imageKey = imageKeys[0];
    } else {
      text = extracted.text;
    }
  }

  return {
    createTimeMs,
    msgType,
    text,
    imageKey,
    imageKeys: imageKey && !imageKeys.includes(imageKey) ? [imageKey, ...imageKeys] : imageKeys,
    fileKey,
  };
}

function mergeCursorBoundary(curMs, curIds, nextMs, nextIds) {
  const aMs = curMs || 0;
  const bMs = nextMs || 0;
  if (bMs > aMs) {
    return {
      cursorMs: bMs,
      cursorIds: [...new Set(nextIds)].slice(-AVATAR_MAX_CURSOR_IDS),
    };
  }
  if (bMs === aMs && bMs > 0) {
    return {
      cursorMs: aMs,
      cursorIds: [...new Set([...(curIds ?? []), ...nextIds])].slice(-AVATAR_MAX_CURSOR_IDS),
    };
  }
  return {
    cursorMs: aMs,
    cursorIds: [...(curIds ?? [])].slice(-AVATAR_MAX_CURSOR_IDS),
  };
}

function isProtectedSuspend(st) {
  return Boolean(st?.suspendedAt && st.suspendReason !== AVATAR_SUSPEND_REASONS.OWNER_INITIATED);
}

function p2pLastTouchMs(st) {
  return Math.max(
    st?.suspendedAt || 0,
    st?.ownerSpokeAt || 0,
    st?.lastDispatchAt || 0,
    st?.cursorMs || 0,
  );
}

async function runWithConcurrency(items, concurrency, worker, shouldStop = () => false) {
  if (!items.length) return;
  let index = 0;
  const count = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: count }, async () => {
    while (!shouldStop()) {
      const current = index;
      if (current >= items.length) break;
      index += 1;
      await worker(items[current], current);
    }
  }));
}

function parseCreateTimeMs(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n < 1e12 ? n * 1000 : n;
}

function isRateLimitError(err) {
  return Boolean(
    err?.type === 'rate_limit'
    || err?.subtype === 'throttled'
    || err?.subtype === 'rate_limited'
    || err?.status === 429,
  );
}

function isMentioningOwner(msg, ownerOpenId) {
  if (!ownerOpenId || !Array.isArray(msg?.mentions)) return false;
  return msg.mentions.some((m) => m?.id?.open_id === ownerOpenId || m?.id === ownerOpenId);
}

function matchesKeywords(text, keywords) {
  if (!text || !Array.isArray(keywords) || keywords.length === 0) return false;
  const lower = text.toLowerCase();
  return keywords.some((kw) => kw && lower.includes(kw.toLowerCase()));
}

function mergePendingUnique(existing, added) {
  if (!added.length) return existing;
  const seen = new Set(existing.map((m) => m.messageId));
  const merged = [...existing];
  for (const item of added) {
    if (!seen.has(item.messageId)) {
      seen.add(item.messageId);
      merged.push(item);
    }
  }
  return merged.slice(-AVATAR_MAX_PENDING_PER_CHAT);
}

export class UserAvatarPoller {
  #core;
  #store;
  #dispatcher;
  #logger;
  #now;
  #setTimeout;
  #clearTimeout;
  #timer = null;
  #polling = false;
  #cycleSeq = 0;
  #backoffUntil = 0;
  #lastCycleAt = null;
  #lastCycleError = null;
  #telemetry = new Map();         // chatId -> { lastPollAt, lastSuccessPollAt, lastError, lastActivityAt }
  #prevP2pRanks = new Map();      // chatId -> previous ByActiveTimeDesc index
  #botP2pCache = new Set();       // non-peer P2P chatIds (app/bot & owner self-chat), persisted in state.botP2pIds
  #botP2pDirty = false;
  #selfCheckedP2p = new Set();    // chatIds matching ownerName already verified NOT to be self-P2P
  #muteCache = { muted: new Set(), checkedIds: new Set(), expiresAt: 0, warning: null };
  #parentSenderCache = new Map(); // messageId -> senderOpenId
  #stateListeners = new Set();    // (event) => void
  #disposed = false;

  constructor({
    core,
    store,
    dispatcher,
    logger = console,
    now = () => Date.now(),
    setTimeout: setTimeoutImpl = setTimeout,
    clearTimeout: clearTimeoutImpl = clearTimeout,
  }) {
    this.#core = core;
    this.#store = store;
    this.#dispatcher = dispatcher;
    this.#logger = logger;
    this.#now = now;
    this.#setTimeout = setTimeoutImpl;
    this.#clearTimeout = clearTimeoutImpl;

    this.#hydrateBotP2pCache();

    // Automatically wire poller hooks into the dispatcher so preflight, forced-flush resume,
    // and recent-context history fetches work out of the box (including direct unit tests).
    this.#dispatcher?.setPreflightHook?.((chatId) => this.preflightChat(chatId));
    this.#dispatcher?.setResumeHook?.((chatId, opts) => this.resumeChat(chatId, opts));
    this.#dispatcher?.setRecentMessagesHook?.((chatId, opts) => this.fetchRecentMessages(chatId, opts));
  }

  get store() { return this.#store; }
  get dispatcher() { return this.#dispatcher; }

  /** Subscribe to durable avatar state/config transitions for live UI sync. */
  onStateChange(listener) {
    if (typeof listener !== 'function') return () => {};
    this.#stateListeners.add(listener);
    return () => {
      this.#stateListeners.delete(listener);
    };
  }

  #emitStateChange(event) {
    if (this.#stateListeners.size === 0) return;
    const payload = { ...event, at: event.at ?? this.#now() };
    for (const listener of [...this.#stateListeners]) {
      try {
        listener(payload);
      } catch (err) {
        this.#logger.warn?.('[feishu-im] avatar state listener error:', err?.message || String(err));
      }
    }
  }

  start() {
    if (this.#disposed) return;
    this.#hydrateBotP2pCache();
    if (this.#store.config.enabled) {
      this.#dispatcher.resume();
      this.#scheduleNext(0);
    } else {
      this.#clearTimer();
    }
  }

  stop() {
    this.#dispatcher.pause();
    this.#clearTimer();
  }

  #clearTimer() {
    if (this.#timer) {
      this.#clearTimeout(this.#timer);
      this.#timer = null;
    }
  }

  #scheduleNext(delayMs = null) {
    this.#clearTimer();
    if (this.#disposed || !this.#store.config.enabled) return;
    const wait = delayMs !== null ? Math.max(0, delayMs) : this.#store.config.pollIntervalMs;
    this.#timer = this.#setTimeout(async () => {
      this.#timer = null;
      await this.pollOnce().catch(() => undefined);
      if (!this.#disposed && this.#store.config.enabled) {
        const now = this.#now();
        const nextDelay = this.#backoffUntil > now
          ? Math.max(this.#store.config.pollIntervalMs, this.#backoffUntil - now)
          : this.#store.config.pollIntervalMs;
        this.#scheduleNext(nextDelay);
      }
    }, wait);
    this.#timer?.unref?.();
  }

  #setTelemetry(chatId, patch) {
    const prev = this.#telemetry.get(chatId) ?? {};
    this.#telemetry.set(chatId, { ...prev, ...patch });
  }

  /** Return the epoch ms of the latest successful message poll for `chatId`, or `null`. */
  getLastSuccessPollAt(chatId) {
    return chatId ? (this.#telemetry.get(chatId)?.lastSuccessPollAt ?? null) : null;
  }

  #recordRateLimit(err) {
    const now = this.#now();
    const retrySec = Number(err?.retryAfterSeconds);
    const retryMs = Number.isFinite(retrySec) && retrySec > 0 ? retrySec * 1000 : 30_000;
    const until = now + retryMs;
    if (until > this.#backoffUntil) this.#backoffUntil = until;
    this.#lastCycleError = err?.message || 'rate limited';
    return {
      backoffUntil: this.#backoffUntil,
      retryAfterMs: Math.max(0, this.#backoffUntil - now),
    };
  }

  #hydrateBotP2pCache() {
    const persisted = this.#store.state?.botP2pIds;
    if (!Array.isArray(persisted) || persisted.length === 0) return;
    for (const id of persisted) {
      if (id) this.#botP2pCache.add(id);
    }
    while (this.#botP2pCache.size > AVATAR_MAX_BOT_P2P_IDS) {
      const oldest = this.#botP2pCache.values().next().value;
      if (oldest === undefined) break;
      this.#botP2pCache.delete(oldest);
    }
  }

  #markBotP2p(chatId) {
    if (!chatId || this.#botP2pCache.has(chatId)) return;
    this.#botP2pCache.add(chatId);
    while (this.#botP2pCache.size > AVATAR_MAX_BOT_P2P_IDS) {
      const oldest = this.#botP2pCache.values().next().value;
      if (oldest === undefined) break;
      this.#botP2pCache.delete(oldest);
    }
    this.#botP2pDirty = true;
  }

  async #flushBotP2pCache() {
    if (!this.#botP2pDirty || this.#disposed) return;
    const snapshot = [...this.#botP2pCache];
    this.#botP2pDirty = false;
    try {
      await this.#store.updateState((prev) => ({
        ...prev,
        botP2pIds: [...new Set([...(prev.botP2pIds ?? []), ...snapshot])].slice(-AVATAR_MAX_BOT_P2P_IDS),
      }));
    } catch {
      this.#botP2pDirty = true;
    }
  }

  async #notifyDispatcherSuspended(chatId) {
    if (typeof this.#dispatcher.onChatSuspended === 'function') {
      await Promise.resolve(this.#dispatcher.onChatSuspended(chatId)).catch(() => undefined);
    } else {
      this.#dispatcher.cancel?.(chatId);
    }
  }

  #resolveChatId(target) {
    if (typeof target === 'string') return target.trim();
    if (!target || typeof target !== 'object') return '';
    const chatId = typeof target.chatId === 'string' ? target.chatId.trim() : '';
    if (chatId) return chatId;
    const sessionId = typeof target.sessionId === 'string' ? target.sessionId.trim() : '';
    if (sessionId) return this.#store.findChatBySession(sessionId)?.chatId ?? '';
    return '';
  }

  async #ensureOwnerAligned() {
    const auth = this.#core.userAuth.status();
    const ownerOpenId = auth?.authorized ? (auth.user?.openId ?? '') : '';
    if (!ownerOpenId) return null;

    const storedOwner = this.#store.state.ownerOpenId;
    if (storedOwner && storedOwner !== ownerOpenId) {
      this.#dispatcher.pause();
      this.#telemetry.clear();
      this.#prevP2pRanks.clear();
      this.#botP2pCache.clear();
      this.#botP2pDirty = false;
      this.#selfCheckedP2p.clear();
      this.#muteCache = { muted: new Set(), checkedIds: new Set(), expiresAt: 0, warning: null };
      await this.#store.resetForOwner(ownerOpenId);
      if (this.#store.config.enabled) this.#dispatcher.resume();
      this.#emitStateChange({ type: 'owner_reset', chatId: null, sessionId: null });
    } else if (!storedOwner) {
      await this.#store.updateState((prev) => ({ ...prev, ownerOpenId }));
    }

    if (
      this.#store.config.directEnabled
      && this.#store.config.directOwnerOpenId
      && this.#store.config.directOwnerOpenId !== ownerOpenId
    ) {
      await this.#store.updateConfig((prev) => ({
        ...prev,
        directEnabled: false,
        directStartedAt: null,
        directOwnerOpenId: '',
      }));
    }
    return ownerOpenId;
  }

  async #fetchMutedChatIds(chatIds, { forceRefresh = false } = {}) {
    if (!this.#store.config.excludeMuted || !chatIds.length) {
      this.#muteCache.warning = null;
      return new Set();
    }
    const now = this.#now();
    const cacheValid = !forceRefresh && now < this.#muteCache.expiresAt;
    const toFetch = cacheValid
      ? chatIds.filter((id) => !this.#muteCache.checkedIds.has(id))
      : chatIds;

    if (cacheValid && toFetch.length === 0) {
      return this.#muteCache.muted;
    }

    const muted = cacheValid ? new Set(this.#muteCache.muted) : new Set();
    const checkedIds = cacheValid ? new Set(this.#muteCache.checkedIds) : new Set();
    let warning = cacheValid ? this.#muteCache.warning : null;

    for (let i = 0; i < toFetch.length; i += MUTE_BATCH_SIZE) {
      const slice = toFetch.slice(i, i + MUTE_BATCH_SIZE);
      try {
        const res = await this.#core.client.request({
          method: 'POST',
          path: '/open-apis/im/v1/chat_user_setting/batch_get_mute_status',
          data: { chat_ids: slice },
          identity: 'user',
        });
        for (const id of slice) checkedIds.add(id);
        const items = res?.data?.items ?? res?.data?.mute_statuses ?? [];
        for (const item of items) {
          const id = item?.chat_id;
          const isMuted = item?.is_muted === true || item?.mute === true || item?.muted === true;
          if (id && isMuted) muted.add(id);
        }
        warning = null;
      } catch (err) {
        warning = `免打扰查询不可用（${err?.message || '可能缺少 im:chat.user_setting:read'}）`;
        break;
      }
    }

    this.#muteCache = {
      muted,
      checkedIds,
      expiresAt: cacheValid ? this.#muteCache.expiresAt : now + MUTE_CACHE_TTL_MS,
      warning,
    };
    return muted;
  }

  async #isReplyToOwner(parentId, ownerOpenId, batchSenderMap = null, signal = undefined) {
    if (!parentId || !ownerOpenId) return false;
    if (batchSenderMap?.has(parentId)) {
      return batchSenderMap.get(parentId) === ownerOpenId;
    }
    if (this.#parentSenderCache.has(parentId)) {
      return this.#parentSenderCache.get(parentId) === ownerOpenId;
    }
    signal?.throwIfAborted?.();
    try {
      const res = await this.#core.client.request({
        method: 'GET',
        path: `/open-apis/im/v1/messages/${encodeURIComponent(parentId)}`,
        identity: 'user',
        ...(signal ? { signal } : {}),
      });
      const senderId = res?.data?.items?.[0]?.sender?.id ?? '';
      if (this.#parentSenderCache.size >= MAX_PARENT_CACHE) {
        this.#parentSenderCache.delete(this.#parentSenderCache.keys().next().value);
      }
      this.#parentSenderCache.set(parentId, senderId);
      return senderId === ownerOpenId;
    } catch (err) {
      if (isRateLimitError(err) || isAbortError(err) || signal?.aborted) throw err;
      return false;
    }
  }

  async #probeNonPeerP2p(chatId, ownerOpenId, botOpenId) {
    try {
      const info = await this.#core.client.request({
        method: 'GET',
        path: `/open-apis/im/v1/chats/${encodeURIComponent(chatId)}`,
        params: { user_id_type: 'open_id' },
        identity: 'user',
      });
      const d = info?.data ?? {};
      if (d.p2p_target_type && d.p2p_target_type !== 'user') return true;
      if (d.p2p_target_id) {
        if (d.p2p_target_id === ownerOpenId || (botOpenId && d.p2p_target_id === botOpenId)) return true;
        this.#selfCheckedP2p.add(chatId);
        return false;
      }
      if (d.user_count !== undefined && d.user_count !== null && d.user_count !== '') {
        if (Number(d.user_count) === 1) return true;
        if (Number(d.user_count) > 1) {
          this.#selfCheckedP2p.add(chatId);
          return false;
        }
      }
    } catch (err) {
      if (isRateLimitError(err) || isAbortError(err)) throw err;
    }
    try {
      const mem = await this.#core.client.request({
        method: 'GET',
        path: `/open-apis/im/v1/chats/${encodeURIComponent(chatId)}/members`,
        params: { member_id_type: 'open_id', page_size: 5 },
        identity: 'user',
      });
      const items = Array.isArray(mem?.data?.items) ? mem.data.items : [];
      if (items.length > 0) {
        if (!mem?.data?.has_more && items.length === 1 && items[0]?.member_id === ownerOpenId) return true;
        this.#selfCheckedP2p.add(chatId);
        return false;
      }
    } catch (err) {
      if (isRateLimitError(err) || isAbortError(err)) throw err;
    }
    return false;
  }

  async #discoverActiveP2P(ownerOpenId = '') {
    const botOpenId = this.#core.configStore.app?.botOpenId ?? '';
    const ownerName = (this.#core.userAuth.status()?.user?.name ?? '').trim();
    const res = await this.#core.client.request({
      method: 'GET',
      path: '/open-apis/im/v1/chats',
      params: {
        types: 'p2p',
        sort_type: 'ByActiveTimeDesc',
        page_size: ACTIVE_P2P_PAGE_SIZE,
      },
      identity: 'user',
    });
    const list = [];
    for (const c of (res?.data?.items ?? [])) {
      if (!c?.chat_id) continue;
      if (c.chat_status && c.chat_status !== 'normal') continue;
      if (c.p2p_target_type && c.p2p_target_type !== 'user') {
        this.#markBotP2p(c.chat_id);
        continue;
      }
      if ((botOpenId && c.p2p_target_id === botOpenId) || (ownerOpenId && c.p2p_target_id === ownerOpenId)) {
        this.#markBotP2p(c.chat_id);
        continue;
      }
      if (this.#botP2pCache.has(c.chat_id)) continue;
      const title = c.name ?? '';
      if (ownerOpenId && !c.p2p_target_id && ownerName && title.trim() === ownerName && !this.#selfCheckedP2p.has(c.chat_id)) {
        if (await this.#probeNonPeerP2p(c.chat_id, ownerOpenId, botOpenId)) {
          this.#markBotP2p(c.chat_id);
          continue;
        }
      }
      list.push({
        chatId: c.chat_id,
        chatType: 'p2p',
        title,
      });
    }
    return list;
  }

  #buildTargetForChatId(chatId) {
    const cfg = this.#store.config;
    const now = this.#now();
    const group = cfg.groups[chatId];
    if (group) {
      return {
        chatId: group.chatId,
        chatType: 'group',
        title: group.title,
        mode: group.mode,
        keywords: group.keywords,
        replyToBots: group.replyToBots,
        floorMs: group.addedAt,
      };
    }
    const st = this.#store.state.chats[chatId];
    const excluded = this.#botP2pCache.has(chatId) || this.#store.state.botP2pIds?.includes(chatId);
    if (st && st.chatType === 'p2p' && cfg.directEnabled && !excluded) {
      return {
        chatId,
        chatType: 'p2p',
        title: st.title,
        mode: 'all',
        keywords: [],
        replyToBots: false,
        floorMs: cfg.directStartedAt ?? st.cursorMs ?? now,
      };
    }
    return null;
  }

  #shouldPollTarget(target, now, forceAll) {
    const st = this.#store.state.chats[target.chatId];
    // Suspended chats are completely stopped from polling until explicitly resumed.
    if (st?.suspendedAt) return false;
    if (forceAll) return true;
    const tel = this.#telemetry.get(target.chatId);
    if (!tel?.lastPollAt) return true; // always poll once after startup
    if (st?.pending?.length > 0) return true;

    // P2P Rank-Diff hot detection: top-3 most recent chats and any chat that moved up in
    // `ByActiveTimeDesc` are polled immediately with 0 stride skip.
    if (target.chatType === 'p2p') {
      if (target.rankMovedUp || (typeof target.rank === 'number' && target.rank < TOP_HOT_P2P_COUNT)) {
        return true;
      }
    }

    const lastActivity = Math.max(st?.lastDispatchAt || 0, st?.cursorMs || 0, tel.lastActivityAt || 0);
    if (lastActivity > 0 && now - lastActivity <= HOT_CHAT_WINDOW_MS) return true;

    const stride = target.chatType === 'group' ? WARM_GROUP_STRIDE : COLD_P2P_STRIDE;
    return (this.#cycleSeq % stride) === 0;
  }

  /**
   * Lightweight single-chat freshness check used by AvatarDispatcher right before prompting
   * (eliminates debounce blind window) and before automatic outbound actions (blocks replies
   * and suspends the chat if the Owner already replied while the Worker was thinking).
   *
   * Never throws; returns a structured discriminated status (`ok` | `skipped` | `backoff` | `error`).
   */
  async preflightChat(chatId) {
    const cleanId = typeof chatId === 'string' ? chatId.trim() : '';
    const lastSuccess = this.getLastSuccessPollAt(cleanId);
    if (this.#disposed) {
      return { status: 'skipped', ok: false, skipped: true, reason: 'disposed', lastSuccessPollAt: lastSuccess };
    }
    if (!cleanId) {
      return { status: 'skipped', ok: false, skipped: true, reason: 'invalid_chat', lastSuccessPollAt: null };
    }
    const st = this.#store.state.chats[cleanId];
    if (st?.suspendedAt) {
      return {
        status: 'skipped',
        ok: false,
        skipped: true,
        reason: 'suspended',
        suspended: true,
        suspendedAt: st.suspendedAt,
        suspendReason: st.suspendReason ?? AVATAR_SUSPEND_REASONS.OWNER_TAKEOVER,
        lastSuccessPollAt: lastSuccess,
      };
    }
    const now = this.#now();
    if (now < this.#backoffUntil) {
      return {
        status: 'backoff',
        ok: false,
        skipped: true,
        reason: 'backoff',
        backoffUntil: this.#backoffUntil,
        retryAfterMs: Math.max(0, this.#backoffUntil - now),
        lastSuccessPollAt: lastSuccess,
      };
    }
    let ownerOpenId;
    try {
      ownerOpenId = await this.#ensureOwnerAligned();
    } catch (err) {
      return {
        status: 'error',
        ok: false,
        skipped: true,
        reason: 'poll_failed',
        error: err?.message || String(err),
        retryAfterMs: null,
        lastSuccessPollAt: this.getLastSuccessPollAt(cleanId),
      };
    }
    if (!ownerOpenId) {
      return {
        status: 'skipped',
        ok: false,
        skipped: true,
        reason: 'user_not_authorized',
        lastSuccessPollAt: this.getLastSuccessPollAt(cleanId),
      };
    }
    const target = this.#buildTargetForChatId(cleanId);
    if (!target) {
      return {
        status: 'skipped',
        ok: false,
        skipped: true,
        reason: 'not_monitored',
        lastSuccessPollAt: this.getLastSuccessPollAt(cleanId),
      };
    }
    try {
      const res = await this.#pollChat(target, ownerOpenId, { skipSchedule: true });
      await this.#flushBotP2pCache();
      const after = this.#store.state.chats[cleanId];
      if (res.skipped) {
        return {
          status: 'skipped',
          ok: false,
          skipped: true,
          reason: res.reason ?? (res.suspended ? 'suspended' : 'not_monitored'),
          ...(res.suspended ? {
            suspended: true,
            suspendedAt: after?.suspendedAt ?? null,
            suspendReason: after?.suspendReason ?? AVATAR_SUSPEND_REASONS.OWNER_TAKEOVER,
          } : {}),
          lastSuccessPollAt: this.getLastSuccessPollAt(cleanId),
        };
      }
      return {
        status: 'ok',
        ok: true,
        skipped: false,
        addedCount: res.addedCount,
        ownerSpoke: res.ownerSpoke,
        suspended: res.suspended,
        suspendedAt: after?.suspendedAt ?? null,
        suspendReason: after?.suspendedAt ? (after.suspendReason ?? AVATAR_SUSPEND_REASONS.OWNER_TAKEOVER) : null,
        lastSuccessPollAt: this.getLastSuccessPollAt(cleanId) ?? this.#now(),
      };
    } catch (err) {
      if (isRateLimitError(err)) {
        const { backoffUntil, retryAfterMs } = this.#recordRateLimit(err);
        this.#setTelemetry(cleanId, {
          lastPollAt: this.#now(),
          lastError: err?.message || String(err),
        });
        return {
          status: 'backoff',
          ok: false,
          skipped: true,
          reason: 'rate_limit',
          backoffUntil,
          retryAfterMs,
          error: err?.message || String(err),
          lastSuccessPollAt: this.getLastSuccessPollAt(cleanId),
        };
      }
      this.#setTelemetry(cleanId, {
        lastPollAt: this.#now(),
        lastError: err?.message || String(err),
      });
      return {
        status: 'error',
        ok: false,
        skipped: true,
        reason: 'poll_failed',
        error: err?.message || String(err),
        retryAfterMs: null,
        lastSuccessPollAt: this.getLastSuccessPollAt(cleanId),
      };
    }
  }

  /**
   * Fetch up to `limit` recent non-deleted, non-system messages for `chatId` (sorted ascending
   * chronologically) to provide read-only background context on fresh sessions and after resume.
   */
  async fetchRecentMessages(chatId, {
    limit = DEFAULT_RECENT_LIMIT,
    fromMs = null,
    toMs = null,
    excludeIds = [],
  } = {}) {
    const cleanId = typeof chatId === 'string' ? chatId.trim() : '';
    if (!cleanId) return { ok: false, messages: [], error: 'invalid_chat', rateLimited: false };
    if (this.#disposed) return { ok: false, messages: [], error: 'disposed', rateLimited: false };
    if (this.#now() < this.#backoffUntil) {
      return { ok: false, messages: [], error: 'backoff', rateLimited: true };
    }

    const safeLimit = Math.min(50, Math.max(1, Math.round(Number(limit) || DEFAULT_RECENT_LIMIT)));
    const excludeList = excludeIds instanceof Set ? [...excludeIds] : (Array.isArray(excludeIds) ? excludeIds : []);
    const excludeSet = new Set(
      excludeList.map((id) => (typeof id === 'string' ? id.trim() : '')).filter(Boolean),
    );
    const rawFrom = Number.isFinite(Number(fromMs)) && Number(fromMs) > 0 ? Number(fromMs) : null;
    const to = Number.isFinite(Number(toMs)) && Number(toMs) > 0 ? Number(toMs) : null;
    const from = rawFrom !== null && (to === null || rawFrom <= to) ? rawFrom : null;
    const pageSize = Math.min(50, Math.max(safeLimit, safeLimit + Math.min(excludeSet.size, 20) + 5));

    try {
      const res = await this.#core.client.request({
        method: 'GET',
        path: '/open-apis/im/v1/messages',
        params: {
          container_id_type: 'chat',
          container_id: cleanId,
          sort_type: 'ByCreateTimeDesc',
          page_size: pageSize,
          with_sender_name: true,
          card_msg_content_type: 'raw_card_content',
          ...(from !== null ? { start_time: String(Math.floor(Math.max(0, from - 1000) / 1000)) } : {}),
          ...(to !== null ? { end_time: String(Math.ceil((to + 1000) / 1000)) } : {}),
        },
        identity: 'user',
      });
      const ownerOpenId = this.#store.state.ownerOpenId
        || this.#core.userAuth?.status?.()?.user?.openId
        || '';
      const rawItems = Array.isArray(res?.data?.items) ? res.data.items : [];
      const seen = new Set();
      const normalized = [];
      for (const msg of rawItems) {
        const msgId = typeof msg?.message_id === 'string' ? msg.message_id.trim() : '';
        if (!msgId || seen.has(msgId) || msg?.deleted || msg?.msg_type === 'system') continue;
        if (excludeSet.has(msgId)) continue;
        const createTimeMs = parseCreateTimeMs(msg?.create_time);
        if (from !== null && createTimeMs > 0 && createTimeMs < from) continue;
        if (to !== null && createTimeMs > 0 && createTimeMs > to) continue;
        seen.add(msgId);
        const senderId = msg?.sender?.id ?? '';
        const senderType = msg?.sender?.sender_type ?? 'user';
        const senderName = msg?.sender?.sender_name ?? msg?.sender?.name ?? '';
        if (senderId && senderName) {
          this.#core.contactCache?.prime?.(senderId, senderName);
        }
        const { text, imageKeys } = extractMessageContent(msg, { includeKeys: true });
        normalized.push({
          messageId: msgId,
          createTimeMs,
          senderId,
          senderName,
          senderType,
          isOwner: Boolean(ownerOpenId && senderId && senderId === ownerOpenId),
          msgType: msg?.msg_type ?? 'text',
          text,
          imageKeys,
          parentId: msg?.parent_id ?? null,
        });
      }
      normalized.sort((a, b) => a.createTimeMs - b.createTimeMs);
      const messages = normalized.length > safeLimit ? normalized.slice(-safeLimit) : normalized;
      return { ok: true, messages };
    } catch (err) {
      const rateLimited = isRateLimitError(err);
      if (rateLimited) this.#recordRateLimit(err);
      return {
        ok: false,
        messages: [],
        error: err?.message || String(err),
        rateLimited,
      };
    }
  }

  async pollOnce({ forceAll = false } = {}) {
    if (this.#disposed || this.#polling || !this.#store.config.enabled) {
      const reason = this.#disposed ? 'disposed' : (this.#polling ? 'already_polling' : 'disabled');
      return { skipped: true, reason };
    }
    const now = this.#now();
    if (now < this.#backoffUntil) {
      return { skipped: true, backoffUntil: this.#backoffUntil };
    }

    this.#polling = true;
    this.#cycleSeq += 1;
    this.#lastCycleError = null;
    this.#hydrateBotP2pCache();
    let polledChats = 0;
    let queuedMessages = 0;
    let rateLimited = false;

    try {
      const ownerOpenId = await this.#ensureOwnerAligned();
      if (!ownerOpenId) {
        return { skipped: true, reason: 'user_not_authorized' };
      }

      const cfg = this.#store.config;
      const targets = [];

      // 1. Active human P2P chats (single sorted request + Rank-Diff hot detection)
      let activeP2pIds = null;
      if (cfg.directEnabled) {
        try {
          const p2p = await this.#discoverActiveP2P(ownerOpenId);
          activeP2pIds = new Set(p2p.map((item) => item.chatId));
          const hadPrevRanks = this.#prevP2pRanks.size > 0;
          const nextRanks = new Map();
          p2p.forEach((item, rank) => {
            nextRanks.set(item.chatId, rank);
            const prevRank = this.#prevP2pRanks.get(item.chatId);
            const rankMovedUp = hadPrevRanks && (prevRank === undefined || rank < prevRank);
            targets.push({
              chatId: item.chatId,
              chatType: 'p2p',
              title: item.title,
              mode: 'all',
              keywords: [],
              replyToBots: false,
              floorMs: cfg.directStartedAt ?? now,
              rank,
              rankMovedUp,
            });
          });
          this.#prevP2pRanks = nextRanks;
        } catch (err) {
          if (isRateLimitError(err)) {
            this.#recordRateLimit(err);
            return { polledChats: 0, queuedMessages: 0, rateLimited: true };
          }
          this.#lastCycleError = err?.message || String(err);
        }
      }

      // 2. Monitored groups
      for (const group of Object.values(cfg.groups)) {
        targets.push({
          chatId: group.chatId,
          chatType: 'group',
          title: group.title,
          mode: group.mode,
          keywords: group.keywords,
          replyToBots: group.replyToBots,
          floorMs: group.addedAt,
        });
      }

      // Filter out suspended chats before batch mute checks so they cause zero API calls.
      const activeTargets = targets.filter((t) => !this.#store.isChatSuspended(t.chatId));
      if (!activeTargets.length) {
        if (activeP2pIds) await this.#pruneDormantP2pStates(activeP2pIds);
        this.#lastCycleAt = this.#now();
        return { polledChats: 0, queuedMessages: 0 };
      }

      // 3. Cached batch mute filter (100/req, 3m TTL, fetches newly-seen chatIds immediately)
      const mutedSet = await this.#fetchMutedChatIds(activeTargets.map((t) => t.chatId), { forceRefresh: forceAll });

      // 4. Tiered 3-way bounded concurrent per-chat incremental polling (abort remaining on 429)
      const dueTargets = activeTargets.filter(
        (t) => !mutedSet.has(t.chatId) && this.#shouldPollTarget(t, now, forceAll),
      );
      const cycleAbort = new AbortController();
      const shouldStop = () => rateLimited || cycleAbort.signal.aborted || this.#disposed || !this.#store.config.enabled;

      await runWithConcurrency(dueTargets, POLL_CONCURRENCY, async (target) => {
        if (shouldStop()) return;
        try {
          const res = await this.#pollChat(target, ownerOpenId, { signal: cycleAbort.signal });
          if (!res.skipped) {
            polledChats += 1;
            queuedMessages += res.addedCount;
          }
        } catch (err) {
          if (isRateLimitError(err)) {
            rateLimited = true;
            this.#recordRateLimit(err);
            cycleAbort.abort();
            return;
          }
          if (cycleAbort.signal.aborted || isAbortError(err)) {
            return;
          }
          this.#setTelemetry(target.chatId, {
            lastPollAt: this.#now(),
            lastError: err?.message || String(err),
          });
        }
      }, shouldStop);

      if (activeP2pIds && !this.#disposed) {
        await this.#pruneDormantP2pStates(activeP2pIds);
      }

      this.#lastCycleAt = this.#now();
      return {
        polledChats,
        queuedMessages,
        ...(rateLimited ? { rateLimited: true } : {}),
      };
    } finally {
      await this.#flushBotP2pCache();
      this.#polling = false;
    }
  }

  async #pruneDormantP2pStates(activeP2pIds) {
    const cfg = this.#store.config;
    const now = this.#now();
    const p2pEntries = Object.values(this.#store.state.chats).filter(
      (st) => st.chatType === 'p2p' && !cfg.groups[st.chatId],
    );
    if (p2pEntries.length === 0) return;

    const toDelete = new Set();
    for (const st of p2pEntries) {
      // Immediately drop quarantined bot/self P2P entries (even if previously suspended) when they have no Worker session.
      if (this.#botP2pCache.has(st.chatId) && !st.sessionId && st.pending.length === 0 && !cfg.chatWorkers?.[st.chatId]) {
        toDelete.add(st.chatId);
        continue;
      }
      // Permanently protect `owner_takeover` & `manual` suspensions — deleting them would silently resume!
      // Dormant `owner_initiated` entries outside Top-30 may be pruned after 14d to avoid unbounded state growth.
      if (isProtectedSuspend(st) || st.pending.length > 0 || cfg.chatWorkers?.[st.chatId]) continue;
      if (!st.suspendedAt && !st.sessionId && st.recentIds.length === 0 && !st.lastDispatchAt) {
        toDelete.add(st.chatId);
        continue;
      }
      if (activeP2pIds.has(st.chatId)) continue;
      const lastTouch = p2pLastTouchMs(st);
      const retention = st.suspendReason === AVATAR_SUSPEND_REASONS.OWNER_INITIATED
        ? OWNER_INITIATED_RETENTION_MS
        : P2P_STATE_RETENTION_MS;
      if (lastTouch > 0 && now - lastTouch > retention) {
        toDelete.add(st.chatId);
      }
    }

    const remaining = p2pEntries.filter((st) => !toDelete.has(st.chatId));
    if (remaining.length > MAX_P2P_STATE_ENTRIES) {
      remaining.sort((a, b) => p2pLastTouchMs(b) - p2pLastTouchMs(a));
      for (const st of remaining.slice(MAX_P2P_STATE_ENTRIES)) {
        if (!isProtectedSuspend(st) && !activeP2pIds.has(st.chatId) && st.pending.length === 0 && !cfg.chatWorkers?.[st.chatId]) {
          toDelete.add(st.chatId);
        }
      }
    }

    if (toDelete.size === 0) return;
    let prunedAny = false;
    await this.#store.updateState((prev) => {
      const chats = { ...prev.chats };
      let changed = false;
      for (const id of toDelete) {
        const cur = chats[id];
        const isExcluded = this.#botP2pCache.has(id);
        if (!cur || cur.pending.length > 0) continue;
        if (!isExcluded && isProtectedSuspend(cur)) continue;
        if (isExcluded && cur.sessionId) continue;
        delete chats[id];
        this.#telemetry.delete(id);
        changed = true;
      }
      prunedAny = changed;
      return changed ? { ...prev, chats } : prev;
    }).catch(() => undefined);
    if (prunedAny) {
      this.#emitStateChange({ type: 'config_updated', chatId: null, sessionId: null });
    }
  }

  async #fetchChatMessagesSince(chatId, startSec, signal = undefined) {
    const all = [];
    let pageToken = '';
    for (let page = 0; page < MAX_POLL_PAGES; page += 1) {
      signal?.throwIfAborted?.();
      const res = await this.#core.client.request({
        method: 'GET',
        path: '/open-apis/im/v1/messages',
        params: {
          container_id_type: 'chat',
          container_id: chatId,
          start_time: startSec,
          sort_type: 'ByCreateTimeAsc',
          page_size: 50,
          with_sender_name: true,
          card_msg_content_type: 'raw_card_content',
          ...(pageToken ? { page_token: pageToken } : {}),
        },
        identity: 'user',
        ...(signal ? { signal } : {}),
      });
      const items = res?.data?.items ?? [];
      all.push(...items);
      if (!res?.data?.has_more || !res?.data?.page_token) break;
      pageToken = res.data.page_token;
    }
    return all.sort((a, b) => parseCreateTimeMs(a?.create_time) - parseCreateTimeMs(b?.create_time));
  }

  async #pollChat(target, ownerOpenId, { skipSchedule = false, signal = undefined } = {}) {
    const locked = await this.#store.withChatLock(target.chatId, async () => {
      signal?.throwIfAborted?.();
      const now = this.#now();
      const existing = this.#store.state.chats[target.chatId];
      if (existing?.suspendedAt) {
        return { addedCount: 0, ownerSpoke: false, suspended: true, skipped: true, reason: 'suspended' };
      }
      const configuredBefore = target.chatType === 'group'
        ? Boolean(this.#store.config.groups[target.chatId])
        : this.#store.config.directEnabled;
      if (!configuredBefore) {
        return { addedCount: 0, ownerSpoke: false, suspended: false, skipped: true, reason: 'not_monitored' };
      }

      const preFetchFloor = Math.max(target.floorMs ?? 0, existing?.resumedAt ?? 0);
      const preFetchCursor = Math.max(existing?.cursorMs ?? 0, preFetchFloor);
      const startSec = String(Math.floor(Math.max(0, preFetchCursor - 1000) / 1000));

      const rawItems = await this.#fetchChatMessagesSince(target.chatId, startSec, signal);
      signal?.throwIfAborted?.();

      // Re-read live state and config after network I/O so concurrent writes (`recordSelfMessage`,
      // `resumeChat`, `suspendChat`, `removeGroup`) are respected.
      const live = this.#store.state.chats[target.chatId];
      if (live?.suspendedAt) {
        return { addedCount: 0, ownerSpoke: false, suspended: true, skipped: true, reason: 'suspended' };
      }
      const configuredAfter = target.chatType === 'group'
        ? Boolean(this.#store.config.groups[target.chatId])
        : this.#store.config.directEnabled;
      if (!configuredAfter) {
        return { addedCount: 0, ownerSpoke: false, suspended: false, skipped: true, reason: 'not_monitored' };
      }

      const effectiveFloor = Math.max(target.floorMs ?? 0, live?.resumedAt ?? 0);
      const liveCursorMs = live?.cursorMs ?? 0;
      const seenSet = new Set([...(live?.recentIds ?? []), ...(live?.cursorIds ?? [])]);
      const batchSenderMap = new Map();
      for (const item of rawItems) {
        if (item?.message_id && item?.sender?.id) {
          batchSenderMap.set(item.message_id, item.sender.id);
        }
      }

      const newRecentIds = [];
      let nextCursorMs = Math.max(liveCursorMs, effectiveFloor);
      let nextCursorIds = liveCursorMs >= effectiveFloor ? [...(live?.cursorIds ?? [])] : [];
      const trackCursor = (createMs, msgId) => {
        if (createMs > nextCursorMs) {
          nextCursorMs = createMs;
          nextCursorIds = [msgId];
        } else if (createMs === nextCursorMs && createMs > 0) {
          if (!nextCursorIds.includes(msgId)) nextCursorIds.push(msgId);
        }
      };

      let addedPending = [];
      let suspendedByOwner = false;
      let ownerSuspendReason = AVATAR_SUSPEND_REASONS.OWNER_TAKEOVER;
      let suspendedAtMs = null;
      let maxOwnerSpokeAt = live?.ownerSpokeAt ?? 0;
      let stateMutated = false;
      let sawAppMessage = false;
      let sawHumanMessage = false;

      for (const msg of rawItems) {
        const msgId = msg?.message_id;
        if (!msgId || msg?.deleted || msg?.msg_type === 'system') continue;
        const createMs = parseCreateTimeMs(msg?.create_time);
        if (createMs && createMs < effectiveFloor) continue;
        if (seenSet.has(msgId) || this.#dispatcher.isSelfMessage?.(target.chatId, msgId)) continue;

        const senderId = msg?.sender?.id ?? '';
        const senderType = msg?.sender?.sender_type ?? 'user';
        const senderName = msg?.sender?.sender_name ?? msg?.sender?.name ?? '';
        const msgAt = createMs || now;

        // Owner takeover: defer only while Avatar's own send is in flight; otherwise suspend this chat
        // immediately, discard all un-dispatched pending messages, and stop monitoring until manually resumed.
        if (senderId && senderId === ownerOpenId) {
          if (this.#dispatcher.isSendingTo?.(target.chatId)) {
            break;
          }
          const fp = extractOwnerFingerprintPayload(msg, msgAt);
          if (this.#dispatcher.consumeAmbiguousSelfSend?.(target.chatId, fp)) {
            seenSet.add(msgId);
            newRecentIds.push(msgId);
            trackCursor(createMs, msgId);
            stateMutated = true;
            continue;
          }
          seenSet.add(msgId);
          newRecentIds.push(msgId);
          trackCursor(createMs, msgId);
          if (!suspendedByOwner) {
            const isOwnerInitiated = target.chatType === 'p2p'
              && !live?.sessionId
              && !(live?.pending?.length > 0)
              && addedPending.length === 0;
            ownerSuspendReason = isOwnerInitiated
              ? AVATAR_SUSPEND_REASONS.OWNER_INITIATED
              : AVATAR_SUSPEND_REASONS.OWNER_TAKEOVER;
            suspendedByOwner = true;
            suspendedAtMs = msgAt;
          }
          addedPending = [];
          if (msgAt > maxOwnerSpokeAt) maxOwnerSpokeAt = msgAt;
          stateMutated = true;
          continue;
        }

        // Once Owner took over in this batch, advance cursor/dedup for any trailing items without queueing.
        if (suspendedByOwner) {
          seenSet.add(msgId);
          newRecentIds.push(msgId);
          trackCursor(createMs, msgId);
          stateMutated = true;
          continue;
        }

        if (senderType === 'app' && !target.replyToBots) {
          sawAppMessage = true;
          if (target.chatType === 'group' || live?.sessionId) {
            seenSet.add(msgId);
            newRecentIds.push(msgId);
            trackCursor(createMs, msgId);
            stateMutated = true;
          }
          continue;
        }

        sawHumanMessage = true;
        if (senderId && senderName) {
          this.#core.contactCache?.prime?.(senderId, senderName);
        }

        const { text, imageKeys } = extractMessageContent(msg, { includeKeys: true });

        seenSet.add(msgId);
        newRecentIds.push(msgId);
        trackCursor(createMs, msgId);
        stateMutated = true;

        let triggered = target.mode === 'all';
        if (!triggered && (target.mode === 'mention' || target.mode === 'keyword')) {
          if (target.mode === 'keyword' && matchesKeywords(text, target.keywords)) {
            triggered = true;
          } else if (isMentioningOwner(msg, ownerOpenId)) {
            triggered = true;
          } else if (msg?.parent_id && await this.#isReplyToOwner(msg.parent_id, ownerOpenId, batchSenderMap, signal)) {
            triggered = true;
          }
        }

        if (triggered) {
          addedPending.push({
            messageId: msgId,
            createTimeMs: msgAt,
            senderId,
            senderName,
            senderType,
            msgType: msg?.msg_type ?? 'text',
            text,
            imageKeys,
            parentId: msg?.parent_id ?? null,
          });
        }
      }

      const doneAt = this.#now();

      // Detect and suppress leaked app/bot P2P chats so they never persist or waste future polls.
      if (target.chatType === 'p2p' && !target.replyToBots && sawAppMessage && !sawHumanMessage && !suspendedByOwner && !live?.sessionId) {
        this.#markBotP2p(target.chatId);
        this.#setTelemetry(target.chatId, { lastPollAt: doneAt, lastSuccessPollAt: doneAt, lastError: null });
        return { addedCount: 0, ownerSpoke: false, suspended: false };
      }

      this.#setTelemetry(target.chatId, {
        lastPollAt: doneAt,
        lastSuccessPollAt: doneAt,
        lastError: null,
        ...(stateMutated ? { lastActivityAt: Math.max(nextCursorMs, doneAt) } : {}),
      });

      const titleChanged = Boolean(target.title && live && live.title !== target.title);
      const shouldPersist = stateMutated || titleChanged;
      if (shouldPersist) {
        await this.#store.updateChatState(target.chatId, (cur) => {
          const mergedRecent = [...new Set([...cur.recentIds, ...newRecentIds])].slice(-AVATAR_MAX_RECENT_IDS);
          const mergedCursor = mergeCursorBoundary(cur.cursorMs, cur.cursorIds, nextCursorMs, nextCursorIds);
          const mergedOwnerSpokeAt = maxOwnerSpokeAt > 0
            ? Math.max(cur.ownerSpokeAt || 0, maxOwnerSpokeAt)
            : cur.ownerSpokeAt;

          if (cur.suspendedAt || suspendedByOwner) {
            const effectiveReason = cur.suspendReason ?? (
              ownerSuspendReason === AVATAR_SUSPEND_REASONS.OWNER_INITIATED && (cur.sessionId || cur.pending.length > 0)
                ? AVATAR_SUSPEND_REASONS.OWNER_TAKEOVER
                : ownerSuspendReason
            );
            return {
              chatType: target.chatType,
              title: target.title || cur.title || '',
              cursorMs: mergedCursor.cursorMs,
              cursorIds: mergedCursor.cursorIds,
              recentIds: mergedRecent,
              pending: [],
              firstPendingAt: null,
              pendingContextSync: null,
              ownerSpokeAt: mergedOwnerSpokeAt || null,
              suspendedAt: cur.suspendedAt ?? suspendedAtMs ?? doneAt,
              suspendReason: effectiveReason,
            };
          }

          const mergedPending = mergePendingUnique(cur.pending, addedPending);
          return {
            chatType: target.chatType,
            title: target.title || cur.title || '',
            cursorMs: mergedCursor.cursorMs,
            cursorIds: mergedCursor.cursorIds,
            recentIds: mergedRecent,
            pending: mergedPending,
            firstPendingAt: mergedPending.length > 0 ? (cur.firstPendingAt ?? doneAt) : null,
            ownerSpokeAt: mergedOwnerSpokeAt || null,
          };
        });
      }

      const afterState = this.#store.state.chats[target.chatId];
      const isSuspendedAfter = Boolean(afterState?.suspendedAt);
      const afterPending = afterState?.pending?.length ?? 0;
      const addedCount = isSuspendedAfter ? 0 : addedPending.length;

      if (isSuspendedAfter) {
        this.#dispatcher.cancel(target.chatId);
      } else if (!skipSchedule) {
        if (
          addedCount > 0
          || (
            afterPending > 0
            && !this.#dispatcher.isScheduledOrActive?.(target.chatId)
            && !this.#dispatcher.hasExhaustedRetries?.(target.chatId)
          )
        ) {
          this.#dispatcher.schedule(target.chatId);
        }
      }

      return {
        addedCount,
        ownerSpoke: suspendedByOwner,
        suspended: isSuspendedAfter,
        notifySuspended: Boolean(suspendedByOwner && !live?.suspendedAt && isSuspendedAfter),
        sessionId: afterState?.sessionId ?? null,
        suspendReason: afterState?.suspendReason ?? ownerSuspendReason,
      };
    });

    if (locked.notifySuspended) {
      await this.#notifyDispatcherSuspended(target.chatId);
      this.#emitStateChange({
        type: 'suspended',
        chatId: target.chatId,
        sessionId: locked.sessionId,
        reason: locked.suspendReason,
      });
    }

    return {
      addedCount: locked.addedCount,
      ownerSpoke: locked.ownerSpoke,
      suspended: locked.suspended,
      ...(locked.skipped ? { skipped: true, reason: locked.reason } : {}),
    };
  }

  // ==================== MANAGEMENT OPERATIONS ====================

  #metaForChat(chatId, st) {
    const group = this.#store.config.groups[chatId];
    if (group) {
      return {
        chatType: 'group',
        title: group.title,
        mode: group.mode,
        keywords: [...group.keywords],
        replyToBots: group.replyToBots,
      };
    }
    return {
      chatType: st?.chatType === 'group' ? 'group' : 'p2p',
      title: st?.title ?? '',
      mode: 'all',
      keywords: [],
      replyToBots: false,
    };
  }

  #buildChatStatusRow(chatId, meta, st, configuredOverride = undefined) {
    const cfg = this.#store.config;
    const tel = this.#telemetry.get(chatId);
    const disp = this.#dispatcher.status(chatId);
    const configured = configuredOverride !== undefined
      ? Boolean(configuredOverride)
      : this.#store.isChatConfigured(chatId);
    const pendingCount = st?.pending?.length ?? 0;
    const lastActivityAt = Math.max(
      st?.lastDispatchAt || 0,
      st?.suspendedAt || 0,
      st?.cursorMs || 0,
      st?.firstPendingAt || 0,
      tel?.lastActivityAt || 0,
    ) || null;
    const suspendedAt = st?.suspendedAt ?? null;
    return {
      chatId,
      chatType: meta.chatType,
      title: meta.title || st?.title || '',
      mode: meta.mode,
      keywords: meta.keywords,
      replyToBots: meta.replyToBots,
      configured,
      worker: cfg.chatWorkers?.[chatId] ?? null,
      sessionId: st?.sessionId ?? null,
      pendingCount,
      lastPollAt: tel?.lastPollAt ?? null,
      lastSuccessPollAt: tel?.lastSuccessPollAt ?? null,
      lastDispatchAt: st?.lastDispatchAt ?? null,
      lastActivityAt,
      lastError: disp.lastError || tel?.lastError || null,
      retryCount: disp.retryCount ?? 0,
      dispatching: disp.dispatching,
      scheduledAt: disp.scheduledAt,
      suspended: Boolean(suspendedAt),
      suspendedAt,
      suspendReason: suspendedAt ? (st?.suspendReason ?? AVATAR_SUSPEND_REASONS.OWNER_TAKEOVER) : null,
    };
  }

  /** Lightweight single-session status lookup for the DSH conversation window. */
  sessionStatus(sessionId) {
    const cleanSid = typeof sessionId === 'string' ? sessionId.trim() : '';
    if (!cleanSid) {
      return { isAvatarSession: false, configured: false, enabled: false, chat: null };
    }
    const st = this.#store.findChatBySession(cleanSid);
    if (!st) {
      return { isAvatarSession: false, configured: false, enabled: false, chat: null };
    }
    const cfg = this.#store.config;
    const configured = this.#store.isChatConfigured(st.chatId);
    return {
      isAvatarSession: true,
      configured,
      enabled: cfg.enabled && configured,
      chat: this.#buildChatStatusRow(st.chatId, this.#metaForChat(st.chatId, st), st, configured),
    };
  }

  status() {
    const cfg = this.#store.config;
    const state = this.#store.state;
    const auth = this.#core.userAuth.status();
    const chats = [];

    for (const group of Object.values(cfg.groups)) {
      chats.push(this.#buildChatStatusRow(
        group.chatId,
        {
          chatType: 'group',
          title: group.title,
          mode: group.mode,
          keywords: [...group.keywords],
          replyToBots: group.replyToBots,
        },
        state.chats[group.chatId],
        true,
      ));
    }

    const excludedP2p = new Set([...(state.botP2pIds ?? []), ...this.#botP2pCache]);
    for (const st of Object.values(state.chats)) {
      if (st.chatType !== 'p2p' || cfg.groups[st.chatId]) continue;
      if (excludedP2p.has(st.chatId) && !st.sessionId) continue;
      chats.push(this.#buildChatStatusRow(
        st.chatId,
        { chatType: 'p2p', title: st.title, mode: 'all', keywords: [], replyToBots: false },
        st,
        cfg.directEnabled,
      ));
    }

    chats.sort((a, b) => (
      (b.pendingCount > 0 ? 1 : 0) - (a.pendingCount > 0 ? 1 : 0)
      || (b.lastActivityAt || 0) - (a.lastActivityAt || 0)
      || (b.lastPollAt || 0) - (a.lastPollAt || 0)
      || a.chatId.localeCompare(b.chatId)
    ));

    let takeoverCount = 0;
    let manualSuspendedCount = 0;
    let ownerInitiatedCount = 0;
    for (const c of chats) {
      if (!c.suspended) continue;
      if (c.suspendReason === AVATAR_SUSPEND_REASONS.OWNER_INITIATED) ownerInitiatedCount += 1;
      else if (c.suspendReason === AVATAR_SUSPEND_REASONS.MANUAL) manualSuspendedCount += 1;
      else takeoverCount += 1;
    }
    const suspendedCount = takeoverCount + manualSuspendedCount;

    return {
      enabled: cfg.enabled,
      directEnabled: cfg.directEnabled,
      excludeMuted: cfg.excludeMuted,
      pollIntervalMs: cfg.pollIntervalMs,
      debounceMs: cfg.debounceMs,
      maxWaitMs: cfg.maxWaitMs,
      worker: cfg.worker,
      authorized: auth.authorized === true,
      ownerOpenId: auth.user?.openId ?? null,
      lastCycleAt: this.#lastCycleAt,
      lastCycleError: this.#lastCycleError || this.#muteCache.warning,
      backoffUntil: this.#backoffUntil > this.#now() ? this.#backoffUntil : null,
      suspendedCount,
      takeoverCount,
      manualSuspendedCount,
      ownerInitiatedCount,
      chats,
    };
  }

  async updateConfig(patch = {}) {
    if (patch.worker && typeof patch.worker === 'object' && Object.hasOwn(patch.worker, 'agentPreset')) {
      assertNonControlPreset(patch.worker.agentPreset);
    }
    const auth = this.#core.userAuth.status();
    const now = this.#now();

    await this.#store.updateConfig((prev) => {
      const next = { ...prev };
      if (typeof patch.enabled === 'boolean') next.enabled = patch.enabled;
      if (typeof patch.excludeMuted === 'boolean') {
        next.excludeMuted = patch.excludeMuted;
        this.#muteCache.expiresAt = 0;
        this.#muteCache.checkedIds.clear();
      }
      if (patch.pollIntervalMs !== undefined) next.pollIntervalMs = patch.pollIntervalMs;
      if (patch.debounceMs !== undefined) next.debounceMs = patch.debounceMs;
      if (patch.maxWaitMs !== undefined) next.maxWaitMs = patch.maxWaitMs;
      if (patch.worker && typeof patch.worker === 'object') {
        next.worker = { ...prev.worker, ...patch.worker };
      }
      if (typeof patch.directEnabled === 'boolean') {
        next.directEnabled = patch.directEnabled;
        if (patch.directEnabled && !prev.directEnabled) {
          next.directStartedAt = now;
          next.directOwnerOpenId = auth.user?.openId ?? '';
        } else if (!patch.directEnabled) {
          next.directStartedAt = null;
          next.directOwnerOpenId = '';
        }
      }
      return next;
    });

    if (patch.worker && typeof patch.worker === 'object') {
      const liveChatIds = Object.values(this.#store.state.chats)
        .filter((st) => st.sessionId)
        .map((st) => st.chatId);
      await Promise.all(liveChatIds.map((id) => this.#dispatcher.applyLiveWorkerConfig(id).catch(() => undefined)));
    }

    if (patch.directEnabled === false) {
      const p2pIds = Object.values(this.#store.state.chats)
        .filter((st) => st.chatType === 'p2p')
        .map((st) => st.chatId);
      for (const id of p2pIds) this.#dispatcher.cancel(id);
      if (p2pIds.length > 0) {
        await this.#store.updateState((prev) => {
          const chats = { ...prev.chats };
          for (const id of p2pIds) {
            if (chats[id]?.pending?.length) {
              chats[id] = { ...chats[id], pending: [], firstPendingAt: null };
            }
          }
          return { ...prev, chats };
        });
      }
    }

    if (this.#store.config.enabled) {
      this.#dispatcher.resume();
      this.#scheduleNext(this.#store.config.pollIntervalMs);
    } else {
      this.stop();
    }
    this.#emitStateChange({ type: 'config_updated', chatId: null, sessionId: null });
    return this.status();
  }

  async addGroup({ chatId, title = '', mode = 'mention', keywords = [], replyToBots = false }) {
    const cleanId = typeof chatId === 'string' ? chatId.trim() : '';
    if (!cleanId) throw Object.assign(new Error('缺少群聊 chatId'), { code: 'bad-request' });
    const currentGroups = this.#store.config.groups;
    const wasConfigured = Boolean(currentGroups[cleanId]);
    if (!wasConfigured && Object.keys(currentGroups).length >= AVATAR_MAX_GROUPS) {
      throw Object.assign(new Error(`最多监听 ${AVATAR_MAX_GROUPS} 个群聊`), { code: 'bad-request' });
    }
    const now = this.#now();
    await this.#store.updateConfig((prev) => ({
      ...prev,
      groups: {
        ...prev.groups,
        [cleanId]: {
          chatId: cleanId,
          title: title || prev.groups[cleanId]?.title || '',
          mode,
          keywords,
          replyToBots: replyToBots === true,
          addedAt: prev.groups[cleanId]?.addedAt ?? now,
        },
      },
    }));
    await this.#store.withChatLock(cleanId, async () => {
      await this.#store.updateChatState(cleanId, (cur) => ({
        chatType: 'group',
        title: title || cur.title || '',
        cursorMs: wasConfigured ? (cur.cursorMs || now) : Math.max(cur.cursorMs || 0, now),
        ...(wasConfigured ? {} : { cursorIds: [] }),
      }));
    });
    this.#muteCache.checkedIds.delete(cleanId);
    this.#emitStateChange({
      type: 'group_added',
      chatId: cleanId,
      sessionId: this.#store.state.chats[cleanId]?.sessionId ?? null,
    });
    return this.status();
  }

  async updateGroup(chatId, patch = {}) {
    const cleanId = typeof chatId === 'string' ? chatId.trim() : '';
    if (!cleanId) throw Object.assign(new Error('缺少群聊 chatId'), { code: 'bad-request' });
    if (!this.#store.config.groups[cleanId]) {
      throw Object.assign(new Error(`未找到监听群聊: ${cleanId}`), { code: 'not-found' });
    }
    await this.#store.updateConfig((prev) => ({
      ...prev,
      groups: {
        ...prev.groups,
        [cleanId]: {
          ...prev.groups[cleanId],
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(patch.mode !== undefined ? { mode: patch.mode } : {}),
          ...(patch.keywords !== undefined ? { keywords: patch.keywords } : {}),
          ...(patch.replyToBots !== undefined ? { replyToBots: patch.replyToBots === true } : {}),
        },
      },
    }));
    this.#emitStateChange({
      type: 'group_updated',
      chatId: cleanId,
      sessionId: this.#store.state.chats[cleanId]?.sessionId ?? null,
    });
    return this.status();
  }

  async updateChatWorker(chatId, worker) {
    const cleanId = typeof chatId === 'string' ? chatId.trim() : '';
    if (!cleanId) throw Object.assign(new Error('缺少 chatId'), { code: 'bad-request' });
    if (worker && typeof worker === 'object' && Object.hasOwn(worker, 'agentPreset')) {
      assertNonControlPreset(worker.agentPreset);
    }
    await this.#store.updateConfig((prev) => {
      const chatWorkers = { ...(prev.chatWorkers ?? {}) };
      if (!worker || typeof worker !== 'object') delete chatWorkers[cleanId];
      else chatWorkers[cleanId] = worker;
      return { ...prev, chatWorkers };
    });
    await this.#dispatcher.applyLiveWorkerConfig(cleanId);
    this.#emitStateChange({
      type: 'config_updated',
      chatId: cleanId,
      sessionId: this.#store.state.chats[cleanId]?.sessionId ?? null,
    });
    return this.status();
  }

  #assertChatConfigured(chatId, actionLabel) {
    const group = this.#store.config.groups[chatId];
    const existing = this.#store.state.chats[chatId];
    if (!group && !existing) {
      throw notConfiguredError(`未找到分身会话: ${chatId}`);
    }
    if (!this.#store.isChatConfigured(chatId)) {
      throw notConfiguredError(
        existing?.chatType === 'group'
          ? `该群聊已移出分身监听列表，无法${actionLabel}`
          : `私聊分身监听未开启，无法${actionLabel}`,
      );
    }
    return { group, existing };
  }

  async #fetchLatestMessageAnchor(chatId) {
    const now = this.#now();
    if (!this.#core.userAuth?.status?.()?.authorized || now < this.#backoffUntil) {
      return { fromServer: false, anchorMs: now, messageId: '', boundaryIds: [] };
    }
    try {
      const res = await this.#core.client.request({
        method: 'GET',
        path: '/open-apis/im/v1/messages',
        params: {
          container_id_type: 'chat',
          container_id: chatId,
          sort_type: 'ByCreateTimeDesc',
          page_size: 1,
        },
        identity: 'user',
      });
      const items = Array.isArray(res?.data?.items) ? res.data.items : [];
      let latest = null;
      let latestMs = 0;
      for (const item of items) {
        const ms = parseCreateTimeMs(item?.create_time);
        if (ms > latestMs || (ms === latestMs && !latest && item?.message_id)) {
          latestMs = ms;
          latest = item;
        }
      }
      if (latest && latestMs > 0) {
        const messageId = typeof latest.message_id === 'string' && latest.message_id.trim()
          ? latest.message_id.trim()
          : '';
        const boundaryIds = items
          .filter((it) => it?.message_id && parseCreateTimeMs(it.create_time) === latestMs)
          .map((it) => String(it.message_id).trim())
          .filter(Boolean);
        return {
          fromServer: true,
          anchorMs: latestMs,
          messageId,
          boundaryIds: boundaryIds.length ? boundaryIds : (messageId ? [messageId] : []),
        };
      }
    } catch (err) {
      if (isRateLimitError(err)) {
        this.#recordRateLimit(err);
      }
    }
    return { fromServer: false, anchorMs: this.#now(), messageId: '', boundaryIds: [] };
  }

  /** Manually suspend avatar monitoring for a chat (by `chatId` or `{ chatId, sessionId }`). */
  async suspendChat(target, { reason = AVATAR_SUSPEND_REASONS.MANUAL } = {}) {
    const cleanId = this.#resolveChatId(target);
    if (!cleanId) throw notConfiguredError('未找到对应的分身会话');
    const normalizedReason = VALID_SUSPEND_REASONS.has(reason)
      ? reason
      : AVATAR_SUSPEND_REASONS.MANUAL;

    const info = await this.#store.withChatLock(cleanId, async () => {
      const { group } = this.#assertChatConfigured(cleanId, '挂起');
      const now = this.#now();
      this.#dispatcher.cancel(cleanId);
      this.#dispatcher.clearRetryState?.(cleanId);
      await this.#store.updateChatState(cleanId, (cur) => ({
        chatType: group ? 'group' : cur.chatType,
        title: cur.title || group?.title || '',
        // Keep server-derived cursorMs intact so a fast local clock never overrides resumeChat anchoring.
        cursorMs: cur.cursorMs || 0,
        pending: [],
        firstPendingAt: null,
        pendingContextSync: null,
        suspendedAt: cur.suspendedAt ?? now,
        suspendReason: normalizedReason,
      }));
      const after = this.#store.state.chats[cleanId];
      return {
        sessionId: after?.sessionId ?? null,
        reason: after?.suspendReason ?? normalizedReason,
      };
    });

    await this.#notifyDispatcherSuspended(cleanId);
    this.#emitStateChange({
      type: 'suspended',
      chatId: cleanId,
      sessionId: info.sessionId,
      reason: info.reason,
    });
    return this.status();
  }

  async #resumeSingleChat(cleanId, { preservePending = false, onlyIfSuspended = false } = {}) {
    return this.#store.withChatLock(cleanId, async () => {
      if (onlyIfSuspended) {
        if (!this.#store.isChatConfigured(cleanId) || !this.#store.state.chats[cleanId]?.suspendedAt) {
          return { resumed: false, sessionId: null };
        }
      } else {
        this.#assertChatConfigured(cleanId, '恢复监听');
      }

      const now = this.#now();
      const anchor = await this.#fetchLatestMessageAnchor(cleanId);

      // Re-verify configuration after network await in case directEnabled flipped off concurrently.
      if (!this.#store.isChatConfigured(cleanId)) {
        if (onlyIfSuspended) return { resumed: false, sessionId: null };
        this.#assertChatConfigured(cleanId, '恢复监听');
      }

      const current = this.#store.state.chats[cleanId];
      if (onlyIfSuspended && !current?.suspendedAt) {
        return { resumed: false, sessionId: null };
      }

      this.#dispatcher.clearTurnWatermark?.(cleanId);
      this.#dispatcher.clearRetryState?.(cleanId);

      let wasSuspended = false;
      if (current) {
        wasSuspended = Boolean(current.suspendedAt);
        await this.#store.updateChatState(cleanId, (cur) => {
          const anchorMs = anchor.fromServer
            ? anchor.anchorMs
            : Math.max(cur.cursorMs || 0, anchor.anchorMs);
          const mergedRecent = anchor.boundaryIds.length
            ? [...new Set([...cur.recentIds, ...anchor.boundaryIds])].slice(-AVATAR_MAX_RECENT_IDS)
            : cur.recentIds;
          const nextCursorIds = anchor.fromServer
            ? (anchorMs === cur.cursorMs
              ? [...new Set([...cur.cursorIds, ...anchor.boundaryIds])].slice(-AVATAR_MAX_CURSOR_IDS)
              : [...new Set(anchor.boundaryIds)].slice(-AVATAR_MAX_CURSOR_IDS))
            : (anchorMs === cur.cursorMs ? cur.cursorIds : []);
          let pendingContextSync = cur.pendingContextSync;
          if (cur.suspendedAt) {
            let fromMs = cur.suspendedAt;
            if (fromMs > anchorMs) {
              fromMs = cur.cursorMs > 0 ? Math.min(cur.cursorMs, anchorMs) : null;
            }
            pendingContextSync = {
              reason: 'resume',
              fromMs,
              toMs: anchorMs,
            };
          }
          return {
            cursorMs: anchorMs,
            cursorIds: nextCursorIds,
            recentIds: mergedRecent,
            resumedAt: anchorMs,
            pending: preservePending ? cur.pending : [],
            firstPendingAt: preservePending ? cur.firstPendingAt : null,
            suspendedAt: null,
            suspendReason: null,
            ownerSpokeAt: null,
            pendingContextSync,
          };
        });
      }
      this.#setTelemetry(cleanId, { lastActivityAt: Math.max(now, anchor.anchorMs), lastError: null });
      return {
        resumed: wasSuspended,
        sessionId: this.#store.state.chats[cleanId]?.sessionId ?? null,
      };
    });
  }

  /**
   * Resume avatar monitoring for a suspended chat (by `chatId` or `{ chatId, sessionId }`).
   * Anchors `cursorMs` / `resumedAt` / `cursorIds` / `recentIds` to Feishu's latest server message
   * (falling back to local `now` when empty/unavailable) and marks `pendingContextSync` for the next dispatch.
   */
  async resumeChat(target, { preservePending = false } = {}) {
    const cleanId = this.#resolveChatId(target);
    if (!cleanId) throw notConfiguredError('未找到对应的分身会话');
    const info = await this.#resumeSingleChat(cleanId, { preservePending, onlyIfSuspended: false });
    if (info.resumed) {
      this.#emitStateChange({
        type: 'resumed',
        chatId: cleanId,
        sessionId: info.sessionId,
      });
    }
    return this.status();
  }

  /**
   * Resume configured suspended avatar chats, serialized per chat with server-time anchoring.
   * Excludes `owner_initiated` P2P chats unless `includeOwnerInitiated: true`.
   */
  async resumeAllSuspended({ includeOwnerInitiated = false } = {}) {
    const ids = Object.values(this.#store.state.chats)
      .filter((st) => (
        Boolean(st.suspendedAt)
        && this.#store.isChatConfigured(st.chatId)
        && (includeOwnerInitiated || st.suspendReason !== AVATAR_SUSPEND_REASONS.OWNER_INITIATED)
      ))
      .map((st) => st.chatId);

    const resumedChatIds = [];
    const resumedSessionIds = [];
    if (ids.length > 0) {
      await runWithConcurrency(ids, POLL_CONCURRENCY, async (id) => {
        const info = await this.#resumeSingleChat(id, { preservePending: false, onlyIfSuspended: true });
        if (info.resumed) {
          resumedChatIds.push(id);
          if (info.sessionId) resumedSessionIds.push(info.sessionId);
        }
      });
    }
    if (resumedChatIds.length > 0) {
      this.#emitStateChange({
        type: 'resumed',
        chatId: resumedChatIds.length === 1 ? resumedChatIds[0] : null,
        chatIds: resumedChatIds,
        sessionId: resumedSessionIds.length === 1 ? resumedSessionIds[0] : null,
        sessionIds: resumedSessionIds,
      });
    }
    return { resumedCount: resumedChatIds.length, avatar: this.status() };
  }

  async removeGroup(chatId) {
    const cleanId = typeof chatId === 'string' ? chatId.trim() : '';
    if (!cleanId) return this.status();
    this.#dispatcher.cancel(cleanId);
    this.#dispatcher.clearTurnWatermark?.(cleanId);
    this.#dispatcher.clearRetryState?.(cleanId);
    await this.#store.updateConfig((prev) => {
      const groups = { ...prev.groups };
      delete groups[cleanId];
      const chatWorkers = { ...(prev.chatWorkers ?? {}) };
      delete chatWorkers[cleanId];
      return { ...prev, groups, chatWorkers };
    });
    const prevSessionId = await this.#store.withChatLock(cleanId, async () => {
      const existing = this.#store.state.chats[cleanId];
      const sid = existing?.sessionId ?? null;
      if (existing) {
        await this.#store.updateChatState(cleanId, (cur) => (
          cur.sessionId
            ? {
              pending: [],
              firstPendingAt: null,
              suspendedAt: null,
              suspendReason: null,
              ownerSpokeAt: null,
              pendingContextSync: null,
            }
            : null
        ));
      }
      this.#telemetry.delete(cleanId);
      return sid;
    });
    this.#emitStateChange({
      type: 'group_removed',
      chatId: cleanId,
      sessionId: prevSessionId,
    });
    return this.status();
  }

  async discoverGroups({ query = '', limit = 20 } = {}) {
    if (query.trim()) {
      const res = await this.#core.client.request({
        method: 'POST',
        path: '/open-apis/im/v2/chats/search',
        params: { page_size: Math.min(50, Math.max(1, limit)) },
        data: { query: query.trim() },
        identity: 'user',
      });
      return (res?.data?.items ?? [])
        .map((entry) => {
          const c = entry?.meta_data ?? entry ?? {};
          return {
            chatId: c.chat_id ?? '',
            title: c.name ?? '',
            description: c.description ?? '',
            status: c.chat_status ?? 'normal',
          };
        })
        .filter((c) => c.chatId && c.status === 'normal')
        .map(({ chatId, title, description }) => ({ chatId, title, description }));
    }
    const res = await this.#core.client.request({
      method: 'GET',
      path: '/open-apis/im/v1/chats',
      params: { sort_type: 'ByActiveTimeDesc', page_size: Math.min(50, Math.max(1, limit)) },
      identity: 'user',
    });
    return (res?.data?.items ?? [])
      .filter((c) => c?.chat_id && (!c.chat_status || c.chat_status === 'normal'))
      .map((c) => ({
        chatId: c.chat_id,
        title: c.name ?? '',
        description: c.description ?? '',
      }));
  }

  async flush(chatId = null) {
    if (chatId) return this.#dispatcher.flush(chatId, { force: true });
    const results = {};
    for (const st of Object.values(this.#store.state.chats)) {
      if (!st.suspendedAt && st.pending.length > 0 && this.#store.isChatMonitored(st.chatId)) {
        results[st.chatId] = await this.#dispatcher.flush(st.chatId);
      }
    }
    return results;
  }

  dispose() {
    this.#disposed = true;
    this.stop();
    this.#telemetry.clear();
    this.#prevP2pRanks.clear();
    this.#botP2pCache.clear();
    this.#botP2pDirty = false;
    this.#selfCheckedP2p.clear();
    this.#parentSenderCache.clear();
    this.#stateListeners.clear();
    this.#dispatcher.dispose();
  }
}
