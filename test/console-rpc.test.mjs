import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCoreRuntime } from '../src/core/index.js';
import { FeishuSkillManager } from '../src/skills/provider.js';
import { SessionRouter } from '../src/connectors/session-router.js';
import {
  createConsoleRpcHandler,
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
  let reconnectCalls = 0;
  let syncCalls = 0;
  return {
    get stats() { return { startCalls, reconnectCalls, syncCalls }; },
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
    async resolveChatTitle({ chatId }) {
      if (chatId === 'oc_placeholder_99a966') return '陈志文';
      return '';
    },
    async discoverBindTargets({ query = '' } = {}) {
      const all = [
        { chatId: 'oc_group_a', title: '研发核心群', chatType: 'group', source: 'bot_group' },
        { chatId: 'oc_placeholder_99a966', title: '陈志文', chatType: 'p2p', source: 'existing' },
      ];
      return query ? all.filter((x) => x.title.includes(query)) : all;
    },
  };
}

function createFakeHarness() {
  const renamed = [];
  return {
    available: true,
    renamed,
    async listSessions() {
      return [
        { sessionId: 'sess_1', cwd: '/tmp/ws-a', updatedAt: '2026-11-27T10:00:00Z', projections: { values: { title: '主研发会话' } } },
        { sessionId: 'sess_archived', projections: { values: { title: '已归档' } } },
        { sessionId: 'sess_sub', origin: 'subagent', projections: { values: { title: '子任务' } } },
      ];
    },
    async renameSession(sessionId, title) {
      renamed.push({ sessionId, title });
      return title;
    },
    async workspaceBaseline() {
      return { items: [{ path: '/tmp/ws-a', title: '工作区 A' }], archivedSessionIds: ['sess_archived'] };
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
    isSessionArchived() { return false; },
  };
}

async function setupConsoleEnv() {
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
  const router = await new SessionRouter({
    path: core.paths.bindings,
    configStore: core.configStore,
    harness,
  }).load();
  const bot = createFakeBot(core.configStore);
  const skills = new FeishuSkillManager({ customDir: core.paths.customSkillsDir });
  const connectors = { bot, router, harness };

  const handler = createConsoleRpcHandler({
    core,
    skills,
    connectors,
    listAgentPresets: () => [{ id: 'coder', name: '研发' }],
    version: '0.1.0-test',
  });

  return {
    dir,
    core,
    credentials,
    bot,
    router,
    skills,
    handler,
    completeRegister: (payload) => finishRegister?.(payload),
    async cleanup() {
      core.dispose();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

test('console RPC handles snapshot, app.register, app.update, app.health, app.reconnect', async () => {
  const env = await setupConsoleEnv();
  try {
    // 1. Initial snapshot
    const snap = await env.handler(RPC_METHODS.CONSOLE_SNAPSHOT, {});
    assert.equal(snap.ok, true);
    assert.equal(snap.value.app, null);
    assert.equal(snap.value.presets.items.length, 3);
    assert.equal(snap.value.skills.bundled.length, 3);
    assert.equal(snap.value.catalogs.sessions.length, 1);
    assert.equal(snap.value.catalogs.models[0].provider, 'deepseek');
    assert.equal(snap.value.catalogs.models[0].model, 'deepseek-chat');
    assert.equal(snap.value.catalogs.agentPresets[0].id, 'coder');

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
    // Secret must never be returned in app config
    assert.equal(JSON.stringify(regPoll.value.app).includes('sec_super_secret'), false);

    // 3. Explicit-save app.update policy
    const updated = await env.handler(RPC_METHODS.APP_UPDATE, {
      workspace: '/tmp/ws-a',
      busyMode: 'steer',
      reactionEmoji: 'OK',
      access: { group: 'allowlist', allowOpenIds: ['ou_1'], managers: ['ou_admin'] },
    });
    assert.equal(updated.ok, true);
    assert.equal(updated.value.app.workspace, '/tmp/ws-a');
    assert.equal(updated.value.app.busyMode, 'steer');
    assert.equal(updated.value.app.reactionEmoji, 'OK');
    assert.deepEqual(updated.value.app.access.managers, ['ou_admin']);
    assert.equal(env.bot.stats.syncCalls, 1);

    // 4. Health check probes OpenAPI, persists botName, and builds launcher deep links
    const health = await env.handler(RPC_METHODS.APP_HEALTH, { includeSendAsUser: false });
    assert.equal(health.ok, true);
    assert.equal(health.value.apiOk, true);
    assert.equal(health.value.app.botName, '测试机器人');
    assert.match(health.value.launcherUrls.all, /^https:\/\/open\.feishu\.cn\/page\/launcher\?clientID=cli_test_app&addons=/);

    // 5. Reconnect
    const rec = await env.handler(RPC_METHODS.APP_RECONNECT, {});
    assert.equal(rec.ok, true);
    assert.equal(env.bot.stats.reconnectCalls, 1);

    // 6. User OAuth begin -> cancel -> revoke
    const uBegin = await env.handler(RPC_METHODS.USER_AUTH, { action: 'begin', preset: 'min' });
    assert.equal(uBegin.ok, true);
    assert.equal(uBegin.value.userAuth.login.state, 'pending');
    assert.equal(uBegin.value.userAuth.login.userCode, 'ABCD-1234');

    const uCancel = await env.handler(RPC_METHODS.USER_AUTH, { action: 'cancel' });
    assert.equal(uCancel.ok, true);
    assert.equal(uCancel.value.userAuth.login.state, 'cancelled');

    const uRevoke = await env.handler(RPC_METHODS.USER_AUTH, { action: 'revoke' });
    assert.equal(uRevoke.ok, true);
    assert.equal(uRevoke.value.userAuth.authorized, false);

    // 7. Clear app
    const cleared = await env.handler(RPC_METHODS.APP_UPDATE, { clear: true });
    assert.equal(cleared.ok, true);
    assert.equal(cleared.value.app, null);
    assert.equal(cleared.value.bot.state, 'stopped');
  } finally {
    await env.cleanup();
  }
});

test('console RPC handles binding.list/set and skill.manage CRUD + bindings', async () => {
  const env = await setupConsoleEnv();
  try {
    // Configure app manually first
    const setup = await env.handler(RPC_METHODS.APP_UPDATE, {
      appId: 'cli_manual',
      appSecret: 'sec_manual',
    });
    assert.equal(setup.ok, true);

    // Bind chat <-> session, set next workspace, then unbind
    const b1 = await env.handler(RPC_METHODS.BINDING_SET, {
      action: 'bind',
      chatId: 'oc_chat_1',
      sessionId: 'sess_1',
      chatType: 'group',
      title: '研发群',
    });
    assert.equal(b1.ok, true);
    assert.equal(b1.value.binding.sessionId, 'sess_1');

    // Per-chat 5-knob Worker override (workspace/model/reasoningEffort/permissionPreset/agentPreset)
    const bWorker = await env.handler(RPC_METHODS.BINDING_SET, {
      action: 'worker',
      chatId: 'oc_chat_1',
      busyMode: 'steer',
      worker: {
        workspace: '/tmp/ws-a',
        model: { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'high' },
        reasoningEffort: 'high',
        permissionPreset: 'auto',
        agentPreset: 'coder',
      },
    });
    assert.equal(bWorker.ok, true);
    assert.equal(bWorker.value.binding.worker.workspace, '/tmp/ws-a');
    assert.equal(bWorker.value.binding.worker.reasoningEffort, 'high');
    assert.equal(bWorker.value.binding.worker.agentPreset, 'coder');
    assert.equal(bWorker.value.binding.worker.permissionPreset, 'auto');
    assert.equal(bWorker.value.binding.busyMode, 'steer');

    const bList = await env.handler(RPC_METHODS.BINDING_LIST, {});
    assert.equal(bList.ok, true);
    assert.equal(bList.value.bindings.length, 1);
    assert.equal(bList.value.bindings[0].busyMode, 'steer');
    assert.equal(bList.value.sessions.length, 1);
    assert.equal(bList.value.sessions[0].title, '主研发会话');

    // Placeholder title enrichment + discoverable contacts/groups
    await env.handler(RPC_METHODS.BINDING_SET, {
      action: 'bind',
      chatId: 'oc_placeholder_99a966',
      sessionId: 'sess_1',
      chatType: 'p2p',
      title: '飞书会话 · 99a966',
    });
    const enriched = await env.handler(RPC_METHODS.BINDING_LIST, {});
    assert.equal(enriched.ok, true);
    const p2pRow = enriched.value.bindings.find((b) => b.chatId === 'oc_placeholder_99a966');
    assert.equal(p2pRow.title, '陈志文');

    const discovered = await env.handler(RPC_METHODS.BINDING_LIST, { action: 'discover', query: '研发' });
    assert.equal(discovered.ok, true);
    assert.equal(discovered.value.targets.length, 1);
    assert.equal(discovered.value.targets[0].title, '研发核心群');

    const bUnbind = await env.handler(RPC_METHODS.BINDING_SET, { action: 'unbind', chatId: 'oc_chat_1' });
    assert.equal(bUnbind.ok, true);
    assert.equal(bUnbind.value.binding.sessionId, null);

    // Skill management: read bundled, save custom override, bind defaults, delete custom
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

    const bound = await env.handler(RPC_METHODS.SKILL_MANAGE, {
      action: 'bind',
      defaultSkills: ['feishu-im-reply', 'feishu-weekly'],
      avatarDefaultSkills: ['feishu-workspace-ops'],
      chatId: 'oc_chat_1',
      chatSkills: ['feishu-docs'],
    });
    assert.equal(bound.ok, true);
    assert.deepEqual(bound.value.boundSkills.default, ['feishu-im-reply', 'feishu-weekly']);
    assert.deepEqual(bound.value.boundSkills.avatarDefault, ['feishu-workspace-ops']);
    assert.deepEqual(bound.value.boundSkills.chats.oc_chat_1, ['feishu-docs']);

    const del = await env.handler(RPC_METHODS.SKILL_MANAGE, {
      action: 'delete',
      name: 'feishu-weekly',
    });
    assert.equal(del.ok, true);
    assert.equal(del.value.custom.some((s) => s.name === 'feishu-weekly'), false);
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

    // Reject non-JSON content type
    const r415 = await registeredRoute.fetch(new Request('http://local/api/feishu-im', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: 'hi',
    }));
    assert.equal(r415.status, 415);

    // Reject malformed RPC envelope
    const rBad = await registeredRoute.fetch(new Request('http://local/api/feishu-im', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'wrong', rpcId: 'r1' }),
    }));
    const badJson = await rBad.json();
    assert.equal(badJson.result.ok, false);
    assert.equal(badJson.result.error.code, 'bad-request');

    // Valid snapshot RPC envelope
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

test('built client.js loads via __ModuleLoader__ and mounts sidebar + main slots', async () => {
  const bundlePath = fileURLToPath(new URL('../client.js', import.meta.url));
  const code = await readFile(bundlePath, 'utf8');

  let loaded = null;
  const sandbox = {
    console,
    window: {
      __ModuleLoader__: {
        load(entry) { loaded = entry; },
      },
    },
  };
  vm.runInNewContext(code, sandbox);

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
  const fakeCtx = {
    connection: { rpc: { call: async () => ({ ok: true, value: {} }) } },
    uiWorkspace: { openSession: () => {} },
    slots: {
      inject(_name, fn) { fn(); },
      register(meta, component) { registered.push({ meta, component }); },
    },
  };
  plugin.apply(fakeCtx);

  assert.equal(registered.length, 2);
  assert.equal(registered.some((r) => r.meta.name === 'main' && r.meta.key === 'feishu-im'), true);
  const sidebar = registered.find((r) => r.meta.name === 'sidebar.panellist' && r.meta.id === 'feishu-im');
  assert.ok(sidebar);
  assert.equal(sidebar.meta.order, 24);
  assert.equal(sidebar.meta.label(), '飞书 IM');
  const iconEl = sidebar.component({ size: 20 });
  assert.equal(iconEl.type, 'img');
  assert.match(iconEl.props.src, /^data:image\/svg\+xml/);

  // Missing connection.rpc.call should skip UI slot registration cleanly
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
