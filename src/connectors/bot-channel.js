/**
 * Layer 3B · Single-Admin P2P DSH Remote Bridge connector built on SDK native `createLarkChannel()`.
 *
 * Responsibilities:
 * - Strict single-admin P2P allowlist (fail-closed when no admin is resolved or bridge is disabled).
 * - Direct Chinese slash commands (`/总控`, `/会话`, `/切换`, `/新建`, `/停止`, `/状态`, `/设置`,
 *   `/模型`, `/分身`, supporting both half-width `/` and full-width `／`) and Card 2.0 `{ kind: 'bridge_action', op, ... }`
 *   callbacks with zero LLM token overhead.
 * - CardKit 2.0 streaming (30K auto-overflow) + plain-text fallback for direct admin DM turns
 *   (`requestId = feishu-bridge-<uuid>`).
 * - Output routing by turn origin: Feishu-initiated turns (`feishu-bridge-*`, Feishu-triggered
 *   `feishu-bridge-ctrl-*` delegations, and focused Avatar auto turns `feishu-avatar-*`) output
 *   to both Feishu and DSH Web; Web-initiated turns stay strictly on Web (no Feishu mirror or
 *   approval/question push), using `TurnStreamManager` `requestId`-keyed admission to avoid echoes
 *   and mid-turn focus-switch races.
 * - Clean `AdminNotifier` adapter decoupling Avatar approvals/questions/dismissals from Bot WS.
 */
import * as lark from '@larksuiteoapi/node-sdk';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BRANDS } from '../core/store.js';
import { finalizeStructuredCard, prepareStructuredCard } from '../core/card-builder.js';
import { applyCardSkin, resolveEffectiveCardSkinId } from '../core/card-skins.js';
import {
  fetchQuotedMessageSummary,
  sanitizeCardMarkdown,
  sniffImageMediaType,
} from '../core/message-codec.js';
import { CONTROL_SESSION_TITLE } from './control-preset.js';
import { isSessionNotFoundError } from './harness.js';
import {
  NEW_SESSION_DEFAULT_SENTINEL,
  buildAvatarAddGroupCard,
  buildAvatarHandoverCard,
  buildAvatarStatusCard,
  buildClosedCard,
  buildNewSessionCard,
  buildSessionSwitcherCard,
  createQuestionAbortedError,
} from './interactions.js';
import { withTurnReaction } from './reaction.js';
import { extractRawSessionTitle, filterVisibleSessions } from './session-router.js';
import { TurnStreamManager } from './turn-stream.js';
import { normalizeModelCatalog } from './worker-session.js';

const MAX_INBOUND_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_INBOUND_FILE_BYTES = 30 * 1024 * 1024;
const ADMIN_NAME_NEG_CACHE_TTL_MS = 5 * 60_000;
const STREAM_IMAGE_HOLDBACK_RE = /!(?:\[[^\]]*(?:\](?:\([^)]*)?)?)?$/;
const MAX_STREAM_IMAGE_HOLDBACK_CHARS = 2_048;
const STREAM_CHUNK_FALLBACK_LIMIT = 3_500;
const MAX_MIRROR_PREVIEW_CHARS = 300;
const MAX_ORIGIN_CACHE_ENTRIES = 500;

export const BRIDGE_RPC_PREFIX = 'feishu-bridge-';
export const BRIDGE_CTRL_RPC_PREFIX = 'feishu-bridge-ctrl-';
const AVATAR_RPC_PREFIX = 'feishu-avatar-';
const KNOWN_BRIDGE_CARD_OPS = new Set([
  'focus',
  'home',
  'new_session',
  'new_session_set',
  'new_session_reset',
  'new_session_create',
  'list_sessions',
  'stop',
  'bridge_busy_toggle',
  'bridge_reaction_toggle',
  'session_set_model',
  'session_set_effort',
  'session_set_permission',
  'session_toggle_plan',
  'avatar_status',
  'avatar_page',
  'avatar_toggle',
  'avatar_direct_toggle',
  'avatar_poll',
  'avatar_resume',
  'avatar_pause',
  'avatar_resume_all',
  'avatar_add_group_open',
  'avatar_add_group_search',
  'avatar_add_group_mode',
  'avatar_add_group_keywords',
  'avatar_add_group_page',
  'avatar_add_group_confirm',
  'avatar_remove_group',
  'av_card_focus',
  'av_card_suspend',
  'av_handover_reply',
  'close_card',
]);

/**
 * Delay PATCH/delete calls until slightly after `@larksuiteoapi/node-sdk` finishes sending the
 * synchronous WebSocket `{ code: 200 }` callback ACK for `card.action.trigger`.
 * Calling `im.v1.message.patch` *before* the callback ACK lands causes Feishu to briefly flash
 * the updated card and then revert it back to the pre-click state.
 */
const CARD_PATCH_AFTER_ACK_MS = 200;

function delayMs(ms) {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

function parseCardActionValue(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {}
  }
  return null;
}

function readBoolVal(v) {
  if (v === true || v === 'true') return true;
  if (v === false || v === 'false') return false;
  return null;
}

function formatFeishuErr(err) {
  const data = err?.response?.data;
  if (data && typeof data === 'object') {
    try { return JSON.stringify(data); } catch {}
  }
  return err?.message || String(err);
}

const CONTROL_CARD_CLOSED_TITLES = {
  sessions: '会话管理',
  avatar: '分身管理',
  avatar_add_group: '添加关注群',
  new_session: '新建会话',
};

const MAX_NEW_SESSION_DRAFTS = 30;
const MAX_AVATAR_GROUP_DRAFTS = 15;
const MAX_HANDOVER_DRAFTS = 100;
const CATALOG_CACHE_TTL_MS = 30_000;
const SESSION_PAGE_CACHE_TTL_MS = 15_000;

function putBounded(map, key, value, maxSize) {
  if (!key) return;
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function emptyNewSessionDraft(title = '') {
  return {
    title: cleanStr(title),
    workspace: null,
    model: null,
    reasoningEffort: null,
    permissionPreset: null,
    agentPreset: null,
  };
}

function normalizeGroupMode(mode) {
  return (mode === 'keyword' || mode === 'all') ? mode : 'mention';
}

function readActionOption(evt, fallback = '') {
  return cleanStr(evt?.action?.option ?? evt?.raw?.action?.option ?? fallback);
}

function readFormValue(evt) {
  return evt?.raw?.action?.form_value ?? evt?.action?.formValue ?? evt?.action?.form_value ?? {};
}

function resolveDraftId(val, messageId, prefix) {
  return cleanStr(val?.draftId) || (messageId ? `${prefix}_${messageId.slice(-10)}` : 'default');
}

function isEffortAllowedForModel(modelEntry, effort) {
  if (!effort) return false;
  if (modelEntry?.reasoning === false || modelEntry?.reasoning?.supported === false) return false;
  const raw = modelEntry?.reasoning?.efforts;
  if (!Array.isArray(raw) || raw.length === 0) return true;
  return raw.some((e) => (typeof e === 'string' ? e : (e?.id ?? e?.value ?? '')) === effort);
}

function splitModelKey(key) {
  const s = cleanStr(key);
  if (!s) return null;
  const idx = s.indexOf('::');
  if (idx <= 0) return null;
  const provider = s.slice(0, idx).trim();
  const model = s.slice(idx + 2).trim();
  return provider && model ? { provider, model } : null;
}

function pickSelectedModel(projections) {
  const sel = projections?.modelSelection;
  const picked = sel?.next?.provider && sel?.next?.model
    ? sel.next
    : (sel?.lastUsed?.provider && sel?.lastUsed?.model ? sel.lastUsed : null);
  if (!picked) return null;
  return {
    provider: picked.provider,
    model: picked.model,
    ...(cleanStr(picked.reasoningEffort) ? { reasoningEffort: cleanStr(picked.reasoningEffort) } : {}),
  };
}

function cleanStr(v) {
  return typeof v === 'string' && v.trim() ? v.trim() : '';
}

function escNoticeMd(v) {
  return String(v ?? '').replace(/[\r\n]+/g, ' ').replace(/</g, '＜').replace(/>/g, '＞').trim();
}

function readPageNum(v) {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function readAvatarView(val) {
  return {
    filter: typeof val?.filter === 'string' && val.filter ? val.filter : 'all',
    page: readPageNum(val?.page),
  };
}

function readSessionView(val) {
  return {
    query: cleanStr(val?.query),
    includeArchived: val?.includeArchived === true,
    page: readPageNum(val?.page),
  };
}

function extractSentMessageId(res) {
  if (typeof res === 'string') return cleanStr(res);
  return cleanStr(res?.messageId ?? res?.data?.message_id);
}

function summarizePromptContent(content) {
  if (typeof content === 'string') {
    const s = content.replace(/\s+/g, ' ').trim();
    return s.length > MAX_MIRROR_PREVIEW_CHARS ? `${s.slice(0, MAX_MIRROR_PREVIEW_CHARS)}…` : s;
  }
  if (!Array.isArray(content)) return '';
  const texts = [];
  let imageCount = 0;
  for (const part of content) {
    if (!part || typeof part !== 'object') continue;
    if ((part.type === 'text' || part.type === 'input_text') && typeof part.text === 'string' && part.text.trim()) {
      texts.push(part.text.trim());
    } else if (part.type === 'image') {
      imageCount += 1;
    }
  }
  const combined = texts.join(' ').replace(/\s+/g, ' ').trim();
  const clipped = combined.length > MAX_MIRROR_PREVIEW_CHARS
    ? `${combined.slice(0, MAX_MIRROR_PREVIEW_CHARS)}…`
    : combined;
  const imgTag = imageCount > 0 ? `[图片 ×${imageCount}]` : '';
  return [clipped, imgTag].filter(Boolean).join(' ');
}

function formatInlineQuotedPrefix(quoted) {
  const raw = cleanStr(quoted?.text);
  if (!raw) return '';
  const sender = cleanStr(quoted.senderName);
  const senderPart = sender ? ` ${sender}` : '';
  const lines = raw.split(/\r?\n/);
  if (lines.length === 1) return `> [引用消息${senderPart}] ${lines[0]}`;
  return [`> [引用消息${senderPart}]`, ...lines.map((line) => `> ${line}`)].join('\n');
}

function prependQuotedMessage(parts, quoted) {
  const quotePrefix = formatInlineQuotedPrefix(quoted);
  if (!quotePrefix) return parts;
  const next = [...parts];
  const first = next[0];
  if (first && first.type === 'text' && typeof first.text === 'string') {
    next[0] = { ...first, text: `${quotePrefix}\n\n${first.text}` };
  } else {
    next.unshift({ type: 'text', text: quotePrefix });
  }
  return next;
}

/**
 * Simple async queue turning push-based DSH stream chunks into a pullable producer
 * for `channel.stream(target, { markdown: async (ctrl) => ... })`.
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
  #avatar;
  #avatarStore;
  #avatarDispatcher;
  #listAgentPresets;
  #cardPatchDelayMs;
  #channelFactory;
  #logger;
  #channel = null;
  #state = 'stopped';
  #lastError = null;
  #streams = new TurnStreamManager();
  #submitChains = new Map();       // sessionId -> Promise (serializes prompt submission only)
  #cardActionChains = new Map();   // messageId -> Promise (serializes deferred card PATCHes)
  #lastOriginBySession = new Map(); // sessionId -> 'bridge' | 'control' | 'avatar' | 'web'
  #controlPromptWebByRpcId = new Map(); // feishu-bridge-ctrl-* rpcId -> whether queued from Web control turn
  #activeMenuCard = null;           // { messageId, kind } — single active menu card across all commands
  #newSessionDrafts = new Map();   // draftId -> draft config object
  #avatarGroupDrafts = new Map();  // draftId -> { query, mode, keywords, groups, page, returnFilter, returnPage }
  #handoverDrafts = new Map();     // handoverId -> { id, chatId, sessionId, chatTitle, title, content, fields, suggestedReply }
  #adminNames = new Map();         // openId -> display name
  #adminNameNegCache = new Map();  // `${openId}:${authFlag}` -> negative cache expiry epoch ms
  #catalogCache = null;            // { at, modelCatalog, permCatalog }
  #sessionPageCache = null;        // { key, at, sessions, wsBaseline }
  #listeners = new Set();
  #routerUnsub = null;
  #harnessPromptUnsub = null;

  constructor({
    core,
    harness,
    router,
    interactions,
    avatar = null,
    avatarStore = null,
    avatarDispatcher = null,
    listAgentPresets = () => [],
    cardPatchDelayMs = CARD_PATCH_AFTER_ACK_MS,
    channelFactory = (opts) => lark.createLarkChannel(opts),
    logger = console,
  }) {
    this.#core = core;
    this.#harness = harness;
    this.#router = router;
    this.#interactions = interactions;
    this.#avatar = avatar;
    this.#avatarStore = avatarStore ?? avatar?.store ?? null;
    this.#avatarDispatcher = avatarDispatcher ?? avatar?.dispatcher ?? null;
    this.#listAgentPresets = typeof listAgentPresets === 'function' ? listAgentPresets : () => [];
    this.#cardPatchDelayMs = Math.max(0, Number(cardPatchDelayMs) || 0);
    this.#channelFactory = channelFactory;
    this.#logger = logger;

    if (typeof this.#router.onStateChange === 'function') {
      this.#routerUnsub = this.#router.onStateChange((evt) => {
        this.#sessionPageCache = null;
        this.#emit(evt);
      });
    }
    if (typeof this.#harness?.onPrompt === 'function') {
      this.#harnessPromptUnsub = this.#harness.onPrompt(({ requestId }) => {
        if (typeof requestId === 'string' && requestId.startsWith(BRIDGE_CTRL_RPC_PREFIX)) {
          putBounded(
            this.#controlPromptWebByRpcId,
            requestId,
            this.#isCurrentControlOriginWeb(),
            MAX_ORIGIN_CACHE_ENTRIES,
          );
        }
      });
    }
  }

  get channel() { return this.#channel; }

  onStateChange(listener) {
    if (typeof listener !== 'function') return () => {};
    this.#listeners.add(listener);
    return () => { this.#listeners.delete(listener); };
  }

  #emit(event) {
    if (this.#listeners.size === 0) return;
    const payload = { at: Date.now(), ...event };
    for (const listener of [...this.#listeners]) {
      try {
        listener(payload);
      } catch {}
    }
  }

  #bridgeConfig() {
    return this.#core?.configStore?.bridge ?? {};
  }

  #resolveAdmin() {
    if (typeof this.#core?.resolveAdmin === 'function') {
      return this.#core.resolveAdmin();
    }
    if (typeof this.#core?.configStore?.resolveAdmin === 'function') {
      return this.#core.configStore.resolveAdmin(this.#core.userAuth);
    }
    const auth = this.#core?.userAuth?.status?.();
    if (auth?.authorized === true && cleanStr(auth.user?.openId)) {
      return { openId: cleanStr(auth.user.openId), source: 'user_auth' };
    }
    const manual = cleanStr(this.#core?.configStore?.app?.adminOpenId);
    if (manual) return { openId: manual, source: 'manual' };
    return { openId: '', source: 'none' };
  }

  #resolveAdminOpenId() {
    return this.#resolveAdmin().openId;
  }

  #resolveAdminDeliveryTarget() {
    return cleanStr(this.#router?.adminChatId) || this.#resolveAdminOpenId();
  }

  #resolveAdminCardTarget() {
    const chatId = cleanStr(this.#router?.adminChatId);
    if (chatId) return chatId;
    const openId = this.#resolveAdminOpenId();
    return openId ? { openId } : null;
  }

  getStatus() {
    const app = this.#core.configStore.app;
    const bridge = this.#bridgeConfig();
    const admin = this.#resolveAdmin();
    const ws = this.#channel?.getConnectionStatus?.() ?? null;
    return {
      state: this.#state,
      enabled: bridge.enabled !== false,
      configured: Boolean(app),
      appId: app?.appId ?? null,
      brand: app?.brand ?? null,
      botName: this.#channel?.botIdentity?.name ?? app?.botName ?? null,
      botOpenId: this.#channel?.botIdentity?.openId ?? app?.botOpenId ?? null,
      adminOpenId: admin.openId || null,
      adminSource: admin.source,
      adminChatId: this.#router?.adminChatId ?? null,
      controlSessionId: this.#router?.controlSessionId ?? null,
      activeSessionId: this.#router?.activeSessionId ?? null,
      activeSessionTitle: this.#router?.activeSessionTitle ?? null,
      ws,
      activeTurns: this.#streams.activeCount,
      pendingInteractions: this.#interactions?.pendingCount ?? 0,
      lastError: this.#lastError,
    };
  }

  /** Strict single-admin permission gate (fail-closed when admin Open ID is absent). */
  canManage({ openId } = {}) {
    const adminOpenId = this.#resolveAdminOpenId();
    return Boolean(adminOpenId && openId && openId === adminOpenId);
  }

  #buildPolicy() {
    const adminOpenId = this.#resolveAdminOpenId();
    const enabled = this.#bridgeConfig().enabled !== false;
    if (!adminOpenId || !enabled) {
      return {
        dmMode: 'disabled',
        dmAllowlist: [],
        requireMention: true,
        respondToMentionAll: false,
      };
    }
    return {
      dmMode: 'allowlist',
      dmAllowlist: [adminOpenId],
      requireMention: true,
      respondToMentionAll: false,
    };
  }

  /** Refresh live SDK DM allowlist policy after `adminOpenId`, `bridge.enabled`, or `user.auth` updates. */
  syncPolicy() {
    if (this.#channel && typeof this.#channel.updatePolicy === 'function') {
      this.#channel.updatePolicy(this.#buildPolicy());
    }
    this.#emit({ type: 'config_updated', state: this.#state });
  }

  /** Send an interactive Avatar handover Card 2.0 to the admin Bot DM with loop-closing buttons. */
  async sendHandoverCard({
    chatId = '',
    sessionId = '',
    chatTitle = '',
    title = '',
    content = '',
    fields = [],
    suggestedReply = '',
  } = {}) {
    const target = this.#resolveAdminCardTarget();
    if (!this.#channel || !target) return null;
    const cleanChatId = cleanStr(chatId);
    const stored = cleanChatId ? this.#avatarStore?.state?.chats?.[cleanChatId] : null;
    const draft = {
      id: `ho_${randomUUID().replace(/-/g, '').slice(0, 10)}`,
      chatId: cleanChatId,
      sessionId: cleanStr(sessionId) || stored?.sessionId || '',
      chatTitle: cleanStr(chatTitle) || stored?.title || '',
      title: cleanStr(title),
      content: String(content ?? '').trim(),
      fields: Array.isArray(fields) ? fields.slice(0, 12) : [],
      suggestedReply: String(suggestedReply ?? '').trim(),
    };
    putBounded(this.#handoverDrafts, draft.id, draft, MAX_HANDOVER_DRAFTS);
    const card = buildAvatarHandoverCard({ ...draft, botName: this.#botName() });
    let sent;
    try {
      sent = await this.sendCard(target, card);
    } catch (err) {
      this.#handoverDrafts.delete(draft.id);
      throw err;
    }
    const messageId = extractSentMessageId(sent);
    if (!messageId) {
      this.#handoverDrafts.delete(draft.id);
      return null;
    }
    return {
      messageId,
      handoverId: draft.id,
    };
  }

  /** Expose decoupled `AdminNotifier` interface so Avatar has no direct dependency on `BotConnector`. */
  asAdminNotifier() {
    return {
      isOnline: () => Boolean(this.#channel && this.#state === 'connected'),
      sendCard: async (card) => {
        const target = this.#resolveAdminCardTarget();
        if (!this.#channel || !target) return null;
        return this.sendCard(target, card);
      },
      sendHandoverCard: (spec) => this.sendHandoverCard(spec),
      handleApproval: (request, next) => this.handleApproval(request, next),
      handleQuestion: (request, next) => this.handleQuestion(request, next),
      dismissSession: (sessionId) => this.dismissSessionInteractions(sessionId),
    };
  }

  async start() {
    await this.stop();
    const app = this.#core.configStore.app;
    const appSecret = await this.#core.configStore.resolveSecret();
    if (!app || !appSecret) {
      this.#state = 'unconfigured';
      this.#emit({ type: 'status_changed', state: this.#state });
      return this.getStatus();
    }
    if (this.#bridgeConfig().enabled === false) {
      this.#state = 'stopped';
      this.#emit({ type: 'status_changed', state: this.#state });
      return this.getStatus();
    }

    this.#state = 'connecting';
    this.#lastError = null;
    this.#emit({ type: 'status_changed', state: this.#state });

    const channel = this.#channelFactory({
      appId: app.appId,
      appSecret,
      domain: app.brand === BRANDS.LARK ? lark.Domain.Lark : lark.Domain.Feishu,
      source: 'dsh-feishu-im',
      loggerLevel: lark.LoggerLevel.warn,
      includeRawEvent: true,
      safety: {
        dedup: { ttl: 5 * 60_000, maxEntries: 5_000 },
        // Disable SDK chatQueue so `/停止` and `busyMode: 'steer'` enter immediately while a turn streams.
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
    channel.on('reconnecting', () => {
      this.#state = 'reconnecting';
      this.#emit({ type: 'status_changed', state: this.#state });
    });
    channel.on('reconnected', () => {
      this.#state = 'connected';
      this.#emit({ type: 'status_changed', state: this.#state });
    });
    channel.on('error', (err) => {
      this.#lastError = err?.message || String(err);
      this.#logger.warn?.('[feishu-im] channel error:', this.#lastError);
    });

    try {
      await channel.connect();
    } catch (err) {
      this.#channel = null;
      this.#state = 'error';
      this.#lastError = err?.message || String(err);
      await channel.disconnect?.().catch(() => undefined);
      this.#emit({ type: 'status_changed', state: this.#state });
      throw err;
    }

    if (typeof channel.on === 'function') {
      channel.on('cardAction', (evt) => {
        try {
          const operatorOpenId = evt?.operator?.openId ?? evt?.raw?.operator?.open_id ?? '';
          if (!this.canManage({ openId: operatorOpenId })) return;
          const opName = cleanStr(evt?.operator?.name ?? evt?.raw?.operator?.name);
          if (operatorOpenId && opName) this.#adminNames.set(operatorOpenId, opName);
          const evtChatId = evt?.chatId ?? evt?.raw?.context?.open_chat_id ?? evt?.raw?.open_chat_id ?? '';
          const evtChatType = cleanStr(evt?.chatType ?? evt?.raw?.context?.chat_type ?? evt?.raw?.chat_type).toLowerCase();
          const canRecordAdminChat = Boolean(evtChatId && (!evtChatType || evtChatType === 'p2p'));
          const rawAction = evt?.raw?.action ?? evt?.action ?? {};
          const val = parseCardActionValue(evt?.action?.value) ?? parseCardActionValue(rawAction?.value);
          const targetMessageId = cleanStr(evt?.messageId ?? evt?.raw?.context?.open_message_id);
          const ackTargetAt = Date.now() + this.#cardPatchDelayMs;

          if (val?.kind === 'bridge_action') {
            if (!KNOWN_BRIDGE_CARD_OPS.has(val.op)) return;
            // Return immediately so SDK WSClient sends the `{ code: 200 }` callback ACK first;
            // running `im.v1.message.patch` after ACK prevents flash-and-revert and 3s timeouts.
            this.#enqueueCardAction(targetMessageId || evtChatId || 'global', async () => {
              if (canRecordAdminChat) {
                await this.#router.setAdminChatId?.(evtChatId).catch(() => undefined);
              }
              await this.#handleBridgeCardAction(evt, val, { ackTargetAt });
            });
            return;
          }

          const resp = this.#interactions.handleCardTrigger(evt?.raw ?? evt);
          if (resp?.shouldClose) {
            this.#enqueueCardAction(targetMessageId || evtChatId || 'global', async () => {
              if (canRecordAdminChat && !resp.stale) {
                await this.#router.setAdminChatId?.(evtChatId).catch(() => undefined);
              }
              if (targetMessageId) {
                await delayMs(ackTargetAt - Date.now());
                await this.#closeCardMessage(targetMessageId, resp.closeLabel || '交互卡片 · 已关闭');
              }
            });
          } else if (resp?.card?.data) {
            this.#enqueueCardAction(targetMessageId || evtChatId || 'global', async () => {
              if (canRecordAdminChat) {
                await this.#router.setAdminChatId?.(evtChatId).catch(() => undefined);
              }
              if (targetMessageId) {
                await delayMs(ackTargetAt - Date.now());
                await channel.updateCard(targetMessageId, resp.card.data).catch((err) => {
                  this.#logger.warn?.('[feishu-im] interaction updateCard failed:', formatFeishuErr(err));
                });
              }
            });
          }
        } catch (err) {
          this.#logger.warn?.('[feishu-im] cardAction handling failed:', formatFeishuErr(err));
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

    this.#emit({ type: 'status_changed', state: this.#state });
    return this.getStatus();
  }

  async stop() {
    this.#streams.dispose();
    this.#submitChains.clear();
    this.#cardActionChains.clear();
    this.#activeMenuCard = null;
    this.#newSessionDrafts.clear();
    this.#avatarGroupDrafts.clear();
    this.#handoverDrafts.clear();
    this.#adminNameNegCache.clear();
    this.#catalogCache = null;
    this.#sessionPageCache = null;
    if (this.#channel) {
      await this.#channel.disconnect().catch(() => undefined);
      this.#channel = null;
    }
    const prev = this.#state;
    this.#state = 'stopped';
    if (prev !== 'stopped') {
      this.#emit({ type: 'status_changed', state: this.#state });
    }
  }

  async reconnect() {
    return this.start();
  }

  async dispose() {
    this.#routerUnsub?.();
    this.#routerUnsub = null;
    this.#harnessPromptUnsub?.();
    this.#harnessPromptUnsub = null;
    this.#listeners.clear();
    this.#lastOriginBySession.clear();
    this.#controlPromptWebByRpcId.clear();
    await this.stop();
  }

  async sendCard(target, card) {
    if (!this.#channel) throw new Error('Bot channel is not connected');
    const openId = (target && typeof target === 'object' && target.openId)
      ? target.openId
      : (typeof target === 'string' && target.startsWith('ou_') ? target : '');
    if (openId) {
      const res = await this.#core.client.request({
        method: 'POST',
        path: '/open-apis/im/v1/messages',
        params: { receive_id_type: 'open_id' },
        data: {
          receive_id: openId,
          msg_type: 'interactive',
          content: JSON.stringify(card),
        },
        identity: 'bot',
      });
      const chatId = res?.data?.chat_id ?? '';
      if (chatId) {
        void this.#router?.setAdminChatId?.(chatId).catch(() => undefined);
      }
      return {
        messageId: res?.data?.message_id ?? '',
        chatId,
      };
    }
    const res = await this.#channel.send(target, { card });
    return res?.messageId ?? '';
  }

  async updateCard(messageId, card) {
    if (!this.#channel || !messageId) return;
    await this.#channel.updateCard(messageId, card);
  }

  async #listEnrichedSessions({ query = '', includeArchived = false, includeBlank = false, wsBaseline = undefined } = {}) {
    const baselinePromise = wsBaseline !== undefined
      ? Promise.resolve(wsBaseline)
      : (this.#harness.workspaceBaseline?.().catch(() => ({ archivedSessionIds: [] })) ?? Promise.resolve({ archivedSessionIds: [] }));
    const [rawSessions, baseline] = await Promise.all([
      this.#harness.listSessions?.().catch(() => []) ?? [],
      baselinePromise,
    ]);
    const archivedSet = new Set(Array.isArray(baseline?.archivedSessionIds) ? baseline.archivedSessionIds : []);
    for (const s of rawSessions ?? []) {
      const sid = cleanStr(s?.sessionId ?? s?.id);
      if (sid && this.#harness.isSessionArchived?.(sid) === true) archivedSet.add(sid);
    }
    const avatarSessionIds = new Set(
      Object.values(this.#avatarStore?.state?.chats ?? {})
        .map((c) => cleanStr(c?.sessionId))
        .filter(Boolean),
    );
    const { items: visible } = filterVisibleSessions(rawSessions, {
      archivedIds: archivedSet,
      includeArchived,
      includeBlank,
      controlSessionId: this.#router.controlSessionId,
      activeSessionId: this.#router.activeSessionId,
      avatarSessionIds,
    });
    const q = query.trim().toLowerCase();
    const defaultCtrlTitle = cleanStr(this.#bridgeConfig().controlTitle) || CONTROL_SESSION_TITLE;
    const list = [];
    for (const s of visible) {
      const sessionId = cleanStr(s?.sessionId ?? s?.id);
      const archived = archivedSet.has(sessionId);
      const isControl = this.#router.isControlSession(sessionId);
      const avatarEntry = this.#avatarStore?.findChatBySession?.(sessionId) ?? null;
      const rawTitle = extractRawSessionTitle(s);
      const title = isControl ? (rawTitle || defaultCtrlTitle) : (rawTitle || sessionId);
      const item = {
        sessionId,
        title,
        cwd: cleanStr(s?.cwd) || null,
        updatedAt: s?.updatedAt ?? null,
        running: s?.running === true || this.#streams.hasRunningTurn(sessionId),
        archived,
        isControl,
        isAvatar: Boolean(avatarEntry),
        avatarChatId: avatarEntry?.chatId ?? null,
        avatarSuspended: Boolean(avatarEntry?.suspendedAt),
      };
      if (q && !item.title.toLowerCase().includes(q) && !item.sessionId.toLowerCase().includes(q) && !(item.cwd ?? '').toLowerCase().includes(q)) {
        continue;
      }
      list.push(item);
    }
    list.sort((a, b) => (
      (a.sessionId === this.#router.activeSessionId ? -1 : (b.sessionId === this.#router.activeSessionId ? 1 : 0))
      || (a.isControl ? -1 : (b.isControl ? 1 : 0))
      || (Number(new Date(b.updatedAt || 0)) || 0) - (Number(new Date(a.updatedAt || 0)) || 0)
      || a.sessionId.localeCompare(b.sessionId)
    ));
    return this.#router.rememberSessionList(list);
  }

  async #buildLiveSessionListCard({ query = '', includeArchived = false, page = 0, notice = '', useCache = false, useCatalogCache = useCache } = {}) {
    const adminOpenId = this.#resolveAdminOpenId();
    const activeId = this.#router.activeSessionId || '';
    const cacheKey = `${query}\0${includeArchived ? '1' : '0'}`;
    const now = Date.now();
    const cachedPage = useCache && this.#sessionPageCache && this.#sessionPageCache.key === cacheKey
      && (now - this.#sessionPageCache.at < SESSION_PAGE_CACHE_TTL_MS)
      ? this.#sessionPageCache
      : null;

    if (!useCache) {
      this.#sessionPageCache = null;
    }
    if (!useCatalogCache) {
      this.#catalogCache = null;
    }

    const loadSessionsAndWs = async () => {
      if (cachedPage) return { sessions: cachedPage.sessions, wsBaseline: cachedPage.wsBaseline };
      const wsPromise = typeof this.#harness.workspaceBaseline === 'function'
        ? this.#harness.workspaceBaseline().catch(() => ({ items: [] }))
        : Promise.resolve({ items: [] });
      const [sessions, wsBaseline] = await Promise.all([
        this.#listEnrichedSessions({ query, includeArchived, wsBaseline: wsPromise }),
        wsPromise,
      ]);
      this.#sessionPageCache = { key: cacheKey, at: Date.now(), sessions, wsBaseline };
      return { sessions, wsBaseline };
    };

    const [{ sessions, wsBaseline }, adminName, activeMeta] = await Promise.all([
      loadSessionsAndWs(),
      this.#resolveAdminName(adminOpenId),
      activeId ? this.#loadSessionCatalogsAndProjections(activeId, { useCatalogCache }) : Promise.resolve(null),
    ]);
    const wsTitleByPath = new Map();
    for (const w of Array.isArray(wsBaseline?.items) ? wsBaseline.items : []) {
      const p = cleanStr(w?.path ?? w?.rootPath);
      const t = cleanStr(w?.title ?? w?.name);
      if (p && t) wsTitleByPath.set(p, t);
    }
    const labelWorkspace = (cwd) => (cwd && wsTitleByPath.get(cwd))
      || (cwd ? String(cwd).split('/').filter(Boolean).slice(-1)[0] || String(cwd) : '');
    const enriched = sessions.map((s) => ({
      ...s,
      workspaceLabel: labelWorkspace(s.cwd),
    }));
    let activeConfig = null;
    if (activeId && activeMeta) {
      const matched = enriched.find((s) => s.sessionId === activeId);
      const cwd = cleanStr(activeMeta.proj?.workingDirectory) || cleanStr(matched?.cwd);
      activeConfig = {
        sessionId: activeId,
        title: cleanStr(activeMeta.proj?.title) || matched?.title || this.#labelForSession(activeId),
        workspaceLabel: labelWorkspace(cwd),
        isControl: this.#router.isControlSession(activeId),
        running: activeMeta.running,
        currentModel: pickSelectedModel(activeMeta.proj),
        defaultModel: activeMeta.defaultModel,
        models: activeMeta.models,
        currentPermission: cleanStr(activeMeta.proj?.permissions?.currentValue),
        permissionPresets: activeMeta.permissionPresets,
        planActive: activeMeta.proj?.plan?.active === true,
      };
    }
    const bridge = this.#bridgeConfig();
    return buildSessionSwitcherCard({
      botName: this.#botName(),
      adminName,
      adminOpenId,
      busyMode: bridge.busyMode === 'steer' ? 'steer' : 'queue',
      reactionEnabled: bridge.reactionEnabled !== false,
      sessions: enriched,
      activeSessionId: this.#router.activeSessionId,
      activeConfig,
      query,
      includeArchived,
      page,
      notice,
    });
  }

  async #buildLiveAvatarAddGroupCard({ draftId, draft, fetchGroups = false, notice = '' } = {}) {
    const id = cleanStr(draftId) || randomUUID().slice(0, 8);
    const cur = {
      query: '',
      mode: 'mention',
      keywords: [],
      groups: [],
      page: 0,
      returnFilter: 'all',
      returnPage: 0,
      ...(this.#avatarGroupDrafts.get(id) ?? {}),
      ...(draft ?? {}),
    };
    const st = this.#avatar?.status?.() ?? {};
    const authorized = Boolean(st.authorized);
    let errNotice = notice;
    if (fetchGroups && authorized && typeof this.#avatar?.discoverGroups === 'function') {
      try {
        cur.groups = await this.#avatar.discoverGroups({ query: cur.query || '', limit: 30 });
      } catch (err) {
        errNotice = `⚠️ 获取群聊列表失败：${escNoticeMd(err?.message || String(err))}`;
      }
    }
    putBounded(this.#avatarGroupDrafts, id, cur, MAX_AVATAR_GROUP_DRAFTS);
    const monitoredIds = new Set(
      (Array.isArray(st.chats) ? st.chats : [])
        .filter((c) => c && c.chatType === 'group' && c.configured !== false && c.chatId)
        .map((c) => c.chatId),
    );
    return buildAvatarAddGroupCard({
      botName: this.#botName(),
      draftId: id,
      query: cur.query,
      mode: cur.mode,
      keywords: cur.keywords,
      groups: cur.groups,
      monitoredIds,
      authorized,
      page: cur.page,
      returnFilter: cur.returnFilter,
      returnPage: cur.returnPage,
      notice: errNotice,
    });
  }

  #botName() {
    return cleanStr(this.#channel?.botIdentity?.name ?? this.#core?.configStore?.app?.botName);
  }

  #closedTitleFor(kind) {
    const typeLabel = CONTROL_CARD_CLOSED_TITLES[kind] || '交互卡片';
    const prefix = this.#botName() || '飞书遥控';
    return `${prefix} · ${typeLabel}`;
  }

  async #resolveAdminName(adminOpenId) {
    const openId = cleanStr(adminOpenId);
    if (!openId) return '';
    const cached = this.#adminNames.get(openId);
    if (cached) return cached;
    const authStatus = this.#core?.userAuth?.status?.();
    const authorized = authStatus?.authorized === true;
    const authUser = authStatus?.user;
    const authName = cleanStr(authUser?.name);
    const authOpenId = cleanStr(authUser?.openId ?? authUser?.open_id);
    if (authName && (!authOpenId || authOpenId === openId)) {
      this.#adminNames.set(openId, authName);
      return authName;
    }
    // Skip contact lookup when userAuth is absent; the minimal 9-scope Bot lacks contact scopes.
    if (!authorized) return '';
    const negKey = `${openId}:user`;
    if ((this.#adminNameNegCache.get(negKey) ?? 0) > Date.now()) return '';
    const client = this.#core?.client;
    if (typeof client?.call === 'function') {
      try {
        const res = await client.call(
          (sdk, opt) => sdk.contact.v3.user.get({
            path: { user_id: openId },
            params: { user_id_type: 'open_id' },
          }, opt),
          { identity: 'user' },
        );
        const name = cleanStr(res?.data?.user?.name ?? res?.user?.name);
        if (name) {
          this.#adminNameNegCache.delete(negKey);
          this.#adminNames.set(openId, name);
          return name;
        }
      } catch {
        // Best-effort only; fall back to shortened open_id in card header tag.
      }
      putBounded(this.#adminNameNegCache, negKey, Date.now() + ADMIN_NAME_NEG_CACHE_TTL_MS, MAX_ORIGIN_CACHE_ENTRIES);
    }
    return '';
  }

  async #loadNewSessionCatalogs() {
    const [wsBaseline, { modelCatalog, permCatalog }] = await Promise.all([
      typeof this.#harness.workspaceBaseline === 'function'
        ? this.#harness.workspaceBaseline().catch(() => ({ items: [] }))
        : Promise.resolve({ items: [] }),
      this.#getCachedCatalogs({ useCache: true }),
    ]);
    let agentPresets = [];
    try {
      const raw = await this.#listAgentPresets();
      agentPresets = (Array.isArray(raw) ? raw : []).filter((p) => {
        const id = cleanStr(p?.value ?? p?.id ?? p?.name);
        return id && id !== 'feishu-control';
      });
    } catch {}
    return {
      workspaces: Array.isArray(wsBaseline?.items) ? wsBaseline.items : [],
      models: normalizeModelCatalog(modelCatalog),
      defaultModel: modelCatalog?.default ?? null,
      permissionPresets: Array.isArray(permCatalog?.options) ? permCatalog.options : [],
      agentPresets,
    };
  }

  async #buildLiveNewSessionCard({ draftId, draft, catalogs = null, notice = '' } = {}) {
    const id = cleanStr(draftId) || randomUUID().slice(0, 8);
    const currentDraft = draft ?? this.#newSessionDrafts.get(id) ?? emptyNewSessionDraft();
    putBounded(this.#newSessionDrafts, id, currentDraft, MAX_NEW_SESSION_DRAFTS);
    const resolvedCatalogs = catalogs ?? await this.#loadNewSessionCatalogs();
    return {
      draftId: id,
      card: buildNewSessionCard({
        botName: this.#botName(),
        draftId: id,
        draft: currentDraft,
        bridgeDefaults: this.#bridgeConfig(),
        ...resolvedCatalogs,
        notice,
      }),
    };
  }

  async #resolveFocusedSessionForConfig(explicitSessionId = '') {
    const requested = cleanStr(explicitSessionId);
    if (requested) return requested;
    if (this.#router.activeSessionId) return this.#router.activeSessionId;
    return await this.#router.ensureControlSession();
  }

  async #getCachedCatalogs({ useCache = true } = {}) {
    const now = Date.now();
    if (useCache && this.#catalogCache && (now - this.#catalogCache.at < CATALOG_CACHE_TTL_MS)) {
      return this.#catalogCache;
    }
    const [modelCatalog, permCatalog] = await Promise.all([
      (typeof this.#harness.getModelCatalog === 'function'
        ? this.#harness.getModelCatalog()
        : this.#harness.modelCatalog?.())?.catch?.(() => null) ?? Promise.resolve(null),
      typeof this.#harness.permissionCatalog === 'function'
        ? this.#harness.permissionCatalog().catch(() => null)
        : Promise.resolve(null),
    ]);
    const entry = { at: Date.now(), modelCatalog, permCatalog };
    if (modelCatalog !== null || permCatalog !== null) {
      this.#catalogCache = entry;
    }
    return entry;
  }

  async #loadSessionCatalogsAndProjections(sessionId, { useCatalogCache = true } = {}) {
    const [proj, { modelCatalog, permCatalog }, st] = await Promise.all([
      typeof this.#harness.getSessionProjections === 'function'
        ? this.#harness.getSessionProjections(sessionId).catch(() => null)
        : Promise.resolve(null),
      this.#getCachedCatalogs({ useCache: useCatalogCache }),
      (!this.#streams.hasRunningTurn(sessionId) && typeof this.#harness.getSessionState === 'function')
        ? this.#harness.getSessionState(sessionId).catch(() => null)
        : Promise.resolve(null),
    ]);
    return {
      proj,
      models: normalizeModelCatalog(modelCatalog),
      defaultModel: modelCatalog?.default ?? null,
      permissionPresets: Array.isArray(permCatalog?.options) ? permCatalog.options : [],
      running: this.#streams.hasRunningTurn(sessionId) || st?.running === true,
    };
  }

  #labelForSession(sessionId) {
    if (!sessionId) return '';
    if (this.#router.activeSessionId === sessionId && this.#router.activeSessionTitle) {
      return this.#router.activeSessionTitle;
    }
    if (this.#router.isControlSession(sessionId)) {
      return cleanStr(this.#bridgeConfig().controlTitle) || CONTROL_SESSION_TITLE;
    }
    const av = this.#avatarStore?.findChatBySession?.(sessionId);
    if (av?.title) return av.title;
    const cached = this.#router.lastSessionList?.find((it) => it.sessionId === sessionId);
    if (cached?.title) return cached.title;
    return sessionId.slice(0, 12);
  }

  #untrackControlCard(messageId) {
    const mid = cleanStr(messageId);
    if (!mid) return;
    if (this.#activeMenuCard?.messageId === mid) {
      this.#activeMenuCard = null;
    }
    this.#newSessionDrafts.delete(`m_${mid.slice(-10)}`);
    this.#avatarGroupDrafts.delete(`ag_${mid.slice(-10)}`);
  }

  /**
   * Close an interactive card by recalling the bot message via `im.v1.message.delete`,
   * falling back to collapsing it in place with a compact grey `buildClosedCard`.
   */
  async #closeCardMessage(messageId, fallbackTitle = '交互卡片 · 已关闭') {
    const mid = cleanStr(messageId);
    if (!mid) return;
    this.#untrackControlCard(mid);
    const client = this.#core?.client;
    if (typeof client?.call === 'function') {
      try {
        await client.call(
          (sdk, opt) => sdk.im.v1.message.delete({ path: { message_id: mid } }, opt),
          { identity: 'bot' },
        );
        return;
      } catch {
        // Recall may fail (expired/permissions/network); fall back to collapsing the card in place.
      }
    }
    if (typeof this.#channel?.updateCard === 'function') {
      await this.#channel.updateCard(mid, buildClosedCard(fallbackTitle)).catch((err) => {
        this.#logger.warn?.('[feishu-im] closeCard fallback updateCard failed:', formatFeishuErr(err));
      });
    }
  }

  /** Keep at most one active menu card in chat; best-effort recall any superseded menu card. */
  #trackControlCard(kind, messageId) {
    const mid = cleanStr(messageId);
    if (!kind || !mid) return;
    const prev = this.#activeMenuCard;
    this.#activeMenuCard = { messageId: mid, kind };
    if (prev && prev.messageId && prev.messageId !== mid) {
      void this.#closeCardMessage(prev.messageId, this.#closedTitleFor(prev.kind));
    }
  }

  #enqueueCardAction(key, task) {
    const prev = this.#cardActionChains.get(key) ?? Promise.resolve();
    const run = prev
      .catch(() => undefined)
      .then(async () => {
        try {
          await task();
        } catch (err) {
          this.#logger.warn?.('[feishu-im] deferred cardAction failed:', formatFeishuErr(err));
        }
      });
    this.#cardActionChains.set(key, run);
    void run.finally(() => {
      if (this.#cardActionChains.get(key) === run) {
        this.#cardActionChains.delete(key);
      }
    });
  }

  async #handleBridgeCardAction(evt, val, { ackTargetAt = 0 } = {}) {
    const messageId = cleanStr(evt?.messageId ?? evt?.raw?.context?.open_message_id);
    const chatId = evt?.chatId || this.#resolveAdminDeliveryTarget();

    if (val.op === 'close_card') {
      await delayMs(ackTargetAt - Date.now());
      await this.#closeCardMessage(messageId, cleanStr(val.label) || '交互卡片 · 已关闭');
      return;
    }

    const respondCard = async (card, kind = null) => {
      await delayMs(ackTargetAt - Date.now());
      if (messageId) {
        if (!this.#channel) return;
        await this.#channel.updateCard(messageId, card).catch((err) => {
          this.#logger.warn?.(`[feishu-im] updateCard failed (op=${val.op}, msg=${messageId}):`, formatFeishuErr(err));
        });
        if (kind) this.#trackControlCard(kind, messageId);
      } else if (chatId) {
        const sent = await this.sendCard(chatId, card).catch((err) => {
          this.#logger.warn?.(`[feishu-im] sendCard failed (op=${val.op}):`, formatFeishuErr(err));
          return null;
        });
        const sentId = extractSentMessageId(sent);
        if (kind && sentId) this.#trackControlCard(kind, sentId);
      }
    };

    const respondSessions = async (view, notice = '') => (
      respondCard(await this.#buildLiveSessionListCard({ ...view, ...(notice ? { notice } : {}) }), 'sessions')
    );
    const respondAvatar = (view = {}, avatarStatus = this.#avatar.status()) => (
      respondCard(buildAvatarStatusCard({ botName: this.#botName(), avatarStatus, ...view }), 'avatar')
    );
    const respondAddGroup = async (opts) => (
      respondCard(await this.#buildLiveAvatarAddGroupCard(opts), 'avatar_add_group')
    );

    try {
      switch (val.op) {
        case 'focus': {
          if (typeof val.sessionId !== 'string') return;
          const cached = this.#router.lastSessionList?.find((it) => it.sessionId === val.sessionId);
          await this.#router.focusSession(val.sessionId, { title: cached?.title ?? null, verify: true });
          await respondSessions(readSessionView(val));
          return;
        }
        case 'home':
          await this.#router.focusControl();
          await respondSessions(readSessionView(val));
          return;
        case 'list_sessions':
          await respondSessions({ ...readSessionView(val), useCache: val.paging === true });
          return;
        case 'stop': {
          const targetSid = cleanStr(val.sessionId) || this.#router.activeSessionId;
          if (targetSid) {
            await this.#harness.cancel(targetSid).catch(() => undefined);
            this.#streams.cancelSession(targetSid);
          }
          await respondSessions(readSessionView(val));
          return;
        }
        case 'bridge_busy_toggle':
          await this.#core.configStore.saveBridge({ busyMode: val.busyMode === 'steer' ? 'steer' : 'queue' });
          this.#emit({ type: 'config_updated', state: this.#state });
          await respondSessions(readSessionView(val));
          return;
        case 'bridge_reaction_toggle': {
          const nextEnabled = readBoolVal(val.enabled);
          if (nextEnabled === null) return;
          await this.#core.configStore.saveBridge({ reactionEnabled: nextEnabled });
          this.#emit({ type: 'config_updated', state: this.#state });
          await respondSessions(readSessionView(val));
          return;
        }
        case 'new_session': {
          const { card } = await this.#buildLiveNewSessionCard({
            draftId: messageId ? `m_${messageId.slice(-10)}` : '',
            draft: emptyNewSessionDraft(val.title),
          });
          await respondCard(card, 'new_session');
          return;
        }
        case 'new_session_set': {
          const draftId = resolveDraftId(val, messageId, 'm');
          const next = { ...(this.#newSessionDrafts.get(draftId) ?? emptyNewSessionDraft()) };
          const rawPicked = readActionOption(evt, val.val);
          const isDefault = !rawPicked || rawPicked === NEW_SESSION_DEFAULT_SENTINEL;
          let catalogs = null;
          if (val.field === 'workspace') {
            next.workspace = isDefault ? null : rawPicked;
          } else if (val.field === 'model') {
            if (isDefault) {
              next.model = null;
            } else {
              const parsed = splitModelKey(rawPicked);
              if (!parsed) return;
              next.model = parsed;
              if (next.reasoningEffort) {
                catalogs = await this.#loadNewSessionCatalogs();
                const target = catalogs.models.find((m) => m.provider === parsed.provider && (m.model ?? m.id) === parsed.model);
                if (!isEffortAllowedForModel(target, next.reasoningEffort)) next.reasoningEffort = null;
              }
            }
          } else if (val.field === 'effort') {
            next.reasoningEffort = isDefault ? null : rawPicked;
          } else if (val.field === 'permission') {
            next.permissionPreset = (isDefault || rawPicked === 'custom') ? null : rawPicked;
          } else if (val.field === 'agentPreset') {
            next.agentPreset = (isDefault || rawPicked === 'feishu-control') ? null : rawPicked;
          }
          const { card } = await this.#buildLiveNewSessionCard({ draftId, draft: next, catalogs });
          await respondCard(card, 'new_session');
          return;
        }
        case 'new_session_reset': {
          const draftId = resolveDraftId(val, messageId, 'm');
          const { card } = await this.#buildLiveNewSessionCard({ draftId, draft: emptyNewSessionDraft() });
          await respondCard(card, 'new_session');
          return;
        }
        case 'new_session_create': {
          const draftId = resolveDraftId(val, messageId, 'm');
          const draft = this.#newSessionDrafts.get(draftId) ?? {};
          const title = cleanStr(readFormValue(evt)?.session_title) || cleanStr(draft.title);
          this.#router.setResetTime(Date.now());
          await this.#router.createBusinessSession({
            title,
            workspace: draft.workspace ?? null,
            model: draft.model ?? null,
            reasoningEffort: draft.reasoningEffort ?? null,
            permissionPreset: draft.permissionPreset ?? null,
            agentPreset: draft.agentPreset ?? null,
            focus: true,
          });
          this.#newSessionDrafts.delete(draftId);
          await respondSessions({ page: 0 });
          return;
        }
        case 'session_set_model': {
          const parsed = splitModelKey(readActionOption(evt, val.modelKey));
          if (!parsed) return;
          const sid = await this.#resolveFocusedSessionForConfig(val.sessionId);
          const { proj, models } = await this.#loadSessionCatalogsAndProjections(sid);
          const target = models.find((m) => m.provider === parsed.provider && (m.model ?? m.id) === parsed.model);
          const prevEffort = cleanStr(pickSelectedModel(proj)?.reasoningEffort);
          await this.#harness.selectModel(sid, {
            provider: parsed.provider,
            model: parsed.model,
            ...(isEffortAllowedForModel(target, prevEffort) ? { reasoningEffort: prevEffort } : {}),
          });
          await respondSessions({ ...readSessionView(val), useCatalogCache: true });
          return;
        }
        case 'session_set_effort': {
          const effort = cleanStr(val.effort) || readActionOption(evt);
          if (!effort) return;
          const view = readSessionView(val);
          const sid = await this.#resolveFocusedSessionForConfig(val.sessionId);
          const { proj, models, defaultModel } = await this.#loadSessionCatalogsAndProjections(sid);
          const base = pickSelectedModel(proj)
            ?? (defaultModel?.provider && defaultModel?.model ? defaultModel : null)
            ?? (models[0]?.provider && (models[0].model ?? models[0].id)
              ? { provider: models[0].provider, model: models[0].model ?? models[0].id }
              : null);
          if (!base) {
            await respondSessions({ ...view, useCatalogCache: true }, '⚠️ 未找到可用模型，请先选择模型。');
            return;
          }
          await this.#harness.selectModel(sid, { provider: base.provider, model: base.model, reasoningEffort: effort });
          await respondSessions({ ...view, useCatalogCache: true });
          return;
        }
        case 'session_set_permission': {
          const preset = cleanStr(val.preset) || readActionOption(evt);
          if (!preset || preset === 'custom') return;
          const sid = await this.#resolveFocusedSessionForConfig(val.sessionId);
          await this.#harness.setPermission(sid, preset, { silent: true });
          await respondSessions(readSessionView(val));
          return;
        }
        case 'session_toggle_plan': {
          const nextEnabled = readBoolVal(val.enabled);
          if (nextEnabled === null) return;
          const sid = await this.#resolveFocusedSessionForConfig(val.sessionId);
          const res = await this.#harness.executeCommand(sid, nextEnabled ? '/plan' : '/plan off');
          const notice = res?.kind === 'error' ? `⚠️ ${escNoticeMd(res.text || '计划模式切换失败')}` : '';
          await respondSessions(readSessionView(val), notice);
          return;
        }
        case 'avatar_status':
          if (!this.#avatar) {
            if (chatId) await this.#channel.send(chatId, { text: '个人分身模块未初始化。' }).catch(() => undefined);
            return;
          }
          await respondAvatar();
          return;
        case 'avatar_page':
          if (!this.#avatar) return;
          await respondAvatar(readAvatarView(val));
          return;
        case 'avatar_toggle': {
          const nextEnabled = readBoolVal(val.enabled);
          if (!this.#avatar || nextEnabled === null) return;
          await this.#avatar.updateConfig({ enabled: nextEnabled });
          await respondAvatar(readAvatarView(val));
          return;
        }
        case 'avatar_direct_toggle': {
          const nextEnabled = readBoolVal(val.enabled);
          if (!this.#avatar || nextEnabled === null) return;
          await this.#avatar.updateConfig({ directEnabled: nextEnabled });
          await respondAvatar(readAvatarView(val));
          return;
        }
        case 'avatar_poll':
          if (!this.#avatar) return;
          await this.#avatar.pollOnce({ forceAll: true });
          await respondAvatar(readAvatarView(val));
          return;
        case 'avatar_resume':
          if (!this.#avatar || !val.chatId) return;
          await this.#avatar.resumeChat(val.chatId);
          await respondAvatar(readAvatarView(val));
          return;
        case 'avatar_pause':
          if (!this.#avatar || !val.chatId) return;
          await this.#avatar.suspendChat(val.chatId);
          await respondAvatar(readAvatarView(val));
          return;
        case 'avatar_resume_all': {
          if (!this.#avatar) return;
          const res = await this.#avatar.resumeAllSuspended();
          await respondAvatar(readAvatarView(val), res?.avatar ?? this.#avatar.status());
          return;
        }
        case 'avatar_add_group_open': {
          if (!this.#avatar) return;
          const view = readAvatarView(val);
          await respondAddGroup({
            draftId: messageId ? `ag_${messageId.slice(-10)}` : randomUUID().slice(0, 8),
            draft: {
              query: '',
              mode: 'mention',
              keywords: [],
              groups: [],
              page: 0,
              returnFilter: view.filter,
              returnPage: view.page,
            },
            fetchGroups: true,
          });
          return;
        }
        case 'avatar_add_group_search':
          if (!this.#avatar) return;
          await respondAddGroup({
            draftId: resolveDraftId(val, messageId, 'ag'),
            draft: { query: cleanStr(readFormValue(evt)?.group_query), page: 0 },
            fetchGroups: true,
          });
          return;
        case 'avatar_add_group_mode':
          if (!this.#avatar) return;
          await respondAddGroup({
            draftId: resolveDraftId(val, messageId, 'ag'),
            draft: { mode: normalizeGroupMode(val.mode) },
          });
          return;
        case 'avatar_add_group_keywords': {
          if (!this.#avatar) return;
          const keywords = String(readFormValue(evt)?.group_keywords ?? '')
            .split(/[,，、;\n]+/)
            .map((s) => s.trim())
            .filter(Boolean);
          await respondAddGroup({
            draftId: resolveDraftId(val, messageId, 'ag'),
            draft: { mode: 'keyword', keywords },
          });
          return;
        }
        case 'avatar_add_group_page': {
          if (!this.#avatar) return;
          const draftId = resolveDraftId(val, messageId, 'ag');
          await respondAddGroup({
            draftId,
            draft: { page: readPageNum(val.page) },
            fetchGroups: !this.#avatarGroupDrafts.has(draftId),
          });
          return;
        }
        case 'avatar_add_group_confirm':
        case 'avatar_remove_group': {
          if (!this.#avatar || !val.chatId) return;
          const draftId = resolveDraftId(val, messageId, 'ag');
          const draft = this.#avatarGroupDrafts.get(draftId) ?? {};
          let notice = '';
          try {
            if (val.op === 'avatar_add_group_confirm') {
              const matched = (draft.groups ?? []).find((g) => g?.chatId === val.chatId);
              await this.#avatar.addGroup({
                chatId: val.chatId,
                title: cleanStr(matched?.title) || cleanStr(val.title),
                mode: normalizeGroupMode(draft.mode),
                keywords: Array.isArray(draft.keywords) ? draft.keywords : [],
              });
            } else {
              await this.#avatar.removeGroup(val.chatId);
            }
          } catch (err) {
            const label = val.op === 'avatar_add_group_confirm' ? '添加' : '移除';
            notice = `⚠️ ${label}失败：${escNoticeMd(err?.message || String(err))}`;
          }
          await respondAddGroup({ draftId, draft: { page: readPageNum(val.page) }, notice });
          return;
        }
        case 'av_card_focus': {
          const originChatId = cleanStr(val.chatId);
          const stored = originChatId ? this.#avatarStore?.state?.chats?.[originChatId] : null;
          const targetSessionId = cleanStr(val.sessionId) || stored?.sessionId || '';
          if (!targetSessionId) {
            if (chatId) await this.#channel?.send(chatId, { text: '该分身会话尚未建立，暂时无法切入。' }).catch(() => undefined);
            return;
          }
          await this.#router.focusSession(targetSessionId, { title: stored?.title ?? null, verify: true });
          const label = this.#labelForSession(targetSessionId) || stored?.title || targetSessionId.slice(-6);
          if (chatId) {
            await this.#channel?.send(chatId, { text: `已切入分身会话「${label}」，现在发消息将直接指令该会话。` }).catch(() => undefined);
          }
          return;
        }
        case 'av_card_suspend': {
          const originChatId = cleanStr(val.chatId);
          if (!originChatId || !this.#avatar) return;
          // Wait until after the WS callback ACK so `dismissSessionInteractions` / handover PATCH sticks.
          await delayMs(ackTargetAt - Date.now());
          const dismissedBefore = this.#interactions?.dismissedTotal ?? 0;
          await this.#avatar.suspendChat(originChatId);
          const handoverId = cleanStr(val.handoverId);
          if (handoverId) {
            const draft = this.#handoverDrafts.get(handoverId);
            this.#handoverDrafts.delete(handoverId);
            const stored = this.#avatarStore?.state?.chats?.[originChatId];
            await respondCard(buildAvatarHandoverCard({
              ...(draft ?? {
                id: handoverId,
                chatId: originChatId,
                sessionId: cleanStr(val.sessionId) || stored?.sessionId || '',
                chatTitle: stored?.title || '',
              }),
              botName: this.#botName(),
              resolved: { kind: 'suspended', text: '⏸ 已挂起该分身会话，停止监听与自动回复。' },
            }));
          } else {
            const stored = this.#avatarStore?.state?.chats?.[originChatId];
            const targetSessionId = cleanStr(val.sessionId) || stored?.sessionId || '';
            const dismissedBySuspend = (this.#interactions?.dismissedTotal ?? 0) - dismissedBefore;
            const dismissedExtra = dismissedBySuspend > 0 ? 0 : this.dismissSessionInteractions(targetSessionId);
            if (dismissedBySuspend + dismissedExtra === 0) {
              if (messageId) {
                await this.#closeCardMessage(messageId, `${this.#botName() || '飞书遥控'} · 分身已挂起`);
              }
              if (chatId) {
                const label = stored?.title || (targetSessionId ? this.#labelForSession(targetSessionId) : originChatId.slice(-6));
                await this.#channel?.send(chatId, { text: `⏸ 已挂起分身会话「${label}」，原交互请求此前已处理或已过期。` }).catch(() => undefined);
              }
            }
          }
          return;
        }
        case 'av_handover_reply': {
          const handoverId = cleanStr(val.handoverId);
          const draft = handoverId ? this.#handoverDrafts.get(handoverId) : null;
          if (!draft || !draft.suggestedReply || !draft.chatId) {
            if (chatId) {
              await this.#channel?.send(chatId, { text: '该转交卡片的建议回复已过期（可能服务已重启），请点击「切入会话」手动回复。' }).catch(() => undefined);
            }
            return;
          }
          if (draft.sending || draft.replied) return;
          draft.sending = true;
          try {
            const cardInput = { content: draft.suggestedReply };
            const preparedCard = prepareStructuredCard(cardInput);
            const baseCard = finalizeStructuredCard(preparedCard);
            const skinId = resolveEffectiveCardSkinId({
              isAvatar: true,
              chatId: draft.chatId,
              avatarConfig: this.#avatarStore?.config ?? null,
            });
            const { contentJson } = await applyCardSkin(this.#core.skins, skinId, cardInput, baseCard, preparedCard);
            const uuid = randomUUID();
            const doSend = async () => {
              const res = await this.#core.client.call(
                (sdk, opt) => sdk.im.v1.message.create({
                  params: { receive_id_type: 'chat_id' },
                  data: {
                    receive_id: draft.chatId,
                    msg_type: 'interactive',
                    content: contentJson,
                    uuid,
                  },
                }, opt),
                { identity: 'user' },
              );
              const sentMsgId = res?.data?.message_id ?? '';
              if (sentMsgId) {
                await this.#avatarDispatcher?.recordSelfMessage?.(draft.chatId, sentMsgId);
              }
              return sentMsgId;
            };
            if (typeof this.#avatarDispatcher?.runWithAvatarOutboundGuard === 'function') {
              await this.#avatarDispatcher.runWithAvatarOutboundGuard(
                null,
                { targetChatId: draft.chatId, trackSelfSend: true, selfSendChatId: draft.chatId, preflight: false },
                doSend,
              );
            } else {
              await doSend();
            }
            draft.replied = true;
            this.#handoverDrafts.delete(handoverId);
            await respondCard(buildAvatarHandoverCard({
              ...draft,
              botName: this.#botName(),
              resolved: { kind: 'replied', text: '✅ 已以你的身份发送建议回复。' },
            }));
          } finally {
            draft.sending = false;
          }
          return;
        }
        default:
          return;
      }
    } catch (err) {
      const msg = err?.message || String(err);
      if (chatId) {
        await this.#channel.send(chatId, { text: `操作失败：${msg}` }).catch(() => undefined);
      }
    }
  }

  async #handleCommand(msg, text) {
    const match = text.trim().match(/^[/／]([^\s]+)(?:\s+([\s\S]*))?$/);
    if (!match) return false;
    const cmd = match[1];
    const rest = (match[2] ?? '').trim();
    const reply = (out) => this.#channel.send(msg.chatId, { text: out }, { replyTo: msg.messageId });

    if (cmd === '总控') {
      const { sessionId } = await this.#router.focusControl();
      const ctrlTitle = this.#labelForSession(sessionId) || CONTROL_SESSION_TITLE;
      await reply(`已切回「${ctrlTitle}」（\`${sessionId}\`）。直接发消息即可管理会话与分身。`);
      return true;
    }

    if (cmd === '会话' || cmd === '状态' || cmd === '设置' || cmd === '模型') {
      const includeArchived = cmd === '会话' && rest === '全部';
      const query = (cmd === '会话' && !includeArchived) ? rest : '';
      const card = await this.#buildLiveSessionListCard({ query, includeArchived, page: 0 });
      const sent = await this.#channel.send(msg.chatId, { card });
      this.#trackControlCard('sessions', extractSentMessageId(sent));
      return true;
    }

    if (cmd === '切换') {
      if (!rest) {
        await reply('用法：`/切换 <序号|sessionId|前缀|总控>`（先发 `/会话` 查看序号）');
        return true;
      }
      if (rest === '总控' || rest === '控制台') {
        const { sessionId } = await this.#router.focusControl();
        const ctrlTitle = this.#labelForSession(sessionId) || CONTROL_SESSION_TITLE;
        await reply(`已切回「${ctrlTitle}」（\`${sessionId}\`）。`);
        return true;
      }
      let matches = this.#router.findSessionMatches(rest);
      if (matches.length === 0) {
        await this.#listEnrichedSessions();
        matches = this.#router.findSessionMatches(rest);
      }
      if (matches.length > 1) {
        const preview = matches.slice(0, 5).map((m) => `\`${m.sessionId}\` (${m.title})`).join('、');
        await reply(`前缀「${rest}」匹配到多个会话，请提供更长前缀或序号：${preview}`);
        return true;
      }
      if (matches.length === 0 && /^\d+$/.test(rest)) {
        await reply(`未找到序号为 ${rest} 的会话，请先发送 \`/会话\` 查看最新列表。`);
        return true;
      }
      const chosen = matches[0] ?? { sessionId: rest, title: null };
      if (chosen.isControl && (!chosen.sessionId || this.#harness.isSessionArchived?.(chosen.sessionId))) {
        const { sessionId } = await this.#router.focusControl();
        const ctrlTitle = this.#labelForSession(sessionId) || CONTROL_SESSION_TITLE;
        await reply(`已切回「${ctrlTitle}」（\`${sessionId}\`）。`);
        return true;
      }
      if (!chosen.sessionId) {
        await reply(`未找到会话：${rest}`);
        return true;
      }
      try {
        await this.#router.focusSession(chosen.sessionId, { title: chosen.title ?? null, verify: true });
        const label = chosen.title || this.#labelForSession(chosen.sessionId);
        const avInfo = this.#avatarStore?.findChatBySession?.(chosen.sessionId);
        const suffix = avInfo
          ? (avInfo.suspendedAt ? '（个人分身 · 已挂起，你在此发送的指令按主人手动回合放行）' : '（个人分身 · 监听中）')
          : '';
        await reply(`已切换焦点到 **${label}**（\`${chosen.sessionId}\`）${suffix}`);
      } catch (err) {
        await reply(`切换失败：${err?.message || String(err)}`);
      }
      return true;
    }

    if (cmd === '新建') {
      const { card } = await this.#buildLiveNewSessionCard({ draft: emptyNewSessionDraft(rest) });
      const sent = await this.#channel.send(msg.chatId, { card });
      this.#trackControlCard('new_session', extractSentMessageId(sent));
      return true;
    }

    if (cmd === '停止') {
      const activeId = this.#router.activeSessionId;
      if (activeId) {
        await this.#harness.cancel(activeId).catch(() => undefined);
        this.#streams.cancelSession(activeId);
        await reply(`已停止当前焦点会话（\`${activeId}\`）的任务。`);
      } else {
        await reply('当前没有正在运行的焦点会话。');
      }
      return true;
    }

    if (cmd === '分身') {
      if (!this.#avatar) {
        await reply('个人分身模块未初始化。');
        return true;
      }
      const card = buildAvatarStatusCard({ botName: this.#botName(), avatarStatus: this.#avatar.status() });
      const sent = await this.#channel.send(msg.chatId, { card });
      this.#trackControlCard('avatar', extractSentMessageId(sent));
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
          if (Buffer.isBuffer(buf) && buf.length <= MAX_INBOUND_FILE_BYTES) {
            await mkdir(this.#core.paths.inboxDir, { recursive: true });
            const safeName = (res.fileName || `${res.fileKey}.bin`).replace(/[^\w.\-\u4e00-\u9fa5]/g, '_');
            const savedPath = join(this.#core.paths.inboxDir, `${msg.messageId}-${safeName}`);
            await writeFile(savedPath, buf);
            textLines.push(`[附件已保存: ${savedPath}]`);
            continue;
          }
          if (Buffer.isBuffer(buf) && buf.length > MAX_INBOUND_FILE_BYTES) {
            textLines.push(`[文件过大已跳过: ${res.fileName || res.fileKey}]`);
            continue;
          }
        } catch {}
        textLines.push(`[文件: ${res.fileName || res.fileKey}]`);
      }
    }

    const joined = textLines.join('\n').trim();
    if (joined) parts.unshift({ type: 'text', text: joined });
    return parts.length ? parts : [{ type: 'text', text: '(空消息)' }];
  }

  async #resolveQuotedSenderName(senderId, senderType, { botOpenId = '', botName = '', knownSenderId = '', knownSenderName = '' } = {}) {
    if (!senderId) return '';
    if (senderType === 'app' || (botOpenId && senderId === botOpenId)) return botName || '机器人';
    if (knownSenderId && senderId === knownSenderId && knownSenderName) {
      return knownSenderName;
    }
    const auth = this.#core.userAuth?.status?.();
    if (auth?.authorized && auth.user?.openId === senderId && cleanStr(auth.user?.name)) {
      return cleanStr(auth.user.name);
    }
    if (auth?.authorized && this.#core.contactCache?.resolve) {
      return this.#core.contactCache.resolve(senderId, { identity: 'user' }).catch(() => '');
    }
    return '';
  }

  #enqueueSubmit(sessionId, fn) {
    const prev = this.#submitChains.get(sessionId) ?? Promise.resolve();
    const run = prev.then(fn);
    const tail = run.catch(() => undefined).finally(() => {
      if (this.#submitChains.get(sessionId) === tail) this.#submitChains.delete(sessionId);
    });
    this.#submitChains.set(sessionId, tail);
    return run;
  }

  async #onMessage(msg) {
    try {
      const app = this.#core.configStore.app;
      const bridge = this.#bridgeConfig();
      if (bridge.enabled === false) return;

      const botOpenId = this.#channel?.botIdentity?.openId ?? app?.botOpenId ?? '';
      if (botOpenId && msg.senderId === botOpenId) return;

      // Single-admin P2P bridge: drop all group messages, bot messages, and non-admin senders (fail-closed).
      if (msg.chatType !== 'p2p') return;
      const senderType = msg.senderType ?? msg.raw?.sender?.sender_type ?? 'user';
      if (senderType === 'app' || senderType === 'bot') return;
      const adminOpenId = this.#resolveAdminOpenId();
      if (!adminOpenId || msg.senderId !== adminOpenId) return;
      if (cleanStr(msg.senderName)) this.#adminNames.set(adminOpenId, cleanStr(msg.senderName));

      if (msg.chatId) {
        await this.#router.setAdminChatId?.(msg.chatId).catch(() => undefined);
      }

      // Drop stale delayed Feishu deliveries older than the latest `/新建`.
      if (this.#router.isBeforeReset(msg.createTime)) return;

      const text = (msg.content ?? '').trim();
      if ((text.startsWith('/') || text.startsWith('／')) && await this.#handleCommand(msg, text)) return;

      const ensured = await this.#router.ensureActiveSession();
      const { sessionId, isControl, fallbackToControl } = ensured;
      if (fallbackToControl) {
        const ctrlTitle = this.#labelForSession(sessionId) || CONTROL_SESSION_TITLE;
        await this.#channel.send(
          msg.chatId,
          { text: `原焦点会话已归档，已自动切回「${ctrlTitle}」（\`${sessionId}\`）。` },
        ).catch(() => undefined);
      }

      const replyToId = msg.replyToMessageId || msg.raw?.message?.parent_id || '';
      const senderDisplayName = msg.senderName || this.#core.userAuth?.status?.()?.user?.name || '';
      const botName = this.#channel?.botIdentity?.name ?? app?.botName ?? '';
      const [parts, quoted] = await Promise.all([
        this.#prepareInboundParts(msg),
        replyToId
          ? fetchQuotedMessageSummary(this.#core?.client, replyToId, {
            identity: 'bot',
            resolveSenderName: (sid, stype) => this.#resolveQuotedSenderName(sid, stype, {
              botOpenId,
              botName,
              knownSenderId: msg.senderId,
              knownSenderName: senderDisplayName,
            }),
          })
          : Promise.resolve(null),
      ]);

      const promptParts = prependQuotedMessage(parts, quoted);

      if (this.#router.isBeforeReset(msg.createTime) || !this.#router.isFocusedSession(sessionId)) return;

      const mode = bridge.busyMode === 'steer' ? 'steer' : 'queue';
      const requestId = `${BRIDGE_RPC_PREFIX}${randomUUID()}`;

      // When steering an already-running turn on this session, inject immediately.
      if (mode === 'steer' && this.#streams.hasRunningTurn(sessionId)) {
        await this.#harness.prompt(sessionId, promptParts, { mode: 'steer', requestId });
        return;
      }

      await withTurnReaction(
        this.#channel,
        msg.messageId,
        async () => {
          const turn = await this.#enqueueSubmit(sessionId, async () => {
            if (this.#router.isBeforeReset(msg.createTime) || !this.#router.isFocusedSession(sessionId)) {
              return null;
            }
            if (mode === 'steer' && this.#streams.hasRunningTurn(sessionId)) {
              await this.#harness.prompt(sessionId, promptParts, { mode: 'steer', requestId });
              return null;
            }

            const submitToSession = async (targetSessionId) => {
              const sink = this.#createCardKitSink({
                sessionId: targetSessionId,
                target: msg.chatId,
                sessionTitle: this.#labelForSession(targetSessionId),
              });
              const t = this.#streams.enqueue(targetSessionId, {
                sink,
                requestId,
                meta: { chatId: msg.chatId, origin: 'bridge', mirror: false },
              });
              try {
                await this.#harness.prompt(targetSessionId, promptParts, { mode, requestId });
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
              if (isControl) {
                // Singleton control session deleted externally -> transparently recreate.
                this.#logger.warn?.(`[feishu-im] control session missing (${sessionId}), recreating`);
                const freshControlId = await this.#router.ensureControlSession({ forceNew: true });
                return await submitToSession(freshControlId);
              }
              // Focused business session deleted externally -> notify admin & switch back to control.
              this.#logger.warn?.(`[feishu-im] focused session missing (${sessionId}), returning to control`);
              await this.#router.handleSessionArchived(sessionId);
              const { sessionId: ctrlId } = await this.#router.focusControl();
              await this.#channel.send(
                msg.chatId,
                { text: `当前焦点会话（\`${sessionId}\`）已不存在，已自动切回「${this.#labelForSession(ctrlId) || CONTROL_SESSION_TITLE}」（\`${ctrlId}\`）；如需新建业务会话请发送 \`/新建\`。` },
                { replyTo: msg.messageId },
              ).catch(() => undefined);
              return null;
            }
          });
          if (turn) await turn.donePromise;
        },
        {
          enabled: bridge.reactionEnabled !== false,
          emoji: bridge.reactionEmoji || 'Typing',
        },
      );
    } catch (err) {
      this.#logger.warn?.('[feishu-im] inbound handling failed:', err?.message || String(err));
    }
  }

  #createCardKitSink({ sessionId, target, prefix = '', sessionTitle = '' }) {
    const pump = new StreamPump();
    let started = false;
    let streamPromise = null;

    const ensureStarted = () => {
      if (started || !this.#channel || !target) return;
      started = true;
      const showTitleBanner = Boolean(
        sessionTitle && (this.#streams.runningCount > 1 || !this.#router.isFocusedSession(sessionId)),
      );
      const headerPrefix = `${showTitleBanner ? `**[${sessionTitle}]**\n\n` : ''}${prefix}`;
      if (headerPrefix) pump.push(headerPrefix);

      streamPromise = this.#channel.stream(
        target,
        {
          markdown: async (ctrl) => {
            let raw = '';
            let emitted = '';
            const flushSanitized = async (final = false) => {
              const tailMatch = final ? null : raw.match(STREAM_IMAGE_HOLDBACK_RE);
              const safeRaw = tailMatch && tailMatch[0].length <= MAX_STREAM_IMAGE_HOLDBACK_CHARS
                ? raw.slice(0, tailMatch.index)
                : raw;
              const sanitized = sanitizeCardMarkdown(safeRaw);
              if (sanitized === emitted) return;
              if (sanitized.startsWith(emitted)) {
                await ctrl.append(sanitized.slice(emitted.length));
              } else if (typeof ctrl.setContent === 'function') {
                await ctrl.setContent(sanitized);
              } else {
                await ctrl.append(sanitized.slice(emitted.length));
              }
              emitted = sanitized;
            };
            for await (const chunk of pump) {
              raw += chunk;
              await flushSanitized(false);
            }
            await flushSanitized(true);
          },
        },
      ).catch(async (err) => {
        // Single-tier fallback: plain text delivery if CardKit fails
        this.#logger.warn?.('[feishu-im] CardKit stream failed, falling back to text:', err?.message);
        const fallback = pump.fullText.trim();
        if (!fallback || !this.#channel) return;
        for (let i = 0; i < fallback.length; i += STREAM_CHUNK_FALLBACK_LIMIT) {
          await this.#channel.send(
            target,
            { text: fallback.slice(i, i + STREAM_CHUNK_FALLBACK_LIMIT) },
          ).catch(() => undefined);
        }
      });
    };

    return {
      onNotice: (notice) => {
        if (!notice) return;
        ensureStarted();
        pump.push(notice);
      },
      onDelta: (delta) => {
        ensureStarted();
        pump.push(delta);
      },
      onEnd: (finalText) => {
        if (!started && finalText) {
          ensureStarted();
          pump.push(finalText);
        }
        pump.finish();
        return streamPromise;
      },
      onCancel: () => {
        pump.finish();
        return streamPromise;
      },
    };
  }

  #rememberOrigin(sessionId, origin) {
    putBounded(this.#lastOriginBySession, sessionId, origin, MAX_ORIGIN_CACHE_ENTRIES);
  }

  #isCurrentControlOriginWeb() {
    const ctrlSessionId = this.#router?.controlSessionId;
    return Boolean(
      ctrlSessionId
      && !this.#streams.hasRunningTurn(ctrlSessionId)
      && this.#lastOriginBySession.get(ctrlSessionId) === 'web',
    );
  }

  #classifyUserMessageOrigin(sessionId, source) {
    const rpcId = typeof source?.rpcId === 'string' ? source.rpcId : '';
    if (source.kind === 'user') {
      let origin = 'web';
      if (rpcId.startsWith(BRIDGE_CTRL_RPC_PREFIX)) origin = 'control';
      else if (rpcId.startsWith(BRIDGE_RPC_PREFIX)) origin = 'bridge';
      else if (rpcId.startsWith(AVATAR_RPC_PREFIX)) origin = 'avatar';
      this.#rememberOrigin(sessionId, origin);
      return { origin, rpcId };
    }
    // `source.kind === 'retry'`
    if (rpcId.startsWith(BRIDGE_CTRL_RPC_PREFIX)) return { origin: 'control', rpcId };
    if (rpcId.startsWith(BRIDGE_RPC_PREFIX)) return { origin: 'bridge', rpcId };
    const prev = this.#lastOriginBySession.get(sessionId);
    // A retry initiated from Web UI (non-`feishu-bridge-` rpcId) has no pre-enqueued bridge sink,
    // so mirror it as a Web turn even if the previous failed turn came from Feishu DM.
    return { origin: prev === 'bridge' || !prev ? 'web' : prev, rpcId };
  }

  /** Called by plugin entry on DSH `agent/assistant-stream`. */
  dispatchAssistantStream(agent, frame) {
    this.#streams.dispatchAssistantStream(agent, frame);
  }

  /** Called by plugin entry on DSH `session/event` (handles admission & focused-session mirroring). */
  dispatchSessionEvent(session, event) {
    const sessionId = session?.id ?? session?.sessionId ?? '';
    if (!sessionId || !event) return;

    if (event.type === 'user/message' && event.surfaceOp === 'append') {
      const source = event.data?.source;
      // Filter strictly to user / retry admissions. When a non-user turn source (`schedule`,
      // `webhook`, `subagent-settled`, `team-message`, `agent-message`, `goal`, etc.) fires while
      // a bridge turn is queued, mark the running turn unbound so fallback admission cannot hijack
      // the queued bridge turn. Any subsequent `admit()` / `admitMirror()` in the same turn (e.g.
      // after `runtime-context` or `working-directory`) resets `unbound = false`.
      if (source?.kind !== 'user' && source?.kind !== 'retry') {
        if (!this.#streams.hasRunningTurn(sessionId) && this.#streams.hasActiveTurn(sessionId)) {
          this.#streams.markUnbound(sessionId);
        }
        return;
      }

      const { origin, rpcId } = this.#classifyUserMessageOrigin(sessionId, source);

      // Direct Feishu DM prompt: admit its pre-enqueued CardKit sink with zero echo.
      if (origin === 'bridge') {
        if (!this.#streams.hasRunningTurn(sessionId)) {
          const admitted = this.#streams.admit(sessionId, rpcId);
          if (admitted) return;
        } else {
          return;
        }
      }

      // Web-initiated turns (and `feishu_control` delegations triggered from Web) stay strictly
      // on Web — never mirror their prompt/output to Feishu. Mark the slot unbound so any queued
      // Feishu bridge turn waits cleanly without being hijacked by the running Web turn.
      let isWebTriggeredControl = false;
      if (origin === 'control') {
        isWebTriggeredControl = (rpcId && this.#controlPromptWebByRpcId.has(rpcId))
          ? this.#controlPromptWebByRpcId.get(rpcId) === true
          : this.#isCurrentControlOriginWeb();
      }
      if (origin === 'web' || isWebTriggeredControl) {
        if (isWebTriggeredControl) this.#rememberOrigin(sessionId, 'web');
        if (!this.#streams.hasRunningTurn(sessionId)) {
          this.#streams.markUnbound(sessionId);
        }
        return;
      }

      const target = (this.#channel && this.#bridgeConfig().enabled !== false)
        ? this.#resolveAdminDeliveryTarget()
        : '';
      const isFocused = Boolean(this.#router?.isFocusedSession?.(sessionId));

      // Mid-turn steer injected into an already-streaming turn on the focused session.
      if (this.#streams.hasRunningTurn(sessionId)) {
        if (source.kind === 'user' && isFocused && target && origin === 'control') {
          const preview = summarizePromptContent(event.data?.content);
          const activeTurn = this.#streams.headTurn(sessionId);
          if (preview) {
            activeTurn?.sink?.onNotice?.(`\n\n> 🎛️ **[总控追问]** ${preview}\n\n`);
          }
        }
        return;
      }

      // Unfocused background session (or bridge offline/disabled): mark unbound so queued bridge turns wait.
      if (!isFocused || !target) {
        this.#streams.markUnbound(sessionId);
        return;
      }

      // Focused session mirror (Feishu-triggered `feishu_control` delegation, Avatar auto turn,
      // or host retry of a `feishu-bridge-*` turn without a pre-enqueued sink).
      const preview = summarizePromptContent(event.data?.content);
      let prefix = '';
      if (origin === 'control') {
        prefix = preview ? `> 🎛️ **[总控派发]** ${preview}\n\n` : '> 🎛️ **[总控派发]**\n\n';
      } else if (origin === 'avatar') {
        prefix = '🤖 **[分身回合]**\n\n';
      }

      const sink = this.#createCardKitSink({
        sessionId,
        target,
        prefix,
        sessionTitle: this.#labelForSession(sessionId),
      });
      this.#streams.admitMirror(sessionId, {
        sink,
        requestId: rpcId || null,
        meta: { mirror: true, origin, sessionId },
      });
      return;
    }

    this.#streams.dispatchSessionEvent(session, event);
  }

  #resolveInteractionTarget(sessionOrId) {
    const session = sessionOrId && typeof sessionOrId === 'object' ? sessionOrId : null;
    const sessionId = session ? (session.id ?? session.sessionId ?? '') : (typeof sessionOrId === 'string' ? sessionOrId : '');
    if (!sessionId || !this.#channel) return null;
    const adminOpenId = this.#resolveAdminOpenId();
    if (!adminOpenId) return null;

    let sourceLabel = '';
    const hasFeishuTurn = Boolean(this.#streams.headTurn(sessionId));
    const avatarEntry = this.#avatarStore?.findChatBySession?.(sessionId);
    if (avatarEntry) {
      // Manual turns started in Web UI (incl. unfocused/Web-triggered control delegations and
      // post-restart manual turns identified by AvatarDispatcher) stay strictly on Web.
      const lastOrigin = this.#lastOriginBySession.get(sessionId);
      if (
        !hasFeishuTurn
        && (
          lastOrigin === 'web'
          || lastOrigin === 'control'
          || this.#avatarDispatcher?.isManualTurn?.(session ?? sessionId)
        )
      ) {
        return null;
      }
      sourceLabel = avatarEntry.title
        ? `飞书分身 · ${avatarEntry.title}`
        : `飞书分身 · ${avatarEntry.chatId.slice(-6)}`;
    } else if (hasFeishuTurn && this.#router?.isControlSession?.(sessionId)) {
      sourceLabel = this.#labelForSession(sessionId) || CONTROL_SESSION_TITLE;
    } else if (hasFeishuTurn) {
      const label = this.#labelForSession(sessionId);
      sourceLabel = label ? `遥控会话 · ${label}` : `遥控会话 · ${sessionId.slice(-6)}`;
    } else {
      return null;
    }

    return {
      chatId: cleanStr(this.#router?.adminChatId) || null,
      openId: adminOpenId,
      chatType: 'p2p',
      sourceLabel,
      allowTargetOpenId: true,
      sessionId,
      ...(avatarEntry ? { avatarChatId: avatarEntry.chatId } : {}),
    };
  }

  #isSuspendedAvatarAutoTurn(session) {
    const sessionId = session?.id;
    if (!sessionId) return false;
    const avatarEntry = this.#avatarStore?.findChatBySession?.(sessionId);
    if (!avatarEntry?.suspendedAt) return false;
    return !this.#avatarDispatcher?.isManualTurn?.(session);
  }

  /** Auto-reject/dismiss any already-pending approval/question cards for `sessionId`. */
  dismissSessionInteractions(sessionId) {
    if (!sessionId) return 0;
    return this.#interactions?.dismissSession?.(sessionId, { reason: 'suspended' }) ?? 0;
  }

  /** Handle DSH `approval/request` for focused Bridge, Control, and Avatar sessions. */
  handleApproval(request, next) {
    const session = request?.agent?.session;
    // Always suppress suspended Avatar auto turns even when Bot WS is offline.
    if (this.#isSuspendedAvatarAutoTurn(session)) {
      return Promise.resolve('rejected');
    }
    const target = this.#resolveInteractionTarget(session);
    if (!target) return next();
    return this.#interactions.approve(request, next, target);
  }

  /** Handle DSH `user-questions/request` for focused Bridge, Control, and Avatar sessions. */
  handleQuestion(request, next) {
    const session = request?.agent?.session;
    // Always suppress suspended Avatar auto turns even when Bot WS is offline.
    if (this.#isSuspendedAvatarAutoTurn(session)) {
      return Promise.reject(createQuestionAbortedError('当前飞书分身会话已挂起，已自动取消提问。'));
    }
    const target = this.#resolveInteractionTarget(session);
    if (!target) return next();
    return this.#interactions.ask(request, next, target);
  }
}
