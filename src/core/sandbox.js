/**
 * Local filesystem sandbox guard for media upload/download & file tools.
 *
 * Guarantees:
 * - Always blocks sensitive credential/system paths even under danger-full-access.
 * - Resolves symlinks (walking up to the nearest existing ancestor for new files)
 *   so symlink escapes cannot bypass workspace or blocklist boundaries.
 * - Respects DSH sandbox modes (`read-only`, `workspace-write`, `danger-full-access`).
 */
import { lstat, readlink, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import { FeishuError } from './errors.js';

const SENSITIVE_HOME_REL = Object.freeze([
  '.dsh',
  '.ssh',
  '.aws',
  '.gnupg',
  '.kube',
  '.npmrc',
  '.netrc',
  '.git-credentials',
]);

const SENSITIVE_SYSTEM_ABS = Object.freeze([
  '/etc',
  '/private/etc',
  '/proc',
  '/sys',
  '/dev',
]);

function isInside(parent, child) {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

const MAX_SYMLINK_HOPS = 32;

async function resolveRealOrNearestParent(targetPath) {
  let current = resolve(targetPath);
  try {
    return await realpath(current);
  } catch (err) {
    if (err?.code !== 'ENOENT' && err?.code !== 'ELOOP') throw err;
  }

  let hops = 0;
  while (true) {
    const { root } = parse(current);
    const rest = current.slice(root.length);
    const segments = rest ? rest.split(sep).filter(Boolean) : [];
    let resolved = root;
    let restarted = false;

    for (let i = 0; i < segments.length; i += 1) {
      const candidate = join(resolved, segments[i]);
      let info;
      try {
        info = await lstat(candidate);
      } catch (err) {
        if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') {
          return join(resolved, ...segments.slice(i));
        }
        throw err;
      }
      if (info.isSymbolicLink()) {
        hops += 1;
        if (hops > MAX_SYMLINK_HOPS) {
          throw sandboxError('symlink_loop', `符号链接解析层级超过上限 (${MAX_SYMLINK_HOPS}): ${targetPath}`);
        }
        const linkTarget = await readlink(candidate);
        const expanded = isAbsolute(linkTarget) ? linkTarget : resolve(resolved, linkTarget);
        const remaining = segments.slice(i + 1);
        current = remaining.length > 0 ? resolve(expanded, ...remaining) : resolve(expanded);
        restarted = true;
        break;
      }
      resolved = candidate;
    }

    if (!restarted) return resolved;
  }
}

async function resolveSensitiveRoots(homeDir = homedir()) {
  const realHome = await resolveRealOrNearestParent(homeDir);
  const roots = [...SENSITIVE_SYSTEM_ABS];
  for (const rel of SENSITIVE_HOME_REL) {
    roots.push(join(realHome, rel));
  }
  return roots;
}

function sandboxError(subtype, message) {
  return new FeishuError({
    type: 'policy',
    subtype,
    message,
    retryable: false,
  });
}

function resolveCandidatePath(inputPath, workspaceDir) {
  if (typeof inputPath !== 'string' || !inputPath.trim()) {
    throw sandboxError('invalid_path', '文件路径不能为空');
  }
  const trimmed = inputPath.trim();
  if (isAbsolute(trimmed)) return resolve(trimmed);
  if (workspaceDir) return resolve(workspaceDir, trimmed);
  return resolve(trimmed);
}

async function assertPathPolicy(resolvedReal, { workspaceDir = null, sandboxMode = 'workspace-write', homeDir = homedir() }) {
  const sensitiveRoots = await resolveSensitiveRoots(homeDir);
  for (const root of sensitiveRoots) {
    if (isInside(root, resolvedReal)) {
      throw sandboxError('sensitive_path_blocked', `拒绝访问敏感系统或凭证路径: ${resolvedReal}`);
    }
  }
  if (sandboxMode !== 'danger-full-access' && workspaceDir) {
    const realWorkspace = await resolveRealOrNearestParent(workspaceDir);
    if (!isInside(realWorkspace, resolvedReal)) {
      throw sandboxError('outside_workspace', `路径超出当前工作区边界: ${resolvedReal}`);
    }
  }
}

/**
 * Validate a local file before uploading/sending it to Feishu.
 */
export async function assertReadableFile(inputPath, {
  workspaceDir = null,
  sandboxMode = 'workspace-write',
  maxBytes = null,
  homeDir = homedir(),
} = {}) {
  const candidate = resolveCandidatePath(inputPath, workspaceDir);
  const preResolved = await resolveRealOrNearestParent(candidate);
  await assertPathPolicy(preResolved, { workspaceDir, sandboxMode, homeDir });
  let info;
  try {
    info = await stat(candidate);
  } catch (err) {
    throw sandboxError('file_not_found', `文件不存在或无法读取: ${candidate}`);
  }
  if (!info.isFile()) {
    throw sandboxError('not_a_file', `目标不是普通文件: ${candidate}`);
  }
  const real = await realpath(candidate);
  if (real !== preResolved) {
    await assertPathPolicy(real, { workspaceDir, sandboxMode, homeDir });
  }
  if (maxBytes != null && info.size > maxBytes) {
    throw sandboxError('file_too_large', `文件大小 (${info.size} B) 超出限制 (${maxBytes} B)`);
  }
  return { path: real, size: info.size };
}

/**
 * Validate a local destination path before downloading from Feishu.
 */
export async function assertWritableFile(inputPath, {
  workspaceDir = null,
  sandboxMode = 'workspace-write',
  noOverwrite = true,
  homeDir = homedir(),
} = {}) {
  if (sandboxMode === 'read-only') {
    throw sandboxError('read_only_sandbox', '当前处于只读沙箱模式，不允许写入本地文件');
  }
  const candidate = resolveCandidatePath(inputPath, workspaceDir);
  const real = await resolveRealOrNearestParent(candidate);
  await assertPathPolicy(real, { workspaceDir, sandboxMode, homeDir });

  if (noOverwrite) {
    try {
      await lstat(real);
      throw sandboxError('file_exists', `目标文件已存在且禁止覆盖: ${real}`);
    } catch (err) {
      if (err instanceof FeishuError) throw err;
      if (err?.code !== 'ENOENT') throw err;
    }
  }
  return { path: real };
}
