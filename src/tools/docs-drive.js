/**
 * Drive & Wiki action handlers for `feishu_docs`:
 *   search, list, inspect, task, mkdir, move, rename, delete, download, upload, replace, import, export
 */
import { basename } from 'node:path';
import { assertReadableFile, assertWritableFile } from '../core/sandbox.js';
import { FeishuError } from '../core/errors.js';
import {
  assertWriteAllowed,
  parseFeishuResourceRef,
  renderToolResult,
  resolveActionIdentity,
} from './contract.js';
import {
  MAX_UPLOAD_MULTIPART_BYTES,
  autoGrantOwnerDrivePerm,
  fetchDriveMetaUrl,
  moveDocsToWiki,
  pollWikiTask,
  resolveSpaceId,
  resolveWikiNode,
  uploadFileBytes,
  writeAtomic,
} from './docs-shared.js';

export async function executeDriveWikiAction({ core, args, env, identity, limit, docRefInput }) {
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

    // 4. Drive -> Drive folder (or personal-space root via `drive_root`)
    const targetFolderToken = isDriveRoot ? '' : (dest?.token ?? '');
    const res = await core.client.request({
      method: 'POST',
      path: `/open-apis/drive/v1/files/${encodeURIComponent(ref.token)}/move`,
      data: { type: args.targetType || (ref.kind === 'auto' ? 'file' : ref.kind), folder_token: targetFolderToken },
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
    if (ref.kind === 'wiki' || args.targetType === 'wiki') {
      let spaceId = args.spaceId ? await resolveSpaceId(core, args.spaceId, { identity, signal: env.signal }) : '';
      let nodeToken = ref.token;
      if (!spaceId) {
        const { node } = await resolveWikiNode(core, docRefInput, { identity, signal: env.signal });
        spaceId = node?.space_id || '';
        nodeToken = node?.node_token || ref.token;
      }
      if (!spaceId) {
        throw new FeishuError({ type: 'api', subtype: 'wiki_space_not_found', message: `无法解析知识库节点所属空间: ${ref.token}` });
      }
      const res = await core.client.request({
        method: 'POST',
        path: `/open-apis/wiki/v2/spaces/${encodeURIComponent(spaceId)}/nodes/${encodeURIComponent(nodeToken)}/update_title`,
        data: { title: args.name },
        identity,
        signal: env.signal,
      });
      return renderToolResult({ ok: true, action: 'rename', kind: 'wiki', spaceId, nodeToken, identity, ...(res?.data ?? {}) });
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

    const isWikiNodeDest = Boolean(
      destRef?.kind === 'wiki'
      || (destRef && args.destinationType === 'wiki')
      || (destRef && destRef.kind !== 'folder' && destRef.kind !== 'wiki_space' && args.spaceId && args.destinationType !== 'folder'),
    );
    const wikiRootSpaceId = args.action === 'upload' && !isWikiNodeDest
      ? (destRef?.kind === 'wiki_space' ? destRef.token : (args.spaceId || ''))
      : '';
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
        point: { mount_type: 1, mount_key: args.destination ? parseFeishuResourceRef(args.destination).token : '' },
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

  return null;
}
