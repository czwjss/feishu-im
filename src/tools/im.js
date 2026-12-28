/**
 * Layer 2 · `feishu_im` — Unified Feishu IM tool (send, read, search, chats, members, media).
 *
 * Read actions (allowed in read-only sessions):
 * - `chats`:         Search visible group chats (im/v2/chats/search with meta_data unwrap) or list chats
 * - `members`:       List/filter members of a specific group chat
 * - `search`:        Real server-side search -> mget -> chats/batch_query (user-only)
 * - `history`:       Pull chat / thread / P2P (auto chat_p2p/batch_query) history
 * - `get`:           Inspect single message (expands merge_forward)
 * - `read_image`:    Fetch original image from a message as a multimodal image block
 *
 * Local write action (blocked in read-only sandbox and suspended avatar auto turns):
 * - `download_file`: Download a message attachment safely into the workspace sandbox
 *
 * Write actions (blocked in read-only sessions and guarded in avatar auto turns):
 * - `send`:          Send/reply message (strict Card JSON 2.0 via declarative semantic fields; local `image` / `file`)
 * - `recall`:        Delete/recall a sent message
 * - `react`/`unreact`: Add or remove an emoji reaction on a message
 */
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { assertReadableFile, assertWritableFile } from '../core/sandbox.js';
import { FeishuError } from '../core/errors.js';
import {
  assertCardDensity,
  extractLocalMarkdownImages,
  finalizeStructuredCard,
  MAX_EMBEDDED_IMAGES,
  prepareStructuredCard,
  replaceLocalMarkdownImages,
} from '../core/card-builder.js';
import { applyCardSkin, CARD_SKIN_IDS, isValidCardSkinId, NO_SKIN_ID, resolveEffectiveCardSkinId } from '../core/card-skins.js';
import {
  extractMessageContent,
  normalizeMentions,
  readStreamToBuffer,
  sanitizeCardMarkdown,
  sniffImageMediaType,
} from '../core/message-codec.js';
import {
  assertNotControlSession,
  assertWriteAllowed,
  coreIdentityCacheKey,
  DEFAULT_FEISHU_TOOL_OUTPUT,
  defineFeishuTool,
  MAX_SEND_TEXT_LENGTH,
  renderToolResult,
  resolveActionIdentity,
  resolveErrorIdentity,
  resolveToolEnv,
  writeStreamOrDataAtomic,
} from './contract.js';

export { normalizeMentions, sanitizeCardMarkdown, sniffImageMediaType };

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_FILE_BYTES = 30 * 1024 * 1024;
const MAX_P2P_CHAT_CACHE = 200;
const MAX_MEMBER_SEARCH_PAGES = 5;
const p2pChatCacheByCore = new WeakMap();

const IM_TOOL_OUTPUT = Object.freeze({
  schema: DEFAULT_FEISHU_TOOL_OUTPUT.schema,
  render(args, value) {
    if (args?.concise === true && value && typeof value === 'object' && Array.isArray(value.items)) {
      const { summary, items, ...meta } = value;
      const parts = [];
      if (typeof summary === 'string' && summary) parts.push(summary);
      parts.push(JSON.stringify({ ...meta, count: items.length }));
      return [{ type: 'text', text: parts.join('\n') }];
    }
    return DEFAULT_FEISHU_TOOL_OUTPUT.render(args, value);
  },
});

const FILE_TYPE_MAP = Object.freeze({
  '.opus': 'opus',
  '.mp4': 'mp4',
  '.pdf': 'pdf',
  '.doc': 'doc',
  '.docx': 'doc',
  '.xls': 'xls',
  '.xlsx': 'xls',
  '.ppt': 'ppt',
  '.pptx': 'ppt',
});

const READ_ACTIONS = new Set(['chats', 'members', 'search', 'history', 'get', 'read_image']);

function extractCardInput(args) {
  const text = typeof args.content === 'string' ? args.content : '';
  if (text.length > MAX_SEND_TEXT_LENGTH) {
    throw new FeishuError({ type: 'validation', subtype: 'text_too_long', message: `消息超过 ${MAX_SEND_TEXT_LENGTH} 字符上限` });
  }
  return {
    content: text,
    title: args.title,
    subtitle: args.subtitle,
    tone: args.tone,
    tags: args.tags,
    fields: args.fields,
    table: args.table,
    details: args.details,
    footer: args.footer,
    widthMode: args.widthMode,
  };
}

async function assertSupportedImageMagic(filePath) {
  const fh = await open(filePath, 'r');
  try {
    const headerBuf = Buffer.alloc(16);
    const { bytesRead } = await fh.read(headerBuf, 0, 16, 0);
    if (!sniffImageMediaType(headerBuf.subarray(0, bytesRead))) {
      throw new FeishuError({
        type: 'validation',
        subtype: 'unsupported_image_type',
        message: `内嵌图片格式不受支持或文件内容损坏（仅支持 PNG / JPEG / GIF / WebP）: ${basename(filePath)}`,
      });
    }
  } finally {
    await fh.close();
  }
}

async function prepareEmbeddedCardImages(content, env) {
  const refs = extractLocalMarkdownImages(content);
  const targets = [];
  const realPaths = [];
  const seen = new Set();
  for (const ref of refs) {
    const checked = await assertReadableFile(ref.filePath, {
      workspaceDir: env.cwd || null,
      sandboxMode: env.sandboxMode,
      maxBytes: MAX_IMAGE_BYTES,
    });
    targets.push({ rawTarget: ref.rawTarget, realPath: checked.path });
    if (seen.has(checked.path)) continue;
    seen.add(checked.path);
    if (seen.size > MAX_EMBEDDED_IMAGES) {
      throw new FeishuError({
        type: 'validation',
        subtype: 'too_many_images',
        message: `单张卡片最多内嵌 ${MAX_EMBEDDED_IMAGES} 张本地图片；更多图片请分条发送或整理到云文档。`,
      });
    }
    await assertSupportedImageMagic(checked.path);
    realPaths.push(checked.path);
  }
  return { targets, realPaths };
}

async function uploadMessageImage(core, filePath, { identity, signal, errorSuffix = '' }) {
  const uploaded = await core.client.call(
    (sdk, opt) => sdk.im.v1.image.create({ data: { image_type: 'message', image: createReadStream(filePath) } }, opt),
    { identity, signal },
  );
  const key = String(uploaded?.data?.image_key ?? uploaded?.image_key ?? '').trim();
  if (!key) {
    throw new FeishuError({ type: 'api', subtype: 'upload_failed', message: `上传图片失败，未返回 image_key${errorSuffix}` });
  }
  return key;
}

export function isAvatarAutoTurnSession(avatarSendTracker, session) {
  if (!avatarSendTracker || !session?.id) return false;
  if (typeof avatarSendTracker.isAvatarAutoTurn === 'function') {
    return Boolean(avatarSendTracker.isAvatarAutoTurn(session));
  }
  return Boolean(avatarSendTracker.isAvatarSession?.(session.id) && !avatarSendTracker.isManualTurn?.(session));
}

export function renderAvatarBlockedResult(check, extra = {}, verb = '操作') {
  const reason = check?.reason || 'owner_takeover';
  const suspendReason = check?.suspendReason;
  let summary;
  if (reason === 'preflight_unavailable') {
    summary = `已中止${verb}：暂时无法核验当前分身会话是否被主人接管（限流或网络异常），为避免撞车已拒绝执行，请结束本轮。`;
  } else if (suspendReason === 'manual') {
    summary = `已中止${verb}：当前分身会话已被手动挂起并停止监听，请直接结束本轮。`;
  } else {
    summary = `已中止${verb}：检测到主人已亲自接管，该会话分身已自动挂起停止监听，请直接结束本轮。`;
  }
  return renderToolResult(
    {
      ok: false,
      blocked: true,
      ...extra,
      reason,
      ...(check?.chatId ? { chatId: check.chatId } : {}),
      ...(check?.suspendedAt ? { suspendedAt: check.suspendedAt } : {}),
      ...(suspendReason ? { suspendReason } : {}),
      ...(check?.retryAfterMs != null ? { retryAfterMs: check.retryAfterMs } : {}),
    },
    summary,
  );
}

export async function executeWithAvatarOutboundGuard(avatarSendTracker, session, opts, meta, verb, fn) {
  if (typeof avatarSendTracker?.runWithAvatarOutboundGuard !== 'function') {
    return fn();
  }
  let executed = false;
  let outcome;
  const guardRes = await avatarSendTracker.runWithAvatarOutboundGuard(session, opts, async () => {
    executed = true;
    outcome = await fn();
    return outcome;
  });
  if (!executed || guardRes?.blocked === true) {
    return renderAvatarBlockedResult(guardRes?.check ?? guardRes, meta, verb);
  }
  return outcome;
}

function getP2pChatCache(core) {
  if (!core || typeof core !== 'object') return null;
  let cache = p2pChatCacheByCore.get(core);
  if (!cache) {
    cache = new Map();
    p2pChatCacheByCore.set(core, cache);
  }
  return cache;
}

function readCachedP2pChatId(core, openId) {
  const cache = getP2pChatCache(core);
  if (!cache || !openId) return '';
  const key = `${coreIdentityCacheKey(core)}:${openId}`;
  const hit = cache.get(key);
  if (!hit) return '';
  cache.delete(key);
  cache.set(key, hit);
  return hit;
}

function writeCachedP2pChatId(core, openId, chatId) {
  const cache = getP2pChatCache(core);
  if (!cache || !openId || !chatId) return;
  const key = `${coreIdentityCacheKey(core)}:${openId}`;
  cache.delete(key);
  cache.set(key, chatId);
  if (cache.size > MAX_P2P_CHAT_CACHE) {
    cache.delete(cache.keys().next().value);
  }
}

export async function resolveP2pChatIdByOpenId(core, openId, signal) {
  if (!openId) return '';
  const cached = readCachedP2pChatId(core, openId);
  if (cached) return cached;
  try {
    const res = await core.client.request({
      method: 'POST',
      path: '/open-apis/im/v1/chat_p2p/batch_query',
      data: { chatter_ids: [openId] },
      identity: 'user',
      signal,
    });
    const chatId = res?.data?.p2p_chats?.[0]?.chat_id ?? '';
    writeCachedP2pChatId(core, openId, chatId);
    return chatId;
  } catch {
    return '';
  }
}

function resolveDefaultBotAdminOpenId(core) {
  if (typeof core?.resolveAdminOpenId === 'function') {
    return String(core.resolveAdminOpenId() ?? '').trim();
  }
  if (typeof core?.configStore?.resolveAdminOpenId === 'function') {
    return String(core.configStore.resolveAdminOpenId(core.userAuth) ?? '').trim();
  }
  const auth = core?.userAuth?.status?.();
  if (auth?.authorized && auth?.user?.openId) return String(auth.user.openId).trim();
  return String(core?.configStore?.app?.adminOpenId ?? '').trim();
}

function resolveReceiveTarget(args, { core, identity } = {}) {
  if (args.chatId) return { receive_id_type: 'chat_id', receive_id: args.chatId };
  if (args.openId) return { receive_id_type: 'open_id', receive_id: args.openId };
  if (args.email) return { receive_id_type: 'email', receive_id: args.email };
  if (identity === 'bot') {
    const adminOpenId = resolveDefaultBotAdminOpenId(core);
    if (adminOpenId) return { receive_id_type: 'open_id', receive_id: adminOpenId };
    throw new FeishuError({
      type: 'validation',
      subtype: 'missing_target',
      message: '以机器人身份发送消息且未指定目标时，需要已配置的管理员 open_id（请先完成个人授权、在遥控通道设置管理员 open_id，或显式传入 chatId / openId / email）。',
    });
  }
  throw new FeishuError({
    type: 'validation',
    subtype: 'missing_target',
    message: '发送消息必须提供 chatId、openId、email 或 replyToMessageId 之一',
  });
}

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
  return extractMessageContent(msg, { includeKeys: true }).text;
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
  const slices = [];
  for (let i = 0; i < messageIds.length; i += 20) {
    slices.push(messageIds.slice(i, i + 20));
  }
  const results = await Promise.all(slices.map(async (slice) => {
    try {
      const res = await core.client.request({
        method: 'POST',
        path: '/open-apis/im/v1/messages/reactions/batch_query',
        data: { message_ids: slice },
        identity,
        signal,
      });
      return res?.data?.items ?? [];
    } catch (err) {
      if (signal?.aborted) throw err;
      return [];
    }
  }));
  for (const entries of results) {
    for (const entry of entries) {
      const counts = new Map();
      for (const r of entry.reactions ?? []) {
        const emoji = r?.reaction_type?.emoji_type;
        if (emoji) counts.set(emoji, (counts.get(emoji) ?? 0) + 1);
      }
      if (counts.size) {
        map.set(entry.message_id, [...counts.entries()].map(([emoji, count]) => ({ emoji, count })));
      }
    }
  }
  return map;
}

async function fetchChatNamesMap(core, chatIds, { identity, signal }) {
  if (!chatIds.length) return new Map();
  try {
    const chatRes = await core.client.request({
      method: 'POST',
      path: '/open-apis/im/v1/chats/batch_query',
      data: { chat_ids: chatIds },
      identity,
      signal,
    });
    return new Map((chatRes?.data?.items ?? []).map((c) => [c.chat_id, c.name ?? '']));
  } catch (err) {
    if (signal?.aborted) throw err;
    return new Map();
  }
}

export function createImTool({ core, harness = null, avatarSendTracker = null, adminNotifier = null, isControlAgent = null }) {
  return defineFeishuTool({
    name: 'feishu_im',
    description: '统一飞书消息与群聊工具：支持发消息/回复/转交管理员/撤回/表情（send/handover/recall/react/unreact）、服务端搜消息（search）、拉群/话题/单聊历史（history）、精查单条（get）、搜群与群成员（chats/members）、看消息原图与下载附件（read_image/download_file）。默认以个人用户身份（user）调用；显式传 identity="bot" 且省略目标时，send 自动发往管理员私信；handover 通过机器人向管理员私信发送带「按建议回复 / 切入会话 / 挂起接管」按钮的转交卡。只读会话自动拦截写操作。',
    timeoutMs: 60_000,
    output: IM_TOOL_OUTPUT,
    isConcurrencySafe: (args) => READ_ACTIONS.has(args?.action),
    beforeExecute: (_args, context) => assertNotControlSession(context, {
      isControlAgent,
      avatarSendTracker,
      toolName: 'feishu_im',
    }),
    presentCall: (args) => {
      const action = args?.action ?? '';
      const kind = action === 'search' || action === 'chats'
        ? 'search'
        : (READ_ACTIONS.has(action) ? 'read' : (action === 'download_file' ? 'edit' : 'other'));
      const detail = args?.query || args?.chatId || args?.openId || args?.messageId || args?.replyToMessageId || '';
      return { card: 'generic', kind, title: `飞书消息（${action}${detail ? `：${detail}` : ''}）` };
    },
    errorContext: (args) => ({
      brand: core.configStore.app?.brand,
      appId: core.configStore.app?.appId,
      identity: args?.action === 'handover'
        ? 'bot'
        : resolveErrorIdentity(args?.identity, { requireUser: args?.action === 'search' }),
    }),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        identity: { type: 'string', enum: ['auto', 'bot', 'user'], default: 'auto', description: '调用身份：auto（默认 user 个人授权，未授权直接报错不静默降级）/ user / bot（向管理员发机器人通知或读取机器人私信消息资源时显式传入）。' },
        action: {
          type: 'string',
          enum: ['send', 'handover', 'recall', 'react', 'unreact', 'search', 'history', 'get', 'chats', 'members', 'read_image', 'download_file'],
          description: 'IM 操作类型。',
        },
        // Target & message identifiers
        chatId: { type: 'string', description: '群聊或会话 chat_id（oc_...）。' },
        openId: { type: 'string', description: '目标用户 open_id（ou_...，发私聊时使用；identity="bot" 发信省略目标时默认发往管理员 open_id）。' },
        email: { type: 'string', description: '目标用户邮箱（发私聊时使用）。' },
        userId: { type: 'string', description: '用户 open_id（history 查单聊历史时自动反查 chat_id）。' },
        threadId: { type: 'string', description: '话题 thread_id（omt_...，按话题拉历史）。' },
        messageId: { type: 'string', description: '消息 message_id（get/recall/react/unreact/read_image/download_file 使用）。' },
        replyToMessageId: { type: 'string', description: '回复目标消息 message_id（send 时使用；分身自动回合禁止使用，须直接传 chatId 发送）。' },
        replyInThread: { type: 'boolean', description: 'send 时是否以话题形式回复（分身自动回合禁止使用）。' },
        // Send options (all text replies strictly use Card JSON 2.0)
        format: { type: 'string', enum: ['card', 'image', 'file'], default: 'card', description: 'send 格式，默认 card。所有文字消息一律发送 Card 2.0（不支持纯文本 text，不静默降级 post）。本地图片/文件传 image / file。' },
        content: { type: 'string', description: '卡片主正文 / 结论 Markdown（短答复只传此项即可，无需加 title）。树形两级章节规范：顶层 title 为深黑主标题，主屏一级章节用 `## 章节名`（渲染为大字加粗彩色标题，章节间自动插入分隔线；多章节时 fields 自动作为总览区置于章节之前），二级章节细节放 `details` 折叠面板并可用 `section` 挂到所属一级章节下方。硬上限（按可见显示宽度，1 汉字=2、1 ASCII=1，不含 Markdown 语法与链接 URL）：主屏 content ≤220 汉字等价（宽度 ≤440）、单段纯文本（不含围栏代码块与列表项）≤90 汉字等价（宽度 ≤180）、禁止超过 30 字符的裸 URL（须改用 [说明](url)）。支持 `![说明](img_...)` 或本地 PNG/JPEG/GIF/WebP 路径自动上传内嵌，单卡最多 5 张。' },
        title: { type: 'string', description: '可选卡片短标题（结论卡、进度同步、对比卡、转交卡使用；简短答复建议留空）。' },
        subtitle: { type: 'string', description: '可选卡片副标题（简短摘要，需配合 title 使用）。' },
        tone: { type: 'string', enum: ['neutral', 'info', 'success', 'warning', 'danger'], description: '可选顶栏语义配色（neutral 灰 / info 蓝[默认] / success 绿 / warning 橙 / danger 红，需配合 title）。' },
        tags: { type: 'array', items: { type: 'string' }, description: '可选顶栏短状态标签（最多 3 个，需配合 title）。' },
        fields: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: { label: { type: 'string' }, value: { type: 'string' } },
            required: ['label', 'value'],
          },
          description: '可选关键信息项（最多 12 项），自动按 2 列等权灰底分栏排版。',
        },
        table: {
          type: 'object',
          additionalProperties: false,
          properties: {
            columns: { type: 'array', items: { type: 'string' }, description: '列名数组（1–6 列，建议 ≤4 列）。' },
            rows: { type: 'array', items: { type: 'array', items: { type: 'string' } }, description: '二维行数据（1–30 行），按 columns 顺序填写单元格文本/Markdown；单格硬上限 ≤30 汉字等价（宽度 ≤60），单行不折行。' },
            pageSize: { type: 'integer', description: '单页显示行数（1–20）。' },
          },
          required: ['columns', 'rows'],
          description: '可选结构化表格（置于根层级，灰底单行表头、单行不折行，超宽时保留列自然宽度由飞书横向滚动；单格硬上限 ≤30 汉字等价 / 宽度 ≤60，超长说明请移入 details）。',
        },
        details: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              title: { type: 'string' },
              content: { type: 'string' },
              section: { type: 'string', description: '可选归属的一级章节名（匹配 content 中的 `## 章节名` 时，直接挂在该一级章节下方；省略则统一置于卡片底部）。' },
              expanded: { type: 'boolean', default: false },
            },
            required: ['title', 'content'],
          },
          description: '可选二级章节折叠面板数组（最多 6 个，默认 expanded=false 收起），不计入主屏 220 字硬上限；传 `section` 可直接嵌套到对应 `## 一级章节` 下方，省略则置于底部并自动加分隔线，用于收纳原理说明、排查步骤、完整日志与长链接。',
        },
        footer: { type: 'string', description: '可选底部灰字单行备注或链接（Markdown；硬上限：禁止换行、≤50 汉字等价 / 宽度 ≤100、禁止超过 30 字符的裸 URL，须用 [说明](url)）。' },
        suggestedReply: { type: 'string', description: '可选建议回复正文（handover 时使用；管理员可在飞书私信转交卡中一键以你的身份发出）。' },
        widthMode: { type: 'string', enum: ['default', 'compact'], description: '可选卡片宽度（default 最大 600px / compact 紧凑 400px；已全局禁用全宽 fill。不传时简短有皮消息默认 compact，含表格/内嵌图/代码块/长正文/折叠面板/≥4 字段或未启用皮肤自动切 default）。' },
        skin: { type: 'string', enum: [...CARD_SKIN_IDS], description: '可选卡片视觉皮肤覆盖（仅 format=card 生效；省略时跟随当前通道/分身会话配置，传 none 可临时关闭皮肤发素卡；compact 与 default 各使用独立 35px 高单张动态顶图，标题统一留在正文区）。' },
        filePath: { type: 'string', description: '本地图片/文件路径（send 且 format=image/file 时必填）。' },
        fileName: { type: 'string', description: '上传文件展示名称。' },
        idempotencyKey: { type: 'string', description: '可选幂等 uuid（50 字符以内）。' },
        emoji: { type: 'string', description: '表情类型（react 时使用，如 THUMBSUP/DONE/Typing）。' },
        reactionId: { type: 'string', description: '表情反应 ID（unreact 时必填）。' },
        // Read/search options
        query: { type: 'string', description: '搜索关键词（search/chats/members 时使用）。' },
        startTime: { type: 'string', description: '起始时间（ISO 8601 或秒级时间戳）。' },
        endTime: { type: 'string', description: '结束时间（ISO 8601 或秒级时间戳）。' },
        order: { type: 'string', enum: ['newest', 'oldest'], default: 'newest', description: 'history 排序方向，默认 newest。' },
        limit: { type: 'integer', default: 20, description: '每页条数，1–50，默认 20。' },
        pageToken: { type: 'string', description: '分页游标。' },
        includeReactions: { type: 'boolean', default: false, description: '是否附带表情汇总，默认 false。' },
        onlyThreadRoots: { type: 'boolean', description: 'history 时是否仅返回话题根消息。' },
        concise: { type: 'boolean', description: '返回紧凑文本视图以节省上下文 Token。' },
        // Media download options
        fileKey: { type: 'string', description: '资源 key（img_... 或 file_...；read_image/download_file 时必填）。' },
        savePath: { type: 'string', description: '本地保存路径（download_file 时必填，禁止覆盖已有文件）。' },
      },
      required: ['action'],
    },
    async execute(args, context) {
      const env = await resolveToolEnv(context, harness);
      const limit = Math.min(50, Math.max(1, args.limit ?? 20));

      // ==================== WRITE ACTIONS ====================
      if (args.action === 'send') {
        assertWriteAllowed(env, 'feishu_im.send');
        const identity = resolveActionIdentity(core, args.identity, { defaultIdentity: 'user' });
        const format = args.format ?? 'card';
        const replyToMessageId = typeof args.replyToMessageId === 'string' ? args.replyToMessageId.trim() : '';

        const session = context?.agent?.session;
        const isAvatarSession = Boolean(avatarSendTracker?.isAvatarSession?.(session?.id));
        const isAvatarAutoTurn = isAvatarAutoTurnSession(avatarSendTracker, session);
        const sourceChatId = isAvatarSession ? (avatarSendTracker.chatIdForSession?.(session.id) || '') : '';
        const trackSelfSend = Boolean(avatarSendTracker) && identity === 'user';

        // Fast in-memory check before any validation retry, target lookup, or media upload when source chat is already suspended.
        if (isAvatarAutoTurn && typeof avatarSendTracker?.guardAvatarOutbound === 'function') {
          const fastCheck = await avatarSendTracker.guardAvatarOutbound(session, {
            targetChatId: args.chatId || '',
            preflight: false,
          });
          if (fastCheck && fastCheck.allowed === false) {
            return renderAvatarBlockedResult(fastCheck, { action: 'send' }, '发送');
          }
        }

        // Forbid quoted replies and thread creation/replies during automated Avatar turns.
        if (isAvatarAutoTurn && (replyToMessageId || args.replyInThread === true)) {
          const targetHint = sourceChatId ? `chatId="${sourceChatId}"` : 'chatId';
          throw new FeishuError({
            type: 'validation',
            subtype: 'avatar_reply_not_allowed',
            message: '分身自动回合禁止使用引用回复（replyToMessageId）或创建/回复话题（replyInThread），请直接向目标会话发送消息。',
            hint: `请移除 replyToMessageId 与 replyInThread，改用 feishu_im(action="send", identity="user", ${targetHint}, content="...") 直接发送到当前会话；需指明回应对象时可在正文中写明或使用 <at user_id="ou_...">姓名</at>。`,
          });
        }

        const target = replyToMessageId ? null : resolveReceiveTarget(args, { core, identity });

        let msgType;
        let payloadContent;
        let cardInput = null;
        let preparedCard = null;
        let baseCard = null;
        let uploadedImageKey = '';
        let uploadedFileKey = '';

        // Validate cheap parameters before invoking network preflight or uploading large media.
        if (format === 'image') {
          if (!args.filePath) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: '发送图片必须提供 filePath' });
        } else if (format === 'file') {
          if (!args.filePath) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: '发送文件必须提供 filePath' });
        } else if (format === 'card') {
          if (args.skin !== undefined && !isValidCardSkinId(args.skin)) {
            throw new FeishuError({
              type: 'validation',
              subtype: 'invalid_param',
              message: `无效的 skin: "${args.skin}"（仅支持 ${CARD_SKIN_IDS.join(' / ')}）`,
            });
          }
          msgType = 'interactive';
          cardInput = extractCardInput(args);
          preparedCard = prepareStructuredCard(cardInput);
          baseCard = finalizeStructuredCard(preparedCard);
          payloadContent = baseCard.contentJson;
        } else {
          throw new FeishuError({
            type: 'validation',
            subtype: 'invalid_enum',
            message: `不支持的发送格式 "${format}"；文字消息请使用默认 Card 2.0（format="card"），媒体请使用 image / file。`,
          });
        }

        // Global unified hard density guardrail (rejects BEFORE local image reads, uploads, skins, or network preflight).
        if (format === 'card') {
          assertCardDensity({ ...cardInput, _parsedContent: preparedCard.parsedContent });
        }

        // Validate local readable file(s) before target lookup / network preflight to fail fast with zero HTTP calls.
        let checkedMedia = null;
        let embeddedImages = { targets: [], realPaths: [] };
        if (format === 'image' || format === 'file') {
          checkedMedia = await assertReadableFile(args.filePath, {
            workspaceDir: env.cwd || null,
            sandboxMode: env.sandboxMode,
            maxBytes: format === 'image' ? MAX_IMAGE_BYTES : MAX_FILE_BYTES,
          });
        } else if (format === 'card' && cardInput.content) {
          embeddedImages = await prepareEmbeddedCardImages(cardInput.content, env);
        }

        let targetChatId = '';
        if (args.chatId) {
          targetChatId = args.chatId;
        } else if (replyToMessageId) {
          targetChatId = sourceChatId;
        } else if (trackSelfSend && args.openId && (isAvatarSession || avatarSendTracker.isEnabled !== false)) {
          targetChatId = await resolveP2pChatIdByOpenId(core, args.openId, env.signal);
        }

        // Quoted replies render Feishu's fixed white reply header above the card body; skip implicit skin unless explicitly requested.
        const skipDefaultSkinForQuote = Boolean(replyToMessageId && !args.replyInThread && !(typeof args.skin === 'string' && args.skin.trim()));
        const requestedSkinId = format === 'card' && !skipDefaultSkinForQuote
          ? resolveEffectiveCardSkinId({
            explicitSkin: args.skin,
            isAvatar: isAvatarSession,
            chatId: targetChatId || sourceChatId,
            avatarConfig: avatarSendTracker?.avatarConfig ?? null,
            cardsConfig: core.configStore?.cards ?? null,
          })
          : NO_SKIN_ID;
        const needsSkinResolve = requestedSkinId !== NO_SKIN_ID && typeof core.skins?.resolveSkin === 'function';

        // Guard BEFORE uploading media, embedded card images, or skin banners (never waste uploads on a suspended chat).
        if ((checkedMedia || embeddedImages.realPaths.length > 0 || needsSkinResolve) && isAvatarAutoTurn && typeof avatarSendTracker?.guardAvatarOutbound === 'function') {
          const preCheck = await avatarSendTracker.guardAvatarOutbound(session, { targetChatId, preflight: true });
          if (preCheck && preCheck.allowed === false) {
            return renderAvatarBlockedResult(preCheck, { action: 'send' }, '发送');
          }
        }

        // Upload deduplicated embedded card images outside `beginSelfSend` using `bot` (`im:resource`).
        if (embeddedImages.realPaths.length > 0) {
          const pairs = await Promise.all(embeddedImages.realPaths.map(async (realPath) => [
            realPath,
            await uploadMessageImage(core, realPath, { identity: 'bot', signal: env.signal, errorSuffix: `: ${basename(realPath)}` }),
          ]));
          const pathToKey = new Map(pairs);
          const targetToKey = new Map(embeddedImages.targets.map(({ rawTarget, realPath }) => [rawTarget, pathToKey.get(realPath)]));
          cardInput = { ...cardInput, content: replaceLocalMarkdownImages(cardInput.content, targetToKey) };
          preparedCard = prepareStructuredCard(cardInput);
          baseCard = finalizeStructuredCard(preparedCard);
          payloadContent = baseCard.contentJson;
        }

        // Resolve optional card skin banner outside `beginSelfSend`; falls back cleanly to plain card on error/abort/overflow.
        let appliedSkinId = NO_SKIN_ID;
        if (needsSkinResolve) {
          const styled = await applyCardSkin(core.skins, requestedSkinId, cardInput, baseCard, preparedCard);
          payloadContent = styled.contentJson;
          appliedSkinId = styled.skinId;
        }

        // Upload media outside `beginSelfSend` so poller is not blinded during slow uploads.
        if (format === 'image') {
          uploadedImageKey = await uploadMessageImage(core, checkedMedia.path, { identity, signal: env.signal });
          msgType = 'image';
          payloadContent = JSON.stringify({ image_key: uploadedImageKey });
        } else if (format === 'file') {
          const uploadName = args.fileName || basename(checkedMedia.path);
          const fileType = FILE_TYPE_MAP[extname(uploadName).toLowerCase()] ?? 'stream';
          const uploaded = await core.client.call(
            (sdk, opt) => sdk.im.v1.file.create({
              data: { file_type: fileType, file_name: uploadName, file: createReadStream(checkedMedia.path) },
            }, opt),
            { identity, signal: env.signal },
          );
          uploadedFileKey = uploaded?.data?.file_key ?? uploaded?.file_key ?? '';
          if (!uploadedFileKey) throw new FeishuError({ type: 'api', subtype: 'upload_failed', message: '上传文件失败，未返回 file_key' });
          msgType = 'file';
          payloadContent = JSON.stringify({ file_key: uploadedFileKey });
        }

        const explicitKey = typeof args.idempotencyKey === 'string' ? args.idempotencyKey.trim() : '';
        const baseUuid = explicitKey ? explicitKey.slice(0, 50) : randomUUID();

        const selfSendChatId = trackSelfSend ? targetChatId : '';

        const performSend = async () => {
          const send = (type, content, reqUuid) => core.client.call(
            (sdk, opt) => {
              const message = { msg_type: type, content, uuid: reqUuid };
              return replyToMessageId
                ? sdk.im.v1.message.reply({
                  path: { message_id: replyToMessageId },
                  data: { ...message, ...(args.replyInThread ? { reply_in_thread: true } : {}) },
                }, opt)
                : sdk.im.v1.message.create({
                  params: { receive_id_type: target.receive_id_type },
                  data: { receive_id: target.receive_id, ...message },
                }, opt);
            },
            { identity, signal: env.signal },
          );

          const res = await send(msgType, payloadContent, baseUuid);
          const data = res?.data ?? {};
          const sentChatId = data.chat_id || (target?.receive_id_type === 'chat_id' ? target.receive_id : selfSendChatId);
          if (trackSelfSend && data.message_id && sentChatId) {
            await avatarSendTracker.recordSelfMessage?.(sentChatId, data.message_id);
          }
          const summary = replyToMessageId
            ? `已回复消息 ${replyToMessageId}（message_id=${data.message_id ?? 'unknown'}）`
            : `已发送 ${msgType} 消息（message_id=${data.message_id ?? 'unknown'}）`;
          return renderToolResult(
            {
              ok: true,
              action: 'send',
              identity,
              msgType,
              ...(format === 'card' && appliedSkinId !== NO_SKIN_ID ? { skin: appliedSkinId } : {}),
              messageId: data.message_id,
              chatId: data.chat_id ?? target?.receive_id,
              threadId: replyToMessageId ? data.thread_id : undefined,
            },
            summary,
          );
        };

        if (!isAvatarSession && !trackSelfSend) return performSend();
        return executeWithAvatarOutboundGuard(
          avatarSendTracker,
          session,
          { targetChatId, trackSelfSend, selfSendChatId, preflight: isAvatarAutoTurn },
          { action: 'send' },
          '发送',
          performSend,
        );
      }

      if (args.action === 'handover') {
        assertWriteAllowed(env, 'feishu_im.handover');
        const content = typeof args.content === 'string' ? args.content.trim() : '';
        if (!content) {
          throw new FeishuError({
            type: 'validation',
            subtype: 'missing_param',
            message: 'handover 需要提供 content 说明对方诉求与待确认事项',
          });
        }
        const session = context?.agent?.session;
        const isAvatarSession = Boolean(avatarSendTracker?.isAvatarSession?.(session?.id));
        const isAvatarAutoTurn = isAvatarAutoTurnSession(avatarSendTracker, session);
        const sourceChatId = isAvatarSession ? (avatarSendTracker.chatIdForSession?.(session.id) || '') : '';
        const originChatId = (typeof args.chatId === 'string' ? args.chatId.trim() : '') || sourceChatId;
        if (!originChatId) {
          throw new FeishuError({
            type: 'validation',
            subtype: 'missing_param',
            message: 'handover 需要提供 chatId（分身会话内可省略，默认取当前对话）',
          });
        }
        const suggestedReply = typeof args.suggestedReply === 'string' ? args.suggestedReply.trim() : '';
        const performHandover = async () => {
          if (typeof adminNotifier?.sendHandoverCard !== 'function') {
            throw new FeishuError({
              type: 'runtime',
              subtype: 'admin_notifier_offline',
              message: '当前未挂载机器人管理员通知通道，无法发送交互式转交卡片。',
              retryable: false,
            });
          }
          const sent = await adminNotifier.sendHandoverCard({
            chatId: originChatId,
            sessionId: session?.id || '',
            title: typeof args.title === 'string' ? args.title.trim() : '',
            content,
            fields: Array.isArray(args.fields) ? args.fields : [],
            suggestedReply,
          });
          if (!sent) {
            throw new FeishuError({
              type: 'runtime',
              subtype: 'admin_notifier_offline',
              message: '机器人遥控通道未在线或未配置管理员，无法发送转交卡片。',
              retryable: true,
            });
          }
          return renderToolResult(
            {
              ok: true,
              action: 'handover',
              identity: 'bot',
              chatId: originChatId,
              messageId: sent.messageId ?? null,
              handoverId: sent.handoverId ?? null,
              hasSuggestedReply: Boolean(suggestedReply),
            },
            `已向管理员私信发送交互式转交卡片（chatId=${originChatId}，message_id=${sent.messageId ?? 'unknown'}）`,
          );
        };
        if (!isAvatarSession) return performHandover();
        return executeWithAvatarOutboundGuard(
          avatarSendTracker,
          session,
          { targetChatId: '', trackSelfSend: false, preflight: isAvatarAutoTurn },
          { action: 'handover' },
          '转交',
          performHandover,
        );
      }

      if (args.action === 'recall') {
        assertWriteAllowed(env, 'feishu_im.recall');
        if (!args.messageId) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'recall 需要提供 messageId' });
        const identity = resolveActionIdentity(core, args.identity, { defaultIdentity: 'user' });
        const session = context?.agent?.session;
        const performRecall = async () => {
          await core.client.call(
            (sdk, opt) => sdk.im.v1.message.delete({ path: { message_id: args.messageId } }, opt),
            { identity, signal: env.signal },
          );
          return renderToolResult({ ok: true, action: 'recall', messageId: args.messageId, identity });
        };
        if (!isAvatarAutoTurnSession(avatarSendTracker, session)) return performRecall();
        return executeWithAvatarOutboundGuard(
          avatarSendTracker,
          session,
          { targetChatId: args.chatId || '', trackSelfSend: false, preflight: true },
          { action: 'recall' },
          '撤回',
          performRecall,
        );
      }

      if (args.action === 'react') {
        assertWriteAllowed(env, 'feishu_im.react');
        if (!args.messageId || !args.emoji) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'react 需要 messageId 与 emoji' });
        }
        const identity = resolveActionIdentity(core, args.identity, { defaultIdentity: 'user' });
        const session = context?.agent?.session;
        const performReact = async () => {
          const res = await core.client.call(
            (sdk, opt) => sdk.im.v1.messageReaction.create({
              path: { message_id: args.messageId },
              data: { reaction_type: { emoji_type: args.emoji } },
            }, opt),
            { identity, signal: env.signal },
          );
          return renderToolResult({ ok: true, action: 'react', identity, reactionId: res?.data?.reaction_id ?? null });
        };
        if (!isAvatarAutoTurnSession(avatarSendTracker, session)) return performReact();
        return executeWithAvatarOutboundGuard(
          avatarSendTracker,
          session,
          { targetChatId: args.chatId || '', trackSelfSend: false, preflight: true },
          { action: 'react' },
          '添加表情',
          performReact,
        );
      }

      if (args.action === 'unreact') {
        assertWriteAllowed(env, 'feishu_im.unreact');
        if (!args.messageId || !args.reactionId) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'unreact 需要 messageId 与 reactionId' });
        }
        const identity = resolveActionIdentity(core, args.identity, { defaultIdentity: 'user' });
        const session = context?.agent?.session;
        const performUnreact = async () => {
          await core.client.call(
            (sdk, opt) => sdk.im.v1.messageReaction.delete({
              path: { message_id: args.messageId, reaction_id: args.reactionId },
            }, opt),
            { identity, signal: env.signal },
          );
          return renderToolResult({ ok: true, action: 'unreact', identity, removed: true });
        };
        if (!isAvatarAutoTurnSession(avatarSendTracker, session)) return performUnreact();
        return executeWithAvatarOutboundGuard(
          avatarSendTracker,
          session,
          { targetChatId: args.chatId || '', trackSelfSend: false, preflight: true },
          { action: 'unreact' },
          '取消表情',
          performUnreact,
        );
      }

      // ==================== READ ACTIONS ====================
      if (args.action === 'search') {
        if (!args.query?.trim()) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'search 需要提供 query 关键词' });
        }
        const identity = resolveActionIdentity(core, args.identity, { requireUser: true });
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
          signal: env.signal,
        });
        const ids = searchRes?.data?.items ?? [];
        if (!ids.length) {
          return renderToolResult({ ok: true, action: 'search', identity, items: [], hasMore: false }, '命中 0 条消息');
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
          signal: env.signal,
        });
        const rawItems = mgetRes?.data?.items ?? [];
        const chatIds = [...new Set(rawItems.map((m) => m?.chat_id).filter(Boolean))];
        const [reactionsMap, nameById] = await Promise.all([
          args.includeReactions
            ? fetchReactionsBatch(core, rawItems.map((m) => m.message_id).filter(Boolean), { identity, signal: env.signal })
            : null,
          fetchChatNamesMap(core, chatIds, { identity, signal: env.signal }),
        ]);
        const items = rawItems.map((m) => {
          const projected = projectMessage(m, reactionsMap);
          const name = nameById.get(projected.chatId);
          if (name) projected.chatName = name;
          return projected;
        });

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

      if (args.action === 'history') {
        const identity = resolveActionIdentity(core, args.identity, { defaultIdentity: 'user' });
        let containerType = args.threadId ? 'thread' : 'chat';
        let containerId = args.threadId || args.chatId;

        if (!containerId && args.userId) {
          const p2pIdentity = resolveActionIdentity(core, args.identity, { requireUser: true });
          containerId = readCachedP2pChatId(core, args.userId);
          if (!containerId) {
            const p2pRes = await core.client.request({
              method: 'POST',
              path: '/open-apis/im/v1/chat_p2p/batch_query',
              data: { chatter_ids: [args.userId] },
              identity: p2pIdentity,
              signal: env.signal,
            });
            containerId = p2pRes?.data?.p2p_chats?.[0]?.chat_id ?? '';
            writeCachedP2pChatId(core, args.userId, containerId);
          }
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
          signal: env.signal,
        });
        const rawItems = res?.data?.items ?? [];
        const reactionsMap = args.includeReactions
          ? await fetchReactionsBatch(core, rawItems.map((m) => m.message_id).filter(Boolean), { identity, signal: env.signal })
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

      if (args.action === 'get') {
        if (!args.messageId) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'get 需要提供 messageId' });
        const identity = resolveActionIdentity(core, args.identity, { defaultIdentity: 'user' });
        const res = await core.client.request({
          method: 'GET',
          path: `/open-apis/im/v1/messages/${encodeURIComponent(args.messageId)}`,
          params: { with_sender_name: true, card_msg_content_type: 'raw_card_content' },
          identity,
          signal: env.signal,
        });
        const items = (res?.data?.items ?? []).map((m) => projectMessage(m));
        return renderToolResult({ ok: true, action: 'get', identity, items });
      }

      if (args.action === 'chats') {
        const identity = resolveActionIdentity(core, args.identity, { defaultIdentity: 'user' });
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
            signal: env.signal,
          });
          // Official im/v2/chats/search wraps each record inside `item.meta_data`
          const items = (res?.data?.items ?? []).map((entry) => {
            const c = entry?.meta_data ?? entry ?? {};
            return {
              chatId: c.chat_id ?? '',
              name: c.name ?? '',
              description: c.description ?? '',
              ownerId: c.owner_id ?? '',
              ...(c.chat_mode ? { chatMode: c.chat_mode } : {}),
            };
          });
          const nextToken = res?.data?.page_token || res?.data?.next_page_token;
          return renderToolResult({
            ok: true,
            action: 'chats',
            identity,
            items,
            hasMore: Boolean(res?.data?.has_more),
            ...(nextToken ? { pageToken: nextToken } : {}),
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
          signal: env.signal,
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

      if (args.action === 'members') {
        if (!args.chatId) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'members 需要提供 chatId' });
        const identity = resolveActionIdentity(core, args.identity, { defaultIdentity: 'user' });
        const query = args.query?.trim().toLowerCase() ?? '';
        const maxPages = query ? MAX_MEMBER_SEARCH_PAGES : 1;
        const pageSize = query ? 50 : limit;
        const matched = [];
        let cursor = args.pageToken || '';
        let hasMore = false;

        for (let page = 0; page < maxPages; page += 1) {
          const res = await core.client.request({
            method: 'GET',
            path: `/open-apis/im/v1/chats/${encodeURIComponent(args.chatId)}/members`,
            params: {
              member_id_type: 'open_id',
              page_size: pageSize,
              ...(cursor ? { page_token: cursor } : {}),
            },
            identity,
            signal: env.signal,
          });
          const batch = (res?.data?.items ?? []).map((m) => ({
            openId: m.member_id,
            name: m.name ?? '',
          }));
          if (query) {
            for (const m of batch) {
              if (m.name.toLowerCase().includes(query) || m.openId.toLowerCase().includes(query)) {
                matched.push(m);
              }
            }
          } else {
            matched.push(...batch);
          }
          hasMore = Boolean(res?.data?.has_more);
          cursor = res?.data?.page_token ?? '';
          if (!hasMore || !cursor || matched.length >= limit) break;
        }
        const overflow = matched.length > limit;
        return renderToolResult({
          ok: true,
          action: 'members',
          identity,
          chatId: args.chatId,
          items: overflow ? matched.slice(0, limit) : matched,
          hasMore: overflow || hasMore,
          ...(cursor ? { pageToken: cursor } : {}),
        });
      }

      if (args.action === 'read_image' || args.action === 'download_file') {
        if (!args.messageId || !args.fileKey) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: `${args.action} 需要 messageId 与 fileKey` });
        }
        let checkedDest = null;
        if (args.action === 'download_file') {
          const dlCheck = await avatarSendTracker?.guardAvatarOutbound?.(context?.agent?.session, { preflight: false });
          if (dlCheck && dlCheck.allowed === false) {
            return renderAvatarBlockedResult(dlCheck, { action: 'download_file' }, '下载');
          }
          if (!args.savePath) {
            throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'download_file 需要提供 savePath' });
          }
          checkedDest = await assertWritableFile(args.savePath, {
            workspaceDir: env.cwd || null,
            sandboxMode: env.sandboxMode,
            noOverwrite: true,
          });
        }
        const identity = resolveActionIdentity(core, args.identity, { defaultIdentity: 'user' });
        const type = args.action === 'read_image' ? 'image' : 'file';
        const resp = await core.client.call(
          (sdk, opt) => sdk.im.v1.messageResource.get(
            { path: { message_id: args.messageId, file_key: args.fileKey }, params: { type } },
            opt,
          ),
          { identity, signal: env.signal },
        );
        const streamOrBuf = typeof resp?.getReadableStream === 'function'
          ? resp.getReadableStream()
          : (Buffer.isBuffer(resp) ? resp : resp?.data);
        if (!streamOrBuf) {
          throw new FeishuError({ type: 'api', subtype: 'empty_resource', message: '飞书未返回有效的媒体流' });
        }

        if (args.action === 'read_image') {
          let buf;
          try {
            buf = await readStreamToBuffer(streamOrBuf, MAX_IMAGE_BYTES);
          } catch (err) {
            if (err?.message?.includes('上限')) {
              throw new FeishuError({
                type: 'validation',
                subtype: 'file_too_large',
                message: `资源大小超过限制 (${MAX_IMAGE_BYTES} 字节)`,
                cause: err,
              });
            }
            throw err;
          }
          if (!buf) {
            throw new FeishuError({ type: 'api', subtype: 'empty_resource', message: '飞书未返回有效的媒体流' });
          }
          const mediaType = sniffImageMediaType(buf);
          if (!mediaType) {
            throw new FeishuError({ type: 'validation', subtype: 'unsupported_image', message: '不支持的图片二进制格式' });
          }
          if (typeof harness?.saveImage === 'function') {
            const attachment = await harness.saveImage(
              { data: buf, mediaType, name: `feishu-${args.messageId}-${args.fileKey}` },
              context,
            );
            return renderToolResult(
              {
                ok: true,
                action: 'read_image',
                identity,
                messageId: args.messageId,
                fileKey: args.fileKey,
                mediaType,
                bytes: buf.length,
                image: attachment,
              },
              `已读取飞书消息 ${args.messageId} 的原图（${mediaType}, ${buf.length} 字节）。`,
            );
          }
          return renderToolResult({
            ok: true,
            action: 'read_image',
            identity,
            messageId: args.messageId,
            fileKey: args.fileKey,
            mediaType,
            bytes: buf.length,
          });
        }

        const bytes = await writeStreamOrDataAtomic(streamOrBuf, checkedDest.path);
        return renderToolResult(
          { ok: true, action: 'download_file', identity, messageId: args.messageId, fileKey: args.fileKey, path: checkedDest.path, bytes },
          `已下载附件到 ${checkedDest.path}（${bytes} 字节）`,
        );
      }
    },
  });
}
