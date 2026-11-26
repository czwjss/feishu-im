import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { AppConfigStore } from '../src/core/store.js';
import { UserAuthService, UserTokenStore } from '../src/core/auth-user.js';
import { FeishuCoreClient, normalizeOpenApiPath } from '../src/core/client.js';
import { FeishuError } from '../src/core/errors.js';

function createMemoryCredentials() {
  const map = new Map();
  return {
    async resolve(ref) { return map.has(ref) ? { value: map.get(ref) } : null; },
    async set(ref, value) { map.set(ref, value); },
    async unset(ref) { map.delete(ref); },
  };
}

test('client: normalizeOpenApiPath prefixes /open-apis/ and blocks external URLs or traversal', () => {
  assert.equal(normalizeOpenApiPath('im/v1/messages'), '/open-apis/im/v1/messages');
  assert.equal(normalizeOpenApiPath('/open-apis/docs_ai/v1/documents'), '/open-apis/docs_ai/v1/documents');
  assert.throws(() => normalizeOpenApiPath('https://evil.example/foo'), FeishuError);
  assert.throws(() => normalizeOpenApiPath('/im/../secret'), FeishuError);
});

test('client: retries 429 rate limits, auto force-refreshes expired UAT, and paginates requestAllPages', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-im-cli-'));
  const creds = createMemoryCredentials();
  const configStore = await new AppConfigStore({ path: join(dir, 'config.json'), credentials: creds }).load();
  await configStore.saveApp({ appId: 'cli_c1', brand: 'feishu' }, { appSecret: 'sec_c1' });
  const tokenStore = await new UserTokenStore({ path: join(dir, 'user-token.json'), credentials: creds }).load();
  await tokenStore.save({
    appId: 'cli_c1',
    accessToken: 'u-stale-token',
    refreshToken: 'ur-1',
    accessTokenExpiresAt: Date.now() + 7200_000,
    refreshTokenExpiresAt: Date.now() + 2592000_000,
    scope: 'offline_access im:message:readonly',
  });

  let refreshCount = 0;
  const userAuth = new UserAuthService({
    configStore,
    tokenStore,
    fetchImpl: async (url) => {
      if (url.endsWith('/oauth/v3/token')) {
        refreshCount += 1;
        return {
          ok: true,
          status: 200,
          async text() {
            return JSON.stringify({
              access_token: 'u-fresh-token',
              refresh_token: 'ur-2',
              expires_in: 7200,
            });
          },
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    },
  });

  const sleepLog = [];
  let botRateAttempts = 0;
  let userAttempts = 0;

  const mockSdk = {
    async request(req, reqOpt) {
      if (req.url.endsWith('/open-apis/test/rate')) {
        botRateAttempts += 1;
        if (botRateAttempts === 1) {
          throw { response: { status: 429, headers: { 'x-ogw-ratelimit-reset': '3' }, data: { code: 99991400, msg: 'throttled' } } };
        }
        return { code: 0, data: { ok: true } };
      }
      if (req.url.endsWith('/open-apis/test/user-only')) {
        userAttempts += 1;
        const symValues = reqOpt?.lark ? Object.getOwnPropertySymbols(reqOpt.lark).map((s) => reqOpt.lark[s]) : [];
        if (userAttempts === 1) {
          assert.ok(symValues.includes('u-stale-token'));
          return { code: 99991663, msg: 'token expired' };
        }
        assert.ok(symValues.includes('u-fresh-token'));
        return { code: 0, data: { identity: 'user' } };
      }
      if (req.url.endsWith('/open-apis/test/pages')) {
        const pt = req.params?.page_token;
        if (!pt) return { code: 0, data: { items: [1, 2], has_more: true, page_token: 'p2' } };
        if (pt === 'p2') return { code: 0, data: { items: [3, 4], has_more: true, page_token: 'p3' } };
        return { code: 0, data: { items: [5], has_more: false } };
      }
      if (req.url.endsWith('/open-apis/test/missing-scope')) {
        return {
          code: 99991672,
          msg: 'no perm',
          error: { permission_violations: [{ subject: 'calendar:calendar:read' }] },
        };
      }
      throw new Error(`Unhandled mock URL: ${req.url}`);
    },
  };

  const client = new FeishuCoreClient({
    configStore,
    userAuth,
    sdkFactory: () => mockSdk,
    sleepImpl: async (ms) => { sleepLog.push(ms); },
  });

  try {
    // 1. Rate-limit backoff retry
    const rateRes = await client.request({ path: '/test/rate', identity: 'bot' });
    assert.equal(rateRes.data.ok, true);
    assert.equal(botRateAttempts, 2);
    assert.deepEqual(sleepLog, [3000]);

    // 2. Expired UAT auto force-refresh & single retry
    const userRes = await client.request({ path: '/test/user-only', identity: 'user' });
    assert.equal(userRes.data.identity, 'user');
    assert.equal(refreshCount, 1);
    assert.equal(userAttempts, 2);

    // 3. Pagination with maxPages cap
    const paged = await client.requestAllPages({ path: '/test/pages', maxPages: 2 });
    assert.deepEqual(paged.items, [1, 2, 3, 4]);
    assert.equal(paged.hasMore, true);
    assert.equal(paged.nextPageToken, 'p3');

    const fullPaged = await client.requestAllPages({ path: '/test/pages', maxPages: 5 });
    assert.deepEqual(fullPaged.items, [1, 2, 3, 4, 5]);
    assert.equal(fullPaged.hasMore, false);

    // 4. 99991672 does not retry and surfaces launcher consoleUrl
    await assert.rejects(
      () => client.request({ path: '/test/missing-scope', identity: 'bot' }),
      (e) => e instanceof FeishuError && e.subtype === 'app_scope_not_applied' && e.consoleUrl.includes('/page/launcher?clientID=cli_c1'),
    );
  } finally {
    userAuth.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});
