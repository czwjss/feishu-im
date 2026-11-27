import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { AppConfigStore } from '../src/core/store.js';
import {
  BotConnector,
  InteractionController,
  SessionRouter,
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
    boundSkills: { default: ['feishu-im-reply', 'feishu-avatar'], chats: { oc_g1: ['feishu-oncall'] } },
  }, { appSecret: 'sec_r1' });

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
    assert.ok(ctx.includes('## Feishu Session Context (Bot)'));
    assert.ok(ctx.includes('- Channel: Group · 研发群 (`oc_g1`)'));
    assert.ok(ctx.includes('- Sender: Bob (`ou_1`)'));
    assert.ok(ctx.includes('`feishu-im-reply`, `feishu-oncall`'));
    assert.equal(ctx.includes('feishu-avatar'), false);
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

    await handlers.message({ messageId: 'om_cmd_2', chatId: 'oc_chat_1', chatType: 'p2p', senderId: 'ou_u1', content: '/new', resources: [] });
    assert.equal(router.getBinding('oc_chat_1').sessionId, null);
  } finally {
    await bot.stop();
    interactions.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});
