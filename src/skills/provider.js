/**
 * Layer 1 · DSH `ctx.skills` provider for bundled Feishu skills.
 *
 * Exposes bundled workflow skills from `feishu-im/skills/` at rank 600.
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BUNDLED_SKILLS_DIR = fileURLToPath(new URL('../../skills', import.meta.url));
export const BUNDLED_RANK = 600;
export const KEBAB_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const BUNDLED_PROVIDER_NAME = 'feishu-im:bundled';

/**
 * Parse simple YAML frontmatter (`--- ... ---`) from a SKILL.md document.
 */
export function parseSkillMarkdown(raw) {
  const text = String(raw ?? '');
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { meta: {}, body: text.trim() };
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
    meta[key] = val === 'true' ? true : val === 'false' ? false : val;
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
    let resourceBase;

    if (entry.isDirectory()) {
      skillName = entry.name;
      filePath = join(dir, entry.name, 'SKILL.md');
      try {
        if (!(await stat(filePath)).isFile()) continue;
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
    const resolvedPath = resolve(filePath);

    candidates.push(Object.freeze({
      name,
      description,
      ...(whenToUse ? { whenToUse } : {}),
      invocation: Object.freeze({
        modelInvocable: meta['disable-model-invocation'] !== true,
        userInvocable: meta['user-invocable'] !== false,
      }),
      source,
      provider: providerName,
      path: resolvedPath,
      resourceBase,
      rank,
      locator: Object.freeze({ filePath: resolvedPath, expectedName: name }),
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

  constructor({ bundledDir = BUNDLED_SKILLS_DIR } = {}) {
    this.#bundledDir = resolve(bundledDir);
  }

  get bundledDir() { return this.#bundledDir; }

  async listBundled() {
    return scanSkillDir(this.#bundledDir, {
      source: 'bundled',
      providerName: BUNDLED_PROVIDER_NAME,
      rank: BUNDLED_RANK,
    });
  }

  /**
   * Register the bundled skill provider onto DSH `ctx.skills`.
   */
  install(skillsRegistry) {
    if (!skillsRegistry || typeof skillsRegistry.registerProvider !== 'function') {
      return () => {};
    }
    const dispose = skillsRegistry.registerProvider(() => ({
      name: BUNDLED_PROVIDER_NAME,
      list: async ({ signal } = {}) => {
        signal?.throwIfAborted?.();
        return this.listBundled();
      },
      get: async (candidate, { signal } = {}) => {
        signal?.throwIfAborted?.();
        return loadCandidateDefinition(candidate);
      },
    }));
    return () => {
      try { dispose?.(); } catch {}
    };
  }
}
