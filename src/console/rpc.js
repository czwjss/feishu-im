/**
 * Layer 4 · Management Console RPC handler, shared Control Service & DSH Host carrier registration.
 *
 * Exposes 8 grouped RPC methods over DSH's authenticated `/api/feishu-im` channel:
 *   1. console.snapshot
 *   2. app.register   (begin | poll | cancel)
 *   3. app.update     (app credentials + optional adminOpenId | clear)
 *   4. app.reconnect
 *   5. app.health     (live bot/API probe + /page/launcher deep links)
 *   6. user.auth      (begin | poll | cancel | refresh | revoke)
 *   7. bridge.manage  (status | config | focus | home | create_session | ensure_control | archive_session | unarchive_session)
 *   8. avatar.manage  (status | config | poll | flush | discover | *_group | chat_worker | session_status | suspend_chat | resume_chat | resume_all)
 *
 * Also exposes:
 *   - `createControlService(...)` shared with the exclusive `feishu_control` tool (strictly omits `clearApp` & `revokeUserAuth`)
 *   - `installConsoleEvents(...)` owner-authenticated lazy SSE push at `/api/feishu-im/events` (`avatar` + `bridge` events)
 */
import { randomUUID } from 'node:crypto';
import {
  buildLauncherUrl,
  buildRegisterAddons,
  loadOfflineScopesSnapshot,
  SCOPE_PRESETS,
} from '../core/scopes.js';
import {
  assertNonControlPreset,
  CONTROL_PRESET_ID,
} from '../core/store.js';
import {
  assertValidCardSkinId,
  listCardSkins,
  normalizeCardSkinId,
  SKIN_PREVIEW_PATH,
} from '../core/card-skins.js';
import { CONTROL_SESSION_TITLE } from '../connectors/control-preset.js';
import {
  extractRawSessionTitle,
  filterVisibleSessions,
} from '../connectors/session-router.js';
import {
  normalizeModelCatalog,
  pickModelFromProjections,
  resolveSessionModelSelection,
} from '../connectors/worker-session.js';

export const RPC_ENDPOINT = 'feishu-im';
export const RPC_PATH = `/api/${RPC_ENDPOINT}`;
export const EVENTS_PATH = `${RPC_PATH}/events`;
export { SKIN_PREVIEW_PATH };

function readCardsConfig(core) {
  return { defaultSkin: normalizeCardSkinId(core?.configStore?.cards?.defaultSkin) };
}

export const RPC_METHODS = Object.freeze({
  CONSOLE_SNAPSHOT: 'console.snapshot',
  APP_REGISTER: 'app.register',
  APP_UPDATE: 'app.update',
  APP_RECONNECT: 'app.reconnect',
  APP_HEALTH: 'app.health',
  USER_AUTH: 'user.auth',
  BRIDGE_MANAGE: 'bridge.manage',
  AVATAR_MANAGE: 'avatar.manage',
});

const KNOWN_ERROR_CODES = new Set([
  'bad-request',
  'not-found',
  'unavailable',
  'reserved_preset',
  'not_configured',
  'session_archived',
  'session_not_found',
  'self_prompt_blocked',
  'invalid_session',
  'app_not_configured',
  'gateway/bad-request',
  'session/not-found',
  'workspace/session-active',
  'session/model-unavailable',
]);

function ok(value) {
  return { ok: true, value };
}

function fail(code, message, details = {}) {
  return { ok: false, error: { code, message, details } };
}

function codedError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function cleanStr(v) {
  return typeof v === 'string' && v.trim() ? v.trim() : '';
}

function stripNestedEffort(model) {
  if (!model || typeof model !== 'object' || model.reasoningEffort === undefined) return model;
  const { reasoningEffort: _dropped, ...rest } = model;
  return rest;
}

function assertValidPermissionPreset(value) {
  if (cleanStr(value) === 'custom') {
    throw codedError('bad-request', '"custom" 为只读派生状态，不能作为权限预设切换目标');
  }
}

function summarizePresets() {
  const catalog = loadOfflineScopesSnapshot();
  const withSend = buildRegisterAddons({ preset: SCOPE_PRESETS.ALL, includeSendAsUser: true, catalog });
  const withoutSend = buildRegisterAddons({ preset: SCOPE_PRESETS.ALL, includeSendAsUser: false, catalog });
  return {
    catalogVersion: catalog.version,
    domainCount: Object.keys(catalog.domains).length,
    items: [
      {
        id: SCOPE_PRESETS.QUICK,
        label: '扫码速配（推荐）',
        desc: '飞书平台默认模板（短二维码），忽略 send_as_user 开关；接入后可一键补开最小租户 + 全量 21 域个人身份权限',
        ignoresSendAsUser: true,
        tenantScopes: 0,
        userScopes: 0,
        userScopesWithoutSendAsUser: 0,
        events: 0,
        callbacks: 0,
      },
      {
        id: SCOPE_PRESETS.ALL,
        label: '全量 21 域',
        desc: '最小机器人遥控权限 + 官方 lark-cli 全量 21 域个人身份权限',
        ignoresSendAsUser: false,
        tenantScopes: withSend.scopes.tenant.length,
        userScopes: withSend.scopes.user.length,
        userScopesWithoutSendAsUser: withoutSend.scopes.user.length,
        events: withSend.events.items.tenant.length,
        callbacks: withSend.callbacks.items.length,
      },
    ],
  };
}

function buildAvatarSessionMap(avatar) {
  const map = new Map();
  const status = avatar?.status?.();
  for (const chat of status?.chats ?? []) {
    if (chat?.sessionId) {
      map.set(chat.sessionId, {
        chatId: chat.chatId,
        suspended: chat.suspended === true,
        suspendReason: chat.suspendReason ?? null,
      });
    }
  }
  return map;
}

function normalizeSessions(rawSessions, {
  archivedIds = new Set(),
  isSessionArchived = null,
  includeArchived = false,
  includeBlank = false,
  controlSessionId = null,
  controlFallbackTitle = CONTROL_SESSION_TITLE,
  activeSessionId = null,
  avatarSessionMap = new Map(),
} = {}) {
  if (!Array.isArray(rawSessions)) {
    return { items: [], archivedCount: 0 };
  }
  const mergedArchivedIds = new Set(archivedIds);
  if (typeof isSessionArchived === 'function') {
    for (const s of rawSessions) {
      const sid = cleanStr(s?.sessionId ?? s?.id);
      if (sid && isSessionArchived(sid) === true) mergedArchivedIds.add(sid);
    }
  }
  const resolvedControlFallback = cleanStr(controlFallbackTitle) || CONTROL_SESSION_TITLE;
  const avatarSessionIds = new Set(avatarSessionMap.keys());
  const { items: visible, archivedCount } = filterVisibleSessions(rawSessions, {
    archivedIds: mergedArchivedIds,
    includeArchived,
    includeBlank,
    controlSessionId,
    activeSessionId,
    avatarSessionIds,
  });
  const items = visible
    .map((s) => {
      const sessionId = cleanStr(s?.sessionId ?? s?.id);
      const isControl = Boolean(controlSessionId && sessionId === controlSessionId);
      const title = extractRawSessionTitle(s) || (isControl ? resolvedControlFallback : sessionId);
      const avatarMeta = avatarSessionMap.get(sessionId) ?? null;
      return {
        sessionId,
        title,
        cwd: cleanStr(s?.cwd) || null,
        updatedAt: s?.updatedAt ?? null,
        running: s?.running === true,
        archived: mergedArchivedIds.has(sessionId),
        isControl,
        isAvatar: Boolean(avatarMeta),
        isFocused: Boolean(activeSessionId && sessionId === activeSessionId),
        ...(avatarMeta ? {
          avatarChatId: avatarMeta.chatId,
          avatarSuspended: avatarMeta.suspended,
          avatarSuspendReason: avatarMeta.suspendReason,
        } : {}),
      };
    })
    .sort((a, b) => (Number(new Date(b.updatedAt)) || 0) - (Number(new Date(a.updatedAt)) || 0));
  return { items, archivedCount };
}

function filterWorkerAgentPresets(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter((p) => {
    const id = cleanStr(p?.id ?? p?.value ?? p?.name);
    return id && id !== CONTROL_PRESET_ID;
  });
}

function buildLauncherLinks(app, { includeSendAsUser = true } = {}) {
  if (!app?.appId) return null;
  const catalog = loadOfflineScopesSnapshot();
  const withSend = buildLauncherUrl({
    brand: app.brand,
    appId: app.appId,
    addons: buildRegisterAddons({ preset: SCOPE_PRESETS.ALL, includeSendAsUser: true, catalog }),
  });
  const withoutSend = buildLauncherUrl({
    brand: app.brand,
    appId: app.appId,
    addons: buildRegisterAddons({ preset: SCOPE_PRESETS.ALL, includeSendAsUser: false, catalog }),
  });
  return {
    all: includeSendAsUser ? withSend : withoutSend,
    allWithoutSendAsUser: withoutSend,
  };
}

function normalizeBridgeControlRequestId() {
  return `feishu-bridge-ctrl-${randomUUID()}`;
}

function normalizeAvatarTarget(target) {
  if (typeof target === 'string') return { chatId: cleanStr(target), sessionId: '' };
  return {
    chatId: cleanStr(target?.chatId),
    sessionId: cleanStr(target?.sessionId),
  };
}

function readRouterState(router) {
  const st = router?.state ?? {};
  const controlSessionId = cleanStr(st.controlSessionId ?? router?.controlSessionId) || null;
  const activeSessionId = cleanStr(st.activeSessionId ?? router?.activeSessionId) || null;
  return {
    adminChatId: cleanStr(st.adminChatId ?? router?.adminChatId) || null,
    controlSessionId,
    activeSessionId,
    activeSessionTitle: cleanStr(st.activeSessionTitle) || null,
    activeIsControl: Boolean(activeSessionId && controlSessionId && activeSessionId === controlSessionId),
    updatedAt: st.updatedAt ?? null,
    lastActiveAt: st.lastActiveAt ?? null,
  };
}

/**
 * Shared control service injected into BOTH `createConsoleRpcHandler` (Layer 4) and
 * the exclusive `feishu_control` tool (Layer 2).
 *
 * Security invariant: strictly EXCLUDES `clearApp` and `revokeUserAuth` (those stay
 * solely inside authenticated HTTP Console RPC handlers).
 */
export function createControlService({
  core,
  connectors,
  listAgentPresets = null,
  version = '0.3.1',
  logger = console,
}) {
  const requireHarness = () => {
    if (!connectors?.harness?.available) {
      throw codedError('unavailable', 'DSH Harness 服务当前不可用');
    }
    return connectors.harness;
  };

  const requireRouter = () => {
    if (!connectors?.router) {
      throw codedError('unavailable', '遥控通道路由模块未加载');
    }
    return connectors.router;
  };

  const requireAvatar = () => {
    if (!connectors?.avatar) {
      throw codedError('unavailable', '分身轮询模块未加载');
    }
    return connectors.avatar;
  };

  const resolveAdminInfo = () => {
    const manual = cleanStr(core.configStore.app?.adminOpenId);
    const resolved = typeof core.resolveAdmin === 'function'
      ? core.resolveAdmin()
      : (typeof core.configStore.resolveAdmin === 'function'
        ? core.configStore.resolveAdmin(core.userAuth)
        : null);
    if (resolved && typeof resolved === 'object') {
      const openId = cleanStr(resolved.openId);
      const source = resolved.source === 'user_auth' || resolved.source === 'manual' ? resolved.source : 'none';
      return {
        adminOpenId: manual,
        resolvedAdminOpenId: openId,
        openId,
        source,
      };
    }
    const auth = core.userAuth?.status?.();
    const userOpenId = auth?.authorized === true ? cleanStr(auth?.user?.openId) : '';
    if (userOpenId) {
      return { adminOpenId: manual, resolvedAdminOpenId: userOpenId, openId: userOpenId, source: 'user_auth' };
    }
    if (manual) {
      return { adminOpenId: manual, resolvedAdminOpenId: manual, openId: manual, source: 'manual' };
    }
    return { adminOpenId: '', resolvedAdminOpenId: '', openId: '', source: 'none' };
  };

  const getBridgeStatus = () => {
    const cfg = core.configStore.bridge ?? {
      enabled: true,
      busyMode: 'queue',
      reactionEnabled: true,
      reactionEmoji: 'Typing',
      workspace: null,
      model: null,
      reasoningEffort: null,
      agentPreset: null,
      permissionPreset: null,
      controlWorkspace: null,
      controlTitle: null,
    };
    return {
      ...cfg,
      ...readRouterState(connectors?.router),
    };
  };

  const ensureBotStartedIfReady = async () => {
    if (!connectors?.bot) return;
    if (!core.configStore.app || core.configStore.bridge?.enabled === false) return;
    const botStatus = connectors.bot.getStatus();
    if (botStatus.state === 'stopped' || botStatus.state === 'unconfigured') {
      await connectors.bot.start().catch((err) => {
        logger.warn?.('[feishu-im] auto-start bridge failed:', err?.message);
      });
    }
  };

  const listSessions = async ({ query = '', includeArchived = false, includeBlank = false, limit = 50 } = {}) => {
    const rState = readRouterState(connectors?.router);
    if (!connectors?.harness?.available) {
      return {
        items: [],
        total: 0,
        archivedCount: 0,
        activeSessionId: rState.activeSessionId,
        controlSessionId: rState.controlSessionId,
      };
    }
    const [rawSessions, baseline] = await Promise.all([
      connectors.harness.listSessions().catch(() => []),
      connectors.harness.workspaceBaseline().catch(() => ({ items: [] })),
    ]);
    const archivedIds = new Set(Array.isArray(baseline?.archivedSessionIds) ? baseline.archivedSessionIds : []);
    const avatarSessionMap = buildAvatarSessionMap(connectors?.avatar);
    const normalized = normalizeSessions(rawSessions, {
      archivedIds,
      isSessionArchived: typeof connectors.harness.isSessionArchived === 'function'
        ? (sid) => connectors.harness.isSessionArchived(sid)
        : null,
      includeArchived: includeArchived === true,
      includeBlank: includeBlank === true,
      controlSessionId: rState.controlSessionId,
      controlFallbackTitle: cleanStr(core.configStore.bridge?.controlTitle) || CONTROL_SESSION_TITLE,
      activeSessionId: rState.activeSessionId,
      avatarSessionMap,
    });
    let items = normalized.items;
    const q = cleanStr(query).toLowerCase();
    if (q) {
      items = items.filter((s) => (
        s.title.toLowerCase().includes(q)
        || s.sessionId.toLowerCase().includes(q)
        || (s.cwd ? s.cwd.toLowerCase().includes(q) : false)
      ));
    }
    const total = items.length;
    const cap = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.min(200, Math.floor(Number(limit))) : 50;
    return {
      items: items.slice(0, cap),
      total,
      archivedCount: normalized.archivedCount,
      activeSessionId: rState.activeSessionId,
      controlSessionId: rState.controlSessionId,
    };
  };

  const fetchCatalogs = async () => {
    const harness = connectors?.harness;
    if (!harness?.available) {
      return {
        sessions: [],
        workspaces: [],
        models: [],
        defaultModel: null,
        permissionPresets: [],
        agentPresets: [],
      };
    }
    const [rawSessions, workspaceBaseline, modelCatalog, permCatalog] = await Promise.all([
      harness.listSessions().catch(() => []),
      harness.workspaceBaseline().catch(() => ({ items: [] })),
      (typeof harness.getModelCatalog === 'function' ? harness.getModelCatalog() : harness.modelCatalog()).catch(() => null),
      (typeof harness.permissionCatalog === 'function'
        ? harness.permissionCatalog()
        : harness.invoke('permissionPresets', 'catalog', {})).catch(() => null),
    ]);

    let agentPresets = [];
    if (typeof listAgentPresets === 'function') {
      try {
        agentPresets = filterWorkerAgentPresets(await listAgentPresets());
      } catch {}
    }

    const rState = readRouterState(connectors?.router);
    const archivedIds = new Set(Array.isArray(workspaceBaseline?.archivedSessionIds) ? workspaceBaseline.archivedSessionIds : []);
    const avatarSessionMap = buildAvatarSessionMap(connectors?.avatar);
    const normalized = normalizeSessions(rawSessions, {
      archivedIds,
      isSessionArchived: typeof harness.isSessionArchived === 'function'
        ? (sid) => harness.isSessionArchived(sid)
        : null,
      includeArchived: false,
      includeBlank: false,
      controlSessionId: rState.controlSessionId,
      controlFallbackTitle: cleanStr(core.configStore.bridge?.controlTitle) || CONTROL_SESSION_TITLE,
      activeSessionId: rState.activeSessionId,
      avatarSessionMap,
    });
    const workspaces = Array.isArray(workspaceBaseline?.items) ? workspaceBaseline.items : [];
    const models = normalizeModelCatalog(modelCatalog);
    const defaultModel = modelCatalog?.default ?? null;
    const permissionPresets = Array.isArray(permCatalog?.options) ? permCatalog.options : [];

    return {
      sessions: normalized.items,
      workspaces,
      models,
      defaultModel,
      permissionPresets,
      agentPresets,
    };
  };

  const getSessionState = async (sessionId) => {
    const sid = cleanStr(sessionId);
    if (!sid) throw codedError('bad-request', '缺少 sessionId');
    const harness = requireHarness();
    const statePromise = typeof harness.getSessionState === 'function'
      ? harness.getSessionState(sid)
      : harness.invoke('session', 'state', { request: { sessionId: sid } });
    const projPromise = typeof harness.getSessionProjections === 'function'
      ? harness.getSessionProjections(sid).catch(() => null)
      : Promise.resolve(null);
    const [state, proj] = await Promise.all([statePromise, projPromise]);
    if (!proj || typeof proj !== 'object') return state;
    return {
      ...(state && typeof state === 'object' ? state : { value: state }),
      config: {
        title: cleanStr(proj.title) || null,
        workingDirectory: cleanStr(proj.workingDirectory) || null,
        agentPreset: cleanStr(proj.agentPreset) || null,
        model: pickModelFromProjections(proj),
        permissionPreset: cleanStr(proj.permissions?.currentValue) || null,
        planActive: proj.plan?.active === true,
      },
    };
  };

  const promptSession = async (sessionId, prompt, { mode = 'queue', requestId } = {}) => {
    const sid = cleanStr(sessionId);
    const text = cleanStr(prompt);
    if (!sid) throw codedError('bad-request', '缺少 sessionId');
    if (!text) throw codedError('bad-request', '缺少 prompt 内容');
    if (connectors?.router?.isControlSession?.(sid) || (readRouterState(connectors?.router).controlSessionId === sid)) {
      throw codedError('self_prompt_blocked', '禁止向飞书总控会话递归发送 prompt');
    }
    const harness = requireHarness();
    const reqId = cleanStr(requestId) || normalizeBridgeControlRequestId();
    const deliveryMode = mode === 'steer' ? 'steer' : 'queue';
    await harness.prompt(sid, [{ type: 'text', text }], { mode: deliveryMode, requestId: reqId });
    return { sessionId: sid, accepted: true, mode: deliveryMode, requestId: reqId };
  };

  const resolveWorkspacePath = async (workspace, cwd, workspaceId) => {
    const direct = cleanStr(workspace) || cleanStr(cwd);
    if (direct) return direct;
    const wid = cleanStr(workspaceId);
    if (!wid || !connectors?.harness?.available) return undefined;
    const baseline = await connectors.harness.workspaceBaseline().catch(() => null);
    const hit = (baseline?.items ?? []).find((w) => (
      w?.id === wid || w?.workspaceId === wid || w?.path === wid || w?.rootPath === wid
    ));
    return cleanStr(hit?.path ?? hit?.rootPath) || undefined;
  };

  const createBusinessSession = async (opts = {}) => {
    if (opts?.agentPreset !== undefined && opts.agentPreset !== null) {
      assertNonControlPreset(opts.agentPreset);
    }
    assertValidPermissionPreset(opts?.permissionPreset);
    const router = requireRouter();
    const workspace = await resolveWorkspacePath(opts?.workspace, opts?.cwd, opts?.workspaceId);
    const rawWorkspaceId = cleanStr(opts?.workspaceId);
    // Intentional default difference: Console RPC/UI focuses the newly created session (`true`),
    // while `feishu_control(action="session_create")` defaults `focus` to `false` to avoid hijacking the remote chat turn mid-delegation.
    const focus = opts?.focus !== false;
    const created = await router.createBusinessSession({
      ...(cleanStr(opts?.title) ? { title: cleanStr(opts.title) } : {}),
      ...(workspace ? { workspace } : (rawWorkspaceId ? { workspaceId: rawWorkspaceId } : {})),
      ...(opts?.model !== undefined ? { model: opts.model } : {}),
      ...(opts?.reasoningEffort !== undefined ? { reasoningEffort: opts.reasoningEffort } : {}),
      ...(opts?.agentPreset !== undefined ? { agentPreset: opts.agentPreset } : {}),
      ...(opts?.permissionPreset !== undefined ? { permissionPreset: opts.permissionPreset } : {}),
      focus,
    });
    const sessionId = typeof created === 'string' ? created : cleanStr(created?.sessionId);
    const initialPrompt = cleanStr(opts?.initialPrompt);
    let promptResult = null;
    if (initialPrompt && sessionId) {
      promptResult = await promptSession(sessionId, initialPrompt, { mode: opts?.mode, requestId: opts?.requestId });
    }
    return {
      ...(created && typeof created === 'object' ? created : {}),
      sessionId,
      focused: focus,
      prompted: Boolean(promptResult),
      ...(promptResult ? { requestId: promptResult.requestId } : {}),
      bridge: getBridgeStatus(),
    };
  };

  const focusSession = async (sessionId, { prompt = '', mode = 'queue', title = null, verify = true, requestId } = {}) => {
    const sid = cleanStr(sessionId);
    if (!sid) throw codedError('bad-request', '缺少 sessionId');
    const cleanPrompt = cleanStr(prompt);
    if (cleanPrompt && (connectors?.router?.isControlSession?.(sid) || readRouterState(connectors?.router).controlSessionId === sid)) {
      throw codedError('self_prompt_blocked', '禁止在切换至飞书总控会话时递归发送 prompt');
    }
    const router = requireRouter();
    await router.focusSession(sid, { ...(cleanStr(title) ? { title: cleanStr(title) } : {}), verify });
    let promptResult = null;
    if (cleanPrompt) {
      promptResult = await promptSession(sid, cleanPrompt, { mode, requestId });
    }
    const bridge = getBridgeStatus();
    return {
      activeSessionId: bridge.activeSessionId,
      isControl: bridge.activeIsControl,
      prompted: Boolean(promptResult),
      ...(promptResult ? { requestId: promptResult.requestId } : {}),
      bridge,
    };
  };

  const goHome = async ({ forceNew = false } = {}) => {
    const router = requireRouter();
    const res = typeof router.focusControl === 'function'
      ? await router.focusControl({ forceNew: forceNew === true })
      : await router.ensureControlSession({ forceNew: forceNew === true });
    const bridge = getBridgeStatus();
    const controlSessionId = (typeof res === 'string' ? res : cleanStr(res?.sessionId ?? res?.controlSessionId))
      || bridge.controlSessionId;
    return {
      controlSessionId,
      activeSessionId: bridge.activeSessionId || controlSessionId,
      isControl: true,
      bridge,
    };
  };

  const ensureControlSession = async ({
    forceNew = false,
    workspace,
    cwd,
    title,
  } = {}) => {
    const router = requireRouter();
    const res = await router.ensureControlSession({
      forceNew: forceNew === true,
      ...(workspace !== undefined ? { workspace } : {}),
      ...(cwd !== undefined ? { cwd } : {}),
      ...(title !== undefined ? { title } : {}),
    });
    const bridge = getBridgeStatus();
    const controlSessionId = (typeof res === 'string' ? res : cleanStr(res?.sessionId ?? res?.controlSessionId))
      || bridge.controlSessionId;
    return {
      controlSessionId,
      activeSessionId: bridge.activeSessionId,
      bridge,
    };
  };

  const renameSession = async (sessionId, title) => {
    const sid = cleanStr(sessionId);
    const cleanTitle = cleanStr(title);
    if (!sid) throw codedError('bad-request', '缺少 sessionId');
    if (!cleanTitle) throw codedError('bad-request', '缺少新标题');
    const harness = requireHarness();
    const updated = await harness.renameSession(sid, cleanTitle);
    const finalTitle = updated || cleanTitle;
    await connectors?.router?.updateActiveTitle?.(sid, finalTitle);
    return { sessionId: sid, title: finalTitle };
  };

  const archiveSession = async (sessionId, { stopActivity = false } = {}) => {
    const sid = cleanStr(sessionId);
    if (!sid) throw codedError('bad-request', '缺少 sessionId');
    const rState = readRouterState(connectors?.router);
    if (connectors?.router?.isControlSession?.(sid) || (rState.controlSessionId && sid === rState.controlSessionId)) {
      throw codedError('bad-request', '不能归档飞书总控会话');
    }
    const harness = requireHarness();
    if (typeof harness.archiveSession === 'function') {
      await harness.archiveSession(sid, { stopActivity: stopActivity === true });
    } else {
      await harness.invoke('workspace', 'archiveSession', {
        request: { sessionId: sid, ...(stopActivity ? { stopActivity: true } : {}) },
      });
    }
    await connectors?.router?.handleSessionArchived?.(sid);
    await connectors?.avatar?.detachArchivedSession?.(sid);
    return { sessionId: sid, archived: true, bridge: getBridgeStatus() };
  };

  const unarchiveSession = async (sessionId) => {
    const sid = cleanStr(sessionId);
    if (!sid) throw codedError('bad-request', '缺少 sessionId');
    const harness = requireHarness();
    if (typeof harness.unarchiveSession === 'function') {
      await harness.unarchiveSession(sid);
    } else {
      await harness.invoke('workspace', 'unarchiveSession', { request: { sessionId: sid } });
    }
    return { sessionId: sid, archived: false };
  };

  const cancelSession = async (sessionId) => {
    const sid = cleanStr(sessionId);
    if (!sid) throw codedError('bad-request', '缺少 sessionId');
    const harness = requireHarness();
    await harness.cancel(sid);
    return { sessionId: sid, cancelled: true };
  };

  const updateSessionConfig = async (sessionId, { model, reasoningEffort, permissionPreset, planMode } = {}) => {
    const sid = cleanStr(sessionId);
    if (!sid) throw codedError('bad-request', '缺少 sessionId');
    const harness = requireHarness();
    const rawSelection = {};
    if (model !== undefined) {
      if (!model || typeof model !== 'object' || Array.isArray(model)) {
        throw codedError('bad-request', 'model 必须为包含 provider 和 model 的对象');
      }
      const provider = cleanStr(model.provider);
      const modelId = cleanStr(model.model);
      if (!provider || !modelId) {
        throw codedError('bad-request', 'model 必须同时包含非空的 provider 和 model');
      }
      rawSelection.provider = provider;
      rawSelection.model = modelId;
      if (cleanStr(model.reasoningEffort)) rawSelection.reasoningEffort = cleanStr(model.reasoningEffort);
    }
    const cleanEffort = cleanStr(reasoningEffort);
    if (cleanEffort) rawSelection.reasoningEffort = cleanEffort;

    const cleanPerm = cleanStr(permissionPreset);
    assertValidPermissionPreset(cleanPerm);

    const hasPlanMode = typeof planMode === 'boolean';
    if (hasPlanMode && (connectors?.router?.isControlSession?.(sid) || readRouterState(connectors?.router).controlSessionId === sid)) {
      throw codedError('bad-request', '飞书总控会话不支持切换计划模式');
    }

    if (Object.keys(rawSelection).length === 0 && !cleanPerm && !hasPlanMode) {
      throw codedError('bad-request', 'session_config 至少需要提供有效的 model、reasoningEffort、permissionPreset 或 planMode');
    }

    let appliedModel = null;
    if (Object.keys(rawSelection).length > 0) {
      const resolved = await resolveSessionModelSelection(harness, sid, rawSelection);
      if (!resolved) {
        throw codedError('bad-request', '无法解析会话当前模型，单独修改 reasoningEffort 时请同时提供 model: { provider, model }');
      }
      await harness.selectModel(sid, resolved);
      appliedModel = resolved;
    }
    if (cleanPerm) {
      if (typeof harness.setPermissionPreset === 'function') {
        await harness.setPermissionPreset(sid, cleanPerm, { silent: true });
      } else {
        await harness.setPermission(sid, cleanPerm, { silent: true });
      }
    }
    if (hasPlanMode) {
      if (typeof harness.executeCommand !== 'function') {
        throw codedError('unavailable', '当前 DSH Harness 不支持切换计划模式');
      }
      const res = await harness.executeCommand(sid, planMode ? '/plan' : '/plan off');
      if (res?.kind === 'error') {
        throw codedError('bad-request', res.text || '计划模式切换失败');
      }
    }
    return {
      sessionId: sid,
      ...(appliedModel ? { model: appliedModel } : {}),
      ...(cleanPerm ? { permissionPreset: cleanPerm } : {}),
      ...(hasPlanMode ? { planActive: planMode } : {}),
    };
  };

  const getSystemStatus = async () => {
    const hasSecret = await core.configStore.resolveSecret().then(Boolean).catch(() => false);
    return {
      version,
      app: core.configStore.app,
      hasSecret,
      admin: resolveAdminInfo(),
      bot: connectors?.bot?.getStatus?.() ?? null,
      bridge: getBridgeStatus(),
      cards: readCardsConfig(core),
      skins: core.skins?.list?.() ?? listCardSkins(),
      userAuth: core.userAuth.status(),
      avatar: connectors?.avatar?.status?.() ?? null,
    };
  };

  const probeAppHealth = async ({ includeSendAsUser = true } = {}) => {
    const app = core.configStore.app;
    const hasSecret = Boolean(await core.configStore.resolveSecret().catch(() => null));
    let apiOk = false;
    let apiError = null;
    let botInfo = null;

    if (app && hasSecret) {
      try {
        const res = await core.client.request({
          method: 'GET',
          path: '/open-apis/bot/v3/info',
          identity: 'bot',
        });
        botInfo = res?.bot ?? res?.data?.bot ?? null;
        apiOk = true;
        if (botInfo && (botInfo.app_name || botInfo.open_id)) {
          const appPatch = {};
          if (botInfo.app_name && botInfo.app_name !== app.botName) appPatch.botName = botInfo.app_name;
          if (botInfo.open_id && botInfo.open_id !== app.botOpenId) appPatch.botOpenId = botInfo.open_id;
          if (Object.keys(appPatch).length > 0) {
            await core.configStore.saveApp(appPatch).catch(() => undefined);
          }
        }
      } catch (err) {
        apiOk = false;
        apiError = err?.message || String(err);
      }
    }

    const latestApp = core.configStore.app;
    return {
      configured: Boolean(latestApp && hasSecret),
      apiOk,
      apiError,
      botInfo,
      app: latestApp,
      admin: resolveAdminInfo(),
      bot: connectors?.bot?.getStatus?.() ?? null,
      userAuth: core.userAuth.status(),
      launcherUrls: buildLauncherLinks(latestApp, { includeSendAsUser: includeSendAsUser !== false }),
    };
  };

  const reconnectBot = async () => {
    if (!connectors?.bot) throw codedError('unavailable', '遥控通道模块未加载');
    if (core.configStore.bridge?.enabled === false) {
      throw codedError('bad-request', '遥控通道已暂停，请先开启总开关再重连');
    }
    await connectors.bot.reconnect();
    return { bot: connectors.bot.getStatus() };
  };

  const updateBridgeConfig = async (input = {}) => {
    if (Object.hasOwn(input, 'agentPreset') && input.agentPreset !== null) {
      assertNonControlPreset(input.agentPreset);
    }
    if (Object.hasOwn(input, 'permissionPreset')) {
      assertValidPermissionPreset(input.permissionPreset);
    }
    const nextDefaultCardSkin = Object.hasOwn(input, 'defaultCardSkin')
      ? assertValidCardSkinId(input.defaultCardSkin, { fieldName: 'defaultCardSkin' })
      : undefined;
    const prevBridge = core.configStore.bridge ?? {};
    const bridgePatch = {};
    const fields = [
      'enabled', 'busyMode', 'reactionEnabled', 'reactionEmoji',
      'workspace', 'model', 'reasoningEffort', 'agentPreset', 'permissionPreset',
      'controlWorkspace', 'controlTitle',
    ];
    for (const key of fields) {
      if (Object.hasOwn(input, key)) bridgePatch[key] = input[key];
    }
    if (input.clearModel === true) {
      bridgePatch.model = null;
      if (!Object.hasOwn(input, 'reasoningEffort')) bridgePatch.reasoningEffort = null;
    } else if (Object.hasOwn(bridgePatch, 'reasoningEffort') && !cleanStr(bridgePatch.reasoningEffort)) {
      bridgePatch.reasoningEffort = null;
      const baseBizModel = Object.hasOwn(bridgePatch, 'model') ? bridgePatch.model : prevBridge.model;
      if (baseBizModel && typeof baseBizModel === 'object' && baseBizModel.reasoningEffort !== undefined) {
        bridgePatch.model = stripNestedEffort(baseBizModel);
      }
    }
    if (input.clearControlWorkspace === true) bridgePatch.controlWorkspace = null;
    if (input.clearControlTitle === true) bridgePatch.controlTitle = null;

    if (Object.keys(bridgePatch).length > 0) {
      await core.configStore.saveBridge(bridgePatch);
    }
    if (nextDefaultCardSkin !== undefined && nextDefaultCardSkin !== readCardsConfig(core).defaultSkin) {
      await core.configStore.saveCards({ defaultSkin: nextDefaultCardSkin });
    }

    if (Object.hasOwn(input, 'adminOpenId')) {
      const nextAdmin = cleanStr(input.adminOpenId);
      if (core.configStore.app) {
        await core.configStore.saveApp({ adminOpenId: nextAdmin });
      } else if (nextAdmin) {
        throw codedError('bad-request', '请先接入飞书应用，再设置回退管理员 Open ID');
      }
    }

    if (core.configStore.bridge?.enabled === false) {
      await connectors?.bot?.stop?.().catch(() => undefined);
    } else if (core.configStore.app) {
      connectors?.bot?.syncPolicy?.();
      await ensureBotStartedIfReady();
    } else {
      connectors?.bot?.syncPolicy?.();
    }

    const nextBridge = core.configStore.bridge ?? {};
    let rebuiltControl = false;
    let controlWorkspaceRequiresRebuild = false;
    if (input.rebuildControl === true) {
      const router = requireRouter();
      await router.ensureControlSession({ forceNew: true });
      rebuiltControl = true;
    } else {
      const controlSid = readRouterState(connectors?.router).controlSessionId;
      const harness = connectors?.harness;
      if (controlSid && harness?.available && !harness.isSessionArchived?.(controlSid)) {
        if (
          Object.hasOwn(bridgePatch, 'controlWorkspace')
          && (cleanStr(prevBridge.controlWorkspace) || null) !== (cleanStr(nextBridge.controlWorkspace) || null)
        ) {
          controlWorkspaceRequiresRebuild = true;
        }
        const prevTitle = cleanStr(prevBridge.controlTitle) || CONTROL_SESSION_TITLE;
        const nextTitle = cleanStr(nextBridge.controlTitle) || CONTROL_SESSION_TITLE;
        if (Object.hasOwn(bridgePatch, 'controlTitle') && nextTitle !== prevTitle) {
          await harness.renameSession?.(controlSid, nextTitle).catch(() => undefined);
          await connectors?.router?.updateActiveTitle?.(controlSid, nextTitle).catch(() => undefined);
        }
      }
    }

    const bridge = getBridgeStatus();
    return {
      bridge,
      cards: readCardsConfig(core),
      bot: connectors?.bot?.getStatus?.() ?? null,
      admin: resolveAdminInfo(),
      app: core.configStore.app,
      ...(rebuiltControl ? { controlSessionId: bridge.controlSessionId, rebuiltControl: true } : {}),
      ...(controlWorkspaceRequiresRebuild ? { controlWorkspaceRequiresRebuild: true } : {}),
    };
  };

  const avatarUpdateConfig = async (input = {}) => {
    const avatar = requireAvatar();
    const flatWorkerKeys = ['workspace', 'model', 'reasoningEffort', 'agentPreset', 'permissionPreset'];
    const hasFlatWorker = flatWorkerKeys.some((k) => Object.hasOwn(input, k)) || input.clearModel === true;
    let workerPatch = input.worker && typeof input.worker === 'object' ? { ...input.worker } : undefined;
    if (hasFlatWorker) {
      workerPatch = { ...(workerPatch ?? {}) };
      for (const k of flatWorkerKeys) {
        if (Object.hasOwn(input, k)) workerPatch[k] = input[k];
      }
      if (input.clearModel === true) {
        workerPatch.model = null;
        if (!Object.hasOwn(input, 'reasoningEffort') && !Object.hasOwn(input.worker ?? {}, 'reasoningEffort')) {
          workerPatch.reasoningEffort = null;
        }
      }
    }
    if (workerPatch && Object.hasOwn(workerPatch, 'reasoningEffort') && !cleanStr(workerPatch.reasoningEffort)) {
      workerPatch.reasoningEffort = null;
      const baseAvatarModel = Object.hasOwn(workerPatch, 'model')
        ? workerPatch.model
        : avatar.status?.()?.worker?.model;
      if (baseAvatarModel && typeof baseAvatarModel === 'object' && baseAvatarModel.reasoningEffort !== undefined) {
        workerPatch.model = stripNestedEffort(baseAvatarModel);
      }
    }
    if (workerPatch && Object.hasOwn(workerPatch, 'agentPreset') && workerPatch.agentPreset !== null) {
      assertNonControlPreset(workerPatch.agentPreset);
    }
    if (workerPatch && Object.hasOwn(workerPatch, 'permissionPreset')) {
      assertValidPermissionPreset(workerPatch.permissionPreset);
    }
    const patch = { ...input };
    delete patch.clearModel;
    for (const k of flatWorkerKeys) delete patch[k];
    if (workerPatch) patch.worker = workerPatch;
    if (Object.hasOwn(patch, 'skin')) {
      patch.skin = assertValidCardSkinId(patch.skin, { fieldName: 'skin' });
    }
    return avatar.updateConfig(patch);
  };

  const avatarUpdateChatWorker = async (chatId, worker) => {
    const avatar = requireAvatar();
    const nextWorker = worker && typeof worker === 'object' ? { ...worker } : null;
    if (nextWorker) {
      if (Object.hasOwn(nextWorker, 'agentPreset') && nextWorker.agentPreset !== null) {
        assertNonControlPreset(nextWorker.agentPreset);
      }
      if (Object.hasOwn(nextWorker, 'permissionPreset')) {
        assertValidPermissionPreset(nextWorker.permissionPreset);
      }
      if (Object.hasOwn(nextWorker, 'reasoningEffort') && !cleanStr(nextWorker.reasoningEffort)) {
        nextWorker.reasoningEffort = null;
        const existingChat = avatar.status?.()?.chats?.find?.((c) => c?.chatId === chatId);
        const baseModel = Object.hasOwn(nextWorker, 'model')
          ? nextWorker.model
          : existingChat?.worker?.model;
        if (baseModel && typeof baseModel === 'object' && baseModel.reasoningEffort !== undefined) {
          nextWorker.model = stripNestedEffort(baseModel);
        }
      }
    }
    return avatar.updateChatWorker(chatId, nextWorker);
  };

  return {
    resolveAdminInfo,
    fetchCatalogs,
    listSessions,
    getSessionState,
    createBusinessSession,
    focusSession,
    goHome,
    ensureControlSession,
    renameSession,
    archiveSession,
    unarchiveSession,
    cancelSession,
    promptSession,
    updateSessionConfig,
    getSystemStatus,
    probeAppHealth,
    reconnectBot,
    getBridgeStatus,
    updateBridgeConfig,
    avatarStatus: () => requireAvatar().status(),
    avatarUpdateConfig,
    avatarPoll: async ({ forceAll = true } = {}) => {
      const avatar = requireAvatar();
      const result = await avatar.pollOnce({ forceAll: forceAll !== false });
      return { result, avatar: avatar.status() };
    },
    avatarFlush: async (chatId = null) => {
      const avatar = requireAvatar();
      const result = await avatar.flush(cleanStr(chatId) || null);
      return { result, avatar: avatar.status() };
    },
    avatarSuspend: async (target) => {
      const avatar = requireAvatar();
      const norm = normalizeAvatarTarget(target);
      if (!norm.chatId && !norm.sessionId) throw codedError('bad-request', '缺少 chatId 或 sessionId');
      return avatar.suspendChat(norm);
    },
    avatarResume: async (target) => {
      const avatar = requireAvatar();
      const norm = normalizeAvatarTarget(target);
      if (!norm.chatId && !norm.sessionId) throw codedError('bad-request', '缺少 chatId 或 sessionId');
      return avatar.resumeChat(norm);
    },
    avatarResumeAll: async () => (
      requireAvatar().resumeAllSuspended()
    ),
    avatarDiscoverGroups: async ({ query = '', limit } = {}) => (
      requireAvatar().discoverGroups({ query: cleanStr(query), limit })
    ),
    avatarAddGroup: async (input = {}) => (
      requireAvatar().addGroup({
        chatId: input.chatId,
        title: cleanStr(input.title),
        mode: cleanStr(input.mode) || 'mention',
        keywords: Array.isArray(input.keywords) ? input.keywords : [],
        replyToBots: input.replyToBots === true,
      })
    ),
    avatarUpdateGroup: async (chatId, patch = {}) => requireAvatar().updateGroup(chatId, patch),
    avatarRemoveGroup: async (chatId) => requireAvatar().removeGroup(chatId),
    avatarUpdateChatWorker,
    avatarUpdateChatSkin: async (chatId, skin) => requireAvatar().updateChatSkin(chatId, skin),
    avatarCreateSession: async (chatId) => requireAvatar().createSession(chatId),
  };
}

function mapKnownError(err) {
  if (err && typeof err.code === 'string' && KNOWN_ERROR_CODES.has(err.code)) {
    return fail(err.code, err.message || err.code);
  }
  return null;
}

export function createConsoleRpcHandler({
  core,
  connectors,
  controlService = null,
  listAgentPresets = null,
  version = '0.3.1',
  logger = console,
}) {
  const svc = controlService ?? createControlService({
    core,
    connectors,
    listAgentPresets,
    version,
    logger,
  });

  async function ensureBotStartedIfReady() {
    if (!core.configStore.app || core.configStore.bridge?.enabled === false) return;
    const botStatus = connectors?.bot?.getStatus?.();
    if (botStatus?.state === 'stopped' || botStatus?.state === 'unconfigured') {
      await connectors.bot.start?.().catch((err) => {
        logger.warn?.('[feishu-im] auto-start bridge failed:', err?.message);
      });
    }
  }

  return async function handle(method, payload) {
    const input = payload && typeof payload === 'object' ? payload : {};

    switch (method) {
      case RPC_METHODS.CONSOLE_SNAPSHOT: {
        const [sys, catalogs] = await Promise.all([
          svc.getSystemStatus(),
          svc.fetchCatalogs(),
        ]);
        return ok({
          ...sys,
          registration: core.registration.status(),
          presets: summarizePresets(),
          launcherUrls: buildLauncherLinks(sys.app),
          catalogs,
        });
      }

      case RPC_METHODS.APP_REGISTER: {
        const action = cleanStr(input.action) || 'poll';
        try {
          if (action === 'begin') {
            const result = await core.registration.begin({
              brand: input.brand,
              preset: input.preset,
              domains: Array.isArray(input.domains) ? input.domains : null,
              includeSendAsUser: input.includeSendAsUser !== false,
              appId: cleanStr(input.appId) || null,
              createOnly: input.createOnly === true,
              ...(input.appPreset && typeof input.appPreset === 'object' ? { appPreset: input.appPreset } : {}),
            });
            return ok({ registration: result });
          }
          if (action === 'cancel') {
            return ok({ registration: core.registration.cancel() });
          }
          if (action === 'poll') {
            const reg = core.registration.status();
            if (reg.state === 'succeeded') {
              connectors?.bot?.syncPolicy?.();
              await ensureBotStartedIfReady();
            }
            return ok({
              registration: reg,
              app: core.configStore.app,
              admin: svc.resolveAdminInfo(),
              bot: connectors?.bot?.getStatus?.() ?? null,
              launcherUrls: buildLauncherLinks(core.configStore.app),
            });
          }
          return fail('bad-request', `未知 app.register action: ${action}`);
        } catch (err) {
          const mapped = mapKnownError(err);
          if (mapped) return mapped;
          throw err;
        }
      }

      case RPC_METHODS.APP_UPDATE: {
        try {
          if (input.clear === true) {
            try { core.registration?.cancel?.(); } catch {}
            try { core.userAuth?.cancelLogin?.(); } catch {}
            await connectors?.avatar?.updateConfig?.({ enabled: false, directEnabled: false }).catch(() => undefined);
            await connectors?.bot?.stop?.().catch(() => undefined);
            await core.userAuth?.revoke?.().catch(() => undefined);
            await core.configStore.clearApp();
            core.client.invalidate();
            return ok({
              app: null,
              hasSecret: false,
              admin: svc.resolveAdminInfo(),
              bridge: svc.getBridgeStatus(),
              cards: readCardsConfig(core),
              bot: connectors?.bot?.getStatus?.() ?? null,
              userAuth: core.userAuth?.status?.() ?? null,
              avatar: connectors?.avatar?.status?.() ?? null,
            });
          }

          const existing = core.configStore.app;
          const appId = cleanStr(input.appId) || existing?.appId || '';
          const appSecret = cleanStr(input.appSecret) || undefined;
          if (!appId) {
            return fail('bad-request', '缺少 appId，请先扫码创建或手动填写飞书应用 App ID');
          }

          const credentialChanged = Boolean(
            appSecret
            || (input.appId && input.appId !== existing?.appId)
            || (input.brand && input.brand !== existing?.brand),
          );

          const patch = { appId };
          for (const key of ['brand', 'botName', 'adminOpenId']) {
            if (Object.hasOwn(input, key)) patch[key] = input[key];
          }
          if (!existing) {
            patch.connectedAt = new Date().toISOString();
          }

          const saved = await core.configStore.saveApp(patch, { appSecret });
          if (credentialChanged) {
            core.client.invalidate();
            if (core.configStore.bridge?.enabled !== false) {
              await connectors?.bot?.start?.().catch((err) => {
                logger.warn?.('[feishu-im] bridge start after app.update failed:', err?.message);
              });
            } else {
              connectors?.bot?.syncPolicy?.();
            }
          } else {
            connectors?.bot?.syncPolicy?.();
            await ensureBotStartedIfReady();
          }

          const hasSecret = Boolean(await core.configStore.resolveSecret().catch(() => null));
          return ok({
            app: saved,
            hasSecret,
            admin: svc.resolveAdminInfo(),
            bot: connectors?.bot?.getStatus?.() ?? null,
            launcherUrls: buildLauncherLinks(saved),
          });
        } catch (err) {
          const mapped = mapKnownError(err);
          if (mapped) return mapped;
          throw err;
        }
      }

      case RPC_METHODS.APP_RECONNECT: {
        try {
          return ok(await svc.reconnectBot());
        } catch (err) {
          const mapped = mapKnownError(err);
          if (mapped) return mapped;
          throw err;
        }
      }

      case RPC_METHODS.APP_HEALTH: {
        try {
          return ok(await svc.probeAppHealth({ includeSendAsUser: input.includeSendAsUser !== false }));
        } catch (err) {
          const mapped = mapKnownError(err);
          if (mapped) return mapped;
          throw err;
        }
      }

      case RPC_METHODS.USER_AUTH: {
        const action = cleanStr(input.action) || 'poll';
        try {
          if (action === 'begin') {
            const status = await core.userAuth.beginLogin({
              preset: input.preset,
              domains: Array.isArray(input.domains) ? input.domains : null,
              extraScopes: Array.isArray(input.extraScopes) ? input.extraScopes : [],
              includeSendAsUser: input.includeSendAsUser !== false,
            });
            return ok({ userAuth: status, admin: svc.resolveAdminInfo() });
          }
          if (action === 'poll') {
            const status = core.userAuth.status();
            if (status?.login?.state === 'succeeded') {
              connectors?.bot?.syncPolicy?.();
            }
            return ok({ userAuth: status, admin: svc.resolveAdminInfo() });
          }
          if (action === 'cancel') {
            core.userAuth.cancelLogin();
            return ok({ userAuth: core.userAuth.status(), admin: svc.resolveAdminInfo() });
          }
          if (action === 'refresh') {
            await core.userAuth.refreshAccessToken({ force: true });
            connectors?.bot?.syncPolicy?.();
            return ok({ userAuth: core.userAuth.status(), admin: svc.resolveAdminInfo() });
          }
          if (action === 'revoke') {
            await connectors?.avatar?.updateConfig?.({ enabled: false, directEnabled: false }).catch(() => undefined);
            const status = await core.userAuth.revoke();
            connectors?.bot?.syncPolicy?.();
            return ok({
              userAuth: status,
              admin: svc.resolveAdminInfo(),
              avatar: connectors?.avatar?.status?.() ?? null,
            });
          }
          return fail('bad-request', `未知 user.auth action: ${action}`);
        } catch (err) {
          const mapped = mapKnownError(err);
          if (mapped) return mapped;
          throw err;
        }
      }

      case RPC_METHODS.BRIDGE_MANAGE: {
        const action = cleanStr(input.action) || 'status';
        try {
          if (action === 'status') {
            const listed = await svc.listSessions({
              query: input.query,
              includeArchived: input.includeArchived === true,
              includeBlank: input.includeBlank === true,
              limit: input.limit ?? 100,
            });
            return ok({
              bridge: svc.getBridgeStatus(),
              bot: connectors.bot?.getStatus?.() ?? null,
              admin: svc.resolveAdminInfo(),
              cards: readCardsConfig(core),
              sessions: listed.items,
            });
          }
          if (action === 'config') {
            return ok(await svc.updateBridgeConfig(input));
          }
          if (action === 'focus') {
            return ok(await svc.focusSession(input.sessionId, {
              prompt: input.prompt,
              mode: input.mode,
              title: input.title,
              verify: input.verify !== false,
            }));
          }
          if (action === 'home') {
            return ok(await svc.goHome({ forceNew: input.forceNew === true }));
          }
          if (action === 'create_session') {
            return ok(await svc.createBusinessSession(input));
          }
          if (action === 'ensure_control') {
            const res = await svc.ensureControlSession({
              forceNew: input.forceNew === true,
              ...(Object.hasOwn(input, 'workspace') ? { workspace: input.workspace } : {}),
              ...(Object.hasOwn(input, 'cwd') ? { cwd: input.cwd } : {}),
              ...(Object.hasOwn(input, 'title') ? { title: input.title } : {}),
            });
            const listed = await svc.listSessions({ limit: 100 });
            return ok({ ...res, sessions: listed.items });
          }
          if (action === 'archive_session') {
            return ok(await svc.archiveSession(input.sessionId, { stopActivity: input.stopActivity === true }));
          }
          if (action === 'unarchive_session') {
            return ok(await svc.unarchiveSession(input.sessionId));
          }
          return fail('bad-request', `未知 bridge.manage action: ${action}`);
        } catch (err) {
          const mapped = mapKnownError(err);
          if (mapped) return mapped;
          throw err;
        }
      }

      case RPC_METHODS.AVATAR_MANAGE: {
        const avatar = connectors.avatar;
        if (!avatar) return fail('unavailable', '分身轮询模块未加载');
        const action = cleanStr(input.action) || 'status';
        try {
          if (action === 'status') {
            return ok({ avatar: svc.avatarStatus() });
          }
          if (action === 'config') {
            return ok({ avatar: await svc.avatarUpdateConfig(input) });
          }
          if (action === 'poll') {
            return ok(await svc.avatarPoll({ forceAll: input.forceAll !== false }));
          }
          if (action === 'flush') {
            return ok(await svc.avatarFlush(input.chatId));
          }
          if (action === 'discover') {
            return ok({ groups: await svc.avatarDiscoverGroups({ query: input.query, limit: input.limit }) });
          }
          if (action === 'add_group') {
            return ok({ avatar: await svc.avatarAddGroup(input) });
          }
          if (action === 'update_group') {
            return ok({ avatar: await svc.avatarUpdateGroup(input.chatId, input) });
          }
          if (action === 'chat_worker') {
            return ok({ avatar: await svc.avatarUpdateChatWorker(input.chatId, input.worker ?? null) });
          }
          if (action === 'chat_skin') {
            return ok({ avatar: await svc.avatarUpdateChatSkin(input.chatId, input.skin ?? null) });
          }
          if (action === 'create_session') {
            return ok(await svc.avatarCreateSession(input.chatId));
          }
          if (action === 'remove_group') {
            return ok({ avatar: await svc.avatarRemoveGroup(input.chatId) });
          }
          if (action === 'session_status') {
            const info = avatar.sessionStatus(cleanStr(input.sessionId));
            const isAvatarSession = info?.isAvatarSession === true;
            const chat = info?.chat ?? null;
            const configured = isAvatarSession && info?.configured !== false && chat?.configured !== false;
            return ok({
              ...info,
              isAvatarSession,
              configured,
              enabled: isAvatarSession && configured && info?.enabled === true,
              chat,
            });
          }
          if (action === 'suspend_chat') {
            const target = normalizeAvatarTarget(input);
            if (!target.chatId && !target.sessionId) return fail('bad-request', '缺少 chatId 或 sessionId');
            const updated = await svc.avatarSuspend(target);
            const sessionInfo = target.sessionId ? avatar.sessionStatus(target.sessionId) : null;
            return ok({
              avatar: updated,
              ...(sessionInfo ? { session: sessionInfo } : {}),
            });
          }
          if (action === 'resume_chat') {
            const target = normalizeAvatarTarget(input);
            if (!target.chatId && !target.sessionId) return fail('bad-request', '缺少 chatId 或 sessionId');
            const updated = await svc.avatarResume(target);
            const sessionInfo = target.sessionId ? avatar.sessionStatus(target.sessionId) : null;
            return ok({
              avatar: updated,
              ...(sessionInfo ? { session: sessionInfo } : {}),
            });
          }
          if (action === 'resume_all') {
            return ok(await svc.avatarResumeAll());
          }
          return fail('bad-request', `未知 avatar.manage action: ${action}`);
        } catch (err) {
          const mapped = mapKnownError(err);
          if (mapped) return mapped;
          throw err;
        }
      }

      default:
        return fail('bad-request', `unknown method: ${String(method)}`);
    }
  };
}

function reply(rpcId, result) {
  const value = result.ok === false
    ? { ...result, error: { ...result.error, details: result.error.details ?? {} } }
    : result;
  return Response.json({ type: 'server-response', rpcId, result: value });
}

/** Register the Management Console RPC handler on DSH Host `ctx.connection.fetch`. */
export function installConsoleRpc(ctx, handler) {
  if (typeof ctx?.connection?.fetch?.register !== 'function') {
    return () => {};
  }
  return ctx.connection.fetch.register({
    path: RPC_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    async fetch(request) {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });
      const contentType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
      if (contentType !== 'application/json') {
        return new Response('content type must be application/json', { status: 415 });
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return new Response('body is not JSON', { status: 400 });
      }
      const rpcId = typeof body?.rpcId === 'string' ? body.rpcId : 'invalid-request';
      const call = body?.payload;
      if (
        body?.type !== 'client-request'
        || typeof body.rpcId !== 'string'
        || body.method !== RPC_ENDPOINT
        || !call
        || typeof call.method !== 'string'
        || !Object.hasOwn(call, 'payload')
      ) {
        return reply(rpcId, fail('bad-request', '无效的管理控制台 RPC 请求'));
      }
      try {
        return reply(rpcId, await handler(call.method, call.payload));
      } catch (error) {
        return reply(rpcId, fail(error?.code ?? 'internal', error?.message ?? String(error)));
      }
    },
  });
}

const DEFAULT_MAX_SSE_CLIENTS = 32;
const DEFAULT_SSE_HEARTBEAT_MS = 25_000;

/**
 * Register an owner-authenticated Server-Sent Events stream at `/api/feishu-im/events`
 * pushing lightweight state-change notifications:
 *   - `event: avatar` from `avatar.onStateChange`
 *   - `event: bridge` from `bridge.onStateChange` (optional)
 *
 * Subscribes lazily (only while >= 1 client stream is open) and closes every active
 * stream cleanly on plugin dispose so host shutdown never hangs.
 */
export function installConsoleEvents(
  ctx,
  avatar,
  { bridge = null, maxClients = DEFAULT_MAX_SSE_CLIENTS, heartbeatMs = DEFAULT_SSE_HEARTBEAT_MS } = {},
) {
  const hasAvatar = typeof avatar?.onStateChange === 'function';
  const hasBridge = typeof bridge?.onStateChange === 'function';
  if (typeof ctx?.connection?.fetch?.register !== 'function' || (!hasAvatar && !hasBridge)) {
    return () => {};
  }

  const encoder = new TextEncoder();
  const connectedChunk = encoder.encode(': connected\n\n');
  const pingChunk = encoder.encode(': ping\n\n');
  const clients = new Set();
  let unsubscribeAvatar = null;
  let unsubscribeBridge = null;
  let disposed = false;

  const broadcast = (eventName, event) => {
    if (clients.size === 0) return;
    let payload;
    try {
      payload = encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(event ?? {})}\n\n`);
    } catch {
      return;
    }
    for (const client of [...clients]) {
      client.push(payload);
    }
  };

  const ensureSourcesSubscribed = () => {
    if (disposed) return;
    if (hasAvatar && !unsubscribeAvatar) {
      unsubscribeAvatar = avatar.onStateChange((event) => broadcast('avatar', event));
    }
    if (hasBridge && !unsubscribeBridge) {
      unsubscribeBridge = bridge.onStateChange((event) => broadcast('bridge', event));
    }
  };

  const releaseSourcesIfIdle = () => {
    if (clients.size > 0) return;
    if (unsubscribeAvatar) {
      const unsub = unsubscribeAvatar;
      unsubscribeAvatar = null;
      try { unsub(); } catch {}
    }
    if (unsubscribeBridge) {
      const unsub = unsubscribeBridge;
      unsubscribeBridge = null;
      try { unsub(); } catch {}
    }
  };

  const unregister = ctx.connection.fetch.register({
    path: EVENTS_PATH,
    methods: ['GET'],
    requestBody: 'buffered',
    async fetch(request) {
      if (request.method !== 'GET') {
        return new Response('method not allowed', { status: 405 });
      }
      if (disposed) {
        return new Response('service unavailable', { status: 503 });
      }
      if (clients.size >= maxClients) {
        return new Response('too many event subscribers', { status: 503 });
      }
      if (request.signal?.aborted) {
        return new Response(null, { status: 204 });
      }

      let cleanup = () => {};
      const stream = new ReadableStream({
        start(controller) {
          let closed = false;
          let heartbeat = null;

          const close = (alreadyCancelled = false) => {
            if (closed) return;
            closed = true;
            if (heartbeat) {
              clearInterval(heartbeat);
              heartbeat = null;
            }
            clients.delete(client);
            request.signal?.removeEventListener?.('abort', onAbort);
            releaseSourcesIfIdle();
            if (!alreadyCancelled) {
              try { controller.close(); } catch {}
            }
          };

          const onAbort = () => close(false);

          const client = {
            push(chunk) {
              if (closed) return;
              try {
                controller.enqueue(chunk);
              } catch {
                close(false);
              }
            },
            close() {
              close(false);
            },
          };

          cleanup = () => close(true);
          clients.add(client);
          ensureSourcesSubscribed();
          request.signal?.addEventListener?.('abort', onAbort, { once: true });

          client.push(connectedChunk);
          if (!closed && heartbeatMs > 0) {
            heartbeat = setInterval(() => {
              client.push(pingChunk);
            }, heartbeatMs);
            heartbeat.unref?.();
          }
        },
        cancel() {
          cleanup();
        },
      });

      return new Response(stream, {
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'X-Accel-Buffering': 'no',
        },
      });
    },
  });

  return () => {
    disposed = true;
    for (const client of [...clients]) {
      client.close();
    }
    releaseSourcesIfIdle();
    return unregister?.();
  };
}

/**
 * Register a read-only authenticated endpoint at `/api/feishu-im/skin-preview?id=<skinId>`
 * streaming built-in animated WebP assets so `client.js` never embeds binary data URIs.
 */
export function installConsoleSkinPreview(ctx, skinStore) {
  if (typeof ctx?.connection?.fetch?.register !== 'function' || !skinStore) {
    return () => {};
  }
  return ctx.connection.fetch.register({
    path: SKIN_PREVIEW_PATH,
    methods: ['GET'],
    requestBody: 'buffered',
    async fetch(request) {
      if (request.method !== 'GET') {
        return new Response('method not allowed', { status: 405 });
      }
      const url = new URL(request.url, 'http://localhost');
      const id = cleanStr(url.searchParams.get('id'));
      if (!id) {
        return new Response('missing skin id', { status: 400 });
      }
      const asset = await skinStore.readPreview(id);
      if (!asset) {
        return new Response('skin not found', { status: 404 });
      }
      const commonHeaders = {
        ETag: asset.etag,
        'Cache-Control': 'private, no-cache',
        'X-Content-Type-Options': 'nosniff',
      };
      if (request.headers.get('if-none-match') === asset.etag) {
        return new Response(null, { status: 304, headers: commonHeaders });
      }
      return new Response(asset.buffer, {
        status: 200,
        headers: {
          'Content-Type': asset.mimeType,
          'Content-Length': String(asset.buffer.byteLength),
          ...commonHeaders,
        },
      });
    },
  });
}
