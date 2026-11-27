/**
 * Layer 3B · Bot real-time channel connector built on SDK native `createLarkChannel()`.
 *
 * Delegates transport, WS reconnect, message_id dedup, per-chat serialization,
 * burst batching, multi-type normalization, and 30K-overflow CardKit streaming
 * directly to `@larksuiteoapi/node-sdk`.
 */
import * as lark from '@larksuiteoapi/node-sdk';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ACCESS_MODES, BRANDS } from '../core/store.js';
import { sanitizeCardMarkdown, sniffImageMediaType } from '../tools/im.js';
import { withTurnReaction } from './reaction.js';
import { isPlaceholderTitle } from './session-router.js';

const MAX_INBOUND_IMAGE_BYTES = 10 * 1024 * 1024;
const STREAM_CHUNK_FALLBACK_LIMIT = 3_500;

/**
 * Simple async queue turning push-based DSH stream chunks into a pullable producer
 * for `channel.stream(chatId, { markdown: async (ctrl) => ... })`.
 */
class StreamPump {
  #queue = [];
  #waiters = [];
  #closed = false;
  #error = null;
  #fullText = '';

  get fullText() { return this.#fullText; }

  push(delta) {
    if (this.#closed || !delta) return;
    this.#fullText += delta;
    if (this.#waiters.length) {
      this.#waiters.shift().resolve({ value: delta, done: false });
    } else {
      this.#queue.push(delta);
    }
  }

  finish(err = null) {
    if (this.#closed) return;
    this.#closed = true;
    this.#error = err;
    while (this.#waiters.length) {
      const w = this.#waiters.shift();
      if (err) w.reject(err);
      else w.resolve({ value: undefined, done: true });
    }
  }

  [Symbol.asyncIterator]() {
    return {
      next: () => {
        if (this.#queue.length) return Promise.resolve({ value: this.#queue.shift(), done: false });
        if (this.#closed) {
          return this.#error ? Promise.reject(this.#error) : Promise.resolve({ value: undefined, done: true });
        }
        return new Promise((resolve, reject) => this.#waiters.push({ resolve, reject }));
      },
    };
  }
}

export class BotConnector {
  #core;
  #harness;
  #router;
  #interactions;
  #channelFactory;
  #logger;
  #channel = null;
  #state = 'stopped';
  #lastError = null;
  #activeTurns = new Map(); // sessionId -> { chatId, messageId, pump, streamPromise, started }
  #titleCache = new Map(); // chatId -> { title, expiresAt }

  constructor({
    core,
    harness,
    router,
    interactions,
    channelFactory = (opts) => lark.createLarkChannel(opts),
    logger = console,
  }) {
    this.#core = core;
    this.#harness = harness;
    this.#router = router;
    this.#interactions = interactions;
    this.#channelFactory = channelFactory;
    this.#logger = logger;
  }

  get channel() { return this.#channel; }

  getStatus() {
    const app = this.#core.configStore.app;
    const ws = this.#channel?.getConnectionStatus?.() ?? null;
    return {
      state: this.#state,
      configured: Boolean(app),
      appId: app?.appId ?? null,
      brand: app?.brand ?? null,
      botName: this.#channel?.botIdentity?.name ?? app?.botName ?? null,
      botOpenId: this.#channel?.botIdentity?.openId ?? app?.botOpenId ?? null,
      ws,
      activeTurns: this.#activeTurns.size,
      pendingInteractions: this.#interactions?.pendingCount ?? 0,
      lastError: this.#lastError,
    };
  }

  canManage({ chatType, openId }) {
    const managers = this.#core.configStore.app?.access?.managers ?? [];
    if (managers.length > 0) return managers.includes(openId);
    return chatType === 'p2p';
  }

  #buildPolicy(app) {
    const access = app?.access ?? {};
    return {
      dmMode: 'open',
      requireMention: true,
      respondToMentionAll: false,
      ...(access.group === ACCESS_MODES.ALLOWLIST ? { groupAllowlist: [...(access.allowOpenIds ?? [])] } : {}),
    };
  }

  syncPolicy() {
    const app = this.#core.configStore.app;
    if (this.#channel && app && typeof this.#channel.updatePolicy === 'function') {
      this.#channel.updatePolicy(this.#buildPolicy(app));
    }
  }

  async start() {
    await this.stop();
    const app = this.#core.configStore.app;
    const appSecret = await this.#core.configStore.resolveSecret();
    if (!app || !appSecret) {
      this.#state = 'unconfigured';
      return this.getStatus();
    }

    this.#state = 'connecting';
    this.#lastError = null;

    const channel = this.#channelFactory({
      appId: app.appId,
      appSecret,
      domain: app.brand === BRANDS.LARK ? lark.Domain.Lark : lark.Domain.Feishu,
      source: 'dsh-feishu-im',
      loggerLevel: lark.LoggerLevel.warn,
      safety: {
        dedup: { ttl: 5 * 60_000, maxEntries: 5_000 },
        chatQueue: { enabled: true },
        batch: { text: { delayMs: 400, maxMessages: 6 } },
      },
      policy: this.#buildPolicy(app),
      outbound: {
        streamMaxElementChars: 30_000,
        streamThrottleMs: 180,
      },
    });

    channel.on('message', (msg) => this.#onMessage(msg));
    channel.on('reconnecting', () => { this.#state = 'reconnecting'; });
    channel.on('reconnected', () => { this.#state = 'connected'; });
    channel.on('error', (err) => {
      this.#lastError = err?.message || String(err);
      this.#logger.warn?.('[feishu-im] channel error:', this.#lastError);
    });

    await channel.connect();

    // Wire synchronous `card.action.trigger` handler on the underlying dispatcher so
    // Card 2.0 approval & form question clicks return `{ toast, card }` within 3s.
    if (channel.dispatcher && typeof channel.dispatcher.register === 'function') {
      channel.dispatcher.register({
        'card.action.trigger': async (raw) => this.#interactions.handleCardTrigger(raw),
      });
    } else if (typeof channel.on === 'function') {
      channel.on('cardAction', async (evt) => {
        const resp = this.#interactions.handleCardTrigger(evt?.raw ?? evt);
        if (resp?.card?.data && evt?.messageId) {
          await channel.updateCard(evt.messageId, resp.card.data).catch(() => undefined);
        }
      });
    }

    this.#channel = channel;
    this.#state = 'connected';

    if (channel.botIdentity?.openId && (channel.botIdentity.openId !== app.botOpenId || channel.botIdentity.name !== app.botName)) {
      await this.#core.configStore.saveApp({
        botOpenId: channel.botIdentity.openId,
        botName: channel.botIdentity.name || app.botName,
      }).catch(() => undefined);
    }

    return this.getStatus();
  }

  async stop() {
    for (const turn of this.#activeTurns.values()) {
      turn.pump.finish();
    }
    this.#activeTurns.clear();
    if (this.#channel) {
      await this.#channel.disconnect().catch(() => undefined);
      this.#channel = null;
    }
    this.#state = 'stopped';
  }

  async reconnect() {
    return this.start();
  }

  async sendCard(chatId, card) {
    if (!this.#channel) throw new Error('Bot channel is not connected');
    const res = await this.#channel.send(chatId, { card });
    return res?.messageId ?? '';
  }

  async updateCard(messageId, card) {
    if (!this.#channel) return;
    await this.#channel.updateCard(messageId, card);
  }

  /**
   * Resolve a human-readable Feishu contact name (for P2P) or group name (for group).
   * Cached in-memory for 10 minutes to avoid redundant OpenAPI calls.
   */
  async resolveChatTitle({ chatId, chatType = 'p2p', senderId = '' } = {}) {
    if (!chatId || !this.#core?.configStore?.app) return '';
    const cached = this.#titleCache.get(chatId);
    if (cached && Date.now() < cached.expiresAt) return cached.title;

    const app = this.#core.configStore.app;
    const clean = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '');
    let title = '';

    if (chatType === 'group') {
      try {
        const res = await this.#core.client.request({
          method: 'GET',
          path: `/open-apis/im/v1/chats/${encodeURIComponent(chatId)}`,
          identity: 'bot',
        });
        title = clean(res?.data?.name);
      } catch {}
    } else {
      if (senderId) {
        try {
          const res = await this.#core.client.request({
            method: 'GET',
            path: `/open-apis/contact/v3/users/${encodeURIComponent(senderId)}`,
            params: { user_id_type: 'open_id' },
            identity: 'bot',
          });
          title = clean(res?.data?.user?.name || res?.data?.user?.en_name);
        } catch {}
      }
      if (!title) {
        try {
          const res = await this.#core.client.request({
            method: 'GET',
            path: `/open-apis/im/v1/chats/${encodeURIComponent(chatId)}/members`,
            params: { member_id_type: 'open_id', page_size: 10 },
            identity: 'bot',
          });
          const items = Array.isArray(res?.data?.items) ? res.data.items : [];
          const peer = items.find((m) => m?.member_id && m.member_id !== app.botOpenId && clean(m.name));
          title = clean(peer?.name);
        } catch {}
      }
      if (!title) {
        try {
          const res = await this.#core.client.request({
            method: 'GET',
            path: `/open-apis/im/v1/chats/${encodeURIComponent(chatId)}`,
            identity: 'bot',
          });
          title = clean(res?.data?.name);
        } catch {}
      }
      if (!title && this.#core.userAuth?.isAuthorized?.()) {
        try {
          const res = await this.#core.client.request({
            method: 'GET',
            path: `/open-apis/im/v1/chats/${encodeURIComponent(chatId)}`,
            identity: 'user',
          });
          title = clean(res?.data?.name);
        } catch {}
      }
    }

    if (title) {
      this.#titleCache.set(chatId, { title, expiresAt: Date.now() + 10 * 60_000 });
    }
    return title;
  }

  /**
   * Discover selectable Feishu groups (Bot joined) and P2P contacts for manual binding.
   */
  async discoverBindTargets({ query = '' } = {}) {
    if (!this.#core?.configStore?.app) return [];
    const q = typeof query === 'string' ? query.trim().toLowerCase() : '';
    const map = new Map();
    const put = (item) => {
      if (!item?.chatId) return;
      const prev = map.get(item.chatId);
      if (!prev || (isPlaceholderTitle(prev.title) && !isPlaceholderTitle(item.title))) {
        map.set(item.chatId, item);
      }
    };

    // 1. Existing bindings (includes Bot P2P contacts & groups)
    for (const b of this.#router.listBindings()) {
      put({
        chatId: b.chatId,
        title: b.title || b.chatId,
        chatType: b.chatType === 'group' ? 'group' : 'p2p',
        source: 'existing',
      });
    }

    // 2. Groups the Bot has joined
    try {
      const res = await this.#core.client.request({
        method: 'GET',
        path: '/open-apis/im/v1/chats',
        params: { page_size: 50 },
        identity: 'bot',
      });
      for (const item of res?.data?.items ?? []) {
        const chatId = item?.chat_id;
        if (!chatId) continue;
        put({
          chatId,
          title: item?.name || chatId,
          chatType: item?.chat_mode === 'p2p' ? 'p2p' : 'group',
          source: 'bot_group',
        });
      }
    } catch {}

    // 3. When user identity is authorized, include user's active P2P/group chats (deduped)
    if (this.#core.userAuth?.isAuthorized?.()) {
      try {
        const res = await this.#core.client.request({
          method: 'GET',
          path: '/open-apis/im/v1/chats',
          params: { sort_type: 'ByActiveTimeDesc', page_size: 50 },
          identity: 'user',
        });
        for (const item of res?.data?.items ?? []) {
          const chatId = item?.chat_id;
          if (!chatId) continue;
          const chatType = item?.chat_mode === 'group' ? 'group' : 'p2p';
          put({
            chatId,
            title: item?.name || chatId,
            chatType,
            source: chatType === 'p2p' ? 'user_p2p' : 'user_group',
          });
        }
      } catch {}
    }

    const list = [...map.values()];
    if (!q) return list.slice(0, 50);
    return list.filter((it) => (
      String(it.title ?? '').toLowerCase().includes(q)
      || String(it.chatId ?? '').toLowerCase().includes(q)
    )).slice(0, 50);
  }

  async #handleCommand(msg, text) {
    const cmd = text.trim().split(/\s+/)[0].toLowerCase();
    if (!['/new', '/stop', '/status'].includes(cmd)) return false;

    if (cmd === '/new') {
      const prev = this.#router.getBinding(msg.chatId);
      if (prev?.sessionId) await this.#harness.cancel(prev.sessionId).catch(() => undefined);
      await this.#router.unbind(msg.chatId);
      await this.#channel.send(msg.chatId, { text: '已开启全新会话，请直接发送你的问题。' }, { replyTo: msg.messageId });
      return true;
    }

    if (cmd === '/stop') {
      const binding = this.#router.getBinding(msg.chatId);
      if (binding?.sessionId) {
        await this.#harness.cancel(binding.sessionId).catch(() => undefined);
        this.#finalizeTurn(binding.sessionId);
        await this.#channel.send(msg.chatId, { text: '已停止当前任务。' }, { replyTo: msg.messageId });
      } else {
        await this.#channel.send(msg.chatId, { text: '当前没有正在运行的任务。' }, { replyTo: msg.messageId });
      }
      return true;
    }

    if (cmd === '/status') {
      const binding = this.#router.getBinding(msg.chatId);
      const st = this.getStatus();
      const info = `连接状态：${st.state}\n机器人：${st.botName || st.appId}\n绑定会话：${binding?.sessionId ?? '未绑定（下条消息自动创建）'}`;
      await this.#channel.send(msg.chatId, { text: info }, { replyTo: msg.messageId });
      return true;
    }
    return false;
  }

  async #prepareInboundParts(msg) {
    const parts = [];
    const textLines = [];
    if (msg.content?.trim()) textLines.push(msg.content.trim());

    for (const res of msg.resources ?? []) {
      if (!res?.fileKey) continue;
      if (res.type === 'image') {
        try {
          const buf = await this.#channel.downloadResource(res.fileKey, 'image');
          if (Buffer.isBuffer(buf) && buf.length <= MAX_INBOUND_IMAGE_BYTES) {
            const mediaType = sniffImageMediaType(buf);
            if (mediaType) {
              const name = `feishu-in-${msg.messageId}-${res.fileKey}`;
              await this.#harness.validateImage?.({ data: buf, mediaType, name });
              parts.push({ type: 'image', mediaType, data: buf.toString('base64'), name });
              continue;
            }
          }
        } catch {}
        textLines.push(`[图片: ${res.fileKey}]`);
      } else if (res.type === 'file') {
        try {
          const buf = await this.#channel.downloadResource(res.fileKey, 'file');
          await mkdir(this.#core.paths.inboxDir, { recursive: true });
          const safeName = (res.fileName || `${res.fileKey}.bin`).replace(/[^\w.\-\u4e00-\u9fa5]/g, '_');
          const savedPath = join(this.#core.paths.inboxDir, `${msg.messageId}-${safeName}`);
          await writeFile(savedPath, buf);
          textLines.push(`[附件已保存: ${savedPath}]`);
        } catch {
          textLines.push(`[文件: ${res.fileName || res.fileKey}]`);
        }
      }
    }

    const joined = textLines.join('\n').trim();
    if (joined) parts.unshift({ type: 'text', text: joined });
    return parts.length ? parts : [{ type: 'text', text: '(空消息)' }];
  }

  async #onMessage(msg) {
    try {
      const app = this.#core.configStore.app;
      const text = (msg.content ?? '').trim();
      if (text.startsWith('/') && await this.#handleCommand(msg, text)) return;

      const existingBinding = this.#router.getBinding(msg.chatId);
      let resolvedTitle = msg.senderName || '';
      if (!existingBinding || isPlaceholderTitle(existingBinding.title)) {
        const fetched = await this.resolveChatTitle({
          chatId: msg.chatId,
          chatType: msg.chatType,
          senderId: msg.senderId,
        }).catch(() => '');
        if (fetched) resolvedTitle = fetched;
      }

      const sessionId = await this.#router.ensureSession({
        chatId: msg.chatId,
        chatType: msg.chatType,
        title: resolvedTitle,
        senderName: msg.senderName || (msg.chatType === 'p2p' ? resolvedTitle : ''),
      });

      this.#router.recordInboundSource(sessionId, {
        chatId: msg.chatId,
        chatType: msg.chatType,
        senderId: msg.senderId,
        senderName: msg.senderName || (msg.chatType === 'p2p' ? resolvedTitle : ''),
        messageId: msg.messageId,
        replyToMessageId: msg.replyToMessageId,
        threadId: msg.threadId,
      });

      const parts = await this.#prepareInboundParts(msg);
      const mode = app?.busyMode === 'steer' ? 'steer' : 'queue';

      await withTurnReaction(
        this.#channel,
        msg.messageId,
        async () => {
          const turn = this.#beginTurn(sessionId, {
            chatId: msg.chatId,
            replyTo: msg.chatType === 'group' ? msg.messageId : undefined,
          });
          await this.#harness.prompt(sessionId, parts, { mode });
          await turn.donePromise;
        },
        {
          enabled: app?.reactionEnabled !== false,
          emoji: app?.reactionEmoji || 'Typing',
        },
      );
    } catch (err) {
      this.#logger.warn?.('[feishu-im] inbound handling failed:', err?.message || err);
    }
  }

  #beginTurn(sessionId, { chatId, replyTo }) {
    // If an older turn was somehow still open, finalize it cleanly.
    if (this.#activeTurns.has(sessionId)) {
      this.#finalizeTurn(sessionId);
    }
    const pump = new StreamPump();
    let resolveDone;
    const donePromise = new Promise((r) => { resolveDone = r; });

    const turn = {
      sessionId,
      chatId,
      replyTo,
      pump,
      started: false,
      streamPromise: null,
      donePromise,
      resolveDone,
    };
    this.#activeTurns.set(sessionId, turn);
    return turn;
  }

  #ensureStreamStarted(turn) {
    if (turn.started || !this.#channel) return;
    turn.started = true;
    turn.streamPromise = this.#channel.stream(
      turn.chatId,
      {
        markdown: async (ctrl) => {
          for await (const chunk of turn.pump) {
            await ctrl.append(sanitizeCardMarkdown(chunk));
          }
        },
      },
      turn.replyTo ? { replyTo: turn.replyTo } : undefined,
    ).catch(async (err) => {
      // Single-tier fallback: plain text delivery if CardKit fails
      this.#logger.warn?.('[feishu-im] CardKit stream failed, falling back to text:', err?.message);
      const fallback = turn.pump.fullText.trim();
      if (!fallback || !this.#channel) return;
      for (let i = 0; i < fallback.length; i += STREAM_CHUNK_FALLBACK_LIMIT) {
        await this.#channel.send(
          turn.chatId,
          { text: fallback.slice(i, i + STREAM_CHUNK_FALLBACK_LIMIT) },
          i === 0 && turn.replyTo ? { replyTo: turn.replyTo } : undefined,
        ).catch(() => undefined);
      }
    });
  }

  /** Called by plugin entry on DSH `agent/assistant-stream`. */
  dispatchAssistantStream(agent, frame) {
    const sessionId = agent?.session?.id;
    const turn = sessionId ? this.#activeTurns.get(sessionId) : null;
    if (!turn || !frame) return;

    // DSH emits `{ type: 'start', attemptId }` followed by `{ type: 'chunk', attemptId, chunk: { type: 'text-delta', text } }`.
    if (frame.type === 'start') {
      turn.attemptId = frame.attemptId ?? null;
      return;
    }

    let delta = '';
    if (frame.type === 'chunk' && frame.chunk?.type === 'text-delta' && typeof frame.chunk.text === 'string') {
      delta = frame.chunk.text;
    } else if (typeof frame.delta === 'string') {
      delta = frame.delta;
    } else if (frame.type === 'text-delta' && typeof frame.text === 'string') {
      delta = frame.text;
    }
    if (!delta) return;
    this.#ensureStreamStarted(turn);
    turn.pump.push(delta);
  }

  /** Called by plugin entry on DSH `session/event`. */
  dispatchSessionEvent(session, event) {
    const sessionId = session?.id;
    if (!sessionId || !this.#activeTurns.has(sessionId) || !event) return;
    const turn = this.#activeTurns.get(sessionId);
    const type = event.type;

    // Capture authoritative final assistant text when model skips streaming frames.
    if (type === 'assistant/message') {
      const content = event.data?.message?.content;
      if (Array.isArray(content)) {
        const text = content
          .map((block) => (block?.type === 'text' && typeof block.text === 'string' ? block.text : ''))
          .filter(Boolean)
          .join('')
          .trim();
        if (text) turn.lastAssistantText = text;
      }
      return;
    }

    if (type === 'turn/end' || type === 'turn/error' || type === 'turn/cancelled') {
      const finalText = turn.lastAssistantText || (typeof event.data?.text === 'string' ? event.data.text.trim() : '');
      if (!turn.started && finalText) {
        this.#ensureStreamStarted(turn);
        turn.pump.push(finalText);
      }
      this.#finalizeTurn(sessionId);
    }
  }

  #finalizeTurn(sessionId) {
    const turn = this.#activeTurns.get(sessionId);
    if (!turn) return;
    this.#activeTurns.delete(sessionId);
    turn.pump.finish();
    Promise.resolve(turn.streamPromise).finally(() => turn.resolveDone());
  }

  /** Handle DSH `approval/request` for bound Feishu sessions. */
  handleApproval(request, next) {
    const sessionId = request?.agent?.session?.id;
    const binding = sessionId ? this.#router.findChatBySession(sessionId) : null;
    if (!binding || !this.#channel) return next();
    return this.#interactions.approve(request, next, { chatId: binding.chatId, chatType: binding.chatType });
  }

  /** Handle DSH `user-questions/request` for bound Feishu sessions. */
  handleQuestion(request, next) {
    const sessionId = request?.agent?.session?.id;
    const binding = sessionId ? this.#router.findChatBySession(sessionId) : null;
    if (!binding || !this.#channel) return next();
    return this.#interactions.ask(request, next, { chatId: binding.chatId, chatType: binding.chatType });
  }
}
