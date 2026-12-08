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
 * - `download_file`: Download a message attachment safely into the workspace sandbox
 *
 * Write actions (blocked in read-only sessions and guarded in avatar auto turns):
 * - `send`:          Send/reply message (default Card 2.0 interactive w/ post fallback for generated cards; custom card, text, image, file)
 * - `recall`:        Delete/recall a sent message
 * - `react`/`unreact`: Add or remove an emoji reaction on a message
 */
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, extname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { randomBytes, randomUUID } from 'node:crypto';
import { assertReadableFile, assertWritableFile } from '../core/sandbox.js';
import { FeishuError } from '../core/errors.js';
import {
  buildMarkdownCard,
  buildPostMarkdownContent,
  extractInteractiveCardText,
  extractMessageContent,
  normalizeMentions,
  readStreamToBuffer,
  sanitizeCardMarkdown,
  sniffImageMediaType,
  stripCardImagePlaceholders,
} from '../core/message-codec.js';
import {
  assertNotControlSession,
  assertWriteAllowed,
  defineFeishuTool,
  MAX_SEND_TEXT_LENGTH,
  renderToolResult,
  resolveActionIdentity,
  resolveErrorIdentity,
  resolveToolEnv,
} from './contract.js';

export { normalizeMentions, sanitizeCardMarkdown, sniffImageMediaType };

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_FILE_BYTES = 30 * 1024 * 1024;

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

function sanitizeCardTree(node) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) sanitizeCardTree(item);
    return;
  }
  if (node.tag === 'markdown' && typeof node.content === 'string') {
    node.content = sanitizeCardMarkdown(normalizeMentions(node.content));
  }
  if (node.body && typeof node.body === 'object') sanitizeCardTree(node.body);
  if (Array.isArray(node.elements)) sanitizeCardTree(node.elements);
  if (Array.isArray(node.columns)) sanitizeCardTree(node.columns);
}

function buildCardPayload(content, { title = '', color = 'blue' } = {}) {
  if (content && typeof content === 'object') {
    const clone = structuredClone(content);
    sanitizeCardTree(clone);
    return { cardObj: clone, contentJson: JSON.stringify(clone) };
  }
  const cardObj = buildMarkdownCard(String(content ?? ''), { title, color });
  return { cardObj, contentJson: JSON.stringify(cardObj) };
}

export function isAvatarAutoTurnSession(avatarSendTracker, session) {
  if (!avatarSendTracker || !session?.id) return false;
  if (typeof avatarSendTracker.isAvatarAutoTurn === 'function') {
    return Boolean(avatarSendTracker.isAvatarAutoTurn(session));
  }
  return Boolean(avatarSendTracker.isAvatarSession?.(session.id) && !avatarSendTracker.isManualTurn?.(session));
}

export function isDefinitePreDeliveryReject(err) {
  return err instanceof FeishuError
    && (
      err.type === 'validation'
      || err.type === 'auth'
      || err.type === 'permission'
      || err.type === 'confirmation'
      || err.subtype === 'business_error'
    );
}

export function renderAvatarBlockedResult(check, extra = {}, verb = '操作') {
  const reason = check?.reason || 'owner_takeover';
  const suspendReason = check?.suspendReason;
  let summary;
  if (reason === 'preflight_unavailable') {
    summary = `已中止${verb}：暂时无法核验当前分身会话是否被主人接管（限流或网络异常），为避免撞车已拒绝执行，请结束本轮。`;
  } else if (suspendReason === 'manual') {
    summary = `已中止${verb}：当前分身会话已被手动挂起并停止监听，请直接结束本轮。`;
  } else if (suspendReason === 'owner_initiated') {
    summary = `已中止${verb}：该私聊由主人主动发起且当前处于挂起状态，请直接结束本轮。`;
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

export async function resolveP2pChatIdByOpenId(core, openId, signal) {
  if (!openId) return '';
  try {
    const res = await core.client.request({
      method: 'POST',
      path: '/open-apis/im/v1/chat_p2p/batch_query',
      data: { chatter_ids: [openId] },
      identity: 'user',
      signal,
    });
    return res?.data?.p2p_chats?.[0]?.chat_id ?? '';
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
      for (const entry of res?.data?.items ?? []) {
        const counts = new Map();
        for (const r of entry.reactions ?? []) {
          const emoji = r?.reaction_type?.emoji_type;
          if (emoji) counts.set(emoji, (counts.get(emoji) ?? 0) + 1);
        }
        if (counts.size) {
          map.set(entry.message_id, [...counts.entries()].map(([emoji, count]) => ({ emoji, count })));
        }
      }
    } catch {}
  }
  return map;
}

async function consumeStreamToBuffer(stream, maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (maxBytes && total > maxBytes) {
      throw new FeishuError({
        type: 'validation',
        subtype: 'file_too_large',
        message: `资源大小超过限制 (${maxBytes} 字节)`,
      });
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

async function writeStreamAtomic(readable, destPath) {
  await mkdir(dirname(destPath), { recursive: true });
  const tmp = `${destPath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    if (Buffer.isBuffer(readable)) await writeFile(tmp, readable);
    else await pipeline(readable, createWriteStream(tmp));
    await rename(tmp, destPath);
    return (await stat(destPath)).size;
  } catch (err) {
    await unlink(tmp).catch(() => undefined);
    throw err;
  }
}

export function createImTool({ core, harness = null, avatarSendTracker = null, isControlAgent = null }) {
  return defineFeishuTool({
    name: 'feishu_im',
    description: '统一飞书消息与群聊工具：支持发消息/回复/撤回/表情（send/recall/react/unreact）、服务端搜消息（search）、拉群/话题/单聊历史（history）、精查单条（get）、搜群与群成员（chats/members）、看消息原图与下载附件（read_image/download_file）。默认以个人用户身份（user）调用；显式传 identity="bot" 且省略目标时，send 自动发往管理员私信。只读会话自动拦截写操作。',
    timeoutMs: 60_000,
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
      identity: resolveErrorIdentity(args?.identity, { requireUser: args?.action === 'search' }),
    }),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        identity: { type: 'string', enum: ['auto', 'bot', 'user'], default: 'auto', description: '调用身份：auto（默认 user 个人授权，未授权直接报错不静默降级）/ user / bot（向管理员发机器人通知或读取机器人私信消息资源时显式传入）。' },
        action: {
          type: 'string',
          enum: ['send', 'recall', 'react', 'unreact', 'search', 'history', 'get', 'chats', 'members', 'read_image', 'download_file'],
          description: 'IM 操作类型。',
        },
        // Target & message identifiers
        chatId: { type: 'string', description: '群聊或会话 chat_id（oc_...）。' },
        openId: { type: 'string', description: '目标用户 open_id（ou_...，发私聊时使用；identity="bot" 发信省略目标时默认发往管理员 open_id）。' },
        email: { type: 'string', description: '目标用户邮箱（发私聊时使用）。' },
        userId: { type: 'string', description: '用户 open_id（history 查单聊历史时自动反查 chat_id）。' },
        threadId: { type: 'string', description: '话题 thread_id（omt_...，按话题拉历史）。' },
        messageId: { type: 'string', description: '消息 message_id（get/recall/react/unreact/read_image/download_file 使用）。' },
        replyToMessageId: { type: 'string', description: '回复目标消息 message_id（send 时使用）。' },
        replyInThread: { type: 'boolean', description: 'send 时是否以话题形式回复。' },
        // Send options
        format: { type: 'string', enum: ['card', 'text', 'image', 'file'], default: 'card', description: 'send 格式，默认 card。仅传 Markdown content 时，由工具生成 Card 2.0，飞书拒绝后可降级为 post 富文本。传入自定义 card 时，飞书拒绝后直接返回错误。纯文本或附件用 text / image / file。' },
        content: { type: 'string', description: 'send 消息文本/Markdown 内容（format=card 时自动渲染为卡片 Markdown）。' },
        title: { type: 'string', description: '可选卡片标题（format=card 时使用）。' },
        card: { type: 'object', additionalProperties: true, description: '可选完整 Card 2.0 JSON 对象（format=card 时优先使用）。按官方组件定义填写字段。默认用普通宽度，仅当默认宽度会让应保持在一行的内容换行时，才设 config.width_mode="fill"。' },
        cardColor: { type: 'string', description: '快捷卡片头部配色（blue/green/orange/red/grey）。' },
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
        const text = String(args.content ?? '');
        const target = args.replyToMessageId ? null : resolveReceiveTarget(args, { core, identity });

        let msgType;
        let payloadContent;
        let cardObj = null;
        let uploadedImageKey = '';
        let uploadedFileKey = '';

        // Validate cheap parameters before invoking network preflight or uploading large media.
        if (format === 'image') {
          if (!args.filePath) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: '发送图片必须提供 filePath' });
        } else if (format === 'file') {
          if (!args.filePath) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: '发送文件必须提供 filePath' });
        } else if (format === 'text') {
          if (!text.trim()) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: '消息内容不能为空' });
          if (text.length > MAX_SEND_TEXT_LENGTH) {
            throw new FeishuError({ type: 'validation', subtype: 'text_too_long', message: `文本超过 ${MAX_SEND_TEXT_LENGTH} 字符上限` });
          }
          msgType = 'text';
          payloadContent = JSON.stringify({ text: normalizeMentions(text) });
        } else {
          const card = args.card;
          if (!card && !text.trim()) {
            throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: '发送消息必须提供 card 或 content' });
          }
          if (text.length > MAX_SEND_TEXT_LENGTH) {
            throw new FeishuError({ type: 'validation', subtype: 'text_too_long', message: `消息超过 ${MAX_SEND_TEXT_LENGTH} 字符上限` });
          }
          msgType = 'interactive';
          const built = buildCardPayload(card ?? normalizeMentions(text), {
            title: args.title, color: args.cardColor,
          });
          cardObj = built.cardObj;
          payloadContent = built.contentJson;
        }

        const session = context?.agent?.session;
        const isAvatarSession = Boolean(avatarSendTracker?.isAvatarSession?.(session?.id));
        const isAvatarAutoTurn = isAvatarAutoTurnSession(avatarSendTracker, session);
        const sourceChatId = isAvatarSession ? (avatarSendTracker.chatIdForSession?.(session.id) || '') : '';

        // Fast in-memory check before any target lookup or media upload when source chat is already suspended.
        if (isAvatarAutoTurn && typeof avatarSendTracker?.guardAvatarOutbound === 'function') {
          const fastCheck = await avatarSendTracker.guardAvatarOutbound(session, {
            targetChatId: args.chatId || '',
            preflight: false,
          });
          if (fastCheck && fastCheck.allowed === false) {
            return renderAvatarBlockedResult(fastCheck, { action: 'send' }, '发送');
          }
        }

        let targetChatId = '';
        if (args.chatId) {
          targetChatId = args.chatId;
        } else if (args.replyToMessageId) {
          targetChatId = sourceChatId;
        } else if (isAvatarSession && identity === 'user' && args.openId) {
          targetChatId = await resolveP2pChatIdByOpenId(core, args.openId, env.signal);
        }

        // Guard BEFORE uploading image/file (never waste up to 30MB uploads on a suspended chat).
        if ((format === 'image' || format === 'file') && isAvatarAutoTurn && typeof avatarSendTracker?.guardAvatarOutbound === 'function') {
          const preCheck = await avatarSendTracker.guardAvatarOutbound(session, { targetChatId, preflight: true });
          if (preCheck && preCheck.allowed === false) {
            return renderAvatarBlockedResult(preCheck, { action: 'send' }, '发送');
          }
        }

        // Upload media outside `beginSelfSend` so poller is not blinded during slow uploads.
        if (format === 'image') {
          const checked = await assertReadableFile(args.filePath, {
            workspaceDir: env.cwd || null,
            sandboxMode: env.sandboxMode,
            maxBytes: MAX_IMAGE_BYTES,
          });
          const uploaded = await core.client.call(
            (sdk, opt) => sdk.im.v1.image.create({ data: { image_type: 'message', image: createReadStream(checked.path) } }, opt),
            { identity, signal: env.signal },
          );
          uploadedImageKey = uploaded?.data?.image_key ?? uploaded?.image_key ?? '';
          if (!uploadedImageKey) throw new FeishuError({ type: 'api', subtype: 'upload_failed', message: '上传图片失败，未返回 image_key' });
          msgType = 'image';
          payloadContent = JSON.stringify({ image_key: uploadedImageKey });
        } else if (format === 'file') {
          const checked = await assertReadableFile(args.filePath, {
            workspaceDir: env.cwd || null,
            sandboxMode: env.sandboxMode,
            maxBytes: MAX_FILE_BYTES,
          });
          const uploadName = args.fileName || basename(checked.path);
          const fileType = FILE_TYPE_MAP[extname(uploadName).toLowerCase()] ?? 'stream';
          const uploaded = await core.client.call(
            (sdk, opt) => sdk.im.v1.file.create({
              data: { file_type: fileType, file_name: uploadName, file: createReadStream(checked.path) },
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
        const fallbackUuid = explicitKey ? baseUuid : `${baseUuid.slice(0, 45)}-post`;

        const buildAmbiguousPayload = (elapsedMs, activeMsgType) => {
          if (activeMsgType === 'image') {
            return { elapsedMs, msgType: 'image', imageKey: uploadedImageKey, text: '' };
          }
          if (activeMsgType === 'file') {
            return { elapsedMs, msgType: 'file', fileKey: uploadedFileKey, text: '' };
          }
          if (activeMsgType === 'text') {
            return { elapsedMs, msgType: 'text', text: normalizeMentions(text).trim() };
          }
          if (activeMsgType === 'interactive' && args.card) {
            const cardImageKeys = [];
            const rawCardText = extractInteractiveCardText(cardObj, '', 1200, {
              imageKeys: cardImageKeys,
              includeKeys: false,
            });
            const dedupImageKeys = [...new Set(cardImageKeys)];
            const cleanText = stripCardImagePlaceholders(rawCardText);
            return {
              elapsedMs,
              msgType: 'interactive',
              text: cleanText,
              ...(dedupImageKeys.length ? { imageKey: dedupImageKeys[0], imageKeys: dedupImageKeys } : {}),
            };
          }
          if (activeMsgType === 'post') {
            const cleanPost = stripCardImagePlaceholders(normalizeMentions(text));
            return {
              elapsedMs,
              msgType: 'post',
              text: cleanPost || stripCardImagePlaceholders(args.title),
            };
          }
          const cleanGenerated = stripCardImagePlaceholders(sanitizeCardMarkdown(normalizeMentions(text)));
          return {
            elapsedMs,
            msgType: activeMsgType,
            text: cleanGenerated || String(args.title ?? '').trim(),
          };
        };

        const trackSelfSend = isAvatarSession && identity === 'user';
        const selfSendChatId = trackSelfSend ? targetChatId : '';

        const performSend = async () => {
          const sendStartedAt = Date.now();
          const send = (type, content, reqUuid) => core.client.call(
            (sdk, opt) => {
              const message = { msg_type: type, content, uuid: reqUuid };
              return args.replyToMessageId
                ? sdk.im.v1.message.reply({
                  path: { message_id: args.replyToMessageId },
                  data: { ...message, ...(args.replyInThread ? { reply_in_thread: true } : {}) },
                }, opt)
                : sdk.im.v1.message.create({
                  params: { receive_id_type: target.receive_id_type },
                  data: { receive_id: target.receive_id, ...message },
                }, opt);
            },
            { identity, signal: env.signal },
          );

          let res;
          try {
            res = await send(msgType, payloadContent, baseUuid);
          } catch (err) {
            const canFallbackToPost = msgType === 'interactive'
              && !args.card
              && Boolean(text.trim())
              && err instanceof FeishuError
              && err.type === 'api'
              && err.subtype === 'business_error'
              && (err.code > 0 || err.status === 400);
            if (!canFallbackToPost) {
              // On ambiguous transport/timeout failures, Feishu may have delivered the message
              // without returning `message_id`; record a structured fingerprint so poller won't
              // misclassify it as manual Owner takeover.
              if (selfSendChatId && !isDefinitePreDeliveryReject(err)) {
                avatarSendTracker.recordAmbiguousSelfSend?.(
                  selfSendChatId,
                  buildAmbiguousPayload(Date.now() - sendStartedAt, msgType),
                );
              }
              throw err;
            }
            msgType = 'post';
            try {
              res = await send(msgType, buildPostMarkdownContent(text, args.title), fallbackUuid);
            } catch (postErr) {
              if (selfSendChatId && !isDefinitePreDeliveryReject(postErr)) {
                avatarSendTracker.recordAmbiguousSelfSend?.(
                  selfSendChatId,
                  buildAmbiguousPayload(Date.now() - sendStartedAt, 'post'),
                );
              }
              throw postErr;
            }
          }
          const data = res?.data ?? {};
          const sentChatId = data.chat_id || (target?.receive_id_type === 'chat_id' ? target.receive_id : selfSendChatId);
          if (trackSelfSend && data.message_id && sentChatId) {
            await avatarSendTracker.recordSelfMessage?.(sentChatId, data.message_id);
          }
          const summary = args.replyToMessageId
            ? `已回复消息 ${args.replyToMessageId}（message_id=${data.message_id ?? 'unknown'}）`
            : `已发送 ${msgType} 消息（message_id=${data.message_id ?? 'unknown'}）`;
          return renderToolResult(
            { ok: true, action: 'send', identity, msgType, messageId: data.message_id, chatId: data.chat_id ?? target?.receive_id, threadId: args.replyToMessageId ? data.thread_id : undefined },
            msgType === 'post' ? `飞书拒绝了卡片，已改用富文本（post）。${summary}` : summary,
          );
        };

        if (!isAvatarSession) return performSend();
        return executeWithAvatarOutboundGuard(
          avatarSendTracker,
          session,
          { targetChatId, trackSelfSend, selfSendChatId, preflight: isAvatarAutoTurn },
          { action: 'send' },
          '发送',
          performSend,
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
          signal: env.signal,
        });
        const rawItems = mgetRes?.data?.items ?? [];
        const reactionsMap = args.includeReactions
          ? await fetchReactionsBatch(core, rawItems.map((m) => m.message_id).filter(Boolean), { identity, signal: env.signal })
          : null;
        const items = rawItems.map((m) => projectMessage(m, reactionsMap));

        const chatIds = [...new Set(items.map((m) => m.chatId).filter(Boolean))];
        if (chatIds.length) {
          try {
            const chatRes = await core.client.request({
              method: 'POST',
              path: '/open-apis/im/v1/chats/batch_query',
              data: { chat_ids: chatIds },
              identity,
              signal: env.signal,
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

      if (args.action === 'history') {
        const identity = resolveActionIdentity(core, args.identity, { defaultIdentity: 'user' });
        let containerType = args.threadId ? 'thread' : 'chat';
        let containerId = args.threadId || args.chatId;

        if (!containerId && args.userId) {
          const p2pIdentity = resolveActionIdentity(core, args.identity, { requireUser: true });
          const p2pRes = await core.client.request({
            method: 'POST',
            path: '/open-apis/im/v1/chat_p2p/batch_query',
            data: { chatter_ids: [args.userId] },
            identity: p2pIdentity,
            signal: env.signal,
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
        const res = await core.client.request({
          method: 'GET',
          path: `/open-apis/im/v1/chats/${encodeURIComponent(args.chatId)}/members`,
          params: {
            member_id_type: 'open_id',
            page_size: limit,
            ...(args.pageToken ? { page_token: args.pageToken } : {}),
          },
          identity,
          signal: env.signal,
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
          action: 'members',
          identity,
          chatId: args.chatId,
          items,
          hasMore: Boolean(res?.data?.has_more),
          ...(res?.data?.page_token ? { pageToken: res.data.page_token } : {}),
        });
      }

      if (args.action === 'read_image' || args.action === 'download_file') {
        if (!args.messageId || !args.fileKey) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: `${args.action} 需要 messageId 与 fileKey` });
        }
        if (args.action === 'download_file' && env.sandboxMode !== 'read-only') {
          const dlCheck = await avatarSendTracker?.guardAvatarOutbound?.(context?.agent?.session, { preflight: false });
          if (dlCheck && dlCheck.allowed === false) {
            return renderAvatarBlockedResult(dlCheck, { action: 'download_file' }, '下载');
          }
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
          const buf = Buffer.isBuffer(streamOrBuf)
            ? streamOrBuf
            : await consumeStreamToBuffer(streamOrBuf, MAX_IMAGE_BYTES);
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

        if (!args.savePath) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'download_file 需要提供 savePath' });
        }
        const checked = await assertWritableFile(args.savePath, {
          workspaceDir: env.cwd || null,
          sandboxMode: env.sandboxMode,
          noOverwrite: true,
        });
        const bytes = await writeStreamAtomic(streamOrBuf, checked.path);
        return renderToolResult(
          { ok: true, action: 'download_file', identity, messageId: args.messageId, fileKey: args.fileKey, path: checked.path, bytes },
          `已下载附件到 ${checked.path}（${bytes} 字节）`,
        );
      }
    },
  });
}
