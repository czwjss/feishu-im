import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { AppConfigStore } from '../src/core/store.js';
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
    assert.ok(started.addonsSummary.tenantScopes >= 195);
    assert.ok(started.addonsSummary.userScopes >= 220);
    assert.ok(capturedOpts.addons.scopes.tenant.includes('cardkit:card:write'));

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
    assert.equal(await configStore.resolveSecret(), 'sec_super_secret');

    const rawConfig = await readFile(join(dir, 'config.json'), 'utf8');
    assert.ok(!rawConfig.includes('sec_super_secret'));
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
