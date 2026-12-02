import React from 'react';
import { callRpc } from './rpc.js';
import {
  Icon,
  Select,
  SkillPicker,
  StatusChip,
  Switch,
  Tip,
  WorkerConfigFields,
  buildAllSkillNames,
  countWorkerOverrides,
  draftToWorkerPayload,
  formatActiveTime,
  summarizeWorkerOverrides,
  workerToDraft,
} from './ui.jsx';

function shortClock(ms) {
  if (!ms) return '—';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function toWorkerForm(avatar) {
  return {
    pollSec: Math.round((avatar?.pollIntervalMs ?? 30_000) / 1000),
    debounceSec: Math.round((avatar?.debounceMs ?? 5_000) / 1000),
    maxWaitSec: Math.round((avatar?.maxWaitMs ?? 60_000) / 1000),
    ownerCooldownSec: Math.round((avatar?.ownerCooldownMs ?? 120_000) / 1000),
    ...workerToDraft(avatar?.worker),
  };
}

function formatRemaining(untilMs, nowMs = Date.now()) {
  if (!untilMs) return '';
  const sec = Math.max(1, Math.ceil((untilMs - nowMs) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}分${s ? `${s}秒` : ''}` : `${s}秒`;
}

const GROUP_MODE_OPTIONS = [
  { value: 'mention', label: '仅 @我' },
  { value: 'keyword', label: '关键词' },
  { value: 'all', label: '全部消息' },
];

export function AvatarView({ connection, snapshot, openSession, onRefresh, onNotify }) {
  const avatar = snapshot?.avatar ?? null;
  const app = snapshot?.app ?? null;
  const catalogs = snapshot?.catalogs ?? { workspaces: [], models: [], defaultModel: null, permissionPresets: [], agentPresets: [] };
  const authorized = avatar?.authorized === true;
  const chats = avatar?.chats ?? [];
  const p2pChats = React.useMemo(() => chats.filter((c) => c.chatType !== 'group'), [chats]);
  const groupChats = React.useMemo(() => chats.filter((c) => c.chatType === 'group'), [chats]);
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
  const [openWorkerId, setOpenWorkerId] = React.useState(null);
  const [workerDrafts, setWorkerDrafts] = React.useState({});
  const [busy, setBusy] = React.useState('');
  const [nowMs, setNowMs] = React.useState(() => Date.now());

  const hasActiveTakeover = React.useMemo(
    () => chats.some((c) => c.ownerTakeoverUntil && c.ownerTakeoverUntil > nowMs),
    [chats, nowMs],
  );

  React.useEffect(() => {
    setNowMs(Date.now());
  }, [snapshot]);

  React.useEffect(() => {
    if (!hasActiveTakeover) return undefined;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasActiveTakeover]);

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

  const saveAdvanced = (e) => {
    e.preventDefault();
    run('save-adv', async () => {
      const w = draftToWorkerPayload(form) ?? {
        workspace: null,
        model: null,
        reasoningEffort: null,
        permissionPreset: null,
        agentPreset: null,
      };
      await callRpc(connection, 'avatar.manage', {
        action: 'config',
        pollIntervalMs: Math.max(5, Number(form.pollSec) || 30) * 1000,
        debounceMs: Math.max(0, Number.isFinite(Number(form.debounceSec)) ? Number(form.debounceSec) : 5) * 1000,
        maxWaitMs: Math.max(10, Number(form.maxWaitSec) || 60) * 1000,
        ownerCooldownMs: Math.max(0, Number.isFinite(Number(form.ownerCooldownSec)) ? Number(form.ownerCooldownSec) : 120) * 1000,
        worker: w,
      });
      setDirty(false);
      onNotify('ok', '分身节拍与默认 Worker 已保存');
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

  const toggleChatWorker = (chat) => {
    if (openWorkerId === chat.chatId) {
      setOpenWorkerId(null);
      return;
    }
    setWorkerDrafts((prev) => ({
      ...prev,
      [chat.chatId]: workerToDraft(chat.worker),
    }));
    setOpenWorkerId(chat.chatId);
  };

  const updateChatWorkerDraft = (chatId, key, val) => {
    setWorkerDrafts((prev) => ({
      ...prev,
      [chatId]: { ...(prev[chatId] ?? workerToDraft(null)), [key]: val },
    }));
  };

  const existingGroupIds = new Set(groupChats.map((c) => c.chatId));
  const defaultWorkerFallbackModel = avatar?.worker?.model ?? app?.model ?? null;

  const renderChatCard = (c) => {
    const isGroup = c.chatType === 'group';
    const kwVal = kwDrafts[c.chatId] ?? (c.keywords ?? []).join(', ');
    const kwDirty = isGroup && c.mode === 'keyword' && kwVal !== (c.keywords ?? []).join(', ');
    const overrideCount = countWorkerOverrides(c.worker);
    const workerSummary = summarizeWorkerOverrides(c.worker, catalogs).join(' · ');
    const expanded = openWorkerId === c.chatId;
    const draft = workerDrafts[c.chatId] ?? workerToDraft(c.worker);
    const ownerTakingOver = c.ownerTakeoverUntil > nowMs;
    const activeLabel = c.lastDispatchAt
      ? `上次处理 ${formatActiveTime(c.lastDispatchAt)}`
      : (c.lastActivityAt
        ? `最近活跃 ${formatActiveTime(c.lastActivityAt)}`
        : (c.lastPollAt ? `已查 ${shortClock(c.lastPollAt)}` : '待轮询'));

    return (
      <article key={c.chatId} className="fim-chat-card" data-expanded={expanded ? 'true' : undefined}>
        <div className="fim-chat-head fim-chat-head-compact">
          <div className="fim-chat-title-row">
            <span className="fim-chat-title" title={`${c.title || '未命名会话'}\n${c.chatId}`}>{c.title || '未命名会话'}</span>
          </div>
          <span className="fim-muted fim-chat-activity">{activeLabel}</span>
          {ownerTakingOver && (
            <span className="fim-chip fim-chip-sm" data-tone="warn">本人接管中 · 剩 {formatRemaining(c.ownerTakeoverUntil, nowMs)}</span>
          )}
          {c.pendingCount > 0 && (
            <span className="fim-chip fim-chip-sm" data-tone="brand">
              待派发 {c.pendingCount}{c.retryCount > 0 ? ` · 重试 ${c.retryCount}` : ''}
            </span>
          )}

          <div className="fim-row fim-chat-actions">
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
            <button
              type="button"
              className={`fim-btn fim-btn-sm ${expanded || overrideCount > 0 ? 'fim-btn-soft' : 'fim-btn-ghost'}`}
              title={workerSummary || undefined}
              onClick={() => toggleChatWorker(c)}
            >
              <Icon name="sliders" size={12} />
              <span>设置</span>
            </button>
            {ownerTakingOver && (
              <button
                type="button"
                className="fim-btn fim-btn-sm fim-btn-soft"
                disabled={busy === `resume:${c.chatId}`}
                onClick={() => run(`resume:${c.chatId}`, async () => {
                  await callRpc(connection, 'avatar.manage', { action: 'resume_chat', chatId: c.chatId });
                  onNotify('ok', '已提前结束本人接管静默，恢复分身值守');
                  await onRefresh();
                })}
              >
                恢复值守
              </button>
            )}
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

        {c.lastError && <div className="fim-chat-error">{c.lastError}</div>}

        {isGroup && (
          <div className="fim-chat-controls">
            <div className="fim-row" style={{ gap: 10, flex: 1 }}>
              <Select
                size="sm"
                style={{ width: 112 }}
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
              {c.mode === 'keyword' && (
                <div className="fim-row" style={{ gap: 5, flex: 1, minWidth: 180, maxWidth: 320, flexWrap: 'nowrap' }}>
                  <input
                    className="fim-input fim-input-sm"
                    placeholder="触发关键词，逗号分隔"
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
              )}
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
          </div>
        )}

        {expanded && (
          <div className="fim-chat-worker-box">
            <div className="fim-between">
              <span className="fim-section-label">
                <Icon name="sliders" size={12} />
                <span>单会话 Worker 覆盖</span>
                <Tip align="left" text="留空项自动继承上方「默认 Worker」或全局策略；模型/思考强度/权限档位会立即同步到当前分身会话" />
              </span>
              {overrideCount > 0 && (
                <button
                  type="button"
                  className="fim-btn fim-btn-sm fim-btn-ghost"
                  disabled={busy === `cworker:${c.chatId}`}
                  onClick={() => run(`cworker:${c.chatId}`, async () => {
                    await callRpc(connection, 'avatar.manage', { action: 'chat_worker', chatId: c.chatId, worker: null });
                    setOpenWorkerId(null);
                    onNotify('ok', '已恢复跟随默认 Worker');
                    await onRefresh();
                  })}
                >
                  恢复默认
                </button>
              )}
            </div>

            <WorkerConfigFields
              size="sm"
              columns={3}
              draft={draft}
              onChange={(k, v) => updateChatWorkerDraft(c.chatId, k, v)}
              catalogs={catalogs}
              fallbackModel={defaultWorkerFallbackModel}
              defaultLabel="跟随默认 Worker"
            />

            <div className="fim-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="fim-btn fim-btn-sm fim-btn-ghost" onClick={() => setOpenWorkerId(null)}>
                取消
              </button>
              <button
                type="button"
                className="fim-btn fim-btn-sm fim-btn-primary"
                disabled={busy === `cworker:${c.chatId}`}
                onClick={() => run(`cworker:${c.chatId}`, async () => {
                  const payload = draftToWorkerPayload(draft);
                  await callRpc(connection, 'avatar.manage', {
                    action: 'chat_worker',
                    chatId: c.chatId,
                    worker: payload,
                  });
                  setOpenWorkerId(null);
                  onNotify('ok', '单会话 Worker 配置已生效');
                  await onRefresh();
                })}
              >
                <Icon name="save" size={12.5} />
                <span>{busy === `cworker:${c.chatId}` ? '保存中…' : '保存配置'}</span>
              </button>
            </div>
          </div>
        )}
      </article>
    );
  };

  return (
    <div className="fim-stack" style={{ gap: 16 }}>
      {/* Top Control Card */}
      <section className="fim-card">
        <div className="fim-card-head">
          <h2 className="fim-card-title">
            <span className="fim-icon-badge" data-tone="ok"><Icon name="radio" size={14.5} /></span>
            <span>分身轮询</span>
            <Tip align="left" text="以个人身份轮询新消息并防抖合批派给专属 DSH 会话；由 Agent 按需调用 feishu_im 显式回复，按 feishu-im-reply 技能选择处理方式和卡片版式" />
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
              className={`fim-btn fim-btn-sm ${showAdvanced ? 'fim-btn-soft' : 'fim-btn-ghost'}`}
              onClick={() => setShowAdvanced((v) => !v)}
            >
              <Icon name="sliders" size={12.5} />
              <span>{showAdvanced ? '收起参数' : '节拍与默认 Worker'}</span>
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
              <Tip text="按最近活跃时间自动发现私聊，从开启时刻起算；本人回复后直接拦住冲突发送，窗口内（默认 2 分钟）新消息暂存等待，若你持续回复则清空顺延，超时未回自动补接" />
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
            <div className="fim-grid-3">
              <div className="fim-field">
                <span className="fim-label">轮询间隔（秒）<Tip text="范围 5–120 秒，默认 30 秒" /></span>
                <input className="fim-input" type="number" min="5" max="120" value={form.pollSec} onChange={(e) => set('pollSec', e.target.value)} />
              </div>
              <div className="fim-field">
                <span className="fim-label">连发防抖（秒）<Tip text="对方连发多条消息时合并为一批派发，默认 5 秒" /></span>
                <input className="fim-input" type="number" min="0" max="60" value={form.debounceSec} onChange={(e) => set('debounceSec', e.target.value)} />
              </div>
              <div className="fim-field">
                <span className="fim-label">最长合批等待（秒）</span>
                <input className="fim-input" type="number" min="10" max="300" value={form.maxWaitSec} onChange={(e) => set('maxWaitSec', e.target.value)} />
              </div>
              <div className="fim-field">
                <span className="fim-label">本人接管静默（秒）<Tip text="本人手动发消息后拦住冲突发送，并在该时长内暂存新消息（默认 120 秒 / 2 分钟）：继续发言会清空暂存并顺延窗口，超过该时长未回则由分身自动补接" /></span>
                <input className="fim-input" type="number" min="0" max="3600" value={form.ownerCooldownSec} onChange={(e) => set('ownerCooldownSec', e.target.value)} />
              </div>
            </div>

            <div className="fim-divider" />

            <span className="fim-section-label">
              <Icon name="sliders" size={12} />
              <span>默认 Worker 配置</span>
              <Tip align="left" text="对齐机器人策略的全部 5 项默认配置；留空则继承机器人策略或 DSH 默认" />
            </span>

            <WorkerConfigFields
              columns={3}
              draft={form}
              onChange={set}
              catalogs={catalogs}
              fallbackModel={app?.model}
              defaultLabel="跟随机器人默认"
            />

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

      {/* Monitored Direct Chats Card (Sorted by Activity) */}
      <section className="fim-card">
        <div className="fim-card-head">
          <h2 className="fim-card-title">
            <span className="fim-icon-badge" data-tone="ok"><Icon name="user" size={14.5} /></span>
            <span>活跃私聊</span>
            <span className="fim-chip fim-chip-sm">{p2pChats.length}</span>
            <Tip align="left" text="按活跃度与最近处理时间倒序排列；开启「监听活跃私聊」后自动跟踪，每个联系人可单独覆盖 Worker 与技能" />
          </h2>
          <StatusChip tone={avatar?.directEnabled ? 'ok' : 'idle'}>
            {avatar?.directEnabled ? '自动跟踪中' : '未开启'}
          </StatusChip>
        </div>

        {p2pChats.length === 0 ? (
          <div className="fim-empty">
            <span className="fim-empty-icon"><Icon name="user" size={16} /></span>
            <span>{avatar?.directEnabled ? '暂无活跃私聊记录，新消息到来后将按活跃度排在最前' : '开启上方「监听活跃私聊」后自动发现并跟踪私聊联系人'}</span>
          </div>
        ) : (
          <div className="fim-chat-grid">
            {p2pChats.map(renderChatCard)}
          </div>
        )}
      </section>

      {/* Monitored Group Chats Card (Sorted by Activity) */}
      <section className="fim-card">
        <div className="fim-card-head">
          <h2 className="fim-card-title">
            <span className="fim-icon-badge"><Icon name="chat" size={14.5} /></span>
            <span>关注群聊</span>
            <span className="fim-chip fim-chip-sm">{groupChats.length}</span>
            <Tip align="left" text="手动添加关注群（最多 20 个），按活跃度与最近处理时间倒序排列；支持逐群配置触发模式、专属技能与 Worker" />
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
                  const added = existingGroupIds.has(g.chatId);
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

        {groupChats.length === 0 ? (
          <div className="fim-empty">
            <span className="fim-empty-icon"><Icon name="chat" size={16} /></span>
            <span>暂无关注群聊，点击右上角「添加关注群」搜索加入</span>
          </div>
        ) : (
          <div className="fim-chat-grid">
            {groupChats.map(renderChatCard)}
          </div>
        )}
      </section>
    </div>
  );
}
