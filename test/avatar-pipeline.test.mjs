import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { AppConfigStore } from '../src/core/store.js';
import { FeishuError } from '../src/core/errors.js';
import {
  AvatarDispatcher,
  AvatarStore,
  UserAvatarPoller,
} from '../src/connectors/index.js';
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
    assert.ok(env.prompts[0].parts[0].text.includes('发版时间定了吗'));
    assert.equal(env.prompts[0].parts[1].type, 'image');
    assert.equal(env.prompts[0].parts[1].mediaType, 'image/png');

    // Context injected ONLY for Avatar Worker session
    assert.equal(env.dispatcher.contextForSession('unrelated_session'), '');
    const ctxText = env.dispatcher.contextForSession('avatar_sess_1');
    assert.ok(ctxText.includes('## Feishu Session Context (Personal Avatar)'));
    assert.ok(ctxText.includes('- Channel: P2P · 李四 (`oc_p2p_active`)'));
    assert.ok(ctxText.includes('- Owner: `ou_owner`'));
    assert.ok(ctxText.includes('`feishu-avatar`'));
    assert.ok(ctxText.includes('`feishu-im-reply`'));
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
        throw new FeishuError({ type: 'rate_limit', subtype: 'rate_limited', message: '429', retryAfterSeconds: 45 });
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

test('avatar: streams replies as interactive AI cards, respects [NO_REPLY], and falls back to post+PUT', async () => {
  const apiCalls = [];
  let failInteractive = false;
  const env = await setupAvatarEnv({
    requestImpl: async (req) => {
      apiCalls.push(req);
      if (req.method === 'POST' && req.path === '/open-apis/im/v1/messages') {
        if (failInteractive && req.body?.msg_type === 'interactive') {
          throw new Error('interactive not allowed');
        }
        return { data: { message_id: `om_stream_${apiCalls.length}` } };
      }
      return { data: {} };
    },
  });

  try {
    await env.store.updateChatState('oc_p2p_stream', () => ({
      chatType: 'p2p',
      title: '王五',
      pending: [{
        messageId: 'om_in_1',
        createTimeMs: 1_700_000_001_000,
        senderId: 'ou_wang',
        senderName: '王五',
        senderType: 'user',
        msgType: 'text',
        text: '下午两点开会吗？',
        imageKeys: [],
      }],
      firstPendingAt: 1_700_000_001_000,
    }));

    // 1. Streaming card flow (interactive POST + final PATCH + self message recorded in recentIds)
    await env.dispatcher.flush('oc_p2p_stream');
    env.dispatcher.dispatchAssistantStream({ session: { id: 'avatar_sess_1' } }, { type: 'chunk', chunk: { type: 'text-delta', text: '两点准时开，' } });
    env.dispatcher.dispatchAssistantStream({ session: { id: 'avatar_sess_1' } }, { type: 'chunk', chunk: { type: 'text-delta', text: '会议室在 302。' } });
    env.dispatcher.dispatchSessionEvent({ id: 'avatar_sess_1' }, { type: 'turn/end' });
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(apiCalls.length, 2);
    assert.equal(apiCalls[0].method, 'POST');
    assert.equal(apiCalls[0].identity, 'user');
    assert.equal(apiCalls[0].body.msg_type, 'interactive');
    assert.ok(apiCalls[0].body.content.includes('▍'));
    assert.equal(apiCalls[1].method, 'PATCH');
    assert.equal(apiCalls[1].identity, 'user');
    assert.ok(apiCalls[1].body.content.includes('两点准时开，会议室在 302。'));
    assert.equal(apiCalls[1].body.content.includes('▍'), false);
    assert.ok(env.store.state.chats.oc_p2p_stream.recentIds.includes('om_stream_1'));

    // 2. [NO_REPLY] suppresses all outbound messages
    apiCalls.length = 0;
    await env.store.updateChatState('oc_p2p_stream', () => ({
      pending: [{ messageId: 'om_in_2', createTimeMs: 1_700_000_005_000, senderId: 'ou_wang', senderName: '王五', senderType: 'user', msgType: 'text', text: '好的', imageKeys: [] }],
      firstPendingAt: 1_700_000_005_000,
    }));
    await env.dispatcher.flush('oc_p2p_stream');
    env.dispatcher.dispatchAssistantStream({ session: { id: 'avatar_sess_1' } }, { type: 'chunk', chunk: { type: 'text-delta', text: '[NO_' } });
    env.dispatcher.dispatchAssistantStream({ session: { id: 'avatar_sess_1' } }, { type: 'chunk', chunk: { type: 'text-delta', text: 'REPLY]' } });
    env.dispatcher.dispatchSessionEvent({ id: 'avatar_sess_1' }, { type: 'turn/end' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(apiCalls.length, 0);

    // 3. Interactive failure falls back cleanly to post + PUT
    failInteractive = true;
    await env.store.updateChatState('oc_p2p_stream', () => ({
      pending: [{ messageId: 'om_in_3', createTimeMs: 1_700_000_010_000, senderId: 'ou_wang', senderName: '王五', senderType: 'user', msgType: 'text', text: '文档发我下', imageKeys: [] }],
      firstPendingAt: 1_700_000_010_000,
    }));
    await env.dispatcher.flush('oc_p2p_stream');
    env.dispatcher.dispatchAssistantStream({ session: { id: 'avatar_sess_1' } }, { type: 'chunk', chunk: { type: 'text-delta', text: '已发到群里' } });
    env.dispatcher.dispatchAssistantStream({ session: { id: 'avatar_sess_1' } }, { type: 'chunk', chunk: { type: 'text-delta', text: '了。' } });
    env.dispatcher.dispatchSessionEvent({ id: 'avatar_sess_1' }, { type: 'turn/end' });
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(apiCalls.some((c) => c.method === 'POST' && c.body?.msg_type === 'post'), true);
    assert.equal(apiCalls.some((c) => c.method === 'PUT' && c.body?.msg_type === 'post'), true);
  } finally {
    await env.cleanup();
  }
});
