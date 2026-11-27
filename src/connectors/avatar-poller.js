/**
 * Pure single-path User Message Poller for Feishu Avatar Auto-Reply.
 *
 * Design highlights:
 * - Active P2P discovery via `GET /im/v1/chats?types=p2p&sort_type=ByActiveTimeDesc&page_size=30`
 *   (no blind polling of dormant P2P chats).
 * - Optional mute filtering via `POST /im/v1/chat_user_setting/batch_get_mute_status`.
 * - Fetches messages with `with_sender_name=true&card_msg_content_type=raw_card_content`
 *   (eliminates local name caches and member-list storms).
 * - Self-reply takeover: if owner replies manually in Feishu, clears un-dispatched pending
 *   batch and cancels debounce timer so the avatar never double-replies.
 * - Sequential per-chat polling + global 429 rate-limit backoff.
 * - Lightweight 1–2 poll deferral for bot streaming cards (`streaming_mode: true`).
 */
import {
  AVATAR_MAX_GROUPS,
  AVATAR_MAX_PENDING_PER_CHAT,
  AVATAR_MAX_RECENT_IDS,
} from './avatar-store.js';

const ACTIVE_P2P_PAGE_SIZE = 30;
const MAX_PARENT_CACHE = 200;
const MAX_STREAM_CARD_DEFERS = 2;

function parseCreateTimeMs(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n < 1e12 ? n * 1000 : n;
}

function extractMessageContent(msg) {
  const msgType = msg?.msg_type ?? 'unknown';
  const raw = msg?.body?.content ?? '';
  let parsed = null;
  try { parsed = raw ? JSON.parse(raw) : null; } catch {}

  const imageKeys = [];
  let text = '';
  let streamingCard = false;

  if (msgType === 'text') {
    text = parsed?.text ?? raw;
  } else if (msgType === 'post') {
    const loc = parsed?.zh_cn ?? parsed?.en_us ?? parsed;
    const lines = [];
    if (loc?.title) lines.push(loc.title);
    for (const para of loc?.content ?? []) {
      if (!Array.isArray(para)) continue;
      lines.push(para.map((node) => {
        if (node.tag === 'text' || node.tag === 'md') return node.text ?? '';
        if (node.tag === 'a') return `[${node.text ?? node.href}](${node.href})`;
        if (node.tag === 'at') return `@${node.user_name ?? node.user_id ?? ''}`;
        if (node.tag === 'img') {
          if (node.image_key) imageKeys.push(node.image_key);
          return `[图片:${node.image_key ?? ''}]`;
        }
        return '';
      }).join(''));
    }
    text = lines.join('\n').trim() || raw;
  } else if (msgType === 'image') {
    if (parsed?.image_key) imageKeys.push(parsed.image_key);
    text = '[图片]';
  } else if (msgType === 'file') {
    text = `[文件: ${parsed?.file_name ?? parsed?.file_key ?? ''}]`;
  } else if (msgType === 'audio') {
    text = '[语音消息]';
  } else if (msgType === 'media') {
    text = `[视频: ${parsed?.file_name ?? ''}]`;
  } else if (msgType === 'interactive') {
    streamingCard = parsed?.config?.streaming_mode === true || /"streaming_mode"\s*:\s*true/.test(raw);
    text = parsed?.title ? `[卡片: ${parsed.title}] ${raw.slice(0, 600)}` : raw.slice(0, 800);
  } else {
    text = raw || `[${msgType}]`;
  }

  // Resolve @_user_N placeholders using message.mentions if present
  if (Array.isArray(msg?.mentions)) {
    for (const m of msg.mentions) {
      if (m?.key && m?.name) {
        text = text.replaceAll(m.key, `@${m.name}`);
      }
    }
  }

  return { text: text.trim(), imageKeys, streamingCard };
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
  #setInterval;
  #clearInterval;
  #timer = null;
  #polling = false;
  #backoffUntil = 0;
  #lastCycleAt = null;
  #lastCycleError = null;
  #parentSenderCache = new Map();     // messageId -> senderOpenId
  #deferredStreamCounts = new Map();  // messageId -> defer count
  #disposed = false;

  constructor({
    core,
    store,
    dispatcher,
    logger = console,
    now = () => Date.now(),
    setInterval: setIntervalImpl = setInterval,
    clearInterval: clearIntervalImpl = clearInterval,
  }) {
    this.#core = core;
    this.#store = store;
    this.#dispatcher = dispatcher;
    this.#logger = logger;
    this.#now = now;
    this.#setInterval = setIntervalImpl;
    this.#clearInterval = clearIntervalImpl;
  }

  get store() { return this.#store; }
  get dispatcher() { return this.#dispatcher; }

  start() {
    if (this.#disposed) return;
    this.#restartTimer();
    if (this.#store.config.enabled) {
      this.#dispatcher.resume();
      void this.pollOnce();
    }
  }

  stop() {
    this.#dispatcher.pause();
    if (this.#timer) {
      this.#clearInterval(this.#timer);
      this.#timer = null;
    }
  }

  #restartTimer() {
    if (this.#timer) {
      this.#clearInterval(this.#timer);
      this.#timer = null;
    }
    if (this.#disposed || !this.#store.config.enabled) return;
    this.#timer = this.#setInterval(() => { void this.pollOnce(); }, this.#store.config.pollIntervalMs);
    this.#timer?.unref?.();
  }

  async #ensureOwnerAligned() {
    const auth = this.#core.userAuth.status();
    const ownerOpenId = auth?.authorized ? (auth.user?.openId ?? '') : '';
    if (!ownerOpenId) return null;

    const storedOwner = this.#store.state.ownerOpenId;
    if (storedOwner && storedOwner !== ownerOpenId) {
      this.#dispatcher.pause();
      await this.#store.resetForOwner(ownerOpenId);
      if (this.#store.config.enabled) this.#dispatcher.resume();
    } else if (!storedOwner) {
      await this.#store.updateState((prev) => ({ ...prev, ownerOpenId }));
    }

    // If directEnabled belonged to a different owner, turn it off safely
    if (this.#store.config.directEnabled && this.#store.config.directOwnerOpenId && this.#store.config.directOwnerOpenId !== ownerOpenId) {
      await this.#store.updateConfig((prev) => ({
        ...prev,
        directEnabled: false,
        directStartedAt: null,
        directOwnerOpenId: '',
      }));
    }
    return ownerOpenId;
  }

  async #fetchMutedChatIds(chatIds) {
    const muted = new Set();
    if (!this.#store.config.excludeMuted || !chatIds.length) return muted;
    for (let i = 0; i < chatIds.length; i += 50) {
      try {
        const res = await this.#core.client.request({
          method: 'POST',
          path: '/open-apis/im/v1/chat_user_setting/batch_get_mute_status',
          data: { chat_ids: chatIds.slice(i, i + 50) },
          identity: 'user',
        });
        const items = res?.data?.items ?? res?.data?.mute_statuses ?? [];
        for (const item of items) {
          const id = item?.chat_id;
          const isMuted = item?.is_muted === true || item?.mute === true || item?.muted === true;
          if (id && isMuted) muted.add(id);
        }
      } catch {
        // Non-fatal if scope isn't granted
        break;
      }
    }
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
      .filter((c) => c?.chat_id)
      .map((c) => ({
        chatId: c.chat_id,
        chatType: 'p2p',
        title: c.name ?? '',
      }));
  }

  async pollOnce() {
    if (this.#disposed || this.#polling || !this.#store.config.enabled) {
      return { skipped: true };
    }
    const now = this.#now();
    if (now < this.#backoffUntil) {
      return { skipped: true, backoffUntil: this.#backoffUntil };
    }

    this.#polling = true;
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

      // 1. Active P2P chats (single sorted request)
      if (cfg.directEnabled) {
        try {
          const p2p = await this.#discoverActiveP2P();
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
          if (err?.subtype === 'rate_limited') {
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

      // 3. Batch mute filter (single call)
      const mutedSet = await this.#fetchMutedChatIds(targets.map((t) => t.chatId));

      // 4. Sequential per-chat incremental polling
      for (const target of targets) {
        if (this.#disposed || !this.#store.config.enabled) break;
        if (mutedSet.has(target.chatId)) continue;
        try {
          const added = await this.#pollChat(target, ownerOpenId);
          polledChats += 1;
          queuedMessages += added;
        } catch (err) {
          if (err?.subtype === 'rate_limited') {
            this.#backoffUntil = this.#now() + ((err.retryAfterSeconds ?? 30) * 1000);
            this.#lastCycleError = err.message;
            break;
          }
          const msg = err?.message || String(err);
          await this.#store.updateChatState(target.chatId, () => ({
            chatType: target.chatType,
            title: target.title,
            lastPollAt: this.#now(),
            lastError: msg,
          })).catch(() => undefined);
        }
      }

      this.#lastCycleAt = this.#now();
      return { polledChats, queuedMessages };
    } finally {
      this.#polling = false;
    }
  }

  async #pollChat(target, ownerOpenId) {
    const now = this.#now();
    const existing = this.#store.state.chats[target.chatId];
    const effectiveCursor = Math.max(existing?.cursorMs ?? 0, target.floorMs ?? 0);
    const startSec = String(Math.floor(Math.max(0, effectiveCursor - 1000) / 1000));

    const res = await this.#core.client.request({
      method: 'GET',
      path: '/open-apis/im/v1/messages',
      params: {
        container_id_type: 'chat',
        container_id: target.chatId,
        start_time: startSec,
        sort_type: 'ByCreateTimeAsc',
        page_size: 50,
        with_sender_name: true,
        card_msg_content_type: 'raw_card_content',
      },
      identity: 'user',
    });

    const rawItems = (res?.data?.items ?? [])
      .slice()
      .sort((a, b) => parseCreateTimeMs(a?.create_time) - parseCreateTimeMs(b?.create_time));

    const seenSet = new Set(existing?.recentIds ?? []);
    const recentIds = [...(existing?.recentIds ?? [])];
    let nextCursorMs = effectiveCursor;
    let pending = [...(existing?.pending ?? [])];
    let firstPendingAt = existing?.firstPendingAt ?? null;
    let ownerTookOver = false;
    let addedCount = 0;

    for (const msg of rawItems) {
      const msgId = msg?.message_id;
      if (!msgId || msg?.deleted || msg?.msg_type === 'system') continue;
      const createMs = parseCreateTimeMs(msg?.create_time);
      if (createMs && createMs < target.floorMs) continue;
      if (seenSet.has(msgId)) continue;

      const senderId = msg?.sender?.id ?? '';
      const senderType = msg?.sender?.sender_type ?? 'user';
      const senderName = msg?.sender?.sender_name ?? msg?.sender?.name ?? '';

      // Self-reply takeover: if owner spoke manually, clear older pending batch & advance cursor
      if (senderId && senderId === ownerOpenId) {
        seenSet.add(msgId);
        recentIds.push(msgId);
        if (createMs > nextCursorMs) nextCursorMs = createMs;
        if (pending.length > 0) {
          pending = [];
          firstPendingAt = null;
          ownerTookOver = true;
        }
        continue;
      }

      // Skip bot/app messages unless explicitly enabled for this group
      if (senderType === 'app' && !target.replyToBots) {
        seenSet.add(msgId);
        recentIds.push(msgId);
        if (createMs > nextCursorMs) nextCursorMs = createMs;
        continue;
      }

      const { text, imageKeys, streamingCard } = extractMessageContent(msg);

      // Lightweight 1-2 poll deferral for bot streaming cards
      if (streamingCard && senderType === 'app') {
        const count = (this.#deferredStreamCounts.get(msgId) ?? 0) + 1;
        if (count <= MAX_STREAM_CARD_DEFERS) {
          this.#deferredStreamCounts.set(msgId, count);
          break; // hold cursor before this streaming message until next poll
        }
        this.#deferredStreamCounts.delete(msgId);
      }

      seenSet.add(msgId);
      recentIds.push(msgId);
      if (createMs > nextCursorMs) nextCursorMs = createMs;

      // Trigger matching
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

    await this.#store.updateChatState(target.chatId, () => ({
      chatType: target.chatType,
      title: target.title || existing?.title || '',
      cursorMs: nextCursorMs,
      recentIds: recentIds.slice(-AVATAR_MAX_RECENT_IDS),
      pending,
      firstPendingAt,
      lastPollAt: now,
      lastError: null,
    }));

    if (ownerTookOver && pending.length === 0) {
      this.#dispatcher.cancel(target.chatId);
    } else if (addedCount > 0) {
      this.#dispatcher.schedule(target.chatId);
    }

    return addedCount;
  }

  // ==================== MANAGEMENT OPERATIONS ====================

  status() {
    const cfg = this.#store.config;
    const state = this.#store.state;
    const auth = this.#core.userAuth.status();
    const chats = [];

    for (const group of Object.values(cfg.groups)) {
      const st = state.chats[group.chatId];
      const pendingCount = st?.pending?.length ?? 0;
      const lastActivityAt = Math.max(st?.lastDispatchAt || 0, st?.cursorMs || 0, st?.firstPendingAt || 0) || null;
      chats.push({
        chatId: group.chatId,
        chatType: 'group',
        title: group.title || st?.title || '',
        mode: group.mode,
        keywords: [...group.keywords],
        replyToBots: group.replyToBots,
        worker: cfg.chatWorkers?.[group.chatId] ?? null,
        sessionId: st?.sessionId ?? null,
        pendingCount,
        lastPollAt: st?.lastPollAt ?? null,
        lastDispatchAt: st?.lastDispatchAt ?? null,
        lastActivityAt,
        lastError: st?.lastError ?? null,
        ...this.#dispatcher.status(group.chatId),
      });
    }

    for (const st of Object.values(state.chats)) {
      if (st.chatType !== 'p2p') continue;
      if (cfg.groups[st.chatId]) continue;
      const pendingCount = st.pending?.length ?? 0;
      const lastActivityAt = Math.max(st.lastDispatchAt || 0, st.cursorMs || 0, st.firstPendingAt || 0) || null;
      chats.push({
        chatId: st.chatId,
        chatType: 'p2p',
        title: st.title || '',
        mode: 'all',
        keywords: [],
        replyToBots: false,
        worker: cfg.chatWorkers?.[st.chatId] ?? null,
        sessionId: st.sessionId ?? null,
        pendingCount,
        lastPollAt: st.lastPollAt ?? null,
        lastDispatchAt: st.lastDispatchAt ?? null,
        lastActivityAt,
        lastError: st.lastError ?? null,
        ...this.#dispatcher.status(st.chatId),
      });
    }

    // Sort by activity descending: pending batches first, then most recent activity/dispatch, then last poll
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
      worker: cfg.worker,
      authorized: auth.authorized === true,
      ownerOpenId: auth.user?.openId ?? null,
      lastCycleAt: this.#lastCycleAt,
      lastCycleError: this.#lastCycleError,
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
      if (typeof patch.excludeMuted === 'boolean') next.excludeMuted = patch.excludeMuted;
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

    if (patch.directEnabled === false) {
      for (const st of Object.values(this.#store.state.chats)) {
        if (st.chatType === 'p2p') this.#dispatcher.cancel(st.chatId);
      }
    }

    if (this.#store.config.enabled) {
      this.#dispatcher.resume();
      this.#restartTimer();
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
      if (!worker || typeof worker !== 'object') {
        delete chatWorkers[cleanId];
      } else {
        chatWorkers[cleanId] = worker;
      }
      return { ...prev, chatWorkers };
    });
    await this.#dispatcher.applyLiveWorkerConfig(cleanId);
    return this.status();
  }

  async removeGroup(chatId) {
    const cleanId = typeof chatId === 'string' ? chatId.trim() : '';
    if (!cleanId) return this.status();
    this.#dispatcher.cancel(cleanId);
    await this.#store.updateConfig((prev) => {
      const groups = { ...prev.groups };
      delete groups[cleanId];
      const chatWorkers = { ...(prev.chatWorkers ?? {}) };
      delete chatWorkers[cleanId];
      return { ...prev, groups, chatWorkers };
    });
    // Clear un-dispatched pending batch while keeping worker sessionId for reference
    await this.#store.updateChatState(cleanId, () => ({ pending: [], firstPendingAt: null }));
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
      return (res?.data?.items ?? []).map((entry) => {
        const c = entry?.meta_data ?? entry ?? {};
        return { chatId: c.chat_id ?? '', title: c.name ?? '', description: c.description ?? '' };
      }).filter((c) => c.chatId);
    }
    const res = await this.#core.client.request({
      method: 'GET',
      path: '/open-apis/im/v1/chats',
      params: { sort_type: 'ByActiveTimeDesc', page_size: Math.min(50, Math.max(1, limit)) },
      identity: 'user',
    });
    return (res?.data?.items ?? []).map((c) => ({
      chatId: c.chat_id ?? '',
      title: c.name ?? '',
      description: c.description ?? '',
    })).filter((c) => c.chatId);
  }

  async flush(chatId = null) {
    if (chatId) return this.#dispatcher.flush(chatId);
    const results = {};
    for (const st of Object.values(this.#store.state.chats)) {
      if (st.pending.length > 0) {
        results[st.chatId] = await this.#dispatcher.flush(st.chatId);
      }
    }
    return results;
  }

  dispose() {
    this.#disposed = true;
    this.stop();
    this.#parentSenderCache.clear();
    this.#deferredStreamCounts.clear();
    this.#dispatcher.dispose();
  }
}
