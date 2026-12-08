/**
 * Single-admin remote bridge focus state (`bridge-state.json`), customizable singleton
 * `feishu-control` session lifecycle, business session creation, and shared session list filters.
 *
 * Remote bridge sessions always run with their pure native context (zero hidden system prompt
 * or extra skill injection).
 */
import { CONTROL_PRESET_ID, JsonStore, assertNonControlPreset } from '../core/store.js';
import { CONTROL_SESSION_TITLE } from './control-preset.js';
import { isSessionNotFoundError } from './harness.js';
import {
  applyLiveWorkerConfig,
  normalizeModelConfig,
  normalizeWorkerOverride,
  provisionWorkerSession,
  resolveEffectiveWorker,
} from './worker-session.js';

export { normalizeWorkerOverride };

const BRIDGE_STATE_VERSION = 1;
const MAX_CONTROL_TITLE_CHARS = 120;
const CONTROL_REF_ALIASES = new Set(['home', 'control', '控制台', '总控']);

function cleanStr(v) {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function cleanEpochMs(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Return the raw trimmed session title, or `''` if missing or identical to the session ID. */
export function extractRawSessionTitle(s) {
  const id = cleanStr(s?.sessionId ?? s?.id) ?? '';
  const raw = cleanStr(s?.projections?.values?.title)
    ?? cleanStr(s?.title)
    ?? cleanStr(s?.name)
    ?? '';
  return raw && raw !== id ? raw : '';
}

/** Determine whether a `session.list` entry represents an empty/blank session. */
export function isBlankSession(s) {
  if (!s || typeof s !== 'object') return false;
  if (s.running === true) return false;
  const meta = s.projections?.values?.sessionListMetadata;
  if (s.blank === true || meta?.blank === true) return true;
  if (meta?.blank === false) return false;
  if (!extractRawSessionTitle(s) && meta?.lastPromptAt == null && s.hasMessages !== true) {
    return true;
  }
  return false;
}

/**
 * Filter raw DSH `session.list` entries, excluding subagents and migration-required records,
 * hiding archived/blank sessions unless requested, and always protecting control, focused,
 * Avatar, and running sessions from being treated as blank.
 */
export function filterVisibleSessions(rawSessions, {
  archivedIds = new Set(),
  includeArchived = false,
  includeBlank = false,
  controlSessionId = null,
  activeSessionId = null,
  avatarSessionIds = new Set(),
} = {}) {
  const archivedSet = archivedIds instanceof Set ? archivedIds : new Set(archivedIds ?? []);
  const avatarSet = avatarSessionIds instanceof Set ? avatarSessionIds : new Set(avatarSessionIds ?? []);
  const items = [];
  let archivedCount = 0;

  for (const s of Array.isArray(rawSessions) ? rawSessions : []) {
    const id = cleanStr(s?.sessionId ?? s?.id);
    if (!id) continue;
    if (s?.origin === 'subagent' || s?.formatStatus === 'migration-required') continue;

    const archived = archivedSet.has(id);
    if (archived) archivedCount += 1;

    const isProtected = id === controlSessionId
      || id === activeSessionId
      || avatarSet.has(id)
      || s?.running === true;

    if (!archived && !includeBlank && !isProtected && isBlankSession(s)) continue;
    if (archived && !includeArchived) continue;
    items.push(s);
  }

  return { items, archivedCount };
}

function normalizeBridgeState(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return Object.freeze({
    version: BRIDGE_STATE_VERSION,
    adminChatId: cleanStr(src.adminChatId),
    controlSessionId: cleanStr(src.controlSessionId),
    activeSessionId: cleanStr(src.activeSessionId),
    activeSessionTitle: cleanStr(src.activeSessionTitle),
    updatedAt: cleanStr(src.updatedAt),
    lastActiveAt: cleanEpochMs(src.lastActiveAt),
  });
}

export class BridgeRouter {
  #store;
  #configStore;
  #harness;
  #dshHome;
  #resetAt = 0;
  #lastSessionList = [];
  #controlLock = null;
  #listeners = new Set();

  constructor({ path, configStore, harness, dshHome = null }) {
    this.#store = new JsonStore(path, normalizeBridgeState);
    this.#configStore = configStore;
    this.#harness = harness;
    this.#dshHome = dshHome;
  }

  async load() {
    await this.#store.load();
    return this;
  }

  get state() { return this.#store.value; }
  get adminChatId() { return this.#store.value.adminChatId; }
  get controlSessionId() { return this.#store.value.controlSessionId; }
  get activeSessionId() { return this.#store.value.activeSessionId; }
  get activeSessionTitle() { return this.#store.value.activeSessionTitle; }
  get resetAt() { return this.#resetAt; }
  get lastSessionList() { return this.#lastSessionList; }

  #defaultControlTitle(explicitTitle = null) {
    const raw = cleanStr(explicitTitle)
      ?? cleanStr(this.#configStore.bridge?.controlTitle)
      ?? CONTROL_SESSION_TITLE;
    return raw.slice(0, MAX_CONTROL_TITLE_CHARS);
  }

  isControlSession(sessionId) {
    return Boolean(sessionId && sessionId === this.#store.value.controlSessionId);
  }

  isFocusedSession(sessionId) {
    return Boolean(sessionId && sessionId === this.#store.value.activeSessionId);
  }

  onStateChange(listener) {
    if (typeof listener !== 'function') return () => {};
    this.#listeners.add(listener);
    return () => { this.#listeners.delete(listener); };
  }

  #emit(type, extra = {}) {
    if (this.#listeners.size === 0) return;
    const st = this.#store.value;
    const payload = {
      type,
      adminChatId: st.adminChatId,
      controlSessionId: st.controlSessionId,
      activeSessionId: st.activeSessionId,
      activeSessionTitle: st.activeSessionTitle,
      at: Date.now(),
      ...extra,
    };
    for (const listener of [...this.#listeners]) {
      try {
        listener(payload);
      } catch {}
    }
  }

  async setAdminChatId(chatId) {
    const clean = cleanStr(chatId);
    if (!clean || clean === this.#store.value.adminChatId) return this.#store.value;
    const next = await this.#store.update((prev) => ({
      ...prev,
      adminChatId: clean,
      updatedAt: new Date().toISOString(),
    }));
    this.#emit('admin_chat_bound');
    return next;
  }

  setResetTime(ts = Date.now()) {
    const n = Number(ts);
    if (Number.isFinite(n) && n > 0) {
      this.#resetAt = Math.max(this.#resetAt, n);
    }
  }

  isBeforeReset(createTimeMs) {
    const n = Number(createTimeMs);
    return Boolean(this.#resetAt > 0 && Number.isFinite(n) && n > 0 && n < this.#resetAt);
  }

  rememberSessionList(items) {
    this.#lastSessionList = Array.isArray(items)
      ? items
        .filter((it) => it && typeof it.sessionId === 'string' && it.sessionId)
        .map((it, idx) => Object.freeze({ ...it, index: idx + 1 }))
      : [];
    return this.#lastSessionList;
  }

  findSessionMatches(ref) {
    const clean = cleanStr(ref);
    if (!clean) return [];
    const lower = clean.toLowerCase();
    if (CONTROL_REF_ALIASES.has(lower)) {
      return [{
        sessionId: this.#store.value.controlSessionId,
        title: this.#defaultControlTitle(),
        isControl: true,
      }];
    }
    if (/^\d+$/.test(clean)) {
      const idx = Number(clean);
      const item = idx >= 1 ? this.#lastSessionList[idx - 1] : null;
      return item ? [item] : [];
    }
    const exact = this.#lastSessionList.find((it) => it.sessionId === clean);
    if (exact) return [exact];
    return this.#lastSessionList.filter((it) => it.sessionId.startsWith(clean));
  }

  resolveSessionRef(ref) {
    const matches = this.findSessionMatches(ref);
    return matches.length === 1 ? matches[0] : null;
  }

  async touchActivity() {
    await this.#store.update((prev) => ({
      ...prev,
      lastActiveAt: Date.now(),
    })).catch(() => undefined);
  }

  /**
   * Ensure the customizable singleton `feishu-control` session exists and is not archived.
   * Precedence: explicit arg -> `bridge.control*` -> DSH default (zero fallback to `bridge.*`).
   * Serialized so concurrent inbound turns or RPC calls never create duplicates.
   */
  async ensureControlSession({
    forceNew = false,
    workspace,
    cwd,
    title,
    model,
    reasoningEffort,
  } = {}) {
    if (!forceNew) {
      const curId = this.#store.value.controlSessionId;
      if (curId && !this.#harness.isSessionArchived?.(curId)) {
        return curId;
      }
    }
    if (this.#controlLock) {
      const sid = await this.#controlLock;
      if (!forceNew && sid && !this.#harness.isSessionArchived?.(sid)) {
        return sid;
      }
    }

    const run = (async () => {
      const prev = this.#store.value;
      if (!forceNew && prev.controlSessionId && !this.#harness.isSessionArchived?.(prev.controlSessionId)) {
        return prev.controlSessionId;
      }
      const replacedId = prev.controlSessionId;
      const bridge = this.#configStore.bridge ?? {};
      const resolvedWorkspace = cleanStr(workspace)
        ?? cleanStr(cwd)
        ?? cleanStr(bridge.controlWorkspace)
        ?? undefined;
      const resolvedTitle = this.#defaultControlTitle(title);
      const resolvedModel = normalizeModelConfig(model)
        ?? normalizeModelConfig(bridge.controlModel)
        ?? undefined;
      const resolvedEffort = cleanStr(reasoningEffort)
        ?? cleanStr(bridge.controlReasoningEffort)
        ?? undefined;

      // Leave `permissionPreset` null/default so `feishu_control` write actions work
      // while still honoring explicit user `read-only` changes at runtime.
      const worker = {
        ...(resolvedWorkspace ? { workspace: resolvedWorkspace } : {}),
        ...(resolvedModel ? { model: resolvedModel } : {}),
        ...(resolvedEffort ? { reasoningEffort: resolvedEffort } : {}),
        permissionPreset: null,
        agentPreset: CONTROL_PRESET_ID,
      };
      const sessionId = await provisionWorkerSession({
        harness: this.#harness,
        dshHome: this.#dshHome,
        worker,
        title: resolvedTitle,
        allowControlPreset: true,
      });

      let focusChanged = false;
      const now = Date.now();
      const nowIso = new Date(now).toISOString();
      await this.#store.update((cur) => {
        const shouldFocus = !cur.activeSessionId || cur.activeSessionId === replacedId;
        if (shouldFocus && (cur.activeSessionId !== sessionId || cur.activeSessionTitle !== resolvedTitle)) {
          focusChanged = true;
        }
        return {
          ...cur,
          controlSessionId: sessionId,
          ...(shouldFocus ? { activeSessionId: sessionId, activeSessionTitle: resolvedTitle } : {}),
          updatedAt: nowIso,
          lastActiveAt: now,
        };
      });
      this.#emit('control_created', { sessionId });
      if (focusChanged) this.#emit('focus_changed', { sessionId });
      return sessionId;
    })().finally(() => {
      if (this.#controlLock === run) this.#controlLock = null;
    });

    this.#controlLock = run;
    return run;
  }

  /**
   * Resolve the live session currently focused by the single-admin bridge.
   * Falls back to the singleton control session if unset or if the focused session was archived.
   */
  async ensureActiveSession({ forceNew = false } = {}) {
    const cur = this.#store.value;
    if (!cur.activeSessionId || cur.activeSessionId === cur.controlSessionId) {
      const sessionId = await this.ensureControlSession({ forceNew });
      if (this.#store.value.activeSessionId !== sessionId) {
        await this.focusSession(sessionId, { title: this.#defaultControlTitle() });
      }
      return { sessionId, isControl: true, fallbackToControl: false };
    }
    if (forceNew || this.#harness.isSessionArchived?.(cur.activeSessionId)) {
      const sessionId = await this.ensureControlSession();
      if (this.#store.value.activeSessionId !== sessionId) {
        await this.focusSession(sessionId, { title: this.#defaultControlTitle() });
      }
      return { sessionId, isControl: true, fallbackToControl: true };
    }
    await this.touchActivity();
    return { sessionId: cur.activeSessionId, isControl: false, fallbackToControl: false };
  }

  async focusSession(sessionId, { title = null, verify = false } = {}) {
    const sid = cleanStr(sessionId);
    if (!sid) {
      throw Object.assign(new Error('缺少目标 sessionId'), { code: 'invalid_session' });
    }
    if (this.#harness.isSessionArchived?.(sid)) {
      throw Object.assign(new Error(`会话 ${sid} 已归档，请先取消归档后再切换。`), { code: 'session_archived' });
    }
    if (verify && typeof this.#harness.getSessionState === 'function') {
      try {
        await this.#harness.getSessionState(sid);
      } catch (err) {
        if (isSessionNotFoundError(err)) {
          throw Object.assign(new Error(`未找到会话: ${sid}`), { code: 'session_not_found' });
        }
        throw err;
      }
    }

    const cleanTitle = cleanStr(title);
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const prevActive = this.#store.value.activeSessionId;
    const prevTitle = this.#store.value.activeSessionTitle;
    const next = await this.#store.update((cur) => {
      const resolvedTitle = cleanTitle
        ?? (sid === cur.controlSessionId
          ? this.#defaultControlTitle()
          : (cur.activeSessionId === sid ? cur.activeSessionTitle : null));
      return {
        ...cur,
        activeSessionId: sid,
        activeSessionTitle: resolvedTitle,
        updatedAt: nowIso,
        lastActiveAt: now,
      };
    });
    if (prevActive !== sid || prevTitle !== next.activeSessionTitle) {
      this.#emit('focus_changed', { sessionId: sid });
    }
    return next;
  }

  async focusControl(opts = {}) {
    const sessionId = await this.ensureControlSession(opts);
    const state = this.#store.value.activeSessionId === sessionId
      ? this.#store.value
      : await this.focusSession(sessionId, { title: this.#defaultControlTitle(opts?.title) });
    return { sessionId, state };
  }

  /**
   * Create a brand-new business DSH session using overrides merged over `configStore.bridge`
   * (strictly decoupled from Avatar defaults and forbidding the reserved `feishu-control` preset).
   */
  async createBusinessSession({
    title = '',
    workspace = null,
    workspaceId = null,
    cwd = null,
    model = null,
    reasoningEffort = null,
    agentPreset = null,
    permissionPreset = null,
    focus = true,
  } = {}) {
    if (agentPreset !== undefined && agentPreset !== null && agentPreset !== '') {
      assertNonControlPreset(agentPreset);
    }
    const bridge = this.#configStore.bridge ?? {};
    const override = normalizeWorkerOverride({
      workspace: workspace ?? cwd ?? null,
      model,
      reasoningEffort,
      agentPreset,
      permissionPreset,
    });
    const worker = resolveEffectiveWorker(override, bridge);
    const cleanTitle = cleanStr(title) ?? '';
    const cleanWsId = cleanStr(workspaceId);

    let sessionId;
    if (cleanWsId && !override?.workspace) {
      sessionId = await this.#harness.createSession({
        workspaceId: cleanWsId,
        ...(worker.agentPreset ? { agentPreset: worker.agentPreset } : {}),
      });
      if (cleanTitle) {
        await this.#harness.renameSession?.(sessionId, cleanTitle).catch(() => undefined);
      }
      await applyLiveWorkerConfig({
        harness: this.#harness,
        sessionId,
        worker,
        silentPermission: true,
      });
    } else {
      sessionId = await provisionWorkerSession({
        harness: this.#harness,
        dshHome: this.#dshHome,
        worker,
        title: cleanTitle,
      });
    }

    const shouldFocus = focus !== false;
    if (shouldFocus) {
      const now = Date.now();
      await this.#store.update((cur) => ({
        ...cur,
        activeSessionId: sessionId,
        activeSessionTitle: cleanTitle || null,
        updatedAt: new Date(now).toISOString(),
        lastActiveAt: now,
      }));
    }
    this.#emit('session_created', { sessionId });
    if (shouldFocus) this.#emit('focus_changed', { sessionId });
    return { sessionId, state: this.#store.value };
  }

  async updateActiveTitle(sessionId, title) {
    const sid = cleanStr(sessionId);
    const cleanTitle = cleanStr(title);
    if (!sid || !cleanTitle || this.#store.value.activeSessionId !== sid) return this.#store.value;
    if (this.#store.value.activeSessionTitle === cleanTitle) return this.#store.value;
    const next = await this.#store.update((cur) => (
      cur.activeSessionId === sid
        ? { ...cur, activeSessionTitle: cleanTitle, updatedAt: new Date().toISOString() }
        : cur
    ));
    this.#emit('focus_changed', { sessionId: sid });
    return next;
  }

  /** Reconcile persisted focus pointers when a session is archived (or found deleted). */
  async handleSessionArchived(sessionId) {
    const sid = cleanStr(sessionId);
    if (!sid) return this.#store.value;
    const prev = this.#store.value;
    if (prev.controlSessionId !== sid && prev.activeSessionId !== sid) {
      return prev;
    }
    const nowIso = new Date().toISOString();
    const next = await this.#store.update((cur) => {
      const nextControl = cur.controlSessionId === sid ? null : cur.controlSessionId;
      const wasActive = cur.activeSessionId === sid;
      const nextActive = wasActive ? nextControl : cur.activeSessionId;
      const nextTitle = wasActive ? (nextControl ? this.#defaultControlTitle() : null) : cur.activeSessionTitle;
      return {
        ...cur,
        controlSessionId: nextControl,
        activeSessionId: nextActive,
        activeSessionTitle: nextTitle,
        updatedAt: nowIso,
      };
    });
    this.#emit('session_archived', { sessionId: sid });
    if (prev.activeSessionId !== next.activeSessionId) {
      this.#emit('focus_changed', { sessionId: next.activeSessionId });
    }
    return next;
  }

  dispose() {
    this.#lastSessionList = [];
    this.#listeners.clear();
    this.#controlLock = null;
  }
}
