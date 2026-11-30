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
    assert.ok(ctxText.includes('<priority_skills>\nfeishu-im-reply\n</priority_skills>'));
    assert.deepEqual(env.core.configStore.app.boundSkills.avatarDefault, ['feishu-im-reply']);
    await env.core.configStore.updateBoundSkills((prev) => ({ ...prev, avatarDefault: ['feishu-workspace-ops'] }));
    const updatedContext = env.dispatcher.contextForSession('avatar_sess_1');
    assert.ok(updatedContext.includes('<priority_skills>\nfeishu-workspace-ops\n</priority_skills>'));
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
    assert.ok(ctxText.includes('feishu_im(action="send", identity="user", chatId="oc_g_tool", content=...)'));
    assert.ok(ctxText.includes('Card 2.0'));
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

test('avatar: graceful 3-min owner takeover never cancels active turn, mutes new messages during cooldown, extends on owner reply, and resumes after expiry or resume_chat', async () => {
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
    assert.equal(AVATAR_DEFAULT_OWNER_COOLDOWN_MS, 180_000);
    await env.poller.updateConfig({ enabled: true, directEnabled: true, excludeMuted: false });
    assert.equal(env.poller.status().ownerCooldownMs, 180_000);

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

    // 2. Owner manually replies at t=+10s -> MUST NOT cancel active turn; starts 3-min (180s) cooldown until t=+190s!
    //    Colleague follow-up at t=+30s (within 3-min window) advances cursor but is NOT queued.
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
        body: { content: JSON.stringify({ text: '太好了，我马上验证' }) },
      },
    ];
    const duringCooldown = await env.poller.pollOnce({ forceAll: true });
    assert.equal(cancelCalls.length, 0, 'owner takeover must NOT abort already running replies');
    assert.equal(duringCooldown.queuedMessages, 0, 'new colleague message inside 3-min window must be ignored');
    assert.equal(env.store.state.chats.oc_p2p_live.cursorMs, 1_700_000_030_000);
    const liveRow = env.poller.status().chats.find((c) => c.chatId === 'oc_p2p_live');
    assert.equal(liveRow.ownerTakeoverUntil, 1_700_000_190_000);

    // 3. Owner speaks again at t=+120s -> extends cooldown to t=+300s!
    clock = 1_700_000_200_000;
    liveMessages = [
      {
        message_id: 'om_owner_2',
        create_time: String(1_700_000_120_000),
        msg_type: 'text',
        sender: { id: 'ou_owner', sender_type: 'user', sender_name: '张明' },
        body: { content: JSON.stringify({ text: '验证完告诉我' }) },
      },
      {
        message_id: 'om_col_still_muted',
        create_time: String(1_700_000_200_000),
        msg_type: 'text',
        sender: { id: 'ou_col', sender_type: 'user', sender_name: '活跃同事' },
        body: { content: JSON.stringify({ text: '正在测' }) },
      },
    ];
    const extended = await env.poller.pollOnce({ forceAll: true });
    assert.equal(extended.queuedMessages, 0, 'extended cooldown still suppresses messages at t=+200s');
    assert.equal(env.poller.status().chats.find((c) => c.chatId === 'oc_p2p_live').ownerTakeoverUntil, 1_700_000_300_000);

    // 4. After cooldown expires (t=+305s) -> colleague message IS queued again!
    clock = 1_700_000_305_000;
    liveMessages = [{
      message_id: 'om_col_after_cooldown',
      create_time: String(1_700_000_305_000),
      msg_type: 'text',
      sender: { id: 'ou_col', sender_type: 'user', sender_name: '活跃同事' },
      body: { content: JSON.stringify({ text: '又有个新问题想请教' }) },
    }];
    const afterExpiry = await env.poller.pollOnce({ forceAll: true });
    assert.equal(afterExpiry.queuedMessages, 1);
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
