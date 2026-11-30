/**
 * Online Docs (`docs_ai/v1`) action handlers for `feishu_docs`:
 *   fetch, history, create, update
 */
import { FeishuError } from '../core/errors.js';
import { assertWriteAllowed, parseFeishuResourceRef, renderToolResult } from './contract.js';
import { autoGrantOwnerDrivePerm, resolveDocToken } from './docs-shared.js';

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

function buildExportOption(detail = 'simple') {
  if (detail === 'with-ids') return { export_block_id: true };
  if (detail === 'full') return { export_block_id: true, export_style_attrs: true, export_cite_extra_data: true };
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

export async function executeOnlineDocAction({ core, args, env, identity, format, docRefInput }) {
  if (args.action === 'fetch') {
    if (!docRefInput) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'fetch 需要提供 doc' });
    const resolved = await resolveDocToken(core, docRefInput, { identity, signal: env.signal });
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
      signal: env.signal,
    });
    return renderToolResult(
      { ok: true, action: 'fetch', identity, documentId: resolved.token, ...(res?.data ?? {}) },
      `已读取文档 ${resolved.token}（mode=${mode}, format=${format}）`,
    );
  }

  if (args.action === 'history') {
    if (!docRefInput) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'history 需要提供 doc' });
    const resolved = await resolveDocToken(core, docRefInput, { identity, signal: env.signal });
    const res = await core.client.request({
      method: 'GET',
      path: `/open-apis/docs_ai/v1/documents/${encodeURIComponent(resolved.token)}/histories`,
      identity,
      signal: env.signal,
    });
    return renderToolResult({ ok: true, action: 'history', identity, documentId: resolved.token, ...(res?.data ?? {}) });
  }

  if (args.action === 'create') {
    assertWriteAllowed(env, 'feishu_docs.create');
    if (!args.title && !args.content) {
      throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'create 至少需要提供 title 或 content' });
    }
    let bodyContent = args.content ?? '';
    if (args.title && format === 'markdown' && !bodyContent.trimStart().startsWith('# ')) {
      bodyContent = `# ${args.title}\n\n${bodyContent}`.trim();
    }
    const parsedParentToken = args.parentToken ? parseFeishuResourceRef(args.parentToken).token : '';
    const res = await core.client.request({
      method: 'POST',
      path: '/open-apis/docs_ai/v1/documents',
      data: {
        format,
        content: bodyContent,
        extra_param: { open_create_async: true },
        ...(parsedParentToken ? { parent_token: parsedParentToken } : {}),
        ...(args.parentPosition ? { parent_position: args.parentPosition } : {}),
      },
      identity,
      signal: env.signal,
    });
    let data = res?.data ?? {};
    if (data.task_id && !data.document?.document_id) {
      data = await pollAsyncDocTask(core, data.task_id, { identity, signal: env.signal });
    }

    const docId = data.document?.document_id;
    const autoGranted = await autoGrantOwnerDrivePerm(core, docId, 'docx', { identity, signal: env.signal });
    return renderToolResult(
      { ok: true, action: 'create', identity, autoGranted, ...data },
      docId ? `已创建文档 ${docId}` : '文档创建任务已提交',
    );
  }

  if (args.action === 'update') {
    assertWriteAllowed(env, 'feishu_docs.update');
    if (!docRefInput) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'update 需要提供 doc' });
    if (!args.command || !VALID_COMMANDS.has(args.command)) {
      throw new FeishuError({ type: 'validation', subtype: 'invalid_command', message: `update 需要有效 command (${[...VALID_COMMANDS].join(' | ')})` });
    }
    const resolved = await resolveDocToken(core, docRefInput, { identity, signal: env.signal });
    let cmd = args.command;
    let blockId = args.blockId;
    if (cmd === 'append') {
      cmd = 'block_insert_after';
      blockId = '-1';
    }
    const res = await core.client.request({
      method: 'PUT',
      path: `/open-apis/docs_ai/v1/documents/${encodeURIComponent(resolved.token)}`,
      data: {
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
      },
      identity,
      signal: env.signal,
    });
    return renderToolResult(
      { ok: true, action: 'update', identity, documentId: resolved.token, command: args.command, ...(res?.data ?? {}) },
      `已更新文档 ${resolved.token}（${args.command}）`,
    );
  }

  return null;
}
