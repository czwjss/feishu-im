import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';

import {
  createFeishuTools,
  normalizeMentions,
  normalizeSearchUserItem,
  parseFeishuResourceRef,
  registerFeishuTools,
  sanitizeCardMarkdown,
} from '../src/tools/index.js';
import { FeishuError } from '../src/core/errors.js';
import { extractMessageContent } from '../src/core/message-codec.js';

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
    assert.equal(lastCreate.data.msg_type, 'interactive');
    assert.equal(JSON.parse(lastCreate.data.content).schema, '2.0');
    assert.ok(lastCreate.data.content.includes('<at user_id=\\"ou_9\\">'));
    assert.equal(parseEnvelope(r1).messageId, 'om_1');

    // format="markdown" is intentionally absent so Markdown content always defaults to Card 2.0;
    // explicit format="text" still sends plain text.
    await assertToolError(
      im.execute({ action: 'send', chatId: 'oc_1', format: 'markdown', content: '自然气泡 **加粗**' }, ctx),
      'invalid_enum',
    );

    await im.execute({ action: 'send', chatId: 'oc_1', format: 'text', content: '/status' }, ctx);
    assert.equal(lastCreate.data.msg_type, 'text');
    assert.equal(JSON.parse(lastCreate.data.content).text, '/status');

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
      card: {
        schema: '2.0',
        body: {
          elements: [
            {
              tag: 'column_set',
              columns: [{
                tag: 'column',
                elements: [{ tag: 'markdown', content: '通知 <at id="ou_7">李四</at> ![x](https://evil.example/a.png)' }],
              }],
            },
            {
              tag: 'collapsible_panel',
              expanded: false,
              elements: [{ tag: 'markdown', content: '详情 ![ok](img_v3_keep) ![no](/tmp/secret.png)' }],
            },
          ],
        },
      },
    }, ctx);
    const nestedCard = JSON.parse(lastCreate.data.content);
    assert.equal(
      nestedCard.body.elements[0].columns[0].elements[0].content,
      '通知 <at user_id="ou_7">李四</at> [图片: x]',
    );
    assert.equal(
      nestedCard.body.elements[1].elements[0].content,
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
    const fallback = await fallbackIm.execute({
      action: 'send', identity: 'user', replyToMessageId: 'om_parent', replyInThread: true, content: '照常回复',
    }, ctx);
    assert.deepEqual(attempts.map(({ request, identity }) => [
      request.data.msg_type, request.path.message_id, request.data.reply_in_thread, identity,
    ]), [
      ['interactive', 'om_parent', true, 'user'],
      ['post', 'om_parent', true, 'user'],
    ]);
    const fallbackResult = parseEnvelope(fallback);
    assert.equal(fallbackResult.msgType, 'post');
    assert.match(fallbackResult.summary, /飞书拒绝了卡片，已改用富文本（post）/);

    attempts.length = 0;
    await assertToolError(fallbackIm.execute({
      action: 'send',
      identity: 'user',
      replyToMessageId: 'om_parent',
      content: '备用正文',
      card: { schema: '2.0', body: { elements: [{ tag: 'markdown', content: '结果' }], elements_note: '' } },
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
});

test('tools: feishu_docs combines docs_ai/v1, wiki my_library, and drive with delete confirmation', async () => {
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

  await assertToolError(docs.execute({ action: 'fetch', doc: 'https://x.feishu.cn/wiki/wik_file_1' }), 'unsupported_doc_type');
  await assertToolError(docs.execute({ action: 'delete', target: 'file:box_1' }), 'confirmation_required');
});

test('tools: feishu_docs supports uploading files directly into Wiki, move_docs_to_wiki, move_wiki_to_docs, replace, and wiki task_type', async () => {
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
  const ctx = { agent: { session: { header: { cwd: ws } } } };

  try {
    // 1. Direct 1-step upload under a Wiki node -> parent_type="wiki", parent_node="wik_parent", fetches URL & auto-grants in bot mode
    const upWikiNode = parseEnvelope(await docs.execute({
      action: 'upload',
      localPath: 'report.pdf',
      destination: 'https://x.feishu.cn/wiki/wik_parent',
      identity: 'bot',
    }, ctx));
    assert.equal(uploads[0].parent_type, 'wiki');
    assert.equal(uploads[0].parent_node, 'wik_parent');
    assert.equal(upWikiNode.parentType, 'wiki');
    assert.equal(upWikiNode.fileToken, 'box_up_1');
    assert.equal(upWikiNode.url, 'https://x.feishu.cn/file/box_up_1');
    assert.equal(upWikiNode.autoGranted, true);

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
});

test('tools: feishu_api enforces DELETE confirmation gate and validates unknown params', async () => {
  const core = createMockCore();
  const rawApi = createFeishuTools({ core }).find((t) => t.name === 'feishu_api');

  await assertToolError(rawApi.execute({ method: 'DELETE', path: 'task/v2/tasks/t1' }), 'confirmation_required');

  const paged = await rawApi.execute({ method: 'GET', path: 'calendar/v4/calendars', pageAll: true });
  assert.equal(parseEnvelope(paged).items.length, 2);

  await assertToolError(rawApi.execute({ path: 'im/v1/chats', nonexistent: 123 }), 'unknown_param');
});

test('codec: extractMessageContent unwraps CardKit 2.0 json_card and detects camelCase streamingMode', () => {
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
});

test('tools: registerFeishuTools isolates per-tool failures, logs loudly, and disposes cleanly', () => {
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

  const tools = createFeishuTools({ core: createMockCore() });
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

test('feishu_docs create parses Feishu folder/wiki URL in parentToken and ContactNameCache deduplicates & bounds LRU', async () => {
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
});
