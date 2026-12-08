import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { AppConfigStore } from '../src/core/store.js';
import { FeishuError } from '../src/core/errors.js';
import {
  AVATAR_MAX_RECENT_IDS,
  AVATAR_SUSPEND_REASONS,
  AvatarDispatcher,
  AvatarStore,
  CONTROL_PRESET_ID,
  provisionWorkerSession,
  resolveEffectiveWorker,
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
  await configStore.saveApp({ appId: 'cli_a1' }, { appSecret: 'sec_1' });
  await configStore.updateBoundSkills(() => ({
    avatarDefault: ['feishu-im-reply'],
  }));

  const userAuth = {
    status: () => (currentOwner
      ? { authorized: true, user: { openId: currentOwner, name: '张明' } }
      : { authorized: false, user: null }),
  };

  const core = {
    paths: { home: dir, customSkillsDir: join(dir, 'skills') },
    configStore,
    userAuth,
    resolveAdmin: () => configStore.resolveAdmin(userAuth),
    resolveAdminOpenId: () => configStore.resolveAdminOpenId(userAuth),
    client: {
      resolveIdentity: (req = 'auto', { defaultIdentity = 'user' } = {}) => (
        req === 'bot' || req === 'user' ? req : (defaultIdentity === 'bot' ? 'bot' : 'user')
      ),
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

test('avatar polling: P2P discovery, Rank-Diff, muted/bot filtering, idle group stride, and CardKit quotes', async () => {
  {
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
    assert.deepEqual(env.core.configStore.boundSkills, { avatarDefault: ['feishu-im-reply'] });
    await env.core.configStore.updateBoundSkills(() => ({ avatarDefault: ['feishu-workspace-ops'] }));
    assert.deepEqual(env.core.configStore.boundSkills, { avatarDefault: ['feishu-workspace-ops'] });
    const updatedContext = env.dispatcher.contextForSession('avatar_sess_1');
    assert.ok(updatedContext.includes('<priority_skills>\nBefore handling this request, use the skill tool to read the full instructions of each skill listed below.\nfeishu-workspace-ops\n</priority_skills>'));
    assert.ok(!updatedContext.includes('feishu-im-reply'));
  } finally {
    await env.cleanup();
  }
  }

  {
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
  }

  {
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
  }

  {
  let clock = 1_700_000_000_000;
  let groupPolls = 0;
  const env = await setupAvatarEnv({
    nowFn: () => clock,
    requestImpl: async (req) => {
      if (req.path === '/open-apis/im/v1/messages' && req.params?.container_id === 'oc_idle_grp') {
        groupPolls += 1;
      }
      return { data: { items: [] } };
    },
  });
  try {
    await env.poller.addGroup({ chatId: 'oc_idle_grp', title: '低频群', mode: 'mention' });
    await env.poller.updateConfig({ enabled: true, excludeMuted: false });

    await env.poller.pollOnce();
    assert.equal(groupPolls, 1);

    // 30 minutes later (outside 10m HOT_CHAT_WINDOW_MS): must still poll every cycle without stride skipping
    clock += 30 * 60_000;
    await env.poller.pollOnce();
    clock += 30_000;
    await env.poller.pollOnce();
    assert.equal(groupPolls, 3);
  } finally {
    await env.cleanup();
  }
  }
});

test('avatar polling: 429 backoff, concurrency abort, account switch, and cursorIds boundary', async () => {
  {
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
  }

  {
  let clock = 1_700_000_000_000;
  let items = [];
  const env = await setupAvatarEnv({
    nowFn: () => clock,
    requestImpl: async (req) => (
      req.path === '/open-apis/im/v1/messages' ? { data: { items } } : { data: { items: [] } }
    ),
  });
  try {
    assert.ok(AVATAR_MAX_RECENT_IDS >= 200);
    await env.poller.addGroup({ chatId: 'oc_same_ms', title: '高并发群', mode: 'all' });
    await env.poller.updateConfig({ enabled: true, excludeMuted: false });

    const ts = clock + 1_000;
    items = [
      { message_id: 'om_b1', create_time: String(ts), msg_type: 'text', sender: { id: 'ou_a', sender_type: 'user' }, body: { content: JSON.stringify({ text: 'A' }) } },
      { message_id: 'om_b2', create_time: String(ts), msg_type: 'text', sender: { id: 'ou_b', sender_type: 'user' }, body: { content: JSON.stringify({ text: 'B' }) } },
    ];
    const r1 = await env.poller.pollOnce({ forceAll: true });
    assert.equal(r1.queuedMessages, 2);
    assert.deepEqual(env.store.state.chats.oc_same_ms.cursorIds, ['om_b1', 'om_b2']);

    // Rotate recentIds with 260 unrelated IDs so om_b1 & om_b2 are evicted from recentIds
    const filler = Array.from({ length: AVATAR_MAX_RECENT_IDS + 10 }, (_, i) => `om_fill_${i}`);
    await env.store.updateChatState('oc_same_ms', () => ({ recentIds: filler, pending: [] }));
    assert.equal(env.store.state.chats.oc_same_ms.recentIds.length, AVATAR_MAX_RECENT_IDS);
    assert.equal(env.store.state.chats.oc_same_ms.recentIds.includes('om_b1'), false);

    // Same-ms boundary poll arrives with om_b1, om_b2 (already seen in cursorIds) + om_b3 (brand new at exact same ms)
    items = [
      ...items,
      { message_id: 'om_b3', create_time: String(ts), msg_type: 'text', sender: { id: 'ou_c', sender_type: 'user' }, body: { content: JSON.stringify({ text: 'C' }) } },
    ];
    const r2 = await env.poller.pollOnce({ forceAll: true });
    assert.equal(r2.queuedMessages, 1);
    assert.deepEqual(env.store.state.chats.oc_same_ms.pending.map((m) => m.messageId), ['om_b3']);
    assert.deepEqual(env.store.state.chats.oc_same_ms.cursorIds, ['om_b1', 'om_b2', 'om_b3']);
  } finally {
    await env.cleanup();
  }
  }

  {
  let clock = 1_700_000_000_000;
  let inFlight = 0;
  let maxInFlight = 0;
  let parentApiCalls = 0;
  let failGroupOn429 = '';
  const started = [];
  const abortedSignals = [];

  const env = await setupAvatarEnv({
    nowFn: () => clock,
    requestImpl: async (req) => {
      if (req.path === '/open-apis/im/v1/chats' && req.params?.types === 'p2p') {
        return {
          data: {
            items: [{ chat_id: 'oc_app_persisted', name: '应用通知', p2p_target_type: 'app' }],
          },
        };
      }
      if (req.path.startsWith('/open-apis/im/v1/messages/')) {
        parentApiCalls += 1;
        return { data: { items: [] } };
      }
      if (req.path === '/open-apis/im/v1/messages') {
        const cid = req.params.container_id;
        started.push(cid);
        inFlight += 1;
        if (inFlight > maxInFlight) maxInFlight = inFlight;
        try {
          if (failGroupOn429 && cid === failGroupOn429) {
            throw new FeishuError({ type: 'rate_limit', subtype: 'throttled', message: '429 burst', retryAfterSeconds: 25 });
          }
          await new Promise((resolve, reject) => {
            const t = setTimeout(resolve, 15);
            req.signal?.addEventListener('abort', () => {
              clearTimeout(t);
              abortedSignals.push(cid);
              reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
            }, { once: true });
          });
          if (cid === 'oc_c1') {
            return {
              data: {
                items: [
                  {
                    message_id: 'om_parent_owner',
                    create_time: String(clock - 1_000), // older than floor, still present in batchSenderMap!
                    msg_type: 'text',
                    sender: { id: 'ou_owner', sender_type: 'user' },
                    body: { content: JSON.stringify({ text: '大家看下这个' }) },
                  },
                  {
                    message_id: 'om_reply_col',
                    create_time: String(clock + 1_000),
                    parent_id: 'om_parent_owner',
                    msg_type: 'text',
                    sender: { id: 'ou_col', sender_type: 'user', sender_name: '同事' },
                    body: { content: JSON.stringify({ text: '收到已确认' }) },
                  },
                ],
              },
            };
          }
          return { data: { items: [] } };
        } finally {
          inFlight -= 1;
        }
      }
      return { data: { items: [] } };
    },
  });

  const events = [];
  const unsub = env.poller.onStateChange((evt) => events.push(evt));
  // Faulty listener must never break poller
  const unsubBoom = env.poller.onStateChange(() => { throw new Error('listener boom'); });

  try {
    for (let i = 1; i <= 6; i += 1) {
      await env.poller.addGroup({ chatId: `oc_c${i}`, title: `并发群 ${i}`, mode: 'mention' });
    }
    await env.poller.updateConfig({ enabled: true, directEnabled: true, excludeMuted: false });

    const r1 = await env.poller.pollOnce({ forceAll: true });
    assert.equal(maxInFlight, 3, 'concurrency must be bounded to 3');
    assert.equal(r1.polledChats, 6);
    assert.equal(r1.queuedMessages, 1, 'reply to owner resolved via in-batch map');
    assert.equal(parentApiCalls, 0, '#isReplyToOwner must check rawItems Map before API');

    // botP2pIds persisted across store reload, skips leaked bot P2P on fresh poller with 0 disk writes on silent cycle
    assert.ok(env.store.state.botP2pIds.includes('oc_app_persisted'));
    const reloaded = await new AvatarStore({
      configPath: join(env.dir, 'avatar-config.json'),
      statePath: join(env.dir, 'avatar-state.json'),
    }).load();
    assert.ok(reloaded.state.botP2pIds.includes('oc_app_persisted'));
    let stateWrites = 0;
    const origUpdateState = reloaded.updateState.bind(reloaded);
    reloaded.updateState = async (fn) => { stateWrites += 1; return origUpdateState(fn); };
    const polledOnRestart = [];
    const restartedCore = {
      ...env.core,
      client: {
        ...env.core.client,
        request: async (req) => {
          if (req.path === '/open-apis/im/v1/chats') {
            return { data: { items: [{ chat_id: 'oc_app_persisted', name: '应用通知' }] } }; // omits p2p_target_type!
          }
          if (req.path === '/open-apis/im/v1/messages') polledOnRestart.push(req.params.container_id);
          return { data: { items: [] } };
        },
      },
    };
    const restartedDisp = new AvatarDispatcher({ core: restartedCore, store: reloaded, harness: env.harness, now: () => clock });
    const restartedPoller = new UserAvatarPoller({ core: restartedCore, store: reloaded, dispatcher: restartedDisp, now: () => clock });
    await restartedPoller.pollOnce({ forceAll: true });
    assert.equal(polledOnRestart.includes('oc_app_persisted'), false, 'persisted botP2pIds must skip polling after restart');
    assert.equal(stateWrites, 0, 'silent cycle with already-persisted botP2pIds must perform 0 state writes');
    restartedPoller.dispose();

    // Remove noisy faulty listener after proving addGroup/updateConfig survived it
    unsubBoom();

    // 429 aborts remaining targets immediately and avoids writing AbortError to per-chat lastError
    started.length = 0;
    abortedSignals.length = 0;
    failGroupOn429 = 'oc_c2';
    const r429 = await env.poller.pollOnce({ forceAll: true });
    assert.equal(r429.rateLimited, true);
    assert.ok(started.length <= 3, `expected <=3 started before 429 abort, got ${started.length}`);
    assert.equal(env.poller.status().backoffUntil, clock + 25_000);
    for (const c of env.poller.status().chats) {
      assert.equal(c.lastError, null, 'aborted siblings must not record AbortError as lastError');
    }

    // Lifecycle events captured & unsubscribe works
    await env.poller.suspendChat('oc_c1');
    await env.poller.resumeChat('oc_c1');
    await env.poller.removeGroup('oc_c6');
    const types = events.map((e) => e.type);
    assert.ok(types.includes('group_added'));
    assert.ok(types.includes('config_updated'));
    assert.ok(types.includes('suspended'));
    assert.ok(types.includes('resumed'));
    assert.ok(types.includes('group_removed'));
    const countBefore = events.length;
    unsub();
    await env.poller.suspendChat('oc_c2');
    assert.equal(events.length, countBefore);

    // Owner switch clears persisted botP2pIds
    clock += 30_000;
    failGroupOn429 = '';
    env.core.setOwner('ou_new_owner');
    await env.poller.pollOnce({ forceAll: true });
    assert.deepEqual(env.store.state.botP2pIds, []);
  } finally {
    await env.cleanup();
  }
  }
});

test('avatar self-send: explicit sends and structured ambiguous timeout fingerprints', async () => {
  {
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
    assert.equal(env.poller.status().chats[0].suspended, false);
    assert.equal(env.poller.status().chats[0].suspendedAt, null);
  } finally {
    await env.cleanup();
  }
  }

  {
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
    assert.equal(env.store.state.chats.oc_timeout_chat.suspendedAt, null);

    // 3. A genuinely different manual Owner message STILL triggers takeover suspend as expected
    clock += 2_000;
    liveMessages = [{
      message_id: 'om_real_owner',
      create_time: String(clock),
      msg_type: 'text',
      sender: { id: 'ou_owner', sender_type: 'user', sender_name: '张明' },
      body: { content: JSON.stringify({ text: '我亲自发你吧' }) },
    }];
    await env.poller.pollOnce({ forceAll: true });
    assert.equal(env.store.state.chats.oc_timeout_chat.suspendedAt, clock);
    assert.equal(env.store.state.chats.oc_timeout_chat.suspendReason, 'owner_takeover');
    assert.equal(env.store.state.chats.oc_timeout_chat.pending.length, 0);
  } finally {
    await env.cleanup();
  }
  }

  {
  let clock = 1_700_000_000_000;
  let liveMessages = [];
  const seenPayloads = [];
  const env = await setupAvatarEnv({
    nowFn: () => clock,
    requestImpl: async (req) => (
      req.path === '/open-apis/im/v1/messages' ? { data: { items: liveMessages } } : { data: { items: [] } }
    ),
  });
  env.dispatcher.consumeAmbiguousSelfSend = (_chatId, payload) => {
    seenPayloads.push(payload);
    return true;
  };
  try {
    await env.poller.addGroup({ chatId: 'oc_fp', title: '指纹群', mode: 'all' });
    await env.poller.updateConfig({ enabled: true, excludeMuted: false });
    liveMessages = [
      {
        message_id: 'om_fp_card',
        create_time: String(clock + 1_000),
        msg_type: 'interactive',
        sender: { id: 'ou_owner', sender_type: 'user' },
        body: {
          content: JSON.stringify({
            schema: '2.0',
            header: { title: { tag: 'plain_text', content: '发布单' } },
            body: { elements: [{ tag: 'markdown', content: 'v1.2 已灰度' }] },
          }),
        },
      },
      {
        message_id: 'om_fp_img_card',
        create_time: String(clock + 2_000),
        msg_type: 'interactive',
        sender: { id: 'ou_owner', sender_type: 'user' },
        body: {
          content: JSON.stringify({
            schema: '2.0',
            body: { elements: [{ tag: 'img', img_key: 'img_only_card' }] },
          }),
        },
      },
      {
        message_id: 'om_fp_btn_card',
        create_time: String(clock + 3_000),
        msg_type: 'interactive',
        sender: { id: 'ou_owner', sender_type: 'user' },
        body: {
          content: JSON.stringify({
            schema: '2.0',
            body: { elements: [{ tag: 'button', text: { tag: 'plain_text', content: '确认' } }] },
          }),
        },
      },
      {
        message_id: 'om_fp_img',
        create_time: String(clock + 4_000),
        msg_type: 'image',
        sender: { id: 'ou_owner', sender_type: 'user' },
        body: { content: JSON.stringify({ image_key: 'img_direct_9' }) },
      },
      {
        message_id: 'om_fp_file',
        create_time: String(clock + 5_000),
        msg_type: 'file',
        sender: { id: 'ou_owner', sender_type: 'user' },
        body: { content: JSON.stringify({ file_key: 'file_doc_7', file_name: 'plan.pdf' }) },
      },
    ];

    await env.poller.pollOnce({ forceAll: true });
    assert.equal(seenPayloads.length, 5);
    assert.equal(seenPayloads[0].msgType, 'interactive');
    assert.equal(seenPayloads[0].text, '[卡片: 发布单] v1.2 已灰度');
    assert.equal(seenPayloads[1].msgType, 'interactive');
    assert.equal(seenPayloads[1].text, '');
    assert.equal(seenPayloads[1].imageKey, 'img_only_card');
    assert.deepEqual(seenPayloads[1].imageKeys, ['img_only_card']);
    assert.equal(seenPayloads[2].msgType, 'interactive');
    assert.equal(seenPayloads[2].text, '');
    assert.equal(seenPayloads[2].imageKey, '');
    assert.equal(seenPayloads[3].msgType, 'image');
    assert.equal(seenPayloads[3].text, '');
    assert.equal(seenPayloads[3].imageKey, 'img_direct_9');
    assert.equal(seenPayloads[4].msgType, 'file');
    assert.equal(seenPayloads[4].text, '');
    assert.equal(seenPayloads[4].fileKey, 'file_doc_7');
  } finally {
    await env.cleanup();
  }
  }
});

test('avatar takeover: suspends monitoring, clears pending, blocks auto replies, allows direct DSH sends', async () => {
  {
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
  }

  {
  let clock = 1_700_000_000_000;
  const selectModelCalls = [];
  const cancelCalls = [];
  let liveMessages = [];
  let liveMessagePolls = 0;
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
              { chat_id: 'oc_p2p_self', name: '张明', p2p_target_type: 'user', p2p_target_id: 'ou_owner' },
              { chat_id: 'oc_p2p_self_noid', name: '张明' },
              { chat_id: 'oc_p2p_namesake', name: '张明' },
            ],
          },
        };
      }
      if (req.path === '/open-apis/im/v1/chats/oc_p2p_self_noid') {
        return { data: { chat_id: 'oc_p2p_self_noid', p2p_target_type: 'user', p2p_target_id: 'ou_owner' } };
      }
      if (req.path === '/open-apis/im/v1/chats/oc_p2p_namesake') {
        return { data: { chat_id: 'oc_p2p_namesake', p2p_target_type: 'user', p2p_target_id: 'ou_other_zhangming' } };
      }
      if (req.path === '/open-apis/im/v1/messages' && req.params?.container_id === 'oc_p2p_live') {
        liveMessagePolls += 1;
        return { data: { items: liveMessages } };
      }
      return { data: { items: [] } };
    },
  });
  env.harness.selectModel = async (sid, sel) => { selectModelCalls.push({ sid, sel }); };
  env.harness.getSessionProjections = async () => ({
    modelSelection: { next: { provider: 'deepseek', model: 'deepseek-reasoner' } },
  });
  env.harness.cancel = async (sid) => { cancelCalls.push(sid); };

  try {
    await env.poller.updateConfig({ enabled: true, directEnabled: true, excludeMuted: false });

    // 1. P2P discovery skips app/bot chats, does NOT persist quiet 0-msg P2P chats, extracts Card 2.0 text,
    //    prunes dormant active P2P, and NEVER prunes suspended P2P chats!
    await env.store.updateChatState('oc_p2p_stale', () => ({
      chatType: 'p2p',
      title: '十天前联系人',
      cursorMs: clock - 10 * 24 * 60 * 60 * 1000,
    }));
    await env.store.updateChatState('oc_p2p_old_suspended', () => ({
      chatType: 'p2p',
      title: '十天前已挂起联系人',
      cursorMs: clock - 10 * 24 * 60 * 60 * 1000,
      suspendedAt: clock - 10 * 24 * 60 * 60 * 1000,
      suspendReason: 'owner_takeover',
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
    assert.ok(env.store.state.chats.oc_p2p_old_suspended?.suspendedAt, 'suspended P2P chat must never be pruned');
    assert.equal(env.store.state.chats.oc_p2p_bot, undefined, 'app/bot P2P must be ignored');
    assert.equal(env.store.state.chats.oc_p2p_self, undefined, 'owner self-P2P must be ignored');
    assert.equal(env.store.state.chats.oc_p2p_self_noid, undefined, 'owner self-P2P without p2p_target_id must be probed & ignored');
    assert.ok(env.store.state.botP2pIds.includes('oc_p2p_self'));
    assert.ok(env.store.state.botP2pIds.includes('oc_p2p_self_noid'));
    assert.equal(env.store.state.botP2pIds.includes('oc_p2p_namesake'), false, 'same-name colleague must NOT be filtered out');
    assert.equal(env.store.state.chats.oc_p2p_quiet, undefined, '0-message P2P must not pollute persistent state');

    // Previously persisted suspended self-P2P entry is pruned immediately & excluded from status/isChatConfigured
    await env.store.updateChatState('oc_p2p_self', () => ({
      chatType: 'p2p',
      title: '张明',
      suspendedAt: clock - 1_000,
      suspendReason: 'owner_initiated',
    }));
    assert.equal(env.store.isChatConfigured('oc_p2p_self'), false);
    assert.equal(env.poller.status().chats.some((c) => c.chatId === 'oc_p2p_self'), false);
    await env.poller.pollOnce({ forceAll: true });
    assert.equal(env.store.state.chats.oc_p2p_self, undefined, 'legacy suspended self-P2P must be pruned on next poll');
    const extracted = env.store.state.chats.oc_p2p_live.pending[0].text;
    assert.ok(extracted.includes('[卡片: 审批通知]'));
    assert.ok(extracted.includes('请尽快确认发布单 #42'));

    // Flush to create Worker session & verify live default worker config sync
    await env.dispatcher.flush('oc_p2p_live');
    const liveSid = env.store.state.chats.oc_p2p_live.sessionId;
    await env.poller.updateConfig({ worker: { reasoningEffort: 'high' } });
    assert.equal(selectModelCalls.length, 1);
    assert.deepEqual(selectModelCalls[0], {
      sid: liveSid,
      sel: { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' },
    });
    assert.equal(env.prompts.length, 1);

    // 2. Owner manually replies at t=+10s -> does NOT cancel active turn; immediately suspends monitoring
    //    and ignores trailing colleague messages in the same batch.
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
        message_id: 'om_col_after_owner',
        create_time: String(1_700_000_030_000),
        msg_type: 'text',
        sender: { id: 'ou_col', sender_type: 'user', sender_name: '活跃同事' },
        body: { content: JSON.stringify({ text: '太好了，那测试环境几点发？' }) },
      },
    ];
    const tookOver = await env.poller.pollOnce({ forceAll: true });
    assert.equal(cancelCalls.length, 0, 'owner takeover must NOT cancel active turns');
    assert.equal(tookOver.queuedMessages, 0, 'messages after owner takeover must NOT be queued');
    assert.equal(env.store.state.chats.oc_p2p_live.pending.length, 0);
    assert.equal(env.store.isChatSuspended('oc_p2p_live'), true);
    assert.equal(env.store.isChatMonitored('oc_p2p_live'), false);
    const liveRow = env.poller.status().chats.find((c) => c.chatId === 'oc_p2p_live');
    assert.equal(liveRow.suspended, true);
    assert.equal(liveRow.suspendedAt, 1_700_000_010_000);
    assert.equal(liveRow.suspendReason, 'owner_takeover');
    assert.equal(liveRow.scheduledAt, null);

    // 3. Even hours later (and with forceAll: true!), suspended chat is completely skipped (0 HTTP polls!)
    clock += 3 * 60 * 60 * 1000;
    const pollsBefore = liveMessagePolls;
    const preResumeMsgs = [
      {
        message_id: 'om_owner_before_resume',
        create_time: String(clock - 500), // 0.5s before resume (inside 1s start_time overlap!)
        msg_type: 'text',
        sender: { id: 'ou_owner', sender_type: 'user', sender_name: '张明' },
        body: { content: JSON.stringify({ text: '挂起期间我发的最后一句' }) },
      },
      {
        message_id: 'om_col_before_resume',
        create_time: String(clock - 200),
        msg_type: 'text',
        sender: { id: 'ou_col', sender_type: 'user', sender_name: '活跃同事' },
        body: { content: JSON.stringify({ text: '挂起期间同事问的旧问题' }) },
      },
    ];
    liveMessages = preResumeMsgs;
    await env.poller.pollOnce({ forceAll: true });
    assert.equal(liveMessagePolls, pollsBefore, 'suspended chat must not issue any message fetch calls');

    // 4. Resume by sessionId (simulating DSH session window action) -> anchors cursor & resumedAt to latest
    //    Feishu server message (`om_col_before_resume` at clock - 200) and records `pendingContextSync`,
    //    so messages created before/at resume never replay or re-suspend!
    await env.poller.resumeChat({ sessionId: liveSid });
    assert.equal(env.store.isChatSuspended('oc_p2p_live'), false);
    assert.equal(env.store.state.chats.oc_p2p_live.resumedAt, clock - 200);
    assert.deepEqual(env.store.state.chats.oc_p2p_live.pendingContextSync, {
      reason: 'resume',
      fromMs: 1_700_000_010_000,
      toMs: clock - 200,
    });
    liveMessages = [
      ...preResumeMsgs,
      {
        message_id: 'om_col_after_resume',
        create_time: String(clock + 1_000),
        msg_type: 'text',
        sender: { id: 'ou_col', sender_type: 'user', sender_name: '活跃同事' },
        body: { content: JSON.stringify({ text: '恢复后的新问题' }) },
      },
    ];
    const afterResume = await env.poller.pollOnce({ forceAll: true });
    assert.equal(env.store.isChatSuspended('oc_p2p_live'), false, 'owner message before resume must NOT re-suspend');
    assert.equal(afterResume.queuedMessages, 1, 'only messages created at/after resume should be queued');
    assert.deepEqual(env.store.state.chats.oc_p2p_live.pending.map((m) => m.messageId), ['om_col_after_resume']);

    // 5. Turning directEnabled=false clears P2P pending and resume() must NOT re-schedule P2P
    await env.poller.updateConfig({ directEnabled: false });
    assert.equal(env.store.state.chats.oc_p2p_live.pending.length, 0);
    assert.equal(env.dispatcher.status('oc_p2p_live').scheduledAt, null);
  } finally {
    await env.cleanup();
  }
  }

  {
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

    // Scheduled flush (force=false) runs pre-flight -> detects Owner reply -> suspends & aborts dispatch!
    const flushRes = await env.dispatcher.flush('oc_blind_win');
    assert.equal(flushRes.dispatched, 0);
    assert.equal(flushRes.skipped, 'suspended');
    assert.equal(env.prompts.length, 0);
    assert.equal(env.store.state.chats.oc_blind_win.pending.length, 0);
    assert.equal(env.store.state.chats.oc_blind_win.suspendedAt, 1_700_000_005_000);
    assert.equal(env.store.state.chats.oc_blind_win.suspendReason, 'owner_takeover');

    // Persisted across restart/reload
    const reloaded = await new AvatarStore({
      configPath: join(env.dir, 'avatar-config.json'),
      statePath: join(env.dir, 'avatar-state.json'),
    }).load();
    assert.equal(reloaded.state.chats.oc_blind_win.suspendedAt, 1_700_000_005_000);
    assert.equal(reloaded.state.chats.oc_blind_win.suspendReason, 'owner_takeover');

    // Explicit resumeChat clears persisted suspension & anchors resumedAt to Feishu server latest message
    await env.poller.resumeChat('oc_blind_win');
    assert.equal(env.store.state.chats.oc_blind_win.suspendedAt, null);
    assert.equal(env.store.state.chats.oc_blind_win.suspendReason, null);
    assert.equal(env.store.state.chats.oc_blind_win.resumedAt, 1_700_000_005_000);
    assert.ok(env.store.state.chats.oc_blind_win.cursorIds.includes('om_owner_manual'));
  } finally {
    await env.cleanup();
  }
  }

  {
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

    const suspendedAt = env.store.state.chats.oc_think_guard.suspendedAt;
    assert.equal(suspendedAt, 1_700_000_008_000);
    assert.equal(res.suspendedAt, suspendedAt);
    publish({ type: 'turn/end' });
    publish({ type: 'turn/start' });
    publishPrompt(manualSource);
    publishPrompt({ kind: 'runtime-context' });

    const sent = await send('测试环境已就绪');
    assert.equal(sent.ok, true);
    assert.equal(sent.msgType, 'interactive');
    assert.equal(sendApiCalls, 1);
    assert.equal(env.store.state.chats.oc_think_guard.suspendedAt, suspendedAt);
    assert.equal(env.dispatcher.isSelfMessage('oc_think_guard', 'om_manual_card'), true);

    publish({ type: 'turn/end' });
    assert.equal(env.dispatcher.isManualTurn(session), false);
  } finally {
    await env.cleanup();
  }
  }
});

test('avatar resume & suspend reasons: owner_initiated vs owner_takeover/manual, locking, and clock anchoring', async () => {
  {
  let clock = 1_700_000_000_000;
  let releasePoll;
  let holdFirstAsc = true;
  let latestServerItem = null;
  let ascItems = [];
  const descCalls = [];
  const env = await setupAvatarEnv({
    nowFn: () => clock,
    requestImpl: async (req) => {
      if (req.path !== '/open-apis/im/v1/messages') return { data: { items: [] } };
      if (req.params?.sort_type === 'ByCreateTimeDesc') {
        descCalls.push(req.params);
        return { data: { items: latestServerItem ? [latestServerItem] : [] } };
      }
      if (holdFirstAsc) {
        holdFirstAsc = false;
        await new Promise((resolve) => { releasePoll = resolve; });
      }
      return { data: { items: ascItems } };
    },
  });

  try {
    await env.poller.addGroup({ chatId: 'oc_race', title: '竞态群', mode: 'all' });
    await env.poller.updateConfig({ enabled: true, excludeMuted: false });

    // 1. Concurrent resumeChat while #pollChat is suspended mid-HTTP-await containing an older owner msg
    const oldOwnerMsg = {
      message_id: 'om_old_owner',
      create_time: String(clock + 1_000),
      msg_type: 'text',
      sender: { id: 'ou_owner', sender_type: 'user' },
      body: { content: JSON.stringify({ text: '旧消息' }) },
    };
    ascItems = [oldOwnerMsg];
    latestServerItem = oldOwnerMsg;
    const pollPromise = env.poller.pollOnce({ forceAll: true });
    while (!releasePoll) await new Promise((r) => setImmediate(r));
    const resumePromise = env.poller.resumeChat('oc_race');
    releasePoll();
    await Promise.all([pollPromise, resumePromise]);
    assert.equal(env.store.isChatSuspended('oc_race'), false, 'resumeChat must win after locked poll finishes');
    assert.equal(descCalls[0].page_size, 1);

    // 2. Direct resumedAt bump mid-HTTP-await -> #pollChat recomputes effectiveFloor after await
    holdFirstAsc = true;
    ascItems = [{
      message_id: 'om_stale_owner_2',
      create_time: String(clock + 2_000),
      msg_type: 'text',
      sender: { id: 'ou_owner', sender_type: 'user' },
      body: { content: JSON.stringify({ text: '恢复前的消息' }) },
    }];
    releasePoll = null;
    const poll2 = env.poller.pollOnce({ forceAll: true });
    while (!releasePoll) await new Promise((r) => setImmediate(r));
    await env.store.updateChatState('oc_race', () => ({ resumedAt: clock + 3_000 }));
    releasePoll();
    await poll2;
    assert.equal(env.store.isChatSuspended('oc_race'), false, 'recomputed effectiveFloor must drop pre-resume owner msg');

    // 3. Fast local clock (+5s ahead of Feishu server): suspendChat must NOT bump cursorMs to skewed local clock,
    //    and resumeChat anchors to server message so colleague message 1s later is NOT dropped.
    const serverT = 1_700_000_010_000;
    clock = serverT + 5_000; // local clock 5s fast!
    await env.store.updateChatState('oc_race', () => ({ cursorMs: serverT, resumedAt: serverT }));
    await env.poller.suspendChat('oc_race');
    assert.equal(env.store.state.chats.oc_race.cursorMs, serverT, 'suspendChat must not bump cursorMs to local now');
    latestServerItem = {
      message_id: 'om_srv_anchor_fast',
      create_time: String(serverT + 500),
      msg_type: 'text',
      deleted: true, // even deleted messages carry authoritative server create_time
      sender: { id: 'ou_owner', sender_type: 'user' },
      body: { content: '{}' },
    };
    await env.poller.resumeChat('oc_race');
    assert.equal(env.store.state.chats.oc_race.resumedAt, serverT + 500);
    // Manual suspend local clock (serverT+5000) > server anchor (serverT+500): fromMs clamped cleanly
    assert.equal(env.store.state.chats.oc_race.pendingContextSync.fromMs, serverT);
    assert.equal(env.store.state.chats.oc_race.pendingContextSync.toMs, serverT + 500);
    ascItems = [
      latestServerItem,
      {
        message_id: 'om_col_fast_ok',
        create_time: String(serverT + 1_500), // still 3.5s behind local clock!
        msg_type: 'text',
        sender: { id: 'ou_col', sender_type: 'user', sender_name: '同事' },
        body: { content: JSON.stringify({ text: '快时钟不能丢我' }) },
      },
    ];
    const rFast = await env.poller.pollOnce({ forceAll: true });
    assert.equal(rFast.queuedMessages, 1);

    // 4. Slow local clock (-5s behind Feishu server): resumeChat anchors to server owner msg so next poll won't re-suspend.
    const srvLate = 1_700_000_050_000;
    clock = srvLate - 5_000; // local clock 5s slow!
    await env.poller.suspendChat('oc_race');
    const ownerDuringSuspend = {
      message_id: 'om_owner_srv_late',
      create_time: String(srvLate),
      msg_type: 'text',
      sender: { id: 'ou_owner', sender_type: 'user' },
      body: { content: JSON.stringify({ text: '慢时钟下挂起期发言' }) },
    };
    latestServerItem = ownerDuringSuspend;
    await env.poller.resumeChat('oc_race');
    assert.equal(env.store.state.chats.oc_race.resumedAt, srvLate);
    ascItems = [ownerDuringSuspend];
    await env.poller.pollOnce({ forceAll: true });
    assert.equal(env.store.isChatSuspended('oc_race'), false, 'slow local clock must not re-suspend on anchored owner msg');

    // 5. Fallback to local now when chat history returns empty, and preservePending option (P2-4)
    clock = 1_700_000_100_000;
    latestServerItem = null;
    await env.store.updateChatState('oc_race', () => ({
      suspendedAt: clock - 1_000,
      suspendReason: 'manual',
    }));
    await env.poller.resumeChat('oc_race');
    assert.equal(env.store.state.chats.oc_race.resumedAt, clock);

    await env.store.updateChatState('oc_race', () => ({
      pending: [{
        messageId: 'om_keep_1',
        createTimeMs: clock + 10,
        senderId: 'ou_col',
        senderName: '同事',
        senderType: 'user',
        msgType: 'text',
        text: '保留待发',
        imageKeys: [],
      }],
      firstPendingAt: clock + 10,
    }));
    await env.poller.resumeChat('oc_race', { preservePending: true });
    assert.equal(env.store.state.chats.oc_race.pending.length, 1);
  } finally {
    await env.cleanup();
  }
  }

  {
  let clock = 1_700_000_000_000;
  const DAY = 24 * 60 * 60 * 1000;
  let activeP2p = [
    { chat_id: 'oc_init', name: '新同事甲' },
    { chat_id: 'oc_same_batch', name: '新同事乙' },
  ];
  const msgMap = {
    oc_init: [{
      message_id: 'om_oi_1',
      create_time: String(clock + 1_000),
      msg_type: 'text',
      sender: { id: 'ou_owner', sender_type: 'user' },
      body: { content: JSON.stringify({ text: '你好，方便聊一下吗' }) },
    }],
    oc_same_batch: [
      {
        message_id: 'om_sb_col',
        create_time: String(clock + 1_000),
        msg_type: 'text',
        sender: { id: 'ou_col', sender_type: 'user' },
        body: { content: JSON.stringify({ text: '有个问题请教' }) },
      },
      {
        message_id: 'om_sb_own',
        create_time: String(clock + 2_000),
        msg_type: 'text',
        sender: { id: 'ou_owner', sender_type: 'user' },
        body: { content: JSON.stringify({ text: '说吧' }) },
      },
    ],
    oc_grp_first: [{
      message_id: 'om_gf_own',
      create_time: String(clock + 1_000),
      msg_type: 'text',
      sender: { id: 'ou_owner', sender_type: 'user' },
      body: { content: JSON.stringify({ text: '群里同步下' }) },
    }],
  };
  const env = await setupAvatarEnv({
    nowFn: () => clock,
    requestImpl: async (req) => {
      if (req.path === '/open-apis/im/v1/chats' && req.params?.types === 'p2p') {
        return { data: { items: activeP2p } };
      }
      if (req.path === '/open-apis/im/v1/messages') {
        if (req.params?.sort_type === 'ByCreateTimeDesc') return { data: { items: [] } };
        return { data: { items: msgMap[req.params.container_id] ?? [] } };
      }
      return { data: { items: [] } };
    },
  });
  try {
    await env.poller.addGroup({ chatId: 'oc_grp_first', title: '新建群', mode: 'all' });
    await env.poller.addGroup({ chatId: 'oc_grp_manual', title: '手动群', mode: 'all' });
    await env.poller.updateConfig({ enabled: true, directEnabled: true, excludeMuted: false });
    await env.poller.suspendChat('oc_grp_manual');

    await env.poller.pollOnce({ forceAll: true });
    assert.equal(env.store.state.chats.oc_init.suspendReason, AVATAR_SUSPEND_REASONS.OWNER_INITIATED);
    assert.equal(env.store.state.chats.oc_same_batch.suspendReason, AVATAR_SUSPEND_REASONS.OWNER_TAKEOVER);
    assert.equal(env.store.state.chats.oc_grp_first.suspendReason, AVATAR_SUSPEND_REASONS.OWNER_TAKEOVER);
    assert.equal(env.store.state.chats.oc_grp_manual.suspendReason, AVATAR_SUSPEND_REASONS.MANUAL);

    const st = env.poller.status();
    assert.equal(st.takeoverCount, 2);
    assert.equal(st.manualSuspendedCount, 1);
    assert.equal(st.ownerInitiatedCount, 1);
    assert.equal(st.suspendedCount, 3, 'suspendedCount must exclude owner_initiated');

    // Default resumeAllSuspended skips owner_initiated
    const rDefault = await env.poller.resumeAllSuspended();
    assert.equal(rDefault.resumedCount, 3);
    assert.equal(env.store.isChatSuspended('oc_init'), true);

    // Explicit includeOwnerInitiated resumes it
    const rAll = await env.poller.resumeAllSuspended({ includeOwnerInitiated: true });
    assert.equal(rAll.resumedCount, 1);
    assert.equal(env.store.isChatSuspended('oc_init'), false);

    // Pruning: 10d owner_initiated kept; 15d owner_initiated pruned outside Top-30; 30d takeover/manual protected
    activeP2p = [];
    await env.store.updateChatState('oc_oi_10d', () => ({
      chatType: 'p2p', cursorMs: clock - 10 * DAY, suspendedAt: clock - 10 * DAY, suspendReason: 'owner_initiated',
    }));
    await env.store.updateChatState('oc_oi_15d', () => ({
      chatType: 'p2p', cursorMs: clock - 15 * DAY, suspendedAt: clock - 15 * DAY, suspendReason: 'owner_initiated',
    }));
    await env.store.updateChatState('oc_tk_30d', () => ({
      chatType: 'p2p', cursorMs: clock - 30 * DAY, suspendedAt: clock - 30 * DAY, suspendReason: 'owner_takeover',
    }));
    await env.store.updateChatState('oc_mn_30d', () => ({
      chatType: 'p2p', cursorMs: clock - 30 * DAY, suspendedAt: clock - 30 * DAY, suspendReason: 'manual',
    }));
    await env.poller.pollOnce({ forceAll: true });
    assert.ok(env.store.state.chats.oc_oi_10d, '10d owner_initiated should remain');
    assert.equal(env.store.state.chats.oc_oi_15d, undefined, '15d dormant owner_initiated outside Top-30 should be pruned');
    assert.ok(env.store.state.chats.oc_tk_30d, 'owner_takeover must be permanently protected');
    assert.ok(env.store.state.chats.oc_mn_30d, 'manual suspend must be permanently protected');
  } finally {
    await env.cleanup();
  }
  }
});

test('avatar preflight & configured guards: checkSendAllowed, preflightChat, and not_configured rejection', async () => {
  {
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

    // Seed a server ownerSpokeAt 5s AHEAD of local clock (clock skew!) while actively monitored
    await env.store.updateChatState('oc_edge_chat', () => ({
      ownerSpokeAt: clock + 5_000,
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

    // 1. Dispatch records Feishu-server ownerSpokeAt watermark
    const forced = await env.poller.flush('oc_edge_chat');
    assert.equal(forced.dispatched, 1);
    assert.equal(env.store.state.chats.oc_edge_chat.suspendedAt, null);

    // 2. While Worker is thinking, colleague sends a second message `om_e2` (Owner did NOT speak again)
    liveMessages = [{
      message_id: 'om_e2',
      create_time: String(clock + 2_000),
      msg_type: 'text',
      sender: { id: 'ou_col', sender_type: 'user', sender_name: '同事' },
      body: { content: JSON.stringify({ text: '补充一下第二个问题' }) },
    }];

    // 3. Worker calls feishu_im(send):
    //    - Must NOT be blocked by clock skew (old ownerSpokeAt === watermark)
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

    // 4. Manual suspend clears pending and blocks any subsequent automatic send
    await env.poller.suspendChat({ sessionId: forced.sessionId });
    assert.equal(env.store.state.chats.oc_edge_chat.pending.length, 0);
    assert.equal(env.store.state.chats.oc_edge_chat.suspendReason, 'manual');
    const blockedRes = await imTool.execute(
      { action: 'send', identity: 'user', chatId: 'oc_edge_chat', content: '不应发出' },
      { agent: { session: { id: forced.sessionId } } },
    );
    assert.equal(blockedRes.ok, false);
    assert.equal(blockedRes.blocked, true);
    assert.equal(blockedRes.suspendReason, 'manual');
    assert.equal(sendCount, 1);
  } finally {
    await env.cleanup();
  }
  }

  {
  let clock = 1_700_000_000_000;
  let mode = 'ok';
  const env = await setupAvatarEnv({
    nowFn: () => clock,
    requestImpl: async (req) => {
      if (req.path === '/open-apis/im/v1/messages') {
        if (mode === '429') {
          throw new FeishuError({ type: 'rate_limit', subtype: 'throttled', message: 'too many', retryAfterSeconds: 20 });
        }
        if (mode === 'err') {
          throw new Error('socket hang up');
        }
        return { data: { items: [] } };
      }
      return { data: { items: [] } };
    },
  });
  try {
    await env.poller.addGroup({ chatId: 'oc_pf', title: '预检群', mode: 'all' });
    await env.poller.updateConfig({ enabled: true, excludeMuted: false });

    const invalid = await env.poller.preflightChat('');
    assert.equal(invalid.status, 'skipped');
    assert.equal(invalid.reason, 'invalid_chat');

    const unmonitored = await env.poller.preflightChat('oc_unknown');
    assert.equal(unmonitored.status, 'skipped');
    assert.equal(unmonitored.reason, 'not_monitored');

    const okRes = await env.poller.preflightChat('oc_pf');
    assert.equal(okRes.status, 'ok');
    assert.equal(okRes.ok, true);
    assert.equal(okRes.skipped, false);
    assert.equal(okRes.lastSuccessPollAt, clock);
    assert.equal(env.poller.getLastSuccessPollAt('oc_pf'), clock);

    clock += 5_000;
    mode = 'err';
    const errRes = await env.poller.preflightChat('oc_pf');
    assert.equal(errRes.status, 'error');
    assert.equal(errRes.ok, false);
    assert.equal(errRes.reason, 'poll_failed');
    assert.match(errRes.error, /socket hang up/);
    assert.equal(errRes.lastSuccessPollAt, clock - 5_000, 'error must preserve previous lastSuccessPollAt');

    mode = '429';
    const rlRes = await env.poller.preflightChat('oc_pf');
    assert.equal(rlRes.status, 'backoff');
    assert.equal(rlRes.reason, 'rate_limit');
    assert.equal(rlRes.retryAfterMs, 20_000);
    assert.equal(rlRes.backoffUntil, clock + 20_000);

    clock += 5_000;
    mode = 'ok';
    const boRes = await env.poller.preflightChat('oc_pf');
    assert.equal(boRes.status, 'backoff');
    assert.equal(boRes.reason, 'backoff');
    assert.equal(boRes.retryAfterMs, 15_000);

    clock += 20_000;
    await env.poller.suspendChat('oc_pf');
    const suspRes = await env.poller.preflightChat('oc_pf');
    assert.equal(suspRes.status, 'skipped');
    assert.equal(suspRes.reason, 'suspended');
    assert.equal(suspRes.suspended, true);

    await env.poller.resumeChat('oc_pf');
    env.core.setOwner('');
    const noAuth = await env.poller.preflightChat('oc_pf');
    assert.equal(noAuth.status, 'skipped');
    assert.equal(noAuth.reason, 'user_not_authorized');
  } finally {
    await env.cleanup();
  }
  }

  {
  let clock = 1_700_000_000_000;
  let releasePoll;
  const env = await setupAvatarEnv({
    nowFn: () => clock,
    requestImpl: async (req) => {
      if (req.path === '/open-apis/im/v1/messages' && req.params?.container_id === 'oc_rm_race') {
        await new Promise((r) => { releasePoll = r; });
        return {
          data: {
            items: [{
              message_id: 'om_after_rm',
              create_time: String(clock + 1_000),
              msg_type: 'text',
              sender: { id: 'ou_col', sender_type: 'user', sender_name: '同事' },
              body: { content: JSON.stringify({ text: '移除期间的消息' }) },
            }],
          },
        };
      }
      return { data: { items: [] } };
    },
  });
  try {
    await env.poller.addGroup({ chatId: 'oc_rm', title: '待移除群', mode: 'all' });
    await env.poller.updateConfig({ enabled: true, directEnabled: true, excludeMuted: false });
    await env.store.updateChatState('oc_rm', () => ({ sessionId: 'sess_rm_grp' }));
    await env.store.updateChatState('oc_p2p_off', () => ({
      chatType: 'p2p',
      title: '私聊同事',
      sessionId: 'sess_p2p_off',
      suspendedAt: clock,
      suspendReason: 'owner_takeover',
    }));

    await env.poller.removeGroup('oc_rm');
    const stRm = env.poller.sessionStatus('sess_rm_grp');
    assert.equal(stRm.isAvatarSession, true);
    assert.equal(stRm.configured, false);
    assert.equal(stRm.enabled, false);
    assert.equal(stRm.chat.configured, false);

    await assert.rejects(() => env.poller.suspendChat({ sessionId: 'sess_rm_grp' }), (e) => e.code === 'not_configured');
    await assert.rejects(() => env.poller.resumeChat({ sessionId: 'sess_rm_grp' }), (e) => e.code === 'not_configured');

    // Re-adding advances cursorMs & restores configured=true
    clock += 60_000;
    await env.poller.addGroup({ chatId: 'oc_rm', title: '待移除群', mode: 'all' });
    assert.equal(env.poller.sessionStatus('sess_rm_grp').configured, true);
    assert.equal(env.store.state.chats.oc_rm.cursorMs, clock);

    // Disabling directEnabled refuses suspend/resume and skips P2P in resumeAllSuspended
    await env.poller.updateConfig({ directEnabled: false });
    assert.equal(env.poller.sessionStatus('sess_p2p_off').configured, false);
    await assert.rejects(() => env.poller.suspendChat('oc_p2p_off'), (e) => e.code === 'not_configured');
    await assert.rejects(() => env.poller.resumeChat('oc_p2p_off'), (e) => e.code === 'not_configured');
    const allRes = await env.poller.resumeAllSuspended();
    assert.equal(allRes.resumedCount, 0);
    assert.equal(env.store.isChatSuspended('oc_p2p_off'), true);

    // Concurrent removeGroup while poll is mid-await must not resurrect pending state
    await env.poller.addGroup({ chatId: 'oc_rm_race', title: '并发移除群', mode: 'all' });
    const p = env.poller.pollOnce({ forceAll: true });
    while (!releasePoll) await new Promise((r) => setImmediate(r));
    const rmP = env.poller.removeGroup('oc_rm_race');
    releasePoll();
    await Promise.all([p, rmP]);
    assert.equal(env.store.state.chats.oc_rm_race, undefined);
  } finally {
    await env.cleanup();
  }
  }
});

test('avatar recent context fetch, session recovery, and retry backoff', async () => {
  {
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
  }

  {
  let clock = 1_700_000_000_000;
  let throw429 = false;
  const raw = [];
  for (let i = 1; i <= 25; i += 1) {
    raw.push({
      message_id: `om_h_${i}`,
      create_time: String(clock + i * 1_000),
      msg_type: 'text',
      sender: { id: i % 5 === 0 ? 'ou_owner' : 'ou_col', sender_type: 'user', sender_name: i % 5 === 0 ? '张明' : '同事' },
      body: { content: JSON.stringify({ text: `msg ${i}` }) },
    });
  }
  raw.push({ message_id: 'om_del', create_time: String(clock + 26_000), deleted: true, msg_type: 'text', sender: { id: 'ou_col' }, body: { content: '{}' } });
  raw.push({ message_id: 'om_sys', create_time: String(clock + 27_000), msg_type: 'system', sender: { id: 'sys' }, body: { content: '{}' } });

  const env = await setupAvatarEnv({
    nowFn: () => clock,
    requestImpl: async (req) => {
      if (throw429) {
        throw new FeishuError({ type: 'rate_limit', subtype: 'throttled', message: '429', retryAfterSeconds: 15 });
      }
      assert.equal(req.params.sort_type, 'ByCreateTimeDesc');
      return { data: { items: [...raw].reverse() } };
    },
  });
  try {
    const res = await env.poller.fetchRecentMessages('oc_hist', {
      limit: 20,
      excludeIds: ['om_h_25'],
    });
    assert.equal(res.ok, true);
    assert.equal(res.messages.length, 20);
    assert.equal(res.messages[0].messageId, 'om_h_5');
    assert.equal(res.messages[19].messageId, 'om_h_24');
    assert.equal(res.messages[0].isOwner, true);
    assert.equal(res.messages[1].isOwner, false);

    // Filtered window [fromMs, toMs]
    const win = await env.poller.fetchRecentMessages('oc_hist', {
      limit: 20,
      fromMs: clock + 10_000,
      toMs: clock + 12_000,
    });
    assert.deepEqual(win.messages.map((m) => m.messageId), ['om_h_10', 'om_h_11', 'om_h_12']);

    // 429 records backoff and returns structured failure
    throw429 = true;
    const failRes = await env.poller.fetchRecentMessages('oc_hist');
    assert.equal(failRes.ok, false);
    assert.equal(failRes.rateLimited, true);
    assert.deepEqual(failRes.messages, []);
    assert.equal(env.poller.status().backoffUntil, clock + 15_000);
  } finally {
    await env.cleanup();
  }
  }
});

test('avatar & worker-session: reserved feishu-control preset and cross-model reasoningEffort resolution', async () => {
  const env = await setupAvatarEnv();
  try {
    await assert.rejects(
      () => env.poller.updateConfig({ worker: { agentPreset: CONTROL_PRESET_ID } }),
      (e) => e.code === 'reserved_preset',
    );
    await assert.rejects(
      () => env.poller.updateChatWorker('oc_guard', { agentPreset: CONTROL_PRESET_ID }),
      (e) => e.code === 'reserved_preset',
    );
    await assert.rejects(
      () => env.store.updateConfig((prev) => ({
        ...prev,
        worker: { ...prev.worker, agentPreset: CONTROL_PRESET_ID },
      })),
      (e) => e.code === 'reserved_preset',
    );
    await assert.rejects(
      () => env.store.updateConfig((prev) => ({
        ...prev,
        chatWorkers: { oc_guard: { agentPreset: CONTROL_PRESET_ID } },
      })),
      (e) => e.code === 'reserved_preset',
    );

    // provisionWorkerSession rejects feishu-control unless allowControlPreset: true
    await assert.rejects(
      () => provisionWorkerSession({
        harness: env.harness,
        worker: { agentPreset: CONTROL_PRESET_ID },
        title: '非法业务会话',
      }),
      (e) => e.code === 'reserved_preset',
    );
    const createdArgs = [];
    const customHarness = {
      ...env.harness,
      createSession: async (opts) => {
        createdArgs.push(opts);
        return 'ctrl_sess_1';
      },
    };
    const ctrlSid = await provisionWorkerSession({
      harness: customHarness,
      worker: { agentPreset: CONTROL_PRESET_ID },
      title: '飞书总控',
      allowControlPreset: true,
    });
    assert.equal(ctrlSid, 'ctrl_sess_1');
    assert.equal(createdArgs[0].agentPreset, CONTROL_PRESET_ID);

    // resolveEffectiveWorker strips feishu-control (falls through to valid lower layer, else null)
    assert.equal(resolveEffectiveWorker({ agentPreset: CONTROL_PRESET_ID }, { agentPreset: 'standard' }).agentPreset, 'standard');
    assert.equal(resolveEffectiveWorker({ agentPreset: CONTROL_PRESET_ID }).agentPreset, null);
    // Switching to a different model does NOT leak the lower layer's reasoningEffort; same model / effort-only override still inherits
    assert.equal(
      resolveEffectiveWorker(
        { model: { provider: 'deepseek', model: 'deepseek-chat' } },
        { model: { provider: 'deepseek', model: 'deepseek-reasoner' }, reasoningEffort: 'high' },
      ).reasoningEffort,
      null,
    );
    assert.equal(
      resolveEffectiveWorker(
        { model: { provider: 'deepseek', model: 'deepseek-reasoner' } },
        { model: { provider: 'deepseek', model: 'deepseek-reasoner' }, reasoningEffort: 'high' },
      ).reasoningEffort,
      'high',
    );
    assert.equal(
      resolveEffectiveWorker(
        { reasoningEffort: 'medium' },
        { model: { provider: 'deepseek', model: 'deepseek-reasoner' }, reasoningEffort: 'high' },
      ).reasoningEffort,
      'medium',
    );

    // Hand-edited avatar-config.json strips feishu-control on load without crashing
    const cfgPath = join(env.dir, 'avatar-config.json');
    await writeFile(cfgPath, JSON.stringify({
      version: 1,
      worker: { agentPreset: CONTROL_PRESET_ID, permissionPreset: 'workspace-write' },
      chatWorkers: { oc_guard: { agentPreset: CONTROL_PRESET_ID } },
    }), 'utf8');
    const reloaded = await new AvatarStore({
      configPath: cfgPath,
      statePath: join(env.dir, 'avatar-state.json'),
    }).load();
    assert.equal(reloaded.config.worker.agentPreset, null);
    assert.equal(reloaded.config.worker.permissionPreset, 'workspace-write');
    assert.equal(reloaded.config.chatWorkers.oc_guard, undefined);
  } finally {
    await env.cleanup();
  }
});
