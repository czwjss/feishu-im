import React from 'react';
import { callRpc } from './rpc.js';
import { Icon, Select, SkillPicker, StatusChip, Switch, Tip, buildAllSkillNames, buildWorkspaceOptions } from './ui.jsx';

function shortClock(ms) {
  if (!ms) return '—';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function toWorkerForm(avatar) {
  const w = avatar?.worker ?? {};
  return {
    pollSec: Math.round((avatar?.pollIntervalMs ?? 30_000) / 1000),
    debounceSec: Math.round((avatar?.debounceMs ?? 20_000) / 1000),
    maxWaitSec: Math.round((avatar?.maxWaitMs ?? 90_000) / 1000),
    workspace: w.workspace ?? '',
    modelKey: w.model?.provider && w.model?.model ? `${w.model.provider}::${w.model.model}` : '',
    permissionPreset: w.permissionPreset ?? '',
    agentPreset: w.agentPreset ?? '',
  };
}

const GROUP_MODE_OPTIONS = [
  { value: 'mention', label: '仅 @我' },
  { value: 'keyword', label: '关键词' },
  { value: 'all', label: '全部消息' },
];

export function AvatarView({ connection, snapshot, openSession, onRefresh, onNotify }) {
  const avatar = snapshot?.avatar ?? null;
  const app = snapshot?.app ?? null;
  const catalogs = snapshot?.catalogs ?? { workspaces: [], models: [], permissionPresets: [], agentPresets: [] };
  const authorized = avatar?.authorized === true;
  const chats = avatar?.chats ?? [];
  const totalPending = chats.reduce((acc, c) => acc + (c.pendingCount || 0), 0);
  const allSkillNames = React.useMemo(() => buildAllSkillNames(snapshot?.skills), [snapshot?.skills]);
  const chatBoundSkills = app?.boundSkills?.chats ?? {};

  const [showAdvanced, setShowAdvanced] = React.useState(false);
  const [form, setForm] = React.useState(() => toWorkerForm(avatar));
  const [dirty, setDirty] = React.useState(false);

  const [showAddGroup, setShowAddGroup] = React.useState(false);
  const [groupQuery, setGroupQuery] = React.useState('');
  const [candidates, setCandidates] = React.useState([]);
  const [kwDrafts, setKwDrafts] = React.useState({});
  const [busy, setBusy] = React.useState('');

  React.useEffect(() => {
    if (!dirty && avatar) setForm(toWorkerForm(avatar));
  }, [avatar, dirty]);

  const set = (k, v) => {
    setForm((prev) => ({ ...prev, [k]: v }));
    setDirty(true);
  };

  const run = async (key, fn) => {
    setBusy(key);
    try { await fn(); } catch (err) { onNotify('err', err?.message || String(err)); } finally { setBusy(''); }
  };

  const toggleConfig = (patch, okText) => run('cfg', async () => {
    await callRpc(connection, 'avatar.manage', { action: 'config', ...patch });
    if (okText) onNotify('ok', okText);
    await onRefresh();
  });

  const modelOptions = React.useMemo(() => [
    { value: '', label: '跟随默认模型' },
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
    { value: '', label: '跟随机器人默认' },
    ...(catalogs.permissionPresets ?? []).map((p) => ({
      value: p.value,
      label: p.label || p.value,
    })),
  ], [catalogs.permissionPresets]);

  const workspaceOptions = React.useMemo(
    () => buildWorkspaceOptions(catalogs.workspaces, form.workspace, '跟随默认工作区'),
    [catalogs.workspaces, form.workspace],
  );

  const saveAdvanced = (e) => {
    e.preventDefault();
    run('save-adv', async () => {
      let model = null;
      if (form.modelKey) {
        const [provider, ...rest] = form.modelKey.split('::');
        const m = rest.join('::');
        if (provider && m) model = { provider, model: m };
      }
      await callRpc(connection, 'avatar.manage', {
        action: 'config',
        pollIntervalMs: Math.max(5, Number(form.pollSec) || 30) * 1000,
        debounceMs: Math.max(0, Number(form.debounceSec) || 20) * 1000,
        maxWaitMs: Math.max(10, Number(form.maxWaitSec) || 90) * 1000,
        worker: {
          workspace: form.workspace.trim() || null,
          model,
          permissionPreset: form.permissionPreset.trim() || null,
          agentPreset: form.agentPreset.trim() || null,
        },
      });
      setDirty(false);
      onNotify('ok', '分身参数已保存');
      await onRefresh();
    });
  };

  const searchGroups = (e) => {
    e?.preventDefault?.();
    run('discover', async () => {
      const res = await callRpc(connection, 'avatar.manage', { action: 'discover', query: groupQuery });
      setCandidates(res.groups ?? []);
    });
  };

  const existingIds = new Set(chats.filter((c) => c.chatType === 'group').map((c) => c.chatId));

  return (
    <div className="fim-stack" style={{ gap: 16 }}>
      {/* Top Control Card */}
      <section className="fim-card">
        <div className="fim-card-head">
          <h2 className="fim-card-title">
            <span className="fim-icon-badge" data-tone="ok"><Icon name="radio" size={14.5} /></span>
            <span>分身轮询</span>
            <Tip align="left" text="以个人身份轮询新消息并防抖合批派给专属 DSH 会话；回复策略由 feishu-avatar-reply 技能驱动" />
          </h2>
          <div className="fim-row">
            <StatusChip
              tone={!authorized ? 'idle' : (avatar?.enabled ? 'ok' : 'idle')}
              pulse={Boolean(authorized && avatar?.enabled)}
              align="right"
              tip={avatar?.lastCycleAt ? `上次轮询 ${shortClock(avatar.lastCycleAt)}` : '尚未执行轮询'}
            >
              {!authorized ? '需先授权个人身份' : (avatar?.enabled ? '值守中' : '已暂停')}
            </StatusChip>
            <button
              type="button"
              className="fim-btn fim-btn-sm fim-btn-soft"
              disabled={!authorized || !avatar?.enabled || busy === 'poll'}
              onClick={() => run('poll', async () => {
                const res = await callRpc(connection, 'avatar.manage', { action: 'poll' });
                const n = res?.result?.queuedMessages ?? 0;
                onNotify('ok', `已轮询 ${res?.result?.polledChats ?? 0} 个会话${n ? `，新入队 ${n} 条` : ''}`);
                await onRefresh();
              })}
            >
              <Icon name="refresh" size={12.5} className={busy === 'poll' ? 'fim-spin' : ''} />
              <span>{busy === 'poll' ? '轮询中…' : '立即轮询'}</span>
            </button>
            {totalPending > 0 && (
              <button
                type="button"
                className="fim-btn fim-btn-sm fim-btn-primary"
                disabled={busy === 'flush-all'}
                onClick={() => run('flush-all', async () => {
                  await callRpc(connection, 'avatar.manage', { action: 'flush' });
                  onNotify('ok', '已派发全部待处理批次');
                  await onRefresh();
                })}
              >
                <Icon name="send" size={12.5} />
                <span>派发全部 ({totalPending})</span>
              </button>
            )}
            <button
              type="button"
              className="fim-btn fim-btn-sm fim-btn-ghost"
              onClick={() => setShowAdvanced((v) => !v)}
            >
              <Icon name="sliders" size={12.5} />
              <span>{showAdvanced ? '收起参数' : '节拍与 Worker'}</span>
            </button>
          </div>
        </div>

        {avatar?.lastCycleError && (
          <div className="fim-toast" data-tone="err">
            <span className="fim-toast-body"><Icon name="alert" size={14} /><span>{avatar.lastCycleError}</span></span>
          </div>
        )}

        <div className="fim-grid-3">
          <div className="fim-switch-card" data-active={avatar?.enabled === true ? 'true' : undefined}>
            <span style={{ fontWeight: 560 }}>总开关</span>
            <Switch
              checked={avatar?.enabled === true}
              disabled={!authorized || busy === 'cfg'}
              onChange={(checked) => toggleConfig({ enabled: checked }, checked ? '已开启分身轮询' : '已暂停分身轮询')}
            />
          </div>

          <div className="fim-switch-card" data-active={avatar?.directEnabled === true ? 'true' : undefined}>
            <span className="fim-row" style={{ gap: 5, fontWeight: 560 }}>
              <span>监听活跃私聊</span>
              <Tip text="按最近活跃时间自动发现私聊，从开启时刻起算；本人回复后自动清积压不抢答" />
            </span>
            <Switch
              checked={avatar?.directEnabled === true}
              disabled={!authorized || busy === 'cfg'}
              onChange={(checked) => toggleConfig({ directEnabled: checked }, checked ? '已开启活跃私聊监听（从当前时刻起）' : '已关闭私聊监听')}
            />
          </div>

          <div className="fim-switch-card">
            <span style={{ fontWeight: 560 }}>跳过免打扰</span>
            <Switch
              checked={avatar?.excludeMuted !== false}
              disabled={!authorized || busy === 'cfg'}
              onChange={(checked) => toggleConfig({ excludeMuted: checked })}
            />
          </div>
        </div>

        {showAdvanced && (
          <form className="fim-drawer" onSubmit={saveAdvanced}>
            <div className="fim-grid-2">
              <div className="fim-field">
                <span className="fim-label">轮询间隔（秒）<Tip text="范围 5–120 秒，默认 30 秒" /></span>
                <input className="fim-input" type="number" min="5" max="120" value={form.pollSec} onChange={(e) => set('pollSec', e.target.value)} />
              </div>
              <div className="fim-field">
                <span className="fim-label">连发防抖（秒）<Tip text="对方连发多条消息时合并为一批派发，默认 20 秒" /></span>
                <input className="fim-input" type="number" min="0" max="60" value={form.debounceSec} onChange={(e) => set('debounceSec', e.target.value)} />
              </div>
              <div className="fim-field">
                <span className="fim-label">最长合批等待（秒）</span>
                <input className="fim-input" type="number" min="10" max="300" value={form.maxWaitSec} onChange={(e) => set('maxWaitSec', e.target.value)} />
              </div>
              <div className="fim-field">
                <span className="fim-label">Worker 权限档位 <Tip text="选择审批档位可在以本人名义发消息前先经确认" /></span>
                <Select
                  value={form.permissionPreset}
                  options={permissionOptions}
                  onChange={(val) => set('permissionPreset', val)}
                  ariaLabel="Worker 权限档位"
                />
              </div>
              <div className="fim-field">
                <span className="fim-label">Worker 工作目录</span>
                <Select
                  value={form.workspace}
                  options={workspaceOptions}
                  onChange={(val) => set('workspace', val)}
                  searchable
                  ariaLabel="Worker 工作目录"
                />
              </div>
              <div className="fim-field">
                <span className="fim-label">Worker 模型</span>
                <Select
                  value={form.modelKey}
                  options={modelOptions}
                  onChange={(val) => set('modelKey', val)}
                  searchable
                  ariaLabel="Worker 模型"
                />
              </div>
            </div>

            {dirty && (
              <div className="fim-savebar">
                <span style={{ fontWeight: 580, color: 'var(--fim-brand)' }}>参数未保存</span>
                <div className="fim-row">
                  <button type="button" className="fim-btn fim-btn-sm fim-btn-ghost" onClick={() => { setForm(toWorkerForm(avatar)); setDirty(false); }}>放弃</button>
                  <button type="submit" className="fim-btn fim-btn-sm fim-btn-primary" disabled={busy === 'save-adv'}>
                    <Icon name="save" size={13} />
                    <span>保存参数</span>
                  </button>
                </div>
              </div>
            )}
          </form>
        )}
      </section>

      {/* Monitored Chats Card */}
      <section className="fim-card">
        <div className="fim-card-head">
          <h2 className="fim-card-title">
            <span className="fim-icon-badge"><Icon name="chat" size={14.5} /></span>
            <span>监听列表</span>
            <span className="fim-chip fim-chip-sm">{chats.length}</span>
            <Tip align="left" text="群聊手动添加（最多 20 个）；私聊开启上方开关后自动按活跃度跟踪" />
          </h2>
          <button
            type="button"
            className="fim-btn fim-btn-sm fim-btn-primary"
            disabled={!authorized}
            onClick={() => {
              const next = !showAddGroup;
              setShowAddGroup(next);
              if (next && candidates.length === 0) searchGroups();
            }}
          >
            <Icon name={showAddGroup ? 'x' : 'plus'} size={13} />
            <span>{showAddGroup ? '收起' : '添加关注群'}</span>
          </button>
        </div>

        {showAddGroup && (
          <div className="fim-drawer">
            <form className="fim-row" onSubmit={searchGroups}>
              <div className="fim-input-wrap" style={{ flex: 1 }}>
                <span className="fim-input-icon"><Icon name="search" size={13.5} /></span>
                <input
                  className="fim-input"
                  placeholder="搜索群名（留空列最近活跃群）"
                  value={groupQuery}
                  onChange={(e) => setGroupQuery(e.target.value)}
                />
              </div>
              <button type="submit" className="fim-btn" disabled={busy === 'discover'}>
                {busy === 'discover' ? '搜索中…' : '搜索'}
              </button>
            </form>
            {candidates.length > 0 && (
              <div className="fim-stack" style={{ gap: 6, maxHeight: 230, overflow: 'auto' }}>
                {candidates.map((g) => {
                  const added = existingIds.has(g.chatId);
                  return (
                    <div key={g.chatId} className="fim-between" style={{ padding: '8px 10px', borderRadius: 8, background: 'var(--fim-surface)', border: '1px solid var(--fim-border)' }}>
                      <div style={{ minWidth: 0 }}>
                        <strong>{g.title || g.chatId}</strong>
                        <span className="fim-muted" style={{ marginLeft: 8 }}><code>{g.chatId}</code></span>
                      </div>
                      <button
                        type="button"
                        className={`fim-btn fim-btn-sm ${added ? '' : 'fim-btn-primary'}`}
                        disabled={added || busy === `add:${g.chatId}`}
                        onClick={() => run(`add:${g.chatId}`, async () => {
                          await callRpc(connection, 'avatar.manage', {
                            action: 'add_group',
                            chatId: g.chatId,
                            title: g.title,
                            mode: 'mention',
                          });
                          onNotify('ok', `已加入监听：${g.title || g.chatId}`);
                          await onRefresh();
                        })}
                      >
                        {added ? '已添加' : '添加'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {chats.length === 0 ? (
          <div className="fim-empty">
            <span className="fim-empty-icon"><Icon name="radio" size={16} /></span>
            <span>暂无监听会话，开启「监听活跃私聊」或点击右上角添加关注群</span>
          </div>
        ) : (
          <div className="fim-stack" style={{ gap: 8 }}>
            {chats.map((c) => {
              const isGroup = c.chatType === 'group';
              const kwVal = kwDrafts[c.chatId] ?? (c.keywords ?? []).join(', ');
              const kwDirty = isGroup && c.mode === 'keyword' && kwVal !== (c.keywords ?? []).join(', ');
              return (
                <div key={c.chatId} className="fim-binding-row">
                  <div style={{ minWidth: 0 }}>
                    <div className="fim-row" style={{ gap: 6 }}>
                      <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {c.title || '未命名会话'}
                      </strong>
                      <span className="fim-chip fim-chip-sm">{isGroup ? '群聊' : '私聊'}</span>
                      {c.pendingCount > 0 && (
                        <span className="fim-chip fim-chip-sm" data-tone="brand">
                          待派发 {c.pendingCount}
                        </span>
                      )}
                    </div>
                    <div className="fim-muted" style={{ marginTop: 2 }}>
                      <code>{c.chatId}</code>
                      {c.lastError && <span style={{ color: 'var(--fim-err)', marginLeft: 6 }}>{c.lastError}</span>}
                    </div>
                  </div>

                  {isGroup ? (
                    <div className="fim-row" style={{ gap: 10 }}>
                      <Select
                        size="sm"
                        style={{ width: 108 }}
                        value={c.mode}
                        options={GROUP_MODE_OPTIONS}
                        searchable={false}
                        ariaLabel="触发模式"
                        onChange={(val) => run(`mode:${c.chatId}`, async () => {
                          await callRpc(connection, 'avatar.manage', {
                            action: 'update_group',
                            chatId: c.chatId,
                            mode: val,
                          });
                          await onRefresh();
                        })}
                      />
                      <Switch
                        size="sm"
                        checked={c.replyToBots === true}
                        label={<span style={{ fontSize: 12 }}>含机器人</span>}
                        onChange={(checked) => run(`bot:${c.chatId}`, async () => {
                          await callRpc(connection, 'avatar.manage', {
                            action: 'update_group',
                            chatId: c.chatId,
                            replyToBots: checked,
                          });
                          await onRefresh();
                        })}
                      />
                    </div>
                  ) : (
                    <span className="fim-muted">私聊全部真人消息</span>
                  )}

                  {isGroup && c.mode === 'keyword' ? (
                    <div className="fim-row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                      <input
                        className="fim-input fim-input-sm"
                        placeholder="关键词，逗号分隔"
                        value={kwVal}
                        onChange={(e) => setKwDrafts((p) => ({ ...p, [c.chatId]: e.target.value }))}
                      />
                      {kwDirty && (
                        <button
                          type="button"
                          className="fim-btn fim-btn-sm fim-btn-primary"
                          onClick={() => run(`kw:${c.chatId}`, async () => {
                            const keywords = kwVal.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
                            await callRpc(connection, 'avatar.manage', {
                              action: 'update_group',
                              chatId: c.chatId,
                              keywords,
                            });
                            onNotify('ok', '关键词已更新');
                            await onRefresh();
                          })}
                        >
                          存
                        </button>
                      )}
                    </div>
                  ) : (
                    <span className="fim-muted">
                      {c.lastDispatchAt ? `上次派发 ${shortClock(c.lastDispatchAt)}` : (c.lastPollAt ? `已查 ${shortClock(c.lastPollAt)}` : '待轮询')}
                    </span>
                  )}

                  <div className="fim-row" style={{ justifyContent: 'flex-end' }}>
                    <SkillPicker
                      selected={chatBoundSkills[c.chatId] ?? []}
                      allSkills={allSkillNames}
                      disabled={!app}
                      saving={busy === `skill:${c.chatId}`}
                      onSave={(skills) => run(`skill:${c.chatId}`, async () => {
                        await callRpc(connection, 'skill.manage', {
                          action: 'bind',
                          chatId: c.chatId,
                          chatSkills: skills,
                        });
                        onNotify('ok', '会话技能已更新');
                        await onRefresh();
                      })}
                    />
                    {c.pendingCount > 0 && (
                      <button
                        type="button"
                        className="fim-btn fim-btn-sm fim-btn-primary"
                        disabled={busy === `flush:${c.chatId}`}
                        onClick={() => run(`flush:${c.chatId}`, async () => {
                          await callRpc(connection, 'avatar.manage', { action: 'flush', chatId: c.chatId });
                          onNotify('ok', '已立即派发');
                          await onRefresh();
                        })}
                      >
                        <Icon name="send" size={12} />
                        <span>处理</span>
                      </button>
                    )}
                    {c.sessionId && typeof openSession === 'function' && (
                      <button type="button" className="fim-btn fim-btn-sm" onClick={() => openSession(c.sessionId)}>
                        <Icon name="external" size={12} />
                        <span>打开</span>
                      </button>
                    )}
                    {isGroup && (
                      <button
                        type="button"
                        className="fim-btn fim-btn-sm fim-btn-danger"
                        onClick={() => run(`rm:${c.chatId}`, async () => {
                          await callRpc(connection, 'avatar.manage', { action: 'remove_group', chatId: c.chatId });
                          onNotify('ok', '已移除监听');
                          await onRefresh();
                        })}
                      >
                        移除
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
