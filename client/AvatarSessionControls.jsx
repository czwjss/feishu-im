/**
 * Native DSH conversation-window controls for Feishu Avatar sessions:
 *   - `AvatarSessionDock` (`conversation.input.dock`): compact banner above the composer shown
 *     ONLY when the active session is a suspended Feishu Avatar session, with one-click resume.
 *   - `AvatarSessionHeaderAction` (`conversation.session.header.utilities`): subtle status pill
 *     in the session header allowing the user to pause or resume monitoring directly in-session.
 *
 * Both slots share one lightweight store (`createAvatarSessionStore`) so they issue a single
 * deduplicated RPC per session and never run background polls on non-Avatar DSH sessions.
 */
import React from 'react';
import { callRpc } from './rpc.js';

const SYNC_INTERVAL_MS = 30_000;
const MAX_SSE_EARLY_FAILURES = 3;
export const EVENTS_ROUTE = 'api/feishu-im/events';
const STYLE_TAG_ID = 'feishu-im-avatar-session-css';

const SESSION_CONTROL_CSS = `
.fim-sdock {
  box-sizing: border-box;
  width: calc(100% - var(--dsh-composer-side-clearance, 16px) * 2 - var(--dsh-composer-dock-inset, 6px) * 4);
  margin: 0 auto 6px;
}
.fim-sdock-bar {
  isolation: isolate;
  position: relative;
  box-sizing: border-box;
  width: 100%;
  max-width: calc(var(--dsh-composer-card-max-width, 780px) - var(--dsh-composer-dock-inset, 6px) * 4);
  margin: 0 auto;
  min-height: 36px;
  padding: 5px 6px 5px 12px;
  display: flex;
  align-items: center;
  gap: 8px;
  border-radius: var(--dsw-radius-md, 10px);
  border: 1px solid color-mix(in srgb, #d97706 32%, var(--dsw-alias-border-l1, rgba(128,128,128,0.22)));
  background: color-mix(in srgb, #d97706 10%, var(--dsw-specific-menu, rgba(255,255,255,0.92)));
  backdrop-filter: var(--dsw-menu-backdrop-filter, blur(10px));
  box-shadow: var(--dsw-elevation-panel, 0 2px 8px rgba(0,0,0,0.06));
  font-size: 12.5px;
  line-height: 1.35;
  color: var(--dsw-alias-label-primary, inherit);
}
.fim-sdock-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  flex: none;
  background: #d97706;
}
.fim-sdock-title {
  font-weight: 560;
  flex: none;
  white-space: nowrap;
}
.fim-sdock-meta {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--dsw-alias-label-secondary, var(--dsw-alias-label-primary-dimmed, rgba(128,128,128,0.9)));
  font-size: 12px;
}
.fim-sdock-err {
  color: var(--dsw-alias-state-error-primary, #dc2626);
  font-size: 11.5px;
  flex: none;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fim-sdock-btn {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 11px;
  border-radius: var(--dsw-radius-sm, 7px);
  border: none;
  background: #d97706;
  color: #fff;
  font-size: 12px;
  font-weight: 560;
  cursor: pointer;
  transition: filter 120ms ease, opacity 120ms ease;
}
.fim-sdock-btn:hover:not(:disabled) {
  filter: brightness(1.08);
}
.fim-sdock-btn:disabled {
  opacity: 0.6;
  cursor: default;
}
.fim-sdock-bar[data-tone="neutral"] {
  border-color: var(--dsw-alias-border-l1, rgba(128,128,128,0.28));
  background: var(--dsw-specific-menu, rgba(255,255,255,0.92));
}
.fim-sdock-bar[data-tone="neutral"] .fim-sdock-dot {
  background: var(--dsw-alias-label-tertiary, #6b7280);
}
.fim-sdock-bar[data-tone="neutral"] .fim-sdock-btn {
  background: var(--dsw-alias-bg-hover, rgba(51, 112, 255, 0.14));
  color: #3370ff;
}
.fim-shdr-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 9px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l1, rgba(128,128,128,0.22));
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease, opacity 120ms ease;
}
.fim-shdr-pill:hover:not(:disabled) {
  background: var(--dsw-alias-bg-hover, rgba(128,128,128,0.1));
  color: var(--dsw-alias-label-primary, inherit);
}
.fim-shdr-pill[data-state="suspended"] {
  border-color: color-mix(in srgb, #d97706 42%, var(--dsw-alias-border-l1, transparent));
  background: color-mix(in srgb, #d97706 12%, transparent);
  color: #d97706;
}
.fim-shdr-pill[data-state="suspended"]:hover:not(:disabled) {
  background: color-mix(in srgb, #d97706 20%, transparent);
}
.fim-shdr-pill:disabled {
  opacity: 0.55;
  cursor: default;
}
.fim-shdr-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  flex: none;
  background: currentColor;
}
.fim-shdr-pill[data-state="active"] .fim-shdr-dot {
  background: #16a34a;
}
.fim-shdr-pill[data-state="idle"] .fim-shdr-dot {
  background: var(--dsw-alias-label-tertiary, #9ca3af);
}
`;

function ensureStyles() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(STYLE_TAG_ID)) return;
  const tag = document.createElement('style');
  tag.id = STYLE_TAG_ID;
  tag.textContent = SESSION_CONTROL_CSS;
  document.head.appendChild(tag);
}

function formatClock(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatSuspendReason(reason) {
  if (reason === 'manual') return '手动挂起';
  if (reason === 'owner_initiated') return '本人发起';
  return '本人接管';
}

function normalizeSessionPayload(res) {
  const isAvatarSession = res?.isAvatarSession === true;
  const chat = res?.chat ?? null;
  const configured = isAvatarSession && res?.configured !== false && chat?.configured !== false;
  return {
    isAvatarSession,
    configured,
    enabled: isAvatarSession && configured && res?.enabled === true,
    chat,
  };
}

export function createAvatarSessionStore(connection, { eventSourceFactory } = {}) {
  const entries = new Map();     // sessionId -> { isAvatarSession, configured, enabled, chat, busy, error, fetchedAt }
  const inflight = new Map();    // sessionId -> Promise
  const listeners = new Map();   // sessionId -> Set<() => void>
  const eventListeners = new Set(); // Set<(event) => void>
  const timers = new Map();      // sessionId -> interval handle
  let globalBound = false;
  let disposed = false;
  let eventSource = null;
  let sseOpen = false;
  let sseEverOpened = false;
  let sseWasDropped = false;
  let sseEarlyFailures = 0;
  let sseDisabled = false;
  let wasHidden = false;

  const notify = (sessionId) => {
    const set = listeners.get(sessionId);
    if (!set) return;
    for (const fn of set) fn();
  };

  const emitEvent = (event) => {
    for (const fn of [...eventListeners]) {
      try { fn(event); } catch {}
    }
  };

  const isVisible = () => (
    typeof document === 'undefined' || document.visibilityState !== 'hidden'
  );

  const hasActiveAvatarSubscriber = () => {
    for (const [sid, set] of listeners.entries()) {
      if (set.size > 0 && entries.get(sid)?.isAvatarSession === true) return true;
    }
    return false;
  };

  const syncTimer = (sessionId, entry) => {
    const hasSubs = (listeners.get(sessionId)?.size ?? 0) > 0;
    const shouldPoll = !disposed && !sseOpen && hasSubs && entry?.isAvatarSession === true && isVisible();
    const existing = timers.get(sessionId);
    if (shouldPoll && !existing) {
      const id = setInterval(() => {
        if (!disposed && !sseOpen && isVisible()) void refresh(sessionId);
      }, SYNC_INTERVAL_MS);
      timers.set(sessionId, id);
    } else if (!shouldPoll && existing) {
      clearInterval(existing);
      timers.delete(sessionId);
    }
  };

  const syncAllTimers = () => {
    for (const sid of listeners.keys()) {
      syncTimer(sid, entries.get(sid));
    }
  };

  const closeSse = () => {
    const src = eventSource;
    eventSource = null;
    sseOpen = false;
    if (src) {
      try { src.close(); } catch {}
    }
  };

  const handleServerEvent = (raw) => {
    if (disposed) return;
    let data = null;
    if (typeof raw === 'string' && raw.trim()) {
      try { data = JSON.parse(raw); } catch { data = null; }
    } else if (raw && typeof raw === 'object') {
      data = raw;
    }

    const targetedSids = new Set();
    if (typeof data?.sessionId === 'string' && data.sessionId) targetedSids.add(data.sessionId);
    if (Array.isArray(data?.sessionIds)) {
      for (const sid of data.sessionIds) {
        if (typeof sid === 'string' && sid) targetedSids.add(sid);
      }
    }

    const targetedChatIds = new Set();
    if (typeof data?.chatId === 'string' && data.chatId) targetedChatIds.add(data.chatId);
    if (Array.isArray(data?.chatIds)) {
      for (const cid of data.chatIds) {
        if (typeof cid === 'string' && cid) targetedChatIds.add(cid);
      }
    }

    const toRefresh = new Set(targetedSids);
    if (targetedChatIds.size > 0) {
      for (const [sid, entry] of entries.entries()) {
        if (!entry?.isAvatarSession) continue;
        if (entry.chat?.chatId && targetedChatIds.has(entry.chat.chatId)) {
          toRefresh.add(sid);
        }
      }
    }

    if (toRefresh.size > 0) {
      for (const sid of toRefresh) {
        if ((listeners.get(sid)?.size ?? 0) > 0) {
          void refresh(sid);
        } else {
          const cur = entries.get(sid);
          if (cur) entries.set(sid, { ...cur, fetchedAt: 0 });
        }
      }
    } else if (targetedSids.size === 0 && targetedChatIds.size === 0) {
      invalidateAll();
    }

    emitEvent({ channel: 'avatar', ...(data ?? { type: 'unknown', at: Date.now() }) });
  };

  const handleBridgeEvent = (raw) => {
    if (disposed) return;
    let data = null;
    if (typeof raw === 'string' && raw.trim()) {
      try { data = JSON.parse(raw); } catch { data = null; }
    } else if (raw && typeof raw === 'object') {
      data = raw;
    }
    // Bridge focus/status events only notify ConsoleApp listeners (zero per-session avatar RPCs).
    emitEvent({ channel: 'bridge', ...(data ?? { type: 'updated', at: Date.now() }) });
  };

  const createEventSource = () => {
    if (typeof eventSourceFactory === 'function') return eventSourceFactory(EVENTS_ROUTE);
    if (typeof EventSource === 'function') return new EventSource(EVENTS_ROUTE);
    return null;
  };

  const syncSse = () => {
    const wantsSse = !disposed
      && !sseDisabled
      && isVisible()
      && (eventListeners.size > 0 || hasActiveAvatarSubscriber());

    if (!wantsSse) {
      if (eventSource) {
        sseWasDropped = false;
        closeSse();
        syncAllTimers();
      }
      return;
    }

    if (eventSource) return;

    let src = null;
    try {
      src = createEventSource();
    } catch {
      sseDisabled = true;
      return;
    }
    if (!src) return;

    eventSource = src;

    const onOpen = () => {
      if (eventSource !== src || disposed) return;
      const shouldResync = sseWasDropped;
      sseOpen = true;
      sseEverOpened = true;
      sseWasDropped = false;
      sseEarlyFailures = 0;
      syncAllTimers();
      if (shouldResync) {
        refreshActiveSessions();
        emitEvent({ type: 'reconnected', at: Date.now() });
      }
    };

    const onAvatar = (evt) => {
      if (eventSource !== src || disposed) return;
      handleServerEvent(evt?.data);
    };

    const onBridge = (evt) => {
      if (eventSource !== src || disposed) return;
      handleBridgeEvent(evt?.data);
    };

    const onError = () => {
      if (eventSource !== src || disposed) return;
      const permanentlyClosed = src.readyState === 2;
      if (sseEverOpened) {
        sseWasDropped = true;
        if (permanentlyClosed) {
          closeSse();
          syncAllTimers();
          return;
        }
      } else {
        sseEarlyFailures += 1;
        if (permanentlyClosed || sseEarlyFailures >= MAX_SSE_EARLY_FAILURES) {
          sseDisabled = true;
          closeSse();
          syncAllTimers();
          return;
        }
      }
      if (sseOpen) {
        sseOpen = false;
        syncAllTimers();
      }
    };

    if (typeof src.addEventListener === 'function') {
      src.addEventListener('open', onOpen);
      src.addEventListener('avatar', onAvatar);
      src.addEventListener('bridge', onBridge);
      src.addEventListener('error', onError);
    } else {
      src.onopen = onOpen;
      src.onmessage = onAvatar;
      src.onerror = onError;
    }
  };

  const setEntry = (sessionId, patch) => {
    const prev = entries.get(sessionId) ?? {
      isAvatarSession: false,
      configured: false,
      enabled: false,
      chat: null,
      busy: false,
      error: '',
      fetchedAt: 0,
    };
    const next = { ...prev, ...patch };
    entries.set(sessionId, next);
    syncSse();
    syncTimer(sessionId, next);
    notify(sessionId);
    return next;
  };

  // P2-1: Only refresh confirmed Avatar sessions on focus/visibility — never spam RPC on ordinary sessions.
  const refreshActiveSessions = () => {
    if (disposed || !isVisible()) return;
    for (const [sid, set] of listeners.entries()) {
      if (set.size > 0 && entries.get(sid)?.isAvatarSession === true) {
        void refresh(sid);
      }
    }
  };

  const invalidateAll = () => {
    if (disposed) return;
    for (const [sid, set] of listeners.entries()) {
      if (set.size > 0 && entries.get(sid)?.isAvatarSession === true) {
        void refresh(sid);
      }
    }
    for (const [sid, entry] of entries.entries()) {
      if (!listeners.has(sid) && entry?.isAvatarSession === true) {
        entries.set(sid, { ...entry, fetchedAt: 0 });
      }
    }
  };

  const onVisibilityChange = () => {
    const visible = isVisible();
    const regained = visible && wasHidden;
    wasHidden = !visible;
    syncSse();
    syncAllTimers();
    if (visible) {
      refreshActiveSessions();
      if (regained && eventListeners.size > 0) {
        emitEvent({ type: 'visibility_resync', at: Date.now() });
      }
    }
  };

  const bindGlobals = () => {
    if (globalBound || disposed || typeof window === 'undefined' || typeof document === 'undefined') return;
    globalBound = true;
    wasHidden = !isVisible();
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', refreshActiveSessions);
  };

  const unbindGlobalsIfIdle = () => {
    if (!globalBound || listeners.size > 0 || eventListeners.size > 0) return;
    globalBound = false;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibilityChange);
    if (typeof window !== 'undefined') window.removeEventListener('focus', refreshActiveSessions);
  };

  const refresh = (sessionId) => {
    if (!sessionId || disposed) return Promise.resolve(null);
    const existing = inflight.get(sessionId);
    if (existing) return existing;

    const req = callRpc(connection, 'avatar.manage', {
      action: 'session_status',
      sessionId,
    }).then((res) => {
      if (disposed) return null;
      return setEntry(sessionId, {
        ...normalizeSessionPayload(res),
        error: '',
        fetchedAt: Date.now(),
      });
    }).catch(() => entries.get(sessionId) ?? null).finally(() => {
      if (inflight.get(sessionId) === req) inflight.delete(sessionId);
    });

    inflight.set(sessionId, req);
    return req;
  };

  const mutate = async (sessionId, action) => {
    if (!sessionId || disposed) return;
    setEntry(sessionId, { busy: true, error: '' });
    try {
      const res = await callRpc(connection, 'avatar.manage', { action, sessionId });
      if (disposed) return;
      const info = res?.session;
      if (info) {
        setEntry(sessionId, {
          ...normalizeSessionPayload(info),
          busy: false,
          error: '',
          fetchedAt: Date.now(),
        });
      } else {
        setEntry(sessionId, { busy: false, error: '' });
        await refresh(sessionId);
      }
    } catch (err) {
      if (disposed) return;
      if (err?.code === 'not_configured') {
        setEntry(sessionId, { busy: false, error: err?.message || String(err) });
        await refresh(sessionId);
      } else {
        setEntry(sessionId, { busy: false, error: err?.message || String(err) });
      }
    }
  };

  return {
    getSnapshot(sessionId) {
      return entries.get(sessionId) ?? null;
    },
    subscribe(sessionId, listener) {
      if (!sessionId || disposed) return () => {};
      bindGlobals();
      let set = listeners.get(sessionId);
      if (!set) {
        set = new Set();
        listeners.set(sessionId, set);
      }
      set.add(listener);
      const current = entries.get(sessionId);
      // Query non-avatar sessions once on initial mount (retries if initial RPC failed and left no entry).
      if (!current || (current.isAvatarSession && Date.now() - current.fetchedAt > 5_000)) {
        void refresh(sessionId);
      } else {
        syncSse();
        syncTimer(sessionId, current);
      }
      return () => {
        const curSet = listeners.get(sessionId);
        if (!curSet) return;
        curSet.delete(listener);
        if (curSet.size === 0) {
          listeners.delete(sessionId);
          const t = timers.get(sessionId);
          if (t) {
            clearInterval(t);
            timers.delete(sessionId);
          }
          syncSse();
          unbindGlobalsIfIdle();
        }
      };
    },
    subscribeEvents(listener) {
      if (typeof listener !== 'function' || disposed) return () => {};
      bindGlobals();
      eventListeners.add(listener);
      syncSse();
      return () => {
        eventListeners.delete(listener);
        syncSse();
        unbindGlobalsIfIdle();
      };
    },
    notifyCommandExecuted(sessionId, name) {
      if (disposed || name !== 'avatar' || !sessionId) return;
      void refresh(sessionId);
      emitEvent({ channel: 'avatar', type: 'command_executed', sessionId, command: name, at: Date.now() });
    },
    onConnectionReset() {
      if (disposed) return;
      if (sseEverOpened && !eventSource && !sseDisabled) {
        syncSse();
      }
      invalidateAll();
    },
    refresh,
    invalidateAll,
    resume: (sessionId) => mutate(sessionId, 'resume_chat'),
    suspend: (sessionId) => mutate(sessionId, 'suspend_chat'),
    dispose() {
      if (disposed) return;
      disposed = true;
      closeSse();
      for (const t of timers.values()) clearInterval(t);
      timers.clear();
      listeners.clear();
      eventListeners.clear();
      unbindGlobalsIfIdle();
    },
  };
}

function useAvatarSessionState(store, sessionId, useSession) {
  const [, bump] = React.useState(0);
  const running = typeof useSession === 'function' ? Boolean(useSession((s) => s?.running)) : false;
  const prevRunningRef = React.useRef(running);

  React.useEffect(() => {
    ensureStyles();
  }, []);

  React.useEffect(() => {
    if (!sessionId) return undefined;
    return store.subscribe(sessionId, () => bump((n) => n + 1));
  }, [store, sessionId]);

  // Refresh whenever a turn settles (e.g. an automatic reply just got blocked by takeover).
  React.useEffect(() => {
    if (prevRunningRef.current && !running && sessionId) {
      const snap = store.getSnapshot(sessionId);
      if (snap?.isAvatarSession) void store.refresh(sessionId);
    }
    prevRunningRef.current = running;
  }, [running, sessionId, store]);

  return sessionId ? store.getSnapshot(sessionId) : null;
}

export function AvatarSessionDock({ store, sessionId, useSession }) {
  const state = useAvatarSessionState(store, sessionId, useSession);
  const chat = state?.chat;
  // P2-2: Never show a ghost suspended Dock banner when the chat is no longer in managed config.
  if (!state?.isAvatarSession || state.configured === false || !chat?.suspended) return null;

  const isOwnerInitiated = chat.suspendReason === 'owner_initiated';
  const reasonLabel = formatSuspendReason(chat.suspendReason);
  const at = formatClock(chat.suspendedAt);
  const metaText = isOwnerInitiated
    ? `${at ? `${at} ` : ''}由本人主动发起的新私聊，分身尚未介入 · 开启后监听新消息并自动同步近期上下文`
    : `${at ? `${at} ` : ''}${reasonLabel}，已停止监听新消息 · 恢复后监听新消息并自动同步近期上下文`;

  return (
    <div className="fim-sdock" role="status" aria-live="polite">
      <div className="fim-sdock-bar" data-tone={isOwnerInitiated ? 'neutral' : undefined}>
        <span className="fim-sdock-dot" aria-hidden="true" />
        <span className="fim-sdock-title">{isOwnerInitiated ? '飞书分身未接入' : '飞书分身已挂起'}</span>
        <span className="fim-sdock-meta" title={metaText}>{metaText}</span>
        {state.error && <span className="fim-sdock-err" title={state.error}>{state.error}</span>}
        <button
          type="button"
          className="fim-sdock-btn"
          disabled={state.busy}
          onClick={() => void store.resume(sessionId)}
        >
          {state.busy ? (isOwnerInitiated ? '开启中…' : '恢复中…') : (isOwnerInitiated ? '开启监听' : '恢复监听')}
        </button>
      </div>
    </div>
  );
}

export function AvatarSessionHeaderAction({ store, sessionId, useSession }) {
  const state = useAvatarSessionState(store, sessionId, useSession);
  const chat = state?.chat;
  if (!state?.isAvatarSession || !chat) return null;

  // P2-2: Hide pill on removed groups; show disabled pill for P2P when directEnabled is off.
  if (state.configured === false) {
    if (chat.chatType === 'group') return null;
    return (
      <button
        type="button"
        className="fim-shdr-pill"
        data-state="idle"
        disabled
        title="活跃私聊监听未开启，请在「飞书 IM → 分身」中开启"
      >
        <span className="fim-shdr-dot" aria-hidden="true" />
        <span>分身未开启</span>
      </button>
    );
  }

  const suspended = chat.suspended === true;
  if (suspended) {
    const isOwnerInitiated = chat.suspendReason === 'owner_initiated';
    const reason = formatSuspendReason(chat.suspendReason);
    const at = formatClock(chat.suspendedAt);
    return (
      <button
        type="button"
        className="fim-shdr-pill"
        data-state={isOwnerInitiated ? 'idle' : 'suspended'}
        disabled={state.busy}
        title={isOwnerInitiated
          ? `由本人主动发起（${at ? `${at} ` : ''}${reason}），分身尚未介入，点击开启监听（也可执行 /avatar resume）`
          : `飞书分身已挂起（${at ? `${at} ` : ''}${reason}），点击恢复监听（也可执行 /avatar resume）`}
        onClick={() => void store.resume(sessionId)}
      >
        <span className="fim-shdr-dot" aria-hidden="true" />
        <span>
          {state.busy
            ? (isOwnerInitiated ? '开启中…' : '恢复中…')
            : (isOwnerInitiated ? '本人发起 · 开启' : '分身已挂起 · 恢复')}
        </span>
      </button>
    );
  }

  if (!state.enabled) {
    return (
      <button
        type="button"
        className="fim-shdr-pill"
        data-state="idle"
        disabled
        title="飞书分身总开关未开启，请在「飞书 IM → 分身」中开启"
      >
        <span className="fim-shdr-dot" aria-hidden="true" />
        <span>分身未开启</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      className="fim-shdr-pill"
      data-state="active"
      disabled={state.busy}
      title="飞书分身正在监听该会话；点击手动挂起（也可执行 /avatar pause）"
      onClick={() => void store.suspend(sessionId)}
    >
      <span className="fim-shdr-dot" aria-hidden="true" />
      <span>{state.busy ? '挂起中…' : '分身监听中'}</span>
    </button>
  );
}
