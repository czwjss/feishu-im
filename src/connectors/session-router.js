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

function cleanStr(v) {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function normalizeModelOverride(v) {
  if (!v || typeof v !== 'object') return null;
  const provider = cleanStr(v.provider);
  const model = cleanStr(v.model);
  if (!provider || !model) return null;
  const reasoningEffort = cleanStr(v.reasoningEffort);
  return Object.freeze({ provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) });
}

export function normalizeWorkerOverride(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const workspace = cleanStr(raw.workspace);
  const model = normalizeModelOverride(raw.model);
  const reasoningEffort = cleanStr(raw.reasoningEffort) ?? model?.reasoningEffort ?? null;
  const permissionPreset = cleanStr(raw.permissionPreset);
  const agentPreset = cleanStr(raw.agentPreset);
  if (!workspace && !model && !reasoningEffort && !permissionPreset && !agentPreset) return null;
  return Object.freeze({
    workspace,
    model,
    reasoningEffort,
    permissionPreset,
    agentPreset,
  });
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
        [chatId]: { ...existing, sessionId: null, updatedAt: new Date().toISOString() },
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
          ...existing,
          nextWorkspace: cleanWs,
          worker: mergedWorker,
          updatedAt: new Date().toISOString(),
        },
      },
    }));
    return this.getBinding(chatId);
  }

  async setChatWorker(chatId, workerPatch) {
    const existing = this.getBinding(chatId) ?? { chatId, sessionId: null, chatType: 'p2p', title: '' };
    const nextWorker = workerPatch === null ? null : normalizeWorkerOverride(workerPatch);
    await this.#store.update((prev) => ({
      version: 1,
      chats: {
        ...prev.chats,
        [chatId]: {
          ...existing,
          worker: nextWorker,
          nextWorkspace: nextWorker?.workspace ?? null,
          updatedAt: new Date().toISOString(),
        },
      },
    }));
    const updated = this.getBinding(chatId);
    // Apply live model/reasoning/permission immediately if a live Session is bound
    if (updated?.sessionId && !this.#harness.isSessionArchived(updated.sessionId)) {
      const app = this.#configStore.app;
      const effectiveModel = nextWorker?.model ?? app?.model ?? null;
      const effectiveEffort = nextWorker?.reasoningEffort ?? nextWorker?.model?.reasoningEffort ?? app?.reasoningEffort ?? app?.model?.reasoningEffort ?? null;
      if (effectiveModel || effectiveEffort) {
        const sel = effectiveModel
          ? { ...effectiveModel, ...(effectiveEffort ? { reasoningEffort: effectiveEffort } : {}) }
          : { reasoningEffort: effectiveEffort };
        await this.#harness.selectModel?.(updated.sessionId, sel).catch(() => undefined);
      }
      const effectivePerm = nextWorker?.permissionPreset ?? app?.permissionPreset ?? null;
      if (effectivePerm) {
        await this.#harness.setPermission?.(updated.sessionId, effectivePerm).catch(() => undefined);
      }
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
          ...existing,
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
      await this.touchActivity(chatId);
      return existing.sessionId;
    }

    const app = this.#configStore.app;
    const cw = existing?.worker ?? null;
    const workspacePath = cw?.workspace ?? existing?.nextWorkspace ?? app?.workspace ?? null;
    const workspaceId = workspacePath
      ? await this.#harness.ensureWorkspace(workspacePath).catch(() => null)
      : await this.#readDefaultWorkspaceId();

    const agentPreset = cw?.agentPreset ?? app?.agentPreset ?? null;
    const sessionId = await this.#harness.createSession({
      ...(workspaceId ? { workspaceId } : {}),
      ...(workspacePath && !workspaceId ? { cwd: workspacePath } : {}),
      ...(agentPreset ? { agentPreset } : {}),
    });

    const existingClean = cleanDisplayTitle(existing?.title);
    const displayName = resolvedName || existingClean;
    const bindingTitle = displayName || `飞书会话 · ${chatId.slice(-6)}`;
    const sessionTitle = displayName ? `飞书 · ${displayName}` : bindingTitle;

    await this.#harness.renameSession(sessionId, sessionTitle).catch(() => undefined);
    const effectiveModel = cw?.model ?? app?.model ?? null;
    const effectiveEffort = cw?.reasoningEffort ?? cw?.model?.reasoningEffort ?? app?.reasoningEffort ?? app?.model?.reasoningEffort ?? null;
    if (effectiveModel || effectiveEffort) {
      const sel = effectiveModel
        ? { ...effectiveModel, ...(effectiveEffort ? { reasoningEffort: effectiveEffort } : {}) }
        : { reasoningEffort: effectiveEffort };
      await this.#harness.selectModel(sessionId, sel).catch(() => undefined);
    }
    const effectivePerm = cw?.permissionPreset ?? app?.permissionPreset ?? null;
    if (effectivePerm) {
      await this.#harness.setPermission(sessionId, effectivePerm).catch(() => undefined);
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
