import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply as applyPlugin } from '../index.js';
import { createCoreRuntime } from '../src/core/index.js';
import { BridgeRouter } from '../src/connectors/session-router.js';
import { AvatarStore } from '../src/connectors/avatar-store.js';
import { AvatarDispatcher } from '../src/connectors/avatar-dispatcher.js';
import { createAvatarService } from '../src/connectors/avatar-service.js';
import {
  createConsoleRpcHandler,
  createControlService,
  EVENTS_PATH,
  installConsoleEvents,
  installConsoleRpc,
  RPC_ENDPOINT,
  RPC_METHODS,
  RPC_PATH,
} from '../src/console/rpc.js';

function createMemoryCredentials() {
  const map = new Map();
  return {
    async set(key, value) { map.set(key, value); },
    async resolve(key) { return map.has(key) ? { value: map.get(key) } : null; },
    async unset(key) { map.delete(key); },
    dump() { return Object.fromEntries(map); },
  };
}

function createFakeBot(configStore) {
  let state = 'stopped';
  let startCalls = 0;
  let stopCalls = 0;
  let reconnectCalls = 0;
  let syncCalls = 0;
  const listeners = new Set();
  return {
    get stats() { return { startCalls, stopCalls, reconnectCalls, syncCalls }; },
    onStateChange(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    emit(evt) {
      for (const fn of listeners) fn(evt);
    },
    getStatus() {
      const app = configStore.app;
      return {
        state,
        configured: Boolean(app),
        appId: app?.appId ?? null,
        brand: app?.brand ?? null,
        botName: app?.botName ?? null,
        botOpenId: app?.botOpenId ?? null,
        ws: null,
        activeTurns: 0,
        pendingInteractions: 0,
        lastError: null,
      };
    },
    async start() {
      startCalls += 1;
      state = configStore.app ? 'connected' : 'unconfigured';
      return this.getStatus();
    },
    async stop() {
      stopCalls += 1;
      state = 'stopped';
    },
    async reconnect() {
      reconnectCalls += 1;
      state = 'connected';
      return this.getStatus();
    },
    syncPolicy() {
      syncCalls += 1;
    },
  };
}

function createFakeHarness() {
  let seq = 1;
  const sessions = new Map([
    ['sess_1', {
      sessionId: 'sess_1',
      cwd: '/tmp/ws-a',
      updatedAt: '2026-11-27T10:00:00Z',
      running: false,
      projections: { values: { title: '主研发会话' } },
    }],
    ['sess_archived', {
      sessionId: 'sess_archived',
      cwd: '/tmp/ws-a',
      updatedAt: '2026-11-26T10:00:00Z',
      projections: { values: { title: '已归档' } },
    }],
    ['sess_sub', {
      sessionId: 'sess_sub',
      origin: 'subagent',
      projections: { values: { title: '子任务' } },
    }],
  ]);
  const archived = new Set(['sess_archived']);
  const renamed = [];
  const prompts = [];
  const created = [];
  const cancelled = [];
  const selectedModels = [];
  const permissions = [];

  return {
    available: true,
    sessions,
    renamed,
    prompts,
    created,
    cancelled,
    selectedModels,
    permissions,
    archived,
    async listSessions() {
      return [...sessions.values()];
    },
    async getSessionState(sessionId) {
      const item = sessions.get(sessionId);
      if (!item) {
        const err = new Error(`Session not found: ${sessionId}`);
        err.code = 'session/not-found';
        throw err;
      }
      return { sessionId, title: item.projections?.values?.title ?? sessionId, cwd: item.cwd ?? null };
    },
    async ensureWorkspace(path) {
      return path === '/tmp/ws-a' ? 'ws_a' : `ws_${String(path)}`;
    },
    async createSession(opts = {}) {
      seq += 1;
      const sid = opts.agentPreset === 'feishu-control' ? `sess_ctrl_${seq}` : `sess_biz_${seq}`;
      const cwd = opts.cwd || (opts.workspaceId === 'ws_a' ? '/tmp/ws-a' : '/tmp/ws-default');
      sessions.set(sid, {
        sessionId: sid,
        cwd,
        updatedAt: new Date(Date.UTC(2026, 10, 27, 10, seq)).toISOString(),
        header: opts.agentPreset ? { agentPreset: opts.agentPreset } : {},
        projections: { values: { title: opts.title || sid } },
      });
      created.push({ sessionId: sid, ...opts });
      return sid;
    },
    async renameSession(sessionId, title) {
      renamed.push({ sessionId, title });
      const item = sessions.get(sessionId);
      if (item) {
        item.projections = { values: { ...(item.projections?.values ?? {}), title } };
      }
      return title;
    },
    async prompt(sessionId, content, opts = {}) {
      prompts.push({ sessionId, content, opts });
      return { accepted: true };
    },
    async cancel(sessionId) {
      cancelled.push(sessionId);
    },
    async selectModel(sessionId, selection) {
      selectedModels.push({ sessionId, selection });
    },
    async setPermissionPreset(sessionId, preset, opts) {
      permissions.push({ sessionId, preset, opts });
    },
    async archiveSession(sessionId) {
      archived.add(sessionId);
    },
    async unarchiveSession(sessionId) {
      archived.delete(sessionId);
    },
    async workspaceBaseline() {
      return {
        items: [{ id: 'ws_a', path: '/tmp/ws-a', title: '工作区 A' }],
        archivedSessionIds: [...archived],
      };
    },
    async modelCatalog() {
      return {
        groups: [
          { id: 'deepseek', name: 'DeepSeek', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat', reasoning: null }] },
        ],
        default: { provider: 'deepseek', model: 'deepseek-chat' },
      };
    },
    async invoke(ns, method) {
      if (ns === 'permissionPresets' && method === 'catalog') {
        return { options: [{ value: 'auto', label: '自动' }] };
      }
      return null;
    },
    isSessionArchived(sid) { return archived.has(sid); },
  };
}

async function setupConsoleEnv({ avatar = null, agentPresets = null } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-console-'));
  const credentials = createMemoryCredentials();
  let finishRegister = null;

  const core = await createCoreRuntime({
    config: { dshHome: dir, dataDir: join(dir, 'data') },
    credentials,
    fetchImpl: async (url) => {
      if (String(url).includes('/oauth/v1/device_authorization')) {
        return new Response(JSON.stringify({
          device_code: 'dev_123',
          user_code: 'ABCD-1234',
          verification_uri_complete: 'https://accounts.feishu.cn/verify?code=ABCD',
          expires_in: 120,
          interval: 60,
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('', { status: 404 });
    },
    registerAppImpl: async ({ onQRCodeReady }) => {
      onQRCodeReady({ url: 'https://open.feishu.cn/qr/test', expireIn: 300 });
      return new Promise((resolve) => { finishRegister = resolve; });
    },
    qrCodeImpl: async (url) => `data:image/png;base64,${Buffer.from(url).toString('base64')}`,
    sdkFactory: () => ({
      async request(opts) {
        if (String(opts.url).endsWith('/open-apis/bot/v3/info')) {
          return { code: 0, bot: { app_name: '测试机器人', open_id: 'ou_bot_1' } };
        }
        return { code: 0, data: {} };
      },
    }),
  });

  const harness = createFakeHarness();
  const router = await new BridgeRouter({
    path: core.paths.bridgeState,
    configStore: core.configStore,
    harness,
    dshHome: core.paths.home,
  }).load();
  const bot = createFakeBot(core.configStore);
  const connectors = { bot, router, harness, ...(avatar ? { avatar } : {}) };
  const presetsFn = () => agentPresets ?? [
    { id: 'coder', name: '研发' },
    { id: 'feishu-control', name: '飞书总控' },
  ];

  const controlService = createControlService({
    core,
    connectors,
    listAgentPresets: presetsFn,
    version: '0.1.0-test',
  });

  const handler = createConsoleRpcHandler({
    core,
    connectors,
    controlService,
    listAgentPresets: presetsFn,
    version: '0.1.0-test',
  });

  return {
    dir,
    core,
    credentials,
    harness,
    bot,
    router,
    controlService,
    handler,
    completeRegister: (payload) => finishRegister?.(payload),
    async cleanup() {
      router.dispose?.();
      core.dispose();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

test('console RPC handles snapshot, app.register, app.update, app.health, app.reconnect, user.auth syncPolicy', async () => {
  const env = await setupConsoleEnv();
  try {
    assert.equal(Object.keys(RPC_METHODS).length, 8);
    assert.equal(RPC_METHODS.SKILL_MANAGE, undefined);
    assert.equal(RPC_METHODS.BRIDGE_MANAGE, 'bridge.manage');

    // 1. Initial snapshot
    const snap = await env.handler(RPC_METHODS.CONSOLE_SNAPSHOT, {});
    assert.equal(snap.ok, true);
    assert.equal(snap.value.app, null);
    assert.equal(snap.value.admin.source, 'none');
    assert.equal(snap.value.bridge.enabled, true);
    assert.equal(snap.value.bridge.controlWorkspace, null);
    assert.equal(snap.value.bridge.controlTitle, null);
    assert.equal(Object.hasOwn(snap.value.bridge, 'controlModel'), false);
    assert.equal(Object.hasOwn(snap.value.bridge, 'controlReasoningEffort'), false);
    assert.equal(Object.hasOwn(snap.value, 'boundSkills'), false);
    assert.deepEqual(snap.value.presets.items.map((p) => p.id), ['quick', 'all']);
    const quickPreset = snap.value.presets.items.find((p) => p.id === 'quick');
    const allPreset = snap.value.presets.items.find((p) => p.id === 'all');
    assert.equal(quickPreset.ignoresSendAsUser, true);
    assert.equal(allPreset.tenantScopes, 9);
    assert.equal(allPreset.events, 1);
    assert.equal(allPreset.callbacks, 1);
    assert.equal(Object.hasOwn(snap.value, 'skills'), false);
    assert.equal(snap.value.catalogs.sessions.length, 1);
    assert.equal(snap.value.catalogs.models[0].provider, 'deepseek');
    assert.equal(snap.value.catalogs.models[0].model, 'deepseek-chat');
    // `feishu-control` MUST be filtered out of worker agentPresets catalog
    assert.deepEqual(snap.value.catalogs.agentPresets.map((p) => p.id), ['coder']);

    // 2. QR app registration begin -> complete -> poll auto-starts bot
    const regBegin = await env.handler(RPC_METHODS.APP_REGISTER, { action: 'begin', preset: 'all' });
    assert.equal(regBegin.ok, true);
    assert.equal(regBegin.value.registration.state, 'pending');
    assert.match(regBegin.value.registration.qrDataUrl, /^data:image\/png;base64,/);

    env.completeRegister({ client_id: 'cli_test_app', client_secret: 'sec_super_secret' });
    await new Promise((r) => setTimeout(r, 20));

    const regPoll = await env.handler(RPC_METHODS.APP_REGISTER, { action: 'poll' });
    assert.equal(regPoll.ok, true);
    assert.equal(regPoll.value.registration.state, 'succeeded');
    assert.equal(regPoll.value.app.appId, 'cli_test_app');
    assert.equal(regPoll.value.bot.state, 'connected');
    assert.equal(JSON.stringify(regPoll.value.app).includes('sec_super_secret'), false);

    // 3. app.update accepts ONLY credentials + botName + adminOpenId (ignores legacy policy fields)
    const syncBefore = env.bot.stats.syncCalls;
    const updated = await env.handler(RPC_METHODS.APP_UPDATE, {
      adminOpenId: 'ou_manual_admin',
      busyMode: 'steer',
      workspace: '/tmp/legacy',
      respondToBotMessages: true,
      access: { group: 'allowlist', allowOpenIds: ['ou_1'], managers: ['ou_admin'] },
    });
    assert.equal(updated.ok, true);
    assert.equal(updated.value.app.adminOpenId, 'ou_manual_admin');
    assert.equal(updated.value.admin.source, 'manual');
    assert.equal(updated.value.admin.resolvedAdminOpenId, 'ou_manual_admin');
    assert.equal(updated.value.app.busyMode, undefined);
    assert.equal(updated.value.app.workspace, undefined);
    assert.equal(updated.value.app.access, undefined);
    assert.equal(updated.value.app.respondToBotMessages, undefined);
    assert.equal(env.bot.stats.syncCalls, syncBefore + 1);

    // 4. Health check probes OpenAPI, persists botName, and builds launcher deep links
    const health = await env.handler(RPC_METHODS.APP_HEALTH, { includeSendAsUser: false });
    assert.equal(health.ok, true);
    assert.equal(health.value.apiOk, true);
    assert.equal(health.value.app.botName, '测试机器人');
    assert.equal(health.value.admin.source, 'manual');
    assert.match(health.value.launcherUrls.all, /^https:\/\/open\.feishu\.cn\/page\/launcher\?clientID=cli_test_app&addons=/);
    assert.equal(Object.hasOwn(health.value.launcherUrls, 'core'), false);
    assert.equal(Object.hasOwn(health.value.launcherUrls, 'min'), false);

    // 5. Reconnect succeeds when bridge enabled, rejected when disabled
    const rec = await env.handler(RPC_METHODS.APP_RECONNECT, {});
    assert.equal(rec.ok, true);
    assert.equal(env.bot.stats.reconnectCalls, 1);

    // 6. User OAuth begin -> cancel -> revoke calls syncPolicy() and returns admin
    const uBegin = await env.handler(RPC_METHODS.USER_AUTH, { action: 'begin', preset: 'all' });
    assert.equal(uBegin.ok, true);
    assert.equal(uBegin.value.userAuth.login.state, 'pending');
    assert.equal(uBegin.value.userAuth.login.userCode, 'ABCD-1234');
    assert.equal(uBegin.value.admin.source, 'manual');

    const uCancel = await env.handler(RPC_METHODS.USER_AUTH, { action: 'cancel' });
    assert.equal(uCancel.ok, true);
    assert.equal(uCancel.value.userAuth.login.state, 'cancelled');

    const syncBeforePoll = env.bot.stats.syncCalls;
    const origStatus = env.core.userAuth.status.bind(env.core.userAuth);
    env.core.userAuth.status = () => ({
      authorized: true,
      user: { openId: 'ou_oauth_owner', name: 'Owner' },
      login: { state: 'succeeded' },
    });
    const uPollOk = await env.handler(RPC_METHODS.USER_AUTH, { action: 'poll' });
    assert.equal(uPollOk.ok, true);
    assert.equal(env.bot.stats.syncCalls, syncBeforePoll + 1);
    assert.equal(uPollOk.value.admin.source, 'user_auth');
    assert.equal(uPollOk.value.admin.resolvedAdminOpenId, 'ou_oauth_owner');
    env.core.userAuth.status = origStatus;

    const syncBeforeRevoke = env.bot.stats.syncCalls;
    const uRevoke = await env.handler(RPC_METHODS.USER_AUTH, { action: 'revoke' });
    assert.equal(uRevoke.ok, true);
    assert.equal(uRevoke.value.userAuth.authorized, false);
    assert.equal(env.bot.stats.syncCalls, syncBeforeRevoke + 1);
    assert.equal(uRevoke.value.admin.source, 'manual');

    // 7. Clear app
    const cleared = await env.handler(RPC_METHODS.APP_UPDATE, { clear: true });
    assert.equal(cleared.ok, true);
    assert.equal(cleared.value.app, null);
    assert.equal(cleared.value.bot.state, 'stopped');
    assert.equal(cleared.value.admin.source, 'none');
    assert.equal(Object.hasOwn(cleared.value, 'boundSkills'), false);
  } finally {
    await env.cleanup();
  }
});

test('console RPC handles bridge.manage lifecycle', async () => {
  const fakeAvatar = {
    status() {
      return {
        enabled: true,
        chats: [
          { chatId: 'oc_p2p_av', sessionId: 'sess_1', suspended: true, suspendReason: 'owner_takeover' },
        ],
      };
    },
  };
  const env = await setupConsoleEnv({ avatar: fakeAvatar });
  try {
    // 1. Configure app manually
    const setup = await env.handler(RPC_METHODS.APP_UPDATE, {
      appId: 'cli_manual',
      appSecret: 'sec_manual',
    });
    assert.equal(setup.ok, true);
    assert.equal(setup.value.bot.state, 'connected');

    // 3. bridge.manage config saves bridge defaults + adminOpenId, rejects reserved preset, handles clearModel & enabled=false
    const badPreset = await env.handler(RPC_METHODS.BRIDGE_MANAGE, {
      action: 'config',
      agentPreset: 'feishu-control',
    });
    assert.equal(badPreset.ok, false);
    assert.equal(badPreset.error.code, 'reserved_preset');

    const cfg1 = await env.handler(RPC_METHODS.BRIDGE_MANAGE, {
      action: 'config',
      workspace: '/tmp/ws-a',
      model: { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' },
      reasoningEffort: 'high',
      agentPreset: 'coder',
      permissionPreset: 'auto',
      busyMode: 'steer',
      reactionEnabled: false,
      reactionEmoji: 'OK',
      adminOpenId: 'ou_admin_99',
    });
    assert.equal(cfg1.ok, true);
    assert.equal(cfg1.value.bridge.workspace, '/tmp/ws-a');
    assert.equal(cfg1.value.bridge.model.model, 'deepseek-chat');
    assert.equal(cfg1.value.bridge.busyMode, 'steer');
    assert.equal(cfg1.value.bridge.reactionEnabled, false);
    assert.equal(cfg1.value.bridge.reactionEmoji, 'OK');
    assert.equal(cfg1.value.admin.resolvedAdminOpenId, 'ou_admin_99');

    const cfgClear = await env.handler(RPC_METHODS.BRIDGE_MANAGE, {
      action: 'config',
      clearModel: true,
    });
    assert.equal(cfgClear.ok, true);
    assert.equal(cfgClear.value.bridge.model, null);
    assert.equal(cfgClear.value.bridge.reasoningEffort, null);

    // Disable bridge -> stops bot & blocks app.reconnect
    const cfgOff = await env.handler(RPC_METHODS.BRIDGE_MANAGE, { action: 'config', enabled: false });
    assert.equal(cfgOff.ok, true);
    assert.equal(cfgOff.value.bridge.enabled, false);
    assert.equal(cfgOff.value.bot.state, 'stopped');

    const recBlocked = await env.handler(RPC_METHODS.APP_RECONNECT, {});
    assert.equal(recBlocked.ok, false);
    assert.equal(recBlocked.error.code, 'bad-request');

    // Re-enable bridge -> auto-starts bot
    const cfgOn = await env.handler(RPC_METHODS.BRIDGE_MANAGE, { action: 'config', enabled: true });
    assert.equal(cfgOn.ok, true);
    assert.equal(cfgOn.value.bot.state, 'connected');

    // 4. ensure_control provisions singleton feishu-control session
    const ctrl = await env.handler(RPC_METHODS.BRIDGE_MANAGE, { action: 'ensure_control' });
    assert.equal(ctrl.ok, true);
    const controlId = ctrl.value.controlSessionId;
    assert.match(controlId, /^sess_ctrl_/);
    assert.equal(ctrl.value.sessions.some((s) => s.sessionId === controlId && s.isControl), true);

    // 5. create_session rejects feishu-control, resolves workspaceId, sends initialPrompt with feishu-bridge-ctrl- prefix
    const badCreate = await env.handler(RPC_METHODS.BRIDGE_MANAGE, {
      action: 'create_session',
      agentPreset: 'feishu-control',
    });
    assert.equal(badCreate.ok, false);
    assert.equal(badCreate.error.code, 'reserved_preset');

    const created = await env.handler(RPC_METHODS.BRIDGE_MANAGE, {
      action: 'create_session',
      title: '重构任务',
      workspaceId: 'ws_a',
      initialPrompt: '请检查 CI 失败原因',
      focus: true,
    });
    assert.equal(created.ok, true);
    const bizId = created.value.sessionId;
    assert.match(bizId, /^sess_biz_/);
    assert.equal(created.value.focused, true);
    assert.equal(created.value.prompted, true);
    assert.match(created.value.requestId, /^feishu-bridge-ctrl-/);
    assert.equal(env.harness.prompts.at(-1).opts.requestId, created.value.requestId);

    // 6. focus session with prompt + block recursive self-prompt to control session
    const selfPrompt = await env.handler(RPC_METHODS.BRIDGE_MANAGE, {
      action: 'focus',
      sessionId: controlId,
      prompt: '递归调用自己',
    });
    assert.equal(selfPrompt.ok, false);
    assert.equal(selfPrompt.error.code, 'self_prompt_blocked');

    const focused = await env.handler(RPC_METHODS.BRIDGE_MANAGE, {
      action: 'focus',
      sessionId: 'sess_1',
      prompt: '继续处理',
      mode: 'steer',
    });
    assert.equal(focused.ok, true);
    assert.equal(focused.value.activeSessionId, 'sess_1');
    assert.equal(focused.value.isControl, false);
    assert.equal(focused.value.prompted, true);
    assert.match(focused.value.requestId, /^feishu-bridge-ctrl-/);
    assert.equal(env.harness.prompts.at(-1).opts.mode, 'steer');

    // 7. bridge.manage status returns enriched sessions (isControl, isAvatar, avatarSuspended, isFocused)
    const st = await env.handler(RPC_METHODS.BRIDGE_MANAGE, { action: 'status' });
    assert.equal(st.ok, true);
    const s1 = st.value.sessions.find((s) => s.sessionId === 'sess_1');
    assert.equal(s1.isFocused, true);
    assert.equal(s1.isAvatar, true);
    assert.equal(s1.avatarChatId, 'oc_p2p_av');
    assert.equal(s1.avatarSuspended, true);
    assert.equal(s1.avatarSuspendReason, 'owner_takeover');

    // 8. archive_session refuses controlSessionId; archiving focused business session succeeds & unarchive restores
    const badArchive = await env.handler(RPC_METHODS.BRIDGE_MANAGE, {
      action: 'archive_session',
      sessionId: controlId,
    });
    assert.equal(badArchive.ok, false);
    assert.equal(badArchive.error.code, 'bad-request');

    await env.handler(RPC_METHODS.BRIDGE_MANAGE, { action: 'focus', sessionId: bizId });
    const archived = await env.handler(RPC_METHODS.BRIDGE_MANAGE, { action: 'archive_session', sessionId: bizId });
    assert.equal(archived.ok, true);
    assert.equal(archived.value.archived, true);
    assert.equal(env.harness.isSessionArchived(bizId), true);
    assert.equal(archived.value.bridge.activeSessionId, controlId, 'archiving focused session should fall back to control');

    const unarchived = await env.handler(RPC_METHODS.BRIDGE_MANAGE, { action: 'unarchive_session', sessionId: bizId });
    assert.equal(unarchived.ok, true);
    assert.equal(unarchived.value.archived, false);
    assert.equal(env.harness.isSessionArchived(bizId), false);

    // 9. home switches focus back to control session
    await env.handler(RPC_METHODS.BRIDGE_MANAGE, { action: 'focus', sessionId: 'sess_1' });
    const home = await env.handler(RPC_METHODS.BRIDGE_MANAGE, { action: 'home' });
    assert.equal(home.ok, true);
    assert.equal(home.value.isControl, true);
    assert.equal(home.value.activeSessionId, controlId);

    // 9b. Business session defaults (model/reasoningEffort/workspace) must NEVER touch the live control session
    const modelCallsBeforeBiz = env.harness.selectedModels.length;
    const renameCallsBeforeBiz = env.harness.renamed.length;
    const bizDefaultsRes = await env.handler(RPC_METHODS.BRIDGE_MANAGE, {
      action: 'config',
      workspace: '/tmp/biz-only-ws',
      model: { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'low' },
      reasoningEffort: 'low',
    });
    assert.equal(bizDefaultsRes.ok, true);
    assert.equal(env.harness.selectedModels.length, modelCallsBeforeBiz, 'changing business model must NOT touch live control session');
    assert.equal(env.harness.renamed.length, renameCallsBeforeBiz);

    // 9c. Customizable controlWorkspace/controlTitle live-sync title, ignore legacy controlModel/controlReasoningEffort, clear*, & rebuildControl
    const renameCountBefore = env.harness.renamed.length;
    const modelCountBefore = env.harness.selectedModels.length;
    const ctrlCfg = await env.handler(RPC_METHODS.BRIDGE_MANAGE, {
      action: 'config',
      controlWorkspace: '/tmp/custom-ctrl',
      controlTitle: '我的总控台',
      controlModel: { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' },
      controlReasoningEffort: 'high',
    });
    assert.equal(ctrlCfg.ok, true);
    assert.equal(ctrlCfg.value.bridge.controlWorkspace, '/tmp/custom-ctrl');
    assert.equal(ctrlCfg.value.bridge.controlTitle, '我的总控台');
    assert.equal(Object.hasOwn(ctrlCfg.value.bridge, 'controlModel'), false);
    assert.equal(Object.hasOwn(ctrlCfg.value.bridge, 'controlReasoningEffort'), false);
    assert.equal(env.harness.renamed.length, renameCountBefore + 1);
    assert.deepEqual(env.harness.renamed.at(-1), { sessionId: controlId, title: '我的总控台' });
    assert.equal(env.router.state.activeSessionTitle, '我的总控台');
    assert.equal(env.harness.selectedModels.length, modelCountBefore, 'bridge.manage config must ignore legacy controlModel/controlReasoningEffort');

    const ctrlCleared = await env.handler(RPC_METHODS.BRIDGE_MANAGE, {
      action: 'config',
      clearControlWorkspace: true,
      clearControlTitle: true,
    });
    assert.equal(ctrlCleared.ok, true);
    assert.equal(ctrlCleared.value.bridge.controlWorkspace, null);
    assert.equal(ctrlCleared.value.bridge.controlTitle, null);
    assert.deepEqual(env.harness.renamed.at(-1), { sessionId: controlId, title: '飞书总控' });

    // rebuildControl: true provisions a new singleton control session with saved controlWorkspace
    const rebuilt = await env.handler(RPC_METHODS.BRIDGE_MANAGE, {
      action: 'config',
      controlWorkspace: '/tmp/rebuilt-dir',
      controlTitle: '新总控',
      rebuildControl: true,
    });
    assert.equal(rebuilt.ok, true);
    assert.equal(rebuilt.value.rebuiltControl, true);
    assert.notEqual(rebuilt.value.controlSessionId, controlId);
    assert.equal(env.harness.created.at(-1).agentPreset, 'feishu-control');

    // ensure_control forwards explicit overrides
    const explicitCtrl = await env.handler(RPC_METHODS.BRIDGE_MANAGE, {
      action: 'ensure_control',
      forceNew: true,
      workspace: '/tmp/ws-a',
      title: '显式总控',
    });
    assert.equal(explicitCtrl.ok, true);
    assert.equal(env.harness.created.at(-1).workspaceId, 'ws_a');
    assert.equal(env.harness.renamed.at(-1).title, '显式总控');

    // 9d. Blank session filtering (default hidden, includeBlank: true reveals, protected preserved)
    env.harness.sessions.set('sess_blank_flag', { sessionId: 'sess_blank_flag', blank: true, cwd: '/tmp/ws-a' });
    env.harness.sessions.set('sess_blank_cold', { sessionId: 'sess_blank_cold', cwd: '/tmp/ws-a', projections: { values: {} } });
    env.harness.sessions.set('sess_blank_running', { sessionId: 'sess_blank_running', blank: true, running: true, cwd: '/tmp/ws-a' });

    const stFiltered = await env.handler(RPC_METHODS.BRIDGE_MANAGE, { action: 'status' });
    assert.equal(stFiltered.ok, true);
    assert.equal(Object.hasOwn(stFiltered.value, 'blankSessionCount'), false);
    assert.equal(stFiltered.value.sessions.some((s) => s.sessionId === 'sess_blank_flag'), false);
    assert.equal(stFiltered.value.sessions.some((s) => s.sessionId === 'sess_blank_cold'), false);
    assert.equal(stFiltered.value.sessions.some((s) => s.sessionId === 'sess_blank_running'), true, 'running blank session protected');

    const stAll = await env.handler(RPC_METHODS.BRIDGE_MANAGE, { action: 'status', includeBlank: true });
    assert.equal(stAll.ok, true);
    assert.equal(stAll.value.sessions.some((s) => s.sessionId === 'sess_blank_flag'), true);
    assert.equal(stAll.value.sessions.some((s) => s.sessionId === 'sess_blank_cold'), true);
  } finally {
    await env.cleanup();
  }
});

test('createControlService exposes all 31 locked methods, omits clearApp/revokeUserAuth, and guards inputs', async () => {
  const avatarCalls = [];
  const fakeAvatar = {
    status: () => ({ enabled: false, chats: [] }),
    updateConfig: async (patch) => { avatarCalls.push({ fn: 'updateConfig', patch }); return { enabled: true, ...patch }; },
    pollOnce: async (opts) => ({ polledChats: 1, queuedMessages: 0, opts }),
    flush: async (chatId) => { avatarCalls.push({ fn: 'flush', chatId }); },
    suspendChat: async (target) => { avatarCalls.push({ fn: 'suspendChat', target }); return { enabled: false, chats: [] }; },
    resumeChat: async (target) => { avatarCalls.push({ fn: 'resumeChat', target }); return { enabled: true, chats: [] }; },
    resumeAllSuspended: async (opts) => ({ resumedCount: 0, opts, avatar: { enabled: true, chats: [] } }),
    discoverGroups: async (opts) => [{ chatId: 'oc_g', title: '群', query: opts?.query }],
    addGroup: async (opts) => { avatarCalls.push({ fn: 'addGroup', opts }); return { enabled: true, chats: [] }; },
    updateGroup: async (chatId, patch) => { avatarCalls.push({ fn: 'updateGroup', chatId, patch }); return { enabled: true, chats: [] }; },
    removeGroup: async (chatId) => { avatarCalls.push({ fn: 'removeGroup', chatId }); return { enabled: true, chats: [] }; },
    updateChatWorker: async (chatId, worker) => { avatarCalls.push({ fn: 'updateChatWorker', chatId, worker }); return { enabled: true, chats: [] }; },
  };
  const env = await setupConsoleEnv({ avatar: fakeAvatar });
  try {
    const svc = env.controlService;
    const expectedMethods = [
      'resolveAdminInfo',
      'fetchCatalogs',
      'listSessions',
      'getSessionState',
      'createBusinessSession',
      'focusSession',
      'goHome',
      'ensureControlSession',
      'renameSession',
      'archiveSession',
      'unarchiveSession',
      'cancelSession',
      'promptSession',
      'updateSessionConfig',
      'getSystemStatus',
      'probeAppHealth',
      'reconnectBot',
      'getBridgeStatus',
      'updateBridgeConfig',
      'avatarStatus',
      'avatarUpdateConfig',
      'avatarPoll',
      'avatarFlush',
      'avatarSuspend',
      'avatarResume',
      'avatarResumeAll',
      'avatarDiscoverGroups',
      'avatarAddGroup',
      'avatarUpdateGroup',
      'avatarRemoveGroup',
      'avatarUpdateChatWorker',
    ];
    assert.equal(expectedMethods.length, 31);
    for (const m of expectedMethods) {
      assert.equal(typeof svc[m], 'function', `expected method ${m}`);
    }
    assert.equal(Object.hasOwn(svc, 'listSkills'), false);
    assert.equal(Object.hasOwn(svc, 'bindSkills'), false);
    // Security invariant: destructive credential/auth operations strictly omitted
    assert.equal(Object.hasOwn(svc, 'clearApp'), false);
    assert.equal(Object.hasOwn(svc, 'revokeUserAuth'), false);

    // fetchCatalogs filters out feishu-control
    const catalogs = await svc.fetchCatalogs();
    assert.equal(catalogs.agentPresets.some((p) => p.id === 'feishu-control'), false);

    // promptSession attaches feishu-bridge-ctrl- requestId and blocks self-prompt
    const ctrl = await svc.ensureControlSession();
    await assert.rejects(
      () => svc.promptSession(ctrl.controlSessionId, 'hi'),
      (err) => err?.code === 'self_prompt_blocked',
    );
    const pr = await svc.promptSession('sess_1', 'hello');
    assert.match(pr.requestId, /^feishu-bridge-ctrl-/);

    // renameSession syncs router.activeSessionTitle & emits focus_changed when renaming the focused session
    const routerEvents = [];
    const offRouter = env.router.onStateChange((evt) => routerEvents.push(evt));
    await svc.focusSession('sess_1', { title: '主研发会话' });
    routerEvents.length = 0;
    const renamed = await svc.renameSession('sess_1', '核心重构会话');
    assert.deepEqual(renamed, { sessionId: 'sess_1', title: '核心重构会话' });
    assert.equal(env.router.state.activeSessionTitle, '核心重构会话');
    assert.equal(svc.getBridgeStatus().activeSessionTitle, '核心重构会话');
    assert.equal(routerEvents.some((e) => e.type === 'focus_changed' && e.sessionId === 'sess_1'), true);
    // Renaming a non-focused session does not overwrite activeSessionTitle
    routerEvents.length = 0;
    await svc.renameSession(ctrl.controlSessionId, '总控别名');
    assert.equal(env.router.state.activeSessionTitle, '核心重构会话');
    assert.equal(routerEvents.length, 0);
    offRouter();

    // avatarUpdateConfig normalizes flat worker keys + clearModel + rejects reserved preset
    await assert.rejects(
      () => svc.avatarUpdateConfig({ agentPreset: 'feishu-control' }),
      (err) => err?.code === 'reserved_preset',
    );
    await svc.avatarUpdateConfig({ enabled: true, workspace: '/tmp/ws-a', clearModel: true });
    const lastCfg = avatarCalls.at(-1);
    assert.equal(lastCfg.fn, 'updateConfig');
    assert.deepEqual(lastCfg.patch.worker, { workspace: '/tmp/ws-a', model: null, reasoningEffort: null });
    assert.equal(lastCfg.patch.workspace, undefined);
    assert.equal(lastCfg.patch.clearModel, undefined);

    // avatarUpdateChatWorker accepts null to clear & rejects reserved preset
    await assert.rejects(
      () => svc.avatarUpdateChatWorker('oc_1', { agentPreset: 'feishu-control' }),
      (err) => err?.code === 'reserved_preset',
    );
    await svc.avatarUpdateChatWorker('oc_1', null);
    assert.deepEqual(avatarCalls.at(-1), { fn: 'updateChatWorker', chatId: 'oc_1', worker: null });

    // requestId passthrough on promptSession / focusSession / createBusinessSession
    const customReqId = 'feishu-bridge-ctrl-fixed-123';
    const prPassthrough = await svc.promptSession('sess_1', 'ping', { requestId: customReqId });
    assert.equal(prPassthrough.requestId, customReqId);
    assert.equal(env.harness.prompts.at(-1).opts.requestId, customReqId);
    const focusRes = await svc.focusSession('sess_1', { prompt: 'go', requestId: 'feishu-bridge-ctrl-focus-1' });
    assert.equal(focusRes.requestId, 'feishu-bridge-ctrl-focus-1');
    assert.equal(env.harness.prompts.at(-1).opts.requestId, 'feishu-bridge-ctrl-focus-1');

    // updateSessionConfig resolves base { provider, model } when only reasoningEffort is supplied, handles planMode & rejects no-ops/custom
    const commandsRun = [];
    env.harness.getSessionProjections = async (sid) => (sid === 'sess_1'
      ? {
        title: '核心重构会话',
        workingDirectory: '/repo/core',
        agentPreset: 'standard',
        modelSelection: { next: { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'low' } },
        permissions: { currentValue: 'workspace-write' },
        plan: { active: true },
      }
      : {});
    env.harness.executeCommand = async (sid, line) => {
      commandsRun.push({ sid, line });
      if (line === '/plan off' && sid === 'sess_plan_err') return { kind: 'error', text: 'cannot exit' };
      return { kind: 'success', text: 'ok' };
    };
    const enrichedState = await svc.getSessionState('sess_1');
    assert.equal(enrichedState.config.workingDirectory, '/repo/core');
    assert.equal(enrichedState.config.model.model, 'deepseek-reasoner');
    assert.equal(enrichedState.config.permissionPreset, 'workspace-write');
    assert.equal(enrichedState.config.planActive, true);

    const effOnly = await svc.updateSessionConfig('sess_1', { reasoningEffort: 'high', planMode: false });
    assert.deepEqual(effOnly.model, { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' });
    assert.equal(effOnly.planActive, false);
    assert.deepEqual(env.harness.selectedModels.at(-1), {
      sessionId: 'sess_1',
      selection: { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' },
    });
    assert.deepEqual(commandsRun.at(-1), { sid: 'sess_1', line: '/plan off' });

    await assert.rejects(() => svc.updateSessionConfig(ctrl.controlSessionId, { planMode: true }), (err) => err?.code === 'bad-request');
    await assert.rejects(() => svc.updateSessionConfig('sess_1', { permissionPreset: 'custom' }), (err) => err?.code === 'bad-request');
    await assert.rejects(() => svc.updateSessionConfig('sess_1', { reasoningEffort: '' }), (err) => err?.code === 'bad-request');
    await assert.rejects(() => svc.updateSessionConfig('sess_1', { model: { provider: 'deepseek' } }), (err) => err?.code === 'bad-request');
    await assert.rejects(() => svc.updateSessionConfig('sess_plan_err', { planMode: false }), (err) => err?.code === 'bad-request');

    // Empty-string reasoningEffort strips nested business model.reasoningEffort & controlWorkspace change flags rebuild
    await svc.updateBridgeConfig({
      model: { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' },
      controlWorkspace: '/tmp/new-ctrl-ws',
    });
    const clearedEff = await svc.updateBridgeConfig({
      reasoningEffort: '',
      controlWorkspace: '/tmp/another-ctrl-ws',
    });
    assert.equal(clearedEff.bridge.reasoningEffort, null);
    assert.equal(clearedEff.bridge.model.reasoningEffort, undefined);
    assert.equal(clearedEff.controlWorkspaceRequiresRebuild, true);

    // avatarUpdateConfig strips nested worker.model.reasoningEffort when reasoningEffort is cleared with ""
    fakeAvatar.status = () => ({
      enabled: true,
      worker: { model: { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' }, reasoningEffort: 'high' },
      chats: [],
    });
    await svc.avatarUpdateConfig({ reasoningEffort: '' });
    assert.deepEqual(avatarCalls.at(-1).patch.worker, {
      reasoningEffort: null,
      model: { provider: 'deepseek', model: 'deepseek-chat' },
    });
  } finally {
    await env.cleanup();
  }
});

test('installConsoleRpc validates HTTP carrier requests and routes RPC envelopes', async () => {
  const env = await setupConsoleEnv();
  try {
    let registeredRoute = null;
    const ctx = {
      connection: {
        fetch: {
          register(route) {
            registeredRoute = route;
            return () => { registeredRoute = null; };
          },
        },
      },
    };

    const dispose = installConsoleRpc(ctx, env.handler);
    assert.equal(registeredRoute.path, RPC_PATH);

    const r415 = await registeredRoute.fetch(new Request('http://local/api/feishu-im', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'hi',
    }));
    assert.equal(r415.status, 415);

    const rBad = await registeredRoute.fetch(new Request('http://local/api/feishu-im', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'wrong', rpcId: 'r1' }),
    }));
    const badJson = await rBad.json();
    assert.equal(badJson.result.ok, false);
    assert.equal(badJson.result.error.code, 'bad-request');

    const rOk = await registeredRoute.fetch(new Request('http://local/api/feishu-im', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'client-request',
        rpcId: 'rpc-42',
        method: RPC_ENDPOINT,
        payload: { method: RPC_METHODS.CONSOLE_SNAPSHOT, payload: {} },
      }),
    }));
    const okJson = await rOk.json();
    assert.equal(okJson.type, 'server-response');
    assert.equal(okJson.rpcId, 'rpc-42');
    assert.equal(okJson.result.ok, true);
    assert.equal(okJson.result.value.version, '0.1.0-test');

    dispose();
    assert.equal(registeredRoute, null);
  } finally {
    await env.cleanup();
  }
});

test('built client.js loads via __ModuleLoader__, mounts slots, and wires host event lifecycle', async () => {
  const bundlePath = fileURLToPath(new URL('../client.js', import.meta.url));
  const code = await readFile(bundlePath, 'utf8');

  let loaded = null;
  vm.runInNewContext(code, {
    console,
    window: { __ModuleLoader__: { load(entry) { loaded = entry; } } },
  });

  assert.equal(loaded.id, '@czwjss/feishu-im');
  const fakeReact = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    Fragment: Symbol('Fragment'),
  };
  const plugin = loaded.factory((id) => {
    if (id === 'react') return fakeReact;
    throw new Error(`unexpected require: ${id}`);
  });
  assert.ok(Array.isArray(plugin.inject));

  const registered = [];
  const bus = new Map();
  const effectDisposers = [];
  plugin.apply({
    connection: {
      rpc: {
        async call() {
          return { ok: true, value: {} };
        },
      },
    },
    uiWorkspace: { openSession: () => {} },
    slots: {
      inject(_name, fn) { fn(); },
      register(meta, component) { registered.push({ meta, component }); },
    },
    on(event, fn, opts) {
      assert.equal(opts?.global, true);
      if (!bus.has(event)) bus.set(event, new Set());
      bus.get(event).add(fn);
      return () => { bus.get(event)?.delete(fn); };
    },
    effect(fn) {
      const dispose = fn();
      if (typeof dispose === 'function') effectDisposers.push(dispose);
    },
  });

  assert.equal(registered.length, 2);
  assert.equal(registered.some((r) => r.meta.name === 'main' && r.meta.key === 'feishu-im'), true);
  assert.equal(registered.some((r) => r.meta.name === 'sidebar.panellist' && r.meta.id === 'feishu-im'), true);
  assert.equal(registered.some((r) => r.meta.name === 'conversation.input.dock'), false);
  assert.equal(registered.some((r) => r.meta.name === 'conversation.session.header.utilities'), false);

  assert.equal(bus.get('command/executed'), undefined);
  assert.equal(bus.get('connection/reset')?.size, 1);

  for (const d of effectDisposers) d();
  assert.equal(bus.get('connection/reset')?.size, 0);

  // Gracefully skips slot registration when connection is unavailable
  const skipped = [];
  const prevErr = console.error;
  console.error = () => {};
  try {
    plugin.apply({
      connection: null,
      uiWorkspace: { openSession: () => {} },
      slots: {
        inject(_name, fn) { fn(); },
        register(meta, component) { skipped.push({ meta, component }); },
      },
    });
  } finally {
    console.error = prevErr;
  }
  assert.equal(skipped.length, 0);
});

test('avatar.manage RPC enforces configured checks and resume_all defaults', async () => {
  const env = await setupConsoleEnv();
  try {
    const resumeAllCalls = [];
    const notConfiguredErr = (msg) => {
      const err = new Error(msg);
      err.code = 'not_configured';
      return err;
    };
    const fakeAvatar = {
      status() {
        return {
          enabled: true,
          directEnabled: true,
          authorized: true,
          suspendedCount: 3,
          takeoverCount: 2,
          manualSuspendedCount: 1,
          chats: [
            { chatId: 'oc_1', chatType: 'p2p', configured: true, suspended: true, suspendReason: 'owner_takeover' },
            { chatId: 'oc_2', chatType: 'p2p', configured: true, suspended: true, suspendReason: 'owner_takeover' },
            { chatId: 'oc_3', chatType: 'p2p', configured: true, suspended: true, suspendReason: 'manual' },
          ],
        };
      },
      sessionStatus(sessionId) {
        if (sessionId === 'sess_removed_grp') {
          return {
            isAvatarSession: true,
            configured: false,
            enabled: false,
            chat: { chatId: 'oc_g_rm', chatType: 'group', title: '旧群', configured: false, suspended: false },
          };
        }
        if (sessionId === 'sess_p2p_off') {
          return {
            isAvatarSession: true,
            configured: false,
            enabled: true,
            chat: { chatId: 'oc_p_off', chatType: 'p2p', title: '张三', configured: false, suspended: true, suspendReason: 'owner_takeover' },
          };
        }
        if (sessionId === 'sess_live') {
          return {
            isAvatarSession: true,
            configured: true,
            enabled: true,
            chat: { chatId: 'oc_1', chatType: 'p2p', title: '李四', configured: true, suspended: false },
          };
        }
        return { isAvatarSession: false, configured: false, enabled: false, chat: null };
      },
      async suspendChat(target) {
        if (target.sessionId === 'sess_removed_grp' || target.chatId === 'oc_g_rm') {
          throw notConfiguredErr('该群聊已移出分身监听列表');
        }
        return this.status();
      },
      async resumeChat(target) {
        if (target.sessionId === 'sess_p2p_off' || target.chatId === 'oc_p_off') {
          throw notConfiguredErr('未开启活跃私聊监听');
        }
        return this.status();
      },
      async resumeAllSuspended(...args) {
        resumeAllCalls.push(args);
        return { resumedCount: 3, avatar: this.status() };
      },
    };

    const handler = createConsoleRpcHandler({
      core: env.core,
      connectors: { bot: env.bot, router: env.router, harness: createFakeHarness(), avatar: fakeAvatar },
      version: '0.1.0-test',
    });

    const st = await handler(RPC_METHODS.AVATAR_MANAGE, { action: 'status' });
    assert.equal(st.ok, true);
    assert.equal(st.value.avatar.suspendedCount, 3);
    assert.equal('ownerInitiatedCount' in st.value.avatar, false);

    const rmInfo = await handler(RPC_METHODS.AVATAR_MANAGE, { action: 'session_status', sessionId: 'sess_removed_grp' });
    assert.equal(rmInfo.ok, true);
    assert.equal(rmInfo.value.isAvatarSession, true);
    assert.equal(rmInfo.value.configured, false);
    assert.equal(rmInfo.value.enabled, false);

    const p2pOff = await handler(RPC_METHODS.AVATAR_MANAGE, { action: 'session_status', sessionId: 'sess_p2p_off' });
    assert.equal(p2pOff.ok, true);
    assert.equal(p2pOff.value.configured, false);
    assert.equal(p2pOff.value.enabled, false);

    const badSuspend = await handler(RPC_METHODS.AVATAR_MANAGE, { action: 'suspend_chat', sessionId: 'sess_removed_grp' });
    assert.equal(badSuspend.ok, false);
    assert.equal(badSuspend.error.code, 'not_configured');

    const badResume = await handler(RPC_METHODS.AVATAR_MANAGE, { action: 'resume_chat', chatId: 'oc_p_off' });
    assert.equal(badResume.ok, false);
    assert.equal(badResume.error.code, 'not_configured');

    const resAll = await handler(RPC_METHODS.AVATAR_MANAGE, { action: 'resume_all' });
    assert.equal(resAll.ok, true);
    assert.equal(resAll.value.resumedCount, 3);
    assert.deepEqual(resumeAllCalls, [[]]);
  } finally {
    await env.cleanup();
  }
});

test('installConsoleEvents streams both avatar and bridge SSE events lazily and cleans up on dispose', async () => {
  let registered = null;
  const ctx = {
    connection: {
      fetch: {
        register(route) {
          registered = route;
          return () => { registered = null; };
        },
      },
    },
  };

  const makeEmitter = () => {
    const set = new Set();
    return {
      get size() { return set.size; },
      onStateChange(fn) {
        set.add(fn);
        return () => { set.delete(fn); };
      },
      emit(evt) {
        for (const fn of set) fn(evt);
      },
    };
  };

  const avatar = makeEmitter();
  const bridge = makeEmitter();

  // Skips gracefully when neither emits onStateChange
  const noopDispose = installConsoleEvents(ctx, {});
  assert.equal(registered, null);
  noopDispose();

  // Supports 2-arg call (avatar only)
  const dispose2 = installConsoleEvents(ctx, avatar);
  assert.equal(registered.path, EVENTS_PATH);
  dispose2();
  assert.equal(registered, null);

  // Supports combined avatar + bridge SSE channels
  const dispose = installConsoleEvents(ctx, avatar, { bridge, maxClients: 2, heartbeatMs: 0 });
  assert.equal(registered.path, EVENTS_PATH);
  assert.deepEqual(registered.methods, ['GET']);
  assert.equal(avatar.size, 0, 'avatar subscribes lazily');
  assert.equal(bridge.size, 0, 'bridge subscribes lazily');

  const decoder = new TextDecoder();
  const ac1 = new AbortController();
  const res1 = await registered.fetch(new Request('http://local/api/feishu-im/events', { method: 'GET', signal: ac1.signal }));
  assert.equal(res1.status, 200);
  assert.match(res1.headers.get('content-type'), /^text\/event-stream/);
  assert.equal(avatar.size, 1);
  assert.equal(bridge.size, 1);

  const reader1 = res1.body.getReader();
  const first = await reader1.read();
  assert.equal(decoder.decode(first.value), ': connected\n\n');

  const ac2 = new AbortController();
  const res2 = await registered.fetch(new Request('http://local/api/feishu-im/events', { method: 'GET', signal: ac2.signal }));
  assert.equal(res2.status, 200);
  const reader2 = res2.body.getReader();
  await reader2.read();

  // Enforces maxClients
  const res3 = await registered.fetch(new Request('http://local/api/feishu-im/events', { method: 'GET' }));
  assert.equal(res3.status, 503);

  // Broadcasts avatar event
  avatar.emit({ type: 'suspended', chatId: 'oc_1', sessionId: 'sess_1', reason: 'owner_takeover', at: 123 });
  const chunk1 = decoder.decode((await reader1.read()).value);
  const chunk2 = decoder.decode((await reader2.read()).value);
  assert.match(chunk1, /^event: avatar\ndata: /);
  assert.equal(chunk1, chunk2);
  const parsedAv = JSON.parse(chunk1.split('data: ')[1].trim());
  assert.equal(parsedAv.type, 'suspended');
  assert.equal(parsedAv.sessionId, 'sess_1');

  // Broadcasts bridge event
  bridge.emit({ type: 'focus_changed', sessionId: 'sess_biz_2', at: 456 });
  const bChunk1 = decoder.decode((await reader1.read()).value);
  const bChunk2 = decoder.decode((await reader2.read()).value);
  assert.match(bChunk1, /^event: bridge\ndata: /);
  assert.equal(bChunk1, bChunk2);
  const parsedBr = JSON.parse(bChunk1.split('data: ')[1].trim());
  assert.equal(parsedBr.type, 'focus_changed');
  assert.equal(parsedBr.sessionId, 'sess_biz_2');

  // Aborting client 1 keeps both emitters subscribed for client 2
  ac1.abort();
  const end1 = await reader1.read();
  assert.equal(end1.done, true);
  assert.equal(avatar.size, 1);
  assert.equal(bridge.size, 1);

  // Disposing closes remaining stream, unsubscribes both emitters, and unregisters route
  const savedRoute = registered;
  dispose();
  const end2 = await reader2.read();
  assert.equal(end2.done, true);
  assert.equal(avatar.size, 0);
  assert.equal(bridge.size, 0);
  assert.equal(registered, null);

  const afterDispose = await savedRoute.fetch(new Request('http://local/api/feishu-im/events', { method: 'GET' }));
  assert.equal(afterDispose.status, 503);
});

test('apply() removes control-agent restrict disposer from plugin tracking when agent.ctx.effect disposes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-apply-'));
  const pluginDisposers = [];
  const bus = new Map();
  const promptContexts = [];
  const promptSections = [];
  let rpcRoute = null;
  const fakeCtx = {
    credentials: createMemoryCredentials(),
    connection: {
      fetch: {
        register(route) {
          if (route.path === RPC_PATH) rpcRoute = route;
          return () => { if (rpcRoute === route) rpcRoute = null; };
        },
      },
    },
    inject(deps, fn) {
      if (Array.isArray(deps) && deps.includes('systemPrompt')) {
        fn({
          systemPrompt: {
            context(def) {
              promptContexts.push(def);
              return () => {};
            },
            section(def) {
              promptSections.push(def);
              return () => {};
            },
          },
          effect(cb) {
            const d = cb();
            if (typeof d === 'function') pluginDisposers.push(d);
          },
        });
      }
    },
    effect(fn) {
      const d = fn();
      if (typeof d === 'function') pluginDisposers.push(d);
    },
    on(event, fn) {
      if (!bus.has(event)) bus.set(event, new Set());
      bus.get(event).add(fn);
      return () => { bus.get(event)?.delete(fn); };
    },
    logger: () => ({ info() {}, warn() {}, error() {}, debug() {} }),
  };

  try {
    await applyPlugin(fakeCtx, { dshHome: dir, dataDir: join(dir, 'data') });
    const handlers = bus.get('agent/created');
    assert.equal(handlers?.size, 1);

    const makeAgent = (id, preset, { disposeSync = false } = {}) => {
      let restrictCalls = 0;
      let rawDisposeCalls = 0;
      let outerDisposeCalls = 0;
      let innerCleanup = null;
      const agent = {
        session: { id, header: { agentPreset: preset } },
        ctx: {
          tools: {
            restrict(opts) {
              restrictCalls += 1;
              assert.deepEqual(opts, { allow: ['feishu_control'] });
              return () => { rawDisposeCalls += 1; };
            },
          },
          effect(fn) {
            innerCleanup = fn();
            if (disposeSync) {
              innerCleanup?.();
              innerCleanup = null;
            }
            return () => {
              outerDisposeCalls += 1;
              innerCleanup?.();
              innerCleanup = null;
            };
          },
        },
      };
      return {
        agent,
        disposeAgent() {
          innerCleanup?.();
          innerCleanup = null;
        },
        stats: () => ({ restrictCalls, rawDisposeCalls, outerDisposeCalls }),
      };
    };

    const disposedEarly = makeAgent('sess_ctrl_1', 'feishu-control');
    const disposedSync = makeAgent('sess_ctrl_sync', 'feishu-control', { disposeSync: true });
    const liveCtrl = makeAgent('sess_ctrl_2', 'feishu-control');
    const plainBiz = makeAgent('sess_biz_1', 'coder');

    for (const fn of handlers) {
      fn({ agent: disposedEarly.agent, source: 'user' });
      fn({ agent: disposedSync.agent, source: 'user' });
      fn({ agent: liveCtrl.agent, source: 'user' });
      fn({ agent: plainBiz.agent, source: 'user' });
    }

    assert.equal(plainBiz.stats().restrictCalls, 0);
    assert.equal(disposedEarly.stats().restrictCalls, 1);
    assert.equal(disposedSync.stats().rawDisposeCalls, 1);

    // Verify systemPrompt contexts & avatar-scoped section: zero pollution to unrelated/control sessions
    const personaCtx = promptContexts.find((c) => c.name === 'feishu-im:control-persona');
    const sourceCtx = promptContexts.find((c) => c.name === 'feishu-im:source');
    const avatarSec = promptSections.find((s) => s.name === 'feishu-im:avatar-rules');
    assert.ok(personaCtx && sourceCtx && avatarSec);
    assert.equal(personaCtx.interpolate, false);
    assert.equal(sourceCtx.interpolate, false);
    assert.equal(avatarSec.interpolate, false);
    assert.equal(personaCtx.text({ agent: plainBiz.agent }), '');
    assert.match(personaCtx.text({ agent: liveCtrl.agent }), /feishu-control/);
    assert.equal(sourceCtx.text({ agent: plainBiz.agent }), '');
    assert.equal(sourceCtx.text({ agent: liveCtrl.agent }), '');
    assert.equal(avatarSec.text({ agent: plainBiz.agent }), '');
    assert.equal(avatarSec.text({ agent: liveCtrl.agent }), '');
    // Verify public `agent/inbox/claimed` listener is wired globally
    assert.equal(bus.get('agent/inbox/claimed')?.size, 1);

    // Agent 1 disposes on its own before plugin unload -> must detach from agentRestrictDisposers
    disposedEarly.disposeAgent();
    assert.equal(disposedEarly.stats().rawDisposeCalls, 1);

    // Unload plugin: only still-live control agent gets outer dispose called; disposed agents are NOT retained/called
    for (const d of pluginDisposers.reverse()) await d();
    assert.equal(disposedEarly.stats().outerDisposeCalls, 0, 'disposed agent must be untracked');
    assert.equal(disposedEarly.stats().rawDisposeCalls, 1);
    assert.equal(disposedSync.stats().outerDisposeCalls, 0, 'sync-disposed agent must never be tracked');
    assert.equal(liveCtrl.stats().outerDisposeCalls, 1, 'live agent must be cleaned up on plugin unload');
    assert.equal(liveCtrl.stats().rawDisposeCalls, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('console RPC hardening: clear cancels flows, health skips no-op save, custom preset rejected, launcherUrls, chatWorker effort strip, poll forceAll, error mapping', async () => {
  const pollOpts = [];
  const chatWorkerCalls = [];
  const fakeAvatar = {
    status: () => ({
      enabled: true,
      chats: [
        {
          chatId: 'oc_cw',
          worker: { model: { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' }, reasoningEffort: 'high' },
        },
      ],
    }),
    updateConfig: async (patch) => ({ enabled: false, ...patch }),
    pollOnce: async (opts) => { pollOpts.push(opts); return { polledChats: 1, queuedMessages: 0 }; },
    updateChatWorker: async (chatId, worker) => { chatWorkerCalls.push({ chatId, worker }); return { enabled: true, chats: [] }; },
  };
  const env = await setupConsoleEnv({ avatar: fakeAvatar });
  try {
    // Default version fallback is 0.3.2
    const defaultSvc = createControlService({ core: env.core, connectors: { router: env.router, harness: env.harness } });
    assert.equal((await defaultSvc.getSystemStatus()).version, '0.3.2');

    // Setup app and check launcherUrls includes distinct allWithoutSendAsUser
    const up = await env.handler(RPC_METHODS.APP_UPDATE, { appId: 'cli_h1', appSecret: 'sec_h1' });
    assert.equal(up.ok, true);
    assert.match(up.value.launcherUrls.all, /^https:\/\/open\.feishu\.cn\/page\/launcher\?clientID=cli_h1&addons=/);
    assert.match(up.value.launcherUrls.allWithoutSendAsUser, /^https:\/\/open\.feishu\.cn\/page\/launcher\?clientID=cli_h1&addons=/);
    assert.notEqual(up.value.launcherUrls.all, up.value.launcherUrls.allWithoutSendAsUser);

    // probeAppHealth saves once when botName/botOpenId change, and skips no-op saveApp on repeat call
    let saveCalls = 0;
    const origSaveApp = env.core.configStore.saveApp.bind(env.core.configStore);
    env.core.configStore.saveApp = async (...args) => {
      saveCalls += 1;
      return origSaveApp(...args);
    };
    const h1 = await env.handler(RPC_METHODS.APP_HEALTH, {});
    assert.equal(h1.ok, true);
    assert.equal(saveCalls, 1);
    const h2 = await env.handler(RPC_METHODS.APP_HEALTH, {});
    assert.equal(h2.ok, true);
    assert.equal(saveCalls, 1, 'probeAppHealth must skip saveApp when botName/botOpenId are unchanged');
    env.core.configStore.saveApp = origSaveApp;

    // permissionPreset: 'custom' rejected with bad-request across all worker writers
    for (const fn of [
      () => env.controlService.createBusinessSession({ permissionPreset: 'custom' }),
      () => env.controlService.updateSessionConfig('sess_1', { permissionPreset: 'custom' }),
      () => env.controlService.updateBridgeConfig({ permissionPreset: 'custom' }),
      () => env.controlService.avatarUpdateConfig({ permissionPreset: 'custom' }),
      () => env.controlService.avatarUpdateConfig({ worker: { permissionPreset: 'custom' } }),
      () => env.controlService.avatarUpdateChatWorker('oc_cw', { permissionPreset: 'custom' }),
    ]) {
      await assert.rejects(fn, (err) => err?.code === 'bad-request');
    }

    // avatarUpdateChatWorker strips nested model.reasoningEffort when reasoningEffort cleared via "" or null
    await env.controlService.avatarUpdateChatWorker('oc_cw', { reasoningEffort: '' });
    assert.deepEqual(chatWorkerCalls.at(-1), {
      chatId: 'oc_cw',
      worker: { reasoningEffort: null, model: { provider: 'deepseek', model: 'deepseek-chat' } },
    });
    await env.controlService.avatarUpdateChatWorker('oc_cw', {
      model: { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'medium' },
      reasoningEffort: null,
    });
    assert.deepEqual(chatWorkerCalls.at(-1), {
      chatId: 'oc_cw',
      worker: { reasoningEffort: null, model: { provider: 'deepseek', model: 'deepseek-reasoner' } },
    });

    // avatar.manage poll forwards forceAll (default true)
    assert.equal((await env.handler(RPC_METHODS.AVATAR_MANAGE, { action: 'poll' })).ok, true);
    assert.equal((await env.handler(RPC_METHODS.AVATAR_MANAGE, { action: 'poll', forceAll: false })).ok, true);
    assert.deepEqual(pollOpts, [{ forceAll: true }, { forceAll: false }]);

    // ensure_control does not forward model or reasoningEffort
    let routerEnsureArgs = null;
    const origEnsure = env.router.ensureControlSession.bind(env.router);
    env.router.ensureControlSession = async (opts) => {
      routerEnsureArgs = opts;
      return origEnsure(opts);
    };
    const ensured = await env.handler(RPC_METHODS.BRIDGE_MANAGE, {
      action: 'ensure_control',
      workspace: '/tmp/ws-a',
      title: '自定义总控',
      model: { provider: 'deepseek', model: 'deepseek-chat' },
      reasoningEffort: 'high',
    });
    assert.equal(ensured.ok, true);
    assert.equal(Object.hasOwn(routerEnsureArgs, 'model'), false);
    assert.equal(Object.hasOwn(routerEnsureArgs, 'reasoningEffort'), false);
    env.router.ensureControlSession = origEnsure;

    // normalizeSessions honors harness.isSessionArchived(sid) and falls back control title
    const ctrlId = ensured.value.controlSessionId;
    env.harness.sessions.set(ctrlId, { sessionId: ctrlId, cwd: '/tmp/ws-a', projections: { values: {} } });
    env.harness.sessions.set('sess_hook_arch', { sessionId: 'sess_hook_arch', cwd: '/tmp/ws-a', projections: { values: { title: '动态归档' } } });
    const origIsArch = env.harness.isSessionArchived;
    env.harness.isSessionArchived = (sid) => sid === 'sess_hook_arch' || origIsArch(sid);
    await env.core.configStore.saveBridge({ controlTitle: '兜底总控名' });
    const listed = await env.controlService.listSessions();
    assert.equal(listed.items.some((s) => s.sessionId === 'sess_hook_arch'), false);
    assert.equal(listed.items.find((s) => s.sessionId === ctrlId)?.title, '兜底总控名');
    env.harness.isSessionArchived = origIsArch;

    // KNOWN_ERROR_CODES mapping on APP_REGISTER / APP_UPDATE / APP_HEALTH / USER_AUTH + bot-less tolerance
    const botless = createConsoleRpcHandler({ core: env.core, connectors: { router: env.router, harness: env.harness } });
    for (const [method, payload, patchObj, key, code] of [
      [RPC_METHODS.APP_REGISTER, { action: 'begin' }, env.core.registration, 'begin', 'gateway/bad-request'],
      [RPC_METHODS.APP_UPDATE, { appId: 'cli_h1' }, env.core.configStore, 'saveApp', 'app_not_configured'],
      [RPC_METHODS.USER_AUTH, { action: 'begin' }, env.core.userAuth, 'beginLogin', 'session/not-found'],
    ]) {
      const orig = patchObj[key];
      patchObj[key] = async () => { throw Object.assign(new Error(code), { code }); };
      try {
        const res = await botless(method, payload);
        assert.equal(res.ok, false);
        assert.equal(res.error.code, code);
      } finally {
        patchObj[key] = orig;
      }
    }
    const origFocus = env.router.focusSession;
    env.router.focusSession = async () => { throw Object.assign(new Error('invalid'), { code: 'invalid_session' }); };
    const invRes = await botless(RPC_METHODS.BRIDGE_MANAGE, { action: 'focus', sessionId: 's_bad' });
    env.router.focusSession = origFocus;
    assert.equal(invRes.ok, false);
    assert.equal(invRes.error.code, 'invalid_session');

    // app.update({ clear: true }) cancels in-flight registration & userAuth login before clearing and returns userAuth + avatar
    const clearOrder = [];
    const origRegCancel = env.core.registration.cancel.bind(env.core.registration);
    const origAuthCancel = env.core.userAuth.cancelLogin.bind(env.core.userAuth);
    const origClearApp = env.core.configStore.clearApp.bind(env.core.configStore);
    env.core.registration.cancel = () => { clearOrder.push('reg.cancel'); return origRegCancel(); };
    env.core.userAuth.cancelLogin = () => { clearOrder.push('auth.cancel'); return origAuthCancel(); };
    env.core.configStore.clearApp = async () => { clearOrder.push('clearApp'); return origClearApp(); };
    const cleared = await env.handler(RPC_METHODS.APP_UPDATE, { clear: true });
    assert.equal(cleared.ok, true);
    assert.equal(clearOrder.indexOf('reg.cancel'), 0);
    assert.equal(clearOrder.indexOf('auth.cancel'), 1);
    assert.ok(clearOrder.indexOf('clearApp') > clearOrder.indexOf('auth.cancel'));
    assert.equal(cleared.value.app, null);
    assert.equal(Object.hasOwn(cleared.value, 'userAuth'), true);
    assert.equal(Object.hasOwn(cleared.value, 'avatar'), true);
    assert.equal(cleared.value.userAuth.authorized, false);
    assert.equal(cleared.value.avatar.enabled, true);
  } finally {
    await env.cleanup();
  }
});

test('avatar.manage create_session provisions P2P and group sessions idempotently under chat lock', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-avatar-create-'));
  try {
    const core = await createCoreRuntime({
      config: { dataDir: dir },
      credentials: createMemoryCredentials(),
      logger: { warn() {}, error() {}, info() {} },
    });
    const store = await new AvatarStore({
      configPath: join(dir, 'avatar-config.json'),
      statePath: join(dir, 'avatar-state.json'),
    }).load();
    await store.updateConfig((prev) => ({
      ...prev,
      directEnabled: true,
      groups: {
        oc_grp_new: { chatId: 'oc_grp_new', title: '研发群', mode: 'mention', keywords: [], replyToBots: false },
      },
    }));
    await store.updateChatState('oc_p2p_1', () => ({
      chatType: 'p2p',
      title: '许东泽',
      cursorMs: 1_700_000_000_000,
    }));

    const createdSessions = [];
    const archivedIds = new Set();
    const callLog = [];
    const harness = {
      available: true,
      isSessionArchived: (id) => archivedIds.has(id),
      ensureWorkspace: async (ws) => `ws:${ws}`,
      createSession: async (opts) => {
        await new Promise((r) => setTimeout(r, 15));
        const id = `sess_av_${createdSessions.length + 1}`;
        createdSessions.push({ id, ...opts });
        callLog.push({ op: 'create', id });
        return id;
      },
      renameSession: async (id, title) => {
        callLog.push({ op: 'rename', id, title });
      },
      prompt: async (id, text, opts) => {
        callLog.push({ op: 'prompt', id, text, requestId: opts?.requestId });
      },
      setSessionModel: async () => {},
      setSessionReasoningEffort: async () => {},
      setSessionPermissionPreset: async () => {},
      setSessionAgentPreset: async () => {},
      onEvent: () => () => {},
    };
    const events = [];
    const dispatcher = new AvatarDispatcher({ core, store, harness, logger: { warn() {}, error() {}, info() {} } });
    const avatar = createAvatarService({
      core,
      store,
      dispatcher,
      telemetry: new Map(),
      botP2pCache: new Set(),
      muteCache: new Map(),
      now: () => 1_700_000_123_000,
      getPollConcurrency: () => 4,
      parseCreateTimeMs: (v) => Number(v) || 0,
      isRateLimitError: () => false,
      runWithConcurrency: async () => {},
      getCycleMeta: () => ({ lastCycleAt: null, lastCycleError: null, backoffUntil: 0 }),
      recordRateLimit() {},
      setTelemetry() {},
      resolveChatId: (t) => (typeof t === 'string' ? t : t?.chatId || ''),
      notifyDispatcherSuspended: async () => {},
      emitStateChange: (ev) => events.push(ev),
      rescheduleAdaptive() {},
      stop() {},
    });
    const handler = createConsoleRpcHandler({
      core,
      connectors: { bot: { getStatus: () => ({ state: 'unconfigured' }), syncPolicy() {} }, router: { state: {} }, harness, avatar },
    });

    // Concurrent calls for the same P2P chat only provision one session
    const [r1, r2] = await Promise.all([
      handler(RPC_METHODS.AVATAR_MANAGE, { action: 'create_session', chatId: 'oc_p2p_1' }),
      handler(RPC_METHODS.AVATAR_MANAGE, { action: 'create_session', chatId: 'oc_p2p_1' }),
    ]);
    assert.equal(r1.ok, true, r1.error?.message);
    assert.equal(r2.ok, true, r2.error?.message);
    assert.equal(r1.value.sessionId, 'sess_av_1');
    assert.equal(r2.value.sessionId, 'sess_av_1');
    assert.deepEqual([r1.value.created, r2.value.created].sort(), [false, true]);
    assert.equal(createdSessions.length, 1);
    assert.equal(r1.value.avatar.chats.find((c) => c.chatId === 'oc_p2p_1')?.sessionId, 'sess_av_1');
    const p2pOps = callLog.filter((e) => e.id === 'sess_av_1');
    assert.deepEqual(p2pOps.map((e) => e.op), ['create', 'rename', 'prompt', 'rename']);
    assert.equal(p2pOps[1].title, '许东泽');
    assert.equal(p2pOps[3].title, '许东泽');
    assert.match(p2pOps[2].requestId, /^feishu-console-init-/);
    assert.match(p2pOps[2].text, /请勿调用任何工具/);

    // Terminal event on the init turn re-applies the pinned contact title once
    dispatcher.dispatchSessionEvent({ id: 'sess_av_1' }, { type: 'turn/end' });
    assert.equal(callLog.filter((e) => e.id === 'sess_av_1' && e.op === 'rename').length, 3);
    dispatcher.dispatchSessionEvent({ id: 'sess_av_1' }, { type: 'turn/end' });
    assert.equal(callLog.filter((e) => e.id === 'sess_av_1' && e.op === 'rename').length, 3);

    // Configured group without prior state entry seeds chatType, title, and cursorMs
    const rg = await handler(RPC_METHODS.AVATAR_MANAGE, { action: 'create_session', chatId: 'oc_grp_new' });
    assert.equal(rg.ok, true, rg.error?.message);
    assert.equal(rg.value.sessionId, 'sess_av_2');
    assert.equal(rg.value.title, '研发群');
    assert.equal(rg.value.created, true);
    const grpOps = callLog.filter((e) => e.id === 'sess_av_2');
    assert.deepEqual(grpOps.map((e) => e.op), ['create', 'rename', 'prompt', 'rename']);
    assert.equal(grpOps[3].title, '研发群');
    assert.equal(store.state.chats.oc_grp_new.chatType, 'group');
    assert.equal(store.state.chats.oc_grp_new.title, '研发群');
    assert.equal(store.state.chats.oc_grp_new.cursorMs, 1_700_000_123_000);
    assert.equal(events.filter((e) => e.type === 'session_created').length, 2);

    // Archiving a bound session clears its projected/persisted link so it can be recreated fresh
    archivedIds.add('sess_av_1');
    const afterArchive = await handler(RPC_METHODS.AVATAR_MANAGE, { action: 'status' });
    assert.equal(afterArchive.ok, true);
    assert.equal(afterArchive.value.avatar.chats.find((c) => c.chatId === 'oc_p2p_1')?.sessionId, null);
    assert.equal(dispatcher.isAvatarSession('sess_av_1'), false);
    assert.equal(avatar.sessionStatus('sess_av_1').isAvatarSession, false);
    // Recreating provisions a brand-new session with the original contact title
    const recreated = await handler(RPC_METHODS.AVATAR_MANAGE, { action: 'create_session', chatId: 'oc_p2p_1' });
    assert.equal(recreated.ok, true, recreated.error?.message);
    assert.equal(recreated.value.sessionId, 'sess_av_3');
    assert.equal(recreated.value.title, '许东泽');
    assert.equal(recreated.value.created, true);
    // Persisted detach ensures an explicit archive clears sessionId even if later unarchived
    archivedIds.add('sess_av_2');
    assert.equal(await avatar.detachArchivedSession('sess_av_2'), true);
    assert.equal(store.state.chats.oc_grp_new.sessionId, null);
    archivedIds.delete('sess_av_2');
    assert.equal(avatar.status().chats.find((c) => c.chatId === 'oc_grp_new')?.sessionId, null);

    // Unknown or unconfigured chat is rejected
    const missing = await handler(RPC_METHODS.AVATAR_MANAGE, { action: 'create_session', chatId: 'oc_unknown' });
    assert.equal(missing.ok, false);
    assert.equal(missing.error.code, 'not_configured');

    dispatcher.dispose();
    core.dispose();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
