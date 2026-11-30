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
import {
  fetchQuotedMessageSummary,
  sanitizeCardMarkdown,
  sniffImageMediaType,
} from '../core/message-codec.js';
import { isSessionNotFoundError } from './harness.js';
import { withTurnReaction } from './reaction.js';
import { isPlaceholderTitle } from './session-router.js';
import { TurnStreamManager } from './turn-stream.js';

const MAX_INBOUND_IMAGE_BYTES = 10 * 1024 * 1024;
const STREAM_CHUNK_FALLBACK_LIMIT = 3_500;
const POSITIVE_TITLE_CACHE_MS = 10 * 60_000;
const NEGATIVE_TITLE_CACHE_MS = 2 * 60_000;
const MAX_TITLE_CACHE_ENTRIES = 300;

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
  #avatarStore;
  #onGroupActivity;
  #channelFactory;
  #logger;
  #channel = null;
  #state = 'stopped';
  #lastError = null;
  #streams = new TurnStreamManager();
  #submitChains = new Map(); // chatId -> Promise (serializes prompt submission only, not turn completion)
  #resetTimes = new Map(); // chatId -> creation time of its latest /new
  #titleCache = new Map();   // chatId -> { title, expiresAt } (LRU-bounded)

  constructor({
    core,
    harness,
    router,
    interactions,
    avatarStore = null,
    onGroupActivity = null,
    channelFactory = (opts) => lark.createLarkChannel(opts),
    logger = console,
  }) {
    this.#core = core;
    this.#harness = harness;
    this.#router = router;
    this.#interactions = interactions;
    this.#avatarStore = avatarStore;
    this.#onGroupActivity = typeof onGroupActivity === 'function' ? onGroupActivity : null;
    this.#channelFactory = channelFactory;
    this.#logger = logger;
    this.#router.setActiveSourceResolver?.((sid) => this.#streams.headTurn(sid)?.meta?.source ?? null);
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
      activeTurns: this.#streams.activeCount,
      pendingInteractions: this.#interactions?.pendingCount ?? 0,
      lastError: this.#lastError,
    };
  }

  canManage({ chatType, openId, allowTargetOpenId = false }) {
    if (allowTargetOpenId && openId) return true;
    const managers = this.#core.configStore.app?.access?.managers ?? [];
    if (managers.length > 0) return managers.includes(openId);
    return chatType === 'p2p';
  }

  #buildPolicy() {
    // Group allowlist filtering (by sender Open ID or chat ID) and bot-message filtering
    // are enforced in `#onMessage` because SDK's `groupAllowlist` only compares `chatId`.
    return {
      dmMode: 'open',
      requireMention: true,
      respondToMentionAll: false,
    };
  }

  syncPolicy() {
    if (this.#channel && typeof this.#channel.updatePolicy === 'function') {
      this.#channel.updatePolicy(this.#buildPolicy());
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
      includeRawEvent: true,
      safety: {
        dedup: { ttl: 5 * 60_000, maxEntries: 5_000 },
        // Disable SDK chatQueue so `/stop` and `busyMode: 'steer'` enter immediately while a turn is streaming.
        chatQueue: { enabled: false },
        batch: { text: { delayMs: 400, maxMessages: 6 } },
      },
      policy: this.#buildPolicy(),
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

    // Wire Card 2.0 approval & form question button clicks through LarkChannel's native
    // `cardAction` event (LarkChannel already registers `card.action.trigger` on `dispatcher`,
    // so registering it again throws "this card.action.trigger handle is registered").
    if (typeof channel.on === 'function') {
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
    this.#streams.dispose();
    this.#submitChains.clear();
    this.#resetTimes.clear();
    if (this.#channel) {
      await this.#channel.disconnect().catch(() => undefined);
      this.#channel = null;
    }
    this.#state = 'stopped';
  }

  async reconnect() {
    return this.start();
  }

  async sendCard(target, card) {
    if (!this.#channel) throw new Error('Bot channel is not connected');
    if (target && typeof target === 'object' && target.openId) {
      const res = await this.#core.client.request({
        method: 'POST',
        path: '/open-apis/im/v1/messages',
        params: { receive_id_type: 'open_id' },
        data: {
          receive_id: target.openId,
          msg_type: 'interactive',
          content: JSON.stringify(card),
        },
        identity: 'bot',
      });
      return {
        messageId: res?.data?.message_id ?? '',
        chatId: res?.data?.chat_id ?? '',
      };
    }
    const res = await this.#channel.send(target, { card });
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
        if (this.#core.contactCache?.resolve) {
          title = clean(await this.#core.contactCache.resolve(senderId, { identity: 'bot' }));
        } else {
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
      if (!title && this.#core.userAuth?.status?.()?.authorized) {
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

    if (this.#titleCache.has(chatId)) this.#titleCache.delete(chatId);
    this.#titleCache.set(chatId, {
      title,
      expiresAt: Date.now() + (title ? POSITIVE_TITLE_CACHE_MS : NEGATIVE_TITLE_CACHE_MS),
    });
    while (this.#titleCache.size > MAX_TITLE_CACHE_ENTRIES) {
      const oldest = this.#titleCache.keys().next().value;
      if (oldest === undefined) break;
      this.#titleCache.delete(oldest);
    }
    return title;
  }

  /**
   * Discover selectable Feishu chats reachable by the Bot (existing Bot bindings + Bot-joined groups).
   * Intentionally excludes human-to-human P2P chats that the Bot cannot send/receive in.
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
      this.#resetTimes.set(msg.chatId, msg.createTime || Date.now());
      const prev = this.#router.getBinding(msg.chatId);
      if (prev?.sessionId) {
        await this.#harness.cancel(prev.sessionId).catch(() => undefined);
        this.#streams.cancelSession(prev.sessionId);
      }
      await this.#router.unbind(msg.chatId);
      await this.#channel.send(msg.chatId, { text: '已开启全新会话，请直接发送你的问题。' }, { replyTo: msg.messageId });
      return true;
    }

    if (cmd === '/stop') {
      const binding = this.#router.getBinding(msg.chatId);
      if (binding?.sessionId) {
        await this.#harness.cancel(binding.sessionId).catch(() => undefined);
        this.#streams.cancelSession(binding.sessionId);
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
        textLines.push(`[图片 image_key=${res.fileKey}]`);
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

  async #resolveSenderName(senderId, senderType, { botOpenId = '', botName = '', knownSenderId = '', knownSenderName = '' } = {}) {
    if (!senderId) return '';
    if (senderType === 'app' || (botOpenId && senderId === botOpenId)) return botName || '机器人';
    if (knownSenderId && senderId === knownSenderId && knownSenderName) {
      this.#core.contactCache?.prime?.(senderId, knownSenderName);
      return knownSenderName;
    }
    if (this.#core.contactCache?.resolve) {
      return this.#core.contactCache.resolve(senderId, { identity: 'bot' });
    }
    try {
      const res = await this.#core.client.request({
        method: 'GET',
        path: `/open-apis/contact/v3/users/${encodeURIComponent(senderId)}`,
        params: { user_id_type: 'open_id' },
        identity: 'bot',
      });
      return String(res?.data?.user?.name ?? res?.data?.user?.en_name ?? '').trim();
    } catch {
      return '';
    }
  }

  #enqueueSubmit(chatId, fn) {
    const prev = this.#submitChains.get(chatId) ?? Promise.resolve();
    const run = prev.then(fn);
    const tail = run.catch(() => undefined).finally(() => {
      if (this.#submitChains.get(chatId) === tail) this.#submitChains.delete(chatId);
    });
    this.#submitChains.set(chatId, tail);
    return run;
  }

  async #onMessage(msg) {
    try {
      const app = this.#core.configStore.app;
      const botOpenId = this.#channel?.botIdentity?.openId ?? app?.botOpenId ?? '';
      if (botOpenId && msg.senderId === botOpenId) return;

      // Wake up Avatar Poller immediately when a Bot-joined monitored group receives activity
      // (covers both incoming colleague messages and manual Owner takeover).
      if (msg.chatType === 'group' && msg.chatId) {
        this.#onGroupActivity?.(msg.chatId);
      }

      // Enforce `respondToBotMessages` policy (default false to prevent bot-to-bot loops)
      const senderType = msg.senderType ?? msg.raw?.sender?.sender_type ?? 'user';
      if ((senderType === 'app' || senderType === 'bot') && app?.respondToBotMessages !== true) {
        return;
      }

      // Enforce group allowlist by sender Open ID (or chat ID if configured)
      if (msg.chatType === 'group' && app?.access?.group === ACCESS_MODES.ALLOWLIST) {
        const allow = app.access.allowOpenIds ?? [];
        if (!allow.includes(msg.senderId) && !allow.includes(msg.chatId)) {
          return;
        }
      }

      // Feishu may deliver older messages after the chat has been reset.
      const resetAt = this.#resetTimes.get(msg.chatId);
      if (msg.createTime > 0 && msg.createTime < resetAt) return;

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

      const replyToId = msg.replyToMessageId || msg.raw?.message?.parent_id || '';
      const senderDisplayName = msg.senderName || (msg.chatType === 'p2p' ? resolvedTitle : '');
      const botName = this.#channel?.botIdentity?.name ?? app?.botName ?? '';
      const [parts, quoted] = await Promise.all([
        this.#prepareInboundParts(msg),
        replyToId
          ? fetchQuotedMessageSummary(this.#core?.client, replyToId, {
            identity: 'bot',
            resolveSenderName: (sid, stype) => this.#resolveSenderName(sid, stype, {
              botOpenId,
              botName,
              knownSenderId: msg.senderId,
              knownSenderName: senderDisplayName,
            }),
          })
          : Promise.resolve(null),
      ]);

      const sourceMeta = {
        chatId: msg.chatId,
        chatType: msg.chatType,
        senderId: msg.senderId,
        senderName: senderDisplayName,
        messageId: msg.messageId,
        replyToMessageId: replyToId,
        threadId: msg.threadId,
        quoted,
      };
      this.#router.recordInboundSource(sessionId, sourceMeta);

      const isStaleAfterReset = () => {
        const latestReset = this.#resetTimes.get(msg.chatId);
        if (latestReset && msg.createTime > 0 && msg.createTime < latestReset) return true;
        return this.#router.getBinding(msg.chatId)?.sessionId !== sessionId;
      };
      if (isStaleAfterReset()) return;

      const busyMode = this.#router.getBinding(msg.chatId)?.busyMode ?? this.#core.configStore.app?.busyMode;
      const mode = busyMode === 'steer' ? 'steer' : 'queue';

      // When steering an already-active turn, update its active source context and inject immediately.
      if (mode === 'steer' && this.#streams.hasActiveTurn(sessionId)) {
        const activeTurn = this.#streams.headTurn(sessionId);
        if (activeTurn?.meta) activeTurn.meta.source = sourceMeta;
        await this.#harness.prompt(sessionId, parts, { mode: 'steer' });
        return;
      }

      await withTurnReaction(
        this.#channel,
        msg.messageId,
        async () => {
          const turn = await this.#enqueueSubmit(msg.chatId, async () => {
            if (isStaleAfterReset()) return null;
            if (mode === 'steer' && this.#streams.hasActiveTurn(sessionId)) {
              const activeTurn = this.#streams.headTurn(sessionId);
              if (activeTurn?.meta) activeTurn.meta.source = sourceMeta;
              await this.#harness.prompt(sessionId, parts, { mode: 'steer' });
              return null;
            }
            const submitToSession = async (targetSessionId) => {
              const sink = this.#createCardKitSink({
                sessionId: targetSessionId,
                chatId: msg.chatId,
                replyTo: msg.chatType === 'group' ? msg.messageId : undefined,
              });
              const t = this.#streams.enqueue(targetSessionId, { sink, meta: { chatId: msg.chatId, source: sourceMeta } });
              try {
                await this.#harness.prompt(targetSessionId, parts, { mode });
                return t;
              } catch (err) {
                this.#streams.remove(targetSessionId, t);
                throw err;
              }
            };

            try {
              return await submitToSession(sessionId);
            } catch (err) {
              if (!isSessionNotFoundError(err)) throw err;
              // Auto-recover when the bound DSH Session was deleted (not archived) by the user.
              this.#logger.warn?.(`[feishu-im] bot session missing (${sessionId}), recreating for ${msg.chatId}`);
              const freshSessionId = await this.#router.ensureSession({
                chatId: msg.chatId,
                chatType: msg.chatType,
                title: resolvedTitle,
                senderName: senderDisplayName,
                forceNew: true,
              });
              this.#router.recordInboundSource(freshSessionId, sourceMeta);
              return await submitToSession(freshSessionId);
            }
          });
          if (turn) await turn.donePromise;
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

  #createCardKitSink({ sessionId, chatId, replyTo }) {
    const pump = new StreamPump();
    let started = false;
    let streamPromise = null;

    const cleanupQuoteIfIdle = () => {
      if (sessionId && !this.#streams.hasActiveTurn(sessionId)) {
        this.#router.clearQuotedSource?.(sessionId);
      }
    };

    const ensureStarted = () => {
      if (started || !this.#channel) return;
      started = true;
      streamPromise = this.#channel.stream(
        chatId,
        {
          markdown: async (ctrl) => {
            for await (const chunk of pump) {
              await ctrl.append(sanitizeCardMarkdown(chunk));
            }
          },
        },
        replyTo ? { replyTo } : undefined,
      ).catch(async (err) => {
        // Single-tier fallback: plain text delivery if CardKit fails
        this.#logger.warn?.('[feishu-im] CardKit stream failed, falling back to text:', err?.message);
        const fallback = pump.fullText.trim();
        if (!fallback || !this.#channel) return;
        for (let i = 0; i < fallback.length; i += STREAM_CHUNK_FALLBACK_LIMIT) {
          await this.#channel.send(
            chatId,
            { text: fallback.slice(i, i + STREAM_CHUNK_FALLBACK_LIMIT) },
            i === 0 && replyTo ? { replyTo } : undefined,
          ).catch(() => undefined);
        }
      });
    };

    return {
      onDelta: (delta) => {
        ensureStarted();
        pump.push(delta);
      },
      onEnd: (finalText) => {
        cleanupQuoteIfIdle();
        if (!started && finalText) {
          ensureStarted();
          pump.push(finalText);
        }
        pump.finish();
        return streamPromise;
      },
      onCancel: () => {
        cleanupQuoteIfIdle();
        pump.finish();
        return streamPromise;
      },
    };
  }

  /** Called by plugin entry on DSH `agent/assistant-stream`. */
  dispatchAssistantStream(agent, frame) {
    this.#streams.dispatchAssistantStream(agent, frame);
  }

  /** Called by plugin entry on DSH `session/event`. */
  dispatchSessionEvent(session, event) {
    this.#streams.dispatchSessionEvent(session, event);
  }

  #resolveInteractionTarget(sessionId, { approval = false } = {}) {
    if (!sessionId || !this.#channel) return null;
    const binding = this.#router.findChatBySession(sessionId);
    if (binding) {
      const managers = this.#core.configStore.app?.access?.managers ?? [];
      if (approval && managers.length > 0) {
        const lastSenderId = this.#router.getInboundSource(sessionId)?.senderId ?? '';
        // If this P2P chat is already with an authorized manager, send the card right in place
        // instead of hijacking Manager B's DM and forwarding it to managers[0].
        if (binding.chatType === 'p2p' && lastSenderId && managers.includes(lastSenderId)) {
          return { chatId: binding.chatId, chatType: 'p2p' };
        }
        const kind = binding.chatType === 'group' ? '群聊' : '私聊';
        const title = binding.title || binding.chatId;
        return { openId: managers[0], chatType: 'p2p', sourceLabel: `飞书 Bot ${kind} · ${title}` };
      }
      return { chatId: binding.chatId, chatType: binding.chatType };
    }
    const avatarEntry = this.#avatarStore?.findChatBySession?.(sessionId);
    if (avatarEntry) {
      const ownerOpenId = this.#avatarStore.state?.ownerOpenId
        || this.#core.userAuth?.status?.()?.user?.openId
        || '';
      if (ownerOpenId) {
        const label = avatarEntry.title
          ? `飞书分身 · ${avatarEntry.title}`
          : `飞书分身 · ${avatarEntry.chatId.slice(-6)}`;
        return { openId: ownerOpenId, chatType: 'p2p', sourceLabel: label, allowTargetOpenId: true };
      }
    }
    return null;
  }

  /** Handle DSH `approval/request` for bound Bot & Avatar Feishu sessions. */
  handleApproval(request, next) {
    const sessionId = request?.agent?.session?.id;
    const target = this.#resolveInteractionTarget(sessionId, { approval: true });
    if (!target) return next();
    return this.#interactions.approve(request, next, target);
  }

  /** Handle DSH `user-questions/request` for bound Bot & Avatar Feishu sessions. */
  handleQuestion(request, next) {
    const sessionId = request?.agent?.session?.id;
    const target = this.#resolveInteractionTarget(sessionId);
    if (!target) return next();
    return this.#interactions.ask(request, next, target);
  }
}
