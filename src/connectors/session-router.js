/**
 * Chat <-> DSH Session routing, binding persistence, and minimal per-session source context.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { JsonStore } from '../core/store.js';

function normalizeBindingsDoc(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const chats = {};
  if (src.chats && typeof src.chats === 'object') {
    for (const [chatId, entry] of Object.entries(src.chats)) {
      if (!chatId || !entry || typeof entry !== 'object') continue;
      chats[chatId] = Object.freeze({
        chatId,
        sessionId: typeof entry.sessionId === 'string' && entry.sessionId ? entry.sessionId : null,
        chatType: entry.chatType === 'group' ? 'group' : 'p2p',
        title: typeof entry.title === 'string' ? entry.title : '',
        nextWorkspace: typeof entry.nextWorkspace === 'string' && entry.nextWorkspace ? entry.nextWorkspace : null,
        updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : null,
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

  constructor({ path, configStore, harness, dshHome = null }) {
    this.#store = new JsonStore(path, normalizeBindingsDoc);
    this.#configStore = configStore;
    this.#harness = harness;
    this.#dshHome = dshHome;
  }

  async #readDefaultWorkspaceId() {
    if (!this.#dshHome) return null;
    try {
      const raw = JSON.parse(await readFile(join(this.#dshHome, 'storages', 'workspace.json'), 'utf8'));
      const id = raw?.global?.defaultWorkspaceId;
      return typeof id === 'string' && id ? id : null;
    } catch {
      return null;
    }
  }

  async load() {
    await this.#store.load();
    return this;
  }

  getBinding(chatId) {
    return this.#store.value.chats[chatId] ?? null;
  }

  listBindings() {
    return Object.values(this.#store.value.chats);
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
      nextChats[chatId] = {
        chatId,
        sessionId,
        chatType: chatType || existing?.chatType || 'p2p',
        title: title || existing?.title || '',
        nextWorkspace: existing?.nextWorkspace ?? null,
        updatedAt: new Date().toISOString(),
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
        [chatId]: { ...existing, sessionId: null, updatedAt: new Date().toISOString() },
      },
    }));
    return this.getBinding(chatId);
  }

  async setNextWorkspace(chatId, workspace) {
    const existing = this.getBinding(chatId) ?? { chatId, sessionId: null, chatType: 'p2p', title: '' };
    await this.#store.update((prev) => ({
      version: 1,
      chats: {
        ...prev.chats,
        [chatId]: {
          ...existing,
          nextWorkspace: typeof workspace === 'string' && workspace.trim() ? workspace.trim() : null,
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
    if (existing?.sessionId && !this.#harness.isSessionArchived(existing.sessionId)) {
      return existing.sessionId;
    }

    const app = this.#configStore.app;
    const workspacePath = existing?.nextWorkspace ?? app?.workspace ?? null;
    const workspaceId = workspacePath
      ? await this.#harness.ensureWorkspace(workspacePath).catch(() => null)
      : await this.#readDefaultWorkspaceId();

    const sessionId = await this.#harness.createSession({
      ...(workspaceId ? { workspaceId } : {}),
      ...(workspacePath && !workspaceId ? { cwd: workspacePath } : {}),
      ...(app?.agentPreset ? { agentPreset: app.agentPreset } : {}),
    });

    const sessionTitle = title || (chatType === 'p2p' && senderName ? `飞书 · ${senderName}` : `飞书会话 · ${chatId.slice(-6)}`);
    await this.#harness.renameSession(sessionId, sessionTitle).catch(() => undefined);
    if (app?.model) {
      await this.#harness.selectModel(sessionId, app.model).catch(() => undefined);
    }
    if (app?.permissionPreset) {
      await this.#harness.setPermission(sessionId, app.permissionPreset).catch(() => undefined);
    }

    await this.bind(chatId, sessionId, { chatType, title: sessionTitle });
    return sessionId;
  }

  recordInboundSource(sessionId, meta) {
    if (!sessionId) return;
    this.#lastSourceBySession.set(sessionId, meta);
  }

  /**
   * Build minimal single-line source header + bound skill hint for the active Feishu Session only.
   * Returns empty string for non-Feishu sessions (zero pollution).
   */
  contextForSession(sessionId) {
    const meta = this.#lastSourceBySession.get(sessionId);
    if (!meta) return '';
    const app = this.#configStore.app;
    const boundSkills = [
      ...(app?.boundSkills?.default ?? []),
      ...(app?.boundSkills?.chats?.[meta.chatId] ?? []),
    ];
    const uniqueSkills = [...new Set(boundSkills)];

    const attrs = [
      `chatId=${meta.chatId}`,
      `chatType=${meta.chatType}`,
      `sender=${meta.senderName || meta.senderId}`,
      `senderId=${meta.senderId}`,
      `messageId=${meta.messageId}`,
      ...(meta.replyToMessageId ? [`replyTo=${meta.replyToMessageId}`] : []),
      ...(meta.threadId ? [`threadId=${meta.threadId}`] : []),
    ];
    const lines = [`<feishu_source ${attrs.join(' ')} />`];
    if (uniqueSkills.length) {
      lines.push(`<feishu_bound_skills>优先加载技能: ${uniqueSkills.join(', ')}</feishu_bound_skills>`);
    }
    return lines.join('\n');
  }
}
