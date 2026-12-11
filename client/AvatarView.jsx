import React from 'react';
import { callRpc } from './rpc.js';
import {
  Icon,
  Select,
  SkinPicker,
  StatusChip,
  Switch,
  Tip,
  WorkerConfigFields,
  countWorkerOverrides,
  draftToWorkerPayload,
  formatActiveTime,
  skinLabel,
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
  const rawAutoMs = avatar?.autoResumeAfterMs;
  return {
    pollSec: Math.round((avatar?.pollIntervalMs ?? 15_000) / 1000),
    debounceSec: Math.round((avatar?.debounceMs ?? 5_000) / 1000),
    maxWaitSec: Math.round((avatar?.maxWaitMs ?? 60_000) / 1000),
    autoResumeMin: rawAutoMs === 0 ? 0 : Math.round((rawAutoMs ?? 600_000) / 60_000),
    ...workerToDraft(avatar?.worker),
  };
}

const GROUP_MODE_OPTIONS = [
  { value: 'mention', label: '仅 @我' },
  { value: 'keyword', label: '关键词' },
  { value: 'all', label: '全部消息' },
];

const parseKeywordsInput = (raw) => String(raw ?? '').split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);

const sameStringList = (a = [], b = []) => a.length === b.length && a.every((v, i) => v === b[i]);

const groupToDraft = (chat) => ({
  mode: chat?.mode || 'mention',
  keywordsText: (chat?.keywords ?? []).join(', '),
  replyToBots: chat?.replyToBots === true,
});

const formatGroupRuleChip = (chat) => {
  const base = GROUP_MODE_OPTIONS.find((o) => o.value === chat?.mode)?.label ?? '仅 @我';
  const count = chat?.mode === 'keyword' && (chat?.keywords?.length ?? 0) > 0 ? ` (${chat.keywords.length})` : '';
  return `${base}${count}${chat?.replyToBots === true ? ' · 含机器人' : ''}`;
};

const isSuspendedChat = (c) => c?.suspended === true;

function sameWorkerOverride(a, b) {
  const keys = ['workspace', 'reasoningEffort', 'permissionPreset', 'agentPreset'];
  for (const k of keys) {
    if ((a?.[k] ?? null) !== (b?.[k] ?? null)) return false;
  }
  const ma = a?.model ?? null;
  const mb = b?.model ?? null;
  if (!ma && !mb) return true;
  if (!ma || !mb) return false;
  return (ma.provider ?? null) === (mb.provider ?? null) && (ma.model ?? null) === (mb.model ?? null);
}

const EMPTY_CATALOGS = Object.freeze({
  workspaces: [],
  models: [],
  defaultModel: null,
  permissionPresets: [],
  agentPresets: [],
});
const EMPTY_CHATS = Object.freeze([]);
const EMPTY_SKINS = Object.freeze([]);

export function AvatarView({ connection, snapshot, openSession, onRefresh, onPatchSnapshot, onNotify }) {
  const avatar = snapshot?.avatar ?? null;
  const skins = Array.isArray(snapshot?.skins) ? snapshot.skins : EMPTY_SKINS;
  const catalogs = snapshot?.catalogs ?? EMPTY_CATALOGS;
  const authorized = avatar?.authorized === true;
  const chats = avatar?.chats ?? EMPTY_CHATS;
  const p2pChats = React.useMemo(() => chats.filter((c) => c.chatType !== 'group'), [chats]);
  const groupChats = React.useMemo(() => chats.filter((c) => c.chatType === 'group'), [chats]);
  const totalPending = chats.reduce((acc, c) => acc + (c.pendingCount || 0), 0);
  const suspendedCount = avatar?.suspendedCount
    ?? chats.reduce((acc, c) => acc + (isSuspendedChat(c) ? 1 : 0), 0);
  const resumableSuspendedCount = chats.reduce(
    (acc, c) => acc + (isSuspendedChat(c) && c.configured !== false ? 1 : 0),
    0,
  );
  const activeCount = chats.reduce((acc, c) => acc + (!c.suspended ? 1 : 0), 0);
  const hasAnySuspended = suspendedCount > 0;

  const [showAdvanced, setShowAdvanced] = React.useState(false);
  const [statusFilter, setStatusFilter] = React.useState('all'); // all | active | suspended
  const [form, setForm] = React.useState(() => toWorkerForm(avatar));
  const [dirty, setDirty] = React.useState(false);

  const [showDirectList, setShowDirectList] = React.useState(false);
  const [showGroupList, setShowGroupList] = React.useState(false);
  const [showAddGroup, setShowAddGroup] = React.useState(false);
  const [groupQuery, setGroupQuery] = React.useState('');
  const [candidates, setCandidates] = React.useState([]);
  const [groupDrafts, setGroupDrafts] = React.useState({});
  const [openWorkerId, setOpenWorkerId] = React.useState(null);
  const [workerDrafts, setWorkerDrafts] = React.useState({});
  const [skinDrafts, setSkinDrafts] = React.useState({});
  const [busyKeys, setBusyKeys] = React.useState(() => new Set());
  const isBusy = (key) => busyKeys.has(key);

  React.useEffect(() => {
    if (statusFilter === 'suspended' && suspendedCount === 0) setStatusFilter('all');
    else if (statusFilter === 'active' && !hasAnySuspended) setStatusFilter('all');
  }, [statusFilter, suspendedCount, hasAnySuspended]);

  const applyStatusFilter = (list, filter) => {
    if (filter === 'suspended') return list.filter(isSuspendedChat);
    if (filter === 'active') return list.filter((c) => !c.suspended);
    return list;
  };
  const visibleP2pChats = applyStatusFilter(p2pChats, statusFilter);
  const visibleGroupChats = applyStatusFilter(groupChats, statusFilter);

  React.useEffect(() => {
    if (!dirty && avatar) setForm(toWorkerForm(avatar));
  }, [avatar, dirty]);

  const set = (k, v) => {
    setForm((prev) => ({ ...prev, [k]: v }));
    setDirty(true);
  };

  const run = async (key, fn) => {
    setBusyKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
    try {
      await fn();
    } catch (err) {
      onNotify('err', err?.message || String(err));
    } finally {
      setBusyKeys((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  const patchAvatarFromRes = async (res) => {
    if (res && Object.hasOwn(res, 'avatar') && onPatchSnapshot) {
      onPatchSnapshot({ avatar: res.avatar });
      return;
    }
    await onRefresh();
  };

  const toggleConfig = (patch, okText) => run('cfg', async () => {
    const res = await callRpc(connection, 'avatar.manage', { action: 'config', ...patch });
    await patchAvatarFromRes(res);
    if (okText) onNotify('ok', okText);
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
      const rawPoll = String(form.pollSec ?? '').trim();
      const pollSec = rawPoll === '' || !Number.isFinite(Number(rawPoll)) ? 15 : Number(rawPoll);
      const rawDebounce = String(form.debounceSec ?? '').trim();
      const debounceSec = rawDebounce === '' || !Number.isFinite(Number(rawDebounce)) ? 5 : Number(rawDebounce);
      const rawMaxWait = String(form.maxWaitSec ?? '').trim();
      const maxWaitSec = rawMaxWait === '' || !Number.isFinite(Number(rawMaxWait)) ? 60 : Number(rawMaxWait);
      const rawAutoStr = String(form.autoResumeMin ?? '').trim();
      const rawAutoMin = rawAutoStr === '' ? NaN : Number(rawAutoStr);
      const autoResumeAfterMs = Number.isFinite(rawAutoMin)
        ? (rawAutoMin <= 0 ? 0 : Math.min(1440, Math.max(1, Math.round(rawAutoMin))) * 60_000)
        : 600_000;
      const res = await callRpc(connection, 'avatar.manage', {
        action: 'config',
        pollIntervalMs: Math.min(120, Math.max(5, pollSec)) * 1000,
        debounceMs: Math.min(60, Math.max(0, debounceSec)) * 1000,
        maxWaitMs: Math.min(300, Math.max(10, maxWaitSec)) * 1000,
        autoResumeAfterMs,
        worker: w,
      });
      await patchAvatarFromRes(res);
      setDirty(false);
      onNotify('ok', '分身节拍与默认 Worker 已保存');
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
    if (chat.chatType === 'group') {
      setGroupDrafts((prev) => ({
        ...prev,
        [chat.chatId]: groupToDraft(chat),
      }));
    }
    setWorkerDrafts((prev) => ({
      ...prev,
      [chat.chatId]: workerToDraft(chat.worker),
    }));
    setSkinDrafts((prev) => ({
      ...prev,
      [chat.chatId]: chat.skin ?? null,
    }));
    setOpenWorkerId(chat.chatId);
  };

  const updateGroupDraft = (chatId, patch) => {
    setGroupDrafts((prev) => ({
      ...prev,
      [chatId]: { ...(prev[chatId] ?? groupToDraft(null)), ...patch },
    }));
  };

  const updateChatWorkerDraft = (chatId, key, val) => {
    setWorkerDrafts((prev) => ({
      ...prev,
      [chatId]: { ...(prev[chatId] ?? workerToDraft(null)), [key]: val },
    }));
  };

  const existingGroupIds = new Set(groupChats.map((c) => c.chatId));
  const defaultWorkerFallbackModel = avatar?.worker?.model ?? null;

  const renderChatCard = (c) => {
    const isGroup = c.chatType === 'group';
    const overrideCount = countWorkerOverrides(c.worker);
    const hasSkinOverride = typeof c.skin === 'string' && c.skin.length > 0;
    const totalOverrideCount = overrideCount + (hasSkinOverride ? 1 : 0);
    const workerSummary = [
      isGroup ? `触发：${formatGroupRuleChip(c)}` : '',
      summarizeWorkerOverrides(c.worker, catalogs).join(' · '),
      hasSkinOverride ? `皮肤：${skinLabel(skins, c.skin)}` : '',
    ].filter(Boolean).join(' · ');
    const expanded = openWorkerId === c.chatId;
    const groupDraft = groupDrafts[c.chatId] ?? groupToDraft(c);
    const draft = workerDrafts[c.chatId] ?? workerToDraft(c.worker);
    const skinDraft = Object.hasOwn(skinDrafts, c.chatId) ? skinDrafts[c.chatId] : (c.skin ?? null);
    const suspended = c.suspended === true;
    const chatConfigured = c.configured !== false;
    const suspendReasonLabel = c.suspendReason === 'manual' ? '手动挂起' : '本人接管';
    const suspendTitle = c.suspendedAt ? `挂起于 ${shortClock(c.suspendedAt)}（${suspendReasonLabel}），已停止监听` : undefined;
    const activeLabel = suspended && c.suspendedAt
      ? `挂起于 ${shortClock(c.suspendedAt)}`
      : (c.lastDispatchAt
        ? `上次处理 ${formatActiveTime(c.lastDispatchAt)}`
        : (c.lastActivityAt
          ? `最近活跃 ${formatActiveTime(c.lastActivityAt)}`
          : (c.lastPollAt ? `已查 ${shortClock(c.lastPollAt)}` : '待轮询')));

    return (
      <article key={c.chatId} className="fim-chat-card" data-expanded={expanded ? 'true' : undefined}>
        <div className="fim-chat-head fim-chat-head-compact">
          <div className="fim-chat-title-row">
            <span className="fim-chat-title" title={`${c.title || '未命名会话'}\n${c.chatId}`}>{c.title || '未命名会话'}</span>
          </div>
          <span className="fim-muted fim-chat-activity">{activeLabel}</span>
          {suspended && (
            <span
              className="fim-chip fim-chip-sm"
              data-tone="warn"
              title={suspendTitle}
            >
              已挂起 · {suspendReasonLabel}
            </span>
          )}
          {!suspended && c.pendingCount > 0 && (
            <span className="fim-chip fim-chip-sm" data-tone="brand">
              待派发 {c.pendingCount}{c.retryCount > 0 ? ` · 重试 ${c.retryCount}` : ''}
            </span>
          )}
          {isGroup && (
            <span
              className="fim-chip fim-chip-sm"
              title={c.mode === 'keyword' && c.keywords?.length ? `关键词：${c.keywords.join(', ')}` : '在「设置」中调整群触发模式与机器人消息开关'}
            >
              {formatGroupRuleChip(c)}
            </span>
          )}
          {hasSkinOverride && (
            <span className="fim-chip fim-chip-sm" title="该会话已覆盖分身默认卡片皮肤">
              {skinLabel(skins, c.skin)}
            </span>
          )}

          <div className="fim-row fim-chat-actions">
            <button
              type="button"
              className={`fim-btn fim-btn-sm ${expanded || totalOverrideCount > 0 ? 'fim-btn-soft' : 'fim-btn-ghost'}`}
              title={workerSummary || undefined}
              onClick={() => toggleChatWorker(c)}
            >
              <Icon name="sliders" size={12} />
              <span>设置</span>
            </button>
            {suspended ? (
              <button
                type="button"
                className="fim-btn fim-btn-sm fim-btn-primary"
                disabled={!chatConfigured || isBusy(`resume:${c.chatId}`)}
                title={!chatConfigured ? '请先开启上方「监听活跃私聊」后再恢复' : undefined}
                onClick={() => run(`resume:${c.chatId}`, async () => {
                  const res = await callRpc(connection, 'avatar.manage', { action: 'resume_chat', chatId: c.chatId });
                  await patchAvatarFromRes(res);
                  onNotify('ok', '已解除挂起，将从当前时刻起恢复分身监听并自动同步近期对话上下文');
                })}
              >
                {isBusy(`resume:${c.chatId}`) ? '恢复中…' : '恢复监听'}
              </button>
            ) : (
              <button
                type="button"
                className="fim-btn fim-btn-sm fim-btn-ghost"
                disabled={!chatConfigured || isBusy(`suspend:${c.chatId}`)}
                title={!chatConfigured ? '请先开启上方「监听活跃私聊」' : '手动挂起该会话，暂停分身监听与自动回复'}
                onClick={() => run(`suspend:${c.chatId}`, async () => {
                  const res = await callRpc(connection, 'avatar.manage', { action: 'suspend_chat', chatId: c.chatId });
                  await patchAvatarFromRes(res);
                  onNotify('ok', '已挂起该会话的分身监听');
                })}
              >
                {isBusy(`suspend:${c.chatId}`) ? '挂起中…' : '挂起'}
              </button>
            )}
            {!suspended && c.pendingCount > 0 && (
              <button
                type="button"
                className="fim-btn fim-btn-sm fim-btn-primary"
                disabled={isBusy(`flush:${c.chatId}`)}
                onClick={() => run(`flush:${c.chatId}`, async () => {
                  const res = await callRpc(connection, 'avatar.manage', { action: 'flush', chatId: c.chatId });
                  await patchAvatarFromRes(res);
                  onNotify('ok', '已立即派发');
                })}
              >
                <Icon name="send" size={12} />
                <span>处理</span>
              </button>
            )}
            {c.sessionId ? (
              typeof openSession === 'function' && (
                <button type="button" className="fim-btn fim-btn-sm" onClick={() => openSession(c.sessionId)}>
                  <Icon name="external" size={12} />
                  <span>打开</span>
                </button>
              )
            ) : (
              <button
                type="button"
                className="fim-btn fim-btn-sm"
                disabled={!chatConfigured || isBusy(`create:${c.chatId}`)}
                title={!chatConfigured ? '请先开启上方「监听活跃私聊」后再创建会话' : '为该会话预先创建专属分身 DSH 会话'}
                onClick={() => run(`create:${c.chatId}`, async () => {
                  const res = await callRpc(connection, 'avatar.manage', { action: 'create_session', chatId: c.chatId });
                  await patchAvatarFromRes(res);
                  onNotify('ok', res?.created === false ? '分身会话已存在' : '已创建并持久化分身会话');
                })}
              >
                <Icon name="plus" size={12} />
                <span>{isBusy(`create:${c.chatId}`) ? '创建中…' : '创建会话'}</span>
              </button>
            )}
            {isGroup && (
              <button
                type="button"
                className="fim-btn fim-btn-sm fim-btn-danger"
                disabled={isBusy(`rm:${c.chatId}`)}
                onClick={() => run(`rm:${c.chatId}`, async () => {
                  const res = await callRpc(connection, 'avatar.manage', { action: 'remove_group', chatId: c.chatId });
                  await patchAvatarFromRes(res);
                  onNotify('ok', '已移除监听');
                })}
              >
                移除
              </button>
            )}
          </div>
        </div>

        {c.lastError && <div className="fim-chat-error">{c.lastError}</div>}

        {expanded && (
          <div className="fim-chat-worker-box">
            {isGroup && (
              <>
                <div className="fim-stack" style={{ gap: 8 }}>
                  <span className="fim-section-label">
                    <span>群触发规则</span>
                  </span>
                  <div className="fim-row" style={{ gap: 10 }}>
                    <Select
                      size="sm"
                      style={{ width: 120 }}
                      value={groupDraft.mode}
                      options={GROUP_MODE_OPTIONS}
                      searchable={false}
                      disabled={isBusy(`cworker:${c.chatId}`)}
                      ariaLabel="触发模式"
                      onChange={(val) => updateGroupDraft(c.chatId, { mode: val })}
                    />
                    {groupDraft.mode === 'keyword' && (
                      <input
                        className="fim-input fim-input-sm"
                        style={{ flex: 1, minWidth: 180, maxWidth: 340 }}
                        placeholder="触发关键词，逗号分隔"
                        value={groupDraft.keywordsText}
                        disabled={isBusy(`cworker:${c.chatId}`)}
                        onChange={(e) => updateGroupDraft(c.chatId, { keywordsText: e.target.value })}
                      />
                    )}
                    <Switch
                      size="sm"
                      checked={groupDraft.replyToBots}
                      disabled={isBusy(`cworker:${c.chatId}`)}
                      label={<span style={{ fontSize: 12 }}>含机器人</span>}
                      onChange={(checked) => updateGroupDraft(c.chatId, { replyToBots: checked })}
                    />
                  </div>
                </div>
                <div className="fim-divider" />
              </>
            )}
            <div className="fim-between">
              <span className="fim-section-label">
                <Icon name="sliders" size={12} />
                <span>单会话 Worker 覆盖</span>
                <Tip align="left" text="留空项自动继承上方分身「默认 Worker」或 DSH 默认；模型/思考强度/权限档位会立即同步到当前分身会话（若清除覆盖后默认 Worker 也未设置对应项，已创建的会话不会自动回退到 DSH 全局默认）" />
              </span>
              {totalOverrideCount > 0 && (
                <button
                  type="button"
                  className="fim-btn fim-btn-sm fim-btn-ghost"
                  disabled={isBusy(`cworker:${c.chatId}`)}
                  onClick={() => run(`cworker:${c.chatId}`, async () => {
                    let lastRes = null;
                    try {
                      if (overrideCount > 0) {
                        lastRes = await callRpc(connection, 'avatar.manage', { action: 'chat_worker', chatId: c.chatId, worker: null });
                      }
                      if (hasSkinOverride) {
                        lastRes = await callRpc(connection, 'avatar.manage', { action: 'chat_skin', chatId: c.chatId, skin: null });
                      }
                      setOpenWorkerId(null);
                      onNotify('ok', '已恢复跟随分身默认配置');
                    } finally {
                      if (lastRes) await patchAvatarFromRes(lastRes);
                    }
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

            {skins.length > 0 && (
              <>
                <div className="fim-divider" />
                <div className="fim-field">
                  <span className="fim-section-label">
                    <span>单会话卡片皮肤</span>
                    <Tip align="left" text="选择「跟随分身默认」继承上方分身默认皮肤；显式选择「默认无皮肤」可仅对该会话关闭皮肤" />
                  </span>
                  <SkinPicker
                    compact
                    allowInherit
                    inheritLabel="跟随分身默认"
                    inheritDescription={`当前默认：${skinLabel(skins, avatar?.skin)}`}
                    skins={skins}
                    value={skinDraft}
                    onChange={(val) => setSkinDrafts((prev) => ({ ...prev, [c.chatId]: val }))}
                    disabled={isBusy(`cworker:${c.chatId}`)}
                    ariaLabel="单会话卡片皮肤"
                  />
                </div>
              </>
            )}

            <div className="fim-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="fim-btn fim-btn-sm fim-btn-ghost" onClick={() => setOpenWorkerId(null)}>
                取消
              </button>
              <button
                type="button"
                className="fim-btn fim-btn-sm fim-btn-primary"
                disabled={isBusy(`cworker:${c.chatId}`)}
                onClick={() => run(`cworker:${c.chatId}`, async () => {
                  const nextKeywords = isGroup ? parseKeywordsInput(groupDraft.keywordsText) : [];
                  const modeChanged = isGroup && groupDraft.mode !== (c.mode || 'mention');
                  const kwChanged = isGroup && groupDraft.mode === 'keyword' && !sameStringList(nextKeywords, c.keywords ?? []);
                  const botsChanged = isGroup && groupDraft.replyToBots !== (c.replyToBots === true);
                  const groupChanged = modeChanged || kwChanged || botsChanged;
                  const nextWorker = draftToWorkerPayload(draft);
                  const prevWorker = draftToWorkerPayload(workerToDraft(c.worker));
                  const workerChanged = !sameWorkerOverride(nextWorker, prevWorker);
                  const skinChanged = skinDraft !== (c.skin ?? null);
                  if (!groupChanged && !workerChanged && !skinChanged) {
                    setOpenWorkerId(null);
                    return;
                  }
                  let lastRes = null;
                  try {
                    if (groupChanged) {
                      lastRes = await callRpc(connection, 'avatar.manage', {
                        action: 'update_group',
                        chatId: c.chatId,
                        ...(modeChanged ? { mode: groupDraft.mode } : {}),
                        ...(kwChanged ? { keywords: nextKeywords } : {}),
                        ...(botsChanged ? { replyToBots: groupDraft.replyToBots } : {}),
                      });
                    }
                    if (workerChanged) {
                      lastRes = await callRpc(connection, 'avatar.manage', {
                        action: 'chat_worker',
                        chatId: c.chatId,
                        worker: nextWorker,
                      });
                    }
                    if (skinChanged) {
                      lastRes = await callRpc(connection, 'avatar.manage', {
                        action: 'chat_skin',
                        chatId: c.chatId,
                        skin: skinDraft,
                      });
                    }
                    setOpenWorkerId(null);
                    onNotify('ok', '单会话配置已生效');
                  } finally {
                    if (lastRes) await patchAvatarFromRes(lastRes);
                  }
                })}
              >
                <Icon name="save" size={12.5} />
                <span>{isBusy(`cworker:${c.chatId}`) ? '保存中…' : '保存配置'}</span>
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
              disabled={!authorized || !avatar?.enabled || isBusy('poll')}
              onClick={() => run('poll', async () => {
                const res = await callRpc(connection, 'avatar.manage', { action: 'poll' });
                await patchAvatarFromRes(res);
                const n = res?.result?.queuedMessages ?? 0;
                onNotify('ok', `已轮询 ${res?.result?.polledChats ?? 0} 个会话${n ? `，新入队 ${n} 条` : ''}`);
              })}
            >
              <Icon name="refresh" size={12.5} className={isBusy('poll') ? 'fim-spin' : ''} />
              <span>{isBusy('poll') ? '轮询中…' : '立即轮询'}</span>
            </button>
            {resumableSuspendedCount > 0 && (
              <button
                type="button"
                className="fim-btn fim-btn-sm fim-btn-soft"
                disabled={isBusy('resume-all')}
                title="解除全部已挂起的受管会话，从当前时刻起恢复监听并自动同步近期上下文"
                onClick={() => run('resume-all', async () => {
                  const res = await callRpc(connection, 'avatar.manage', { action: 'resume_all' });
                  await patchAvatarFromRes(res);
                  onNotify('ok', `已恢复 ${res?.resumedCount ?? resumableSuspendedCount} 个挂起会话的监听`);
                })}
              >
                <span>{isBusy('resume-all') ? '恢复中…' : `全部恢复 (${resumableSuspendedCount})`}</span>
              </button>
            )}
            {totalPending > 0 && (
              <button
                type="button"
                className="fim-btn fim-btn-sm fim-btn-primary"
                disabled={isBusy('flush-all')}
                onClick={() => run('flush-all', async () => {
                  const res = await callRpc(connection, 'avatar.manage', { action: 'flush' });
                  await patchAvatarFromRes(res);
                  onNotify('ok', '已派发全部待处理批次');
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
              disabled={!authorized || isBusy('cfg')}
              onChange={(checked) => toggleConfig({ enabled: checked }, checked ? '已开启分身轮询' : '已暂停分身轮询')}
            />
          </div>

          <div className="fim-switch-card" data-active={avatar?.directEnabled === true ? 'true' : undefined}>
            <span className="fim-row" style={{ gap: 5, fontWeight: 560 }}>
              <span>监听活跃私聊</span>
              <Tip text="按最近活跃时间自动发现私聊，从开启时刻起算；本人在飞书客户端亲发消息后立即挂起该会话并停止监听，默认静默 10 分钟后自动恢复（可在下方设为 0 关闭自动恢复或随时手动解除）" />
            </span>
            <Switch
              checked={avatar?.directEnabled === true}
              disabled={!authorized || isBusy('cfg')}
              onChange={(checked) => toggleConfig({ directEnabled: checked }, checked ? '已开启活跃私聊监听（从当前时刻起）' : '已关闭私聊监听')}
            />
          </div>

          <div className="fim-switch-card">
            <span style={{ fontWeight: 560 }}>跳过免打扰</span>
            <Switch
              checked={avatar?.excludeMuted !== false}
              disabled={!authorized || isBusy('cfg')}
              onChange={(checked) => toggleConfig({ excludeMuted: checked })}
            />
          </div>
        </div>

        {skins.length > 0 && (
          <div className="fim-stack" style={{ gap: 8 }}>
            <div className="fim-divider" />
            <div className="fim-between">
              <span className="fim-section-label">
                <span>默认卡片皮肤</span>
                <Tip
                  align="left"
                  text="仅作用于分身会话的 Card 2.0 回复与转交卡「按建议回复」（与非分身业务会话配置独立、互不回退）；可在下方单会话「设置」中单独覆盖或关闭"
                />
              </span>
              <span className="fim-chip fim-chip-sm" data-tone={avatar?.skin && avatar.skin !== 'none' ? 'brand' : undefined}>
                {skinLabel(skins, avatar?.skin)}
              </span>
            </div>
            <SkinPicker
              compact
              skins={skins}
              value={avatar?.skin ?? 'none'}
              disabled={isBusy('cfg')}
              onChange={(nextSkin) => toggleConfig(
                { skin: nextSkin || 'none' },
                `分身默认皮肤已切换为「${skinLabel(skins, nextSkin)}」`,
              )}
              ariaLabel="分身默认卡片皮肤"
            />
          </div>
        )}

        {showAdvanced && (
          <form className="fim-drawer" onSubmit={saveAdvanced}>
            <div className="fim-grid-2">
              <div className="fim-field">
                <span className="fim-label">静默轮询上限（秒）<Tip text="持续有消息自动按 5 秒轮询，静默 1 分钟降至 10 秒，静默 3 分钟后按此上限轮询（默认 15 秒，范围 5–120 秒）" /></span>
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
                <span className="fim-label">挂起自动恢复（分钟）<Tip text="本人接管或手动挂起后，对话静默超过该时长自动恢复分身监听（对话仍活跃时顺延）；填 0 关闭，默认 10 分钟" /></span>
                <input className="fim-input" type="number" min="0" max="1440" value={form.autoResumeMin} onChange={(e) => set('autoResumeMin', e.target.value)} />
              </div>
            </div>

            <div className="fim-divider" />

            <span className="fim-section-label">
              <Icon name="sliders" size={12} />
              <span>默认 Worker 配置</span>
              <Tip align="left" text="分身独立的 5 项默认 Worker 配置，与「遥控通道」完全解耦、互不继承；留空则跟随 DSH 默认" />
            </span>

            <WorkerConfigFields
              columns={3}
              draft={form}
              onChange={set}
              catalogs={catalogs}
              defaultLabel="跟随 DSH 默认"
            />

            {dirty && (
              <div className="fim-savebar">
                <span style={{ fontWeight: 580, color: 'var(--fim-brand)' }}>参数未保存</span>
                <div className="fim-row">
                  <button type="button" className="fim-btn fim-btn-sm fim-btn-ghost" onClick={() => { setForm(toWorkerForm(avatar)); setDirty(false); }}>放弃</button>
                  <button type="submit" className="fim-btn fim-btn-sm fim-btn-primary" disabled={isBusy('save-adv')}>
                    <Icon name="save" size={13} />
                    <span>保存参数</span>
                  </button>
                </div>
              </div>
            )}
          </form>
        )}
        {hasAnySuspended && (
          <div className="fim-row" style={{ gap: 6, marginTop: 10 }}>
            <span className="fim-muted" style={{ fontSize: 12 }}>状态筛选：</span>
            {[
              { id: 'all', label: `全部 (${chats.length})` },
              { id: 'active', label: `监听中 (${activeCount})` },
              ...(suspendedCount > 0 ? [{ id: 'suspended', label: `已挂起 (${suspendedCount})` }] : []),
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`fim-btn fim-btn-sm ${statusFilter === tab.id ? 'fim-btn-soft' : 'fim-btn-ghost'}`}
                onClick={() => {
                  setStatusFilter(tab.id);
                  if (tab.id !== 'all') {
                    const hasDirectMatch = applyStatusFilter(p2pChats, tab.id).length > 0;
                    const hasGroupMatch = applyStatusFilter(groupChats, tab.id).length > 0;
                    if (hasDirectMatch) setShowDirectList(true);
                    if (hasGroupMatch) setShowGroupList(true);
                    if (!hasDirectMatch && !hasGroupMatch) {
                      setShowDirectList(true);
                      setShowGroupList(true);
                    }
                  }
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Monitored Direct Chats Card (Sorted by Activity, collapsed by default) */}
      <section className="fim-card" style={!showDirectList ? { padding: '14px 20px' } : undefined}>
        <div className="fim-card-head">
          <h2 className="fim-card-title">
            <button
              type="button"
              aria-expanded={showDirectList}
              onClick={() => setShowDirectList((v) => !v)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 9,
                padding: 0,
                border: 0,
                background: 'transparent',
                color: 'inherit',
                font: 'inherit',
                letterSpacing: 'inherit',
                cursor: 'pointer',
              }}
            >
              <span className="fim-icon-badge" data-tone="ok"><Icon name="user" size={14.5} /></span>
              <span>活跃私聊</span>
              <span className="fim-chip fim-chip-sm">{p2pChats.length}</span>
            </button>
            <Tip align="left" text="按活跃度与最近处理时间倒序排列；开启「监听活跃私聊」后自动跟踪，每个联系人可单独覆盖 Worker 配置" />
          </h2>
          <button
            type="button"
            tabIndex={-1}
            aria-label={showDirectList ? '收起活跃私聊' : '展开活跃私聊'}
            onClick={() => setShowDirectList((v) => !v)}
            style={{
              flex: '1 1 8px',
              alignSelf: 'stretch',
              minHeight: 28,
              padding: 0,
              border: 0,
              background: 'transparent',
              cursor: 'pointer',
            }}
          />
          <div className="fim-row" style={{ gap: 8, flexShrink: 0 }}>
            <StatusChip tone={avatar?.directEnabled ? 'ok' : 'idle'}>
              {avatar?.directEnabled ? '自动跟踪中' : '未开启'}
            </StatusChip>
            <button
              type="button"
              tabIndex={-1}
              className="fim-btn fim-btn-sm fim-btn-ghost fim-btn-icon"
              aria-label={showDirectList ? '收起活跃私聊' : '展开活跃私聊'}
              onClick={() => setShowDirectList((v) => !v)}
            >
              <Icon
                name="chevronDown"
                size={14}
                style={{
                  transition: 'transform 160ms ease',
                  transform: showDirectList ? 'rotate(180deg)' : 'rotate(0deg)',
                }}
              />
            </button>
          </div>
        </div>

        {showDirectList && (
          visibleP2pChats.length === 0 ? (
            <div className="fim-empty">
              <span className="fim-empty-icon"><Icon name="user" size={16} /></span>
              <span>
                {p2pChats.length > 0
                  ? '当前筛选条件下暂无私聊会话'
                  : (avatar?.directEnabled ? '暂无活跃私聊记录，新消息到来后将按活跃度排在最前' : '开启上方「监听活跃私聊」后自动发现并跟踪私聊联系人')}
              </span>
            </div>
          ) : (
            <div className="fim-chat-grid">
              {visibleP2pChats.map(renderChatCard)}
            </div>
          )
        )}
      </section>

      {/* Monitored Group Chats Card (Sorted by Activity, collapsed by default) */}
      <section className="fim-card" style={!showGroupList ? { padding: '14px 20px' } : undefined}>
        <div className="fim-card-head">
          <h2 className="fim-card-title">
            <button
              type="button"
              aria-expanded={showGroupList}
              onClick={() => setShowGroupList((v) => !v)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 9,
                padding: 0,
                border: 0,
                background: 'transparent',
                color: 'inherit',
                font: 'inherit',
                letterSpacing: 'inherit',
                cursor: 'pointer',
              }}
            >
              <span className="fim-icon-badge"><Icon name="chat" size={14.5} /></span>
              <span>关注群聊</span>
              <span className="fim-chip fim-chip-sm">{groupChats.length}</span>
            </button>
            <Tip align="left" text="手动添加关注群（最多 20 个），按活跃度与最近处理时间倒序排列；支持逐群配置触发模式与 Worker 覆盖" />
          </h2>
          <button
            type="button"
            tabIndex={-1}
            aria-label={showGroupList ? '收起关注群聊' : '展开关注群聊'}
            onClick={() => setShowGroupList((v) => !v)}
            style={{
              flex: '1 1 8px',
              alignSelf: 'stretch',
              minHeight: 28,
              padding: 0,
              border: 0,
              background: 'transparent',
              cursor: 'pointer',
            }}
          />
          <div className="fim-row" style={{ gap: 8, flexShrink: 0 }}>
            <button
              type="button"
              className="fim-btn fim-btn-sm fim-btn-primary"
              disabled={!authorized}
              onClick={() => {
                const next = showGroupList ? !showAddGroup : true;
                if (!showGroupList) setShowGroupList(true);
                setShowAddGroup(next);
                if (next && candidates.length === 0) searchGroups();
              }}
            >
              <Icon name={showGroupList && showAddGroup ? 'x' : 'plus'} size={13} />
              <span>{showGroupList && showAddGroup ? '收起' : '添加关注群'}</span>
            </button>
            <button
              type="button"
              tabIndex={-1}
              className="fim-btn fim-btn-sm fim-btn-ghost fim-btn-icon"
              aria-label={showGroupList ? '收起关注群聊' : '展开关注群聊'}
              onClick={() => setShowGroupList((v) => !v)}
            >
              <Icon
                name="chevronDown"
                size={14}
                style={{
                  transition: 'transform 160ms ease',
                  transform: showGroupList ? 'rotate(180deg)' : 'rotate(0deg)',
                }}
              />
            </button>
          </div>
        </div>

        {showGroupList && (
          <>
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
              <button type="submit" className="fim-btn" disabled={isBusy('discover')}>
                {isBusy('discover') ? '搜索中…' : '搜索'}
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
                        disabled={added || isBusy(`add:${g.chatId}`)}
                        onClick={() => run(`add:${g.chatId}`, async () => {
                          const res = await callRpc(connection, 'avatar.manage', {
                            action: 'add_group',
                            chatId: g.chatId,
                            title: g.title,
                            mode: 'mention',
                          });
                          await patchAvatarFromRes(res);
                          onNotify('ok', `已加入监听：${g.title || g.chatId}`);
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

        {visibleGroupChats.length === 0 ? (
          <div className="fim-empty">
            <span className="fim-empty-icon"><Icon name="chat" size={16} /></span>
            <span>
              {groupChats.length > 0
                ? '当前筛选条件下暂无关注群聊'
                : '暂无关注群聊，点击右上角「添加关注群」搜索加入'}
            </span>
          </div>
        ) : (
            <div className="fim-chat-grid">
              {visibleGroupChats.map(renderChatCard)}
            </div>
          )}
          </>
        )}
      </section>
    </div>
  );
}
