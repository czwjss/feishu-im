import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as esbuild } from 'esbuild';
import { apply as applyPlugin, createAvatarCommand } from '../index.js';
import { createCoreRuntime } from '../src/core/index.js';
import { FeishuSkillManager } from '../src/skills/provider.js';
import { BridgeRouter } from '../src/connectors/session-router.js';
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
  const skills = new FeishuSkillManager({ customDir: core.paths.customSkillsDir });
  const connectors = { bot, router, harness, ...(avatar ? { avatar } : {}) };
  const presetsFn = () => agentPresets ?? [
    { id: 'coder', name: '研发' },
    { id: 'feishu-control', name: '飞书总控' },
  ];

  const controlService = createControlService({
    core,
    skills,
    connectors,
    listAgentPresets: presetsFn,
    version: '0.1.0-test',
  });

  const handler = createConsoleRpcHandler({
    core,
    skills,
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
    skills,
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
    assert.equal(Object.keys(RPC_METHODS).length, 9);
    assert.equal(RPC_METHODS.BRIDGE_MANAGE, 'bridge.manage');

    // 1. Initial snapshot
    const snap = await env.handler(RPC_METHODS.CONSOLE_SNAPSHOT, {});
    assert.equal(snap.ok, true);
    assert.equal(snap.value.app, null);
    assert.equal(snap.value.admin.source, 'none');
    assert.equal(snap.value.bridge.enabled, true);
    assert.equal(snap.value.bridge.controlWorkspace, null);
    assert.equal(snap.value.bridge.controlTitle, null);
    assert.equal(snap.value.bridge.controlModel, null);
    assert.equal(snap.value.bridge.controlReasoningEffort, null);
    assert.deepEqual(snap.value.boundSkills, { avatarDefault: [] });
    assert.equal(snap.value.presets.items.length, 3);
    assert.equal(snap.value.presets.items[0].tenantScopes, 9);
    assert.equal(snap.value.presets.items[0].events, 1);
    assert.equal(snap.value.presets.items[0].callbacks, 1);
    assert.equal(snap.value.skills.bundled.length, 3);
    assert.equal(snap.value.catalogs.sessions.length, 1);
    assert.equal(snap.value.catalogs.models[0].provider, 'deepseek');
    assert.equal(snap.value.catalogs.models[0].model, 'deepseek-chat');
    // `feishu-control` MUST be filtered out of worker agentPresets catalog
    assert.deepEqual(snap.value.catalogs.agentPresets.map((p) => p.id), ['coder']);

    // 2. QR app registration begin -> complete -> poll auto-starts bot
    const regBegin = await env.handler(RPC_METHODS.APP_REGISTER, { action: 'begin', preset: 'core' });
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

    // 5. Reconnect succeeds when bridge enabled, rejected when disabled
    const rec = await env.handler(RPC_METHODS.APP_RECONNECT, {});
    assert.equal(rec.ok, true);
    assert.equal(env.bot.stats.reconnectCalls, 1);

    // 6. User OAuth begin -> cancel -> revoke calls syncPolicy() and returns admin
    const uBegin = await env.handler(RPC_METHODS.USER_AUTH, { action: 'begin', preset: 'min' });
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
  } finally {
    await env.cleanup();
  }
});

test('console RPC handles bridge.manage lifecycle and independent skill.manage bindings before app setup', async () => {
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
    // 1. skill.manage bind works BEFORE app is configured & strictly accepts avatarDefault only (no bridgeDefault)
    const preBind = await env.handler(RPC_METHODS.SKILL_MANAGE, {
      action: 'bind',
      bridgeDefault: ['feishu-docs'],
      avatarDefault: [],
    });
    assert.equal(preBind.ok, true);
    assert.deepEqual(preBind.value.boundSkills, { avatarDefault: [] });
    assert.equal(Object.hasOwn(preBind.value.boundSkills, 'bridgeDefault'), false);
    assert.equal(preBind.value.boundSkills.chats, undefined);

    const preBind2 = await env.handler(RPC_METHODS.SKILL_MANAGE, {
      action: 'bind',
      avatarDefault: ['feishu-im-reply'],
    });
    assert.equal(preBind2.ok, true);
    assert.deepEqual(preBind2.value.boundSkills, { avatarDefault: ['feishu-im-reply'] });

    // 2. Configure app manually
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

    // 9c. Customizable control* fields live-sync title/model/effort on active control session, clear*, & rebuildControl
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
    assert.equal(ctrlCfg.value.bridge.controlModel.model, 'deepseek-reasoner');
    assert.equal(ctrlCfg.value.bridge.controlReasoningEffort, 'high');
    assert.equal(env.harness.renamed.length, renameCountBefore + 1);
    assert.deepEqual(env.harness.renamed.at(-1), { sessionId: controlId, title: '我的总控台' });
    assert.equal(env.router.state.activeSessionTitle, '我的总控台');
    assert.equal(env.harness.selectedModels.length, modelCountBefore + 1);
    assert.deepEqual(env.harness.selectedModels.at(-1), {
      sessionId: controlId,
      selection: { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' },
    });

    // clearControlReasoningEffort strips nested controlModel.reasoningEffort without requiring a new controlModel
    const effortCleared = await env.handler(RPC_METHODS.BRIDGE_MANAGE, {
      action: 'config',
      clearControlReasoningEffort: true,
    });
    assert.equal(effortCleared.ok, true);
    assert.equal(effortCleared.value.bridge.controlReasoningEffort, null);
    assert.equal(effortCleared.value.bridge.controlModel.provider, 'deepseek');
    assert.equal(effortCleared.value.bridge.controlModel.model, 'deepseek-reasoner');
    assert.equal(effortCleared.value.bridge.controlModel.reasoningEffort, undefined);
    assert.deepEqual(env.harness.selectedModels.at(-1), {
      sessionId: controlId,
      selection: { provider: 'deepseek', model: 'deepseek-reasoner' },
    });

    // clearControlModel must NOT fall back to business bridge.model on live control session
    const modelCallsBeforeClear = env.harness.selectedModels.length;
    const ctrlCleared = await env.handler(RPC_METHODS.BRIDGE_MANAGE, {
      action: 'config',
      clearControlWorkspace: true,
      clearControlTitle: true,
      clearControlModel: true,
      clearControlReasoningEffort: true,
    });
    assert.equal(ctrlCleared.ok, true);
    assert.equal(ctrlCleared.value.bridge.controlWorkspace, null);
    assert.equal(ctrlCleared.value.bridge.controlTitle, null);
    assert.equal(ctrlCleared.value.bridge.controlModel, null);
    assert.equal(ctrlCleared.value.bridge.controlReasoningEffort, null);
    assert.equal(env.harness.selectedModels.length, modelCallsBeforeClear, 'clearing controlModel must NOT push business bridge.model');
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
      model: { provider: 'deepseek', model: 'deepseek-chat' },
      reasoningEffort: 'low',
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

    // 10. Skill management CRUD (read bundled, save custom, delete custom)
    const readBundled = await env.handler(RPC_METHODS.SKILL_MANAGE, {
      action: 'read',
      name: 'feishu-im-reply',
      prefer: 'bundled',
    });
    assert.equal(readBundled.ok, true);
    assert.equal(readBundled.value.skill.source, 'bundled');
    assert.ok(readBundled.value.skill.files.some((entry) => entry.file === 'references/message-context.md'));

    const savedSkill = await env.handler(RPC_METHODS.SKILL_MANAGE, {
      action: 'save',
      name: 'feishu-weekly',
      content: '---\nname: feishu-weekly\ndescription: 周报技能\n---\n\n整理本周进展。',
    });
    assert.equal(savedSkill.ok, true);
    assert.equal(savedSkill.value.custom.some((s) => s.name === 'feishu-weekly'), true);

    const del = await env.handler(RPC_METHODS.SKILL_MANAGE, { action: 'delete', name: 'feishu-weekly' });
    assert.equal(del.ok, true);
    assert.equal(del.value.custom.some((s) => s.name === 'feishu-weekly'), false);
  } finally {
    await env.cleanup();
  }
});

test('createControlService exposes all 33 locked methods, omits clearApp/revokeUserAuth, and guards inputs', async () => {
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
      'listSkills',
      'bindSkills',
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
    assert.equal(expectedMethods.length, 33);
    for (const m of expectedMethods) {
      assert.equal(typeof svc[m], 'function', `expected method ${m}`);
    }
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

    // Empty-string reasoningEffort / controlReasoningEffort strips nested model.reasoningEffort & workspace change flags rebuild
    await svc.updateBridgeConfig({
      model: { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' },
      controlModel: { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' },
      controlWorkspace: '/tmp/new-ctrl-ws',
    });
    const clearedEff = await svc.updateBridgeConfig({
      reasoningEffort: '',
      controlReasoningEffort: '',
      controlWorkspace: '/tmp/another-ctrl-ws',
    });
    assert.equal(clearedEff.bridge.reasoningEffort, null);
    assert.equal(clearedEff.bridge.model.reasoningEffort, undefined);
    assert.equal(clearedEff.bridge.controlReasoningEffort, null);
    assert.equal(clearedEff.bridge.controlModel.reasoningEffort, undefined);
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
  const rpcCalls = [];
  const bus = new Map();
  const effectDisposers = [];
  plugin.apply({
    connection: {
      rpc: {
        async call(_ch, _ep, body) {
          rpcCalls.push(body);
          return {
            ok: true,
            value: {
              isAvatarSession: body?.payload?.sessionId === 'sess_av',
              configured: true,
              enabled: true,
              chat: body?.payload?.sessionId === 'sess_av'
                ? { chatId: 'oc_av', chatType: 'p2p', suspended: false, configured: true }
                : null,
            },
          };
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

  assert.equal(registered.length, 4);
  assert.equal(registered.some((r) => r.meta.name === 'main' && r.meta.key === 'feishu-im'), true);
  assert.equal(registered.some((r) => r.meta.name === 'conversation.input.dock' && r.meta.id === 'feishu-im-avatar-suspend'), true);
  assert.equal(registered.some((r) => r.meta.name === 'conversation.session.header.utilities' && r.meta.id === 'feishu-im-avatar-state'), true);
  assert.equal(registered.some((r) => r.meta.name === 'sidebar.panellist' && r.meta.id === 'feishu-im'), true);

  assert.equal(bus.get('command/executed')?.size, 1);
  assert.equal(bus.get('connection/reset')?.size, 1);
  for (const fn of bus.get('command/executed')) fn('sess_av', 'compact', { kind: 'success' });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(rpcCalls.length, 0);

  for (const fn of bus.get('command/executed')) fn('sess_av', 'avatar', { kind: 'success' });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].method, 'avatar.manage');
  assert.deepEqual({ ...rpcCalls[0].payload }, { action: 'session_status', sessionId: 'sess_av' });

  for (const d of effectDisposers) d();
  assert.equal(bus.get('command/executed')?.size, 0);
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

test('avatar.manage RPC and /avatar slash command enforce configured checks and resume_all defaults', async () => {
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
          suspendedCount: 1,
          takeoverCount: 1,
          manualSuspendedCount: 0,
          ownerInitiatedCount: 2,
          chats: [
            { chatId: 'oc_1', chatType: 'p2p', configured: true, suspended: true, suspendReason: 'owner_takeover' },
            { chatId: 'oc_2', chatType: 'p2p', configured: true, suspended: true, suspendReason: 'owner_initiated' },
            { chatId: 'oc_3', chatType: 'p2p', configured: true, suspended: true, suspendReason: 'owner_initiated' },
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
      async resumeAllSuspended(opts) {
        resumeAllCalls.push(opts);
        return { resumedCount: opts?.includeOwnerInitiated ? 3 : 1, avatar: this.status() };
      },
    };

    const handler = createConsoleRpcHandler({
      core: env.core,
      skills: env.skills,
      connectors: { bot: env.bot, router: env.router, harness: createFakeHarness(), avatar: fakeAvatar },
      version: '0.1.0-test',
    });

    const st = await handler(RPC_METHODS.AVATAR_MANAGE, { action: 'status' });
    assert.equal(st.ok, true);
    assert.equal(st.value.avatar.suspendedCount, 1);
    assert.equal(st.value.avatar.ownerInitiatedCount, 2);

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

    const resDefault = await handler(RPC_METHODS.AVATAR_MANAGE, { action: 'resume_all' });
    assert.equal(resDefault.ok, true);
    assert.equal(resDefault.value.resumedCount, 1);
    assert.deepEqual(resumeAllCalls[0], { includeOwnerInitiated: false });

    const resInclude = await handler(RPC_METHODS.AVATAR_MANAGE, { action: 'resume_all', includeOwnerInitiated: true });
    assert.equal(resInclude.ok, true);
    assert.equal(resInclude.value.resumedCount, 3);
    assert.deepEqual(resumeAllCalls[1], { includeOwnerInitiated: true });
  } finally {
    await env.cleanup();
  }

  // `/avatar` DSH slash command logic
  const states = new Map([
    ['sess_grp_rm', {
      isAvatarSession: true,
      configured: false,
      enabled: false,
      chat: { chatId: 'oc_g1', chatType: 'group', title: '已移除群', configured: false, suspended: false },
    }],
    ['sess_p2p_off', {
      isAvatarSession: true,
      configured: false,
      enabled: false,
      chat: { chatId: 'oc_p1', chatType: 'p2p', title: '王五', configured: false, suspended: true, suspendReason: 'owner_takeover' },
    }],
    ['sess_init', {
      isAvatarSession: true,
      configured: true,
      enabled: true,
      chat: { chatId: 'oc_p2', chatType: 'p2p', title: '赵六', configured: true, suspended: true, suspendedAt: 1700000000000, suspendReason: 'owner_initiated' },
    }],
    ['sess_live', {
      isAvatarSession: true,
      configured: true,
      enabled: true,
      chat: { chatId: 'oc_g2', chatType: 'group', title: '活跃群', configured: true, suspended: false, suspendedAt: null, suspendReason: null },
    }],
    ['sess_race', {
      isAvatarSession: true,
      configured: true,
      enabled: true,
      chat: { chatId: 'oc_g3', chatType: 'group', title: '竞态群', configured: true, suspended: false },
    }],
  ]);

  let suspendCalls = 0;
  let resumeCalls = 0;
  const cmd = createAvatarCommand({
    sessionStatus: (sid) => states.get(sid) ?? { isAvatarSession: false, configured: false, enabled: false, chat: null },
    async suspendChat({ sessionId }) {
      suspendCalls += 1;
      if (sessionId === 'sess_race') {
        const err = new Error('群聊刚刚被移除');
        err.code = 'not_configured';
        throw err;
      }
      const s = states.get(sessionId);
      s.chat = { ...s.chat, suspended: true, suspendedAt: Date.now(), suspendReason: 'manual' };
    },
    async resumeChat({ sessionId }) {
      resumeCalls += 1;
      const s = states.get(sessionId);
      s.chat = { ...s.chat, suspended: false, suspendedAt: null, suspendReason: null };
    },
  });

  const invoke = (sessionId, rawInput) => cmd.handler({ agent: { session: { id: sessionId } }, rawInput });

  const nonAv = await invoke('sess_other', 'status');
  assert.equal(nonAv.kind, 'error');

  const rmPause = await invoke('sess_grp_rm', 'pause');
  assert.equal(rmPause.kind, 'error');
  assert.match(rmPause.text, /已移出分身监听列表/);
  const rmResume = await invoke('sess_grp_rm', 'resume');
  assert.equal(rmResume.kind, 'error');
  assert.match(rmResume.text, /已移出分身监听列表/);
  const rmStatus = await invoke('sess_grp_rm', 'status');
  assert.equal(rmStatus.kind, 'success');
  assert.match(rmStatus.text, /已移出分身监听列表/);
  assert.equal(suspendCalls, 0);
  assert.equal(resumeCalls, 0);

  const p2pPause = await invoke('sess_p2p_off', 'pause');
  assert.equal(p2pPause.kind, 'error');
  assert.match(p2pPause.text, /活跃私聊监听/);
  const p2pResume = await invoke('sess_p2p_off', 'resume');
  assert.equal(p2pResume.kind, 'error');
  const p2pStatus = await invoke('sess_p2p_off', 'status');
  assert.equal(p2pStatus.kind, 'success');
  assert.match(p2pStatus.text, /活跃私聊监听未开启/);
  assert.match(p2pStatus.text, /本人接管/);

  const initStatus = await invoke('sess_init', 'status');
  assert.equal(initStatus.kind, 'success');
  assert.match(initStatus.text, /未接入/);
  assert.match(initStatus.text, /本人发起/);

  const paused = await invoke('sess_live', 'pause');
  assert.equal(paused.kind, 'success');
  assert.equal(suspendCalls, 1);
  const pausedSt = await invoke('sess_live', 'status');
  assert.match(pausedSt.text, /手动挂起/);
  const resumed = await invoke('sess_live', 'resume');
  assert.equal(resumed.kind, 'success');
  assert.match(resumed.text, /同步近期对话上下文/);
  assert.equal(resumeCalls, 1);

  const racePause = await invoke('sess_race', 'pause');
  assert.equal(racePause.kind, 'error');
  assert.match(racePause.text, /刚刚被移除/);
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

async function loadJsxModule(relPath, fakeReact) {
  const rootDir = fileURLToPath(new URL('..', import.meta.url));
  const out = await esbuild({
    absWorkingDir: rootDir,
    entryPoints: [relPath],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'browser',
    target: ['es2022'],
    jsx: 'transform',
    jsxFactory: 'React.createElement',
    jsxFragment: 'React.Fragment',
    loader: { '.svg': 'dataurl' },
    external: ['react'],
  });
  const mod = { exports: {} };
  const fn = new Function('module', 'exports', 'require', out.outputFiles[0].text);
  fn(mod, mod.exports, (id) => {
    if (id === 'react') return fakeReact;
    throw new Error(`unexpected require: ${id}`);
  });
  return mod.exports;
}

test('createAvatarSessionStore avoids focus/SSE spam, isolates bridge SSE events, and syncs via SSE + fallback', async () => {
  const fakeReact = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: Symbol('Fragment'),
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useRef: (init) => ({ current: init }),
    useEffect: () => {},
  };
  const mod = await loadJsxModule('client/AvatarSessionControls.jsx', fakeReact);

  const windowListeners = new Map();
  const docListeners = new Map();
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = {
    addEventListener(ev, fn) { windowListeners.set(ev, fn); },
    removeEventListener(ev, fn) { if (windowListeners.get(ev) === fn) windowListeners.delete(ev); },
  };
  globalThis.document = {
    visibilityState: 'visible',
    addEventListener(ev, fn) { docListeners.set(ev, fn); },
    removeEventListener(ev, fn) { if (docListeners.get(ev) === fn) docListeners.delete(ev); },
  };

  const createdSources = [];
  const makeFakeEventSource = (url) => {
    const handlers = new Map();
    const src = {
      url,
      readyState: 0,
      closed: false,
      addEventListener(ev, fn) { handlers.set(ev, fn); },
      emit(ev, payload) { handlers.get(ev)?.(payload); },
      close() { this.closed = true; this.readyState = 2; },
    };
    createdSources.push(src);
    return src;
  };

  const calls = [];
  const payloads = new Map([
    ['sess_plain', { isAvatarSession: false, configured: false, enabled: false, chat: null }],
    ['sess_avatar', {
      isAvatarSession: true,
      configured: true,
      enabled: true,
      chat: { chatId: 'oc_av_1', chatType: 'p2p', configured: true, suspended: false, suspendReason: null },
    }],
  ]);
  const connection = {
    rpc: {
      async call(_ch, _ep, body) {
        calls.push(body.payload.sessionId);
        return { ok: true, value: payloads.get(body.payload.sessionId) };
      },
    },
  };

  const store = mod.createAvatarSessionStore(connection, { eventSourceFactory: makeFakeEventSource });
  try {
    const unsubPlain = store.subscribe('sess_plain', () => {});
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(calls, ['sess_plain']);
    assert.equal(createdSources.length, 0);

    windowListeners.get('focus')?.();
    docListeners.get('visibilitychange')?.();
    store.invalidateAll();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(calls, ['sess_plain']);

    unsubPlain();
    const unsubPlain2 = store.subscribe('sess_plain', () => {});
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(calls, ['sess_plain']);

    const liveEvents = [];
    const unsubEvents = store.subscribeEvents((evt) => liveEvents.push(evt));
    const unsubAv = store.subscribe('sess_avatar', () => {});
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(calls, ['sess_plain', 'sess_avatar']);
    assert.equal(createdSources.length, 1);
    assert.equal(createdSources[0].url, mod.EVENTS_ROUTE);

    windowListeners.get('focus')?.();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(calls, ['sess_plain', 'sess_avatar', 'sess_avatar']);

    // Bridge SSE event forwards `channel: 'bridge'` to ConsoleApp listener and fires ZERO session_status RPCs
    createdSources[0].readyState = 1;
    createdSources[0].emit('open');
    const callsBeforeBridge = calls.length;
    createdSources[0].emit('bridge', { data: JSON.stringify({ type: 'focus_changed', sessionId: 'sess_biz' }) });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(calls.length, callsBeforeBridge, 'bridge SSE must NOT trigger avatar session_status RPCs');
    assert.equal(liveEvents.length, 1);
    assert.equal(liveEvents[0].channel, 'bridge');
    assert.equal(liveEvents[0].type, 'focus_changed');

    // Avatar SSE event tags `channel: 'avatar'` and refreshes matching avatar session
    payloads.set('sess_avatar', {
      isAvatarSession: true,
      configured: true,
      enabled: true,
      chat: { chatId: 'oc_av_1', chatType: 'p2p', configured: true, suspended: true, suspendedAt: 1700000000000, suspendReason: 'owner_takeover' },
    });
    createdSources[0].emit('avatar', { data: JSON.stringify({ type: 'suspended', chatId: 'oc_av_1', sessionId: 'sess_avatar', reason: 'owner_takeover' }) });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(store.getSnapshot('sess_avatar').chat.suspended, true);
    assert.equal(liveEvents.at(-1).channel, 'avatar');
    assert.equal(calls.filter((s) => s === 'sess_plain').length, 1);

    unsubEvents();
    unsubAv();
    assert.equal(createdSources[0].closed, true);
    unsubPlain2();
    assert.equal(windowListeners.size, 0);
    assert.equal(docListeners.size, 0);

    // ConsoleApp visibility hide -> show closes/reopens SSE and emits visibility_resync once
    const consoleEvents = [];
    const unsubConsole = store.subscribeEvents((evt) => consoleEvents.push(evt));
    assert.equal(createdSources.length, 2);
    const consoleSse1 = createdSources[1];
    consoleSse1.readyState = 1;
    consoleSse1.emit('open');
    assert.equal(consoleEvents.length, 0);

    globalThis.document.visibilityState = 'hidden';
    docListeners.get('visibilitychange')?.();
    assert.equal(consoleSse1.closed, true, 'hiding tab should close SSE');
    assert.equal(consoleEvents.length, 0);

    globalThis.document.visibilityState = 'visible';
    docListeners.get('visibilitychange')?.();
    assert.equal(createdSources.length, 3, 'returning visible should reopen SSE');
    assert.equal(consoleEvents.length, 1);
    assert.equal(consoleEvents[0].type, 'visibility_resync');
    createdSources[2].readyState = 1;
    createdSources[2].emit('open');
    assert.equal(consoleEvents.length, 1);
    unsubConsole();
    assert.equal(createdSources[2].closed, true);
    assert.equal(windowListeners.size, 0);
    assert.equal(docListeners.size, 0);

    // 3 early SSE failures disable SSE cleanly
    const failSources = [];
    const store2 = mod.createAvatarSessionStore(connection, {
      eventSourceFactory: (url) => {
        const s = makeFakeEventSource(url);
        failSources.push(s);
        return s;
      },
    });
    const unsub2 = store2.subscribe('sess_avatar', () => {});
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(failSources.length, 1);
    failSources[0].emit('error');
    failSources[0].emit('error');
    assert.equal(failSources[0].closed, false);
    failSources[0].emit('error');
    assert.equal(failSources[0].closed, true, '3rd early error should close and disable SSE');
    unsub2();
    store2.dispose();
  } finally {
    store.dispose();
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

test('apply() removes control-agent restrict disposer from plugin tracking when agent.ctx.effect disposes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-apply-'));
  const pluginDisposers = [];
  const bus = new Map();
  const promptContexts = [];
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

    // Verify systemPrompt contexts: control-persona returns static CONTROL_PERSONA_PROMPT for control agents; source is Avatar-only
    const personaCtx = promptContexts.find((c) => c.name === 'feishu-im:control-persona');
    const sourceCtx = promptContexts.find((c) => c.name === 'feishu-im:source');
    assert.ok(personaCtx && sourceCtx);
    assert.equal(personaCtx.text({ agent: plainBiz.agent }), '');
    assert.match(personaCtx.text({ agent: liveCtrl.agent }), /feishu-control/);
    assert.equal(sourceCtx.text({ agent: plainBiz.agent }), '');
    assert.equal(sourceCtx.text({ agent: liveCtrl.agent }), '');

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
