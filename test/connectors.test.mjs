import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { AppConfigStore, CONTROL_PRESET_ID } from '../src/core/store.js';
import { extractInteractiveCardText } from '../src/core/message-codec.js';
import {
  AvatarStore,
  BotConnector,
  BridgeRouter,
  CONTROL_PERSONA_PROMPT,
  CONTROL_SESSION_TITLE,
  HarnessAdapter,
  InteractionController,
  TurnStreamManager,
  buildAvatarAddGroupCard,
  buildAvatarStatusCard,
  buildClosedCard,
  buildControlPresetDefinition,
  buildNewSessionCard,
  buildSessionSwitcherCard,
  extractRawSessionTitle,
  filterVisibleSessions,
  isBlankSession,
  isControlAgent,
  provisionWorkerSession,
  registerControlPreset,
  withTurnReaction,
} from '../src/connectors/index.js';

async function waitFor(check, timeoutMs = 500) {
  const deadline = Date.now() + timeoutMs;
  while (!check() && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 10));
  }
}

function createMemoryCredentials() {
  const map = new Map();
  return {
    async resolve(ref) { return map.has(ref) ? { value: map.get(ref) } : null; },
    async set(ref, value) { map.set(ref, value); },
    async unset(ref) { map.delete(ref); },
  };
}

function makeFakeChannel(overrides = {}) {
  const handlers = {};
  const sent = [];
  const streamed = [];
  const updated = [];
  const reactions = [];
  const policyUpdates = [];
  const channel = {
    botIdentity: { openId: 'ou_bot', name: 'DSH助手' },
    handlers,
    sent,
    streamed,
    updated,
    reactions,
    policyUpdates,
    on(event, fn) { handlers[event] = fn; return () => {}; },
    async connect() {},
    async disconnect() {},
    getConnectionStatus() { return { state: 'connected' }; },
    updatePolicy(p) { policyUpdates.push(p); },
    async send(to, input, opts) { sent.push({ to, input, opts }); return { messageId: `om_out_${sent.length}` }; },
    async stream(to, input, opts) {
      let buf = '';
      await input.markdown({
        async append(chunk) { buf += chunk; },
      });
      streamed.push({ to, text: buf, opts });
      return { messageId: `om_stream_${streamed.length}` };
    },
    async addReaction(msgId, emoji) { reactions.push(['add', msgId, emoji]); return `rid_${emoji}`; },
    async removeReaction(msgId, rid) { reactions.push(['rm', msgId, rid]); },
    async updateCard(messageId, card) { updated.push({ messageId, card }); },
    ...overrides,
  };
  return channel;
}

test('BridgeRouter & control-preset: singleton control session, customization precedence, blank-session filtering, focus & archive', async () => {
  {
  const def = buildControlPresetDefinition();
  assert.equal(def.id, CONTROL_PRESET_ID);
  assert.equal(def.name, CONTROL_SESSION_TITLE);
  assert.deepEqual(def.plugins, []);
  assert.equal(/\/(home|sessions|use|new|stop|status|avatar|help)\b/.test(CONTROL_PERSONA_PROMPT), false);
  for (const cmd of ['/会话', '/切换', '/新建', '/分身', '/总控', '/停止']) {
    assert.ok(CONTROL_PERSONA_PROMPT.includes(cmd), `missing command ${cmd}`);
  }

  // Early dispose BEFORE register() promise resolves still runs returned unregister()
  let resolveReg;
  let unregistered = 0;
  const dispose = registerControlPreset({
    register: () => new Promise((r) => { resolveReg = r; }),
  });
  dispose();
  resolveReg(async () => { unregistered += 1; });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(unregistered, 1);

  // Normal register + dispose
  const dispose2 = registerControlPreset({
    register: async () => () => { unregistered += 1; },
  });
  await new Promise((r) => setTimeout(r, 10));
  dispose2();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(unregistered, 2);

  // isControlAgent priority & Avatar exclusion
  const avatarStore = { findChatBySession: (id) => (id === 'sess_avatar' ? { chatId: 'oc_1' } : null) };
  const router = { isControlSession: (id) => id === 'sess_ctrl' };
  const agentPresets = {
    composedPreset: (ctx) => ctx?.composed ?? undefined,
    presetForSession: (s) => s?.projected ?? undefined,
  };
  assert.equal(isControlAgent({ session: { id: 'sess_avatar', header: { agentPreset: CONTROL_PRESET_ID } } }, { avatarStore, router }), false);
  assert.equal(isControlAgent({ session: { id: 'sess_1' }, ctx: { composed: CONTROL_PRESET_ID } }, { agentPresets }), true);
  assert.equal(isControlAgent({ session: { id: 'sess_1' }, ctx: { composed: 'standard' } }, { agentPresets, router: { isControlSession: () => true } }), false);
  assert.equal(isControlAgent({ session: { id: 'sess_1', projected: CONTROL_PRESET_ID } }, { agentPresets }), true);
  assert.equal(isControlAgent({ session: { id: 'sess_1', header: { agentPreset: CONTROL_PRESET_ID } } }), true);
  assert.equal(isControlAgent({ session: { id: 'sess_ctrl' } }, { router }), true);
  assert.equal(isControlAgent({ session: { id: 'sess_other' } }, { router }), false);
  assert.equal(isControlAgent(null), false);
  // Non-throwing on faulty service
  assert.equal(isControlAgent({ session: { id: 'sess_1' }, ctx: {} }, {
    agentPresets: { composedPreset: () => { throw new Error('boom'); } },
  }), false);
  }

  {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-br-'));
  const creds = createMemoryCredentials();
  const configStore = await new AppConfigStore({ path: join(dir, 'config.json'), credentials: creds }).load();
  await configStore.saveApp({ appId: 'cli_r1', botName: '小金刚', adminOpenId: 'ou_admin' }, { appSecret: 'sec_r1' });
  await configStore.saveBridge({
    model: { provider: 'p1', model: 'm1', reasoningEffort: 'high' },
    permissionPreset: 'workspace-write',
    agentPreset: 'standard',
  });

  let createdIdx = 0;
  const createdReqs = [];
  const permCalls = [];
  const archived = new Set();
  const missing = new Set(['sess_missing']);
  const harness = {
    isSessionArchived: (id) => archived.has(id),
    ensureWorkspace: async (p) => `ws_${p}`,
    createSession: async (req) => {
      await new Promise((r) => setTimeout(r, 5));
      createdReqs.push(req);
      return `sess_${++createdIdx}`;
    },
    renameSession: async () => null,
    selectModel: async () => null,
    setPermission: async (sid, preset) => { permCalls.push({ sid, preset }); },
    getSessionState: async (sid) => {
      if (missing.has(sid)) throw Object.assign(new Error('not found'), { code: 'session/not-found' });
      return { running: false };
    },
  };

  const statePath = join(dir, 'bridge-state.json');
  const router = await new BridgeRouter({ path: statePath, configStore, harness }).load();
  const events = [];
  const unsub = router.onStateChange((e) => events.push(e.type));

  try {
    // 1. Concurrent ensureControlSession creates strictly ONE singleton session without forcing permissionPreset
    const [c1, c2] = await Promise.all([router.ensureControlSession(), router.ensureControlSession()]);
    assert.equal(c1, 'sess_1');
    assert.equal(c2, 'sess_1');
    assert.equal(createdReqs.length, 1);
    assert.equal(createdReqs[0].agentPreset, CONTROL_PRESET_ID);
    assert.equal(permCalls.length, 0, 'control session must leave permissionPreset default/null');
    assert.equal(router.activeSessionId, 'sess_1');

    // 2. createBusinessSession rejects reserved feishu-control preset
    await assert.rejects(
      () => router.createBusinessSession({ agentPreset: CONTROL_PRESET_ID }),
      (err) => err?.code === 'reserved_preset',
    );

    // 3. createBusinessSession merges over configStore.bridge & switches focus
    const biz = await router.createBusinessSession({ title: '修 Bug', focus: true });
    assert.equal(biz.sessionId, 'sess_2');
    assert.equal(createdReqs[1].agentPreset, 'standard');
    assert.equal(permCalls.at(-1).preset, 'workspace-write');
    assert.equal(router.activeSessionId, 'sess_2');
    assert.equal(router.activeSessionTitle, '修 Bug');

    // 4. Restart reloads persisted bridge-state.json cleanly
    await router.setAdminChatId('oc_admin_dm');
    const reloaded = await new BridgeRouter({ path: statePath, configStore, harness }).load();
    assert.equal(reloaded.adminChatId, 'oc_admin_dm');
    assert.equal(reloaded.controlSessionId, 'sess_1');
    assert.equal(reloaded.activeSessionId, 'sess_2');

    // 5. BridgeRouter no longer exposes contextForSession or inbound source tracking (pure native context)
    assert.equal(router.contextForSession, undefined);
    assert.equal(router.recordInboundSource, undefined);
    assert.equal(router.clearQuotedSource, undefined);
    assert.equal(router.getInboundSource, undefined);
    assert.equal(router.setActiveSourceResolver, undefined);

    // 6. Session reference resolution (home, 1-based index, exact ID, unique prefix, ambiguous prefix)
    router.rememberSessionList([
      { sessionId: 'sess_1', title: CONTROL_SESSION_TITLE, isControl: true },
      { sessionId: 'sess_alpha_1', title: 'Alpha 1' },
      { sessionId: 'sess_alpha_2', title: 'Alpha 2' },
    ]);
    assert.equal(router.resolveSessionRef('home').isControl, true);
    assert.equal(router.resolveSessionRef('2').sessionId, 'sess_alpha_1');
    assert.equal(router.resolveSessionRef('sess_alpha_2').sessionId, 'sess_alpha_2');
    assert.equal(router.resolveSessionRef('sess_alpha'), null, 'ambiguous prefix returns null');
    assert.equal(router.findSessionMatches('sess_alpha').length, 2);

    // 7. focusSession rejects archived & missing sessions
    archived.add('sess_2');
    await assert.rejects(() => router.focusSession('sess_2'), (err) => err?.code === 'session_archived');
    await assert.rejects(() => router.focusSession('sess_missing', { verify: true }), (err) => err?.code === 'session_not_found');

    // 8. ensureActiveSession falls back to control when active business session is archived
    const fallback = await router.ensureActiveSession();
    assert.equal(fallback.sessionId, 'sess_1');
    assert.equal(fallback.isControl, true);
    assert.equal(fallback.fallbackToControl, true);

    // 9. handleSessionArchived reconciles deleted control session
    await router.handleSessionArchived('sess_1');
    assert.equal(router.controlSessionId, null);
    assert.equal(router.activeSessionId, null);
    assert.ok(events.includes('control_created'));
    assert.ok(events.includes('session_created'));
    assert.ok(events.includes('focus_changed'));
    assert.ok(events.includes('session_archived'));
  } finally {
    unsub();
    router.dispose();
    await rm(dir, { recursive: true, force: true });
  }
  }

  {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-w3-'));
  const creds = createMemoryCredentials();
  const configStore = await new AppConfigStore({ path: join(dir, 'config.json'), credentials: creds }).load();
  await configStore.saveApp({ appId: 'cli_w3', adminOpenId: 'ou_admin' }, { appSecret: 'sec_w3' });

  let seq = 0;
  const calls = [];
  const harness = {
    isSessionArchived: () => false,
    ensureWorkspace: async (p) => (p === '/fallback/cwd' ? null : `ws:${p}`),
    createSession: async (req) => {
      const id = `sess_c_${++seq}`;
      calls.push({ kind: 'create', id, req });
      return id;
    },
    renameSession: async (id, title) => { calls.push({ kind: 'rename', id, title }); },
    selectModel: async (id, sel) => { calls.push({ kind: 'model', id, sel }); },
    setPermission: async (id, preset) => { calls.push({ kind: 'perm', id, preset }); },
    listSessions: async () => [
      { sessionId: 'sess_ctrl', blank: true },
      { sessionId: 'sess_active', blank: true },
      { sessionId: 'sess_avatar', title: 'sess_avatar' },
      { sessionId: 'sess_running', blank: true, running: true },
      { sessionId: 'sess_named', title: '线上排障', blank: false },
      { sessionId: 'sess_has_prompt', projections: { values: { sessionListMetadata: { lastPromptAt: 1_700_000_000_000 } } } },
      { sessionId: 'sess_has_msgs', hasMessages: true },
      { sessionId: 'sess_meta_nonblank', projections: { values: { sessionListMetadata: { blank: false, lastPromptAt: null } } } },
      { sessionId: 'sess_blank_flag', title: '新建但空白', blank: true },
      { sessionId: 'sess_meta_blank', projections: { values: { title: 'x', sessionListMetadata: { blank: true } } } },
      { sessionId: 'sess_cold_unnamed', title: 'sess_cold_unnamed', blank: false },
      { sessionId: 'sess_archived_blank', blank: true },
      { sessionId: 'sess_sub', title: '子任务', origin: 'subagent' },
      { sessionId: 'sess_mig', title: '旧格式', formatStatus: 'migration-required' },
    ],
    workspaceBaseline: async () => ({ archivedSessionIds: ['sess_archived_blank'] }),
  };

  const router = await new BridgeRouter({ path: join(dir, 'bridge-state.json'), configStore, harness }).load();
  try {
    // 1. Resolves strictly to DSH defaults when `bridge.control*` unset (zero fallback to `bridge.*`)
    await configStore.saveBridge({
      workspace: '/default/ws',
      model: { provider: 'p_def', model: 'm_def' },
      reasoningEffort: 'low',
      permissionPreset: 'read-only',
    });
    const s1 = await router.ensureControlSession();
    assert.equal(s1, 'sess_c_1');
    assert.deepEqual(calls.find((c) => c.id === s1 && c.kind === 'create').req, {
      agentPreset: CONTROL_PRESET_ID,
    });
    assert.equal(calls.find((c) => c.id === s1 && c.kind === 'rename').title, CONTROL_SESSION_TITLE);
    assert.equal(calls.find((c) => c.id === s1 && c.kind === 'model'), undefined, 'control session must not inherit bridge.model / bridge.reasoningEffort');
    assert.equal(calls.some((c) => c.kind === 'perm'), false, 'permissionPreset remains null for control session');

    // 2. `bridge.controlWorkspace` / `bridge.controlTitle` override DSH defaults; legacy `controlModel` / `controlReasoningEffort` are ignored
    await configStore.saveBridge({
      controlWorkspace: '/ctrl/ws',
      controlTitle: '我的总控台',
      controlModel: { provider: 'p_ctrl', model: 'm_ctrl' },
      controlReasoningEffort: 'high',
    });
    const s2 = await router.ensureControlSession({ forceNew: true });
    assert.equal(calls.find((c) => c.id === s2 && c.kind === 'create').req.workspaceId, 'ws:/ctrl/ws');
    assert.equal(calls.find((c) => c.id === s2 && c.kind === 'rename').title, '我的总控台');
    assert.equal(router.activeSessionTitle, '我的总控台');
    assert.equal(calls.find((c) => c.id === s2 && c.kind === 'model'), undefined, 'control session must follow DSH default model and ignore legacy bridge.controlModel');

    // 3. Explicit args override `bridge.control*` and fall back to `cwd` when `ensureWorkspace` returns null
    const s3 = await router.ensureControlSession({
      forceNew: true,
      cwd: '/fallback/cwd',
      title: '临时总控',
      model: { provider: 'p_arg', model: 'm_arg' },
      reasoningEffort: 'medium',
    });
    assert.deepEqual(calls.find((c) => c.id === s3 && c.kind === 'create').req, {
      cwd: '/fallback/cwd',
      agentPreset: CONTROL_PRESET_ID,
    });
    assert.equal(calls.find((c) => c.id === s3 && c.kind === 'rename').title, '临时总控');
    assert.deepEqual(calls.find((c) => c.id === s3 && c.kind === 'model').sel, {
      provider: 'p_arg',
      model: 'm_arg',
      reasoningEffort: 'medium',
    });

    // 4. Shared title & blank-session filter helpers
    assert.equal(extractRawSessionTitle({ sessionId: 's_1', title: 's_1' }), '');
    assert.equal(extractRawSessionTitle({ sessionId: 's_1', projections: { values: { title: ' 标题 ' } } }), '标题');
    assert.equal(isBlankSession({ sessionId: 's', blank: true, running: true }), false);
    assert.equal(isBlankSession({ sessionId: 's', blank: true }), true);
    assert.equal(isBlankSession({ sessionId: 's', projections: { values: { sessionListMetadata: { blank: true } } } }), true);
    assert.equal(isBlankSession({ sessionId: 's', projections: { values: { sessionListMetadata: { blank: false, lastPromptAt: null } } } }), false);
    assert.equal(isBlankSession({ sessionId: 's', blank: false }), true);
    assert.equal(isBlankSession({ sessionId: 's', title: 's' }), true);
    assert.equal(isBlankSession({ sessionId: 's', title: '有标题' }), false);
    assert.equal(isBlankSession({ sessionId: 's', projections: { values: { sessionListMetadata: { lastPromptAt: 1 } } } }), false);
    assert.equal(isBlankSession({ sessionId: 's', hasMessages: true }), false);

    const raw = await harness.listSessions();
    const filtered = filterVisibleSessions(raw, {
      archivedIds: new Set(['sess_archived_blank']),
      controlSessionId: 'sess_ctrl',
      activeSessionId: 'sess_active',
      avatarSessionIds: new Set(['sess_avatar']),
    });
    assert.equal(filtered.archivedCount, 1);
    assert.equal('blankIds' in filtered, false);
    assert.deepEqual(
      filtered.items.map((s) => s.sessionId),
      ['sess_ctrl', 'sess_active', 'sess_avatar', 'sess_running', 'sess_named', 'sess_has_prompt', 'sess_has_msgs', 'sess_meta_nonblank'],
    );

    const withBlankAndArchived = filterVisibleSessions(raw, {
      archivedIds: new Set(['sess_archived_blank']),
      includeArchived: true,
      includeBlank: true,
      controlSessionId: 'sess_ctrl',
      activeSessionId: 'sess_active',
      avatarSessionIds: new Set(['sess_avatar']),
    });
    assert.equal(withBlankAndArchived.items.length, 12);
    assert.equal(withBlankAndArchived.items.some((s) => s.sessionId === 'sess_sub' || s.sessionId === 'sess_mig'), false);

    // 5. `/会话` in BotConnector hides blank sessions by default while keeping protected ones
    const fakeChannel = makeFakeChannel();
    const core = {
      configStore,
      userAuth: { status: () => ({ authorized: false }) },
      resolveAdmin: () => configStore.resolveAdmin(core.userAuth),
      resolveAdminOpenId: () => configStore.resolveAdminOpenId(core.userAuth),
      paths: { inboxDir: join(dir, 'inbox') },
      client: { request: async () => ({ data: {} }) },
    };
    const interactions = new InteractionController({ sendCard: async () => 'om_i', updateCard: async () => {} });
    const fakeAvatarStore = {
      state: { chats: { oc_a: { chatId: 'oc_a', sessionId: 'sess_avatar' } } },
      findChatBySession: (sid) => (sid === 'sess_avatar' ? { chatId: 'oc_a', sessionId: 'sess_avatar' } : null),
    };
    await router.focusSession('sess_active');
    const bot = new BotConnector({
      core, harness, router, interactions, avatarStore: fakeAvatarStore, channelFactory: () => fakeChannel,
    });
    await bot.start();
    await fakeChannel.handlers.message({
      messageId: 'om_ls', chatId: 'oc_dm', chatType: 'p2p', senderId: 'ou_admin', content: '/会话', resources: [],
    });
    const shownIds = router.lastSessionList.map((s) => s.sessionId);
    assert.equal(shownIds.includes('sess_blank_flag'), false);
    assert.equal(shownIds.includes('sess_meta_blank'), false);
    assert.equal(shownIds.includes('sess_cold_unnamed'), false);
    assert.equal(shownIds.includes('sess_active'), true);
    assert.equal(shownIds.includes('sess_avatar'), true);
    assert.equal(shownIds.includes('sess_running'), true);
    assert.equal(shownIds.includes('sess_named'), true);
    await bot.dispose();
    interactions.dispose();
  } finally {
    router.dispose();
    await rm(dir, { recursive: true, force: true });
  }
  }
});

test('BotConnector: single-admin fail-closed gate, CardKit stream, fallback text, quotes, reactions, and slash commands', async () => {
  {
  const log = [];
  const ch = {
    async addReaction(msgId, emoji) { log.push(['add', msgId, emoji]); return `r_${emoji}`; },
    async removeReaction(msgId, rid) { log.push(['rm', msgId, rid]); },
  };

  const ok = await withTurnReaction(ch, 'om_1', async () => 'done');
  assert.equal(ok, 'done');
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(log, [
    ['add', 'om_1', 'Typing'],
    ['rm', 'om_1', 'r_Typing'],
  ]);

  log.length = 0;
  await assert.rejects(() => withTurnReaction(ch, 'om_2', async () => { throw new Error('boom'); }), /boom/);
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(log, [
    ['add', 'om_2', 'Typing'],
    ['add', 'om_2', 'DIZZY'],
    ['rm', 'om_2', 'r_Typing'],
  ]);

  const broken = { async addReaction() { throw new Error('perm'); } };
  assert.equal(await withTurnReaction(broken, 'om_3', async () => 42), 42);
  }

  {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-bot-'));
  const creds = createMemoryCredentials();
  const configStore = await new AppConfigStore({ path: join(dir, 'config.json'), credentials: creds }).load();
  await configStore.saveApp({ appId: 'cli_b1', brand: 'feishu', botName: '小金刚' }, { appSecret: 'sec_b1' });

  let channelOpts = null;
  let failStreamOnce = false;
  let fakeChannel = null;
  const promptCalls = [];
  const cancelCalls = [];
  const stateEvents = [];
  let promptHandler = null;
  let sessIdx = 0;
  const listedSessions = [
    { sessionId: 'sess_1', title: CONTROL_SESSION_TITLE, updatedAt: 1_700_000_000_000 },
    { sessionId: 'sess_biz_alpha', title: '后端排查', cwd: '/repo/api', updatedAt: 1_700_000_005_000 },
    { sessionId: 'sess_biz_beta', title: '前端优化', cwd: '/repo/web', updatedAt: 1_700_000_002_000 },
  ];

  const harness = {
    isSessionArchived: () => false,
    ensureWorkspace: async () => null,
    createSession: async () => `sess_${++sessIdx}`,
    renameSession: async () => null,
    selectModel: async () => null,
    setPermission: async () => null,
    listSessions: async () => listedSessions,
    workspaceBaseline: async () => ({ archivedSessionIds: [] }),
    getSessionState: async (sid) => {
      if (sid === 'sess_missing') throw Object.assign(new Error('missing'), { code: 'session/not-found' });
      return { running: false };
    },
    cancel: async (sid) => { cancelCalls.push(sid); },
    async prompt(sessionId, parts, opts) {
      promptCalls.push({ sessionId, parts, opts });
      await promptHandler?.(sessionId, parts, opts);
    },
  };

  let authState = { authorized: false };
  const avatarLog = [];
  const fakeAvatar = {
    status: () => ({
      enabled: true, directEnabled: false, authorized: true, suspendedCount: 1,
      chats: [{ chatId: 'oc_peer_1', title: '张三', suspended: true, suspendReason: 'owner_takeover', configured: true, pendingCount: 0 }],
    }),
    updateConfig: async (patch) => { avatarLog.push(['config', patch]); },
    pollOnce: async (opts) => { avatarLog.push(['poll', opts]); return { polledChats: 2, queuedMessages: 1 }; },
    suspendChat: async (t) => { avatarLog.push(['suspend', t]); },
    resumeChat: async (t) => { avatarLog.push(['resume', t]); },
    resumeAllSuspended: async (opts) => { avatarLog.push(['resume_all', opts]); return { resumedCount: 1 }; },
  };

  const innerCard = {
    schema: '2.0',
    header: { property: { title: { property: { content: '发布检查单' } } } },
    body: { elements: [{ tag: 'markdown', content: '1. 跑单测' }] },
  };
  const core = {
    configStore,
    userAuth: { status: () => authState },
    resolveAdmin: () => configStore.resolveAdmin(core.userAuth),
    resolveAdminOpenId: () => configStore.resolveAdminOpenId(core.userAuth),
    paths: { inboxDir: join(dir, 'inbox'), bridgeState: join(dir, 'bridge-state.json') },
    client: {
      request: async (req) => {
        if (req.method === 'GET' && req.path === '/open-apis/im/v1/messages/om_quoted_1') {
          return {
            data: {
              items: [{
                message_id: 'om_quoted_1',
                msg_type: 'interactive',
                sender: { id: 'ou_bot', sender_type: 'app' },
                body: { content: JSON.stringify({ json_card: JSON.stringify(innerCard) }) },
              }],
            },
          };
        }
        return { data: {} };
      },
    },
  };

  const router = await new BridgeRouter({ path: core.paths.bridgeState, configStore, harness }).load();
  const interactions = new InteractionController({ sendCard: async () => 'om_c', updateCard: async () => {} });
  const bot = new BotConnector({
    core,
    harness,
    router,
    interactions,
    avatar: fakeAvatar,
    cardPatchDelayMs: 0,
    channelFactory: (opts) => {
      channelOpts = opts;
      fakeChannel = makeFakeChannel({
        async stream(to, input, sOpts) {
          if (failStreamOnce) {
            failStreamOnce = false;
            throw new Error('cardkit unavailable');
          }
          let buf = '';
          await input.markdown({ async append(chunk) { buf += chunk; } });
          fakeChannel.streamed.push({ to, text: buf, opts: sOpts });
          return { messageId: 'om_stream' };
        },
      });
      return fakeChannel;
    },
  });
  bot.onStateChange((e) => stateEvents.push(e.type));

  try {
    // 1. Fail-closed when no adminOpenId is resolved
    await bot.start();
    assert.equal(channelOpts.policy.dmMode, 'disabled');
    assert.deepEqual(channelOpts.policy.dmAllowlist, []);
    assert.equal(Object.hasOwn(fakeChannel.handlers, 'reject'), false);
    await fakeChannel.handlers.message({
      messageId: 'om_no_admin', chatId: 'oc_x', chatType: 'p2p', senderId: 'ou_anyone', content: 'hi', resources: [],
    });
    assert.equal(promptCalls.length, 0);

    // 2. Authorizing user OAuth -> syncPolicy updates SDK allowlist to single admin
    authState = { authorized: true, user: { openId: 'ou_admin', name: '管理员' } };
    bot.syncPolicy();
    assert.deepEqual(fakeChannel.policyUpdates.at(-1).dmMode, 'allowlist');
    assert.deepEqual(fakeChannel.policyUpdates.at(-1).dmAllowlist, ['ou_admin']);
    assert.ok(stateEvents.includes('config_updated'));

    // 3. Drops group messages, bot messages, and non-admin P2P DMs
    await fakeChannel.handlers.message({ messageId: 'm_grp', chatId: 'oc_g', chatType: 'group', senderId: 'ou_admin', content: 'hi', resources: [] });
    await fakeChannel.handlers.message({ messageId: 'm_bot', chatId: 'oc_dm', chatType: 'p2p', senderId: 'ou_admin', senderType: 'app', content: 'hi', resources: [] });
    await fakeChannel.handlers.message({ messageId: 'm_other', chatId: 'oc_dm2', chatType: 'p2p', senderId: 'ou_stranger', content: 'hi', resources: [] });
    assert.equal(promptCalls.length, 0);

    // 4. Direct admin DM -> auto-creates singleton control session, streams CardKit 2.0 with `feishu-bridge-*` rpcId, captures adminChatId, prepends inline quote to visible prompt text
    fakeChannel.downloadResource = async () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    let seenPromptText = '';
    promptHandler = async (sessionId, parts, opts) => {
      assert.ok(opts.requestId.startsWith('feishu-bridge-'));
      assert.equal(opts.requestId.startsWith('feishu-bridge-ctrl-'), false);
      seenPromptText = parts.find((p) => p.type === 'text')?.text ?? '';
      setTimeout(() => {
        bot.dispatchSessionEvent({ id: sessionId }, { type: 'turn/start' });
        bot.dispatchSessionEvent({ id: sessionId }, {
          type: 'user/message', surfaceOp: 'append', data: { source: { kind: 'user', rpcId: opts.requestId }, content: [{ type: 'text', text: 'hi' }] },
        });
        bot.dispatchAssistantStream({ session: { id: sessionId } }, { type: 'chunk', chunk: { type: 'text-delta', text: '总控回复 ![x](/etc/passwd)' } });
        bot.dispatchSessionEvent({ id: sessionId }, { type: 'turn/end' });
      }, 5);
    };
    await fakeChannel.handlers.message({
      messageId: 'om_in_1', chatId: 'oc_admin_dm', chatType: 'p2p', senderId: 'ou_admin',
      replyToMessageId: 'om_quoted_1', content: '查状态', resources: [{ type: 'image', fileKey: 'img_1' }],
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(router.adminChatId, 'oc_admin_dm');
    assert.equal(router.controlSessionId, 'sess_1');
    assert.equal(fakeChannel.streamed.length, 1);
    assert.equal(fakeChannel.streamed[0].text, '总控回复 [图片: x]', 'direct bridge reply must NOT echo user prompt');
    assert.ok(seenPromptText.startsWith('> [引用消息 DSH助手]'), `expected inline quote prefix, got: ${seenPromptText}`);
    assert.ok(seenPromptText.includes('发布检查单'));
    assert.ok(seenPromptText.endsWith('\n\n查状态'));
    assert.equal(seenPromptText.includes('<quoted_message'), false);
    assert.deepEqual(fakeChannel.reactions, [['add', 'om_in_1', 'Typing'], ['rm', 'om_in_1', 'rid_Typing']]);

    // 5. CardKit stream failure falls back to plain text
    failStreamOnce = true;
    promptHandler = async (sessionId) => {
      setTimeout(() => {
        bot.dispatchAssistantStream({ session: { id: sessionId } }, { type: 'chunk', chunk: { type: 'text-delta', text: '纯文本兜底' } });
        bot.dispatchSessionEvent({ id: sessionId }, { type: 'turn/end' });
      }, 5);
    };
    await fakeChannel.handlers.message({ messageId: 'om_fb', chatId: 'oc_admin_dm', chatType: 'p2p', senderId: 'ou_admin', content: 'fb', resources: [] });
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(fakeChannel.sent.some((s) => s.input.text === '纯文本兜底'));

    // 6. All 7 Chinese slash commands (incl. full-width `／`) execute directly with ZERO promptCalls;
    //    old English commands (`/help`, `/home`, `/sessions`, `/use`, `/new`, `/stop`, `/status`, `/avatar`) pass through!
    const passthroughSeen = [];
    promptHandler = async (sessionId, parts) => {
      passthroughSeen.push(parts.find((p) => p.type === 'text')?.text ?? '');
      setTimeout(() => {
        bot.dispatchAssistantStream({ session: { id: sessionId } }, { type: 'chunk', chunk: { type: 'text-delta', text: '普通消息回复' } });
        bot.dispatchSessionEvent({ id: sessionId }, { type: 'turn/end' });
      }, 5);
    };
    const dm = (id, content, extra = {}) => fakeChannel.handlers.message({
      messageId: id, chatId: 'oc_admin_dm', chatType: 'p2p', senderId: 'ou_admin', content, resources: [], ...extra,
    });
    const oldEnglish = ['/help', '/home', '/sessions', '/use 2', '/new x', '/stop', '/status', '/avatar'];
    const beforeEngPrompts = promptCalls.length;
    for (let i = 0; i < oldEnglish.length; i += 1) {
      await dm(`c_eng_${i}`, oldEnglish[i]);
    }
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(promptCalls.length, beforeEngPrompts + oldEnglish.length, 'old English commands must pass through as normal messages');
    assert.deepEqual(passthroughSeen, oldEnglish);

    const beforeCmdPrompts = promptCalls.length;
    await dm('c_sess', '/会话');
    assert.equal(fakeChannel.sent.at(-1).input.card.header.title.content, 'DSH助手 · 会话管理');
    assert.equal(fakeChannel.sent.at(-1).opts?.replyTo, undefined, 'menu cards must not quote the command message');
    await dm('c_sess_all', '／会话 全部');
    assert.ok(fakeChannel.sent.at(-1).input.card.header.text_tag_list.some((t) => t.text.content === '含归档'));
    assert.ok(JSON.stringify(fakeChannel.sent.at(-1).input.card).includes('"includeArchived":true'));
    await dm('c_sess_fw', '／会话');
    assert.equal(fakeChannel.sent.at(-1).input.card.header.title.content, 'DSH助手 · 会话管理');
    await dm('c_use_bad', '/切换 99');
    assert.ok(fakeChannel.sent.at(-1).input.text.includes('未找到序号'));
    assert.ok(fakeChannel.sent.at(-1).input.text.includes('/会话'));
    await dm('c_use_empty', '/切换');
    assert.ok(fakeChannel.sent.at(-1).input.text.includes('/切换 <序号'));
    await dm('c_use_amb', '/切换 sess_biz_');
    assert.ok(fakeChannel.sent.at(-1).input.text.includes('匹配到多个'));
    await dm('c_use_2', '／切换 2');
    assert.equal(router.activeSessionId, 'sess_biz_alpha');
    await dm('c_stop', '/停止');
    assert.equal(cancelCalls.at(-1), 'sess_biz_alpha');
    const fireCard = async (evt) => {
      fakeChannel.handlers.cardAction(evt);
      await new Promise((r) => setTimeout(r, 15));
    };
    await dm('c_status', '／状态');
    const statusSent = fakeChannel.sent.at(-1);
    assert.equal(statusSent.input.card.header.title.content, 'DSH助手 · 会话管理');
    assert.equal(statusSent.opts?.replyTo, undefined, 'menu cards must not quote the command message');
    await dm('c_use_ctrl', '/切换 控制台');
    assert.equal(router.activeSessionId, 'sess_1');
    await dm('c_home', '/总控');
    assert.equal(router.activeSessionId, 'sess_1');
    // `/新建 <title>` opens the interactive new-session config card pre-filled with the title (no quote)
    await dm('c_new', '/新建 紧急修复');
    const newCardSent = fakeChannel.sent.at(-1);
    assert.equal(newCardSent.input.card.header.title.content, 'DSH助手 · 新建会话');
    assert.equal(newCardSent.opts?.replyTo, undefined);
    const newFormBtn = JSON.stringify(newCardSent.input.card).match(/"draftId":"([^"]+)"/);
    const resetAt = Date.now() - 1_000;
    await fireCard({
      messageId: 'om_new_1', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'new_session_create', draftId: newFormBtn?.[1] ?? '' } },
    });
    assert.equal(router.activeSessionId, 'sess_2');
    assert.equal(router.activeSessionTitle, '紧急修复');
    // Stale message prior to creation is dropped
    await dm('c_old', 'old delayed', { createTime: resetAt - 1 });
    // `/分身` (half-width or full-width, bare or with trailing text) always opens interactive Card 2.0
    await dm('c_av_bare', '/分身');
    assert.equal(fakeChannel.sent.at(-1).input.card.header.title.content, 'DSH助手 · 分身管理');
    await dm('c_av_fw', '／分身');
    assert.equal(fakeChannel.sent.at(-1).input.card.header.title.content, 'DSH助手 · 分身管理');
    await dm('c_av_args', '/分身 on');
    assert.equal(fakeChannel.sent.at(-1).input.card.header.title.content, 'DSH助手 · 分身管理');
    await dm('c_av_poll_arg', '/分身 poll');
    assert.equal(fakeChannel.sent.at(-1).input.card.header.title.content, 'DSH助手 · 分身管理');
    assert.equal(promptCalls.length, beforeCmdPrompts, 'Chinese slash commands must not invoke LLM');
    assert.deepEqual(avatarLog, [], 'Feishu /分身 text subcommands do not exist');

    // 7. Card 2.0 `bridge_action` ignores non-admin & invalid boolean toggles; executes all ops for admin
    await fireCard({
      messageId: 'om_sw_1', chatId: 'oc_admin_dm', operator: { openId: 'ou_stranger' },
      action: { value: { kind: 'bridge_action', op: 'focus', sessionId: 'sess_biz_beta' } },
    });
    assert.equal(router.activeSessionId, 'sess_2');

    for (const badVal of [undefined, null, 'yes', 'no', 0, 1]) {
      await fireCard({
        messageId: 'om_sw_2', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
        action: { value: { kind: 'bridge_action', op: 'avatar_toggle', enabled: badVal } },
      });
      await fireCard({
        messageId: 'om_sw_2', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
        action: { value: { kind: 'bridge_action', op: 'avatar_direct_toggle', enabled: badVal } },
      });
    }
    assert.deepEqual(avatarLog, [], 'invalid enabled payloads must be ignored');

    await fireCard({
      messageId: 'om_sw_1', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'focus', sessionId: 'sess_biz_beta' } },
    });
    assert.equal(router.activeSessionId, 'sess_biz_beta');
    assert.equal(fakeChannel.updated.findLast((u) => u.messageId === 'om_sw_1').card.header.title.content, 'DSH助手 · 会话管理');

    await fireCard({
      messageId: 'om_sw_2', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'avatar_toggle', enabled: false } },
    });
    await fireCard({
      messageId: 'om_sw_2', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'avatar_direct_toggle', enabled: true } },
    });
    await fireCard({
      messageId: 'om_sw_2', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'avatar_poll' } },
    });
    await fireCard({
      messageId: 'om_sw_2', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'avatar_pause', chatId: 'oc_peer_1' } },
    });
    await fireCard({
      messageId: 'om_sw_2', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'avatar_resume', chatId: 'oc_peer_1' } },
    });
    await fireCard({
      messageId: 'om_sw_2', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'avatar_resume_all' } },
    });
    await fireCard({
      messageId: 'om_sw_2', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'avatar_page', filter: 'all', page: 0 } },
    });
    assert.equal(fakeChannel.updated.findLast((u) => u.messageId === 'om_sw_2').card.header.title.content, 'DSH助手 · 分身管理');
    assert.deepEqual(avatarLog, [
      ['config', { enabled: false }],
      ['config', { directEnabled: true }],
      ['poll', { forceAll: true }],
      ['suspend', 'oc_peer_1'],
      ['resume', 'oc_peer_1'],
      ['resume_all', undefined],
    ]);

    // 8. Deleted business session notifies admin with `/新建` hint & falls back to control
    promptHandler = async (sid) => {
      if (sid === 'sess_biz_beta') throw Object.assign(new Error('not found'), { code: 'session/not-found' });
    };
    await dm('c_del_biz', 'ping deleted biz');
    assert.equal(router.activeSessionId, 'sess_1');
    assert.ok(fakeChannel.sent.at(-1).input.text.includes('已不存在'));
    assert.ok(fakeChannel.sent.at(-1).input.text.includes('/新建'));

    // 9. Deleted control session is transparently recreated
    let failedCtrlOnce = true;
    promptHandler = async (sid) => {
      if (sid === 'sess_1' && failedCtrlOnce) {
        failedCtrlOnce = false;
        throw Object.assign(new Error('not found'), { code: 'session/not-found' });
      }
      setTimeout(() => {
        bot.dispatchAssistantStream({ session: { id: sid } }, { type: 'chunk', chunk: { type: 'text-delta', text: '重建成功' } });
        bot.dispatchSessionEvent({ id: sid }, { type: 'turn/end' });
      }, 5);
    };
    await dm('c_del_ctrl', 'ping deleted ctrl');
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(router.controlSessionId, 'sess_3');
    assert.equal(fakeChannel.streamed.at(-1).text, '重建成功');

    // 10. bridge.enabled === false keeps WS stopped on start()
    await configStore.saveBridge({ enabled: false });
    const stoppedStatus = await bot.start();
    assert.equal(stoppedStatus.state, 'stopped');
    assert.equal(stoppedStatus.enabled, false);
  } finally {
    await bot.dispose();
    interactions.dispose();
    router.dispose();
    await rm(dir, { recursive: true, force: true });
  }
  }
});

test('BotConnector & TurnStreamManager: turn-origin output routing, requestId admission, and non-user/stale guards', async () => {
  {
  const mgr = new TurnStreamManager();
  const bridgeChunks = [];
  const ended = [];

  // 1. Pre-existing unmirrored Web turn is running on sess_a
  mgr.markUnbound('sess_a');

  // 2. Admin switches focus and queues a Feishu bridge turn while Web turn is still running
  const turn = mgr.enqueue('sess_a', {
    requestId: 'feishu-bridge-req-2',
    sink: {
      onDelta: (d) => bridgeChunks.push(d),
      onEnd: (finalText) => ended.push(finalText),
    },
    meta: { origin: 'bridge', mirror: false },
  });

  // 3. Old Web turn emits deltas & finishes -> MUST NOT touch queued bridge turn
  mgr.dispatchAssistantStream({ session: { id: 'sess_a' } }, { type: 'chunk', chunk: { type: 'text-delta', text: '旧 Web 输出' } });
  mgr.dispatchSessionEvent({ id: 'sess_a' }, { type: 'turn/end' });
  assert.deepEqual(bridgeChunks, []);
  assert.deepEqual(ended, []);
  assert.equal(turn.ended, false);

  // 4. Bridge turn starts & is admitted by exact rpcId
  mgr.dispatchSessionEvent({ id: 'sess_a' }, { type: 'turn/start' });
  assert.equal(mgr.admit('sess_a', 'feishu-bridge-req-2'), turn);
  mgr.dispatchAssistantStream({ session: { id: 'sess_a' } }, { type: 'chunk', chunk: { type: 'text-delta', text: '桥接真实回复' } });
  mgr.dispatchSessionEvent({ id: 'sess_a' }, { type: 'turn/end' });
  await turn.donePromise;
  assert.deepEqual(bridgeChunks, ['桥接真实回复']);
  assert.deepEqual(ended, ['桥接真实回复']);
  }

  {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-mirror-'));
  const creds = createMemoryCredentials();
  const configStore = await new AppConfigStore({ path: join(dir, 'config.json'), credentials: creds }).load();
  await configStore.saveApp({ appId: 'cli_m', adminOpenId: 'ou_admin' }, { appSecret: 'sec_m' });

  const fakeChannel = makeFakeChannel();
  const harness = {
    isSessionArchived: () => false,
    createSession: async () => 'sess_ctrl',
    renameSession: async () => null,
    selectModel: async () => null,
    setPermission: async () => null,
  };
  const router = await new BridgeRouter({ path: join(dir, 'bridge-state.json'), configStore, harness }).load();
  await router.focusSession('sess_focus', { title: '核心服务' });

  const core = {
    configStore,
    userAuth: { status: () => ({ authorized: false }) },
    resolveAdmin: () => configStore.resolveAdmin(core.userAuth),
    resolveAdminOpenId: () => configStore.resolveAdminOpenId(core.userAuth),
    paths: { inboxDir: join(dir, 'inbox') },
    client: { request: async () => ({ data: {} }) },
  };
  const interactions = new InteractionController({ sendCard: async () => 'om_c', updateCard: async () => {} });
  const bot = new BotConnector({ core, harness, router, interactions, channelFactory: () => fakeChannel });

  try {
    await bot.start();

    // 1. Web turn on focused session stays strictly on Web (zero Feishu mirror or approval push)
    bot.dispatchSessionEvent({ id: 'sess_focus' }, { type: 'turn/start' });
    bot.dispatchSessionEvent({ id: 'sess_focus' }, {
      type: 'user/message', surfaceOp: 'append', data: { source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'ignored' }] },
    });
    bot.dispatchSessionEvent({ id: 'sess_focus' }, {
      type: 'user/message', surfaceOp: 'append',
      data: { source: { kind: 'user', rpcId: 'web-uuid-1' }, content: [{ type: 'text', text: '看看日志' }, { type: 'image' }] },
    });
    let webNextCalls = 0;
    const webAppOutcome = await bot.handleApproval(
      { agent: { session: { id: 'sess_focus' } }, toolName: 'shell' },
      async () => { webNextCalls += 1; return 'allowed-once'; },
    );
    assert.equal(webAppOutcome, 'allowed-once');
    assert.equal(webNextCalls, 1, 'Web-initiated turn approvals must stay on Web');
    bot.dispatchAssistantStream({ session: { id: 'sess_focus' } }, { type: 'chunk', chunk: { type: 'text-delta', text: '正在排查' } });
    bot.dispatchSessionEvent({ id: 'sess_focus' }, { type: 'turn/end' });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(fakeChannel.streamed.length, 0, 'Web-initiated turns must not mirror to Feishu');

    // 2. Delegated `feishu-bridge-ctrl-*` prompt on focused session (no adminChatId yet -> `ou_admin`, then `oc_admin_dm`)
    bot.dispatchSessionEvent({ id: 'sess_focus' }, { type: 'turn/start' });
    bot.dispatchSessionEvent({ id: 'sess_focus' }, {
      type: 'user/message', surfaceOp: 'append',
      data: { source: { kind: 'user', rpcId: 'feishu-bridge-ctrl-first' }, content: [{ type: 'text', text: '巡检' }] },
    });
    bot.dispatchAssistantStream({ session: { id: 'sess_focus' } }, { type: 'chunk', chunk: { type: 'text-delta', text: '正常' } });
    bot.dispatchSessionEvent({ id: 'sess_focus' }, { type: 'turn/end' });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(fakeChannel.streamed.at(-1).to, 'ou_admin');
    assert.equal(fakeChannel.streamed.at(-1).text, '> 🎛️ **[总控派发]** 巡检\n\n正常');

    await router.setAdminChatId('oc_admin_dm');
    bot.dispatchSessionEvent({ id: 'sess_focus' }, { type: 'turn/start' });
    bot.dispatchSessionEvent({ id: 'sess_focus' }, {
      type: 'user/message', surfaceOp: 'append',
      data: { source: { kind: 'user', rpcId: 'feishu-bridge-ctrl-abc' }, content: [{ type: 'text', text: '跑一下构建' }] },
    });
    bot.dispatchAssistantStream({ session: { id: 'sess_focus' } }, { type: 'chunk', chunk: { type: 'text-delta', text: '构建通过' } });
    bot.dispatchSessionEvent({ id: 'sess_focus' }, { type: 'turn/end' });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(fakeChannel.streamed.at(-1).to, 'oc_admin_dm');
    assert.equal(fakeChannel.streamed.at(-1).text, '> 🎛️ **[总控派发]** 跑一下构建\n\n构建通过');

    // 3. Avatar auto turn (`feishu-avatar-*`): silent turn sends ZERO cards; non-empty mirrors with 🤖 [分身回合]
    const beforeSilent = fakeChannel.streamed.length;
    bot.dispatchSessionEvent({ id: 'sess_focus' }, { type: 'turn/start' });
    bot.dispatchSessionEvent({ id: 'sess_focus' }, {
      type: 'user/message', surfaceOp: 'append',
      data: { source: { kind: 'user', rpcId: 'feishu-avatar-silent' }, content: [{ type: 'text', text: '收到' }] },
    });
    bot.dispatchSessionEvent({ id: 'sess_focus' }, { type: 'turn/end' });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(fakeChannel.streamed.length, beforeSilent, 'silent avatar turn must emit zero Feishu cards');

    bot.dispatchSessionEvent({ id: 'sess_focus' }, { type: 'turn/start' });
    bot.dispatchSessionEvent({ id: 'sess_focus' }, {
      type: 'user/message', surfaceOp: 'append',
      data: { source: { kind: 'user', rpcId: 'feishu-avatar-reply' }, content: [{ type: 'text', text: '发版了吗' }] },
    });
    bot.dispatchAssistantStream({ session: { id: 'sess_focus' } }, { type: 'chunk', chunk: { type: 'text-delta', text: '已代答同事。' } });
    bot.dispatchSessionEvent({ id: 'sess_focus' }, { type: 'turn/end' });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(fakeChannel.streamed.at(-1).text, '🤖 **[分身回合]**\n\n已代答同事。');

    // 4. Unfocused background session causes ZERO spam
    const beforeBg = fakeChannel.streamed.length;
    bot.dispatchSessionEvent({ id: 'sess_background' }, { type: 'turn/start' });
    bot.dispatchSessionEvent({ id: 'sess_background' }, {
      type: 'user/message', surfaceOp: 'append',
      data: { source: { kind: 'user', rpcId: 'feishu-avatar-bg-1' }, content: [{ type: 'text', text: '后台任务' }] },
    });
    bot.dispatchAssistantStream({ session: { id: 'sess_background' } }, { type: 'chunk', chunk: { type: 'text-delta', text: '后台输出' } });
    bot.dispatchSessionEvent({ id: 'sess_background' }, { type: 'turn/end' });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(fakeChannel.streamed.length, beforeBg);

    // 5. Mid-turn focus switch keeps running Feishu-originated card alive and adds session title banner
    bot.dispatchSessionEvent({ id: 'sess_focus' }, { type: 'turn/start' });
    bot.dispatchSessionEvent({ id: 'sess_focus' }, {
      type: 'user/message', surfaceOp: 'append',
      data: { source: { kind: 'user', rpcId: 'feishu-bridge-ctrl-switch-1' }, content: [{ type: 'text', text: '长任务' }] },
    });
    await router.focusSession('sess_other', { title: '新焦点' });
    bot.dispatchAssistantStream({ session: { id: 'sess_focus' } }, { type: 'chunk', chunk: { type: 'text-delta', text: '收尾完成' } });
    bot.dispatchSessionEvent({ id: 'sess_focus' }, { type: 'turn/end' });
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(fakeChannel.streamed.at(-1).text.includes('**[核心服务]**'));
    assert.ok(fakeChannel.streamed.at(-1).text.includes('收尾完成'));
  } finally {
    await bot.dispose();
    interactions.dispose();
    router.dispose();
    await rm(dir, { recursive: true, force: true });
  }
  }

  {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-w2-reg-'));
  const creds = createMemoryCredentials();
  const configStore = await new AppConfigStore({ path: join(dir, 'config.json'), credentials: creds }).load();
  await configStore.saveApp({ appId: 'cli_w2', adminOpenId: 'ou_admin' }, { appSecret: 'sec_w2' });

  const fakeChannel = makeFakeChannel();
  let lastPromptOpts = null;
  const harness = {
    isSessionArchived: () => false,
    ensureWorkspace: async () => null,
    createSession: async () => 'sess_ctrl',
    renameSession: async () => null,
    selectModel: async () => null,
    setPermission: async () => null,
    listSessions: async () => [
      { sessionId: 'sess_main', title: '主会话', updatedAt: 1_700_000_003_000 },
      { sessionId: 'sess_child', title: '子代理', origin: 'subagent', updatedAt: 1_700_000_004_000 },
      { sessionId: 'sess_old_fmt', title: '待迁移', formatStatus: 'migration-required', updatedAt: 1_700_000_005_000 },
    ],
    workspaceBaseline: async () => ({ archivedSessionIds: [] }),
    prompt: async (_sid, _parts, opts) => { lastPromptOpts = opts; },
  };
  const router = await new BridgeRouter({ path: join(dir, 'bridge-state.json'), configStore, harness }).load();
  await router.focusSession('sess_main', { title: '主会话' });
  await router.setAdminChatId('oc_real_admin_dm');

  const core = {
    configStore,
    userAuth: { status: () => ({ authorized: false }) },
    resolveAdmin: () => configStore.resolveAdmin(core.userAuth),
    resolveAdminOpenId: () => configStore.resolveAdminOpenId(core.userAuth),
    paths: { inboxDir: join(dir, 'inbox') },
    client: { request: async () => ({ data: {} }) },
  };
  const interactions = new InteractionController({
    sendCard: async () => 'om_int_1',
    updateCard: async () => {},
    canApprove: (info) => bot.canManage(info),
  });
  const bot = new BotConnector({ core, harness, router, interactions, channelFactory: () => fakeChannel });

  try {
    await bot.start();

    // 1. Issue #4: non-user turn (`schedule`) must NOT hijack a queued `feishu-bridge-*` turn,
    //    while `runtime-context` immediately before `user/message(feishu-bridge-*)` still admits normally.
    const dmPromise = fakeChannel.handlers.message({
      messageId: 'om_q1', chatId: 'oc_real_admin_dm', chatType: 'p2p', senderId: 'ou_admin', content: '查进度', resources: [],
    });
    await waitFor(() => lastPromptOpts?.requestId?.startsWith('feishu-bridge-'));
    assert.ok(lastPromptOpts?.requestId?.startsWith('feishu-bridge-'));

    // Scheduled turn fires before the queued bridge turn is admitted
    bot.dispatchSessionEvent({ id: 'sess_main' }, { type: 'turn/start' });
    bot.dispatchSessionEvent({ id: 'sess_main' }, {
      type: 'user/message', surfaceOp: 'append', data: { source: { kind: 'schedule' }, content: [{ type: 'text', text: 'cron tick' }] },
    });
    bot.dispatchAssistantStream({ session: { id: 'sess_main' } }, { type: 'chunk', chunk: { type: 'text-delta', text: '定时任务内部输出' } });
    bot.dispatchSessionEvent({ id: 'sess_main' }, { type: 'turn/end' });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(fakeChannel.streamed.length, 0, 'schedule turn must not hijack queued bridge turn');

    // Now the real bridge turn starts, preceded by `runtime-context` and `working-directory`
    bot.dispatchSessionEvent({ id: 'sess_main' }, { type: 'turn/start' });
    bot.dispatchSessionEvent({ id: 'sess_main' }, {
      type: 'user/message', surfaceOp: 'append', data: { source: { kind: 'runtime-context' }, content: [] },
    });
    bot.dispatchSessionEvent({ id: 'sess_main' }, {
      type: 'user/message', surfaceOp: 'append', data: { source: { kind: 'working-directory' }, content: [] },
    });
    bot.dispatchSessionEvent({ id: 'sess_main' }, {
      type: 'user/message', surfaceOp: 'append', data: { source: { kind: 'user', rpcId: lastPromptOpts.requestId }, content: [{ type: 'text', text: '查进度' }] },
    });
    bot.dispatchAssistantStream({ session: { id: 'sess_main' } }, { type: 'chunk', chunk: { type: 'text-delta', text: '真实进度回复' } });
    bot.dispatchSessionEvent({ id: 'sess_main' }, { type: 'turn/end' });
    await dmPromise;
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(fakeChannel.streamed.length, 1);
    assert.equal(fakeChannel.streamed[0].text, '真实进度回复');

    // 2. Polish A: `/会话` filters out `origin === 'subagent'` and `formatStatus === 'migration-required'`
    await fakeChannel.handlers.message({
      messageId: 'om_sess_cmd', chatId: 'oc_real_admin_dm', chatType: 'p2p', senderId: 'ou_admin', content: '/会话', resources: [],
    });
    const swJson = JSON.stringify(fakeChannel.sent.at(-1).input.card);
    assert.ok(swJson.includes('主会话'));
    assert.equal(swJson.includes('子代理'), false);
    assert.equal(swJson.includes('待迁移'), false);
    assert.deepEqual(router.lastSessionList.map((s) => s.sessionId), ['sess_main']);

    // 3. Polish B: stale/expired interaction card, unknown bridge op, or group-typed cardAction must NOT overwrite adminChatId
    await fakeChannel.handlers.cardAction({
      messageId: 'om_stale_grp', chatId: 'oc_old_group', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'approval', id: 'expired-id', decision: 'allowed-once' } },
    });
    assert.equal(router.adminChatId, 'oc_real_admin_dm');

    await fakeChannel.handlers.cardAction({
      messageId: 'om_unknown_op', chatId: 'oc_old_group', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'bogus_op' } },
    });
    assert.equal(router.adminChatId, 'oc_real_admin_dm');

    await fakeChannel.handlers.cardAction({
      messageId: 'om_grp_bridge', chatId: 'oc_old_group', chatType: 'group', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'list_sessions' } },
    });
    assert.equal(router.adminChatId, 'oc_real_admin_dm');

    // Valid DM `bridge_action` updates adminChatId normally
    fakeChannel.handlers.cardAction({
      messageId: 'om_dm_bridge', chatId: 'oc_new_admin_dm', chatType: 'p2p', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'list_sessions' } },
    });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(router.adminChatId, 'oc_new_admin_dm');
  } finally {
    await bot.dispose();
    interactions.dispose();
    router.dispose();
    await rm(dir, { recursive: true, force: true });
  }
  }
});

test('InteractionController & AdminNotifier: Card 2.0 approval/questions, offline suspended rejection, and online backfill', async () => {
  {
  const sentCards = [];
  const updatedCards = [];
  const ctrl = new InteractionController({
    sendCard: async (chatId, card) => { sentCards.push({ chatId, card }); return `om_card_${sentCards.length}`; },
    updateCard: async (messageId, card) => { updatedCards.push({ messageId, card }); },
    canApprove: ({ openId }) => openId === 'ou_admin',
  });

  try {
    const approvalPromise = ctrl.approve(
      { toolName: 'shell', reason: 'Run deploy script', input: { cmd: 'deploy.sh' } },
      () => new Promise(() => {}),
      { chatId: 'oc_1', chatType: 'p2p', openId: 'ou_admin' },
    );
    await new Promise((r) => setTimeout(r, 10));
    const cardVal = sentCards[0].card.body.elements[1].columns[0].elements[0].value;

    const deniedToast = ctrl.handleCardTrigger({
      context: { open_chat_id: 'oc_1' },
      operator: { open_id: 'ou_guest' },
      action: { value: cardVal },
    });
    assert.equal(deniedToast.toast.type, 'warning');
    assert.equal(ctrl.pendingCount, 1);

    const syncResp = ctrl.handleCardTrigger({
      context: { open_chat_id: 'oc_1' },
      operator: { open_id: 'ou_admin', name: 'Admin' },
      action: { value: cardVal },
    });
    assert.equal(syncResp.toast.type, 'success');
    assert.equal(syncResp.card.data.header.template, 'green');
    assert.equal(await approvalPromise, 'allowed-once');

    const qPromise = ctrl.ask(
      {
        questions: [
          { id: 'env', question: '目标环境', multiSelect: true, options: [{ label: 'staging' }, { label: 'prod' }] },
          { id: 'note', question: '备注' },
        ],
      },
      () => new Promise(() => {}),
      { chatId: 'oc_1', chatType: 'p2p', openId: 'ou_admin' },
    );
    await new Promise((r) => setTimeout(r, 10));
    const formEl = sentCards[1].card.body.elements[0];
    assert.equal(formEl.tag, 'form');
    const submitVal = formEl.elements.at(-1).value;
    const formResp = ctrl.handleCardTrigger({
      context: { open_chat_id: 'oc_1' },
      operator: { open_id: 'ou_admin' },
      action: { value: submitVal, form_value: { q_0: ['staging', 'prod'], q_1: '立刻发布' } },
    });
    assert.equal(formResp.toast.type, 'success');
    assert.equal(formResp.card.data.header.template, 'green');
    assert.deepEqual(await qPromise, {
      answers: [
        { id: 'env', selected: ['staging', 'prod'] },
        { id: 'note', text: '立刻发布' },
      ],
    });

    const webPromise = ctrl.approve(
      { toolName: 'write', reason: 'Edit file' },
      async () => {
        await new Promise((r) => setTimeout(r, 20));
        return 'rejected';
      },
      { chatId: 'oc_1', chatType: 'p2p' },
    );
    assert.equal(await webPromise, 'rejected');
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(updatedCards.length, 1);
  } finally {
    ctrl.dispose();
  }
  }

  {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-d4-'));
  const creds = createMemoryCredentials();
  const configStore = await new AppConfigStore({ path: join(dir, 'config.json'), credentials: creds }).load();
  await configStore.saveApp({ appId: 'cli_d4', brand: 'feishu', adminOpenId: 'ou_owner' }, { appSecret: 'sec_d4' });

  const avatarStore = await new AvatarStore({
    configPath: join(dir, 'avatar-config.json'),
    statePath: join(dir, 'avatar-state.json'),
  }).load();
  await avatarStore.updateState(() => ({
    version: 1,
    ownerOpenId: 'ou_owner',
    chats: {
      oc_susp: {
        chatId: 'oc_susp', chatType: 'p2p', title: '张三', sessionId: 'sess_av_susp',
        suspendedAt: 1_700_000_000_000, suspendReason: 'owner_takeover',
      },
      oc_live: {
        chatId: 'oc_live', chatType: 'p2p', title: '李四', sessionId: 'sess_av_live',
      },
    },
  }));

  const sentCards = [];
  const updatedCards = [];
  const manualSessions = new Set();
  const fakeDispatcher = { isManualTurn: (s) => manualSessions.has(s?.id ?? s) };
  const harness = {
    isSessionArchived: () => false,
    ensureWorkspace: async () => null,
    createSession: async () => 'sess_x',
    renameSession: async () => null,
    selectModel: async () => null,
    setPermission: async () => null,
  };
  const router = await new BridgeRouter({ path: join(dir, 'bridge-state.json'), configStore, harness }).load();
  const core = {
    configStore,
    paths: { inboxDir: join(dir, 'inbox') },
    userAuth: { status: () => ({ authorized: true, user: { openId: 'ou_owner' } }) },
    resolveAdmin: () => configStore.resolveAdmin(core.userAuth),
    resolveAdminOpenId: () => configStore.resolveAdminOpenId(core.userAuth),
    client: {
      request: async (req) => {
        if (req.method === 'POST' && req.path === '/open-apis/im/v1/messages') {
          sentCards.push({ target: { openId: req.data.receive_id }, card: JSON.parse(req.data.content) });
          return { data: { message_id: `om_card_${sentCards.length}`, chat_id: 'oc_backfilled_dm' } };
        }
        return { data: {} };
      },
    },
  };

  let bot = null;
  const fakeChannel = makeFakeChannel({
    async send(to, input) {
      if (input?.card) sentCards.push({ target: to, card: input.card });
      return { messageId: `om_card_${sentCards.length}` };
    },
    async updateCard(messageId, card) { updatedCards.push({ messageId, card }); },
  });
  const interactions = new InteractionController({
    sendCard: (target, card) => bot.sendCard(target, card),
    updateCard: (messageId, card) => bot.updateCard(messageId, card),
    canApprove: (info) => bot.canManage(info),
  });
  bot = new BotConnector({
    core,
    harness,
    router,
    interactions,
    avatarStore,
    avatarDispatcher: fakeDispatcher,
    channelFactory: () => fakeChannel,
  });
  const notifier = bot.asAdminNotifier();

  try {
    // 1. Offline: isOnline false, sendCard returns null, suspended auto turn rejects w/o next(), active delegates to next()
    assert.equal(notifier.isOnline(), false);
    assert.equal(await notifier.sendCard({ schema: '2.0' }), null);

    let nextCalls = 0;
    const nextSpy = () => { nextCalls += 1; return Promise.resolve('allowed-once'); };
    assert.equal(await notifier.handleApproval({ agent: { session: { id: 'sess_av_susp' } }, toolName: 'shell' }, nextSpy), 'rejected');
    await assert.rejects(
      () => notifier.handleQuestion({ agent: { session: { id: 'sess_av_susp' } }, questions: [{ id: 'q1', question: '继续吗？' }] }, nextSpy),
      (err) => err?.name === 'UserQuestionError' && err?.code === 'ASK_ABORTED',
    );
    assert.equal(nextCalls, 0);

    // Active avatar session while offline cleanly delegates to Web UI next()
    assert.equal(await notifier.handleApproval({ agent: { session: { id: 'sess_av_live' } }, toolName: 'shell' }, nextSpy), 'allowed-once');
    assert.equal(nextCalls, 1);

    // 2. Online: sendCard backfills adminChatId; unrelated background session delegates to next()
    await bot.start();
    assert.equal(notifier.isOnline(), true);
    assert.equal(await notifier.handleApproval({ agent: { session: { id: 'sess_unrelated' } }, toolName: 'shell' }, nextSpy), 'allowed-once');
    assert.equal(nextCalls, 2);

    // Manual Web turn inside suspended avatar session (no Feishu bridge turn) stays on Web without pushing a card
    manualSessions.add('sess_av_susp');
    const manualWebPromise = notifier.handleApproval(
      { agent: { session: { id: 'sess_av_susp' } }, toolName: 'shell' },
      nextSpy,
    );
    assert.equal(await manualWebPromise, 'allowed-once');
    assert.equal(nextCalls, 3);
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(router.adminChatId, null);
    manualSessions.clear();

    // Online sendCard with openId backfills adminChatId
    assert.ok(await notifier.sendCard({ schema: '2.0' }));
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(router.adminChatId, 'oc_backfilled_dm');

    // 3. In-flight approval & question get dismissed w/ grey `提问 · 已取消` header
    const liveApproval = notifier.handleApproval(
      { agent: { session: { id: 'sess_av_live' } }, toolName: 'shell' },
      () => new Promise(() => {}),
    );
    const liveQuestion = notifier.handleQuestion(
      { agent: { session: { id: 'sess_av_live' } }, questions: [{ id: 'q1', question: '选哪个？' }] },
      () => new Promise(() => {}),
    );
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(notifier.dismissSession('sess_av_live'), 2);
    assert.equal(await liveApproval, 'rejected');
    await assert.rejects(
      () => liveQuestion,
      (err) => err?.name === 'UserQuestionError' && err?.code === 'ASK_ABORTED',
    );
    await new Promise((r) => setTimeout(r, 15));
    const dismissedQ = updatedCards.find((u) => (
      u.card?.header?.title?.content?.includes('需要确认')
      && u.card?.header?.text_tag_list?.[0]?.text?.content === '已取消'
    ));
    assert.ok(dismissedQ);
    assert.equal(dismissedQ.card.header.template, 'grey');
  } finally {
    await bot.dispose();
    interactions.dispose();
    router.dispose();
    await avatarStore.flush();
    await rm(dir, { recursive: true, force: true });
  }
  }
});

test('HarnessAdapter: extended session/workspace/catalog helpers and removeQueuedPrompts preserves feishu-bridge-* prompts', async () => {
  const silentCalls = [];
  const invoked = [];
  const fakeSession = { id: 'sess_init_1' };
  const fakeAgent = {
    session: fakeSession,
    inbox: {
      nextStep: [
        { id: 'msg_step_auto', source: { kind: 'user', rpcId: 'feishu-avatar-step1' } },
        { id: 'msg_step_bridge', source: { kind: 'user', rpcId: 'feishu-bridge-dm1' } },
      ],
      nextTurn: [
        { id: 'msg_turn_auto_1', source: { kind: 'user', rpcId: 'feishu-avatar-aaa' } },
        { id: 'msg_turn_claimed', source: { kind: 'user', rpcId: 'feishu-avatar-race' } },
        { id: 'msg_turn_ctrl', source: { kind: 'user', rpcId: 'feishu-bridge-ctrl-1' } },
        { id: 'msg_turn_manual', source: { kind: 'user', rpcId: 'web-manual-2' } },
      ],
    },
  };
  const harness = new HarnessAdapter({
    typertGateway: {
      invoke: async (req) => {
        invoked.push(req);
        if (req.namespace === 'session' && req.method === 'create') return { sessionId: 'sess_init_1' };
        if (req.args?.request?.itemId === 'msg_turn_claimed') {
          throw Object.assign(new Error('not found'), { code: 'session/queue-item-not-found' });
        }
        if (req.namespace === 'commands' && req.method === 'execute' && req.args?.line === '/permission unknown-preset') {
          return { kind: 'error', text: 'unknown preset "unknown-preset"' };
        }
        return { accepted: true, running: false, options: [] };
      },
    },
    get(name) {
      if (name === 'permissionPresets') return { set: (session, preset) => silentCalls.push({ session, preset }) };
      if (name === 'agents') return { get: (id) => (id === 'sess_init_1' ? fakeAgent : undefined) };
      return undefined;
    },
  });

  const sid = await provisionWorkerSession({
    harness,
    worker: { permissionPreset: 'danger-full-access', agentPreset: 'standard' },
  });
  assert.equal(sid, 'sess_init_1');
  assert.deepEqual(silentCalls, [{ session: fakeSession, preset: 'danger-full-access' }]);

  await harness.selectModel('sess_init_1', { reasoningEffort: 'high' });
  await harness.setPermissionPreset('sess_init_1', 'workspace-write');
  await assert.rejects(
    () => harness.setPermissionPreset('sess_cold', 'unknown-preset', { silent: true }),
    (err) => err?.code === 'bad-request' && /unknown preset/.test(err.message),
  );
  await harness.getSessionState('sess_init_1');
  await harness.archiveSession('sess_init_1', { stopActivity: true });
  await harness.unarchiveSession('sess_init_1');
  await harness.getModelCatalog();
  await harness.permissionCatalog();
  assert.equal(invoked.some((r) => r.namespace === 'session' && r.method === 'state'), true);
  assert.equal(invoked.some((r) => r.namespace === 'workspace' && r.method === 'archiveSession' && r.args.request.stopActivity === true), true);
  assert.equal(invoked.some((r) => r.namespace === 'workspace' && r.method === 'unarchiveSession'), true);
  assert.equal(invoked.some((r) => r.namespace === 'models' && r.method === 'catalog'), true);
  assert.equal(invoked.some((r) => r.namespace === 'permissionPresets' && r.method === 'catalog'), true);

  // DSH 0.2.x compatibility: fall back to `session/modelCatalog` when `models/catalog` is unavailable
  const legacyInvoked = [];
  const legacyHarness = new HarnessAdapter({
    typertGateway: {
      invoke: async (req) => {
        legacyInvoked.push(`${req.namespace}/${req.method}`);
        if (req.namespace === 'models' && req.method === 'catalog') {
          throw Object.assign(new Error('unknown method models/catalog'), { code: 'gateway/method-unavailable' });
        }
        return { groups: [{ id: 'custom', name: 'Custom', models: [{ id: 'm1', name: 'M1' }] }] };
      },
    },
  });
  const legacyCatalog = await legacyHarness.getModelCatalog();
  assert.deepEqual(legacyInvoked, ['models/catalog', 'session/modelCatalog']);
  assert.equal(legacyCatalog.groups[0].id, 'custom');

  assert.equal(await harness.removeQueuedPrompts('sess_cold'), 0);
  const removed = await harness.removeQueuedPrompts('sess_init_1');
  assert.equal(removed, 2, 'only feishu-avatar-* items removed; feishu-bridge-* and feishu-bridge-ctrl-* preserved');
});

test('Interactive cards: Card 2.0 schema constraints, nonce/sort/filter/pagination logic, close/recall fallback, and single active menu card', async () => {
  const VALID_TAG_COLORS = new Set([
    'neutral', 'blue', 'turquoise', 'lime', 'orange', 'violet',
    'indigo', 'wathet', 'green', 'yellow', 'red', 'purple', 'carmine',
  ]);
  const collectButtons = (node, out = []) => {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) {
      for (const item of node) collectButtons(item, out);
      return out;
    }
    if (node.tag === 'button') out.push(node);
    for (const v of Object.values(node)) collectButtons(v, out);
    return out;
  };
  const walkNodes = (node, fn) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walkNodes(item, fn);
      return;
    }
    fn(node);
    for (const v of Object.values(node)) walkNodes(v, fn);
  };
  const assertValidCard2 = (card, label) => {
    assert.equal(card.schema, '2.0', `${label}: schema 2.0`);
    walkNodes(card, (node) => {
      if (node.tag === 'column_set') {
        assert.equal('padding' in node, false, `${label}: column_set rejects padding`);
      }
      for (const prop of ['padding', 'margin']) {
        if (typeof node[prop] === 'string') {
          const tokens = node[prop].trim().split(/\s+/);
          assert.ok(tokens.length >= 1 && tokens.length <= 4 && tokens.every((t) => /^\d+px$/.test(t)), `${label}: invalid ${prop} "${node[prop]}"`);
        }
      }
    });
    const tags = card.header?.text_tag_list ?? [];
    assert.ok(tags.length <= 3, `${label}: text_tag_list <= 3`);
    for (const t of tags) {
      assert.ok(VALID_TAG_COLORS.has(t.color), `${label}: invalid text_tag color "${t.color}"`);
    }
    const serialized = JSON.stringify(card);
    for (const m of serialized.matchAll(/<text_tag\s+color=['"]([^'"]+)['"]/g)) {
      assert.ok(VALID_TAG_COLORS.has(m[1]), `${label}: invalid inline text_tag color "${m[1]}"`);
    }
    assert.ok(serialized.length < 24_000, `${label}: card JSON ${serialized.length}B >= 24KB`);
  };
  const stripNonce = (v) => {
    assert.ok(typeof v?.n === 'string' && v.n.length >= 2, 'missing anti-dedup nonce `n`');
    const { n: _n, ...rest } = v;
    return rest;
  };

  // 1. Card 2.0 schema invariants & reserved-preset filtering
  const closedCard = buildClosedCard();
  assertValidCard2(closedCard, 'closedCard');
  assert.equal(collectButtons(closedCard).length, 0);

  const newSessCard = buildNewSessionCard({
    botName: '小金刚',
    draftId: 'd_1',
    workspaces: [{ path: '/repo/demo', title: 'Demo' }],
    models: [{ provider: 'deepseek', model: 'deepseek-chat', label: 'DeepSeek / chat' }],
    permissionPresets: [{ value: 'read-only', name: 'read-only' }],
    agentPresets: [{ id: 'feishu-control', name: 'reserved' }, { id: 'coder', name: 'Coder' }],
  });
  assertValidCard2(newSessCard, 'newSessCard');
  assert.equal(JSON.stringify(newSessCard).includes('feishu-control'), false);

  assertValidCard2(buildAvatarAddGroupCard({
    botName: '小金刚',
    draftId: 'ag_1',
    mode: 'keyword',
    keywords: ['告警'],
    groups: [{ chatId: 'oc_g1', title: '研发群' }, { chatId: 'oc_g2', title: '值班群' }],
    monitoredIds: new Set(['oc_g1']),
  }), 'addGrpCard');

  // 2. Avatar card sorting, filtering, angle-bracket escaping, pagination clamping, & anti-dedup nonce
  const fixedNow = new Date(2026, 5, 10, 15, 30, 0).getTime();
  const sameDayMs = new Date(2026, 5, 10, 9, 5, 7).getTime();
  const prevDayMs = new Date(2026, 5, 9, 18, 45, 9).getTime();
  const mixedChats = [
    { chatId: 'oc_s_old', title: '挂起旧', chatType: 'p2p', suspended: true, suspendReason: 'owner_takeover', configured: true, lastActivityAt: prevDayMs },
    { chatId: 'oc_s_new', title: '挂起新', chatType: 'group', mode: 'mention', suspended: true, suspendReason: 'manual', configured: true, lastActivityAt: sameDayMs },
    { chatId: 'oc_s_mid', title: '挂起中', chatType: 'p2p', suspended: true, suspendReason: 'owner_takeover', configured: true, lastActivityAt: prevDayMs + 60_000 },
    { chatId: 'oc_g_zero', title: '<测试零消息群>', chatType: 'group', mode: 'keyword', suspended: false, configured: true, lastActivityAt: null },
    { chatId: 'oc_g_all', title: '全量群', chatType: 'group', mode: 'all', suspended: false, configured: true, lastActivityAt: prevDayMs },
    { chatId: 'oc_g_at', title: '核心群', chatType: 'group', mode: 'mention', suspended: false, configured: true, lastActivityAt: sameDayMs },
    { chatId: 'oc_p_1', title: '私聊A', chatType: 'p2p', suspended: false, configured: true, lastActivityAt: sameDayMs },
    { chatId: 'oc_p_2', title: '私聊B', chatType: 'p2p', suspended: false, configured: true, lastMessageAt: prevDayMs + 120_000 },
    { chatId: 'oc_p_3', title: '私聊C', chatType: 'p2p', suspended: false, configured: true, updatedAt: prevDayMs },
    { chatId: 'oc_p_4', title: '私聊D', chatType: 'p2p', suspended: false, configured: true, lastDispatchedAt: prevDayMs - 60_000 },
    { chatId: 'oc_p_5', title: '私聊E', chatType: 'p2p', suspended: false, configured: true, lastActivityAt: prevDayMs - 120_000 },
    { chatId: 'oc_p_6', title: '私聊F', chatType: 'p2p', suspended: false, configured: true, lastActivityAt: prevDayMs - 180_000 },
    { chatId: 'oc_unconf', title: '未受管', chatType: 'p2p', suspended: false, configured: false, lastActivityAt: fixedNow },
  ];
  const avStatusFixture = { enabled: false, directEnabled: true, authorized: false, chats: mixedChats };

  const avP0 = buildAvatarStatusCard({ botName: '小金刚', avatarStatus: avStatusFixture, filter: 'all', page: 0 });
  assertValidCard2(avP0, 'avP0');
  const avP0Json = JSON.stringify(avP0);
  assert.equal(avP0Json.includes('oc_unconf'), false);
  assert.equal(avP0Json.includes('<测试零消息群>'), false, 'must escape angle brackets in titles');
  assert.ok(avP0Json.includes('06/10 09:05:07'), 'full MM/DD HH:mm:ss timestamp');
  const avP0Btns = collectButtons(avP0);
  assert.deepEqual(
    stripNonce(avP0Btns.find((b) => b.value?.op === 'avatar_toggle').value),
    { kind: 'bridge_action', op: 'avatar_toggle', enabled: true, filter: 'all', page: 0 },
  );
  assert.deepEqual(
    avP0Btns.filter((b) => b.value?.op === 'avatar_resume' || b.value?.op === 'avatar_pause').map((b) => b.value.chatId),
    ['oc_s_new', 'oc_s_mid', 'oc_s_old', 'oc_g_at', 'oc_g_all', 'oc_g_zero', 'oc_p_1', 'oc_p_2'],
  );
  const nextBtnP0 = avP0Btns.find((b) => b.value?.op === 'avatar_page' && b.value?.page === 1);
  const avP0Again = buildAvatarStatusCard({ botName: '小金刚', avatarStatus: avStatusFixture, filter: 'all', page: 0 });
  assert.notEqual(
    nextBtnP0.value.n,
    collectButtons(avP0Again).find((b) => b.value?.op === 'avatar_page' && b.value?.page === 1).value.n,
  );

  // Page clamping & filter/page propagation across action buttons
  const avP1Btns = collectButtons(buildAvatarStatusCard({ botName: '小金刚', avatarStatus: avStatusFixture, filter: 'all', page: 99 }));
  assert.deepEqual(
    avP1Btns.filter((b) => b.value?.op === 'avatar_resume' || b.value?.op === 'avatar_pause').map((b) => b.value.chatId),
    ['oc_p_3', 'oc_p_4', 'oc_p_5', 'oc_p_6'],
  );
  assert.equal(avP1Btns.find((b) => b.value?.op === 'avatar_poll').value.page, 1);
  assert.equal(avP1Btns.find((b) => b.value?.op === 'avatar_resume_all').value.page, 1);

  // Filter tabs + legacy `initiated` filter clamps back to `all`
  assert.deepEqual(
    collectButtons(buildAvatarStatusCard({ avatarStatus: avStatusFixture, filter: 'group' })).filter((b) => b.value?.chatId).map((b) => b.value.chatId),
    ['oc_s_new', 'oc_g_at', 'oc_g_all', 'oc_g_zero'],
  );
  assert.equal(collectButtons(buildAvatarStatusCard({ avatarStatus: avStatusFixture, filter: 'p2p' })).filter((b) => b.value?.chatId).length, 8);
  assert.equal(collectButtons(buildAvatarStatusCard({ avatarStatus: avStatusFixture, filter: 'suspended' })).filter((b) => b.value?.op === 'avatar_resume').length, 3);
  assert.equal(
    collectButtons(buildAvatarStatusCard({ avatarStatus: avStatusFixture, filter: 'initiated' })).filter((b) => b.value?.chatId).length,
    8,
  );
  assert.equal(avP0Btns.some((b) => b.value?.filter === 'initiated'), false);
  const avEmptyOnBtns = collectButtons(buildAvatarStatusCard({
    avatarStatus: { enabled: true, directEnabled: false, authorized: true, chats: [] },
    filter: 'initiated',
  }));
  assert.equal(avEmptyOnBtns.some((b) => b.value?.op === 'avatar_resume_all'), false);
  assert.equal(avEmptyOnBtns.some((b) => b.value?.filter === 'initiated'), false);

  // 3. Session card pagination preserves query/includeArchived/page & 35-item size limit (< 24KB)
  const bigChats = Array.from({ length: 35 }, (_, i) => ({
    chatId: `oc_big_${i}`, title: `群_${i}`, chatType: i % 2 === 0 ? 'group' : 'p2p',
    mode: 'mention', suspended: i < 5, suspendReason: i < 5 ? 'owner_takeover' : null, configured: true, lastActivityAt: fixedNow - i * 1000,
  }));
  assertValidCard2(buildAvatarStatusCard({ avatarStatus: { enabled: true, directEnabled: true, authorized: true, chats: bigChats } }), 'bigAvatar35');

  const bigSessions = Array.from({ length: 35 }, (_, i) => ({
    sessionId: `sess_big_${String(i + 1).padStart(2, '0')}`,
    title: i === 11 ? '<第12号会话>' : `业务会话_${i + 1}`,
    cwd: `/repo/proj_${i + 1}`,
    isControl: i === 0,
    running: i === 2,
  }));
  const swP1 = buildSessionSwitcherCard({ botName: '小金刚', sessions: bigSessions, activeSessionId: 'sess_big_01', query: '业务', includeArchived: true, page: 1 });
  assertValidCard2(swP1, 'swP1');
  assert.equal(JSON.stringify(swP1).includes('<第12号会话>'), false);
  assert.deepEqual(
    stripNonce(collectButtons(swP1).find((b) => b.value?.sessionId === 'sess_big_12').value),
    { kind: 'bridge_action', op: 'focus', sessionId: 'sess_big_12', query: '业务', includeArchived: true, page: 1 },
  );
  assert.ok(extractInteractiveCardText(swP1).includes('小金刚 · 会话管理'));

  // 4. End-to-end BotConnector: close_card recall + fallback, pending/resolved/expired approval & question close,
  //    live pagination/filter preservation, `/状态` -> `分身管理` morph, and same-kind auto-recall
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-cards-'));
  const creds = createMemoryCredentials();
  const configStore = await new AppConfigStore({ path: join(dir, 'config.json'), credentials: creds }).load();
  await configStore.saveApp({ appId: 'cli_cards', adminOpenId: 'ou_admin' }, { appSecret: 'sec_cards' });

  const deletedMessages = [];
  const failDeleteIds = new Set();
  let pollResult = { skipped: true, reason: 'backoff' };
  let failNextSend = false;
  const manySessions = Array.from({ length: 12 }, (_, i) => ({
    sessionId: i === 0 ? 'sess_ctrl' : `sess_item_${i}`,
    title: i === 0 ? CONTROL_SESSION_TITLE : `任务_${i}`,
    updatedAt: fixedNow - i * 1000,
  }));

  const harness = {
    isSessionArchived: () => false,
    ensureWorkspace: async () => null,
    createSession: async () => 'sess_ctrl',
    renameSession: async () => null,
    selectModel: async () => null,
    setPermission: async () => null,
    listSessions: async () => manySessions,
    workspaceBaseline: async () => ({ archivedSessionIds: [] }),
    getSessionState: async () => ({ running: false }),
  };
  const router = await new BridgeRouter({ path: join(dir, 'bridge-state.json'), configStore, harness }).load();
  await router.setAdminChatId('oc_admin_dm');

  const addedGroups = [];
  const removedGroups = [];
  const fakeAvatar = {
    status: () => ({
      enabled: true,
      directEnabled: true,
      authorized: true,
      chats: [
        ...mixedChats,
        ...addedGroups.map((g) => ({ chatId: g.chatId, title: g.title, chatType: 'group', mode: g.mode, configured: true })),
      ],
    }),
    updateConfig: async () => {},
    pollOnce: async () => pollResult,
    discoverGroups: async ({ query = '' } = {}) => [
      { chatId: 'oc_new_g1', title: '告警通知群' },
      { chatId: 'oc_new_g2', title: '日常研发群' },
    ].filter((g) => !query || g.title.includes(query)),
    addGroup: async (g) => { addedGroups.push(g); },
    removeGroup: async (id) => {
      removedGroups.push(id);
      const idx = addedGroups.findIndex((g) => g.chatId === id);
      if (idx !== -1) addedGroups.splice(idx, 1);
    },
  };
  const core = {
    configStore,
    userAuth: { status: () => ({ authorized: true, user: { openId: 'ou_admin' } }) },
    resolveAdmin: () => configStore.resolveAdmin(core.userAuth),
    resolveAdminOpenId: () => configStore.resolveAdminOpenId(core.userAuth),
    paths: { inboxDir: join(dir, 'inbox') },
    client: {
      async call(fn, opts) {
        return fn({
          im: {
            v1: {
              message: {
                async delete(req) {
                  const mid = req?.path?.message_id;
                  if (failDeleteIds.has(mid)) throw new Error('recall expired');
                  deletedMessages.push({ messageId: mid, identity: opts?.identity });
                  return { code: 0 };
                },
              },
            },
          },
        }, {});
      },
      request: async () => ({ data: {} }),
    },
  };

  let bot = null;
  let sendSeq = 0;
  const fakeChannel = makeFakeChannel({
    async send(to, input, opts) {
      if (failNextSend) {
        failNextSend = false;
        throw new Error('send failed');
      }
      const messageId = `om_msg_${++sendSeq}`;
      fakeChannel.sent.push({ to, input, opts, messageId });
      return { messageId };
    },
  });
  const interactions = new InteractionController({
    sendCard: (target, card) => bot.sendCard(target, card),
    updateCard: (messageId, card) => bot.updateCard(messageId, card),
    canApprove: (info) => bot.canManage(info),
    getBotName: () => '小金刚',
  });
  bot = new BotConnector({
    core, harness, router, interactions, avatar: fakeAvatar, cardPatchDelayMs: 0, channelFactory: () => fakeChannel,
  });

  const fireCard = async (evt) => {
    fakeChannel.handlers.cardAction(evt);
    await new Promise((r) => setTimeout(r, 15));
  };

  const dm = (id, content) => fakeChannel.handlers.message({
    messageId: id, chatId: 'oc_admin_dm', chatType: 'p2p', senderId: 'ou_admin', content, resources: [],
  });

  try {
    await bot.start();
    await router.ensureControlSession();

    // Activate a Feishu-originated turn on `sess_ctrl` so approval/question cards push to Feishu
    bot.dispatchSessionEvent({ id: 'sess_ctrl' }, { type: 'turn/start' });
    bot.dispatchSessionEvent({ id: 'sess_ctrl' }, {
      type: 'user/message', surfaceOp: 'append',
      data: { source: { kind: 'user', rpcId: 'feishu-bridge-ctrl-turn' }, content: [{ type: 'text', text: 'run' }] },
    });

    // 4a. Pending approval close resolves as 'cancelled' & recalls; stranger cannot close
    const appPromise = bot.handleApproval(
      { agent: { session: { id: 'sess_ctrl' } }, toolName: 'shell', reason: 'test' },
      () => new Promise(() => {}),
    );
    await new Promise((r) => setTimeout(r, 10));
    const appSent = fakeChannel.sent.at(-1);
    assertValidCard2(appSent.input.card, 'pendingApproval');
    const appCloseBtn = collectButtons(appSent.input.card).find((b) => b.value?.kind === 'approval' && b.value?.decision === 'close');
    assert.ok(appCloseBtn, 'pending approval card must include close button');

    await fireCard({
      messageId: appSent.messageId, chatId: 'oc_admin_dm', operator: { openId: 'ou_stranger' },
      action: { value: appCloseBtn.value },
    });
    assert.equal(interactions.pendingCount, 1);

    await fireCard({
      messageId: appSent.messageId, chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: appCloseBtn.value },
    });
    assert.equal(await appPromise, 'cancelled');
    assert.deepEqual(deletedMessages.at(-1), { messageId: appSent.messageId, identity: 'bot' });

    // 4b. Resolved approval & question cards include close_card buttons
    const appResolvedPromise = bot.handleApproval(
      { agent: { session: { id: 'sess_ctrl' } }, toolName: 'shell' },
      async () => 'allowed-once',
    );
    assert.equal(await appResolvedPromise, 'allowed-once');
    await new Promise((r) => setTimeout(r, 15));
    const resolvedAppCard = fakeChannel.updated.at(-1).card;
    assertValidCard2(resolvedAppCard, 'resolvedApproval');
    assert.ok(collectButtons(resolvedAppCard).some((b) => b.value?.op === 'close_card' && b.value?.label === '小金刚 · 工具审批'));

    // 4c. Pending single-select question close aborts without hanging & recalls
    const sqPromise = bot.handleQuestion(
      { agent: { session: { id: 'sess_ctrl' } }, questions: [{ id: 'q1', question: '继续？', options: [{ label: '是' }, { label: '否' }] }] },
      () => new Promise(() => {}),
    );
    await new Promise((r) => setTimeout(r, 10));
    const sqSent = fakeChannel.sent.at(-1);
    assertValidCard2(sqSent.input.card, 'singleQuestion');
    const sqCloseBtn = collectButtons(sqSent.input.card).find((b) => b.value?.kind === 'question_close');
    assert.ok(sqCloseBtn, 'single-select question card must include close button');
    const sqExpect = assert.rejects(() => sqPromise, (err) => err?.name === 'UserQuestionError' && err?.code === 'ASK_ABORTED');
    await fireCard({
      messageId: sqSent.messageId, chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: sqCloseBtn.value },
    });
    await sqExpect;
    assert.deepEqual(deletedMessages.at(-1), { messageId: sqSent.messageId, identity: 'bot' });

    // 4d. Multi-question form card places close button OUTSIDE the form element
    const fqPromise = bot.handleQuestion(
      {
        agent: { session: { id: 'sess_ctrl' } },
        questions: [
          { id: 'q1', question: '备注1' },
          { id: 'q2', question: '备注2' },
        ],
      },
      () => new Promise(() => {}),
    );
    await new Promise((r) => setTimeout(r, 10));
    const fqSent = fakeChannel.sent.at(-1);
    assertValidCard2(fqSent.input.card, 'formQuestion');
    const formNode = fqSent.input.card.body.elements.find((e) => e.tag === 'form');
    assert.ok(formNode);
    assert.equal(collectButtons(formNode).some((b) => b.value?.kind === 'question_close'), false, 'close button must be outside form');
    const fqCloseBtn = collectButtons(fqSent.input.card).find((b) => b.value?.kind === 'question_close');
    assert.ok(fqCloseBtn);
    const fqExpect = assert.rejects(() => fqPromise, (err) => err?.name === 'UserQuestionError' && err?.code === 'ASK_ABORTED');
    await fireCard({
      messageId: fqSent.messageId, chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: fqCloseBtn.value },
    });
    await fqExpect;
    assert.deepEqual(deletedMessages.at(-1), { messageId: fqSent.messageId, identity: 'bot' });

    // Resolved question card includes close_card button
    const rqPromise = bot.handleQuestion(
      { agent: { session: { id: 'sess_ctrl' } }, questions: [{ id: 'q1', question: '名字？' }] },
      async () => ({ answers: [{ id: 'q1', text: 'ok' }] }),
    );
    await rqPromise;
    await new Promise((r) => setTimeout(r, 15));
    assertValidCard2(fakeChannel.updated.at(-1).card, 'resolvedQuestion');
    assert.ok(collectButtons(fakeChannel.updated.at(-1).card).some((b) => b.value?.op === 'close_card' && b.value?.label === '小金刚 · 需要确认'));

    // End active control turn
    bot.dispatchSessionEvent({ id: 'sess_ctrl' }, { type: 'turn/end' });

    // 4e. Expired/unknown pending close still recalls/closes without overwriting adminChatId
    await fireCard({
      messageId: 'om_expired_app', chatId: 'oc_stale_other', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'approval', id: 'no-such-id', decision: 'close' } },
    });
    assert.deepEqual(deletedMessages.at(-1), { messageId: 'om_expired_app', identity: 'bot' });
    assert.equal(router.adminChatId, 'oc_admin_dm', 'stale close must not overwrite adminChatId');

    await fireCard({
      messageId: 'om_expired_q', chatId: 'oc_stale_other', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'question_close', id: 'no-such-q' } },
    });
    assert.deepEqual(deletedMessages.at(-1), { messageId: 'om_expired_q', identity: 'bot' });
    assert.equal(router.adminChatId, 'oc_admin_dm');

    // 4f. close_card falls back to updateCard(..., buildClosedCard(label)) when delete fails
    failDeleteIds.add('om_cant_recall');
    await fireCard({
      messageId: 'om_cant_recall', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'close_card', label: '小金刚 · 分身管理' } },
    });
    const fallbackUpd = fakeChannel.updated.at(-1);
    assert.equal(fallbackUpd.messageId, 'om_cant_recall');
    assert.equal(fallbackUpd.card.header.template, 'grey');
    assert.equal(fallbackUpd.card.header.title.content, '小金刚 · 分身管理');
    assert.equal(collectButtons(fallbackUpd.card).length, 0);

    // 4g. avatar_poll / avatar_page silently refresh in place preserving filter & page; add/remove group sub-view works
    await fireCard({
      messageId: 'om_av_skip', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'avatar_poll', filter: 'all', page: 1 } },
    });
    const polledCard = fakeChannel.updated.findLast((u) => u.messageId === 'om_av_skip').card;
    assert.equal(collectButtons(polledCard).find((b) => b.text.content === '分身').value.page, 1);

    await fireCard({
      messageId: 'om_av_skip', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'avatar_page', filter: 'group', page: 0 } },
    });
    const pagedCard = fakeChannel.updated.findLast((u) => u.messageId === 'om_av_skip').card;
    assert.equal(collectButtons(pagedCard).find((b) => b.text.content === '分身').value.filter, 'group');

    await fireCard({
      messageId: 'om_av_skip', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'avatar_add_group_open', filter: 'group', page: 0 } },
    });
    await fireCard({
      messageId: 'om_av_skip', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'avatar_add_group_mode', mode: 'keyword' } },
    });
    await fireCard({
      messageId: 'om_av_skip', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'avatar_add_group_keywords' }, form_value: { group_keywords: '告警，P0' } },
    });
    await fireCard({
      messageId: 'om_av_skip', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'avatar_add_group_confirm', chatId: 'oc_new_g1', page: 0 } },
    });
    assert.deepEqual(addedGroups, [{ chatId: 'oc_new_g1', title: '告警通知群', mode: 'keyword', keywords: ['告警', 'P0'] }]);
    await fireCard({
      messageId: 'om_av_skip', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'avatar_remove_group', chatId: 'oc_new_g1', page: 0 } },
    });
    assert.deepEqual(removedGroups, ['oc_new_g1']);

    // 4h. Global single active menu card: every new menu command recalls the previous menu card regardless of kind
    deletedMessages.length = 0;
    await dm('m_s1', '/会话');
    const s1Id = fakeChannel.sent.at(-1).messageId;
    await dm('m_av1', '/分身');
    const av1Id = fakeChannel.sent.at(-1).messageId;
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(deletedMessages.map((d) => d.messageId), ['om_av_skip', s1Id]);

    // Failed next `/会话` must NOT recall av1Id
    deletedMessages.length = 0;
    failNextSend = true;
    await dm('m_s_fail', '/会话');
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(deletedMessages, []);

    // In-place morph on av1Id (`avatar` -> `sessions` page 1) does NOT self-recall & keeps global index 9+
    await fireCard({
      messageId: av1Id, chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'list_sessions', page: 1 } },
    });
    assert.deepEqual(deletedMessages, []);
    assert.ok(JSON.stringify(fakeChannel.updated.findLast((u) => u.messageId === av1Id).card).includes('**9. '));

    // Focus from page 1 preserves page 1
    await fireCard({
      messageId: av1Id, chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'focus', sessionId: 'sess_item_9', page: 1 } },
    });
    assert.equal(
      collectButtons(fakeChannel.updated.findLast((u) => u.messageId === av1Id).card)
        .find((b) => b.text.content === '会话').value.page,
      1,
    );

    // Inline busyMode & reactionEnabled toggles update config & refresh sessions card in place
    await fireCard({
      messageId: av1Id, chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'bridge_busy_toggle', busyMode: 'steer', page: 1 } },
    });
    await fireCard({
      messageId: av1Id, chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'bridge_reaction_toggle', enabled: false, page: 1 } },
    });
    assert.equal(configStore.bridge.busyMode, 'steer');
    assert.equal(configStore.bridge.reactionEnabled, false);

    // Explicit close_card clears activeMenuCard so next `/分身` does not double-recall
    deletedMessages.length = 0;
    await fireCard({
      messageId: av1Id, chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'close_card', label: '飞书遥控 · 会话管理' } },
    });
    assert.deepEqual(deletedMessages.map((d) => d.messageId), [av1Id]);
    deletedMessages.length = 0;
    await dm('m_av3', '/分身');
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(deletedMessages, []);

    // stop() clears #activeMenuCard so post-restart `/分身` does not recall m_av3
    await bot.stop();
    await bot.start();
    deletedMessages.length = 0;
    await dm('m_av4', '/分身');
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(deletedMessages, []);
  } finally {
    await bot.dispose();
    interactions.dispose();
    router.dispose();
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  }
});

test('BotConnector: avatar approval & handover cards wire focus, suggested reply (self-send tracked), and suspend', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-ho-'));
  const creds = createMemoryCredentials();
  const configStore = await new AppConfigStore({ path: join(dir, 'config.json'), credentials: creds }).load();
  await configStore.saveApp({ appId: 'cli_ho', botName: '小金刚', adminOpenId: 'ou_admin' }, { appSecret: 'sec_ho' });

  const fakeChannel = makeFakeChannel();
  const createdMsgs = [];
  const recordedSelf = [];
  const guardCalls = [];
  const suspendedChats = [];
  const harness = {
    isSessionArchived: () => false,
    createSession: async () => 'sess_ctrl',
    renameSession: async () => null,
    selectModel: async () => null,
    setPermission: async () => null,
    getSessionState: async () => ({ running: false }),
  };
  const router = await new BridgeRouter({ path: join(dir, 'bridge-state.json'), configStore, harness }).load();
  await router.setAdminChatId('oc_admin_dm');

  const core = {
    configStore,
    userAuth: { status: () => ({ authorized: true, user: { openId: 'ou_admin', name: '管理员' } }) },
    resolveAdmin: () => configStore.resolveAdmin(core.userAuth),
    resolveAdminOpenId: () => configStore.resolveAdminOpenId(core.userAuth),
    paths: { inboxDir: join(dir, 'inbox') },
    client: {
      request: async () => ({ data: {} }),
      call: async (op, opts) => op({
        im: {
          v1: {
            message: {
              create: async (p) => {
                createdMsgs.push({ p, opts });
                return { code: 0, data: { message_id: `om_ho_reply_${createdMsgs.length}` } };
              },
            },
          },
        },
      }, opts),
    },
  };
  const avatarEntry = { chatId: 'oc_peer', sessionId: 'sess_av_1', title: '王五', suspendedAt: null };
  const avatarStore = {
    state: { chats: { oc_peer: avatarEntry } },
    findChatBySession: (sid) => (sid === 'sess_av_1' ? avatarEntry : null),
  };
  const avatarDispatcher = {
    isManualTurn: () => false,
    runWithAvatarOutboundGuard: async (session, opts, fn) => {
      guardCalls.push({ session, opts });
      return { blocked: false, result: await fn() };
    },
    recordSelfMessage: async (cid, mid) => { recordedSelf.push({ cid, mid }); },
  };
  let interactions;
  const avatar = {
    suspendChat: async (cid) => {
      suspendedChats.push(cid);
      avatarEntry.suspendedAt = Date.now();
      interactions.dismissSession('sess_av_1', { reason: 'suspended' });
    },
  };
  interactions = new InteractionController({
    sendCard: (target, card) => bot.sendCard(target, card),
    updateCard: (mid, card) => fakeChannel.updateCard(mid, card),
    canApprove: (info) => bot.canManage(info),
    getBotName: () => '小金刚',
  });
  const bot = new BotConnector({
    core, harness, router, interactions, avatar, avatarStore, avatarDispatcher,
    cardPatchDelayMs: 0,
    channelFactory: () => fakeChannel,
  });
  const fireCard = async (evt) => {
    fakeChannel.handlers.cardAction(evt);
    await new Promise((r) => setTimeout(r, 20));
  };

  try {
    await bot.start();
    const notifier = bot.asAdminNotifier();

    // 1. Background Avatar approval includes `av_card_focus` & `av_card_suspend`; suspend button rejects approval cleanly
    const approvalPromise = bot.handleApproval(
      { agent: { session: { id: 'sess_av_1' } }, toolName: 'feishu_docs', reason: '更新文档' },
      () => new Promise(() => {}),
    );
    await new Promise((r) => setTimeout(r, 15));
    const appCardJson = JSON.stringify(fakeChannel.sent.at(-1).input.card);
    assert.ok(appCardJson.includes('"op":"av_card_focus"'));
    assert.ok(appCardJson.includes('"op":"av_card_suspend"'));

    await fireCard({
      messageId: 'om_app_1', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'av_card_focus', sessionId: 'sess_av_1', chatId: 'oc_peer' } },
    });
    assert.equal(router.activeSessionId, 'sess_av_1');

    await fireCard({
      messageId: 'om_app_1', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'av_card_suspend', chatId: 'oc_peer', sessionId: 'sess_av_1' } },
    });
    assert.equal(await approvalPromise, 'rejected');
    assert.deepEqual(suspendedChats, ['oc_peer']);

    // 2. Handover card with suggestedReply sends Card 2.0 as identity="user", tracks self-send, updates card to green, handles expiry
    const ho1 = await notifier.sendHandoverCard({
      chatId: 'oc_peer',
      sessionId: 'sess_av_1',
      title: '报价确认',
      content: '对方申请九折',
      suggestedReply: '这个折扣我确认后答复你。',
    });
    assert.ok(ho1?.handoverId);
    const hoCard = fakeChannel.sent.at(-1).input.card;
    assert.equal(hoCard.header.title.content, 'DSH助手 · 分身转交');
    assert.ok(JSON.stringify(hoCard).includes('"op":"av_handover_reply"'));

    await fireCard({
      messageId: 'om_ho_msg_1', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'av_handover_reply', handoverId: ho1.handoverId, chatId: 'oc_peer', sessionId: 'sess_av_1' } },
    });
    assert.equal(createdMsgs.length, 1);
    assert.equal(createdMsgs[0].opts.identity, 'user');
    assert.equal(createdMsgs[0].p.data.receive_id, 'oc_peer');
    assert.equal(createdMsgs[0].p.data.msg_type, 'interactive');
    assert.equal(guardCalls[0].opts.trackSelfSend, true);
    assert.deepEqual(recordedSelf[0], { cid: 'oc_peer', mid: 'om_ho_reply_1' });
    assert.equal(fakeChannel.updated.at(-1).card.header.template, 'green');

    // Second click after draft consumed reports expiry without resending
    await fireCard({
      messageId: 'om_ho_msg_1', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'av_handover_reply', handoverId: ho1.handoverId, chatId: 'oc_peer' } },
    });
    assert.equal(createdMsgs.length, 1);
    assert.ok(fakeChannel.sent.at(-1).input.text.includes('已过期'));

    // 3. Handover card suspend updates card in place to grey
    const ho2 = await notifier.sendHandoverCard({ chatId: 'oc_peer', sessionId: 'sess_av_1', content: '需亲自沟通' });
    await fireCard({
      messageId: 'om_ho_msg_2', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'av_card_suspend', chatId: 'oc_peer', sessionId: 'sess_av_1', handoverId: ho2.handoverId } },
    });
    assert.equal(fakeChannel.updated.at(-1).card.header.template, 'grey');
  } finally {
    await bot.dispose();
    interactions.dispose();
    router.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

test('BotConnector: /会话 deduplicates workspaceBaseline and reuses short cache during paging clicks', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-pgcache-'));
  const creds = createMemoryCredentials();
  const configStore = await new AppConfigStore({ path: join(dir, 'config.json'), credentials: creds }).load();
  await configStore.saveApp({ appId: 'cli_pg', botName: '小金刚', adminOpenId: 'ou_admin' }, { appSecret: 'sec_pg' });
  const fakeChannel = makeFakeChannel();
  const counts = { list: 0, ws: 0, models: 0 };
  const sessions = Array.from({ length: 12 }, (_, i) => ({
    sessionId: `sess_${i + 1}`,
    title: `会话 ${i + 1}`,
    updatedAt: 1_700_000_000_000 + i * 1000,
  }));
  const harness = {
    isSessionArchived: () => false,
    listSessions: async () => { counts.list += 1; return sessions; },
    workspaceBaseline: async () => { counts.ws += 1; return { archivedSessionIds: [], items: [] }; },
    getModelCatalog: async () => { counts.models += 1; return { providers: [{ id: 'p', models: [{ id: 'm' }] }] }; },
    permissionCatalog: async () => ({ options: [] }),
    getSessionProjections: async () => ({}),
    getSessionState: async () => ({ running: false }),
  };
  const router = await new BridgeRouter({ path: join(dir, 'bridge-state.json'), configStore, harness }).load();
  await router.focusSession('sess_1', { title: '会话 1' });
  const core = {
    configStore,
    userAuth: { status: () => ({ authorized: false }) },
    resolveAdmin: () => configStore.resolveAdmin(core.userAuth),
    resolveAdminOpenId: () => configStore.resolveAdminOpenId(core.userAuth),
    paths: { inboxDir: join(dir, 'inbox') },
    client: { request: async () => ({ data: {} }) },
  };
  const interactions = new InteractionController({ sendCard: async () => 'om_c', updateCard: async () => {} });
  const bot = new BotConnector({ core, harness, router, interactions, cardPatchDelayMs: 0, channelFactory: () => fakeChannel });
  const fireCard = async (evt) => {
    fakeChannel.handlers.cardAction(evt);
    await new Promise((r) => setTimeout(r, 20));
  };
  try {
    await bot.start();
    await fakeChannel.handlers.message({
      messageId: 'om_open', chatId: 'oc_dm', chatType: 'p2p', senderId: 'ou_admin', content: '/会话', resources: [],
    });
    assert.deepEqual(counts, { list: 1, ws: 1, models: 1 }, 'opening /会话 must call workspaceBaseline once');

    // Paging reuses cached session list, workspace baseline, and catalogs
    await fireCard({
      messageId: 'om_menu', chatId: 'oc_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'list_sessions', page: 1, paging: true } },
    });
    assert.deepEqual(counts, { list: 1, ws: 1, models: 1 });

    // Explicit refresh (no paging flag) bypasses cache
    await fireCard({
      messageId: 'om_menu', chatId: 'oc_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'list_sessions' } },
    });
    assert.deepEqual(counts, { list: 2, ws: 2, models: 2 });
  } finally {
    await bot.dispose();
    interactions.dispose();
    router.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

test('BotConnector & interactions Batch 1/2 regressions', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-b12-'));
  const creds = createMemoryCredentials();
  const configStore = await new AppConfigStore({ path: join(dir, 'config.json'), credentials: creds }).load();
  await configStore.saveApp({ appId: 'cli_b12', botName: '小助手', adminOpenId: 'ou_admin' }, { appSecret: 'sec_b12' });
  await configStore.saveBridge({ controlTitle: '专属总控' });

  let failConnect = true;
  let nextSendMessageId = 'om_ho_1';
  let nextOpenIdMessageId = '';
  let userAuthorized = false;
  let contactGetCalls = 0;
  let modelCatalogCalls = 0;
  let permCatalogCalls = 0;
  const promptCalls = [];
  const promptListeners = new Set();
  const archived = new Set();
  const suspendedChats = [];
  const avatarEntry = { chatId: 'oc_peer', sessionId: 'sess_av', title: '李四', suspendedAt: null };
  let avatarManual = false;
  const fakeChannel = makeFakeChannel({
    async connect() {
      if (failConnect) {
        failConnect = false;
        throw new Error('ws boom');
      }
    },
    async send(to, input, opts) {
      fakeChannel.sent.push({ to, input, opts });
      return { messageId: nextSendMessageId };
    },
    async downloadResource(_key, type) {
      if (type === 'file') return Buffer.alloc(30 * 1024 * 1024 + 1);
      return Buffer.alloc(0);
    },
  });
  const harness = {
    isSessionArchived: (sid) => archived.has(sid),
    ensureWorkspace: async () => null,
    createSession: async () => `sess_created_${promptCalls.length + 1}`,
    renameSession: async () => null,
    selectModel: async () => null,
    setPermission: async () => null,
    listSessions: async () => [
      { sessionId: 'sess_other', title: '其他会话', updatedAt: 1_700_000_000_000 },
    ],
    workspaceBaseline: async () => ({ archivedSessionIds: [...archived], items: [] }),
    getModelCatalog: async () => {
      modelCatalogCalls += 1;
      return {
        default: { provider: 'p1', model: 'm1', reasoningEffort: 'medium' },
        providers: [
          { id: 'p1', models: [{ id: 'm1', reasoningEfforts: ['low', 'medium', 'high'] }] },
          { id: 'p2', models: [{ id: 'm2', reasoningEfforts: ['low', 'high'] }] },
        ],
      };
    },
    permissionCatalog: async () => {
      permCatalogCalls += 1;
      return { options: [{ value: 'workspace-write', label: '工作区写入' }] };
    },
    getSessionProjections: async () => ({ selectedModel: { provider: 'p1', model: 'm1', reasoningEffort: 'medium' } }),
    getSessionState: async () => ({ running: false }),
    onPrompt: (fn) => { promptListeners.add(fn); return () => promptListeners.delete(fn); },
    prompt: async (sid, parts, opts) => {
      for (const fn of promptListeners) fn({ sessionId: sid, requestId: opts?.requestId, mode: opts?.mode ?? 'queue' });
      promptCalls.push({ sid, parts, opts });
    },
  };
  const core = {
    configStore,
    userAuth: { status: () => (userAuthorized ? { authorized: true, user: { openId: 'ou_admin' } } : { authorized: false }) },
    resolveAdmin: () => configStore.resolveAdmin(core.userAuth),
    resolveAdminOpenId: () => configStore.resolveAdminOpenId(core.userAuth),
    paths: { inboxDir: join(dir, 'inbox') },
    client: {
      request: async (req) => {
        if (req.path === '/open-apis/im/v1/messages' && req.params?.receive_id_type === 'open_id') {
          return { data: { message_id: nextOpenIdMessageId, chat_id: 'oc_admin_dm' } };
        }
        return { data: {} };
      },
      call: async (op, opts) => op({
        contact: {
          v3: {
            user: {
              get: async () => {
                contactGetCalls += 1;
                throw new Error('no contact');
              },
            },
          },
        },
        im: { v1: { message: { delete: async () => ({ code: 0 }) } } },
      }, opts),
    },
  };
  const router = await new BridgeRouter({ path: join(dir, 'bridge-state.json'), configStore, harness }).load();
  const interactions = new InteractionController({
    sendCard: (target, card) => bot.sendCard(target, card),
    updateCard: (mid, card) => fakeChannel.updateCard(mid, card),
    getBotName: () => '小助手',
  });
  const avatarStore = {
    state: { chats: { oc_peer: avatarEntry } },
    findChatBySession: (sid) => (sid === 'sess_av' ? avatarEntry : null),
  };
  const avatar = {
    suspendChat: async (cid) => { suspendedChats.push(cid); },
    status: () => ({ enabled: false, directEnabled: false, authorized: true, chats: [{ chatId: 'oc_peer', chatType: 'p2p', title: '李四', suspended: false }] }),
  };
  const avatarDispatcher = { isManualTurn: () => avatarManual };
  const bot = new BotConnector({
    core, harness, router, interactions, avatar, avatarStore, avatarDispatcher,
    cardPatchDelayMs: 0,
    channelFactory: () => fakeChannel,
    logger: { warn: () => {} },
  });
  const states = [];
  bot.onStateChange((e) => { if (e.type === 'status_changed') states.push(e.state); });
  const fireCard = async (evt) => {
    fakeChannel.handlers.cardAction(evt);
    await new Promise((r) => setTimeout(r, 20));
  };

  try {
    // 1. start() catch transitions out of connecting to error, saves lastError, emits status_changed, rethrows
    await assert.rejects(() => bot.start(), /ws boom/);
    assert.equal(bot.getStatus().state, 'error');
    assert.equal(bot.getStatus().lastError, 'ws boom');
    assert.deepEqual(states.slice(-2), ['connecting', 'error']);

    // Succeed on retry
    await bot.start();
    assert.equal(bot.getStatus().state, 'connected');

    // 2. sendHandoverCard cleans up draft and returns null when openId/chatId send returns empty messageId
    nextOpenIdMessageId = '';
    const emptyOpenHo = await bot.sendHandoverCard({ chatId: 'oc_peer', content: 'x', suggestedReply: 'hi' });
    assert.equal(emptyOpenHo, null);
    await router.setAdminChatId('oc_admin_dm');
    nextSendMessageId = '';
    const emptyChatHo = await bot.sendHandoverCard({ chatId: 'oc_peer', content: 'x', suggestedReply: 'hi' });
    assert.equal(emptyChatHo, null);
    nextSendMessageId = 'om_ho_1';

    // 3. `/切换 home` routes uncreated control session to focusControl() with custom controlTitle
    await fakeChannel.handlers.message({
      messageId: 'om_sw_home', chatId: 'oc_admin_dm', chatType: 'p2p', senderId: 'ou_admin', content: '/切换 home', resources: [],
    });
    assert.ok(router.controlSessionId);
    assert.ok(fakeChannel.sent.at(-1).input.text.includes('专属总控'));

    // 4. Streaming CardKit sanitizes external image markdown split across deltas while preserving img_* keys
    const msg4P = fakeChannel.handlers.message({
      messageId: 'om_stream_in', chatId: 'oc_admin_dm', chatType: 'p2p', senderId: 'ou_admin', content: '发图', resources: [],
    });
    await new Promise((r) => setTimeout(r, 15));
    const reqId = promptCalls.at(-1).opts.requestId;
    const ctrlSid = router.controlSessionId;
    bot.dispatchSessionEvent({ id: ctrlSid }, { type: 'user/message', surfaceOp: 'append', data: { source: { kind: 'user', rpcId: reqId } } });
    for (const delta of ['前文 !', '[外链图', '](https://evil.example/a', '.png) 与 ![内图](img_v2_ok) 结束']) {
      bot.dispatchAssistantStream({ session: { id: ctrlSid } }, { type: 'text-delta', text: delta });
    }
    bot.dispatchSessionEvent({ id: ctrlSid }, { type: 'turn/end' });
    await msg4P;
    assert.equal(fakeChannel.streamed.at(-1).text, '前文 [图片: 外链图] 与 ![内图](img_v2_ok) 结束');

    // 5. Inbound file > 30MB is skipped rather than written to inboxDir
    const msg5P = fakeChannel.handlers.message({
      messageId: 'om_big_file', chatId: 'oc_admin_dm', chatType: 'p2p', senderId: 'ou_admin',
      content: '', resources: [{ type: 'file', fileKey: 'fk_big', fileName: 'huge.bin' }],
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(promptCalls.at(-1).parts[0].text.includes('[文件过大已跳过: huge.bin]'));
    bot.dispatchSessionEvent({ id: ctrlSid }, { type: 'user/message', surfaceOp: 'append', data: { source: { kind: 'user', rpcId: promptCalls.at(-1).opts.requestId } } });
    bot.dispatchSessionEvent({ id: ctrlSid }, { type: 'turn/end' });
    await msg5P;

    // 6. Archived focused session fallback uses custom controlTitle
    await router.focusSession('sess_other', { title: '其他会话' });
    archived.add('sess_other');
    const msg6P = fakeChannel.handlers.message({
      messageId: 'om_arch', chatId: 'oc_admin_dm', chatType: 'p2p', senderId: 'ou_admin', content: '继续', resources: [],
    });
    await waitFor(() => fakeChannel.sent.some((s) => s.input?.text?.includes('专属总控') && s.input?.text?.includes('已归档')));
    assert.ok(fakeChannel.sent.some((s) => s.input?.text?.includes('专属总控') && s.input?.text?.includes('已归档')));
    bot.dispatchSessionEvent({ id: ctrlSid }, { type: 'user/message', surfaceOp: 'append', data: { source: { kind: 'user', rpcId: promptCalls.at(-1).opts.requestId } } });
    bot.dispatchSessionEvent({ id: ctrlSid }, { type: 'turn/end' });
    await msg6P;

    // 7. Perf #3: #resolveAdminName skips unauthorized bot contact call & negative-caches failed authorized lookup;
    //    `/新建`, `session_set_model`, and `session_set_effort` reuse warm catalog cache
    modelCatalogCalls = 0;
    permCatalogCalls = 0;
    contactGetCalls = 0;
    await fakeChannel.handlers.message({
      messageId: 'om_sess', chatId: 'oc_admin_dm', chatType: 'p2p', senderId: 'ou_admin', content: '/会话', resources: [],
    });
    assert.equal(contactGetCalls, 0, 'must not query contact API with bot identity when userAuth is unauthorized');
    assert.equal(modelCatalogCalls, 1);
    assert.equal(permCatalogCalls, 1);

    await fakeChannel.handlers.message({
      messageId: 'om_new', chatId: 'oc_admin_dm', chatType: 'p2p', senderId: 'ou_admin', content: '/新建', resources: [],
    });
    assert.equal(modelCatalogCalls, 1, '/新建 must reuse warm catalog cache');
    assert.equal(permCatalogCalls, 1);

    await fireCard({
      messageId: 'om_menu_1', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'session_set_model', sessionId: ctrlSid, modelKey: 'p2::m2' } },
    });
    await fireCard({
      messageId: 'om_menu_1', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'session_set_effort', sessionId: ctrlSid, effort: 'high' } },
    });
    assert.equal(modelCatalogCalls, 1, 'session_set_model / session_set_effort must not flush and refetch catalog cache');

    userAuthorized = true;
    await fakeChannel.handlers.message({
      messageId: 'om_sess_u1', chatId: 'oc_admin_dm', chatType: 'p2p', senderId: 'ou_admin', content: '/会话', resources: [],
    });
    await fakeChannel.handlers.message({
      messageId: 'om_sess_u2', chatId: 'oc_admin_dm', chatType: 'p2p', senderId: 'ou_admin', content: '/会话', resources: [],
    });
    assert.equal(contactGetCalls, 1, 'failed authorized admin name lookup must be negative-cached');

    // 8. Expired approval `av_card_suspend` (no handoverId, 0 pending dismissed) notifies instead of remaining silent
    const sentBeforeSusp = fakeChannel.sent.length;
    await fireCard({
      messageId: 'om_stale_app', chatId: 'oc_admin_dm', operator: { openId: 'ou_admin' },
      action: { value: { kind: 'bridge_action', op: 'av_card_suspend', chatId: 'oc_peer', sessionId: 'sess_av' } },
    });
    assert.deepEqual(suspendedChats, ['oc_peer']);
    assert.ok(fakeChannel.sent.slice(sentBeforeSusp).some((s) => s.input?.text?.includes('已挂起分身会话')));

    // 9. Snapshot feishu-bridge-ctrl-* Web origin via harness.onPrompt + filter Avatar approvals when !hasFeishuTurn
    await router.focusSession('sess_av', { title: '李四' });
    bot.dispatchSessionEvent({ id: ctrlSid }, { type: 'user/message', surfaceOp: 'append', data: { source: { kind: 'user', rpcId: 'web-ctrl-1' } } });
    await harness.prompt('sess_av', [{ type: 'text', text: 'delegated from web' }], { mode: 'queue', requestId: 'feishu-bridge-ctrl-snap1' });
    // Even if a Feishu control turn starts before dequeue, snapshotted Web origin suppresses mirroring & approval push
    bot.dispatchSessionEvent({ id: ctrlSid }, { type: 'user/message', surfaceOp: 'append', data: { source: { kind: 'user', rpcId: 'feishu-bridge-later' } } });
    const streamCountBefore = fakeChannel.streamed.length;
    bot.dispatchSessionEvent({ id: 'sess_av' }, { type: 'user/message', surfaceOp: 'append', data: { source: { kind: 'user', rpcId: 'feishu-bridge-ctrl-snap1' } } });
    assert.equal(fakeChannel.streamed.length, streamCountBefore);
    let fellThrough = 0;
    await bot.handleApproval({ agent: { session: { id: 'sess_av' } }, toolName: 'bash' }, async () => { fellThrough += 1; return 'web'; });
    assert.equal(fellThrough, 1);

    // Post-restart manual turn detected via avatarDispatcher.isManualTurn(session) also stays on Web
    avatarManual = true;
    await bot.handleApproval({ agent: { session: { id: 'sess_av' } }, toolName: 'bash' }, async () => { fellThrough += 1; return 'web'; });
    assert.equal(fellThrough, 2);

    // 10. interactions.js copy & UI regressions
    avatarManual = false;
    bot.dispatchSessionEvent({ id: 'sess_av' }, { type: 'user/message', surfaceOp: 'append', data: { source: { kind: 'user', rpcId: 'feishu-avatar-1' } } });
    const appP = bot.handleApproval({ agent: { session: { id: 'sess_av' } }, toolName: 'bash' }, () => new Promise(() => {}));
    await new Promise((r) => setTimeout(r, 15));
    interactions.dismissSession('sess_av', { reason: 'suspended' });
    assert.equal(await appP, 'rejected');
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(JSON.stringify(fakeChannel.updated.at(-1).card).includes('🔴 已自动拒绝（分身已挂起）'));

    const staleCloseApp = interactions.handleCardTrigger({ action: { value: { kind: 'approval', id: 'missing', decision: 'close' } } });
    assert.equal(staleCloseApp.closeLabel, '小助手 · 工具审批');
    const staleCloseQ = interactions.handleCardTrigger({ action: { value: { kind: 'question_close', id: 'missing' } } });
    assert.equal(staleCloseQ.closeLabel, '小助手 · 需要确认');

    const newCardJson = JSON.stringify(buildNewSessionCard({
      botName: '小助手',
      draftId: 'd1',
      draft: { model: { provider: 'p2', model: 'm2' }, reasoningEffort: '' },
      bridgeDefaults: { model: { provider: 'p1', model: 'm1' }, reasoningEffort: 'high' },
      models: [
        { provider: 'p1', model: 'm1', reasoningEfforts: ['low', 'high'] },
        { provider: 'p2', model: 'm2', reasoningEfforts: ['low', 'high'] },
      ],
    }));
    assert.equal(newCardJson.includes('默认 · 高'), false, 'differing model must show plain 默认 without bridge reasoningEffort');

    const pausedAvatarJson = JSON.stringify(buildAvatarStatusCard({
      botName: '小助手',
      avatarStatus: avatar.status(),
    }));
    assert.ok(pausedAvatarJson.includes('已暂停'));
    assert.equal(pausedAvatarJson.includes('监听中'), false);

    const switcherJson = JSON.stringify(buildSessionSwitcherCard({
      botName: '小助手',
      activeSessionId: 'sess_not_in_filtered_list',
      controlSessionId: ctrlSid,
      sessions: [],
    }));
    assert.ok(switcherJson.includes('回总控'), '回总控 must appear whenever focusedSid && !focusedIsControl');
  } finally {
    await bot.dispose();
    interactions.dispose();
    router.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});
