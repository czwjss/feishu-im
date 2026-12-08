import test from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { mkdtemp, rm, symlink, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import {
  BOT_MINIMAL_TENANT_SCOPES,
  buildLauncherUrl,
  buildRegisterAddons,
  buildScopeApplyUrl,
  buildUserScopeString,
  clearRemoteScopesCache,
  encodeAddons,
  loadOfflineScopesSnapshot,
  REQUIRED_CALLBACKS,
  REQUIRED_TENANT_EVENTS,
  SCOPE_PRESETS,
  SENSITIVE_USER_SCOPE,
  syncRemoteScopes,
} from '../src/core/scopes.js';
import {
  classifyFeishuError,
  FeishuError,
  parseRetryAfterSeconds,
} from '../src/core/errors.js';
import { assertReadableFile, assertWritableFile } from '../src/core/sandbox.js';

test('scopes: offline snapshot loads 21 domains and builds registerApp addons accurately', () => {
  const snap = loadOfflineScopesSnapshot();
  assert.equal(Object.keys(snap.domains).length, 21);

  const all = buildRegisterAddons({ preset: SCOPE_PRESETS.ALL, includeSendAsUser: true });
  assert.equal(all.preset, true);
  assert.equal(BOT_MINIMAL_TENANT_SCOPES.length, 9);
  assert.deepEqual(all.scopes.tenant, [...BOT_MINIMAL_TENANT_SCOPES]);
  assert.ok(!all.scopes.tenant.includes('im:message.group_msg'));
  assert.ok(all.scopes.user.includes('offline_access'));
  assert.ok(all.scopes.user.includes(SENSITIVE_USER_SCOPE));
  assert.ok(all.scopes.user.length >= 220);
  assert.deepEqual(all.callbacks.items, ['card.action.trigger']);
  assert.deepEqual(REQUIRED_CALLBACKS, ['card.action.trigger']);
  assert.deepEqual(all.events.items.tenant, ['im.message.receive_v1']);
  assert.deepEqual(REQUIRED_TENANT_EVENTS, ['im.message.receive_v1']);

  const coreWithoutSendAsUser = buildRegisterAddons({ preset: SCOPE_PRESETS.CORE, includeSendAsUser: false });
  assert.deepEqual(coreWithoutSendAsUser.scopes.tenant, [...BOT_MINIMAL_TENANT_SCOPES]);
  assert.ok(coreWithoutSendAsUser.scopes.user.length < all.scopes.user.length);
  assert.ok(!coreWithoutSendAsUser.scopes.user.includes(SENSITIVE_USER_SCOPE));

  const minAddons = buildRegisterAddons({ preset: SCOPE_PRESETS.MIN, includeSendAsUser: false });
  assert.deepEqual(minAddons.scopes.tenant, [...BOT_MINIMAL_TENANT_SCOPES]);
  assert.ok(minAddons.scopes.user.length < coreWithoutSendAsUser.scopes.user.length);

  const extraTenant = buildRegisterAddons({ preset: SCOPE_PRESETS.MIN, extraTenantScopes: ['contact:user.id:readonly'] });
  assert.equal(extraTenant.scopes.tenant.length, 10);
  assert.ok(extraTenant.scopes.tenant.includes('contact:user.id:readonly'));

  const userScopeStr = buildUserScopeString({ preset: SCOPE_PRESETS.MIN, includeSendAsUser: false, extraScopes: ['calendar:calendar:read'] });
  const list = userScopeStr.split(' ');
  assert.ok(list.includes('offline_access'));
  assert.ok(list.includes('calendar:calendar:read'));
  assert.ok(!list.includes(SENSITIVE_USER_SCOPE));
});

test('scopes: encodeAddons & launcher URL match lark-cli gzip+base64url contract', () => {
  const addons = { scopes: { tenant: ['im:message'], user: [] } };
  const encoded = encodeAddons(addons);
  assert.ok(!encoded.includes('='));
  const decoded = JSON.parse(gunzipSync(Buffer.from(encoded, 'base64url')).toString('utf8'));
  assert.deepEqual(decoded, addons);

  const url = new URL(buildLauncherUrl({ brand: 'feishu', appId: 'cli_test123', addons }));
  assert.equal(url.origin, 'https://open.feishu.cn');
  assert.equal(url.pathname, '/page/launcher');
  assert.equal(url.searchParams.get('clientID'), 'cli_test123');
  assert.equal(url.searchParams.get('addons'), encoded);

  const applyUrl = new URL(buildScopeApplyUrl({ brand: 'lark', appId: 'cli_lark', scopes: ['im:message', 'docx:document:readonly'] }));
  assert.equal(applyUrl.origin, 'https://open.larksuite.com');
  assert.equal(applyUrl.pathname, '/page/scope-apply');
  assert.equal(applyUrl.searchParams.get('scopes'), 'docx:document:readonly,im:message');
});

test('scopes: syncRemoteScopes caches live payload and falls back to snapshot on error', async () => {
  clearRemoteScopesCache();
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    return {
      ok: true,
      async json() {
        return {
          version: '9.9.9',
          scopes: {
            im: {
              i18n_name: { zh_cn: '消息' },
              tenant_scopes: ['im:message'],
              user_scopes: ['im:message:readonly'],
            },
          },
        };
      },
    };
  };
  const r1 = await syncRemoteScopes({ brand: 'feishu', fetchImpl: mockFetch });
  assert.equal(r1.source, 'remote');
  assert.equal(r1.catalog.version, '9.9.9');
  const r2 = await syncRemoteScopes({ brand: 'feishu', fetchImpl: mockFetch });
  assert.equal(r2.source, 'remote-cache');
  assert.equal(calls, 1);

  clearRemoteScopesCache();
  const r3 = await syncRemoteScopes({
    brand: 'feishu',
    fetchImpl: async () => { throw new Error('network down'); },
  });
  assert.equal(r3.source, 'snapshot');
  assert.equal(Object.keys(r3.catalog.domains).length, 21);
});

test('errors: owner-routed classification for 99991672, 99991679, 429 and 99991663', () => {
  const appErr = classifyFeishuError(
    {
      code: 99991672,
      msg: 'Access denied',
      error: { permission_violations: [{ subject: 'docs:document.content:read' }] },
    },
    { brand: 'feishu', appId: 'cli_abc', identity: 'bot' },
  );
  assert.equal(appErr.type, 'permission');
  assert.equal(appErr.subtype, 'app_scope_not_applied');
  assert.equal(appErr.retryable, false);
  assert.deepEqual(appErr.missingScopes, ['docs:document.content:read']);
  assert.ok(appErr.consoleUrl?.includes('/page/launcher?clientID=cli_abc&addons='));

  const userErr = classifyFeishuError(
    {
      code: 99991679,
      msg: 'User scope missing [im:message.send_as_user]',
    },
    { brand: 'feishu', appId: 'cli_abc', identity: 'user' },
  );
  assert.equal(userErr.subtype, 'user_scope_missing');
  assert.equal(userErr.consoleUrl, null); // MUST NOT expose admin consoleUrl to end user
  assert.deepEqual(userErr.missingScopes, ['im:message.send_as_user']);

  const rateErr = classifyFeishuError(
    { response: { status: 429, headers: { 'x-ogw-ratelimit-reset': '7' }, data: { code: 99991400, msg: 'too many requests' } } },
  );
  assert.equal(rateErr.type, 'rate_limit');
  assert.equal(rateErr.retryable, true);
  assert.equal(rateErr.retryAfterSeconds, 7);

  const now = 1_700_000_000_000;
  assert.equal(parseRetryAfterSeconds({ 'x-ogw-ratelimit-reset': String(now + 4500) }, now), 5);
  assert.equal(parseRetryAfterSeconds({ 'x-ogw-ratelimit-reset': String(Math.floor(now / 1000) + 12) }, now), 12);

  const expErr = classifyFeishuError({ code: 99991663, msg: 'token expired' });
  assert.equal(expErr.subtype, 'token_expired');
  assert.equal(expErr.retryable, true);
});

test('sandbox: enforces workspace boundary, symlink escape, sensitive roots, read-only & noOverwrite', async () => {
  const root = await mkdtemp(join(tmpdir(), 'feishu-im-sb-'));
  const fakeHome = join(root, 'home');
  const workspace = join(root, 'ws');
  const outside = join(root, 'outside');
  await mkdir(join(fakeHome, '.ssh'), { recursive: true });
  await mkdir(workspace, { recursive: true });
  await mkdir(outside, { recursive: true });
  await writeFile(join(workspace, 'ok.txt'), 'hello');
  await writeFile(join(outside, 'secret.txt'), 'nope');
  await writeFile(join(fakeHome, '.ssh', 'id_rsa'), 'PRIVATE');
  await symlink(join(outside, 'secret.txt'), join(workspace, 'escape-link.txt'));

  try {
    const ok = await assertReadableFile('ok.txt', { workspaceDir: workspace, homeDir: fakeHome });
    assert.equal(ok.size, 5);

    await assert.rejects(
      () => assertReadableFile('escape-link.txt', { workspaceDir: workspace, homeDir: fakeHome }),
      (e) => e instanceof FeishuError && e.subtype === 'outside_workspace',
    );

    await assert.rejects(
      () => assertReadableFile(join(fakeHome, '.ssh', 'id_rsa'), { workspaceDir: workspace, sandboxMode: 'danger-full-access', homeDir: fakeHome }),
      (e) => e instanceof FeishuError && e.subtype === 'sensitive_path_blocked',
    );

    await assert.rejects(
      () => assertWritableFile('new.txt', { workspaceDir: workspace, sandboxMode: 'read-only', homeDir: fakeHome }),
      (e) => e instanceof FeishuError && e.subtype === 'read_only_sandbox',
    );

    await assert.rejects(
      () => assertWritableFile('ok.txt', { workspaceDir: workspace, noOverwrite: true, homeDir: fakeHome }),
      (e) => e instanceof FeishuError && e.subtype === 'file_exists',
    );

    const writable = await assertWritableFile('subdir/new.txt', { workspaceDir: workspace, homeDir: fakeHome });
    assert.ok(writable.path.endsWith('/subdir/new.txt'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
