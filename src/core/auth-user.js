/**
 * Unified User Identity OAuth v3 Device Flow + loss-proof token refresh.
 *
 * Key invariants (aligned with lark-cli/internal/auth/uat_client.go):
 * 1. Always requests `offline_access` on device authorization.
 * 2. Refresh token is single-use on Feishu; once a `grant_type=refresh_token`
 *    HTTP request is sent, it MUST detach from any caller AbortSignal and
 *    complete atomic persistence (with its own 60s timeout) so rotating tokens
 *    are never lost mid-flight.
 * 3. Concurrent refresh callers coalesce via an in-process mutex + double-check.
 * 4. Raw access/refresh tokens live in DSH `credentials`, never in plaintext JSON.
 */
import QRCode from 'qrcode';
import { randomUUID } from 'node:crypto';
import { brandEndpoints, definedFields, JsonStore, USER_TOKEN_SECRET_REF } from './store.js';
import { buildUserScopeString, SCOPE_PRESETS, syncRemoteScopes } from './scopes.js';
import { FeishuError } from './errors.js';

export const USER_TOKEN_VERSION = 1;
/** Refresh proactively 5 minutes before access_token expiry. */
export const REFRESH_MARGIN_MS = 5 * 60 * 1_000;
const REFRESH_HTTP_TIMEOUT_MS = 60_000;
const KEEPALIVE_INTERVAL_MS = 15 * 60 * 1_000;
const REFRESH_TOKEN_PROACTIVE_WINDOW_MS = 2 * 24 * 60 * 60 * 1_000;

function cleanStr(v) {
  return typeof v === 'string' && v.trim() ? v.trim() : '';
}

function cleanTime(v) {
  const n = typeof v === 'number' ? v : Number.parseInt(String(v ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function normalizeUser(v) {
  const s = v && typeof v === 'object' ? v : {};
  return Object.freeze({
    name: cleanStr(s.name),
    enName: cleanStr(s.enName),
    openId: cleanStr(s.openId),
    unionId: cleanStr(s.unionId),
    userId: cleanStr(s.userId),
    email: cleanStr(s.email),
    avatarUrl: cleanStr(s.avatarUrl),
  });
}

function normalizeTokenMeta(v) {
  if (!v || typeof v !== 'object') return null;
  const appId = cleanStr(v.appId);
  if (!appId) return null;
  return Object.freeze({
    version: USER_TOKEN_VERSION,
    appId,
    scope: cleanStr(v.scope),
    accessTokenExpiresAt: cleanTime(v.accessTokenExpiresAt),
    refreshTokenExpiresAt: cleanTime(v.refreshTokenExpiresAt),
    refreshTokenIssued: v.refreshTokenIssued !== false,
    user: normalizeUser(v.user),
    authorizedAt: cleanStr(v.authorizedAt),
  });
}

export class UserTokenStore {
  #store;
  #credentials;
  #secretRef;
  #secrets = null;

  constructor({ path, credentials = null, secretRef = USER_TOKEN_SECRET_REF }) {
    this.#store = new JsonStore(path, normalizeTokenMeta);
    this.#credentials = credentials && typeof credentials.set === 'function' && typeof credentials.resolve === 'function'
      ? credentials
      : null;
    this.#secretRef = secretRef;
  }

  get meta() { return this.#store.value; }

  get document() {
    const meta = this.#store.value;
    if (!meta) return null;
    return Object.freeze({
      ...meta,
      accessToken: this.#secrets?.accessToken ?? '',
      refreshToken: this.#secrets?.refreshToken ?? '',
    });
  }

  async load() {
    await this.#store.load();
    if (!this.#store.value) {
      this.#secrets = null;
      return this;
    }
    if (this.#credentials) {
      try {
        const res = await this.#credentials.resolve(this.#secretRef);
        if (typeof res?.value === 'string' && res.value) {
          const parsed = JSON.parse(res.value);
          this.#secrets = {
            accessToken: cleanStr(parsed?.accessToken),
            refreshToken: cleanStr(parsed?.refreshToken),
          };
        }
      } catch {
        this.#secrets = null;
      }
    }
    return this;
  }

  async save(patch = {}) {
    const fields = definedFields(patch);
    const current = this.document ?? {};
    const accessToken = Object.hasOwn(fields, 'accessToken') ? cleanStr(fields.accessToken) : cleanStr(current.accessToken);
    const refreshToken = Object.hasOwn(fields, 'refreshToken') ? cleanStr(fields.refreshToken) : cleanStr(current.refreshToken);

    if (this.#credentials) {
      await this.#credentials.set(this.#secretRef, JSON.stringify({ accessToken, refreshToken }));
    }
    this.#secrets = { accessToken, refreshToken };

    const metaPatch = { ...fields };
    delete metaPatch.accessToken;
    delete metaPatch.refreshToken;
    await this.#store.update((prev) => ({ ...(prev ?? {}), ...metaPatch }));
    return this.document;
  }

  async clear() {
    this.#secrets = null;
    if (this.#credentials) {
      await this.#credentials.unset?.(this.#secretRef).catch(() => undefined);
    }
    await this.#store.clear();
  }

  grantedScopes() {
    const scope = this.meta?.scope ?? '';
    return new Set(scope.split(/\s+/).filter(Boolean));
  }

  isAccessUsable(now = Date.now()) {
    const doc = this.document;
    if (!doc?.accessToken || !doc.accessTokenExpiresAt) return false;
    return now + REFRESH_MARGIN_MS < doc.accessTokenExpiresAt;
  }

  isRefreshUsable(now = Date.now()) {
    const doc = this.document;
    if (!doc?.refreshToken) return false;
    if (!doc.refreshTokenExpiresAt) return true;
    return now < doc.refreshTokenExpiresAt;
  }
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

async function postForm(fetchImpl, url, form, { headers = {}, signal } = {}) {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(form).toString(),
    signal,
  });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`OAuth endpoint returned non-JSON (HTTP ${res.status})`);
  }
  return { status: res.status, ok: res.ok, data };
}

export class UserAuthService {
  #configStore;
  #tokenStore;
  #fetchImpl;
  #qrCodeImpl;
  #now;
  #logger;
  #refreshInflight = null;
  #loginSession = null;
  #keepaliveTimer = null;

  constructor({
    configStore,
    tokenStore,
    fetchImpl = globalThis.fetch,
    qrCodeImpl = (url) => QRCode.toDataURL(url, { width: 280, margin: 2 }),
    now = () => Date.now(),
    logger = console,
  }) {
    this.#configStore = configStore;
    this.#tokenStore = tokenStore;
    this.#fetchImpl = fetchImpl;
    this.#qrCodeImpl = qrCodeImpl;
    this.#now = now;
    this.#logger = logger;
  }

  get tokenStore() { return this.#tokenStore; }

  status() {
    const app = this.#configStore.app;
    const doc = this.#tokenStore.document;
    const now = this.#now();
    const matchesApp = Boolean(app && doc && doc.appId === app.appId);
    const authorized = matchesApp && (this.#tokenStore.isAccessUsable(now) || this.#tokenStore.isRefreshUsable(now));
    return {
      authorized,
      appId: app?.appId ?? null,
      user: matchesApp ? doc.user : null,
      scope: matchesApp ? doc.scope : '',
      grantedScopeCount: matchesApp ? this.#tokenStore.grantedScopes().size : 0,
      authorizedAt: matchesApp ? doc.authorizedAt : null,
      accessTokenExpiresAt: matchesApp ? doc.accessTokenExpiresAt : null,
      refreshTokenExpiresAt: matchesApp ? doc.refreshTokenExpiresAt : null,
      refreshTokenIssued: matchesApp ? doc.refreshTokenIssued : null,
      login: this.#loginSession ? {
        sessionId: this.#loginSession.sessionId,
        state: this.#loginSession.state,
        qrUrl: this.#loginSession.qrUrl,
        qrDataUrl: this.#loginSession.qrDataUrl,
        qrNeedsUserCode: this.#loginSession.qrNeedsUserCode,
        userCode: this.#loginSession.userCode,
        expireAt: this.#loginSession.expireAt,
        error: this.#loginSession.error,
      } : { state: 'idle' },
    };
  }

  /**
   * Ensure a usable user_access_token. Checks local granted scopes if `requiredScopes`
   * are provided, and transparently refreshes via a loss-proof, non-cancellable lock.
   */
  async getValidAccessToken({ forceRefresh = false, requiredScopes = [] } = {}) {
    const app = this.#configStore.app;
    if (!app) {
      throw new FeishuError({
        type: 'auth',
        subtype: 'app_not_configured',
        message: '尚未配置飞书应用，请先在管理中控台完成扫码接入。',
        retryable: false,
      });
    }
    const doc = this.#tokenStore.document;
    if (!doc || doc.appId !== app.appId) {
      throw new FeishuError({
        type: 'auth',
        subtype: 'user_not_authorized',
        message: '当前用户尚未扫码授权个人身份，请先在管理中控台完成用户授权。',
        retryable: false,
      });
    }

    if (requiredScopes.length > 0 && doc.scope) {
      const granted = this.#tokenStore.grantedScopes();
      const missing = requiredScopes.filter((s) => !granted.has(s));
      if (missing.length > 0) {
        throw new FeishuError({
          type: 'permission',
          subtype: 'user_scope_missing',
          code: 99991679,
          message: `当前用户授权缺少所需权限: ${missing.join(', ')}`,
          missingScopes: missing,
          retryable: false,
          hint: `请在管理中控台增量补签权限：${missing.join(', ')}`,
        });
      }
    }

    const now = this.#now();
    if (!forceRefresh && this.#tokenStore.isAccessUsable(now)) {
      return doc.accessToken;
    }

    return this.refreshAccessToken({ force: forceRefresh });
  }

  /**
   * Coalesced, non-cancellable token refresh (protects single-use refresh_token).
   */
  async refreshAccessToken({ force = false } = {}) {
    if (this.#refreshInflight) {
      return this.#refreshInflight;
    }
    const run = this.#doRefresh({ force }).finally(() => {
      if (this.#refreshInflight === run) this.#refreshInflight = null;
    });
    this.#refreshInflight = run;
    return run;
  }

  async #doRefresh({ force }) {
    const now = this.#now();
    // Double-check after acquiring singleflight slot.
    if (!force && this.#tokenStore.isAccessUsable(now)) {
      return this.#tokenStore.document.accessToken;
    }
    const app = this.#configStore.app;
    const appSecret = await this.#configStore.resolveSecret();
    const doc = this.#tokenStore.document;
    if (!app || !appSecret || !doc || doc.appId !== app.appId || !this.#tokenStore.isRefreshUsable(now)) {
      throw new FeishuError({
        type: 'auth',
        subtype: 'refresh_token_unavailable',
        message: '用户登录凭证已过期且无法自动刷新，请在管理中控台重新扫码授权。',
        retryable: false,
      });
    }

    const ep = brandEndpoints(app.brand);
    // Detach completely from caller AbortSignal: use an independent 60s timeout
    // so a rotated refresh_token is always persisted to disk/credentials.
    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(), REFRESH_HTTP_TIMEOUT_MS);
    try {
      const { ok, status, data } = await postForm(
        this.#fetchImpl,
        `${ep.accounts}/oauth/v3/token`,
        {
          grant_type: 'refresh_token',
          client_id: app.appId,
          client_secret: appSecret,
          refresh_token: doc.refreshToken,
        },
        { signal: timeoutController.signal },
      );

      if (!ok || data.error || !data.access_token) {
        const desc = data.error_description || data.error || `HTTP ${status}`;
        if (data.error === 'invalid_grant' || data.error === 'expired_token') {
          await this.#tokenStore.clear();
        }
        throw new FeishuError({
          type: 'auth',
          subtype: 'refresh_failed',
          status,
          message: `刷新用户凭证失败: ${desc}`,
          retryable: false,
          hint: '请在管理中控台重新扫码授权用户身份。',
        });
      }

      const issuedAt = this.#now();
      const accessExpiresIn = Number(data.expires_in) || 7200;
      const refreshExpiresIn = Number(data.refresh_token_expires_in ?? data.refresh_expires_in) || 0;
      const saved = await this.#tokenStore.save({
        appId: app.appId,
        accessToken: data.access_token,
        refreshToken: data.refresh_token || doc.refreshToken,
        accessTokenExpiresAt: issuedAt + accessExpiresIn * 1000,
        refreshTokenExpiresAt: refreshExpiresIn > 0 ? issuedAt + refreshExpiresIn * 1000 : doc.refreshTokenExpiresAt,
        refreshTokenIssued: Boolean(data.refresh_token || doc.refreshToken),
        scope: cleanStr(data.scope) || doc.scope,
      });
      return saved.accessToken;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Begin OAuth Device Flow login (supports full preset or incremental extraScopes).
   */
  async beginLogin({
    preset = SCOPE_PRESETS.ALL,
    domains = null,
    extraScopes = [],
    includeSendAsUser = true,
  } = {}) {
    const app = this.#configStore.app;
    const appSecret = await this.#configStore.resolveSecret();
    if (!app || !appSecret) {
      throw new FeishuError({
        type: 'auth',
        subtype: 'app_not_configured',
        message: '请先完成飞书应用接入，再授权个人用户身份。',
        retryable: false,
      });
    }

    this.cancelLogin();

    const { catalog } = await syncRemoteScopes({ brand: app.brand, fetchImpl: this.#fetchImpl });
    const scopeStr = buildUserScopeString({ preset, domains, extraScopes, includeSendAsUser, catalog });
    const ep = brandEndpoints(app.brand);
    const basic = Buffer.from(`${app.appId}:${appSecret}`).toString('base64');

    const { ok, status, data } = await postForm(
      this.#fetchImpl,
      `${ep.accounts}/oauth/v1/device_authorization`,
      { client_id: app.appId, scope: scopeStr },
      { headers: { Authorization: `Basic ${basic}` } },
    );

    if (!ok || data.error || !data.device_code) {
      throw new FeishuError({
        type: 'auth',
        subtype: 'device_auth_failed',
        status,
        message: `发起用户扫码授权失败: ${data.error_description || data.error || `HTTP ${status}`}`,
        retryable: false,
      });
    }

    const verificationUrl = cleanStr(data.verification_uri);
    const completeUrl = cleanStr(data.verification_uri_complete);
    const userCode = cleanStr(data.user_code);
    const qrUrl = completeUrl || verificationUrl;
    const qrNeedsUserCode = Boolean(verificationUrl && userCode && (!completeUrl || completeUrl.length > 600));
    const scanUrl = qrNeedsUserCode ? verificationUrl : qrUrl;
    let qrDataUrl = null;
    if (scanUrl && scanUrl.length <= 600) {
      try {
        qrDataUrl = await this.#qrCodeImpl(scanUrl);
      } catch {
        // Keep the browser verification link available if QR generation fails.
      }
    }
    const expiresIn = Number(data.expires_in) || 240;
    const intervalSec = Math.max(2, Number(data.interval) || 5);
    const controller = new AbortController();

    const session = {
      sessionId: randomUUID(),
      state: 'pending',
      controller,
      qrUrl,
      qrDataUrl,
      qrNeedsUserCode,
      userCode,
      expireAt: this.#now() + expiresIn * 1000,
      error: null,
    };
    this.#loginSession = session;

    // Background poll loop
    this.#pollDeviceToken({
      session,
      app,
      appSecret,
      deviceCode: data.device_code,
      intervalMs: intervalSec * 1000,
      requestedScope: scopeStr,
    }).catch((err) => {
      if (!session.controller.signal.aborted) {
        session.state = 'failed';
        session.error = err?.message || String(err);
        this.#logger.warn?.('[feishu-im] user login failed:', session.error);
      }
    });

    return this.status();
  }

  async #pollDeviceToken({ session, app, appSecret, deviceCode, intervalMs, requestedScope }) {
    const ep = brandEndpoints(app.brand);
    let delayMs = intervalMs;

    while (!session.controller.signal.aborted && this.#now() < session.expireAt) {
      await sleep(delayMs, session.controller.signal);
      const { data } = await postForm(
        this.#fetchImpl,
        `${ep.accounts}/oauth/v3/token`,
        {
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
          device_code: deviceCode,
          client_id: app.appId,
          client_secret: appSecret,
        },
        { signal: session.controller.signal },
      );

      if (data.access_token) {
        const issuedAt = this.#now();
        const user = await this.#fetchUserInfo(ep.open, data.access_token);
        const expiresIn = Number(data.expires_in) || 7200;
        const refreshExpiresIn = Number(data.refresh_token_expires_in ?? data.refresh_expires_in) || 0;
        await this.#tokenStore.save({
          appId: app.appId,
          accessToken: data.access_token,
          refreshToken: cleanStr(data.refresh_token),
          accessTokenExpiresAt: issuedAt + expiresIn * 1000,
          refreshTokenExpiresAt: refreshExpiresIn > 0 ? issuedAt + refreshExpiresIn * 1000 : null,
          refreshTokenIssued: Boolean(cleanStr(data.refresh_token)),
          scope: cleanStr(data.scope) || requestedScope,
          user,
          authorizedAt: new Date(issuedAt).toISOString(),
        });
        session.state = 'succeeded';
        return;
      }

      if (data.error === 'authorization_pending') continue;
      if (data.error === 'slow_down') {
        delayMs += 5000;
        continue;
      }
      if (data.error === 'access_denied') {
        session.state = 'denied';
        session.error = '用户拒绝了授权请求';
        return;
      }
      if (data.error === 'expired_token') {
        session.state = 'expired';
        session.error = '授权二维码已过期';
        return;
      }
      session.state = 'failed';
      session.error = data.error_description || data.error || '未知授权错误';
      return;
    }

    if (!session.controller.signal.aborted && session.state === 'pending') {
      session.state = 'expired';
      session.error = '授权二维码已过期';
    }
  }

  async #fetchUserInfo(openBase, accessToken) {
    try {
      const res = await this.#fetchImpl(`${openBase}/open-apis/authen/v1/user_info`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) return {};
      const json = await res.json();
      const d = json?.data ?? {};
      return {
        name: d.name,
        enName: d.en_name,
        openId: d.open_id,
        unionId: d.union_id,
        userId: d.user_id,
        email: d.email || d.enterprise_email,
        avatarUrl: d.avatar_url,
      };
    } catch {
      return {};
    }
  }

  cancelLogin() {
    if (!this.#loginSession) return;
    this.#loginSession.controller.abort();
    if (this.#loginSession.state === 'pending') {
      this.#loginSession.state = 'cancelled';
    }
  }

  async revoke() {
    this.cancelLogin();
    await this.#tokenStore.clear();
    return this.status();
  }

  startKeepalive() {
    if (this.#keepaliveTimer) return;
    this.#keepaliveTimer = setInterval(() => {
      const doc = this.#tokenStore.document;
      if (!doc || !this.#tokenStore.isRefreshUsable(this.#now())) return;
      const now = this.#now();
      const accessExpiring = !this.#tokenStore.isAccessUsable(now);
      const refreshExpiring = doc.refreshTokenExpiresAt && (doc.refreshTokenExpiresAt - now <= REFRESH_TOKEN_PROACTIVE_WINDOW_MS);
      if (accessExpiring || refreshExpiring) {
        this.refreshAccessToken({ force: Boolean(refreshExpiring) }).catch((err) => {
          this.#logger.warn?.('[feishu-im] background UAT keepalive failed:', err?.message);
        });
      }
    }, KEEPALIVE_INTERVAL_MS);
    this.#keepaliveTimer.unref?.();
  }

  dispose() {
    if (this.#keepaliveTimer) {
      clearInterval(this.#keepaliveTimer);
      this.#keepaliveTimer = null;
    }
    this.cancelLogin();
  }
}
