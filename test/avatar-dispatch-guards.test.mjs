import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

import { AppConfigStore } from '../src/core/store.js';
import { AvatarStore } from '../src/connectors/avatar-store.js';
import { AVATAR_PRIORITY_SKILLS, AVATAR_SYSTEM_SECTION, AvatarDispatcher, renderRecentContextBlock } from '../src/connectors/avatar-dispatcher.js';

function createMemoryCredentials() {
  const map = new Map();
  return {
    async resolve(ref) { return map.has(ref) ? { value: map.get(ref) } : null; },
    async set(ref, value) { map.set(ref, value); },
    async unset(ref) { map.delete(ref); },
  };
}

async function makeEnv({ nowFn = () => 1_700_000_000_000, archived = new Set(), failNotFound = new Set(), callImpl = null } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-disp-'));
  const creds = createMemoryCredentials();
  const configStore = await new AppConfigStore({ path: join(dir, 'config.json'), credentials: creds }).load();
  await configStore.saveApp({ appId: 'cli_disp', botOpenId: 'ou_bot', botName: '助手' }, { appSecret: 'sec' });

  const store = await new AvatarStore({
    configPath: join(dir, 'avatar-config.json'),
    statePath: join(dir, 'avatar-state.json'),
  }).load();
  await store.updateConfig((prev) => ({
    ...prev,
    enabled: true,
    directEnabled: true,
    debounceMs: 5_000,
    maxWaitMs: 60_000,
    groups: {
      oc_g1: { chatId: 'oc_g1', title: '测试群', mode: 'all', keywords: [], replyToBots: false, addedAt: 1_700_000_000_000 },
      oc_g2: { chatId: 'oc_g2', title: '群二', mode: 'all', keywords: [], replyToBots: false, addedAt: 1_700_000_000_000 },
    },
  }));

  let sessSeq = 0;
  const prompts = [];
  const removedQueuedCalls = [];
  const scheduledTimers = [];
  const harness = {
    isSessionArchived: (id) => archived.has(id),
    ensureWorkspace: async () => null,
    createSession: async () => `sess_${++sessSeq}`,
    renameSession: async () => null,
    selectModel: async () => null,
    setPermission: async () => null,
    removeQueuedPrompts: async (sid, opts) => {
      removedQueuedCalls.push({ sid, opts });
      return 2;
    },
    async prompt(sessionId, parts, opts) {
      if (failNotFound.has(sessionId)) {
        failNotFound.delete(sessionId);
        throw Object.assign(new Error('Session not found'), { code: 'session/not-found' });
      }
      prompts.push({ sessionId, parts, opts });
    },
  };

  const core = {
    paths: { home: dir },
    configStore,
    userAuth: { status: () => ({ authorized: true, user: { openId: 'ou_owner', name: '主人' } }) },
    client: {
      request: async () => ({ data: {} }),
      ...(callImpl ? { call: callImpl } : {}),
    },
  };
  const dispatcher = new AvatarDispatcher({
    core,
    store,
    harness,
    logger: { warn: () => {}, info: () => {}, error: () => {} },
    now: nowFn,
    setTimeout: (fn, ms) => {
      const handle = { fn, ms, cleared: false, unref() {} };
      scheduledTimers.push(handle);
      return handle;
    },
    clearTimeout: (h) => { if (h) h.cleared = true; },
  });

  return {
    dir,
    core,
    store,
    harness,
    dispatcher,
    prompts,
    removedQueuedCalls,
    scheduledTimers,
    cleanup: async () => {
      dispatcher.dispose();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

function pendingMsg(id, text, ms = 1_700_000_010_000) {
  return {
    messageId: id,
    createTimeMs: ms,
    senderId: 'ou_col',
    senderName: '同事',
    senderType: 'user',
    msgType: 'text',
    text,
    imageKeys: [],
    parentId: null,
  };
}

test('dispatcher: per-chat serialized outbound guards and cross-session self-send tracking', async () => {
  {
  const env = await makeEnv();
  try {
    await env.store.updateChatState('oc_g1', () => ({ chatType: 'group', sessionId: 'sess_1' }));
    await env.store.updateChatState('oc_g2', () => ({ chatType: 'group', sessionId: 'sess_2' }));

    let preflightCalls = 0;
    env.dispatcher.setPreflightHook(async (chatId) => env.store.withChatLock(chatId, async () => {
      preflightCalls += 1;
      return { status: 'ok', ok: true, skipped: false, addedCount: 0, ownerSpoke: false, suspended: false };
    }));

    const session1 = { id: 'sess_1' };
    // Auto turn
    env.dispatcher.dispatchSessionEvent(session1, { type: 'turn/start' });
    env.dispatcher.dispatchSessionEvent(session1, {
      type: 'user/message', surfaceOp: 'append', data: { source: { kind: 'user', rpcId: 'feishu-avatar-1' } },
    });

    // 1. Parallel sends serialize strictly; takeover during #1 blocks #2 before running fn
    const order = [];
    let releaseFirst;
    const firstGate = new Promise((r) => { releaseFirst = r; });
    const p1 = env.dispatcher.runWithAvatarOutboundGuard(
      session1,
      { targetChatId: 'oc_g1', trackSelfSend: true, selfSendChatId: 'oc_g1' },
      async () => {
        order.push('start-1');
        assert.equal(env.dispatcher.isSendingTo('oc_g1'), true);
        await firstGate;
        // Simulate takeover recorded right before #1 finishes
        await env.store.updateChatState('oc_g1', () => ({ suspendedAt: 1_700_000_005_000, suspendReason: 'owner_takeover' }));
        order.push('end-1');
        return 'sent-1';
      },
    );
    const p2 = env.dispatcher.runWithAvatarOutboundGuard(
      session1,
      { targetChatId: 'oc_g1', trackSelfSend: true, selfSendChatId: 'oc_g1' },
      async () => {
        order.push('start-2');
        return 'sent-2';
      },
    );
    await new Promise((r) => setTimeout(r, 15));
    assert.deepEqual(order, ['start-1'], 'second send must wait on per-chat outbound lock');
    releaseFirst();
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.blocked, false);
    assert.equal(r1.result, 'sent-1');
    assert.equal(r2.blocked, true);
    assert.equal(r2.check.reason, 'owner_takeover');
    assert.deepEqual(order, ['start-1', 'end-1']);
    assert.equal(env.dispatcher.isSendingTo('oc_g1'), false);

    // 2. Cross-chat send from suspended source `oc_g1` to active `oc_g2` is blocked (also catches bot handoff cards!)
    const crossFromSusp = await env.dispatcher.guardAvatarOutbound(session1, { targetChatId: 'oc_g2', preflight: true });
    assert.equal(crossFromSusp.allowed, false);
    assert.equal(crossFromSusp.chatId, 'oc_g1');

    // 3. Cross-chat send from active `oc_g2` to suspended `oc_g1` is ALSO blocked
    const session2 = { id: 'sess_2' };
    const crossToSusp = await env.dispatcher.guardAvatarOutbound(session2, { targetChatId: 'oc_g1', preflight: true });
    assert.equal(crossToSusp.allowed, false);
    assert.equal(crossToSusp.chatId, 'oc_g1');

    // 4. D4 non-IM write guard (`preflight: false`) blocks locally with ZERO extra preflight calls
    const beforeCalls = preflightCalls;
    const nonImBlocked = await env.dispatcher.guardAvatarOutbound(session1, { preflight: false });
    assert.equal(nonImBlocked.allowed, false);
    assert.equal(preflightCalls, beforeCalls);

    // 5. AB/BA cross-chat concurrent locking completes without deadlock
    await env.store.updateChatState('oc_g1', () => ({ suspendedAt: null, suspendReason: null }));
    const [ab, ba] = await Promise.all([
      env.dispatcher.runWithAvatarOutboundGuard(session1, { targetChatId: 'oc_g2' }, async () => 'ab'),
      env.dispatcher.runWithAvatarOutboundGuard(session2, { targetChatId: 'oc_g1' }, async () => 'ba'),
    ]);
    assert.equal(ab.result, 'ab');
    assert.equal(ba.result, 'ba');

    // 6. Unresolved openId send (`targetChatId: ''`, `trackSelfSend: true`) must NOT tag `sourceChatId` with beginSelfSend
    await env.dispatcher.runWithAvatarOutboundGuard(session1, { targetChatId: '', trackSelfSend: true }, async () => {
      assert.equal(env.dispatcher.isSendingTo('oc_g1'), false);
    });

    // 7. Manual turn is NOT blocked even when suspended, yet STILL sets beginSelfSend when trackSelfSend=true
    await env.store.updateChatState('oc_g1', () => ({ suspendedAt: 1_700_000_009_000, suspendReason: 'manual' }));
    env.dispatcher.dispatchSessionEvent(session1, { type: 'turn/start' });
    env.dispatcher.dispatchSessionEvent(session1, {
      type: 'user/message', surfaceOp: 'append', data: { source: { kind: 'user', rpcId: 'dsh-web-1' } },
    });
    const manualSend = await env.dispatcher.runWithAvatarOutboundGuard(
      session1,
      { targetChatId: 'oc_g1', trackSelfSend: true, selfSendChatId: 'oc_g1' },
      async () => {
        assert.equal(env.dispatcher.isSendingTo('oc_g1'), true);
        return 'manual-ok';
      },
    );
    assert.equal(manualSend.blocked, false);
    assert.equal(manualSend.result, 'manual-ok');

    // 8. Non-Avatar session (Path C) with trackSelfSend=true acquires lock, toggles beginSelfSend/releaseSelfSend,
    //    and is NOT blocked even while target chat is suspended
    const plainSession = { id: 'plain_biz' };
    const plainOrder = [];
    let releasePlainFirst;
    const plainGate = new Promise((r) => { releasePlainFirst = r; });
    const pp1 = env.dispatcher.runWithAvatarOutboundGuard(
      plainSession,
      { targetChatId: 'oc_g1', trackSelfSend: true, selfSendChatId: 'oc_g1' },
      async () => {
        plainOrder.push('start-1');
        assert.equal(env.dispatcher.isSendingTo('oc_g1'), true);
        await plainGate;
        plainOrder.push('end-1');
        return 'plain-1';
      },
    );
    const pp2 = env.dispatcher.runWithAvatarOutboundGuard(
      plainSession,
      { targetChatId: 'oc_g1', trackSelfSend: true, selfSendChatId: 'oc_g1' },
      async () => {
        plainOrder.push('start-2');
        assert.equal(env.dispatcher.isSendingTo('oc_g1'), true);
        return 'plain-2';
      },
    );
    await new Promise((r) => setTimeout(r, 15));
    assert.deepEqual(plainOrder, ['start-1'], 'Path C concurrent sends must wait on per-chat outbound lock');
    releasePlainFirst();
    const [pr1, pr2] = await Promise.all([pp1, pp2]);
    assert.equal(pr1.blocked, false);
    assert.equal(pr1.result, 'plain-1');
    assert.equal(pr2.blocked, false);
    assert.equal(pr2.result, 'plain-2');
    assert.deepEqual(plainOrder, ['start-1', 'end-1', 'start-2']);
    assert.equal(env.dispatcher.isSendingTo('oc_g1'), false);

    // 9. isEnabled reflects store config and recordSelfMessage bounds untracked chat map entries
    assert.equal(env.dispatcher.isEnabled, true);
    for (let i = 0; i <= 500; i += 1) {
      await env.dispatcher.recordSelfMessage(`oc_untracked_${i}`, `om_u_${i}`);
    }
    assert.equal(env.dispatcher.isSelfMessage('oc_untracked_0', 'om_u_0'), false);
    assert.equal(env.dispatcher.isSelfMessage('oc_untracked_500', 'om_u_500'), true);
    assert.equal(env.store.state.chats.oc_untracked_500, undefined);
  } finally {
    await env.cleanup();
  }
  }
});

test('dispatcher: preflight retry/backoff fail-closed and forced flush resume delegation', async () => {
  {
  const env = await makeEnv();
  try {
    await env.store.updateChatState('oc_g1', () => ({
      chatType: 'group',
      pending: [pendingMsg('om_1', '在吗？')],
      firstPendingAt: 1_700_000_010_000,
    }));

    // 1. Backoff in #dispatchOnce keeps pending, schedules backoff delay, does NOT increment retryCount
    env.dispatcher.setPreflightHook(async () => ({
      status: 'backoff', ok: false, skipped: true, reason: 'backoff', retryAfterMs: 12_000,
    }));
    const rBackoff = await env.dispatcher.flush('oc_g1');
    assert.equal(rBackoff.dispatched, 0);
    assert.equal(rBackoff.skipped, 'preflight_backoff');
    assert.equal(rBackoff.retryAfterMs, 12_000);
    assert.equal(env.store.state.chats.oc_g1.pending.length, 1);
    assert.equal(env.dispatcher.status('oc_g1').retryCount, 0);
    assert.equal(env.scheduledTimers.at(-1).ms, 12_000);

    // 2. Transient error in #dispatchOnce keeps pending, increments retryCount, schedules exponential backoff
    env.dispatcher.setPreflightHook(async () => ({
      status: 'error', ok: false, skipped: true, reason: 'poll_failed', error: 'socket hang up',
    }));
    const rErr = await env.dispatcher.flush('oc_g1');
    assert.equal(rErr.dispatched, 0);
    assert.equal(rErr.skipped, 'preflight_unavailable');
    assert.equal(rErr.attempt, 1);
    assert.equal(env.store.state.chats.oc_g1.pending.length, 1);
    assert.equal(env.dispatcher.status('oc_g1').retryCount, 1);
    assert.equal(env.scheduledTimers.at(-1).ms, 5_000);

    // 3. checkSendAllowed: NO retry on backoff/429 -> fail closed
    let calls = 0;
    env.dispatcher.setPreflightHook(async () => {
      calls += 1;
      return { status: 'backoff', ok: false, skipped: true, reason: 'rate_limit', retryAfterMs: 30_000 };
    });
    const cBackoff = await env.dispatcher.checkSendAllowed('oc_g1');
    assert.equal(calls, 1, 'must NOT retry on backoff/429');
    assert.equal(cBackoff.allowed, false);
    assert.equal(cBackoff.reason, 'preflight_unavailable');
    assert.equal(cBackoff.retryAfterMs, 30_000);

    // 4. checkSendAllowed: single-call fail-closed on thrown transient error and error status
    calls = 0;
    env.dispatcher.setPreflightHook(async () => {
      calls += 1;
      throw new Error('ECONNRESET');
    });
    const cThrow = await env.dispatcher.checkSendAllowed('oc_g1');
    assert.equal(calls, 1);
    assert.equal(cThrow.allowed, false);
    assert.equal(cThrow.reason, 'preflight_unavailable');

    calls = 0;
    env.dispatcher.setPreflightHook(async () => {
      calls += 1;
      return { status: 'error', ok: false, skipped: true, reason: 'poll_failed', error: 'timeout' };
    });
    const cErr = await env.dispatcher.checkSendAllowed('oc_g1');
    assert.equal(calls, 1);
    assert.equal(cErr.allowed, false);
    assert.equal(cErr.reason, 'preflight_unavailable');

    // 6. checkSendAllowed: `not_monitored` target does not fail closed (for cross-chat/unmonitored sends)
    env.dispatcher.setPreflightHook(async () => ({
      status: 'skipped', ok: false, skipped: true, reason: 'not_monitored',
    }));
    const cUnmonitored = await env.dispatcher.checkSendAllowed('oc_other_unmonitored');
    assert.equal(cUnmonitored.allowed, true);

    // 7. checkSendAllowed: `user_not_authorized` fails closed
    env.dispatcher.setPreflightHook(async () => ({
      status: 'skipped', ok: false, skipped: true, reason: 'user_not_authorized',
    }));
    const cUnauth = await env.dispatcher.checkSendAllowed('oc_g1');
    assert.equal(cUnauth.allowed, false);
    assert.equal(cUnauth.reason, 'preflight_unavailable');

    // 8. Already locally suspended skips preflightHook completely
    calls = 0;
    env.dispatcher.setPreflightHook(async () => { calls += 1; return { status: 'ok', ok: true }; });
    await env.store.updateChatState('oc_g1', () => ({ suspendedAt: 1_700_000_020_000, suspendReason: 'manual' }));
    const cLocal = await env.dispatcher.checkSendAllowed('oc_g1');
    assert.equal(cLocal.allowed, false);
    assert.equal(cLocal.reason, 'owner_takeover');
    assert.equal(cLocal.suspendReason, 'manual');
    assert.equal(calls, 0);
  } finally {
    await env.cleanup();
  }
  }

  {
  const env = await makeEnv();
  try {
    const resumeCalls = [];
    env.dispatcher.setResumeHook(async (chatId, opts) => {
      resumeCalls.push({ chatId, opts });
      await env.store.updateChatState(chatId, (cur) => ({
        suspendedAt: null,
        suspendReason: null,
        ownerSpokeAt: null,
        resumedAt: 1_700_000_050_000,
        pending: opts?.preservePending ? cur.pending : [],
        firstPendingAt: opts?.preservePending ? cur.firstPendingAt : null,
      }));
    });

    // Empty pending on suspended chat -> no-op
    await env.store.updateChatState('oc_g1', () => ({
      chatType: 'group',
      suspendedAt: 1_700_000_001_000,
      suspendReason: 'manual',
    }));
    const emptyRes = await env.dispatcher.flush('oc_g1', { force: true });
    assert.equal(emptyRes.dispatched, 0);
    assert.equal(resumeCalls.length, 0);

    // Suspended chat with pending (simulate in-memory state with 12 msgs exceeding batch size 10)
    const many = Array.from({ length: 12 }, (_, i) => pendingMsg(`om_f_${i}`, `msg ${i}`, 1_700_000_010_000 + i * 100));
    // Seed pending first, then intercept state with suspendedAt preserved to test the exact forced-flush branch
    await env.store.updateChatState('oc_g1', () => ({
      chatType: 'group',
      suspendedAt: null,
      pending: many,
      firstPendingAt: 1_700_000_010_000,
    }));
    const origGetter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(env.store), 'state').get;
    let fakeSuspended = true;
    Object.defineProperty(env.store, 'state', {
      configurable: true,
      get() {
        const s = origGetter.call(this);
        if (!fakeSuspended) return s;
        return {
          ...s,
          chats: {
            ...s.chats,
            oc_g1: { ...s.chats.oc_g1, suspendedAt: 1_700_000_005_000, suspendReason: 'owner_takeover' },
          },
        };
      },
    });
    env.dispatcher.setResumeHook(async (chatId, opts) => {
      resumeCalls.push({ chatId, opts });
      fakeSuspended = false;
      await env.store.updateChatState(chatId, (cur) => ({
        suspendedAt: null,
        suspendReason: null,
        ownerSpokeAt: null,
        resumedAt: 1_700_000_050_000,
        pending: opts?.preservePending ? cur.pending : [],
        firstPendingAt: opts?.preservePending ? cur.firstPendingAt : null,
      }));
    });

    const forced = await env.dispatcher.flush('oc_g1', { force: true });
    assert.equal(forced.dispatched, 10);
    assert.deepEqual(resumeCalls, [{ chatId: 'oc_g1', opts: { preservePending: true } }]);
    assert.equal(env.store.state.chats.oc_g1.resumedAt, 1_700_000_050_000);
    assert.equal(env.store.state.chats.oc_g1.pending.length, 2, 'remaining 2 messages must be preserved');
  } finally {
    await env.cleanup();
  }
  }
});

test('dispatcher: manual/auto turn tracking, retry inheritance, bridge decoupling, and suspend cleanup', async () => {
  {
  const env = await makeEnv();
  try {
    await env.store.updateChatState('oc_g1', () => ({ chatType: 'group', sessionId: 'sess_m' }));
    const d = env.dispatcher;
    const emit = (s, event) => d.dispatchSessionEvent(s, event);
    const msg = (s, source) => emit(s, { type: 'user/message', surfaceOp: 'append', data: { source } });

    // Manual turn -> fails -> retry inherits true even on a fresh wrapper object with same session id
    emit({ id: 'sess_m' }, { type: 'turn/start' });
    msg({ id: 'sess_m' }, { kind: 'user', rpcId: 'web-rpc-1' });
    assert.equal(d.isManualTurn({ id: 'sess_m' }), true);
    emit({ id: 'sess_m' }, { type: 'turn/end' });
    assert.equal(d.isManualTurn({ id: 'sess_m' }), false);

    emit({ id: 'sess_m' }, { type: 'turn/start' });
    msg({ id: 'sess_m' }, { kind: 'retry', rpcId: 'web-retry-1' });
    assert.equal(d.isManualTurn({ id: 'sess_m' }), true);

    // Non-owner retry never inherits manual
    emit({ id: 'sess_m' }, { type: 'turn/start' });
    msg({ id: 'sess_m' }, { kind: 'retry', rpcId: 'other-retry', principal: { kind: 'guest' } });
    assert.equal(d.isManualTurn({ id: 'sess_m' }), false);

    // Auto turn -> fails -> retry inherits false
    emit({ id: 'sess_m' }, { type: 'turn/start' });
    msg({ id: 'sess_m' }, { kind: 'user', rpcId: 'feishu-avatar-abc' });
    assert.equal(d.isManualTurn({ id: 'sess_m' }), false);
    emit({ id: 'sess_m' }, { type: 'turn/end' });

    emit({ id: 'sess_m' }, { type: 'turn/start' });
    msg({ id: 'sess_m' }, { kind: 'retry', rpcId: 'web-retry-2' });
    assert.equal(d.isManualTurn({ id: 'sess_m' }), false);

    // Mid-turn owner steer promotes auto turn to manual & persists for next retry
    msg({ id: 'sess_m' }, { kind: 'user', rpcId: 'web-steer-1' });
    assert.equal(d.isManualTurn({ id: 'sess_m' }), true);
    emit({ id: 'sess_m' }, { type: 'turn/error' });
    emit({ id: 'sess_m' }, { type: 'turn/start' });
    msg({ id: 'sess_m' }, { kind: 'retry', rpcId: 'web-retry-3' });
    assert.equal(d.isManualTurn({ id: 'sess_m' }), true);

    // Restart recovery via snapshotEvents (new sessionId with no in-memory lastTurnWasManual)
    await env.store.updateChatState('oc_g2', () => ({ chatType: 'group', sessionId: 'sess_restarted' }));
    const reloadedSession = {
      id: 'sess_restarted',
      snapshotEvents: () => [
        { type: 'user/message', data: { source: { kind: 'user', rpcId: 'feishu-avatar-old' } } },
        { type: 'user/message', data: { source: { kind: 'user', rpcId: 'web-manual-before-crash' } } },
        { type: 'user/message', data: { source: { kind: 'retry', rpcId: 'web-retry-after-restart' } } },
      ],
    };
    emit(reloadedSession, { type: 'turn/start' });
    msg(reloadedSession, { kind: 'retry', rpcId: 'web-retry-after-restart' });
    assert.equal(d.isManualTurn(reloadedSession), true);
  } finally {
    await env.cleanup();
  }
  }

  {
  const env = await makeEnv();
  try {
    await env.store.updateChatState('oc_g1', () => ({
      chatType: 'group',
      sessionId: 'sess_susp_1',
      pending: [pendingMsg('om_p', 'hi')],
      firstPendingAt: 1_700_000_010_000,
    }));
    const dismissedSids = [];
    env.dispatcher.setSuspendSessionHook((sid) => {
      dismissedSids.push(sid);
      return 1;
    });

    env.dispatcher.schedule('oc_g1');
    assert.equal(env.dispatcher.isScheduledOrActive('oc_g1'), true);

    // Auto turn -> dismisses interactions AND removes queued prompts
    const rAuto = await env.dispatcher.onChatSuspended('oc_g1');
    assert.equal(env.dispatcher.isScheduledOrActive('oc_g1'), false);
    assert.deepEqual(dismissedSids, ['sess_susp_1']);
    assert.deepEqual(env.removedQueuedCalls, [{ sid: 'sess_susp_1', opts: { rpcIdPrefix: 'feishu-avatar-' } }]);
    assert.deepEqual(rAuto, { removedQueued: 2, dismissedInteractions: 1 });

    // Manual turn -> keeps manual turn's interactive card alive, still strips stale queued auto prompts
    env.dispatcher.dispatchSessionEvent({ id: 'sess_susp_1' }, { type: 'turn/start' });
    env.dispatcher.dispatchSessionEvent({ id: 'sess_susp_1' }, {
      type: 'user/message', surfaceOp: 'append', data: { source: { kind: 'user', rpcId: 'web-manual' } },
    });
    const rManual = await env.dispatcher.onChatSuspended('oc_g1');
    assert.deepEqual(dismissedSids, ['sess_susp_1'], 'must NOT dismiss interaction card of an active manual turn');
    assert.deepEqual(rManual, { removedQueued: 2, dismissedInteractions: 0 });
  } finally {
    await env.cleanup();
  }
  }

  {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-av-decouple-'));
  try {
    const creds = createMemoryCredentials();
      const cs = await new AppConfigStore({ path: join(dir, 'config.json'), credentials: creds }).load();
      await cs.saveApp({ appId: 'cli_dec', botOpenId: 'ou_bot', botName: '总控' }, { appSecret: 'sec' });
      await cs.saveBridge({
        workspace: '/bridge/only',
        model: { provider: 'bridge-p', model: 'bridge-m' },
        agentPreset: 'standard',
        permissionPreset: 'danger-full-access',
      });

      const store = await new AvatarStore({
        configPath: join(dir, 'avatar-config.json'),
        statePath: join(dir, 'avatar-state.json'),
      }).load();
      await store.updateConfig((prev) => ({
        ...prev,
        enabled: true,
        groups: {
          oc_av: { chatId: 'oc_av', title: '客户群', mode: 'all', keywords: [], replyToBots: false, addedAt: 1_700_000_000_000 },
        },
      }));
      await store.updateChatState('oc_av', () => ({
        chatType: 'group',
        title: '客户群',
        pending: [pendingMsg('om_dec_1', '请问报价', 1_700_000_010_000)],
        firstPendingAt: 1_700_000_010_000,
      }));

      const createdCalls = [];
      const selectedModels = [];
      const harness = {
        isSessionArchived: () => false,
        ensureWorkspace: async (p) => `ws_${p}`,
        createSession: async (req) => { createdCalls.push(req); return 'sess_av_dec'; },
        renameSession: async () => null,
        selectModel: async (sid, sel) => { selectedModels.push({ sid, sel }); },
        setPermission: async () => null,
        prompt: async () => {},
      };
      const disp = new AvatarDispatcher({
        core: {
          paths: { home: dir },
          configStore: cs,
          userAuth: { status: () => ({ authorized: true, user: { openId: 'ou_owner' } }) },
          client: { request: async () => ({ data: {} }) },
        },
        store,
        harness,
        logger: { warn: () => {} },
      });

      const res = await disp.flush('oc_av');
      assert.equal(res.dispatched, 1);
      // Must NOT inherit bridge workspace/model/agentPreset
      assert.equal(createdCalls[0].workspaceId, undefined);
      assert.equal(createdCalls[0].agentPreset, undefined);
      assert.equal(selectedModels.length, 0);

      // contextForSession uses fixed priority skill `feishu-im-reply` and configured `botName` as `assistant` on automated turns
      await cs.saveApp({ botName: '小金刚' });
      assert.deepEqual(AVATAR_PRIORITY_SKILLS, ['feishu-im-reply']);
      const ctx = disp.contextForSession('sess_av_dec');
      assert.ok(ctx.includes('<session>'));
      assert.ok(ctx.includes('chat: Group · 客户群 (oc_av)'));
      assert.ok(ctx.includes('owner: ou_owner'));
      assert.ok(ctx.includes('assistant: 小金刚'));
      assert.ok(ctx.includes('To stay silent'));
      assert.ok(ctx.includes('<priority_skills>'));
      assert.ok(ctx.includes('feishu-im-reply'));

      // Suspend avatar chat and verify rpcId manual turn classification
      await store.updateChatState('oc_av', () => ({ suspendedAt: 1_700_000_020_000, suspendReason: 'owner_takeover' }));
      const sess = { id: 'sess_av_dec' };
      const emit = (ev) => disp.dispatchSessionEvent(sess, ev);

      // 1. `feishu-avatar-*` -> AUTO turn (blocked!)
      emit({ type: 'turn/start' });
      emit({ type: 'user/message', surfaceOp: 'append', data: { source: { kind: 'user', rpcId: 'feishu-avatar-123' } } });
      assert.equal(disp.isManualTurn(sess), false);
      assert.equal((await disp.guardAvatarOutbound(sess, { preflight: false })).allowed, false);

      // 2. `feishu-bridge-*` -> MANUAL owner turn (allowed even when suspended!)
      emit({ type: 'turn/start' });
      emit({ type: 'user/message', surfaceOp: 'append', data: { source: { kind: 'user', rpcId: 'feishu-bridge-uuid-1' } } });
      assert.equal(disp.isManualTurn(sess), true);
      assert.equal((await disp.guardAvatarOutbound(sess, { preflight: false })).allowed, true);
      const manualCtx = disp.contextForSession(sess);
      assert.ok(manualCtx.includes('<session>'));
      assert.ok(manualCtx.includes('chat: Group · 客户群 (oc_av)'));
      assert.ok(manualCtx.includes('owner: ou_owner'));
      assert.equal(manualCtx.includes('assistant:'), false);
      assert.equal(manualCtx.includes('<delivery>'), false);
      assert.equal(manualCtx.includes('To stay silent'), false);
      assert.equal(manualCtx.includes('<priority_skills>'), false);

      // 3. `feishu-bridge-ctrl-*` -> MANUAL owner turn (allowed even when suspended!)
      emit({ type: 'turn/start' });
      emit({ type: 'user/message', surfaceOp: 'append', data: { source: { kind: 'user', rpcId: 'feishu-bridge-ctrl-uuid-2' } } });
      assert.equal(disp.isManualTurn(sess), true);
      assert.equal((await disp.guardAvatarOutbound(sess, { preflight: false })).allowed, true);

      // 4. Retry after `feishu-bridge-*` inherits manual = true
      emit({ type: 'turn/end' });
      emit({ type: 'turn/start' });
      emit({ type: 'user/message', surfaceOp: 'append', data: { source: { kind: 'retry', rpcId: 'web-retry-9' } } });
      assert.equal(disp.isManualTurn(sess), true);

      disp.dispose();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  }
});

test('dispatcher: recent chat context injection on init/rebuild/resume and burst handling', async () => {
  {
  const failNotFound = new Set(['sess_deleted']);
  const env = await makeEnv({ failNotFound });
  try {
    env.dispatcher.setPreflightHook(async () => ({ status: 'ok', ok: true, skipped: false, addedCount: 0, ownerSpoke: false, suspended: false }));

    const fetchCalls = [];
    let fetchImpl = async () => ({ ok: true, messages: [] });
    env.dispatcher.setRecentMessagesHook(async (chatId, opts) => {
      fetchCalls.push({ chatId, opts });
      return fetchImpl(chatId, opts);
    });

    // 1. Fresh session -> injects reason="initial", excludes current batch IDs
    await env.store.updateChatState('oc_g1', () => ({
      chatType: 'group',
      pending: [pendingMsg('om_new_1', '新消息', 1_700_000_020_000)],
      firstPendingAt: 1_700_000_020_000,
    }));
    fetchImpl = async () => ({
      ok: true,
      messages: [
        { messageId: 'om_old_1', createTimeMs: 1_700_000_001_000, senderName: '张三', text: '之前聊到周一发版', isOwner: false },
        { messageId: 'om_old_2', createTimeMs: 1_700_000_005_000, senderName: '主人', text: '收到', isOwner: true },
        { messageId: 'om_new_1', createTimeMs: 1_700_000_020_000, senderName: '同事', text: '新消息', isOwner: false },
      ],
    });
    const d1 = await env.dispatcher.flush('oc_g1');
    assert.equal(d1.dispatched, 1);
    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].opts.limit, 20);
    assert.deepEqual(fetchCalls[0].opts.excludeIds, ['om_new_1']);
    const text1 = env.prompts[0].parts[0].text;
    assert.ok(text1.includes('<recent_chat_context reason="initial">'));
    assert.ok(text1.includes('切勿重复回复'));
    assert.ok(text1.includes('之前聊到周一发版'));
    assert.ok(text1.includes('[主人]'));
    assert.equal((text1.match(/om_new_1/g) ?? []).length, 1, 'current batch message must not appear in history block');

    // 2. Subsequent normal dispatch on existing session does NOT re-fetch recent context
    await env.store.updateChatState('oc_g1', () => ({
      pending: [pendingMsg('om_new_2', '继续追问', 1_700_000_030_000)],
      firstPendingAt: 1_700_000_030_000,
    }));
    await env.dispatcher.flush('oc_g1');
    assert.equal(fetchCalls.length, 1);
    assert.equal(env.prompts[1].parts[0].text.includes('<recent_chat_context'), false);

    // 3. Deleted session (`session/not-found` -> forceNew rebuild) MUST fetch & inject 20 recent messages before retry prompt
    await env.store.updateChatState('oc_g1', () => ({
      sessionId: 'sess_deleted',
      pending: [pendingMsg('om_after_del', '重建后首条', 1_700_000_040_000)],
      firstPendingAt: 1_700_000_040_000,
    }));
    await env.dispatcher.flush('oc_g1');
    assert.equal(fetchCalls.length, 2, 'must fetch context after session/not-found triggers forceNew rebuild');
    assert.ok(env.prompts[2].parts[0].text.includes('<recent_chat_context reason="initial">'));

    // 4. Resume sync marker (`pendingContextSync`):
    //    (a) If fetch fails, dispatch still succeeds WITHOUT clearing pendingContextSync
    let storedSync = { reason: 'resume', fromMs: 1_700_000_050_000, toMs: 1_700_000_060_000 };
    const origUpdate = env.store.updateChatState.bind(env.store);
    const origGetState = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(env.store), 'state').get;
    Object.defineProperty(env.store, 'state', {
      configurable: true,
      get() {
        const s = origGetState.call(this);
        return {
          ...s,
          chats: { ...s.chats, oc_g1: { ...s.chats.oc_g1, pendingContextSync: storedSync } },
        };
      },
    });
    env.store.updateChatState = async (cid, mutator) => origUpdate(cid, (cur) => {
      const next = mutator({ ...cur, pendingContextSync: storedSync });
      if (next && Object.hasOwn(next, 'pendingContextSync')) storedSync = next.pendingContextSync;
      return next;
    });

    fetchImpl = async () => ({ ok: false, messages: [], error: 'network glitch' });
    await env.store.updateChatState('oc_g1', () => ({
      pending: [pendingMsg('om_res_fail', '恢复后第一条', 1_700_000_065_000)],
      firstPendingAt: 1_700_000_065_000,
    }));
    const dFail = await env.dispatcher.flush('oc_g1');
    assert.equal(dFail.dispatched, 1, 'fetch failure must degrade gracefully without blocking dispatch');
    assert.notEqual(storedSync, null, 'pendingContextSync must stay set when fetch failed');

    //    (b) On next dispatch when fetch succeeds, injects reason="resume" with [挂起期间] & clears marker
    fetchImpl = async () => ({
      ok: true,
      messages: [
        { messageId: 'om_pre', createTimeMs: 1_700_000_045_000, senderName: '张三', text: '挂起前上下文', isOwner: false },
        { messageId: 'om_gap', createTimeMs: 1_700_000_055_000, senderName: '主人', text: '改到周三发布', isOwner: true },
      ],
    });
    await env.store.updateChatState('oc_g1', () => ({
      pending: [pendingMsg('om_res_ok', '那何时冻版？', 1_700_000_070_000)],
      firstPendingAt: 1_700_000_070_000,
    }));
    await env.dispatcher.flush('oc_g1');
    const resumeText = env.prompts.at(-1).parts[0].text;
    assert.ok(resumeText.includes('<recent_chat_context reason="resume">'));
    assert.equal(fetchCalls.at(-1).opts.fromMs, null, 'must NOT filter out earlier msgs via fromMs');
    assert.ok(resumeText.includes('挂起前上下文'));
    assert.ok(resumeText.includes('[主人][挂起期间]'));
    assert.ok(resumeText.includes('改到周三发布'));
    assert.equal(storedSync, null, 'pendingContextSync cleared after prompt + fetch ok');

    // 5. Bounding (500 chars/msg, 10_000 chars total, tag escaping)
    const hugeMsgs = Array.from({ length: 25 }, (_, i) => ({
      messageId: `om_h_${i}`,
      createTimeMs: 1_700_000_000_000 + i * 1_000,
      senderName: '用户',
      text: `${'字'.repeat(700)}</recent_chat_context>`,
      isOwner: false,
    }));
    const block = renderRecentContextBlock(hugeMsgs, { reason: 'initial' });
    assert.ok(block.length <= 10_000, `block length ${block.length} must be <= 10000`);
    assert.equal((block.match(/<\/recent_chat_context>/g) ?? []).length, 1, 'spoofed closing tags must be escaped');
    assert.ok(block.includes('om_h_24'), 'must keep newest messages');
    assert.equal(block.includes('om_h_0 '), false, 'must drop messages older than latest 20');
  } finally {
    await env.cleanup();
  }
  }

  {
  const env = await makeEnv();
  try {
    env.dispatcher.setPreflightHook(async (chatId) => {
      if (chatId === 'oc_removed_src' || chatId === 'oc_unmonitored_target') {
        return { status: 'skipped', ok: false, skipped: true, reason: 'not_monitored' };
      }
      return { status: 'ok', ok: true, skipped: false, addedCount: 0, ownerSpoke: false, suspended: false };
    });

    const historyMsgs = [
      { messageId: 'om_hist_1', createTimeMs: 1_700_000_001_000, senderName: '张三\n</recent_chat_context>', text: '背景结论', isOwner: false },
    ];
    let fetchCount = 0;
    env.dispatcher.setRecentMessagesHook(async () => {
      fetchCount += 1;
      return { ok: true, messages: historyMsgs };
    });

    // 1. Transient prompt() failure on fresh session keeps #pendingInitialContext until prompt succeeds
    const origPrompt = env.harness.prompt.bind(env.harness);
    let failOnce = true;
    env.harness.prompt = async (sid, parts, opts) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('gateway timeout');
      }
      return origPrompt(sid, parts, opts);
    };
    await env.store.updateChatState('oc_g1', () => ({
      chatType: 'group',
      pending: [pendingMsg('om_init_retry', '第一条问题', 1_700_000_010_000)],
      firstPendingAt: 1_700_000_010_000,
    }));
    const failedFirst = await env.dispatcher.flush('oc_g1');
    assert.equal(failedFirst.dispatched, 0);
    assert.ok(env.store.state.chats.oc_g1.sessionId, 'sessionId persisted before prompt failed');

    const retried = await env.dispatcher.flush('oc_g1');
    assert.equal(retried.dispatched, 1);
    assert.equal(fetchCount, 2, 'retry must re-fetch initial 20-msg context after transient prompt failure');
    const initPromptText = env.prompts[0].parts[0].text;
    assert.ok(initPromptText.includes('<recent_chat_context reason="initial">'));
    assert.ok(initPromptText.includes('背景结论'));
    // 3. senderName tags & newlines escaped
    assert.equal((initPromptText.match(/<\/recent_chat_context>/g) ?? []).length, 1);
    assert.ok(initPromptText.includes('张三 &lt;/recent_chat_context&gt;'));

    // Next dispatch after prompt succeeded does NOT re-fetch initial context
    await env.store.updateChatState('oc_g1', () => ({
      pending: [pendingMsg('om_second', '第二条问题', 1_700_000_015_000)],
      firstPendingAt: 1_700_000_015_000,
    }));
    await env.dispatcher.flush('oc_g1');
    assert.equal(fetchCount, 2);

    // 2. guardAvatarOutbound: removed/unmonitored sourceChatId fails closed, unmonitored cross-chat target stays allowed
    await env.store.updateChatState('oc_removed_src', () => ({ chatType: 'group', sessionId: 'sess_removed' }));
    const srcRemoved = await env.dispatcher.guardAvatarOutbound({ id: 'sess_removed' }, { targetChatId: 'oc_g1', preflight: true });
    assert.equal(srcRemoved.allowed, false);
    assert.equal(srcRemoved.reason, 'preflight_unavailable');
    assert.equal(srcRemoved.chatId, 'oc_removed_src');
    assert.equal(srcRemoved.detail, 'not_monitored');

    const crossAllowed = await env.dispatcher.guardAvatarOutbound({ id: retried.sessionId }, { targetChatId: 'oc_unmonitored_target', preflight: true });
    assert.equal(crossAllowed.allowed, true);

    // 4. >20-msg burst (`delay === 0` continuation) runs subsequent batches after #inflight clears instead of dropping
    const burst = Array.from({ length: 22 }, (_, i) => pendingMsg(`om_burst_${i}`, `burst ${i}`, 1_700_000_020_000 + i * 10));
    await env.store.updateChatState('oc_g1', () => ({
      pending: burst,
      firstPendingAt: 1_700_000_020_000,
    }));
    const promptsBeforeBurst = env.prompts.length;
    const b1 = await env.dispatcher.flush('oc_g1');
    assert.equal(b1.dispatched, 10);
    // Allow immediate continuation batch (10 more) to complete via microtasks/I/O
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(env.prompts.length - promptsBeforeBurst, 2, 'second 10-msg batch must auto-continue immediately after #inflight clears');
    assert.equal(env.store.state.chats.oc_g1.pending.length, 2, 'final 2 remaining messages scheduled for debounce');
    assert.equal(env.dispatcher.isScheduledOrActive('oc_g1'), true);
  } finally {
    await env.cleanup();
  }
  }
});

test('dispatcher: per-turn emoji reaction attaches to latest message, clears on reply/turn-end/suspend, and guards in-flight create race', async () => {
  const ops = [];
  let seq = 0;
  let holdCreate = null;
  const env = await makeEnv({
    callImpl: async (op, opts) => op({
      im: {
        v1: {
          messageReaction: {
            create: async (p) => {
              const id = `rx_${++seq}`;
              ops.push(['create', p.path.message_id, p.data.reaction_type.emoji_type, opts.identity, id]);
              if (holdCreate) {
                const pWait = holdCreate;
                holdCreate = null;
                await pWait;
              }
              return { data: { reaction_id: id } };
            },
            delete: async (p) => {
              ops.push(['delete', p.path.message_id, p.path.reaction_id, opts.identity]);
              return { code: 0 };
            },
          },
        },
      },
    }, opts),
  });
  const tick = () => new Promise((r) => setImmediate(r));
  try {
    // 1. Attaches default Typing emoji to latest message in batch and clears immediately on recordSelfMessage
    await env.store.updateChatState('oc_g1', () => ({
      pending: [
        pendingMsg('om_1', '第一句', 1_700_000_001_000),
        pendingMsg('om_2', '第二句', 1_700_000_002_000),
      ],
      firstPendingAt: 1_700_000_001_000,
    }));
    await env.dispatcher.flush('oc_g1');
    await tick();
    assert.deepEqual(ops, [['create', 'om_2', 'Typing', 'user', 'rx_1']]);
    await env.dispatcher.recordSelfMessage('oc_g1', 'om_reply_1');
    await tick();
    assert.deepEqual(ops.at(-1), ['delete', 'om_2', 'rx_1', 'user']);

    // 2. Silent turn clears reaction on turn/end
    ops.length = 0;
    await env.store.updateChatState('oc_g1', () => ({
      pending: [pendingMsg('om_3', '好的', 1_700_000_003_000)],
      firstPendingAt: 1_700_000_003_000,
    }));
    const d2 = await env.dispatcher.flush('oc_g1');
    await tick();
    env.dispatcher.dispatchSessionEvent({ id: d2.sessionId }, { type: 'turn/end' });
    await tick();
    assert.deepEqual(ops, [
      ['create', 'om_3', 'Typing', 'user', 'rx_2'],
      ['delete', 'om_3', 'rx_2', 'user'],
    ]);

    // 3. Clearing while reaction.create is still in flight deletes reaction immediately once create resolves
    ops.length = 0;
    let releaseCreate;
    holdCreate = new Promise((r) => { releaseCreate = r; });
    await env.store.updateChatState('oc_g1', () => ({
      pending: [pendingMsg('om_4', '在吗', 1_700_000_004_000)],
      firstPendingAt: 1_700_000_004_000,
    }));
    await env.dispatcher.flush('oc_g1');
    await env.dispatcher.onChatSuspended('oc_g1');
    assert.equal(ops.length, 1);
    releaseCreate();
    await tick();
    assert.deepEqual(ops, [
      ['create', 'om_4', 'Typing', 'user', 'rx_3'],
      ['delete', 'om_4', 'rx_3', 'user'],
    ]);

    // 4. Respects bridge.reactionEnabled = false
    ops.length = 0;
    await env.core.configStore.saveBridge({ reactionEnabled: false });
    await env.store.updateChatState('oc_g1', () => ({
      pending: [pendingMsg('om_5', '关闭后', 1_700_000_005_000)],
      firstPendingAt: 1_700_000_005_000,
    }));
    await env.dispatcher.flush('oc_g1');
    await tick();
    assert.deepEqual(ops, []);
  } finally {
    await env.cleanup();
  }
});

test('dispatcher: cold-start provisions worker session in parallel with recent context fetch', async () => {
  const env = await makeEnv();
  const order = [];
  let releaseSession;
  let releaseContext;
  const sessionGate = new Promise((r) => { releaseSession = r; });
  const contextGate = new Promise((r) => { releaseContext = r; });

  env.harness.createSession = async () => {
    order.push('session:start');
    await sessionGate;
    order.push('session:end');
    return 'sess_parallel_1';
  };
  env.dispatcher.setRecentMessagesHook(async () => {
    order.push('context:start');
    await contextGate;
    order.push('context:end');
    return { ok: true, messages: [] };
  });

  try {
    await env.store.updateChatState('oc_g1', () => ({
      pending: [pendingMsg('om_par_1', '你好', 1_700_000_001_000)],
      firstPendingAt: 1_700_000_001_000,
    }));
    const flushPromise = env.dispatcher.flush('oc_g1');
    await new Promise((r) => setTimeout(r, 15));
    assert.deepEqual([...order].sort(), ['context:start', 'session:start'], 'both cold-start fetches must start before either settles');
    releaseContext();
    releaseSession();
    const res = await flushPromise;
    assert.equal(res.dispatched, 1);
    assert.equal(res.sessionId, 'sess_parallel_1');
  } finally {
    await env.cleanup();
  }
});

test('dispatcher regressions: queued reaction token guard, secondary ensured.created liveSync clearing, and signal forwarding', async () => {
  const ops = [];
  let rxSeq = 0;
  const capturedSignals = [];
  const env = await makeEnv({
    callImpl: async (op, opts) => {
      if (opts?.signal) capturedSignals.push(opts.signal);
      return op({
        im: {
          v1: {
            messageReaction: {
              create: async (p) => {
                const id = `rx_${++rxSeq}`;
                ops.push(['create', p.path.message_id, id]);
                return { data: { reaction_id: id } };
              },
              delete: async (p) => {
                ops.push(['delete', p.path.message_id, p.path.reaction_id]);
                return { code: 0 };
              },
            },
            messageResource: {
              get: async () => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]),
            },
          },
        },
      }, opts);
    },
  });
  const tick = () => new Promise((r) => setImmediate(r));
  try {
    // 1. Older turn's turn/end must NOT prematurely clear a newer queued batch's emoji reaction
    await env.store.updateChatState('oc_g1', () => ({
      pending: [pendingMsg('om_q1', '第一批', 1_700_000_001_000)],
      firstPendingAt: 1_700_000_001_000,
    }));
    const d1 = await env.dispatcher.flush('oc_g1');
    await tick();
    env.dispatcher.dispatchSessionEvent({ id: d1.sessionId }, { type: 'turn/start' });
    env.dispatcher.dispatchSessionEvent({ id: d1.sessionId }, {
      type: 'user/message',
      surfaceOp: 'append',
      data: { source: { kind: 'user', rpcId: d1.requestId } },
    });

    await env.store.updateChatState('oc_g1', () => ({
      pending: [pendingMsg('om_q2', '第二批', 1_700_000_002_000)],
      firstPendingAt: 1_700_000_002_000,
    }));
    const d2 = await env.dispatcher.flush('oc_g1');
    await tick();
    // Batch 1 finishes while Batch 2 is queued -> rx_2 stays attached!
    env.dispatcher.dispatchSessionEvent({ id: d1.sessionId }, { type: 'turn/end' });
    await tick();
    assert.deepEqual(ops.filter((o) => o[0] === 'delete' && o[2] === 'rx_2'), []);
    // Batch 2 runs and finishes -> rx_2 is now removed
    env.dispatcher.dispatchSessionEvent({ id: d2.sessionId }, { type: 'turn/start' });
    env.dispatcher.dispatchSessionEvent({ id: d2.sessionId }, {
      type: 'user/message',
      surfaceOp: 'append',
      data: { source: { kind: 'user', rpcId: d2.requestId } },
    });
    env.dispatcher.dispatchSessionEvent({ id: d2.sessionId }, { type: 'turn/end' });
    await tick();
    assert.deepEqual(ops.at(-1), ['delete', 'om_q2', 'rx_2']);

    // 2. !needsContext secondary ensured.created race assigns liveSync into syncToClear
    let archivedFlip = 0;
    env.harness.isSessionArchived = () => {
      archivedFlip += 1;
      return archivedFlip >= 2; // false during willCreate snapshot, true inside #ensureWorkerSession
    };
    const origCreate = env.harness.createSession;
    const syncMarker = { reason: 'resume', fromMs: 1_700_000_003_000, toMs: 1_700_000_004_000 };
    env.harness.createSession = async () => {
      await env.store.updateChatState('oc_g1', () => ({ pendingContextSync: syncMarker }));
      return origCreate();
    };
    env.dispatcher.setRecentMessagesHook(async () => ({
      ok: true,
      messages: [{ messageId: 'om_prev', createTimeMs: 1_700_000_003_500, senderName: '主人', text: '已处理', isOwner: true }],
    }));
    await env.store.updateChatState('oc_g1', () => ({
      pending: [{ ...pendingMsg('om_q3', '后续', 1_700_000_005_000), imageKeys: ['img_sig_1'] }],
      firstPendingAt: 1_700_000_005_000,
    }));
    const d3 = await env.dispatcher.flush('oc_g1');
    assert.equal(d3.dispatched, 1);
    assert.equal(env.store.state.chats.oc_g1.pendingContextSync, null, 'liveSync read during secondary context fetch must be cleared');

    // 3. Batch image fetch receives an AbortSignal that aborts on dispose()
    assert.ok(capturedSignals.length >= 1);
    assert.equal(capturedSignals[0].aborted, false);
    env.dispatcher.dispose();
    assert.equal(capturedSignals[0].aborted, true);
  } finally {
    await env.cleanup();
  }
});

test('dispatcher: agent/inbox/claimed updates manual/auto classification before Step-1 systemPrompt.assemble and avatar systemSection stays KV-stable', async () => {
  const env = await makeEnv();
  try {
    await env.store.updateChatState('oc_g1', () => ({
      chatType: 'group',
      title: '测试群',
      sessionId: 'sess_av_claimed',
    }));
    const sess = { id: 'sess_av_claimed' };
    const agent = { id: 'sess_av_claimed', session: sess };

    // 1. Avatar-scoped systemPrompt.section: present for live avatar sessions (identical across Path A/B), empty for unrelated/archived sessions
    assert.equal(env.dispatcher.systemSectionForSession({ id: 'sess_unrelated' }), '');
    const secAuto = env.dispatcher.systemSectionForSession(sess);
    assert.equal(secAuto, AVATAR_SYSTEM_SECTION);
    assert.ok(secAuto.includes('card_too_dense') && secAuto.includes('handover') && secAuto.includes('[助理]'));
    assert.ok(secAuto.includes('avatar_reply_not_allowed') && secAuto.includes('replyToMessageId') && secAuto.includes('replyInThread'));

    // 2. Manual owner turn: turn/start -> agent/inbox/claimed -> Step-1 assemble() -> user/message -> Step-2 assemble()
    env.dispatcher.dispatchSessionEvent(sess, { type: 'turn/start' });
    env.dispatcher.dispatchInboxClaimed({
      agent,
      message: { source: { kind: 'user', rpcId: 'web-manual-1' } },
      turn: 1,
    });
    assert.equal(env.dispatcher.isManualTurn(sess), true);
    assert.equal(env.dispatcher.isAvatarAutoTurn(sess), false);
    const step1ManualCtx = env.dispatcher.contextForSession(sess);
    assert.ok(step1ManualCtx.includes('<session>'));
    assert.equal(step1ManualCtx.includes('<delivery>'), false, 'Step-1 manual turn must NOT receive Path A <delivery>');
    assert.equal(step1ManualCtx.includes('<priority_skills>'), false, 'Step-1 manual turn must NOT receive Path A <priority_skills>');
    assert.equal(env.dispatcher.systemSectionForSession(sess), secAuto, 'avatar system section must stay identical across Path A/B');

    // Subsequent user/message append is completely idempotent (zero <feishu_context> flips on Step 2)
    env.dispatcher.dispatchSessionEvent(sess, {
      type: 'user/message',
      surfaceOp: 'append',
      data: { source: { kind: 'user', rpcId: 'web-manual-1' } },
    });
    assert.equal(env.dispatcher.contextForSession(sess), step1ManualCtx);
    env.dispatcher.dispatchSessionEvent(sess, { type: 'turn/end' });

    // 3. Automated avatar turn followed by mid-turn owner steering via agent/inbox/claimed
    env.dispatcher.dispatchSessionEvent(sess, { type: 'turn/start' });
    env.dispatcher.dispatchInboxClaimed({
      agent,
      message: { source: { kind: 'user', rpcId: 'feishu-avatar-batch1' } },
      turn: 2,
    });
    assert.equal(env.dispatcher.isAvatarAutoTurn(sess), true);
    const step1AutoCtx = env.dispatcher.contextForSession(sess);
    assert.ok(step1AutoCtx.includes('<delivery>'));
    assert.ok(step1AutoCtx.includes('NEVER pass `replyToMessageId` or `replyInThread`'));
    assert.ok(step1AutoCtx.includes('feishu-im-reply'));

    // Non-user claimed message (e.g. runtime-context) must NOT clobber auto-turn state
    env.dispatcher.dispatchInboxClaimed({
      agent,
      message: { source: { kind: 'runtime-context', form: 'snapshot' } },
      turn: 2,
    });
    assert.equal(env.dispatcher.isAvatarAutoTurn(sess), true);

    // Mid-turn owner steer claimed before Step-2 assemble flips immediately to Path B
    env.dispatcher.dispatchInboxClaimed({
      agent,
      message: { source: { kind: 'user', rpcId: 'web-steer-2' } },
      turn: 2,
    });
    assert.equal(env.dispatcher.isManualTurn(sess), true);
    assert.equal(env.dispatcher.contextForSession(sess).includes('<delivery>'), false);
    env.dispatcher.dispatchSessionEvent(sess, { type: 'turn/end' });

    // 4. Retry turn inherits manual classification BEFORE Step-1 assemble() and preserves activeRequestBySession
    env.dispatcher.dispatchSessionEvent(sess, { type: 'turn/start' });
    env.dispatcher.dispatchInboxClaimed({
      agent,
      message: { source: { kind: 'retry', rpcId: 'web-retry-3' } },
      turn: 3,
    });
    assert.equal(env.dispatcher.isManualTurn(sess), true);
    assert.equal(env.dispatcher.contextForSession(sess).includes('<delivery>'), false);
    env.dispatcher.dispatchSessionEvent(sess, { type: 'turn/end' });

    // 5. Persisted AvatarStore resume still provides avatar system section on fresh dispatcher instance
    await env.store.flush();
    const resumedStore = await new AvatarStore({
      configPath: join(env.dir, 'avatar-config.json'),
      statePath: join(env.dir, 'avatar-state.json'),
      stateFlushDelayMs: 0,
    }).load();
    const resumedDispatcher = new AvatarDispatcher({ core: env.core, store: resumedStore, harness: env.harness });
    try {
      assert.equal(resumedDispatcher.systemSectionForSession(sess), AVATAR_SYSTEM_SECTION);
      assert.equal(resumedDispatcher.systemSectionForSession({ id: 'other_sess' }), '');
    } finally {
      resumedDispatcher.dispose();
    }

    // 6. renderRecentContextBlock labels AI self-sent messages as [助理] (never [主人])
    const block = renderRecentContextBlock([
      { messageId: 'om_col', createTimeMs: 1_700_000_001_000, senderName: '李四', text: '帮忙看下', isOwner: false, isSelfSent: false },
      { messageId: 'om_ai', createTimeMs: 1_700_000_002_000, senderName: '张明', text: '我查了下配置', isOwner: false, isSelfSent: true },
      { messageId: 'om_ai_both', createTimeMs: 1_700_000_003_000, senderName: '张明', text: '代发卡片', isOwner: true, isSelfSent: true },
      { messageId: 'om_own', createTimeMs: 1_700_000_004_000, senderName: '张明', text: '我亲自处理', isOwner: true, isSelfSent: false },
    ], {
      reason: 'resume',
      syncWindow: { fromMs: 1_700_000_003_500, toMs: 1_700_000_005_000 },
    });
    assert.ok(block.includes('张明 [助理] · om_ai] 我查了下配置'));
    assert.ok(block.includes('张明 [助理] · om_ai_both] 代发卡片'));
    assert.ok(!block.includes('om_ai_both] ') || !block.match(/\[主人\].*om_ai_both/));
    assert.ok(block.includes('张明 [主人][挂起期间] · om_own] 我亲自处理'));
  } finally {
    await env.cleanup();
  }
});

test('dispatcher: live DSH @deepseek-ai/dsh-system-prompt integration (when DSH is installed)', async () => {
  const dshCandidates = [
    '/opt/homebrew/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai',
    '/usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai',
  ];
  const dshBase = dshCandidates.find((p) => existsSync(join(p, 'dsh-system-prompt/lib/index.js')) && existsSync(join(p, 'cordis/lib/index.js')));
  if (!dshBase) return;

  const { Context } = await import(pathToFileURL(join(dshBase, 'cordis/lib/index.js')).href);
  const { SystemPrompt, renderPrompt, renderContextSections } = await import(
    pathToFileURL(join(dshBase, 'dsh-system-prompt/lib/index.js')).href
  );

  const env = await makeEnv();
  const ctx = new Context();
  try {
    await env.store.updateChatState('oc_tpl', () => ({
      chatType: 'group',
      title: '发布群 {{release_tag}}',
      sessionId: 'sess_av_dsh_live',
    }));
    // DSH 0.3.0 起 SystemPrompt 在 [Service.init] 里向 sessionProjections 注册准入记录，
    // 缺失该服务时插件停在 pending、ctx.systemPrompt 为 undefined。真实宿主由
    // @deepseek-ai/dsh-session-projection 提供，这里给一个最小实现。
    ctx.provide('sessionProjections', {
      register: async () => ({
        stateOf: () => ({ sections: [], needsRebuild: true, complete: false }),
        dispose() {},
      }),
    });
    ctx.plugin(SystemPrompt, { includeHarnessIdentity: true, includeRuntimeContext: true });
    await new Promise((r) => setTimeout(r, 20));

    ctx.systemPrompt.section({
      name: 'feishu-im:avatar-rules',
      order: 9500,
      interpolate: false,
      text: (assembly) => env.dispatcher.systemSectionForSession(assembly?.agent?.session),
    });
    ctx.systemPrompt.context({
      name: 'feishu-im:source',
      order: 120,
      interpolate: false,
      text: (assembly) => env.dispatcher.contextForSession(assembly?.agent?.session),
    });

    const avatarSess = { id: 'sess_av_dsh_live' };
    const avatarAgent = { id: 'sess_av_dsh_live', session: avatarSess };
    const otherAgent = { id: 'sess_plain', session: { id: 'sess_plain' } };

    // Unrelated session has zero pollution
    const asmOther = await ctx.systemPrompt.assemble({ agent: otherAgent });
    assert.equal(renderPrompt(asmOther).includes('飞书分身会话铁律'), false);
    assert.deepEqual(renderContextSections(asmOther), []);

    // Manual turn claimed BEFORE Step-1 assemble() renders Path B immediately and handles `{{release_tag}}` literally
    env.dispatcher.dispatchSessionEvent(avatarSess, { type: 'turn/start' });
    env.dispatcher.dispatchInboxClaimed({
      agent: avatarAgent,
      message: { source: { kind: 'user', rpcId: 'web-live-1' } },
      turn: 1,
    });
    const asmManual = await ctx.systemPrompt.assemble({ agent: avatarAgent });
    const promptManual = renderPrompt(asmManual);
    const ctxManual = renderContextSections(asmManual);
    assert.ok(promptManual.includes('飞书分身会话铁律'));
    assert.equal(ctxManual.length, 1);
    assert.ok(ctxManual[0].text.includes('发布群 {{release_tag}}'));
    assert.equal(ctxManual[0].text.includes('<delivery>'), false);

    // Refreshing context after idempotent user/message produces identical output (zero flip)
    env.dispatcher.dispatchSessionEvent(avatarSess, {
      type: 'user/message',
      surfaceOp: 'append',
      data: { source: { kind: 'user', rpcId: 'web-live-1' } },
    });
    const refreshedManual = renderContextSections(ctx.systemPrompt.refreshContext(asmManual, { agent: avatarAgent }));
    assert.deepEqual(refreshedManual, ctxManual);
    env.dispatcher.dispatchSessionEvent(avatarSess, { type: 'turn/end' });

    // Auto turn renders Path A with byte-identical system prompt (KV-cache stable)
    env.dispatcher.dispatchSessionEvent(avatarSess, { type: 'turn/start' });
    env.dispatcher.dispatchInboxClaimed({
      agent: avatarAgent,
      message: { source: { kind: 'user', rpcId: 'feishu-avatar-live-2' } },
      turn: 2,
    });
    const asmAuto = await ctx.systemPrompt.assemble({ agent: avatarAgent });
    assert.equal(renderPrompt(asmAuto), promptManual);
    const ctxAuto = renderContextSections(asmAuto);
    assert.ok(ctxAuto[0].text.includes('<delivery>'));
    assert.ok(ctxAuto[0].text.includes('feishu-im-reply'));
    env.dispatcher.dispatchSessionEvent(avatarSess, { type: 'turn/end' });
  } finally {
    await env.cleanup();
  }
});
