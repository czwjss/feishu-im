/**
 * Chat <-> DSH Session routing, binding persistence, and minimal per-session source context.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { JsonStore } from '../core/store.js';

export function isPlaceholderTitle(title) {
  const s = typeof title === 'string' ? title.trim() : '';
  return !s || /^飞书会话\s*·/.test(s) || /^oc_[a-zA-Z0-9]+$/.test(s);
}

function cleanDisplayTitle(title) {
  const s = typeof title === 'string' ? title.trim() : '';
  if (!s || isPlaceholderTitle(s)) return '';
  return s.replace(/^飞书\s*·\s*/, '').trim();
}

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
          ...existing,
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
        await this.#harness.renameSession(existing.sessionId, `飞书 · ${resolvedName}`).catch(() => undefined);
      }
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

    const existingClean = cleanDisplayTitle(existing?.title);
    const displayName = resolvedName || existingClean;
    const bindingTitle = displayName || `飞书会话 · ${chatId.slice(-6)}`;
    const sessionTitle = displayName ? `飞书 · ${displayName}` : bindingTitle;

    await this.#harness.renameSession(sessionId, sessionTitle).catch(() => undefined);
    if (app?.model) {
      await this.#harness.selectModel(sessionId, app.model).catch(() => undefined);
    }
    if (app?.permissionPreset) {
      await this.#harness.setPermission(sessionId, app.permissionPreset).catch(() => undefined);
    }

    await this.bind(chatId, sessionId, { chatType, title: bindingTitle });
    return sessionId;
  }

  recordInboundSource(sessionId, meta) {
    if (!sessionId) return;
    this.#lastSourceBySession.set(sessionId, meta);
  }

  /**
   * Build clean Markdown session context strictly scoped to the active Feishu Bot Session.
   * Returns empty string for non-Feishu sessions (zero pollution).
   */
  contextForSession(sessionId) {
    const meta = this.#lastSourceBySession.get(sessionId);
    if (!meta) return '';
    const app = this.#configStore.app;
    const bindingTitle = cleanDisplayTitle(this.getBinding(meta.chatId)?.title);
    const channelKind = meta.chatType === 'group' ? 'Group' : 'P2P';
    const channelLabel = bindingTitle
      ? `${channelKind} · ${bindingTitle} (\`${meta.chatId}\`)`
      : `${channelKind} (\`${meta.chatId}\`)`;

    const senderName = typeof meta.senderName === 'string' ? meta.senderName.trim() : '';
    const senderId = typeof meta.senderId === 'string' ? meta.senderId.trim() : '';
    const senderLabel = senderName && senderId && senderName !== senderId
      ? `${senderName} (\`${senderId}\`)`
      : (senderName || (senderId ? `\`${senderId}\`` : ''));

    const msgExtras = [
      ...(meta.replyToMessageId ? [`replyTo: \`${meta.replyToMessageId}\``] : []),
      ...(meta.threadId ? [`thread: \`${meta.threadId}\``] : []),
    ];

    // Never inject avatar-only persona skills into Bot sessions
    const uniqueSkills = [...new Set([
      ...(app?.boundSkills?.default ?? []),
      ...(app?.boundSkills?.chats?.[meta.chatId] ?? []),
    ])].filter((s) => s !== 'feishu-avatar' && s !== 'feishu-avatar-reply');

    const lines = [
      '## Feishu Session Context (Bot)',
      `- Channel: ${channelLabel}`,
      ...(senderLabel ? [`- Sender: ${senderLabel}`] : []),
      ...(meta.messageId ? [`- Message: \`${meta.messageId}\`${msgExtras.length ? ` (${msgExtras.join(', ')})` : ''}`] : []),
      '- Delivery: Your direct reply streams to this chat automatically; call `feishu_im` only for other chats or interactive cards.',
      ...(uniqueSkills.length ? [`- Priority skills: ${uniqueSkills.map((s) => `\`${s}\``).join(', ')}`] : []),
    ];
    return lines.join('\n');
  }
}
