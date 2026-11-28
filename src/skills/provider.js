/**
 * Layer 1 · DSH `ctx.skills` provider & custom skills manager.
 *
 * - Exposes bundled generic skills from `feishu-im/skills/` at rank 600.
 * - Exposes user-extensible custom skills from `~/.dsh/feishu-skills/` at rank 350
 *   so same-name custom skills automatically override bundled defaults.
 * - Watches the custom skills directory (debounced) and calls `control.invalidate()`
 *   so edits from disk or the Management Console take effect live.
 */
import { constants, watch } from 'node:fs';
import { copyFile, lstat, mkdir, readdir, readFile, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BUNDLED_SKILLS_DIR = fileURLToPath(new URL('../../skills', import.meta.url));
export const BUNDLED_RANK = 600;
export const CUSTOM_RANK = 350;
export const KEBAB_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Parse simple YAML frontmatter (`--- ... ---`) from a SKILL.md document.
 */
export function parseSkillMarkdown(raw) {
  const text = String(raw ?? '');
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return { meta: {}, body: text.trim() };
  }
  const meta = {};
  for (const line of match[1].split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const sep = trimmed.indexOf(':');
    if (sep <= 0) continue;
    const key = trimmed.slice(0, sep).trim();
    let val = trimmed.slice(sep + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (val === 'true') meta[key] = true;
    else if (val === 'false') meta[key] = false;
    else meta[key] = val;
  }
  return { meta, body: match[2].trim() };
}

async function scanSkillDir(dir, { source, providerName, rank }) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err?.code === 'ENOENT') return [];
    throw err;
  }

  const candidates = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    let skillName = null;
    let filePath = null;
    let resourceBase = undefined;

    if (entry.isDirectory()) {
      skillName = entry.name;
      filePath = join(dir, entry.name, 'SKILL.md');
      try {
        const info = await stat(filePath);
        if (!info.isFile()) continue;
      } catch {
        continue;
      }
      resourceBase = { kind: 'directory', path: resolve(dir, entry.name) };
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      skillName = entry.name.slice(0, -3);
      filePath = join(dir, entry.name);
      resourceBase = { kind: 'directory', path: resolve(dir) };
    } else {
      continue;
    }

    if (!KEBAB_NAME_RE.test(skillName)) continue;

    let raw;
    try {
      raw = await readFile(filePath, 'utf8');
    } catch {
      continue;
    }
    const { meta } = parseSkillMarkdown(raw);
    const name = typeof meta.name === 'string' && KEBAB_NAME_RE.test(meta.name) ? meta.name : skillName;
    const description = typeof meta.description === 'string' && meta.description.trim()
      ? meta.description.trim()
      : `Feishu skill: ${name}`;
    const whenToUse = typeof meta['when-to-use'] === 'string' && meta['when-to-use'].trim()
      ? meta['when-to-use'].trim()
      : undefined;

    const invocation = Object.freeze({
      modelInvocable: meta['disable-model-invocation'] !== true,
      userInvocable: meta['user-invocable'] !== false,
    });

    candidates.push(Object.freeze({
      name,
      description,
      ...(whenToUse ? { whenToUse } : {}),
      invocation,
      source,
      provider: providerName,
      path: resolve(filePath),
      resourceBase,
      rank,
      locator: Object.freeze({ filePath: resolve(filePath), expectedName: name }),
      metadata: Object.freeze(meta),
    }));
  }

  candidates.sort((a, b) => a.name.localeCompare(b.name));
  return candidates;
}

async function loadCandidateDefinition(candidate) {
  const filePath = candidate?.locator?.filePath;
  if (!filePath) return undefined;
  let raw;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch {
    return undefined;
  }
  const { meta, body } = parseSkillMarkdown(raw);
  const parsedName = typeof meta.name === 'string' && KEBAB_NAME_RE.test(meta.name)
    ? meta.name
    : candidate.name;
  if (parsedName !== candidate.name) return undefined;
  return Object.freeze({
    name: candidate.name,
    description: typeof meta.description === 'string' && meta.description.trim()
      ? meta.description.trim()
      : candidate.description,
    ...(candidate.whenToUse ? { whenToUse: candidate.whenToUse } : {}),
    invocation: candidate.invocation,
    source: candidate.source,
    provider: candidate.provider,
    path: candidate.path,
    resourceBase: candidate.resourceBase,
    content: body,
    metadata: Object.freeze(meta),
  });
}

async function skillFileInfo(path) {
  return lstat(path).catch((err) => {
    if (err?.code === 'ENOENT') return null;
    throw err;
  });
}

async function skillDirectory(path, { create = false } = {}) {
  if (create) {
    await mkdir(path).catch((err) => {
      if (err?.code !== 'EEXIST') throw err;
    });
  }
  const info = await skillFileInfo(path);
  if (info && !info.isDirectory()) throw new Error(`Invalid skill directory: ${path}`);
  return Boolean(info);
}

function isSkillFilePath(file) {
  return typeof file === 'string' && !/[\\:\x00-\x1f]/.test(file)
    && file.split('/').every((part) => part && !part.startsWith('.') && part.trim() === part);
}

async function listSkillFiles(dir, prefix = '') {
  const files = [];
  for (const entry of await readdir(join(dir, prefix), { withFileTypes: true })) {
    const file = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (!isSkillFilePath(file) || file === 'SKILL.md') continue;
    if (entry.isDirectory()) files.push(...await listSkillFiles(dir, file));
    else if (entry.isFile()) files.push(file);
  }
  return files.sort();
}

async function prepareSkillFile(directory, file, { create = true } = {}) {
  let parent = directory;
  for (const part of file.split('/').slice(0, -1)) {
    parent = join(parent, part);
    if (!await skillDirectory(parent, { create })) return null;
  }
  return join(directory, file);
}

async function copyMissingSkillFiles(from, to) {
  for (const file of await listSkillFiles(from)) {
    const destination = await prepareSkillFile(to, file);
    await copyFile(join(from, file), destination, constants.COPYFILE_EXCL).catch((err) => {
      if (err?.code !== 'EEXIST') throw err;
    });
  }
}

async function pruneEmptyParents(filePath, stopDir) {
  const root = resolve(stopDir);
  let cur = resolve(dirname(filePath));
  while (cur !== root && cur.startsWith(`${root}/`)) {
    try {
      await rmdir(cur);
    } catch {
      break;
    }
    cur = dirname(cur);
  }
}

async function readSkillText(path) {
  const info = await skillFileInfo(path);
  if (!info?.isFile() || info.size > 1024 * 1024) return null;
  const buffer = await readFile(path);
  if (buffer.includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer);
  } catch {
    return null;
  }
}

export class FeishuSkillManager {
  #bundledDir;
  #customDir;
  #logger;
  #invalidators = new Set();
  #watchHooks = new Set();

  constructor({ bundledDir = BUNDLED_SKILLS_DIR, customDir, logger = console }) {
    this.#bundledDir = resolve(bundledDir);
    this.#customDir = resolve(customDir);
    this.#logger = logger;
  }

  get bundledDir() { return this.#bundledDir; }
  get customDir() { return this.#customDir; }

  notifyChanged() {
    for (const ensureWatch of this.#watchHooks) {
      try { ensureWatch(); } catch {}
    }
    for (const inv of this.#invalidators) {
      try { inv(); } catch {}
    }
  }

  /**
   * Register both bundled and custom providers onto DSH `ctx.skills`.
   */
  install(skillsRegistry) {
    if (!skillsRegistry || typeof skillsRegistry.registerProvider !== 'function') {
      return () => {};
    }
    const disposers = [];

    disposers.push(skillsRegistry.registerProvider((control) => {
      const providerName = 'feishu-im:bundled';
      return {
        name: providerName,
        list: async ({ signal } = {}) => {
          signal?.throwIfAborted?.();
          return scanSkillDir(this.#bundledDir, {
            source: 'bundled',
            providerName,
            rank: BUNDLED_RANK,
          });
        },
        get: async (candidate, { signal } = {}) => {
          signal?.throwIfAborted?.();
          return loadCandidateDefinition(candidate);
        },
      };
    }));

    disposers.push(skillsRegistry.registerProvider((control) => {
      const providerName = 'feishu-im:custom';
      const inv = () => control.invalidate();
      this.#invalidators.add(inv);

      let watcher = null;
      let debounceTimer = null;
      const triggerReload = () => {
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          debounceTimer = null;
          control.invalidate();
        }, 200);
        debounceTimer.unref?.();
      };

      const startWatch = () => {
        if (watcher) return;
        try {
          try {
            watcher = watch(this.#customDir, { persistent: false, recursive: true }, triggerReload);
          } catch (err) {
            if (err?.code === 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM') {
              watcher = watch(this.#customDir, { persistent: false }, triggerReload);
            } else {
              throw err;
            }
          }
          watcher.on('error', () => {
            watcher?.close();
            watcher = null;
          });
        } catch {
          watcher = null;
        }
      };
      startWatch();
      this.#watchHooks.add(startWatch);

      control.signal?.addEventListener?.('abort', () => {
        this.#invalidators.delete(inv);
        this.#watchHooks.delete(startWatch);
        if (debounceTimer) clearTimeout(debounceTimer);
        watcher?.close();
        watcher = null;
      }, { once: true });

      return {
        name: providerName,
        list: async ({ signal } = {}) => {
          signal?.throwIfAborted?.();
          startWatch();
          return scanSkillDir(this.#customDir, {
            source: 'custom',
            providerName,
            rank: CUSTOM_RANK,
          });
        },
        get: async (candidate, { signal } = {}) => {
          signal?.throwIfAborted?.();
          return loadCandidateDefinition(candidate);
        },
      };
    }));

    return () => {
      for (const dispose of disposers) {
        try { dispose(); } catch {}
      }
    };
  }

  /** List both bundled and custom skills for the Management Console. */
  async listAll() {
    const [bundled, custom] = await Promise.all([
      scanSkillDir(this.#bundledDir, { source: 'bundled', providerName: 'feishu-im:bundled', rank: BUNDLED_RANK }),
      scanSkillDir(this.#customDir, { source: 'custom', providerName: 'feishu-im:custom', rank: CUSTOM_RANK }),
    ]);
    const customNames = new Set(custom.map((s) => s.name));
    return {
      bundled: bundled.map((s) => ({
        name: s.name,
        description: s.description,
        source: 'bundled',
        overridden: customNames.has(s.name),
      })),
      custom: custom.map((s) => ({
        name: s.name,
        description: s.description,
        source: 'custom',
      })),
    };
  }

  async #readSkill(name, source) {
    const root = source === 'custom' ? this.#customDir : this.#bundledDir;
    const directory = join(root, name);
    if (await skillDirectory(directory)) {
      const path = join(directory, 'SKILL.md');
      if ((await skillFileInfo(path))?.isFile()) return { path, directory, source };
    }
    const path = join(root, `${name}.md`);
    if ((await skillFileInfo(path))?.isFile()) return { path, directory: null, source };
    return null;
  }

  async readRaw(name, { prefer = 'custom' } = {}) {
    if (!KEBAB_NAME_RE.test(String(name ?? ''))) {
      throw new Error(`Invalid skill name "${name}" (must be kebab-case)`);
    }
    const fallback = prefer === 'bundled' ? 'custom' : 'bundled';
    const skill = await this.#readSkill(name, prefer) ?? await this.#readSkill(name, fallback);
    if (!skill) return null;

    const files = [];
    if (skill.directory) {
      for (const file of await listSkillFiles(skill.directory)) {
        files.push({ file, content: await readSkillText(join(skill.directory, file)) });
      }
    }
    return {
      name,
      source: skill.source,
      path: skill.path,
      content: await readFile(skill.path, 'utf8'),
      files,
      references: files.filter(({ file, content }) => file.startsWith('references/') && file.toLowerCase().endsWith('.md') && content !== null),
    };
  }

  async saveCustom(name, content, { file = 'SKILL.md', derive = false, create = false } = {}) {
    if (!KEBAB_NAME_RE.test(String(name ?? ''))) {
      throw new Error(`Invalid skill name "${name}" (must be kebab-case)`);
    }
    const custom = await this.#readSkill(name, 'custom');
    const bundled = await this.#readSkill(name, 'bundled');
    if (derive && !bundled) throw new Error('Bundled skill not found');
    if (!derive && (typeof content !== 'string' || (file === 'SKILL.md' && !content.trim()))) {
      throw new Error('Invalid skill content');
    }

    if (!isSkillFilePath(file) || (file !== 'SKILL.md' && (!custom || derive || file.toUpperCase() === 'SKILL.MD'))) {
      throw new Error('Invalid skill file path');
    }
    if (create && file === 'SKILL.md') throw new Error('SKILL.md already exists');
    if (file !== 'SKILL.md' && Buffer.byteLength(content) > 1024 * 1024) {
      throw new Error('技能文件不得超过 1 MB');
    }

    let path = custom?.path;
    const creatingOrMigratingDir = !custom || !custom.directory;
    if (creatingOrMigratingDir || custom.directory || file !== 'SKILL.md') {
      await mkdir(this.#customDir, { recursive: true });
      const dir = join(this.#customDir, name);
      await skillDirectory(dir, { create: true });
      // Copy bundled sibling files only on initial override/migration or explicit derive,
      // never on routine edits of an already-derived custom directory.
      if (bundled?.directory && (derive || creatingOrMigratingDir)) {
        await copyMissingSkillFiles(bundled.directory, dir);
      }
      path = await prepareSkillFile(dir, file);
      if (custom && !custom.directory) await rename(custom.path, join(dir, 'SKILL.md'));
    }
    if (file !== 'SKILL.md' && !create && await readSkillText(path) === null) {
      throw new Error('技能文件不存在，或不是可编辑的文本文件');
    }

    if (derive) {
      await copyFile(bundled.path, path, constants.COPYFILE_EXCL).catch((err) => {
        if (err?.code !== 'EEXIST') throw err;
      });
    } else {
      const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW
        | (create ? constants.O_EXCL : constants.O_TRUNC);
      await writeFile(path, file !== 'SKILL.md' || content.endsWith('\n') ? content : `${content}\n`, { encoding: 'utf8', flag: flags });
    }
    this.notifyChanged();
    return { name, source: 'custom', path };
  }

  async deleteCustomFile(name, file) {
    if (!KEBAB_NAME_RE.test(String(name ?? '')) || !isSkillFilePath(file) || file.toUpperCase() === 'SKILL.MD') {
      throw new Error('Invalid skill file path');
    }
    const custom = await this.#readSkill(name, 'custom');
    if (!custom?.directory) throw new Error('未找到自定义技能目录');
    const path = await prepareSkillFile(custom.directory, file, { create: false });
    const info = path && await skillFileInfo(path);
    if (!info) throw new Error('技能文件不存在');
    if (!info.isFile()) throw new Error('只能删除普通文件');

    await rm(path, { force: true });
    await pruneEmptyParents(path, custom.directory);
    this.notifyChanged();
    return { name, file, deleted: true };
  }

  async deleteCustom(name) {
    if (!KEBAB_NAME_RE.test(String(name ?? ''))) {
      throw new Error(`Invalid skill name "${name}" (must be kebab-case)`);
    }
    await rm(join(this.#customDir, name), { recursive: true, force: true });
    await rm(join(this.#customDir, `${name}.md`), { force: true });
    this.notifyChanged();
    return { name, deleted: true };
  }
}
