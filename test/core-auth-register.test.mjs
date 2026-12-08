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
    assert.deepEqual(parsedConfig.boundSkills, { avatarDefault: [] });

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

test('store v2: splits app/bridge/boundSkills independently, guards feishu-control preset, and resolves single admin', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-store-v2-'));
  const creds = createMemoryCredentials();
  const paths = resolvePaths({ dshHome: dir });
  assert.ok(paths.bridgeState.endsWith('bridge-state.json'));
  assert.equal('bindings' in paths, false);

  const core = await createCoreRuntime({ config: { dshHome: dir }, credentials: creds });
  try {
    // boundSkills updates work even before app is registered and keep strictly `{ avatarDefault }` (cap 20, no bridgeDefault)
    const skills = await core.configStore.updateBoundSkills(() => ({
      bridgeDefault: ['feishu-docs'],
      avatarDefault: ['feishu-im-reply', 'feishu-im-reply'],
    }));
    assert.deepEqual(skills, { avatarDefault: ['feishu-im-reply'] });
    assert.equal('bridgeDefault' in skills, false);

    // Default singleton control-session knobs are all null (no controlPrompt field)
    assert.equal(core.configStore.bridge.controlWorkspace, null);
    assert.equal(core.configStore.bridge.controlTitle, null);
    assert.equal(core.configStore.bridge.controlModel, null);
    assert.equal(core.configStore.bridge.controlReasoningEffort, null);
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
    assert.deepEqual(savedBridge.controlModel, {
      provider: 'deepseek',
      model: 'deepseek-reasoner',
      reasoningEffort: 'high',
    });
    assert.equal(savedBridge.controlReasoningEffort, 'medium');

    // Clearing any control* knob via '' or null resets it strictly to null (even when controlModel has reasoningEffort)
    const clearedEffort = await core.configStore.saveBridge({
      controlWorkspace: '   ',
      controlTitle: '',
      controlReasoningEffort: null,
    });
    assert.equal(clearedEffort.controlWorkspace, null);
    assert.equal(clearedEffort.controlTitle, null);
    assert.equal(clearedEffort.controlReasoningEffort, null);
    assert.equal(clearedEffort.controlModel?.model, 'deepseek-reasoner');

    const clearedModel = await core.configStore.saveBridge({ controlModel: null });
    assert.equal(clearedModel.controlModel, null);

    // Also verify clearing via null / '' interchangeably
    await core.configStore.saveBridge({
      controlWorkspace: '/tmp/cw',
      controlTitle: '  个人总控  ',
      controlModel: { provider: 'deepseek', model: 'deepseek-chat' },
      controlReasoningEffort: 'low',
    });
    assert.equal(core.configStore.bridge.controlTitle, '个人总控');
    const clearedAll = await core.configStore.saveBridge({
      controlWorkspace: null,
      controlTitle: null,
      controlModel: '',
      controlReasoningEffort: '',
    });
    assert.equal(clearedAll.controlWorkspace, null);
    assert.equal(clearedAll.controlTitle, null);
    assert.equal(clearedAll.controlModel, null);
    assert.equal(clearedAll.controlReasoningEffort, null);

    // saveApp preserves bridge & boundSkills; strips legacy fields
    await core.configStore.saveApp(
      { appId: 'cli_v2', brand: 'feishu', adminOpenId: 'ou_manual', access: { group: 'all' }, respondToBotMessages: true },
      { appSecret: 'sec_v2' },
    );
    assert.equal(core.configStore.bridge.busyMode, 'steer');
    assert.deepEqual(core.configStore.boundSkills.avatarDefault, ['feishu-im-reply']);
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

    // clearApp resets app, bridge (incl. control*), and boundSkills cleanly
    await core.configStore.saveBridge({ controlTitle: '临时标题' });
    await core.configStore.clearApp();
    assert.equal(core.configStore.app, null);
    assert.equal(core.configStore.bridge.enabled, true);
    assert.equal(core.configStore.bridge.controlTitle, null);
    assert.deepEqual(core.configStore.boundSkills, { avatarDefault: [] });

    // Hand-edited config.json containing reserved feishu-control preset & dropped fields is normalized cleanly on load
    await writeFile(paths.config, JSON.stringify({
      version: 2,
      app: { appId: 'cli_disk', brand: 'feishu' },
      bridge: {
        agentPreset: CONTROL_PRESET_ID,
        busyMode: 'steer',
        controlWorkspace: ' /tmp/disk-ws ',
        controlTitle: 't'.repeat(140),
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
    assert.equal('controlPrompt' in reloaded.bridge, false);
    assert.equal('bridgeDefault' in reloaded.boundSkills, false);
    assert.equal(reloaded.boundSkills.avatarDefault.length, 20);
  } finally {
    core.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});
