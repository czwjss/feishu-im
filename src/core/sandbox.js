/**
 * Local filesystem sandbox guard for media upload/download & file tools.
 *
 * Guarantees:
 * - Always blocks sensitive credential/system paths even under danger-full-access.
 * - Resolves symlinks (walking up to the nearest existing ancestor for new files)
 *   so symlink escapes cannot bypass workspace or blocklist boundaries.
 * - Respects DSH sandbox modes (`read-only`, `workspace-write`, `danger-full-access`).
 */
import { lstat, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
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

async function resolveRealOrNearestParent(targetPath) {
  const abs = resolve(targetPath);
  try {
    return await realpath(abs);
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }
  const missingSegments = [];
  let cursor = abs;
  while (true) {
    missingSegments.unshift(cursor.slice(dirname(cursor).length).replace(/^\/+/, ''));
    const parent = dirname(cursor);
    if (parent === cursor) return abs;
    cursor = parent;
    try {
      const realParent = await realpath(cursor);
      return resolve(realParent, ...missingSegments);
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
    }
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
  await assertPathPolicy(real, { workspaceDir, sandboxMode, homeDir });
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
