/**
 * Shared DSH tool contract helpers, parameter validation, and URL/token parsing.
 */
import { createWriteStream } from 'node:fs';
import { mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { randomBytes } from 'node:crypto';
import { FeishuError, toToolErrorEnvelope } from '../core/errors.js';

export const MAX_SEND_TEXT_LENGTH = 8_000;

const OMIT_VALUE = Symbol('omit');
const CYCLE_VALUE = Symbol('cycle');

function sanitizeJsonValue(value, seen) {
  if (value === null) return null;
  const kind = typeof value;
  if (kind === 'string' || kind === 'boolean') return value;
  if (kind === 'number') return Number.isFinite(value) ? value : null;
  if (kind === 'bigint') return value.toString();
  if (kind !== 'object') return OMIT_VALUE;

  if (value instanceof Number || value instanceof String || value instanceof Boolean) {
    return sanitizeJsonValue(value.valueOf(), seen);
  }
  if (seen.has(value)) throw CYCLE_VALUE;
  seen.add(value);
  try {
    if (typeof value.toJSON === 'function') {
      return sanitizeJsonValue(value.toJSON(), seen);
    }
    if (Array.isArray(value)) {
      const out = new Array(value.length);
      for (let i = 0; i < value.length; i += 1) {
        const cleaned = sanitizeJsonValue(value[i], seen);
        out[i] = cleaned === OMIT_VALUE ? null : cleaned;
      }
      return out;
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const cleaned = sanitizeJsonValue(v, seen);
      if (cleaned !== OMIT_VALUE) out[k] = cleaned;
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

function toLosslessJson(value) {
  try {
    const cleaned = sanitizeJsonValue(value, new Set());
    return cleaned === OMIT_VALUE ? null : cleaned;
  } catch {
    return null;
  }
}

export function coreIdentityCacheKey(core) {
  const appId = core?.configStore?.app?.appId ?? '';
  const openId = core?.userAuth?.status?.()?.user?.openId ?? '';
  return `${appId}:${openId}`;
}

export function sleepWithSignal(ms, signal) {
  if (signal?.aborted) {
    return Promise.reject(signal.reason ?? Object.assign(new Error('Aborted'), { name: 'AbortError' }));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, ms);
    timer.unref?.();
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

export async function writeStreamOrDataAtomic(readable, destPath) {
  await mkdir(dirname(destPath), { recursive: true });
  const tmp = `${destPath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    if (Buffer.isBuffer(readable)) await writeFile(tmp, readable);
    else if (typeof readable === 'string') await writeFile(tmp, readable, 'utf8');
    else await pipeline(readable, createWriteStream(tmp));
    await rename(tmp, destPath);
    return (await stat(destPath)).size;
  } catch (err) {
    await unlink(tmp).catch(() => undefined);
    throw err;
  }
}

export function renderToolResult(value, summary = '') {
  const clean = toLosslessJson(value);
  const out = clean && typeof clean === 'object' && !Array.isArray(clean)
    ? clean
    : { ok: true, value: clean };
  if (typeof summary === 'string' && summary) {
    out.summary = summary;
  }
  return out;
}

export const DEFAULT_FEISHU_TOOL_OUTPUT = Object.freeze({
  schema: Object.freeze({
    type: 'object',
    additionalProperties: true,
    properties: Object.freeze({
      ok: Object.freeze({ type: 'boolean' }),
      summary: Object.freeze({ type: 'string' }),
      image: Object.freeze({ type: 'object', additionalProperties: true }),
    }),
  }),
  render(_args, value) {
    if (value?.image && typeof value.image === 'object') {
      const summary = typeof value.summary === 'string' && value.summary
        ? value.summary
        : `已读取飞书图片（${value.mediaType ?? 'image'}, ${value.bytes ?? 0} 字节）。`;
      return [
        { type: 'text', text: summary },
        { type: 'image', attachment: value.image },
      ];
    }
    const obj = value && typeof value === 'object' && !Array.isArray(value) ? value : { value };
    const { summary, ...rest } = obj;
    const parts = [];
    if (typeof summary === 'string' && summary) parts.push(summary);
    parts.push(JSON.stringify(rest));
    return [{ type: 'text', text: parts.join('\n') }];
  },
});

export async function resolveToolEnv(context, harness = null) {
  const agent = context?.agent;
  let cwd = '';
  if (agent) {
    if (typeof harness?.workingDirectoryOf === 'function') {
      const resolved = await harness.workingDirectoryOf(agent, context?.signal);
      if (typeof resolved === 'string' && resolved.trim()) cwd = resolved.trim();
    }
    if (!cwd) {
      const fromHeader = agent.session?.header?.cwd ?? agent.session?.cwd;
      if (typeof fromHeader === 'string' && fromHeader.trim()) cwd = fromHeader.trim();
    }
  }
  let sandboxMode = 'workspace-write';
  try {
    const mode = harness?.sandboxModeOf?.(agent?.session);
    if (typeof mode === 'string' && mode) sandboxMode = mode;
  } catch {}
  return {
    cwd,
    sandboxMode,
    signal: context?.signal,
  };
}

/**
 * Block Feishu write/mutation actions when the active DSH session is in `read-only` mode.
 */
export function assertWriteAllowed(env, actionDesc = '写操作') {
  if (env?.sandboxMode === 'read-only') {
    throw new FeishuError({
      type: 'permission',
      subtype: 'session_read_only',
      message: `当前会话处于只读权限模式，禁止执行飞书写操作（${actionDesc}）。`,
      retryable: false,
      hint: '请将当前会话切换到可写权限档位后再重试。',
    });
  }
}

/**
 * Pure, non-throwing identity helper for `errorContext(args)` so error envelopes
 * always match the runtime identity resolved by `resolveActionIdentity()`.
 */
export function resolveErrorIdentity(requested = 'auto', { defaultIdentity = 'user', requireUser = false } = {}) {
  if (requireUser) return 'user';
  if (requested === 'bot' || requested === 'user') return requested;
  return defaultIdentity === 'bot' ? 'bot' : 'user';
}

/**
 * Resolve execution identity with UAT-first (`'user'`) default and ZERO silent fallback
 * from `'user'` to `'bot'` when user authorization is absent.
 */
export function resolveActionIdentity(core, requested = 'auto', { defaultIdentity = 'user', requireUser = false } = {}) {
  if (requireUser && requested === 'bot') {
    throw new FeishuError({
      type: 'validation',
      subtype: 'user_identity_required',
      message: '该飞书接口仅支持以个人用户身份（identity="user"）调用，机器人身份不可用。',
      retryable: false,
    });
  }
  const resolved = resolveErrorIdentity(requested, { defaultIdentity, requireUser });
  if (resolved === 'user' && core?.userAuth?.status?.()?.authorized === false) {
    throw new FeishuError({
      type: 'auth',
      subtype: 'user_not_authorized',
      message: '当前用户尚未扫码授权个人身份，无法以用户身份（identity="user"）调用飞书接口。',
      retryable: false,
      hint: '请在管理中控台完成飞书个人身份扫码授权；若仅需机器人向管理员发私信通知或调用应用身份接口，可显式传入 identity="bot"。',
    });
  }
  return resolved;
}

/**
 * Non-throwing predicate checking whether `agent` belongs to the exclusive `feishu-control`
 * preset (and NEVER an Avatar Worker session). Safe inside DSH `when(ctx)` activation hooks.
 */
export function isControlSessionAgent(agent, { isControlAgent = null, avatarSendTracker = null } = {}) {
  if (!agent || typeof isControlAgent !== 'function') return false;
  try {
    const sid = agent.session?.id;
    if (sid && avatarSendTracker?.isAvatarSession?.(sid)) return false;
    return Boolean(isControlAgent(agent));
  } catch {
    return false;
  }
}

/**
 * Runtime defense-in-depth guard blocking Feishu business tools inside `feishu-control` sessions.
 */
export function assertNotControlSession(context, { isControlAgent = null, avatarSendTracker = null, toolName = '该工具' } = {}) {
  if (isControlSessionAgent(context?.agent, { isControlAgent, avatarSendTracker })) {
    throw new FeishuError({
      type: 'permission',
      subtype: 'tool_not_available_in_control_session',
      message: `飞书总控会话（feishu-control）禁止直接调用业务工具 ${toolName}，请通过 feishu_control 切换或派发到业务会话执行。`,
      retryable: false,
      hint: 'Use feishu_control to focus, create, or prompt a business session instead.',
    });
  }
}

function checkScalarType(type, val) {
  if (type === 'integer') return Number.isInteger(val);
  if (type === 'number') return typeof val === 'number' && Number.isFinite(val);
  if (type === 'array') return Array.isArray(val);
  if (type === 'object') return Boolean(val && typeof val === 'object' && !Array.isArray(val));
  if (type === 'string' || type === 'boolean') return typeof val === type;
  return true;
}

/**
 * Define a DSH tool with strict parameter validation and DSH-native error throwing.
 *
 * - Strips internal helper fields (`errorContext`) before exporting to DSH `ctx.tools.register`.
 * - On failure, throws an Error containing both a readable summary and the structured
 *   Feishu error envelope JSON (with `err.code` & `err.envelope` attached) per DSH host contract.
 */
export function defineFeishuTool(def) {
  const { errorContext, beforeExecute, execute: rawExecute, ...publicDef } = def;
  const { properties = {}, required = [] } = publicDef.parameters ?? {};

  return Object.freeze({
    ...publicDef,
    output: publicDef.output ?? DEFAULT_FEISHU_TOOL_OUTPUT,
    async execute(args = {}, context) {
      try {
        if (typeof beforeExecute === 'function') {
          await beforeExecute(args, context);
        }
        if (!args || typeof args !== 'object' || Array.isArray(args)) {
          throw new FeishuError({
            type: 'validation',
            subtype: 'invalid_args',
            message: `${publicDef.name} 需要传入 JSON 对象参数`,
          });
        }
        for (const key of Object.keys(args)) {
          if (!Object.hasOwn(properties, key)) {
            throw new FeishuError({
              type: 'validation',
              subtype: 'unknown_param',
              message: `${publicDef.name} 不支持参数 "${key}"；可用参数: ${Object.keys(properties).join(', ')}`,
            });
          }
          const val = args[key];
          if (val === undefined) continue;
          const rule = properties[key];
          if (!checkScalarType(rule.type, val)) {
            throw new FeishuError({
              type: 'validation',
              subtype: 'invalid_type',
              message: `参数 ${key} 必须为 ${rule.type}`,
            });
          }
          if (rule.type === 'array' && rule.items?.type) {
            for (const elem of val) {
              if (!checkScalarType(rule.items.type, elem)) {
                throw new FeishuError({
                  type: 'validation',
                  subtype: 'invalid_type',
                  message: `参数 ${key} 的数组元素必须全部为 ${rule.items.type}`,
                });
              }
            }
          }
          if (rule.enum && !rule.enum.includes(val)) {
            throw new FeishuError({
              type: 'validation',
              subtype: 'invalid_enum',
              message: `参数 ${key} 必须为 ${rule.enum.join(' | ')}`,
            });
          }
        }
        for (const reqKey of required) {
          if (!Object.hasOwn(args, reqKey) || args[reqKey] === undefined || args[reqKey] === '') {
            throw new FeishuError({
              type: 'validation',
              subtype: 'missing_param',
              message: `${publicDef.name} 缺少必填参数 "${reqKey}"`,
            });
          }
        }

        return await rawExecute(args, context);
      } catch (err) {
        const envelope = toToolErrorEnvelope(err, errorContext?.(args) ?? {});
        const summary = envelope.error?.message || err?.message || '飞书工具调用失败';
        const wrapped = new Error(`${summary}\n${JSON.stringify(envelope)}`);
        wrapped.code = envelope.error?.subtype || envelope.error?.type || 'feishu_error';
        wrapped.envelope = envelope;
        throw wrapped;
      }
    },
  });
}

/**
 * Parse a Feishu document / wiki / drive URL or typed token reference.
 * Supports:
 * - Full URLs: https://xxx.feishu.cn/docx/<token>#share-<blockId>
 *              https://xxx.larksuite.com/wiki/<token>
 *              https://xxx.feishu.cn/drive/folder/<token>
 *              https://xxx.feishu.cn/file/<token>
 * - Prefixed tokens: `docx:<token>`, `wiki:<token>`, `folder:<token>`, `file:<token>`, `wiki_space:<id>`
 * - Raw tokens: `doxcn...` or plain token
 */
export function parseFeishuResourceRef(input) {
  if (typeof input !== 'string' || !input.trim()) {
    throw new FeishuError({
      type: 'validation',
      subtype: 'invalid_ref',
      message: '请提供有效的飞书链接或资源 token',
    });
  }
  const raw = input.trim();

  // Handle prefixed shorthand: `wiki:xxx`, `docx:xxx`, `folder:xxx`, `file:xxx`, `wiki_space:xxx`
  const prefixMatch = raw.match(/^(docx|doc|wiki|folder|file|wiki_space|sheet|bitable):([^\s#?]+)(?:#(.+))?$/i);
  if (prefixMatch) {
    const shareBlockId = extractShareBlockId(prefixMatch[3]);
    return { kind: prefixMatch[1].toLowerCase(), token: prefixMatch[2], shareBlockId };
  }

  // Handle URLs (feishu.cn, larksuite.com, larkoffice.com, doubao.com, custom enterprise domains)
  if (/^https?:\/\//i.test(raw)) {
    let url;
    try {
      url = new URL(raw);
    } catch {
      throw new FeishuError({ type: 'validation', subtype: 'invalid_url', message: `无法解析链接: ${raw}` });
    }
    const shareBlockId = extractShareBlockId(url.hash.replace(/^#/, ''));
    const path = url.pathname;
    const patterns = [
      [/\/docx\/([A-Za-z0-9_-]+)/, 'docx'],
      [/\/docs\/([A-Za-z0-9_-]+)/, 'doc'],
      [/\/wiki\/space\/([A-Za-z0-9_-]+)/, 'wiki_space'],
      [/\/wiki\/([A-Za-z0-9_-]+)/, 'wiki'],
      [/\/drive\/folder\/([A-Za-z0-9_-]+)/, 'folder'],
      [/\/file\/([A-Za-z0-9_-]+)/, 'file'],
      [/\/sheets\/([A-Za-z0-9_-]+)/, 'sheet'],
      [/\/base\/([A-Za-z0-9_-]+)/, 'bitable'],
    ];
    for (const [re, kind] of patterns) {
      const m = path.match(re);
      if (m) return { kind, token: m[1], shareBlockId };
    }
    throw new FeishuError({
      type: 'validation',
      subtype: 'unsupported_url',
      message: `无法从链接识别飞书资源类型: ${raw}`,
    });
  }

  if (raw === 'my_library') {
    return { kind: 'wiki_space', token: 'my_library', shareBlockId: null };
  }

  return { kind: 'auto', token: raw, shareBlockId: null };
}

function extractShareBlockId(fragment) {
  if (!fragment) return null;
  // Feishu share-selection fragments look like `#share-doxcnXXXX` or `#doxcnXXXX`
  const m = fragment.match(/(?:^|&)share-([A-Za-z0-9_-]+)/) || fragment.match(/^(dox[A-Za-z0-9_-]+)$/);
  return m ? m[1] : null;
}
