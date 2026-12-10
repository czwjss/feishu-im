import test from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { mkdtemp, rm, symlink, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import {
  BOT_MINIMAL_TENANT_SCOPES,
  buildLauncherUrl,
  buildMissingScopeAddons,
  buildRegisterAddons,
  buildScopeApplyUrl,
  buildUserScopeString,
  clearRemoteScopesCache,
  encodeAddons,
  loadOfflineScopesSnapshot,
  REQUIRED_CALLBACKS,
  REQUIRED_TENANT_EVENTS,
  resolveDomainsForPreset,
  SCOPE_PRESETS,
  SENSITIVE_USER_SCOPE,
  syncRemoteScopes,
} from '../src/core/scopes.js';
import {
  classifyFeishuError,
  extractMissingScopes,
  FeishuError,
  parseRetryAfterSeconds,
} from '../src/core/errors.js';
import { assertReadableFile, assertWritableFile } from '../src/core/sandbox.js';

test('scopes: offline snapshot loads 21 domains and builds registerApp addons accurately', () => {
  const snap = loadOfflineScopesSnapshot();
  const allDomainKeys = Object.keys(snap.domains).sort();
  assert.equal(allDomainKeys.length, 21);
  assert.deepEqual(SCOPE_PRESETS, { QUICK: 'quick', ALL: 'all' });
  assert.deepEqual(resolveDomainsForPreset({ preset: 'core', catalog: snap }), allDomainKeys);
  assert.deepEqual(resolveDomainsForPreset({ preset: 'min', catalog: snap }), allDomainKeys);
  assert.deepEqual(resolveDomainsForPreset({ domains: ['docs', 'im', 'nonexistent', 'im'], catalog: snap }), ['docs', 'im']);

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

  const allWithoutSendAsUser = buildRegisterAddons({ preset: SCOPE_PRESETS.ALL, includeSendAsUser: false });
  assert.deepEqual(allWithoutSendAsUser.scopes.tenant, [...BOT_MINIMAL_TENANT_SCOPES]);
  assert.equal(allWithoutSendAsUser.scopes.user.length, all.scopes.user.length - 1);
  assert.ok(!allWithoutSendAsUser.scopes.user.includes(SENSITIVE_USER_SCOPE));

  const subsetAddons = buildRegisterAddons({ domains: ['im', 'docs', 'drive'], includeSendAsUser: false });
  assert.deepEqual(subsetAddons.scopes.tenant, [...BOT_MINIMAL_TENANT_SCOPES]);
  assert.ok(subsetAddons.scopes.user.length < allWithoutSendAsUser.scopes.user.length);

  const extraTenant = buildRegisterAddons({ domains: ['im'], extraTenantScopes: ['contact:user.id:readonly'] });
  assert.equal(extraTenant.scopes.tenant.length, 10);
  assert.ok(extraTenant.scopes.tenant.includes('contact:user.id:readonly'));

  const userScopeStr = buildUserScopeString({ domains: ['im', 'contact'], includeSendAsUser: false, extraScopes: ['calendar:calendar:read'] });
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

test('scopes: quick preset resolves empty domains, incremental mode respects send_as_user, missing scope addons default to user', () => {
  const snap = loadOfflineScopesSnapshot();
  assert.deepEqual(resolveDomainsForPreset({ preset: SCOPE_PRESETS.QUICK, catalog: snap }), []);
  assert.deepEqual(resolveDomainsForPreset({ preset: SCOPE_PRESETS.QUICK, domains: ['im'], catalog: snap }), ['im']);

  // Pure incremental mode omits SENSITIVE_USER_SCOPE unless explicitly requested
  assert.equal(
    buildUserScopeString({ preset: null, extraScopes: ['docx:document:readonly'], catalog: snap }),
    'docx:document:readonly offline_access',
  );
  assert.equal(
    buildUserScopeString({ preset: null, domains: [], extraScopes: ['docx:document:readonly'], includeSendAsUser: true, catalog: snap }),
    `docx:document:readonly ${SENSITIVE_USER_SCOPE} offline_access`,
  );
  // Explicit SENSITIVE_USER_SCOPE in extraScopes / extraUserScopes is never stripped
  assert.ok(
    buildUserScopeString({ preset: 'all', extraScopes: [SENSITIVE_USER_SCOPE], includeSendAsUser: false, catalog: snap })
      .split(' ')
      .includes(SENSITIVE_USER_SCOPE),
  );
  const incAddons = buildRegisterAddons({ preset: null, extraUserScopes: ['docx:document:readonly'], catalog: snap });
  assert.deepEqual(incAddons.scopes.user, ['docx:document:readonly', 'offline_access']);
  const explicitAddons = buildRegisterAddons({ preset: 'all', extraUserScopes: [SENSITIVE_USER_SCOPE], includeSendAsUser: false, catalog: snap });
  assert.ok(explicitAddons.scopes.user.includes(SENSITIVE_USER_SCOPE));

  // Default identity is 'user'
  assert.deepEqual(buildMissingScopeAddons({ missingScopes: ['im:message'] }), {
    scopes: { tenant: [], user: ['im:message'] },
  });
});

test('errors: null/undefined headers ignored, strict missing scope extraction, default user identity on 99991672', () => {
  assert.equal(parseRetryAfterSeconds({ 'x-ogw-ratelimit-reset': undefined, 'retry-after': null }), null);
  assert.equal(parseRetryAfterSeconds({ 'retry-after': [null] }), null);
  const noLogErr = classifyFeishuError({ response: { status: 400, headers: { 'x-tt-logid': undefined }, data: { code: 123, msg: 'bad' } } });
  assert.equal(noLogErr.logId, null);

  assert.deepEqual(
    extractMissingScopes({
      msg: 'Failed at [12:34:56] [2026-12-10 08:09:10] [foo:] [:bar] [foo::bar] missing [im:message, docx:document:readonly, drive:file:*]',
    }),
    ['docx:document:readonly', 'drive:file:*', 'im:message'],
  );

  const defaultErr = classifyFeishuError(
    { code: 99991672, msg: 'Access denied [docx:document:readonly]' },
    { brand: 'feishu', appId: 'cli_default_user' },
  );
  const addonsParam = new URL(defaultErr.consoleUrl).searchParams.get('addons');
  const decoded = JSON.parse(gunzipSync(Buffer.from(addonsParam, 'base64url')).toString('utf8'));
  assert.deepEqual(decoded, { scopes: { tenant: [], user: ['docx:document:readonly'] } });
});

test('sandbox: follows dangling leaf/intermediate symlinks, catches cycles, enforces policy before stat', async () => {
  const root = await mkdtemp(join(tmpdir(), 'feishu-im-sb-dangling-'));
  const fakeHome = join(root, 'home');
  const workspace = join(root, 'ws');
  const outside = join(root, 'outside');
  await mkdir(join(fakeHome, '.ssh'), { recursive: true });
  await mkdir(workspace, { recursive: true });
  await mkdir(outside, { recursive: true });
  await symlink(join(outside, 'future-leaf.txt'), join(workspace, 'dangling-leaf.txt'));
  await symlink(join(outside, 'future-dir'), join(workspace, 'dangling-dir'));
  await symlink(join(workspace, 'loop-b'), join(workspace, 'loop-a'));
  await symlink(join(workspace, 'loop-a'), join(workspace, 'loop-b'));

  try {
    await assert.rejects(
      () => assertWritableFile('dangling-leaf.txt', { workspaceDir: workspace, homeDir: fakeHome }),
      (e) => e instanceof FeishuError && e.subtype === 'outside_workspace',
    );
    await assert.rejects(
      () => assertWritableFile('dangling-dir/nested/out.txt', { workspaceDir: workspace, homeDir: fakeHome }),
      (e) => e instanceof FeishuError && e.subtype === 'outside_workspace',
    );
    await assert.rejects(
      () => assertWritableFile('loop-a', { workspaceDir: workspace, homeDir: fakeHome }),
      (e) => e instanceof FeishuError && e.subtype === 'symlink_loop',
    );
    await assert.rejects(
      () => assertReadableFile(join(outside, 'nonexistent.txt'), { workspaceDir: workspace, homeDir: fakeHome }),
      (e) => e instanceof FeishuError && e.subtype === 'outside_workspace',
    );
    await assert.rejects(
      () => assertReadableFile(join(fakeHome, '.ssh', 'missing_key'), { workspaceDir: workspace, sandboxMode: 'danger-full-access', homeDir: fakeHome }),
      (e) => e instanceof FeishuError && e.subtype === 'sensitive_path_blocked',
    );
    await assert.rejects(
      () => assertReadableFile('missing-inside.txt', { workspaceDir: workspace, homeDir: fakeHome }),
      (e) => e instanceof FeishuError && e.subtype === 'file_not_found',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('contact-cache: isolates identity keys, skips negative-caching aborts, isolates waiter signals, respects clear epoch', async () => {
  const { ContactNameCache } = await import('../src/core/contact-cache.js');
  const calls = [];
  let mode = 'normal';
  let releasePending;

  const cache = new ContactNameCache({
    client: {
      async request(req) {
        calls.push(req);
        if (mode === 'abort') throw new FeishuError({ type: 'cancelled', subtype: 'aborted', message: 'aborted' });
        if (mode === 'err-canceled') throw Object.assign(new Error('canceled'), { code: 'ERR_CANCELED' });
        if (mode === 'wait') {
          return new Promise((res) => { releasePending = res; });
        }
        if (req.identity === 'bot') throw new Error('forbidden');
        return { data: { user: { name: '张三' } } };
      },
    },
  });

  // 1. Bot miss does not poison user lookup
  assert.equal(await cache.resolve('ou_1', { identity: 'bot' }), '');
  assert.equal(await cache.resolve('ou_1', { identity: 'user' }), '张三');

  // 2. prime() satisfies both identities
  cache.prime('ou_primed', '李四');
  assert.equal(await cache.resolve('ou_primed', { identity: 'user' }), '李四');
  assert.equal(await cache.resolve('ou_primed', { identity: 'bot' }), '李四');

  // 3. Aborted errors are not negative-cached
  mode = 'abort';
  assert.equal(await cache.resolve('ou_2', { identity: 'user' }), '');
  mode = 'err-canceled';
  assert.equal(await cache.resolve('ou_2', { identity: 'user' }), '');
  mode = 'normal';
  assert.equal(await cache.resolve('ou_2', { identity: 'user' }), '张三');
  assert.equal(calls.filter((c) => c.path.includes('ou_2')).length, 3);

  // 4. Individual waiter abort does not pass signal into client.request or cancel sibling waiter
  mode = 'wait';
  const ac1 = new AbortController();
  const ac2 = new AbortController();
  const w1 = cache.resolve('ou_3', { identity: 'user', signal: ac1.signal });
  const w2 = cache.resolve('ou_3', { identity: 'user', signal: ac2.signal });
  assert.equal(calls.at(-1).signal, undefined);
  ac1.abort();
  assert.equal(await w1, '');
  releasePending({ data: { user: { name: '王五' } } });
  assert.equal(await w2, '王五');

  // 5. clear() prevents stale inflight completion from repopulating cache
  const stale = cache.resolve('ou_4', { identity: 'user' });
  const resolveStale = releasePending;
  cache.clear();
  resolveStale({ data: { user: { name: '旧租户' } } });
  await stale;
  mode = 'normal';
  assert.equal(await cache.resolve('ou_4', { identity: 'user' }), '张三');
});

test('card-builder & message-codec: long column keys, tone validation, footer font nesting, repeated table cells, streamingCard, defaults & signal', async () => {
  const { buildStructuredCard } = await import('../src/core/card-builder.js');
  const {
    extractInteractiveCardText,
    extractMessageContent,
    fetchMessageImagePart,
    fetchQuotedMessageSummary,
  } = await import('../src/core/message-codec.js');

  // 1. Long untruncated string header preserves srcKey while truncating display_name to 40 chars
  const longHeader = '这是一个超过四十个字符长度限制的完整表格列标题用于验证原始键名不会被截断导致行校验失败';
  assert.ok(longHeader.length > 40);
  const { cardObj } = buildStructuredCard({
    table: {
      columns: [longHeader],
      rows: [{ [longHeader]: '正常' }],
    },
    footer: "状态: <font color='green'>正常</font> · 已同步 `<font color='red'>raw</font>`",
  });
  const tableEl = cardObj.body.elements.find((e) => e.tag === 'table');
  assert.equal(tableEl.columns[0].display_name.length, 40);
  assert.equal(tableEl.rows[0].c0, '正常');

  // 2. Footer wraps only text outside normalized <font> tags (no nested <font>)
  const footerEl = cardObj.body.elements.at(-1);
  assert.equal(
    footerEl.content,
    "<font color='grey'>状态: </font><font color='green'>正常</font><font color='grey'> · 已同步 </font><font color='grey'>`<font color='red'>raw</font>`</font>",
  );

  // 3. Tone validated even without title
  assert.throws(
    () => buildStructuredCard({ content: 'hi', tone: 'bogus' }),
    (e) => e instanceof FeishuError && e.subtype === 'invalid_param' && e.message.includes('无效的 tone'),
  );
  assert.throws(
    () => buildStructuredCard({ content: 'hi', tone: 'success' }),
    (e) => e instanceof FeishuError && e.subtype === 'invalid_param' && e.message.includes('title'),
  );

  // 4. extractInteractiveCardText keeps repeated table cells & honors maxChars across all fallbacks
  const repeatedTable = {
    schema: '2.0',
    body: {
      elements: [{
        tag: 'table',
        columns: [{ name: 'k', display_name: '项' }, { name: 'v', display_name: '结果' }],
        rows: [
          { k: 'A', v: '通过' },
          { k: 'B', v: '通过' },
          { k: 'C', v: 0 },
          { k: 'D', v: 0 },
        ],
      }],
    },
  };
  const extracted = extractInteractiveCardText(repeatedTable, '');
  assert.equal(extracted.match(/通过/g)?.length, 2);
  assert.equal(extracted.match(/\b0\b/g)?.length, 2);
  assert.equal(extractInteractiveCardText(null, 'x'.repeat(50), 12).length, 12);
  assert.equal(extractInteractiveCardText({ title: 'T'.repeat(50) }, '', 10).length, 10);
  assert.equal(extractInteractiveCardText({}, 'r'.repeat(50), 15).length, 15);

  // 5. streamingCard ignores literal "streaming_mode": true inside markdown body text
  const proseCard = {
    msg_type: 'interactive',
    body: {
      content: JSON.stringify({
        schema: '2.0',
        body: { elements: [{ tag: 'markdown', content: '示例字段 `"streaming_mode": true`' }] },
      }),
    },
  };
  assert.equal(extractMessageContent(proseCard).streamingCard, false);

  // 6. fetchQuotedMessageSummary & fetchMessageImagePart default identity='user' and forward signal
  const ac = new AbortController();
  let quoteReq = null;
  await fetchQuotedMessageSummary(
    {
      async request(req) {
        quoteReq = req;
        return { data: { items: [{ msg_type: 'text', body: { content: JSON.stringify({ text: 'hello' }) } }] } };
      },
    },
    'om_q1',
    { signal: ac.signal },
  );
  assert.equal(quoteReq.identity, 'user');
  assert.equal(quoteReq.signal, ac.signal);

  let imgCallOpts = null;
  await fetchMessageImagePart(
    {
      async call(_op, opts) {
        imgCallOpts = opts;
        return null;
      },
    },
    { messageId: 'om_i1', imageKey: 'img_1', signal: ac.signal },
  );
  assert.equal(imgCallOpts.identity, 'user');
  assert.equal(imgCallOpts.signal, ac.signal);
});
