/**
 * Official lark-cli scope catalog alignment, presets, and Open Platform
 * scan-to-enable deep-link encoding.
 *
 * - Online source: {open}/lark-cli/apis/scopes.json (2s timeout)
 * - Offline fallback: ./scopes-snapshot.json (official v1.0.99, 21 domains)
 * - Deep-link encoding matches lark-cli/cmd/event/console_url.go byte-for-byte:
 *   JSON -> gzip -> base64url(no padding)
 */
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { brandEndpoints } from './store.js';

const SNAPSHOT_URL = new URL('./scopes-snapshot.json', import.meta.url);
const REMOTE_SCOPES_PATH = '/lark-cli/apis/scopes.json';
const REMOTE_TIMEOUT_MS = 2_000;
const REMOTE_CACHE_TTL_MS = 60 * 60 * 1_000;

export const SCOPE_PRESETS = Object.freeze({
  QUICK: 'quick',
  ALL: 'all',
});

/** Minimal 9 tenant scopes required for the single-admin P2P Bot remote bridge. */
export const BOT_MINIMAL_TENANT_SCOPES = Object.freeze([
  'cardkit:card:read',
  'cardkit:card:write',
  'im:message',
  'im:message.p2p_msg:readonly',
  'im:message.reactions:write_only',
  'im:message:readonly',
  'im:message:send_as_bot',
  'im:message:update',
  'im:resource',
]);

/** Extra user scopes required for long-lived OAuth refresh tokens. */
export const PLUGIN_EXTRA_USER_SCOPES = Object.freeze([
  'offline_access',
]);

// Feishu VC user permissions supported by the platform but missing from the lark-cli catalog.
const VC_USER_SCOPE_ADDITIONS = Object.freeze([
  'vc:meeting',
  'vc:record',
  'vc:room:readonly',
]);

/** Scope withheld from default batch user-grant when tenant review avoidance is desired. */
export const SENSITIVE_USER_SCOPE = 'im:message.send_as_user';

/** Baseline events and callbacks required for the single-admin P2P Bot remote bridge. */
export const REQUIRED_TENANT_EVENTS = Object.freeze([
  'im.message.receive_v1',
]);

export const REQUIRED_CALLBACKS = Object.freeze([
  'card.action.trigger',
]);

let cachedSnapshot = null;
const remoteCache = new Map();

export function loadOfflineScopesSnapshot() {
  if (!cachedSnapshot) {
    const raw = JSON.parse(readFileSync(SNAPSHOT_URL, 'utf8'));
    cachedSnapshot = normalizeCatalog(raw);
  }
  return cachedSnapshot;
}

function isStringArray(v) {
  return Array.isArray(v) && v.every((x) => typeof x === 'string' && x.trim().length > 0);
}

/**
 * Normalize either the compact offline snapshot `{ version, domains }`
 * or the live `{ version, scopes }` JSON from open.feishu.cn.
 */
export function normalizeCatalog(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('Invalid scopes catalog');
  const source = raw.domains && typeof raw.domains === 'object'
    ? raw.domains
    : (raw.scopes && typeof raw.scopes === 'object' ? raw.scopes : null);
  if (!source) throw new Error('Scopes catalog missing domains/scopes');

  const domains = {};
  for (const [key, entry] of Object.entries(source)) {
    if (!entry || typeof entry !== 'object') continue;
    const tenant = entry.t ?? entry.tenant_scopes ?? [];
    const user = entry.u ?? entry.user_scopes ?? [];
    if (!isStringArray(tenant) || !isStringArray(user)) {
      throw new Error(`Invalid scope entry for domain "${key}"`);
    }
    const userScopes = key === 'vc' ? [...user, ...VC_USER_SCOPE_ADDITIONS] : user;
    domains[key] = Object.freeze({
      zh: typeof entry.zh === 'string' ? entry.zh : (entry.i18n_name?.zh_cn ?? key),
      desc: typeof entry.desc === 'string' ? entry.desc : (entry.i18n_desc?.zh_cn ?? ''),
      t: Object.freeze([...new Set(tenant)].sort()),
      u: Object.freeze([...new Set(userScopes)].sort()),
    });
  }
  if (Object.keys(domains).length === 0) throw new Error('Scopes catalog is empty');

  return Object.freeze({
    version: typeof raw.version === 'string' ? raw.version : 'unknown',
    domains: Object.freeze(domains),
  });
}

/**
 * Fetch live lark-cli scopes.json (2s timeout, 1h cache), falling back silently
 * to the bundled offline snapshot on any network/validation failure.
 */
export async function syncRemoteScopes({
  brand = 'feishu',
  fetchImpl = globalThis.fetch,
  timeoutMs = REMOTE_TIMEOUT_MS,
  bypassCache = false,
} = {}) {
  const ep = brandEndpoints(brand);
  const now = Date.now();
  const hit = remoteCache.get(ep.brand);
  if (!bypassCache && hit && now < hit.expiresAt) {
    return { catalog: hit.catalog, source: 'remote-cache' };
  }

  if (typeof fetchImpl === 'function') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(`${ep.open}${REMOTE_SCOPES_PATH}`, {
        method: 'GET',
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const json = await res.json();
        const catalog = normalizeCatalog(json);
        remoteCache.set(ep.brand, { catalog, expiresAt: now + REMOTE_CACHE_TTL_MS });
        return { catalog, source: 'remote' };
      }
    } catch {
      // Fall through to offline snapshot
    } finally {
      clearTimeout(timer);
    }
  }

  return { catalog: loadOfflineScopesSnapshot(), source: 'snapshot' };
}

export function clearRemoteScopesCache() {
  remoteCache.clear();
}

export function resolveDomainsForPreset({ preset = SCOPE_PRESETS.ALL, domains = null, catalog = loadOfflineScopesSnapshot() } = {}) {
  const available = Object.keys(catalog.domains);
  if (Array.isArray(domains) && domains.length > 0) {
    return [...new Set(domains.filter((d) => Object.hasOwn(catalog.domains, d)))].sort();
  }
  if (preset === SCOPE_PRESETS.QUICK) {
    return [];
  }
  return available.sort();
}

/**
 * Build SDK `registerApp({ addons })` / `/page/launcher` manifest addons payload.
 */
export function buildRegisterAddons({
  preset = SCOPE_PRESETS.ALL,
  domains = null,
  includeSendAsUser = undefined,
  extraTenantScopes = [],
  extraUserScopes = [],
  catalog = loadOfflineScopesSnapshot(),
} = {}) {
  const hasDomains = Array.isArray(domains) && domains.length > 0;
  const isPureIncremental = preset == null && !hasDomains;
  const effectiveIncludeSendAsUser = includeSendAsUser === undefined ? !isPureIncremental : Boolean(includeSendAsUser);
  const explicitExtraSendAsUser = extraUserScopes.includes(SENSITIVE_USER_SCOPE);
  const pickedDomains = isPureIncremental ? [] : resolveDomainsForPreset({ preset, domains, catalog });
  // Bot (Tenant) manifest stays strictly minimal (9 core P2P bridge scopes); all 21-domain
  // business capabilities execute under User (UAT) identity.
  const tenantSet = new Set([...BOT_MINIMAL_TENANT_SCOPES, ...extraTenantScopes]);
  const userSet = new Set([...PLUGIN_EXTRA_USER_SCOPES, ...extraUserScopes]);

  for (const dom of pickedDomains) {
    const info = catalog.domains[dom];
    if (!info) continue;
    for (const s of info.u) userSet.add(s);
  }

  if (effectiveIncludeSendAsUser || explicitExtraSendAsUser) {
    userSet.add(SENSITIVE_USER_SCOPE);
  } else {
    userSet.delete(SENSITIVE_USER_SCOPE);
  }

  return {
    preset: true,
    scopes: {
      tenant: [...tenantSet].sort(),
      user: [...userSet].sort(),
    },
    events: {
      items: {
        tenant: [...REQUIRED_TENANT_EVENTS],
      },
    },
    callbacks: {
      items: [...REQUIRED_CALLBACKS],
    },
  };
}

/**
 * Build space-separated user OAuth scope string (always includes `offline_access`).
 */
export function buildUserScopeString({
  preset = SCOPE_PRESETS.ALL,
  domains = null,
  includeSendAsUser = undefined,
  extraScopes = [],
  catalog = loadOfflineScopesSnapshot(),
} = {}) {
  const hasDomains = Array.isArray(domains) && domains.length > 0;
  const isPureIncremental = preset == null && !hasDomains;
  const effectiveIncludeSendAsUser = includeSendAsUser === undefined ? !isPureIncremental : Boolean(includeSendAsUser);
  const explicitExtraSendAsUser = extraScopes.includes(SENSITIVE_USER_SCOPE);
  const set = new Set([...PLUGIN_EXTRA_USER_SCOPES, ...extraScopes]);
  if (!isPureIncremental) {
    const picked = resolveDomainsForPreset({ preset: preset ?? SCOPE_PRESETS.ALL, domains, catalog });
    for (const dom of picked) {
      const info = catalog.domains[dom];
      if (!info) continue;
      for (const s of info.u) set.add(s);
    }
  }
  if (effectiveIncludeSendAsUser || explicitExtraSendAsUser) set.add(SENSITIVE_USER_SCOPE);
  else set.delete(SENSITIVE_USER_SCOPE);
  return [...set].sort().join(' ');
}

/**
 * Encode addons matching Feishu Open Platform launcher spec:
 * JSON -> gzip -> base64url (no padding).
 */
export function encodeAddons(addons) {
  const gz = gzipSync(Buffer.from(JSON.stringify(addons), 'utf8'));
  return gz.toString('base64url');
}

/**
 * Build scan-to-enable deep link:
 * `{open}/page/launcher?clientID=<appId>&addons=<encoded>`
 */
export function buildLauncherUrl({ brand = 'feishu', appId, addons = null }) {
  if (!appId) return null;
  const ep = brandEndpoints(brand);
  const url = new URL('/page/launcher', ep.open);
  url.searchParams.set('clientID', appId);
  if (addons) {
    url.searchParams.set('addons', encodeAddons(addons));
  }
  return url.toString();
}

/**
 * Build scope-apply deep link for missing app scopes:
 * `{open}/page/scope-apply?clientID=<appId>&scopes=<csv>`
 */
export function buildScopeApplyUrl({ brand = 'feishu', appId, scopes = [] }) {
  if (!appId) return null;
  const ep = brandEndpoints(brand);
  const url = new URL('/page/scope-apply', ep.open);
  url.searchParams.set('clientID', appId);
  const clean = [...new Set(scopes.filter((s) => typeof s === 'string' && s.trim()))].sort();
  if (clean.length > 0) {
    url.searchParams.set('scopes', clean.join(','));
  }
  return url.toString();
}

/**
 * Build incremental missing-scope addons routed to tenant or user side.
 */
export function buildMissingScopeAddons({ identity = 'user', missingScopes = [] }) {
  const clean = [...new Set(missingScopes.filter((s) => typeof s === 'string' && s.trim()))].sort();
  return {
    scopes: {
      tenant: identity === 'bot' ? clean : [],
      user: identity === 'user' ? clean : [],
    },
  };
}
