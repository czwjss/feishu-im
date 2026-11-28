/**
 * Chat <-> DSH Session routing, binding persistence, and minimal per-session source context.
 */
import { BUSY_MODES, JsonStore } from '../core/store.js';
import { renderFeishuSystemContext } from '../core/message-codec.js';
import {
  applyLiveWorkerConfig,
  normalizeWorkerOverride,
  provisionWorkerSession,
  resolveEffectiveWorker,
} from './worker-session.js';

export { normalizeWorkerOverride };

export function isPlaceholderTitle(title) {
  const s = typeof title === 'string' ? title.trim() : '';
  return !s || /^飞书会话\s*·/.test(s) || /^oc_[a-zA-Z0-9]+$/.test(s);
}

function cleanDisplayTitle(title) {
  const s = typeof title === 'string' ? title.trim() : '';
  if (!s || isPlaceholderTitle(s)) return '';
  return s.replace(/^飞书\s*·\s*/, '').trim();
}

function cleanStr(v) {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function normalizeBindingsDoc(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const chats = {};
  if (src.chats && typeof src.chats === 'object') {
    for (const [chatId, entry] of Object.entries(src.chats)) {
      if (!chatId || !entry || typeof entry !== 'object') continue;
      const worker = normalizeWorkerOverride(entry.worker);
      const nextWorkspace = cleanStr(entry.nextWorkspace) ?? worker?.workspace ?? null;
      const updatedAt = typeof entry.updatedAt === 'string' ? entry.updatedAt : null;
      const lastActiveAt = Number.isFinite(Number(entry.lastActiveAt)) && Number(entry.lastActiveAt) > 0
        ? Number(entry.lastActiveAt)
        : (updatedAt ? (Date.parse(updatedAt) || null) : null);
      chats[chatId] = Object.freeze({
        chatId,
        sessionId: typeof entry.sessionId === 'string' && entry.sessionId ? entry.sessionId : null,
        chatType: entry.chatType === 'group' ? 'group' : 'p2p',
        title: typeof entry.title === 'string' ? entry.title : '',
        nextWorkspace,
        busyMode: entry.busyMode === BUSY_MODES.QUEUE || entry.busyMode === BUSY_MODES.STEER ? entry.busyMode : null,
        worker: worker ?? (nextWorkspace ? normalizeWorkerOverride({ workspace: nextWorkspace }) : null),
        updatedAt,
        lastActiveAt,
      });
    }
  }
  return Object.freeze({ version: 1, chats: Object.freeze(chats) });
}

export class SessionRouter {
  #store;
  #configStore;
  #harness;
  #dshHome;
  #lastSourceBySession = new Map();
  #activeSourceResolver = null;

  constructor({ path, configStore, harness, dshHome = null }) {
    this.#store = new JsonStore(path, normalizeBindingsDoc);
    this.#configStore = configStore;
    this.#harness = harness;
    this.#dshHome = dshHome;
  }

  async load() {
    await this.#store.load();
    return this;
  }

  getBinding(chatId) {
    return this.#store.value.chats[chatId] ?? null;
  }

  listBindings() {
    return Object.values(this.#store.value.chats).sort((a, b) => (
      (b.lastActiveAt || 0) - (a.lastActiveAt || 0)
      || (Date.parse(b.updatedAt || '') || 0) - (Date.parse(a.updatedAt || '') || 0)
      || a.chatId.localeCompare(b.chatId)
    ));
  }

  findChatBySession(sessionId) {
    if (!sessionId) return null;
    for (const entry of Object.values(this.#store.value.chats)) {
      if (entry.sessionId === sessionId) return entry;
    }
    return null;
  }

  async bind(chatId, sessionId, { chatType = 'p2p', title = '' } = {}) {
    await this.#store.update((prev) => {
      const nextChats = { ...prev.chats };
      // Ensure one Session is bound to at most one Feishu chat
      for (const [id, entry] of Object.entries(nextChats)) {
        if (id !== chatId && entry.sessionId === sessionId) {
          nextChats[id] = { ...entry, sessionId: null, updatedAt: new Date().toISOString() };
        }
      }
      const existing = nextChats[chatId];
      const nowIso = new Date().toISOString();
      nextChats[chatId] = {
        chatId,
        sessionId,
        chatType: chatType || existing?.chatType || 'p2p',
        title: title || existing?.title || '',
        nextWorkspace: existing?.nextWorkspace ?? null,
        busyMode: existing?.busyMode ?? null,
        worker: existing?.worker ?? null,
        updatedAt: nowIso,
        lastActiveAt: Date.now(),
      };
      return { version: 1, chats: nextChats };
    });
    return this.getBinding(chatId);
  }

  async unbind(chatId) {
    const existing = this.getBinding(chatId);
    if (!existing) return null;
    if (existing.sessionId) this.#lastSourceBySession.delete(existing.sessionId);
    await this.#store.update((prev) => ({
      version: 1,
      chats: {
        ...prev.chats,
        [chatId]: { ...prev.chats[chatId], sessionId: null, updatedAt: new Date().toISOString() },
      },
    }));
    return this.getBinding(chatId);
  }

  async setNextWorkspace(chatId, workspace) {
    const existing = this.getBinding(chatId) ?? { chatId, sessionId: null, chatType: 'p2p', title: '' };
    const cleanWs = cleanStr(workspace);
    const mergedWorker = normalizeWorkerOverride({ ...(existing.worker ?? {}), workspace: cleanWs });
    await this.#store.update((prev) => ({
      version: 1,
      chats: {
        ...prev.chats,
        [chatId]: {
          ...(prev.chats[chatId] ?? existing),
          nextWorkspace: cleanWs,
          worker: mergedWorker,
          updatedAt: new Date().toISOString(),
        },
      },
    }));
    return this.getBinding(chatId);
  }

  async setChatWorker(chatId, workerPatch, { busyMode } = {}) {
    const existing = this.getBinding(chatId) ?? { chatId, sessionId: null, chatType: 'p2p', title: '' };
    const nextWorker = workerPatch === null ? null : normalizeWorkerOverride(workerPatch);
    await this.#store.update((prev) => ({
      version: 1,
      chats: {
        ...prev.chats,
        [chatId]: {
          ...(prev.chats[chatId] ?? existing),
          worker: nextWorker,
          ...(busyMode === undefined ? {} : { busyMode }),
          nextWorkspace: nextWorker?.workspace ?? null,
          updatedAt: new Date().toISOString(),
        },
      },
    }));
    const updated = this.getBinding(chatId);
    // Apply live model/reasoning/permission immediately if a live Session is bound
    if (updated?.sessionId) {
      await applyLiveWorkerConfig({
        harness: this.#harness,
        sessionId: updated.sessionId,
        worker: resolveEffectiveWorker(nextWorker, this.#configStore.app),
      });
    }
    return updated;
  }

  async touchActivity(chatId) {
    const existing = this.getBinding(chatId);
    if (!existing) return;
    await this.#store.update((prev) => ({
      version: 1,
      chats: {
        ...prev.chats,
        [chatId]: {
          ...(prev.chats[chatId] ?? existing),
          lastActiveAt: Date.now(),
        },
      },
    })).catch(() => undefined);
  }

  async updateTitle(chatId, title) {
    const clean = cleanDisplayTitle(title);
    if (!chatId || !clean) return this.getBinding(chatId);
    const existing = this.getBinding(chatId);
    if (!existing || existing.title === clean) return existing;
    await this.#store.update((prev) => ({
      version: 1,
      chats: {
        ...prev.chats,
        [chatId]: {
          ...(prev.chats[chatId] ?? existing),
          title: clean,
          updatedAt: new Date().toISOString(),
        },
      },
    }));
    return this.getBinding(chatId);
  }

  /**
   * Ensure a live (non-archived) DSH Session exists for `chatId`, creating and
   * configuring a new one if needed.
   */
  async ensureSession({ chatId, chatType = 'p2p', title = '', senderName = '' }) {
    const existing = this.getBinding(chatId);
    const resolvedName = cleanDisplayTitle(title) || cleanDisplayTitle(senderName);

    if (existing?.sessionId && !this.#harness.isSessionArchived(existing.sessionId)) {
      if (resolvedName && isPlaceholderTitle(existing.title)) {
        await this.updateTitle(chatId, resolvedName);
        await this.#harness.renameSession(existing.sessionId, resolvedName).catch(() => undefined);
      }
      await this.touchActivity(chatId);
      return existing.sessionId;
    }

    const worker = resolveEffectiveWorker(
      existing?.worker,
      existing?.nextWorkspace ? { workspace: existing.nextWorkspace } : null,
      this.#configStore.app,
    );
    const existingClean = cleanDisplayTitle(existing?.title);
    const displayName = resolvedName || existingClean;
    const bindingTitle = displayName || chatId;
    const sessionTitle = displayName || chatId.slice(-6);

    const sessionId = await provisionWorkerSession({
      harness: this.#harness,
      dshHome: this.#dshHome,
      worker,
      title: sessionTitle,
    });

    await this.bind(chatId, sessionId, { chatType, title: bindingTitle });
    return sessionId;
  }

  setActiveSourceResolver(resolver) {
    this.#activeSourceResolver = typeof resolver === 'function' ? resolver : null;
  }

  recordInboundSource(sessionId, meta) {
    if (!sessionId) return;
    this.#lastSourceBySession.set(sessionId, meta);
  }

  clearQuotedSource(sessionId) {
    if (!sessionId) return;
    const prev = this.#lastSourceBySession.get(sessionId);
    if (!prev || (!prev.quoted && !prev.replyToMessageId)) return;
    this.#lastSourceBySession.set(sessionId, { ...prev, quoted: null, replyToMessageId: '' });
  }

  getInboundSource(sessionId) {
    if (!sessionId) return null;
    return this.#activeSourceResolver?.(sessionId) ?? this.#lastSourceBySession.get(sessionId) ?? null;
  }

  /**
   * Build clean Markdown session context strictly scoped to the active Feishu Bot Session.
   * Returns empty string for non-Feishu sessions (zero pollution).
   */
  contextForSession(sessionId) {
    const mem = this.#activeSourceResolver?.(sessionId) ?? this.#lastSourceBySession.get(sessionId);
    const persisted = mem ? this.getBinding(mem.chatId) : this.findChatBySession(sessionId);
    if (!mem && !persisted) return '';
    const meta = mem ?? { chatId: persisted.chatId, chatType: persisted.chatType };
    const app = this.#configStore.app;
    const bindingTitle = cleanDisplayTitle(persisted?.title ?? this.getBinding(meta.chatId)?.title);
    const channelKind = meta.chatType === 'group' ? 'Group' : 'P2P';
    const channelLabel = bindingTitle
      ? `${channelKind} · ${bindingTitle} (${meta.chatId})`
      : `${channelKind} (${meta.chatId})`;

    const senderName = typeof meta.senderName === 'string' ? meta.senderName.trim() : '';
    const senderId = typeof meta.senderId === 'string' ? meta.senderId.trim() : '';
    // Avoid repeating the same contact name in P2P (`chat` already carries the peer's name).
    const hideDuplicateP2pName = meta.chatType === 'p2p' && senderId && senderName && senderName === bindingTitle;
    const senderLabel = hideDuplicateP2pName
      ? senderId
      : (senderName && senderId && senderName !== senderId
        ? `${senderName} (${senderId})`
        : (senderName || senderId));

    const uniqueSkills = [...new Set([
      ...(app?.boundSkills?.default ?? []),
      ...(app?.boundSkills?.chats?.[meta.chatId] ?? []),
    ])];

    return renderFeishuSystemContext({
      mode: 'bot',
      session: [
        ['chat', channelLabel],
        ['sender', senderLabel],
        ['message_id', meta.messageId],
        // Keep reply_to only when quoted content could not be resolved (avoids duplicating quoted_message.message_id).
        ['reply_to', meta.quoted?.text ? '' : meta.replyToMessageId],
      ],
      quoted: meta.quoted ?? null,
      delivery: 'Reply directly in Markdown to stream as a CardKit card; use `feishu_im` only for other chats or custom Card 2.0 layouts.',
      prioritySkills: uniqueSkills,
    });
  }
}
