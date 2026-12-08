/**
 * Layer 2 · `feishu_api` — Universal OpenAPI tool aligned with `lark-cli api`.
 *
 * Unlocks all 21 aligned Feishu domains (Calendar, Bitable/Base, Sheets, Task,
 * Approval, Mail, Minutes, VC, OKR, Slides, Attendance, etc.) with automatic
 * session read-only guard on non-GET mutations, avatar auto-turn outbound/suspend
 * guards (Option A for IM message writes), and confirmation gate on DELETE.
 */
import { normalizeOpenApiPath } from '../core/client.js';
import { FeishuError } from '../core/errors.js';
import { extractInteractiveCardText, extractMessageContent, stripCardImagePlaceholders } from '../core/message-codec.js';
import {
  assertNotControlSession,
  assertWriteAllowed,
  defineFeishuTool,
  renderToolResult,
  resolveActionIdentity,
  resolveErrorIdentity,
  resolveToolEnv,
} from './contract.js';
import {
  executeWithAvatarOutboundGuard,
  isAvatarAutoTurnSession,
  isDefinitePreDeliveryReject,
  renderAvatarBlockedResult,
  resolveP2pChatIdByOpenId,
} from './im.js';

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
  /^\/open-apis\/im\/v1\/messages\/reactions\/batch_query$/,
  /^\/open-apis\/im\/v2\/chats\/search$/,
  /^\/open-apis\/im\/v1\/chat_p2p\/batch_query$/,
  /^\/open-apis\/im\/v1\/chats\/batch_query$/,
  /^\/open-apis\/approval\/v4\/instances\/query$/,
  /^\/open-apis\/approval\/v4\/tasks\/search$/,
  /^\/open-apis\/mail\/v1\/user_mailboxes\/[^/]+\/messages\/batch_get$/,
];

const IM_MESSAGE_WRITE_PATHS = [
  /^\/open-apis\/im\/v1\/messages(?:\/.*)?$/,
  /^\/open-apis\/im\/v1\/threads\/[^/]+\/forward$/,
  /^\/open-apis\/im\/v1\/batch_messages(?:\/.*)?$/,
  /^\/open-apis\/message\/v4\/batch_send$/,
];

const IM_MESSAGE_CREATE_POST_PATHS = [
  /^\/open-apis\/im\/v1\/messages$/,
  /^\/open-apis\/im\/v1\/messages\/[^/]+\/reply$/,
  /^\/open-apis\/im\/v1\/messages\/[^/]+\/forward$/,
  /^\/open-apis\/im\/v1\/messages\/merge_forward$/,
  /^\/open-apis\/im\/v1\/threads\/[^/]+\/forward$/,
];

function cleanOpenApiPath(path) {
  const base = normalizeOpenApiPath(path).split(/[?#]/)[0].replace(/\/{2,}/g, '/').replace(/\/+$/, '');
  try {
    return decodeURIComponent(base).replace(/\/{2,}/g, '/').replace(/\/+$/, '');
  } catch {
    return base;
  }
}

function feishuImSuggestionFor(method, cleanPath) {
  if (method === 'POST' && /^\/open-apis\/im\/v1\/messages$/.test(cleanPath)) return 'action="send"';
  if (method === 'POST' && /^\/open-apis\/im\/v1\/messages\/[^/]+\/reply$/.test(cleanPath)) return 'action="send", replyToMessageId="..."';
  if (method === 'DELETE' && /^\/open-apis\/im\/v1\/messages\/[^/]+$/.test(cleanPath)) return 'action="recall"';
  if (method === 'POST' && /^\/open-apis\/im\/v1\/messages\/[^/]+\/reactions$/.test(cleanPath)) return 'action="react"';
  if (method === 'DELETE' && /^\/open-apis\/im\/v1\/messages\/[^/]+\/reactions\/[^/]+$/.test(cleanPath)) return 'action="unreact"';
  return null;
}

function isImMessageWritePath(cleanPath) {
  return IM_MESSAGE_WRITE_PATHS.some((re) => re.test(cleanPath));
}

function isImMessageCreateCall(method, cleanPath) {
  return method === 'POST' && IM_MESSAGE_CREATE_POST_PATHS.some((re) => re.test(cleanPath));
}

function extractReceiveTarget(path, params, body) {
  const withoutHash = typeof path === 'string' ? path.split('#')[0] : '';
  const queryIdx = withoutHash.indexOf('?');
  const queryType = queryIdx >= 0 ? (new URLSearchParams(withoutHash.slice(queryIdx + 1)).get('receive_id_type') ?? '') : '';
  const receiveIdType = String(params?.receive_id_type ?? body?.receive_id_type ?? queryType).trim();
  const receiveId = typeof body?.receive_id === 'string' ? body.receive_id.trim() : '';
  return { receiveIdType, receiveId };
}

function buildRawApiAmbiguousPayload(body, elapsedMs) {
  if (!body || typeof body !== 'object') return null;
  const msgType = typeof body.msg_type === 'string' ? body.msg_type.trim().toLowerCase() : '';
  if (!msgType) return null;
  const rawContent = typeof body.content === 'string'
    ? body.content
    : (body.content && typeof body.content === 'object' ? JSON.stringify(body.content) : '');
  if (!rawContent) return null;
  if (msgType === 'interactive') {
    let parsedCard = null;
    try { parsedCard = typeof body.content === 'object' ? body.content : JSON.parse(rawContent); } catch {}
    if (!parsedCard || typeof parsedCard !== 'object') return null;
    const imageKeys = [];
    const rawText = extractInteractiveCardText(parsedCard, '', 1200, { imageKeys, includeKeys: false });
    const dedupImageKeys = [...new Set(imageKeys)];
    const cleanText = stripCardImagePlaceholders(rawText);
    if (!cleanText && !dedupImageKeys.length) return null;
    return {
      elapsedMs,
      msgType: 'interactive',
      text: cleanText,
      ...(dedupImageKeys.length ? { imageKey: dedupImageKeys[0], imageKeys: dedupImageKeys } : {}),
    };
  }
  const { text, imageKeys, fileKey } = extractMessageContent({
    msg_type: msgType,
    body: { content: rawContent },
  });
  if (msgType === 'image') {
    return imageKeys.length ? { elapsedMs, msgType: 'image', imageKey: imageKeys[0], imageKeys, text: '' } : null;
  }
  if (msgType === 'file' || msgType === 'audio' || msgType === 'media') {
    return fileKey ? { elapsedMs, msgType, fileKey, text: '' } : null;
  }
  if (msgType === 'post') {
    const dedupImageKeys = [...new Set(imageKeys)];
    const rawTrimmed = rawContent.trim();
    const isRawFallback = Boolean(rawTrimmed.startsWith('{') && text.trim() === rawTrimmed);
    const cleanText = isRawFallback ? '' : stripCardImagePlaceholders(text);
    if (!cleanText && !dedupImageKeys.length) return null;
    return {
      elapsedMs,
      msgType: 'post',
      text: cleanText,
      ...(dedupImageKeys.length ? { imageKey: dedupImageKeys[0], imageKeys: dedupImageKeys } : {}),
    };
  }
  const cleanText = text.trim();
  return cleanText ? { elapsedMs, msgType, text: cleanText } : null;
}

export function isReadOnlyApiCall(method, path) {
  const upper = String(method ?? 'GET').toUpperCase();
  if (upper === 'GET') return true;
  if (upper !== 'POST' || typeof path !== 'string' || !path.trim()) return false;
  try {
    const cleanPath = cleanOpenApiPath(path);
    return READ_ONLY_POST_PATHS.some((re) => re.test(cleanPath));
  } catch {
    return false;
  }
}

export function createRawApiTool({ core, harness = null, avatarSendTracker = null, isControlAgent = null }) {
  return defineFeishuTool({
    name: 'feishu_api',
    description: '飞书 OpenAPI 通用工具：调用全部 21 域的任意 /open-apis/* 接口（日历、多维表格、表格、任务、审批、邮箱、妙记、会议等），默认以个人用户身份（user）调用，自动处理 429 退避与分页。只读会话仅允许 GET 及明确只读的查询接口。',
    timeoutMs: 60_000,
    isConcurrencySafe: (args) => isReadOnlyApiCall(args?.method, args?.path),
    beforeExecute: (_args, context) => assertNotControlSession(context, {
      isControlAgent,
      avatarSendTracker,
      toolName: 'feishu_api',
    }),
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
      identity: resolveErrorIdentity(args?.identity),
    }),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        identity: { type: 'string', enum: ['auto', 'bot', 'user'], default: 'auto', description: '调用身份：auto（默认 user 个人授权，未授权直接报错不静默降级）/ user / bot（显式调用应用身份接口时传入）。' },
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
      const env = await resolveToolEnv(context, harness);
      const readOnly = isReadOnlyApiCall(method, args.path);

      let cleanPath = '';
      let isImMsgWrite = false;
      let isMsgCreate = false;
      const session = context?.agent?.session;
      const isAvatarSession = Boolean(avatarSendTracker?.isAvatarSession?.(session?.id));
      const isAvatarAutoTurn = isAvatarAutoTurnSession(avatarSendTracker, session);

      if (!readOnly) {
        assertWriteAllowed(env, `feishu_api ${method} ${args.path}`);
        cleanPath = cleanOpenApiPath(args.path);
        isImMsgWrite = isImMessageWritePath(cleanPath);
        isMsgCreate = isImMessageCreateCall(method, cleanPath);

        if (isAvatarAutoTurn) {
          // D4 & fast-fail: block all writes immediately when the source avatar session is suspended.
          if (typeof avatarSendTracker?.guardAvatarOutbound === 'function') {
            const check = await avatarSendTracker.guardAvatarOutbound(session, { preflight: false });
            if (check && check.allowed === false) {
              return renderAvatarBlockedResult(
                check,
                { method, path: args.path },
                isImMsgWrite ? '发送' : '写操作',
              );
            }
          }
          // Option A: disallow bypassing `feishu_im` for message/reaction actions it already covers.
          const suggestion = feishuImSuggestionFor(method, cleanPath);
          if (suggestion) {
            return renderToolResult(
              {
                ok: false,
                blocked: true,
                method,
                path: args.path,
                reason: 'use_feishu_im',
                suggestedAction: suggestion,
              },
              `已中止调用：分身自动回合禁止通过 feishu_api 直接调用该 IM 写接口，请改用 feishu_im(${suggestion}) 执行。`,
            );
          }
        }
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

      const identity = resolveActionIdentity(core, args.identity, { defaultIdentity: 'user' });

      const runRequest = async () => {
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
        return { res, rendered: renderToolResult({ ok: true, identity, method, path: args.path, data: res?.data ?? res }) };
      };

      if (!readOnly && isImMsgWrite && isAvatarSession && (isAvatarAutoTurn || (identity === 'user' && isMsgCreate))) {
        const sourceChatId = avatarSendTracker.chatIdForSession?.(session.id) || '';
        const { receiveIdType, receiveId } = extractReceiveTarget(args.path, args.params, args.body);
        let targetChatId = '';
        if (receiveIdType === 'chat_id' && receiveId) {
          targetChatId = receiveId;
        } else if (typeof args.body?.chat_id === 'string' && args.body.chat_id.trim()) {
          targetChatId = args.body.chat_id.trim();
        } else if (receiveIdType === 'open_id' && receiveId && identity === 'user' && isMsgCreate) {
          targetChatId = await resolveP2pChatIdByOpenId(core, receiveId, env.signal);
        } else if (!receiveIdType && !receiveId && /^\/open-apis\/im\/v1\/messages\/[^/]+\/reply$/.test(cleanPath)) {
          targetChatId = sourceChatId;
        }

        const trackSelfSend = identity === 'user' && isMsgCreate;
        const selfSendChatId = trackSelfSend ? targetChatId : '';

        return executeWithAvatarOutboundGuard(
          avatarSendTracker,
          session,
          { targetChatId, trackSelfSend, selfSendChatId, preflight: isAvatarAutoTurn },
          { method, path: args.path },
          '发送',
          async () => {
            const startedAt = Date.now();
            try {
              const out = await runRequest();
              if (args.pageAll) return out;
              const data = out.res?.data ?? {};
              const sentMessageId = data.message_id ?? data.message?.message_id ?? '';
              const sentChatId = data.chat_id ?? data.message?.chat_id ?? selfSendChatId;
              if (trackSelfSend && sentMessageId && sentChatId) {
                await avatarSendTracker.recordSelfMessage?.(sentChatId, sentMessageId);
              }
              return out.rendered;
            } catch (err) {
              if (selfSendChatId && !isDefinitePreDeliveryReject(err)) {
                const payload = buildRawApiAmbiguousPayload(args.body, Date.now() - startedAt);
                if (payload) {
                  avatarSendTracker.recordAmbiguousSelfSend?.(selfSendChatId, payload);
                }
              }
              throw err;
            }
          },
        );
      }

      const out = await runRequest();
      return args.pageAll ? out : out.rendered;
    },
  });
}
