import React from 'react';
import iconSource from '../icon.svg';
import { callRpc } from './rpc.js';
import { CONSOLE_CSS } from './styles.js';
import { StatusChip } from './ui.jsx';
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
  { id: 'access', label: '接入' },
  { id: 'bot', label: '会话与策略' },
  { id: 'avatar', label: '分身' },
  { id: 'skills', label: '技能工坊' },
];

export function ConsoleApp({ connection, openSession }) {
  const [view, setView] = React.useState('access');
  const [snapshot, setSnapshot] = React.useState(null);
  const [loading, setLoading] = React.useState(true);
  const [notice, setNotice] = React.useState(null);

  const notify = React.useCallback((tone, text) => {
    setNotice({ tone, text });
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
  const botTone = botState === 'connected' ? 'ok' : (botState === 'connecting' || botState === 'reconnecting' ? 'warn' : 'idle');
  const userAuthed = snapshot?.userAuth?.authorized === true;

  return (
    <div className="fim-root">
      <style>{CONSOLE_CSS}</style>

      <header className="fim-topbar">
        <div className="fim-brand">
          <FeishuIcon size={24} />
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
              {item.label}
            </button>
          ))}
        </nav>

        <div className="fim-top-right">
          <StatusChip
            tone={botTone}
            align="right"
            tip={snapshot?.app?.appId ? `App: ${snapshot.app.appId}` : '未接入飞书应用'}
          >
            Bot · {botState === 'connected' ? '在线' : botState}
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
          >
            {loading ? '…' : '↻'}
          </button>
        </div>
      </header>

      <main className="fim-main">
        <div className="fim-canvas">
          {notice && (
            <div className="fim-toast" data-tone={notice.tone}>
              <span>{notice.text}</span>
              <button type="button" className="fim-btn fim-btn-sm fim-btn-ghost" onClick={() => setNotice(null)}>✕</button>
            </div>
          )}

          {!snapshot && loading ? (
            <div className="fim-card"><span className="fim-muted">加载中…</span></div>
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
