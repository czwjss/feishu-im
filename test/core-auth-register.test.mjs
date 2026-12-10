import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import {
  AppConfigStore,
  CONFIG_VERSION,
  CONTROL_PRESET_ID,
  resolveAdmin,
  resolveAdminOpenId,
  resolvePaths,
} from '../src/core/store.js';
import { createCoreRuntime } from '../src/core/index.js';
import { AppRegistrationService } from '../src/core/app-register.js';
import { UserAuthService, UserTokenStore } from '../src/core/auth-user.js';
import { FeishuError } from '../src/core/errors.js';

function createMemoryCredentials() {
  const map = new Map();
  return {
    map,
    async resolve(ref) { return map.has(ref) ? { value: map.get(ref) } : null; },
    async set(ref, value) { map.set(ref, value); },
    async unset(ref) { map.delete(ref); },
  };
}

test('app-register: wraps SDK registerApp, syncs 21 domains, stores secret in credentials only', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-reg-'));
  const creds = createMemoryCredentials();
  const configStore = await new AppConfigStore({ path: join(dir, 'config.json'), credentials: creds }).load();

  let finishScan;
  let capturedOpts = null;
  let registeredCalled = false;

  const reg = new AppRegistrationService({
    configStore,
    fetchImpl: async () => { throw new Error('offline'); },
    qrCodeImpl: async (url) => `data:image/png;base64,${Buffer.from(url).toString('base64')}`,
    onRegistered: async () => { registeredCalled = true; },
    registerAppImpl: (opts) => {
      capturedOpts = opts;
      opts.onQRCodeReady({ url: 'https://open.feishu.cn/page/cli?user_code=ABC', expireIn: 300 });
      return new Promise((resolve) => { finishScan = resolve; });
    },
  });

  try {
    const started = await reg.begin({ preset: 'all' });
    assert.equal(started.state, 'pending');
    assert.equal(capturedOpts.domain, 'accounts.feishu.cn');
    assert.equal(started.qrUrl, 'https://open.feishu.cn/page/cli?user_code=ABC');
    assert.ok(started.qrDataUrl.startsWith('data:image/png;base64,'));
    assert.equal(started.addonsSummary.tenantScopes, 9);
    assert.ok(started.addonsSummary.userScopes >= 220);
    assert.equal(started.addonsSummary.events, 1);
    assert.equal(started.addonsSummary.callbacks, 1);
    assert.ok(capturedOpts.addons.scopes.tenant.includes('cardkit:card:write'));
    assert.deepEqual(capturedOpts.addons.events.items.tenant, ['im.message.receive_v1']);

    finishScan({
      client_id: 'cli_new_app',
      client_secret: 'sec_super_secret',
      user_info: { tenant_brand: 'lark', open_id: 'ou_123' },
    });

    // Wait a tick for async persistence
    for (let i = 0; i < 20 && reg.status().state === 'pending'; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }

    assert.equal(reg.status().state, 'succeeded');
    assert.equal(registeredCalled, true);
    assert.equal(configStore.app.appId, 'cli_new_app');
    assert.equal(configStore.app.brand, 'lark');
    assert.equal(configStore.app.adminOpenId, 'ou_123', 'QR registration should seed adminOpenId when empty');
    assert.equal(await configStore.resolveSecret(), 'sec_super_secret');

    const rawConfig = await readFile(join(dir, 'config.json'), 'utf8');
    assert.ok(!rawConfig.includes('sec_super_secret'));
    const parsedConfig = JSON.parse(rawConfig);
    assert.equal(parsedConfig.version, CONFIG_VERSION);
    assert.equal('access' in parsedConfig.app, false);
    assert.equal('respondToBotMessages' in parsedConfig.app, false);
    assert.equal('boundSkills' in parsedConfig.app, false);
    assert.equal(parsedConfig.bridge.enabled, true);
    assert.equal('boundSkills' in parsedConfig, false);

    // Re-registering the SAME appId preserves an explicit manual adminOpenId
    await configStore.saveApp({ adminOpenId: 'ou_manual_admin' });
    await reg.begin({ preset: 'all', appId: 'cli_new_app' });
    finishScan({
      client_id: 'cli_new_app',
      client_secret: 'sec_super_secret_2',
      user_info: { tenant_brand: 'lark', open_id: 'ou_other_scanner' },
    });
    for (let i = 0; i < 20 && reg.status().state === 'pending'; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.equal(configStore.app.adminOpenId, 'ou_manual_admin');

    // Registering a DIFFERENT appId replaces adminOpenId (open_id is per-app scoped)
    await reg.begin({ preset: 'all' });
    finishScan({
      client_id: 'cli_second_app',
      client_secret: 'sec_second',
      user_info: { tenant_brand: 'feishu', open_id: 'ou_second_owner' },
    });
    for (let i = 0; i < 20 && reg.status().state === 'pending'; i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.equal(configStore.app.adminOpenId, 'ou_second_owner');
  } finally {
    reg.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

test('auth-user: Device Flow login, local scope pre-flight, coalesced loss-proof refresh', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-auth-'));
  const creds = createMemoryCredentials();
  const configStore = await new AppConfigStore({ path: join(dir, 'config.json'), credentials: creds }).load();
  await configStore.saveApp({ appId: 'cli_u1', brand: 'feishu' }, { appSecret: 'sec_u1' });
  const tokenStore = await new UserTokenStore({ path: join(dir, 'user-token.json'), credentials: creds }).load();

  let nowMs = 1_700_000_000_000;
  let pollCount = 0;
  let refreshHttpCount = 0;

  const mockFetch = async (url, init) => {
    if (url.endsWith('/oauth/v1/device_authorization')) {
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            device_code: 'dev_001',
            user_code: 'CODE-1',
            verification_uri_complete: 'https://accounts.feishu.cn/verify?code=CODE-1',
            expires_in: 240,
            interval: 2,
          });
        },
      };
    }
    if (url.endsWith('/oauth/v3/token')) {
      const body = new URLSearchParams(init.body);
      const grantType = body.get('grant_type');
      if (grantType === 'urn:ietf:params:oauth:grant-type:device_code') {
        pollCount += 1;
        return {
          ok: true,
          status: 200,
          async text() {
            if (pollCount === 1) return JSON.stringify({ error: 'authorization_pending' });
            return JSON.stringify({
              access_token: 'u-initial-access',
              refresh_token: 'ur-initial-refresh',
              expires_in: 7200,
              refresh_token_expires_in: 2592000,
              scope: 'offline_access im:message:readonly',
            });
          },
        };
      }
      if (grantType === 'refresh_token') {
        refreshHttpCount += 1;
        assert.equal(body.get('refresh_token'), 'ur-initial-refresh');
        // Simulate slightly slow network to verify concurrent coalescing & non-cancellation
        await new Promise((r) => setTimeout(r, 30));
        return {
          ok: true,
          status: 200,
          async text() {
            return JSON.stringify({
              access_token: 'u-rotated-access',
              refresh_token: 'ur-rotated-refresh',
              expires_in: 7200,
              refresh_token_expires_in: 2592000,
              scope: 'offline_access im:message:readonly',
            });
          },
        };
      }
    }
    if (url.endsWith('/open-apis/authen/v1/user_info')) {
      return {
        ok: true,
        async json() {
          return { data: { name: '张三', open_id: 'ou_zhangsan', email: 'zs@example.com' } };
        },
      };
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  const auth = new UserAuthService({
    configStore,
    tokenStore,
    fetchImpl: mockFetch,
    qrCodeImpl: async () => 'data:image/png;base64,QR',
    now: () => nowMs,
  });

  try {
    // 1. Save initial token via simulated fast login check (or direct store + refresh)
    await tokenStore.save({
      appId: 'cli_u1',
      accessToken: 'u-initial-access',
      refreshToken: 'ur-initial-refresh',
      accessTokenExpiresAt: nowMs + 7200_000,
      refreshTokenExpiresAt: nowMs + 2592000_000,
      scope: 'offline_access im:message:readonly',
      user: { name: '张三', openId: 'ou_zhangsan' },
      authorizedAt: new Date(nowMs).toISOString(),
    });

    // Verify plaintext token is NOT written to user-token.json
    const rawMeta = await readFile(join(dir, 'user-token.json'), 'utf8');
    assert.ok(!rawMeta.includes('u-initial-access'));
    assert.ok(!rawMeta.includes('ur-initial-refresh'));

    // 2. Local scope pre-flight rejects missing scope without network hit
    await assert.rejects(
      () => auth.getValidAccessToken({ requiredScopes: ['docx:document:write_only'] }),
      (e) => e instanceof FeishuError && e.subtype === 'user_scope_missing' && e.missingScopes.includes('docx:document:write_only'),
    );

    // 3. Advance clock into expiry margin -> 5 concurrent callers coalesce into 1 refresh
    nowMs += 7000_000;
    const tokens = await Promise.all([
      auth.getValidAccessToken(),
      auth.getValidAccessToken(),
      auth.getValidAccessToken(),
      auth.getValidAccessToken(),
      auth.getValidAccessToken(),
    ]);
    assert.equal(refreshHttpCount, 1);
    assert.deepEqual(tokens, Array(5).fill('u-rotated-access'));
    assert.equal(tokenStore.document.refreshToken, 'ur-rotated-refresh');

    // 4. Reload from disk + credentials verifies persistence
    const reloaded = await new UserTokenStore({ path: join(dir, 'user-token.json'), credentials: creds }).load();
    assert.equal(reloaded.document.accessToken, 'u-rotated-access');
    assert.equal(reloaded.document.refreshToken, 'ur-rotated-refresh');
  } finally {
    auth.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

test('auth-user: dense authorization links keep a browser fallback and use a short QR when available', async () => {
  const verificationUrl = 'https://accounts.feishu.cn/verify';
  const completeUrl = `${verificationUrl}?request=${'a'.repeat(650)}`;
  let shortUrl = verificationUrl;
  let qrFails = false;
  const scanUrls = [];
  const auth = new UserAuthService({
    configStore: {
      app: { appId: 'cli_example', brand: 'feishu' },
      resolveSecret: async () => 'test-secret',
    },
    tokenStore: { document: null },
    fetchImpl: async (url) => {
      if (url.endsWith('/lark-cli/apis/scopes.json')) return { ok: false };
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          device_code: 'test-device',
          user_code: 'CODE',
          verification_uri_complete: completeUrl,
          verification_uri: shortUrl,
        }),
      };
    },
    qrCodeImpl: async (url) => {
      scanUrls.push(url);
      if (qrFails) throw new Error('QR failed');
      return 'data:image/png;base64,QR';
    },
  });
  try {
    const { login } = await auth.beginLogin();
    assert.equal(login.qrUrl, completeUrl);
    assert.equal(login.qrDataUrl, 'data:image/png;base64,QR');
    assert.equal(login.qrNeedsUserCode, true);
    assert.equal(login.userCode, 'CODE');

    shortUrl = '';
    const { login: browserOnly } = await auth.beginLogin();
    assert.equal(browserOnly.state, 'pending');
    assert.equal(browserOnly.qrUrl, completeUrl);
    assert.equal(browserOnly.qrDataUrl, null);

    shortUrl = verificationUrl;
    qrFails = true;
    const { login: qrFailed } = await auth.beginLogin();
    assert.equal(qrFailed.state, 'pending');
    assert.equal(qrFailed.qrUrl, completeUrl);
    assert.equal(qrFailed.qrDataUrl, null);
    assert.deepEqual(scanUrls, [verificationUrl, verificationUrl]);
  } finally {
    auth.dispose();
  }
});

test('store v2: splits app/bridge independently, ignores legacy boundSkills, guards feishu-control preset, and resolves single admin', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-store-v2-'));
  const creds = createMemoryCredentials();
  const paths = resolvePaths({ dshHome: dir });
  assert.ok(paths.bridgeState.endsWith('bridge-state.json'));
  assert.equal('bindings' in paths, false);
  assert.equal('customSkillsDir' in paths, false);

  const core = await createCoreRuntime({ config: { dshHome: dir }, credentials: creds });
  try {
    assert.equal('boundSkills' in core.configStore.document, false);
    assert.equal(core.configStore.boundSkills, undefined);

    // Default singleton control-session knobs are null (dropped controlModel/controlReasoningEffort/controlPrompt absent)
    assert.equal(core.configStore.bridge.controlWorkspace, null);
    assert.equal(core.configStore.bridge.controlTitle, null);
    assert.equal('controlModel' in core.configStore.bridge, false);
    assert.equal('controlReasoningEffort' in core.configStore.bridge, false);
    assert.equal('controlPrompt' in core.configStore.bridge, false);

    // saveBridge rejects reserved feishu-control preset
    await assert.rejects(
      () => core.configStore.saveBridge({ agentPreset: CONTROL_PRESET_ID }),
      (e) => e.code === 'reserved_preset',
    );
    const savedBridge = await core.configStore.saveBridge({
      enabled: false,
      busyMode: 'steer',
      reactionEnabled: false,
      reactionEmoji: 'DONE',
      workspace: '/tmp/ws',
      agentPreset: 'standard',
      permissionPreset: 'workspace-write',
      controlWorkspace: '  /tmp/control-ws  ',
      controlTitle: `  ${'总'.repeat(150)}  `,
      controlModel: { provider: ' deepseek ', model: ' deepseek-reasoner ', reasoningEffort: 'high' },
      controlReasoningEffort: '  medium  ',
    });
    assert.equal(savedBridge.enabled, false);
    assert.equal(savedBridge.busyMode, 'steer');
    assert.equal(savedBridge.agentPreset, 'standard');
    assert.equal(savedBridge.controlWorkspace, '/tmp/control-ws');
    assert.equal(savedBridge.controlTitle, '总'.repeat(120));
    assert.equal('controlModel' in savedBridge, false);
    assert.equal('controlReasoningEffort' in savedBridge, false);

    // Clearing controlWorkspace / controlTitle via whitespace, '' or null resets strictly to null
    const clearedBlank = await core.configStore.saveBridge({
      controlWorkspace: '   ',
      controlTitle: '',
    });
    assert.equal(clearedBlank.controlWorkspace, null);
    assert.equal(clearedBlank.controlTitle, null);

    await core.configStore.saveBridge({
      controlWorkspace: '/tmp/cw',
      controlTitle: '  个人总控  ',
    });
    assert.equal(core.configStore.bridge.controlTitle, '个人总控');
    const clearedAll = await core.configStore.saveBridge({
      controlWorkspace: null,
      controlTitle: null,
    });
    assert.equal(clearedAll.controlWorkspace, null);
    assert.equal(clearedAll.controlTitle, null);

    // saveApp preserves bridge; strips legacy fields
    await core.configStore.saveApp(
      { appId: 'cli_v2', brand: 'feishu', adminOpenId: 'ou_manual', access: { group: 'all' }, respondToBotMessages: true },
      { appSecret: 'sec_v2' },
    );
    assert.equal(core.configStore.bridge.busyMode, 'steer');
    assert.equal('boundSkills' in core.configStore.document, false);
    assert.equal('access' in core.configStore.app, false);
    assert.equal('respondToBotMessages' in core.configStore.app, false);

    // Single-admin resolution priority: authorized user_auth > manual app.adminOpenId > none
    assert.deepEqual(core.resolveAdmin(), { openId: 'ou_manual', source: 'manual' });
    assert.equal(core.resolveAdminOpenId(), 'ou_manual');
    assert.deepEqual(
      resolveAdmin(core.configStore.app, { authorized: false, user: { openId: 'ou_expired' } }),
      { openId: 'ou_manual', source: 'manual' },
    );
    assert.deepEqual(
      resolveAdmin(core.configStore.app, { authorized: true, user: { openId: 'ou_authed' } }),
      { openId: 'ou_authed', source: 'user_auth' },
    );
    assert.equal(
      resolveAdminOpenId(core.configStore.app, { authorized: true, user: { openId: 'ou_authed' } }),
      'ou_authed',
    );

    // Clearing adminOpenId with '' transitions to source='none'
    await core.configStore.saveApp({ adminOpenId: '' });
    assert.deepEqual(core.resolveAdmin(), { openId: '', source: 'none' });

    // clearApp resets app and bridge (incl. control*) cleanly
    await core.configStore.saveBridge({ controlTitle: '临时标题' });
    await core.configStore.clearApp();
    assert.equal(core.configStore.app, null);
    assert.equal(core.configStore.bridge.enabled, true);
    assert.equal(core.configStore.bridge.controlTitle, null);
    assert.equal('boundSkills' in core.configStore.document, false);

    // Hand-edited config.json containing reserved feishu-control preset & dropped fields is normalized cleanly on load
    await writeFile(paths.config, JSON.stringify({
      version: 2,
      app: { appId: 'cli_disk', brand: 'feishu' },
      bridge: {
        agentPreset: CONTROL_PRESET_ID,
        busyMode: 'steer',
        controlWorkspace: ' /tmp/disk-ws ',
        controlTitle: 't'.repeat(140),
        controlModel: { provider: 'deepseek', model: 'deepseek-reasoner' },
        controlReasoningEffort: 'high',
        controlPrompt: 'stale-ignored',
      },
      boundSkills: {
        bridgeDefault: ['feishu-docs'],
        default: ['ignored'],
        avatarDefault: Array.from({ length: 25 }, (_, i) => `skill-${i}`),
      },
    }), 'utf8');
    const reloaded = await new AppConfigStore({ path: paths.config, credentials: creds }).load();
    assert.equal(reloaded.bridge.agentPreset, null);
    assert.equal(reloaded.bridge.busyMode, 'steer');
    assert.equal(reloaded.bridge.controlWorkspace, '/tmp/disk-ws');
    assert.equal(reloaded.bridge.controlTitle, 't'.repeat(120));
    assert.equal('controlModel' in reloaded.bridge, false);
    assert.equal('controlReasoningEffort' in reloaded.bridge, false);
    assert.equal('controlPrompt' in reloaded.bridge, false);
    assert.equal('boundSkills' in reloaded.document, false);
    assert.equal(reloaded.boundSkills, undefined);
  } finally {
    core.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

test('JsonStore coalescing, AvatarStore session index, and Keep-Alive SDK HTTP client', async () => {
  const { readFile } = await import('node:fs/promises');
  const { JsonStore } = await import('../src/core/store.js');
  const { AvatarStore } = await import('../src/connectors/avatar-store.js');
  const { createKeepAliveHttpInstance } = await import('../src/core/client.js');
  const lark = await import('@larksuiteoapi/node-sdk');

  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-opt-core-'));
  try {
    // 1. Compact coalesced JsonStore keeps memory consistent immediately and writes compact JSON once
    const storePath = join(dir, 'state.json');
    const js = new JsonStore(storePath, (v) => v ?? { n: 0 }, { compact: true, flushDelayMs: 60 });
    await Promise.all(Array.from({ length: 10 }, () => js.update((cur) => ({ n: cur.n + 1 }))));
    assert.equal(js.value.n, 10);
    await assert.rejects(() => readFile(storePath, 'utf8'), { code: 'ENOENT' }, 'deferred write must wait for coalescing window');
    await js.flush();
    const raw = await readFile(storePath, 'utf8');
    assert.equal(raw, '{"n":10}', 'compact store must omit pretty-print indentation');

    // Immediate flag writes synchronously before update() resolves
    const immPath = join(dir, 'imm.json');
    const imm = new JsonStore(immPath, (v) => v ?? { ok: false }, { compact: true, flushDelayMs: 5_000 });
    await imm.update(() => ({ ok: true }), { immediate: true });
    assert.equal(await readFile(immPath, 'utf8'), '{"ok":true}');

    // 2. AvatarStore lazy O(1) session index tracks insert, reassignment, and removal; suspend flushes immediately
    const avStatePath = join(dir, 'avatar-state.json');
    const av = await new AvatarStore({ configPath: join(dir, 'avatar-cfg.json'), statePath: avStatePath, stateFlushDelayMs: 5_000 }).load();
    await av.updateChatState('oc_1', () => ({ sessionId: 'sess_a' }));
    assert.equal(av.findChatBySession('sess_a')?.chatId, 'oc_1');
    await av.updateChatState('oc_1', () => ({ sessionId: 'sess_b', suspendedAt: 1_700_000_000_000 }));
    assert.equal(av.findChatBySession('sess_a'), null);
    assert.equal(av.findChatBySession('sess_b')?.chatId, 'oc_1');
    assert.ok((await readFile(avStatePath, 'utf8')).includes('sess_b'), 'suspend transition must flush immediately');
    await av.updateChatState('oc_1', () => null);
    assert.equal(av.findChatBySession('sess_b'), null);
    av.flushSync();

    // 3. Keep-Alive axios child keeps SDK interceptors without mutating defaultHttpInstance
    const beforeDefaultAgent = lark.defaultHttpInstance.defaults.httpsAgent ?? null;
    const ka = createKeepAliveHttpInstance(lark.defaultHttpInstance);
    assert.equal(ka.defaults.httpAgent.keepAlive, true);
    assert.equal(ka.defaults.httpsAgent.keepAlive, true);
    assert.equal(ka.defaults.httpsAgent.maxSockets, 16);
    assert.equal(ka.interceptors.request.handlers.length, lark.defaultHttpInstance.interceptors.request.handlers.length);
    assert.equal(ka.interceptors.response.handlers.length, lark.defaultHttpInstance.interceptors.response.handlers.length);
    assert.equal(lark.defaultHttpInstance.defaults.httpsAgent ?? null, beforeDefaultAgent);
    ka.defaults.httpAgent.destroy();
    ka.defaults.httpsAgent.destroy();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

test('client: token_expired retries on final slot without backoff, forwards signal, compares exact appSecret', async () => {
  const { FeishuCoreClient } = await import('../src/core/client.js');

  let currentSecret = 'same_prefix_secret_AAAA';
  let sdkBuildCount = 0;
  let lastRequestCfg = null;
  let token = 'u-old';
  let refreshCount = 0;
  const sleeps = [];

  const client = new FeishuCoreClient({
    configStore: {
      app: { appId: 'cli_c1', brand: 'feishu' },
      async resolveSecret() { return currentSecret; },
    },
    userAuth: {
      async getValidAccessToken() { return token; },
      async refreshAccessToken() {
        refreshCount += 1;
        token = `u-fresh-${refreshCount}`;
        return token;
      },
    },
    sdkFactory: () => {
      sdkBuildCount += 1;
      return {
        async request(cfg) {
          lastRequestCfg = cfg;
          return { code: 0, data: { ok: true } };
        },
      };
    },
    sleepImpl: async (ms) => { sleeps.push(ms); },
    maxRetries: 1,
  });

  // 1. maxRetries: 0 still force-refreshes once and retries immediately instead of returning undefined
  let calls = 0;
  const resZero = await client.call(async () => {
    calls += 1;
    if (calls === 1) return { code: 99991663, msg: 'expired' };
    return { code: 0, data: { token } };
  }, { identity: 'user', maxRetries: 0 });
  assert.deepEqual(resZero, { code: 0, data: { token: 'u-fresh-1' } });
  assert.equal(calls, 2);
  assert.equal(refreshCount, 1);
  assert.deepEqual(sleeps, []);

  // 2. Exhausting backoff retry on 429 then receiving token_expired on final slot still refreshes and retries
  let callsAfter429 = 0;
  const resAfter429 = await client.call(async () => {
    callsAfter429 += 1;
    if (callsAfter429 === 1) return { code: 99991400, msg: 'throttled' };
    if (callsAfter429 === 2) return { code: 99991664, msg: 'expired' };
    return { code: 0, data: { ok: 'recovered' } };
  }, { identity: 'user', maxRetries: 1 });
  assert.deepEqual(resAfter429, { code: 0, data: { ok: 'recovered' } });
  assert.equal(callsAfter429, 3);
  assert.equal(sleeps.length, 1);

  // 3. Repeated token_expired after single refresh does NOT sleep-retry
  let persistentCalls = 0;
  await assert.rejects(
    () => client.call(async () => {
      persistentCalls += 1;
      return { code: 99991668, msg: 'still expired' };
    }, { identity: 'user', maxRetries: 3 }),
    (e) => e instanceof FeishuError && e.subtype === 'token_expired',
  );
  assert.equal(persistentCalls, 2);
  assert.equal(sleeps.length, 1);

  // 4. Bot token_expired does NOT force-refresh or sleep-retry
  const refreshBeforeBot = refreshCount;
  let botCalls = 0;
  await assert.rejects(
    () => client.call(async () => {
      botCalls += 1;
      return { code: 99991663, msg: 'bot expired' };
    }, { identity: 'bot', maxRetries: 2 }),
    (e) => e instanceof FeishuError && e.subtype === 'token_expired',
  );
  assert.equal(botCalls, 1);
  assert.equal(refreshCount, refreshBeforeBot);
  assert.equal(sleeps.length, 1);

  // 5. request() forwards AbortSignal to axios config
  const ac = new AbortController();
  await client.request({ method: 'GET', path: '/im/v1/chats', signal: ac.signal });
  assert.equal(lastRequestCfg.signal, ac.signal);

  // 6. Exact appSecret comparison rebuilds SDK client even when prefix & length match
  assert.equal(sdkBuildCount, 1);
  currentSecret = 'same_prefix_secret_BBBB';
  await client.getSdkClient();
  assert.equal(sdkBuildCount, 2);
});

test('auth-user: refresh epoch guard prevents clearing or overwriting newer login/revoke, and store serializes mutations', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-auth-race-'));
  let delayFirstSet = deferred();
  let setCount = 0;
  const credsMap = new Map();
  const creds = {
    async resolve(ref) { return credsMap.has(ref) ? { value: credsMap.get(ref) } : null; },
    async set(ref, value) {
      setCount += 1;
      if (setCount === 1) await delayFirstSet.promise;
      credsMap.set(ref, value);
    },
    async unset(ref) { credsMap.delete(ref); },
  };
  const configStore = await new AppConfigStore({ path: join(dir, 'config.json'), credentials: createMemoryCredentials() }).load();
  await configStore.saveApp({ appId: 'cli_r1', brand: 'feishu' }, { appSecret: 'sec_r1' });
  const tokenStore = await new UserTokenStore({ path: join(dir, 'user-token.json'), credentials: creds }).load();

  try {
    // 1. Concurrent save() + clear() serialize so later clear wins cleanly across memory, creds, and disk
    const pSave = tokenStore.save({ appId: 'cli_r1', accessToken: 'a1', refreshToken: 'r1', accessTokenExpiresAt: 2_000_000_000_000 });
    const pClear = tokenStore.clear();
    delayFirstSet.resolve();
    await Promise.all([pSave, pClear]);
    assert.equal(tokenStore.document, null);
    assert.equal(credsMap.size, 0);

    // 2. load() resets #secrets when metadata exists but credentials.resolve() returns empty
    await tokenStore.save({ appId: 'cli_r1', accessToken: 'a-live', refreshToken: 'r-live', accessTokenExpiresAt: 2_000_000_000_000 });
    assert.equal(tokenStore.document.accessToken, 'a-live');
    credsMap.clear();
    await tokenStore.load();
    assert.equal(tokenStore.document.accessToken, '');
    assert.equal(tokenStore.document.refreshToken, '');

    // 3. In-flight refresh returning invalid_grant must NOT clear a newer login saved mid-flight
    const nowMs = 1_700_000_000_000;
    let refreshGate = deferred();
    let refreshReply = { ok: false, status: 400, body: { error: 'invalid_grant' } };
    const auth = new UserAuthService({
      configStore,
      tokenStore,
      now: () => nowMs,
      fetchImpl: async () => {
        await refreshGate.promise;
        return { ok: refreshReply.ok, status: refreshReply.status, text: async () => JSON.stringify(refreshReply.body) };
      },
    });
    await tokenStore.save({ appId: 'cli_r1', accessToken: 'old-a', refreshToken: 'old-r', accessTokenExpiresAt: nowMs - 1000 });
    const failingRefresh = auth.refreshAccessToken({ force: true });
    await flushMicrotasks();
    await tokenStore.save({ appId: 'cli_r1', accessToken: 'new-a', refreshToken: 'new-r', accessTokenExpiresAt: nowMs + 7200_000 });
    refreshGate.resolve();
    await assert.rejects(() => failingRefresh, (e) => e instanceof FeishuError && e.subtype === 'refresh_failed');
    assert.equal(tokenStore.document.refreshToken, 'new-r');
    assert.equal(tokenStore.document.accessToken, 'new-a');

    // 4. In-flight refresh succeeding after revoke() must NOT re-populate tokenStore
    refreshGate = deferred();
    refreshReply = { ok: true, status: 200, body: { access_token: 'stale-a', refresh_token: 'stale-r', expires_in: 7200 } };
    const revokedRefresh = auth.refreshAccessToken({ force: true });
    await flushMicrotasks();
    await auth.revoke();
    refreshGate.resolve();
    await assert.rejects(() => revokedRefresh, (e) => e instanceof FeishuError && e.subtype === 'refresh_token_unavailable');
    assert.equal(tokenStore.document, null);

    // 5. In-flight refresh succeeding after a newer login must preserve newer refreshToken and return fresh accessToken
    await tokenStore.save({ appId: 'cli_r1', accessToken: 'a-v1', refreshToken: 'r-v1', accessTokenExpiresAt: nowMs - 1000 });
    refreshGate = deferred();
    const supersededRefresh = auth.refreshAccessToken({ force: true });
    await flushMicrotasks();
    await tokenStore.save({ appId: 'cli_r1', accessToken: 'a-v2', refreshToken: 'r-v2', accessTokenExpiresAt: nowMs + 7200_000 });
    refreshGate.resolve();
    assert.equal(await supersededRefresh, 'a-v2');
    assert.equal(tokenStore.document.refreshToken, 'r-v2');
    auth.dispose();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('auth-user: concurrent beginLogin guards setup, poll tolerates transient errors, re-checks abort after user_info, keepalive checks appId', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    const devAuthGate1 = deferred();
    let devAuthCalls = 0;
    let pollCalls = 0;
    let userInfoGate = null;
    let lastUserInfoSignal = null;
    let currentAppId = 'cli_a1';
    let savedDoc = null;
    let refreshCalls = 0;

    const auth = new UserAuthService({
      configStore: {
        get app() { return { appId: currentAppId, brand: 'feishu' }; },
        resolveSecret: async () => 'sec_x',
      },
      tokenStore: {
        get document() { return savedDoc; },
        epoch: 0,
        grantedScopes: () => new Set(),
        isAccessUsable: () => false,
        isRefreshUsable: () => Boolean(savedDoc?.refreshToken),
        async save(patch, { guard } = {}) {
          if (guard && !guard()) return null;
          savedDoc = { ...patch };
          return savedDoc;
        },
      },
      now: () => 1_700_000_000_000,
      qrCodeImpl: async () => 'data:image/png;base64,QR',
      logger: { warn() {} },
      fetchImpl: async (url, init) => {
        if (url.endsWith('/lark-cli/apis/scopes.json')) return { ok: false };
        if (url.endsWith('/oauth/v1/device_authorization')) {
          devAuthCalls += 1;
          const n = devAuthCalls;
          if (n === 1) await devAuthGate1.promise;
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              device_code: `dev_${n}`,
              user_code: `CODE_${n}`,
              verification_uri_complete: `https://accounts.feishu.cn/v/${n}`,
              expires_in: 120,
              interval: 2,
            }),
          };
        }
        if (url.endsWith('/oauth/v3/token')) {
          const body = new URLSearchParams(init.body);
          if (body.get('grant_type') === 'refresh_token') {
            refreshCalls += 1;
            return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'refreshed' }) };
          }
          pollCalls += 1;
          if (pollCalls === 1) throw new TypeError('temporary network blip');
          if (pollCalls === 2) return { ok: false, status: 502, text: async () => '<html>Bad Gateway</html>' };
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ access_token: `tok_${body.get('device_code')}`, refresh_token: 'rt_1', expires_in: 3600 }),
          };
        }
        if (url.endsWith('/open-apis/authen/v1/user_info')) {
          lastUserInfoSignal = init.signal;
          if (userInfoGate) await userInfoGate.promise;
          return { ok: true, json: async () => ({ data: { name: 'Tester', open_id: 'ou_t' } }) };
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
    });

    // 1. Concurrent beginLogin: second supersedes first while first awaits device_authorization
    const first = auth.beginLogin();
    await flushMicrotasks();
    const secondStatus = await auth.beginLogin();
    assert.equal(secondStatus.login.userCode, 'CODE_2');
    devAuthGate1.resolve();
    await assert.rejects(() => first, (e) => e instanceof FeishuError && e.subtype === 'aborted');
    assert.equal(auth.status().login.userCode, 'CODE_2');

    // 2. Poll survives network error + HTTP 502 non-JSON, then completes on 3rd tick
    t.mock.timers.tick(2000);
    await flushMicrotasks();
    assert.equal(auth.status().login.state, 'pending');
    t.mock.timers.tick(2000);
    await flushMicrotasks();
    assert.equal(auth.status().login.state, 'pending');
    t.mock.timers.tick(2000);
    await flushMicrotasks();
    assert.equal(auth.status().login.state, 'succeeded');
    assert.equal(savedDoc.accessToken, 'tok_dev_2');
    assert.ok(lastUserInfoSignal instanceof AbortSignal);

    // 3. Cancelling while awaiting #fetchUserInfo aborts its signal and skips save/succeeded
    savedDoc = null;
    pollCalls = 2; // return access_token on next poll
    userInfoGate = deferred();
    await auth.beginLogin();
    t.mock.timers.tick(2000);
    await flushMicrotasks();
    assert.equal(lastUserInfoSignal.aborted, false);
    auth.cancelLogin();
    assert.equal(lastUserInfoSignal.aborted, true);
    userInfoGate.resolve();
    await flushMicrotasks();
    assert.equal(savedDoc, null);
    assert.equal(auth.status().login.state, 'cancelled');

    // 4. startKeepalive skips refresh when token doc appId differs from configured appId
    savedDoc = { appId: 'cli_other', accessToken: 'a', refreshToken: 'r', accessTokenExpiresAt: 1 };
    currentAppId = 'cli_a1';
    auth.startKeepalive();
    t.mock.timers.tick(15 * 60 * 1_000);
    await flushMicrotasks();
    assert.equal(refreshCalls, 0);

    auth.dispose();
  } finally {
    t.mock.timers.reset();
  }
});

test('app-register: guards concurrent begin across syncRemoteScopes, aborts on qrCode failure, and skips onRegistered if cancelled mid-saveApp', async () => {
  const { clearRemoteScopesCache } = await import('../src/core/scopes.js');
  clearRemoteScopesCache();

  // 1. Concurrent begin across slow syncRemoteScopes
  const scopeGate = deferred();
  let registerCalls = 0;
  const reg1 = new AppRegistrationService({
    configStore: { app: null, async saveApp(p) { return p; } },
    fetchImpl: async () => {
      await scopeGate.promise;
      return { ok: false };
    },
    qrCodeImpl: async () => 'data:image/png;base64,QR',
    registerAppImpl: (opts) => {
      registerCalls += 1;
      opts.onQRCodeReady({ url: 'https://open.feishu.cn/quick', expireIn: 300 });
      return new Promise(() => {});
    },
  });
  const slowAll = reg1.begin({ preset: 'all' });
  await flushMicrotasks();
  const quickStatus = await reg1.begin({ preset: 'quick' });
  assert.equal(quickStatus.state, 'pending');
  assert.equal(quickStatus.preset, 'quick');
  scopeGate.resolve();
  await assert.rejects(() => slowAll, (e) => e?.name === 'AbortError');
  assert.equal(registerCalls, 1);
  assert.equal(reg1.status().preset, 'quick');
  reg1.dispose();

  // 2. qrCodeImpl rejection aborts controller and keeps state === 'failed'
  let capturedSignal = null;
  const reg2 = new AppRegistrationService({
    configStore: { app: null, async saveApp(p) { return p; } },
    qrCodeImpl: async () => { throw new Error('qr boom'); },
    registerAppImpl: (opts) => {
      capturedSignal = opts.signal;
      opts.onQRCodeReady({ url: 'https://open.feishu.cn/q', expireIn: 300 });
      return new Promise((_res, rej) => {
        opts.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      });
    },
  });
  await assert.rejects(() => reg2.begin({ preset: 'quick' }), /qr boom/);
  await flushMicrotasks();
  assert.equal(capturedSignal.aborted, true);
  assert.equal(reg2.status().state, 'failed');
  assert.equal(reg2.status().error, 'qr boom');
  reg2.dispose();

  // 3. Cancel during await saveApp() prevents transitioning to succeeded or invoking onRegistered
  const saveGate = deferred();
  let finishScan;
  let onRegisteredCalls = 0;
  const reg3 = new AppRegistrationService({
    configStore: {
      app: null,
      async saveApp(patch) {
        await saveGate.promise;
        return patch;
      },
    },
    qrCodeImpl: async () => 'data:image/png;base64,QR',
    onRegistered: async () => { onRegisteredCalls += 1; },
    registerAppImpl: (opts) => {
      opts.onQRCodeReady({ url: 'https://open.feishu.cn/q3', expireIn: 300 });
      return new Promise((res) => { finishScan = res; });
    },
  });
  await reg3.begin({ preset: 'quick' });
  finishScan({ client_id: 'cli_3', client_secret: 'sec_3' });
  await flushMicrotasks();
  reg3.cancel();
  saveGate.resolve();
  await flushMicrotasks();
  assert.equal(reg3.status().state, 'cancelled');
  assert.equal(onRegisteredCalls, 0);
  reg3.dispose();
});

test('store: JsonStore retains dirty & retries after write failure, normalizeBridgeConfig strips nested effort, saveApp serializes', async () => {
  const { JsonStore, normalizeBridgeConfig } = await import('../src/core/store.js');
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-store-fix-'));
  try {
    // 1. normalizeBridgeConfig explicit reasoningEffort clear strips nested model.reasoningEffort
    const withFallback = normalizeBridgeConfig({
      model: { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' },
    });
    assert.equal(withFallback.reasoningEffort, 'high');
    assert.equal(withFallback.model.reasoningEffort, 'high');

    const withUndefined = normalizeBridgeConfig({
      model: { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' },
      reasoningEffort: undefined,
    });
    assert.equal(withUndefined.reasoningEffort, 'high');

    const cleared = normalizeBridgeConfig({
      model: { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' },
      reasoningEffort: null,
    });
    assert.equal(cleared.reasoningEffort, null);
    assert.equal('reasoningEffort' in cleared.model, false);

    // 2. JsonStore.flushSync restores #dirty on failure (target path occupied by a directory)
    const targetPath = join(dir, 'state.json');
    const { mkdir } = await import('node:fs/promises');
    await mkdir(targetPath);
    const js = new JsonStore(targetPath, (v) => v ?? { n: 0 }, { compact: true, flushDelayMs: 25 });
    await js.update(() => ({ n: 7 }));
    js.flushSync(); // fails with EISDIR/ENOTDIR because targetPath is a directory
    await rm(targetPath, { recursive: true, force: true });
    js.flushSync(); // must still be dirty and write now
    assert.equal(await readFile(targetPath, 'utf8'), '{"n":7}');

    // 3. Failed immediate write while dirty reschedules deferred flush retry
    const retryPath = join(dir, 'retry.json');
    await mkdir(retryPath);
    const jsRetry = new JsonStore(retryPath, (v) => v ?? { v: 0 }, { compact: true, flushDelayMs: 20 });
    await jsRetry.update(() => ({ v: 1 }));
    await assert.rejects(() => jsRetry.update(() => ({ v: 2 }), { immediate: true }));
    await rm(retryPath, { recursive: true, force: true });
    for (let i = 0; i < 20; i += 1) {
      try {
        const raw = await readFile(retryPath, 'utf8');
        if (raw === '{"v":1}') break;
      } catch {}
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(await readFile(retryPath, 'utf8'), '{"v":1}');

    // 4. AppConfigStore.saveApp serializes concurrent secretRef + credentials writes
    const gate = deferred();
    const order = [];
    const credsMap = new Map();
    const creds = {
      async resolve(ref) { return credsMap.has(ref) ? { value: credsMap.get(ref) } : null; },
      async set(ref, val) {
        order.push(`set-start:${ref}:${val}`);
        if (order.length === 1) await gate.promise;
        credsMap.set(ref, val);
        order.push(`set-end:${ref}:${val}`);
      },
      async unset(ref) { credsMap.delete(ref); },
    };
    const cfg = await new AppConfigStore({ path: join(dir, 'cfg.json'), credentials: creds }).load();
    const p1 = cfg.saveApp({ appId: 'cli_1', secretRef: 'CUSTOM_REF' }, { appSecret: 'sec_1' });
    const p2 = cfg.saveApp({ appId: 'cli_2' }, { appSecret: 'sec_2' });
    gate.resolve();
    await Promise.all([p1, p2]);
    assert.deepEqual(order, [
      'set-start:CUSTOM_REF:sec_1',
      'set-end:CUSTOM_REF:sec_1',
      'set-start:CUSTOM_REF:sec_2',
      'set-end:CUSTOM_REF:sec_2',
    ]);
    assert.equal(await cfg.resolveSecret(), 'sec_2');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
