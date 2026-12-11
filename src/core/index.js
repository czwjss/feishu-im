/**
 * Layer 3A Core Runtime barrel & factory.
 *
 * Wires the single-app configuration, user OAuth v3 store/service, SDK app
 * registration, and unified dual-identity OpenAPI client.
 */
import { AppConfigStore, resolvePaths } from './store.js';
import { AppRegistrationService } from './app-register.js';
import { UserAuthService, UserTokenStore } from './auth-user.js';
import { FeishuCoreClient } from './client.js';
import { ContactNameCache } from './contact-cache.js';
import { CardSkinStore } from './card-skins.js';

export * from './store.js';
export * from './scopes.js';
export * from './errors.js';
export * from './sandbox.js';
export * from './app-register.js';
export * from './auth-user.js';
export * from './client.js';
export * from './card-skins.js';
export { ContactNameCache } from './contact-cache.js';

export async function createCoreRuntime({
  config = {},
  credentials = null,
  logger = console,
  fetchImpl = globalThis.fetch,
  registerAppImpl = undefined,
  qrCodeImpl = undefined,
  sdkFactory = undefined,
  onRegistered = null,
} = {}) {
  const paths = resolvePaths(config);
  const configStore = await new AppConfigStore({ path: paths.config, credentials }).load();
  const tokenStore = await new UserTokenStore({ path: paths.userToken, credentials }).load();

  const userAuth = new UserAuthService({
    configStore,
    tokenStore,
    fetchImpl,
    ...(qrCodeImpl ? { qrCodeImpl } : {}),
    logger,
  });

  const client = new FeishuCoreClient({
    configStore,
    userAuth,
    ...(sdkFactory ? { sdkFactory } : {}),
  });

  const contactCache = new ContactNameCache({ client });
  const skins = await new CardSkinStore({
    path: paths.skinCache,
    configStore,
    client,
    logger,
  }).load();

  const registration = new AppRegistrationService({
    configStore,
    ...(registerAppImpl ? { registerAppImpl } : {}),
    ...(qrCodeImpl ? { qrCodeImpl } : {}),
    fetchImpl,
    onRegistered: async (saved, result) => {
      client.invalidate();
      contactCache.clear();
      skins.invalidate();
      if (typeof onRegistered === 'function') {
        await onRegistered(saved, result);
      }
    },
    logger,
  });

  return {
    paths,
    configStore,
    tokenStore,
    userAuth,
    registration,
    client,
    contactCache,
    skins,
    resolveAdmin: () => configStore.resolveAdmin(userAuth),
    resolveAdminOpenId: () => configStore.resolveAdminOpenId(userAuth),
    dispose() {
      registration.dispose();
      userAuth.dispose();
      contactCache.clear();
      skins.dispose();
      client.invalidate();
    },
  };
}
