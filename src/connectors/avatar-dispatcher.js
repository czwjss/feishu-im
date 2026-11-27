/**
 * Avatar Auto-Reply Dispatcher: per-chat debounce batching, singleflight delivery,
 * Worker DSH Session lifecycle, and minimal per-session source context.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AVATAR_MAX_BATCH_SIZE } from './avatar-store.js';
import { sniffImageMediaType } from '../tools/im.js';

const MAX_BATCH_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGES_PER_BATCH = 6;

function formatClock(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  const now = new Date();
  const hhmmss = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  return d.toDateString() === now.toDateString()
    ? hhmmss
    : `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hhmmss}`;
}

export function renderAvatarBatchText(messages, imageNotes = new Map()) {
  const lines = [
    '[飞书分身新消息批次]',
    '以下为本批新收到的消息（前文不足请用 feishu_im(action="history", identity="user", chatId) 按需补查）：',
    '',
  ];
  messages.forEach((m, idx) => {
    const who = m.senderName || m.senderId || '未知';
    const ts = formatClock(m.createTimeMs);
    const notes = imageNotes.get(m.messageId) ?? [];
    const header = `${idx + 1}. ${who}${ts ? ` · ${ts}` : ''}（${m.messageId}）`;
    const body = [m.text?.trim() || `[${m.msgType}]`, ...notes].filter(Boolean).join('\n   ');
    lines.push(`${header}\n   ${body}`);
  });
  return lines.join('\n');
}

export class AvatarDispatcher {
  #core;
  #store;
  #harness;
  #logger;
  #now;
  #setTimeout;
  #clearTimeout;
  #timers = new Map();       // chatId -> timer
  #scheduledAt = new Map();  // chatId -> epoch ms
  #inflight = new Map();     // chatId -> Promise
  #paused = false;
  #disposed = false;

  constructor({
    core,
    store,
    harness,
    logger = console,
    now = () => Date.now(),
    setTimeout: setTimeoutImpl = setTimeout,
    clearTimeout: clearTimeoutImpl = clearTimeout,
  }) {
    this.#core = core;
    this.#store = store;
    this.#harness = harness;
    this.#logger = logger;
    this.#now = now;
    this.#setTimeout = setTimeoutImpl;
    this.#clearTimeout = clearTimeoutImpl;
  }

  status(chatId) {
    return {
      dispatching: this.#inflight.has(chatId),
      scheduledAt: this.#scheduledAt.get(chatId) ?? null,
    };
  }

  pause() {
    this.#paused = true;
    for (const timer of this.#timers.values()) this.#clearTimeout(timer);
    this.#timers.clear();
    this.#scheduledAt.clear();
  }

  resume() {
    this.#paused = false;
    for (const entry of Object.values(this.#store.state.chats)) {
      if (entry.pending.length > 0) this.schedule(entry.chatId);
    }
  }

  cancel(chatId) {
    const timer = this.#timers.get(chatId);
    if (timer) {
      this.#clearTimeout(timer);
      this.#timers.delete(chatId);
    }
    this.#scheduledAt.delete(chatId);
  }

  schedule(chatId) {
    if (this.#disposed || this.#paused) return;
    const entry = this.#store.state.chats[chatId];
    if (!entry || entry.pending.length === 0) {
      this.cancel(chatId);
      return;
    }

    const { debounceMs, maxWaitMs } = this.#store.config;
    const now = this.#now();
    const firstAt = entry.firstPendingAt ?? now;
    const remainingMax = Math.max(0, (firstAt + maxWaitMs) - now);
    const delay = entry.pending.length >= AVATAR_MAX_BATCH_SIZE
      ? 0
      : Math.min(debounceMs, remainingMax);

    this.cancel(chatId);
    if (delay <= 0) {
      void this.flush(chatId);
      return;
    }
    this.#scheduledAt.set(chatId, now + delay);
    const timer = this.#setTimeout(() => {
      this.#timers.delete(chatId);
      this.#scheduledAt.delete(chatId);
      void this.flush(chatId);
    }, delay);
    timer?.unref?.();
    this.#timers.set(chatId, timer);
  }

  async flush(chatId) {
    if (this.#disposed) return { dispatched: 0 };
    this.cancel(chatId);
    const existing = this.#inflight.get(chatId);
    if (existing) return existing;

    const run = this.#dispatchOnce(chatId).finally(() => {
      if (this.#inflight.get(chatId) === run) this.#inflight.delete(chatId);
    });
    this.#inflight.set(chatId, run);
    return run;
  }

  async #readDefaultWorkspaceId() {
    const dshHome = this.#core.paths?.home;
    if (!dshHome) return null;
    try {
      const raw = JSON.parse(await readFile(join(dshHome, 'storages', 'workspace.json'), 'utf8'));
      const id = raw?.global?.defaultWorkspaceId;
      return typeof id === 'string' && id ? id : null;
    } catch {
      return null;
    }
  }

  async #ensureWorkerSession(entry) {
    if (entry.sessionId && !this.#harness.isSessionArchived(entry.sessionId)) {
      return entry.sessionId;
    }

    const cfg = this.#store.config;
    const app = this.#core.configStore.app;
    const workspacePath = cfg.worker.workspace ?? app?.workspace ?? null;
    const workspaceId = workspacePath
      ? await this.#harness.ensureWorkspace(workspacePath).catch(() => null)
      : await this.#readDefaultWorkspaceId();

    const agentPreset = cfg.worker.agentPreset ?? app?.agentPreset ?? null;
    const sessionId = await this.#harness.createSession({
      ...(workspaceId ? { workspaceId } : {}),
      ...(workspacePath && !workspaceId ? { cwd: workspacePath } : {}),
      ...(agentPreset ? { agentPreset } : {}),
    });

    const label = entry.title || entry.chatId.slice(-6);
    await this.#harness.renameSession(sessionId, `飞书分身 · ${label}`).catch(() => undefined);

    const model = cfg.worker.model ?? app?.model ?? null;
    if (model) await this.#harness.selectModel(sessionId, model).catch(() => undefined);

    const perm = cfg.worker.permissionPreset ?? app?.permissionPreset ?? null;
    if (perm) await this.#harness.setPermission(sessionId, perm).catch(() => undefined);

    await this.#store.updateChatState(entry.chatId, () => ({ sessionId }));
    return sessionId;
  }

  async #loadBatchImages(messages) {
    const imageParts = [];
    const imageNotes = new Map();
    let count = 0;

    for (const msg of messages) {
      const keys = msg.imageKeys ?? [];
      if (!keys.length) continue;
      const notes = [];
      for (const key of keys) {
        if (count >= MAX_IMAGES_PER_BATCH) {
          notes.push(`[图片 ${key} 未附带：超过单批图片上限]`);
          continue;
        }
        try {
          const resp = await this.#core.client.call(
            (sdk, opt) => sdk.im.v1.messageResource.get(
              { path: { message_id: msg.messageId, file_key: key }, params: { type: 'image' } },
              opt,
            ),
            { identity: 'user' },
          );
          const streamOrBuf = typeof resp?.getReadableStream === 'function'
            ? resp.getReadableStream()
            : (Buffer.isBuffer(resp) ? resp : resp?.data);
          let buf = null;
          if (Buffer.isBuffer(streamOrBuf)) {
            buf = streamOrBuf;
          } else if (streamOrBuf && typeof streamOrBuf[Symbol.asyncIterator] === 'function') {
            const chunks = [];
            let total = 0;
            for await (const ch of streamOrBuf) {
              const b = Buffer.isBuffer(ch) ? ch : Buffer.from(ch);
              total += b.length;
              if (total > MAX_BATCH_IMAGE_BYTES) throw new Error('图片超过大小限制');
              chunks.push(b);
            }
            buf = Buffer.concat(chunks);
          }
          const mediaType = sniffImageMediaType(buf);
          if (!buf || !mediaType || buf.length > MAX_BATCH_IMAGE_BYTES) {
            notes.push(`[图片 ${key} 未附带：格式或大小不支持]`);
            continue;
          }
          const name = `feishu-avatar-${msg.messageId}-${key}`;
          await this.#harness.validateImage?.({ data: buf, mediaType, name });
          count += 1;
          imageParts.push({ type: 'image', mediaType, data: buf.toString('base64'), name });
          notes.push(`[图片已附带为第 ${count} 张图]`);
        } catch (err) {
          notes.push(`[图片 ${key} 未附带：${err?.message || '拉取失败'}]`);
        }
      }
      if (notes.length) imageNotes.set(msg.messageId, notes);
    }
    return { imageParts, imageNotes };
  }

  async #dispatchOnce(chatId) {
    const entry = this.#store.state.chats[chatId];
    if (!entry || entry.pending.length === 0) return { dispatched: 0 };

    const batch = entry.pending.slice(0, AVATAR_MAX_BATCH_SIZE);
    const batchIds = batch.map((m) => m.messageId);
    const batchIdSet = new Set(batchIds);

    try {
      const sessionId = await this.#ensureWorkerSession(entry);
      const { imageParts, imageNotes } = await this.#loadBatchImages(batch);
      const text = renderAvatarBatchText(batch, imageNotes);
      const parts = [{ type: 'text', text }, ...imageParts];
      const digest = createHash('sha256').update(`${chatId}:${batchIds.join(',')}`).digest('hex').slice(0, 16);
      const requestId = `feishu-avatar-${digest}`;

      await this.#harness.prompt(sessionId, parts, { mode: 'queue', requestId });

      // Remove only the dispatched IDs; preserve any messages that arrived concurrently.
      const now = this.#now();
      await this.#store.updateChatState(chatId, (cur) => {
        const remaining = cur.pending.filter((m) => !batchIdSet.has(m.messageId));
        return {
          pending: remaining,
          firstPendingAt: remaining.length > 0 ? (cur.firstPendingAt ?? now) : null,
          lastDispatchAt: now,
          lastError: null,
        };
      });

      const after = this.#store.state.chats[chatId];
      if (after?.pending.length > 0 && !this.#paused) {
        this.schedule(chatId);
      }
      return { dispatched: batch.length, sessionId, requestId };
    } catch (err) {
      const msg = err?.message || String(err);
      this.#logger.warn?.(`[feishu-im] avatar dispatch failed (${chatId}):`, msg);
      await this.#store.updateChatState(chatId, () => ({ lastError: msg })).catch(() => undefined);
      return { dispatched: 0, error: msg };
    }
  }

  /**
   * Clean Markdown session context strictly scoped to Avatar Worker Sessions.
   */
  contextForSession(sessionId) {
    const entry = this.#store.findChatBySession(sessionId);
    if (!entry) return '';
    const app = this.#core.configStore.app;
    const ownerOpenId = this.#store.state.ownerOpenId || this.#core.userAuth?.status()?.user?.openId || '';
    const uniqueSkills = [...new Set([
      'feishu-avatar',
      ...(app?.boundSkills?.default ?? []),
      ...(app?.boundSkills?.chats?.[entry.chatId] ?? []),
    ])].filter((s) => s !== 'feishu-avatar-reply');

    const channelKind = entry.chatType === 'group' ? 'Group' : 'P2P';
    const title = typeof entry.title === 'string' && entry.title.trim() ? entry.title.trim() : '';
    const channelLabel = title
      ? `${channelKind} · ${title} (\`${entry.chatId}\`)`
      : `${channelKind} (\`${entry.chatId}\`)`;

    return [
      '## Feishu Session Context (Personal Avatar)',
      `- Channel: ${channelLabel}`,
      ...(ownerOpenId ? [`- Owner: \`${ownerOpenId}\``] : []),
      '- Delivery: You act on behalf of the owner. Reply via `feishu_im(action="send", identity="user")` only when needed; escalate sensitive matters to Owner via `identity="bot"`.',
      `- Priority skills: ${uniqueSkills.map((s) => `\`${s}\``).join(', ')}`,
    ].join('\n');
  }

  dispose() {
    this.#disposed = true;
    this.pause();
  }
}
