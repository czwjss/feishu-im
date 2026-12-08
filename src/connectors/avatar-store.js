/**
 * Lightweight atomic persistence for User Message Polling & Avatar Auto-Reply.
 *
 * Keeps two small 0600 JSON stores:
 *   - `avatar-config.json`: switches, polling/debounce cadence, worker overrides, monitored groups
 *   - `avatar-state.json`:  durable per-chat cursors + exact same-ms boundary IDs, recent dedup
 *                           IDs (<=250), worker sessionId, pending batch, pending resume context
 *                           sync window, explicit suspend state (`suspendedAt`, `suspendReason`),
 *                           and persisted bot/app P2P filter cache (`botP2pIds`, <=200)
 *
 * Also provides `withChatLock(chatId, fn)` to serialize per-chat poll / preflight / dispatch
 * critical sections so concurrent operations never clobber each other's state.
 */
import { assertNonControlPreset, JsonStore } from '../core/store.js';
import { normalizeWorkerDefaults, normalizeWorkerOverride } from './worker-session.js';

export const AVATAR_DEFAULT_POLL_MS = 30_000;
export const AVATAR_MIN_POLL_MS = 5_000;
export const AVATAR_MAX_POLL_MS = 120_000;
export const AVATAR_DEFAULT_DEBOUNCE_MS = 5_000;
export const AVATAR_DEFAULT_MAX_WAIT_MS = 60_000;
export const AVATAR_MAX_BATCH_SIZE = 10;
export const AVATAR_MAX_GROUPS = 20;
export const AVATAR_MAX_RECENT_IDS = 250;
export const AVATAR_MAX_CURSOR_IDS = 100;
export const AVATAR_MAX_BOT_P2P_IDS = 200;
export const AVATAR_MAX_PENDING_PER_CHAT = 50;

export const AVATAR_SUSPEND_REASONS = Object.freeze({
  OWNER_TAKEOVER: 'owner_takeover',
  OWNER_INITIATED: 'owner_initiated',
  MANUAL: 'manual',
});

const VALID_MODES = new Set(['mention', 'keyword', 'all']);
const VALID_SUSPEND_REASONS = new Set(Object.values(AVATAR_SUSPEND_REASONS));

function cleanStr(v) {
  return typeof v === 'string' && v.trim() ? v.trim() : '';
}

function clampInt(v, fallback, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function cleanEpochMs(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function cleanKeywords(list) {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map(cleanStr).filter(Boolean))].slice(0, 30);
}

function normalizeGroup(chatId, raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  return Object.freeze({
    chatId,
    title: cleanStr(s.title),
    mode: VALID_MODES.has(s.mode) ? s.mode : 'mention',
    keywords: Object.freeze(cleanKeywords(s.keywords)),
    replyToBots: s.replyToBots === true,
    addedAt: cleanEpochMs(s.addedAt) ?? Date.now(),
  });
}

function normalizeConfig(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const groups = {};
  if (s.groups && typeof s.groups === 'object') {
    for (const [id, entry] of Object.entries(s.groups).slice(0, AVATAR_MAX_GROUPS)) {
      const cleanId = cleanStr(id);
      if (!cleanId) continue;
      groups[cleanId] = normalizeGroup(cleanId, entry);
    }
  }
  const chatWorkers = {};
  if (s.chatWorkers && typeof s.chatWorkers === 'object') {
    for (const [id, entry] of Object.entries(s.chatWorkers)) {
      const cleanId = cleanStr(id);
      if (!cleanId) continue;
      const w = normalizeWorkerOverride(entry);
      if (w) chatWorkers[cleanId] = w;
    }
  }
  return Object.freeze({
    version: 1,
    enabled: s.enabled === true,
    directEnabled: s.directEnabled === true,
    directStartedAt: cleanEpochMs(s.directStartedAt),
    directOwnerOpenId: cleanStr(s.directOwnerOpenId),
    excludeMuted: s.excludeMuted !== false,
    pollIntervalMs: clampInt(s.pollIntervalMs, AVATAR_DEFAULT_POLL_MS, AVATAR_MIN_POLL_MS, AVATAR_MAX_POLL_MS),
    debounceMs: clampInt(s.debounceMs, AVATAR_DEFAULT_DEBOUNCE_MS, 0, 60_000),
    maxWaitMs: clampInt(s.maxWaitMs, AVATAR_DEFAULT_MAX_WAIT_MS, 10_000, 300_000),
    worker: normalizeWorkerDefaults(s.worker),
    chatWorkers: Object.freeze(chatWorkers),
    groups: Object.freeze(groups),
  });
}

function normalizePendingItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const messageId = cleanStr(raw.messageId);
  if (!messageId) return null;
  return Object.freeze({
    messageId,
    createTimeMs: Number.isFinite(Number(raw.createTimeMs)) ? Number(raw.createTimeMs) : 0,
    senderId: cleanStr(raw.senderId),
    senderName: cleanStr(raw.senderName),
    senderType: cleanStr(raw.senderType) || 'user',
    msgType: cleanStr(raw.msgType) || 'text',
    text: typeof raw.text === 'string' ? raw.text : '',
    imageKeys: Object.freeze(Array.isArray(raw.imageKeys) ? raw.imageKeys.map(cleanStr).filter(Boolean).slice(0, 6) : []),
    parentId: cleanStr(raw.parentId) || null,
  });
}

function normalizePendingContextSync(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const toMs = cleanEpochMs(raw.toMs);
  if (!toMs) return null;
  return Object.freeze({
    reason: 'resume',
    fromMs: cleanEpochMs(raw.fromMs),
    toMs,
  });
}

function normalizeChatState(chatId, raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const cursorMs = cleanEpochMs(s.cursorMs) ?? 0;
  const cursorIds = cursorMs > 0 && Array.isArray(s.cursorIds)
    ? [...new Set(s.cursorIds.map(cleanStr).filter(Boolean))].slice(-AVATAR_MAX_CURSOR_IDS)
    : [];
  const recentIds = Array.isArray(s.recentIds)
    ? [...new Set(s.recentIds.map(cleanStr).filter(Boolean))].slice(-AVATAR_MAX_RECENT_IDS)
    : [];
  const suspendedAt = cleanEpochMs(s.suspendedAt);
  const suspendReason = suspendedAt && VALID_SUSPEND_REASONS.has(s.suspendReason)
    ? s.suspendReason
    : (suspendedAt ? AVATAR_SUSPEND_REASONS.OWNER_TAKEOVER : null);
  const pending = suspendedAt
    ? []
    : (Array.isArray(s.pending)
      ? s.pending.map(normalizePendingItem).filter(Boolean).slice(-AVATAR_MAX_PENDING_PER_CHAT)
      : []);
  const pendingContextSync = suspendedAt ? null : normalizePendingContextSync(s.pendingContextSync);
  return Object.freeze({
    chatId,
    chatType: s.chatType === 'group' ? 'group' : 'p2p',
    title: cleanStr(s.title),
    cursorMs,
    cursorIds: Object.freeze(cursorIds),
    recentIds: Object.freeze(recentIds),
    sessionId: cleanStr(s.sessionId) || null,
    lastDispatchAt: cleanEpochMs(s.lastDispatchAt),
    ownerSpokeAt: cleanEpochMs(s.ownerSpokeAt),
    suspendedAt,
    suspendReason,
    resumedAt: cleanEpochMs(s.resumedAt),
    pendingContextSync,
    pending: Object.freeze(pending),
    firstPendingAt: pending.length > 0
      ? (cleanEpochMs(s.firstPendingAt) ?? Date.now())
      : null,
  });
}

function normalizeState(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const chats = {};
  if (s.chats && typeof s.chats === 'object') {
    for (const [id, entry] of Object.entries(s.chats)) {
      const cleanId = cleanStr(id);
      if (!cleanId) continue;
      chats[cleanId] = normalizeChatState(cleanId, entry);
    }
  }
  const botP2pIds = Array.isArray(s.botP2pIds)
    ? [...new Set(s.botP2pIds.map(cleanStr).filter(Boolean))].slice(-AVATAR_MAX_BOT_P2P_IDS)
    : [];
  return Object.freeze({
    version: 1,
    ownerOpenId: cleanStr(s.ownerOpenId),
    botP2pIds: Object.freeze(botP2pIds),
    chats: Object.freeze(chats),
  });
}

export class AvatarStore {
  #configStore;
  #stateStore;
  #chatLocks = new Map(); // chatId -> tail Promise

  constructor({ configPath, statePath }) {
    this.#configStore = new JsonStore(configPath, normalizeConfig);
    this.#stateStore = new JsonStore(statePath, normalizeState);
  }

  get config() { return this.#configStore.value; }
  get state() { return this.#stateStore.value; }

  async load() {
    await Promise.all([this.#configStore.load(), this.#stateStore.load()]);
    return this;
  }

  /** Serialize async critical sections per `chatId` (prevents poll vs dispatch races). */
  withChatLock(chatId, fn) {
    if (!chatId) return Promise.resolve().then(fn);
    const prev = this.#chatLocks.get(chatId) ?? Promise.resolve();
    const run = prev.then(fn);
    const tail = run.catch(() => undefined).finally(() => {
      if (this.#chatLocks.get(chatId) === tail) this.#chatLocks.delete(chatId);
    });
    this.#chatLocks.set(chatId, tail);
    return run;
  }

  /** Whether `chatId` is currently suspended (owner took over or manually paused). */
  isChatSuspended(chatId) {
    return Boolean(chatId && this.state.chats[chatId]?.suspendedAt);
  }

  /** Whether `chatId` is currently covered by managed avatar configuration. */
  isChatConfigured(chatId) {
    if (!chatId) return false;
    const cfg = this.config;
    if (cfg.groups[chatId]) return true;
    const st = this.state.chats[chatId];
    return Boolean(cfg.directEnabled && st?.chatType === 'p2p' && !this.state.botP2pIds.includes(chatId));
  }

  /** Whether `chatId` is currently actively eligible for avatar polling/dispatch. */
  isChatMonitored(chatId) {
    return this.isChatConfigured(chatId) && !this.isChatSuspended(chatId);
  }

  async updateConfig(mutator) {
    return this.#configStore.update((prev) => {
      const next = mutator(prev);
      assertNonControlPreset(next?.worker?.agentPreset);
      if (next?.chatWorkers && typeof next.chatWorkers === 'object') {
        for (const entry of Object.values(next.chatWorkers)) {
          assertNonControlPreset(entry?.agentPreset);
        }
      }
      return next;
    });
  }

  async updateState(mutator) {
    return this.#stateStore.update((prev) => mutator(prev));
  }

  async updateChatState(chatId, mutator) {
    return this.#stateStore.update((prev) => {
      const current = prev.chats[chatId] ?? normalizeChatState(chatId, {});
      const next = mutator(current);
      const chats = { ...prev.chats };
      if (next === null) delete chats[chatId];
      else chats[chatId] = { ...current, ...next, chatId };
      return { ...prev, chats };
    });
  }

  findChatBySession(sessionId) {
    if (!sessionId) return null;
    for (const entry of Object.values(this.state.chats)) {
      if (entry.sessionId === sessionId) return entry;
    }
    return null;
  }

  async resetForOwner(ownerOpenId) {
    await this.#stateStore.update(() => ({
      version: 1,
      ownerOpenId: cleanStr(ownerOpenId),
      botP2pIds: [],
      chats: {},
    }));
    await this.#configStore.update((prev) => ({
      ...prev,
      directEnabled: false,
      directStartedAt: null,
      directOwnerOpenId: '',
    }));
  }
}
