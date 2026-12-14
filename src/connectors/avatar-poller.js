/**
 * User Message Poller for Feishu Avatar Auto-Reply.
 *
 * Keeps polling mechanics focused and readable:
 * - Zero-write-storm persistence: telemetry and mute cache stay in memory; `avatar-state.json`
 *   is updated only when durable chat state or `botP2pIds` changes.
 * - Exact monotonic ordered-prefix polling (`K=2` confirmation, 5-minute full reconciliation sweep)
 *   with adaptive polling cadence (5s active / 10s warm / `pollIntervalMs` ceiling) and AIMD bounded
 *   concurrency (2–8, base 4) across active non-muted human P2P chats (Top-20) and configured
 *   monitored groups (up to 20), with immediate HTTP 429 AbortController circuit-breaker.
 * - Per-chat `store.withChatLock` serialization + Delta atomic merge across `#pollChat`,
 *   `preflightChat` (single-page freshness poll / HEAD probe), and management ops in `avatar-service.js`.
 * - Deterministic self-send tracking via `message_id` (`isSelfMessage`) + in-flight send flag
 *   (`isSendingTo`); any other Owner message immediately suspends the chat (`owner_takeover`)
 *   until explicitly resumed or auto-resumed after the configured quiet window.
 */
import { extractMessageContent } from '../core/message-codec.js';
import { createAvatarService } from './avatar-service.js';
import {
  AVATAR_MAX_BOT_P2P_IDS,
  AVATAR_MAX_CURSOR_IDS,
  AVATAR_MAX_PENDING_PER_CHAT,
  AVATAR_MAX_RECENT_IDS,
  AVATAR_SUSPEND_REASONS,
} from './avatar-store.js';

const ACTIVE_P2P_LIMIT = 20;
const ACTIVE_P2P_FETCH_PAGE_SIZE = 50;
const ACTIVE_P2P_MAX_DISCOVER_PAGES = 5;
const GROUP_ORDER_FETCH_PAGE_SIZE = 100;
const GROUP_ORDER_MAX_PAGES = 5;
const EARLY_STOP_CONFIRM_COUNT = 2;
const FULL_SWEEP_INTERVAL_MS = 5 * 60_000;
const ADAPTIVE_ACTIVE_POLL_MS = 5_000;
const ADAPTIVE_WARM_POLL_MS = 10_000;
const ADAPTIVE_ACTIVE_WINDOW_MS = 60_000;
const ADAPTIVE_WARM_WINDOW_MS = 180_000;
const MAX_POLL_PAGES = 3;
const POLL_CONCURRENCY_MIN = 2;
const POLL_CONCURRENCY_BASE = 4;
const POLL_CONCURRENCY_MAX = 8;
const MUTE_BATCH_SIZE = 100;
const MUTE_CACHE_TTL_MS = 3 * 60_000;
const MAX_PARENT_CACHE = 200;
const P2P_STATE_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_P2P_STATE_ENTRIES = 100;
const DEFAULT_RECENT_LIMIT = 20;

function isAbortError(err) {
  return Boolean(
    err && (
      err.name === 'AbortError'
      || err.code === 'ABORT_ERR'
      || err.code === 'ERR_CANCELED'
      || err.type === 'cancelled'
      || err.subtype === 'aborted'
    ),
  );
}

/**
 * Identify IDs in a descending `ByActiveTimeDesc` slice that are newly seen or moved ahead of
 * an item previously ranked above them (right-to-left suffix-minimum check).
 */
function findShiftedOrderIds(prevOrder, currentIds) {
  const shifted = new Set();
  if (!Array.isArray(prevOrder) || prevOrder.length === 0) {
    for (const id of currentIds) shifted.add(id);
    return shifted;
  }
  const prevIdx = new Map();
  prevOrder.forEach((id, idx) => prevIdx.set(id, idx));
  let suffixMin = Infinity;
  for (let i = currentIds.length - 1; i >= 0; i -= 1) {
    const id = currentIds[i];
    const oldIdx = prevIdx.get(id);
    if (oldIdx === undefined || oldIdx > suffixMin) {
      shifted.add(id);
    } else {
      suffixMin = oldIdx;
    }
  }
  return shifted;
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
  return Boolean(st?.suspendedAt);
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
  #backoffUntil = 0;
  #lastCycleAt = null;
  #lastCycleError = null;
  #telemetry = new Map();         // chatId -> { lastPollAt, lastSuccessPollAt, lastError, lastActivityAt }
  #botP2pCache = new Set();       // non-peer P2P chatIds (app/bot & owner self-chat), persisted in state.botP2pIds
  #botP2pDirty = false;
  #selfCheckedP2p = new Set();    // chatIds matching ownerName already verified NOT to be self-P2P
  #muteCache = { muted: new Set(), checkedIds: new Set(), expiresAt: 0, warning: null };
  #parentSenderCache = new Map(); // messageId -> senderOpenId
  #prevOrder = new Map();         // 'p2p' | 'group' -> chatId[] from last clean cycle
  #headSigs = new Map();          // chatId -> { ms, idsKey } from latest successful poll
  #forcePollIds = new Set();      // resumed chats with trailing messages that must bypass early-stop once
  #lastFullSweepAt = 0;
  #lastActivitySignalAt = 0;
  #pollConcurrency = POLL_CONCURRENCY_BASE;
  #cleanHeavyCycles = 0;
  #preflightInflight = new Map(); // key -> Promise<PreflightResult>
  #stateListeners = new Set();    // (event) => void
  #service;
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
    this.#service = createAvatarService({
      core,
      store,
      dispatcher,
      telemetry: this.#telemetry,
      botP2pCache: this.#botP2pCache,
      muteCache: this.#muteCache,
      now: this.#now,
      getPollConcurrency: () => this.#pollConcurrency,
      parseCreateTimeMs,
      isRateLimitError,
      runWithConcurrency,
      getCycleMeta: () => ({
        lastCycleAt: this.#lastCycleAt,
        lastCycleError: this.#lastCycleError,
        backoffUntil: this.#backoffUntil,
      }),
      recordRateLimit: (err) => this.#recordRateLimit(err),
      setTelemetry: (chatId, patch) => this.#setTelemetry(chatId, patch),
      resolveChatId: (target) => this.#resolveChatId(target),
      maxResumeScanPages: MAX_POLL_PAGES,
      notifyDispatcherSuspended: (chatId) => this.#notifyDispatcherSuspended(chatId),
      onChatsResumed: ({ chatIds = [], forcePollIds = [] } = {}) => {
        for (const id of chatIds) this.#headSigs.delete(id);
        for (const id of forcePollIds) this.#forcePollIds.add(id);
      },
      emitStateChange: (event) => this.#emitStateChange(event),
      rescheduleAdaptive: ({ immediate = false } = {}) => {
        const now = this.#now();
        const delay = immediate
          ? Math.max(0, this.#backoffUntil - now)
          : this.computeNextPollDelay(now);
        this.#scheduleNext(delay);
      },
      stop: () => this.stop(),
    });

    // Automatically wire poller hooks into the dispatcher so preflight, forced-flush resume,
    // and recent-context history fetches work out of the box (including direct unit tests).
    this.#dispatcher?.setPreflightHook?.((chatId, opts) => this.preflightChat(chatId, opts));
    this.#dispatcher?.setResumeHook?.((chatId, opts) => this.resumeChat(chatId, opts));
    this.#dispatcher?.setRecentMessagesHook?.((chatId, opts) => this.fetchRecentMessages(chatId, opts));
  }

  get store() { return this.#store; }
  get dispatcher() { return this.#dispatcher; }
  get pollConcurrency() { return this.#pollConcurrency; }

  /** Compute next adaptive poll interval: 5s while active (<60s), 10s warm (60–180s), ceiling (default 15s) idle. */
  computeNextPollDelay(now = this.#now()) {
    const ceiling = this.#store.config.pollIntervalMs;
    let base = ceiling;
    if (this.#lastActivitySignalAt > 0) {
      const idleMs = Math.max(0, now - this.#lastActivitySignalAt);
      if (idleMs < ADAPTIVE_ACTIVE_WINDOW_MS) {
        base = Math.min(ceiling, ADAPTIVE_ACTIVE_POLL_MS);
      } else if (idleMs < ADAPTIVE_WARM_WINDOW_MS) {
        base = Math.min(ceiling, ADAPTIVE_WARM_POLL_MS);
      }
    }
    return this.#backoffUntil > now ? Math.max(base, this.#backoffUntil - now) : base;
  }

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
    const wait = delayMs !== null ? Math.max(0, delayMs) : this.computeNextPollDelay();
    this.#timer = this.#setTimeout(async () => {
      this.#timer = null;
      await this.pollOnce().catch(() => undefined);
      if (!this.#disposed && this.#store.config.enabled) {
        this.#scheduleNext(this.computeNextPollDelay());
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
    this.#pollConcurrency = Math.max(POLL_CONCURRENCY_MIN, Math.floor(this.#pollConcurrency / 2));
    this.#cleanHeavyCycles = 0;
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
      }), { immediate: true });
    } catch {
      this.#botP2pDirty = true;
    }
  }

  async #notifyDispatcherSuspended(chatId) {
    this.#forcePollIds.delete(chatId);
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
      this.#botP2pCache.clear();
      this.#botP2pDirty = false;
      this.#selfCheckedP2p.clear();
      this.#muteCache.muted.clear();
      this.#muteCache.checkedIds.clear();
      this.#muteCache.expiresAt = 0;
      this.#muteCache.warning = null;
      this.#prevOrder.clear();
      this.#headSigs.clear();
      this.#forcePollIds.clear();
      this.#lastFullSweepAt = 0;
      this.#lastActivitySignalAt = 0;
      this.#pollConcurrency = POLL_CONCURRENCY_BASE;
      this.#cleanHeavyCycles = 0;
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
    let failed = false;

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
        failed = true;
        if (isRateLimitError(err)) {
          this.#recordRateLimit(err);
        }
        warning = `免打扰查询不可用（${err?.message || '可能缺少 im:chat.user_setting:read'}）`;
        break;
      }
    }

    // Mutate fields in place so `avatar-service.js` never holds a detached `muteCache` reference.
    this.#muteCache.muted = muted;
    this.#muteCache.checkedIds = checkedIds;
    if (!cacheValid) {
      this.#muteCache.expiresAt = failed ? 0 : now + MUTE_CACHE_TTL_MS;
    }
    this.#muteCache.warning = warning;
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
    const list = [];
    const seen = new Set();
    let pageToken = '';

    for (let page = 0; page < ACTIVE_P2P_MAX_DISCOVER_PAGES && list.length < ACTIVE_P2P_LIMIT; page += 1) {
      const res = await this.#core.client.request({
        method: 'GET',
        path: '/open-apis/im/v1/chats',
        params: {
          types: 'p2p',
          sort_type: 'ByActiveTimeDesc',
          page_size: ACTIVE_P2P_FETCH_PAGE_SIZE,
          ...(pageToken ? { page_token: pageToken } : {}),
        },
        identity: 'user',
      });
      for (const c of (res?.data?.items ?? [])) {
        if (!c?.chat_id || seen.has(c.chat_id)) continue;
        seen.add(c.chat_id);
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
        if (list.length >= ACTIVE_P2P_LIMIT) break;
      }
      if (list.length >= ACTIVE_P2P_LIMIT || !res?.data?.has_more || !res?.data?.page_token) break;
      pageToken = res.data.page_token;
    }
    return list;
  }

  /** Fetch configured monitored group IDs in Feishu's `ByActiveTimeDesc` order (missing IDs fall back to full poll). */
  async #discoverActiveGroupOrder(configuredIds) {
    if (!configuredIds.size) return [];
    const ordered = [];
    const seen = new Set();
    let pageToken = '';
    for (let page = 0; page < GROUP_ORDER_MAX_PAGES && ordered.length < configuredIds.size; page += 1) {
      const res = await this.#core.client.request({
        method: 'GET',
        path: '/open-apis/im/v1/chats',
        params: {
          types: 'group',
          sort_type: 'ByActiveTimeDesc',
          page_size: GROUP_ORDER_FETCH_PAGE_SIZE,
          ...(pageToken ? { page_token: pageToken } : {}),
        },
        identity: 'user',
      });
      for (const c of (res?.data?.items ?? [])) {
        const id = c?.chat_id;
        if (!id || seen.has(id) || !configuredIds.has(id)) continue;
        seen.add(id);
        ordered.push(id);
        if (ordered.length >= configuredIds.size) break;
      }
      if (ordered.length >= configuredIds.size || !res?.data?.has_more || !res?.data?.page_token) break;
      pageToken = res.data.page_token;
    }
    return ordered;
  }

  /** Lightweight 1-message HEAD probe; reports exact cursor match along with `items[0]` when changed. */
  async #probeHeadFast(chatId, existing) {
    if (!existing || !(existing.cursorMs > 0) || !(existing.cursorIds?.length > 0)) {
      return { unchanged: false, latest: null };
    }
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
    if (items.length === 0) return { unchanged: true, latest: null };
    const latest = items[0];
    const latestId = typeof latest?.message_id === 'string' ? latest.message_id.trim() : '';
    const latestMs = parseCreateTimeMs(latest?.create_time);
    if (!latestId || !(latestMs > 0)) return { unchanged: false, latest };
    if (latestMs < existing.cursorMs) return { unchanged: true, latest };
    const unchanged = latestMs === existing.cursorMs
      && (existing.cursorIds.includes(latestId) || existing.recentIds.includes(latestId));
    return { unchanged, latest };
  }

  /** Immediately suspend a chat under its per-chat lock if a changed HEAD message is a real Owner message. */
  async #suspendIfHeadOwnerTakeover(target, ownerOpenId, latest) {
    const latestId = typeof latest?.message_id === 'string' ? latest.message_id.trim() : '';
    const senderId = latest?.sender?.id ?? '';
    if (!latestId || latest?.deleted || latest?.msg_type === 'system' || !senderId || senderId !== ownerOpenId) {
      return { suspended: false };
    }
    const latestMs = parseCreateTimeMs(latest?.create_time);
    const locked = await this.#store.withChatLock(target.chatId, async () => {
      const live = this.#store.state.chats[target.chatId];
      if (live?.suspendedAt) {
        return { suspended: true, alreadySuspended: true };
      }
      const configured = target.chatType === 'group'
        ? Boolean(this.#store.config.groups[target.chatId])
        : this.#store.config.directEnabled;
      if (!configured) {
        return { suspended: false, skipped: true, reason: 'not_monitored' };
      }
      const effectiveFloor = Math.max(target.floorMs ?? 0, live?.resumedAt ?? 0);
      if (latestMs && latestMs < effectiveFloor) {
        return { suspended: false };
      }
      const seenSet = new Set([...(live?.recentIds ?? []), ...(live?.cursorIds ?? [])]);
      if (seenSet.has(latestId) || this.#dispatcher.isSelfMessage?.(target.chatId, latestId)) {
        return { suspended: false };
      }
      if (this.#dispatcher.isSendingTo?.(target.chatId)) {
        return { suspended: false };
      }
      const doneAt = this.#now();
      const msgAt = latestMs || doneAt;
      await this.#store.updateChatState(target.chatId, (cur) => {
        const mergedRecent = [...new Set([...cur.recentIds, latestId])].slice(-AVATAR_MAX_RECENT_IDS);
        const mergedCursor = mergeCursorBoundary(cur.cursorMs, cur.cursorIds, latestMs, [latestId]);
        const effectiveReason = cur.suspendReason ?? AVATAR_SUSPEND_REASONS.OWNER_TAKEOVER;
        return {
          chatType: target.chatType,
          title: target.title || cur.title || '',
          cursorMs: mergedCursor.cursorMs,
          cursorIds: mergedCursor.cursorIds,
          recentIds: mergedRecent,
          pending: [],
          firstPendingAt: null,
          pendingContextSync: null,
          ownerSpokeAt: Math.max(cur.ownerSpokeAt || 0, msgAt),
          suspendedAt: cur.suspendedAt ?? msgAt,
          suspendReason: effectiveReason,
        };
      });
      this.#dispatcher.cancel(target.chatId);
      const afterState = this.#store.state.chats[target.chatId];
      this.#setTelemetry(target.chatId, {
        lastPollAt: doneAt,
        lastSuccessPollAt: doneAt,
        lastError: null,
        lastActivityAt: Math.max(afterState?.cursorMs || 0, doneAt),
      });
      this.#lastActivitySignalAt = Math.max(this.#lastActivitySignalAt, doneAt);
      return {
        suspended: true,
        alreadySuspended: false,
        notifySuspended: Boolean(!live?.suspendedAt && afterState?.suspendedAt),
        sessionId: afterState?.sessionId ?? null,
        suspendReason: afterState?.suspendReason ?? AVATAR_SUSPEND_REASONS.OWNER_TAKEOVER,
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
    return locked;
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

  /**
   * Single-page freshness check run right before dispatching or executing automatic outbound actions.
   * Coalesces concurrent checks for the same `chatId` via singleflight, honors optional `maxStaleMs`
   * (used pre-dispatch immediately after `pollOnce`), and supports lightweight 1-message HEAD probes
   * (`headOnly: true`, used right before outbound sends, falling through to `#pollChat` on any change).
   */
  async preflightChat(chatId, { maxStaleMs = 0, headOnly = false } = {}) {
    const cleanId = typeof chatId === 'string' ? chatId.trim() : '';
    const lastPoll = () => (cleanId ? this.getLastSuccessPollAt(cleanId) : null);
    const suspendFields = (st) => ({
      suspended: true,
      suspendedAt: st?.suspendedAt ?? null,
      suspendReason: st?.suspendReason ?? AVATAR_SUSPEND_REASONS.OWNER_TAKEOVER,
    });
    const skipped = (reason, extra = {}) => ({ status: 'skipped', ok: false, skipped: true, reason, ...extra, lastSuccessPollAt: lastPoll() });
    const failed = (err) => ({ status: 'error', ok: false, skipped: true, reason: 'poll_failed', error: err?.message || String(err), retryAfterMs: null, lastSuccessPollAt: lastPoll() });

    if (this.#disposed) return skipped('disposed');
    if (!cleanId) return skipped('invalid_chat');
    const st = this.#store.state.chats[cleanId];
    if (st?.suspendedAt) return skipped('suspended', suspendFields(st));
    const now = this.#now();
    if (now < this.#backoffUntil) {
      return { status: 'backoff', ok: false, skipped: true, reason: 'backoff', backoffUntil: this.#backoffUntil, retryAfterMs: Math.max(0, this.#backoffUntil - now), lastSuccessPollAt: lastPoll() };
    }
    const prevPollAt = lastPoll();
    if (maxStaleMs > 0 && prevPollAt != null && now - prevPollAt < maxStaleMs && this.#store.isChatMonitored(cleanId)) {
      return {
        status: 'ok',
        ok: true,
        skipped: false,
        addedCount: 0,
        ownerSpoke: false,
        suspended: false,
        suspendedAt: null,
        suspendReason: null,
        cached: true,
        lastSuccessPollAt: prevPollAt,
      };
    }

    // Reuse an already in-flight full preflight for any caller (or same-mode headOnly preflight).
    const fullKey = `${cleanId}:full`;
    const reqKey = headOnly ? `${cleanId}:head` : fullKey;
    const inflight = this.#preflightInflight.get(fullKey) ?? (headOnly ? this.#preflightInflight.get(reqKey) : null);
    if (inflight) return inflight;

    const run = (async () => {
      let ownerOpenId;
      try { ownerOpenId = await this.#ensureOwnerAligned(); } catch (err) { return failed(err); }
      if (!ownerOpenId) return skipped('user_not_authorized');
      const target = this.#buildTargetForChatId(cleanId);
      if (!target) return skipped('not_monitored');

      try {
        if (headOnly) {
          const headProbe = await this.#probeHeadFast(cleanId, this.#store.state.chats[cleanId]);
          if (headProbe.unchanged) {
            const live = this.#store.state.chats[cleanId];
            if (live?.suspendedAt) return skipped('suspended', suspendFields(live));
            if (!this.#store.isChatMonitored(cleanId)) return skipped('not_monitored');
            const doneAt = this.#now();
            this.#setTelemetry(cleanId, { lastPollAt: doneAt, lastSuccessPollAt: doneAt, lastError: null });
            return {
              status: 'ok',
              ok: true,
              skipped: false,
              addedCount: 0,
              ownerSpoke: false,
              suspended: false,
              suspendedAt: null,
              suspendReason: null,
              lastSuccessPollAt: doneAt,
            };
          }
          if (headProbe.latest) {
            const headSusp = await this.#suspendIfHeadOwnerTakeover(target, ownerOpenId, headProbe.latest);
            if (headSusp.skipped) return skipped(headSusp.reason);
            if (headSusp.suspended) {
              const after = this.#store.state.chats[cleanId];
              if (headSusp.alreadySuspended) return skipped('suspended', suspendFields(after));
              return {
                status: 'ok',
                ok: true,
                skipped: false,
                addedCount: 0,
                ownerSpoke: true,
                suspended: true,
                ...suspendFields(after),
                lastSuccessPollAt: lastPoll() ?? this.#now(),
              };
            }
          }
        }
        const res = await this.#pollChat(target, ownerOpenId, { skipSchedule: true, maxPages: 1, failOnTruncated: true });
        await this.#flushBotP2pCache();
        const after = this.#store.state.chats[cleanId];
        if (res.skipped) {
          return skipped(res.reason ?? (res.suspended ? 'suspended' : 'not_monitored'), res.suspended ? suspendFields(after) : {});
        }
        if (res.truncated && !res.suspended && !res.ownerSpoke) {
          return {
            status: 'error',
            ok: false,
            skipped: true,
            reason: 'preflight_unavailable',
            error: 'preflight message window truncated',
            retryAfterMs: null,
            lastSuccessPollAt: lastPoll(),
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
          lastSuccessPollAt: lastPoll() ?? this.#now(),
        };
      } catch (err) {
        this.#setTelemetry(cleanId, { lastPollAt: this.#now(), lastError: err?.message || String(err) });
        if (isRateLimitError(err)) {
          const { backoffUntil, retryAfterMs } = this.#recordRateLimit(err);
          return { status: 'backoff', ok: false, skipped: true, reason: 'rate_limit', backoffUntil, retryAfterMs, error: err?.message || String(err), lastSuccessPollAt: lastPoll() };
        }
        return failed(err);
      }
    })();

    this.#preflightInflight.set(reqKey, run);
    void run.finally(() => {
      if (this.#preflightInflight.get(reqKey) === run) {
        this.#preflightInflight.delete(reqKey);
      }
    });
    return run;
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
        const isSelfSent = Boolean(this.#dispatcher?.isSelfMessage?.(cleanId, msgId));
        const isOwner = Boolean(ownerOpenId && senderId && senderId === ownerOpenId) && !isSelfSent;
        normalized.push({
          messageId: msgId,
          createTimeMs,
          senderId,
          senderName,
          senderType,
          isOwner,
          isSelfSent,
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
      const fullSweep = forceAll || this.#lastFullSweepAt === 0 || (now - this.#lastFullSweepAt >= FULL_SWEEP_INTERVAL_MS);
      const p2pTargets = [];
      const orderedGroupTargets = [];
      const unorderedGroupTargets = [];

      // 1. Active human P2P chats (filter non-human/self/duplicates first, keep Top-20 ordered by active time)
      let activeP2pIds = null;
      if (cfg.directEnabled) {
        try {
          const p2p = await this.#discoverActiveP2P(ownerOpenId);
          activeP2pIds = new Set(p2p.map((item) => item.chatId));
          for (const item of p2p) {
            p2pTargets.push({
              chatId: item.chatId,
              chatType: 'p2p',
              title: item.title,
              mode: 'all',
              keywords: [],
              replyToBots: false,
              floorMs: cfg.directStartedAt ?? now,
            });
          }
        } catch (err) {
          if (isRateLimitError(err)) {
            this.#recordRateLimit(err);
            return { polledChats: 0, queuedMessages: 0, rateLimited: true };
          }
          this.#lastCycleError = err?.message || String(err);
        }
      }

      // 2. Monitored groups (ordered via `ByActiveTimeDesc` when present; any missing group is polled directly)
      const groups = Object.values(cfg.groups);
      if (groups.length > 0) {
        const toGroupTarget = (group) => ({
          chatId: group.chatId,
          chatType: 'group',
          title: group.title,
          mode: group.mode,
          keywords: group.keywords,
          replyToBots: group.replyToBots,
          floorMs: group.addedAt,
        });
        let groupOrder = [];
        if (groups.length > EARLY_STOP_CONFIRM_COUNT) {
          try {
            groupOrder = await this.#discoverActiveGroupOrder(new Set(groups.map((g) => g.chatId)));
          } catch (err) {
            if (isRateLimitError(err)) {
              this.#recordRateLimit(err);
              return { polledChats: 0, queuedMessages: 0, rateLimited: true };
            }
          }
        }
        const orderedSet = new Set(groupOrder);
        for (const id of groupOrder) {
          if (cfg.groups[id]) orderedGroupTargets.push(toGroupTarget(cfg.groups[id]));
        }
        for (const group of groups) {
          if (!orderedSet.has(group.chatId)) unorderedGroupTargets.push(toGroupTarget(group));
        }
      }

      const allTargets = [...p2pTargets, ...orderedGroupTargets, ...unorderedGroupTargets];
      // Filter out suspended chats before batch mute checks so they cause zero API calls.
      const activeTargets = allTargets.filter((t) => !this.#store.isChatSuspended(t.chatId));
      const provenQuietBounds = new Map();

      if (activeTargets.length > 0) {
        // 3. Cached batch mute filter (100/req, 3m TTL, fetches newly-seen chatIds immediately)
        const mutedSet = await this.#fetchMutedChatIds(activeTargets.map((t) => t.chatId), { forceRefresh: forceAll });
        const dueSet = new Set(activeTargets.filter((t) => !mutedSet.has(t.chatId)).map((t) => t.chatId));
        const cycleAbort = new AbortController();
        const shouldStop = () => rateLimited || cycleAbort.signal.aborted || this.#disposed || !this.#store.config.enabled;

        const pollOne = async (target) => {
          if (shouldStop()) return null;
          const wasForced = this.#forcePollIds.delete(target.chatId);
          try {
            const res = await this.#pollChat(target, ownerOpenId, { signal: cycleAbort.signal });
            if (!res.skipped) {
              polledChats += 1;
              queuedMessages += res.addedCount;
            }
            return res.skipped ? null : res;
          } catch (err) {
            if (wasForced && !this.#store.isChatSuspended(target.chatId)) {
              this.#forcePollIds.add(target.chatId);
            }
            if (isRateLimitError(err)) {
              rateLimited = true;
              this.#recordRateLimit(err);
              cycleAbort.abort();
              return null;
            }
            if (cycleAbort.signal.aborted || isAbortError(err)) {
              return null;
            }
            this.#setTelemetry(target.chatId, {
              lastPollAt: this.#now(),
              lastError: err?.message || String(err),
            });
            return null;
          }
        };

        const pollOrderedSlice = async (kind, ordered) => {
          if (!ordered.length || shouldStop()) return;
          const orderedIds = ordered.map((t) => t.chatId);
          const prevOrder = this.#prevOrder.get(kind);
          const canEarlyStop = !fullSweep && Array.isArray(prevOrder) && orderedIds.length > EARLY_STOP_CONFIRM_COUNT;
          if (!canEarlyStop) {
            const due = ordered.filter((t) => dueSet.has(t.chatId));
            await runWithConcurrency(due, this.#pollConcurrency, pollOne, shouldStop);
            return;
          }
          const shifted = findShiftedOrderIds(prevOrder, orderedIds);
          const mustPoll = [];
          const unshiftedDue = [];
          ordered.forEach((target, orderIdx) => {
            if (!dueSet.has(target.chatId)) return;
            if (shifted.has(target.chatId) || this.#forcePollIds.has(target.chatId)) mustPoll.push(target);
            else unshiftedDue.push({ target, orderIdx });
          });
          if (mustPoll.length > 0) {
            await runWithConcurrency(mustPoll, this.#pollConcurrency, pollOne, shouldStop);
          }
          let unchangedRun = 0;
          let boundaryMaxMs = 0;
          let boundaryKnown = true;
          let stopOrderIdx = -1;
          for (let i = 0; i < unshiftedDue.length && !shouldStop(); i += EARLY_STOP_CONFIRM_COUNT) {
            const wave = unshiftedDue.slice(i, i + EARLY_STOP_CONFIRM_COUNT);
            const results = await Promise.all(wave.map((item) => pollOne(item.target)));
            for (let j = 0; j < wave.length; j += 1) {
              const res = results[j];
              if (res && res.headUnchanged) {
                unchangedRun += 1;
                const hm = res.headMs > 0 ? res.headMs : 0;
                if (unchangedRun === 1) {
                  boundaryKnown = hm > 0;
                  boundaryMaxMs = hm;
                } else if (hm > 0) {
                  boundaryMaxMs = Math.max(boundaryMaxMs, hm);
                } else {
                  boundaryKnown = false;
                }
                if (unchangedRun >= EARLY_STOP_CONFIRM_COUNT) {
                  stopOrderIdx = wave[j].orderIdx;
                  break;
                }
              } else {
                unchangedRun = 0;
                boundaryMaxMs = 0;
                boundaryKnown = true;
              }
            }
            if (stopOrderIdx >= 0) {
              if (boundaryKnown && boundaryMaxMs > 0) {
                for (let k = stopOrderIdx + 1; k < ordered.length; k += 1) {
                  const id = ordered[k].chatId;
                  if (!shifted.has(id) && this.#store.isChatSuspended(id)) {
                    provenQuietBounds.set(id, boundaryMaxMs);
                  }
                }
              }
              break;
            }
          }
        };

        // 4. Exact monotonic ordered-prefix probe (with K=2 confirmation & 5m full sweep) + AIMD concurrency
        await pollOrderedSlice('p2p', p2pTargets);
        await pollOrderedSlice('group', orderedGroupTargets);
        const unorderedDue = unorderedGroupTargets.filter((t) => dueSet.has(t.chatId));
        if (unorderedDue.length > 0 && !shouldStop()) {
          await runWithConcurrency(unorderedDue, this.#pollConcurrency, pollOne, shouldStop);
        }

        if (!shouldStop()) {
          if (cfg.directEnabled && activeP2pIds !== null) {
            this.#prevOrder.set('p2p', p2pTargets.map((t) => t.chatId));
          }
          if (orderedGroupTargets.length > 0) {
            this.#prevOrder.set('group', orderedGroupTargets.map((t) => t.chatId));
          } else {
            this.#prevOrder.delete('group');
          }
          if (fullSweep && (!cfg.directEnabled || activeP2pIds !== null)) {
            this.#lastFullSweepAt = this.#now();
          }
          if (polledChats >= this.#pollConcurrency) {
            this.#cleanHeavyCycles += 1;
            if (this.#cleanHeavyCycles >= 2) {
              this.#pollConcurrency = Math.min(POLL_CONCURRENCY_MAX, this.#pollConcurrency + 1);
              this.#cleanHeavyCycles = 0;
            }
          }
        }
      }

      if (!rateLimited && !this.#disposed) {
        await this.autoResumeExpired({ provenQuietBounds });
      }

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

    const hasChatOverride = (chatId) => Boolean(cfg.chatWorkers?.[chatId]) || Object.hasOwn(cfg.chatSkins ?? {}, chatId);
    const toDelete = new Set();
    for (const st of p2pEntries) {
      const hasOverride = hasChatOverride(st.chatId);
      // Immediately drop quarantined bot/self P2P entries (even if previously suspended) when they have no Worker session.
      if (this.#botP2pCache.has(st.chatId) && !st.sessionId && st.pending.length === 0 && !hasOverride) {
        toDelete.add(st.chatId);
        continue;
      }
      // Protect suspended (`owner_takeover` & `manual`) entries — deleting them would silently resume!
      if (isProtectedSuspend(st) || st.pending.length > 0 || hasOverride) continue;
      if (!st.suspendedAt && !st.sessionId && st.recentIds.length === 0 && !st.lastDispatchAt) {
        toDelete.add(st.chatId);
        continue;
      }
      if (activeP2pIds.has(st.chatId)) continue;
      const lastTouch = p2pLastTouchMs(st);
      if (lastTouch > 0 && now - lastTouch > P2P_STATE_RETENTION_MS) {
        toDelete.add(st.chatId);
      }
    }

    const remaining = p2pEntries.filter((st) => !toDelete.has(st.chatId));
    if (remaining.length > MAX_P2P_STATE_ENTRIES) {
      remaining.sort((a, b) => p2pLastTouchMs(b) - p2pLastTouchMs(a));
      for (const st of remaining.slice(MAX_P2P_STATE_ENTRIES)) {
        if (!isProtectedSuspend(st) && !activeP2pIds.has(st.chatId) && st.pending.length === 0 && !hasChatOverride(st.chatId)) {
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
        this.#headSigs.delete(id);
        changed = true;
      }
      prunedAny = changed;
      return changed ? { ...prev, chats } : prev;
    }).catch(() => undefined);
    if (prunedAny) {
      this.#emitStateChange({ type: 'config_updated', chatId: null, sessionId: null });
    }
  }

  async #fetchChatMessagesSince(chatId, startSec, { signal = undefined, maxPages = MAX_POLL_PAGES } = {}) {
    const all = [];
    let pageToken = '';
    let truncated = false;
    for (let page = 0; page < maxPages; page += 1) {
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
      if (res?.data?.has_more && page + 1 >= maxPages) {
        truncated = true;
        break;
      }
      if (!res?.data?.has_more || !res?.data?.page_token) break;
      pageToken = res.data.page_token;
    }
    all.sort((a, b) => parseCreateTimeMs(a?.create_time) - parseCreateTimeMs(b?.create_time));
    return { items: all, truncated };
  }

  async #pollChat(target, ownerOpenId, {
    skipSchedule = false,
    signal = undefined,
    maxPages = MAX_POLL_PAGES,
    failOnTruncated = false,
  } = {}) {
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

      const { items: rawItems, truncated } = await this.#fetchChatMessagesSince(target.chatId, startSec, { signal, maxPages });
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
      const newSelfIds = [];
      let liveSelfSet = null;
      let suspendedByOwner = false;
      const ownerSuspendReason = AVATAR_SUSPEND_REASONS.OWNER_TAKEOVER;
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
        if (this.#dispatcher.isSelfMessage?.(target.chatId, msgId)) {
          if (!liveSelfSet) liveSelfSet = new Set(live?.selfIds ?? []);
          if (!liveSelfSet.has(msgId)) {
            liveSelfSet.add(msgId);
            newSelfIds.push(msgId);
          }
          continue;
        }
        if (seenSet.has(msgId)) continue;

        const senderId = msg?.sender?.id ?? '';
        const senderType = msg?.sender?.sender_type ?? 'user';
        const senderName = msg?.sender?.sender_name ?? msg?.sender?.name ?? '';
        const msgAt = createMs || now;

        // Owner takeover: defer only while Avatar's own send is in flight; otherwise suspend this chat
        // immediately, discard all un-dispatched pending messages, and stop monitoring until explicitly or auto-resumed.
        if (senderId && senderId === ownerOpenId) {
          if (this.#dispatcher.isSendingTo?.(target.chatId)) {
            break;
          }
          seenSet.add(msgId);
          newRecentIds.push(msgId);
          trackCursor(createMs, msgId);
          if (!suspendedByOwner) {
            suspendedByOwner = true;
            suspendedAtMs = msgAt;
          }
          addedPending = [];
          if (msgAt > maxOwnerSpokeAt) maxOwnerSpokeAt = msgAt;
          stateMutated = true;
          continue;
        }

        // Once Owner took over in this batch, leave trailing messages unrecorded so resume catches up after the Owner's last reply.
        if (suspendedByOwner) {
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

      const truncatedPreflight = Boolean(failOnTruncated && truncated && !suspendedByOwner);
      this.#setTelemetry(target.chatId, {
        lastPollAt: doneAt,
        ...(truncatedPreflight
          ? { lastError: 'preflight message window truncated' }
          : { lastSuccessPollAt: doneAt, lastError: null }),
        ...(stateMutated ? { lastActivityAt: Math.max(nextCursorMs, doneAt) } : {}),
      });

      const titleChanged = Boolean(target.title && live && live.title !== target.title);
      const shouldPersist = stateMutated || titleChanged || Boolean(live && newSelfIds.length > 0);
      if (shouldPersist) {
        await this.#store.updateChatState(target.chatId, (cur) => {
          const mergedRecent = [...new Set([...cur.recentIds, ...newRecentIds])].slice(-AVATAR_MAX_RECENT_IDS);
          const mergedSelfIds = newSelfIds.length > 0
            ? [...new Set([...cur.selfIds, ...newSelfIds])].slice(-AVATAR_MAX_RECENT_IDS)
            : cur.selfIds;
          const mergedCursor = mergeCursorBoundary(cur.cursorMs, cur.cursorIds, nextCursorMs, nextCursorIds);
          const mergedOwnerSpokeAt = maxOwnerSpokeAt > 0
            ? Math.max(cur.ownerSpokeAt || 0, maxOwnerSpokeAt)
            : cur.ownerSpokeAt;

          if (cur.suspendedAt || suspendedByOwner) {
            const effectiveReason = cur.suspendReason ?? ownerSuspendReason;
            return {
              chatType: target.chatType,
              title: target.title || cur.title || '',
              cursorMs: mergedCursor.cursorMs,
              cursorIds: mergedCursor.cursorIds,
              recentIds: mergedRecent,
              selfIds: mergedSelfIds,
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
            selfIds: mergedSelfIds,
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

      let rawMaxMs = 0;
      const rawMaxIds = [];
      for (const item of rawItems) {
        const ms = parseCreateTimeMs(item?.create_time);
        const mid = typeof item?.message_id === 'string' ? item.message_id.trim() : '';
        if (ms > rawMaxMs) {
          rawMaxMs = ms;
          rawMaxIds.length = 0;
          if (mid) rawMaxIds.push(mid);
        } else if (ms === rawMaxMs && ms > 0 && mid) {
          rawMaxIds.push(mid);
        }
      }
      const afterCursorMs = afterState?.cursorMs ?? 0;
      const headMs = Math.max(afterCursorMs, rawMaxMs, preFetchCursor);
      const headIds = preFetchCursor > Math.max(afterCursorMs, rawMaxMs)
        ? []
        : (rawMaxMs > afterCursorMs
          ? rawMaxIds
          : (rawMaxMs === afterCursorMs && rawMaxIds.length
            ? [...new Set([...(afterState?.cursorIds ?? []), ...rawMaxIds])]
            : (afterState?.cursorIds ?? [])));
      const headSig = { ms: headMs, idsKey: headIds.slice(-AVATAR_MAX_CURSOR_IDS).join(',') };
      const prevSig = this.#headSigs.get(target.chatId);
      const headUnchanged = Boolean(
        !truncated
        && prevSig
        && !stateMutated
        && addedCount === 0
        && !suspendedByOwner
        && prevSig.ms === headSig.ms
        && prevSig.idsKey === headSig.idsKey,
      );
      if (!truncated) {
        this.#headSigs.set(target.chatId, headSig);
      }
      if (addedCount > 0 || suspendedByOwner || (prevSig && !headUnchanged)) {
        this.#lastActivitySignalAt = Math.max(this.#lastActivitySignalAt, doneAt);
      }

      return {
        addedCount,
        ownerSpoke: suspendedByOwner,
        suspended: isSuspendedAfter,
        truncated,
        headUnchanged,
        headMs,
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
      truncated: Boolean(locked.truncated),
      headUnchanged: Boolean(locked.headUnchanged),
      headMs: locked.headMs ?? 0,
      ...(locked.skipped ? { skipped: true, reason: locked.reason } : {}),
    };
  }

  // ==================== MANAGEMENT OPERATIONS ==================== (delegated to avatar-service.js)

  sessionStatus(sessionId) { return this.#service.sessionStatus(sessionId); }
  status() { return this.#service.status(); }
  updateConfig(patch) { return this.#service.updateConfig(patch); }
  addGroup(opts) {
    if (opts?.chatId) this.#headSigs.delete(String(opts.chatId).trim());
    return this.#service.addGroup(opts);
  }
  updateGroup(chatId, patch) { return this.#service.updateGroup(chatId, patch); }
  updateChatWorker(chatId, worker) { return this.#service.updateChatWorker(chatId, worker); }
  updateChatSkin(chatId, skin) { return this.#service.updateChatSkin(chatId, skin); }
  createSession(chatId) { return this.#service.createSession(chatId); }
  detachArchivedSession(sessionId, opts) { return this.#service.detachArchivedSession(sessionId, opts); }
  suspendChat(target, opts) { return this.#service.suspendChat(target, opts); }
  resumeChat(target, opts) { return this.#service.resumeChat(target, opts); }
  resumeAllSuspended(opts) { return this.#service.resumeAllSuspended(opts); }
  autoResumeExpired(opts) { return this.#service.autoResumeExpired(opts); }
  removeGroup(chatId) {
    if (chatId) {
      const cleanId = String(chatId).trim();
      this.#headSigs.delete(cleanId);
      this.#forcePollIds.delete(cleanId);
    }
    return this.#service.removeGroup(chatId);
  }
  discoverGroups(opts) { return this.#service.discoverGroups(opts); }
  flush(chatId = null) { return this.#service.flush(chatId); }

  dispose() {
    this.#disposed = true;
    this.stop();
    this.#telemetry.clear();
    this.#botP2pCache.clear();
    this.#botP2pDirty = false;
    this.#selfCheckedP2p.clear();
    this.#parentSenderCache.clear();
    this.#prevOrder.clear();
    this.#headSigs.clear();
    this.#forcePollIds.clear();
    this.#preflightInflight.clear();
    this.#stateListeners.clear();
    this.#dispatcher.dispose();
    this.#store.flushSync?.();
  }
}
