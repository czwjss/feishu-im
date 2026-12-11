/**
 * Management operations and status projection for Feishu Avatar (`createAvatarService`).
 *
 * Extracted from `avatar-poller.js` so polling mechanics stay decoupled from config CRUD,
 * manual suspend/resume anchoring, group discovery, and read models.
 */
import { assertNonControlPreset } from '../core/store.js';
import { assertValidCardSkinId } from '../core/card-skins.js';
import {
  AVATAR_MAX_CURSOR_IDS,
  AVATAR_MAX_GROUPS,
  AVATAR_MAX_RECENT_IDS,
  AVATAR_SUSPEND_REASONS,
} from './avatar-store.js';

const VALID_SUSPEND_REASONS = new Set(Object.values(AVATAR_SUSPEND_REASONS));
const RESUME_SCAN_PAGE_SIZE = 50;

function baseResumeCursorMs(cur) {
  return Math.max(cur?.cursorMs || 0, cur?.ownerSpokeAt || 0, cur?.resumedAt || 0);
}

function notConfiguredError(message) {
  return Object.assign(new Error(message), { code: 'not_configured' });
}

export function createAvatarService({
  core,
  store,
  dispatcher,
  telemetry,
  botP2pCache,
  muteCache,
  now,
  getPollConcurrency,
  parseCreateTimeMs,
  isRateLimitError,
  runWithConcurrency,
  getCycleMeta,
  recordRateLimit,
  setTelemetry,
  resolveChatId,
  maxResumeScanPages = 3,
  notifyDispatcherSuspended,
  onChatsResumed,
  emitStateChange,
  rescheduleAdaptive,
  stop,
}) {
  const detachingSessions = new Set();

  async function detachArchivedSession(sessionId, { emit = true } = {}) {
    const cleanSid = typeof sessionId === 'string' ? sessionId.trim() : '';
    if (!cleanSid || detachingSessions.has(cleanSid)) return false;
    const found = store.findChatBySession(cleanSid);
    if (!found || dispatcher.isScheduledOrActive?.(found.chatId)) return false;
    const { chatId } = found;
    detachingSessions.add(cleanSid);
    try {
      const cleared = await store.withChatLock(chatId, async () => {
        const cur = store.state.chats[chatId];
        if (!cur || cur.sessionId !== cleanSid || dispatcher.isScheduledOrActive?.(chatId)) return false;
        await store.updateChatState(chatId, () => ({ sessionId: null }), { immediate: true });
        return true;
      });
      if (cleared) {
        dispatcher.forgetSession?.(cleanSid);
        if (emit) emitStateChange({ type: 'session_detached', chatId, sessionId: null });
      }
      return cleared;
    } finally {
      detachingSessions.delete(cleanSid);
    }
  }

  function liveSessionIdOf(st) {
    const sid = st?.sessionId ?? null;
    if (!sid) return null;
    if (dispatcher.isSessionArchived?.(sid)) {
      void detachArchivedSession(sid, { emit: false }).catch(() => undefined);
      return null;
    }
    return sid;
  }

  function metaForChat(chatId, st) {
    const group = store.config.groups[chatId];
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

  function buildChatStatusRow(chatId, meta, st, configuredOverride = undefined) {
    const cfg = store.config;
    const tel = telemetry.get(chatId);
    const disp = dispatcher.status(chatId);
    const configured = configuredOverride !== undefined
      ? Boolean(configuredOverride)
      : store.isChatConfigured(chatId);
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
      skin: cfg.chatSkins && Object.hasOwn(cfg.chatSkins, chatId) ? cfg.chatSkins[chatId] : null,
      sessionId: liveSessionIdOf(st),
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

  function assertChatConfigured(chatId, actionLabel) {
    const group = store.config.groups[chatId];
    const existing = store.state.chats[chatId];
    if (!group && !existing) {
      throw notConfiguredError(`未找到分身会话: ${chatId}`);
    }
    if (!store.isChatConfigured(chatId)) {
      throw notConfiguredError(
        existing?.chatType === 'group'
          ? `该群聊已移出分身监听列表，无法${actionLabel}`
          : `私聊分身监听未开启，无法${actionLabel}`,
      );
    }
    return { group, existing };
  }

  /**
   * Scan recent Feishu history newest-first (up to `maxResumeScanPages × 50` items back to
   * `sinceMs`) so resume anchors right after the Owner's latest non-deleted, non-system message.
   * Also returns `latestMs` / `latestIds` (any message) for auto-resume quiet-window sliding and
   * forcing the next poll past early-stop when trailing messages await evaluation.
   */
  async function fetchResumeAnchor(chatId, sinceMs = 0) {
    const ts = now();
    const { backoffUntil } = getCycleMeta();
    if (!core.userAuth?.status?.()?.authorized || ts < backoffUntil) {
      return { fromServer: false, reachable: false, mode: 'fallback', anchorMs: ts, latestMs: 0, latestIds: [], boundaryIds: [] };
    }
    const ownerOpenId = store.state.ownerOpenId
      || core.userAuth?.status?.()?.user?.openId
      || '';
    const startSec = sinceMs > 0
      ? String(Math.floor(Math.max(0, sinceMs - 1000) / 1000))
      : '';
    let latestMs = 0;
    const latestIds = [];
    let ownerMs = 0;
    const ownerIds = [];
    let oldestMs = 0;
    let pageToken = '';
    let truncated = false;
    let done = false;
    try {
      for (let page = 0; page < maxResumeScanPages && !done; page += 1) {
        const res = await core.client.request({
          method: 'GET',
          path: '/open-apis/im/v1/messages',
          params: {
            container_id_type: 'chat',
            container_id: chatId,
            sort_type: 'ByCreateTimeDesc',
            page_size: RESUME_SCAN_PAGE_SIZE,
            ...(startSec ? { start_time: startSec } : {}),
            ...(pageToken ? { page_token: pageToken } : {}),
          },
          identity: 'user',
        });
        const items = Array.isArray(res?.data?.items) ? res.data.items : [];
        const sorted = items.length > 1
          ? [...items].sort((a, b) => parseCreateTimeMs(b?.create_time) - parseCreateTimeMs(a?.create_time))
          : items;
        for (const item of sorted) {
          const ms = parseCreateTimeMs(item?.create_time);
          const mid = typeof item?.message_id === 'string' ? item.message_id.trim() : '';
          const activeMsg = Boolean(mid && !item?.deleted && item?.msg_type !== 'system');
          if (ms > 0) {
            if (ms > latestMs) {
              latestMs = ms;
              latestIds.length = 0;
              if (activeMsg) latestIds.push(mid);
            } else if (ms === latestMs && activeMsg && !latestIds.includes(mid)) {
              latestIds.push(mid);
            }
            if (oldestMs === 0 || ms < oldestMs) oldestMs = ms;
          }
          if (!ownerOpenId) continue;
          if ((ownerMs > 0 && ms > 0 && ms < ownerMs) || (sinceMs > 0 && ms > 0 && ms < sinceMs)) {
            done = true;
            break;
          }
          if (!activeMsg || !(ms > 0)) continue;
          const senderId = item?.sender?.id ?? '';
          if (senderId && senderId === ownerOpenId) {
            if (ms > ownerMs) {
              ownerMs = ms;
              ownerIds.length = 0;
              ownerIds.push(mid);
            } else if (ms === ownerMs && !ownerIds.includes(mid)) {
              ownerIds.push(mid);
            }
          }
        }
        if (!ownerOpenId || done || !res?.data?.has_more || !res?.data?.page_token) break;
        if (page + 1 >= maxResumeScanPages) {
          truncated = true;
          break;
        }
        pageToken = res.data.page_token;
      }
      if (!ownerOpenId) {
        return latestMs > 0
          ? { fromServer: true, reachable: true, mode: 'latest', anchorMs: latestMs, latestMs, latestIds, boundaryIds: latestIds }
          : { fromServer: false, reachable: true, mode: 'keep', anchorMs: now(), latestMs: 0, latestIds: [], boundaryIds: [] };
      }
      if (ownerMs > 0) {
        return { fromServer: true, reachable: true, mode: 'owner', anchorMs: ownerMs, latestMs, latestIds, boundaryIds: ownerIds };
      }
      if (truncated && oldestMs > 0) {
        // Bound catch-up to the scanned window; `+1ms` avoids straddling an unscanned same-ms Owner message.
        const canBoundToWindow = oldestMs > sinceMs;
        return {
          fromServer: true,
          reachable: true,
          mode: 'truncated',
          anchorMs: canBoundToWindow ? oldestMs + 1 : latestMs,
          latestMs,
          latestIds,
          boundaryIds: canBoundToWindow ? [] : latestIds,
        };
      }
      return { fromServer: false, reachable: true, mode: 'keep', anchorMs: now(), latestMs, latestIds, boundaryIds: [] };
    } catch (err) {
      if (isRateLimitError(err)) recordRateLimit(err);
    }
    return { fromServer: false, reachable: false, mode: 'fallback', anchorMs: now(), latestMs: 0, latestIds: [], boundaryIds: [] };
  }

  async function applyAnchoredResume(cleanId, current, anchor, ts, { preservePending = false } = {}) {
    dispatcher.clearTurnWatermark?.(cleanId);
    dispatcher.clearRetryState?.(cleanId);

    let wasSuspended = false;
    if (current) {
      wasSuspended = Boolean(current.suspendedAt);
      await store.updateChatState(cleanId, (cur) => {
        const baseMs = baseResumeCursorMs(cur);
        const anchorMs = anchor.mode === 'keep'
          ? (baseMs > 0 ? baseMs : anchor.anchorMs)
          : Math.max(baseMs, anchor.anchorMs);
        const useBoundary = anchor.fromServer && anchor.anchorMs === anchorMs;
        const mergedRecent = useBoundary && anchor.boundaryIds.length
          ? [...new Set([...cur.recentIds, ...anchor.boundaryIds])].slice(-AVATAR_MAX_RECENT_IDS)
          : cur.recentIds;
        const nextCursorIds = useBoundary
          ? (anchorMs === cur.cursorMs
            ? [...new Set([...cur.cursorIds, ...anchor.boundaryIds])].slice(-AVATAR_MAX_CURSOR_IDS)
            : [...new Set(anchor.boundaryIds)].slice(-AVATAR_MAX_CURSOR_IDS))
          : (anchorMs === cur.cursorMs ? cur.cursorIds : []);
        let pendingContextSync = cur.pendingContextSync;
        if (cur.suspendedAt) {
          let fromMs = cur.ownerSpokeAt && cur.ownerSpokeAt < cur.suspendedAt
            ? cur.ownerSpokeAt
            : cur.suspendedAt;
          if (fromMs > anchorMs && cur.cursorMs > 0) {
            fromMs = Math.min(cur.cursorMs, anchorMs);
          } else if (fromMs > anchorMs) {
            fromMs = null;
          }
          pendingContextSync = { reason: 'resume', fromMs, toMs: anchorMs };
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
    const after = store.state.chats[cleanId];
    const nextCursorMs = after?.cursorMs ?? 0;
    const nextCursorIds = after?.cursorIds ?? [];
    const nextRecentIds = after?.recentIds ?? [];
    const hasTrailing = Boolean(
      anchor.latestMs > nextCursorMs
      || (
        anchor.latestMs > 0
        && anchor.latestMs === nextCursorMs
        && anchor.latestIds.some((id) => !nextCursorIds.includes(id) && !nextRecentIds.includes(id))
      ),
    );
    setTelemetry(cleanId, { lastActivityAt: Math.max(ts, anchor.latestMs || anchor.anchorMs), lastError: null });
    return {
      resumed: wasSuspended,
      hasTrailing,
      sessionId: after?.sessionId ?? null,
    };
  }

  async function resumeSingleChat(cleanId, { preservePending = false, onlyIfSuspended = false } = {}) {
    return store.withChatLock(cleanId, async () => {
      if (onlyIfSuspended) {
        if (!store.isChatConfigured(cleanId) || !store.state.chats[cleanId]?.suspendedAt) {
          return { resumed: false, hasTrailing: false, sessionId: null };
        }
      } else {
        assertChatConfigured(cleanId, '恢复监听');
      }

      const ts = now();
      const before = store.state.chats[cleanId];
      const anchor = await fetchResumeAnchor(cleanId, baseResumeCursorMs(before));
      if (!store.isChatConfigured(cleanId)) {
        if (onlyIfSuspended) return { resumed: false, hasTrailing: false, sessionId: null };
        assertChatConfigured(cleanId, '恢复监听');
      }

      const current = store.state.chats[cleanId];
      if (onlyIfSuspended && !current?.suspendedAt) {
        return { resumed: false, hasTrailing: false, sessionId: null };
      }

      return applyAnchoredResume(cleanId, current, anchor, ts, { preservePending });
    });
  }

  /**
   * Auto-resume `owner_takeover` / `manual` suspended chats once they have been genuinely quiet
   * on Feishu for `autoResumeAfterMs`. If a newer Feishu message falls within the quiet window,
   * slide `suspendedAt` forward instead of interrupting an active chat.
   */
  async function autoResumeExpired({ provenQuietBounds = null } = {}) {
    const windowMs = store.config.autoResumeAfterMs;
    const startTs = now();
    if (!(windowMs > 0) || startTs < (getCycleMeta().backoffUntil || 0)) {
      return { resumedCount: 0, extendedCount: 0 };
    }
    const candidates = Object.values(store.state.chats)
      .filter((st) => (
        Boolean(st.suspendedAt)
        && store.isChatConfigured(st.chatId)
        && (startTs - st.suspendedAt >= windowMs)
      ))
      .map((st) => st.chatId);
    if (candidates.length === 0) return { resumedCount: 0, extendedCount: 0 };

    const resumedChatIds = [];
    const forcePollIds = [];
    const resumedSessionIds = [];
    let extendedCount = 0;
    await runWithConcurrency(candidates, getPollConcurrency(), async (cleanId) => {
      if (now() < (getCycleMeta().backoffUntil || 0)) return;
      await store.withChatLock(cleanId, async () => {
        const curWindowMs = store.config.autoResumeAfterMs;
        const cur = store.state.chats[cleanId];
        if (
          !(curWindowMs > 0)
          || !store.isChatConfigured(cleanId)
          || !cur?.suspendedAt
          || (now() - cur.suspendedAt < curWindowMs)
        ) {
          return;
        }
        const baseMs = baseResumeCursorMs(cur);
        const boundMs = provenQuietBounds?.get?.(cleanId) ?? 0;
        const anchor = (boundMs > 0 && boundMs <= baseMs && (now() - boundMs >= curWindowMs))
          ? { fromServer: false, reachable: true, mode: 'keep', anchorMs: baseMs, latestMs: 0, latestIds: [], boundaryIds: [] }
          : await fetchResumeAnchor(cleanId, baseMs);
        if (!anchor.fromServer && !anchor.reachable) return;
        const ts = now();
        const latest = store.state.chats[cleanId];
        if (
          !store.isChatConfigured(cleanId)
          || !latest?.suspendedAt
        ) {
          return;
        }
        if (anchor.latestMs > latest.suspendedAt && (ts - anchor.latestMs < curWindowMs)) {
          await store.updateChatState(cleanId, () => ({ suspendedAt: anchor.latestMs }));
          extendedCount += 1;
          return;
        }
        const info = await applyAnchoredResume(cleanId, latest, anchor, ts, { preservePending: false });
        if (info.resumed) {
          resumedChatIds.push(cleanId);
          if (info.hasTrailing) forcePollIds.push(cleanId);
          if (info.sessionId) resumedSessionIds.push(info.sessionId);
        }
      });
    });

    if (resumedChatIds.length > 0) {
      onChatsResumed?.({ chatIds: resumedChatIds, forcePollIds });
      emitStateChange({
        type: 'resumed',
        reason: 'auto_resume',
        chatId: resumedChatIds.length === 1 ? resumedChatIds[0] : null,
        chatIds: resumedChatIds,
        sessionId: resumedSessionIds.length === 1 ? resumedSessionIds[0] : null,
        sessionIds: resumedSessionIds,
      });
    }
    return { resumedCount: resumedChatIds.length, extendedCount };
  }

  function sessionStatus(sessionId) {
    const cleanSid = typeof sessionId === 'string' ? sessionId.trim() : '';
    const st = cleanSid ? store.findChatBySession(cleanSid) : null;
    if (!st || !liveSessionIdOf(st)) {
      return { isAvatarSession: false, configured: false, enabled: false, chat: null };
    }
    const configured = store.isChatConfigured(st.chatId);
    return {
      isAvatarSession: true,
      configured,
      enabled: store.config.enabled && configured,
      chat: buildChatStatusRow(st.chatId, metaForChat(st.chatId, st), st, configured),
    };
  }

  function status() {
    const cfg = store.config;
    const state = store.state;
    const auth = core.userAuth.status();
    const { lastCycleAt, lastCycleError, backoffUntil } = getCycleMeta();
    const chats = [];

    for (const group of Object.values(cfg.groups)) {
      chats.push(buildChatStatusRow(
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

    const excludedP2p = new Set([...(state.botP2pIds ?? []), ...botP2pCache]);
    for (const st of Object.values(state.chats)) {
      if (st.chatType !== 'p2p' || cfg.groups[st.chatId]) continue;
      if (excludedP2p.has(st.chatId) && !st.sessionId) continue;
      chats.push(buildChatStatusRow(
        st.chatId,
        { chatType: 'p2p', title: st.title, mode: 'all', keywords: [], replyToBots: false },
        st,
        cfg.directEnabled && !excludedP2p.has(st.chatId),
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
    for (const c of chats) {
      if (!c.suspended) continue;
      if (c.suspendReason === AVATAR_SUSPEND_REASONS.MANUAL) manualSuspendedCount += 1;
      else takeoverCount += 1;
    }

    return {
      enabled: cfg.enabled,
      directEnabled: cfg.directEnabled,
      excludeMuted: cfg.excludeMuted,
      pollIntervalMs: cfg.pollIntervalMs,
      debounceMs: cfg.debounceMs,
      maxWaitMs: cfg.maxWaitMs,
      autoResumeAfterMs: cfg.autoResumeAfterMs,
      skin: cfg.skin,
      chatSkins: cfg.chatSkins,
      worker: cfg.worker,
      authorized: auth.authorized === true,
      ownerOpenId: auth.user?.openId ?? null,
      lastCycleAt,
      lastCycleError: lastCycleError || muteCache.warning,
      backoffUntil: backoffUntil > now() ? backoffUntil : null,
      suspendedCount: takeoverCount + manualSuspendedCount,
      takeoverCount,
      manualSuspendedCount,
      chats,
    };
  }

  async function updateConfig(patch = {}) {
    if (patch.worker && typeof patch.worker === 'object' && Object.hasOwn(patch.worker, 'agentPreset')) {
      assertNonControlPreset(patch.worker.agentPreset);
    }
    const nextSkin = patch.skin !== undefined
      ? assertValidCardSkinId(patch.skin, { fieldName: 'skin' })
      : undefined;
    const auth = core.userAuth.status();
    const ts = now();

    let wasEnabled = Boolean(store.config.enabled);
    await store.updateConfig((prev) => {
      wasEnabled = Boolean(prev.enabled);
      const next = { ...prev };
      if (typeof patch.enabled === 'boolean') next.enabled = patch.enabled;
      if (typeof patch.excludeMuted === 'boolean') {
        next.excludeMuted = patch.excludeMuted;
        muteCache.expiresAt = 0;
        muteCache.checkedIds.clear();
      }
      if (patch.pollIntervalMs !== undefined) next.pollIntervalMs = patch.pollIntervalMs;
      if (patch.debounceMs !== undefined) next.debounceMs = patch.debounceMs;
      if (patch.maxWaitMs !== undefined) next.maxWaitMs = patch.maxWaitMs;
      if (patch.autoResumeAfterMs !== undefined) next.autoResumeAfterMs = patch.autoResumeAfterMs;
      if (nextSkin !== undefined) next.skin = nextSkin;
      if (patch.worker && typeof patch.worker === 'object') {
        next.worker = { ...prev.worker, ...patch.worker };
      }
      if (typeof patch.directEnabled === 'boolean') {
        next.directEnabled = patch.directEnabled;
        if (patch.directEnabled && !prev.directEnabled) {
          next.directStartedAt = ts;
          next.directOwnerOpenId = auth.user?.openId ?? '';
        } else if (!patch.directEnabled) {
          next.directStartedAt = null;
          next.directOwnerOpenId = '';
        }
      }
      return next;
    });

    if (patch.worker && typeof patch.worker === 'object') {
      const liveChatIds = Object.values(store.state.chats).filter((st) => st.sessionId).map((st) => st.chatId);
      await Promise.all(liveChatIds.map((id) => dispatcher.applyLiveWorkerConfig(id).catch(() => undefined)));
    }

    if (patch.directEnabled === false) {
      const p2pIds = Object.values(store.state.chats).filter((st) => st.chatType === 'p2p').map((st) => st.chatId);
      for (const id of p2pIds) dispatcher.cancel(id);
      if (p2pIds.length > 0) {
        await store.updateState((prev) => {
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

    if (store.config.enabled) {
      dispatcher.resume();
      rescheduleAdaptive({ immediate: !wasEnabled });
    } else {
      stop();
    }
    emitStateChange({ type: 'config_updated', chatId: null, sessionId: null });
    return status();
  }

  async function addGroup({ chatId, title = '', mode = 'mention', keywords = [], replyToBots = false }) {
    const cleanId = typeof chatId === 'string' ? chatId.trim() : '';
    if (!cleanId) throw Object.assign(new Error('缺少群聊 chatId'), { code: 'bad-request' });
    const currentGroups = store.config.groups;
    const wasConfigured = Boolean(currentGroups[cleanId]);
    if (!wasConfigured && Object.keys(currentGroups).length >= AVATAR_MAX_GROUPS) {
      throw Object.assign(new Error(`最多监听 ${AVATAR_MAX_GROUPS} 个群聊`), { code: 'bad-request' });
    }
    const ts = now();
    await store.updateConfig((prev) => ({
      ...prev,
      groups: {
        ...prev.groups,
        [cleanId]: {
          chatId: cleanId,
          title: title || prev.groups[cleanId]?.title || '',
          mode,
          keywords,
          replyToBots: replyToBots === true,
          addedAt: prev.groups[cleanId]?.addedAt ?? ts,
        },
      },
    }));
    await store.withChatLock(cleanId, () => store.updateChatState(cleanId, (cur) => ({
      chatType: 'group',
      title: title || cur.title || '',
      cursorMs: wasConfigured ? (cur.cursorMs || ts) : Math.max(cur.cursorMs || 0, ts),
      ...(wasConfigured ? {} : { cursorIds: [] }),
    })));
    muteCache.checkedIds.delete(cleanId);
    emitStateChange({
      type: 'group_added',
      chatId: cleanId,
      sessionId: store.state.chats[cleanId]?.sessionId ?? null,
    });
    return status();
  }

  async function updateGroup(chatId, patch = {}) {
    const cleanId = typeof chatId === 'string' ? chatId.trim() : '';
    if (!cleanId) throw Object.assign(new Error('缺少群聊 chatId'), { code: 'bad-request' });
    if (!store.config.groups[cleanId]) {
      throw Object.assign(new Error(`未找到监听群聊: ${cleanId}`), { code: 'not-found' });
    }
    await store.updateConfig((prev) => ({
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
    emitStateChange({
      type: 'group_updated',
      chatId: cleanId,
      sessionId: store.state.chats[cleanId]?.sessionId ?? null,
    });
    return status();
  }

  async function updateChatWorker(chatId, worker) {
    const cleanId = typeof chatId === 'string' ? chatId.trim() : '';
    if (!cleanId) throw Object.assign(new Error('缺少 chatId'), { code: 'bad-request' });
    if (worker && typeof worker === 'object' && Object.hasOwn(worker, 'agentPreset')) {
      assertNonControlPreset(worker.agentPreset);
    }
    await store.updateConfig((prev) => {
      const chatWorkers = { ...(prev.chatWorkers ?? {}) };
      if (!worker || typeof worker !== 'object') delete chatWorkers[cleanId];
      else chatWorkers[cleanId] = worker;
      return { ...prev, chatWorkers };
    });
    await dispatcher.applyLiveWorkerConfig(cleanId);
    emitStateChange({
      type: 'config_updated',
      chatId: cleanId,
      sessionId: store.state.chats[cleanId]?.sessionId ?? null,
    });
    return status();
  }

  async function updateChatSkin(chatId, skin) {
    const cleanId = typeof chatId === 'string' ? chatId.trim() : '';
    if (!cleanId) throw Object.assign(new Error('缺少 chatId'), { code: 'bad-request' });
    const normalized = assertValidCardSkinId(skin, { allowInherit: true, fieldName: 'skin' });
    const prevSkins = store.config.chatSkins ?? {};
    const hadOverride = Object.hasOwn(prevSkins, cleanId);
    if ((normalized === null && !hadOverride) || (hadOverride && prevSkins[cleanId] === normalized)) {
      return status();
    }
    await store.updateConfig((prev) => {
      const chatSkins = { ...(prev.chatSkins ?? {}) };
      if (normalized === null) delete chatSkins[cleanId];
      else chatSkins[cleanId] = normalized;
      return { ...prev, chatSkins };
    });
    emitStateChange({
      type: 'config_updated',
      chatId: cleanId,
      sessionId: store.state.chats[cleanId]?.sessionId ?? null,
    });
    return status();
  }

  async function createSession(chatId) {
    const cleanId = typeof chatId === 'string' ? chatId.trim() : '';
    if (!cleanId) throw Object.assign(new Error('缺少 chatId'), { code: 'bad-request' });
    const { group, existing } = assertChatConfigured(cleanId, '创建会话');
    const prevSessionId = liveSessionIdOf(existing);
    const seed = {
      chatId: cleanId,
      chatType: group ? 'group' : (existing?.chatType || 'p2p'),
      title: (group?.title || existing?.title || '').trim(),
      cursorMs: existing?.cursorMs || now(),
    };
    const emitCreated = (sid) => emitStateChange({ type: 'session_created', chatId: cleanId, sessionId: sid });
    try {
      const { sessionId, title, created } = await dispatcher.ensureSession(seed, { persistWithPrompt: true });
      if (created) emitCreated(sessionId);
      return { sessionId, title, created, avatar: status() };
    } catch (err) {
      const nextSessionId = liveSessionIdOf(store.state.chats[cleanId]);
      if (nextSessionId && nextSessionId !== prevSessionId) emitCreated(nextSessionId);
      throw err;
    }
  }

  async function suspendChat(target, { reason = AVATAR_SUSPEND_REASONS.MANUAL } = {}) {
    const cleanId = resolveChatId(target);
    if (!cleanId) throw notConfiguredError('未找到对应的分身会话');
    const normalizedReason = VALID_SUSPEND_REASONS.has(reason)
      ? reason
      : AVATAR_SUSPEND_REASONS.MANUAL;

    const info = await store.withChatLock(cleanId, async () => {
      const { group } = assertChatConfigured(cleanId, '挂起');
      const ts = now();
      dispatcher.cancel(cleanId);
      dispatcher.clearRetryState?.(cleanId);
      await store.updateChatState(cleanId, (cur) => ({
        chatType: group ? 'group' : cur.chatType,
        title: cur.title || group?.title || '',
        cursorMs: cur.cursorMs || 0,
        pending: [],
        firstPendingAt: null,
        pendingContextSync: null,
        suspendedAt: cur.suspendedAt ?? ts,
        suspendReason: normalizedReason,
      }));
      const after = store.state.chats[cleanId];
      return {
        sessionId: after?.sessionId ?? null,
        reason: after?.suspendReason ?? normalizedReason,
      };
    });

    await notifyDispatcherSuspended(cleanId);
    emitStateChange({
      type: 'suspended',
      chatId: cleanId,
      sessionId: info.sessionId,
      reason: info.reason,
    });
    return status();
  }

  async function resumeChat(target, { preservePending = false } = {}) {
    const cleanId = resolveChatId(target);
    if (!cleanId) throw notConfiguredError('未找到对应的分身会话');
    const info = await resumeSingleChat(cleanId, { preservePending, onlyIfSuspended: false });
    onChatsResumed?.({ chatIds: [cleanId], forcePollIds: info.hasTrailing ? [cleanId] : [] });
    if (info.resumed) {
      emitStateChange({ type: 'resumed', chatId: cleanId, sessionId: info.sessionId });
    }
    return status();
  }

  async function resumeAllSuspended() {
    const ids = Object.values(store.state.chats)
      .filter((st) => Boolean(st.suspendedAt) && store.isChatConfigured(st.chatId))
      .map((st) => st.chatId);

    const resumedChatIds = [];
    const forcePollIds = [];
    const resumedSessionIds = [];
    if (ids.length > 0) {
      await runWithConcurrency(ids, getPollConcurrency(), async (id) => {
        const info = await resumeSingleChat(id, { preservePending: false, onlyIfSuspended: true });
        if (info.resumed) {
          resumedChatIds.push(id);
          if (info.hasTrailing) forcePollIds.push(id);
          if (info.sessionId) resumedSessionIds.push(info.sessionId);
        }
      });
    }
    if (resumedChatIds.length > 0) {
      onChatsResumed?.({ chatIds: resumedChatIds, forcePollIds });
      emitStateChange({
        type: 'resumed',
        chatId: resumedChatIds.length === 1 ? resumedChatIds[0] : null,
        chatIds: resumedChatIds,
        sessionId: resumedSessionIds.length === 1 ? resumedSessionIds[0] : null,
        sessionIds: resumedSessionIds,
      });
    }
    return { resumedCount: resumedChatIds.length, avatar: status() };
  }

  async function removeGroup(chatId) {
    const cleanId = typeof chatId === 'string' ? chatId.trim() : '';
    if (!cleanId) return status();
    dispatcher.cancel(cleanId);
    dispatcher.clearTurnWatermark?.(cleanId);
    dispatcher.clearRetryState?.(cleanId);
    await store.updateConfig((prev) => {
      const groups = { ...prev.groups };
      delete groups[cleanId];
      const chatWorkers = { ...(prev.chatWorkers ?? {}) };
      delete chatWorkers[cleanId];
      const chatSkins = { ...(prev.chatSkins ?? {}) };
      delete chatSkins[cleanId];
      return { ...prev, groups, chatWorkers, chatSkins };
    });
    const prevSessionId = await store.withChatLock(cleanId, async () => {
      const existing = store.state.chats[cleanId];
      const sid = existing?.sessionId ?? null;
      if (existing) {
        await store.updateChatState(cleanId, (cur) => (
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
      telemetry.delete(cleanId);
      return sid;
    });
    emitStateChange({ type: 'group_removed', chatId: cleanId, sessionId: prevSessionId });
    return status();
  }

  async function discoverGroups({ query = '', limit = 20 } = {}) {
    const pageSize = Math.min(50, Math.max(1, limit));
    if (query.trim()) {
      const res = await core.client.request({
        method: 'POST',
        path: '/open-apis/im/v2/chats/search',
        params: { page_size: pageSize },
        data: { query: query.trim() },
        identity: 'user',
      });
      return (res?.data?.items ?? [])
        .map((entry) => entry?.meta_data ?? entry ?? {})
        .filter((c) => c.chat_id && (c.chat_status ?? 'normal') === 'normal')
        .map((c) => ({ chatId: c.chat_id, title: c.name ?? '', description: c.description ?? '' }));
    }
    const res = await core.client.request({
      method: 'GET',
      path: '/open-apis/im/v1/chats',
      params: { sort_type: 'ByActiveTimeDesc', page_size: pageSize },
      identity: 'user',
    });
    return (res?.data?.items ?? [])
      .filter((c) => c?.chat_id && (!c.chat_status || c.chat_status === 'normal'))
      .map((c) => ({ chatId: c.chat_id, title: c.name ?? '', description: c.description ?? '' }));
  }

  async function flush(chatId = null) {
    if (chatId) return dispatcher.flush(chatId, { force: true });
    const results = {};
    for (const st of Object.values(store.state.chats)) {
      if (!st.suspendedAt && st.pending.length > 0 && store.isChatMonitored(st.chatId)) {
        results[st.chatId] = await dispatcher.flush(st.chatId);
      }
    }
    return results;
  }

  return {
    sessionStatus,
    status,
    updateConfig,
    addGroup,
    updateGroup,
    updateChatWorker,
    updateChatSkin,
    createSession,
    detachArchivedSession,
    suspendChat,
    resumeChat,
    resumeAllSuspended,
    autoResumeExpired,
    removeGroup,
    discoverGroups,
    flush,
  };
}
