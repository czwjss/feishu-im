/**
 * Lightweight atomic JSON persistence and single-app configuration store.
 *
 * Design notes:
 * - Writes go through a serialized queue + 0600 temp-file atomic rename.
 * - Single-app config (`app`) is encapsulated cleanly so future multi-app
 *   expansion only needs to promote `app` -> `apps[]`.
 * - Secrets never live in config.json; they are stored in DSH `credentials`.
 */
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes } from 'node:crypto';

export const CONFIG_VERSION = 2;
export const CONTROL_PRESET_ID = 'feishu-control';
export const APP_SECRET_REF = 'FEISHU_IM_APP_SECRET';
export const USER_TOKEN_SECRET_REF = 'FEISHU_IM_USER_TOKENS';

export const BRANDS = Object.freeze({ FEISHU: 'feishu', LARK: 'lark' });
export const BUSY_MODES = Object.freeze({ QUEUE: 'queue', STEER: 'steer' });

export function assertNonControlPreset(agentPreset) {
  if (typeof agentPreset === 'string' && agentPreset.trim() === CONTROL_PRESET_ID) {
    throw Object.assign(
      new Error(`Agent preset "${CONTROL_PRESET_ID}" 为飞书总控专用，不能配置为业务或分身会话默认 Preset`),
      { code: 'reserved_preset' },
    );
  }
}

export function normalizeBrand(value) {
  return value === BRANDS.LARK ? BRANDS.LARK : BRANDS.FEISHU;
}

export function brandEndpoints(brand = BRANDS.FEISHU) {
  if (normalizeBrand(brand) === BRANDS.LARK) {
    return Object.freeze({
      brand: BRANDS.LARK,
      open: 'https://open.larksuite.com',
      accounts: 'https://accounts.larksuite.com',
      domain: 'open.larksuite.com',
      accountsDomain: 'accounts.larksuite.com',
    });
  }
  return Object.freeze({
    brand: BRANDS.FEISHU,
    open: 'https://open.feishu.cn',
    accounts: 'https://accounts.feishu.cn',
    domain: 'open.feishu.cn',
    accountsDomain: 'accounts.feishu.cn',
  });
}

export function resolvePaths(config = {}) {
  const home = resolve(config.dshHome ?? process.env.DSH_HOME ?? join(homedir(), '.dsh'));
  const root = resolve(config.dataDir ?? join(home, 'integrations', 'feishu-im'));
  return Object.freeze({
    home,
    root,
    config: resolve(config.configPath ?? join(root, 'config.json')),
    userToken: resolve(config.userTokenPath ?? join(root, 'user-token.json')),
    bridgeState: resolve(config.bridgeStatePath ?? join(root, 'bridge-state.json')),
    avatarConfig: resolve(config.avatarConfigPath ?? join(root, 'avatar-config.json')),
    avatarState: resolve(config.avatarStatePath ?? join(root, 'avatar-state.json')),
    inboxDir: resolve(config.inboxDir ?? join(root, 'inbox')),
    customSkillsDir: resolve(config.customSkillsDir ?? join(home, 'feishu-skills')),
  });
}

function cleanString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function definedFields(patch) {
  if (!patch || typeof patch !== 'object') return {};
  const out = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

export class JsonStore {
  #path;
  #normalize;
  #value;
  #queue = Promise.resolve();

  constructor(path, normalize = (v) => v) {
    this.#path = path;
    this.#normalize = normalize;
    this.#value = normalize(null);
  }

  get path() { return this.#path; }
  get value() { return this.#value; }

  async load() {
    try {
      const text = await readFile(this.#path, 'utf8');
      this.#value = this.#normalize(JSON.parse(text));
    } catch (err) {
      if (err?.code === 'ENOENT') {
        this.#value = this.#normalize(null);
      } else {
        throw err;
      }
    }
    return this;
  }

  async update(mutator) {
    const run = this.#queue.then(async () => {
      const next = this.#normalize(await mutator(this.#value));
      await this.#writeAtomic(next);
      this.#value = next;
      return next;
    });
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async clear() {
    const run = this.#queue.then(async () => {
      this.#value = this.#normalize(null);
      try {
        await unlink(this.#path);
      } catch (err) {
        if (err?.code !== 'ENOENT') throw err;
      }
      return this.#value;
    });
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async #writeAtomic(data) {
    const dir = dirname(this.#path);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.#path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    try {
      await writeFile(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
      await rename(tmp, this.#path);
    } catch (err) {
      await unlink(tmp).catch(() => undefined);
      throw err;
    }
  }
}

function normalizeModel(value) {
  if (!value || typeof value !== 'object') return null;
  const provider = cleanString(value.provider);
  const model = cleanString(value.model);
  if (!provider || !model) return null;
  const reasoningEffort = cleanString(value.reasoningEffort);
  return Object.freeze({ provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) });
}

function cleanSkillList(value, limit = 20) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(cleanString).filter(Boolean))].slice(0, limit);
}

export function normalizeAppConfig(value) {
  if (!value || typeof value !== 'object') return null;
  const appId = cleanString(value.appId);
  if (!appId) return null;
  return Object.freeze({
    appId,
    brand: normalizeBrand(value.brand),
    secretRef: cleanString(value.secretRef) ?? APP_SECRET_REF,
    botName: cleanString(value.botName),
    botOpenId: cleanString(value.botOpenId),
    adminOpenId: cleanString(value.adminOpenId),
    connectedAt: cleanString(value.connectedAt),
  });
}

const CONTROL_TITLE_MAX_CHARS = 120;

function cleanBoundedString(value, maxChars) {
  const s = cleanString(value);
  if (!s) return null;
  const sliced = s.length > maxChars ? s.slice(0, maxChars).trim() : s;
  return sliced || null;
}

export function normalizeBridgeConfig(value) {
  const src = value && typeof value === 'object' ? value : {};
  const model = normalizeModel(src.model);
  const reasoningEffort = cleanString(src.reasoningEffort) ?? model?.reasoningEffort ?? null;
  const rawPreset = cleanString(src.agentPreset);
  const agentPreset = rawPreset === CONTROL_PRESET_ID ? null : rawPreset;
  return Object.freeze({
    enabled: src.enabled !== false,
    busyMode: src.busyMode === BUSY_MODES.STEER ? BUSY_MODES.STEER : BUSY_MODES.QUEUE,
    reactionEnabled: src.reactionEnabled !== false,
    reactionEmoji: cleanString(src.reactionEmoji) ?? 'Typing',
    workspace: cleanString(src.workspace),
    model,
    reasoningEffort,
    agentPreset,
    permissionPreset: cleanString(src.permissionPreset),
    controlWorkspace: cleanString(src.controlWorkspace),
    controlTitle: cleanBoundedString(src.controlTitle, CONTROL_TITLE_MAX_CHARS),
    controlModel: normalizeModel(src.controlModel),
    controlReasoningEffort: cleanString(src.controlReasoningEffort),
  });
}

export function normalizeBoundSkills(value) {
  const src = value && typeof value === 'object' ? value : {};
  return Object.freeze({
    avatarDefault: Object.freeze(cleanSkillList(src.avatarDefault, 20)),
  });
}

export function resolveAdmin(app, userAuth = null) {
  const auth = typeof userAuth?.status === 'function' ? userAuth.status() : userAuth;
  const authOpenId = auth?.authorized === true ? cleanString(auth?.user?.openId) : null;
  if (authOpenId) {
    return Object.freeze({ openId: authOpenId, source: 'user_auth' });
  }
  const manualOpenId = cleanString(app?.adminOpenId);
  if (manualOpenId) {
    return Object.freeze({ openId: manualOpenId, source: 'manual' });
  }
  return Object.freeze({ openId: '', source: 'none' });
}

export function resolveAdminOpenId(app, userAuth = null) {
  return resolveAdmin(app, userAuth).openId;
}

function normalizeConfigDoc(value) {
  const src = value && typeof value === 'object' ? value : {};
  return Object.freeze({
    version: CONFIG_VERSION,
    app: normalizeAppConfig(src.app),
    bridge: normalizeBridgeConfig(src.bridge),
    boundSkills: normalizeBoundSkills(src.boundSkills),
  });
}

export class AppConfigStore {
  #store;
  #credentials;

  constructor({ path, credentials = null }) {
    this.#store = new JsonStore(path, normalizeConfigDoc);
    this.#credentials = credentials && typeof credentials.set === 'function' && typeof credentials.resolve === 'function'
      ? credentials
      : null;
  }

  get path() { return this.#store.path; }
  get app() { return this.#store.value.app; }
  get bridge() { return this.#store.value.bridge; }
  get boundSkills() { return this.#store.value.boundSkills; }
  get document() { return this.#store.value; }

  resolveAdmin(userAuth = null) {
    return resolveAdmin(this.app, userAuth);
  }

  resolveAdminOpenId(userAuth = null) {
    return resolveAdminOpenId(this.app, userAuth);
  }

  async load() {
    await this.#store.load();
    return this;
  }

  async saveApp(patch, { appSecret } = {}) {
    const fields = definedFields(patch);
    const nextRef = cleanString(fields.secretRef) ?? this.app?.secretRef ?? APP_SECRET_REF;
    if (typeof appSecret === 'string' && appSecret.trim()) {
      if (!this.#credentials) {
        throw new Error('DSH credentials service is required to store appSecret securely');
      }
      await this.#credentials.set(nextRef, appSecret.trim());
    }
    const doc = await this.#store.update((prev) => ({
      ...prev,
      version: CONFIG_VERSION,
      app: {
        ...(prev.app ?? {}),
        ...fields,
        secretRef: nextRef,
      },
    }));
    return doc.app;
  }

  async saveBridge(patch = {}) {
    const fields = definedFields(patch);
    if (Object.hasOwn(fields, 'agentPreset')) {
      assertNonControlPreset(fields.agentPreset);
    }
    const doc = await this.#store.update((prev) => ({
      ...prev,
      version: CONFIG_VERSION,
      bridge: {
        ...prev.bridge,
        ...fields,
      },
    }));
    return doc.bridge;
  }

  async updateBoundSkills(update) {
    const doc = await this.#store.update((prev) => ({
      ...prev,
      version: CONFIG_VERSION,
      boundSkills: update(prev.boundSkills),
    }));
    return doc.boundSkills;
  }

  async resolveSecret() {
    const app = this.app;
    if (!app || !this.#credentials) return null;
    try {
      const resolved = await this.#credentials.resolve(app.secretRef);
      return cleanString(resolved?.value);
    } catch {
      return null;
    }
  }

  async clearApp() {
    const ref = this.app?.secretRef ?? APP_SECRET_REF;
    if (this.#credentials) {
      await this.#credentials.unset?.(ref).catch(() => undefined);
    }
    await this.#store.update(() => ({
      version: CONFIG_VERSION,
      app: null,
      bridge: normalizeBridgeConfig(null),
      boundSkills: normalizeBoundSkills(null),
    }));
  }
}
