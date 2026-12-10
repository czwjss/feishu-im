/**
 * Scan-to-register / scan-to-upgrade Feishu app built directly on top of
 * `@larksuiteoapi/node-sdk` native `registerApp()`.
 */
import * as lark from '@larksuiteoapi/node-sdk';
import QRCode from 'qrcode';
import { randomUUID } from 'node:crypto';
import { BRANDS, brandEndpoints, normalizeBrand } from './store.js';
import { buildRegisterAddons, SCOPE_PRESETS, syncRemoteScopes } from './scopes.js';

export class AppRegistrationService {
  #configStore;
  #registerAppImpl;
  #qrCodeImpl;
  #fetchImpl;
  #onRegistered;
  #logger;
  #current = null;
  #seq = 0;
  #disposed = false;

  constructor({
    configStore,
    registerAppImpl = lark.registerApp,
    qrCodeImpl = (url) => QRCode.toDataURL(url, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: url.length > 600 ? 'L' : 'M',
    }),
    fetchImpl = globalThis.fetch,
    onRegistered = null,
    logger = console,
  }) {
    this.#configStore = configStore;
    this.#registerAppImpl = registerAppImpl;
    this.#qrCodeImpl = qrCodeImpl;
    this.#fetchImpl = fetchImpl;
    this.#onRegistered = onRegistered;
    this.#logger = logger;
  }

  status() {
    if (!this.#current) return { state: 'idle' };
    const {
      sessionId, state, qrUrl, qrDataUrl, expireAt, statusHint,
      preset, addonsSummary, resultAppId, brand, error,
    } = this.#current;
    return {
      sessionId,
      state,
      ...(qrUrl ? { qrUrl, qrTooDense: qrUrl.length > 600 } : {}),
      ...(qrDataUrl ? { qrDataUrl } : {}),
      ...(expireAt ? { expireAt } : {}),
      ...(statusHint ? { statusHint } : {}),
      preset,
      addonsSummary,
      ...(resultAppId ? { appId: resultAppId } : {}),
      ...(brand ? { brand } : {}),
      ...(error ? { error } : {}),
    };
  }

  cancel() {
    this.#seq += 1;
    if (!this.#current) return { state: 'idle' };
    this.#current.controller.abort();
    if (this.#current.state === 'pending') {
      this.#current.state = 'cancelled';
    }
    return this.status();
  }

  /**
   * Start a QR registration (new app) or permission upgrade (existing `appId`).
   * Resolves as soon as the QR code is ready; polling completes in background.
   */
  async begin({
    brand = BRANDS.FEISHU,
    preset = SCOPE_PRESETS.QUICK,
    domains = null,
    includeSendAsUser = true,
    appId = null,
    createOnly = false,
    appPreset = null,
  } = {}) {
    if (this.#disposed) {
      throw Object.assign(new Error('App registration service has been disposed'), { name: 'AbortError' });
    }
    const seq = ++this.#seq;
    if (this.#current?.state === 'pending') {
      this.#current.controller.abort();
      this.#current.state = 'cancelled';
    }

    const usePlatformDefault = preset === SCOPE_PRESETS.QUICK && !(Array.isArray(domains) && domains.length > 0);
    const { catalog, source: catalogSource } = usePlatformDefault
      ? { catalog: { version: 'platform-default' }, source: 'platform' }
      : await syncRemoteScopes({
        brand,
        fetchImpl: this.#fetchImpl,
      });
    if (this.#disposed || this.#seq !== seq) {
      throw Object.assign(new Error('App registration request cancelled or superseded'), { name: 'AbortError' });
    }
    const addons = usePlatformDefault
      ? null
      : buildRegisterAddons({ preset, domains, includeSendAsUser, catalog });
    const addonsSummary = addons
      ? {
        catalogVersion: catalog.version,
        catalogSource,
        tenantScopes: addons.scopes.tenant.length,
        userScopes: addons.scopes.user.length,
        events: addons.events.items.tenant.length,
        callbacks: addons.callbacks.items.length,
      }
      : {
        catalogVersion: 'platform-default',
        catalogSource: 'platform',
        mode: 'quick',
        tenantScopes: 0,
        userScopes: 0,
        events: 0,
        callbacks: 0,
      };

    const controller = new AbortController();
    const session = {
      sessionId: randomUUID(),
      state: 'pending',
      controller,
      qrUrl: null,
      qrDataUrl: null,
      expireAt: null,
      statusHint: 'initializing',
      preset,
      addonsSummary,
      resultAppId: null,
      brand: normalizeBrand(brand),
      error: null,
    };
    this.#current = session;

    const ep = brandEndpoints(brand);
    let resolveQr;
    let rejectQr;
    const qrReady = new Promise((res, rej) => {
      resolveQr = res;
      rejectQr = rej;
    });
    let qrSettled = false;
    const onAbortBeforeQr = () => {
      if (!qrSettled) {
        qrSettled = true;
        rejectQr(Object.assign(new Error('App registration cancelled'), { name: 'AbortError' }));
      }
    };
    controller.signal.addEventListener('abort', onAbortBeforeQr, { once: true });
    const settleQrResolve = () => {
      if (qrSettled) return;
      qrSettled = true;
      controller.signal.removeEventListener('abort', onAbortBeforeQr);
      resolveQr();
    };
    const settleQrReject = (err) => {
      if (qrSettled) return;
      qrSettled = true;
      controller.signal.removeEventListener('abort', onAbortBeforeQr);
      rejectQr(err);
    };

    const runPromise = Promise.resolve().then(() => this.#registerAppImpl({
      domain: ep.accountsDomain,
      source: 'dsh-feishu-im',
      signal: controller.signal,
      ...(appPreset ? { appPreset } : {}),
      ...(addons ? { addons } : {}),
      ...(appId ? { appId } : {}),
      ...(createOnly ? { createOnly: true } : {}),
      onQRCodeReady: (info) => {
        if (session.controller.signal.aborted || this.#disposed || this.#current !== session) return;
        session.qrUrl = info.url;
        session.expireAt = Date.now() + ((info.expireIn ?? 600) * 1000);
        session.statusHint = 'waiting_scan';
        Promise.resolve(this.#qrCodeImpl(info.url))
          .then((dataUrl) => {
            if (session.controller.signal.aborted || this.#disposed || this.#current !== session) {
              settleQrReject(Object.assign(new Error('App registration cancelled'), { name: 'AbortError' }));
              return;
            }
            session.qrDataUrl = dataUrl;
            settleQrResolve();
          })
          .catch((err) => {
            if (!session.controller.signal.aborted) {
              session.state = 'failed';
              session.error = err?.message || String(err);
            }
            controller.signal.removeEventListener('abort', onAbortBeforeQr);
            session.controller.abort();
            settleQrReject(err);
          });
      },
      onStatusChange: (info) => {
        if (info?.status) session.statusHint = info.status;
      },
    }));

    runPromise
      .then(async (result) => {
        if (session.controller.signal.aborted || this.#disposed || this.#current !== session) return;
        const resolvedBrand = normalizeBrand(result?.user_info?.tenant_brand ?? brand);
        const existing = this.#configStore.app;
        const rawAdmin = result?.user_info?.open_id ?? result?.user_info?.openId ?? '';
        const scannedAdminOpenId = typeof rawAdmin === 'string' && rawAdmin.trim() ? rawAdmin.trim() : '';
        const shouldSeedAdmin = Boolean(
          scannedAdminOpenId
          && (!existing?.adminOpenId || existing.appId !== result.client_id),
        );
        const saved = await this.#configStore.saveApp(
          {
            appId: result.client_id,
            brand: resolvedBrand,
            ...(shouldSeedAdmin ? { adminOpenId: scannedAdminOpenId } : {}),
            connectedAt: new Date().toISOString(),
          },
          { appSecret: result.client_secret },
        );
        if (session.controller.signal.aborted || this.#disposed || this.#current !== session) return;
        session.resultAppId = saved.appId;
        session.brand = saved.brand;
        session.state = 'succeeded';
        session.statusHint = 'completed';
        if (typeof this.#onRegistered === 'function') {
          await this.#onRegistered(saved, result);
        }
      })
      .catch((err) => {
        if (session.controller.signal.aborted) {
          if (session.state !== 'failed') session.state = 'cancelled';
        } else {
          session.state = 'failed';
          session.error = err?.message
            || (err?.description ? `${err.code ? `[${err.code}] ` : ''}${err.description}` : String(err));
          this.#logger.warn?.('[feishu-im] app registration failed:', session.error);
        }
        settleQrReject(err);
      });

    await qrReady;
    return this.status();
  }

  dispose() {
    this.#disposed = true;
    this.cancel();
  }
}
