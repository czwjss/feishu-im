/**
 * Layer 1 · DSH `ctx.skills` provider & custom skills manager.
 *
 * - Exposes bundled generic skills from `feishu-im/skills/` at rank 600.
 * - Exposes user-extensible custom skills from `~/.dsh/feishu-skills/` at rank 350
 *   so same-name custom skills automatically override bundled defaults.
 * - Watches the custom skills directory (debounced) and calls `control.invalidate()`
 *   so edits from disk or the Management Console take effect live.
 */
import { watch } from 'node:fs';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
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

export class FeishuSkillManager {
  #bundledDir;
  #customDir;
  #logger;
  #invalidators = new Set();

  constructor({ bundledDir = BUNDLED_SKILLS_DIR, customDir, logger = console }) {
    this.#bundledDir = resolve(bundledDir);
    this.#customDir = resolve(customDir);
    this.#logger = logger;
  }

  get bundledDir() { return this.#bundledDir; }
  get customDir() { return this.#customDir; }

  notifyChanged() {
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
        try {
          watcher = watch(this.#customDir, { persistent: false }, triggerReload);
          watcher.on('error', () => {
            watcher?.close();
            watcher = null;
          });
        } catch {
          watcher = null;
        }
      };
      startWatch();

      control.signal?.addEventListener?.('abort', () => {
        this.#invalidators.delete(inv);
        if (debounceTimer) clearTimeout(debounceTimer);
        watcher?.close();
        watcher = null;
      }, { once: true });

      return {
        name: providerName,
        list: async ({ signal } = {}) => {
          signal?.throwIfAborted?.();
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

  async readRaw(name, { prefer = 'custom' } = {}) {
    if (!KEBAB_NAME_RE.test(String(name ?? ''))) {
      throw new Error(`Invalid skill name "${name}" (must be kebab-case)`);
    }
    const order = prefer === 'bundled'
      ? [join(this.#bundledDir, name, 'SKILL.md'), join(this.#customDir, name, 'SKILL.md')]
      : [join(this.#customDir, name, 'SKILL.md'), join(this.#bundledDir, name, 'SKILL.md')];

    for (const p of order) {
      try {
        const content = await readFile(p, 'utf8');
        const source = p.startsWith(this.#customDir) ? 'custom' : 'bundled';
        return { name, source, path: p, content };
      } catch (err) {
        if (err?.code !== 'ENOENT') throw err;
      }
    }
    return null;
  }

  async saveCustom(name, content) {
    if (!KEBAB_NAME_RE.test(String(name ?? ''))) {
      throw new Error(`Invalid skill name "${name}" (must be kebab-case)`);
    }
    if (typeof content !== 'string' || !content.trim()) {
      throw new Error('Skill content cannot be empty');
    }
    const dir = join(this.#customDir, name);
    await mkdir(dir, { recursive: true });
    const filePath = join(dir, 'SKILL.md');
    await writeFile(filePath, content.endsWith('\n') ? content : `${content}\n`, 'utf8');
    this.notifyChanged();
    return { name, source: 'custom', path: filePath };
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
