import React from 'react';
import iconSource from '../icon.svg';
import { callRpc } from './rpc.js';
import { CONSOLE_CSS } from './styles.js';
import { AccessView } from './AccessView.jsx';
import { BotView } from './BotView.jsx';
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

const TABS = [
  { id: 'access', label: '接入与授权' },
  { id: 'bot', label: '机器人与会话' },
  { id: 'skills', label: '飞书技能' },
];

export function ConsoleApp({ connection, openSession }) {
  const [tab, setTab] = React.useState('access');
  const [snapshot, setSnapshot] = React.useState(null);
  const [loading, setLoading] = React.useState(true);
  const [notice, setNotice] = React.useState(null); // { tone: 'ok' | 'err', text: string }

  const notify = React.useCallback((tone, text) => {
    setNotice({ tone, text });
  }, []);

  const refresh = React.useCallback(async () => {
    setLoading(true);
    try {
      const data = await callRpc(connection, 'console.snapshot', {});
      setSnapshot(data);
    } catch (err) {
      notify('err', err?.message || '加载管理控制台失败');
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

      <header className="fim-header">
        <div className="fim-brand">
          <FeishuIcon size={24} />
          <div>
            <h1>飞书 IM</h1>
            {snapshot?.version && <span className="fim-version">v{snapshot.version}</span>}
          </div>
        </div>

        <div className="fim-status-bar">
          <span className="fim-pill" data-tone={botTone}>
            <span className="fim-pill-dot" />
            机器人：{botState}
          </span>
          <span className="fim-pill" data-tone={userAuthed ? 'ok' : 'idle'}>
            <span className="fim-pill-dot" />
            用户身份：{userAuthed ? (snapshot?.userAuth?.user?.name || '已授权') : '未授权'}
          </span>
          <button type="button" className="fim-btn fim-btn-sm" disabled={loading} onClick={refresh}>
            {loading ? '刷新中…' : '刷新'}
          </button>
        </div>
      </header>

      <nav className="fim-tabs" role="tablist" aria-label="飞书 IM 管理视图">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            className="fim-tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>

      <main className="fim-main">
        <div className="fim-container">
          {notice && (
            <div className="fim-alert" data-tone={notice.tone}>
              <span>{notice.text}</span>
              <button type="button" className="fim-btn fim-btn-sm" onClick={() => setNotice(null)}>
                关闭
              </button>
            </div>
          )}

          {!snapshot && loading ? (
            <div className="fim-card">
              <div className="fim-muted">正在加载飞书 IM 管理控制台…</div>
            </div>
          ) : (
            <>
              {tab === 'access' && (
                <AccessView
                  connection={connection}
                  snapshot={snapshot}
                  onRefresh={refresh}
                  onNotify={notify}
                />
              )}
              {tab === 'bot' && (
                <BotView
                  connection={connection}
                  snapshot={snapshot}
                  openSession={openSession}
                  onRefresh={refresh}
                  onNotify={notify}
                />
              )}
              {tab === 'skills' && (
                <SkillsView
                  connection={connection}
                  snapshot={snapshot}
                  onRefresh={refresh}
                  onNotify={notify}
                />
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
