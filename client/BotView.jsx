import React from 'react';
import { callRpc } from './rpc.js';
import { StatusChip, Tip, botStateLabel } from './ui.jsx';

function toFormState(app) {
  return {
    workspace: app?.workspace ?? '',
    modelKey: app?.model?.provider && app?.model?.model ? `${app.model.provider}::${app.model.model}` : '',
    agentPreset: app?.agentPreset ?? '',
    permissionPreset: app?.permissionPreset ?? '',
    busyMode: app?.busyMode ?? 'queue',
    groupAccess: app?.access?.group ?? 'all',
    allowOpenIds: (app?.access?.allowOpenIds ?? []).join('\n'),
    managers: (app?.access?.managers ?? []).join('\n'),
    reactionEnabled: app?.reactionEnabled !== false,
    reactionEmoji: app?.reactionEmoji ?? 'Typing',
    respondToBotMessages: app?.respondToBotMessages === true,
  };
}

function parseIds(text) {
  return [...new Set(String(text ?? '').split(/[\r\n,\s]+/).map((s) => s.trim()).filter(Boolean))];
}

function toneOf(state) {
  if (state === 'connected') return 'ok';
  if (state === 'connecting' || state === 'reconnecting') return 'warn';
  if (state === 'error') return 'err';
  return 'idle';
}

export function BotView({ connection, snapshot, openSession, onRefresh, onNotify }) {
  const app = snapshot?.app ?? null;
  const bot = snapshot?.bot ?? { state: 'unconfigured' };
  const bindings = snapshot?.bindings ?? [];
  const catalogs = snapshot?.catalogs ?? { sessions: [], workspaces: [], models: [], permissionPresets: [], agentPresets: [] };

  const [form, setForm] = React.useState(() => toFormState(app));
  const [dirty, setDirty] = React.useState(false);
  const [showAddBind, setShowAddBind] = React.useState(false);
  const [newChatId, setNewChatId] = React.useState('');
  const [newSessionId, setNewSessionId] = React.useState('');
  const [newChatType, setNewChatType] = React.useState('group');
  const [wsDrafts, setWsDrafts] = React.useState({});
  const [busy, setBusy] = React.useState('');

  React.useEffect(() => {
    if (!dirty) setForm(toFormState(app));
  }, [app, dirty]);

  const set = (k, v) => {
    setForm((prev) => ({ ...prev, [k]: v }));
    setDirty(true);
  };

  const run = async (key, fn) => {
    setBusy(key);
    try { await fn(); } catch (err) { onNotify('err', err?.message || String(err)); } finally { setBusy(''); }
  };

  const sessionMap = React.useMemo(() => {
    const m = new Map();
    for (const s of catalogs.sessions ?? []) {
      const id = s?.sessionId ?? s?.id;
      if (id) m.set(id, s);
    }
    return m;
  }, [catalogs.sessions]);

  const savePolicy = (e) => {
    e.preventDefault();
    if (!app) return;
    run('save', async () => {
      let model = null;
      if (form.modelKey) {
        const [provider, ...rest] = form.modelKey.split('::');
        const modelName = rest.join('::');
        if (provider && modelName) model = { provider, model: modelName };
      }
      await callRpc(connection, 'app.update', {
        workspace: form.workspace.trim() || null,
        model,
        agentPreset: form.agentPreset.trim() || null,
        permissionPreset: form.permissionPreset.trim() || null,
        busyMode: form.busyMode,
        reactionEnabled: form.reactionEnabled,
        reactionEmoji: form.reactionEmoji.trim() || 'Typing',
        respondToBotMessages: form.respondToBotMessages,
        access: {
          group: form.groupAccess,
          allowOpenIds: parseIds(form.allowOpenIds),
          managers: parseIds(form.managers),
        },
      });
      setDirty(false);
      onNotify('ok', '策略已保存');
      await onRefresh();
    });
  };

  return (
    <div className="fim-stack" style={{ gap: 16 }}>
      {/* Section 1: Chat <-> Session Bindings */}
      <section className="fim-card">
        <div className="fim-card-head">
          <h2 className="fim-card-title">
            会话路由
            <span className="fim-chip">{bindings.length}</span>
            <Tip align="left" text="在飞书私聊或 @ 机器人后自动建绑定；可切换目标 Session 或预设 /new 目录" />
          </h2>
          <div className="fim-row">
            <StatusChip tone={toneOf(bot.state)} tip={`进行中 ${bot.activeTurns ?? 0} 轮 · 待处理卡片 ${bot.pendingInteractions ?? 0}`}>
              {botStateLabel(bot.state)}
            </StatusChip>
            <button
              type="button"
              className="fim-btn fim-btn-sm"
              disabled={!app || busy === 'reconnect'}
              onClick={() => run('reconnect', async () => {
                await callRpc(connection, 'app.reconnect', {});
                onNotify('ok', '已重新连接');
                await onRefresh();
              })}
            >
              {busy === 'reconnect' ? '重连中…' : '重连'}
            </button>
            <button
              type="button"
              className="fim-btn fim-btn-sm fim-btn-ghost"
              onClick={() => setShowAddBind((v) => !v)}
            >
              {showAddBind ? '收起' : '+ 手动绑定'}
            </button>
          </div>
        </div>

        {bot.lastError && <div className="fim-toast" data-tone="err"><span>{bot.lastError}</span></div>}

        {showAddBind && (
          <form
            className="fim-drawer"
            onSubmit={(e) => {
              e.preventDefault();
              if (!newChatId.trim() || !newSessionId.trim()) return;
              run('bind-new', async () => {
                await callRpc(connection, 'binding.set', {
                  action: 'bind',
                  chatId: newChatId.trim(),
                  sessionId: newSessionId.trim(),
                  chatType: newChatType,
                });
                setNewChatId('');
                setNewSessionId('');
                setShowAddBind(false);
                onNotify('ok', '已绑定会话');
                await onRefresh();
              });
            }}
          >
            <div className="fim-row">
              <input className="fim-input" style={{ flex: 1, minWidth: 160 }} placeholder="chat_id (oc_...)" value={newChatId} onChange={(e) => setNewChatId(e.target.value)} />
              <select className="fim-select" style={{ width: 92 }} value={newChatType} onChange={(e) => setNewChatType(e.target.value)}>
                <option value="group">群聊</option>
                <option value="p2p">私聊</option>
              </select>
              <select className="fim-select" style={{ flex: 1, minWidth: 180 }} value={newSessionId} onChange={(e) => setNewSessionId(e.target.value)}>
                <option value="">选择 Session</option>
                {(catalogs.sessions ?? []).map((s) => {
                  const id = s?.sessionId ?? s?.id;
                  return id ? <option key={id} value={id}>{s.title || id}</option> : null;
                })}
              </select>
              <button type="submit" className="fim-btn fim-btn-primary fim-btn-sm" disabled={!newChatId.trim() || !newSessionId.trim()}>
                绑定
              </button>
            </div>
          </form>
        )}

        {bindings.length === 0 ? (
          <div className="fim-muted" style={{ padding: '6px 0' }}>暂无会话记录</div>
        ) : (
          <div className="fim-stack" style={{ gap: 8 }}>
            {bindings.map((b) => {
              const sess = b.sessionId ? sessionMap.get(b.sessionId) : null;
              const wsVal = wsDrafts[b.chatId] ?? b.nextWorkspace ?? '';
              const wsChanged = wsVal !== (b.nextWorkspace ?? '');
              return (
                <div key={b.chatId} className="fim-binding-row">
                  <div style={{ minWidth: 0 }}>
                    <div className="fim-row" style={{ gap: 6 }}>
                      <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {b.title || '未命名会话'}
                      </strong>
                      <span className="fim-chip" style={{ padding: '1px 7px', fontSize: 11 }}>{b.chatType}</span>
                    </div>
                    <div className="fim-muted"><code>{b.chatId}</code></div>
                  </div>

                  <select
                    className="fim-select"
                    value={b.sessionId ?? ''}
                    aria-label="绑定 Session"
                    onChange={(e) => {
                      const val = e.target.value;
                      run(`bind:${b.chatId}`, async () => {
                        await callRpc(connection, 'binding.set', val
                          ? { action: 'bind', chatId: b.chatId, sessionId: val, chatType: b.chatType }
                          : { action: 'unbind', chatId: b.chatId });
                        onNotify('ok', val ? '已切换绑定' : '已解绑');
                        await onRefresh();
                      });
                    }}
                  >
                    <option value="">未绑定（自动新建）</option>
                    {b.sessionId && !sess && <option value={b.sessionId}>{b.sessionId}</option>}
                    {(catalogs.sessions ?? []).map((s) => {
                      const id = s?.sessionId ?? s?.id;
                      return id ? <option key={id} value={id}>{s.title || id}</option> : null;
                    })}
                  </select>

                  <div className="fim-row" style={{ gap: 5, flexWrap: 'nowrap' }}>
                    <input
                      className="fim-input"
                      placeholder="/new 工作目录"
                      value={wsVal}
                      onChange={(e) => setWsDrafts((p) => ({ ...p, [b.chatId]: e.target.value }))}
                    />
                    {wsChanged && (
                      <button
                        type="button"
                        className="fim-btn fim-btn-primary fim-btn-sm"
                        onClick={() => run(`ws:${b.chatId}`, async () => {
                          await callRpc(connection, 'binding.set', {
                            action: 'workspace',
                            chatId: b.chatId,
                            workspace: wsVal.trim() || null,
                          });
                          onNotify('ok', '目录已更新');
                          await onRefresh();
                        })}
                      >
                        存
                      </button>
                    )}
                  </div>

                  <div className="fim-row" style={{ justifyContent: 'flex-end' }}>
                    {b.sessionId && typeof openSession === 'function' && (
                      <button type="button" className="fim-btn fim-btn-sm" onClick={() => openSession(b.sessionId)}>
                        打开
                      </button>
                    )}
                    {b.sessionId && (
                      <button
                        type="button"
                        className="fim-btn fim-btn-sm fim-btn-danger"
                        onClick={() => run(`unbind:${b.chatId}`, async () => {
                          await callRpc(connection, 'binding.set', { action: 'unbind', chatId: b.chatId });
                          onNotify('ok', '已解绑');
                          await onRefresh();
                        })}
                      >
                        解绑
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: Bot Policy (Explicit Save) */}
      <section className="fim-card">
        <div className="fim-card-head">
          <h2 className="fim-card-title">
            机器人策略
            <Tip align="left" text="修改后点击保存统一生效，不会自动提交覆盖草稿" />
          </h2>
        </div>

        <form className="fim-stack" style={{ gap: 14 }} onSubmit={savePolicy}>
          <div className="fim-grid-2">
            <div className="fim-field">
              <span className="fim-label">默认工作目录 <Tip text="飞书新建会话时使用的目录，留空跟随 DSH 默认工作区" /></span>
              <input className="fim-input" list="fim-ws-list" placeholder="跟随 DSH 默认" value={form.workspace} onChange={(e) => set('workspace', e.target.value)} disabled={!app} />
              <datalist id="fim-ws-list">
                {(catalogs.workspaces ?? []).map((w) => {
                  const p = w?.path ?? w?.rootPath ?? '';
                  return p ? <option key={p} value={p} /> : null;
                })}
              </datalist>
            </div>

            <div className="fim-field">
              <span className="fim-label">默认模型</span>
              <select className="fim-select" value={form.modelKey} onChange={(e) => set('modelKey', e.target.value)} disabled={!app}>
                <option value="">跟随 DSH 默认</option>
                {(catalogs.models ?? []).map((m) => {
                  const provider = m?.provider ?? '';
                  const model = m?.model ?? m?.id ?? '';
                  if (!provider || !model) return null;
                  const key = `${provider}::${model}`;
                  return <option key={key} value={key}>{m.label || `${provider} / ${model}`}</option>;
                })}
              </select>
            </div>

            <div className="fim-field">
              <span className="fim-label">权限档位 <Tip text="只读档位下飞书工具会自动拦截所有写操作" /></span>
              <select className="fim-select" value={form.permissionPreset} onChange={(e) => set('permissionPreset', e.target.value)} disabled={!app}>
                <option value="">跟随 DSH 默认</option>
                {(catalogs.permissionPresets ?? []).map((p) => (
                  <option key={p.value} value={p.value}>{p.label || p.value}</option>
                ))}
              </select>
            </div>

            <div className="fim-field">
              <span className="fim-label">Agent 预设</span>
              <input className="fim-input" list="fim-agent-list" placeholder="默认 Agent" value={form.agentPreset} onChange={(e) => set('agentPreset', e.target.value)} disabled={!app} />
              <datalist id="fim-agent-list">
                {(catalogs.agentPresets ?? []).map((p) => {
                  const v = p?.value ?? p?.id ?? p?.name ?? '';
                  return v ? <option key={v} value={v} /> : null;
                })}
              </datalist>
            </div>

            <div className="fim-field">
              <span className="fim-label">繁忙处理 <Tip text="queue：等待上轮完成后执行；steer：实时插入引导当前轮" /></span>
              <select className="fim-select" value={form.busyMode} onChange={(e) => set('busyMode', e.target.value)} disabled={!app}>
                <option value="queue">排队等待 (queue)</option>
                <option value="steer">实时引导 (steer)</option>
              </select>
            </div>

            <div className="fim-field">
              <span className="fim-label">群聊准入</span>
              <select className="fim-select" value={form.groupAccess} onChange={(e) => set('groupAccess', e.target.value)} disabled={!app}>
                <option value="all">全部成员</option>
                <option value="allowlist">仅白名单</option>
              </select>
            </div>
          </div>

          <div className="fim-grid-2">
            {form.groupAccess === 'allowlist' && (
              <div className="fim-field">
                <span className="fim-label">白名单 Open ID <Tip text="每行或逗号分隔" /></span>
                <textarea className="fim-textarea" placeholder="ou_..." value={form.allowOpenIds} onChange={(e) => set('allowOpenIds', e.target.value)} disabled={!app} />
              </div>
            )}
            <div className="fim-field" style={form.groupAccess !== 'allowlist' ? { gridColumn: '1 / -1' } : undefined}>
              <span className="fim-label">管理员 Open ID <Tip text="审批卡片与群管理指令权限；留空则私聊本人可操作" /></span>
              <input className="fim-input" placeholder="ou_...（多个用逗号分隔）" value={form.managers.replace(/\n/g, ', ')} onChange={(e) => set('managers', e.target.value)} disabled={!app} />
            </div>
          </div>

          <div className="fim-row" style={{ gap: 16 }}>
            <label className="fim-toggle">
              <input type="checkbox" checked={form.reactionEnabled} onChange={(e) => set('reactionEnabled', e.target.checked)} disabled={!app} />
              <span>处理中表情</span>
            </label>
            {form.reactionEnabled && (
              <input className="fim-input" style={{ width: 112 }} value={form.reactionEmoji} onChange={(e) => set('reactionEmoji', e.target.value)} disabled={!app} aria-label="表情" />
            )}
            <label className="fim-toggle">
              <input type="checkbox" checked={form.respondToBotMessages} onChange={(e) => set('respondToBotMessages', e.target.checked)} disabled={!app} />
              <span>响应其他机器人</span>
              <Tip text="默认关闭，防止机器人互相循环触发" />
            </label>
          </div>

          {dirty && (
            <div className="fim-savebar">
              <span style={{ fontWeight: 560, color: 'var(--fim-brand)' }}>存在未保存修改</span>
              <div className="fim-row">
                <button type="button" className="fim-btn fim-btn-sm fim-btn-ghost" onClick={() => { setForm(toFormState(app)); setDirty(false); }}>
                  放弃
                </button>
                <button type="submit" className="fim-btn fim-btn-sm fim-btn-primary" disabled={busy === 'save'}>
                  {busy === 'save' ? '保存中…' : '保存策略'}
                </button>
              </div>
            </div>
          )}
        </form>
      </section>
    </div>
  );
}
