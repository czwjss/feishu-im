/**
 * Layer 2 · `feishu_api` — Universal OpenAPI tool aligned with `lark-cli api`.
 *
 * Unlocks all 21 aligned Feishu domains (Calendar, Bitable/Base, Sheets, Task,
 * Approval, Mail, Minutes, VC, OKR, Slides, Attendance, etc.) with automatic
 * session read-only guard on non-GET mutations and confirmation gate on DELETE.
 */
import { normalizeOpenApiPath } from '../core/client.js';
import { FeishuError } from '../core/errors.js';
import { assertWriteAllowed, defineFeishuTool, renderToolResult, resolveToolEnv } from './contract.js';

const READ_ONLY_POST_PATHS = [
  /^\/open-apis\/calendar\/v4\/calendars\/primary$/,
  /^\/open-apis\/calendar\/v4\/freebusy\/list$/,
  /^\/open-apis\/bitable\/v1\/apps\/[^/]+\/tables\/[^/]+\/records\/search$/,
  /^\/open-apis\/vc\/v1\/rooms\/search$/,
  /^\/open-apis\/search\/v2\/doc_wiki\/search$/,
  /^\/open-apis\/drive\/v1\/metas\/batch_query$/,
  /^\/open-apis\/contact\/v3\/(?:users|departments)\/search$/,
  /^\/open-apis\/contact\/v3\/users\/batch_get_id$/,
  /^\/open-apis\/im\/v1\/messages\/search$/,
  /^\/open-apis\/im\/v2\/chats\/search$/,
  /^\/open-apis\/im\/v1\/chat_p2p\/batch_query$/,
  /^\/open-apis\/im\/v1\/chats\/batch_query$/,
  /^\/open-apis\/approval\/v4\/instances\/query$/,
  /^\/open-apis\/approval\/v4\/tasks\/search$/,
  /^\/open-apis\/mail\/v1\/user_mailboxes\/[^/]+\/messages\/batch_get$/,
];

export function isReadOnlyApiCall(method, path) {
  const upper = String(method ?? 'GET').toUpperCase();
  if (upper === 'GET') return true;
  if (upper !== 'POST' || typeof path !== 'string' || !path.trim()) return false;
  try {
    const cleanPath = normalizeOpenApiPath(path).split('?')[0].replace(/\/+$/, '');
    return READ_ONLY_POST_PATHS.some((re) => re.test(cleanPath));
  } catch {
    return false;
  }
}

export function createRawApiTool({ core, harness = null }) {
  return defineFeishuTool({
    name: 'feishu_api',
    description: '飞书 OpenAPI 通用工具：调用全部 21 域的任意 /open-apis/* 接口（日历、多维表格、表格、任务、审批、邮箱、妙记、会议等），自动注入 bot/user Token、处理 429 退避与分页。只读会话仅允许 GET 及明确只读的查询接口。',
    timeoutMs: 60_000,
    isConcurrencySafe: (args) => isReadOnlyApiCall(args?.method, args?.path),
    presentCall: (args) => {
      const method = String(args?.method ?? 'GET').toUpperCase();
      return {
        card: 'generic',
        kind: isReadOnlyApiCall(method, args?.path) ? 'read' : 'other',
        title: `调用飞书 API（${method} ${args?.path ?? ''}）`,
      };
    },
    errorContext: (args) => ({
      brand: core.configStore.app?.brand,
      appId: core.configStore.app?.appId,
      identity: core.client.resolveIdentity(args?.identity),
    }),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        identity: { type: 'string', enum: ['auto', 'bot', 'user'], default: 'auto', description: '调用身份：auto / bot / user。' },
        method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], default: 'GET', description: 'HTTP 方法，默认 GET。' },
        path: { type: 'string', description: '相对 OpenAPI 路径（自动补 /open-apis/ 前缀，如 calendar/v4/calendars）。' },
        params: { type: 'object', additionalProperties: true, description: '可选 URL 查询参数对象。' },
        body: { type: 'object', additionalProperties: true, description: '可选 JSON 请求体对象。' },
        pageAll: { type: 'boolean', description: '是否自动按 page_token 翻页收集所有 items（仅标准列表接口）。' },
        maxPages: { type: 'integer', default: 10, description: 'pageAll 最大翻页数，1–20，默认 10。' },
        confirm: { type: 'boolean', description: 'DELETE 请求必须经用户确认后显式传 true。' },
      },
      required: ['path'],
    },
    async execute(args, context) {
      const method = (args.method ?? 'GET').toUpperCase();
      const identity = core.client.resolveIdentity(args.identity);
      const env = await resolveToolEnv(context, harness);

      if (!isReadOnlyApiCall(method, args.path)) {
        assertWriteAllowed(env, `feishu_api ${method} ${args.path}`);
      }

      if (method === 'DELETE' && args.confirm !== true) {
        throw new FeishuError({
          type: 'confirmation',
          subtype: 'confirmation_required',
          message: `高风险 DELETE 调用需用户确认：DELETE ${args.path}。请先向用户确认，同意后再传入 confirm: true。`,
          retryable: false,
          hint: 'Add confirm: true after obtaining explicit user confirmation.',
        });
      }

      if (args.pageAll) {
        const maxPages = Math.min(20, Math.max(1, args.maxPages ?? 10));
        const paged = await core.client.requestAllPages({
          method,
          path: args.path,
          params: args.params ?? {},
          data: args.body,
          identity,
          maxPages,
          signal: env.signal,
        });
        return renderToolResult({ ok: true, identity, method, path: args.path, ...paged });
      }

      const res = await core.client.request({
        method,
        path: args.path,
        params: args.params,
        data: args.body,
        identity,
        signal: env.signal,
      });
      return renderToolResult({ ok: true, identity, method, path: args.path, data: res?.data ?? res });
    },
  });
}
