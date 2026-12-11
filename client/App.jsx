import React from 'react';
import iconSource from '../icon.svg';
import { callRpc } from './rpc.js';
import { CONSOLE_CSS } from './styles.js';
import { Icon, StatusChip, botStateLabel } from './ui.jsx';
import { AccessView } from './AccessView.jsx';
import { BotView } from './BotView.jsx';
import { AvatarView } from './AvatarView.jsx';

export function FeishuIcon({ size = 20 }) {
  return (
    <img
      src={iconSource}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      style={{ display: 'block', objectFit: 'contain', flexShrink: 0 }}
    />
  );
}

const VIEWS = [
  { id: 'access', label: '接入', icon: 'plug' },
  { id: 'bot', label: '遥控通道', icon: 'bot' },
  { id: 'avatar', label: '分身', icon: 'radio' },
];

export function ConsoleApp({ connection, openSession, onAvatarChanged, subscribeAvatarEvents }) {
  const [view, setView] = React.useState('access');
  const [snapshot, setSnapshot] = React.useState(null);
  const [loading, setLoading] = React.useState(true);
  const [notice, setNotice] = React.useState(null);
  const noticeTimerRef = React.useRef(null);
  const liveSyncTimerRef = React.useRef(null);
  const pendingSyncRef = React.useRef({ avatar: false, bridge: false });
  const mountedRef = React.useRef(true);
  const snapshotSeqRef = React.useRef(0);
  const bridgeSeqRef = React.useRef(0);
  const avatarSeqRef = React.useRef(0);

  const notify = React.useCallback((tone, text) => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    setNotice({ tone, text });
    if (tone === 'ok') {
      noticeTimerRef.current = setTimeout(() => setNotice(null), 4500);
    }
  }, []);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const onPatchSnapshot = React.useCallback((patch) => {
    if (!patch || typeof patch !== 'object') return;
    if (Object.hasOwn(patch, 'avatar')) avatarSeqRef.current += 1;
    if (['bridge', 'bot', 'admin', 'cards', 'sessions', 'catalogs'].some((k) => Object.hasOwn(patch, k))) {
      bridgeSeqRef.current += 1;
    }
    if (['app', 'hasSecret', 'userAuth', 'registration', 'launcherUrls'].some((k) => Object.hasOwn(patch, k))) {
      snapshotSeqRef.current += 1;
    }
    setSnapshot((prev) => {
      if (!prev) return prev;
      const { sessions, ...rest } = patch;
      const next = { ...prev, ...rest };
      if (Array.isArray(sessions)) {
        next.catalogs = { ...(next.catalogs ?? {}), sessions };
      }
      return next;
    });
  }, []);

  const clearLiveSync = React.useCallback(() => {
    if (liveSyncTimerRef.current) {
      clearTimeout(liveSyncTimerRef.current);
      liveSyncTimerRef.current = null;
    }
    pendingSyncRef.current.avatar = false;
    pendingSyncRef.current.bridge = false;
  }, []);

  const refresh = React.useCallback(async () => {
    clearLiveSync();
    const snapSeq = ++snapshotSeqRef.current;
    const bridgeSeq = ++bridgeSeqRef.current;
    const avatarSeq = ++avatarSeqRef.current;
    setLoading(true);
    try {
      const data = await callRpc(connection, 'console.snapshot', {});
      if (!mountedRef.current || snapSeq !== snapshotSeqRef.current) return;
      setSnapshot((prev) => {
        if (!prev) return data;
        const keepBridge = bridgeSeq !== bridgeSeqRef.current;
        const keepAvatar = avatarSeq !== avatarSeqRef.current;
        if (!keepBridge && !keepAvatar) return data;
        return {
          ...data,
          ...(keepBridge ? {
            bridge: prev.bridge,
            bot: prev.bot,
            admin: prev.admin,
            catalogs: prev.catalogs?.sessions
              ? { ...(data.catalogs ?? {}), sessions: prev.catalogs.sessions }
              : data.catalogs,
          } : {}),
          ...(keepAvatar ? { avatar: prev.avatar } : {}),
        };
      });
      clearLiveSync();
      onAvatarChanged?.();
    } catch (err) {
      if (!mountedRef.current || snapSeq !== snapshotSeqRef.current) return;
      notify('err', err?.message || '加载失败');
    } finally {
      if (mountedRef.current && snapSeq === snapshotSeqRef.current) {
        setLoading(false);
      }
    }
  }, [clearLiveSync, connection, notify, onAvatarChanged]);

  React.useEffect(() => {
    refresh();
  }, [refresh]);

  // Patch only affected live slices (`avatar` / `bridge`) on SSE notifications (no loading flash, keeps drafts).
  React.useEffect(() => {
    if (typeof subscribeAvatarEvents !== 'function') return undefined;
    let disposed = false;
    const unsub = subscribeAvatarEvents((evt) => {
      const isResync = evt?.type === 'visibility_resync' || evt?.type === 'reconnected';
      if (isResync) {
        pendingSyncRef.current.avatar = true;
        pendingSyncRef.current.bridge = true;
      } else if (evt?.channel === 'bridge') {
        pendingSyncRef.current.bridge = true;
      } else {
        pendingSyncRef.current.avatar = true;
      }
      if (liveSyncTimerRef.current) clearTimeout(liveSyncTimerRef.current);
      liveSyncTimerRef.current = setTimeout(() => {
        liveSyncTimerRef.current = null;
        const syncAvatar = pendingSyncRef.current.avatar;
        const syncBridge = pendingSyncRef.current.bridge;
        pendingSyncRef.current.avatar = false;
        pendingSyncRef.current.bridge = false;
        if (disposed) return;

        if (syncAvatar) {
          const seq = ++avatarSeqRef.current;
          callRpc(connection, 'avatar.manage', { action: 'status' })
            .then((res) => {
              if (disposed || seq !== avatarSeqRef.current || !res || !Object.hasOwn(res, 'avatar')) return;
              setSnapshot((prev) => (prev ? { ...prev, avatar: res.avatar } : prev));
            })
            .catch(() => {});
        }
        if (syncBridge) {
          const seq = ++bridgeSeqRef.current;
          callRpc(connection, 'bridge.manage', { action: 'status' })
            .then((res) => {
              if (disposed || seq !== bridgeSeqRef.current || !res) return;
              setSnapshot((prev) => {
                if (!prev) return prev;
                const nextCatalogs = Array.isArray(res.sessions)
                  ? { ...(prev.catalogs ?? {}), sessions: res.sessions }
                  : prev.catalogs;
                return {
                  ...prev,
                  ...(Object.hasOwn(res, 'bridge') ? { bridge: res.bridge } : {}),
                  ...(Object.hasOwn(res, 'bot') ? { bot: res.bot } : {}),
                  ...(Object.hasOwn(res, 'admin') ? { admin: res.admin } : {}),
                  ...(Object.hasOwn(res, 'cards') ? { cards: res.cards } : {}),
                  catalogs: nextCatalogs,
                };
              });
            })
            .catch(() => {});
        }
      }, 250);
    });
    return () => {
      disposed = true;
      clearLiveSync();
      unsub?.();
    };
  }, [clearLiveSync, connection, subscribeAvatarEvents]);

  const bridge = snapshot?.bridge ?? null;
  const admin = snapshot?.admin ?? { source: 'none' };
  const botState = snapshot?.bot?.state ?? 'unconfigured';
  const bridgePaused = Boolean(snapshot?.app && bridge?.enabled === false);
  const missingAdmin = Boolean(snapshot?.app && !bridgePaused && admin.source === 'none');
  const botTone = bridgePaused
    ? 'idle'
    : (missingAdmin
      ? 'warn'
      : (botState === 'connected' ? 'ok' : (botState === 'connecting' || botState === 'reconnecting' ? 'warn' : (botState === 'error' ? 'err' : 'idle'))));
  const botChipText = bridgePaused
    ? '遥控 · 已暂停'
    : (missingAdmin ? '遥控 · 待设管理员' : `遥控 · ${botStateLabel(botState)}`);
  const botChipTip = bridgePaused
    ? '遥控通道总开关已关闭'
    : (missingAdmin
      ? '未设置管理员 Open ID，私聊已默认拦截'
      : (snapshot?.app?.appId ? `App: ${snapshot.app.appId}` : '未接入飞书应用'));
  const userAuthed = snapshot?.userAuth?.authorized === true;
  const avatarEnabled = snapshot?.avatar?.enabled === true;
  const avatarChats = snapshot?.avatar?.chats ?? [];
  const avatarPending = avatarChats.reduce((sum, c) => sum + (c.pendingCount || 0), 0);
  const avatarSuspended = snapshot?.avatar?.suspendedCount
    ?? avatarChats.reduce((sum, c) => sum + (c.suspended ? 1 : 0), 0);
  const avatarBadge = avatarPending > 0 ? avatarPending : avatarSuspended;

  return (
    <div className="fim-root">
      <style>{CONSOLE_CSS}</style>

      <header className="fim-topbar">
        <div className="fim-brand">
          <span className="fim-brand-logo">
            <FeishuIcon size={18} />
          </span>
          <h1>飞书 IM</h1>
          {snapshot?.version && <span className="fim-ver">v{snapshot.version}</span>}
        </div>

        <nav className="fim-seg" role="tablist" aria-label="飞书 IM 主面板">
          {VIEWS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              className="fim-seg-btn"
              aria-selected={view === item.id}
              onClick={() => setView(item.id)}
            >
              <Icon name={item.icon} size={13.5} />
              <span>{item.label}</span>
              {item.id === 'avatar' && avatarBadge > 0 && (
                <span className="fim-seg-badge">{avatarBadge}</span>
              )}
              {item.id === 'avatar' && avatarBadge === 0 && avatarEnabled && (
                <span className="fim-seg-dot" />
              )}
            </button>
          ))}
        </nav>

        <div className="fim-top-right">
          <StatusChip
            tone={botTone}
            pulse={!bridgePaused && !missingAdmin && botState === 'connected'}
            align="right"
            tip={botChipTip}
          >
            {botChipText}
          </StatusChip>
          <StatusChip
            tone={userAuthed ? 'ok' : 'idle'}
            align="right"
            tip={userAuthed ? `${snapshot.userAuth.user?.email || snapshot.userAuth.user?.openId || '已授权'}` : '未授权个人身份'}
          >
            {userAuthed ? (snapshot.userAuth.user?.name || '已授权') : '未授权'}
          </StatusChip>
          <button
            type="button"
            className="fim-btn fim-btn-sm fim-btn-icon"
            disabled={loading}
            onClick={refresh}
            title="刷新状态"
            aria-label="刷新状态"
          >
            <Icon name="refresh" size={13.5} className={loading ? 'fim-spin' : ''} />
          </button>
        </div>
      </header>

      <main className="fim-main">
        <div className="fim-canvas">
          {notice && (
            <div className="fim-toast" data-tone={notice.tone}>
              <span className="fim-toast-body">
                <Icon name={notice.tone === 'ok' ? 'check' : 'alert'} size={14} />
                <span>{notice.text}</span>
              </span>
              <button type="button" className="fim-btn fim-btn-sm fim-btn-ghost fim-btn-icon" onClick={() => setNotice(null)} aria-label="关闭提示">
                <Icon name="x" size={13} />
              </button>
            </div>
          )}

          {!snapshot && loading ? (
            <div className="fim-card">
              <div className="fim-empty" style={{ border: 'none', background: 'transparent' }}>
                <Icon name="refresh" size={18} className="fim-spin" />
                <span>正在同步飞书状态…</span>
              </div>
            </div>
          ) : (
            <>
              {view === 'access' && <AccessView connection={connection} snapshot={snapshot} onRefresh={refresh} onPatchSnapshot={onPatchSnapshot} onNotify={notify} />}
              {view === 'bot' && <BotView connection={connection} snapshot={snapshot} openSession={openSession} onRefresh={refresh} onPatchSnapshot={onPatchSnapshot} onNotify={notify} />}
              {view === 'avatar' && <AvatarView connection={connection} snapshot={snapshot} openSession={openSession} onRefresh={refresh} onPatchSnapshot={onPatchSnapshot} onNotify={notify} />}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
