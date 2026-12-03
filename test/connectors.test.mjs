import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { AppConfigStore } from '../src/core/store.js';
import {
  AvatarStore,
  BotConnector,
  HarnessAdapter,
  InteractionController,
  SessionRouter,
  provisionWorkerSession,
  withTurnReaction,
} from '../src/connectors/index.js';

function createMemoryCredentials() {
  const map = new Map();
  return {
    async resolve(ref) { return map.has(ref) ? { value: map.get(ref) } : null; },
    async set(ref, value) { map.set(ref, value); },
    async unset(ref) { map.delete(ref); },
  };
}

test('reaction: stateless per-turn Typing add/remove and DIZZY on failure', async () => {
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

  // Reaction API failure never breaks main turn
  const broken = { async addReaction() { throw new Error('perm'); } };
  assert.equal(await withTurnReaction(broken, 'om_3', async () => 42), 42);
});

test('session-router: binds chats, rebuilds archived sessions, injects source header only for Feishu sessions', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-rt-'));
  const creds = createMemoryCredentials();
  const configStore = await new AppConfigStore({ path: join(dir, 'config.json'), credentials: creds }).load();
  await configStore.saveApp({
    appId: 'cli_r1',
    boundSkills: { default: ['feishu-im-reply', 'feishu-avatar'], avatarDefault: ['feishu-avatar-reply'], chats: { oc_g1: ['feishu-avatar', 'feishu-oncall'] } },
  }, { appSecret: 'sec_r1' });

  assert.deepEqual(configStore.app.boundSkills.avatarDefault, ['feishu-im-reply']);

  let createdIdx = 0;
  const archived = new Set();
  const harness = {
    isSessionArchived: (id) => archived.has(id),
    ensureWorkspace: async () => null,
    createSession: async () => `sess_${++createdIdx}`,
    renameSession: async () => null,
    selectModel: async () => null,
    setPermission: async () => null,
  };

  const router = await new SessionRouter({ path: join(dir, 'bindings.json'), configStore, harness }).load();
  try {
    const s1 = await router.ensureSession({ chatId: 'oc_g1', chatType: 'group', title: '研发群' });
    assert.equal(s1, 'sess_1');
    assert.equal(await router.ensureSession({ chatId: 'oc_g1', chatType: 'group' }), 'sess_1');
    await router.setChatWorker('oc_g1', null, { busyMode: 'steer' });

    // Archived session triggers automatic rebuild
    archived.add('sess_1');
    const s2 = await router.ensureSession({ chatId: 'oc_g1', chatType: 'group' });
    assert.equal(s2, 'sess_2');

    // Context injection is scoped strictly to Feishu sessions
    assert.equal(router.contextForSession('non_feishu_session'), '');
    router.recordInboundSource('sess_2', {
      chatId: 'oc_g1', chatType: 'group', senderId: 'ou_1', senderName: 'Bob', messageId: 'om_9',
    });
    const ctx = router.contextForSession('sess_2');
    assert.ok(ctx.startsWith('<feishu_context mode="bot">\n'));
    assert.ok(ctx.endsWith('\n</feishu_context>'));
    assert.ok(ctx.includes('<session>\nchat: Group · 研发群 (oc_g1)\nsender: Bob (ou_1)\nmessage_id: om_9\n</session>'));
    assert.ok(ctx.includes('<delivery>'));
    assert.ok(ctx.includes('<priority_skills>\nBefore handling this request, use the skill tool to read the full instructions of each skill listed below.\nfeishu-im-reply, feishu-oncall\n</priority_skills>'));

    // Restart simulation: persisted binding still injects Feishu context without in-memory inbound meta
    const restarted = await new SessionRouter({ path: join(dir, 'bindings.json'), configStore, harness }).load();
    assert.equal(restarted.getBinding('oc_g1').busyMode, 'steer');
    const persistedCtx = restarted.contextForSession('sess_2');
    assert.ok(persistedCtx.startsWith('<feishu_context mode="bot">\n'));
    assert.ok(persistedCtx.includes('<session>\nchat: Group · 研发群 (oc_g1)\n</session>'));
    assert.ok(persistedCtx.includes('<priority_skills>\nBefore handling this request, use the skill tool to read the full instructions of each skill listed below.\nfeishu-im-reply, feishu-oncall\n</priority_skills>'));

    // When app.botName is configured, inject bot identity into <session> and <delivery>.
    await configStore.saveApp({ ...configStore.app, botName: '小金刚' });
    const namedCtx = restarted.contextForSession('sess_2');
    assert.ok(namedCtx.includes('<session>\nbot: 小金刚\nchat: Group · 研发群 (oc_g1)\n</session>'));
    assert.ok(namedCtx.includes('小金刚'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('interactions: synchronous Card 2.0 approval response, form questions, and Web UI race', async () => {
  const sentCards = [];
  const updatedCards = [];
  const ctrl = new InteractionController({
    sendCard: async (chatId, card) => { sentCards.push({ chatId, card }); return `om_card_${sentCards.length}`; },
    updateCard: async (messageId, card) => { updatedCards.push({ messageId, card }); },
    canApprove: ({ openId }) => openId === 'ou_admin',
  });

  try {
    // 1. Approval resolved synchronously via card.action.trigger
    const approvalPromise = ctrl.approve(
      { toolName: 'shell', reason: 'Run deploy script', input: { cmd: 'deploy.sh' } },
      () => new Promise(() => {}),
      { chatId: 'oc_1', chatType: 'group' },
    );
    await new Promise((r) => setTimeout(r, 10));
    const cardVal = sentCards[0].card.body.elements[1].columns[0].elements[0].value;

    // Unauthorized user gets warning toast without resolving
    const deniedToast = ctrl.handleCardTrigger({
      context: { open_chat_id: 'oc_1' },
      operator: { open_id: 'ou_guest' },
      action: { value: cardVal },
    });
    assert.equal(deniedToast.toast.type, 'warning');
    assert.equal(ctrl.pendingCount, 1);

    // Admin click synchronously returns toast + locked Card 2.0
    const syncResp = ctrl.handleCardTrigger({
      context: { open_chat_id: 'oc_1' },
      operator: { open_id: 'ou_admin', name: 'Admin' },
      action: { value: cardVal },
    });
    assert.equal(syncResp.toast.type, 'success');
    assert.equal(syncResp.card.type, 'raw');
    assert.equal(syncResp.card.data.header.template, 'green');
    assert.equal(await approvalPromise, 'allowed-once');

    // 2. Multi-question form with multi-select + free-text input
    const qPromise = ctrl.ask(
      {
        questions: [
          { id: 'env', question: '目标环境', multiSelect: true, options: [{ label: 'staging' }, { label: 'prod' }] },
          { id: 'note', question: '备注' },
        ],
      },
      () => new Promise(() => {}),
      { chatId: 'oc_1', chatType: 'p2p' },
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
    assert.deepEqual(await qPromise, {
      answers: [
        { id: 'env', selected: ['staging', 'prod'] },
        { id: 'note', text: '立刻发布' },
      ],
    });

    // 3. Web UI wins race -> async updateCard locks Feishu card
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
    assert.ok(JSON.stringify(updatedCards[0].card).includes('已在桌面端处理'));
  } finally {
    ctrl.dispose();
  }
});

test('bot-channel: end-to-end inbound -> CardKit stream -> fallback text -> commands', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-bot-'));
  const creds = createMemoryCredentials();
  const configStore = await new AppConfigStore({ path: join(dir, 'config.json'), credentials: creds }).load();
  await configStore.saveApp({ appId: 'cli_b1', brand: 'feishu' }, { appSecret: 'sec_b1' });

  const handlers = {};
  const sent = [];
  const streamed = [];
  const reactions = [];
  let failStreamOnce = false;

  const fakeChannel = {
    botIdentity: { openId: 'ou_bot', name: 'DSH助手' },
    dispatcher: { register: () => {} },
    on(event, fn) { handlers[event] = fn; return () => {}; },
    async connect() {},
    async disconnect() {},
    getConnectionStatus() { return { state: 'connected' }; },
    async send(to, input, opts) { sent.push({ to, input, opts }); return { messageId: `om_out_${sent.length}` }; },
    async stream(to, input, opts) {
      if (failStreamOnce) {
        failStreamOnce = false;
        throw new Error('cardkit unavailable');
      }
      let buf = '';
      await input.markdown({
        async append(chunk) { buf += chunk; },
      });
      streamed.push({ to, text: buf, opts });
      return { messageId: 'om_stream_1' };
    },
    async addReaction(msgId, emoji) { reactions.push(['add', msgId, emoji]); return `rid_${emoji}`; },
    async removeReaction(msgId, rid) { reactions.push(['rm', msgId, rid]); },
    async updateCard() {},
  };

  let promptHandler;
  const harness = {
    isSessionArchived: () => false,
    ensureWorkspace: async () => null,
    createSession: async () => 'sess_bot_1',
    renameSession: async () => null,
    selectModel: async () => null,
    setPermission: async () => null,
    cancel: async () => null,
    async prompt(sessionId, parts, opts) {
      await promptHandler?.(sessionId, parts, opts);
    },
  };

  const router = await new SessionRouter({ path: join(dir, 'bindings.json'), configStore, harness }).load();
  const interactions = new InteractionController({
    sendCard: async () => 'om_c',
    updateCard: async () => {},
  });
  const bot = new BotConnector({
    core: { configStore, paths: { inboxDir: join(dir, 'inbox') } },
    harness,
    router,
    interactions,
    channelFactory: () => fakeChannel,
  });

  try {
    await bot.start();
    assert.equal(bot.getStatus().state, 'connected');
    assert.equal(configStore.app.botOpenId, 'ou_bot');

    // 1. Real DSH streaming frames (`start` + `chunk.text-delta`) + inbound base64 image + Typing cleanup
    fakeChannel.downloadResource = async () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    let lastParts = null;
    promptHandler = async (sessionId, parts) => {
      lastParts = parts;
      setTimeout(() => {
        bot.dispatchAssistantStream({ session: { id: sessionId } }, { type: 'start', attemptId: 'att_1' });
        bot.dispatchAssistantStream({ session: { id: sessionId } }, { type: 'chunk', attemptId: 'att_1', chunk: { type: 'text-delta', text: '你好，' } });
        bot.dispatchAssistantStream({ session: { id: sessionId } }, { type: 'chunk', attemptId: 'att_1', chunk: { type: 'text-delta', text: '看图 ![local](/etc/passwd)' } });
        bot.dispatchSessionEvent({ id: sessionId }, { type: 'turn/end', data: { reason: 'end_turn' } });
      }, 5);
    };
    await handlers.message({
      messageId: 'om_in_1',
      chatId: 'oc_chat_1',
      chatType: 'p2p',
      senderId: 'ou_u1',
      senderName: '张三',
      content: 'hi',
      resources: [{ type: 'image', fileKey: 'img_in_1' }],
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(streamed.length, 1);
    assert.equal(streamed[0].text, '你好，看图 [图片: local]');
    assert.equal(lastParts.some((p) => p.type === 'image' && p.mediaType === 'image/png' && typeof p.data === 'string'), true);
    assert.deepEqual(reactions, [['add', 'om_in_1', 'Typing'], ['rm', 'om_in_1', 'rid_Typing']]);

    // 2. Non-streaming reply delivered via DSH `assistant/message` + `turn/end`
    promptHandler = async (sessionId) => {
      setTimeout(() => {
        bot.dispatchSessionEvent({ id: sessionId }, {
          type: 'assistant/message',
          data: { message: { content: [{ type: 'text', text: '非流式最终回复' }] } },
        });
        bot.dispatchSessionEvent({ id: sessionId }, { type: 'turn/end', data: { reason: 'end_turn' } });
      }, 5);
    };
    await handlers.message({
      messageId: 'om_in_nonstream',
      chatId: 'oc_chat_1',
      chatType: 'p2p',
      senderId: 'ou_u1',
      content: 'non-stream',
      resources: [],
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(streamed.at(-1).text, '非流式最终回复');

    // 3. CardKit failure falls back cleanly to plain text send
    failStreamOnce = true;
    promptHandler = async (sessionId) => {
      setTimeout(() => {
        bot.dispatchAssistantStream({ session: { id: sessionId } }, { type: 'chunk', chunk: { type: 'text-delta', text: '纯文本兜底内容' } });
        bot.dispatchSessionEvent({ id: sessionId }, { type: 'turn/end', data: { reason: 'end_turn' } });
      }, 5);
    };
    await handlers.message({
      messageId: 'om_in_2',
      chatId: 'oc_chat_1',
      chatType: 'p2p',
      senderId: 'ou_u1',
      content: 'fallback',
      resources: [],
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(sent.some((s) => s.input.text === '纯文本兜底内容'));

    // 4. Slash commands /status and /new
    await handlers.message({ messageId: 'om_cmd_1', chatId: 'oc_chat_1', chatType: 'p2p', senderId: 'ou_u1', content: '/status', resources: [] });
    assert.ok(sent.at(-1).input.text.includes('sess_bot_1'));

    const resetAt = Date.now() - 1000;
    const chat = { chatId: 'oc_chat_1', chatType: 'p2p', senderId: 'ou_u1', resources: [] };
    await handlers.message({ ...chat, messageId: 'om_cmd_2', content: '/new', createTime: resetAt });
    assert.equal(router.getBinding('oc_chat_1').sessionId, null);

    const reactionCount = reactions.length;
    await handlers.message({ ...chat, messageId: 'om_delayed', content: '/menu', createTime: resetAt - 1 });
    assert.equal(router.getBinding('oc_chat_1').sessionId, null);
    assert.equal(reactions.length, reactionCount);

    await handlers.message({ ...chat, messageId: 'om_fresh', content: 'new question', createTime: resetAt + 1 });
    assert.equal(router.getBinding('oc_chat_1').sessionId, 'sess_bot_1');
  } finally {
    await bot.stop();
    interactions.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

test('bot-channel: supports /stop & steer during active turn, enforces Open ID allowlist & respondToBotMessages, routes avatar approvals to owner, and negative-caches title misses', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-bot2-'));
  const creds = createMemoryCredentials();
  const configStore = await new AppConfigStore({ path: join(dir, 'config.json'), credentials: creds }).load();
  await configStore.saveApp({
    appId: 'cli_b2',
    brand: 'feishu',
    busyMode: 'queue',
    respondToBotMessages: false,
    access: { group: 'allowlist', allowOpenIds: ['ou_vip'], managers: ['ou_admin', 'ou_owner'] },
  }, { appSecret: 'sec_b2' });

  let channelOpts = null;
  const handlers = {};
  const sent = [];
  const streamed = [];
  const clientCalls = [];

  const fakeChannel = {
    botIdentity: { openId: 'ou_bot', name: 'DSH助手' },
    dispatcher: { register: () => {} },
    on(event, fn) { handlers[event] = fn; return () => {}; },
    async connect() {},
    async disconnect() {},
    getConnectionStatus() { return { state: 'connected' }; },
    async send(to, input, opts) { sent.push({ to, input, opts }); return { messageId: `om_out_${sent.length}` }; },
    async stream(to, input, opts) {
      let buf = '';
      await input.markdown({ async append(chunk) { buf += chunk; } });
      streamed.push({ to, text: buf, opts });
      return { messageId: `om_s_${streamed.length}` };
    },
    async addReaction() { return 'rid_1'; },
    async removeReaction() {},
    async updateCard() {},
  };

  const promptCalls = [];
  let cancelCount = 0;
  const harness = {
    isSessionArchived: () => false,
    ensureWorkspace: async () => null,
    createSession: async () => 'sess_steer_1',
    renameSession: async () => null,
    selectModel: async () => null,
    setPermission: async () => null,
    cancel: async () => { cancelCount += 1; },
    async prompt(sessionId, parts, opts) {
      promptCalls.push({ sessionId, parts, opts });
    },
  };

  const router = await new SessionRouter({ path: join(dir, 'bindings.json'), configStore, harness }).load();
  const avatarStore = await new AvatarStore({
    configPath: join(dir, 'avatar-config.json'),
    statePath: join(dir, 'avatar-state.json'),
  }).load();
  await avatarStore.updateState(() => ({
    version: 1,
    ownerOpenId: 'ou_owner',
    chats: {
      oc_colleague: { chatId: 'oc_colleague', chatType: 'p2p', title: '李四', sessionId: 'sess_avatar_1' },
    },
  }));

  let bot = null;
  const interactions = new InteractionController({
    sendCard: (target, card) => bot.sendCard(target, card),
    updateCard: (mid, card) => bot.updateCard(mid, card),
    canApprove: (info) => bot.canManage(info),
  });
  bot = new BotConnector({
    core: {
      configStore,
      paths: { inboxDir: join(dir, 'inbox') },
      userAuth: { status: () => ({ authorized: true, user: { openId: 'ou_owner' } }) },
      client: {
        request: async (req) => {
          clientCalls.push(req);
          if (req.method === 'POST' && req.path === '/open-apis/im/v1/messages') {
            return { data: { message_id: 'om_owner_card', chat_id: 'oc_owner_dm' } };
          }
          if (req.path === '/open-apis/im/v1/chats' && req.identity === 'bot') {
            return { data: { items: [{ chat_id: 'oc_bot_grp', name: '机器人所在群', chat_mode: 'group' }] } };
          }
          return { data: {} };
        },
      },
    },
    harness,
    router,
    interactions,
    avatarStore,
    channelFactory: (opts) => { channelOpts = opts; return fakeChannel; },
  });

  try {
    await bot.start();
    // SDK chatQueue disabled & groupAllowlist NOT polluted with Open IDs
    assert.equal(channelOpts.safety.chatQueue.enabled, false);
    assert.equal(channelOpts.includeRawEvent, true);
    assert.equal(channelOpts.policy.groupAllowlist, undefined);

    // 1. Group allowlist filters by sender Open ID (`ou_vip` allowed, `ou_stranger` blocked)
    await handlers.message({
      messageId: 'om_block_1', chatId: 'oc_g1', chatType: 'group',
      senderId: 'ou_stranger', content: 'blocked', resources: [],
    });
    assert.equal(promptCalls.length, 0);

    // 2. Bot messages ignored when respondToBotMessages=false
    await handlers.message({
      messageId: 'om_bot_msg', chatId: 'oc_g1', chatType: 'group',
      senderId: 'ou_vip', raw: { sender: { sender_type: 'app' } }, content: 'from bot', resources: [],
    });
    assert.equal(promptCalls.length, 0);

    // 3. Active turn can be steered AND stopped immediately without deadlocking
    const turn1Done = handlers.message({
      messageId: 'om_m1', chatId: 'oc_g1', chatType: 'group',
      senderId: 'ou_vip', content: 'start long task', resources: [],
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(promptCalls.length, 1);
    assert.equal(promptCalls[0].opts.mode, 'queue');

    bot.dispatchAssistantStream({ session: { id: 'sess_steer_1' } }, { type: 'start', attemptId: 'a1' });
    bot.dispatchAssistantStream({ session: { id: 'sess_steer_1' } }, { type: 'chunk', chunk: { type: 'text-delta', text: '第一步' } });

    // Steer arrives while Turn 1 is still streaming -> prompt(mode='steer') called without killing stream
    await router.setChatWorker('oc_g1', null, { busyMode: 'steer' });
    await handlers.message({
      messageId: 'om_m2', chatId: 'oc_g1', chatType: 'group',
      senderId: 'ou_vip', content: '改下方向', resources: [],
    });
    assert.equal(promptCalls.length, 2);
    assert.equal(promptCalls[1].opts.mode, 'steer');

    bot.dispatchAssistantStream({ session: { id: 'sess_steer_1' } }, { type: 'start', attemptId: 'a2' });
    bot.dispatchAssistantStream({ session: { id: 'sess_steer_1' } }, { type: 'chunk', chunk: { type: 'text-delta', text: '第二步' } });

    // /stop arrives immediately while Turn 1 is still running
    await handlers.message({
      messageId: 'om_stop', chatId: 'oc_g1', chatType: 'group',
      senderId: 'ou_vip', content: '/stop', resources: [],
    });
    await turn1Done;
    assert.equal(cancelCount, 1);
    assert.equal(streamed.at(-1).text, '第一步\n\n第二步');

    // 4. Avatar Worker approval routes to Owner via Bot DM (open_id) with source label
    const approvalPromise = bot.handleApproval(
      { agent: { session: { id: 'sess_avatar_1' } }, toolName: 'shell', reason: 'run script' },
      () => new Promise(() => {}),
    );
    await new Promise((r) => setTimeout(r, 15));
    const cardPost = clientCalls.find((c) => c.method === 'POST' && c.params?.receive_id_type === 'open_id');
    assert.ok(cardPost);
    assert.equal(cardPost.data.receive_id, 'ou_owner');
    const parsedCard = JSON.parse(cardPost.data.content);
    assert.ok(parsedCard.body.elements[0].content.includes('飞书分身 · 李四'));
    const approveBtnVal = parsedCard.body.elements[1].columns[0].elements[0].value;
    const triggerRes = interactions.handleCardTrigger({
      context: { open_chat_id: 'oc_owner_dm' },
      operator: { open_id: 'ou_owner', name: 'Owner' },
      action: { value: approveBtnVal },
    });
    assert.equal(triggerRes.toast.type, 'success');
    assert.equal(await approvalPromise, 'allowed-once');

    const botApproval = bot.handleApproval(
      { agent: { session: { id: 'sess_steer_1' } }, toolName: 'shell', reason: 'run script' },
      () => new Promise(() => {}),
    );
    await new Promise((r) => setTimeout(r, 15));
    const adminPost = clientCalls.filter((c) => c.method === 'POST' && c.params?.receive_id_type === 'open_id').at(-1);
    assert.equal(adminPost.data.receive_id, 'ou_admin');
    const adminCard = JSON.parse(adminPost.data.content);
    assert.ok(adminCard.body.elements[0].content.includes('飞书 Bot 群聊'));
    const adminAction = { value: adminCard.body.elements[1].columns[0].elements[0].value };
    assert.equal(interactions.handleCardTrigger({ operator: { open_id: 'ou_owner' }, action: adminAction }).toast.type, 'warning');
    assert.equal(interactions.handleCardTrigger({ operator: { open_id: 'ou_admin' }, action: adminAction }).toast.type, 'success');
    assert.equal(await botApproval, 'allowed-once');

    // 4b. Avatar owner can still approve their own Avatar even if access.managers excludes ou_owner;
    //     and a second manager's own P2P DM approval stays in-place instead of hijacking to managers[0].
    await configStore.saveApp({ access: { group: 'allowlist', allowOpenIds: ['ou_vip'], managers: ['ou_admin', 'ou_admin_2'] } });
    const ownerOnlyApproval = bot.handleApproval(
      { agent: { session: { id: 'sess_avatar_1' } }, toolName: 'shell', reason: 'avatar task' },
      () => new Promise(() => {}),
    );
    await new Promise((r) => setTimeout(r, 15));
    const ownerPost = clientCalls.filter((c) => c.method === 'POST' && c.params?.receive_id_type === 'open_id').at(-1);
    assert.equal(ownerPost.data.receive_id, 'ou_owner');
    const ownerCardVal = JSON.parse(ownerPost.data.content).body.elements[1].columns[0].elements[0].value;
    assert.equal(
      interactions.handleCardTrigger({
        context: { open_chat_id: 'oc_owner_dm' },
        operator: { open_id: 'ou_owner', name: 'Owner' },
        action: { value: ownerCardVal },
      }).toast.type,
      'success',
    );
    assert.equal(await ownerOnlyApproval, 'allowed-once');

    const sentCards = [];
    const origSend = fakeChannel.send;
    fakeChannel.send = async (chatId, input, opts) => {
      if (input?.card) sentCards.push({ chatId, card: input.card });
      return origSend(chatId, input, opts);
    };
    await router.bind('oc_dm_admin2', 'sess_admin2_dm', { chatType: 'p2p', title: '管理员2' });
    router.recordInboundSource('sess_admin2_dm', { chatId: 'oc_dm_admin2', chatType: 'p2p', senderId: 'ou_admin_2' });
    const admin2Approval = bot.handleApproval(
      { agent: { session: { id: 'sess_admin2_dm' } }, toolName: 'shell', reason: 'dm task' },
      () => new Promise(() => {}),
    );
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(sentCards.length, 1);
    assert.equal(sentCards[0].chatId, 'oc_dm_admin2');
    const admin2Action = { value: sentCards[0].card.body.elements[1].columns[0].elements[0].value };
    assert.equal(
      interactions.handleCardTrigger({
        context: { open_chat_id: 'oc_dm_admin2' },
        operator: { open_id: 'ou_admin_2', name: 'Admin2' },
        action: admin2Action,
      }).toast.type,
      'success',
    );
    assert.equal(await admin2Approval, 'allowed-once');
    fakeChannel.send = origSend;

    // 5. discoverBindTargets only returns Bot-reachable chats (never human-to-human user_p2p)
    const targets = await bot.discoverBindTargets();
    assert.ok(targets.some((t) => t.chatId === 'oc_bot_grp'));
    assert.equal(clientCalls.some((c) => c.path === '/open-apis/im/v1/chats' && c.identity === 'user'), false);

    // 6. Negative cache prevents repeated OpenAPI storms for unresolvable chat titles
    clientCalls.length = 0;
    assert.equal(await bot.resolveChatTitle({ chatId: 'oc_unknown', chatType: 'group' }), '');
    const firstTryCalls = clientCalls.length;
    assert.ok(firstTryCalls >= 1);
    assert.equal(await bot.resolveChatTitle({ chatId: 'oc_unknown', chatType: 'group' }), '');
    assert.equal(clientCalls.length, firstTryCalls);

    // 7. HarnessAdapter.selectModel accepts reasoningEffort-only selection
    const invoked = [];
    const realHarness = new HarnessAdapter({
      typertGateway: { invoke: async (req) => { invoked.push(req); return { ok: true }; } },
    });
    await realHarness.selectModel('sess_1', { reasoningEffort: 'high' });
    assert.deepEqual(invoked[0].args.request, { sessionId: 'sess_1', reasoningEffort: 'high' });
  } finally {
    await bot.stop();
    interactions.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

test('bot-channel: quoted reply auto-fetches original CardKit 2.0 raw_card_content and includes it in prompt', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-quote-'));
  const creds = {
    async set() {},
    async resolve() { return { value: 'sec_q' }; },
    async unset() {},
  };
  const configStore = await new AppConfigStore({ path: join(dir, 'config.json'), credentials: creds }).load();
  await configStore.saveApp({ appId: 'cli_q', botOpenId: 'ou_bot_q' }, { appSecret: 'sec_q' });

  const innerCard = {
    schema: '2.0',
    header: { property: { title: { property: { content: '流式卡片演示 · 04 / 任务拆解与交付清单' } } } },
    body: {
      tag: 'body',
      property: {
        elements: [{
          id: 'stream_md',
          tag: 'markdown',
          property: {
            elements: [{ id: 'stream_md_0', tag: 'plain_text', property: { content: '1. 架构评审\n2. 灰测上线' } }],
          },
        }, {
          id: 'card_img',
          tag: 'img',
          img_key: 'img_card_1',
        }],
      },
    },
    config: { streamingMode: false },
  };
  const fetchedQuotes = [];
  const core = {
    paths: { inboxDir: join(dir, 'inbox'), bindings: join(dir, 'bindings.json') },
    configStore,
    client: {
      call: async (op) => op({
        im: {
          v1: {
            messageResource: {
              get: async (p) => {
                fetchedQuotes.push({ kind: 'resource', ...p });
                return Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
              },
            },
          },
        },
      }),
      request: async (req) => {
        fetchedQuotes.push(req);
        if (req.method === 'GET' && req.path === '/open-apis/im/v1/messages/om_card_04') {
          return {
            data: {
              items: [{
                message_id: 'om_card_04',
                msg_type: 'interactive',
                // Real Feishu GET /im/v1/messages/:id omits sender_name; resolveSenderName must resolve bot name
                sender: { id: 'ou_bot_q', sender_type: 'app' },
                body: { content: JSON.stringify({ json_card: JSON.stringify(innerCard) }) },
              }],
            },
          };
        }
        return { data: {} };
      },
    },
  };

  const prompts = [];
  const activeContexts = [];
  let bot;
  let router;
  const harness = {
    isSessionArchived: () => false,
    ensureWorkspace: async () => null,
    createSession: async () => 'sess_quote_1',
    renameSession: async () => null,
    selectModel: async () => null,
    setPermission: async () => null,
    cancel: async () => null,
    async prompt(sessionId, parts) {
      prompts.push({ sessionId, parts });
      activeContexts.push(router.contextForSession(sessionId));
      queueMicrotask(() => {
        bot.dispatchAssistantStream({ session: { id: sessionId } }, { type: 'chunk', chunk: { type: 'text-delta', text: '这是第 04 号任务拆解演示卡片。' } });
        bot.dispatchSessionEvent({ id: sessionId }, { type: 'turn/end' });
      });
    },
  };

  router = await new SessionRouter({ path: core.paths.bindings, configStore, harness }).load();
  const interactions = new InteractionController({
    sendCard: async () => ({ messageId: 'om_i' }),
    updateCard: async () => {},
    canApprove: () => true,
  });

  let onMsg = null;
  const fakeChannel = {
    botIdentity: { openId: 'ou_bot_q', name: '小金刚' },
    connect: async () => {},
    disconnect: async () => {},
    getStatus: () => ({ state: 'connected' }),
    on(event, fn) { if (event === 'message') onMsg = fn; },
    addReaction: async () => 'r_1',
    removeReaction: async () => {},
    send: async () => ({ messageId: 'om_s' }),
    stream: async (_chatId, { markdown }) => {
      await markdown({ append: async () => {} });
    },
  };

  bot = new BotConnector({ core, harness, router, interactions, channelFactory: () => fakeChannel });
  try {
    await bot.start();
    await onMsg({
      chatId: 'oc_dm_q',
      chatType: 'p2p',
      senderId: 'ou_user_1',
      senderName: '陈志文',
      messageId: 'om_ask_what',
      replyToMessageId: 'om_card_04',
      content: '这是什么',
      resources: [],
    });

    assert.equal(prompts.length, 1);
    // Option A: user prompt bubble stays 100% clean (no [引用消息] text and no quoted images mixed into parts).
    // Quoted images remain accessible on demand via message_id + image_key in <quoted_message>.
    assert.equal(prompts[0].parts.length, 1);
    assert.equal(prompts[0].parts[0].text, '这是什么');
    assert.equal(fetchedQuotes.some((r) => r.kind === 'resource'), false);
    assert.ok(fetchedQuotes.some((r) => r.path === '/open-apis/im/v1/messages/om_card_04' && r.params?.card_msg_content_type === 'raw_card_content'));

    // Quoted CardKit 2.0 content is injected cleanly into <quoted_message> with resolved sender name & image_key
    const ctxText = activeContexts[0];
    assert.ok(ctxText.includes('<quoted_message from="小金刚" message_id="om_card_04">'));
    assert.ok(ctxText.includes('流式卡片演示 · 04 / 任务拆解与交付清单'));
    assert.ok(ctxText.includes('1. 架构评审'));
    assert.ok(ctxText.includes('[图片 image_key=img_card_1]'));
    assert.ok(ctxText.includes('</quoted_message>'));
    assert.equal(ctxText.includes('reply_to:'), false);
    assert.ok(ctxText.includes('chat: P2P · 陈志文 (oc_dm_q)\nsender: ou_user_1\n'));

    // Once the turn settles, stale quoted context is cleared so later Web UI turns don't inherit it
    assert.equal(router.contextForSession('sess_quote_1').includes('<quoted_message'), false);
  } finally {
    await bot.stop();
    interactions.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

test('BotConnector auto-recovers deleted DSH sessions and wakes Avatar on group activity', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-bot-recover-'));
  const creds = { async set() {}, async resolve() { return { value: 'sec' }; }, async unset() {} };
  const configStore = await new AppConfigStore({ path: join(dir, 'config.json'), credentials: creds }).load();
  await configStore.saveApp({ appId: 'cli_a', botOpenId: 'ou_bot', botName: '助手' }, { appSecret: 'sec' });

  const core = {
    paths: { home: dir },
    configStore,
    userAuth: { status: () => ({ authorized: false }) },
    client: { request: async () => ({ data: {} }) },
  };

  let createdIdx = 0;
  const prompted = [];
  const wokenGroups = [];
  let bot;
  const harness = {
    available: true,
    isSessionArchived: () => false,
    ensureWorkspace: async () => null,
    createSession: async () => `sess_rec_${++createdIdx}`,
    renameSession: async () => null,
    selectModel: async () => null,
    setPermission: async () => null,
    async prompt(sessionId, parts) {
      if (sessionId === 'sess_deleted_by_user') {
        throw Object.assign(new Error('Session not found'), { code: 'session/not-found' });
      }
      prompted.push({ sessionId, parts });
      queueMicrotask(() => {
        bot.dispatchSessionEvent({ id: sessionId }, { type: 'turn/end' });
      });
    },
  };

  const router = await new SessionRouter({ path: join(dir, 'bindings.json'), configStore, harness }).load();
  await router.bind('oc_grp_wake', 'sess_deleted_by_user', { chatType: 'group', title: '研发群' });
  const interactions = new InteractionController({ sendCard: async () => 'om_c', updateCard: async () => {} });

  let onMsg = null;
  const fakeChannel = {
    botIdentity: { openId: 'ou_bot', name: '助手' },
    getConnectionStatus: () => ({ state: 'connected' }),
    connect: async () => {},
    disconnect: async () => {},
    on: (ev, fn) => { if (ev === 'message') onMsg = fn; },
    addReaction: async () => null,
    removeReaction: async () => {},
    send: async () => ({ messageId: 'om_s' }),
    stream: async (_chatId, { markdown }) => { await markdown({ append: async () => {} }); },
  };

  bot = new BotConnector({
    core,
    harness,
    router,
    interactions,
    onGroupActivity: (chatId) => wokenGroups.push(chatId),
    channelFactory: () => fakeChannel,
  });

  try {
    await bot.start();
    await onMsg({
      chatId: 'oc_grp_wake',
      chatType: 'group',
      senderId: 'ou_user_1',
      senderName: '同事',
      messageId: 'om_g_1',
      content: '你好',
      resources: [],
    });

    assert.deepEqual(wokenGroups, ['oc_grp_wake']);
    assert.equal(prompted.length, 1);
    assert.equal(prompted[0].sessionId, 'sess_rec_1');
    assert.equal(router.getBinding('oc_grp_wake').sessionId, 'sess_rec_1');
  } finally {
    await bot.stop();
    interactions.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

test('HarnessAdapter.setPermission uses silent permissionPresets.set during session init and /permission mid-session', async () => {
  const silentCalls = [];
  const invoked = [];
  const fakeSession = { id: 'sess_init_1' };
  const ctx = {
    typertGateway: {
      invoke: async (req) => {
        invoked.push(req);
        if (req.namespace === 'session' && req.method === 'create') {
          return { sessionId: 'sess_init_1' };
        }
        return { kind: 'success' };
      },
    },
    get(name) {
      if (name === 'permissionPresets') {
        return { set: (session, preset) => { silentCalls.push({ session, preset }); } };
      }
      if (name === 'agents') {
        return { get: (id) => (id === 'sess_init_1' ? { session: fakeSession } : undefined) };
      }
      return undefined;
    },
  };

  const harness = new HarnessAdapter(ctx);
  const sid = await provisionWorkerSession({
    harness,
    worker: { permissionPreset: 'danger-full-access', agentPreset: 'xxl-server' },
  });
  assert.equal(sid, 'sess_init_1');
  assert.deepEqual(silentCalls, [{ session: fakeSession, preset: 'danger-full-access' }]);
  assert.equal(invoked.some((r) => r.namespace === 'commands'), false);

  // Mid-session live change still invokes `/permission` so an active conversation sees the switch notice.
  await harness.setPermission('sess_init_1', 'workspace-write');
  assert.equal(invoked.some((r) => r.namespace === 'commands' && r.args?.line === '/permission workspace-write'), true);
});
