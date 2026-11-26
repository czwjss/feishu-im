/**
 * Layer 2 · `feishu_doc` — Feishu online document tool built on official `docs_ai/v1`.
 *
 * Replaces fragile docx/v1 block-tree stitching & full-text fake pagination:
 * - `fetch`:  POST /open-apis/docs_ai/v1/documents/:id/fetch (markdown|xml, outline/section/range/keyword, #share-xxx auto range)
 * - `create`: POST /open-apis/docs_ai/v1/documents (+ async task polling + bot auto-grant full_access to current user)
 * - `update`: PUT  /open-apis/docs_ai/v1/documents/:id (8 atomic ops + revision_id optimistic lock)
 * - `history`: GET /open-apis/docs_ai/v1/documents/:id/histories
 */
import { FeishuError } from '../core/errors.js';
import { defineFeishuTool, parseFeishuResourceRef, renderToolResult, resolveToolEnv } from './contract.js';

const VALID_COMMANDS = new Set([
  'str_replace',
  'block_delete',
  'block_insert_after',
  'block_copy_insert_after',
  'block_replace',
  'block_move_after',
  'overwrite',
  'append',
]);

async function resolveDocToken(core, docInput, { identity, signal }) {
  const ref = parseFeishuResourceRef(docInput);
  if (ref.kind === 'wiki') {
    const res = await core.client.request({
      method: 'GET',
      path: '/open-apis/wiki/v2/spaces/get_node',
      params: { token: ref.token },
      identity,
      signal,
    });
    const node = res?.data?.node;
    if (!node?.obj_token) {
      throw new FeishuError({ type: 'api', subtype: 'wiki_node_not_found', message: `无法解析知识库节点: ${ref.token}` });
    }
    return { token: node.obj_token, shareBlockId: ref.shareBlockId, wikiNode: node };
  }
  return { token: ref.token, shareBlockId: ref.shareBlockId, wikiNode: null };
}

function buildExportOption(detail = 'simple') {
  if (detail === 'with-ids') {
    return { export_block_id: true };
  }
  if (detail === 'full') {
    return { export_block_id: true, export_style_attrs: true, export_cite_extra_data: true };
  }
  return { export_block_id: false, export_style_attrs: false, export_cite_extra_data: false };
}

async function pollAsyncDocTask(core, taskId, { identity, signal, maxPolls = 12, intervalMs = 1_000 }) {
  for (let i = 0; i < maxPolls; i++) {
    signal?.throwIfAborted?.();
    const res = await core.client.request({
      method: 'GET',
      path: `/open-apis/docs_ai/v1/async_tasks/${encodeURIComponent(taskId)}`,
      identity,
      signal,
    });
    const data = res?.data ?? {};
    const status = String(data.status ?? '').toLowerCase();
    if (status === 'succeeded' || status === 'success' || status === 'done' || data.document?.document_id) {
      return data;
    }
    if (status === 'failed' || status === 'error') {
      throw new FeishuError({
        type: 'api',
        subtype: 'async_task_failed',
        message: data.error_msg || `文档异步创建失败 (taskId=${taskId})`,
      });
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return { task_id: taskId, status: 'pending' };
}

export function createDocTool({ core, harness = null }) {
  return defineFeishuTool({
    name: 'feishu_doc',
    description: '基于飞书最新 docs_ai/v1 读写与原子编辑云文档：支持大纲/章节/关键词/选区局部读取（含评论）、一步 Markdown/XML 建文档、8 种原子编辑（str_replace/block_*）与历史版本查询。',
    timeoutMs: 60_000,
    isConcurrencySafe: (args) => args?.action === 'fetch' || args?.action === 'history',
    errorContext: (args) => ({
      brand: core.configStore.app?.brand,
      appId: core.configStore.app?.appId,
      identity: core.client.resolveIdentity(args?.identity),
    }),
    parameters: {
      type: 'object',
      properties: {
        identity: { type: 'string', enum: ['auto', 'bot', 'user'], description: '调用身份，默认 auto。' },
        action: { type: 'string', enum: ['fetch', 'create', 'update', 'history'], description: '操作类型。' },
        doc: { type: 'string', description: '飞书文档链接（支持 /docx/、/wiki/ 与 #share-xxx 选区）或 token（fetch/update/history 必填）。' },
        format: { type: 'string', enum: ['markdown', 'xml'], description: '内容格式，默认 markdown。' },
        readMode: { type: 'string', enum: ['full', 'outline', 'section', 'range', 'keyword'], description: 'fetch 读取模式，默认 full（含 #share-xxx 时自动 range）。' },
        detail: { type: 'string', enum: ['simple', 'with-ids', 'full'], description: 'fetch 细节档位：simple 省 Token / with-ids 供编辑 / full 含样式。' },
        startBlockId: { type: 'string', description: 'section/range/block_replace/block_delete 的起始 block_id。' },
        endBlockId: { type: 'string', description: 'range/block_replace/block_delete 的结束 block_id。' },
        keyword: { type: 'string', description: 'readMode=keyword 时的检索关键词（支持 | 或正则）。' },
        maxDepth: { type: 'integer', description: 'readMode=outline 时的最大标题深度。' },
        includeComments: { type: 'boolean', description: 'fetch 时是否同时返回文档评论，默认 true。' },
        title: { type: 'string', description: 'create 时的文档标题。' },
        content: { type: 'string', description: 'create 或 update 传入的 Markdown/XML 内容。' },
        parentToken: { type: 'string', description: 'create 时的父文件夹或知识库节点 token。' },
        parentPosition: { type: 'string', description: 'create 时的位置标识（如 my_library）。' },
        command: {
          type: 'string',
          enum: ['str_replace', 'block_delete', 'block_insert_after', 'block_copy_insert_after', 'block_replace', 'block_move_after', 'overwrite', 'append'],
          description: 'update 原子编辑命令。',
        },
        pattern: { type: 'string', description: 'str_replace 要匹配替换的原文本。' },
        replaceAll: { type: 'boolean', description: 'str_replace 是否替换全部匹配项。' },
        blockId: { type: 'string', description: '目标块 ID（"0" 表示文档头，"-1" 表示文档尾）。' },
        srcBlockIds: { type: 'array', description: 'block_move_after / block_copy_insert_after 的源 block_id 数组。' },
        revisionId: { type: 'integer', description: '乐观锁版本号（可选）。' },
      },
      required: ['action'],
    },
    async execute(args, context) {
      const identity = core.client.resolveIdentity(args.identity);
      const { signal } = await resolveToolEnv(context, harness);
      const format = args.format ?? 'markdown';

      // 1. FETCH
      if (args.action === 'fetch') {
        if (!args.doc) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'fetch 需要提供 doc' });
        const resolved = await resolveDocToken(core, args.doc, { identity, signal });
        const mode = args.readMode ?? (resolved.shareBlockId ? 'range' : 'full');
        const body = {
          format,
          export_option: buildExportOption(args.detail ?? 'simple'),
          extra_param: {
            enable_user_cite_reference_map: true,
            include_comments: args.includeComments !== false,
            return_html5_block_data: true,
          },
          ...(args.revisionId ? { revision_id: args.revisionId } : {}),
        };
        if (mode !== 'full') {
          const ro = { read_mode: mode };
          const startId = args.startBlockId ?? resolved.shareBlockId;
          if (startId) ro.start_block_id = startId;
          if (args.endBlockId) ro.end_block_id = args.endBlockId;
          if (args.keyword) ro.keyword = args.keyword;
          if (args.maxDepth != null) ro.max_depth = String(args.maxDepth);
          body.read_option = ro;
        }
        const res = await core.client.request({
          method: 'POST',
          path: `/open-apis/docs_ai/v1/documents/${encodeURIComponent(resolved.token)}/fetch`,
          data: body,
          identity,
          signal,
        });
        const data = res?.data ?? {};
        return renderToolResult(
          { ok: true, action: 'fetch', identity, documentId: resolved.token, ...data },
          `已读取文档 ${resolved.token}（mode=${mode}, format=${format}）`,
        );
      }

      // 2. CREATE
      if (args.action === 'create') {
        if (!args.title && !args.content) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'create 至少需要提供 title 或 content' });
        }
        let bodyContent = args.content ?? '';
        if (args.title && format === 'markdown' && !bodyContent.trimStart().startsWith('# ')) {
          bodyContent = `# ${args.title}\n\n${bodyContent}`.trim();
        }
        const payload = {
          format,
          content: bodyContent,
          extra_param: { open_create_async: true },
          ...(args.parentToken ? { parent_token: args.parentToken } : {}),
          ...(args.parentPosition ? { parent_position: args.parentPosition } : {}),
        };
        const res = await core.client.request({
          method: 'POST',
          path: '/open-apis/docs_ai/v1/documents',
          data: payload,
          identity,
          signal,
        });
        let data = res?.data ?? {};
        if (data.task_id && !data.document?.document_id) {
          data = await pollAsyncDocTask(core, data.task_id, { identity, signal });
        }

        // Best-effort: when bot creates a doc, auto-grant full_access to authorized user
        const docId = data.document?.document_id;
        const userOpenId = core.userAuth?.status().user?.openId;
        let autoGranted = false;
        if (identity === 'bot' && docId && userOpenId) {
          try {
            await core.client.request({
              method: 'POST',
              path: `/open-apis/drive/v1/permissions/${encodeURIComponent(docId)}/members`,
              params: { type: 'docx', need_notification: false },
              data: { member_type: 'openid', member_id: userOpenId, perm: 'full_access' },
              identity: 'bot',
              signal,
            });
            autoGranted = true;
          } catch {}
        }

        return renderToolResult(
          { ok: true, action: 'create', identity, autoGranted, ...data },
          docId ? `已创建文档 ${docId}` : '文档创建任务已提交',
        );
      }

      // 3. UPDATE
      if (args.action === 'update') {
        if (!args.doc) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'update 需要提供 doc' });
        if (!args.command || !VALID_COMMANDS.has(args.command)) {
          throw new FeishuError({ type: 'validation', subtype: 'invalid_command', message: `update 需要有效 command (${[...VALID_COMMANDS].join(' | ')})` });
        }
        const resolved = await resolveDocToken(core, args.doc, { identity, signal });

        // Align with lark-cli: `append` maps to `block_insert_after` at "-1"
        let cmd = args.command;
        let blockId = args.blockId;
        if (cmd === 'append') {
          cmd = 'block_insert_after';
          blockId = '-1';
        }

        const payload = {
          format,
          command: cmd,
          ...(args.revisionId ? { revision_id: args.revisionId } : {}),
          ...(args.content !== undefined ? { content: args.content } : {}),
          ...(args.pattern !== undefined ? { pattern: args.pattern } : {}),
          ...(args.replaceAll ? { replace_all: true } : {}),
          ...(blockId !== undefined ? { block_id: String(blockId) } : {}),
          ...(args.startBlockId !== undefined ? { start_block_id: String(args.startBlockId) } : {}),
          ...(args.endBlockId !== undefined ? { end_block_id: String(args.endBlockId) } : {}),
          ...(Array.isArray(args.srcBlockIds) ? { src_block_ids: args.srcBlockIds.map(String) } : {}),
        };

        const res = await core.client.request({
          method: 'PUT',
          path: `/open-apis/docs_ai/v1/documents/${encodeURIComponent(resolved.token)}`,
          data: payload,
          identity,
          signal,
        });
        return renderToolResult(
          { ok: true, action: 'update', identity, documentId: resolved.token, command: args.command, ...(res?.data ?? {}) },
          `已更新文档 ${resolved.token}（${args.command}）`,
        );
      }

      // 4. HISTORY
      if (args.action === 'history') {
        if (!args.doc) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'history 需要提供 doc' });
        const resolved = await resolveDocToken(core, args.doc, { identity, signal });
        const res = await core.client.request({
          method: 'GET',
          path: `/open-apis/docs_ai/v1/documents/${encodeURIComponent(resolved.token)}/histories`,
          identity,
          signal,
        });
        return renderToolResult({ ok: true, action: 'history', identity, documentId: resolved.token, ...(res?.data ?? {}) });
      }
    },
  });
}
