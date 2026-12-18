/**
 * Thin DSH Host adapter used by tools and connectors.
 */
import { randomUUID } from 'node:crypto';

const MISSING_ENDPOINT_CODES = new Set([
  'gateway/method-unavailable',
  'gateway/service-unavailable',
  'gateway/definition-unavailable',
  'gateway/lookup-not-found',
  'gateway/invocation-unavailable',
]);

function wrapGatewayError(err) {
  const val = err?.failure ?? (err?.isDSHRemoteError === true ? err : undefined);
  if (val && typeof val === 'object' && typeof val.code === 'string') {
    return Object.assign(new Error(val.message ?? val.code), {
      code: val.code,
      details: val.details ?? {},
    });
  }
  const wrapped = err instanceof Error ? err : new Error(String(err));
  if (!wrapped.code) wrapped.code = wrapped.name === 'AbortError' ? 'cancelled' : 'gateway/internal';
  return wrapped;
}

export function isSessionNotFoundError(err) {
  if (!err) return false;
  const code = String(err.code ?? '').toLowerCase();
  if (code === 'session/not-found' || code === 'not-found' || code === 'session_not_found') return true;
  const msg = String(err.message ?? '').toLowerCase();
  return /session.{0,24}(not\s*found|does not exist|missing|deleted|removed)|unknown session/.test(msg);
}

export class HarnessAdapter {
  #ctx;
  #gateway;
  #peer;
  #promptObservers = new Set();

  constructor(ctx) {
    this.#ctx = ctx;
    this.#gateway = ctx?.typertGateway;
    const conn = ctx?.connection;
    this.#peer = conn && typeof conn.createPeer === 'function'
      ? conn.createPeer({ principal: { kind: 'owner' }, interactions: 'none' })
      : undefined;
  }

  get available() {
    return Boolean(this.#gateway && typeof this.#gateway.invoke === 'function');
  }

  async invoke(namespace, method, args, signal) {
    if (!this.available) throw new Error('DSH typertGateway is unavailable');
    try {
      const req = { namespace, method, args };
      if (this.#peer !== undefined) req.peer = this.#peer;
      if (signal !== undefined) req.signal = signal;
      return await this.#gateway.invoke(req);
    } catch (err) {
      throw wrapGatewayError(err);
    }
  }

  async #firstFrame(namespace, method, args, signal) {
    if (!this.#gateway?.stream) return null;
    const req = { namespace, method, args };
    if (this.#peer !== undefined) req.peer = this.#peer;
    if (signal !== undefined) req.signal = signal;
    const stream = await this.#gateway.stream(req);
    const iter = stream[Symbol.asyncIterator]();
    try {
      const first = await iter.next();
      return first.done ? null : first.value;
    } finally {
      await Promise.resolve(iter.return?.()).catch(() => undefined);
    }
  }

  async createSession({ cwd, workspaceId, agentPreset } = {}) {
    const request = {};
    if (workspaceId) request.workspaceId = workspaceId;
    if (cwd) request.cwd = cwd;
    if (agentPreset) request.agentPreset = agentPreset;
    const res = await this.invoke('session', 'create', { request });
    if (!res?.sessionId) throw new Error('session.create returned no sessionId');
    return res.sessionId;
  }

  async renameSession(sessionId, title) {
    const clean = typeof title === 'string' ? title.trim() : '';
    if (!sessionId || !clean) return null;
    const res = await this.invoke('session', 'rename', { request: { sessionId, title: clean } });
    return res?.title ?? clean;
  }

  onPrompt(listener) {
    if (typeof listener !== 'function') return () => {};
    this.#promptObservers.add(listener);
    return () => { this.#promptObservers.delete(listener); };
  }

  async prompt(sessionId, content, { mode = 'queue', requestId, signal } = {}) {
    const parts = typeof content === 'string' ? [{ type: 'text', text: content }] : content;
    const resolvedRequestId = requestId ?? `feishu-im-${randomUUID()}`;
    const resolvedMode = mode === 'steer' ? 'steer' : 'queue';
    for (const observer of [...this.#promptObservers]) {
      try { observer({ sessionId, requestId: resolvedRequestId, mode: resolvedMode }); } catch {}
    }
    return this.invoke('session', 'prompt', {
      request: {
        requestId: resolvedRequestId,
        sessionId,
        mode: resolvedMode,
        content: parts,
      },
    }, signal);
  }

  async cancel(sessionId) {
    return this.invoke('session', 'cancel', { request: { sessionId } });
  }

  /**
   * Remove still-queued (not-yet-started) prompts whose `source.rpcId` matches `rpcIdPrefix`
   * without cancelling the currently running turn. Best-effort and non-throwing; only inspects
   * live attached agents so idle sessions are never cold-activated.
   */
  async removeQueuedPrompts(sessionId, { rpcIdPrefix = 'feishu-avatar-' } = {}) {
    if (!sessionId || !this.available) return 0;
    const inbox = this.#ctx?.get?.('agents')?.get?.(sessionId)?.inbox;
    if (!inbox) return 0;

    const lists = [inbox.nextStep, inbox.nextTurn];
    const itemIds = [];
    const seen = new Set();
    for (const list of lists) {
      if (!list || typeof list[Symbol.iterator] !== 'function') continue;
      for (const msg of list) {
        const id = msg?.id;
        const source = msg?.source;
        if (!id || seen.has(id)) continue;
        if (source?.kind !== 'user' || typeof source.rpcId !== 'string') continue;
        if (rpcIdPrefix && !source.rpcId.startsWith(rpcIdPrefix)) continue;
        seen.add(id);
        itemIds.push(id);
      }
    }

    let removed = 0;
    for (const itemId of itemIds) {
      try {
        await this.invoke('session', 'updateQueue', {
          request: { sessionId, itemId, action: { kind: 'remove' } },
        });
        removed += 1;
      } catch {
        // Ignore benign races such as `session/queue-item-not-found` when already claimed.
      }
    }
    return removed;
  }

  async selectModel(sessionId, selection) {
    if (!selection?.provider && !selection?.model && !selection?.reasoningEffort) return null;
    return this.invoke('session', 'selectModel', {
      request: {
        sessionId,
        ...(selection.provider ? { provider: selection.provider } : {}),
        ...(selection.model ? { model: selection.model } : {}),
        ...(selection.reasoningEffort ? { reasoningEffort: selection.reasoningEffort } : {}),
      },
    });
  }

  async setPermission(sessionId, preset, { silent = false } = {}) {
    if (typeof preset !== 'string' || !/^[A-Za-z0-9._-]+$/.test(preset)) return null;
    if (silent) {
      const presets = this.#ctx?.get?.('permissionPresets');
      const session = this.#ctx?.get?.('agents')?.get?.(sessionId)?.session
        ?? this.#ctx?.get?.('sessions')?.get?.(sessionId);
      if (presets && typeof presets.set === 'function' && session) {
        presets.set(session, preset);
        return { kind: 'success', text: `preset ${preset}` };
      }
    }
    const res = await this.executeCommand(sessionId, `/permission ${preset}`);
    if (res?.kind === 'error') {
      throw Object.assign(new Error(res.text || `无效权限预设: ${preset}`), { code: 'bad-request' });
    }
    return res;
  }

  async listSessions() {
    const res = await this.invoke('session', 'list', { _request: {} });
    return Array.isArray(res?.items) ? res.items : [];
  }

  async getSessionState(sessionId, signal) {
    if (!sessionId) throw new Error('sessionId is required');
    return this.invoke('session', 'state', { request: { sessionId } }, signal);
  }

  async getSessionProjections(sessionId, signal) {
    if (!sessionId) throw new Error('sessionId is required');
    const res = await this.invoke('session', 'projections', { request: { sessionId } }, signal);
    return res?.values ?? res?.value?.values ?? null;
  }

  async executeCommand(sessionId, line, signal) {
    if (!sessionId || typeof line !== 'string' || !line.trim()) return null;
    return this.invoke('commands', 'execute', {
      agentId: sessionId,
      line: line.trim(),
      submittedAttachments: [],
    }, signal);
  }

  async archiveSession(sessionId, { stopActivity = false } = {}) {
    if (!sessionId) throw new Error('sessionId is required');
    return this.invoke('workspace', 'archiveSession', {
      request: {
        sessionId,
        ...(stopActivity ? { stopActivity: true } : {}),
      },
    });
  }

  async unarchiveSession(sessionId) {
    if (!sessionId) throw new Error('sessionId is required');
    return this.invoke('workspace', 'unarchiveSession', { request: { sessionId } });
  }

  async setPermissionPreset(sessionId, preset, opts) {
    return this.setPermission(sessionId, preset, opts);
  }

  async permissionCatalog() {
    return this.invoke('permissionPresets', 'catalog', {});
  }

  async modelCatalog() {
    try {
      return await this.invoke('models', 'catalog', {});
    } catch (err) {
      // DSH 0.2.x exposed `session/modelCatalog` before it moved to `models/catalog` in DSH 0.3.0.
      if (MISSING_ENDPOINT_CODES.has(String(err?.code ?? ''))) {
        return this.invoke('session', 'modelCatalog', {});
      }
      throw err;
    }
  }

  async getModelCatalog() {
    return this.modelCatalog();
  }

  async workspaceBaseline() {
    const frame = await this.#firstFrame('workspace', 'follow', {});
    return frame?.type === 'baseline' && frame.value ? frame.value : { items: [] };
  }

  async ensureWorkspace(path) {
    if (!path) return null;
    const res = await this.invoke('workspace', 'create', { request: { path } });
    return res?.workspace?.workspaceId ?? null;
  }

  isSessionArchived(sessionId) {
    try {
      return this.#ctx?.get?.('workspaceRegistry')?.archivedSessionIds?.includes(sessionId) === true;
    } catch {
      return false;
    }
  }

  sandboxModeOf(session) {
    try {
      return this.#ctx?.get?.('sandboxPolicy')?.resolve?.({ ...(session ? { session } : {}) })?.mode ?? null;
    } catch {
      return null;
    }
  }

  async workingDirectoryOf(agent, signal) {
    if (!agent) return '';
    try {
      const wd = this.#ctx?.get?.('workingDirectory');
      if (wd && typeof wd.ensure === 'function') {
        const ensured = await wd.ensure(agent, signal);
        if (typeof ensured === 'string' && ensured.trim()) return ensured.trim();
      }
    } catch {}
    const fromHeader = agent.session?.header?.cwd ?? agent.session?.cwd;
    return typeof fromHeader === 'string' && fromHeader.trim() ? fromHeader.trim() : '';
  }

  get imageLimits() {
    return this.#ctx?.get?.('attachments')?.imageLimits ?? null;
  }

  async validateImage(input, signal) {
    signal?.throwIfAborted?.();
    await this.#ctx?.get?.('attachments')?.validateImage?.(input);
    signal?.throwIfAborted?.();
  }

  async saveImage(input, { agent, signal } = {}) {
    signal?.throwIfAborted?.();
    const attachments = this.#ctx?.get?.('attachments');
    if (!attachments) throw new Error('DSH 图片附件服务不可用');
    const route = agent?.session?.requestHeader?.()?.config;
    const provider = route?.provider ?? agent?.options?.provider;
    const model = route?.model ?? agent?.options?.model;
    const llm = this.#ctx?.get?.('llm');
    if (provider && model && llm) {
      const info = await llm.resolveModelInfo(provider, model, signal);
      if (info?.inputModalities && !info.inputModalities.includes('image')) {
        throw new Error(`当前模型 ${model} 不支持图像输入`);
      }
    }
    signal?.throwIfAborted?.();
    return attachments.saveImage(input);
  }
}
