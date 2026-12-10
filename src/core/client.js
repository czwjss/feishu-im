/**
 * Unified dual-identity (`bot` | `user`) Feishu OpenAPI client.
 *
 * - Single `@larksuiteoapi/node-sdk` Client serves both TAT (`bot`) and UAT (`user`)
 *   via `lark.withUserAccessToken(token)` — zero duplicated HTTP stacks.
 * - Built-in transparent self-healing middleware:
 *   1. HTTP 429 / 99991400 / 99991401 -> exponential or `x-ogw-ratelimit-reset` backoff retries
 *   2. UAT 99991663 / 99991664 / 99991668 / 99991677 -> single force-refresh retry
 *   3. All failures normalized via `classifyFeishuError()`
 */
import http from 'node:http';
import https from 'node:https';
import * as lark from '@larksuiteoapi/node-sdk';
import { BRANDS, brandEndpoints } from './store.js';
import { classifyFeishuError, FeishuError } from './errors.js';

const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_MAX_PAGES = 20;
const KEEP_ALIVE_AGENT_OPTS = Object.freeze({
  keepAlive: true,
  keepAliveMsecs: 30_000,
  maxSockets: 16,
  maxFreeSockets: 8,
});

/**
 * Clone `@larksuiteoapi/node-sdk`'s default axios instance with persistent HTTP/HTTPS Keep-Alive
 * agents while preserving its original request/response interceptors (without mutating globals).
 */
export function createKeepAliveHttpInstance(base = lark.defaultHttpInstance) {
  if (!base || typeof base.create !== 'function') return undefined;
  const instance = base.create({
    httpAgent: new http.Agent(KEEP_ALIVE_AGENT_OPTS),
    httpsAgent: new https.Agent(KEEP_ALIVE_AGENT_OPTS),
  });
  for (const h of base.interceptors?.request?.handlers ?? []) {
    if (h) instance.interceptors.request.use(h.fulfilled, h.rejected, h);
  }
  for (const h of base.interceptors?.response?.handlers ?? []) {
    if (h) instance.interceptors.response.use(h.fulfilled, h.rejected, h);
  }
  return instance;
}

let sharedHttpInstance;
function defaultSdkFactory(opts) {
  if (sharedHttpInstance === undefined) {
    sharedHttpInstance = createKeepAliveHttpInstance();
  }
  return new lark.Client(sharedHttpInstance ? { httpInstance: sharedHttpInstance, ...opts } : opts);
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function normalizeOpenApiPath(path) {
  if (typeof path !== 'string' || !path.trim()) {
    throw new FeishuError({
      type: 'validation',
      subtype: 'invalid_path',
      message: 'API 路径不能为空',
      retryable: false,
    });
  }
  const trimmed = path.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    throw new FeishuError({
      type: 'validation',
      subtype: 'invalid_path',
      message: '只允许相对 OpenAPI 路径（如 /open-apis/im/v1/messages），禁止传入任意外部 URL',
      retryable: false,
    });
  }
  if (trimmed.includes('..')) {
    throw new FeishuError({
      type: 'validation',
      subtype: 'invalid_path',
      message: 'API 路径不允许包含 ".."',
      retryable: false,
    });
  }
  const withSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withSlash.startsWith('/open-apis/') ? withSlash : `/open-apis${withSlash}`;
}

export class FeishuCoreClient {
  #configStore;
  #userAuth;
  #sdkFactory;
  #sleepImpl;
  #maxRetries;
  #sdkClient = null;
  #sdkKey = null;
  #sdkSecret = null;

  constructor({
    configStore,
    userAuth,
    sdkFactory = defaultSdkFactory,
    sleepImpl = sleep,
    maxRetries = DEFAULT_MAX_RETRIES,
  }) {
    this.#configStore = configStore;
    this.#userAuth = userAuth;
    this.#sdkFactory = sdkFactory;
    this.#sleepImpl = sleepImpl;
    this.#maxRetries = maxRetries;
  }

  invalidate() {
    this.#sdkClient = null;
    this.#sdkKey = null;
    this.#sdkSecret = null;
  }

  /**
   * Resolve `'auto' | 'bot' | 'user'` into a concrete identity.
   *
   * Defaults strictly to `'user'` (UAT) with ZERO silent fallback to the minimal 9-scope Bot
   * when user OAuth is unauthorized.
   */
  resolveIdentity(requested = 'auto', { defaultIdentity = 'user' } = {}) {
    if (requested === 'bot' || requested === 'user') return requested;
    return defaultIdentity === 'bot' ? 'bot' : 'user';
  }

  async getSdkClient() {
    const app = this.#configStore.app;
    const appSecret = await this.#configStore.resolveSecret();
    if (!app || !appSecret) {
      throw new FeishuError({
        type: 'auth',
        subtype: 'app_not_configured',
        message: '尚未配置飞书应用或缺少 App Secret，请先在管理中控台完成接入。',
        retryable: false,
      });
    }
    const key = `${app.appId}:${app.brand}`;
    if (!this.#sdkClient || this.#sdkKey !== key || this.#sdkSecret !== appSecret) {
      const domain = app.brand === BRANDS.LARK ? lark.Domain.Lark : lark.Domain.Feishu;
      this.#sdkClient = this.#sdkFactory({
        appId: app.appId,
        appSecret,
        appType: lark.AppType.SelfBuild,
        domain,
        loggerLevel: lark.LoggerLevel.warn,
      });
      this.#sdkKey = key;
      this.#sdkSecret = appSecret;
    }
    return { client: this.#sdkClient, app };
  }

  /**
   * Execute an SDK operation `(client, requestOption) => Promise<resp>` with
   * unified TAT/UAT injection, 429 retry, UAT expired single-refresh retry,
   * and owner-routed FeishuError classification.
   */
  async call(operation, {
    identity = 'auto',
    defaultIdentity = 'user',
    requiredScopes = [],
    signal = undefined,
    maxRetries = this.#maxRetries,
  } = {}) {
    const resolvedIdentity = this.resolveIdentity(identity, { defaultIdentity });
    const { client, app } = await this.getSdkClient();
    let refreshedOnce = false;
    let retryAttempt = 0;

    while (true) {
      signal?.throwIfAborted?.();
      let reqOpt;
      if (resolvedIdentity === 'user') {
        if (!this.#userAuth) {
          throw new FeishuError({
            type: 'auth',
            subtype: 'user_not_authorized',
            message: '当前尚未完成飞书个人账号扫码授权，无法以用户身份调用飞书接口。',
            retryable: false,
            hint: '请在管理中控台「接入与授权」完成个人账号扫码授权；如确需以机器人身份发管理员通知，请显式传入 identity="bot"。',
          });
        }
        let token;
        try {
          token = await this.#userAuth.getValidAccessToken({ requiredScopes });
        } catch (authErr) {
          if (authErr instanceof FeishuError && authErr.subtype === 'user_not_authorized' && !authErr.hint) {
            authErr.hint = '请在管理中控台「接入与授权」完成个人账号扫码授权；如确需以机器人身份发管理员通知，请显式传入 identity="bot"。';
          }
          throw authErr;
        }
        reqOpt = lark.withUserAccessToken(token);
      }

      try {
        const resp = await operation(client, reqOpt);
        // Handle non-throwing business error payloads `{ code !== 0, msg }`.
        if (resp && typeof resp === 'object' && typeof resp.code === 'number' && resp.code !== 0) {
          throw classifyFeishuError(resp, { brand: app.brand, appId: app.appId, identity: resolvedIdentity });
        }
        return resp;
      } catch (rawErr) {
        const err = classifyFeishuError(rawErr, {
          brand: app.brand,
          appId: app.appId,
          identity: resolvedIdentity,
        });

        // 1. User token expired -> force-refresh once and retry immediately (even on final retry slot).
        if (resolvedIdentity === 'user' && err.subtype === 'token_expired' && !refreshedOnce) {
          refreshedOnce = true;
          await this.#userAuth.refreshAccessToken({ force: true });
          continue;
        }

        // 2. Rate-limited or transient server/lock error -> backoff and retry.
        if (err.retryable && err.subtype !== 'token_expired' && retryAttempt < maxRetries) {
          const delayMs = err.retryAfterSeconds != null
            ? Math.min(err.retryAfterSeconds * 1000, 30_000)
            : Math.min(500 * (2 ** retryAttempt), 8_000);
          retryAttempt += 1;
          await this.#sleepImpl(delayMs, signal);
          continue;
        }

        throw err;
      }
    }
  }

  /**
   * Raw OpenAPI escape hatch (also backs `docs_ai/v1` and Layer 2 `feishu_api` tool).
   */
  async request({
    method = 'GET',
    path,
    params = undefined,
    data = undefined,
    headers = undefined,
    identity = 'auto',
    defaultIdentity = 'user',
    requiredScopes = [],
    signal = undefined,
  }) {
    const normalizedPath = normalizeOpenApiPath(path);
    const upperMethod = String(method).toUpperCase();
    const ep = brandEndpoints(this.#configStore.app?.brand);
    return this.call(
      (client, reqOpt) => client.request(
        {
          method: upperMethod,
          url: `${ep.open}${normalizedPath}`,
          ...(params ? { params } : {}),
          ...(data !== undefined ? { data } : {}),
          ...(headers ? { headers } : {}),
          ...(signal ? { signal } : {}),
        },
        reqOpt,
      ),
      { identity, defaultIdentity, requiredScopes, signal },
    );
  }

  /**
   * Paginate standard Feishu `items + page_token + has_more` endpoints safely.
   */
  async requestAllPages({
    method = 'GET',
    path,
    params = {},
    data = undefined,
    identity = 'auto',
    defaultIdentity = 'user',
    requiredScopes = [],
    maxPages = DEFAULT_MAX_PAGES,
    signal = undefined,
  }) {
    const items = [];
    let pageToken = params.page_token;
    let pages = 0;
    let hasMore = false;

    while (pages < maxPages) {
      pages += 1;
      const nextParams = { ...params, ...(pageToken ? { page_token: pageToken } : {}) };
      const resp = await this.request({
        method,
        path,
        params: nextParams,
        data,
        identity,
        defaultIdentity,
        requiredScopes,
        signal,
      });
      const pageItems = resp?.data?.items;
      if (Array.isArray(pageItems)) items.push(...pageItems);
      hasMore = Boolean(resp?.data?.has_more && resp?.data?.page_token);
      if (!hasMore) break;
      pageToken = resp.data.page_token;
    }

    return { items, pages, hasMore, nextPageToken: hasMore ? pageToken : null };
  }
}
