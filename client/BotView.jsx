import React from 'react';
import { callRpc } from './rpc.js';
import {
  CopyButton,
  Icon,
  Segmented,
  Select,
  StatusChip,
  Switch,
  Tip,
  WorkerConfigFields,
  botStateLabel,
  countWorkerOverrides,
  draftToWorkerPayload,
  formatActiveTime,
  summarizeWorkerOverrides,
  workerToDraft,
} from './ui.jsx';

const CONTROL_PRESET_ID = 'feishu-control';
const CUSTOM_WORKSPACE_SENTINEL = '__custom__';

const BUSY_OPTIONS = [
  { value: 'queue', label: '排队等待' },
  { value: 'steer', label: '实时引导' },
];

const DEFAULT_EFFORT_OPTIONS = [
  { value: 'off', label: '关闭 (off)' },
  { value: 'low', label: '低 (low)' },
  { value: 'medium', label: '中 (medium)' },
  { value: 'high', label: '高 (high)' },
  { value: 'max', label: '最高 (max)' },
];

function modelToKey(model) {
  return model?.provider && model?.model ? `${model.provider}::${model.model}` : '';
}

function keyToModel(modelKey, reasoningEffort = '') {
  const key = String(modelKey ?? '').trim();
  if (!key) return null;
  const [provider, ...rest] = key.split('::');
  const model = rest.join('::');
  if (!provider || !model) return null;
  const effort = String(reasoningEffort ?? '').trim();
  return effort ? { provider, model, reasoningEffort: effort } : { provider, model };
}

function normalizeDir(p) {
  const s = String(p ?? '').trim();
  if (!s) return '';
  return s.length > 1 ? s.replace(/\/+$/, '') : s;
}

function shortenPath(p) {
  const s = String(p ?? '').trim();
  if (!s) return '';
  return s.replace(/^\/Users\/[^/]+/, '~').replace(/^\/home\/[^/]+/, '~');
}

function folderName(cwd) {
  if (typeof cwd !== 'string' || !cwd.trim()) return '';
  return cwd.trim().split('/').filter(Boolean).pop() || cwd.trim();
}

function toConfigForm(bridge, app) {
  return {
    ...workerToDraft({
      workspace: bridge?.workspace,
      model: bridge?.model,
      reasoningEffort: bridge?.reasoningEffort,
      permissionPreset: bridge?.permissionPreset,
      agentPreset: bridge?.agentPreset,
    }),
    busyMode: bridge?.busyMode ?? 'queue',
    reactionEnabled: bridge?.reactionEnabled !== false,
    reactionEmoji: bridge?.reactionEmoji ?? 'Typing',
    adminOpenId: app?.adminOpenId ?? '',
    controlWorkspace: bridge?.controlWorkspace ?? '',
    controlTitle: bridge?.controlTitle ?? '',
    controlModelKey: modelToKey(bridge?.controlModel),
    controlReasoningEffort: bridge?.controlReasoningEffort ?? bridge?.controlModel?.reasoningEffort ?? '',
  };
}

function toneOf(state) {
  if (state === 'connected') return 'ok';
  if (state === 'connecting' || state === 'reconnecting') return 'warn';
  if (state === 'error') return 'err';
  return 'idle';
}

function buildWorkspaceList(workspaces = []) {
  const seen = new Set();
  const out = [];
  for (const w of workspaces ?? []) {
    const path = typeof (w?.path ?? w?.rootPath) === 'string' ? (w.path ?? w.rootPath).trim() : '';
    if (!path || seen.has(path)) continue;
    seen.add(path);
    const title = typeof (w?.title ?? w?.name) === 'string' && (w.title ?? w.name).trim()
      ? (w.title ?? w.name).trim()
      : folderName(path) || path;
    const short = shortenPath(path);
    out.push({ value: path, label: title, meta: short !== title ? short : undefined });
  }
  return out;
}

function buildControlReasoningOptions({ modelKey, catalogs = {}, defaultLabel = '跟随 DSH 默认' }) {
  const models = catalogs.models ?? [];
  let targetModel = null;
  if (modelKey) {
    const [provider, ...rest] = modelKey.split('::');
    const id = rest.join('::');
    targetModel = models.find((m) => m.provider === provider && (m.model ?? m.id) === id) ?? null;
  } else if (catalogs.defaultModel?.provider && catalogs.defaultModel?.model) {
    targetModel = models.find((m) => m.provider === catalogs.defaultModel.provider && (m.model ?? m.id) === catalogs.defaultModel.model) ?? null;
  }
  const rawEfforts = targetModel?.reasoning?.efforts;
  const efforts = Array.isArray(rawEfforts) && rawEfforts.length > 0
    ? rawEfforts.map((e) => ({
      value: typeof e === 'string' ? e : (e.id ?? e.value ?? ''),
      label: typeof e === 'string' ? e : (e.label || e.name || e.id || e.value || ''),
    })).filter((e) => e.value)
    : DEFAULT_EFFORT_OPTIONS;
  return [{ value: '', label: defaultLabel }, ...efforts];
}

export function BotView({ connection, snapshot, openSession, onRefresh, onNotify }) {
  const app = snapshot?.app ?? null;
  const bot = snapshot?.bot ?? { state: 'unconfigured' };
  const bridge = snapshot?.bridge ?? { enabled: true, busyMode: 'queue', reactionEnabled: true, reactionEmoji: 'Typing' };
  const admin = snapshot?.admin ?? { adminOpenId: '', resolvedAdminOpenId: '', source: 'none' };
  const catalogs = snapshot?.catalogs ?? {
    sessions: [],
    workspaces: [],
    models: [],
    defaultModel: null,
    permissionPresets: [],
    agentPresets: [],
  };

  const bridgeEnabled = bridge?.enabled !== false;
  const isUserAuthAdmin = admin.source === 'user_auth';
  const sessions = Array.isArray(catalogs.sessions) ? catalogs.sessions : [];
  const controlSessionId = bridge?.controlSessionId ?? null;
  const activeSessionId = bridge?.activeSessionId ?? null;
  const activeIsControl = bridge?.activeIsControl === true
    || Boolean(activeSessionId && controlSessionId && activeSessionId === controlSessionId);

  const workerCatalogs = React.useMemo(() => ({
    ...catalogs,
    agentPresets: (catalogs.agentPresets ?? []).filter((p) => {
      const id = String(p?.id ?? p?.value ?? p?.name ?? '').trim();
      return id && id !== CONTROL_PRESET_ID;
    }),
  }), [catalogs]);

  const baseWorkspaces = React.useMemo(
    () => buildWorkspaceList(catalogs.workspaces),
    [catalogs.workspaces],
  );
  const knownWorkspacePaths = React.useMemo(
    () => new Set(baseWorkspaces.map((w) => w.value)),
    [baseWorkspaces],
  );
  const createWorkspaceOptions = React.useMemo(
    () => [{ value: '', label: '跟随业务会话模板' }, ...baseWorkspaces],
    [baseWorkspaces],
  );
  const controlWorkspaceOptions = React.useMemo(
    () => [
      { value: '', label: '跟随 DSH 默认' },
      ...baseWorkspaces,
      { value: CUSTOM_WORKSPACE_SENTINEL, label: '自定义目录路径…' },
    ],
    [baseWorkspaces],
  );
  const controlModelOptions = React.useMemo(() => [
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

  const [form, setForm] = React.useState(() => toConfigForm(bridge, app));
  const [dirty, setDirty] = React.useState(false);
  const [customWsMode, setCustomWsMode] = React.useState(() => {
    const cur = String(bridge?.controlWorkspace ?? '').trim();
    return Boolean(cur && !knownWorkspacePaths.has(cur));
  });
  const [showFallbackAdmin, setShowFallbackAdmin] = React.useState(false);
  const [showBizTemplate, setShowBizTemplate] = React.useState(false);
  const [confirmRebuild, setConfirmRebuild] = React.useState(false);
  const [showSessions, setShowSessions] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [showCreate, setShowCreate] = React.useState(false);
  const [newTitle, setNewTitle] = React.useState('');
  const [newWorkspace, setNewWorkspace] = React.useState('');
  const [newPrompt, setNewPrompt] = React.useState('');
  const [newFocus, setNewFocus] = React.useState(true);
  const [confirmArchiveId, setConfirmArchiveId] = React.useState(null);
  const [busy, setBusy] = React.useState('');

  React.useEffect(() => {
    if (dirty) return;
    setForm(toConfigForm(bridge, app));
    const cur = String(bridge?.controlWorkspace ?? '').trim();
    setCustomWsMode(Boolean(cur && !knownWorkspacePaths.has(cur)));
  }, [bridge, app, dirty, knownWorkspacePaths]);

  const set = (k, v) => {
    setForm((prev) => ({ ...prev, [k]: v }));
    setDirty(true);
  };

  const resetForm = () => {
    setForm(toConfigForm(bridge, app));
    const cur = String(bridge?.controlWorkspace ?? '').trim();
    setCustomWsMode(Boolean(cur && !knownWorkspacePaths.has(cur)));
    setDirty(false);
  };

  const run = async (key, fn) => {
    setBusy(key);
    try { await fn(); } catch (err) { onNotify('err', err?.message || String(err)); } finally { setBusy(''); }
  };

  const controlSession = React.useMemo(
    () => (controlSessionId ? sessions.find((s) => s.sessionId === controlSessionId) ?? null : null),
    [controlSessionId, sessions],
  );
  const activeSession = React.useMemo(
    () => (activeSessionId ? sessions.find((s) => s.sessionId === activeSessionId) ?? null : null),
    [activeSessionId, sessions],
  );

  const filteredSessions = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) => (
      String(s.title ?? '').toLowerCase().includes(q)
      || String(s.sessionId ?? '').toLowerCase().includes(q)
      || String(s.cwd ?? '').toLowerCase().includes(q)
    ));
  }, [query, sessions]);

  const controlDisplayTitle = controlSession?.title || bridge?.controlTitle || '飞书总控';
  const controlDisplayCwd = shortenPath(controlSession?.cwd);

  const activeTitle = activeSession?.title
    || bridge?.activeSessionTitle
    || (activeIsControl ? controlDisplayTitle : activeSessionId)
    || '';

  const activeTypeLabel = activeIsControl
    ? '总控'
    : (activeSession?.isAvatar ? '分身' : '业务会话');

  const activeTypeTone = activeIsControl
    ? 'ok'
    : (activeSession?.isAvatar
      ? (activeSession.avatarSuspended && activeSession.avatarSuspendReason !== 'owner_initiated' ? 'warn' : 'ok')
      : undefined);

  const adminChip = isUserAuthAdmin
    ? { tone: 'ok', text: '来自个人授权' }
    : (admin.source === 'manual' ? { tone: 'brand', text: '手动回退' } : { tone: 'warn', text: '未设置' });

  const trimmedControlWs = form.controlWorkspace.trim();
  const showCustomWsInput = customWsMode || Boolean(trimmedControlWs && !knownWorkspacePaths.has(trimmedControlWs));
  const controlWsSelectVal = showCustomWsInput ? CUSTOM_WORKSPACE_SENTINEL : trimmedControlWs;

  const controlEffortOptions = React.useMemo(
    () => buildControlReasoningOptions({
      modelKey: form.controlModelKey,
      catalogs,
      defaultLabel: '跟随 DSH 默认',
    }),
    [form.controlModelKey, catalogs],
  );

  // Strictly compare draft `controlWorkspace` vs live control session `cwd` — NEVER falls back to `form.workspace`!
  const prevControlWs = normalizeDir(bridge?.controlWorkspace);
  const draftControlWs = normalizeDir(trimmedControlWs);
  const currentControlCwd = normalizeDir(controlSession?.cwd);
  const controlWorkspaceCleared = Boolean(controlSessionId && currentControlCwd && !draftControlWs && prevControlWs);
  const controlWorkspaceMismatch = Boolean(controlSessionId && currentControlCwd && draftControlWs && draftControlWs !== currentControlCwd);
  const controlWorkspaceChanged = controlWorkspaceMismatch || controlWorkspaceCleared;

  const draftBizWorker = React.useMemo(() => draftToWorkerPayload(form), [form]);
  const bizOverrideCount = React.useMemo(() => countWorkerOverrides(draftBizWorker), [draftBizWorker]);
  const bizOverrideSummary = React.useMemo(
    () => summarizeWorkerOverrides(draftBizWorker, workerCatalogs).join(' · '),
    [draftBizWorker, workerCatalogs],
  );

  const submitConfig = ({ rebuildControl = false } = {}) => {
    run(rebuildControl ? 'save-rebuild' : 'save', async () => {
      const w = draftToWorkerPayload(form);
      const cw = form.controlWorkspace.trim();
      const ct = form.controlTitle.trim();
      const ce = form.controlReasoningEffort.trim();
      const cm = keyToModel(form.controlModelKey, ce);

      await callRpc(connection, 'bridge.manage', {
        action: 'config',
        workspace: w?.workspace ?? null,
        model: w?.model ?? null,
        clearModel: !w?.model,
        reasoningEffort: w?.reasoningEffort ?? null,
        agentPreset: w?.agentPreset ?? null,
        permissionPreset: w?.permissionPreset ?? null,
        busyMode: form.busyMode,
        reactionEnabled: form.reactionEnabled,
        reactionEmoji: form.reactionEmoji.trim() || 'Typing',
        ...(app ? { adminOpenId: form.adminOpenId.trim() } : {}),
        controlWorkspace: cw || null,
        clearControlWorkspace: !cw,
        controlTitle: ct || null,
        clearControlTitle: !ct,
        controlModel: cm,
        clearControlModel: !cm,
        controlReasoningEffort: ce || null,
        clearControlReasoningEffort: !ce,
        ...(rebuildControl ? { rebuildControl: true } : {}),
      });
      setDirty(false);
      onNotify('ok', rebuildControl ? '配置已保存并重建飞书总控会话' : '遥控通道与总控配置已保存');
      await onRefresh();
    });
  };

  const hasSavedOrDraftFallback = Boolean(form.adminOpenId.trim() || app?.adminOpenId);

  return (
    <div className="fim-stack" style={{ gap: 16 }}>
      {/* Card 1: Remote Bridge & Control Center (3 independent config sections + single unified save bar) */}
      <section className="fim-card">
        <div className="fim-card-head">
          <h2 className="fim-card-title">
            <span className="fim-icon-badge"><Icon name="bot" size={14.5} /></span>
            <span>遥控通道与总控中心</span>
            <Tip align="left" text="单管理员飞书私聊遥控入口：默认直连独占的 feishu-control 单例总控会话；切入任意业务会话后直接使用其原生上下文，不额外注入技能或提示词" />
          </h2>
          <div className="fim-row">
            <StatusChip
              tone={!bridgeEnabled && app ? 'idle' : toneOf(bot.state)}
              pulse={Boolean(app && bridgeEnabled && bot.state === 'connected')}
              tip={!bridgeEnabled && app
                ? '遥控通道总开关已关闭'
                : `进行中 ${bot.activeTurns ?? 0} 轮 · 待处理卡片 ${bot.pendingInteractions ?? 0}`}
            >
              {!bridgeEnabled && app ? '已暂停' : botStateLabel(bot.state)}
            </StatusChip>
            <Switch
              size="sm"
              checked={bridgeEnabled}
              disabled={!app || busy === 'toggle-bridge'}
              label="启用"
              onChange={(checked) => run('toggle-bridge', async () => {
                await callRpc(connection, 'bridge.manage', { action: 'config', enabled: checked });
                onNotify('ok', checked ? '已开启遥控通道' : '已暂停遥控通道');
                await onRefresh();
              })}
            />
            <button
              type="button"
              className="fim-btn fim-btn-sm"
              disabled={!app || !bridgeEnabled || busy === 'reconnect'}
              onClick={() => run('reconnect', async () => {
                await callRpc(connection, 'app.reconnect', {});
                onNotify('ok', '已重新连接');
                await onRefresh();
              })}
            >
              <Icon name="refresh" size={12.5} className={busy === 'reconnect' ? 'fim-spin' : ''} />
              <span>{busy === 'reconnect' ? '重连中…' : '重连'}</span>
            </button>
          </div>
        </div>

        {bot.lastError && (
          <div className="fim-toast" data-tone="err">
            <span className="fim-toast-body"><Icon name="alert" size={14} /><span>{bot.lastError}</span></span>
          </div>
        )}

        {app && admin.source === 'none' && (
          <div
            className="fim-row"
            style={{
              gap: 8,
              padding: '9px 12px',
              borderRadius: 10,
              background: 'var(--fim-warn-soft)',
              color: 'var(--fim-warn)',
              fontSize: 12.5,
              fontWeight: 540,
            }}
          >
            <Icon name="shield" size={14} />
            <span>
              当前未设置唯一管理员，所有飞书私聊消息均默认拦截。请前往「接入」完成个人扫码授权（自动设为管理员），或直接在下方「唯一管理员」处填写回退 Open ID。
            </span>
          </div>
        )}

        <div className="fim-kv">
          <div className="fim-kv-item">
            <span className="fim-kv-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span>唯一管理员</span>
              <Tip align="left" text="完成「接入 → 个人身份」扫码授权后将自动优先使用你的个人 Open ID；回退 ID 仅在未授权个人身份时生效" />
            </span>
            <div className="fim-stack" style={{ gap: 6, width: '100%' }}>
              <span className="fim-kv-val" style={{ justifyContent: 'space-between', width: '100%' }}>
                <span className="fim-row" style={{ gap: 6, minWidth: 0 }}>
                  {admin.resolvedAdminOpenId ? (
                    <>
                      <code>{admin.resolvedAdminOpenId}</code>
                      <CopyButton text={admin.resolvedAdminOpenId} title="复制管理员 Open ID" />
                    </>
                  ) : (
                    <span className="fim-muted">未配置</span>
                  )}
                  <span className="fim-chip fim-chip-sm" data-tone={adminChip.tone}>{adminChip.text}</span>
                </span>
                {isUserAuthAdmin && app && (
                  <button
                    type="button"
                    className="fim-btn fim-btn-sm fim-btn-ghost"
                    aria-expanded={showFallbackAdmin}
                    onClick={() => setShowFallbackAdmin((v) => !v)}
                  >
                    {showFallbackAdmin
                      ? '收起回退 ID'
                      : (hasSavedOrDraftFallback ? '已设回退 ID · 编辑' : '设置回退 ID')}
                  </button>
                )}
              </span>

              {(!isUserAuthAdmin || showFallbackAdmin) && (
                <input
                  className="fim-input fim-input-sm"
                  placeholder="回退管理员 Open ID（ou_...）"
                  value={form.adminOpenId}
                  onChange={(e) => set('adminOpenId', e.target.value)}
                  disabled={!app}
                  aria-label="回退管理员 Open ID"
                />
              )}
            </div>
          </div>

          <div className="fim-kv-item">
            <span className="fim-kv-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span>总控会话</span>
              <Tip text="独占 feishu-control 单例会话，仅暴露 feishu_control 控制工具；若缺失、被归档或删除会自动重建" />
            </span>
            <span className="fim-kv-val" style={{ justifyContent: 'space-between', width: '100%' }}>
              <span className="fim-row" style={{ gap: 6, minWidth: 0 }}>
                {controlSessionId && <strong style={{ fontSize: 12.5 }}>{controlDisplayTitle}</strong>}
                <span className="fim-chip fim-chip-sm" data-tone={controlSessionId ? 'ok' : undefined}>
                  {controlSessionId ? '已就绪' : '未初始化'}
                </span>
                {controlDisplayCwd && (
                  <code style={{ fontSize: 11 }} title={controlSession?.cwd}>{controlDisplayCwd}</code>
                )}
              </span>
              <span className="fim-row" style={{ gap: 6 }}>
                {!controlSessionId ? (
                  <button
                    type="button"
                    className="fim-btn fim-btn-sm fim-btn-soft"
                    disabled={busy === 'ensure-control'}
                    onClick={() => run('ensure-control', async () => {
                      await callRpc(connection, 'bridge.manage', { action: 'ensure_control' });
                      onNotify('ok', '飞书总控会话已就绪');
                      await onRefresh();
                    })}
                  >
                    {busy === 'ensure-control' ? '初始化中…' : '初始化总控'}
                  </button>
                ) : (
                  <>
                    {!activeIsControl && (
                      <button
                        type="button"
                        className="fim-btn fim-btn-sm fim-btn-soft"
                        disabled={busy === 'home'}
                        onClick={() => run('home', async () => {
                          await callRpc(connection, 'bridge.manage', { action: 'home' });
                          onNotify('ok', '焦点已切回飞书总控');
                          await onRefresh();
                        })}
                      >
                        {busy === 'home' ? '切换中…' : '回到总控'}
                      </button>
                    )}
                    {typeof openSession === 'function' && (
                      <button
                        type="button"
                        className="fim-btn fim-btn-sm"
                        onClick={() => openSession(controlSessionId)}
                      >
                        <Icon name="external" size={12} />
                        <span>打开</span>
                      </button>
                    )}
                    {!confirmRebuild ? (
                      <button
                        type="button"
                        className="fim-btn fim-btn-sm fim-btn-ghost"
                        disabled={busy === 'rebuild-control'}
                        onClick={() => setConfirmRebuild(true)}
                      >
                        重建总控
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="fim-btn fim-btn-sm fim-btn-danger"
                          disabled={busy === 'rebuild-control'}
                          onClick={() => run('rebuild-control', async () => {
                            await callRpc(connection, 'bridge.manage', { action: 'ensure_control', forceNew: true });
                            setConfirmRebuild(false);
                            onNotify('ok', '已按当前配置重建飞书总控会话');
                            await onRefresh();
                          })}
                        >
                          {busy === 'rebuild-control' ? '重建中…' : '确认重建'}
                        </button>
                        <button
                          type="button"
                          className="fim-btn fim-btn-sm fim-btn-ghost"
                          onClick={() => setConfirmRebuild(false)}
                        >
                          取消
                        </button>
                      </>
                    )}
                  </>
                )}
              </span>
            </span>
          </div>

          <div className="fim-kv-item" style={{ gridColumn: '1 / -1' }}>
            <span className="fim-kv-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span>当前焦点会话</span>
              <Tip align="left" text="仅对当前焦点会话启用 Web 与飞书双向实时同步；非焦点会话静默不打扰" />
            </span>
            <span className="fim-kv-val" style={{ justifyContent: 'space-between', width: '100%' }}>
              <span className="fim-row" style={{ gap: 6, minWidth: 0 }}>
                {activeSessionId ? (
                  <>
                    <strong style={{ fontSize: 13 }}>{activeTitle}</strong>
                    <span className="fim-chip fim-chip-sm" data-tone={activeTypeTone}>{activeTypeLabel}</span>
                    {activeSession?.running && (
                      <span className="fim-chip fim-chip-sm" data-tone="brand">运行中</span>
                    )}
                  </>
                ) : (
                  <span className="fim-muted">尚未聚焦会话（首次发私聊或点击「初始化总控」后自动接入）</span>
                )}
              </span>
              {activeSessionId && (
                <span className="fim-row" style={{ gap: 6 }}>
                  {!activeIsControl && (
                    <button
                      type="button"
                      className="fim-btn fim-btn-sm fim-btn-soft"
                      disabled={busy === 'home'}
                      onClick={() => run('home', async () => {
                        await callRpc(connection, 'bridge.manage', { action: 'home' });
                        onNotify('ok', '焦点已切回飞书总控');
                        await onRefresh();
                      })}
                    >
                      回到总控
                    </button>
                  )}
                  {typeof openSession === 'function' && (
                    <button
                      type="button"
                      className="fim-btn fim-btn-sm"
                      onClick={() => openSession(activeSessionId)}
                    >
                      <Icon name="external" size={12} />
                      <span>打开</span>
                    </button>
                  )}
                </span>
              )}
            </span>
          </div>
        </div>

        <form
          className="fim-stack"
          style={{ gap: 14 }}
          onSubmit={(e) => {
            e.preventDefault();
            submitConfig({ rebuildControl: false });
          }}
        >
          <div className="fim-divider" />

          {/* Section 1: Control Session (directly falls back to DSH global default, never business template) */}
          <span className="fim-section-label">
            <Icon name="bot" size={12} />
            <span>总控会话</span>
            <Tip align="left" text="仅影响单例总控会话，预设固定为 feishu-control 不可变更；留空直接跟随 DSH 全局默认（不继承下方业务会话模板）。标题与模型会即时同步到现有总控，工作区变更需重建总控生效" />
          </span>

          <div className="fim-grid-2">
            <div className="fim-field">
              <span className="fim-label">工作区 <Tip text="支持从已有工作区选择，或输入任意本地目录路径；留空直接跟随 DSH 默认" /></span>
              <Select
                value={controlWsSelectVal}
                options={controlWorkspaceOptions}
                onChange={(v) => {
                  if (v === CUSTOM_WORKSPACE_SENTINEL) {
                    setCustomWsMode(true);
                    if (knownWorkspacePaths.has(form.controlWorkspace.trim())) {
                      set('controlWorkspace', '');
                    }
                  } else {
                    setCustomWsMode(false);
                    set('controlWorkspace', v);
                  }
                }}
                searchable
                ariaLabel="总控工作区"
              />
              {showCustomWsInput && (
                <input
                  className="fim-input"
                  style={{ marginTop: 6 }}
                  placeholder="/path/to/workspace"
                  value={form.controlWorkspace}
                  onChange={(e) => set('controlWorkspace', e.target.value)}
                  aria-label="总控自定义工作区路径"
                />
              )}
            </div>

            <div className="fim-field">
              <span className="fim-label">标题</span>
              <input
                className="fim-input"
                placeholder="飞书总控"
                maxLength={120}
                value={form.controlTitle}
                onChange={(e) => set('controlTitle', e.target.value)}
                aria-label="总控标题"
              />
            </div>
          </div>

          <div className="fim-grid-2">
            <div className="fim-field">
              <span className="fim-label">模型</span>
              <Select
                value={form.controlModelKey}
                options={controlModelOptions}
                onChange={(v) => set('controlModelKey', v)}
                searchable
                ariaLabel="总控模型"
              />
            </div>

            <div className="fim-field">
              <span className="fim-label">思考强度</span>
              <Select
                value={form.controlReasoningEffort}
                options={controlEffortOptions}
                onChange={(v) => set('controlReasoningEffort', v)}
                searchable={false}
                ariaLabel="总控思考强度"
              />
            </div>
          </div>

          {controlWorkspaceChanged && (
            <div className="fim-muted" style={{ fontSize: 12, color: 'var(--fim-brand)' }}>
              {controlWorkspaceCleared
                ? <>提示：已清空自定义工作区（当前运行目录 <code>{controlDisplayCwd}</code>），点击「保存并重建总控」后将恢复跟随 DSH 默认目录。</>
                : <>提示：总控目标工作区与当前运行目录（<code>{controlDisplayCwd}</code>）不同，点击「保存并重建总控」即可切换至新目录。</>}
            </div>
          )}

          <div className="fim-divider" />

          {/* Section 2: Channel Interaction (same 2-column grid & control height as Section 1) */}
          <span className="fim-section-label">
            <Icon name="activity" size={12} />
            <span>通道交互</span>
          </span>

          <div className="fim-grid-2">
            <div className="fim-field">
              <span className="fim-label">
                繁忙处理 <Tip text="排队等待：等上轮完成后执行；实时引导：插入引导当前轮" />
              </span>
              <Segmented
                value={form.busyMode}
                options={BUSY_OPTIONS}
                onChange={(v) => set('busyMode', v)}
                ariaLabel="繁忙处理"
              />
            </div>

            <div className="fim-field">
              <span className="fim-label">
                处理中表情 <Tip text="收到私聊消息开始处理时自动贴上飞书表情回应，回合结束后移除" />
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 'var(--fim-h)', width: '100%' }}>
                <Switch
                  checked={form.reactionEnabled}
                  onChange={(v) => set('reactionEnabled', v)}
                  label={form.reactionEnabled ? '开启' : '关闭'}
                />
                <input
                  className="fim-input"
                  style={{ flex: 1, minWidth: 0, opacity: form.reactionEnabled ? 1 : 0.6 }}
                  value={form.reactionEmoji}
                  onChange={(e) => set('reactionEmoji', e.target.value)}
                  placeholder="Typing"
                  disabled={!form.reactionEnabled}
                  aria-label="处理中表情名称"
                />
              </div>
            </div>
          </div>

          <div className="fim-divider" />

          {/* Section 3: Default Template for New Business Sessions (single-line header, collapsed by default; Tip is sibling outside buttons to keep valid HTML) */}
          <div className="fim-stack" style={{ gap: 10 }}>
            <div
              className="fim-between"
              style={{
                width: '100%',
                padding: '8px 12px',
                borderRadius: 10,
                border: '1px solid var(--fim-border)',
                background: 'var(--fim-surface-2, var(--fim-surface))',
                gap: 8,
              }}
            >
              <span className="fim-section-label" style={{ minWidth: 0 }}>
                <button
                  type="button"
                  aria-expanded={showBizTemplate}
                  onClick={() => setShowBizTemplate((v) => !v)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: 0,
                    border: 0,
                    background: 'transparent',
                    color: 'inherit',
                    font: 'inherit',
                    letterSpacing: 'inherit',
                    textTransform: 'inherit',
                    cursor: 'pointer',
                  }}
                >
                  <Icon name="sliders" size={12} />
                  <span>新建业务会话默认模板</span>
                </button>
                <Tip align="left" text="仅在 /新建 或新建业务会话时生效，不影响总控和已有会话" />
              </span>
              <button
                type="button"
                tabIndex={-1}
                aria-label={showBizTemplate ? '收起新建业务会话默认模板' : '展开新建业务会话默认模板'}
                onClick={() => setShowBizTemplate((v) => !v)}
                className="fim-row"
                style={{
                  flex: 1,
                  justifyContent: 'flex-end',
                  gap: 8,
                  padding: 0,
                  border: 0,
                  background: 'transparent',
                  color: 'inherit',
                  cursor: 'pointer',
                }}
              >
                <span
                  className="fim-chip fim-chip-sm"
                  data-tone={bizOverrideCount > 0 ? 'brand' : undefined}
                  title={bizOverrideSummary || undefined}
                >
                  {bizOverrideCount > 0
                    ? `已自定义 ${bizOverrideCount} 项${bizOverrideSummary ? ` · ${bizOverrideSummary}` : ''}`
                    : '全部跟随 DSH 默认'}
                </span>
                <Icon
                  name="chevronDown"
                  size={14}
                  style={{
                    transition: 'transform 160ms ease',
                    transform: showBizTemplate ? 'rotate(180deg)' : 'rotate(0deg)',
                  }}
                />
              </button>
            </div>

            {showBizTemplate && (
              <div className="fim-drawer">
                <WorkerConfigFields
                  columns={3}
                  draft={form}
                  onChange={set}
                  catalogs={workerCatalogs}
                  defaultLabel="跟随 DSH 默认"
                />
              </div>
            )}
          </div>

          {(dirty || controlWorkspaceChanged) && (
            <div className="fim-savebar">
              <span style={{ fontWeight: 580, color: 'var(--fim-brand)' }}>
                {dirty ? '存在未保存修改' : '总控工作区待重建生效'}
              </span>
              <div className="fim-row">
                {dirty && (
                  <button
                    type="button"
                    className="fim-btn fim-btn-sm fim-btn-ghost"
                    disabled={busy === 'save' || busy === 'save-rebuild'}
                    onClick={resetForm}
                  >
                    重置
                  </button>
                )}
                {controlWorkspaceChanged && (
                  <button
                    type="button"
                    className="fim-btn fim-btn-sm fim-btn-soft"
                    disabled={busy === 'save' || busy === 'save-rebuild'}
                    onClick={() => submitConfig({ rebuildControl: true })}
                  >
                    <Icon name="refresh" size={12.5} className={busy === 'save-rebuild' ? 'fim-spin' : ''} />
                    <span>{busy === 'save-rebuild' ? '重建中…' : '保存并重建总控'}</span>
                  </button>
                )}
                {dirty && (
                  <button
                    type="submit"
                    className="fim-btn fim-btn-sm fim-btn-primary"
                    disabled={busy === 'save' || busy === 'save-rebuild'}
                  >
                    <Icon name="save" size={13} />
                    <span>{busy === 'save' ? '保存中…' : '保存配置'}</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </form>
      </section>

      {/* Card 2: DSH Session Switcher (collapsed by default) */}
      <section className="fim-card" style={!showSessions ? { padding: '14px 20px' } : undefined}>
        <div className="fim-card-head">
          <h2 className="fim-card-title">
            <button
              type="button"
              aria-expanded={showSessions}
              onClick={() => setShowSessions((v) => !v)}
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
              <span>DSH 会话切换器</span>
              <span className="fim-chip fim-chip-sm">{sessions.length}</span>
            </button>
            <Tip align="left" text="默认自动隐藏未发送过消息的空白会话（总控、当前焦点、分身与运行中会话始终保留）；归档当前焦点时会自动回退到飞书总控" />
          </h2>
          <button
            type="button"
            tabIndex={-1}
            aria-label={showSessions ? '收起 DSH 会话切换器' : '展开 DSH 会话切换器'}
            onClick={() => setShowSessions((v) => !v)}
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
              onClick={() => {
                if (!showSessions) {
                  setShowSessions(true);
                  setShowCreate(true);
                } else {
                  setShowCreate((v) => !v);
                }
              }}
            >
              <Icon name={showSessions && showCreate ? 'x' : 'plus'} size={12.5} />
              <span>{showSessions && showCreate ? '收起' : '新建业务会话'}</span>
            </button>
            <button
              type="button"
              tabIndex={-1}
              className="fim-btn fim-btn-sm fim-btn-ghost fim-btn-icon"
              aria-label={showSessions ? '收起 DSH 会话切换器' : '展开 DSH 会话切换器'}
              onClick={() => setShowSessions((v) => !v)}
            >
              <Icon
                name="chevronDown"
                size={14}
                style={{
                  transition: 'transform 160ms ease',
                  transform: showSessions ? 'rotate(180deg)' : 'rotate(0deg)',
                }}
              />
            </button>
          </div>
        </div>

        {showSessions && (
          <>
            <div className="fim-input-wrap">
          <span className="fim-input-icon"><Icon name="search" size={13.5} /></span>
          <input
            className="fim-input"
            placeholder="搜索会话标题、Session ID 或工作区路径"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="搜索 DSH 会话"
          />
        </div>

        {showCreate && (
          <form
            className="fim-drawer"
            onSubmit={(e) => {
              e.preventDefault();
              run('create-session', async () => {
                const res = await callRpc(connection, 'bridge.manage', {
                  action: 'create_session',
                  ...(newTitle.trim() ? { title: newTitle.trim() } : {}),
                  ...(newWorkspace ? { workspace: newWorkspace } : {}),
                  ...(newPrompt.trim() ? { initialPrompt: newPrompt.trim() } : {}),
                  focus: newFocus,
                });
                setNewTitle('');
                setNewWorkspace('');
                setNewPrompt('');
                setNewFocus(true);
                setShowCreate(false);
                onNotify('ok', res?.focused ? '已新建业务会话并设为当前焦点' : '已新建业务会话');
                await onRefresh();
              });
            }}
          >
            <div className="fim-grid-2">
              <div className="fim-field">
                <span className="fim-label">会话标题</span>
                <input
                  className="fim-input"
                  placeholder="可选，留空由 DSH 自动命名"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                />
              </div>
              <div className="fim-field">
                <span className="fim-label">工作区</span>
                <Select
                  value={newWorkspace}
                  options={createWorkspaceOptions}
                  onChange={setNewWorkspace}
                  searchable
                  ariaLabel="新建会话工作区"
                />
              </div>
            </div>
            <div className="fim-field">
              <span className="fim-label">首条指令</span>
              <input
                className="fim-input"
                placeholder="可选，创建后立即发送给该业务会话的 prompt"
                value={newPrompt}
                onChange={(e) => setNewPrompt(e.target.value)}
              />
            </div>
            <div className="fim-between">
              <Switch
                checked={newFocus}
                onChange={setNewFocus}
                label="创建后立即切换焦点"
              />
              <div className="fim-row">
                <button
                  type="button"
                  className="fim-btn fim-btn-sm fim-btn-ghost"
                  onClick={() => setShowCreate(false)}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="fim-btn fim-btn-sm fim-btn-primary"
                  disabled={busy === 'create-session'}
                >
                  <Icon name="check" size={12.5} />
                  <span>{busy === 'create-session' ? '创建中…' : '创建会话'}</span>
                </button>
              </div>
            </div>
          </form>
        )}

        {filteredSessions.length === 0 ? (
          <div className="fim-empty">
            <span className="fim-empty-icon"><Icon name="chat" size={16} /></span>
            <span>{sessions.length > 0 ? '没有匹配的 DSH 会话' : '暂无活跃 DSH 会话，可点击右上角「新建业务会话」创建'}</span>
          </div>
        ) : (
          <div className="fim-chat-grid">
            {filteredSessions.map((s) => {
              const focused = s.isFocused === true || (activeSessionId && s.sessionId === activeSessionId);
              const isControl = s.isControl === true || (controlSessionId && s.sessionId === controlSessionId);
              const folder = folderName(s.cwd);
              const timeStr = formatActiveTime(s.updatedAt);
              const metaText = [folder, timeStr ? `活跃 ${timeStr}` : ''].filter(Boolean).join(' · ');
              const avatarWarn = s.isAvatar && s.avatarSuspended && s.avatarSuspendReason !== 'owner_initiated';
              const confirmingArchive = confirmArchiveId === s.sessionId;

              return (
                <article key={s.sessionId} className="fim-chat-card">
                  <div className="fim-chat-head fim-chat-head-compact">
                    <div className="fim-chat-title-row">
                      <span className="fim-chat-title" title={`${s.title || s.sessionId}\n${s.sessionId}`}>
                        {s.title || s.sessionId}
                      </span>
                      {focused && <span className="fim-chip fim-chip-sm" data-tone="brand">当前焦点</span>}
                      {isControl && <span className="fim-chip fim-chip-sm" data-tone="ok">总控</span>}
                      {s.isAvatar && (
                        <span
                          className="fim-chip fim-chip-sm"
                          data-tone={avatarWarn ? 'warn' : 'ok'}
                          title={avatarWarn ? '该分身会话当前已挂起' : '飞书个人分身会话'}
                        >
                          {avatarWarn ? '分身 · 已挂起' : '分身'}
                        </span>
                      )}
                      {s.running && <span className="fim-chip fim-chip-sm" data-tone="brand">运行中</span>}
                    </div>

                    <span className="fim-muted fim-chat-activity">{metaText}</span>

                    <div className="fim-row fim-chat-actions">
                      <button
                        type="button"
                        className={`fim-btn fim-btn-sm ${focused ? 'fim-btn-ghost' : 'fim-btn-soft'}`}
                        disabled={focused || busy === `focus:${s.sessionId}`}
                        onClick={() => run(`focus:${s.sessionId}`, async () => {
                          await callRpc(connection, 'bridge.manage', {
                            action: 'focus',
                            sessionId: s.sessionId,
                            title: s.title,
                          });
                          onNotify('ok', `已切换焦点至：${s.title || s.sessionId}`);
                          await onRefresh();
                        })}
                      >
                        {busy === `focus:${s.sessionId}` ? '切换中…' : (focused ? '已聚焦' : '设为焦点')}
                      </button>

                      {typeof openSession === 'function' && (
                        <button
                          type="button"
                          className="fim-btn fim-btn-sm"
                          onClick={() => openSession(s.sessionId)}
                        >
                          <Icon name="external" size={12} />
                          <span>打开</span>
                        </button>
                      )}

                      {!isControl && (
                        !confirmingArchive ? (
                          <button
                            type="button"
                            className="fim-btn fim-btn-sm fim-btn-ghost"
                            disabled={busy === `archive:${s.sessionId}`}
                            onClick={() => setConfirmArchiveId(s.sessionId)}
                          >
                            归档
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="fim-btn fim-btn-sm fim-btn-danger"
                              disabled={busy === `archive:${s.sessionId}`}
                              onClick={() => run(`archive:${s.sessionId}`, async () => {
                                await callRpc(connection, 'bridge.manage', {
                                  action: 'archive_session',
                                  sessionId: s.sessionId,
                                });
                                setConfirmArchiveId(null);
                                onNotify('ok', `已归档：${s.title || s.sessionId}`);
                                await onRefresh();
                              })}
                            >
                              {busy === `archive:${s.sessionId}` ? '归档中…' : '确认归档'}
                            </button>
                            <button
                              type="button"
                              className="fim-btn fim-btn-sm fim-btn-ghost"
                              onClick={() => setConfirmArchiveId(null)}
                            >
                              取消
                            </button>
                          </>
                        )
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
          </>
        )}
      </section>
    </div>
  );
}
