import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import {
  createFeishuTools,
  normalizeMentions,
  normalizeSearchUserItem,
  parseFeishuResourceRef,
  sanitizeCardMarkdown,
} from '../src/tools/index.js';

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
      resolveIdentity: (req = 'auto', { defaultIdentity = 'bot' } = {}) => {
        if (req === 'bot' || req === 'user') return req;
        if (defaultIdentity === 'user' && userAuthorized) return 'user';
        return 'bot';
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
            },
          },
          drive: {
            v1: {
              file: {
                download: async () => Buffer.from('raw-file-bytes'),
                uploadAll: async (p) => ({ code: 0, data: { file_token: 'box_up_1', name: p.data.file_name } }),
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

test('tools: DSH schema & tool definition contract compliance across all 4 tools', () => {
  const ALLOWED_TOP_KEYS = new Set([
    'name', 'description', 'timeoutMs', 'isConcurrencySafe', 'presentCall', 'parameters', 'execute', 'output',
  ]);
  const tools = createFeishuTools({ core: createMockCore() });
  assert.deepEqual(tools.map((t) => t.name), ['feishu_contact', 'feishu_im', 'feishu_docs', 'feishu_api']);

  for (const tool of tools) {
    // No leaked private fields such as errorContext
    for (const key of Object.keys(tool)) {
      assert.ok(ALLOWED_TOP_KEYS.has(key), `${tool.name} has unexpected top-level key: ${key}`);
    }
    assert.equal(typeof tool.presentCall, 'function', `${tool.name} missing presentCall`);
    const card = tool.presentCall({ action: 'search', path: 'calendar/v4/calendars' });
    assert.equal(card.card, 'generic');
    assert.ok(['read', 'search', 'edit', 'other'].includes(card.kind));
    assert.ok(typeof card.title === 'string' && card.title.length > 0);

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
});

test('tools: feishu_contact searches users (meta_data unpack + user-only), validates array items, looks up emails, and reads me', async () => {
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

  const res = await contact.execute({ action: 'search', query: '张三', hasChatted: true });
  const env = parseEnvelope(res);
  assert.equal(env.identity, 'user');
  assert.equal(env.items[0].openId, 'ou_zhang');
  assert.equal(env.items[0].name, '张三');
  assert.equal(env.items[0].email, 'zs@example.com');
  assert.equal(seen[0].data.filter.has_contact, true);

  await assertToolError(contact.execute({ action: 'search', query: '张三', identity: 'bot' }), 'user_identity_required');
  await assertToolError(contact.execute({ action: 'lookup', emails: [123] }), 'invalid_type');

  const lookup = await contact.execute({ action: 'lookup', emails: ['li@example.com'], identity: 'bot' });
  assert.equal(parseEnvelope(lookup).items[0].openId, 'ou_li');

  const me = await contact.execute({ action: 'me' });
  assert.equal(parseEnvelope(me).user.open_id, 'ou_me');
});

test('tools: feishu_im handles send/reply, search, P2P history, meta_data chats search, and media', async () => {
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
    assert.equal(lastCreate.data.msg_type, 'post');
    assert.ok(lastCreate.data.content.includes('<at user_id=\\"ou_9\\">'));
    assert.equal(parseEnvelope(r1).messageId, 'om_1');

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
    assert.equal(imgRes[1].type, 'image');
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
});

test('tools: feishu_docs combines docs_ai/v1, wiki my_library, and drive with delete confirmation', async () => {
  const seen = [];
  const core = createMockCore({
    request: async (req) => {
      seen.push(req);
      if (req.path === '/open-apis/wiki/v2/spaces/get_node') return { data: { node: { obj_token: 'doxcn_real', space_id: 'sp_1' } } };
      if (req.path === '/open-apis/docs_ai/v1/documents/doxcn_real/fetch') return { data: { document: { document_id: 'doxcn_real', content: '# Section' } } };
      if (req.path === '/open-apis/docs_ai/v1/documents' && req.method === 'POST') return { data: { document: { document_id: 'doxcn_new' } } };
      if (req.path === '/open-apis/wiki/v2/spaces/my_library') return { data: { space_id: 'sp_my_lib' } };
      return { data: { items: [] } };
    },
  });
  const docs = createFeishuTools({ core }).find((t) => t.name === 'feishu_docs');

  await docs.execute({ action: 'fetch', doc: 'https://x.feishu.cn/wiki/wik_1#share-blk_42' });
  const fetchReq = seen.find((r) => r.path.endsWith('/fetch'));
  assert.equal(fetchReq.data.read_option.read_mode, 'range');
  assert.equal(fetchReq.data.read_option.start_block_id, 'blk_42');

  await docs.execute({ action: 'update', doc: 'doxcn_real', command: 'append', content: 'Tail' });
  const updReq = seen.find((r) => r.method === 'PUT');
  assert.equal(updReq.data.command, 'block_insert_after');
  assert.equal(updReq.data.block_id, '-1');

  const created = await docs.execute({ action: 'create', title: '周报', content: '内容', identity: 'bot' });
  assert.equal(parseEnvelope(created).autoGranted, true);
  assert.ok(seen.some((r) => r.path === '/open-apis/drive/v1/permissions/doxcn_new/members'));

  const myLib = await docs.execute({ action: 'list', target: 'my_library' });
  assert.equal(parseEnvelope(myLib).spaceId, 'sp_my_lib');

  await assertToolError(docs.execute({ action: 'delete', target: 'file:box_1' }), 'confirmation_required');
});

test('tools: session read-only mode automatically blocks Feishu write actions across all tools', async () => {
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

  // Reads stay allowed
  assert.ok(Array.isArray(await contact.execute({ action: 'me' }, ctx)));
  assert.ok(Array.isArray(await im.execute({ action: 'chats' }, ctx)));
  assert.ok(Array.isArray(await docs.execute({ action: 'list' }, ctx)));
  assert.ok(Array.isArray(await api.execute({ method: 'GET', path: 'calendar/v4/calendars', pageAll: true }, ctx)));

  // Writes throw DSH-native Error with session_read_only
  await assertToolError(im.execute({ action: 'send', chatId: 'oc_1', content: 'hi' }, ctx), 'session_read_only');
  await assertToolError(im.execute({ action: 'recall', messageId: 'om_1' }, ctx), 'session_read_only');
  await assertToolError(docs.execute({ action: 'create', title: 'x', content: 'y' }, ctx), 'session_read_only');
  await assertToolError(docs.execute({ action: 'mkdir', name: 'dir' }, ctx), 'session_read_only');
  await assertToolError(api.execute({ method: 'POST', path: 'task/v2/tasks', body: {} }, ctx), 'session_read_only');
});

test('tools: feishu_api enforces DELETE confirmation gate and validates unknown params', async () => {
  const core = createMockCore();
  const rawApi = createFeishuTools({ core }).find((t) => t.name === 'feishu_api');

  await assertToolError(rawApi.execute({ method: 'DELETE', path: 'task/v2/tasks/t1' }), 'confirmation_required');

  const paged = await rawApi.execute({ method: 'GET', path: 'calendar/v4/calendars', pageAll: true });
  assert.equal(parseEnvelope(paged).items.length, 2);

  await assertToolError(rawApi.execute({ path: 'im/v1/chats', nonexistent: 123 }), 'unknown_param');
});
