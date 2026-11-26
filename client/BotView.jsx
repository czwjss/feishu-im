import React from 'react';
import { callRpc } from './rpc.js';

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

function parseIdLines(text) {
  return [...new Set(String(text ?? '').split(/[\r\n,\s]+/).map((s) => s.trim()).filter(Boolean))];
}

function botStateTone(state) {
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
  const [busy, setBusy] = React.useState('');

  // Binding editor state
  const [newChatId, setNewChatId] = React.useState('');
  const [newSessionId, setNewSessionId] = React.useState('');
  const [newChatType, setNewChatType] = React.useState('group');
  const [workspaceDrafts, setWorkspaceDrafts] = React.useState({});

  React.useEffect(() => {
    if (!dirty) {
      setForm(toFormState(app));
    }
  }, [app, dirty]);

  const setField = (key, val) => {
    setForm((prev) => ({ ...prev, [key]: val }));
    setDirty(true);
  };

  const runAction = async (key, fn) => {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      onNotify('err', err?.message || String(err));
    } finally {
      setBusy('');
    }
  };

  const savePolicy = (e) => {
    e.preventDefault();
    if (!app) {
      onNotify('err', '请先在“接入与授权”完成飞书应用接入');
      return;
    }
    runAction('save', async () => {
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
          allowOpenIds: parseIdLines(form.allowOpenIds),
          managers: parseIdLines(form.managers),
        },
      });
      setDirty(false);
      onNotify('ok', '机器人配置已保存');
      await onRefresh();
    });
  };

  const reconnect = () => runAction('reconnect', async () => {
    await callRpc(connection, 'app.reconnect', {});
    onNotify('ok', '已发起重连');
    await onRefresh();
  });

  const bindChat = (chatId, sessionId, chatType) => runAction(`bind:${chatId}`, async () => {
    await callRpc(connection, 'binding.set', {
      action: 'bind',
      chatId,
      sessionId,
      ...(chatType ? { chatType } : {}),
    });
    onNotify('ok', '会话绑定已更新');
    await onRefresh();
  });

  const unbindChat = (chatId) => runAction(`unbind:${chatId}`, async () => {
    await callRpc(connection, 'binding.set', { action: 'unbind', chatId });
    onNotify('ok', '已解除会话绑定');
    await onRefresh();
  });

  const saveNextWorkspace = (chatId) => runAction(`ws:${chatId}`, async () => {
    const val = workspaceDrafts[chatId] ?? '';
    await callRpc(connection, 'binding.set', { action: 'workspace', chatId, workspace: val.trim() || null });
    onNotify('ok', '下次新建会话的工作目录已更新');
    await onRefresh();
  });

  const addManualBinding = (e) => {
    e.preventDefault();
    if (!newChatId.trim() || !newSessionId.trim()) return;
    runAction('bind-new', async () => {
      await callRpc(connection, 'binding.set', {
        action: 'bind',
        chatId: newChatId.trim(),
        sessionId: newSessionId.trim(),
        chatType: newChatType,
      });
      setNewChatId('');
      setNewSessionId('');
      onNotify('ok', '已添加会话绑定');
      await onRefresh();
    });
  };

  const sessionMap = React.useMemo(() => {
    const m = new Map();
    for (const s of catalogs.sessions ?? []) {
      const id = s?.sessionId ?? s?.id;
      if (id) m.set(id, s);
    }
    return m;
  }, [catalogs.sessions]);

  return (
    <div className="fim-stack">
      {/* Card 1: Bot Status & Explicit-Save Policy */}
      <section className="fim-card">
        <div className="fim-card-head">
          <div>
            <h2>机器人连接与策略</h2>
            <div className="fim-muted">
              通道状态：{bot.state} · 进行中轮次：{bot.activeTurns ?? 0} · 待处理交互卡片：{bot.pendingInteractions ?? 0}
            </div>
          </div>
          <div className="fim-row">
            <span className="fim-pill" data-tone={botStateTone(bot.state)}>
              <span className="fim-pill-dot" />
              {bot.state}
            </span>
            <button
              type="button"
              className="fim-btn"
              disabled={!app || busy === 'reconnect'}
              onClick={reconnect}
            >
              {busy === 'reconnect' ? '重连中…' : '重新连接'}
            </button>
          </div>
        </div>

        {bot.lastError && (
          <div className="fim-alert" data-tone="err">
            <span>最近错误：{bot.lastError}</span>
          </div>
        )}

        <form className="fim-stack" onSubmit={savePolicy}>
          <div className="fim-grid-2">
            <div className="fim-field">
              <label>默认工作目录</label>
              <input
                className="fim-input"
                list="fim-workspaces"
                placeholder="留空则使用 DSH 默认目录"
                value={form.workspace}
                onChange={(e) => setField('workspace', e.target.value)}
                disabled={!app}
              />
              <datalist id="fim-workspaces">
                {(catalogs.workspaces ?? []).map((w) => {
                  const p = w?.path ?? w?.rootPath ?? '';
                  return p ? <option key={p} value={p} /> : null;
                })}
              </datalist>
            </div>

            <div className="fim-field">
              <label>默认模型</label>
              <select
                className="fim-select"
                value={form.modelKey}
                onChange={(e) => setField('modelKey', e.target.value)}
                disabled={!app}
              >
                <option value="">跟随 DSH 默认模型</option>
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
              <label>权限档位</label>
              <select
                className="fim-select"
                value={form.permissionPreset}
                onChange={(e) => setField('permissionPreset', e.target.value)}
                disabled={!app}
              >
                <option value="">跟随 DSH 默认权限</option>
                {(catalogs.permissionPresets ?? []).map((p) => (
                  <option key={p.value} value={p.value}>{p.label || p.value}</option>
                ))}
              </select>
            </div>

            <div className="fim-field">
              <label>Agent 预设</label>
              <input
                className="fim-input"
                list="fim-agent-presets"
                placeholder="留空使用默认 Agent"
                value={form.agentPreset}
                onChange={(e) => setField('agentPreset', e.target.value)}
                disabled={!app}
              />
              <datalist id="fim-agent-presets">
                {(catalogs.agentPresets ?? []).map((p) => {
                  const v = p?.value ?? p?.id ?? p?.name ?? '';
                  return v ? <option key={v} value={v} /> : null;
                })}
              </datalist>
            </div>

            <div className="fim-field">
              <label>会话繁忙策略</label>
              <select
                className="fim-select"
                value={form.busyMode}
                onChange={(e) => setField('busyMode', e.target.value)}
                disabled={!app}
              >
                <option value="queue">排队顺序处理 (queue)</option>
                <option value="steer">实时插队引导 (steer)</option>
              </select>
            </div>

            <div className="fim-field">
              <label>群聊准入</label>
              <select
                className="fim-select"
                value={form.groupAccess}
                onChange={(e) => setField('groupAccess', e.target.value)}
                disabled={!app}
              >
                <option value="all">所有被 @ 的群聊成员</option>
                <option value="allowlist">仅允许白名单成员</option>
              </select>
            </div>
          </div>

          <div className="fim-grid-2">
            <div className="fim-field">
              <label>群聊白名单 Open ID（每行或逗号分隔）</label>
              <textarea
                className="fim-textarea"
                placeholder="ou_xxxxxxxxxxxxxxxx"
                value={form.allowOpenIds}
                onChange={(e) => setField('allowOpenIds', e.target.value)}
                disabled={!app}
              />
            </div>
            <div className="fim-field">
              <label>管理员 Open ID（拥有审批/问题卡片与 /new /stop 权限，留空则私聊本人可操作）</label>
              <textarea
                className="fim-textarea"
                placeholder="ou_xxxxxxxxxxxxxxxx"
                value={form.managers}
                onChange={(e) => setField('managers', e.target.value)}
                disabled={!app}
              />
            </div>
          </div>

          <div className="fim-row">
            <label className="fim-check">
              <input
                type="checkbox"
                checked={form.reactionEnabled}
                onChange={(e) => setField('reactionEnabled', e.target.checked)}
                disabled={!app}
              />
              <span>处理中贴表情反馈</span>
            </label>
            <input
              className="fim-input"
              style={{ width: 140 }}
              value={form.reactionEmoji}
              onChange={(e) => setField('reactionEmoji', e.target.value)}
              disabled={!app || !form.reactionEnabled}
              aria-label="反馈表情类型"
            />
            <label className="fim-check">
              <input
                type="checkbox"
                checked={form.respondToBotMessages}
                onChange={(e) => setField('respondToBotMessages', e.target.checked)}
                disabled={!app}
              />
              <span>响应其他机器人发送的消息</span>
            </label>
          </div>

          <div className="fim-row">
            <button
              type="submit"
              className="fim-btn fim-btn-primary"
              disabled={!app || !dirty || busy === 'save'}
            >
              {busy === 'save' ? '保存中…' : '保存配置'}
            </button>
            <button
              type="button"
              className="fim-btn"
              disabled={!dirty}
              onClick={() => { setForm(toFormState(app)); setDirty(false); }}
            >
              放弃修改
            </button>
            {dirty && <span className="fim-muted">有未保存更改</span>}
          </div>
        </form>
      </section>

      {/* Card 2: Chat <-> Session Bindings */}
      <section className="fim-card">
        <div className="fim-card-head">
          <div>
            <h2>飞书会话 ↔ DSH Session 绑定</h2>
            <div className="fim-muted">共 {bindings.length} 条记录。在飞书私聊或 @ 机器人发消息后会自动建立绑定。</div>
          </div>
        </div>

        {bindings.length === 0 ? (
          <div className="fim-muted">暂无会话绑定记录。</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="fim-table">
              <thead>
                <tr>
                  <th>飞书会话</th>
                  <th>绑定 Session</th>
                  <th>下次 /new 目录</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {bindings.map((b) => {
                  const sess = b.sessionId ? sessionMap.get(b.sessionId) : null;
                  const wsDraft = workspaceDrafts[b.chatId] ?? b.nextWorkspace ?? '';
                  return (
                    <tr key={b.chatId}>
                      <td>
                        <div><strong>{b.title || '未命名会话'}</strong> <span className="fim-badge">{b.chatType}</span></div>
                        <div className="fim-muted"><code>{b.chatId}</code></div>
                      </td>
                      <td>
                        <select
                          className="fim-select"
                          value={b.sessionId ?? ''}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val) bindChat(b.chatId, val, b.chatType);
                            else unbindChat(b.chatId);
                          }}
                        >
                          <option value="">（未绑定，下次发言自动新建）</option>
                          {b.sessionId && !sess && (
                            <option value={b.sessionId}>{b.sessionId}</option>
                          )}
                          {(catalogs.sessions ?? []).map((s) => {
                            const id = s?.sessionId ?? s?.id;
                            if (!id) return null;
                            return <option key={id} value={id}>{s.title || id}</option>;
                          })}
                        </select>
                      </td>
                      <td>
                        <div className="fim-row">
                          <input
                            className="fim-input"
                            style={{ minWidth: 160, flex: 1 }}
                            placeholder="跟随默认工作目录"
                            value={wsDraft}
                            onChange={(e) => setWorkspaceDrafts((prev) => ({ ...prev, [b.chatId]: e.target.value }))}
                          />
                          <button
                            type="button"
                            className="fim-btn fim-btn-sm"
                            disabled={busy === `ws:${b.chatId}`}
                            onClick={() => saveNextWorkspace(b.chatId)}
                          >
                            保存
                          </button>
                        </div>
                      </td>
                      <td>
                        <div className="fim-row">
                          {b.sessionId && typeof openSession === 'function' && (
                            <button
                              type="button"
                              className="fim-btn fim-btn-sm"
                              onClick={() => openSession(b.sessionId)}
                            >
                              打开会话
                            </button>
                          )}
                          {b.sessionId && (
                            <button
                              type="button"
                              className="fim-btn fim-btn-sm fim-btn-danger"
                              disabled={busy === `unbind:${b.chatId}`}
                              onClick={() => unbindChat(b.chatId)}
                            >
                              解绑
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="fim-divider" />
        <form className="fim-row" onSubmit={addManualBinding}>
          <input
            className="fim-input"
            style={{ maxWidth: 220 }}
            placeholder="飞书 chat_id (oc_...)"
            value={newChatId}
            onChange={(e) => setNewChatId(e.target.value)}
          />
          <select
            className="fim-select"
            style={{ maxWidth: 100 }}
            value={newChatType}
            onChange={(e) => setNewChatType(e.target.value)}
          >
            <option value="group">群聊</option>
            <option value="p2p">私聊</option>
          </select>
          <select
            className="fim-select"
            style={{ maxWidth: 260 }}
            value={newSessionId}
            onChange={(e) => setNewSessionId(e.target.value)}
          >
            <option value="">选择目标 DSH Session</option>
            {(catalogs.sessions ?? []).map((s) => {
              const id = s?.sessionId ?? s?.id;
              if (!id) return null;
              return <option key={id} value={id}>{s.title || id}</option>;
            })}
          </select>
          <button
            type="submit"
            className="fim-btn"
            disabled={!newChatId.trim() || !newSessionId.trim() || busy === 'bind-new'}
          >
            添加绑定
          </button>
        </form>
      </section>
    </div>
  );
}
