/**
 * Layer 2 · `feishu_docs` — Unified Feishu Online Docs (`docs_ai/v1`), Drive, native `.md` & Wiki tool.
 *
 * Read actions (allowed in read-only sessions):
 * - `fetch`, `history`, `search`, `list`, `inspect`, `task`
 *
 * Write actions (blocked in read-only sessions and suspended avatar auto turns):
 * - `create`, `update`, `mkdir`, `move`, `rename`, `delete` (+ confirm: true),
 *   `upload`, `replace`, `download` (sandbox write check), `import`, `export`
 */
import {
  assertNotControlSession,
  assertWriteAllowed,
  defineFeishuTool,
  resolveActionIdentity,
  resolveErrorIdentity,
  resolveToolEnv,
} from './contract.js';
import { executeOnlineDocAction } from './docs-content.js';
import { executeDriveWikiAction } from './docs-drive.js';
import { renderAvatarBlockedResult } from './im.js';

const READ_ACTIONS = new Set(['fetch', 'history', 'search', 'list', 'inspect', 'task']);

export function createDocsTool({ core, harness = null, avatarSendTracker = null, isControlAgent = null }) {
  return defineFeishuTool({
    name: 'feishu_docs',
    description: '统一飞书云文档（docs_ai/v1）、知识库（Wiki）与云空间（Drive）工具：读/建/原子改文档与查历史（fetch/create/update/history）、搜索文档与知识库（search）、列目录/空间/节点（list）、查元数据（inspect）、建目录/移动/重命名/删除（mkdir/move/rename/delete）、上传/下载/原地覆盖及导入导出任务。仅支持个人用户身份（user）调用；只读会话自动拦截写操作。',
    // Raised to 5 min so >20MB multipart uploads are never prematurely killed.
    timeoutMs: 300_000,
    isConcurrencySafe: (args) => READ_ACTIONS.has(args?.action),
    beforeExecute: (args, context) => {
      assertNotControlSession(context, {
        isControlAgent,
        avatarSendTracker,
        toolName: 'feishu_docs',
      });
      if (args?.identity === 'bot') {
        resolveActionIdentity(core, args.identity, { requireUser: true });
      }
    },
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
      identity: resolveErrorIdentity(args?.identity, { requireUser: true }),
    }),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        identity: { type: 'string', enum: ['auto', 'user'], default: 'auto', description: '调用身份：仅支持个人用户身份（auto 默认走 user，未授权直接报错不静默降级）。' },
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
        parentToken: { type: 'string', description: 'create 时的父文件夹或知识库节点 token/链接。' },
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
        fileExtension: { type: 'string', description: 'export/import 目标扩展名（导入 Markdown 用 md；常用如 docx/pdf/xlsx/md/html/csv）。' },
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
      if (!READ_ACTIONS.has(args.action)) {
        if (args.action !== 'download') {
          assertWriteAllowed(env, `feishu_docs.${args.action}`);
        }
        if (typeof avatarSendTracker?.guardAvatarOutbound === 'function') {
          const check = await avatarSendTracker.guardAvatarOutbound(context?.agent?.session, { preflight: false });
          if (check && check.allowed === false) {
            return renderAvatarBlockedResult(
              check,
              { action: args.action },
              args.action === 'download' ? '下载' : '写操作',
            );
          }
        }
      }
      const identity = resolveActionIdentity(core, args.identity, { requireUser: true });
      const format = args.format ?? 'markdown';
      const limit = Math.min(50, Math.max(1, args.limit ?? 20));
      const docRefInput = args.doc || args.target;

      const onlineResult = await executeOnlineDocAction({ core, args, env, identity, format, docRefInput });
      if (onlineResult) return onlineResult;

      return executeDriveWikiAction({ core, args, env, identity, limit, docRefInput });
    },
  });
}
