import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import {
  createFeishuTools,
  normalizeMentions,
  parseFeishuResourceRef,
  sanitizeCardMarkdown,
} from '../src/tools/index.js';

function createMockCore(handlers = {}) {
  const calls = [];
  return {
    calls,
    configStore: { app: { appId: 'cli_t1', brand: 'feishu' } },
    userAuth: {
      status: () => ({ authorized: true, user: { openId: 'ou_me', name: '我' } }),
    },
    client: {
      resolveIdentity: (req = 'auto') => (req === 'user' ? 'user' : 'bot'),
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

test('tools: mention normalization, card markdown sanitization, and URL ref parsing', () => {
  assert.equal(normalizeMentions('hi <at id="ou_1">A</at> <at open_id=ou_2>B</at>'), 'hi <at user_id="ou_1">A</at> <at user_id="ou_2">B</at>');
  assert.equal(
    sanitizeCardMarkdown('ok ![a](img_v3_keep) and ![local](/tmp/x.png) and ![web](https://a.b/c.png)'),
    'ok ![a](img_v3_keep) and [图片: local] and [图片: web]',
  );
  const ref = parseFeishuResourceRef('https://foo.feishu.cn/docx/doxcnABC123#share-blk_77');
  assert.deepEqual(ref, { kind: 'docx', token: 'doxcnABC123', shareBlockId: 'blk_77' });
  const wikiRef = parseFeishuResourceRef('https://foo.larksuite.com/wiki/wikcnXYZ');
  assert.deepEqual(wikiRef, { kind: 'wiki', token: 'wikcnXYZ', shareBlockId: null });
});

test('tools: feishu_im_send sends natural post md bubble, sanitizes card, and supports thread reply', async () => {
  let lastCreate = null;
  let lastReply = null;
  const core = createMockCore({
    imCreate: (p) => { lastCreate = p; return { code: 0, data: { message_id: 'om_1', chat_id: 'oc_1' } }; },
    imReply: (p) => { lastReply = p; return { code: 0, data: { message_id: 'om_2', thread_id: 'omt_9' } }; },
  });
  const send = createFeishuTools({ core }).find((t) => t.name === 'feishu_im_send');

  const r1 = await send.execute({ chatId: 'oc_1', content: '你好 <at id="ou_9">张三</at>' });
  assert.equal(lastCreate.data.msg_type, 'post');
  assert.ok(lastCreate.data.content.includes('"tag":"md"'));
  assert.ok(lastCreate.data.content.includes('<at user_id=\\"ou_9\\">'));
  assert.equal(parseEnvelope(r1).messageId, 'om_1');

  await send.execute({
    replyToMessageId: 'om_parent',
    replyInThread: true,
    format: 'card',
    content: '报告 ![bad](/etc/passwd)',
    idempotencyKey: 'idem-001',
  });
  assert.equal(lastReply.data.msg_type, 'interactive');
  assert.equal(lastReply.data.reply_in_thread, true);
  assert.equal(lastReply.data.uuid, 'idem-001');
  assert.ok(!lastReply.data.content.includes('/etc/passwd'));
});

test('tools: feishu_im_read runs server search -> mget -> chats/batch_query and P2P userId history', async () => {
  const core = createMockCore({
    request: async (req) => {
      if (req.path === '/open-apis/im/v1/messages/search') {
        return { data: { items: ['om_a'], has_more: false } };
      }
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
      if (req.path === '/open-apis/im/v1/chats/batch_query') {
        return { data: { items: [{ chat_id: 'oc_group', name: '发布群' }] } };
      }
      if (req.path === '/open-apis/im/v1/chat_p2p/batch_query') {
        return { data: { p2p_chats: [{ chat_id: 'oc_p2p_1' }] } };
      }
      if (req.path === '/open-apis/im/v1/messages') {
        return { data: { items: [], has_more: false } };
      }
      return { data: {} };
    },
  });
  const read = createFeishuTools({ core }).find((t) => t.name === 'feishu_im_read');

  const res = await read.execute({ action: 'search', query: '发布窗口', concise: true });
  const env = parseEnvelope(res);
  assert.equal(env.items.length, 1);
  assert.equal(env.items[0].senderName, 'Alice');
  assert.equal(env.items[0].chatName, '发布群');

  const hist = await read.execute({ action: 'history', userId: 'ou_friend', identity: 'user' });
  assert.equal(parseEnvelope(hist).containerId, 'oc_p2p_1');
});

test('tools: feishu_im_media reads image attachment and downloads file safely without overwrite', async () => {
  const ws = await mkdtemp(join(tmpdir(), 'feishu-im-media-'));
  const core = createMockCore({
    imResource: async (p) => (p.params.type === 'image'
      ? Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
      : Buffer.from('hello-attachment')),
  });
  const harness = {
    async saveImage({ mediaType, data }) {
      return { attachmentId: 'att_1', mediaType, bytes: data.length, width: 10, height: 10 };
    },
  };
  const media = createFeishuTools({ core, harness }).find((t) => t.name === 'feishu_im_media');
  const ctx = { agent: { session: { header: { cwd: ws } } } };

  try {
    const imgRes = await media.execute({ action: 'read_image', messageId: 'om_1', fileKey: 'img_1' }, ctx);
    assert.equal(imgRes[1].type, 'image');
    assert.equal(imgRes[1].attachment.attachmentId, 'att_1');

    const dlRes = await media.execute({ action: 'download_file', messageId: 'om_1', fileKey: 'file_1', savePath: 'out.bin' }, ctx);
    assert.equal(parseEnvelope(dlRes).bytes, 16);
    assert.equal(await readFile(join(ws, 'out.bin'), 'utf8'), 'hello-attachment');

    // Second write to same file is blocked by noOverwrite
    const dupRes = await media.execute({ action: 'download_file', messageId: 'om_1', fileKey: 'file_1', savePath: 'out.bin' }, ctx);
    assert.equal(dupRes.isError, true);
    assert.equal(parseEnvelope(dupRes).error.subtype, 'file_exists');
  } finally {
    await rm(ws, { recursive: true, force: true });
  }
});

test('tools: feishu_doc uses docs_ai/v1 with wiki unwrap, #share auto-range, append mapping & bot auto-grant', async () => {
  const seen = [];
  const core = createMockCore({
    request: async (req) => {
      seen.push(req);
      if (req.path === '/open-apis/wiki/v2/spaces/get_node') {
        return { data: { node: { obj_token: 'doxcn_real', space_id: 'sp_1' } } };
      }
      if (req.path === '/open-apis/docs_ai/v1/documents/doxcn_real/fetch') {
        return { data: { document: { document_id: 'doxcn_real', content: '# Section' } } };
      }
      if (req.path === '/open-apis/docs_ai/v1/documents' && req.method === 'POST') {
        return { data: { document: { document_id: 'doxcn_new' } } };
      }
      return { data: { ok: true } };
    },
  });
  const doc = createFeishuTools({ core }).find((t) => t.name === 'feishu_doc');

  await doc.execute({ action: 'fetch', doc: 'https://x.feishu.cn/wiki/wik_1#share-blk_42' });
  const fetchReq = seen.find((r) => r.path.endsWith('/fetch'));
  assert.equal(fetchReq.data.read_option.read_mode, 'range');
  assert.equal(fetchReq.data.read_option.start_block_id, 'blk_42');

  await doc.execute({ action: 'update', doc: 'doxcn_real', command: 'append', content: 'Tail' });
  const updReq = seen.find((r) => r.method === 'PUT');
  assert.equal(updReq.data.command, 'block_insert_after');
  assert.equal(updReq.data.block_id, '-1');

  const created = await doc.execute({ action: 'create', title: '周报', content: '内容', identity: 'bot' });
  assert.equal(parseEnvelope(created).autoGranted, true);
  assert.ok(seen.some((r) => r.path === '/open-apis/drive/v1/permissions/doxcn_new/members'));
});

test('tools: feishu_drive_wiki and feishu_api enforce confirmation gate on destructive deletes', async () => {
  const core = createMockCore({
    request: async (req) => {
      if (req.path === '/open-apis/wiki/v2/spaces/my_library') return { data: { space_id: 'sp_my_lib' } };
      return { data: { items: [] } };
    },
  });
  const tools = createFeishuTools({ core });
  const drive = tools.find((t) => t.name === 'feishu_drive_wiki');
  const rawApi = tools.find((t) => t.name === 'feishu_api');

  const delBlocked = await drive.execute({ action: 'delete', target: 'file:box_1' });
  assert.equal(delBlocked.isError, true);
  assert.equal(parseEnvelope(delBlocked).error.subtype, 'confirmation_required');

  const myLib = await drive.execute({ action: 'list', target: 'my_library' });
  assert.equal(parseEnvelope(myLib).spaceId, 'sp_my_lib');

  const apiDelBlocked = await rawApi.execute({ method: 'DELETE', path: 'task/v2/tasks/t1' });
  assert.equal(apiDelBlocked.isError, true);
  assert.equal(parseEnvelope(apiDelBlocked).error.subtype, 'confirmation_required');

  const paged = await rawApi.execute({ method: 'GET', path: 'calendar/v4/calendars', pageAll: true });
  assert.equal(parseEnvelope(paged).items.length, 2);

  // Unknown param yields clean validation envelope instead of uncaught throw
  const badArg = await rawApi.execute({ path: 'im/v1/chats', nonexistent: 123 });
  assert.equal(badArg.isError, true);
  assert.equal(parseEnvelope(badArg).error.subtype, 'unknown_param');
});
