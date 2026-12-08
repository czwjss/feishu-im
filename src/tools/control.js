/**
 * Layer 2 · `feishu_control` — Exclusive DSH remote control-plane tool.
 *
 * Strictly visible and executable ONLY inside sessions running the `feishu-control`
 * agent preset (and NEVER inside Avatar Worker sessions). Delegates all operations
 * to an injected `controlService` instance (zero Layer 2 -> Layer 4 import).
 *
 * Intentionally excludes credential-destructive operations (`app clear`, `appSecret`
 * read/write, `app.register`, `user revoke`, `user.auth` flows).
 */
import { randomUUID } from 'node:crypto';
import { FeishuError } from '../core/errors.js';
import { CONTROL_PRESET_ID } from '../core/store.js';
import {
  assertWriteAllowed,
  defineFeishuTool,
  isControlSessionAgent,
  renderToolResult,
  resolveToolEnv,
} from './contract.js';

const CONTROL_PROMPT_RPC_PREFIX = 'feishu-bridge-ctrl-';

const READ_ACTIONS = new Set([
  'session_list',
  'session_state',
  'catalogs',
  'system_status',
  'app_health',
  'avatar_status',
  'avatar_discover_groups',
  'skill_list',
]);

const ALL_ACTIONS = [
  // DSH session management
  'session_list',
  'session_state',
  'session_create',
  'session_focus',
  'session_rename',
  'session_archive',
  'session_unarchive',
  'session_cancel',
  'session_prompt',
  'session_config',
  'catalogs',
  // System / app / bridge management (excludes app clear & user revoke)
  'system_status',
  'app_health',
  'app_reconnect',
  'bridge_config',
  // Avatar management
  'avatar_status',
  'avatar_config',
  'avatar_poll',
  'avatar_flush',
  'avatar_suspend',
  'avatar_resume',
  'avatar_resume_all',
  'avatar_discover_groups',
  'avatar_add_group',
  'avatar_update_group',
  'avatar_remove_group',
  'avatar_chat_worker',
  // Skills binding
  'skill_list',
  'skill_bind',
];

function cleanStr(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

function assertNotReservedPreset(preset) {
  if (typeof preset === 'string' && preset.trim() === CONTROL_PRESET_ID) {
    throw new FeishuError({
      type: 'validation',
      subtype: 'reserved_preset',
      message: `agentPreset="${CONTROL_PRESET_ID}" 为飞书总控专用预设，不能用于业务会话或分身配置。`,
      retryable: false,
    });
  }
}

function requireParam(value, name, action) {
  const clean = cleanStr(value);
  if (!clean) {
    throw new FeishuError({
      type: 'validation',
      subtype: 'missing_param',
      message: `${action} 缺少必填参数 "${name}"`,
      retryable: false,
    });
  }
  return clean;
}

function requireServiceMethod(service, method, action) {
  if (!service || typeof service[method] !== 'function') {
    throw new FeishuError({
      type: 'api',
      subtype: 'unavailable',
      message: `控制服务未提供 ${method}，无法执行 ${action}。`,
      retryable: false,
    });
  }
  return service[method].bind(service);
}

function mapControlError(err) {
  if (err instanceof FeishuError) return err;
  const code = String(err?.code ?? '').trim();
  const message = err?.message || String(err);
  if (
    code === 'reserved_preset'
    || code === 'self_prompt_blocked'
    || code === 'not_configured'
    || code === 'session_archived'
    || code === 'invalid_session'
  ) {
    return new FeishuError({ type: 'validation', subtype: code, message, retryable: false, cause: err });
  }
  if (code === 'app_not_configured') {
    return new FeishuError({ type: 'auth', subtype: 'app_not_configured', message, retryable: false, cause: err });
  }
  if (code === 'bad-request' || code === 'bad_request' || code === 'gateway/bad-request') {
    return new FeishuError({ type: 'validation', subtype: 'bad_request', message, retryable: false, cause: err });
  }
  if (code === 'workspace/session-active') {
    return new FeishuError({
      type: 'validation',
      subtype: 'session_active',
      message,
      retryable: false,
      hint: '目标会话正在运行，可先调用 session_cancel 停止，或传 stopActivity: true 直接停止并归档。',
      cause: err,
    });
  }
  if (code === 'session/model-unavailable') {
    return new FeishuError({ type: 'validation', subtype: 'model_unavailable', message, retryable: false, cause: err });
  }
  if (code === 'not-found' || code === 'not_found' || code === 'session/not-found' || code === 'session_not_found') {
    return new FeishuError({ type: 'api', subtype: 'not_found', message, retryable: false, cause: err });
  }
  if (code === 'unavailable') {
    return new FeishuError({ type: 'api', subtype: 'unavailable', message, retryable: false, cause: err });
  }
  return err;
}

function nextControlRequestId() {
  return `${CONTROL_PROMPT_RPC_PREFIX}${randomUUID()}`;
}

async function resolveControlSessionId(service) {
  if (typeof service?.getBridgeStatus !== 'function') return '';
  try {
    const status = await service.getBridgeStatus();
    return cleanStr(status?.controlSessionId ?? status?.router?.controlSessionId ?? '');
  } catch {
    return '';
  }
}

async function assertNotControlTarget(service, targetSessionId, currentSessionId, { subtype, message }) {
  if (currentSessionId && targetSessionId === currentSessionId) {
    throw new FeishuError({ type: 'validation', subtype, message, retryable: false });
  }
  const controlSid = await resolveControlSessionId(service);
  if (controlSid && targetSessionId === controlSid) {
    throw new FeishuError({ type: 'validation', subtype, message, retryable: false });
  }
}

function pickDefined(source, keys) {
  const out = {};
  for (const key of keys) {
    if (Object.hasOwn(source, key) && source[key] !== undefined) {
      out[key] = source[key];
    }
  }
  return out;
}

function assertValidModelObject(model, label = 'model') {
  if (!model || typeof model !== 'object' || Array.isArray(model) || !cleanStr(model.provider) || !cleanStr(model.model)) {
    throw new FeishuError({
      type: 'validation',
      subtype: 'bad_request',
      message: `${label} 必须同时包含非空的 provider 和 model 字段。`,
      retryable: false,
    });
  }
}

export function createControlTool({
  controlService = null,
  harness = null,
  isControlAgent = null,
  avatarSendTracker = null,
} = {}) {
  return defineFeishuTool({
    name: 'feishu_control',
    description: '飞书总控专用工具（仅 feishu-control 预设会话可见）：管理 DSH 会话（列举/状态与当前配置/创建/切换焦点/重命名/归档/取消/派发/配置模型·推理强度·权限·计划模式/目录；已有会话不支持改 workspace 或 agentPreset）、系统诊断与遥控通道（system_status/app_health/app_reconnect/bridge_config 含业务默认模板与总控自定义）、个人分身值守（启停/默认 Worker/轮询/派发/私聊与群聊挂起恢复/监听群/单会话 Worker 覆盖）及个人分身默认技能绑定（avatarDefault）。不包含应用注册、appSecret、清空应用或撤销用户授权等高危操作。',
    timeoutMs: 60_000,
    isConcurrencySafe: (args) => READ_ACTIONS.has(args?.action),
    beforeExecute: (_args, context) => {
      if (!isControlSessionAgent(context?.agent, { isControlAgent, avatarSendTracker })) {
        throw new FeishuError({
          type: 'permission',
          subtype: 'control_preset_required',
          message: 'feishu_control 仅允许在飞书总控会话（feishu-control 预设，非分身会话）中调用。',
          retryable: false,
        });
      }
    },
    presentCall: (args) => {
      const action = args?.action ?? '';
      const kind = action === 'session_list' || action === 'avatar_discover_groups' || action === 'catalogs' || action === 'skill_list'
        ? 'search'
        : (READ_ACTIONS.has(action) ? 'read' : 'other');
      const detail = args?.title || args?.sessionId || args?.chatId || args?.query || '';
      return { card: 'generic', kind, title: `飞书总控（${action}${detail ? `：${detail}` : ''}）` };
    },
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ALL_ACTIONS,
          description: '总控操作类型。',
        },
        // Session & routing identifiers
        sessionId: { type: 'string', description: '目标 DSH 会话 ID（session_state / session_focus / session_rename / session_archive / session_unarchive / session_cancel / session_prompt / session_config / avatar_suspend / avatar_resume）。' },
        chatId: { type: 'string', description: '目标飞书私聊或群聊 chat_id（oc_...；avatar_flush / avatar_suspend / avatar_resume / avatar_add_group / avatar_update_group / avatar_remove_group / avatar_chat_worker）。' },
        title: { type: 'string', description: '会话标题或群聊显示名称（session_create / session_rename / avatar_add_group / avatar_update_group）。' },
        query: { type: 'string', description: '筛选关键词（session_list / avatar_discover_groups）。' },
        includeArchived: { type: 'boolean', description: 'session_list 是否包含已归档会话（默认 false）。' },
        includeBlank: { type: 'boolean', description: 'session_list 是否包含未命名空白会话（默认 false）。' },
        limit: { type: 'integer', description: '返回条数上限（session_list: 1–100；avatar_discover_groups: 1–50）。' },
        home: { type: 'boolean', description: 'session_focus 设为 true 时切回总控会话。' },
        focus: { type: 'boolean', description: 'session_create 设为 true 时创建后立即切换遥控焦点（默认 false）。' },
        stopActivity: { type: 'boolean', description: 'session_archive 设为 true 时，若目标会话正在运行则先停止再归档（默认 false）。' },
        prompt: { type: 'string', description: '要派发给目标会话的消息内容（session_focus / session_prompt；禁止指向总控自身）。' },
        initialPrompt: { type: 'string', description: 'session_create 后自动派发的首条消息。' },
        promptMode: { type: 'string', enum: ['queue', 'steer'], description: '派发模式：queue（排队）或 steer（插话）（session_create / session_focus / session_prompt）。' },
        // Worker & model knobs
        workspace: { type: 'string', description: '工作目录路径（仅用于 session_create / bridge_config / avatar_config；不支持修改已有会话目录；bridge_config / avatar_config 传 "" 清空默认）。' },
        workspaceId: { type: 'string', description: '已有 DSH workspaceId（仅 session_create）。' },
        model: { type: 'object', additionalProperties: true, description: '模型对象 { provider, model, reasoningEffort? }（用于 session_create / session_config / bridge_config / avatar_config）。' },
        clearModel: { type: 'boolean', description: '设为 true 以清空默认模型配置（仅 bridge_config / avatar_config）。' },
        reasoningEffort: { type: 'string', description: '推理强度档位（用于 session_create / session_config / bridge_config / avatar_config；session_config 单独修改时自动沿用会话当前模型；bridge_config / avatar_config 传 "" 清空）。' },
        agentPreset: { type: 'string', description: 'Agent 预设 ID，禁止传入 feishu-control（仅用于 session_create / bridge_config / avatar_config；不支持修改已有会话预设）。' },
        permissionPreset: { type: 'string', description: '权限预设 ID，不能为只读派生值 custom（用于 session_create / session_config / bridge_config / avatar_config；bridge_config / avatar_config 传 "" 清空）。' },
        planMode: { type: 'boolean', description: 'session_config 设为 true/false 以开启或关闭非总控会话的计划模式。' },
        worker: { type: 'object', additionalProperties: true, description: '单会话（私聊或已监听群聊）5 旋钮 Worker 覆盖对象（avatar_chat_worker：workspace / model / reasoningEffort / permissionPreset / agentPreset，禁止 agentPreset="feishu-control"）。' },
        clearWorker: { type: 'boolean', description: 'avatar_chat_worker 设为 true 以清除该会话（私聊或群聊）的 Worker 覆盖。' },
        // Bridge & health knobs
        enabled: { type: 'boolean', description: '启用/停用总开关（仅 bridge_config / avatar_config；群聊暂停请用 avatar_suspend 或 avatar_remove_group）。' },
        busyMode: { type: 'string', enum: ['queue', 'steer'], description: 'bridge_config 默认繁忙处理模式。' },
        reactionEnabled: { type: 'boolean', description: 'bridge_config 是否启用处理中表情反馈。' },
        reactionEmoji: { type: 'string', description: 'bridge_config 处理中表情类型（如 Typing）。' },
        adminOpenId: { type: 'string', description: 'bridge_config 手动回退管理员 open_id（传空字符串 "" 清空）。' },
        controlWorkspace: { type: 'string', description: 'bridge_config 总控会话自定义工作目录路径（传 "" 或 clearControlWorkspace: true 清空；变更后需 rebuildControl: true 重建总控才生效）。' },
        clearControlWorkspace: { type: 'boolean', description: 'bridge_config 设为 true 以清空总控会话自定义工作目录。' },
        controlTitle: { type: 'string', description: 'bridge_config 总控会话自定义标题（最多 120 字；传 "" 或 clearControlTitle: true 恢复默认）。' },
        clearControlTitle: { type: 'boolean', description: 'bridge_config 设为 true 以清空总控会话自定义标题。' },
        controlModel: { type: 'object', additionalProperties: true, description: 'bridge_config 总控会话自定义模型对象 { provider, model, reasoningEffort? }。' },
        clearControlModel: { type: 'boolean', description: 'bridge_config 设为 true 以清空总控会话自定义模型。' },
        controlReasoningEffort: { type: 'string', description: 'bridge_config 总控会话自定义推理强度（传 "" 或 clearControlReasoningEffort: true 清空）。' },
        clearControlReasoningEffort: { type: 'boolean', description: 'bridge_config 设为 true 以清空总控会话自定义推理强度。' },
        rebuildControl: { type: 'boolean', description: 'bridge_config 设为 true 以在保存配置后立即重建单例总控会话。' },
        includeSendAsUser: { type: 'boolean', description: 'app_health 生成权限深链时是否包含 send_as_user 权限（默认 true）。' },
        // Avatar knobs
        directEnabled: { type: 'boolean', description: 'avatar_config 是否开启活跃私聊监听。' },
        excludeMuted: { type: 'boolean', description: 'avatar_config 是否跳过免打扰会话。' },
        pollIntervalMs: { type: 'integer', description: 'avatar_config 轮询间隔（毫秒，有效范围 5000–120000）。' },
        debounceMs: { type: 'integer', description: 'avatar_config 防抖等待时间（毫秒，有效范围 0–60000）。' },
        maxWaitMs: { type: 'integer', description: 'avatar_config 最大攒批等待时间（毫秒，有效范围 10000–300000）。' },
        replyToBots: { type: 'boolean', description: '群聊是否响应机器人/应用消息（仅 avatar_add_group / avatar_update_group）。' },
        groupMode: { type: 'string', enum: ['mention', 'keyword', 'all'], description: '群聊触发模式（avatar_add_group / avatar_update_group）。' },
        keywords: { type: 'array', items: { type: 'string' }, description: '群聊关键词列表（groupMode="keyword" 时建议提供非空数组，最多 30 项）。' },
        includeOwnerInitiated: { type: 'boolean', description: 'avatar_resume_all 是否同时恢复本人主动发起的私聊（默认 false，仅恢复 owner_takeover / manual）。' },
        // Skill bindings (personal Avatar only; remote bridge uses native session context)
        avatarDefault: { type: 'array', items: { type: 'string' }, description: 'skill_bind 个人分身默认优先技能列表（技能正文读写/编辑仅在桌面端中控台完成）。' },
      },
      required: ['action'],
    },
    async execute(args, context) {
      const env = await resolveToolEnv(context, harness);
      const action = args.action;
      const isRead = READ_ACTIONS.has(action);
      if (!isRead) {
        assertWriteAllowed(env, `feishu_control.${action}`);
      }

      const svc = controlService;
      if (!svc || typeof svc !== 'object') {
        throw new FeishuError({
          type: 'api',
          subtype: 'unavailable',
          message: '飞书总控服务尚未初始化。',
          retryable: false,
        });
      }

      const currentSessionId = cleanStr(context?.agent?.session?.id);
      const boundedLimit = args.limit != null ? Math.min(100, Math.max(1, args.limit)) : undefined;

      try {
        // ==================== DSH SESSION MANAGEMENT ====================
        if (action === 'session_list') {
          const fn = requireServiceMethod(svc, 'listSessions', action);
          const data = await fn({
            ...(cleanStr(args.query) ? { query: cleanStr(args.query) } : {}),
            includeArchived: args.includeArchived === true,
            includeBlank: args.includeBlank === true,
            ...(boundedLimit != null ? { limit: boundedLimit } : {}),
          });
          const payload = Array.isArray(data) ? { sessions: data } : (data ?? {});
          return renderToolResult({ ok: true, action, ...payload });
        }

        if (action === 'session_state') {
          const sessionId = requireParam(args.sessionId, 'sessionId', action);
          const fn = requireServiceMethod(svc, 'getSessionState', action);
          const state = await fn(sessionId);
          return renderToolResult({ ok: true, action, sessionId, state });
        }

        if (action === 'catalogs') {
          const fn = requireServiceMethod(svc, 'fetchCatalogs', action);
          const catalogs = await fn();
          return renderToolResult({ ok: true, action, catalogs });
        }

        if (action === 'session_create') {
          assertNotReservedPreset(args.agentPreset);
          if (args.model !== undefined) assertValidModelObject(args.model, 'model');
          const fn = requireServiceMethod(svc, 'createBusinessSession', action);
          const initialPrompt = cleanStr(args.initialPrompt);
          const res = await fn({
            ...pickDefined(args, ['workspace', 'workspaceId', 'model', 'reasoningEffort', 'agentPreset', 'permissionPreset']),
            ...(cleanStr(args.title) ? { title: cleanStr(args.title) } : {}),
            focus: args.focus === true,
            ...(initialPrompt ? {
              initialPrompt,
              ...(args.promptMode ? { mode: args.promptMode } : {}),
              requestId: nextControlRequestId(),
            } : {}),
          });
          return renderToolResult({ ok: true, action, ...(res && typeof res === 'object' ? res : { result: res }) });
        }

        if (action === 'session_focus') {
          const prompt = cleanStr(args.prompt);
          if (args.home === true) {
            if (prompt) {
              throw new FeishuError({
                type: 'validation',
                subtype: 'self_prompt_blocked',
                message: '禁止通过 session_focus(home=true) 向总控会话自身递归派发消息。',
                retryable: false,
              });
            }
            const fn = requireServiceMethod(svc, 'goHome', action);
            const res = await fn();
            return renderToolResult(
              { ok: true, action, home: true, ...(res && typeof res === 'object' ? res : { result: res }) },
              '已将飞书遥控焦点切回总控会话。',
            );
          }
          const sessionId = requireParam(args.sessionId, 'sessionId', action);
          if (prompt) {
            await assertNotControlTarget(svc, sessionId, currentSessionId, {
              subtype: 'self_prompt_blocked',
              message: '禁止向总控会话自身递归派发消息。',
            });
          }
          const fn = requireServiceMethod(svc, 'focusSession', action);
          const opts = prompt
            ? { prompt, ...(args.promptMode ? { mode: args.promptMode } : {}), requestId: nextControlRequestId() }
            : {};
          const res = await fn(sessionId, opts);
          return renderToolResult(
            { ok: true, action, sessionId, ...(res && typeof res === 'object' ? res : { result: res }) },
            prompt ? `已切换焦点至会话 ${sessionId} 并派发消息。` : `已切换焦点至会话 ${sessionId}。`,
          );
        }

        if (action === 'session_rename') {
          const sessionId = requireParam(args.sessionId, 'sessionId', action);
          const title = requireParam(args.title, 'title', action);
          const fn = requireServiceMethod(svc, 'renameSession', action);
          const res = await fn(sessionId, title);
          return renderToolResult({ ok: true, action, sessionId, title, ...(res && typeof res === 'object' ? res : {}) });
        }

        if (action === 'session_archive') {
          const sessionId = requireParam(args.sessionId, 'sessionId', action);
          await assertNotControlTarget(svc, sessionId, currentSessionId, {
            subtype: 'cannot_archive_control_session',
            message: '不能归档飞书总控会话（feishu-control）。',
          });
          const fn = requireServiceMethod(svc, 'archiveSession', action);
          const res = args.stopActivity === true
            ? await fn(sessionId, { stopActivity: true })
            : await fn(sessionId);
          return renderToolResult({ ok: true, action, sessionId, ...(res && typeof res === 'object' ? res : {}) });
        }

        if (action === 'session_unarchive') {
          const sessionId = requireParam(args.sessionId, 'sessionId', action);
          const fn = requireServiceMethod(svc, 'unarchiveSession', action);
          const res = await fn(sessionId);
          return renderToolResult({ ok: true, action, sessionId, ...(res && typeof res === 'object' ? res : {}) });
        }

        if (action === 'session_cancel') {
          const sessionId = requireParam(args.sessionId, 'sessionId', action);
          await assertNotControlTarget(svc, sessionId, currentSessionId, {
            subtype: 'self_cancel_blocked',
            message: '不能在总控回合内停止总控会话自身，请直接发送 /停止。',
          });
          const fn = requireServiceMethod(svc, 'cancelSession', action);
          const res = await fn(sessionId);
          return renderToolResult({ ok: true, action, sessionId, ...(res && typeof res === 'object' ? res : {}) });
        }

        if (action === 'session_prompt') {
          const sessionId = requireParam(args.sessionId, 'sessionId', action);
          const prompt = requireParam(args.prompt, 'prompt', action);
          await assertNotControlTarget(svc, sessionId, currentSessionId, {
            subtype: 'self_prompt_blocked',
            message: '禁止通过 session_prompt 向总控会话自身递归派发消息。',
          });
          const fn = requireServiceMethod(svc, 'promptSession', action);
          const requestId = nextControlRequestId();
          const res = await fn(sessionId, prompt, {
            ...(args.promptMode ? { mode: args.promptMode } : {}),
            requestId,
          });
          return renderToolResult(
            { ok: true, action, sessionId, requestId, ...(res && typeof res === 'object' ? res : {}) },
            `已向会话 ${sessionId} 派发消息。`,
          );
        }

        if (action === 'session_config') {
          const sessionId = requireParam(args.sessionId, 'sessionId', action);
          const unsupported = ['workspace', 'workspaceId', 'agentPreset'].filter((k) => args[k] !== undefined);
          if (unsupported.length > 0) {
            throw new FeishuError({
              type: 'validation',
              subtype: 'unsupported_param',
              message: `session_config 不支持修改已有会话的 ${unsupported.join(' / ')}，工作目录与 agentPreset 只能在 session_create 创建会话时指定。`,
              retryable: false,
            });
          }
          if (args.model !== undefined) assertValidModelObject(args.model, 'model');
          const patch = {};
          if (args.model !== undefined) patch.model = args.model;
          if (args.reasoningEffort !== undefined) {
            const eff = cleanStr(args.reasoningEffort);
            if (!eff) {
              throw new FeishuError({
                type: 'validation',
                subtype: 'bad_request',
                message: 'session_config 的 reasoningEffort 不能为空字符串；如需切换模型并重置推理强度，请传入不带 reasoningEffort 的 model 对象。',
                retryable: false,
              });
            }
            patch.reasoningEffort = eff;
          }
          if (args.permissionPreset !== undefined) {
            const perm = cleanStr(args.permissionPreset);
            if (!perm || perm === 'custom') {
              throw new FeishuError({
                type: 'validation',
                subtype: 'bad_request',
                message: 'session_config 的 permissionPreset 必须为有效的可切换预设 ID（不能为空或 "custom"）。',
                retryable: false,
              });
            }
            patch.permissionPreset = perm;
          }
          if (args.planMode !== undefined) {
            await assertNotControlTarget(svc, sessionId, currentSessionId, {
              subtype: 'bad_request',
              message: '飞书总控会话不支持切换计划模式。',
            });
            patch.planMode = args.planMode;
          }
          if (Object.keys(patch).length === 0) {
            throw new FeishuError({
              type: 'validation',
              subtype: 'missing_param',
              message: 'session_config 至少需要提供 model、reasoningEffort、permissionPreset 或 planMode 之一',
              retryable: false,
            });
          }
          const fn = requireServiceMethod(svc, 'updateSessionConfig', action);
          const res = await fn(sessionId, patch);
          return renderToolResult({ ok: true, action, sessionId, ...(res && typeof res === 'object' ? res : {}) });
        }

        // ==================== SYSTEM / APP / BRIDGE ====================
        if (action === 'system_status') {
          const fn = requireServiceMethod(svc, 'getSystemStatus', action);
          const status = await fn();
          return renderToolResult({ ok: true, action, ...(status && typeof status === 'object' ? status : { status }) });
        }

        if (action === 'app_health') {
          const fn = requireServiceMethod(svc, 'probeAppHealth', action);
          const health = await fn({ includeSendAsUser: args.includeSendAsUser !== false });
          return renderToolResult({ ok: true, action, ...(health && typeof health === 'object' ? health : { health }) });
        }

        if (action === 'app_reconnect') {
          const fn = requireServiceMethod(svc, 'reconnectBot', action);
          const res = await fn();
          return renderToolResult({ ok: true, action, ...(res && typeof res === 'object' ? res : { result: res }) });
        }

        if (action === 'bridge_config') {
          assertNotReservedPreset(args.agentPreset);
          if (args.model !== undefined) assertValidModelObject(args.model, 'model');
          if (args.controlModel !== undefined) assertValidModelObject(args.controlModel, 'controlModel');
          const patch = pickDefined(args, [
            'enabled', 'busyMode', 'reactionEnabled', 'reactionEmoji',
            'workspace', 'model', 'clearModel', 'reasoningEffort',
            'agentPreset', 'permissionPreset', 'adminOpenId',
            'controlWorkspace', 'clearControlWorkspace',
            'controlTitle', 'clearControlTitle',
            'controlModel', 'clearControlModel',
            'controlReasoningEffort', 'clearControlReasoningEffort',
            'rebuildControl',
          ]);
          if (Object.keys(patch).length === 0) {
            throw new FeishuError({
              type: 'validation',
              subtype: 'missing_param',
              message: 'bridge_config 至少需要提供一个要更新的配置字段',
              retryable: false,
            });
          }
          const fn = requireServiceMethod(svc, 'updateBridgeConfig', action);
          const res = await fn(patch);
          return renderToolResult({ ok: true, action, ...(res && typeof res === 'object' ? res : { bridge: res }) });
        }

        // ==================== AVATAR MANAGEMENT ====================
        if (action === 'avatar_status') {
          const fn = requireServiceMethod(svc, 'avatarStatus', action);
          const avatar = await fn();
          return renderToolResult({ ok: true, action, avatar });
        }

        if (action === 'avatar_config') {
          assertNotReservedPreset(args.agentPreset);
          if (args.model !== undefined) assertValidModelObject(args.model, 'model');
          const patch = pickDefined(args, [
            'enabled', 'directEnabled', 'excludeMuted',
            'pollIntervalMs', 'debounceMs', 'maxWaitMs',
            'workspace', 'model', 'clearModel', 'reasoningEffort',
            'agentPreset', 'permissionPreset',
          ]);
          if (Object.keys(patch).length === 0) {
            throw new FeishuError({
              type: 'validation',
              subtype: 'missing_param',
              message: 'avatar_config 至少需要提供一个要更新的配置字段',
              retryable: false,
            });
          }
          const fn = requireServiceMethod(svc, 'avatarUpdateConfig', action);
          const avatar = await fn(patch);
          return renderToolResult({ ok: true, action, avatar });
        }

        if (action === 'avatar_poll') {
          const fn = requireServiceMethod(svc, 'avatarPoll', action);
          const res = await fn();
          return renderToolResult({ ok: true, action, ...(res && typeof res === 'object' ? res : { result: res }) });
        }

        if (action === 'avatar_flush') {
          const fn = requireServiceMethod(svc, 'avatarFlush', action);
          const res = await fn(cleanStr(args.chatId) || null);
          return renderToolResult({ ok: true, action, ...(res && typeof res === 'object' ? res : { result: res }) });
        }

        if (action === 'avatar_suspend') {
          const chatId = cleanStr(args.chatId);
          const sessionId = cleanStr(args.sessionId);
          if (!chatId && !sessionId) {
            throw new FeishuError({
              type: 'validation',
              subtype: 'missing_param',
              message: 'avatar_suspend 需要提供 chatId 或 sessionId',
              retryable: false,
            });
          }
          const fn = requireServiceMethod(svc, 'avatarSuspend', action);
          const res = await fn({ ...(chatId ? { chatId } : {}), ...(sessionId ? { sessionId } : {}) });
          return renderToolResult({
            ok: true,
            action,
            ...(res && typeof res === 'object' && 'avatar' in res ? res : { avatar: res }),
          });
        }

        if (action === 'avatar_resume') {
          const chatId = cleanStr(args.chatId);
          const sessionId = cleanStr(args.sessionId);
          if (!chatId && !sessionId) {
            throw new FeishuError({
              type: 'validation',
              subtype: 'missing_param',
              message: 'avatar_resume 需要提供 chatId 或 sessionId',
              retryable: false,
            });
          }
          const fn = requireServiceMethod(svc, 'avatarResume', action);
          const res = await fn({ ...(chatId ? { chatId } : {}), ...(sessionId ? { sessionId } : {}) });
          return renderToolResult({
            ok: true,
            action,
            ...(res && typeof res === 'object' && 'avatar' in res ? res : { avatar: res }),
          });
        }

        if (action === 'avatar_resume_all') {
          const fn = requireServiceMethod(svc, 'avatarResumeAll', action);
          const res = await fn({ includeOwnerInitiated: args.includeOwnerInitiated === true });
          return renderToolResult({ ok: true, action, ...(res && typeof res === 'object' ? res : { result: res }) });
        }

        if (action === 'avatar_discover_groups') {
          const fn = requireServiceMethod(svc, 'avatarDiscoverGroups', action);
          const groupLimit = args.limit != null ? Math.min(50, Math.max(1, args.limit)) : undefined;
          const groups = await fn({
            ...(cleanStr(args.query) ? { query: cleanStr(args.query) } : {}),
            ...(groupLimit != null ? { limit: groupLimit } : {}),
          });
          return renderToolResult({ ok: true, action, groups });
        }

        if (action === 'avatar_add_group') {
          const chatId = requireParam(args.chatId, 'chatId', action);
          const fn = requireServiceMethod(svc, 'avatarAddGroup', action);
          const avatar = await fn({
            chatId,
            title: cleanStr(args.title),
            mode: args.groupMode || 'mention',
            keywords: Array.isArray(args.keywords) ? args.keywords : [],
            replyToBots: args.replyToBots === true,
          });
          return renderToolResult({ ok: true, action, avatar });
        }

        if (action === 'avatar_update_group') {
          const chatId = requireParam(args.chatId, 'chatId', action);
          const patch = {
            ...pickDefined(args, ['title', 'keywords', 'replyToBots']),
            ...(args.groupMode !== undefined ? { mode: args.groupMode } : {}),
          };
          if (Object.keys(patch).length === 0) {
            throw new FeishuError({
              type: 'validation',
              subtype: 'missing_param',
              message: 'avatar_update_group 至少需要提供一个要更新的字段',
              retryable: false,
            });
          }
          const fn = requireServiceMethod(svc, 'avatarUpdateGroup', action);
          const avatar = await fn(chatId, patch);
          return renderToolResult({ ok: true, action, avatar });
        }

        if (action === 'avatar_remove_group') {
          const chatId = requireParam(args.chatId, 'chatId', action);
          const fn = requireServiceMethod(svc, 'avatarRemoveGroup', action);
          const avatar = await fn(chatId);
          return renderToolResult({ ok: true, action, avatar });
        }

        if (action === 'avatar_chat_worker') {
          const chatId = requireParam(args.chatId, 'chatId', action);
          const fn = requireServiceMethod(svc, 'avatarUpdateChatWorker', action);
          if (args.clearWorker === true) {
            const avatar = await fn(chatId, null);
            return renderToolResult({ ok: true, action, chatId, cleared: true, avatar });
          }
          if (!args.worker || typeof args.worker !== 'object' || Array.isArray(args.worker)) {
            throw new FeishuError({
              type: 'validation',
              subtype: 'missing_param',
              message: 'avatar_chat_worker 需要提供 worker 对象，或传 clearWorker: true 清除覆盖',
              retryable: false,
            });
          }
          assertNotReservedPreset(args.worker.agentPreset);
          if (args.worker.model !== undefined && args.worker.model !== null) {
            assertValidModelObject(args.worker.model, 'worker.model');
          }
          const hasWorkerField = Boolean(
            cleanStr(args.worker.workspace)
            || (args.worker.model && cleanStr(args.worker.model.provider) && cleanStr(args.worker.model.model))
            || cleanStr(args.worker.reasoningEffort)
            || cleanStr(args.worker.permissionPreset)
            || cleanStr(args.worker.agentPreset),
          );
          if (!hasWorkerField) {
            throw new FeishuError({
              type: 'validation',
              subtype: 'missing_param',
              message: 'avatar_chat_worker 的 worker 至少需要包含有效的 workspace、model、reasoningEffort、permissionPreset 或 agentPreset 之一；如需清除覆盖请传 clearWorker: true。',
              retryable: false,
            });
          }
          const avatar = await fn(chatId, args.worker);
          return renderToolResult({ ok: true, action, chatId, avatar });
        }

        // ==================== SKILLS ====================
        if (action === 'skill_list') {
          const fn = requireServiceMethod(svc, 'listSkills', action);
          const res = await fn();
          return renderToolResult({ ok: true, action, ...(res && typeof res === 'object' ? res : { skills: res }) });
        }

        if (action === 'skill_bind') {
          if (!Array.isArray(args.avatarDefault)) {
            throw new FeishuError({
              type: 'validation',
              subtype: 'missing_param',
              message: 'skill_bind 需要提供 avatarDefault 数组',
              retryable: false,
            });
          }
          const fn = requireServiceMethod(svc, 'bindSkills', action);
          const res = await fn({ avatarDefault: args.avatarDefault });
          const boundSkills = res && typeof res === 'object' && 'boundSkills' in res ? res.boundSkills : res;
          return renderToolResult({ ok: true, action, boundSkills });
        }

        throw new FeishuError({
          type: 'validation',
          subtype: 'invalid_enum',
          message: `不支持的 feishu_control action: ${action}`,
          retryable: false,
        });
      } catch (err) {
        throw mapControlError(err);
      }
    },
  });
}
