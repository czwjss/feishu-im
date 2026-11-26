/**
 * Layer 2 · `feishu_im_read` — unified IM search, history, single message, chats & people tool.
 *
 * Highlights (aligned with lark-cli/shortcuts/im):
 * - Real server-side message search: `POST /im/v1/messages/search` -> `mget` -> `chats/batch_query`.
 * - Uses `with_sender_name=true` + `card_msg_content_type=raw_card_content` (no contact scope needed for sender names).
 * - Resolves P2P `chatId` automatically when `userId` is passed (`POST /im/v1/chat_p2p/batch_query`).
 * - Batch-fetches reactions via `POST /im/v1/messages/reactions/batch_query` when requested.
 * - Queries chat members and contact search directly via Feishu APIs on demand.
 */
import { FeishuError } from '../core/errors.js';
import { defineFeishuTool, renderToolResult, resolveToolEnv } from './contract.js';

function toUnixSec(value) {
  if (value == null || value === '') return undefined;
  const str = String(value).trim();
  if (/^\d{10}$/.test(str)) return str;
  if (/^\d{13}$/.test(str)) return String(Math.floor(Number(str) / 1000));
  const ms = Date.parse(str);
  if (Number.isFinite(ms)) return String(Math.floor(ms / 1000));
  throw new FeishuError({ type: 'validation', subtype: 'invalid_time', message: `无法解析时间参数: ${value}` });
}

function summarizeMessageBody(msg) {
  const type = msg?.msg_type ?? 'unknown';
  const raw = msg?.body?.content ?? '';
  let parsed = null;
  try { parsed = raw ? JSON.parse(raw) : null; } catch {}

  if (type === 'text') return parsed?.text ?? raw;
  if (type === 'post') {
    const loc = parsed?.zh_cn ?? parsed?.en_us ?? parsed;
    const lines = [];
    if (loc?.title) lines.push(`# ${loc.title}`);
    for (const para of loc?.content ?? []) {
      if (!Array.isArray(para)) continue;
      lines.push(para.map((node) => {
        if (node.tag === 'text' || node.tag === 'md') return node.text ?? '';
        if (node.tag === 'a') return `[${node.text ?? node.href}](${node.href})`;
        if (node.tag === 'at') return `@${node.user_name ?? node.user_id ?? ''}`;
        if (node.tag === 'img') return `[图片:${node.image_key ?? ''}]`;
        return '';
      }).join(''));
    }
    return lines.join('\n').trim() || raw;
  }
  if (type === 'image') return `[图片 image_key=${parsed?.image_key ?? ''}]`;
  if (type === 'file') return `[文件 ${parsed?.file_name ?? ''} file_key=${parsed?.file_key ?? ''}]`;
  if (type === 'audio') return `[语音 file_key=${parsed?.file_key ?? ''}]`;
  if (type === 'media') return `[视频 ${parsed?.file_name ?? ''} file_key=${parsed?.file_key ?? ''}]`;
  if (type === 'merge_forward') return '[合并转发消息]';
  if (type === 'interactive') return parsed?.title ? `[卡片: ${parsed.title}] ${raw.slice(0, 400)}` : raw.slice(0, 600);
  return raw || `[${type}]`;
}

function projectMessage(item, reactionsMap = null) {
  const createMs = Number(item?.create_time);
  const time = Number.isFinite(createMs) && createMs > 0
    ? new Date(createMs < 1e12 ? createMs * 1000 : createMs).toISOString()
    : '';
  const senderId = item?.sender?.id ?? '';
  const senderName = item?.sender?.sender_name ?? item?.sender?.name ?? '';
  const messageId = item?.message_id ?? '';
  const reactions = reactionsMap?.get(messageId);
  return {
    messageId,
    chatId: item?.chat_id ?? '',
    time,
    senderId,
    senderName,
    msgType: item?.msg_type ?? '',
    text: summarizeMessageBody(item),
    ...(item?.thread_id ? { threadId: item.thread_id } : {}),
    ...(item?.parent_id ? { parentId: item.parent_id } : {}),
    ...(item?.root_id ? { rootId: item.root_id } : {}),
    ...(reactions?.length ? { reactions } : {}),
  };
}

function formatConciseMessages(items) {
  return items.map((m) => {
    const who = m.senderName || m.senderId || 'unknown';
    const ts = m.time ? m.time.slice(0, 19).replace('T', ' ') : '';
    const react = m.reactions?.length ? ` [${m.reactions.map((r) => `${r.emoji}×${r.count}`).join(' ')}]` : '';
    return `[${ts}] ${who} (${m.messageId}): ${m.text}${react}`;
  }).join('\n');
}

async function fetchReactionsBatch(core, messageIds, { identity, signal }) {
  const map = new Map();
  if (!messageIds.length) return map;
  for (let i = 0; i < messageIds.length; i += 20) {
    const slice = messageIds.slice(i, i + 20);
    try {
      const res = await core.client.request({
        method: 'POST',
        path: '/open-apis/im/v1/messages/reactions/batch_query',
        data: { message_ids: slice },
        identity,
        signal,
      });
      const list = res?.data?.items ?? [];
      for (const entry of list) {
        const counts = new Map();
        for (const r of entry.reactions ?? []) {
          const emoji = r?.reaction_type?.emoji_type;
          if (emoji) counts.set(emoji, (counts.get(emoji) ?? 0) + 1);
        }
        if (counts.size) {
          map.set(entry.message_id, [...counts.entries()].map(([emoji, count]) => ({ emoji, count })));
        }
      }
    } catch {
      // Non-fatal: skip reactions if scope is missing
    }
  }
  return map;
}

export function createImReadTool({ core, harness = null }) {
  return defineFeishuTool({
    name: 'feishu_im_read',
    description: '读取飞书消息与会话：支持服务端全文搜消息（search）、拉取会话/话题/单聊历史（history）、精查单条含合并转发（get）、搜群（chats）、搜人或查群成员（people）。',
    timeoutMs: 45_000,
    isConcurrencySafe: () => true,
    errorContext: (args) => ({
      brand: core.configStore.app?.brand,
      appId: core.configStore.app?.appId,
      identity: core.client.resolveIdentity(args?.identity),
    }),
    parameters: {
      type: 'object',
      properties: {
        identity: { type: 'string', enum: ['auto', 'bot', 'user'], description: '调用身份，默认 auto。' },
        action: { type: 'string', enum: ['search', 'history', 'get', 'chats', 'people'], description: '读取动作。' },
        query: { type: 'string', description: '搜索关键词（search/chats/people 时使用）。' },
        chatId: { type: 'string', description: '会话 chat_id（oc_...）。' },
        threadId: { type: 'string', description: '话题 thread_id（omt_...），传入时按话题拉历史。' },
        userId: { type: 'string', description: '用户 open_id（ou_...），history 时可自动反查单聊 chat_id。' },
        messageId: { type: 'string', description: '消息 message_id（action=get 时必填）。' },
        startTime: { type: 'string', description: '起始时间（ISO 8601 或秒级时间戳）。' },
        endTime: { type: 'string', description: '结束时间（ISO 8601 或秒级时间戳）。' },
        order: { type: 'string', enum: ['newest', 'oldest'], description: '排序方向，默认 newest。' },
        limit: { type: 'integer', description: '每页条数，1–50，默认 20。' },
        pageToken: { type: 'string', description: '分页游标。' },
        includeReactions: { type: 'boolean', description: '是否附带表情回复汇总，默认 false。' },
        onlyThreadRoots: { type: 'boolean', description: 'history 时是否仅返回话题根消息。' },
        concise: { type: 'boolean', description: '返回紧凑文本视图以节省上下文 Token。' },
      },
      required: ['action'],
    },
    async execute(args, context) {
      const identity = core.client.resolveIdentity(args.identity);
      const { signal } = await resolveToolEnv(context, harness);
      const limit = Math.min(50, Math.max(1, args.limit ?? 20));

      // 1. Server-side search -> mget -> chats/batch_query
      if (args.action === 'search') {
        if (!args.query?.trim()) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'search 需要提供 query 关键词' });
        }
        const searchRes = await core.client.request({
          method: 'POST',
          path: '/open-apis/im/v1/messages/search',
          params: {
            page_size: limit,
            ...(args.pageToken ? { page_token: args.pageToken } : {}),
          },
          data: {
            query: args.query.trim(),
            ...(args.chatId ? { chat_ids: [args.chatId] } : {}),
            ...(args.startTime ? { start_time: toUnixSec(args.startTime) } : {}),
            ...(args.endTime ? { end_time: toUnixSec(args.endTime) } : {}),
          },
          identity,
          signal,
        });
        const ids = searchRes?.data?.items ?? [];
        if (!ids.length) {
          return renderToolResult({ ok: true, action: 'search', identity, items: [], hasMore: false });
        }
        const mgetRes = await core.client.request({
          method: 'GET',
          path: '/open-apis/im/v1/messages/mget',
          params: {
            message_ids: ids.slice(0, 50),
            with_sender_name: true,
            card_msg_content_type: 'raw_card_content',
          },
          identity,
          signal,
        });
        const rawItems = mgetRes?.data?.items ?? [];
        const reactionsMap = args.includeReactions
          ? await fetchReactionsBatch(core, rawItems.map((m) => m.message_id).filter(Boolean), { identity, signal })
          : null;
        const items = rawItems.map((m) => projectMessage(m, reactionsMap));

        // Enrich chat names in a single batch call (best effort)
        const chatIds = [...new Set(items.map((m) => m.chatId).filter(Boolean))];
        if (chatIds.length) {
          try {
            const chatRes = await core.client.request({
              method: 'POST',
              path: '/open-apis/im/v1/chats/batch_query',
              data: { chat_ids: chatIds },
              identity,
              signal,
            });
            const nameById = new Map((chatRes?.data?.items ?? []).map((c) => [c.chat_id, c.name ?? '']));
            for (const item of items) {
              const name = nameById.get(item.chatId);
              if (name) item.chatName = name;
            }
          } catch {}
        }

        const out = {
          ok: true,
          action: 'search',
          identity,
          items,
          hasMore: Boolean(searchRes?.data?.has_more),
          ...(searchRes?.data?.page_token ? { pageToken: searchRes.data.page_token } : {}),
        };
        return renderToolResult(out, args.concise ? formatConciseMessages(items) : `命中 ${items.length} 条消息`);
      }

      // 2. History (chat / thread / P2P by userId)
      if (args.action === 'history') {
        let containerType = args.threadId ? 'thread' : 'chat';
        let containerId = args.threadId || args.chatId;

        if (!containerId && args.userId) {
          const p2pRes = await core.client.request({
            method: 'POST',
            path: '/open-apis/im/v1/chat_p2p/batch_query',
            data: { chatter_ids: [args.userId] },
            identity: args.identity ?? 'user',
            signal,
          });
          containerId = p2pRes?.data?.p2p_chats?.[0]?.chat_id ?? '';
          if (!containerId) {
            throw new FeishuError({ type: 'api', subtype: 'p2p_not_found', message: `未找到与用户 ${args.userId} 的单聊会话` });
          }
          containerType = 'chat';
        }
        if (!containerId) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'history 需要 chatId、threadId 或 userId' });
        }

        const res = await core.client.request({
          method: 'GET',
          path: '/open-apis/im/v1/messages',
          params: {
            container_id_type: containerType,
            container_id: containerId,
            page_size: limit,
            sort_type: args.order === 'oldest' ? 'ByCreateTimeAsc' : 'ByCreateTimeDesc',
            with_sender_name: true,
            card_msg_content_type: 'raw_card_content',
            ...(args.onlyThreadRoots ? { only_thread_root_messages: true } : {}),
            ...(args.startTime ? { start_time: toUnixSec(args.startTime) } : {}),
            ...(args.endTime ? { end_time: toUnixSec(args.endTime) } : {}),
            ...(args.pageToken ? { page_token: args.pageToken } : {}),
          },
          identity,
          signal,
        });

        const rawItems = res?.data?.items ?? [];
        const reactionsMap = args.includeReactions
          ? await fetchReactionsBatch(core, rawItems.map((m) => m.message_id).filter(Boolean), { identity, signal })
          : null;
        const items = rawItems.map((m) => projectMessage(m, reactionsMap));
        const out = {
          ok: true,
          action: 'history',
          identity,
          containerType,
          containerId,
          items,
          hasMore: Boolean(res?.data?.has_more),
          ...(res?.data?.page_token ? { pageToken: res.data.page_token } : {}),
        };
        return renderToolResult(out, args.concise ? formatConciseMessages(items) : `返回 ${items.length} 条历史消息`);
      }

      // 3. Get single message (expands merge_forward sub-messages automatically)
      if (args.action === 'get') {
        if (!args.messageId) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'get 需要提供 messageId' });
        }
        const res = await core.client.request({
          method: 'GET',
          path: `/open-apis/im/v1/messages/${encodeURIComponent(args.messageId)}`,
          params: { with_sender_name: true, card_msg_content_type: 'raw_card_content' },
          identity,
          signal,
        });
        const items = (res?.data?.items ?? []).map((m) => projectMessage(m));
        return renderToolResult({ ok: true, action: 'get', identity, items });
      }

      // 4. Chats (im/v2/chats/search or im/v1/chats)
      if (args.action === 'chats') {
        if (args.query?.trim()) {
          const res = await core.client.request({
            method: 'POST',
            path: '/open-apis/im/v2/chats/search',
            params: {
              page_size: limit,
              ...(args.pageToken ? { page_token: args.pageToken } : {}),
            },
            data: { query: args.query.trim() },
            identity,
            signal,
          });
          const items = (res?.data?.items ?? []).map((c) => ({
            chatId: c.chat_id,
            name: c.name ?? '',
            description: c.description ?? '',
            ownerId: c.owner_id ?? '',
          }));
          return renderToolResult({
            ok: true,
            action: 'chats',
            identity,
            items,
            hasMore: Boolean(res?.data?.has_more),
            ...(res?.data?.page_token ? { pageToken: res.data.page_token } : {}),
          });
        }
        const res = await core.client.request({
          method: 'GET',
          path: '/open-apis/im/v1/chats',
          params: {
            page_size: limit,
            ...(args.pageToken ? { page_token: args.pageToken } : {}),
          },
          identity,
          signal,
        });
        const items = (res?.data?.items ?? []).map((c) => ({
          chatId: c.chat_id,
          name: c.name ?? '',
          description: c.description ?? '',
          chatMode: c.chat_mode ?? '',
        }));
        return renderToolResult({
          ok: true,
          action: 'chats',
          identity,
          items,
          hasMore: Boolean(res?.data?.has_more),
          ...(res?.data?.page_token ? { pageToken: res.data.page_token } : {}),
        });
      }

      // 5. People (chat members or contact/v3/users/search — no 20-page local cache)
      if (args.action === 'people') {
        if (args.chatId) {
          const res = await core.client.request({
            method: 'GET',
            path: `/open-apis/im/v1/chats/${encodeURIComponent(args.chatId)}/members`,
            params: {
              member_id_type: 'open_id',
              page_size: limit,
              ...(args.pageToken ? { page_token: args.pageToken } : {}),
            },
            identity,
            signal,
          });
          let items = (res?.data?.items ?? []).map((m) => ({
            openId: m.member_id,
            name: m.name ?? '',
          }));
          if (args.query?.trim()) {
            const q = args.query.trim().toLowerCase();
            items = items.filter((m) => m.name.toLowerCase().includes(q) || m.openId.toLowerCase().includes(q));
          }
          return renderToolResult({
            ok: true,
            action: 'people',
            identity,
            chatId: args.chatId,
            items,
            hasMore: Boolean(res?.data?.has_more),
            ...(res?.data?.page_token ? { pageToken: res.data.page_token } : {}),
          });
        }
        if (!args.query?.trim()) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'people 需要提供 chatId 或 query' });
        }
        const res = await core.client.request({
          method: 'POST',
          path: '/open-apis/contact/v3/users/search',
          params: {
            page_size: limit,
            ...(args.pageToken ? { page_token: args.pageToken } : {}),
          },
          data: { query: args.query.trim() },
          identity: args.identity ?? 'user',
          signal,
        });
        const items = (res?.data?.items ?? res?.data?.users ?? []).map((u) => ({
          openId: u.open_id ?? u.user_id ?? '',
          name: u.name ?? '',
          departmentIds: u.department_ids ?? [],
        }));
        return renderToolResult({ ok: true, action: 'people', identity, items });
      }
    },
  });
}
