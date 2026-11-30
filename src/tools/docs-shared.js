/**
 * Shared Drive/Wiki/Docs helpers for `feishu_docs`.
 */
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { randomBytes } from 'node:crypto';
import { FeishuError } from '../core/errors.js';
import { parseFeishuResourceRef, resolveActionIdentity } from './contract.js';

export const MAX_UPLOAD_ALL_BYTES = 20 * 1024 * 1024;
export const MAX_UPLOAD_MULTIPART_BYTES = 500 * 1024 * 1024;
export const WIKI_MOVE_OBJ_TYPES = new Set(['doc', 'docx', 'sheet', 'bitable', 'mindnote', 'file', 'slides']);

export async function resolveSpaceId(core, rawSpaceId, { identity, signal }) {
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

export async function resolveWikiNode(core, tokenOrUrl, { identity, signal }) {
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

export async function resolveDocToken(core, docInput, { identity, signal }) {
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

export async function fetchDriveMetaUrl(core, token, docType, { identity, signal }) {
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

export async function autoGrantOwnerDrivePerm(core, token, type, { identity, signal }) {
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

export async function pollWikiTask(core, taskId, { taskType = 'move', identity, signal, maxPolls = 15, intervalMs = 1_500 }) {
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

export async function moveDocsToWiki(core, {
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

export async function uploadFileBytes(core, {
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

export async function writeAtomic(readable, destPath) {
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
