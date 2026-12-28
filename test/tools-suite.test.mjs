import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, truncate, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';

import {
  createControlTool,
  createFeishuTools,
  normalizeMentions,
  normalizeSearchUserItem,
  parseFeishuResourceRef,
  registerFeishuTools,
  renderToolResult,
  resolveActionIdentity,
  resolveErrorIdentity,
  sanitizeCardMarkdown,
  sleepWithSignal,
} from '../src/tools/index.js';
import { isReadOnlyApiCall } from '../src/tools/raw-api.js';
import { FeishuError } from '../src/core/errors.js';
import {
  extractInteractiveCardText,
  extractMessageContent,
  stripCardImagePlaceholders,
} from '../src/core/message-codec.js';

function createMockCore(handlers = {}) {
  const calls = [];
  let userAuthorized = handlers.userAuthorized !== false;
  return {
    calls,
    setUserAuthorized(v) { userAuthorized = v; },
    configStore: { app: { appId: 'cli_t1', brand: 'feishu' } },
    userAuth: {
      status: () => ({ authorized: userAuthorized, user: userAuthorized ? { openId: 'ou_me', name: '我' } : null }),
    },
    client: {
      resolveIdentity: (req = 'auto', { defaultIdentity = 'user' } = {}) => {
        if (req === 'bot' || req === 'user') return req;
        return defaultIdentity === 'bot' ? 'bot' : 'user';
      },
      async call(op, opts) {
        calls.push({ kind: 'call', opts });
        const fakeSdk = {
          im: {
            v1: {
              message: {
                create: async (p) => (handlers.imCreate ? handlers.imCreate(p, opts) : { code: 0, data: { message_id: 'om_sent', chat_id: p.data.receive_id } }),
                reply: async (p) => (handlers.imReply ? handlers.imReply(p, opts) : { code: 0, data: { message_id: 'om_replied', thread_id: 'omt_1' } }),
                delete: async (p) => ({ code: 0, data: { deleted: p.path.message_id } }),
              },
              messageReaction: {
                create: async (p) => ({ code: 0, data: { reaction_id: 'react_1', emoji: p.data.reaction_type.emoji_type } }),
                delete: async () => ({ code: 0 }),
              },
              messageResource: {
                get: async (p) => (handlers.imResource ? handlers.imResource(p, opts) : Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])),
              },
              image: {
                create: async (p) => (handlers.imImageCreate ? handlers.imImageCreate(p, opts) : { code: 0, data: { image_key: 'img_up_default' } }),
              },
              file: {
                create: async (p) => (handlers.imFileCreate ? handlers.imFileCreate(p, opts) : { code: 0, data: { file_key: 'file_up_default' } }),
              },
            },
          },
          drive: {
            v1: {
              file: {
                download: async () => Buffer.from('raw-file-bytes'),
                uploadAll: async (p) => (handlers.driveUploadAll
                  ? handlers.driveUploadAll(p, opts)
                  : { code: 0, data: { file_token: 'box_up_1', name: p.data.file_name } }),
                uploadPrepare: async (p) => (handlers.driveUploadPrepare
                  ? handlers.driveUploadPrepare(p, opts)
                  : { code: 0, data: { upload_id: 'up_1', block_size: 4, block_num: 1 } }),
                uploadPart: async (p) => (handlers.driveUploadPart ? handlers.driveUploadPart(p, opts) : {}),
                uploadFinish: async (p) => (handlers.driveUploadFinish
                  ? handlers.driveUploadFinish(p, opts)
                  : { code: 0, data: { file_token: 'box_chunk_1', version: '2' } }),
              },
            },
          },
        };
        return op(fakeSdk, undefined);
      },
      async request(req) {
        calls.push({ kind: 'request', req });
        if (handlers.request) return handlers.request(req);
        return { code: 0, data: {} };
      },
      async requestAllPages(req) {
        calls.push({ kind: 'requestAllPages', req });
        return { items: [{ id: 1 }, { id: 2 }], pages: 2, hasMore: false, nextPageToken: null };
      },
    },
  };
}

function parseEnvelope(result) {
  if (result && typeof result === 'object' && !Array.isArray(result) && !Array.isArray(result.content)) {
    return result;
  }
  const text = result?.content?.[0]?.text ?? result?.[0]?.text ?? '';
  const lines = text.trim().split('\n');
  return JSON.parse(lines[lines.length - 1]);
}

async function assertToolError(promise, expectedSubtype) {
  await assert.rejects(promise, (err) => {
    assert.ok(err instanceof Error);
    assert.equal(err.envelope?.ok, false);
    assert.equal(err.envelope?.error?.subtype, expectedSubtype);
    assert.equal(err.code, expectedSubtype);
    assert.ok(err.message.includes(expectedSubtype));
    return true;
  });
}

function createFakeAvatarTracker({
  sessionMap = { sess_av: 'oc_src' },
  manualSessions = new Set(),
  suspended = new Map(),
  preflightFn = null,
} = {}) {
  const chains = new Map();
  const recordedSelf = [];
  const ambiguous = [];
  const guardCalls = [];
  const runGuardCalls = [];
  const selfSendEvents = [];

  const withSortedLocks = async (ids, fn) => {
    const unique = [...new Set(ids.filter(Boolean))].sort();
    const runAt = async (idx) => {
      if (idx >= unique.length) return fn();
      const cid = unique[idx];
      const prev = chains.get(cid) ?? Promise.resolve();
      let release;
      const gate = new Promise((r) => { release = r; });
      const chained = prev.then(() => gate);
      chains.set(cid, chained);
      await prev;
      try {
        return await runAt(idx + 1);
      } finally {
        release();
        if (chains.get(cid) === chained) chains.delete(cid);
      }
    };
    return runAt(0);
  };

  const tracker = {
    recordedSelf,
    ambiguous,
    guardCalls,
    runGuardCalls,
    selfSendEvents,
    setSuspended(chatId, info) {
      if (!info) suspended.delete(chatId);
      else suspended.set(chatId, info);
    },
    setManual(sessionId, isManual) {
      if (isManual) manualSessions.add(sessionId);
      else manualSessions.delete(sessionId);
    },
    isAvatarSession: (sid) => Boolean(sid && Object.hasOwn(sessionMap, sid)),
    chatIdForSession: (sid) => (sid ? (sessionMap[sid] ?? '') : ''),
    isManualTurn: (session) => Boolean(session?.id && manualSessions.has(session.id)),
    isAvatarAutoTurn: (session) => Boolean(session?.id && Object.hasOwn(sessionMap, session.id) && !manualSessions.has(session.id)),
    isChatSuspended: (cid) => suspended.has(cid),
    async checkSendAllowed(cid, { preflight = true } = {}) {
      const local = suspended.get(cid);
      if (local) return { allowed: false, reason: 'owner_takeover', chatId: cid, ...local };
      if (preflight && preflightFn) {
        const res = await preflightFn(cid);
        if (res && res.allowed === false) return { chatId: cid, ...res };
      }
      const after = suspended.get(cid);
      if (after) return { allowed: false, reason: 'owner_takeover', chatId: cid, ...after };
      return { allowed: true };
    },
    async guardAvatarOutbound(session, { targetChatId = '', preflight = true } = {}) {
      guardCalls.push({ sessionId: session?.id ?? '', targetChatId, preflight });
      if (!tracker.isAvatarAutoTurn(session)) return { allowed: true };
      const sourceChatId = tracker.chatIdForSession(session.id);
      const ids = [...new Set([sourceChatId, targetChatId].filter(Boolean))];
      for (const cid of ids) {
        const check = await tracker.checkSendAllowed(cid, { preflight });
        if (check.allowed === false) return check;
      }
      return { allowed: true };
    },
    async runWithAvatarOutboundGuard(session, { targetChatId = '', trackSelfSend = false, selfSendChatId = '', preflight = true } = {}, fn) {
      runGuardCalls.push({ sessionId: session?.id ?? '', targetChatId, trackSelfSend, selfSendChatId, preflight });
      const sourceChatId = tracker.chatIdForSession(session?.id);
      return withSortedLocks([sourceChatId, targetChatId, selfSendChatId], async () => {
        if (tracker.isAvatarAutoTurn(session)) {
          const check = await tracker.guardAvatarOutbound(session, { targetChatId, preflight });
          if (check.allowed === false) return { blocked: true, check };
        }
        if (trackSelfSend && selfSendChatId) selfSendEvents.push({ op: 'begin', chatId: selfSendChatId });
        try {
          return { blocked: false, value: await fn() };
        } finally {
          if (trackSelfSend && selfSendChatId) selfSendEvents.push({ op: 'release', chatId: selfSendChatId });
        }
      });
    },
    async recordSelfMessage(chatId, messageId) {
      recordedSelf.push({ chatId, messageId });
    },
    recordAmbiguousSelfSend(chatId, payload) {
      ambiguous.push({ chatId, payload });
    },
  };
  return tracker;
}

test('tools contract & registration: schema strictness, helpers, and per-tool isolation', async () => {
  {
  const ALLOWED_TOP_KEYS = new Set([
    'name', 'description', 'timeoutMs', 'isConcurrencySafe', 'presentCall', 'parameters', 'execute', 'output',
  ]);
  const tools = createFeishuTools({ core: createMockCore() });
  assert.deepEqual(tools.map((t) => t.name), ['feishu_contact', 'feishu_im', 'feishu_docs', 'feishu_api']);
  const allTools = [...tools, createControlTool()];

  for (const tool of allTools) {
    // No leaked private fields such as errorContext
    for (const key of Object.keys(tool)) {
      assert.ok(ALLOWED_TOP_KEYS.has(key), `${tool.name} has unexpected top-level key: ${key}`);
    }
    assert.equal(typeof tool.presentCall, 'function', `${tool.name} missing presentCall`);
    const card = tool.presentCall({ action: 'search', path: 'calendar/v4/calendars' });
    assert.equal(card.card, 'generic');
    assert.ok(['read', 'search', 'edit', 'other'].includes(card.kind));
    assert.ok(typeof card.title === 'string' && card.title.length > 0);

    // Output contract required by DSH 0.2.2+ (`output: { schema, render }`)
    assert.ok(tool.output && typeof tool.output === 'object', `${tool.name} missing output contract`);
    assert.equal(tool.output.schema?.type, 'object', `${tool.name} output.schema must be object`);
    assert.equal(typeof tool.output.schema?.additionalProperties, 'boolean', `${tool.name} output.schema missing additionalProperties`);
    assert.equal(typeof tool.output.render, 'function', `${tool.name} missing output.render`);
    const rendered = tool.output.render({}, { ok: true, summary: '测试摘要', count: 1 });
    assert.ok(Array.isArray(rendered) && rendered[0]?.type === 'text' && rendered[0].text.includes('测试摘要'));

    // Top-level JSON Schema strictness
    assert.equal(tool.parameters.type, 'object');
    assert.equal(tool.parameters.additionalProperties, false, `${tool.name} missing additionalProperties: false`);

    for (const [propName, schema] of Object.entries(tool.parameters.properties)) {
      assert.equal(schema.minimum, undefined, `${tool.name}.${propName} uses unsupported minimum`);
      assert.equal(schema.maximum, undefined, `${tool.name}.${propName} uses unsupported maximum`);
      if (schema.type === 'array') {
        assert.ok(schema.items && typeof schema.items.type === 'string', `${tool.name}.${propName} array missing items.type`);
      }
      if (schema.type === 'object') {
        assert.equal(typeof schema.additionalProperties, 'boolean', `${tool.name}.${propName} object missing explicit additionalProperties`);
      }
    }
  }

  assert.equal(normalizeMentions('hi <at id="ou_1">A</at> <at open_id=ou_2>B</at>'), 'hi <at user_id="ou_1">A</at> <at user_id="ou_2">B</at>');
  assert.equal(
    sanitizeCardMarkdown('ok ![a](img_v3_keep) and ![local](/tmp/x.png) and ![web](https://a.b/c.png)'),
    'ok ![a](img_v3_keep) and [图片: local] and [图片: web]',
  );
  const ref = parseFeishuResourceRef('https://foo.feishu.cn/docx/doxcnABC123#share-blk_77');
  assert.deepEqual(ref, { kind: 'docx', token: 'doxcnABC123', shareBlockId: 'blk_77' });
  const user = normalizeSearchUserItem({
    id: 'ou_zhang',
    display_info: '<h>张三</h>\n研发部\n[3天前联系]',
    meta_data: { i18n_names: { zh_cn: '张三' }, enterprise_mail_address: 'zhangsan@corp.com' },
  });
  assert.deepEqual(user, {
    openId: 'ou_zhang',
    name: '张三',
    email: 'zhangsan@corp.com',
    displayInfo: '张三\n研发部\n[3天前联系]',
  });
  }

  {
  const core = createMockCore();
  const errors = [];
  const registered = [];
  const disposed = [];
  const fakeRegistry = {
    register(tool) {
      if (tool.name === 'feishu_contact') {
        throw new TypeError('simulated DSH host schema rejection');
      }
      registered.push(tool.name);
      return () => { disposed.push(tool.name); };
    },
  };
  const okTools = registerFeishuTools(fakeRegistry, {
    core,
    logger: { error: (msg) => errors.push(msg) },
  });
  assert.deepEqual(registered, ['feishu_im', 'feishu_docs', 'feishu_api']);
  assert.equal(okTools.length, 3);
  assert.equal(errors.length, 1);
  assert.ok(errors[0].includes('feishu_contact'));
  assert.ok(errors[0].includes('simulated DSH host schema rejection'));

  okTools.dispose();
  assert.deepEqual(disposed, ['feishu_api', 'feishu_docs', 'feishu_im']);
  // Idempotent second dispose call
  okTools.dispose();
  assert.deepEqual(disposed, ['feishu_api', 'feishu_docs', 'feishu_im']);
  }
});

test('tools: live DSH @deepseek-ai/dsh-tools host contract smoke check (when DSH is installed)', async (t) => {
  const candidates = [
    '/opt/homebrew/bin/dsh',
    '/usr/local/bin/dsh',
  ];
  let dshToolsMod = null;
  for (const bin of candidates) {
    try {
      const binReal = await realpath(bin);
      const pkgDir = dirname(dirname(binReal));
      const toolsEntry = join(pkgDir, 'node_modules', '@deepseek-ai', 'dsh-tools', 'lib', 'index.js');
      dshToolsMod = await import(pathToFileURL(toolsEntry).href);
      break;
    } catch {}
  }
  if (!dshToolsMod?.assertSupportedJsonSchema || !dshToolsMod?.validateJsonSchemaValue) {
    t.skip('local DSH installation not found');
    return;
  }

  const tools = [...createFeishuTools({ core: createMockCore() }), createControlTool()];
  for (const tool of tools) {
    assert.equal(typeof tool.output?.render, 'function', `${tool.name} missing output.render`);
    dshToolsMod.assertSupportedJsonSchema(tool.parameters);
    dshToolsMod.assertSupportedJsonSchema(tool.output.schema);
    const sampleValue = { ok: true, action: 'smoke', summary: 'ok', items: [] };
    const violations = dshToolsMod.validateJsonSchemaValue(tool.output.schema, sampleValue, 'value');
    assert.deepEqual(violations, [], `${tool.name} output.schema rejected sample: ${violations.join('; ')}`);
    const rendered = tool.output.render({}, sampleValue);
    assert.ok(Array.isArray(rendered) && rendered.length > 0 && rendered[0].type === 'text');
  }
});

test('codec: CardKit 2.0 json_card unwrapping and interactive card text extraction', async () => {
  {
  const innerCard = {
    schema: '2.0',
    header: { property: { title: { property: { content: '联调回执' } } } },
    body: {
      tag: 'body',
      property: {
        elements: [{
          id: 'stream_md',
          tag: 'markdown',
          property: {
            elements: [{ id: 'stream_md_0', tag: 'plain_text', property: { content: '联调测试收到' } }],
            markdownElements: [],
          },
        }],
      },
    },
    config: { streamingMode: true, summary: { content: '联调测试收到' } },
  };
  const msg = {
    msg_type: 'interactive',
    body: { content: JSON.stringify({ json_card: JSON.stringify(innerCard) }) },
  };
  const parsed = extractMessageContent(msg);
  assert.equal(parsed.streamingCard, true);
  assert.equal(parsed.text, '[卡片: 联调回执]\n联调测试收到');

  // Non-streaming CardKit 2.0 without header
  const doneCard = {
    schema: '2.0',
    body: innerCard.body,
    config: { streamingMode: false, summary: { content: '联调测试收到' } },
  };
  const doneParsed = extractMessageContent({
    msg_type: 'interactive',
    body: { content: JSON.stringify({ json_card: JSON.stringify(doneCard) }) },
  });
  assert.equal(doneParsed.streamingCard, false);
  assert.equal(doneParsed.text, '联调测试收到');
  }

  {
  const shared = { tag: 'plain_text', content: '共享标签' };
  const richCard = {
    schema: '2.0',
    header: {
      title: { tag: 'plain_text', content: '发布评审' },
      subtitle: { tag: 'plain_text', content: '灰度批次 A' },
    },
    body: {
      elements: [
        { tag: 'button', text: { tag: 'plain_text', content: '忽略按钮' } },
        {
          tag: 'div',
          text: { tag: 'lark_md', content: '主状态正常' },
          extra: { tag: 'plain_text', content: '附加徽标' },
        },
        {
          tag: 'table',
          columns: [
            { name: 'item', display_name: '核验项' },
            { name: 'count', display_name: '数量' },
          ],
          rows: [
            { item: '私聊送达', count: 3, extra_note: shared },
            { item: '群聊回退', count: 1, extra_note: { tag: 'markdown', content: '已通过' } },
          ],
        },
      ],
    },
  };
  const extracted = extractInteractiveCardText(richCard, '');
  assert.ok(extracted.includes('[卡片: 发布评审]'));
  assert.ok(extracted.includes('灰度批次 A'));
  assert.ok(extracted.includes('主状态正常'));
  assert.ok(extracted.includes('附加徽标'));
  assert.ok(extracted.includes('核验项'));
  assert.ok(extracted.includes('私聊送达'));
  assert.ok(extracted.includes('3'));
  assert.ok(extracted.includes('共享标签'));
  assert.ok(extracted.includes('已通过'));
  assert.ok(!extracted.includes('忽略按钮'));

  // Image-only card produces empty text after stripCardImagePlaceholders while collecting imageKeys
  const imgKeys = [];
  const imgOnlyText = extractInteractiveCardText(
    { schema: '2.0', body: { elements: [{ tag: 'img', img_key: 'img_v3_solo' }] } },
    '',
    1200,
    { imageKeys: imgKeys },
  );
  assert.equal(imgOnlyText, '[图片]');
  assert.deepEqual(imgKeys, ['img_v3_solo']);
  assert.equal(stripCardImagePlaceholders(imgOnlyText), '');
  assert.equal(stripCardImagePlaceholders('标题\n[图片 image_key=img_1]\n说明'), '标题 说明');

  // Empty card with raw='' returns '' (no raw JSON dump)
  assert.equal(extractInteractiveCardText({ schema: '2.0', body: { elements: [{ tag: 'hr' }] } }, ''), '');

  // Cyclic card object does not overflow stack
  const cyclic = { schema: '2.0', body: { elements: [] } };
  cyclic.body.elements.push({ tag: 'plain_text', content: '循环前正文' }, cyclic);
  assert.equal(extractInteractiveCardText(cyclic, ''), '循环前正文');

  // extractMessageContent returns fileKey for file/audio/media and '' otherwise
  assert.equal(
    extractMessageContent({ msg_type: 'file', body: { content: JSON.stringify({ file_key: 'file_v3_a', file_name: 'a.pdf' }) } }).fileKey,
    'file_v3_a',
  );
  assert.equal(
    extractMessageContent({ msg_type: 'audio', body: { content: JSON.stringify({ file_key: 'file_aud_1' }) } }).fileKey,
    'file_aud_1',
  );
  assert.equal(
    extractMessageContent({ msg_type: 'media', body: { content: JSON.stringify({ file_key: 'file_vid_1' }) } }).fileKey,
    'file_vid_1',
  );
  assert.equal(
    extractMessageContent({ msg_type: 'text', body: { content: JSON.stringify({ text: 'hi' }) } }).fileKey,
    '',
  );
  }
});

test('feishu_contact: user search, email lookup, and me', async () => {
  const seen = [];
  const core = createMockCore({
    request: async (req) => {
      seen.push(req);
      if (req.path === '/open-apis/contact/v3/users/search') {
        return {
          data: {
            items: [{
              id: 'ou_zhang',
              display_info: '<h>张三</h>\n基础架构部',
              meta_data: { i18n_names: { zh_cn: '张三', en_us: 'Zhang San' }, mail_address: 'zs@example.com' },
            }],
            has_more: false,
          },
        };
      }
      if (req.path === '/open-apis/contact/v3/users/batch_get_id') {
        return { data: { user_list: [{ user_id: 'ou_li', email: 'li@example.com' }] } };
      }
      if (req.path === '/open-apis/authen/v1/user_info') {
        return { data: { open_id: 'ou_me', name: '张明' } };
      }
      return { data: {} };
    },
  });
  const contact = createFeishuTools({ core }).find((t) => t.name === 'feishu_contact');
  assert.deepEqual(contact.parameters.properties.identity.enum, ['auto', 'user']);

  const res = await contact.execute({ action: 'search', query: '张三', hasChatted: true });
  const env = parseEnvelope(res);
  assert.equal(env.identity, 'user');
  assert.equal(env.items[0].openId, 'ou_zhang');
  assert.equal(env.items[0].name, '张三');
  assert.equal(env.items[0].email, 'zs@example.com');
  assert.equal(seen[0].data.filter.has_contact, true);

  await assertToolError(contact.execute({ action: 'search', query: '张三', identity: 'bot' }), 'user_identity_required');
  await assertToolError(contact.execute({ action: 'lookup', emails: ['li@example.com'], identity: 'bot' }), 'user_identity_required');
  await assertToolError(contact.execute({ action: 'get', userId: 'ou_1', identity: 'bot' }), 'user_identity_required');
  await assertToolError(contact.execute({ action: 'me', identity: 'bot' }), 'user_identity_required');
  await assertToolError(contact.execute({ action: 'departments', query: '研发', identity: 'bot' }), 'user_identity_required');
  await assertToolError(contact.execute({ action: 'lookup', emails: ['li@example.com'], identity: 'guest' }), 'invalid_enum');
  await assertToolError(contact.execute({ action: 'lookup', emails: [123] }), 'invalid_type');

  const lookup = await contact.execute({ action: 'lookup', emails: ['li@example.com'] });
  assert.equal(parseEnvelope(lookup).identity, 'user');
  assert.equal(parseEnvelope(lookup).items[0].openId, 'ou_li');

  const me = await contact.execute({ action: 'me' });
  assert.equal(parseEnvelope(me).user.open_id, 'ou_me');
});

test('feishu_im: messaging, media, idempotency, and outbound guards', async () => {
  {
  const ws = await mkdtemp(join(tmpdir(), 'feishu-im-unified-'));
  let lastCreate = null;
  let lastReply = null;
  const core = createMockCore({
    imCreate: (p) => { lastCreate = p; return { code: 0, data: { message_id: 'om_1', chat_id: 'oc_1' } }; },
    imReply: (p) => { lastReply = p; return { code: 0, data: { message_id: 'om_2', thread_id: 'omt_9' } }; },
    imResource: async (p) => (p.params.type === 'image'
      ? Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
      : Buffer.from('hello-attachment')),
    request: async (req) => {
      if (req.path === '/open-apis/im/v1/messages/search') return { data: { items: ['om_a'], has_more: false } };
      if (req.path === '/open-apis/im/v1/messages/mget') {
        return {
          data: {
            items: [{
              message_id: 'om_a',
              chat_id: 'oc_group',
              msg_type: 'text',
              create_time: '1700000000000',
              sender: { id: 'ou_1', sender_name: 'Alice' },
              body: { content: JSON.stringify({ text: '发布窗口确认' }) },
            }],
          },
        };
      }
      if (req.path === '/open-apis/im/v1/chats/batch_query') return { data: { items: [{ chat_id: 'oc_group', name: '发布群' }] } };
      if (req.path === '/open-apis/im/v1/chat_p2p/batch_query') return { data: { p2p_chats: [{ chat_id: 'oc_p2p_1' }] } };
      if (req.path === '/open-apis/im/v1/messages') return { data: { items: [], has_more: false } };
      if (req.path === '/open-apis/im/v2/chats/search') {
        return {
          data: {
            items: [{ meta_data: { chat_id: 'oc_dev', name: '研发协作群', description: '日常研发', owner_id: 'ou_owner' } }],
            has_more: false,
          },
        };
      }
      return { data: {} };
    },
  });
  const harness = {
    async saveImage({ mediaType, data }) {
      return { attachmentId: 'att_1', mediaType, bytes: data.length, width: 10, height: 10 };
    },
  };
  const im = createFeishuTools({ core, harness }).find((t) => t.name === 'feishu_im');
  const ctx = { agent: { session: { header: { cwd: ws } } } };

  try {
    const r1 = await im.execute({ action: 'send', chatId: 'oc_1', content: '你好 <at id="ou_9">张三</at>' }, ctx);
    assert.equal(lastCreate.data.msg_type, 'interactive');
    assert.equal(JSON.parse(lastCreate.data.content).schema, '2.0');
    assert.ok(lastCreate.data.content.includes('<at user_id=\\"ou_9\\">'));
    assert.equal(parseEnvelope(r1).messageId, 'om_1');

    // Both format="markdown" and format="text" are rejected so all text replies use Card 2.0 strictly.
    await assertToolError(
      im.execute({ action: 'send', chatId: 'oc_1', format: 'markdown', content: '自然气泡 **加粗**' }, ctx),
      'invalid_enum',
    );
    await assertToolError(
      im.execute({ action: 'send', chatId: 'oc_1', format: 'text', content: '/status' }, ctx),
      'invalid_enum',
    );

    // Declarative semantic fields compile to clean Card 2.0 (2-col weighted fields, root table, collapsed details, auto fill for >=4 cols)
    await im.execute({
      action: 'send',
      chatId: 'oc_1',
      title: '发布评审',
      subtitle: '灰度批次 A',
      tone: 'success',
      tags: ['已通过'],
      content: '状态 <font color="green">正常</font> <font color="#ff0000">无红字源码</font> `<font color="#000">` **ok**<br/>下一行',
      fields: [
        { label: '范围', value: '客服群' },
        { label: '窗口', value: '今晚 20:00' },
        { label: '负责人', value: '<at id="ou_2">王五</at>' },
      ],
      table: {
        columns: ['项', '环境', '耗时', '结果'],
        rows: [['单测', 'CI', '1.6s', '通过']],
      },
      details: [{ title: '核验记录', content: '- 已验证' }],
      footer: '[评审单](https://example.com/pr)',
    }, ctx);
    const structured = JSON.parse(lastCreate.data.content);
    assert.equal(structured.schema, '2.0');
    assert.equal(structured.config.width_mode, 'default');
    assert.equal('wide_screen_mode' in structured.config, false);
    assert.equal(structured.header.template, 'green');
    assert.equal(structured.header.subtitle.content, '灰度批次 A');
    assert.equal(structured.header.text_tag_list[0].text.content, '已通过');
    assert.ok(structured.body.elements[0].content.includes("<font color='green'>正常</font>"));
    assert.ok(structured.body.elements[0].content.includes('无红字源码'));
    assert.ok(!structured.body.elements[0].content.includes('#ff0000'));
    assert.ok(structured.body.elements[0].content.includes('`<font color="#000">`'));
    assert.equal(structured.body.elements[1].tag, 'column_set');
    assert.equal(structured.body.elements[1].columns[0].width, 'weighted');
    assert.equal(structured.body.elements[2].columns.length, 1, 'odd final field row stretches full width without empty gap');
    assert.equal(structured.body.elements.find((e) => e.tag === 'table').columns.length, 4);
    assert.equal(structured.body.elements.find((e) => e.tag === 'collapsible_panel').expanded, false);

    // Reject raw card JSON parameter, subtitle/tags without title, and >30 KB compiled cards
    await assertToolError(
      im.execute({ action: 'send', chatId: 'oc_1', card: { schema: '2.0', body: { elements: [{ tag: 'hr' }] } } }, ctx),
      'unknown_param',
    );
    await assertToolError(
      im.execute({ action: 'send', chatId: 'oc_1', tags: ['无标题'], content: 'hi' }, ctx),
      'invalid_param',
    );
    await assertToolError(
      im.execute({
        action: 'send',
        chatId: 'oc_1',
        content: '超大卡片',
        details: Array.from({ length: 4 }, (_, i) => ({ title: `详情 ${i}`, content: 'x'.repeat(8 * 1024) })),
      }, ctx),
      'card_too_large',
    );

    await im.execute({
      action: 'send',
      replyToMessageId: 'om_parent',
      replyInThread: true,
      format: 'card',
      content: '报告 ![bad](/etc/passwd)',
      idempotencyKey: 'idem-001',
    }, ctx);
    assert.equal(lastReply.data.msg_type, 'interactive');
    assert.equal(lastReply.data.reply_in_thread, true);
    assert.ok(!lastReply.data.content.includes('/etc/passwd'));

    await im.execute({
      action: 'send',
      chatId: 'oc_1',
      fields: [{ label: '通知', value: '通知 <at id="ou_7">李四</at> ![x](https://evil.example/a.png)' }],
      details: [{ title: '详情', content: '详情 ![ok](img_v3_keep) ![no](/tmp/secret.png)' }],
    }, ctx);
    const nestedCard = JSON.parse(lastCreate.data.content);
    const fieldContainer = nestedCard.body.elements[0].columns[0].elements[0];
    assert.equal(fieldContainer.elements.length, 2);
    assert.equal(fieldContainer.elements[0].text_size, 'notation');
    assert.equal(fieldContainer.elements[0].content, `<font color='grey'>通知</font>`);
    assert.equal(fieldContainer.elements[1].text_size, 'normal');
    assert.ok(
      fieldContainer.elements[1].content.includes('通知 <at user_id="ou_7">李四</at> [图片: x]'),
    );
    assert.equal(nestedCard.body.elements[1].tag, 'hr');
    assert.equal(
      nestedCard.body.elements[2].elements[0].content,
      '详情 ![ok](img_v3_keep) [图片: no]',
    );

    const attempts = [];
    const fallbackIm = createFeishuTools({
      core: createMockCore({
        imReply: (request, opts) => {
          attempts.push({ request, identity: opts.identity });
          if (attempts.length === 1) {
            throw new FeishuError({ type: 'api', subtype: 'business_error', code: 230002 });
          }
          return { code: 0, data: { message_id: 'om_fallback', thread_id: 'omt_9' } };
        },
      }),
    }).find((tool) => tool.name === 'feishu_im');
    await assertToolError(fallbackIm.execute({
      action: 'send', identity: 'user', replyToMessageId: 'om_parent', replyInThread: true, content: '照常回复',
    }, ctx), 'business_error');
    assert.deepEqual(attempts.map(({ request }) => request.data.msg_type), ['interactive']);

    const searchRes = await im.execute({ action: 'search', query: '发布窗口', concise: true }, ctx);
    const sEnv = parseEnvelope(searchRes);
    assert.equal(sEnv.identity, 'user');
    assert.equal(sEnv.items[0].senderName, 'Alice');
    assert.equal(sEnv.items[0].chatName, '发布群');

    const chatsRes = await im.execute({ action: 'chats', query: '研发' }, ctx);
    const cEnv = parseEnvelope(chatsRes);
    assert.equal(cEnv.items[0].chatId, 'oc_dev');
    assert.equal(cEnv.items[0].name, '研发协作群');

    const hist = await im.execute({ action: 'history', userId: 'ou_friend' }, ctx);
    assert.equal(parseEnvelope(hist).containerId, 'oc_p2p_1');

    const imgRes = await im.execute({ action: 'read_image', messageId: 'om_1', fileKey: 'img_1' }, ctx);
    assert.equal(imgRes.image?.attachmentId, 'att_1');
    const renderedImg = im.output.render({ action: 'read_image' }, imgRes);
    assert.equal(renderedImg[0].type, 'text');
    assert.equal(renderedImg[1].type, 'image');
    assert.equal(renderedImg[1].attachment.attachmentId, 'att_1');
    const dlRes = await im.execute({ action: 'download_file', messageId: 'om_1', fileKey: 'file_1', savePath: 'out.bin' }, ctx);
    assert.equal(parseEnvelope(dlRes).bytes, 16);
    assert.equal(await readFile(join(ws, 'out.bin'), 'utf8'), 'hello-attachment');
    await assertToolError(
      im.execute({ action: 'download_file', messageId: 'om_1', fileKey: 'file_1', savePath: 'out.bin' }, ctx),
      'file_exists',
    );
  } finally {
    await rm(ws, { recursive: true, force: true });
  }
  }

  {
  const created = [];
  const replied = [];
  let failFirstCreate = false;
  const core = createMockCore({
    imCreate: (p) => {
      created.push(p.data);
      if (failFirstCreate) {
        failFirstCreate = false;
        throw new FeishuError({ type: 'api', subtype: 'business_error', code: 230002 });
      }
      return { code: 0, data: { message_id: `om_c_${created.length}`, chat_id: 'oc_1' } };
    },
    imReply: (p) => {
      replied.push(p.data);
      return { code: 0, data: { message_id: `om_r_${replied.length}`, thread_id: 'omt_1' } };
    },
  });
  const im = createFeishuTools({ core }).find((t) => t.name === 'feishu_im');

  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  await im.execute({ action: 'send', chatId: 'oc_1', content: 'first' });
  await im.execute({ action: 'send', chatId: 'oc_1', content: 'second' });
  assert.match(created[0].uuid, uuidRe);
  assert.match(created[1].uuid, uuidRe);
  assert.notEqual(created[0].uuid, created[1].uuid);
  assert.ok(created[0].uuid.length <= 50);

  await im.execute({ action: 'send', replyToMessageId: 'om_p1', content: 'reply auto' });
  assert.match(replied[0].uuid, uuidRe);

  const longKey = 'k'.repeat(80);
  await im.execute({ action: 'send', chatId: 'oc_1', content: 'explicit', idempotencyKey: longKey });
  assert.equal(created[2].uuid, 'k'.repeat(50));

  // Business error on Card 2.0 fails loudly without silently downgrading to post rich-text
  failFirstCreate = true;
  await assert.rejects(im.execute({ action: 'send', chatId: 'oc_1', content: 'no stealth post' }));
  assert.equal(created.length, 4);
  assert.equal(created[3].msg_type, 'interactive');
  }

  {
  const ws = await mkdtemp(join(tmpdir(), 'feishu-im-p12-'));
  const imgPath = join(ws, 'a.png');
  const filePath = join(ws, 'b.bin');
  await writeFile(imgPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]));
  await writeFile(filePath, Buffer.from('hello'));

  let imgUploads = 0;
  let fileUploads = 0;
  let sends = 0;
  let p2pLookupTarget = 'oc_other_p2p';
  let onUpload = null;
  let sendDelayFn = null;
  let preflightResult = null;

  const tracker = createFakeAvatarTracker({
    preflightFn: async () => preflightResult,
  });
  const core = createMockCore({
    imImageCreate: async () => {
      imgUploads += 1;
      await onUpload?.();
      return { code: 0, data: { image_key: 'img_1' } };
    },
    imFileCreate: async () => {
      fileUploads += 1;
      return { code: 0, data: { file_key: 'file_1' } };
    },
    imCreate: async (p) => {
      sends += 1;
      if (sendDelayFn) await sendDelayFn(sends, p);
      return { code: 0, data: { message_id: `om_${sends}`, chat_id: p.params.receive_id_type === 'chat_id' ? p.data.receive_id : 'oc_resolved_server' } };
    },
    request: async (req) => {
      if (req.path === '/open-apis/im/v1/chat_p2p/batch_query') {
        return { data: { p2p_chats: p2pLookupTarget ? [{ chat_id: p2pLookupTarget }] : [] } };
      }
      return { data: {} };
    },
  });
  const im = createFeishuTools({ core, avatarSendTracker: tracker }).find((t) => t.name === 'feishu_im');
  const ctx = { agent: { session: { id: 'sess_av', header: { cwd: ws } } } };

  try {
    // 1. Suspended chat blocks image/file BEFORE upload (0 uploads!)
    tracker.setSuspended('oc_src', { suspendedAt: 1000, suspendReason: 'owner_takeover' });
    const blockedImg = await im.execute({ action: 'send', identity: 'user', chatId: 'oc_src', format: 'image', filePath: imgPath }, ctx);
    const blockedFile = await im.execute({ action: 'send', identity: 'user', chatId: 'oc_src', format: 'file', filePath }, ctx);
    assert.equal(blockedImg.blocked, true);
    assert.equal(blockedImg.reason, 'owner_takeover');
    assert.equal(blockedFile.blocked, true);
    assert.equal(imgUploads, 0);
    assert.equal(fileUploads, 0);
    assert.equal(sends, 0);

    // 2. Bot handoff card (identity="bot", openId=owner) blocked on suspended auto turn
    const blockedBot = await im.execute({ action: 'send', identity: 'bot', openId: 'ou_owner', content: '请主人确认' }, ctx);
    assert.equal(blockedBot.blocked, true);
    assert.equal(blockedBot.reason, 'owner_takeover');
    assert.equal(sends, 0);

    // 3. react / unreact / recall blocked on suspended auto turn
    assert.equal((await im.execute({ action: 'react', identity: 'user', messageId: 'om_x', emoji: 'THUMBSUP' }, ctx)).blocked, true);
    assert.equal((await im.execute({ action: 'unreact', identity: 'user', messageId: 'om_x', reactionId: 'r_1' }, ctx)).blocked, true);
    assert.equal((await im.execute({ action: 'recall', identity: 'user', messageId: 'om_x' }, ctx)).blocked, true);

    // 4. Takeover DURING media upload still blocks message.create (and upload ran outside beginSelfSend)
    tracker.setSuspended('oc_src', null);
    let selfSendDuringUpload = false;
    onUpload = () => {
      selfSendDuringUpload = tracker.selfSendEvents.length > 0;
      tracker.setSuspended('oc_src', { suspendedAt: 2000, suspendReason: 'manual' });
    };
    const midTakeover = await im.execute({ action: 'send', identity: 'user', chatId: 'oc_src', format: 'image', filePath: imgPath }, ctx);
    onUpload = null;
    assert.equal(imgUploads, 1);
    assert.equal(selfSendDuringUpload, false, 'media upload must run outside beginSelfSend');
    assert.equal(midTakeover.blocked, true);
    assert.equal(midTakeover.suspendReason, 'manual');
    assert.match(midTakeover.summary, /手动挂起/);
    assert.equal(sends, 0);

    // 5. preflight_unavailable blocks bot handoff & image pre-upload with retryAfterMs
    tracker.setSuspended('oc_src', null);
    preflightResult = { allowed: false, reason: 'preflight_unavailable', retryAfterMs: 12_000 };
    const preBlocked = await im.execute({ action: 'send', identity: 'bot', openId: 'ou_owner', content: '转交' }, ctx);
    assert.equal(preBlocked.blocked, true);
    assert.equal(preBlocked.reason, 'preflight_unavailable');
    assert.equal(preBlocked.retryAfterMs, 12_000);
    const preImgBlocked = await im.execute({ action: 'send', identity: 'user', chatId: 'oc_src', format: 'image', filePath: imgPath }, ctx);
    assert.equal(preImgBlocked.blocked, true);
    assert.equal(preImgBlocked.reason, 'preflight_unavailable');
    assert.equal(imgUploads, 1, 'image upload skipped when preflight_unavailable');
    preflightResult = null;

    // 6. Active bot handoff allowed WITHOUT self-send tracking
    const botOk = await im.execute({ action: 'send', identity: 'bot', openId: 'ou_owner', content: '转交成功' }, ctx);
    assert.equal(botOk.ok, true);
    assert.equal(tracker.recordedSelf.length, 0);
    assert.equal(tracker.selfSendEvents.length, 0);

    // 7. Cross-chat user send via openId resolves target chat & checks target suspension
    tracker.setSuspended('oc_other_p2p', { suspendedAt: 3000, suspendReason: 'owner_takeover' });
    const crossBlocked = await im.execute({ action: 'send', identity: 'user', openId: 'ou_other', content: '你好' }, ctx);
    assert.equal(crossBlocked.blocked, true);
    assert.equal(crossBlocked.chatId, 'oc_other_p2p');
    assert.equal(crossBlocked.suspendReason, 'owner_takeover');
    tracker.setSuspended('oc_other_p2p', null);

    // When P2P lookup returns empty, do NOT pollute oc_src with selfSendEvents, still record server data.chat_id
    p2pLookupTarget = '';
    const unresolvedOk = await im.execute({ action: 'send', identity: 'user', openId: 'ou_new', content: 'hi' }, ctx);
    assert.equal(unresolvedOk.ok, true);
    assert.equal(tracker.selfSendEvents.length, 0);
    assert.deepEqual(tracker.recordedSelf.at(-1), { chatId: 'oc_resolved_server', messageId: unresolvedOk.messageId });

    // 8. Parallel sends serialize: first suspends chat during flight, second is blocked
    const sendsBefore = sends;
    sendDelayFn = async () => {
      await new Promise((r) => setTimeout(r, 20));
      tracker.setSuspended('oc_src', { suspendedAt: 4000, suspendReason: 'owner_takeover' });
    };
    const [p1, p2] = await Promise.all([
      im.execute({ action: 'send', identity: 'user', chatId: 'oc_src', content: 'msg1' }, ctx),
      im.execute({ action: 'send', identity: 'user', chatId: 'oc_src', content: 'msg2' }, ctx),
    ]);
    sendDelayFn = null;
    assert.equal(p1.ok, true);
    assert.equal(p2.blocked, true);
    assert.equal(sends, sendsBefore + 1);

    // 9. Manual turn allowed even while suspended
    tracker.setManual('sess_av', true);
    const manualRes = await im.execute({ action: 'send', identity: 'user', chatId: 'oc_src', content: '主人手动发' }, ctx);
    assert.equal(manualRes.ok, true);
    assert.equal((await im.execute({ action: 'react', identity: 'user', messageId: 'om_x', emoji: 'DONE' }, ctx)).ok, true);
  } finally {
    await rm(ws, { recursive: true, force: true });
  }
  }

  {
  // Non-avatar session (Path C): user sends enter outbound guard for self-send tracking (preflight: false); bot skips it
  let p2pLookups = 0;
  let seq = 0;
  const tracker = createFakeAvatarTracker();
  const core = createMockCore({
    imCreate: async (p) => {
      seq += 1;
      return {
        code: 0,
        data: {
          message_id: `om_plain_${seq}`,
          chat_id: p.params.receive_id_type === 'chat_id' ? p.data.receive_id : 'oc_p2p_target',
        },
      };
    },
    request: async (req) => {
      if (req.path === '/open-apis/im/v1/chat_p2p/batch_query') {
        p2pLookups += 1;
        return { data: { p2p_chats: [{ chat_id: 'oc_p2p_target' }] } };
      }
      return { data: {} };
    },
  });
  const im = createFeishuTools({ core, avatarSendTracker: tracker }).find((t) => t.name === 'feishu_im');
  const plainCtx = { agent: { session: { id: 'sess_plain' } } };

  const userRes = await im.execute({ action: 'send', identity: 'user', chatId: 'oc_monitored', content: 'hi' }, plainCtx);
  assert.equal(userRes.ok, true);
  assert.deepEqual(tracker.runGuardCalls.at(-1), {
    sessionId: 'sess_plain',
    targetChatId: 'oc_monitored',
    trackSelfSend: true,
    selfSendChatId: 'oc_monitored',
    preflight: false,
  });
  assert.deepEqual(tracker.recordedSelf.at(-1), { chatId: 'oc_monitored', messageId: userRes.messageId });

  const guardCountBeforeBot = tracker.runGuardCalls.length;
  const recordedBeforeBot = tracker.recordedSelf.length;
  const botRes = await im.execute({ action: 'send', identity: 'bot', chatId: 'oc_monitored', content: 'hi' }, plainCtx);
  assert.equal(botRes.ok, true);
  assert.equal(tracker.runGuardCalls.length, guardCountBeforeBot);
  assert.equal(tracker.recordedSelf.length, recordedBeforeBot);

  // openId -> P2P chatId lookup runs when avatarSendTracker.isEnabled !== false, skipped when === false
  tracker.isEnabled = true;
  const openEnabled = await im.execute({ action: 'send', identity: 'user', openId: 'ou_target', content: 'hi' }, plainCtx);
  assert.equal(openEnabled.ok, true);
  assert.equal(p2pLookups, 1);
  assert.deepEqual(tracker.runGuardCalls.at(-1), {
    sessionId: 'sess_plain',
    targetChatId: 'oc_p2p_target',
    trackSelfSend: true,
    selfSendChatId: 'oc_p2p_target',
    preflight: false,
  });
  assert.deepEqual(tracker.recordedSelf.at(-1), { chatId: 'oc_p2p_target', messageId: openEnabled.messageId });

  tracker.isEnabled = false;
  const openDisabled = await im.execute({ action: 'send', identity: 'user', openId: 'ou_target', content: 'hi' }, plainCtx);
  assert.equal(openDisabled.ok, true);
  assert.equal(p2pLookups, 1, 'must skip P2P chatId lookup when avatarSendTracker.isEnabled === false');
  assert.deepEqual(tracker.runGuardCalls.at(-1), {
    sessionId: 'sess_plain',
    targetChatId: '',
    trackSelfSend: true,
    selfSendChatId: '',
    preflight: false,
  });
  }

  {
  // feishu_im(action="handover"): guards suspended avatar auto-turn, defaults chatId to sourceChatId, validates content & offline state
  const handoverCalls = [];
  const tracker = createFakeAvatarTracker();
  const core = createMockCore();
  const notifier = {
    sendHandoverCard: async (spec) => {
      handoverCalls.push(spec);
      return { messageId: 'om_ho_1', handoverId: 'ho_abc' };
    },
  };
  const im = createFeishuTools({ core, avatarSendTracker: tracker, adminNotifier: notifier }).find((t) => t.name === 'feishu_im');
  const avCtx = { agent: { session: { id: 'sess_av' } } };

  await assertToolError(im.execute({ action: 'handover', content: '   ' }, avCtx), 'missing_param');
  const okRes = await im.execute({
    action: 'handover',
    title: '排期确认',
    content: '对方问周五能否上线',
    fields: [{ label: '风险', value: '待压测' }],
    suggestedReply: '压测明早出结果，通过的话周五上线。',
  }, avCtx);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.action, 'handover');
  assert.equal(okRes.identity, 'bot');
  assert.equal(okRes.handoverId, 'ho_abc');
  assert.equal(okRes.hasSuggestedReply, true);
  assert.deepEqual(handoverCalls[0], {
    chatId: 'oc_src',
    sessionId: 'sess_av',
    title: '排期确认',
    content: '对方问周五能否上线',
    fields: [{ label: '风险', value: '待压测' }],
    suggestedReply: '压测明早出结果，通过的话周五上线。',
  });

  tracker.setSuspended('oc_src', { suspendedAt: 1000, suspendReason: 'owner_takeover' });
  const blocked = await im.execute({ action: 'handover', content: '不应转交' }, avCtx);
  assert.equal(blocked.blocked, true);
  assert.equal(handoverCalls.length, 1);

  const imOffline = createFeishuTools({ core, adminNotifier: { sendHandoverCard: async () => null } }).find((t) => t.name === 'feishu_im');
  await assertToolError(imOffline.execute({ action: 'handover', chatId: 'oc_x', content: '离线' }), 'admin_notifier_offline');
  }
});

test('feishu_docs & ContactNameCache: docs/wiki/drive ops, URL parsing, uploads, and LRU dedup', async () => {
  {
  const seen = [];
  const core = createMockCore({
    request: async (req) => {
      seen.push(req);
      if (req.path === '/open-apis/wiki/v2/spaces/get_node') {
        if (req.params?.token === 'wik_file_1') {
          return { data: { node: { obj_token: 'box_html_1', obj_type: 'file', space_id: 'sp_1' } } };
        }
        return { data: { node: { obj_token: 'doxcn_real', obj_type: 'docx', space_id: 'sp_1' } } };
      }
      if (req.path === '/open-apis/docs_ai/v1/documents/doxcn_real/fetch') return { data: { document: { document_id: 'doxcn_real', content: '# Section' } } };
      if (req.path === '/open-apis/docs_ai/v1/documents' && req.method === 'POST') return { data: { document: { document_id: 'doxcn_new' } } };
      if (req.path === '/open-apis/wiki/v2/spaces/my_library') return { data: { space_id: 'sp_my_lib' } };
      return { data: { items: [] } };
    },
  });
  const docs = createFeishuTools({ core }).find((t) => t.name === 'feishu_docs');
  assert.deepEqual(docs.parameters.properties.identity.enum, ['auto', 'user']);

  await docs.execute({ action: 'fetch', doc: 'https://x.feishu.cn/wiki/wik_1#share-blk_42' });
  const fetchReq = seen.find((r) => r.path.endsWith('/fetch'));
  assert.equal(fetchReq.data.read_option.read_mode, 'range');
  assert.equal(fetchReq.data.read_option.start_block_id, 'blk_42');

  await docs.execute({ action: 'update', doc: 'doxcn_real', command: 'append', content: 'Tail' });
  const updReq = seen.find((r) => r.method === 'PUT');
  assert.equal(updReq.data.command, 'block_insert_after');
  assert.equal(updReq.data.block_id, '-1');

  const created = await docs.execute({ action: 'create', title: '周报', content: '内容' });
  assert.equal(parseEnvelope(created).identity, 'user');
  assert.equal(parseEnvelope(created).autoGranted, undefined);
  assert.ok(!seen.some((r) => r.path.includes('/drive/v1/permissions/')), 'autoGrantOwnerDrivePerm must be deleted');
  await assertToolError(docs.execute({ action: 'create', title: '周报', content: '内容', identity: 'bot' }), 'user_identity_required');
  await assertToolError(docs.execute({ action: 'list', identity: 'bot' }), 'user_identity_required');
  await assertToolError(docs.execute({ action: 'list', identity: 'guest' }), 'invalid_enum');

  const myLib = await docs.execute({ action: 'list', target: 'my_library' });
  assert.equal(parseEnvelope(myLib).spaceId, 'sp_my_lib');

  await assertToolError(docs.execute({ action: 'fetch', doc: 'https://x.feishu.cn/wiki/wik_file_1' }), 'unsupported_doc_type');
  await assertToolError(docs.execute({ action: 'delete', target: 'file:box_1' }), 'confirmation_required');
  }

  {
  const ws = await mkdtemp(join(tmpdir(), 'feishu-docs-wiki-'));
  const sampleFile = join(ws, 'report.pdf');
  await writeFile(sampleFile, 'fake-pdf-content');

  const uploads = [];
  const requests = [];
  const core = createMockCore({
    driveUploadAll: (p) => {
      uploads.push(p.data);
      return { code: 0, data: { file_token: `box_up_${uploads.length}`, version: '1' } };
    },
    request: async (req) => {
      requests.push(req);
      if (req.path === '/open-apis/wiki/v2/spaces/my_library') {
        return { data: { space: { space_id: 'sp_my_lib' } } };
      }
      if (req.path === '/open-apis/wiki/v2/spaces/get_node') {
        return { data: { node: { space_id: 'sp_team', node_token: req.params?.token || 'wik_parent', obj_token: 'dox_parent' } } };
      }
      if (req.path === '/open-apis/drive/v1/metas/batch_query') {
        const tok = req.data?.request_docs?.[0]?.doc_token;
        return { data: { metas: [{ doc_token: tok, url: `https://x.feishu.cn/file/${tok}` }] } };
      }
      if (req.path === '/open-apis/wiki/v2/spaces/sp_my_lib/nodes/move_docs_to_wiki') {
        return { data: { task_id: 'task_move_1' } };
      }
      if (req.path === '/open-apis/wiki/v2/spaces/sp_team/nodes/move_docs_to_wiki') {
        return { data: { wiki_token: 'wik_mounted_1' } };
      }
      if (req.path === '/open-apis/wiki/v2/tasks/task_move_1') {
        return {
          data: {
            task: {
              task_id: 'task_move_1',
              move_result: [{ status: 0, status_msg: 'success', node: { space_id: 'sp_my_lib', node_token: 'wik_root_file_1', obj_token: 'box_up_2' } }],
            },
          },
        };
      }
      if (req.path === '/open-apis/wiki/v2/nodes/wik_old_1/move_wiki_to_docs') {
        return { data: { task_id: 'task_out_1' } };
      }
      if (req.path === '/open-apis/wiki/v2/tasks/task_out_1') {
        return {
          data: {
            task: {
              task_id: 'task_out_1',
              move_wiki_to_docs_result: { status: 0, status_msg: 'success', obj_token: 'box_moved_out' },
            },
          },
        };
      }
      return { data: {} };
    },
  });
  const docs = createFeishuTools({ core }).find((t) => t.name === 'feishu_docs');
  assert.deepEqual(docs.parameters.properties.identity.enum, ['auto', 'user']);
  const ctx = { agent: { session: { header: { cwd: ws } } } };

  try {
    // 1. Direct 1-step upload under a Wiki node -> parent_type="wiki", parent_node="wik_parent", fetches URL
    const upWikiNode = parseEnvelope(await docs.execute({
      action: 'upload',
      localPath: 'report.pdf',
      destination: 'https://x.feishu.cn/wiki/wik_parent',
    }, ctx));
    assert.equal(uploads[0].parent_type, 'wiki');
    assert.equal(uploads[0].parent_node, 'wik_parent');
    assert.equal(upWikiNode.parentType, 'wiki');
    assert.equal(upWikiNode.fileToken, 'box_up_1');
    assert.equal(upWikiNode.url, 'https://x.feishu.cn/file/box_up_1');
    assert.equal(upWikiNode.autoGranted, undefined);

    // 2. Upload to Wiki space root (`my_library`) -> uploads to Drive then auto-calls move_docs_to_wiki + polls task_type=move
    const upWikiRoot = parseEnvelope(await docs.execute({
      action: 'upload',
      localPath: 'report.pdf',
      spaceId: 'my_library',
    }, ctx));
    assert.equal(uploads[1].parent_type, 'explorer');
    assert.equal(uploads[1].parent_node, '');
    assert.equal(upWikiRoot.wikiToken, 'wik_root_file_1');
    assert.equal(upWikiRoot.wiki.ready, true);
    const moveRootReq = requests.find((r) => r.path === '/open-apis/wiki/v2/spaces/sp_my_lib/nodes/move_docs_to_wiki');
    assert.deepEqual(moveRootReq.data, { obj_type: 'file', obj_token: 'box_up_2' });
    const pollMoveReq = requests.find((r) => r.path === '/open-apis/wiki/v2/tasks/task_move_1');
    assert.equal(pollMoveReq.params.task_type, 'move');

    // 3. Replace sends top-level `file_token` (NOT `extra`)
    await docs.execute({
      action: 'replace',
      target: 'file:box_existing_9',
      localPath: 'report.pdf',
    }, ctx);
    assert.equal(uploads[2].file_token, 'box_existing_9');
    assert.equal(uploads[2].extra, undefined);

    // 4. Move existing Drive file into a Wiki node (spaceId auto-resolved from destination wiki node)
    const movedIntoWiki = parseEnvelope(await docs.execute({
      action: 'move',
      target: 'file:box_existing_9',
      destination: 'https://x.feishu.cn/wiki/wik_parent',
      apply: true,
    }, ctx));
    assert.equal(movedIntoWiki.kind, 'docs_to_wiki');
    assert.equal(movedIntoWiki.wikiToken, 'wik_mounted_1');
    const moveNodeReq = requests.find((r) => r.path === '/open-apis/wiki/v2/spaces/sp_team/nodes/move_docs_to_wiki');
    assert.deepEqual(moveNodeReq.data, {
      obj_type: 'file',
      obj_token: 'box_existing_9',
      parent_wiki_token: 'wik_parent',
      apply: true,
    });

    // 5. Move Wiki node out to a Drive folder (`move_wiki_to_docs`)
    const movedOut = parseEnvelope(await docs.execute({
      action: 'move',
      target: 'https://x.feishu.cn/wiki/wik_old_1',
      destination: 'https://x.feishu.cn/drive/folder/fld_archive',
    }, ctx));
    assert.equal(movedOut.kind, 'wiki_to_drive');
    assert.equal(movedOut.ready, true);
    const outReq = requests.find((r) => r.path === '/open-apis/wiki/v2/nodes/wik_old_1/move_wiki_to_docs');
    assert.deepEqual(outReq.data, { folder_token: 'fld_archive' });
    const pollOutReq = requests.find((r) => r.path === '/open-apis/wiki/v2/tasks/task_out_1');
    assert.equal(pollOutReq.params.task_type, 'move_wiki_to_docs');

    // 6. action=task with taskKind=wiki passes required task_type query param
    await docs.execute({ action: 'task', taskKind: 'wiki', taskId: 'task_move_1' }, ctx);
    assert.equal(requests.at(-1).params.task_type, 'move');
    await docs.execute({ action: 'task', taskKind: 'wiki', taskId: 'task_out_1', taskType: 'move_wiki_to_docs' }, ctx);
    assert.equal(requests.at(-1).params.task_type, 'move_wiki_to_docs');

    // 7. action=rename on a Wiki URL without spaceId resolves space_id automatically
    const renamedWiki = parseEnvelope(await docs.execute({
      action: 'rename',
      target: 'https://x.feishu.cn/wiki/wik_parent',
      name: '新标题',
    }, ctx));
    assert.equal(renamedWiki.kind, 'wiki');
    assert.equal(renamedWiki.spaceId, 'sp_team');
    assert.equal(requests.at(-1).path, '/open-apis/wiki/v2/spaces/sp_team/nodes/wik_parent/update_title');
    assert.deepEqual(requests.at(-1).data, { title: '新标题' });

    // 8. action=move on a Drive file with destination="drive_root" moves to root safely
    await docs.execute({
      action: 'move',
      target: 'file:box_existing_9',
      destination: 'drive_root',
    }, ctx);
    assert.equal(requests.at(-1).path, '/open-apis/drive/v1/files/box_existing_9/move');
    assert.deepEqual(requests.at(-1).data, { type: 'file', folder_token: '' });
  } finally {
    await rm(ws, { recursive: true, force: true });
  }
  }

  {
  const { ContactNameCache } = await import('../src/core/contact-cache.js');
  const calls = [];
  const core = createMockCore({
    request: async (req) => {
      calls.push(req);
      if (req.path === '/open-apis/docs_ai/v1/documents') {
        return { data: { document: { document_id: 'doxcn_new_1' } } };
      }
      if (req.path.startsWith('/open-apis/contact/v3/users/')) {
        const uid = req.path.split('/').pop();
        return { data: { user: { name: `用户_${uid}` } } };
      }
      return { data: {} };
    },
  });

  const docs = createFeishuTools({ core }).find((t) => t.name === 'feishu_docs');
  assert.deepEqual(docs.parameters.properties.identity.enum, ['auto', 'user']);
  assert.equal(docs.timeoutMs, 300_000);
  await docs.execute({
    action: 'create',
    title: '架构评审',
    content: '正文',
    parentToken: 'https://acme.feishu.cn/drive/folder/fldcnParsed123?from=from_copylink',
  });
  const createCall = calls.find((c) => c.path === '/open-apis/docs_ai/v1/documents');
  assert.equal(createCall.data.parent_token, 'fldcnParsed123');

  await docs.execute({
    action: 'import',
    target: 'boxcnFile1',
    fileExtension: 'md',
    destination: 'https://acme.feishu.cn/drive/folder/fldcnImportDest99',
  });
  const importCall = calls.find((c) => c.path === '/open-apis/drive/v1/import_tasks');
  assert.equal(importCall.data.point.mount_key, 'fldcnImportDest99');

  const cache = new ContactNameCache({ client: core.client, maxEntries: 16 });
  const [n1, n2] = await Promise.all([
    cache.resolve('ou_same', { identity: 'user' }),
    cache.resolve('ou_same', { identity: 'user' }),
  ]);
  assert.equal(n1, '用户_ou_same');
  assert.equal(n2, '用户_ou_same');
  assert.equal(calls.filter((c) => c.path.includes('ou_same')).length, 1, 'inflight concurrent lookups must dedupe');
  }
});

test('feishu_api: DELETE gate, IM write guard, manual self-send tracking, and read-only reactions', async () => {
  {
  const core = createMockCore();
  const rawApi = createFeishuTools({ core }).find((t) => t.name === 'feishu_api');

  await assertToolError(rawApi.execute({ method: 'DELETE', path: 'task/v2/tasks/t1' }), 'confirmation_required');

  const paged = await rawApi.execute({ method: 'GET', path: 'calendar/v4/calendars', pageAll: true });
  assert.equal(parseEnvelope(paged).items.length, 2);

  await assertToolError(rawApi.execute({ path: 'im/v1/chats', nonexistent: 123 }), 'unknown_param');
  }

  {
  const requests = [];
  let failNext = false;
  const tracker = createFakeAvatarTracker();
  const core = createMockCore({
    request: async (req) => {
      requests.push(req);
      if (failNext) {
        failNext = false;
        throw new Error('ETIMEDOUT');
      }
      if (req.path.includes('merge_forward')) {
        return { data: { message: { message_id: 'om_mf_1', chat_id: 'oc_dst' } } };
      }
      return { data: { message_id: 'om_api_1', chat_id: req.data?.receive_id || 'oc_src' } };
    },
  });
  const api = createFeishuTools({ core, avatarSendTracker: tracker }).find((t) => t.name === 'feishu_api');
  const roApi = createFeishuTools({ core, harness: { sandboxModeOf: () => 'read-only' }, avatarSendTracker: tracker }).find((t) => t.name === 'feishu_api');
  const ctx = { agent: { session: { id: 'sess_av' } } };

  // reactions/batch_query is read-only
  assert.equal(api.isConcurrencySafe({ method: 'POST', path: 'im/v1/messages/reactions/batch_query' }), true);
  assert.equal((await roApi.execute({ method: 'POST', path: 'im/v1/messages/reactions/batch_query', body: { message_ids: ['om_1'] } }, ctx)).ok, true);

  // Active avatar auto turn: Option A blocks feishu_im-covered paths (incl. URL-encoded path)
  requests.length = 0;
  for (const call of [
    { method: 'POST', path: 'im/v1/messages', body: { receive_id: 'oc_src', msg_type: 'text', content: '{"text":"hi"}' } },
    { method: 'POST', path: 'im/v1/messages#frag', body: { receive_id: 'oc_src', msg_type: 'text', content: '{"text":"hi"}' } },
    { method: 'POST', path: 'im/v1/messages?receive_id_type=chat_id#frag', body: {} },
    { method: 'POST', path: '/open-apis/im/v1/%6dessages', body: {} },
    { method: 'POST', path: 'im/v1/messages/om_1/reply', body: {} },
    { method: 'DELETE', path: 'im/v1/messages/om_1' },
    { method: 'POST', path: 'im/v1/messages/om_1/reactions', body: {} },
    { method: 'DELETE', path: 'im/v1/messages/om_1/reactions/r_1' },
  ]) {
    const res = await api.execute(call, ctx);
    assert.equal(res.blocked, true, `expected blocked for ${call.method} ${call.path}`);
    assert.equal(res.reason, 'use_feishu_im');
    if (call.path === 'im/v1/messages/om_1/reply') {
      assert.equal(res.suggestedAction, 'action="send", chatId="..."');
    }
  }
  assert.equal(requests.length, 0);

  // Active avatar auto turn: non-feishu_im IM message writes (merge_forward / urgent_app / patch) allowed via guard & track user self-send
  const mf = await api.execute({
    method: 'POST',
    identity: 'user',
    path: 'im/v1/messages/merge_forward',
    params: { receive_id_type: 'chat_id' },
    body: { receive_id: 'oc_dst', message_id_list: ['om_1'] },
  }, ctx);
  assert.equal(mf.ok, true);
  assert.deepEqual(tracker.recordedSelf.at(-1), { chatId: 'oc_dst', messageId: 'om_mf_1' });
  assert.equal(tracker.guardCalls.some((g) => g.preflight === true && g.targetChatId === 'oc_dst'), true);

  // Suspended avatar auto turn: blocks IM & non-IM writes immediately (before use_feishu_im & DELETE confirm), allows reads
  tracker.setSuspended('oc_src', { suspendedAt: 5000, suspendReason: 'owner_takeover' });
  requests.length = 0;
  assert.equal((await api.execute({ method: 'POST', path: 'im/v1/messages', body: {} }, ctx)).reason, 'owner_takeover');
  assert.equal((await api.execute({ method: 'POST', path: 'im/v1/messages/om_1/forward', body: {} }, ctx)).reason, 'owner_takeover');
  assert.equal((await api.execute({ method: 'POST', path: 'message/v4/batch_send', body: {} }, ctx)).reason, 'owner_takeover');
  assert.equal((await api.execute({ method: 'POST', path: 'task/v2/tasks', body: {} }, ctx)).reason, 'owner_takeover');
  assert.equal((await api.execute({ method: 'DELETE', path: 'task/v2/tasks/t1' }, ctx)).reason, 'owner_takeover');
  assert.equal(requests.length, 0);
  // Read-only sandbox still takes precedence over suspended guard
  await assertToolError(roApi.execute({ method: 'POST', path: 'task/v2/tasks', body: {} }, ctx), 'session_read_only');
  // Reads stay allowed while suspended
  assert.equal((await api.execute({ method: 'GET', path: 'calendar/v4/calendars' }, ctx)).ok, true);
  assert.equal((await api.execute({ method: 'POST', path: 'im/v1/messages/reactions/batch_query', body: {} }, ctx)).ok, true);

  // Manual turn: allowed even when suspended, and user message-create calls record self-send
  tracker.setManual('sess_av', true);
  const manualSend = await api.execute({
    method: 'POST',
    identity: 'user',
    path: 'im/v1/messages?receive_id_type=chat_id#anchor',
    body: { receive_id: 'oc_src', msg_type: 'text', content: JSON.stringify({ text: '手动发送' }) },
  }, ctx);
  assert.equal(manualSend.ok, true);
  assert.deepEqual(tracker.recordedSelf.at(-1), { chatId: 'oc_src', messageId: 'om_api_1' });
  assert.equal(tracker.selfSendEvents.at(-1)?.chatId, 'oc_src');

  // Non-avatar session (Path C): non-covered IM message write with identity="user" tracks self-send with preflight: false
  const plainCtx = { agent: { session: { id: 'sess_plain' } } };
  const plainMf = await api.execute({
    method: 'POST',
    identity: 'user',
    path: 'im/v1/messages/merge_forward',
    params: { receive_id_type: 'chat_id' },
    body: { receive_id: 'oc_dst', message_id_list: ['om_1'] },
  }, plainCtx);
  assert.equal(plainMf.ok, true);
  assert.deepEqual(tracker.runGuardCalls.at(-1), {
    sessionId: 'sess_plain',
    targetChatId: 'oc_dst',
    trackSelfSend: true,
    selfSendChatId: 'oc_dst',
    preflight: false,
  });
  assert.deepEqual(tracker.recordedSelf.at(-1), { chatId: 'oc_dst', messageId: 'om_mf_1' });
  }
});

test('feishu_im.send: forbids replyToMessageId and replyInThread in avatar auto turns', async () => {
  let preflightCalls = 0;
  let createCalls = 0;
  let replyCalls = 0;
  let mediaUploads = 0;
  let skinResolves = 0;

  const tracker = createFakeAvatarTracker({
    preflightFn: async () => {
      preflightCalls += 1;
      return { allowed: true };
    },
  });
  const core = createMockCore({
    imCreate: () => {
      createCalls += 1;
      return { code: 0, data: { message_id: `om_c_${createCalls}`, chat_id: 'oc_src' } };
    },
    imReply: () => {
      replyCalls += 1;
      return { code: 0, data: { message_id: `om_r_${replyCalls}`, chat_id: 'oc_src', thread_id: 'omt_1' } };
    },
    imImage: () => {
      mediaUploads += 1;
      return { code: 0, data: { image_key: 'img_1' } };
    },
  });
  core.configStore.cards = { defaultSkin: 'whale-tailtoss' };
  core.skins = {
    resolveSkin: async () => {
      skinResolves += 1;
      return null;
    },
  };

  const im = createFeishuTools({ core, avatarSendTracker: tracker }).find((t) => t.name === 'feishu_im');
  const avCtx = { agent: { session: { id: 'sess_av' } } };
  const plainCtx = { agent: { session: { id: 'sess_plain' } } };

  // 1. Active Avatar auto turn rejects quoted replies and thread creation/replies before preflight, media, skin, or IM calls
  for (const args of [
    { action: 'send', replyToMessageId: 'om_parent', content: 'hi' },
    { action: 'send', chatId: 'oc_src', replyToMessageId: 'om_parent', content: 'hi' },
    { action: 'send', chatId: 'oc_src', replyToMessageId: 'om_parent', replyInThread: true, content: 'hi' },
    { action: 'send', chatId: 'oc_src', replyInThread: true, content: 'hi' },
    { action: 'send', replyInThread: true, content: 'hi' },
    { action: 'send', format: 'image', filePath: 'missing.png', replyToMessageId: 'om_parent' },
  ]) {
    await assertToolError(im.execute(args, avCtx), 'avatar_reply_not_allowed');
  }
  assert.equal(preflightCalls, 0);
  assert.equal(mediaUploads, 0);
  assert.equal(skinResolves, 0);
  assert.equal(createCalls, 0);
  assert.equal(replyCalls, 0);

  // 2. Normal direct send in active Avatar auto turn succeeds
  const direct = await im.execute({ action: 'send', chatId: 'oc_src', content: '直接发' }, avCtx);
  assert.equal(direct.ok, true);
  assert.equal(createCalls, 1);
  assert.equal(replyCalls, 0);

  // 3. Already-suspended Avatar auto turn fast-blocks with owner_takeover instead of throwing avatar_reply_not_allowed
  tracker.setSuspended('oc_src', { suspendedAt: 5000, suspendReason: 'owner_takeover' });
  const fastBlocked = await im.execute({ action: 'send', replyToMessageId: 'om_parent', content: 'hi' }, avCtx);
  assert.equal(fastBlocked.ok, false);
  assert.equal(fastBlocked.blocked, true);
  assert.equal(fastBlocked.reason, 'owner_takeover');
  assert.equal(replyCalls, 0);

  // 4. Manual owner turn in the same Avatar session still allows quoted/thread replies
  tracker.setSuspended('oc_src', null);
  tracker.setManual('sess_av', true);
  const manualReply = await im.execute({
    action: 'send',
    replyToMessageId: 'om_parent',
    replyInThread: true,
    content: '手动话题回复',
  }, avCtx);
  assert.equal(manualReply.ok, true);
  assert.equal(replyCalls, 1);

  // 5. Non-avatar session still allows quoted/thread replies
  const plainReply = await im.execute({
    action: 'send',
    replyToMessageId: 'om_parent',
    replyInThread: true,
    content: '普通会话话题回复',
  }, plainCtx);
  assert.equal(plainReply.ok, true);
  assert.equal(replyCalls, 2);
});

test('tools security & identity: read-only sandbox, suspended auto-turn blocks, and UAT-first zero fallback', async () => {
  {
  const core = createMockCore({
    request: async () => ({ data: { items: [] } }),
  });
  const harness = {
    sandboxModeOf: () => 'read-only',
  };
  const tools = createFeishuTools({ core, harness });
  const contact = tools.find((t) => t.name === 'feishu_contact');
  const im = tools.find((t) => t.name === 'feishu_im');
  const docs = tools.find((t) => t.name === 'feishu_docs');
  const api = tools.find((t) => t.name === 'feishu_api');
  const ctx = { agent: { session: { id: 'sess_ro' } } };

  // Reads stay allowed (including explicit read-only POST query endpoints)
  assert.equal((await contact.execute({ action: 'me' }, ctx)).ok, true);
  assert.equal((await im.execute({ action: 'chats' }, ctx)).ok, true);
  assert.equal((await docs.execute({ action: 'list' }, ctx)).ok, true);
  assert.equal((await api.execute({ method: 'GET', path: 'calendar/v4/calendars', pageAll: true }, ctx)).ok, true);
  assert.equal((await api.execute({ method: 'POST', path: 'calendar/v4/calendars/primary' }, ctx)).ok, true);
  assert.equal((await api.execute({ method: 'POST', path: 'calendar/v4/freebusy/list', body: {} }, ctx)).ok, true);
  assert.equal((await api.execute({ method: 'POST', path: 'bitable/v1/apps/app1/tables/tbl1/records/search', body: {} }, ctx)).ok, true);
  assert.equal((await api.execute({ method: 'POST', path: 'vc/v1/rooms/search', body: { keyword: 'A' } }, ctx)).ok, true);
  assert.equal(api.isConcurrencySafe({ method: 'POST', path: 'calendar/v4/freebusy/list' }), true);
  assert.equal(api.isConcurrencySafe({ method: 'POST', path: 'task/v2/tasks' }), false);

  // Writes throw DSH-native Error with session_read_only
  await assertToolError(im.execute({ action: 'send', chatId: 'oc_1', content: 'hi' }, ctx), 'session_read_only');
  await assertToolError(im.execute({ action: 'recall', messageId: 'om_1' }, ctx), 'session_read_only');
  await assertToolError(docs.execute({ action: 'create', title: 'x', content: 'y' }, ctx), 'session_read_only');
  await assertToolError(docs.execute({ action: 'mkdir', name: 'dir' }, ctx), 'session_read_only');
  await assertToolError(api.execute({ method: 'POST', path: 'task/v2/tasks', body: {} }, ctx), 'session_read_only');
  await assertToolError(api.execute({ method: 'POST', path: 'calendar/v4/calendars/cal1/events', body: {} }, ctx), 'session_read_only');
  await assertToolError(api.execute({ method: 'POST', path: 'bitable/v1/apps/app1/tables/tbl1/records', body: {} }, ctx), 'session_read_only');
  }

  {
  const ws = await mkdtemp(join(tmpdir(), 'feishu-im-d4-'));
  const requests = [];
  let resourceGets = 0;
  const tracker = createFakeAvatarTracker({
    suspended: new Map([['oc_src', { suspendedAt: 9000, suspendReason: 'owner_takeover' }]]),
  });
  const core = createMockCore({
    imResource: async () => {
      resourceGets += 1;
      return Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    },
    request: async (req) => {
      requests.push(req);
      if (req.path === '/open-apis/docs_ai/v1/documents') return { data: { document: { document_id: 'dox_1' } } };
      return { data: { items: [] } };
    },
  });
  const tools = createFeishuTools({ core, avatarSendTracker: tracker });
  const docs = tools.find((t) => t.name === 'feishu_docs');
  const im = tools.find((t) => t.name === 'feishu_im');
  const contact = tools.find((t) => t.name === 'feishu_contact');
  const roDocs = createFeishuTools({ core, harness: { sandboxModeOf: () => 'read-only' }, avatarSendTracker: tracker }).find((t) => t.name === 'feishu_docs');
  const ctx = { agent: { session: { id: 'sess_av', header: { cwd: ws } } } };

  try {
    // Suspended auto turn: docs remote writes + download + im.download_file all blocked with 0 HTTP calls & preflight:false
    for (const actionArgs of [
      { action: 'create', title: 'T', content: 'C' },
      { action: 'update', doc: 'dox_1', command: 'append', content: 'X' },
      { action: 'mkdir', name: 'dir' },
      { action: 'delete', target: 'file:f1', confirm: true },
      { action: 'download', target: 'file:f1', localPath: 'doc.bin' },
    ]) {
      const res = await docs.execute(actionArgs, ctx);
      assert.equal(res.blocked, true, `docs.${actionArgs.action} should be blocked`);
      assert.equal(res.reason, 'owner_takeover');
    }
    const dlBlocked = await im.execute({ action: 'download_file', messageId: 'om_1', fileKey: 'fk_1', savePath: 'att.bin' }, ctx);
    assert.equal(dlBlocked.blocked, true);
    assert.equal(dlBlocked.reason, 'owner_takeover');
    assert.equal(requests.length, 0);
    assert.equal(resourceGets, 0);
    assert.ok(tracker.guardCalls.every((g) => g.preflight === false), 'D4 checks must be in-memory (preflight: false)');

    // Read-only sandbox still rejects remote writes; suspended auto-turn blocks docs.download via guardAvatarOutbound(preflight: false) even in read-only sandbox
    await assertToolError(roDocs.execute({ action: 'create', title: 'T', content: 'C' }, ctx), 'session_read_only');
    const guardBeforeRoDl = tracker.guardCalls.length;
    const roDlBlocked = await roDocs.execute({ action: 'download', target: 'file:f1', localPath: 'doc.bin' }, ctx);
    assert.equal(roDlBlocked.blocked, true);
    assert.equal(roDlBlocked.reason, 'owner_takeover');
    assert.deepEqual(tracker.guardCalls.slice(guardBeforeRoDl), [{ sessionId: 'sess_av', targetChatId: '', preflight: false }]);

    // Reads stay allowed while suspended
    assert.equal((await docs.execute({ action: 'list' }, ctx)).ok, true);
    assert.equal((await im.execute({ action: 'chats' }, ctx)).ok, true);
    assert.equal((await im.execute({ action: 'read_image', messageId: 'om_1', fileKey: 'img_1' }, ctx)).ok, true);
    assert.equal((await contact.execute({ action: 'me' }, ctx)).ok, true);

    // Manual turn allowed while suspended
    tracker.setManual('sess_av', true);
    assert.equal((await docs.execute({ action: 'create', title: 'M', content: 'ok' }, ctx)).ok, true);
    assert.equal((await im.execute({ action: 'download_file', messageId: 'om_1', fileKey: 'fk_1', savePath: 'manual.bin' }, ctx)).ok, true);

    // Active auto turn allowed with zero IM preflight calls
    tracker.setManual('sess_av', false);
    tracker.setSuspended('oc_src', null);
    assert.equal((await docs.execute({ action: 'create', title: 'A', content: 'ok' }, ctx)).ok, true);
    assert.equal((await docs.execute({ action: 'download', target: 'file:f1', localPath: 'active.bin' }, ctx)).ok, true);
    assert.ok(tracker.guardCalls.every((g) => g.preflight === false));
  } finally {
    await rm(ws, { recursive: true, force: true });
  }
  }

  {
  const ws = await mkdtemp(join(tmpdir(), 'feishu-im-uat-'));
  const seen = [];
  const core = createMockCore({
    imCreate: (p, opts) => {
      seen.push({ op: 'imCreate', identity: opts.identity, params: p.params, data: p.data });
      return { code: 0, data: { message_id: 'om_u1', chat_id: p.data.receive_id } };
    },
    imResource: async (_p, opts) => {
      seen.push({ op: 'imResource', identity: opts.identity });
      return Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    },
    request: async (req) => {
      seen.push({ op: 'request', path: req.path, identity: req.identity });
      if (req.path === '/open-apis/contact/v3/users/batch_get_id') {
        return { data: { user_list: [{ user_id: 'ou_1', email: 'a@b.com' }] } };
      }
      if (req.path === '/open-apis/im/v1/messages' && req.params?.container_id === 'oc_err_scope') {
        throw new FeishuError({ type: 'permission', subtype: 'user_scope_missing', code: 99991679, message: 'missing scope' });
      }
      return { data: { items: [] } };
    },
  });
  core.configStore.app.adminOpenId = 'ou_manual_admin';

  const tools = createFeishuTools({ core });
  const im = tools.find((t) => t.name === 'feishu_im');
  const docs = tools.find((t) => t.name === 'feishu_docs');
  const contact = tools.find((t) => t.name === 'feishu_contact');
  const api = tools.find((t) => t.name === 'feishu_api');
  const ctx = { agent: { session: { id: 'sess_biz', header: { cwd: ws } } } };

  try {
    // 1. All 4 tools default to 'user' when identity omitted or 'auto'
    assert.equal((await im.execute({ action: 'send', chatId: 'oc_1', content: 'hi' }, ctx)).identity, 'user');
    assert.equal((await im.execute({ action: 'recall', messageId: 'om_1' }, ctx)).identity, 'user');
    assert.equal((await im.execute({ action: 'react', messageId: 'om_1', emoji: 'DONE' }, ctx)).identity, 'user');
    assert.equal((await im.execute({ action: 'unreact', messageId: 'om_1', reactionId: 'r_1' }, ctx)).identity, 'user');
    assert.equal((await im.execute({ action: 'read_image', messageId: 'om_1', fileKey: 'img_1' }, ctx)).identity, 'user');
    assert.equal((await im.execute({ action: 'download_file', messageId: 'om_1', fileKey: 'f_1', savePath: 'd.bin' }, ctx)).identity, 'user');
    assert.equal((await docs.execute({ action: 'list' }, ctx)).identity, 'user');
    assert.equal((await contact.execute({ action: 'lookup', emails: ['a@b.com'] }, ctx)).identity, 'user');
    assert.equal((await api.execute({ method: 'GET', path: 'calendar/v4/calendars' }, ctx)).identity, 'user');

    // Pure helpers match runtime behavior
    assert.equal(resolveErrorIdentity('auto'), 'user');
    assert.equal(resolveErrorIdentity(undefined), 'user');
    assert.equal(resolveErrorIdentity('bot'), 'bot');
    assert.equal(resolveErrorIdentity('bot', { requireUser: true }), 'user');
    assert.equal(resolveActionIdentity(core, 'auto'), 'user');

    // 2. When UAT is authorized, im.send(identity="bot") without target defaults to userAuth openId ('ou_me')
    seen.length = 0;
    const botAutoAuth = await im.execute({ action: 'send', identity: 'bot', content: '通知主人' }, ctx);
    assert.equal(botAutoAuth.ok, true);
    assert.equal(botAutoAuth.identity, 'bot');
    assert.deepEqual(seen.at(-1).params, { receive_id_type: 'open_id' });
    assert.equal(seen.at(-1).data.receive_id, 'ou_me');

    // 3. When UAT is unauthorized: zero silent fallback to bot -> user_not_authorized with 0 HTTP calls
    core.setUserAuthorized(false);
    seen.length = 0;
    await assertToolError(im.execute({ action: 'send', chatId: 'oc_1', content: 'hi' }, ctx), 'user_not_authorized');
    await assertToolError(im.execute({ action: 'history', chatId: 'oc_1' }, ctx), 'user_not_authorized');
    await assertToolError(im.execute({ action: 'read_image', messageId: 'om_1', fileKey: 'img_1' }, ctx), 'user_not_authorized');
    await assertToolError(docs.execute({ action: 'list' }, ctx), 'user_not_authorized');
    await assertToolError(contact.execute({ action: 'lookup', emails: ['a@b.com'] }, ctx), 'user_not_authorized');
    await assertToolError(contact.execute({ action: 'get', userId: 'ou_1' }, ctx), 'user_not_authorized');
    await assertToolError(api.execute({ method: 'GET', path: 'calendar/v4/calendars' }, ctx), 'user_not_authorized');
    assert.equal(seen.length, 0, 'unauthorized UAT must fail fast without firing HTTP requests');

    // 4. Explicit identity="bot" still succeeds on feishu_im and feishu_api when UAT unauthorized; defaults target to manual adminOpenId
    const botManual = await im.execute({ action: 'send', identity: 'bot', content: '手动管理员通知' }, ctx);
    assert.equal(botManual.ok, true);
    assert.equal(seen.at(-1).data.receive_id, 'ou_manual_admin');
    assert.equal((await api.execute({ identity: 'bot', method: 'GET', path: 'bot/v3/info' }, ctx)).identity, 'bot');
    assert.equal((await im.execute({ identity: 'bot', action: 'read_image', messageId: 'om_1', fileKey: 'img_1' }, ctx)).identity, 'bot');

    // Prefer core.resolveAdminOpenId() when provided
    core.resolveAdminOpenId = () => 'ou_core_resolved';
    await im.execute({ action: 'send', identity: 'bot', content: 'via core' }, ctx);
    assert.equal(seen.at(-1).data.receive_id, 'ou_core_resolved');

    // Missing adminOpenId with identity="bot" and no target -> missing_target
    core.resolveAdminOpenId = () => '';
    core.configStore.app.adminOpenId = '';
    await assertToolError(im.execute({ action: 'send', identity: 'bot', content: 'no admin' }, ctx), 'missing_target');

    // UAT-only tools (feishu_contact, feishu_docs) and user-only im.search reject explicit identity="bot"
    await assertToolError(im.execute({ action: 'search', identity: 'bot', query: 'x' }, ctx), 'user_identity_required');
    await assertToolError(contact.execute({ action: 'lookup', identity: 'bot', emails: ['a@b.com'] }, ctx), 'user_identity_required');
    await assertToolError(contact.execute({ action: 'get', identity: 'bot', userId: 'ou_1' }, ctx), 'user_identity_required');
    await assertToolError(contact.execute({ action: 'me', identity: 'bot' }, ctx), 'user_identity_required');
    await assertToolError(docs.execute({ action: 'list', identity: 'bot' }, ctx), 'user_identity_required');
    await assertToolError(docs.execute({ action: 'create', identity: 'bot', title: 'T', content: 'C' }, ctx), 'user_identity_required');
    await assertToolError(docs.execute({ action: 'upload', identity: 'bot', localPath: 'up.txt' }, ctx), 'user_identity_required');
    await assertToolError(docs.execute({ action: 'search', identity: 'bot', query: 'x' }, ctx), 'user_identity_required');

    // Error envelope on im.history with 99991679 uses user identity (no admin consoleUrl leak)
    core.setUserAuthorized(true);
    await assert.rejects(
      im.execute({ action: 'history', chatId: 'oc_err_scope' }, ctx),
      (err) => err.code === 'user_scope_missing' && !err.envelope?.error?.consoleUrl,
    );

    // docs.upload omits autoGranted & does not touch drive permissions API
    const upFile = join(ws, 'up.txt');
    await writeFile(upFile, 'hello');
    seen.length = 0;
    const upRes = await docs.execute({ action: 'upload', localPath: upFile }, ctx);
    assert.equal(upRes.autoGranted, undefined);
    assert.ok(!seen.some((s) => s.path?.includes('/drive/v1/permissions/')));
  } finally {
    await rm(ws, { recursive: true, force: true });
  }
  }
});

test('feishu_control: bidirectional isolation, all 28 actions, guards, and validation', async () => {
  {
  const core = createMockCore();
  const entries = new Map();
  const fakeRegistry = {
    register(tool, opts) {
      entries.set(tool.name, { tool, when: opts?.when });
      return () => entries.delete(tool.name);
    },
  };
  const tracker = createFakeAvatarTracker({ sessionMap: { sess_avatar: 'oc_av' } });
  const isControlAgent = (agent) => {
    if (agent?.throwMe) throw new Error('boom');
    return agent?.preset === 'feishu-control';
  };
  const controlDeps = {
    getSystemStatus: async () => ({ ready: true }),
  };

  const registered = registerFeishuTools(fakeRegistry, {
    core,
    avatarSendTracker: tracker,
    controlDeps,
    isControlAgent,
  });
  assert.deepEqual(
    registered.map((t) => t.name),
    ['feishu_contact', 'feishu_im', 'feishu_docs', 'feishu_api', 'feishu_control'],
  );

  const bizAgent = { preset: 'standard', session: { id: 'sess_biz' } };
  const ctrlAgent = { preset: 'feishu-control', session: { id: 'sess_ctrl' } };
  const avatarSpoofAgent = { preset: 'feishu-control', session: { id: 'sess_avatar' } };
  const throwingAgent = { throwMe: true, session: { id: 'sess_err' } };

  // Normal business session: 4 business tools visible, feishu_control hidden
  for (const name of ['feishu_contact', 'feishu_im', 'feishu_docs', 'feishu_api']) {
    assert.equal(entries.get(name).when({ agent: bizAgent }), true);
    assert.equal(entries.get(name).when({ agent: ctrlAgent }), false);
    assert.equal(entries.get(name).when({ agent: avatarSpoofAgent }), true);
    assert.equal(entries.get(name).when({ agent: throwingAgent }), true, 'throwing predicate must fail safely');
    assert.equal(entries.get(name).when(), true, 'zero-arg when() compatibility');
  }
  assert.equal(entries.get('feishu_control').when({ agent: bizAgent }), false);
  assert.equal(entries.get('feishu_control').when({ agent: ctrlAgent }), true);
  assert.equal(entries.get('feishu_control').when({ agent: avatarSpoofAgent }), false, 'Avatar session must NEVER see feishu_control');
  assert.equal(entries.get('feishu_control').when({ agent: throwingAgent }), false);

  // Unconfigured app: business tools hidden, feishu_control STILL visible on Web control sessions
  core.configStore.app = null;
  assert.equal(entries.get('feishu_im').when({ agent: bizAgent }), false);
  assert.equal(entries.get('feishu_control').when({ agent: ctrlAgent }), true);
  core.configStore.app = { appId: 'cli_t1', brand: 'feishu' };

  // Runtime defense-in-depth execute guards
  for (const name of ['feishu_contact', 'feishu_im', 'feishu_docs', 'feishu_api']) {
    await assertToolError(
      entries.get(name).tool.execute({ action: 'me', path: 'bot/v3/info' }, { agent: ctrlAgent }),
      'tool_not_available_in_control_session',
    );
  }
  await assertToolError(
    entries.get('feishu_control').tool.execute({ action: 'system_status' }, { agent: bizAgent }),
    'control_preset_required',
  );
  await assertToolError(
    entries.get('feishu_control').tool.execute({ action: 'system_status' }, { agent: avatarSpoofAgent }),
    'control_preset_required',
  );
  const okCtrl = await entries.get('feishu_control').tool.execute({ action: 'system_status' }, { agent: ctrlAgent });
  assert.equal(okCtrl.ok, true);
  assert.equal(okCtrl.ready, true);

  registered.dispose();
  assert.equal(entries.size, 0);
  }

  {
  const calls = [];
  const svc = {
    listSessions: async (opts) => { calls.push(['listSessions', opts]); return [{ sessionId: 's1' }]; },
    getSessionState: async (sid) => { calls.push(['getSessionState', sid]); return { running: false }; },
    fetchCatalogs: async () => { calls.push(['fetchCatalogs']); return { agentPresets: [{ id: 'standard' }] }; },
    createBusinessSession: async (opts) => { calls.push(['createBusinessSession', opts]); return { sessionId: 's_new' }; },
    focusSession: async (sid, opts) => {
      calls.push(['focusSession', sid, opts]);
      if (sid === 's_archived') throw Object.assign(new Error('session archived'), { code: 'session_archived' });
      if (sid === 's_invalid') throw Object.assign(new Error('invalid session'), { code: 'invalid_session' });
      if (sid === 's_missing_us') throw Object.assign(new Error('missing session'), { code: 'session_not_found' });
      if (sid === 's_missing_slash') throw Object.assign(new Error('missing session'), { code: 'session/not-found' });
      return { activeSessionId: sid };
    },
    goHome: async () => { calls.push(['goHome']); return { activeSessionId: 'sess_ctrl_singleton' }; },
    renameSession: async (sid, title) => { calls.push(['renameSession', sid, title]); return { title }; },
    archiveSession: async (sid, opts) => {
      calls.push(opts ? ['archiveSession', sid, opts] : ['archiveSession', sid]);
      if (sid === 's_running') throw Object.assign(new Error('session active'), { code: 'workspace/session-active' });
      return { archived: true };
    },
    unarchiveSession: async (sid) => { calls.push(['unarchiveSession', sid]); return { unarchived: true }; },
    cancelSession: async (sid) => { calls.push(['cancelSession', sid]); return { cancelled: true }; },
    promptSession: async (sid, text, opts) => { calls.push(['promptSession', sid, text, opts]); return { accepted: true }; },
    updateSessionConfig: async (sid, patch) => { calls.push(['updateSessionConfig', sid, patch]); return { updated: true }; },
    getSystemStatus: async () => { calls.push(['getSystemStatus']); return { admin: { openId: 'ou_1', source: 'user_auth' } }; },
    probeAppHealth: async (opts) => { calls.push(['probeAppHealth', opts]); return { apiOk: true }; },
    reconnectBot: async () => { calls.push(['reconnectBot']); return { state: 'connected' }; },
    getBridgeStatus: () => ({ controlSessionId: 'sess_ctrl_singleton', activeSessionId: 's1' }),
    updateBridgeConfig: async (patch) => { calls.push(['updateBridgeConfig', patch]); return { bridge: patch }; },
    avatarStatus: async () => { calls.push(['avatarStatus']); return { enabled: true }; },
    avatarUpdateConfig: async (patch) => { calls.push(['avatarUpdateConfig', patch]); return { config: patch }; },
    avatarPoll: async () => { calls.push(['avatarPoll']); return { polledChats: 2 }; },
    avatarFlush: async (cid) => { calls.push(['avatarFlush', cid]); return { dispatched: 1 }; },
    avatarSuspend: async (target) => {
      calls.push(['avatarSuspend', target]);
      if (target.chatId === 'oc_removed') throw Object.assign(new Error('not configured'), { code: 'not_configured' });
      return { suspended: true };
    },
    avatarResume: async (target) => { calls.push(['avatarResume', target]); return { resumed: true }; },
    avatarResumeAll: async (opts) => { calls.push(['avatarResumeAll', opts]); return { resumedCount: 1 }; },
    avatarDiscoverGroups: async (opts) => { calls.push(['avatarDiscoverGroups', opts]); return [{ chatId: 'oc_g1' }]; },
    avatarAddGroup: async (opts) => { calls.push(['avatarAddGroup', opts]); return { added: true }; },
    avatarUpdateGroup: async (cid, patch) => { calls.push(['avatarUpdateGroup', cid, patch]); return { updated: true }; },
    avatarRemoveGroup: async (cid) => { calls.push(['avatarRemoveGroup', cid]); return { removed: true }; },
    avatarUpdateChatWorker: async (cid, worker) => { calls.push(['avatarUpdateChatWorker', cid, worker]); return { worker }; },
    avatarUpdateChatSkin: async (cid, skin) => { calls.push(['avatarUpdateChatSkin', cid, skin]); return { skin }; },
  };
  let mode = 'workspace-write';
  const ctrl = createControlTool({
    controlService: svc,
    harness: { sandboxModeOf: () => mode },
    isControlAgent: (agent) => agent?.preset === 'feishu-control',
  });
  const ctx = { agent: { preset: 'feishu-control', session: { id: 'sess_ctrl_active' } } };

  // Credential-destructive and removed skill actions strictly absent from schema enum; avatarDefault removed from schema
  const enumActions = ctrl.parameters.properties.action.enum;
  assert.equal(enumActions.length, 28);
  assert.equal(Object.hasOwn(ctrl.parameters.properties, 'avatarDefault'), false);
  for (const forbidden of ['app_clear', 'clear_app', 'user_revoke', 'revoke_user', 'app_register', 'skill_list', 'skill_bind']) {
    assert.ok(!enumActions.includes(forbidden));
    await assertToolError(ctrl.execute({ action: forbidden }, ctx), 'invalid_enum');
  }

  // Read vs write concurrency flags
  const readActions = ['session_list', 'session_state', 'catalogs', 'system_status', 'app_health', 'avatar_status', 'avatar_discover_groups'];
  for (const a of enumActions) {
    assert.equal(ctrl.isConcurrencySafe({ action: a }), readActions.includes(a), `isConcurrencySafe mismatch for ${a}`);
  }

  // Read-only sandbox allows reads and blocks writes
  mode = 'read-only';
  assert.equal((await ctrl.execute({ action: 'session_list', query: 'dev', includeArchived: true, limit: 10 }, ctx)).ok, true);
  assert.equal(calls.at(-1)[1].includeBlank, false);
  assert.equal((await ctrl.execute({ action: 'session_list', includeBlank: true }, ctx)).ok, true);
  assert.equal(calls.at(-1)[1].includeBlank, true);
  assert.equal((await ctrl.execute({ action: 'session_state', sessionId: 's1' }, ctx)).ok, true);
  assert.equal((await ctrl.execute({ action: 'catalogs' }, ctx)).ok, true);
  assert.equal((await ctrl.execute({ action: 'system_status' }, ctx)).ok, true);
  assert.equal((await ctrl.execute({ action: 'app_health', includeSendAsUser: false }, ctx)).ok, true);
  assert.equal((await ctrl.execute({ action: 'avatar_status' }, ctx)).ok, true);
  assert.equal((await ctrl.execute({ action: 'avatar_discover_groups', query: '研发', limit: 5 }, ctx)).ok, true);
  await assertToolError(ctrl.execute({ action: 'session_create', title: 'X' }, ctx), 'session_read_only');
  await assertToolError(ctrl.execute({ action: 'avatar_poll' }, ctx), 'session_read_only');
  mode = 'workspace-write';

  // Reserved preset blocked on all worker/preset endpoints
  await assertToolError(ctrl.execute({ action: 'session_create', agentPreset: 'feishu-control' }, ctx), 'reserved_preset');
  await assertToolError(ctrl.execute({ action: 'bridge_config', agentPreset: 'feishu-control' }, ctx), 'reserved_preset');
  await assertToolError(ctrl.execute({ action: 'avatar_config', agentPreset: 'feishu-control' }, ctx), 'reserved_preset');
  await assertToolError(ctrl.execute({ action: 'avatar_chat_worker', chatId: 'oc_1', worker: { agentPreset: 'feishu-control' } }, ctx), 'reserved_preset');

  // Self-prompt & control-session archive guards
  await assertToolError(ctrl.execute({ action: 'session_prompt', sessionId: 'sess_ctrl_active', prompt: 'loop' }, ctx), 'self_prompt_blocked');
  await assertToolError(ctrl.execute({ action: 'session_prompt', sessionId: 'sess_ctrl_singleton', prompt: 'loop' }, ctx), 'self_prompt_blocked');
  await assertToolError(ctrl.execute({ action: 'session_focus', home: true, prompt: 'loop' }, ctx), 'self_prompt_blocked');
  await assertToolError(ctrl.execute({ action: 'session_focus', sessionId: 'sess_ctrl_singleton', prompt: 'loop' }, ctx), 'self_prompt_blocked');
  await assertToolError(ctrl.execute({ action: 'session_archive', sessionId: 'sess_ctrl_singleton' }, ctx), 'cannot_archive_control_session');
  await assertToolError(ctrl.execute({ action: 'session_archive', sessionId: 'sess_ctrl_active' }, ctx), 'cannot_archive_control_session');

  // Delegated prompts all carry `feishu-bridge-ctrl-` requestId
  await ctrl.execute({ action: 'session_create', title: '新任务', focus: true, initialPrompt: '开始', promptMode: 'steer' }, ctx);
  const createCall = calls.at(-1);
  assert.equal(createCall[0], 'createBusinessSession');
  assert.equal(createCall[1].mode, 'steer');
  assert.match(createCall[1].requestId, /^feishu-bridge-ctrl-/);

  await ctrl.execute({ action: 'session_focus', sessionId: 's1', prompt: '继续', promptMode: 'queue' }, ctx);
  assert.match(calls.at(-1)[2].requestId, /^feishu-bridge-ctrl-/);
  assert.equal((await ctrl.execute({ action: 'session_focus', home: true }, ctx)).home, true);

  const pr = await ctrl.execute({ action: 'session_prompt', sessionId: 's1', prompt: '查日志' }, ctx);
  assert.match(pr.requestId, /^feishu-bridge-ctrl-/);
  assert.equal(calls.at(-1)[3].requestId, pr.requestId);

  // Remaining write actions
  assert.equal((await ctrl.execute({ action: 'session_rename', sessionId: 's1', title: '改名' }, ctx)).ok, true);
  assert.equal((await ctrl.execute({ action: 'session_archive', sessionId: 's1' }, ctx)).ok, true);
  assert.equal((await ctrl.execute({ action: 'session_unarchive', sessionId: 's1' }, ctx)).ok, true);
  assert.equal((await ctrl.execute({ action: 'session_cancel', sessionId: 's1' }, ctx)).ok, true);
  assert.equal((await ctrl.execute({ action: 'session_config', sessionId: 's1', reasoningEffort: 'high' }, ctx)).ok, true);
  assert.equal((await ctrl.execute({ action: 'app_reconnect' }, ctx)).ok, true);
  assert.equal((await ctrl.execute({
    action: 'bridge_config',
    enabled: true,
    clearModel: true,
    busyMode: 'steer',
    controlWorkspace: '/tmp/ctrl-ws',
    controlTitle: '我的总控',
    rebuildControl: true,
  }, ctx)).ok, true);
  assert.deepEqual(calls.at(-1)[1], {
    enabled: true,
    clearModel: true,
    busyMode: 'steer',
    controlWorkspace: '/tmp/ctrl-ws',
    controlTitle: '我的总控',
    rebuildControl: true,
  });
  assert.equal((await ctrl.execute({
    action: 'bridge_config',
    clearControlWorkspace: true,
    clearControlTitle: true,
  }, ctx)).ok, true);
  assert.deepEqual(calls.at(-1)[1], {
    clearControlWorkspace: true,
    clearControlTitle: true,
  });
  await assertToolError(ctrl.execute({ action: 'bridge_config' }, ctx), 'missing_param');
  assert.equal((await ctrl.execute({ action: 'avatar_config', directEnabled: true, clearModel: true, replyToBots: true }, ctx)).ok, true);
  assert.equal('replyToBots' in calls.at(-1)[1], false, 'avatar_config must not forward phantom replyToBots');
  await assertToolError(ctrl.execute({ action: 'avatar_config', replyToBots: true }, ctx), 'missing_param');
  assert.equal((await ctrl.execute({ action: 'avatar_poll' }, ctx)).ok, true);
  assert.equal((await ctrl.execute({ action: 'avatar_flush', chatId: 'oc_1' }, ctx)).ok, true);
  assert.equal((await ctrl.execute({ action: 'avatar_suspend', chatId: 'oc_1' }, ctx)).ok, true);
  await assertToolError(ctrl.execute({ action: 'avatar_suspend', chatId: 'oc_removed' }, ctx), 'not_configured');
  assert.equal((await ctrl.execute({ action: 'avatar_resume', sessionId: 's_av' }, ctx)).ok, true);
  assert.equal((await ctrl.execute({ action: 'avatar_resume_all' }, ctx)).ok, true);
  await assertToolError(ctrl.execute({ action: 'avatar_resume_all', includeOwnerInitiated: true }, ctx), 'unknown_param');
  assert.equal((await ctrl.execute({ action: 'avatar_add_group', chatId: 'oc_g1', groupMode: 'keyword', keywords: ['发布'], replyToBots: true }, ctx)).ok, true);
  assert.equal(calls.at(-1)[1].mode, 'keyword');
  assert.equal(calls.at(-1)[1].replyToBots, true);
  assert.equal((await ctrl.execute({ action: 'avatar_update_group', chatId: 'oc_g1', groupMode: 'all', replyToBots: false, enabled: false }, ctx)).ok, true);
  assert.deepEqual(calls.at(-1)[2], { mode: 'all', replyToBots: false });
  await assertToolError(ctrl.execute({ action: 'avatar_update_group', chatId: 'oc_g1', enabled: false }, ctx), 'missing_param');
  assert.equal((await ctrl.execute({ action: 'avatar_remove_group', chatId: 'oc_g1' }, ctx)).ok, true);
  assert.equal((await ctrl.execute({ action: 'avatar_chat_worker', chatId: 'oc_1', worker: { reasoningEffort: 'low' } }, ctx)).ok, true);
  assert.equal((await ctrl.execute({ action: 'avatar_chat_worker', chatId: 'oc_1', clearWorker: true }, ctx)).cleared, true);
  assert.equal(calls.at(-1)[2], null);

  // Error code mapping for session_archived, invalid_session, session_not_found, session/not-found, workspace/session-active
  await assertToolError(ctrl.execute({ action: 'session_focus', sessionId: 's_archived' }, ctx), 'session_archived');
  await assertToolError(ctrl.execute({ action: 'session_focus', sessionId: 's_invalid' }, ctx), 'invalid_session');
  await assertToolError(ctrl.execute({ action: 'session_focus', sessionId: 's_missing_us' }, ctx), 'not_found');
  await assertToolError(ctrl.execute({ action: 'session_focus', sessionId: 's_missing_slash' }, ctx), 'not_found');
  await assertToolError(ctrl.execute({ action: 'session_archive', sessionId: 's_running' }, ctx), 'session_active');
  assert.equal((await ctrl.execute({ action: 'session_archive', sessionId: 's1', stopActivity: true }, ctx)).ok, true);
  assert.deepEqual(calls.at(-1), ['archiveSession', 's1', { stopActivity: true }]);

  // Self-cancel guard, session_config strict validation & planMode, model object check, worker validation, discover limit clamp
  await assertToolError(ctrl.execute({ action: 'session_cancel', sessionId: 'sess_ctrl_singleton' }, ctx), 'self_cancel_blocked');
  await assertToolError(ctrl.execute({ action: 'session_cancel', sessionId: 'sess_ctrl_active' }, ctx), 'self_cancel_blocked');
  await assertToolError(ctrl.execute({ action: 'session_config', sessionId: 's1', workspace: '/tmp/x' }, ctx), 'unsupported_param');
  await assertToolError(ctrl.execute({ action: 'session_config', sessionId: 's1', agentPreset: 'coder', reasoningEffort: 'high' }, ctx), 'unsupported_param');
  await assertToolError(ctrl.execute({ action: 'session_config', sessionId: 's1', model: { model: 'deepseek-chat' } }, ctx), 'bad_request');
  await assertToolError(ctrl.execute({ action: 'session_config', sessionId: 's1', reasoningEffort: '' }, ctx), 'bad_request');
  await assertToolError(ctrl.execute({ action: 'session_config', sessionId: 's1', permissionPreset: 'custom' }, ctx), 'bad_request');
  await assertToolError(ctrl.execute({ action: 'session_config', sessionId: 'sess_ctrl_singleton', planMode: true }, ctx), 'bad_request');
  assert.equal((await ctrl.execute({ action: 'session_config', sessionId: 's1', planMode: true }, ctx)).ok, true);
  assert.deepEqual(calls.at(-1), ['updateSessionConfig', 's1', { planMode: true }]);
  await assertToolError(ctrl.execute({ action: 'session_create', model: { provider: 'deepseek' } }, ctx), 'bad_request');
  await assertToolError(ctrl.execute({ action: 'session_create', permissionPreset: 'custom' }, ctx), 'bad_request');
  await assertToolError(ctrl.execute({ action: 'bridge_config', model: {} }, ctx), 'bad_request');
  await assertToolError(ctrl.execute({ action: 'bridge_config', permissionPreset: 'custom' }, ctx), 'bad_request');
  await assertToolError(ctrl.execute({ action: 'bridge_config', controlModel: {} }, ctx), 'unknown_param');
  await assertToolError(ctrl.execute({ action: 'avatar_config', model: { model: 'x' } }, ctx), 'bad_request');
  await assertToolError(ctrl.execute({ action: 'avatar_config', permissionPreset: 'custom' }, ctx), 'bad_request');
  await assertToolError(ctrl.execute({ action: 'avatar_chat_worker', chatId: 'oc_1', worker: {} }, ctx), 'missing_param');
  await assertToolError(ctrl.execute({ action: 'avatar_chat_worker', chatId: 'oc_1', worker: { unknownKey: 1 } }, ctx), 'missing_param');
  await assertToolError(ctrl.execute({ action: 'avatar_chat_worker', chatId: 'oc_1', worker: { model: { model: 'x' } } }, ctx), 'bad_request');
  await assertToolError(ctrl.execute({ action: 'avatar_chat_worker', chatId: 'oc_1', worker: { permissionPreset: 'custom' } }, ctx), 'bad_request');
  assert.equal((await ctrl.execute({ action: 'avatar_discover_groups', limit: 99 }, ctx)).ok, true);
  assert.deepEqual(calls.at(-1), ['avatarDiscoverGroups', { limit: 50 }]);
  }
});

test('tools optimizations: concise render, pre-HTTP guards, Buffer limit, caching, multi-page members, and parallel upload/lookup', async () => {
  const ws = await mkdtemp(join(tmpdir(), 'feishu-tools-opt-'));
  try {
    let ownerOpenId = 'ou_owner_a';
    let p2pLookups = 0;
    let myLibLookups = 0;
    let resourceGets = 0;
    let resourcePayload = Buffer.from('ok');
    let driveDownloadPayload = Buffer.from('doc');
    let activeParts = 0;
    let peakParts = 0;
    let searchChatStarted = false;
    let searchReactionsStarted = false;
    let searchOverlapped = false;
    let preflightCalls = 0;
    const memberPages = [
      { items: [{ member_id: 'ou_1', name: '甲' }], has_more: true, page_token: 'p2' },
      { items: [{ member_id: 'ou_2', name: '乙' }], has_more: true, page_token: 'p3' },
      { items: [{ member_id: 'ou_3', name: '目标张三' }], has_more: false },
    ];

    const core = createMockCore({
      request: async (req) => {
        if (req.path === '/open-apis/im/v1/chat_p2p/batch_query') {
          p2pLookups += 1;
          return { data: { p2p_chats: [{ chat_id: `oc_${ownerOpenId}_${req.data.chatter_ids[0]}` }] } };
        }
        if (req.path === '/open-apis/wiki/v2/spaces/my_library') {
          myLibLookups += 1;
          return { data: { space_id: `sp_${ownerOpenId}` } };
        }
        if (req.path === '/open-apis/im/v1/messages/search') {
          return { data: { items: ['om_1'], has_more: false } };
        }
        if (req.path === '/open-apis/im/v1/messages/mget') {
          return {
            data: {
              items: [{
                message_id: 'om_1',
                chat_id: 'oc_g1',
                create_time: '1700000000000',
                msg_type: 'text',
                sender: { id: 'ou_1', sender_name: 'Alice' },
                body: { content: JSON.stringify({ text: 'hello concise' }) },
              }],
            },
          };
        }
        if (req.path === '/open-apis/im/v1/messages/reactions/batch_query') {
          searchReactionsStarted = true;
          await new Promise((r) => setTimeout(r, 15));
          if (searchChatStarted) searchOverlapped = true;
          return { data: { items: [{ message_id: 'om_1', reactions: [{ reaction_type: { emoji_type: 'THUMBSUP' } }] }] } };
        }
        if (req.path === '/open-apis/im/v1/chats/batch_query') {
          searchChatStarted = true;
          await new Promise((r) => setTimeout(r, 15));
          if (searchReactionsStarted) searchOverlapped = true;
          return { data: { items: [{ chat_id: 'oc_g1', name: '项目群' }] } };
        }
        if (req.path === '/open-apis/im/v1/messages') {
          return { data: { items: [], has_more: false } };
        }
        if (req.path === '/open-apis/im/v1/chats/oc_big/members') {
          const idx = req.params?.page_token === 'p2' ? 1 : (req.params?.page_token === 'p3' ? 2 : 0);
          return { data: memberPages[idx] };
        }
        if (req.path.startsWith('/open-apis/wiki/v2/spaces/') && req.path.endsWith('/nodes')) {
          return { data: { items: [], has_more: false } };
        }
        return { data: {} };
      },
      driveUploadPrepare: async () => ({ code: 0, data: { upload_id: 'up_par', block_size: 4 * 1024 * 1024, block_num: 6 } }),
      driveUploadPart: async (p) => {
        p.data.file.destroy();
        activeParts += 1;
        peakParts = Math.max(peakParts, activeParts);
        await new Promise((r) => setTimeout(r, 20));
        activeParts -= 1;
        return { code: 0 };
      },
    });
    core.userAuth.status = () => ({ authorized: true, user: { openId: ownerOpenId, name: '我' } });
    const origCall = core.client.call.bind(core.client);
    core.client.call = async (op, opts) => origCall((sdk, sdkOpt) => {
      sdk.im.v1.messageResource = {
        get: async () => {
          resourceGets += 1;
          return resourcePayload;
        },
      };
      sdk.drive.v1.file.download = async () => driveDownloadPayload;
      return op(sdk, sdkOpt);
    }, opts);

    let suspended = false;
    const tracker = {
      isAvatarSession: () => true,
      isAvatarAutoTurn: () => true,
      chatIdForSession: () => 'oc_src',
      guardAvatarOutbound: async (_s, opts) => {
        if (opts?.preflight) preflightCalls += 1;
        return suspended ? { allowed: false, reason: 'owner_takeover', chatId: 'oc_src' } : { allowed: true };
      },
    };
    const tools = createFeishuTools({ core, avatarSendTracker: tracker });
    const im = tools.find((t) => t.name === 'feishu_im');
    const docs = tools.find((t) => t.name === 'feishu_docs');
    const roIm = createFeishuTools({
      core,
      harness: { sandboxModeOf: () => 'read-only' },
      avatarSendTracker: tracker,
    }).find((t) => t.name === 'feishu_im');
    const ctx = { agent: { session: { id: 'sess_opt', header: { cwd: ws } } } };

    // 1. concise: true renders summary + count without duplicating items JSON, while execute() retains items
    const searchRes = await im.execute({ action: 'search', query: 'hello', includeReactions: true, concise: true }, ctx);
    assert.equal(searchRes.items.length, 1);
    assert.equal(searchRes.items[0].chatName, '项目群');
    assert.equal(searchOverlapped, true, 'search reactions and chat names should run in parallel');
    const renderedConcise = im.output.render({ action: 'search', concise: true }, searchRes)[0].text;
    assert.ok(renderedConcise.includes('hello concise'));
    const metaLine = JSON.parse(renderedConcise.split('\n').at(-1));
    assert.equal(metaLine.count, 1);
    assert.equal('items' in metaLine, false);
    const renderedFull = JSON.parse(im.output.render({ action: 'search' }, searchRes)[0].text.split('\n').at(-1));
    assert.equal(renderedFull.items.length, 1);

    // 2. download_file validates guard (even in read-only), savePath, and sandbox before messageResource.get
    suspended = true;
    const roSuspended = await roIm.execute({ action: 'download_file', messageId: 'om_1', fileKey: 'fk_1', savePath: 'a.bin' }, ctx);
    assert.equal(roSuspended.blocked, true);
    suspended = false;
    await assertToolError(im.execute({ action: 'download_file', messageId: 'om_1', fileKey: 'fk_1' }, ctx), 'missing_param');
    await assertToolError(roIm.execute({ action: 'download_file', messageId: 'om_1', fileKey: 'fk_1', savePath: 'a.bin' }, ctx), 'read_only_sandbox');
    await writeFile(join(ws, 'exists.bin'), 'x');
    await assertToolError(im.execute({ action: 'download_file', messageId: 'om_1', fileKey: 'fk_1', savePath: 'exists.bin' }, ctx), 'file_exists');
    assert.equal(resourceGets, 0, 'invalid/blocked download_file must perform 0 HTTP requests');

    // 3. send image fails fast on missing filePath before openId lookup or preflight
    await assertToolError(im.execute({ action: 'send', format: 'image', openId: 'ou_target', filePath: 'missing.png' }, ctx), 'file_not_found');
    assert.equal(p2pLookups, 0);
    assert.equal(preflightCalls, 0);

    // 4. read_image enforces MAX_IMAGE_BYTES for direct Buffer payloads
    resourcePayload = Buffer.alloc(10 * 1024 * 1024 + 1);
    await assertToolError(im.execute({ action: 'read_image', messageId: 'om_1', fileKey: 'img_big' }, ctx), 'file_too_large');

    // 5. members query scans across pages
    const mem = await im.execute({ action: 'members', chatId: 'oc_big', query: '张三' }, ctx);
    assert.deepEqual(mem.items, [{ openId: 'ou_3', name: '目标张三' }]);
    assert.equal(mem.hasMore, false);

    // 6. P2P chat_id and my_library caches hit per owner and isolate on owner switch
    assert.equal((await im.execute({ action: 'history', userId: 'ou_friend' }, ctx)).containerId, 'oc_ou_owner_a_ou_friend');
    assert.equal((await im.execute({ action: 'history', userId: 'ou_friend' }, ctx)).containerId, 'oc_ou_owner_a_ou_friend');
    assert.equal(p2pLookups, 1);
    ownerOpenId = 'ou_owner_b';
    assert.equal((await im.execute({ action: 'history', userId: 'ou_friend' }, ctx)).containerId, 'oc_ou_owner_b_ou_friend');
    assert.equal(p2pLookups, 2);

    assert.equal((await docs.execute({ action: 'list', target: 'my_library' }, ctx)).spaceId, 'sp_ou_owner_b');
    assert.equal((await docs.execute({ action: 'list', target: 'my_library' }, ctx)).spaceId, 'sp_ou_owner_b');
    assert.equal(myLibLookups, 1);
    ownerOpenId = 'ou_owner_a';
    assert.equal((await docs.execute({ action: 'list', target: 'my_library' }, ctx)).spaceId, 'sp_ou_owner_a');
    assert.equal(myLibLookups, 2);

    // 7. Multipart upload runs with bounded concurrency (2..4), docs.download catches null resource, and docs fetch POST is read-only
    const bigFile = join(ws, 'big.bin');
    await writeFile(bigFile, '');
    await truncate(bigFile, 21 * 1024 * 1024);
    const up = await docs.execute({ action: 'upload', localPath: bigFile }, ctx);
    assert.equal(up.chunked, true);
    assert.ok(peakParts > 1 && peakParts <= 4, `expected peak concurrency in [2, 4], got ${peakParts}`);
    driveDownloadPayload = null;
    await assertToolError(docs.execute({ action: 'download', target: 'file:f_empty', localPath: 'empty.bin' }, ctx), 'empty_resource');
    assert.equal(isReadOnlyApiCall('POST', '/open-apis/docs_ai/v1/documents/dox_1/fetch'), true);

    // 8. renderToolResult lossless sanitization (BigInt, non-finite, Date, DAG reuse, cycle & self-toJSON)
    const shared = { n: 42n, drop: undefined, bad: Number.NaN, at: new Date('2026-01-01T00:00:00.000Z') };
    const cleaned = renderToolResult({ a: shared, b: shared, arr: [undefined, Number.POSITIVE_INFINITY, 1] });
    assert.deepEqual(cleaned, {
      a: { n: '42', bad: null, at: '2026-01-01T00:00:00.000Z' },
      b: { n: '42', bad: null, at: '2026-01-01T00:00:00.000Z' },
      arr: [null, null, 1],
    });
    const cyclic = {};
    cyclic.self = cyclic;
    assert.deepEqual(renderToolResult(cyclic), { ok: true, value: null });
    const selfToJson = { toJSON() { return this; } };
    assert.deepEqual(renderToolResult(selfToJson), { ok: true, value: null });

    // 9. sleepWithSignal aborts promptly
    const ac = new AbortController();
    const start = Date.now();
    setTimeout(() => ac.abort(new Error('stop_now')), 15);
    await assert.rejects(() => sleepWithSignal(10_000, ac.signal), /stop_now/);
    assert.ok(Date.now() - start < 1000);
  } finally {
    await rm(ws, { recursive: true, force: true });
  }
});
