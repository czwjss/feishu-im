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

export const CONFIG_VERSION = 1;
export const APP_SECRET_REF = 'FEISHU_IM_APP_SECRET';
export const USER_TOKEN_SECRET_REF = 'FEISHU_IM_USER_TOKENS';

export const BRANDS = Object.freeze({ FEISHU: 'feishu', LARK: 'lark' });
export const BUSY_MODES = Object.freeze({ QUEUE: 'queue', STEER: 'steer' });
export const ACCESS_MODES = Object.freeze({ ALL: 'all', ALLOWLIST: 'allowlist' });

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
    bindings: resolve(config.bindingsPath ?? join(root, 'bindings.json')),
    avatarConfig: resolve(config.avatarConfigPath ?? join(root, 'avatar-config.json')),
    avatarState: resolve(config.avatarStatePath ?? join(root, 'avatar-state.json')),
    inboxDir: resolve(config.inboxDir ?? join(root, 'inbox')),
    customSkillsDir: resolve(config.customSkillsDir ?? join(home, 'feishu-skills')),
  });
}

function cleanString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function cleanStringList(value, limit = 200) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(cleanString).filter(Boolean))].slice(0, limit);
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

function normalizeAccess(value) {
  const src = value && typeof value === 'object' ? value : {};
  return Object.freeze({
    group: src.group === ACCESS_MODES.ALLOWLIST ? ACCESS_MODES.ALLOWLIST : ACCESS_MODES.ALL,
    allowOpenIds: Object.freeze(cleanStringList(src.allowOpenIds)),
    managers: Object.freeze(cleanStringList(src.managers)),
  });
}

const LEGACY_SKILL_MAP = Object.freeze({
  'feishu-shared': null,
  'feishu-im': 'feishu-im-reply',
  'feishu-reply-style': 'feishu-im-reply',
  'feishu-docs-wiki': 'feishu-docs',
  'feishu-openapi-explorer': 'feishu-workspace-ops',
  'feishu-avatar': 'feishu-im-reply',
  'feishu-avatar-reply': 'feishu-im-reply',
});

function cleanSkillList(value, limit = 20) {
  if (!Array.isArray(value)) return [];
  const mapped = [];
  for (const raw of value) {
    const s = cleanString(raw);
    if (!s) continue;
    if (Object.hasOwn(LEGACY_SKILL_MAP, s)) {
      if (LEGACY_SKILL_MAP[s]) mapped.push(LEGACY_SKILL_MAP[s]);
    } else {
      mapped.push(s);
    }
  }
  return [...new Set(mapped)].slice(0, limit);
}

function normalizeBoundSkills(value) {
  if (!value || typeof value !== 'object') value = {};
  const def = Object.freeze(cleanSkillList(value.default, 20));
  const avatarDefault = Object.freeze(cleanSkillList(value.avatarDefault ?? value.default, 20));
  const chats = {};
  if (value.chats && typeof value.chats === 'object') {
    for (const [chatId, skills] of Object.entries(value.chats)) {
      const id = cleanString(chatId);
      if (!id) continue;
      const list = cleanSkillList(skills, 20);
      if (list.length) chats[id] = Object.freeze(list);
    }
  }
  return Object.freeze({ default: def, avatarDefault, chats: Object.freeze(chats) });
}

export function normalizeAppConfig(value) {
  if (!value || typeof value !== 'object') return null;
  const appId = cleanString(value.appId);
  if (!appId) return null;
  const model = normalizeModel(value.model);
  const reasoningEffort = cleanString(value.reasoningEffort) ?? model?.reasoningEffort ?? null;
  return Object.freeze({
    appId,
    brand: normalizeBrand(value.brand),
    secretRef: cleanString(value.secretRef) ?? APP_SECRET_REF,
    botName: cleanString(value.botName),
    botOpenId: cleanString(value.botOpenId),
    workspace: cleanString(value.workspace),
    model,
    reasoningEffort,
    agentPreset: cleanString(value.agentPreset),
    permissionPreset: cleanString(value.permissionPreset),
    busyMode: value.busyMode === BUSY_MODES.STEER ? BUSY_MODES.STEER : BUSY_MODES.QUEUE,
    reactionEnabled: value.reactionEnabled !== false,
    reactionEmoji: cleanString(value.reactionEmoji) ?? 'Typing',
    respondToBotMessages: value.respondToBotMessages === true,
    access: normalizeAccess(value.access),
    boundSkills: normalizeBoundSkills(value.boundSkills),
    connectedAt: cleanString(value.connectedAt),
  });
}

function normalizeConfigDoc(value) {
  const src = value && typeof value === 'object' ? value : {};
  return Object.freeze({
    version: CONFIG_VERSION,
    app: normalizeAppConfig(src.app),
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
  get document() { return this.#store.value; }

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
      version: CONFIG_VERSION,
      app: {
        ...(prev.app ?? {}),
        ...fields,
        secretRef: nextRef,
      },
    }));
    return doc.app;
  }

  async updateBoundSkills(update) {
    const doc = await this.#store.update((prev) => {
      if (!prev.app) throw new Error('请先完成飞书应用接入，再绑定会话默认技能');
      return { ...prev, app: { ...prev.app, boundSkills: update(prev.app.boundSkills) } };
    });
    return doc.app.boundSkills;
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
    await this.#store.update(() => ({ version: CONFIG_VERSION, app: null }));
  }
}
