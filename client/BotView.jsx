import React from 'react';
import { callRpc } from './rpc.js';
import {
  Icon,
  Segmented,
  Select,
  SkillPicker,
  StatusChip,
  Switch,
  Tip,
  botStateLabel,
  buildAllSkillNames,
  buildWorkspaceOptions,
} from './ui.jsx';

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

const BUSY_OPTIONS = [
  { value: 'queue', label: '排队等待' },
  { value: 'steer', label: '实时引导' },
];

const ACCESS_OPTIONS = [
  { value: 'all', label: '全部成员' },
  { value: 'allowlist', label: '仅白名单' },
];

const CHAT_TYPE_OPTIONS = [
  { value: 'group', label: '群聊' },
  { value: 'p2p', label: '私聊' },
];

export function BotView({ connection, snapshot, openSession, onRefresh, onNotify }) {
  const app = snapshot?.app ?? null;
  const bot = snapshot?.bot ?? { state: 'unconfigured' };
  const bindings = snapshot?.bindings ?? [];
  const catalogs = snapshot?.catalogs ?? { sessions: [], workspaces: [], models: [], permissionPresets: [], agentPresets: [] };

  const [form, setForm] = React.useState(() => toFormState(app));
  const [dirty, setDirty] = React.useState(false);
  const [showAddBind, setShowAddBind] = React.useState(false);
  const [bindTargets, setBindTargets] = React.useState([]);
  const [manualChatMode, setManualChatMode] = React.useState(false);
  const [newChatId, setNewChatId] = React.useState('');
  const [newChatTitle, setNewChatTitle] = React.useState('');
  const [newSessionId, setNewSessionId] = React.useState('');
  const [newChatType, setNewChatType] = React.useState('group');
  const [busy, setBusy] = React.useState('');

  const allSkillNames = React.useMemo(
    () => buildAllSkillNames(snapshot?.skills).filter((s) => s !== 'feishu-avatar'),
    [snapshot?.skills],
  );
  const chatBoundSkills = app?.boundSkills?.chats ?? {};

  const loadBindTargets = () => run('discover-bind', async () => {
    const res = await callRpc(connection, 'binding.list', { action: 'discover' });
    setBindTargets(res?.targets ?? []);
  });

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

  const sessionBaseOptions = React.useMemo(() => (
    (catalogs.sessions ?? [])
      .map((s) => {
        const id = s?.sessionId ?? s?.id;
        if (!id) return null;
        const folder = typeof s?.cwd === 'string' && s.cwd ? s.cwd.split('/').filter(Boolean).pop() : '';
        return { value: id, label: s.title || id, meta: folder || undefined };
      })
      .filter(Boolean)
  ), [catalogs.sessions]);

  const bindTargetOptions = React.useMemo(() => (
    bindTargets.map((t) => ({
      value: t.chatId,
      label: t.title || t.chatId,
      meta: t.chatType === 'p2p' ? '私聊' : '群聊',
    }))
  ), [bindTargets]);

  const modelOptions = React.useMemo(() => [
    { value: '', label: '跟随 DSH 默认' },
    ...(catalogs.models ?? [])
      .map((m) => {
        const provider = m?.provider ?? '';
        const model = m?.model ?? m?.id ?? '';
        if (!provider || !model) return null;
        return { value: `${provider}::${model}`, label: m.label || `${provider} / ${model}` };
      })
      .filter(Boolean),
  ], [catalogs.models]);

  const permissionOptions = React.useMemo(() => [
    { value: '', label: '跟随 DSH 默认' },
    ...(catalogs.permissionPresets ?? []).map((p) => ({
      value: p.value,
      label: p.label || p.value,
    })),
  ], [catalogs.permissionPresets]);

  const agentPresetOptions = React.useMemo(() => {
    const list = (catalogs.agentPresets ?? [])
      .map((p) => {
        const v = p?.value ?? p?.id ?? p?.name ?? '';
        return v ? { value: v, label: p?.label || p?.name || v } : null;
      })
      .filter(Boolean);
    return [{ value: '', label: '默认 Agent' }, ...list];
  }, [catalogs.agentPresets]);

  const workspaceOptions = React.useMemo(
    () => buildWorkspaceOptions(catalogs.workspaces, form.workspace, '跟随 DSH 默认'),
    [catalogs.workspaces, form.workspace],
  );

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
            <span className="fim-icon-badge"><Icon name="chat" size={14.5} /></span>
            <span>会话路由</span>
            <span className="fim-chip fim-chip-sm">{bindings.length}</span>
            <Tip align="left" text="在飞书私聊或 @ 机器人后自动建绑定；可切换目标 Session 或预设 /new 目录" />
          </h2>
          <div className="fim-row">
            <StatusChip
              tone={toneOf(bot.state)}
              pulse={bot.state === 'connected'}
              tip={`进行中 ${bot.activeTurns ?? 0} 轮 · 待处理卡片 ${bot.pendingInteractions ?? 0}`}
            >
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
              <Icon name="refresh" size={12.5} className={busy === 'reconnect' ? 'fim-spin' : ''} />
              <span>{busy === 'reconnect' ? '重连中…' : '重连'}</span>
            </button>
            <button
              type="button"
              className="fim-btn fim-btn-sm fim-btn-soft"
              onClick={() => {
                const next = !showAddBind;
                setShowAddBind(next);
                if (next && bindTargets.length === 0 && app) loadBindTargets();
              }}
            >
              <Icon name={showAddBind ? 'x' : 'plus'} size={12.5} />
              <span>{showAddBind ? '收起' : '手动绑定'}</span>
            </button>
          </div>
        </div>

        {bot.lastError && (
          <div className="fim-toast" data-tone="err">
            <span className="fim-toast-body"><Icon name="alert" size={14} /><span>{bot.lastError}</span></span>
          </div>
        )}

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
                  ...(newChatTitle ? { title: newChatTitle } : {}),
                });
                setNewChatId('');
                setNewChatTitle('');
                setNewSessionId('');
                setShowAddBind(false);
                onNotify('ok', '已绑定会话');
                await onRefresh();
              });
            }}
          >
            <div className="fim-row">
              {!manualChatMode ? (
                <>
                  <Select
                    value={newChatId}
                    options={bindTargetOptions}
                    placeholder={busy === 'discover-bind' ? '加载联系人与群组…' : '选择联系人或群组'}
                    searchable
                    style={{ flex: 1.2, minWidth: 200 }}
                    ariaLabel="选择联系人或群组"
                    onChange={(val) => {
                      setNewChatId(val);
                      const hit = bindTargets.find((t) => t.chatId === val);
                      if (hit) {
                        setNewChatType(hit.chatType === 'p2p' ? 'p2p' : 'group');
                        setNewChatTitle(hit.title || '');
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="fim-btn fim-btn-sm fim-btn-icon"
                    title="刷新飞书联系人与群组"
                    disabled={busy === 'discover-bind' || !app}
                    onClick={loadBindTargets}
                  >
                    <Icon name="refresh" size={13} className={busy === 'discover-bind' ? 'fim-spin' : ''} />
                  </button>
                </>
              ) : (
                <>
                  <input
                    className="fim-input"
                    style={{ flex: 1, minWidth: 160 }}
                    placeholder="chat_id (oc_...)"
                    value={newChatId}
                    onChange={(e) => { setNewChatId(e.target.value); setNewChatTitle(''); }}
                  />
                  <Select
                    value={newChatType}
                    options={CHAT_TYPE_OPTIONS}
                    onChange={setNewChatType}
                    searchable={false}
                    style={{ width: 92 }}
                    ariaLabel="会话类型"
                  />
                </>
              )}

              <Select
                value={newSessionId}
                options={sessionBaseOptions}
                placeholder="选择目标会话"
                onChange={setNewSessionId}
                searchable
                style={{ flex: 1.2, minWidth: 190 }}
                ariaLabel="目标会话"
              />
              <button type="submit" className="fim-btn fim-btn-primary" disabled={!newChatId.trim() || !newSessionId.trim()}>
                <Icon name="check" size={13.5} />
                <span>绑定</span>
              </button>
              <button
                type="button"
                className="fim-btn fim-btn-sm fim-btn-ghost"
                onClick={() => {
                  setManualChatMode((v) => !v);
                  setNewChatId('');
                  setNewChatTitle('');
                }}
              >
                {manualChatMode ? '从列表选' : '输 ID'}
              </button>
            </div>
          </form>
        )}

        {bindings.length === 0 ? (
          <div className="fim-empty">
            <span className="fim-empty-icon"><Icon name="chat" size={16} /></span>
            <span>暂无飞书会话路由，在飞书私聊或 @ 机器人后将自动出现在这里</span>
          </div>
        ) : (
          <div className="fim-stack" style={{ gap: 8 }}>
            {bindings.map((b) => {
              const sess = b.sessionId ? sessionMap.get(b.sessionId) : null;
              const rowSessionOptions = [
                { value: '', label: '未绑定（自动新建）' },
                ...(b.sessionId && !sess ? [{ value: b.sessionId, label: b.sessionId }] : []),
                ...sessionBaseOptions,
              ];
              const rowWsOptions = buildWorkspaceOptions(catalogs.workspaces, b.nextWorkspace ?? '', '/new 跟随默认目录');
              return (
                <div key={b.chatId} className="fim-binding-row">
                  <div style={{ minWidth: 0 }}>
                    <div className="fim-row" style={{ gap: 6 }}>
                      <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {b.title || '未命名会话'}
                      </strong>
                      <span className="fim-chip fim-chip-sm">{b.chatType === 'p2p' ? '私聊' : '群聊'}</span>
                    </div>
                    <div className="fim-muted" style={{ marginTop: 2 }}><code>{b.chatId}</code></div>
                  </div>

                  <Select
                    size="sm"
                    value={b.sessionId ?? ''}
                    options={rowSessionOptions}
                    searchable
                    ariaLabel="绑定 Session"
                    onChange={(val) => run(`bind:${b.chatId}`, async () => {
                      await callRpc(connection, 'binding.set', val
                        ? { action: 'bind', chatId: b.chatId, sessionId: val, chatType: b.chatType }
                        : { action: 'unbind', chatId: b.chatId });
                      onNotify('ok', val ? '已切换绑定' : '已解绑');
                      await onRefresh();
                    })}
                  />

                  <Select
                    size="sm"
                    value={b.nextWorkspace ?? ''}
                    options={rowWsOptions}
                    searchable
                    ariaLabel="/new 工作目录"
                    onChange={(val) => run(`ws:${b.chatId}`, async () => {
                      await callRpc(connection, 'binding.set', {
                        action: 'workspace',
                        chatId: b.chatId,
                        workspace: val || null,
                      });
                      onNotify('ok', '目录已更新');
                      await onRefresh();
                    })}
                  />

                  <div className="fim-row" style={{ justifyContent: 'flex-end' }}>
                    <SkillPicker
                      selected={chatBoundSkills[b.chatId] ?? []}
                      allSkills={allSkillNames}
                      disabled={!app}
                      saving={busy === `skill:${b.chatId}`}
                      onSave={(skills) => run(`skill:${b.chatId}`, async () => {
                        await callRpc(connection, 'skill.manage', {
                          action: 'bind',
                          chatId: b.chatId,
                          chatSkills: skills,
                        });
                        onNotify('ok', '会话技能已更新');
                        await onRefresh();
                      })}
                    />
                    {b.sessionId && typeof openSession === 'function' && (
                      <button type="button" className="fim-btn fim-btn-sm" onClick={() => openSession(b.sessionId)}>
                        <Icon name="external" size={12} />
                        <span>打开</span>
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
            <span className="fim-icon-badge" data-tone="violet"><Icon name="sliders" size={14.5} /></span>
            <span>机器人策略</span>
            <Tip align="left" text="修改后点击保存统一生效，不会自动提交覆盖草稿" />
          </h2>
        </div>

        <form className="fim-stack" style={{ gap: 14 }} onSubmit={savePolicy}>
          <div className="fim-grid-2">
            <div className="fim-field">
              <span className="fim-label">默认工作目录 <Tip text="飞书新建会话时使用的目录，留空跟随 DSH 默认工作区" /></span>
              <Select
                value={form.workspace}
                options={workspaceOptions}
                onChange={(val) => set('workspace', val)}
                disabled={!app}
                searchable
                ariaLabel="默认工作目录"
              />
            </div>

            <div className="fim-field">
              <span className="fim-label">默认模型</span>
              <Select
                value={form.modelKey}
                options={modelOptions}
                onChange={(val) => set('modelKey', val)}
                disabled={!app}
                searchable
                ariaLabel="默认模型"
              />
            </div>

            <div className="fim-field">
              <span className="fim-label">权限档位 <Tip text="只读档位下飞书工具会自动拦截所有写操作" /></span>
              <Select
                value={form.permissionPreset}
                options={permissionOptions}
                onChange={(val) => set('permissionPreset', val)}
                disabled={!app}
                ariaLabel="权限档位"
              />
            </div>

            <div className="fim-field">
              <span className="fim-label">Agent 预设</span>
              {agentPresetOptions.length > 1 ? (
                <Select
                  value={form.agentPreset}
                  options={agentPresetOptions}
                  onChange={(val) => set('agentPreset', val)}
                  disabled={!app}
                  ariaLabel="Agent 预设"
                />
              ) : (
                <input className="fim-input" placeholder="默认 Agent" value={form.agentPreset} onChange={(e) => set('agentPreset', e.target.value)} disabled={!app} />
              )}
            </div>

            <div className="fim-field">
              <span className="fim-label">繁忙处理 <Tip text="排队等待：等上轮完成后执行；实时引导：插入引导当前轮" /></span>
              <Segmented value={form.busyMode} options={BUSY_OPTIONS} onChange={(v) => set('busyMode', v)} disabled={!app} ariaLabel="繁忙处理" />
            </div>

            <div className="fim-field">
              <span className="fim-label">群聊准入</span>
              <Segmented value={form.groupAccess} options={ACCESS_OPTIONS} onChange={(v) => set('groupAccess', v)} disabled={!app} ariaLabel="群聊准入" />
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

          <div className="fim-row" style={{ gap: 18 }}>
            <Switch
              checked={form.reactionEnabled}
              onChange={(v) => set('reactionEnabled', v)}
              disabled={!app}
              label="处理中表情"
            />
            {form.reactionEnabled && (
              <input
                className="fim-input fim-input-sm"
                style={{ width: 112 }}
                value={form.reactionEmoji}
                onChange={(e) => set('reactionEmoji', e.target.value)}
                disabled={!app}
                aria-label="表情"
              />
            )}
            <Switch
              checked={form.respondToBotMessages}
              onChange={(v) => set('respondToBotMessages', v)}
              disabled={!app}
              label="响应其他机器人"
              tip="默认关闭，防止机器人互相循环触发"
            />
          </div>

          {dirty && (
            <div className="fim-savebar">
              <span style={{ fontWeight: 580, color: 'var(--fim-brand)' }}>存在未保存修改</span>
              <div className="fim-row">
                <button type="button" className="fim-btn fim-btn-sm fim-btn-ghost" onClick={() => { setForm(toFormState(app)); setDirty(false); }}>
                  放弃
                </button>
                <button type="submit" className="fim-btn fim-btn-sm fim-btn-primary" disabled={busy === 'save'}>
                  <Icon name="save" size={13} />
                  <span>{busy === 'save' ? '保存中…' : '保存策略'}</span>
                </button>
              </div>
            </div>
          )}
        </form>
      </section>
    </div>
  );
}
