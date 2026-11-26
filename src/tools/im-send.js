/**
 * Layer 2 · `feishu_im_send` — unified IM send / reply / media / recall / reaction tool.
 *
 * Highlights (aligned with lark-cli):
 * - Default `format: "markdown"` sends native Feishu `post` (`tag: "md"`), rendering
 *   as a natural chat bubble without the 30KB Card limit — ideal for daily & `user` messages.
 * - Normalizes AI mention hallucinations (`<at id="ou_x">` / `<at open_id="ou_x">` -> `<at user_id="ou_x">`).
 * - Sanitizes local image paths inside Card 2.0 markdown to prevent Feishu 200570/230099 crashes.
 * - Supports `replyInThread`, `idempotencyKey` (`uuid`), and sandboxed local file/image uploads.
 */
import { createReadStream } from 'node:fs';
import { basename, extname } from 'node:path';
import { assertReadableFile } from '../core/sandbox.js';
import { FeishuError } from '../core/errors.js';
import { defineFeishuTool, MAX_SEND_TEXT_LENGTH, renderToolResult, resolveToolEnv } from './contract.js';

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

/**
 * Normalize `<at id="ou_x">`, `<at open_id="ou_x">` into Feishu `text`/`post` form `<at user_id="ou_x">`.
 */
export function normalizeMentions(text) {
  if (typeof text !== 'string') return '';
  return text.replace(
    /<at\s+(?:id|open_id|user_id)=["']?([^"'\s/>]+)["']?\s*>/gi,
    '<at user_id="$1">',
  );
}

/**
 * Strip non-`img_` Markdown image links inside Interactive Cards so Feishu
 * never rejects the card with error 200570 / 230099.
 */
export function sanitizeCardMarkdown(md) {
  if (typeof md !== 'string') return '';
  return md.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (full, alt, target) => {
    const cleanTarget = String(target).trim();
    if (/^img_[A-Za-z0-9_-]+$/.test(cleanTarget)) return full;
    return alt ? `[图片: ${alt}]` : '[图片]';
  });
}

function buildPostMarkdownContent(markdown, title = '') {
  const normalized = normalizeMentions(markdown);
  return JSON.stringify({
    zh_cn: {
      ...(title ? { title } : {}),
      content: [[{ tag: 'md', text: normalized }]],
    },
  });
}

function buildCardContent(content, { title = '', color = 'blue' } = {}) {
  if (content && typeof content === 'object') {
    const clone = structuredClone(content);
    if (Array.isArray(clone?.body?.elements)) {
      for (const el of clone.body.elements) {
        if (el?.tag === 'markdown' && typeof el.content === 'string') {
          el.content = sanitizeCardMarkdown(el.content);
        }
      }
    }
    return JSON.stringify(clone);
  }
  const md = sanitizeCardMarkdown(String(content ?? ''));
  return JSON.stringify({
    schema: '2.0',
    config: { update_multi: true, wide_screen_mode: true },
    ...(title ? { header: { template: color, title: { tag: 'plain_text', content: title } } } : {}),
    body: {
      elements: [{ tag: 'markdown', content: md }],
    },
  });
}

function resolveReceiveTarget(args) {
  if (args.chatId) return { receive_id_type: 'chat_id', receive_id: args.chatId };
  if (args.openId) return { receive_id_type: 'open_id', receive_id: args.openId };
  if (args.email) return { receive_id_type: 'email', receive_id: args.email };
  throw new FeishuError({
    type: 'validation',
    subtype: 'missing_target',
    message: '发送消息必须提供 chatId、openId、email 或 replyToMessageId 之一',
  });
}

export function createImSendTool({ core, harness = null }) {
  return defineFeishuTool({
    name: 'feishu_im_send',
    description: '向飞书发送或回复消息（默认原生 Markdown 自然气泡 post md；也支持 text/card/image/file）、撤回消息或添加/移除表情回复。统一支持 bot 与 user 身份。',
    timeoutMs: 60_000,
    isConcurrencySafe: () => false,
    errorContext: (args) => ({
      brand: core.configStore.app?.brand,
      appId: core.configStore.app?.appId,
      identity: core.client.resolveIdentity(args?.identity),
    }),
    parameters: {
      type: 'object',
      properties: {
        identity: { type: 'string', enum: ['auto', 'bot', 'user'], description: '调用身份：auto（默认）/ bot / user。' },
        action: { type: 'string', enum: ['send', 'recall', 'react', 'unreact'], description: '操作类型，默认 send。' },
        chatId: { type: 'string', description: '目标会话 chat_id（oc_...）。' },
        openId: { type: 'string', description: '目标用户 open_id（ou_...）。' },
        email: { type: 'string', description: '目标用户邮箱。' },
        replyToMessageId: { type: 'string', description: '要回复的目标消息 message_id（om_...）。' },
        replyInThread: { type: 'boolean', description: '是否以话题（Thread）形式回复。' },
        format: { type: 'string', enum: ['markdown', 'text', 'card', 'image', 'file'], description: '发送格式，默认 markdown（自然气泡 post md）。' },
        content: { type: 'string', description: '消息正文（或 Card 2.0 JSON 字符串）。' },
        card: { type: 'object', description: '可选：直接传入 Card 2.0 JSON 对象（format=card 时生效）。' },
        title: { type: 'string', description: '可选标题（post 或 card header）。' },
        color: { type: 'string', description: '可选卡片顶栏颜色（blue/green/orange/red/grey 等）。' },
        filePath: { type: 'string', description: '本地图片或文件路径（format=image/file 时必填，受工作区沙箱校验）。' },
        messageId: { type: 'string', description: '目标消息 ID（action=recall/react/unreact 时必填）。' },
        emojiType: { type: 'string', description: '飞书表情类型，如 THUMBSUP / Typing / DONE（action=react 时必填）。' },
        reactionId: { type: 'string', description: '要移除的表情 ID（action=unreact 时必填）。' },
        idempotencyKey: { type: 'string', description: '可选幂等键（最长 50 字符，映射飞书 uuid 防重复发送）。' },
      },
    },
    async execute(args, context) {
      const action = args.action ?? 'send';
      const identity = core.client.resolveIdentity(args.identity);
      const env = await resolveToolEnv(context, harness);

      // 1. Recall
      if (action === 'recall') {
        if (!args.messageId) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'recall 需要提供 messageId' });
        }
        await core.client.call(
          (sdk, opt) => sdk.im.v1.message.delete({ path: { message_id: args.messageId } }, opt),
          { identity, signal: env.signal },
        );
        return renderToolResult({ ok: true, action: 'recall', identity, messageId: args.messageId }, `已撤回消息 ${args.messageId}`);
      }

      // 2. React / Unreact
      if (action === 'react') {
        if (!args.messageId || !args.emojiType) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'react 需要 messageId 与 emojiType' });
        }
        const res = await core.client.call(
          (sdk, opt) => sdk.im.v1.messageReaction.create(
            { path: { message_id: args.messageId }, data: { reaction_type: { emoji_type: args.emojiType } } },
            opt,
          ),
          { identity, signal: env.signal },
        );
        const reactionId = res?.data?.reaction_id ?? '';
        return renderToolResult({ ok: true, action: 'react', identity, messageId: args.messageId, reactionId, emojiType: args.emojiType });
      }

      if (action === 'unreact') {
        if (!args.messageId || !args.reactionId) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'unreact 需要 messageId 与 reactionId' });
        }
        await core.client.call(
          (sdk, opt) => sdk.im.v1.messageReaction.delete(
            { path: { message_id: args.messageId, reaction_id: args.reactionId } },
            opt,
          ),
          { identity, signal: env.signal },
        );
        return renderToolResult({ ok: true, action: 'unreact', identity, messageId: args.messageId, reactionId: args.reactionId });
      }

      // 3. Send or Reply
      const format = args.format ?? (args.card ? 'card' : (args.filePath ? 'file' : 'markdown'));
      let msgType;
      let serializedContent;

      if (format === 'image') {
        const checked = await assertReadableFile(args.filePath, {
          workspaceDir: env.cwd || null,
          sandboxMode: env.sandboxMode,
          maxBytes: MAX_IMAGE_BYTES,
        });
        const uploaded = await core.client.call(
          (sdk, opt) => sdk.im.v1.image.create(
            { data: { image_type: 'message', image: createReadStream(checked.path) } },
            opt,
          ),
          { identity, signal: env.signal },
        );
        const imageKey = uploaded?.data?.image_key ?? uploaded?.image_key;
        if (!imageKey) throw new FeishuError({ type: 'api', subtype: 'upload_failed', message: '图片上传未返回 image_key' });
        msgType = 'image';
        serializedContent = JSON.stringify({ image_key: imageKey });
      } else if (format === 'file') {
        const checked = await assertReadableFile(args.filePath, {
          workspaceDir: env.cwd || null,
          sandboxMode: env.sandboxMode,
          maxBytes: MAX_FILE_BYTES,
        });
        const fileName = basename(checked.path);
        const fileType = FILE_TYPE_MAP[extname(fileName).toLowerCase()] ?? 'stream';
        const uploaded = await core.client.call(
          (sdk, opt) => sdk.im.v1.file.create(
            { data: { file_type: fileType, file_name: fileName, file: createReadStream(checked.path) } },
            opt,
          ),
          { identity, signal: env.signal },
        );
        const fileKey = uploaded?.data?.file_key ?? uploaded?.file_key;
        if (!fileKey) throw new FeishuError({ type: 'api', subtype: 'upload_failed', message: '文件上传未返回 file_key' });
        msgType = 'file';
        serializedContent = JSON.stringify({ file_key: fileKey });
      } else if (format === 'card') {
        let cardPayload = args.card ?? args.content;
        if (typeof cardPayload === 'string' && cardPayload.trim().startsWith('{')) {
          try { cardPayload = JSON.parse(cardPayload); } catch {}
        }
        msgType = 'interactive';
        serializedContent = buildCardContent(cardPayload, { title: args.title, color: args.color });
      } else if (format === 'text') {
        const text = normalizeMentions(String(args.content ?? ''));
        if (!text.trim()) throw new FeishuError({ type: 'validation', subtype: 'empty_content', message: '消息正文不能为空' });
        if (text.length > MAX_SEND_TEXT_LENGTH) {
          throw new FeishuError({ type: 'validation', subtype: 'content_too_long', message: `正文超过 ${MAX_SEND_TEXT_LENGTH} 字符上限` });
        }
        msgType = 'text';
        serializedContent = JSON.stringify({ text });
      } else {
        const md = String(args.content ?? '');
        if (!md.trim()) throw new FeishuError({ type: 'validation', subtype: 'empty_content', message: 'Markdown 正文不能为空' });
        if (md.length > MAX_SEND_TEXT_LENGTH) {
          throw new FeishuError({ type: 'validation', subtype: 'content_too_long', message: `正文超过 ${MAX_SEND_TEXT_LENGTH} 字符上限` });
        }
        msgType = 'post';
        serializedContent = buildPostMarkdownContent(md, args.title);
      }

      const uuid = args.idempotencyKey ? String(args.idempotencyKey).slice(0, 50) : undefined;
      let res;
      if (args.replyToMessageId) {
        res = await core.client.call(
          (sdk, opt) => sdk.im.v1.message.reply(
            {
              path: { message_id: args.replyToMessageId },
              data: {
                msg_type: msgType,
                content: serializedContent,
                ...(args.replyInThread ? { reply_in_thread: true } : {}),
                ...(uuid ? { uuid } : {}),
              },
            },
            opt,
          ),
          {
            identity,
            requiredScopes: identity === 'user' ? ['im:message.send_as_user'] : [],
            signal: env.signal,
          },
        );
      } else {
        const target = resolveReceiveTarget(args);
        res = await core.client.call(
          (sdk, opt) => sdk.im.v1.message.create(
            {
              params: { receive_id_type: target.receive_id_type },
              data: {
                receive_id: target.receive_id,
                msg_type: msgType,
                content: serializedContent,
                ...(uuid ? { uuid } : {}),
              },
            },
            opt,
          ),
          {
            identity,
            requiredScopes: identity === 'user' ? ['im:message.send_as_user'] : [],
            signal: env.signal,
          },
        );
      }

      const sent = {
        ok: true,
        action: 'send',
        identity,
        format,
        msgType,
        messageId: res?.data?.message_id ?? '',
        chatId: res?.data?.chat_id ?? args.chatId ?? '',
        ...(res?.data?.thread_id ? { threadId: res.data.thread_id } : {}),
      };
      return renderToolResult(sent, `已通过 ${identity} 发送 ${format} 消息（${sent.messageId}）`);
    },
  });
}
