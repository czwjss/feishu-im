/**
 * Layer 2 · `feishu_im_media` — read original images or download file attachments
 * from Feishu IM messages with unified `bot | user` identity and sandbox protection.
 */
import { createWriteStream } from 'node:fs';
import { mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { randomBytes } from 'node:crypto';
import { assertWritableFile } from '../core/sandbox.js';
import { FeishuError } from '../core/errors.js';
import { defineFeishuTool, renderToolResult, resolveToolEnv } from './contract.js';

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export function sniffImageMediaType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 6).toString('ascii') === 'GIF87a' || buf.subarray(0, 6).toString('ascii') === 'GIF89a') return 'image/gif';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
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
    if (Buffer.isBuffer(readable)) {
      await writeFile(tmp, readable);
    } else {
      await pipeline(readable, createWriteStream(tmp));
    }
    await rename(tmp, destPath);
    const info = await stat(destPath);
    return info.size;
  } catch (err) {
    await unlink(tmp).catch(() => undefined);
    throw err;
  }
}

export function createImMediaTool({ core, harness = null }) {
  return defineFeishuTool({
    name: 'feishu_im_media',
    description: '读取飞书历史消息的原图（作为原生多模态图片附件返回）或将消息中的文件附件安全下载到当前工作区。',
    timeoutMs: 60_000,
    isConcurrencySafe: (args) => args?.action === 'read_image',
    errorContext: (args) => ({
      brand: core.configStore.app?.brand,
      appId: core.configStore.app?.appId,
      identity: core.client.resolveIdentity(args?.identity),
    }),
    parameters: {
      type: 'object',
      properties: {
        identity: { type: 'string', enum: ['auto', 'bot', 'user'], description: '调用身份，默认 auto。' },
        action: { type: 'string', enum: ['read_image', 'download_file'], description: 'read_image 读原图 / download_file 下载文件。' },
        messageId: { type: 'string', description: '消息 ID（om_...）。' },
        fileKey: { type: 'string', description: '资源 key（img_... 或 file_...）。' },
        savePath: { type: 'string', description: '本地保存路径（download_file 时必填，禁止覆盖已有文件）。' },
      },
      required: ['action', 'messageId', 'fileKey'],
    },
    async execute(args, context) {
      const identity = core.client.resolveIdentity(args.identity);
      const env = await resolveToolEnv(context, harness);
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
          return [
            { type: 'text', text: `已读取飞书消息 ${args.messageId} 的原图（${mediaType}, ${buf.length} 字节）。` },
            { type: 'image', attachment },
          ];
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
    },
  });
}
