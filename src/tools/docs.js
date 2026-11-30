/**
 * Layer 2 · `feishu_docs` — Unified Feishu Online Docs (`docs_ai/v1`), Drive, native `.md` & Wiki tool.
 *
 * Read actions (allowed in read-only sessions):
 * - `fetch`, `history`, `search`, `list`, `inspect`, `task`
 *
 * Write actions (blocked automatically when session sandboxMode === 'read-only'):
 * - `create`, `update`, `mkdir`, `move`, `rename`, `delete` (+ confirm: true),
 *   `upload`, `replace`, `download` (sandbox write check), `import`, `export`
 */
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { randomBytes } from 'node:crypto';
import { assertReadableFile, assertWritableFile } from '../core/sandbox.js';
import { FeishuError } from '../core/errors.js';
import {
  assertWriteAllowed,
  defineFeishuTool,
  parseFeishuResourceRef,
  renderToolResult,
  resolveActionIdentity,
  resolveToolEnv,
} from './contract.js';

const MAX_UPLOAD_ALL_BYTES = 20 * 1024 * 1024;
const MAX_UPLOAD_MULTIPART_BYTES = 500 * 1024 * 1024;
const WIKI_MOVE_OBJ_TYPES = new Set(['doc', 'docx', 'sheet', 'bitable', 'mindnote', 'file', 'slides']);
const READ_ACTIONS = new Set(['fetch', 'history', 'search', 'list', 'inspect', 'task']);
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

async function resolveSpaceId(core, rawSpaceId, { identity, signal }) {
  const token = parseFeishuResourceRef(rawSpaceId).token;
  if (token === 'my_library') {
    const myLibIdentity = resolveActionIdentity(core, identity, { requireUser: true });
    const myLib = await core.client.request({
      method: 'GET',
      path: '/open-apis/wiki/v2/spaces/my_library',
      identity: myLibIdentity,
      signal,
    });
    const resolved = myLib?.data?.space?.space_id ?? myLib?.data?.space_id;
    if (!resolved) {
      throw new FeishuError({ type: 'api', subtype: 'wiki_space_not_found', message: '无法解析个人知识库（my_library）的 space_id' });
    }
    return String(resolved);
  }
  return token;
}

async function resolveWikiNode(core, tokenOrUrl, { identity, signal }) {
  const ref = parseFeishuResourceRef(tokenOrUrl);
  const params = { token: ref.token };
  if (ref.kind !== 'wiki' && ref.kind !== 'auto' && ref.kind !== 'wiki_space') {
    params.obj_type = ref.kind;
  }
  const res = await core.client.request({
    method: 'GET',
    path: '/open-apis/wiki/v2/spaces/get_node',
    params,
    identity,
    signal,
  });
  const node = res?.data?.node;
  if (!node?.node_token && !node?.obj_token) {
    throw new FeishuError({ type: 'api', subtype: 'wiki_node_not_found', message: `无法解析知识库节点: ${ref.token}` });
  }
  return { ref, node };
}

async function resolveDocToken(core, docInput, { identity, signal }) {
  const ref = parseFeishuResourceRef(docInput);
  if (ref.kind === 'wiki') {
    const { node } = await resolveWikiNode(core, docInput, { identity, signal });
    if (!node?.obj_token) {
      throw new FeishuError({ type: 'api', subtype: 'wiki_node_not_found', message: `无法解析知识库节点: ${ref.token}` });
    }
    if (node.obj_type === 'file') {
      throw new FeishuError({
        type: 'validation',
        subtype: 'unsupported_doc_type',
        message: `该知识库节点挂载的是普通文件（obj_type="file"，file_token=${node.obj_token}），不支持在线文档接口；请改用 feishu_docs(action="download", target="${node.obj_token}", targetType="file", localPath="...") 下载后查看。`,
        retryable: false,
        hint: `Call feishu_docs(action="download", target="${node.obj_token}", targetType="file", localPath="...") instead.`,
      });
    }
    return { token: node.obj_token, shareBlockId: ref.shareBlockId, wikiNode: node };
  }
  return { token: ref.token, shareBlockId: ref.shareBlockId, wikiNode: null };
}

async function fetchDriveMetaUrl(core, token, docType, { identity, signal }) {
  if (!token) return '';
  try {
    const res = await core.client.request({
      method: 'POST',
      path: '/open-apis/drive/v1/metas/batch_query',
      data: { request_docs: [{ doc_token: token, doc_type: docType }], with_url: true },
      identity,
      signal,
    });
    return res?.data?.metas?.[0]?.url || '';
  } catch {
    return '';
  }
}

async function autoGrantOwnerDrivePerm(core, token, type, { identity, signal }) {
  const userOpenId = core.userAuth?.status?.().user?.openId;
  if (identity !== 'bot' || !token || !userOpenId) return false;
  try {
    await core.client.request({
      method: 'POST',
      path: `/open-apis/drive/v1/permissions/${encodeURIComponent(token)}/members`,
      params: { type, need_notification: false },
      data: { member_type: 'openid', member_id: userOpenId, perm: 'full_access' },
      identity: 'bot',
      signal,
    });
    return true;
  } catch {
    return false;
  }
}

async function pollWikiTask(core, taskId, { taskType = 'move', identity, signal, maxPolls = 15, intervalMs = 1_500 }) {
  let lastTask = null;
  for (let i = 0; i < maxPolls; i++) {
    signal?.throwIfAborted?.();
    if (i > 0) await new Promise((r) => setTimeout(r, intervalMs));
    const res = await core.client.request({
      method: 'GET',
      path: `/open-apis/wiki/v2/tasks/${encodeURIComponent(taskId)}`,
      params: { task_type: taskType },
      identity,
      signal,
    });
    const task = res?.data?.task ?? res?.data ?? {};
    lastTask = task;

    if (taskType === 'move') {
      const results = Array.isArray(task.move_result) ? task.move_result : [];
      const failed = results.find((r) => Number(r?.status) < 0);
      if (failed) {
        throw new FeishuError({
          type: 'api',
          subtype: 'wiki_move_failed',
          message: failed.status_msg || `迁入知识库失败 (taskId=${taskId})`,
        });
      }
      if (results.length > 0 && results.every((r) => Number(r?.status) === 0)) {
        const node = results[0]?.node ?? null;
        return { ready: true, taskId, taskType, node, task };
      }
    } else {
      const moveRes = task.move_wiki_to_docs_result ?? task;
      const status = moveRes?.status;
      if (typeof status === 'number' && status < 0) {
        throw new FeishuError({
          type: 'api',
          subtype: 'wiki_move_failed',
          message: moveRes.status_msg || `移出知识库失败 (taskId=${taskId})`,
        });
      }
      if (status === 0) {
        return { ready: true, taskId, taskType, result: moveRes, task };
      }
    }
  }
  return { ready: false, timedOut: true, taskId, taskType, task: lastTask };
}

async function moveDocsToWiki(core, {
  spaceId,
  objType,
  objToken,
  parentWikiToken = '',
  apply = false,
  identity,
  signal,
}) {
  const normalizedType = String(objType || 'file').toLowerCase();
  if (!WIKI_MOVE_OBJ_TYPES.has(normalizedType)) {
    throw new FeishuError({
      type: 'validation',
      subtype: 'invalid_obj_type',
      message: `迁入知识库不支持的 targetType "${normalizedType}"（支持: ${[...WIKI_MOVE_OBJ_TYPES].join(' | ')}）`,
    });
  }
  const resolvedSpaceId = await resolveSpaceId(core, spaceId, { identity, signal });
  const res = await core.client.request({
    method: 'POST',
    path: `/open-apis/wiki/v2/spaces/${encodeURIComponent(resolvedSpaceId)}/nodes/move_docs_to_wiki`,
    data: {
      obj_type: normalizedType,
      obj_token: objToken,
      ...(parentWikiToken ? { parent_wiki_token: parentWikiToken } : {}),
      ...(apply ? { apply: true } : {}),
    },
    identity,
    signal,
  });
  const data = res?.data ?? {};
  if (data.wiki_token) {
    return {
      ready: true,
      mode: 'docs_to_wiki',
      spaceId: resolvedSpaceId,
      wikiToken: data.wiki_token,
      nodeToken: data.wiki_token,
      objType: normalizedType,
      objToken,
      ...(parentWikiToken ? { parentWikiToken } : {}),
    };
  }
  if (data.applied) {
    return {
      ready: false,
      applied: true,
      mode: 'docs_to_wiki',
      spaceId: resolvedSpaceId,
      objType: normalizedType,
      objToken,
      ...(parentWikiToken ? { parentWikiToken } : {}),
      statusMsg: '已提交知识库迁入申请，等待管理员审批',
    };
  }
  if (data.task_id) {
    const polled = await pollWikiTask(core, data.task_id, { taskType: 'move', identity, signal });
    const node = polled.node ?? null;
    return {
      mode: 'docs_to_wiki',
      spaceId: resolvedSpaceId,
      objType: normalizedType,
      objToken,
      ...(parentWikiToken ? { parentWikiToken } : {}),
      taskId: data.task_id,
      ready: polled.ready,
      ...(polled.timedOut ? { timedOut: true } : {}),
      ...(node?.node_token ? { wikiToken: node.node_token, nodeToken: node.node_token } : {}),
      ...(node ? { node } : {}),
    };
  }
  return {
    ready: false,
    mode: 'docs_to_wiki',
    spaceId: resolvedSpaceId,
    objType: normalizedType,
    objToken,
    ...data,
  };
}

async function uploadFileBytes(core, {
  filePath,
  fileName,
  fileSize,
  parentType,
  parentNode,
  replaceToken = '',
  identity,
  signal,
}) {
  if (fileSize <= MAX_UPLOAD_ALL_BYTES) {
    const res = await core.client.call(
      (sdk, opt) => sdk.drive.v1.file.uploadAll({
        data: {
          file_name: fileName,
          parent_type: parentType,
          parent_node: parentNode,
          size: fileSize,
          file: createReadStream(filePath),
          ...(replaceToken ? { file_token: replaceToken } : {}),
        },
      }, opt),
      { identity, signal },
    );
    const data = res?.data ?? res ?? {};
    return {
      fileToken: data.file_token ?? '',
      version: data.version ?? data.data_version ?? '',
      url: data.url ?? '',
      chunked: false,
      raw: data,
    };
  }

  // > 20 MB: official 3-step multipart upload (upload_prepare -> upload_part -> upload_finish)
  const prepRes = await core.client.call(
    (sdk, opt) => sdk.drive.v1.file.uploadPrepare({
      data: {
        file_name: fileName,
        parent_type: parentType,
        parent_node: parentNode,
        size: fileSize,
        ...(replaceToken ? { file_token: replaceToken } : {}),
      },
    }, opt),
    { identity, signal },
  );
  const prep = prepRes?.data ?? prepRes ?? {};
  const uploadId = prep.upload_id;
  const blockSize = Number(prep.block_size);
  const blockNum = Number(prep.block_num);
  if (!uploadId || !Number.isFinite(blockSize) || blockSize <= 0 || !Number.isFinite(blockNum) || blockNum <= 0) {
    throw new FeishuError({
      type: 'api',
      subtype: 'upload_prepare_invalid',
      message: `分片上传初始化返回异常 (upload_id=${uploadId}, block_size=${blockSize}, block_num=${blockNum})`,
    });
  }

  for (let seq = 0; seq < blockNum; seq++) {
    signal?.throwIfAborted?.();
    const start = seq * blockSize;
    const partSize = Math.min(blockSize, fileSize - start);
    const end = start + partSize - 1;
    await core.client.call(
      (sdk, opt) => sdk.drive.v1.file.uploadPart({
        data: {
          upload_id: uploadId,
          seq,
          size: partSize,
          file: createReadStream(filePath, { start, end }),
        },
      }, opt),
      { identity, signal },
    );
  }

  const finishRes = await core.client.call(
    (sdk, opt) => sdk.drive.v1.file.uploadFinish({
      data: { upload_id: uploadId, block_num: blockNum },
    }, opt),
    { identity, signal },
  );
  const finish = finishRes?.data ?? finishRes ?? {};
  return {
    fileToken: finish.file_token ?? '',
    version: finish.version ?? finish.data_version ?? '',
    url: finish.url ?? '',
    chunked: true,
    blockNum,
    raw: finish,
  };
}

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

export function createDocsTool({ core, harness = null }) {
  return defineFeishuTool({
    name: 'feishu_docs',
    description: '统一飞书云文档（docs_ai/v1）、知识库（Wiki）与云空间（Drive）工具：读/建/原子改文档与查历史（fetch/create/update/history）、搜索文档与知识库（search）、列目录/空间/节点（list）、查元数据（inspect）、建目录/移动/重命名/删除（mkdir/move/rename/delete）、上传/下载/原地覆盖及导入导出任务。只读会话自动拦截写操作。',
    timeoutMs: 60_000,
    isConcurrencySafe: (args) => READ_ACTIONS.has(args?.action),
    presentCall: (args) => {
      const action = args?.action ?? '';
      const kind = action === 'search' || action === 'list'
        ? 'search'
        : (READ_ACTIONS.has(action) ? 'read' : 'edit');
      const detail = args?.title || args?.query || args?.doc || args?.target || args?.name || '';
      return { card: 'generic', kind, title: `飞书文档与云盘（${action}${detail ? `：${detail}` : ''}）` };
    },
    errorContext: (args) => ({
      brand: core.configStore.app?.brand,
      appId: core.configStore.app?.appId,
      identity: args?.action === 'search'
        ? 'user'
        : core.client.resolveIdentity(args?.identity, { defaultIdentity: 'user' }),
    }),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        identity: { type: 'string', enum: ['auto', 'bot', 'user'], default: 'auto', description: '调用身份，默认 auto（已授权优先 user）。' },
        action: {
          type: 'string',
          enum: [
            'fetch', 'create', 'update', 'history',
            'search', 'list', 'inspect',
            'mkdir', 'move', 'rename', 'delete',
            'upload', 'download', 'replace',
            'import', 'export', 'task',
          ],
          description: '文档/云盘/知识库操作类型。',
        },
        // Online doc (docs_ai/v1) params
        doc: { type: 'string', description: '云文档链接（支持 /docx/、/wiki/ 与 #share-xxx 选区）或 token。' },
        format: { type: 'string', enum: ['markdown', 'xml'], default: 'markdown', description: '文档内容格式，默认 markdown。' },
        readMode: { type: 'string', enum: ['full', 'outline', 'section', 'range', 'keyword'], default: 'full', description: 'fetch 读取模式，默认 full（含 #share-xxx 自动 range）。' },
        detail: { type: 'string', enum: ['simple', 'with-ids', 'full'], default: 'simple', description: 'fetch 细节档位：simple / with-ids / full。' },
        startBlockId: { type: 'string', description: 'section/range/block_replace/block_delete 的起始 block_id。' },
        endBlockId: { type: 'string', description: 'range/block_replace/block_delete 的结束 block_id。' },
        keyword: { type: 'string', description: 'readMode=keyword 时的检索关键词。' },
        maxDepth: { type: 'integer', description: 'readMode=outline 时的最大标题深度。' },
        includeComments: { type: 'boolean', default: true, description: 'fetch 时是否附带评论，默认 true。' },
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
        blockId: { type: 'string', description: '目标块 ID（"0" 文档头，"-1" 文档尾）。' },
        srcBlockIds: { type: 'array', items: { type: 'string' }, description: 'block_move_after / block_copy_insert_after 的源 block_id 数组。' },
        revisionId: { type: 'integer', description: '乐观锁版本号（可选）。' },
        // Drive & Wiki params
        target: { type: 'string', description: '资源链接或 token（/wiki/、/drive/folder/、/file/、my_library 或 space_id）。' },
        targetType: { type: 'string', description: '资源类型（file/docx/folder/sheet/bitable/mindnote/slides/wiki/markdown 等）。' },
        destination: { type: 'string', description: '目标文件夹 token/链接、目标 Wiki 父节点 token/链接，或 drive_root（移出 Wiki 到云盘根目录）。' },
        destinationType: { type: 'string', enum: ['folder', 'wiki'], description: '目标容器类型（传入裸 token 时区分云盘 folder 还是知识库 wiki 节点）。' },
        spaceId: { type: 'string', description: 'Wiki 知识空间 ID（含 my_library）。' },
        apply: { type: 'boolean', description: 'move 迁入知识库（move_docs_to_wiki）无直接权限时是否提交申请。' },
        name: { type: 'string', description: '名称（mkdir/rename/upload/import 时使用）。' },
        query: { type: 'string', description: 'search 搜索关键词。' },
        docTypes: { type: 'array', items: { type: 'string' }, description: 'search 过滤文档类型数组（DOCX/SHEET/BITABLE/FILE/WIKI 等）。' },
        localPath: { type: 'string', description: '本地文件路径（upload/download/replace 时使用，受沙箱校验；>20MB 自动分片上传）。' },
        fileExtension: { type: 'string', description: 'export/import 目标扩展名（docx/pdf/xlsx/markdown/csv）。' },
        taskId: { type: 'string', description: '异步任务 ID（task 时必填）。' },
        taskKind: { type: 'string', enum: ['drive', 'wiki', 'import', 'export'], default: 'drive', description: 'task 类别，默认 drive。' },
        taskType: { type: 'string', enum: ['move', 'move_wiki_to_docs'], default: 'move', description: 'taskKind=wiki 时的任务类型，默认 move。' },
        limit: { type: 'integer', default: 20, description: '返回条数上限，默认 20。' },
        pageToken: { type: 'string', description: '分页游标。' },
        confirm: { type: 'boolean', description: '高风险 delete 操作必须显式传 true。' },
      },
      required: ['action'],
    },
    async execute(args, context) {
      const env = await resolveToolEnv(context, harness);
      const identity = resolveActionIdentity(core, args.identity, { defaultIdentity: 'user' });
      const format = args.format ?? 'markdown';
      const limit = Math.min(50, Math.max(1, args.limit ?? 20));
      const docRefInput = args.doc || args.target;

      // ==================== ONLINE DOCS (docs_ai/v1) ====================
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
        const res = await core.client.request({
          method: 'POST',
          path: '/open-apis/docs_ai/v1/documents',
          data: {
            format,
            content: bodyContent,
            extra_param: { open_create_async: true },
            ...(args.parentToken ? { parent_token: args.parentToken } : {}),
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

      // ==================== DRIVE & WIKI READ ====================
      if (args.action === 'search') {
        if (!args.query?.trim()) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'search 需要提供 query' });
        const searchIdentity = resolveActionIdentity(core, args.identity, { requireUser: true });
        const res = await core.client.request({
          method: 'POST',
          path: '/open-apis/search/v2/doc_wiki/search',
          data: {
            query: args.query.trim(),
            page_size: limit,
            ...(args.pageToken ? { page_token: args.pageToken } : {}),
            ...(Array.isArray(args.docTypes) && args.docTypes.length ? { doc_filter: { doc_types: args.docTypes } } : {}),
          },
          identity: searchIdentity,
          signal: env.signal,
        });
        return renderToolResult({ ok: true, action: 'search', identity: searchIdentity, ...(res?.data ?? {}) });
      }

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
            spaceId = await resolveSpaceId(core, 'my_library', { identity: args.identity, signal: env.signal });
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

      if (args.action === 'inspect') {
        if (!docRefInput) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'inspect 需要提供 target 或 doc' });
        const ref = parseFeishuResourceRef(docRefInput);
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

      if (args.action === 'task') {
        if (!args.taskId) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'task 需要 taskId' });
        const kind = args.taskKind ?? 'drive';
        let path;
        let params;
        if (kind === 'wiki') {
          path = `/open-apis/wiki/v2/tasks/${encodeURIComponent(args.taskId)}`;
          params = { task_type: args.taskType || 'move' };
        } else if (kind === 'import') {
          path = `/open-apis/drive/v1/import_tasks/${encodeURIComponent(args.taskId)}`;
        } else if (kind === 'export') {
          path = `/open-apis/drive/v1/export_tasks/${encodeURIComponent(args.taskId)}`;
          params = args.target ? { token: parseFeishuResourceRef(args.target).token } : undefined;
        } else {
          path = '/open-apis/drive/v1/files/task_check';
          params = { task_id: args.taskId };
        }
        const res = await core.client.request({ method: 'GET', path, params, identity, signal: env.signal });
        return renderToolResult({ ok: true, action: 'task', taskKind: kind, identity, ...(res?.data ?? {}) });
      }

      // ==================== DRIVE & WIKI WRITE ====================
      if (args.action === 'mkdir') {
        assertWriteAllowed(env, 'feishu_docs.mkdir');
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

      if (args.action === 'move') {
        assertWriteAllowed(env, 'feishu_docs.move');
        if (!docRefInput || (!args.destination && !args.spaceId)) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'move 需要 target，以及 destination 或 spaceId' });
        }
        const ref = parseFeishuResourceRef(docRefInput);
        const isDriveRoot = args.destination === 'drive_root';
        const dest = args.destination && !isDriveRoot ? parseFeishuResourceRef(args.destination) : null;
        const sourceIsWiki = ref.kind === 'wiki' || args.targetType === 'wiki';

        // 1. Wiki node -> Drive folder or personal-space root (`move_wiki_to_docs`)
        if (sourceIsWiki && !args.spaceId && (isDriveRoot || dest?.kind === 'folder' || args.destinationType === 'folder')) {
          const folderToken = isDriveRoot ? '' : (dest?.token ?? '');
          const res = await core.client.request({
            method: 'POST',
            path: `/open-apis/wiki/v2/nodes/${encodeURIComponent(ref.token)}/move_wiki_to_docs`,
            data: folderToken ? { folder_token: folderToken } : {},
            identity,
            signal: env.signal,
          });
          const taskId = res?.data?.task_id;
          const polled = taskId
            ? await pollWikiTask(core, taskId, { taskType: 'move_wiki_to_docs', identity, signal: env.signal })
            : { ready: false };
          return renderToolResult(
            { ok: true, action: 'move', kind: 'wiki_to_drive', identity, nodeToken: ref.token, folderToken, ...(taskId ? { taskId } : {}), ...polled },
            polled.ready ? `已将知识库节点 ${ref.token} 移出至云空间` : `已提交移出知识库任务 ${taskId || ''}`.trim(),
          );
        }

        // 2. Wiki node -> Wiki node / cross-space (`nodes/:node_token/move`)
        if (sourceIsWiki) {
          const { node: srcNode } = await resolveWikiNode(core, docRefInput, { identity, signal: env.signal });
          const sourceSpaceId = srcNode?.space_id;
          const sourceNodeToken = srcNode?.node_token || ref.token;
          if (!sourceSpaceId) {
            throw new FeishuError({ type: 'api', subtype: 'wiki_space_not_found', message: `无法解析源节点所属知识空间: ${ref.token}` });
          }
          let targetSpaceId = args.spaceId ? await resolveSpaceId(core, args.spaceId, { identity, signal: env.signal }) : '';
          let targetParentToken = '';
          if (dest?.kind === 'wiki_space') {
            if (!targetSpaceId) targetSpaceId = await resolveSpaceId(core, dest.token, { identity, signal: env.signal });
          } else if (dest) {
            const { node: parentNode } = await resolveWikiNode(core, args.destination, { identity, signal: env.signal });
            targetParentToken = parentNode?.node_token || dest.token;
            if (!targetSpaceId && parentNode?.space_id) targetSpaceId = parentNode.space_id;
          }
          const res = await core.client.request({
            method: 'POST',
            path: `/open-apis/wiki/v2/spaces/${encodeURIComponent(sourceSpaceId)}/nodes/${encodeURIComponent(sourceNodeToken)}/move`,
            data: {
              ...(targetParentToken ? { target_parent_token: targetParentToken } : {}),
              ...(targetSpaceId ? { target_space_id: targetSpaceId } : {}),
            },
            identity,
            signal: env.signal,
          });
          return renderToolResult(
            { ok: true, action: 'move', kind: 'wiki', identity, sourceSpaceId, ...(targetSpaceId ? { targetSpaceId } : {}), ...(res?.data ?? {}) },
            `已移动知识库节点 ${sourceNodeToken}`,
          );
        }

        // 3. Drive file/document -> Wiki (`move_docs_to_wiki`)
        const destIsWiki = Boolean(args.spaceId) || dest?.kind === 'wiki' || dest?.kind === 'wiki_space' || args.destinationType === 'wiki';
        if (destIsWiki) {
          const objType = args.targetType || (ref.kind === 'auto' ? 'file' : ref.kind);
          let targetSpaceId = args.spaceId || '';
          let parentWikiToken = '';
          if (dest?.kind === 'wiki_space') {
            if (!targetSpaceId) targetSpaceId = dest.token;
          } else if (dest) {
            parentWikiToken = dest.token;
            if (!targetSpaceId) {
              const { node: parentNode } = await resolveWikiNode(core, args.destination, { identity, signal: env.signal });
              targetSpaceId = parentNode?.space_id || '';
              if (parentNode?.node_token) parentWikiToken = parentNode.node_token;
            }
          }
          if (!targetSpaceId) {
            throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: '迁入知识库需要提供 spaceId 或有效的 Wiki 目标父节点' });
          }
          const moved = await moveDocsToWiki(core, {
            spaceId: targetSpaceId,
            objType,
            objToken: ref.token,
            parentWikiToken,
            apply: args.apply === true,
            identity,
            signal: env.signal,
          });
          return renderToolResult(
            { ok: true, action: 'move', kind: 'docs_to_wiki', identity, ...moved },
            moved.wikiToken
              ? `已将 ${objType} (${ref.token}) 迁入知识库（node_token=${moved.wikiToken}）`
              : (moved.applied ? `已提交 ${ref.token} 迁入知识库申请` : `已提交 ${ref.token} 迁入知识库任务`),
          );
        }

        // 4. Drive -> Drive folder
        const res = await core.client.request({
          method: 'POST',
          path: `/open-apis/drive/v1/files/${encodeURIComponent(ref.token)}/move`,
          data: { type: args.targetType || (ref.kind === 'auto' ? 'file' : ref.kind), folder_token: dest.token },
          identity,
          signal: env.signal,
        });
        return renderToolResult({ ok: true, action: 'move', kind: 'drive', identity, ...(res?.data ?? {}) });
      }

      if (args.action === 'rename') {
        assertWriteAllowed(env, 'feishu_docs.rename');
        if (!docRefInput || !args.name) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'rename 需要 target 与 name' });
        }
        const ref = parseFeishuResourceRef(docRefInput);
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

      if (args.action === 'delete') {
        assertWriteAllowed(env, 'feishu_docs.delete');
        if (!docRefInput) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'delete 需要 target' });
        if (args.confirm !== true) {
          throw new FeishuError({
            type: 'confirmation',
            subtype: 'confirmation_required',
            message: `高风险删除操作需用户确认：将删除目标 "${docRefInput}"。请先向用户确认，同意后再传入 confirm: true 执行。`,
            retryable: false,
            hint: 'Add confirm: true after obtaining explicit user confirmation.',
          });
        }
        const ref = parseFeishuResourceRef(docRefInput);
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

      if (args.action === 'download') {
        if (!docRefInput || !args.localPath) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'download 需要 target 与 localPath' });
        }
        const ref = parseFeishuResourceRef(docRefInput);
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

      if (args.action === 'upload' || args.action === 'replace') {
        assertWriteAllowed(env, `feishu_docs.${args.action}`);
        if (!args.localPath) throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: `${args.action} 需要 localPath` });
        const checked = await assertReadableFile(args.localPath, {
          workspaceDir: env.cwd || null,
          sandboxMode: env.sandboxMode,
          maxBytes: MAX_UPLOAD_MULTIPART_BYTES,
        });
        const fileName = args.name || basename(checked.path);
        const destRef = args.destination ? parseFeishuResourceRef(args.destination) : null;
        const replaceToken = args.action === 'replace' && docRefInput ? parseFeishuResourceRef(docRefInput).token : '';
        if (args.action === 'replace' && !replaceToken) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'replace 需要提供原文件 target' });
        }

        // Uploading to a specific Wiki node uses parent_type="wiki" directly (1-step).
        // Uploading to a Wiki space root (spaceId / my_library with no parent node) uploads to Drive first,
        // then moves the file into the Wiki space root via move_docs_to_wiki (2-step).
        const isWikiNodeDest = Boolean(
          destRef?.kind === 'wiki'
          || (destRef && args.destinationType === 'wiki')
          || (destRef && destRef.kind !== 'folder' && destRef.kind !== 'wiki_space' && args.spaceId && args.destinationType !== 'folder'),
        );
        const wikiRootSpaceId = args.action === 'upload' && !isWikiNodeDest
          ? (destRef?.kind === 'wiki_space' ? destRef.token : (args.spaceId || ''))
          : '';
        // Resolve spaceId (including my_library user-only check) BEFORE uploading so failures leave no orphan Drive files.
        const resolvedWikiRootSpaceId = wikiRootSpaceId
          ? await resolveSpaceId(core, wikiRootSpaceId, { identity: args.identity, signal: env.signal })
          : '';

        const parentType = isWikiNodeDest ? 'wiki' : 'explorer';
        const parentNode = isWikiNodeDest
          ? destRef.token
          : (resolvedWikiRootSpaceId ? '' : (destRef?.token ?? ''));

        const uploaded = await uploadFileBytes(core, {
          filePath: checked.path,
          fileName,
          fileSize: checked.size,
          parentType,
          parentNode,
          replaceToken,
          identity,
          signal: env.signal,
        });

        const url = uploaded.url || await fetchDriveMetaUrl(core, uploaded.fileToken, 'file', { identity, signal: env.signal });
        const autoGranted = args.action === 'upload'
          ? await autoGrantOwnerDrivePerm(core, uploaded.fileToken, 'file', { identity, signal: env.signal })
          : false;

        let wikiMove = null;
        if (resolvedWikiRootSpaceId && uploaded.fileToken) {
          wikiMove = await moveDocsToWiki(core, {
            spaceId: resolvedWikiRootSpaceId,
            objType: 'file',
            objToken: uploaded.fileToken,
            apply: args.apply === true,
            identity,
            signal: env.signal,
          });
        }

        return renderToolResult(
          {
            ok: true,
            action: args.action,
            identity,
            fileName,
            bytes: checked.size,
            parentType,
            ...(parentNode ? { parentNode } : {}),
            file_token: uploaded.fileToken,
            fileToken: uploaded.fileToken,
            ...(uploaded.version ? { version: uploaded.version } : {}),
            ...(url ? { url } : {}),
            ...(uploaded.chunked ? { chunked: true, blockNum: uploaded.blockNum } : {}),
            ...(args.action === 'upload' ? { autoGranted } : {}),
            ...(wikiMove ? { wiki: wikiMove, ...(wikiMove.wikiToken ? { wikiToken: wikiMove.wikiToken } : {}) } : {}),
          },
          wikiMove?.wikiToken
            ? `已上传 ${fileName} 并挂载到知识库（node_token=${wikiMove.wikiToken}）`
            : (parentType === 'wiki'
              ? `已将 ${fileName} 直接上传到知识库节点 ${parentNode} 下（file_token=${uploaded.fileToken}）`
              : `已${args.action === 'replace' ? '覆盖' : '上传'} ${fileName}（file_token=${uploaded.fileToken}）`),
        );
      }

      if (args.action === 'import') {
        assertWriteAllowed(env, 'feishu_docs.import');
        if (!docRefInput || !args.fileExtension) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'import 需要已上传文件 token (target) 与 fileExtension' });
        }
        const ref = parseFeishuResourceRef(docRefInput);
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
        assertWriteAllowed(env, 'feishu_docs.export');
        if (!docRefInput || !args.fileExtension) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'export 需要 target 与 fileExtension' });
        }
        const ref = parseFeishuResourceRef(docRefInput);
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
    },
  });
}
