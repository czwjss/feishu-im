import React from 'react';
import { ConsoleApp, FeishuIcon } from './App.jsx';

export const EVENTS_ROUTE = '/api/feishu-im/events';
const MAX_SSE_EARLY_FAILURES = 3;
const RECONNECT_BASE_MS = 1_500;
const RECONNECT_MAX_MS = 30_000;

function parseEventData(raw, fallback) {
  if (typeof raw === 'string' && raw.trim()) {
    try { return JSON.parse(raw); } catch {}
  } else if (raw && typeof raw === 'object') {
    return raw;
  }
  return fallback;
}

function createConsoleEventBus() {
  const listeners = new Set();
  let source = null;
  let disposed = false;
  let disabled = false;
  let everOpened = false;
  let wasDropped = false;
  let earlyFailures = 0;
  let reconnectTimer = null;
  let reconnectAttempts = 0;
  let wasHidden = false;
  let visibilityBound = false;

  const clearReconnect = () => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };
  const isVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';
  const emit = (evt) => {
    for (const fn of [...listeners]) {
      try { fn(evt); } catch {}
    }
  };
  const close = () => {
    const src = source;
    source = null;
    if (src) {
      try { src.close(); } catch {}
    }
  };
  const scheduleReconnect = () => {
    if (disposed || disabled || listeners.size === 0 || !isVisible() || reconnectTimer) return;
    const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * (2 ** Math.min(reconnectAttempts, 4)));
    reconnectAttempts += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      sync();
    }, delay);
  };
  const sync = () => {
    if (disposed || disabled || listeners.size === 0 || !isVisible()) {
      clearReconnect();
      if (source) {
        wasDropped = false;
        close();
      }
      return;
    }
    if (source || typeof EventSource !== 'function') return;
    let src = null;
    try {
      src = new EventSource(EVENTS_ROUTE);
    } catch {
      disabled = true;
      return;
    }
    source = src;
    const forward = (channel, fallbackType) => (evt) => {
      if (source !== src || disposed) return;
      emit({ channel, ...parseEventData(evt?.data, { type: fallbackType, at: Date.now() }) });
    };
    const onOpen = () => {
      if (source !== src || disposed) return;
      const shouldResync = wasDropped;
      clearReconnect();
      reconnectAttempts = 0;
      everOpened = true;
      wasDropped = false;
      earlyFailures = 0;
      if (shouldResync) emit({ type: 'reconnected', at: Date.now() });
    };
    const onError = () => {
      if (source !== src || disposed) return;
      const closed = src.readyState === 2;
      if (everOpened) {
        wasDropped = true;
        if (closed) {
          close();
          scheduleReconnect();
        }
      } else if (closed || ++earlyFailures >= MAX_SSE_EARLY_FAILURES) {
        disabled = true;
        clearReconnect();
        close();
      }
    };
    if (typeof src.addEventListener === 'function') {
      src.addEventListener('open', onOpen);
      src.addEventListener('avatar', forward('avatar', 'unknown'));
      src.addEventListener('bridge', forward('bridge', 'updated'));
      src.addEventListener('error', onError);
    } else {
      src.onopen = onOpen;
      src.onmessage = forward('avatar', 'unknown');
      src.onerror = onError;
    }
  };
  const onVisibilityChange = () => {
    const visible = isVisible();
    const regained = visible && wasHidden;
    wasHidden = !visible;
    sync();
    if (regained && listeners.size > 0) emit({ type: 'visibility_resync', at: Date.now() });
  };
  const unbindVisibility = () => {
    if (!visibilityBound || listeners.size > 0) return;
    visibilityBound = false;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibilityChange);
  };

  return {
    subscribe(listener) {
      if (typeof listener !== 'function' || disposed) return () => {};
      if (!visibilityBound && typeof document !== 'undefined') {
        visibilityBound = true;
        wasHidden = !isVisible();
        document.addEventListener('visibilitychange', onVisibilityChange);
      }
      listeners.add(listener);
      sync();
      return () => {
        listeners.delete(listener);
        sync();
        unbindVisibility();
      };
    },
    onConnectionReset() {
      if (disposed) return;
      disabled = false;
      earlyFailures = 0;
      reconnectAttempts = 0;
      clearReconnect();
      if (!source) sync();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearReconnect();
      close();
      listeners.clear();
      unbindVisibility();
    },
  };
}

export function createPlugin() {
  return {
    inject: ['slots', 'connection', 'uiWorkspace'],
    apply(ctx) {
      const connection = ctx.connection;
      if (!connection || typeof connection.rpc?.call !== 'function') {
        console.error('[feishu-im] client connection service is missing; skipping UI registration');
        return;
      }

      const eventBus = createConsoleEventBus();
      const registerEffect = (fn, label) => {
        if (typeof ctx.effect === 'function') {
          ctx.effect(fn, label);
        } else {
          fn();
        }
      };

      registerEffect(
        () => () => eventBus.dispose(),
        'feishu-im: console sse bus',
      );

      if (typeof ctx.on === 'function') {
        registerEffect(
          () => ctx.on('connection/reset', () => {
            eventBus.onConnectionReset();
          }, { global: true }),
          'feishu-im: console connection reset sync',
        );
      }

      const openSession = (sessionId) => ctx.uiWorkspace?.openSession?.(sessionId);
      const onAvatarChanged = () => {};
      const subscribeAvatarEvents = (listener) => eventBus.subscribe(listener);

      ctx.slots.inject('main', () => ctx.slots.register(
        { name: 'main', key: 'feishu-im' },
        () => (
          <ConsoleApp
            connection={connection}
            openSession={openSession}
            onAvatarChanged={onAvatarChanged}
            subscribeAvatarEvents={subscribeAvatarEvents}
          />
        ),
      ));

      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
        {
          name: 'sidebar.panellist',
          id: 'feishu-im',
          order: 24,
          label: () => '飞书 IM',
        },
        FeishuIcon,
      ));
    },
  };
}
