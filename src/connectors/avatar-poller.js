/**
 * User Message Poller for Feishu Avatar Auto-Reply.
 *
 * Architecture highlights:
 * - Zero-write-storm persistence: `lastPollAt`, `lastError`, and mute cache stay in memory;
 *   `avatar-state.json` is written ONLY when durable state (`cursorMs`, `pending`, `recentIds`,
 *   `sessionId`, `title`) actually changes.
 * - Strict P2P filtering (`p2p_target_type === 'user'`, excluding self Bot) + lazy P2P state
 *   creation so quiet historical contacts never clutter state or UI.
 * - Hot/warm tiered polling with recursive `setTimeout` scheduling (prevents slow-cycle overlap).
 * - Graceful Owner takeover: manual owner reply does NOT interrupt any in-flight reply;
 *   instead it clears un-dispatched pending messages and pauses NEW avatar triggers in that
 *   chat for `ownerCooldownMs` (default 3 min, auto-extended while owner keeps chatting).
 * - Correct 429 global backoff matching `FeishuError` (`type === 'rate_limit'` / `subtype === 'throttled'`).
 */
import { extractMessageContent } from '../core/message-codec.js';
import {
  AVATAR_DEFAULT_OWNER_COOLDOWN_MS,
  AVATAR_MAX_GROUPS,
  AVATAR_MAX_PENDING_PER_CHAT,
  AVATAR_MAX_RECENT_IDS,
} from './avatar-store.js';

const ACTIVE_P2P_PAGE_SIZE = 30;
const MAX_POLL_PAGES = 3;
const MUTE_BATCH_SIZE = 100;
const MUTE_CACHE_TTL_MS = 3 * 60_000;
const HOT_CHAT_WINDOW_MS = 10 * 60_000;
const WARM_POLL_STRIDE = 3;
const MAX_PARENT_CACHE = 200;
const MAX_STREAM_CARD_DEFERS = 2;
const P2P_STATE_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_P2P_STATE_ENTRIES = 100;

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
  #telemetry = new Map();             // chatId -> { lastPollAt, lastError, lastActivityAt }
  #ownerTakeoverUntil = new Map();    // chatId -> epochMs (in-memory cooldown while owner is active)
  #muteCache = { muted: new Set(), expiresAt: 0, warning: null };
  #parentSenderCache = new Map();     // messageId -> senderOpenId
  #deferredStreamCounts = new Map();  // messageId -> defer count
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
  }

  get store() { return this.#store; }
  get dispatcher() { return this.#dispatcher; }

  start() {
    if (this.#disposed) return;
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

  async #ensureOwnerAligned() {
    const auth = this.#core.userAuth.status();
    const ownerOpenId = auth?.authorized ? (auth.user?.openId ?? '') : '';
    if (!ownerOpenId) return null;

    const storedOwner = this.#store.state.ownerOpenId;
    if (storedOwner && storedOwner !== ownerOpenId) {
      this.#dispatcher.pause();
      this.#telemetry.clear();
      this.#ownerTakeoverUntil.clear();
      this.#muteCache = { muted: new Set(), expiresAt: 0, warning: null };
      await this.#store.resetForOwner(ownerOpenId);
      if (this.#store.config.enabled) this.#dispatcher.resume();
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
    if (!forceRefresh && now < this.#muteCache.expiresAt) {
      return this.#muteCache.muted;
    }
    const muted = new Set();
    let warning = null;
    for (let i = 0; i < chatIds.length; i += MUTE_BATCH_SIZE) {
      try {
        const res = await this.#core.client.request({
          method: 'POST',
          path: '/open-apis/im/v1/chat_user_setting/batch_get_mute_status',
          data: { chat_ids: chatIds.slice(i, i + MUTE_BATCH_SIZE) },
          identity: 'user',
        });
        const items = res?.data?.items ?? res?.data?.mute_statuses ?? [];
        for (const item of items) {
          const id = item?.chat_id;
          const isMuted = item?.is_muted === true || item?.mute === true || item?.muted === true;
          if (id && isMuted) muted.add(id);
        }
      } catch (err) {
        warning = `免打扰查询不可用（${err?.message || '可能缺少 im:chat.user_setting:read'}）`;
        break;
      }
    }
    this.#muteCache = {
      muted,
      expiresAt: now + MUTE_CACHE_TTL_MS,
      warning,
    };
    return muted;
  }

  async #isReplyToOwner(parentId, ownerOpenId) {
    if (!parentId || !ownerOpenId) return false;
    if (this.#parentSenderCache.has(parentId)) {
      return this.#parentSenderCache.get(parentId) === ownerOpenId;
    }
    try {
      const res = await this.#core.client.request({
        method: 'GET',
        path: `/open-apis/im/v1/messages/${encodeURIComponent(parentId)}`,
        identity: 'user',
      });
      const senderId = res?.data?.items?.[0]?.sender?.id ?? '';
      if (this.#parentSenderCache.size >= MAX_PARENT_CACHE) {
        this.#parentSenderCache.delete(this.#parentSenderCache.keys().next().value);
      }
      this.#parentSenderCache.set(parentId, senderId);
      return senderId === ownerOpenId;
    } catch {
      return false;
    }
  }

  async #discoverActiveP2P() {
    const botOpenId = this.#core.configStore.app?.botOpenId ?? '';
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
    return (res?.data?.items ?? [])
      .filter((c) => {
        if (!c?.chat_id) return false;
        if (c.chat_status && c.chat_status !== 'normal') return false;
        // Skip app/bot P2P conversations (including our own Bot DM)
        if (c.p2p_target_type && c.p2p_target_type !== 'user') return false;
        if (botOpenId && c.p2p_target_id === botOpenId) return false;
        return true;
      })
      .map((c) => ({
        chatId: c.chat_id,
        chatType: 'p2p',
        title: c.name ?? '',
      }));
  }

  #shouldPollTarget(target, now, forceAll) {
    if (forceAll) return true;
    const tel = this.#telemetry.get(target.chatId);
    if (!tel?.lastPollAt) return true; // always poll once after startup
    const st = this.#store.state.chats[target.chatId];
    if (st?.pending?.length > 0) return true;
    const lastActivity = Math.max(st?.lastDispatchAt || 0, st?.cursorMs || 0, tel.lastActivityAt || 0);
    if (lastActivity > 0 && now - lastActivity <= HOT_CHAT_WINDOW_MS) return true;
    // Warm/quiet chats poll every WARM_POLL_STRIDE cycles
    return (this.#cycleSeq % WARM_POLL_STRIDE) === 0;
  }

  async pollOnce({ forceAll = false } = {}) {
    if (this.#disposed || this.#polling || !this.#store.config.enabled) {
      return { skipped: true };
    }
    const now = this.#now();
    if (now < this.#backoffUntil) {
      return { skipped: true, backoffUntil: this.#backoffUntil };
    }

    this.#polling = true;
    this.#cycleSeq += 1;
    this.#lastCycleError = null;
    let polledChats = 0;
    let queuedMessages = 0;

    try {
      const ownerOpenId = await this.#ensureOwnerAligned();
      if (!ownerOpenId) {
        return { skipped: true, reason: 'user_not_authorized' };
      }

      const cfg = this.#store.config;
      const targets = [];

      // 1. Active human P2P chats (single sorted request)
      let activeP2pIds = null;
      if (cfg.directEnabled) {
        try {
          const p2p = await this.#discoverActiveP2P();
          activeP2pIds = new Set(p2p.map((item) => item.chatId));
          for (const item of p2p) {
            targets.push({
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
            this.#backoffUntil = this.#now() + ((err.retryAfterSeconds ?? 30) * 1000);
            this.#lastCycleError = err.message;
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

      if (!targets.length) {
        this.#lastCycleAt = this.#now();
        return { polledChats: 0, queuedMessages: 0 };
      }

      // 3. Cached batch mute filter (100/req, 3m TTL)
      const mutedSet = await this.#fetchMutedChatIds(targets.map((t) => t.chatId), { forceRefresh: forceAll });

      // 4. Tiered sequential per-chat incremental polling
      for (const target of targets) {
        if (this.#disposed || !this.#store.config.enabled) break;
        if (mutedSet.has(target.chatId)) continue;
        if (!this.#shouldPollTarget(target, now, forceAll)) continue;

        try {
          const added = await this.#pollChat(target, ownerOpenId);
          polledChats += 1;
          queuedMessages += added;
        } catch (err) {
          if (isRateLimitError(err)) {
            this.#backoffUntil = this.#now() + ((err.retryAfterSeconds ?? 30) * 1000);
            this.#lastCycleError = err.message;
            break;
          }
          this.#setTelemetry(target.chatId, {
            lastPollAt: this.#now(),
            lastError: err?.message || String(err),
          });
        }
      }

      if (activeP2pIds) {
        await this.#pruneDormantP2pStates(activeP2pIds);
      }

      this.#lastCycleAt = this.#now();
      return { polledChats, queuedMessages };
    } finally {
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
      if (st.pending.length > 0 || cfg.chatWorkers?.[st.chatId]) continue;
      // Clean up legacy empty P2P placeholders (e.g. app/bot or never-messaged rows from earlier versions)
      if (!st.sessionId && st.recentIds.length === 0 && !st.lastDispatchAt) {
        toDelete.add(st.chatId);
        continue;
      }
      if (activeP2pIds.has(st.chatId)) continue;
      const lastTouch = Math.max(st.lastDispatchAt || 0, st.cursorMs || 0);
      if (lastTouch > 0 && now - lastTouch > P2P_STATE_RETENTION_MS) {
        toDelete.add(st.chatId);
      }
    }

    const remaining = p2pEntries.filter((st) => !toDelete.has(st.chatId));
    if (remaining.length > MAX_P2P_STATE_ENTRIES) {
      remaining.sort((a, b) => (
        Math.max(b.lastDispatchAt || 0, b.cursorMs || 0)
        - Math.max(a.lastDispatchAt || 0, a.cursorMs || 0)
      ));
      for (const st of remaining.slice(MAX_P2P_STATE_ENTRIES)) {
        if (!activeP2pIds.has(st.chatId) && st.pending.length === 0 && !cfg.chatWorkers?.[st.chatId]) {
          toDelete.add(st.chatId);
        }
      }
    }

    if (toDelete.size === 0) return;
    await this.#store.updateState((prev) => {
      const chats = { ...prev.chats };
      for (const id of toDelete) {
        delete chats[id];
        this.#telemetry.delete(id);
      }
      return { ...prev, chats };
    }).catch(() => undefined);
  }

  async #fetchChatMessagesSince(chatId, startSec) {
    const all = [];
    let pageToken = '';
    for (let page = 0; page < MAX_POLL_PAGES; page += 1) {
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
      });
      const items = res?.data?.items ?? [];
      all.push(...items);
      if (!res?.data?.has_more || !res?.data?.page_token) break;
      pageToken = res.data.page_token;
    }
    return all.sort((a, b) => parseCreateTimeMs(a?.create_time) - parseCreateTimeMs(b?.create_time));
  }

  async #pollChat(target, ownerOpenId) {
    const now = this.#now();
    const existing = this.#store.state.chats[target.chatId];
    const effectiveCursor = Math.max(existing?.cursorMs ?? 0, target.floorMs ?? 0);
    const startSec = String(Math.floor(Math.max(0, effectiveCursor - 1000) / 1000));

    const rawItems = await this.#fetchChatMessagesSince(target.chatId, startSec);

    const seenSet = new Set(existing?.recentIds ?? []);
    const recentIds = [...(existing?.recentIds ?? [])];
    let nextCursorMs = effectiveCursor;
    let pending = [...(existing?.pending ?? [])];
    let firstPendingAt = existing?.firstPendingAt ?? null;
    let ownerSpoke = false;
    let addedCount = 0;
    let stateMutated = false;

    const cooldownMs = this.#store.config.ownerCooldownMs ?? AVATAR_DEFAULT_OWNER_COOLDOWN_MS;

    for (const msg of rawItems) {
      const msgId = msg?.message_id;
      if (!msgId || msg?.deleted || msg?.msg_type === 'system') continue;
      const createMs = parseCreateTimeMs(msg?.create_time);
      if (createMs && createMs < target.floorMs) continue;
      if (seenSet.has(msgId) || this.#dispatcher.isSelfMessage?.(target.chatId, msgId)) continue;

      const senderId = msg?.sender?.id ?? '';
      const senderType = msg?.sender?.sender_type ?? 'user';
      const senderName = msg?.sender?.sender_name ?? msg?.sender?.name ?? '';
      const msgAt = createMs || now;

      // Graceful Owner takeover: if owner spoke manually, defer only while Avatar's own send is in flight;
      // otherwise clear un-dispatched pending messages and enter/extend the owner cooldown window
      // (without interrupting any in-flight reply).
      if (senderId && senderId === ownerOpenId) {
        if (this.#dispatcher.isSendingTo?.(target.chatId)) {
          break;
        }
        seenSet.add(msgId);
        recentIds.push(msgId);
        if (createMs > nextCursorMs) nextCursorMs = createMs;
        ownerSpoke = true;
        stateMutated = true;
        if (pending.length > 0) {
          pending = [];
          firstPendingAt = null;
        }
        if (cooldownMs > 0) {
          const nextUntil = msgAt + cooldownMs;
          const prevUntil = this.#ownerTakeoverUntil.get(target.chatId) ?? 0;
          if (nextUntil > prevUntil) this.#ownerTakeoverUntil.set(target.chatId, nextUntil);
        }
        continue;
      }

      if (senderType === 'app' && !target.replyToBots) {
        seenSet.add(msgId);
        recentIds.push(msgId);
        if (createMs > nextCursorMs) nextCursorMs = createMs;
        stateMutated = true;
        continue;
      }

      const { text, imageKeys, streamingCard } = extractMessageContent(msg, { includeKeys: true });

      // Lightweight 1-2 poll deferral for bot streaming cards
      if (streamingCard && senderType === 'app') {
        const count = (this.#deferredStreamCounts.get(msgId) ?? 0) + 1;
        if (count <= MAX_STREAM_CARD_DEFERS) {
          this.#deferredStreamCounts.set(msgId, count);
          break;
        }
        this.#deferredStreamCounts.delete(msgId);
      }

      seenSet.add(msgId);
      recentIds.push(msgId);
      if (createMs > nextCursorMs) nextCursorMs = createMs;
      stateMutated = true;

      // While owner is actively handling this chat, advance cursor normally but do NOT trigger avatar on new messages.
      const takeoverUntil = this.#ownerTakeoverUntil.get(target.chatId) ?? 0;
      if (takeoverUntil > 0) {
        if (msgAt < takeoverUntil) {
          continue;
        }
        this.#ownerTakeoverUntil.delete(target.chatId);
      }

      let triggered = target.mode === 'all';
      if (!triggered && (target.mode === 'mention' || target.mode === 'keyword')) {
        if (target.mode === 'keyword' && matchesKeywords(text, target.keywords)) {
          triggered = true;
        } else if (isMentioningOwner(msg, ownerOpenId)) {
          triggered = true;
        } else if (msg?.parent_id && await this.#isReplyToOwner(msg.parent_id, ownerOpenId)) {
          triggered = true;
        }
      }

      if (triggered) {
        if (pending.length === 0) firstPendingAt = now;
        pending.push({
          messageId: msgId,
          createTimeMs: createMs || now,
          senderId,
          senderName,
          senderType,
          msgType: msg?.msg_type ?? 'text',
          text,
          imageKeys,
          parentId: msg?.parent_id ?? null,
        });
        if (pending.length > AVATAR_MAX_PENDING_PER_CHAT) {
          pending = pending.slice(-AVATAR_MAX_PENDING_PER_CHAT);
        }
        addedCount += 1;
      }
    }

    // Update volatile telemetry in memory (never forces a disk rewrite)
    this.#setTelemetry(target.chatId, {
      lastPollAt: now,
      lastError: null,
      ...(stateMutated ? { lastActivityAt: Math.max(nextCursorMs, now) } : {}),
    });

    const titleChanged = Boolean(target.title && existing && existing.title !== target.title);
    // Lazy P2P persistence: only persist a P2P chat when it actually receives messages,
    // already exists in state, or has a title update on an existing record.
    const shouldPersist = stateMutated || titleChanged;
    if (shouldPersist) {
      await this.#store.updateChatState(target.chatId, () => ({
        chatType: target.chatType,
        title: target.title || existing?.title || '',
        cursorMs: nextCursorMs,
        recentIds: recentIds.slice(-AVATAR_MAX_RECENT_IDS),
        pending,
        firstPendingAt,
      }));
    }

    if (ownerSpoke && pending.length === 0) {
      // Clear pending debounce timer only — never interrupt an already running reply.
      this.#dispatcher.cancel(target.chatId);
    } else if (addedCount > 0) {
      this.#dispatcher.schedule(target.chatId);
    }

    return addedCount;
  }

  // ==================== MANAGEMENT OPERATIONS ====================

  #buildChatStatusRow(chatId, meta, st) {
    const cfg = this.#store.config;
    const tel = this.#telemetry.get(chatId);
    const disp = this.#dispatcher.status(chatId);
    const pendingCount = st?.pending?.length ?? 0;
    const lastActivityAt = Math.max(
      st?.lastDispatchAt || 0,
      st?.cursorMs || 0,
      st?.firstPendingAt || 0,
      tel?.lastActivityAt || 0,
    ) || null;
    const now = this.#now();
    const rawTakeoverUntil = this.#ownerTakeoverUntil.get(chatId) ?? 0;
    const ownerTakeoverUntil = rawTakeoverUntil > now ? rawTakeoverUntil : null;
    if (rawTakeoverUntil && !ownerTakeoverUntil) this.#ownerTakeoverUntil.delete(chatId);
    return {
      chatId,
      chatType: meta.chatType,
      title: meta.title || st?.title || '',
      mode: meta.mode,
      keywords: meta.keywords,
      replyToBots: meta.replyToBots,
      worker: cfg.chatWorkers?.[chatId] ?? null,
      sessionId: st?.sessionId ?? null,
      pendingCount,
      lastPollAt: tel?.lastPollAt ?? null,
      lastDispatchAt: st?.lastDispatchAt ?? null,
      lastActivityAt,
      lastError: disp.lastError || tel?.lastError || null,
      dispatching: disp.dispatching,
      scheduledAt: disp.scheduledAt,
      ownerTakeoverUntil,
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
      ));
    }

    for (const st of Object.values(state.chats)) {
      if (st.chatType !== 'p2p' || cfg.groups[st.chatId]) continue;
      chats.push(this.#buildChatStatusRow(
        st.chatId,
        { chatType: 'p2p', title: st.title, mode: 'all', keywords: [], replyToBots: false },
        st,
      ));
    }

    chats.sort((a, b) => (
      (b.pendingCount > 0 ? 1 : 0) - (a.pendingCount > 0 ? 1 : 0)
      || (b.lastActivityAt || 0) - (a.lastActivityAt || 0)
      || (b.lastPollAt || 0) - (a.lastPollAt || 0)
      || a.chatId.localeCompare(b.chatId)
    ));

    return {
      enabled: cfg.enabled,
      directEnabled: cfg.directEnabled,
      excludeMuted: cfg.excludeMuted,
      pollIntervalMs: cfg.pollIntervalMs,
      debounceMs: cfg.debounceMs,
      maxWaitMs: cfg.maxWaitMs,
      ownerCooldownMs: cfg.ownerCooldownMs,
      worker: cfg.worker,
      authorized: auth.authorized === true,
      ownerOpenId: auth.user?.openId ?? null,
      lastCycleAt: this.#lastCycleAt,
      lastCycleError: this.#lastCycleError || this.#muteCache.warning,
      backoffUntil: this.#backoffUntil > this.#now() ? this.#backoffUntil : null,
      chats,
    };
  }

  async updateConfig(patch = {}) {
    const auth = this.#core.userAuth.status();
    const now = this.#now();

    await this.#store.updateConfig((prev) => {
      const next = { ...prev };
      if (typeof patch.enabled === 'boolean') next.enabled = patch.enabled;
      if (typeof patch.excludeMuted === 'boolean') {
        next.excludeMuted = patch.excludeMuted;
        this.#muteCache.expiresAt = 0;
      }
      if (patch.pollIntervalMs !== undefined) next.pollIntervalMs = patch.pollIntervalMs;
      if (patch.debounceMs !== undefined) next.debounceMs = patch.debounceMs;
      if (patch.maxWaitMs !== undefined) next.maxWaitMs = patch.maxWaitMs;
      if (patch.ownerCooldownMs !== undefined) next.ownerCooldownMs = patch.ownerCooldownMs;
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
    return this.status();
  }

  async addGroup({ chatId, title = '', mode = 'mention', keywords = [], replyToBots = false }) {
    const cleanId = typeof chatId === 'string' ? chatId.trim() : '';
    if (!cleanId) throw new Error('缺少群聊 chatId');
    const currentGroups = this.#store.config.groups;
    if (!currentGroups[cleanId] && Object.keys(currentGroups).length >= AVATAR_MAX_GROUPS) {
      throw new Error(`最多监听 ${AVATAR_MAX_GROUPS} 个群聊`);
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
    await this.#store.updateChatState(cleanId, (cur) => ({
      chatType: 'group',
      title: title || cur.title || '',
      cursorMs: cur.cursorMs || now,
    }));
    this.#muteCache.expiresAt = 0;
    return this.status();
  }

  async updateGroup(chatId, patch = {}) {
    const cleanId = typeof chatId === 'string' ? chatId.trim() : '';
    if (!cleanId || !this.#store.config.groups[cleanId]) throw new Error(`未找到监听群聊: ${cleanId}`);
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
    return this.status();
  }

  async updateChatWorker(chatId, worker) {
    const cleanId = typeof chatId === 'string' ? chatId.trim() : '';
    if (!cleanId) throw new Error('缺少 chatId');
    await this.#store.updateConfig((prev) => {
      const chatWorkers = { ...(prev.chatWorkers ?? {}) };
      if (!worker || typeof worker !== 'object') delete chatWorkers[cleanId];
      else chatWorkers[cleanId] = worker;
      return { ...prev, chatWorkers };
    });
    await this.#dispatcher.applyLiveWorkerConfig(cleanId);
    return this.status();
  }

  resumeChat(chatId) {
    const cleanId = typeof chatId === 'string' ? chatId.trim() : '';
    if (cleanId) this.#ownerTakeoverUntil.delete(cleanId);
    return this.status();
  }

  async removeGroup(chatId) {
    const cleanId = typeof chatId === 'string' ? chatId.trim() : '';
    if (!cleanId) return this.status();
    this.#dispatcher.cancel(cleanId);
    this.#ownerTakeoverUntil.delete(cleanId);
    await this.#store.updateConfig((prev) => {
      const groups = { ...prev.groups };
      delete groups[cleanId];
      const chatWorkers = { ...(prev.chatWorkers ?? {}) };
      delete chatWorkers[cleanId];
      return { ...prev, groups, chatWorkers };
    });
    if (this.#store.state.chats[cleanId]) {
      await this.#store.updateChatState(cleanId, (cur) => (
        cur.sessionId ? { pending: [], firstPendingAt: null } : null
      ));
    }
    this.#telemetry.delete(cleanId);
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
      if (st.pending.length > 0 && this.#store.isChatMonitored(st.chatId)) {
        results[st.chatId] = await this.#dispatcher.flush(st.chatId);
      }
    }
    return results;
  }

  dispose() {
    this.#disposed = true;
    this.stop();
    this.#telemetry.clear();
    this.#ownerTakeoverUntil.clear();
    this.#parentSenderCache.clear();
    this.#deferredStreamCounts.clear();
    this.#dispatcher.dispose();
  }
}
