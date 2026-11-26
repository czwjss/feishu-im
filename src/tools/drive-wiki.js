/**
 * Layer 2 · `feishu_drive_wiki` — unified Drive, native `.md` files, Wiki spaces & import/export tool.
 *
 * Highlights (aligned with lark-cli/shortcuts/{drive,wiki,markdown}):
 * - Unified search via `POST /open-apis/search/v2/doc_wiki/search`.
 * - Auto-resolves `/wiki/<token>` and `my_library` (personal knowledge space).
 * - Supports Drive native `.md` preview_download & in-place versioned replace.
 * - Enforces `confirm: true` confirmation gate before destructive `delete`.
 */
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { randomBytes } from 'node:crypto';
import { assertReadableFile, assertWritableFile } from '../core/sandbox.js';
import { FeishuError } from '../core/errors.js';
import { defineFeishuTool, parseFeishuResourceRef, renderToolResult, resolveToolEnv } from './contract.js';

const MAX_UPLOAD_ALL_BYTES = 20 * 1024 * 1024;

async function writeAtomic(readable, destPath) {
  await mkdir(dirname(destPath), { recursive: true });
  const tmp = `${destPath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    if (Buffer.isBuffer(readable)) await writeFile(tmp, readable);
    else if (typeof readable === 'string') await writeFile(tmp, readable, 'utf8');
    else await pipeline(readable, createWriteStream(tmp));
    await rename(tmp, destPath);
    return (await stat(destPath)).size;
  } catch (err) {
    await unlink(tmp).catch(() => undefined);
    throw err;
  }
}

export function createDriveWikiTool({ core, harness = null }) {
  return defineFeishuTool({
    name: 'feishu_drive_wiki',
    description: '统一操作飞书云空间（Drive）、云盘原生 .md 文件与知识库（Wiki）：搜索、列目录/空间/节点、查元数据、建文件夹、移动、重命名、删除（需确认）、上传/下载/原地覆盖以及导入导出任务。',
    timeoutMs: 60_000,
    isConcurrencySafe: (args) => ['search', 'list', 'inspect', 'task'].includes(args?.action),
    errorContext: (args) => ({
      brand: core.configStore.app?.brand,
      appId: core.configStore.app?.appId,
      identity: core.client.resolveIdentity(args?.identity),
    }),
    parameters: {
      type: 'object',
      properties: {
        identity: { type: 'string', enum: ['auto', 'bot', 'user'], description: '调用身份，默认 auto。' },
        action: {
          type: 'string',
          enum: ['search', 'list', 'inspect', 'mkdir', 'move', 'rename', 'delete', 'upload', 'download', 'replace', 'import', 'export', 'task'],
          description: '操作类型。',
        },
        target: { type: 'string', description: '资源链接或 token（支持 /wiki/、/drive/folder/、/file/、my_library 或 space_id）。' },
        targetType: { type: 'string', description: '资源类型（file/docx/folder/sheet/bitable/wiki 等）。' },
        destination: { type: 'string', description: '目标文件夹 token 或目标父节点 token（move/mkdir/upload/import 时使用）。' },
        spaceId: { type: 'string', description: 'Wiki 知识空间 ID（含 my_library）。' },
        name: { type: 'string', description: '新名称（mkdir/rename/upload 时使用）。' },
        query: { type: 'string', description: '搜索关键词（search 时必填）。' },
        docTypes: { type: 'array', description: 'search 过滤文档类型数组（DOCX/SHEET/BITABLE/FILE/WIKI 等）。' },
        localPath: { type: 'string', description: '本地文件路径（upload/download/replace 时使用，受沙箱校验）。' },
        fileExtension: { type: 'string', description: 'export/import 目标扩展名（如 docx/pdf/xlsx/markdown/csv）。' },
        taskId: { type: 'string', description: '异步任务 ID（task 时必填）。' },
        taskKind: { type: 'string', enum: ['drive', 'wiki', 'import', 'export'], description: 'task 查询类别，默认 drive。' },
        limit: { type: 'integer', description: '返回条数上限，默认 20。' },
        pageToken: { type: 'string', description: '分页游标。' },
        confirm: { type: 'boolean', description: '高风险 delete 操作必须显式传 true。' },
      },
      required: ['action'],
    },
    async execute(args, context) {
      const identity = core.client.resolveIdentity(args.identity);
      const env = await resolveToolEnv(context, harness);
      const limit = Math.min(50, Math.max(1, args.limit ?? 20));

      // 1. SEARCH (search/v2/doc_wiki/search)
      if (args.action === 'search') {
        if (!args.query?.trim()) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'search 需要提供 query' });
        }
        const res = await core.client.request({
          method: 'POST',
          path: '/open-apis/search/v2/doc_wiki/search',
          data: {
            query: args.query.trim(),
            page_size: limit,
            ...(args.pageToken ? { page_token: args.pageToken } : {}),
            ...(Array.isArray(args.docTypes) && args.docTypes.length ? { doc_filter: { doc_types: args.docTypes } } : {}),
          },
          identity: args.identity ?? 'user',
          signal: env.signal,
        });
        return renderToolResult({ ok: true, action: 'search', identity, ...(res?.data ?? {}) });
      }

      // 2. LIST (Drive folder / Wiki spaces / Wiki my_library & children)
      if (args.action === 'list') {
        if (args.spaceId || args.target === 'my_library' || args.targetType === 'wiki_space') {
          let spaceId = args.spaceId || args.target;
          if (!spaceId || spaceId === 'wiki_spaces') {
            const res = await core.client.request({
              method: 'GET',
              path: '/open-apis/wiki/v2/spaces',
              params: { page_size: limit, ...(args.pageToken ? { page_token: args.pageToken } : {}) },
              identity,
              signal: env.signal,
            });
            return renderToolResult({ ok: true, action: 'list', scope: 'wiki_spaces', identity, ...(res?.data ?? {}) });
          }
          if (spaceId === 'my_library') {
            const myLib = await core.client.request({
              method: 'GET',
              path: '/open-apis/wiki/v2/spaces/my_library',
              identity: args.identity ?? 'user',
              signal: env.signal,
            });
            spaceId = myLib?.data?.space?.space_id ?? myLib?.data?.space_id ?? spaceId;
          }
          const parentNodeToken = args.target && args.target !== spaceId && args.target !== 'my_library'
            ? parseFeishuResourceRef(args.target).token
            : undefined;
          const res = await core.client.request({
            method: 'GET',
            path: `/open-apis/wiki/v2/spaces/${encodeURIComponent(spaceId)}/nodes`,
            params: {
              page_size: limit,
              ...(parentNodeToken ? { parent_node_token: parentNodeToken } : {}),
              ...(args.pageToken ? { page_token: args.pageToken } : {}),
            },
            identity,
            signal: env.signal,
          });
          return renderToolResult({ ok: true, action: 'list', scope: 'wiki_nodes', spaceId, identity, ...(res?.data ?? {}) });
        }

        const folderToken = args.target ? parseFeishuResourceRef(args.target).token : undefined;
        const res = await core.client.request({
          method: 'GET',
          path: '/open-apis/drive/v1/files',
          params: {
            page_size: limit,
            ...(folderToken ? { folder_token: folderToken } : {}),
            ...(args.pageToken ? { page_token: args.pageToken } : {}),
          },
          identity,
          signal: env.signal,
        });
        return renderToolResult({ ok: true, action: 'list', scope: 'drive', identity, ...(res?.data ?? {}) });
      }

      // 3. INSPECT
      if (args.action === 'inspect') {
        if (!args.target) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'inspect 需要提供 target' });
        const ref = parseFeishuResourceRef(args.target);
        if (ref.kind === 'wiki' || args.targetType === 'wiki') {
          const res = await core.client.request({
            method: 'GET',
            path: '/open-apis/wiki/v2/spaces/get_node',
            params: { token: ref.token },
            identity,
            signal: env.signal,
          });
          return renderToolResult({ ok: true, action: 'inspect', kind: 'wiki', identity, ...(res?.data ?? {}) });
        }
        const docType = args.targetType || (ref.kind === 'auto' ? 'file' : ref.kind);
        const res = await core.client.request({
          method: 'POST',
          path: '/open-apis/drive/v1/metas/batch_query',
          data: { request_docs: [{ doc_token: ref.token, doc_type: docType }], with_url: true },
          identity,
          signal: env.signal,
        });
        return renderToolResult({ ok: true, action: 'inspect', kind: docType, identity, ...(res?.data ?? {}) });
      }

      // 4. MKDIR
      if (args.action === 'mkdir') {
        if (!args.name) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'mkdir 需要提供 name' });
        const folderToken = args.destination ? parseFeishuResourceRef(args.destination).token : '';
        const res = await core.client.request({
          method: 'POST',
          path: '/open-apis/drive/v1/files/create_folder',
          data: { name: args.name, folder_token: folderToken },
          identity,
          signal: env.signal,
        });
        return renderToolResult({ ok: true, action: 'mkdir', identity, ...(res?.data ?? {}) });
      }

      // 5. MOVE
      if (args.action === 'move') {
        if (!args.target || !args.destination) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'move 需要 target 与 destination' });
        }
        const ref = parseFeishuResourceRef(args.target);
        const dest = parseFeishuResourceRef(args.destination);
        if (ref.kind === 'wiki' || args.spaceId) {
          const spaceId = args.spaceId;
          if (!spaceId) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: '移动 Wiki 节点需要 spaceId' });
          const res = await core.client.request({
            method: 'POST',
            path: `/open-apis/wiki/v2/spaces/${encodeURIComponent(spaceId)}/nodes/${encodeURIComponent(ref.token)}/move`,
            data: { target_parent_token: dest.token },
            identity,
            signal: env.signal,
          });
          return renderToolResult({ ok: true, action: 'move', kind: 'wiki', identity, ...(res?.data ?? {}) });
        }
        const res = await core.client.request({
          method: 'POST',
          path: `/open-apis/drive/v1/files/${encodeURIComponent(ref.token)}/move`,
          data: { type: args.targetType || (ref.kind === 'auto' ? 'file' : ref.kind), folder_token: dest.token },
          identity,
          signal: env.signal,
        });
        return renderToolResult({ ok: true, action: 'move', kind: 'drive', identity, ...(res?.data ?? {}) });
      }

      // 6. RENAME
      if (args.action === 'rename') {
        if (!args.target || !args.name) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'rename 需要 target 与 name' });
        }
        const ref = parseFeishuResourceRef(args.target);
        if (ref.kind === 'wiki' && args.spaceId) {
          const res = await core.client.request({
            method: 'POST',
            path: `/open-apis/wiki/v2/spaces/${encodeURIComponent(args.spaceId)}/nodes/${encodeURIComponent(ref.token)}/update_title`,
            data: { title: args.name },
            identity,
            signal: env.signal,
          });
          return renderToolResult({ ok: true, action: 'rename', kind: 'wiki', identity, ...(res?.data ?? {}) });
        }
        const res = await core.client.request({
          method: 'PATCH',
          path: `/open-apis/drive/v1/files/${encodeURIComponent(ref.token)}`,
          params: { type: args.targetType || (ref.kind === 'auto' ? 'file' : ref.kind) },
          data: { name: args.name },
          identity,
          signal: env.signal,
        });
        return renderToolResult({ ok: true, action: 'rename', kind: 'drive', identity, ...(res?.data ?? {}) });
      }

      // 7. DELETE (High-risk confirmation gate!)
      if (args.action === 'delete') {
        if (!args.target) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'delete 需要 target' });
        if (args.confirm !== true) {
          throw new FeishuError({
            type: 'confirmation',
            subtype: 'confirmation_required',
            message: `高风险删除操作需用户确认：将删除目标 "${args.target}"。请先向用户确认，同意后再传入 confirm: true 执行。`,
            retryable: false,
            hint: 'Add confirm: true after obtaining explicit user confirmation.',
          });
        }
        const ref = parseFeishuResourceRef(args.target);
        const type = args.targetType || (ref.kind === 'auto' ? 'file' : ref.kind);
        const res = await core.client.request({
          method: 'DELETE',
          path: `/open-apis/drive/v1/files/${encodeURIComponent(ref.token)}`,
          params: { type },
          identity,
          signal: env.signal,
        });
        return renderToolResult({ ok: true, action: 'delete', identity, token: ref.token, ...(res?.data ?? {}) }, `已发起删除 ${ref.token}`);
      }

      // 8. DOWNLOAD (supports native .md preview_download or raw Drive file download)
      if (args.action === 'download') {
        if (!args.target || !args.localPath) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'download 需要 target 与 localPath' });
        }
        const ref = parseFeishuResourceRef(args.target);
        const checked = await assertWritableFile(args.localPath, {
          workspaceDir: env.cwd || null,
          sandboxMode: env.sandboxMode,
          noOverwrite: true,
        });
        const resp = args.targetType === 'markdown'
          ? await core.client.request({
            method: 'GET',
            path: `/open-apis/drive/v1/medias/${encodeURIComponent(ref.token)}/preview_download`,
            identity,
            signal: env.signal,
          })
          : await core.client.call(
            (sdk, opt) => sdk.drive.v1.file.download({ path: { file_token: ref.token } }, opt),
            { identity, signal: env.signal },
          );

        const streamOrData = typeof resp?.getReadableStream === 'function'
          ? resp.getReadableStream()
          : (Buffer.isBuffer(resp) || typeof resp === 'string' ? resp : resp?.data);
        const bytes = await writeAtomic(streamOrData, checked.path);
        return renderToolResult({ ok: true, action: 'download', identity, token: ref.token, path: checked.path, bytes });
      }

      // 9. UPLOAD / REPLACE (replace keeps original file_token for in-place new version)
      if (args.action === 'upload' || args.action === 'replace') {
        if (!args.localPath) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: `${args.action} 需要 localPath` });
        }
        const checked = await assertReadableFile(args.localPath, {
          workspaceDir: env.cwd || null,
          sandboxMode: env.sandboxMode,
          maxBytes: MAX_UPLOAD_ALL_BYTES,
        });
        const fileName = args.name || basename(checked.path);
        const parentNode = args.destination ? parseFeishuResourceRef(args.destination).token : '';
        const replaceToken = args.action === 'replace' && args.target ? parseFeishuResourceRef(args.target).token : undefined;
        if (args.action === 'replace' && !replaceToken) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'replace 需要提供原文件 target' });
        }
        const res = await core.client.call(
          (sdk, opt) => sdk.drive.v1.file.uploadAll(
            {
              data: {
                file_name: fileName,
                parent_type: 'explorer',
                parent_node: parentNode,
                size: checked.size,
                file: createReadStream(checked.path),
                ...(replaceToken ? { extra: JSON.stringify({ file_token: replaceToken }) } : {}),
              },
            },
            opt,
          ),
          { identity, signal: env.signal },
        );
        return renderToolResult({ ok: true, action: args.action, identity, fileName, bytes: checked.size, ...(res?.data ?? {}) });
      }

      // 10. IMPORT / EXPORT / TASK
      if (args.action === 'import') {
        if (!args.target || !args.fileExtension) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'import 需要已上传文件 token (target) 与 fileExtension' });
        }
        const ref = parseFeishuResourceRef(args.target);
        const res = await core.client.request({
          method: 'POST',
          path: '/open-apis/drive/v1/import_tasks',
          data: {
            file_extension: args.fileExtension,
            file_token: ref.token,
            type: args.targetType || 'docx',
            file_name: args.name || undefined,
            point: { mount_type: 1, mount_key: args.destination || '' },
          },
          identity,
          signal: env.signal,
        });
        return renderToolResult({ ok: true, action: 'import', identity, ...(res?.data ?? {}) });
      }

      if (args.action === 'export') {
        if (!args.target || !args.fileExtension) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'export 需要 target 与 fileExtension' });
        }
        const ref = parseFeishuResourceRef(args.target);
        const res = await core.client.request({
          method: 'POST',
          path: '/open-apis/drive/v1/export_tasks',
          data: {
            file_extension: args.fileExtension,
            token: ref.token,
            type: args.targetType || (ref.kind === 'auto' ? 'docx' : ref.kind),
          },
          identity,
          signal: env.signal,
        });
        return renderToolResult({ ok: true, action: 'export', identity, ...(res?.data ?? {}) });
      }

      if (args.action === 'task') {
        if (!args.taskId) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'task 需要 taskId' });
        const kind = args.taskKind ?? 'drive';
        let path;
        let params;
        if (kind === 'wiki') path = `/open-apis/wiki/v2/tasks/${encodeURIComponent(args.taskId)}`;
        else if (kind === 'import') path = `/open-apis/drive/v1/import_tasks/${encodeURIComponent(args.taskId)}`;
        else if (kind === 'export') {
          path = `/open-apis/drive/v1/export_tasks/${encodeURIComponent(args.taskId)}`;
          params = args.target ? { token: parseFeishuResourceRef(args.target).token } : undefined;
        } else {
          path = '/open-apis/drive/v1/files/task_check';
          params = { task_id: args.taskId };
        }
        const res = await core.client.request({ method: 'GET', path, params, identity, signal: env.signal });
        return renderToolResult({ ok: true, action: 'task', taskKind: kind, identity, ...(res?.data ?? {}) });
      }
    },
  });
}
