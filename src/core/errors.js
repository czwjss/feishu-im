/**
 * Unified structured Feishu error classification & owner-routed self-healing.
 *
 * Aligns with lark-cli/internal/errclass:
 * - 99991672 (app_scope_not_applied) -> app admin owns it -> return launcher consoleUrl
 * - 99991679 (user_scope_missing)    -> end user owns it  -> NEVER expose admin consoleUrl; guide incremental OAuth
 * - 99991663 / 99991664 / 99991668 / 99991677 -> token expired     -> retryable by core runtime after single force-refresh
 * - HTTP 429 / 99991400 / 99991401            -> rate limited      -> parse x-ogw-ratelimit-reset / Retry-After
 */
import { buildLauncherUrl, buildMissingScopeAddons } from './scopes.js';

export const TOKEN_EXPIRED_CODES = new Set([99991663, 99991664, 99991668, 99991677]);
export const RATE_LIMIT_CODES = new Set([99991400, 99991401]);
export const TRANSIENT_BIZ_CODES = new Set([1061045, 131009, 232140100, 232140101, 233523001]);

export class FeishuError extends Error {
  constructor({
    type = 'api',
    subtype = 'unknown',
    code = null,
    status = null,
    message = 'Feishu API request failed',
    retryable = false,
    retryAfterSeconds = null,
    missingScopes = [],
    consoleUrl = null,
    logId = null,
    hint = null,
    cause = null,
  }) {
    super(message, cause ? { cause } : undefined);
    this.name = 'FeishuError';
    this.type = type;
    this.subtype = subtype;
    this.code = code;
    this.status = status;
    this.retryable = Boolean(retryable);
    this.retryAfterSeconds = retryAfterSeconds;
    this.missingScopes = [...new Set(missingScopes.filter(Boolean))];
    this.consoleUrl = consoleUrl;
    this.logId = logId;
    this.hint = hint;
  }

  toEnvelope() {
    return {
      ok: false,
      error: {
        type: this.type,
        subtype: this.subtype,
        ...(this.code != null ? { code: this.code } : {}),
        ...(this.status != null ? { status: this.status } : {}),
        message: this.message,
        retryable: this.retryable,
        ...(this.retryAfterSeconds != null ? { retryAfterSeconds: this.retryAfterSeconds } : {}),
        ...(this.missingScopes.length ? { missingScopes: this.missingScopes } : {}),
        ...(this.consoleUrl ? { consoleUrl: this.consoleUrl } : {}),
        ...(this.logId ? { logId: this.logId } : {}),
        ...(this.hint ? { hint: this.hint } : {}),
      },
    };
  }
}

function getHeader(headers, name) {
  if (!headers) return undefined;
  if (typeof headers.get === 'function') {
    const val = headers.get(name) ?? headers.get(name.toLowerCase());
    return val == null ? undefined : val;
  }
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      const raw = Array.isArray(v) ? v[0] : v;
      return raw == null ? undefined : String(raw);
    }
  }
  return undefined;
}

/**
 * Parse retry delay in seconds from Feishu rate-limit headers.
 * Prefers `x-ogw-ratelimit-reset` (seconds or unix timestamp), then `retry-after`.
 */
export function parseRetryAfterSeconds(headers, nowMs = Date.now()) {
  const ogw = getHeader(headers, 'x-ogw-ratelimit-reset');
  if (ogw != null && ogw.trim() !== '') {
    const n = Number(ogw);
    if (Number.isFinite(n) && n >= 0) {
      // Heuristic: > 1e12 is unix ms, > 1e9 is unix sec, otherwise relative seconds.
      if (n > 1e12) return Math.max(1, Math.ceil((n - nowMs) / 1000));
      if (n > 1e9) return Math.max(1, Math.ceil(n - nowMs / 1000));
      return Math.max(1, Math.ceil(n));
    }
  }
  const ra = getHeader(headers, 'retry-after');
  if (ra != null && ra.trim() !== '') {
    const n = Number(ra);
    if (Number.isFinite(n) && n >= 0) return Math.max(1, Math.ceil(n));
    const dateMs = Date.parse(ra);
    if (Number.isFinite(dateMs)) return Math.max(1, Math.ceil((dateMs - nowMs) / 1000));
  }
  return null;
}

export function extractMissingScopes(payload) {
  const scopes = new Set();
  const violations = payload?.error?.permission_violations ?? payload?.permission_violations;
  if (Array.isArray(violations)) {
    for (const v of violations) {
      if (typeof v?.subject === 'string' && v.subject.trim()) {
        scopes.add(v.subject.trim());
      }
    }
  }
  // Fallback: extract scope-like tokens from Feishu error messages such as "[im:message, docx:document:readonly]".
  const msg = typeof payload?.msg === 'string' ? payload.msg : (typeof payload?.message === 'string' ? payload.message : '');
  const scopeTokenRe = /^[a-z][a-z0-9_.-]*(?::[a-z0-9_.*-]+)+$/i;
  const bracketMatches = msg.matchAll(/\[([a-z0-9_.*:,\s-]+)\]/gi);
  for (const m of bracketMatches) {
    for (const rawToken of m[1].split(/[,\s]+/)) {
      const token = rawToken.trim();
      if (scopeTokenRe.test(token)) scopes.add(token);
    }
  }
  return [...scopes].sort();
}

function unwrapAxiosOrSdkError(raw) {
  if (raw instanceof FeishuError) return { already: raw };
  // @larksuiteoapi/node-sdk rejects with either an AxiosError or `[axiosError, responseData]`.
  const errObj = Array.isArray(raw) ? raw[0] : raw;
  const response = errObj?.response;
  const data = (Array.isArray(raw) && raw[1] && typeof raw[1] === 'object')
    ? raw[1]
    : (response?.data && typeof response.data === 'object' ? response.data : (raw && typeof raw === 'object' && 'code' in raw && typeof raw.code === 'number' ? raw : null));
  const status = typeof response?.status === 'number' ? response.status : (typeof errObj?.status === 'number' ? errObj.status : null);
  const headers = response?.headers ?? errObj?.headers ?? null;
  const code = typeof data?.code === 'number' ? data.code : null;
  const logId = data?.error?.log_id ?? getHeader(headers, 'x-tt-logid') ?? null;
  const msg = data?.msg || data?.error_description || errObj?.message || 'Feishu API request failed';
  return { errObj, data, status, headers, code, logId, msg };
}

/**
 * Classify any Feishu SDK/HTTP/business error into a structured FeishuError.
 */
export function classifyFeishuError(raw, { brand = 'feishu', appId = null, identity = 'user' } = {}) {
  const unwrapped = unwrapAxiosOrSdkError(raw);
  if (unwrapped.already) return unwrapped.already;

  const { errObj, data, status, headers, code, logId, msg } = unwrapped;

  if (errObj?.name === 'AbortError' || errObj?.code === 'ERR_CANCELED') {
    return new FeishuError({
      type: 'cancelled',
      subtype: 'aborted',
      message: msg || 'Request aborted',
      retryable: false,
      cause: errObj,
    });
  }

  // 1. App lacks Open Platform permission -> admin owns it -> generate launcher deep link.
  if (code === 99991672) {
    const missingScopes = extractMissingScopes(data);
    const consoleUrl = appId
      ? buildLauncherUrl({
        brand,
        appId,
        addons: missingScopes.length ? buildMissingScopeAddons({ identity, missingScopes }) : null,
      })
      : null;
    return new FeishuError({
      type: 'permission',
      subtype: 'app_scope_not_applied',
      code,
      status,
      message: msg,
      retryable: false,
      missingScopes,
      consoleUrl,
      logId,
      hint: consoleUrl
        ? '飞书应用尚未开通所需权限，请管理员打开 consoleUrl 扫码一键补齐权限后重试。'
        : '飞书应用尚未开通所需权限，请在飞书开放平台应用权限管理中开通并发布版本。',
      cause: errObj,
    });
  }

  // 2. User UAT lacks scope -> end user owns it -> do NOT expose admin consoleUrl.
  if (code === 99991679) {
    const missingScopes = extractMissingScopes(data);
    return new FeishuError({
      type: 'permission',
      subtype: 'user_scope_missing',
      code,
      status,
      message: msg,
      retryable: false,
      missingScopes,
      consoleUrl: null,
      logId,
      hint: missingScopes.length
        ? `当前用户授权缺少权限（${missingScopes.join(', ')}），请在管理中控台重新扫码增量授权。`
        : '当前用户授权范围不足，请在管理中控台重新扫码授权。',
      cause: errObj,
    });
  }

  // 3. Token expired / invalid -> runtime can force-refresh once.
  if (code != null && TOKEN_EXPIRED_CODES.has(code)) {
    return new FeishuError({
      type: 'auth',
      subtype: 'token_expired',
      code,
      status,
      message: msg,
      retryable: true,
      logId,
      hint: '凭证已过期或失效，将尝试自动刷新；若持续失败请重新授权。',
      cause: errObj,
    });
  }

  // 4. Rate limit.
  if (status === 429 || (code != null && RATE_LIMIT_CODES.has(code))) {
    const retryAfterSeconds = parseRetryAfterSeconds(headers) ?? 2;
    return new FeishuError({
      type: 'rate_limit',
      subtype: 'throttled',
      code,
      status: status ?? 429,
      message: msg,
      retryable: true,
      retryAfterSeconds,
      logId,
      hint: `触发飞书接口频控，建议 ${retryAfterSeconds} 秒后重试。`,
      cause: errObj,
    });
  }

  // 5. Known transient server / lock conflicts / network errors.
  const isNetwork = Boolean(
    errObj?.code && ['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'EAI_AGAIN', 'ENOTFOUND', 'UND_ERR_CONNECT_TIMEOUT'].includes(errObj.code),
  );
  if (isNetwork || (status != null && status >= 500) || (code != null && TRANSIENT_BIZ_CODES.has(code))) {
    return new FeishuError({
      type: isNetwork ? 'network' : 'api',
      subtype: isNetwork ? 'network_error' : (TRANSIENT_BIZ_CODES.has(code) ? 'lock_conflict' : 'server_error'),
      code,
      status,
      message: msg,
      retryable: true,
      logId,
      hint: '飞书服务瞬时抖动或资源并发冲突，可短暂退避后重试。',
      cause: errObj,
    });
  }

  // 6. All other 4xx / business errors are non-retryable by default.
  return new FeishuError({
    type: 'api',
    subtype: 'business_error',
    code,
    status,
    message: msg,
    retryable: false,
    logId,
    cause: errObj,
  });
}

export function toToolErrorEnvelope(err, ctx = {}) {
  return classifyFeishuError(err, ctx).toEnvelope();
}
