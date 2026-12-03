import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { AppConfigStore } from '../src/core/store.js';
import { FeishuError } from '../src/core/errors.js';
import {
  AvatarDispatcher,
  AVATAR_DEFAULT_OWNER_COOLDOWN_MS,
  AvatarStore,
  UserAvatarPoller,
} from '../src/connectors/index.js';
import { createFeishuTools } from '../src/tools/index.js';
import { createConsoleRpcHandler, RPC_METHODS } from '../src/console/rpc.js';
import { FeishuSkillManager } from '../src/skills/provider.js';

async function setupAvatarEnv({
  ownerOpenId = 'ou_owner',
  requestImpl,
  callImpl,
  nowFn = () => Date.now(),
} = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-avatar-'));
  let currentOwner = ownerOpenId;
  const creds = {
    async set() {},
    async resolve() { return { value: 'sec_1' }; },
    async unset() {},
  };
  const configStore = await new AppConfigStore({ path: join(dir, 'config.json'), credentials: creds }).load();
  await configStore.saveApp({
    appId: 'cli_a1',
    boundSkills: { default: ['feishu-im-reply'], chats: { oc_g1: ['feishu-docs'] } },
  }, { appSecret: 'sec_1' });

  const core = {
    paths: { home: dir, customSkillsDir: join(dir, 'skills') },
    configStore,
    userAuth: {
      status: () => (currentOwner
        ? { authorized: true, user: { openId: currentOwner, name: '张明' } }
        : { authorized: false, user: null }),
    },
    client: {
      request: async (req) => (requestImpl ? requestImpl(req) : { data: {} }),
      call: async (op, opts) => (callImpl ? callImpl(op, opts) : op({
        im: {
          v1: {
            messageResource: {
              get: async () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]),
            },
          },
        },
      }, opts)),
    },
    setOwner(id) { currentOwner = id; },
  };

  const prompts = [];
  let sessIdx = 0;
  const harness = {
    available: true,
    isSessionArchived: () => false,
    ensureWorkspace: async () => null,
    createSession: async () => `avatar_sess_${++sessIdx}`,
    renameSession: async () => null,
    selectModel: async () => null,
    setPermission: async () => null,
    validateImage: async () => undefined,
    listSessions: async () => [],
    workspaceBaseline: async () => ({ items: [] }),
    modelCatalog: async () => ({ groups: [] }),
    invoke: async () => null,
    async prompt(sessionId, parts, opts) {
      prompts.push({ sessionId, parts, opts });
    },
  };

  const store = await new AvatarStore({
    configPath: join(dir, 'avatar-config.json'),
    statePath: join(dir, 'avatar-state.json'),
  }).load();

  const dispatcher = new AvatarDispatcher({ core, store, harness, now: nowFn });
  const poller = new UserAvatarPoller({ core, store, dispatcher, now: nowFn });

  return {
    dir,
    core,
    store,
    harness,
    dispatcher,
    poller,
    prompts,
    async cleanup() {
      poller.dispose();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

test('avatar: active P2P polling skips muted chats, batches messages + images, and injects scoped context', async () => {
  let clock = 1_700_000_000_000;
  const seenRequests = [];
  const env = await setupAvatarEnv({
    nowFn: () => clock,
    requestImpl: async (req) => {
      seenRequests.push(req);
      if (req.path === '/open-apis/im/v1/chats' && req.params?.types === 'p2p') {
        assert.equal(req.params.sort_type, 'ByActiveTimeDesc');
        return {
          data: {
            items: [
              { chat_id: 'oc_p2p_active', name: '李四' },
              { chat_id: 'oc_p2p_muted', name: '免打扰联系人' },
            ],
          },
        };
      }
      if (req.path === '/open-apis/im/v1/chat_user_setting/batch_get_mute_status') {
        return {
          data: {
            items: [
              { chat_id: 'oc_p2p_active', is_muted: false },
              { chat_id: 'oc_p2p_muted', is_muted: true },
            ],
          },
        };
      }
      if (req.path === '/open-apis/im/v1/messages' && req.params?.container_id === 'oc_p2p_active') {
        assert.equal(req.params.with_sender_name, true);
        assert.equal(req.params.card_msg_content_type, 'raw_card_content');
        return {
          data: {
            items: [
              {
                message_id: 'om_old',
                create_time: String(clock - 60_000),
                msg_type: 'text',
                sender: { id: 'ou_li', sender_type: 'user', sender_name: '李四' },
                body: { content: JSON.stringify({ text: '开启前的旧消息应忽略' }) },
              },
              {
                message_id: 'om_new_1',
                create_time: String(clock + 1_000),
                msg_type: 'text',
                sender: { id: 'ou_li', sender_type: 'user', sender_name: '李四' },
                body: { content: JSON.stringify({ text: '在吗，发版时间定了吗？' }) },
              },
              {
                message_id: 'om_new_2',
                create_time: String(clock + 2_000),
                msg_type: 'image',
                sender: { id: 'ou_li', sender_type: 'user', sender_name: '李四' },
                body: { content: JSON.stringify({ image_key: 'img_shot_1' }) },
              },
            ],
          },
        };
      }
      return { data: { items: [] } };
    },
  });

  try {
    await env.poller.updateConfig({ enabled: true, directEnabled: true, excludeMuted: true, debounceMs: 5000 });
    clock += 5_000;

    const r1 = await env.poller.pollOnce();
    assert.equal(r1.polledChats, 1); // muted chat skipped!
    assert.equal(r1.queuedMessages, 2); // old message ignored, 2 new queued

    // Flush immediately and inspect prompt + scoped context
    const flushRes = await env.poller.flush('oc_p2p_active');
    assert.equal(flushRes.dispatched, 2);
    assert.equal(env.prompts.length, 1);
    assert.equal(env.prompts[0].sessionId, 'avatar_sess_1');
    assert.match(env.prompts[0].opts.requestId, /^feishu-avatar-[0-9a-f]{16}$/);
    const promptText = env.prompts[0].parts[0].text;
    assert.ok(promptText.includes('发版时间定了吗'));
    assert.equal(promptText.includes('[飞书分身新消息批次]'), false);
    assert.equal(promptText.includes('feishu_im('), false);
    // Attached direct image should NOT emit redundant "[图片]" or "[图片已附带为第 1 张图]" noise
    assert.equal(promptText.includes('[图片已附带'), false);
    assert.equal(promptText.includes('[图片]'), false);
    assert.equal(env.prompts[0].parts[1].type, 'image');
    assert.equal(env.prompts[0].parts[1].mediaType, 'image/png');

    // Context injected ONLY for Avatar Worker session
    assert.equal(env.dispatcher.contextForSession('unrelated_session'), '');
    const ctxText = env.dispatcher.contextForSession('avatar_sess_1');
    assert.ok(ctxText.startsWith('<feishu_context mode="avatar">\n'));
    assert.ok(ctxText.endsWith('\n</feishu_context>'));
    assert.ok(ctxText.includes('<session>\nchat: P2P · 李四 (oc_p2p_active)\nowner: ou_owner\n</session>'));
    assert.ok(!ctxText.includes('feishu-avatar'));
    assert.ok(ctxText.includes('<priority_skills>\nBefore handling this request, use the skill tool to read the full instructions of each skill listed below.\nfeishu-im-reply\n</priority_skills>'));
    assert.deepEqual(env.core.configStore.app.boundSkills.avatarDefault, ['feishu-im-reply']);
    await env.core.configStore.updateBoundSkills((prev) => ({ ...prev, avatarDefault: ['feishu-workspace-ops'] }));
    const updatedContext = env.dispatcher.contextForSession('avatar_sess_1');
    assert.ok(updatedContext.includes('<priority_skills>\nBefore handling this request, use the skill tool to read the full instructions of each skill listed below.\nfeishu-workspace-ops\n</priority_skills>'));
    assert.ok(!updatedContext.includes('feishu-im-reply'));
  } finally {
    await env.cleanup();
  }
});

test('avatar: self-reply takeover clears pending batch so avatar never double-replies', async () => {
  let clock = 1_700_000_000_000;
  let pollStep = 0;
  const env = await setupAvatarEnv({
    nowFn: () => clock,
    requestImpl: async (req) => {
      if (req.path === '/open-apis/im/v1/messages') {
        if (pollStep === 1) {
          return {
            data: {
              items: [{
                message_id: 'om_q1',
                create_time: String(clock + 1_000),
                msg_type: 'text',
                sender: { id: 'ou_colleague', sender_type: 'user', sender_name: '同事' },
                mentions: [{ key: '@_user_1', name: '张明', id: { open_id: 'ou_owner' } }],
                body: { content: JSON.stringify({ text: '@_user_1 帮看下 PR' }) },
              }],
            },
          };
        }
        if (pollStep === 2) {
          return {
            data: {
              items: [{
                message_id: 'om_self_reply',
                create_time: String(clock + 5_000),
                msg_type: 'text',
                sender: { id: 'ou_owner', sender_type: 'user', sender_name: '张明' },
                body: { content: JSON.stringify({ text: '我这就看' }) },
              }],
            },
          };
        }
      }
      return { data: { items: [] } };
    },
  });

  try {
    await env.poller.addGroup({ chatId: 'oc_g1', title: '研发群', mode: 'mention' });
    await env.poller.updateConfig({ enabled: true, excludeMuted: false, debounceMs: 60_000 });

    // Poll 1: colleague @mentions owner -> queued
    pollStep = 1;
    const r1 = await env.poller.pollOnce();
    assert.equal(r1.queuedMessages, 1);
    assert.equal(env.store.state.chats.oc_g1.pending.length, 1);

    // Poll 2: owner manually replies in Feishu -> pending batch auto-cleared!
    pollStep = 2;
    await env.poller.pollOnce();
    assert.equal(env.store.state.chats.oc_g1.pending.length, 0);
    assert.equal(env.dispatcher.status('oc_g1').scheduledAt, null);
    assert.equal(env.prompts.length, 0);
  } finally {
    await env.cleanup();
  }
});

test('avatar: handles 429 rate-limit backoff, account switch reset, and console RPC avatar.manage', async () => {
  let clock = 1_700_000_000_000;
  let throwRateLimit = true;
  const env = await setupAvatarEnv({
    nowFn: () => clock,
    requestImpl: async (req) => {
      if (req.path === '/open-apis/im/v2/chats/search') {
        return { data: { items: [{ meta_data: { chat_id: 'oc_found', name: '项目群' } }] } };
      }
      if (req.path === '/open-apis/im/v1/messages' && throwRateLimit) {
        // Real FeishuError classification from src/core/errors.js uses subtype: 'throttled'
        throw new FeishuError({ type: 'rate_limit', subtype: 'throttled', message: '429', retryAfterSeconds: 45 });
      }
      return { data: { items: [] } };
    },
  });

  try {
    const skills = new FeishuSkillManager({ customDir: env.core.paths.customSkillsDir });
    const rpc = createConsoleRpcHandler({
      core: env.core,
      skills,
      connectors: {
        bot: { getStatus: () => ({ state: 'connected' }), stop: async () => {} },
        router: { listBindings: () => [] },
        harness: env.harness,
        avatar: env.poller,
      },
    });

    // Discover & add group via RPC
    const disc = await rpc(RPC_METHODS.AVATAR_MANAGE, { action: 'discover', query: '项目' });
    assert.equal(disc.ok, true);
    assert.equal(disc.value.groups[0].chatId, 'oc_found');

    const added = await rpc(RPC_METHODS.AVATAR_MANAGE, {
      action: 'add_group',
      chatId: 'oc_found',
      title: '项目群',
      mode: 'keyword',
      keywords: ['上线'],
    });
    assert.equal(added.ok, true);
    assert.equal(added.value.avatar.chats[0].mode, 'keyword');

    // Per-chat 5-knob Worker override + activity sorting check
    const cwRes = await rpc(RPC_METHODS.AVATAR_MANAGE, {
      action: 'chat_worker',
      chatId: 'oc_found',
      worker: {
        workspace: '/tmp/ws-x',
        model: { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'medium' },
        reasoningEffort: 'medium',
        permissionPreset: 'workspace-write',
        agentPreset: 'coder',
      },
    });
    assert.equal(cwRes.ok, true);
    assert.equal(cwRes.value.avatar.chats[0].worker.reasoningEffort, 'medium');
    assert.equal(cwRes.value.avatar.chats[0].worker.agentPreset, 'coder');

    await env.store.updateChatState('oc_p2p_old', () => ({ chatType: 'p2p', title: '旧联系人', cursorMs: 1_700_000_001_000 }));
    await env.store.updateChatState('oc_p2p_new', () => ({ chatType: 'p2p', title: '刚聊过', cursorMs: 1_700_000_099_000, lastDispatchAt: 1_700_000_100_000 }));
    const sortedP2p = env.poller.status().chats.filter((c) => c.chatType === 'p2p');
    assert.equal(sortedP2p[0].chatId, 'oc_p2p_new');
    assert.equal(sortedP2p[1].chatId, 'oc_p2p_old');

    await rpc(RPC_METHODS.AVATAR_MANAGE, { action: 'config', enabled: true, directEnabled: true, excludeMuted: false });

    // Trigger 429 backoff
    await env.poller.pollOnce();
    assert.ok(env.poller.status().backoffUntil >= clock + 45_000);

    // Immediate next poll is skipped during backoff window
    const skipped = await env.poller.pollOnce();
    assert.equal(skipped.skipped, true);

    // Advance past backoff & switch authorized user -> state resets & directEnabled cleared
    clock += 50_000;
    throwRateLimit = false;
    env.core.setOwner('ou_another_user');
    await env.poller.pollOnce();
    assert.equal(env.store.state.ownerOpenId, 'ou_another_user');
    assert.equal(env.store.config.directEnabled, false);

    // Remove group via RPC
    const removed = await rpc(RPC_METHODS.AVATAR_MANAGE, { action: 'remove_group', chatId: 'oc_found' });
    assert.equal(removed.ok, true);
    assert.equal(removed.value.avatar.chats.length, 0);
  } finally {
    await env.cleanup();
  }
});

test('avatar: explicit feishu_im send records self message so poller does NOT trigger owner takeover', async () => {
  let clock = 1_700_000_000_000;
  let pollItems = [];
  const env = await setupAvatarEnv({
    nowFn: () => clock,
    requestImpl: async (req) => {
      if (req.path === '/open-apis/im/v1/messages') {
        return { data: { items: pollItems } };
      }
      return { data: {} };
    },
    callImpl: async (op, opts) => op({
      im: {
        v1: {
          message: {
            create: async (p) => ({
              code: 0,
              data: { message_id: 'om_avatar_tool_1', chat_id: p.data.receive_id },
            }),
          },
          messageResource: {
            get: async () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]),
          },
        },
      },
    }, opts),
  });
  env.core.client.resolveIdentity = (req) => (req === 'bot' ? 'bot' : 'user');

  try {
    await env.poller.addGroup({ chatId: 'oc_g_tool', title: '协作群', mode: 'all' });
    await env.poller.updateConfig({ enabled: true, excludeMuted: false });
    await env.store.updateChatState('oc_g_tool', () => ({
      pending: [{
        messageId: 'om_in_1',
        createTimeMs: clock + 1_000,
        senderId: 'ou_wang',
        senderName: '王五',
        senderType: 'user',
        msgType: 'text',
        text: '下午两点开会吗？',
        imageKeys: [],
      }],
      firstPendingAt: clock + 1_000,
    }));

    // 1. Flush dispatches batch into Worker session without registering any stdout stream sink
    const res = await env.dispatcher.flush('oc_g_tool');
    assert.equal(res.dispatched, 1);
    const sid = res.sessionId;
    assert.equal(env.dispatcher.isAvatarSession(sid), true);
    const ctxText = env.dispatcher.contextForSession(sid);
    assert.ok(ctxText.includes('feishu_im(action="send", identity="user", chatId="oc_g_tool", ...)'));
    assert.ok(ctxText.includes('Use `content` for a brief reply or `card` for a custom Card 2.0 layout.'));
    assert.equal(ctxText.includes('[NO_REPLY]'), false);
    assert.equal(ctxText.includes('[REPLY]'), false);

    // 2. Worker explicitly calls feishu_im(action="send", identity="user") -> tracked as self-sent
    const imTool = createFeishuTools({
      core: env.core,
      harness: env.harness,
      avatarSendTracker: env.dispatcher,
    }).find((t) => t.name === 'feishu_im');
    // read_image inside an Avatar session defaults to identity="user"
    const avatarImg = await imTool.execute(
      { action: 'read_image', messageId: 'om_in_1', fileKey: 'img_avatar_1' },
      { agent: { session: { id: sid } } },
    );
    assert.equal(avatarImg.identity, 'user');
    const sendRes = await imTool.execute(
      { action: 'send', identity: 'user', chatId: 'oc_g_tool', content: '两点准时开，302 会议室。' },
      { agent: { session: { id: sid } } },
    );
    assert.equal(sendRes.messageId, 'om_avatar_tool_1');
    assert.equal(env.dispatcher.isSelfMessage('oc_g_tool', 'om_avatar_tool_1'), true);
    assert.ok(env.store.state.chats.oc_g_tool.recentIds.includes('om_avatar_tool_1'));

    // 3. Next poll sees that self message + a new colleague follow-up -> NO owner takeover, follow-up IS queued!
    pollItems = [
      {
        message_id: 'om_avatar_tool_1',
        create_time: String(clock + 2_000),
        msg_type: 'post',
        sender: { id: 'ou_owner', sender_type: 'user', sender_name: '张明' },
        body: { content: JSON.stringify({ zh_cn: { content: [[{ tag: 'md', text: '两点准时开，302 会议室。' }]] } }) },
      },
      {
        message_id: 'om_followup',
        create_time: String(clock + 3_000),
        msg_type: 'text',
        sender: { id: 'ou_wang', sender_type: 'user', sender_name: '王五' },
        body: { content: JSON.stringify({ text: '那需要我准备 PPT 吗？' }) },
      },
    ];
    const pRes = await env.poller.pollOnce({ forceAll: true });
    assert.equal(pRes.queuedMessages, 1);
    assert.equal(env.poller.status().chats[0].ownerTakeoverUntil, null);
  } finally {
    await env.cleanup();
  }
});

test('avatar: 2-min owner takeover holds post-owner messages until window expires, clears them if owner replies again, and dispatches after expiry or resume_chat', async () => {
  let clock = 1_700_000_000_000;
  const selectModelCalls = [];
  const cancelCalls = [];
  let liveMessages = [];
  const env = await setupAvatarEnv({
    nowFn: () => clock,
    requestImpl: async (req) => {
      if (req.path === '/open-apis/im/v1/chats' && req.params?.types === 'p2p') {
        return {
          data: {
            items: [
              { chat_id: 'oc_p2p_live', name: '活跃同事', p2p_target_type: 'user', p2p_target_id: 'ou_col' },
              { chat_id: 'oc_p2p_quiet', name: '陈年静默同事', p2p_target_type: 'user', p2p_target_id: 'ou_old' },
              { chat_id: 'oc_p2p_bot', name: 'DSH 助手', p2p_target_type: 'app', p2p_target_id: 'ou_bot' },
            ],
          },
        };
      }
      if (req.path === '/open-apis/im/v1/messages' && req.params?.container_id === 'oc_p2p_live') {
        return { data: { items: liveMessages } };
      }
      return { data: { items: [] } };
    },
  });
  env.harness.selectModel = async (sid, sel) => { selectModelCalls.push({ sid, sel }); };
  env.harness.cancel = async (sid) => { cancelCalls.push(sid); };

  try {
    assert.equal(AVATAR_DEFAULT_OWNER_COOLDOWN_MS, 120_000);
    await env.poller.updateConfig({ enabled: true, directEnabled: true, excludeMuted: false });
    assert.equal(env.poller.status().ownerCooldownMs, 120_000);

    // 1. P2P discovery skips app/bot chats, does NOT persist quiet 0-msg P2P chats, extracts Card 2.0 text, and prunes stale P2P
    await env.store.updateChatState('oc_p2p_stale', () => ({
      chatType: 'p2p',
      title: '十天前联系人',
      cursorMs: clock - 10 * 24 * 60 * 60 * 1000,
    }));
    liveMessages = [{
      message_id: 'om_card_in',
      create_time: String(clock + 1_000),
      msg_type: 'interactive',
      sender: { id: 'ou_col', sender_type: 'user', sender_name: '活跃同事' },
      body: {
        content: JSON.stringify({
          schema: '2.0',
          header: { title: { tag: 'plain_text', content: '审批通知' } },
          body: { elements: [{ tag: 'markdown', content: '请尽快确认发布单 #42' }] },
        }),
      },
    }];
    await env.poller.pollOnce({ forceAll: true });

    assert.equal(env.store.state.chats.oc_p2p_stale, undefined);
    assert.equal(env.store.state.chats.oc_p2p_bot, undefined, 'app/bot P2P must be ignored');
    assert.equal(env.store.state.chats.oc_p2p_quiet, undefined, '0-message P2P must not pollute persistent state');
    const extracted = env.store.state.chats.oc_p2p_live.pending[0].text;
    assert.ok(extracted.includes('[卡片: 审批通知]'));
    assert.ok(extracted.includes('请尽快确认发布单 #42'));

    // Flush to create Worker session & verify live default worker config sync
    await env.dispatcher.flush('oc_p2p_live');
    const liveSid = env.store.state.chats.oc_p2p_live.sessionId;
    await env.poller.updateConfig({ worker: { reasoningEffort: 'high' } });
    assert.equal(selectModelCalls.length, 1);
    assert.deepEqual(selectModelCalls[0], { sid: liveSid, sel: { reasoningEffort: 'high' } });
    assert.equal(env.prompts.length, 1);

    // 2. Owner manually replies at t=+10s -> starts 2-min (120s) hold window until t=+130s!
    //    Colleague follow-up at t=+30s IS buffered in `pending`, NOT dropped, and scheduled for t=+130s.
    clock += 35_000;
    liveMessages = [
      {
        message_id: 'om_owner_live',
        create_time: String(1_700_000_010_000),
        msg_type: 'text',
        sender: { id: 'ou_owner', sender_type: 'user', sender_name: '张明' },
        body: { content: JSON.stringify({ text: '我亲自处理好了' }) },
      },
      {
        message_id: 'om_col_during_cooldown',
        create_time: String(1_700_000_030_000),
        msg_type: 'text',
        sender: { id: 'ou_col', sender_type: 'user', sender_name: '活跃同事' },
        body: { content: JSON.stringify({ text: '太好了，那测试环境几点发？' }) },
      },
    ];
    const duringCooldown = await env.poller.pollOnce({ forceAll: true });
    assert.equal(cancelCalls.length, 0);
    assert.equal(duringCooldown.queuedMessages, 1, 'post-owner follow-up must be held in pending');
    assert.equal(env.store.state.chats.oc_p2p_live.pending.length, 1);
    assert.equal(env.store.state.chats.oc_p2p_live.cursorMs, 1_700_000_030_000);
    const liveRow = env.poller.status().chats.find((c) => c.chatId === 'oc_p2p_live');
    assert.equal(liveRow.ownerTakeoverUntil, 1_700_000_130_000);
    assert.equal(liveRow.scheduledAt, 1_700_000_130_000, 'timer must wait until takeover window expires');

    // Non-forced flush during window keeps message held & deferred (does NOT drop or dispatch early)
    const deferred = await env.dispatcher.flush('oc_p2p_live');
    assert.equal(deferred.dispatched, 0);
    assert.equal(deferred.deferredUntil, 1_700_000_130_000);
    assert.equal(env.store.state.chats.oc_p2p_live.pending.length, 1);
    assert.equal(env.prompts.length, 1);

    // 3. Owner speaks again at t=+80s -> clears previously held `om_col_during_cooldown`, extends window to t=+200s!
    //    Colleague then asks a new question at t=+100s -> held in pending for t=+200s.
    clock = 1_700_000_110_000;
    liveMessages = [
      {
        message_id: 'om_owner_2',
        create_time: String(1_700_000_080_000),
        msg_type: 'text',
        sender: { id: 'ou_owner', sender_type: 'user', sender_name: '张明' },
        body: { content: JSON.stringify({ text: '下午三点发' }) },
      },
      {
        message_id: 'om_col_held_2',
        create_time: String(1_700_000_100_000),
        msg_type: 'text',
        sender: { id: 'ou_col', sender_type: 'user', sender_name: '活跃同事' },
        body: { content: JSON.stringify({ text: '好，那接口文档地址发我下？' }) },
      },
    ];
    await env.poller.pollOnce({ forceAll: true });
    assert.deepEqual(
      env.store.state.chats.oc_p2p_live.pending.map((m) => m.messageId),
      ['om_col_held_2'],
      'owner second reply must clear earlier held message while buffering the newer follow-up',
    );
    assert.equal(env.poller.status().chats.find((c) => c.chatId === 'oc_p2p_live').ownerTakeoverUntil, 1_700_000_200_000);

    // 4. Owner goes away for >2 min (t=+205s) -> scheduled flush dispatches the held follow-up automatically!
    clock = 1_700_000_205_000;
    liveMessages = [];
    const afterExpiry = await env.dispatcher.flush('oc_p2p_live');
    assert.equal(afterExpiry.dispatched, 1, 'held follow-up must be dispatched automatically once 2-min window expires');
    assert.equal(env.prompts.length, 2);
    assert.ok(env.prompts[1].parts[0].text.includes('接口文档地址发我下'));
    assert.equal(env.poller.status().chats.find((c) => c.chatId === 'oc_p2p_live').ownerTakeoverUntil, null);

    // 5. Turning directEnabled=false clears P2P pending and resume() must NOT re-schedule P2P
    await env.poller.updateConfig({ directEnabled: false });
    assert.equal(env.store.state.chats.oc_p2p_live.pending.length, 0);
    assert.equal(env.dispatcher.status('oc_p2p_live').scheduledAt, null);
  } finally {
    await env.cleanup();
  }
});

test('avatar: quoted parentId automatically resolves CardKit 2.0 raw_card_content into batch text', async () => {
  const quoteRequests = [];
  const innerCard = {
    schema: '2.0',
    header: { property: { title: { property: { content: '流式卡片演示 · 04 / 任务拆解与交付清单' } } } },
    body: {
      tag: 'body',
      property: {
        elements: [{
          tag: 'markdown',
          property: {
            elements: [{ tag: 'plain_text', property: { content: '阶段 1：接口联调；阶段 2：灰度放量' } }],
          },
        }, {
          tag: 'img',
          img_key: 'img_quoted_card_1',
        }],
      },
    },
    config: { streamingMode: false },
  };
  const env = await setupAvatarEnv({
    requestImpl: async (req) => {
      quoteRequests.push(req);
      if (req.method === 'GET' && req.path === '/open-apis/im/v1/messages/om_quoted_card') {
        assert.equal(req.params?.card_msg_content_type, 'raw_card_content');
        return {
          data: {
            items: [{
              message_id: 'om_quoted_card',
              msg_type: 'interactive',
              // Real Feishu GET /im/v1/messages/:id omits sender_name; owner id resolves to Owner's name
              sender: { id: 'ou_owner', sender_type: 'user' },
              body: { content: JSON.stringify({ json_card: JSON.stringify(innerCard) }) },
            }],
          },
        };
      }
      return { data: {} };
    },
  });
  try {
    const chatId = 'oc_quote_chat';
    await env.poller.addGroup({ chatId, title: '协作群', mode: 'all' });
    await env.store.updateChatState(chatId, () => ({
      pending: [{
        messageId: 'om_in_q',
        createTimeMs: 1_700_000_005_000,
        senderId: 'ou_colleague',
        senderName: '王五',
        senderType: 'user',
        msgType: 'text',
        text: '这是什么？',
        imageKeys: [],
        parentId: 'om_quoted_card',
      }],
      firstPendingAt: 1_700_000_005_000,
    }));
    const res = await env.dispatcher.flush(chatId, { force: true });
    assert.equal(res.dispatched, 1);
    assert.equal(env.prompts.length, 1);
    // Option A: quoted image stays on-demand via message_id + image_key (NOT mixed into parts)
    assert.equal(env.prompts[0].parts.length, 1);
    const promptText = env.prompts[0].parts[0].text;
    assert.ok(promptText.includes('> 引用 张明 (om_quoted_card)：'));
    assert.ok(promptText.includes('流式卡片演示 · 04 / 任务拆解与交付清单'));
    assert.ok(promptText.includes('阶段 1：接口联调'));
    assert.ok(promptText.includes('[图片 image_key=img_quoted_card_1]'));
    assert.ok(promptText.includes('这是什么？'));
  } finally {
    await env.cleanup();
  }
});

test('avatar: pre-flight check aborts debounce dispatch when Owner replied in the blind window & persists cooldown across reload', async () => {
  let clock = 1_700_000_000_000;
  let liveMessages = [];
  const env = await setupAvatarEnv({
    nowFn: () => clock,
    requestImpl: async (req) => {
      if (req.path === '/open-apis/im/v1/messages' && req.params?.container_id === 'oc_blind_win') {
        return { data: { items: liveMessages } };
      }
      return { data: { items: [] } };
    },
  });

  try {
    await env.poller.addGroup({ chatId: 'oc_blind_win', title: '盲区群', mode: 'all' });
    await env.poller.updateConfig({ enabled: true, excludeMuted: false, debounceMs: 20_000 });

    // T=1s: Poller sees colleague message -> queues pending with 20s debounce
    liveMessages = [{
      message_id: 'om_col_1',
      create_time: String(clock + 1_000),
      msg_type: 'text',
      sender: { id: 'ou_col', sender_type: 'user', sender_name: '同事' },
      body: { content: JSON.stringify({ text: '上线了吗？' }) },
    }];
    await env.poller.pollOnce({ forceAll: true });
    assert.equal(env.store.state.chats.oc_blind_win.pending.length, 1);

    // T=5s: Owner manually replies BEFORE next periodic poll; debounce fires at T=20s
    clock += 20_000;
    liveMessages = [
      ...liveMessages,
      {
        message_id: 'om_owner_manual',
        create_time: String(1_700_000_005_000),
        msg_type: 'text',
        sender: { id: 'ou_owner', sender_type: 'user', sender_name: '张明' },
        body: { content: JSON.stringify({ text: '刚上了' }) },
      },
    ];

    // Scheduled flush (force=false) runs pre-flight -> detects Owner reply -> aborts dispatch!
    const flushRes = await env.dispatcher.flush('oc_blind_win');
    assert.equal(flushRes.dispatched, 0);
    assert.equal(env.prompts.length, 0);
    assert.equal(env.store.state.chats.oc_blind_win.pending.length, 0);
    const expectedUntil = 1_700_000_005_000 + AVATAR_DEFAULT_OWNER_COOLDOWN_MS;
    assert.equal(env.store.state.chats.oc_blind_win.ownerTakeoverUntil, expectedUntil);

    // Persisted across restart/reload
    const reloaded = await new AvatarStore({
      configPath: join(env.dir, 'avatar-config.json'),
      statePath: join(env.dir, 'avatar-state.json'),
    }).load();
    assert.equal(reloaded.state.chats.oc_blind_win.ownerTakeoverUntil, expectedUntil);

    // Explicit resumeChat clears persisted takeover cooldown
    await env.poller.resumeChat('oc_blind_win');
    assert.equal(env.store.state.chats.oc_blind_win.ownerTakeoverUntil, null);
  } finally {
    await env.cleanup();
  }
});

test('avatar: owner takeover blocks automatic replies and allows direct DSH sends in the same Worker', async () => {
  let clock = 1_700_000_000_000;
  let liveMessages = [];
  let sendApiCalls = 0;
  const env = await setupAvatarEnv({
    nowFn: () => clock,
    requestImpl: async (req) => {
      if (req.path === '/open-apis/im/v1/messages' && req.params?.container_id === 'oc_think_guard') {
        return { data: { items: liveMessages } };
      }
      return { data: { items: [] } };
    },
    callImpl: async (op, opts) => op({
      im: {
        v1: {
          message: {
            create: async () => {
              sendApiCalls += 1;
              return { code: 0, data: { message_id: 'om_manual_card', chat_id: 'oc_think_guard' } };
            },
          },
        },
      },
    }, opts),
  });
  env.core.client.resolveIdentity = (req) => (req === 'bot' ? 'bot' : 'user');

  try {
    await env.poller.addGroup({ chatId: 'oc_think_guard', title: '思考期护栏群', mode: 'all' });
    await env.poller.updateConfig({ enabled: true, excludeMuted: false });
    await env.store.updateChatState('oc_think_guard', () => ({
      pending: [{
        messageId: 'om_q_think',
        createTimeMs: clock + 1_000,
        senderId: 'ou_col',
        senderName: '同事',
        senderType: 'user',
        msgType: 'text',
        text: '测试环境好了吗？',
        imageKeys: [],
      }],
      firstPendingAt: clock + 1_000,
    }));

    // 1. Batch dispatched at T=2s; Worker starts thinking
    clock += 2_000;
    const disp = await env.dispatcher.flush('oc_think_guard');
    assert.equal(disp.dispatched, 1);
    const session = { id: disp.sessionId };
    const publish = (event) => env.dispatcher.dispatchSessionEvent(session, event);
    const publishPrompt = (source) => publish({ type: 'user/message', surfaceOp: 'append', data: { source } });
    publish({ type: 'turn/start' });
    publishPrompt({ kind: 'user', rpcId: disp.requestId });

    // 2. At T=8s (while Worker is still thinking), Owner manually replies in Feishu
    clock += 6_000;
    liveMessages = [{
      message_id: 'om_owner_mid_think',
      create_time: String(clock),
      msg_type: 'text',
      sender: { id: 'ou_owner', sender_type: 'user', sender_name: '张明' },
      body: { content: JSON.stringify({ text: '好了，直接测吧' }) },
    }];

    // 3. At T=12s, Worker finishes thinking and tries to call feishu_im(send, identity="user")
    clock += 4_000;
    const imTool = createFeishuTools({
      core: env.core,
      harness: env.harness,
      avatarSendTracker: env.dispatcher,
    }).find((t) => t.name === 'feishu_im');

    const send = (content) => imTool.execute(
      { action: 'send', identity: 'user', chatId: 'oc_think_guard', content },
      { agent: { session } },
    );
    const manualSource = { kind: 'user', rpcId: 'dsh-manual-prompt' };
    publish({
      type: 'agent/inbox/spliced',
      data: { target: 'next-turn', start: 0, inserted: [{ source: manualSource }] },
    });

    const res = await send('正在部署中稍等');
    assert.equal(sendApiCalls, 0, 'feishu_im must NOT call Feishu send API when Owner already replied');
    assert.equal(res.ok, false);
    assert.equal(res.blocked, true);
    assert.equal(res.reason, 'owner_takeover');

    const takeoverUntil = env.store.state.chats.oc_think_guard.ownerTakeoverUntil;
    assert.ok(takeoverUntil > clock);
    publish({ type: 'turn/end' });
    publish({ type: 'turn/start' });
    publishPrompt(manualSource);
    publishPrompt({ kind: 'runtime-context' });

    const sent = await send('测试环境已就绪');
    assert.equal(sent.ok, true);
    assert.equal(sent.msgType, 'interactive');
    assert.equal(sendApiCalls, 1);
    assert.equal(env.store.state.chats.oc_think_guard.ownerTakeoverUntil, takeoverUntil);
    assert.equal(env.dispatcher.isSelfMessage('oc_think_guard', 'om_manual_card'), true);

    publish({ type: 'turn/end' });
    assert.equal(env.dispatcher.isManualTurn(session), false);
  } finally {
    await env.cleanup();
  }
});

test('avatar: auto-recovers deleted DSH sessions and schedules exponential backoff retry on transient dispatch failure', async () => {
  let clock = 1_700_000_000_000;
  const scheduledDelays = [];
  const env = await setupAvatarEnv({ nowFn: () => clock });
  const dispatcher = new AvatarDispatcher({
    core: env.core,
    store: env.store,
    harness: env.harness,
    now: () => clock,
    setTimeout: (fn, delay) => {
      scheduledDelays.push({ fn, delay });
      return { unref() {} };
    },
    clearTimeout: () => {},
  });

  try {
    await env.poller.addGroup({ chatId: 'oc_recover', title: '恢复群', mode: 'all' });
    await env.poller.updateConfig({ enabled: true, excludeMuted: false });
    await env.store.updateChatState('oc_recover', () => ({
      sessionId: 'deleted_sess_old',
      pending: [{
        messageId: 'om_r1',
        createTimeMs: clock + 1_000,
        senderId: 'ou_col',
        senderName: '同事',
        senderType: 'user',
        msgType: 'text',
        text: '查一下状态',
        imageKeys: [],
      }],
      firstPendingAt: clock + 1_000,
    }));

    // 1. Deleted session (session/not-found) -> auto-recreates session & succeeds in one shot
    let firstMissing = true;
    env.harness.prompt = async (sid, parts, opts) => {
      if (firstMissing && sid === 'deleted_sess_old') {
        firstMissing = false;
        throw Object.assign(new Error('Session not found'), { code: 'session/not-found' });
      }
      env.prompts.push({ sessionId: sid, parts, opts });
    };
    const r1 = await dispatcher.flush('oc_recover');
    assert.equal(r1.dispatched, 1);
    assert.equal(r1.sessionId, 'avatar_sess_1');
    assert.equal(env.store.state.chats.oc_recover.sessionId, 'avatar_sess_1');
    assert.equal(env.prompts.length, 1);

    // 2. Transient prompt error -> pending is preserved & exponential backoff retry scheduled (5000ms)
    await env.store.updateChatState('oc_recover', () => ({
      pending: [{
        messageId: 'om_r2',
        createTimeMs: clock + 2_000,
        senderId: 'ou_col',
        senderName: '同事',
        senderType: 'user',
        msgType: 'text',
        text: '第二条消息',
        imageKeys: [],
      }],
      firstPendingAt: clock + 2_000,
    }));
    let failOnce = true;
    env.harness.prompt = async (sid, parts, opts) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('gateway timeout');
      }
      env.prompts.push({ sessionId: sid, parts, opts });
    };
    const r2 = await dispatcher.flush('oc_recover');
    assert.equal(r2.dispatched, 0);
    assert.equal(dispatcher.status('oc_recover').retryCount, 1);
    assert.equal(dispatcher.status('oc_recover').lastError, 'gateway timeout');
    assert.equal(scheduledDelays.length, 1);
    assert.equal(scheduledDelays[0].delay, 5_000);
    assert.equal(env.store.state.chats.oc_recover.pending.length, 1);

    // Executing scheduled retry succeeds and clears error & retryCount
    await dispatcher.flush('oc_recover');
    assert.equal(dispatcher.status('oc_recover').retryCount, 0);
    assert.equal(dispatcher.status('oc_recover').lastError, null);
    assert.equal(env.store.state.chats.oc_recover.pending.length, 0);
    assert.equal(env.prompts.length, 2);
  } finally {
    dispatcher.dispose();
    await env.cleanup();
  }
});

test('avatar: Rank-Diff polls newly bumped cold P2P immediately and filters leaked app/bot P2P chats', async () => {
  let clock = 1_700_000_000_000;
  let p2pOrder = [
    { chat_id: 'oc_p0', name: '甲' },
    { chat_id: 'oc_p1', name: '乙' },
    { chat_id: 'oc_p2', name: '丙' },
    { chat_id: 'oc_p3_cold', name: '丁' },
    { chat_id: 'oc_bot_leak', name: 'AnimalFeiShuPlus' }, // omits p2p_target_type!
  ];
  const polledInCycle = [];
  let coldNewMsg = false;

  const env = await setupAvatarEnv({
    nowFn: () => clock,
    requestImpl: async (req) => {
      if (req.path === '/open-apis/im/v1/chats' && req.params?.types === 'p2p') {
        return { data: { items: p2pOrder } };
      }
      if (req.path === '/open-apis/im/v1/messages') {
        const cid = req.params.container_id;
        polledInCycle.push(cid);
        if (cid === 'oc_bot_leak') {
          return {
            data: {
              items: [{
                message_id: 'om_app_1',
                create_time: String(clock + 500),
                msg_type: 'text',
                sender: { id: 'cli_other_bot', sender_type: 'app' },
                body: { content: JSON.stringify({ text: '机器人推送' }) },
              }],
            },
          };
        }
        if (cid === 'oc_p3_cold' && coldNewMsg) {
          return {
            data: {
              items: [{
                message_id: 'om_cold_wake',
                create_time: String(clock + 1_000),
                msg_type: 'text',
                sender: { id: 'ou_ding', sender_type: 'user', sender_name: '丁' },
                body: { content: JSON.stringify({ text: '刚发的新消息' }) },
              }],
            },
          };
        }
        return { data: { items: [] } };
      }
      return { data: { items: [] } };
    },
  });

  try {
    await env.poller.updateConfig({ enabled: true, directEnabled: true, excludeMuted: false });

    // Cycle 1: startup polls all 5; oc_bot_leak is detected as app P2P and NOT persisted
    await env.poller.pollOnce();
    assert.equal(env.store.state.chats.oc_bot_leak, undefined, 'leaked bot P2P must not be persisted');

    // Cycle 2: 20 min later (cold!), oc_p3_cold jumps from rank 3 -> rank 0 in ByActiveTimeDesc!
    clock += 20 * 60_000;
    polledInCycle.length = 0;
    coldNewMsg = true;
    p2pOrder = [
      { chat_id: 'oc_p3_cold', name: '丁' },
      { chat_id: 'oc_p0', name: '甲' },
      { chat_id: 'oc_p1', name: '乙' },
      { chat_id: 'oc_p2', name: '丙' },
      { chat_id: 'oc_bot_leak', name: 'AnimalFeiShuPlus' },
    ];
    const r2 = await env.poller.pollOnce();
    assert.equal(r2.queuedMessages, 1, 'rank-bumped cold P2P must be polled immediately with 0 stride skip');
    assert.ok(polledInCycle.includes('oc_p3_cold'));
    assert.equal(polledInCycle.includes('oc_bot_leak'), false, 'detected bot P2P must be skipped on later cycles');
  } finally {
    await env.cleanup();
  }
});

test('avatar: ambiguous timeout during feishu_im(send) does NOT misclassify delivered self-message as Owner takeover', async () => {
  let clock = 1_700_000_000_000;
  let liveMessages = [];
  const env = await setupAvatarEnv({
    nowFn: () => clock,
    requestImpl: async (req) => {
      if (req.path === '/open-apis/im/v1/messages' && req.params?.container_id === 'oc_timeout_chat') {
        return { data: { items: liveMessages } };
      }
      return { data: { items: [] } };
    },
    callImpl: async (op, opts) => op({
      im: {
        v1: {
          message: {
            create: async () => {
              throw new Error('network timeout after delivery');
            },
          },
        },
      },
    }, opts),
  });
  env.core.client.resolveIdentity = (req) => (req === 'bot' ? 'bot' : 'user');

  try {
    await env.poller.addGroup({ chatId: 'oc_timeout_chat', title: '超时群', mode: 'all' });
    await env.poller.updateConfig({ enabled: true, excludeMuted: false });
    await env.store.updateChatState('oc_timeout_chat', () => ({
      pending: [{
        messageId: 'om_t_in',
        createTimeMs: clock + 1_000,
        senderId: 'ou_col',
        senderName: '同事',
        senderType: 'user',
        msgType: 'text',
        text: '同步下结论',
        imageKeys: [],
      }],
      firstPendingAt: clock + 1_000,
    }));

    const disp = await env.dispatcher.flush('oc_timeout_chat');
    const imTool = createFeishuTools({
      core: env.core,
      harness: env.harness,
      avatarSendTracker: env.dispatcher,
    }).find((t) => t.name === 'feishu_im');

    // 1. Send times out locally after Feishu actually delivered the message
    clock += 2_000;
    await assert.rejects(
      () => imTool.execute(
        { action: 'send', identity: 'user', chatId: 'oc_timeout_chat', content: '结论已同步到文档，稍后发链接。' },
        { agent: { session: { id: disp.sessionId } } },
      ),
      /network timeout/,
    );

    // 2. Next poll observes that delivered self-message + colleague follow-up -> NO false takeover!
    clock += 3_000;
    liveMessages = [
      {
        message_id: 'om_delivered_without_id',
        create_time: String(clock - 2_000),
        msg_type: 'interactive',
        sender: { id: 'ou_owner', sender_type: 'user', sender_name: '张明' },
        body: {
          content: JSON.stringify({
            schema: '2.0',
            body: { elements: [{ tag: 'markdown', content: '结论已同步到文档，稍后发链接。' }] },
          }),
        },
      },
      {
        message_id: 'om_col_next',
        create_time: String(clock),
        msg_type: 'text',
        sender: { id: 'ou_col', sender_type: 'user', sender_name: '同事' },
        body: { content: JSON.stringify({ text: '收到，链接发一下' }) },
      },
    ];
    const p1 = await env.poller.pollOnce({ forceAll: true });
    assert.equal(p1.queuedMessages, 1, 'colleague follow-up must still be queued');
    assert.equal(env.store.state.chats.oc_timeout_chat.ownerTakeoverUntil, null);

    // 3. A genuinely different manual Owner message STILL triggers takeover as expected
    clock += 2_000;
    liveMessages = [{
      message_id: 'om_real_owner',
      create_time: String(clock),
      msg_type: 'text',
      sender: { id: 'ou_owner', sender_type: 'user', sender_name: '张明' },
      body: { content: JSON.stringify({ text: '我亲自发你吧' }) },
    }];
    await env.poller.pollOnce({ forceAll: true });
    assert.ok(env.store.state.chats.oc_timeout_chat.ownerTakeoverUntil > clock);
    assert.equal(env.store.state.chats.oc_timeout_chat.pending.length, 0);
  } finally {
    await env.cleanup();
  }
});

test('avatar: checkSendAllowed schedules newly discovered messages, honors forced flush, and ignores local/server clock skew', async () => {
  let clock = 1_700_000_000_000;
  let liveMessages = [];
  let sendCount = 0;
  const env = await setupAvatarEnv({
    nowFn: () => clock,
    requestImpl: async (req) => {
      if (req.path === '/open-apis/im/v1/messages' && req.params?.container_id === 'oc_edge_chat') {
        return { data: { items: liveMessages } };
      }
      return { data: { items: [] } };
    },
    callImpl: async (op, opts) => op({
      im: {
        v1: {
          message: {
            create: async (p) => {
              sendCount += 1;
              return { code: 0, data: { message_id: `om_s_${sendCount}`, chat_id: p.data.receive_id } };
            },
          },
        },
      },
    }, opts),
  });
  env.core.client.resolveIdentity = (req) => (req === 'bot' ? 'bot' : 'user');

  try {
    await env.poller.addGroup({ chatId: 'oc_edge_chat', title: '边界群', mode: 'all' });
    await env.poller.updateConfig({ enabled: true, excludeMuted: false, debounceMs: 5_000 });

    // Seed an active takeover window + a server ownerSpokeAt 5s AHEAD of local clock (clock skew!)
    await env.store.updateChatState('oc_edge_chat', () => ({
      ownerSpokeAt: clock + 5_000,
      ownerTakeoverUntil: clock + 120_000,
      pending: [{
        messageId: 'om_e1',
        createTimeMs: clock + 1_000,
        senderId: 'ou_col',
        senderName: '同事',
        senderType: 'user',
        msgType: 'text',
        text: '第一个问题',
        imageKeys: [],
      }],
      firstPendingAt: clock + 1_000,
    }));

    // 1. User clicks manual "处理" (force=true) during takeover window -> releases takeover & dispatches
    const forced = await env.poller.flush('oc_edge_chat');
    assert.equal(forced.dispatched, 1);
    assert.equal(env.store.state.chats.oc_edge_chat.ownerTakeoverUntil, null);

    // 2. While Worker is thinking, colleague sends a second message `om_e2` (Owner did NOT speak again)
    liveMessages = [{
      message_id: 'om_e2',
      create_time: String(clock + 2_000),
      msg_type: 'text',
      sender: { id: 'ou_col', sender_type: 'user', sender_name: '同事' },
      body: { content: JSON.stringify({ text: '补充一下第二个问题' }) },
    }];

    // 3. Worker calls feishu_im(send):
    //    - Must NOT be blocked by clock skew (old ownerSpokeAt === watermark) or old forced-over takeover
    //    - Must automatically schedule `om_e2` discovered during checkSendAllowed preflight!
    const imTool = createFeishuTools({
      core: env.core,
      harness: env.harness,
      avatarSendTracker: env.dispatcher,
    }).find((t) => t.name === 'feishu_im');
    const sendRes = await imTool.execute(
      { action: 'send', identity: 'user', chatId: 'oc_edge_chat', content: '第一个问题的答复' },
      { agent: { session: { id: forced.sessionId } } },
    );
    assert.equal(sendRes.ok, true);
    assert.equal(sendCount, 1);
    assert.equal(env.store.state.chats.oc_edge_chat.pending.length, 1);
    assert.equal(env.store.state.chats.oc_edge_chat.pending[0].messageId, 'om_e2');
    assert.ok(env.dispatcher.status('oc_edge_chat').scheduledAt > 0, 'message discovered during checkSendAllowed must be scheduled');
  } finally {
    await env.cleanup();
  }
});
