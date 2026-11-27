import React from 'react';
import iconSource from '../icon.svg';
import { callRpc } from './rpc.js';
import { CONSOLE_CSS } from './styles.js';
import { Icon, StatusChip, botStateLabel } from './ui.jsx';
import { AccessView } from './AccessView.jsx';
import { BotView } from './BotView.jsx';
import { AvatarView } from './AvatarView.jsx';
import { SkillsView } from './SkillsView.jsx';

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
  { id: 'bot', label: '会话与策略', icon: 'bot' },
  { id: 'avatar', label: '分身', icon: 'radio' },
  { id: 'skills', label: '技能工坊', icon: 'sparkles' },
];

export function ConsoleApp({ connection, openSession }) {
  const [view, setView] = React.useState('access');
  const [snapshot, setSnapshot] = React.useState(null);
  const [loading, setLoading] = React.useState(true);
  const [notice, setNotice] = React.useState(null);
  const noticeTimerRef = React.useRef(null);

  const notify = React.useCallback((tone, text) => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    setNotice({ tone, text });
    if (tone === 'ok') {
      noticeTimerRef.current = setTimeout(() => setNotice(null), 4500);
    }
  }, []);

  React.useEffect(() => () => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
  }, []);

  const refresh = React.useCallback(async () => {
    setLoading(true);
    try {
      const data = await callRpc(connection, 'console.snapshot', {});
      setSnapshot(data);
    } catch (err) {
      notify('err', err?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, [connection, notify]);

  React.useEffect(() => {
    refresh();
  }, [refresh]);

  const botState = snapshot?.bot?.state ?? 'unconfigured';
  const botTone = botState === 'connected' ? 'ok' : (botState === 'connecting' || botState === 'reconnecting' ? 'warn' : (botState === 'error' ? 'err' : 'idle'));
  const userAuthed = snapshot?.userAuth?.authorized === true;
  const avatarEnabled = snapshot?.avatar?.enabled === true;
  const avatarPending = (snapshot?.avatar?.chats ?? []).reduce((sum, c) => sum + (c.pendingCount || 0), 0);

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
              {item.id === 'avatar' && avatarPending > 0 && (
                <span className="fim-seg-badge">{avatarPending}</span>
              )}
              {item.id === 'avatar' && avatarPending === 0 && avatarEnabled && (
                <span className="fim-seg-dot" />
              )}
            </button>
          ))}
        </nav>

        <div className="fim-top-right">
          <StatusChip
            tone={botTone}
            pulse={botState === 'connected'}
            align="right"
            tip={snapshot?.app?.appId ? `App: ${snapshot.app.appId}` : '未接入飞书应用'}
          >
            Bot · {botStateLabel(botState)}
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
              {view === 'access' && <AccessView connection={connection} snapshot={snapshot} onRefresh={refresh} onNotify={notify} />}
              {view === 'bot' && <BotView connection={connection} snapshot={snapshot} openSession={openSession} onRefresh={refresh} onNotify={notify} />}
              {view === 'avatar' && <AvatarView connection={connection} snapshot={snapshot} openSession={openSession} onRefresh={refresh} onNotify={notify} />}
              {view === 'skills' && <SkillsView connection={connection} snapshot={snapshot} onRefresh={refresh} onNotify={notify} />}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
