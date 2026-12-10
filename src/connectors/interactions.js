/**
 * Card 2.0 interactive approvals and structured form questions.
 *
 * Design highlights:
 * - `handleCardTrigger()` builds `{ toast, card }` / close descriptors synchronously while
 *   `BotConnector` immediately ACKs the WS callback and patches/closes the card asynchronously
 *   right after ACK to avoid flash-and-revert and 3s timeouts.
 * - Supports single-choice button questions AND Card 2.0 native `form`
 *   (multi-select dropdown + free-text input) for rich user-questions.
 * - Races cleanly with DSH Web UI; if Web UI resolves first, updates the card once asynchronously.
 * - Strictly card-callback only (no fragile plain-text regex interception).
 */
import { randomUUID } from 'node:crypto';
import { CARD_PADDING, sanitizeRichMarkdown } from '../core/card-builder.js';

const DEFAULT_TIMEOUT_MS = 10 * 60_000;

/** Build a cross-module error matching DSH `UserQuestionService` `restoreUserQuestionError()`. */
export function createQuestionAbortedError(message = 'Cancelled') {
  return Object.assign(new Error(message), {
    name: 'UserQuestionError',
    code: 'ASK_ABORTED',
  });
}

function resolveApprovalHostKey(request) {
  const session = request?.agent?.session;
  const sessionId = session?.id;
  if (!sessionId) return null;
  const events = typeof session.snapshotEvents === 'function' ? session.snapshotEvents() : session.events;
  if (!Array.isArray(events)) return null;
  const decided = new Set();
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const evt = events[i];
    if (evt?.type === 'approval/decided') decided.add(evt.data?.id);
    if (
      evt?.type === 'approval/asked'
      && evt.data?.id
      && !decided.has(evt.data.id)
      && (request.callId ?? null) === (evt.data.callId ?? null)
    ) {
      return `${sessionId}:${evt.data.id}`;
    }
  }
  return null;
}

function toastResp(content, type = 'info', card = null) {
  return {
    toast: { type, content },
    ...(card ? { card: { type: 'raw', data: card } } : {}),
  };
}

const VALID_TEXT_TAG_COLORS = new Set([
  'neutral', 'blue', 'turquoise', 'lime', 'orange', 'violet',
  'indigo', 'wathet', 'green', 'yellow', 'red', 'purple', 'carmine',
]);
const AVATAR_FILTER_KEYS = new Set(['all', 'group', 'p2p', 'suspended']);
const DEFAULT_PAGE_SIZE = 8;
const ROW_LEFT_PADDING = '6px 6px 6px 10px';
const ROW_RIGHT_PADDING = '6px 10px 6px 4px';

/** Escape angle brackets and newlines so dynamic names/titles cannot corrupt Card 2.0 XML tags. */
function escCardMd(value) {
  return String(value ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/</g, '＜')
    .replace(/>/g, '＞')
    .trim();
}

function safeTagColor(color) {
  return VALID_TEXT_TAG_COLORS.has(color) ? color : 'neutral';
}

function headerTag(content, color = 'neutral') {
  return {
    tag: 'text_tag',
    text: { tag: 'plain_text', content: String(content) },
    color: safeTagColor(color),
  };
}

function formatCardTitle(botName, typeLabel) {
  const prefix = typeof botName === 'string' && botName.trim() ? botName.trim() : '飞书遥控';
  return `${prefix} · ${typeLabel}`;
}

function clipTag(text, maxLen = 16) {
  const s = String(text ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (!s) return '';
  return s.length > maxLen ? `${s.slice(0, maxLen - 1)}…` : s;
}

function shortOpenId(id) {
  const s = String(id ?? '').trim();
  if (!s) return '';
  return s.length > 14 ? `${s.slice(0, 7)}…${s.slice(-4)}` : s;
}

function pathBasename(p) {
  const s = typeof p === 'string' ? p.trim() : '';
  return s ? (s.split('/').filter(Boolean).pop() || s) : '';
}

function normalizeModelEntries(models) {
  return (Array.isArray(models) ? models : [])
    .filter((m) => m?.provider && (m.model || m.id))
    .map((m) => {
      const model = m.model ?? m.id;
      return {
        provider: m.provider,
        model,
        key: `${m.provider}::${model}`,
        label: m.label || `${m.provider} / ${model}`,
        reasoning: m.reasoning ?? null,
      };
    });
}

function selectModelOptions(normalizedModels, pinnedModel, limit = 100) {
  const items = normalizedModels.slice(0, limit);
  const pinnedKey = pinnedModel?.provider && pinnedModel?.model
    ? `${pinnedModel.provider}::${pinnedModel.model}`
    : '';
  if (pinnedKey && !items.some((m) => m.key === pinnedKey)) {
    items.unshift({
      provider: pinnedModel.provider,
      model: pinnedModel.model,
      key: pinnedKey,
      label: `${pinnedModel.provider} / ${pinnedModel.model}`,
      reasoning: null,
    });
  }
  return items.map((m) => ({ value: m.key, label: m.label }));
}

function toSelectablePermissions(permissionPresets) {
  return (Array.isArray(permissionPresets) ? permissionPresets : [])
    .filter((p) => p && typeof p.value === 'string' && p.value && p.value !== 'custom')
    .map((p) => ({
      value: p.value,
      label: String(p.name || p.label || p.value).trim(),
    }));
}

/** Compact single-row Card 2.0 `form` with a full-width `input` and an inline submit button. */
function inlineInputForm({
  formName,
  inputName,
  placeholder,
  defaultValue = '',
  buttonName,
  buttonLabel,
  buttonType = 'primary_filled',
  value,
}) {
  return {
    tag: 'form',
    name: formName,
    elements: [
      {
        tag: 'column_set',
        flex_mode: 'none',
        horizontal_spacing: 'medium',
        columns: [
          {
            tag: 'column',
            width: 'weighted',
            weight: 4,
            vertical_align: 'center',
            elements: [
              {
                tag: 'input',
                name: inputName,
                width: 'fill',
                placeholder: { tag: 'plain_text', content: placeholder },
                ...(defaultValue ? { default_value: defaultValue } : {}),
              },
            ],
          },
          {
            tag: 'column',
            width: 'auto',
            vertical_align: 'center',
            elements: [
              {
                tag: 'button',
                name: buttonName,
                text: { tag: 'plain_text', content: buttonLabel },
                type: buttonType,
                size: 'small',
                action_type: 'form_submit',
                value: { n: nextButtonNonce(), ...value },
              },
            ],
          },
        ],
      },
    ],
  };
}

function inlineTag(content, color = 'neutral') {
  return `<text_tag color='${safeTagColor(color)}'>${escCardMd(content)}</text_tag>`;
}

function noticeBanner(notice) {
  return {
    tag: 'column_set',
    flex_mode: 'stretch',
    background_style: 'grey',
    columns: [
      {
        tag: 'column',
        width: 'weighted',
        weight: 1,
        padding: '6px 12px 6px 12px',
        elements: [{ tag: 'markdown', content: String(notice) }],
      },
    ],
  };
}

function summarizeApprovalArgs(request, sourceLabel = '') {
  const lines = [];
  if (sourceLabel) lines.push(`**来源**：${escCardMd(sourceLabel)}`);
  lines.push(`**工具**：\`${escCardMd(request.toolName ?? 'unknown')}\``);
  if (request.reason) lines.push(`**说明**：${escCardMd(request.reason)}`);
  if (request.input && typeof request.input === 'object') {
    const preview = JSON.stringify(request.input);
    const clipped = preview.length > 360 ? `${preview.slice(0, 360)}…` : preview;
    lines.push(`**参数**：\`${escCardMd(clipped)}\``);
  }
  return lines.join('\n');
}

let buttonNonceSeq = 0;

/**
 * Generate a short unique nonce prefixed onto every rendered button's `value` so
 * `@larksuiteoapi/node-sdk`'s 5-minute `seenCache` dedup key (`value` sliced to 128 chars)
 * still deduplicates network retries of the SAME click while never dropping subsequent
 * clicks after a card re-render (e.g. next -> prev -> next, repeated refresh/toggle).
 */
function nextButtonNonce() {
  buttonNonceSeq = (buttonNonceSeq + 1) % 1_000_000;
  return `${Date.now().toString(36).slice(-4)}${buttonNonceSeq.toString(36)}`;
}

function cardButton(label, value, type = 'default', { size = 'small', disabled = false, width = '' } = {}) {
  const payload = (value && typeof value === 'object' && !Array.isArray(value))
    ? { n: nextButtonNonce(), ...value }
    : value;
  return {
    tag: 'button',
    text: { tag: 'plain_text', content: label },
    type,
    ...(size ? { size } : {}),
    ...(width ? { width } : {}),
    ...(disabled ? { disabled: true } : {}),
    value: payload,
  };
}

function cardSelect({ name, placeholder, options, initialOption = '', value, width = 'fill', disabled = false }) {
  const payload = (value && typeof value === 'object' && !Array.isArray(value))
    ? { n: nextButtonNonce(), ...value }
    : value;
  const safeOptions = (Array.isArray(options) ? options : [])
    .filter((o) => o && typeof o.value === 'string' && o.value)
    .map((o) => {
      const rawLabel = String(o.label ?? o.value).replace(/[\r\n]+/g, ' ').trim();
      const clipped = rawLabel.length > 72 ? `${rawLabel.slice(0, 71)}…` : rawLabel;
      return {
        text: { tag: 'plain_text', content: clipped || o.value },
        value: o.value,
      };
    });
  const hasInitial = Boolean(initialOption && safeOptions.some((o) => o.value === initialOption));
  return {
    tag: 'select_static',
    name,
    width,
    placeholder: { tag: 'plain_text', content: placeholder || '请选择' },
    ...(hasInitial ? { initial_option: initialOption } : {}),
    ...(disabled ? { disabled: true } : {}),
    options: safeOptions,
    behaviors: [
      {
        type: 'callback',
        value: payload,
      },
    ],
  };
}

function buttonRow(buttons, { horizontalSpacing = 'medium' } = {}) {
  return {
    tag: 'column_set',
    flex_mode: 'none',
    horizontal_spacing: horizontalSpacing,
    columns: buttons.map((b) => ({
      tag: 'column',
      width: 'auto',
      vertical_align: 'center',
      elements: [b],
    })),
  };
}

/** Equal-width multi-column row where every button fills its own balanced column. */
function equalButtonRow(buttons, { horizontalSpacing = 'medium' } = {}) {
  return {
    tag: 'column_set',
    flex_mode: 'none',
    horizontal_spacing: horizontalSpacing,
    columns: buttons.map((b) => ({
      tag: 'column',
      width: 'weighted',
      weight: 1,
      vertical_align: 'center',
      elements: [{ ...b, width: 'fill' }],
    })),
  };
}

/** Consistent 2-column form row (`label：` on left weight 1, control on right weight 4). */
function labeledRow(label, controlElement) {
  return {
    tag: 'column_set',
    flex_mode: 'none',
    horizontal_spacing: 'medium',
    columns: [
      {
        tag: 'column',
        width: 'weighted',
        weight: 1,
        vertical_align: 'center',
        elements: [{ tag: 'markdown', content: `**${label}：**` }],
      },
      {
        tag: 'column',
        width: 'weighted',
        weight: 4,
        vertical_align: 'center',
        elements: [controlElement],
      },
    ],
  };
}

function closeCardButton(label, { type = 'text', width = '' } = {}) {
  return cardButton(
    '关闭',
    { kind: 'bridge_action', op: 'close_card', ...(label ? { label } : {}) },
    type,
    { size: 'small', width },
  );
}

/**
 * Shared equal-column navigation bar for the 2 top-level menu views:
 * `[ 会话 ] [ 分身 ] [ 关闭 ]`.
 * Active tab is highlighted with `primary_filled` (clicking it also reloads in place).
 */
function buildMenuNavRow(activeTab, { botName = '', closeLabel = '', refreshValue = null } = {}) {
  const tabs = [
    { key: 'sessions', label: '会话', value: { kind: 'bridge_action', op: 'list_sessions' } },
    { key: 'avatar', label: '分身', value: { kind: 'bridge_action', op: 'avatar_status' } },
  ];
  const buttons = tabs.map((t) => cardButton(
    t.label,
    t.key === activeTab && refreshValue ? refreshValue : t.value,
    t.key === activeTab ? 'primary_filled' : 'default',
    { size: 'small' },
  ));
  buttons.push(closeCardButton(closeLabel || formatCardTitle(botName, '菜单'), { type: 'default' }));
  return equalButtonRow(buttons, { horizontalSpacing: 'medium' });
}

function chatActivityMs(c) {
  const candidates = [c?.lastActivityAt, c?.lastMessageAt, c?.lastDispatchAt, c?.lastDispatchedAt, c?.updatedAt];
  for (const v of candidates) {
    if (v == null) continue;
    const n = typeof v === 'number' ? v : Number(new Date(v));
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
}

function clampPageSize(pageSize, fallback = DEFAULT_PAGE_SIZE) {
  const n = Math.trunc(Number(pageSize));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 20) : fallback;
}

function clampPage(page, totalPages) {
  const n = Math.trunc(Number(page));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(n, Math.max(0, totalPages - 1));
}

const ROW_ALT_STYLES = ['blue-50', 'grey-50'];

function stripedRow(contentMd, actionElement, idx = 0) {
  return {
    tag: 'column_set',
    flex_mode: 'none',
    horizontal_spacing: 'small',
    background_style: ROW_ALT_STYLES[idx % ROW_ALT_STYLES.length],
    columns: [
      {
        tag: 'column',
        width: 'weighted',
        weight: 4,
        vertical_align: 'center',
        padding: ROW_LEFT_PADDING,
        elements: [{ tag: 'markdown', content: contentMd }],
      },
      {
        tag: 'column',
        width: 'auto',
        vertical_align: 'center',
        padding: ROW_RIGHT_PADDING,
        elements: [actionElement],
      },
    ],
  };
}

function formatCompactTime(ms) {
  if (!ms || ms <= 0) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatGroupMode(mode) {
  if (mode === 'mention') return '仅@我';
  if (mode === 'keyword') return '关键词';
  if (mode === 'all') return '全量';
  return '';
}

function buildPagerRow({ safePage, totalPages, totalItems, prevValue, nextValue }) {
  return {
    tag: 'column_set',
    flex_mode: 'none',
    horizontal_spacing: 'medium',
    margin: '4px 0px 4px 0px',
    columns: [
      {
        tag: 'column',
        width: 'auto',
        vertical_align: 'center',
        elements: [cardButton('◀ 上一页', prevValue, 'default', { size: 'tiny', disabled: safePage <= 0 })],
      },
      {
        tag: 'column',
        width: 'weighted',
        weight: 1,
        vertical_align: 'center',
        elements: [{
          tag: 'markdown',
          text_align: 'center',
          content: `<font color='grey'>第 ${safePage + 1} / ${totalPages} 页 · 共 ${totalItems} 个</font>`,
        }],
      },
      {
        tag: 'column',
        width: 'auto',
        vertical_align: 'center',
        elements: [cardButton('下一页 ▶', nextValue, 'default', { size: 'tiny', disabled: safePage >= totalPages - 1 })],
      },
    ],
  };
}

/** Build a compact grey Card 2.0 used as fallback when recalling a closed card fails. */
export function buildClosedCard(title = '交互卡片 · 已关闭') {
  return {
    schema: '2.0',
    config: { update_multi: true, wide_screen_mode: true },
    header: {
      template: 'grey',
      padding: CARD_PADDING,
      title: { tag: 'plain_text', content: (typeof title === 'string' && title.trim()) ? title.trim() : '交互卡片 · 已关闭' },
      text_tag_list: [headerTag('已关闭', 'neutral')],
    },
    body: {
      padding: CARD_PADDING,
      elements: [
        { tag: 'markdown', content: '<font color=\'grey\'>该卡片已关闭。</font>' },
      ],
    },
  };
}

function avatarQuickActionButtons({ sessionId = '', chatId = '', suspendLabel = '挂起接管', includeSuspend = true, size = 'tiny' } = {}) {
  const buttons = [];
  if (sessionId || chatId) {
    buttons.push(cardButton(
      '切入会话',
      { kind: 'bridge_action', op: 'av_card_focus', sessionId: sessionId || '', chatId: chatId || '' },
      'default',
      { size },
    ));
  }
  if (includeSuspend && chatId) {
    buttons.push(cardButton(
      suspendLabel,
      { kind: 'bridge_action', op: 'av_card_suspend', chatId, sessionId: sessionId || '' },
      'default',
      { size },
    ));
  }
  return buttons;
}

/** Build an interactive Card 2.0 handover notification pushed to the admin Bot DM. */
export function buildAvatarHandoverCard({
  id = '',
  botName = '',
  chatId = '',
  sessionId = '',
  chatTitle = '',
  title = '',
  content = '',
  fields = [],
  suggestedReply = '',
  resolved = null,
} = {}) {
  const isReplied = resolved?.kind === 'replied';
  const headerTemplate = resolved ? (isReplied ? 'green' : 'grey') : 'orange';
  const statusTag = resolved
    ? (isReplied ? headerTag('已按建议回复', 'green') : headerTag('已挂起', 'neutral'))
    : headerTag('待处理', 'orange');
  const cardTitle = formatCardTitle(botName, '分身转交');
  const sourceText = chatTitle || (chatId ? `会话 ${chatId.slice(-6)}` : '');
  const elements = [];

  const metaLines = [];
  if (sourceText) metaLines.push(`**来源**：${escCardMd(sourceText)}`);
  if (title) metaLines.push(`**事项**：${escCardMd(title)}`);
  if (metaLines.length > 0) {
    elements.push({ tag: 'markdown', content: metaLines.join('\n') });
  }
  if (content) {
    elements.push({ tag: 'markdown', content: sanitizeRichMarkdown(String(content).trim()) });
  }
  const safeFields = Array.isArray(fields)
    ? fields
      .filter((f) => f && typeof f.label === 'string' && f.label.trim() && f.value !== undefined)
      .slice(0, 12)
    : [];
  if (safeFields.length > 0) {
    elements.push({
      tag: 'markdown',
      content: safeFields.map((f) => `**${escCardMd(f.label)}**：${sanitizeRichMarkdown(String(f.value ?? '').trim())}`).join('\n'),
    });
  }
  const replyText = typeof suggestedReply === 'string' ? suggestedReply.trim() : '';
  if (replyText) {
    elements.push({
      tag: 'column_set',
      flex_mode: 'none',
      background_style: 'grey-50',
      margin: '4px 0px 4px 0px',
      columns: [{
        tag: 'column',
        width: 'weighted',
        weight: 1,
        padding: '8px 10px 8px 10px',
        elements: [{
          tag: 'markdown',
          content: `**建议回复**\n${sanitizeRichMarkdown(replyText)}`,
        }],
      }],
    });
  }

  if (resolved) {
    elements.push({ tag: 'markdown', content: `---\n${resolved.text}` });
    elements.push(buttonRow([
      ...avatarQuickActionButtons({ sessionId, chatId, includeSuspend: false, size: 'small' }),
      closeCardButton(cardTitle),
    ]));
  } else {
    const buttons = [];
    if (replyText && id && chatId) {
      buttons.push(cardButton(
        '按建议回复',
        { kind: 'bridge_action', op: 'av_handover_reply', handoverId: id, chatId, sessionId: sessionId || '' },
        'primary_filled',
        { size: 'small' },
      ));
    }
    if (sessionId || chatId) {
      buttons.push(cardButton(
        '切入会话',
        { kind: 'bridge_action', op: 'av_card_focus', sessionId: sessionId || '', chatId: chatId || '' },
        buttons.length === 0 ? 'primary_filled' : 'default',
        { size: 'small' },
      ));
    }
    if (chatId) {
      buttons.push(cardButton(
        '挂起接管',
        { kind: 'bridge_action', op: 'av_card_suspend', chatId, sessionId: sessionId || '', ...(id ? { handoverId: id } : {}) },
        'default',
        { size: 'small' },
      ));
    }
    buttons.push(closeCardButton(cardTitle));
    elements.push(buttonRow(buttons));
  }

  return {
    schema: '2.0',
    config: { update_multi: true, wide_screen_mode: true },
    header: {
      template: headerTemplate,
      padding: CARD_PADDING,
      title: { tag: 'plain_text', content: cardTitle },
      ...(sourceText ? { subtitle: { tag: 'plain_text', content: `飞书分身 · ${sourceText}` } } : {}),
      text_tag_list: [statusTag],
    },
    body: { padding: CARD_PADDING, elements },
  };
}

export function buildApprovalCard({ id, request, sourceLabel = '', resolved = null, botName = '', sessionId = '', avatarChatId = '' }) {
  const headerTemplate = resolved
    ? (resolved.approved ? 'green' : 'grey')
    : 'orange';
  const statusTag = resolved
    ? (resolved.approved
      ? headerTag('已批准', 'green')
      : headerTag(resolved.rejected ? '已拒绝' : '已取消', 'neutral'))
    : headerTag('待审批', 'orange');
  const elements = [
    { tag: 'markdown', content: summarizeApprovalArgs(request, sourceLabel) },
  ];

  if (resolved) {
    elements.push({
      tag: 'markdown',
      content: `---\n${resolved.text}`,
    });
    const resolvedButtons = avatarChatId
      ? avatarQuickActionButtons({ sessionId, chatId: avatarChatId, includeSuspend: false, size: 'small' })
      : [];
    resolvedButtons.push(closeCardButton(formatCardTitle(botName, '工具审批')));
    elements.push(buttonRow(resolvedButtons));
  } else {
    elements.push(buttonRow([
      cardButton('批准一次', { kind: 'approval', id, decision: 'allowed-once' }, 'primary_filled', { size: 'small' }),
      cardButton('拒绝', { kind: 'approval', id, decision: 'rejected' }, 'danger', { size: 'small' }),
      cardButton('关闭', { kind: 'approval', id, decision: 'close' }, 'text', { size: 'small' }),
    ]));
    if (avatarChatId) {
      elements.push(buttonRow(avatarQuickActionButtons({ sessionId, chatId: avatarChatId, suspendLabel: '挂起并拒绝' })));
    }
  }

  return {
    schema: '2.0',
    config: { update_multi: true, wide_screen_mode: true },
    header: {
      template: headerTemplate,
      padding: CARD_PADDING,
      title: { tag: 'plain_text', content: formatCardTitle(botName, '工具审批') },
      ...(sourceLabel ? { subtitle: { tag: 'plain_text', content: String(sourceLabel) } } : {}),
      text_tag_list: [statusTag],
    },
    body: { padding: CARD_PADDING, elements },
  };
}

export function buildQuestionCard({ id, questions, sourceLabel = '', resolved = null, botName = '', sessionId = '', avatarChatId = '' }) {
  const isSingleSimple = questions.length === 1
    && questions[0].multiSelect !== true
    && Array.isArray(questions[0].options)
    && questions[0].options.length > 0
    && questions[0].options.length <= 6;

  const elements = [];
  if (sourceLabel) {
    elements.push({ tag: 'markdown', content: `**来源**：${escCardMd(sourceLabel)}` });
  }

  if (resolved) {
    for (const q of questions) {
      elements.push({ tag: 'markdown', content: `**${escCardMd(q.question ?? q.header ?? '问题')}**` });
    }
    elements.push({ tag: 'markdown', content: `---\n${resolved.text}` });
    const resolvedButtons = avatarChatId
      ? avatarQuickActionButtons({ sessionId, chatId: avatarChatId, includeSuspend: false, size: 'small' })
      : [];
    resolvedButtons.push(closeCardButton(formatCardTitle(botName, '需要确认')));
    elements.push(buttonRow(resolvedButtons));
  } else if (isSingleSimple) {
    const q = questions[0];
    elements.push({ tag: 'markdown', content: `**${escCardMd(q.question ?? q.header ?? '请选择')}**` });
    const buttons = q.options.map((opt, idx) => cardButton(
      opt.label ?? String(opt),
      { kind: 'question_pick', id, qIndex: 0, optIndex: idx },
      idx === 0 ? 'primary_filled' : 'default',
      { size: 'small' },
    ));
    buttons.push(cardButton('关闭', { kind: 'question_close', id }, 'text', { size: 'small' }));
    elements.push(buttonRow(buttons));
    if (avatarChatId) {
      elements.push(buttonRow(avatarQuickActionButtons({ sessionId, chatId: avatarChatId, suspendLabel: '挂起并取消' })));
    }
  } else {
    // Rich Card 2.0 Form supporting multi-question, multi-select, and free-text answers
    const formElements = [];
    questions.forEach((q, idx) => {
      const fieldName = `q_${idx}`;
      formElements.push({ tag: 'markdown', content: `**${idx + 1}. ${escCardMd(q.question ?? q.header ?? '请回答')}**` });
      if (Array.isArray(q.options) && q.options.length > 0) {
        formElements.push({
          tag: q.multiSelect ? 'multi_select_static' : 'select_static',
          name: fieldName,
          placeholder: { tag: 'plain_text', content: q.multiSelect ? '可多选' : '请选择一项' },
          options: q.options.map((opt) => ({
            text: { tag: 'plain_text', content: opt.label ?? String(opt) },
            value: opt.label ?? String(opt),
          })),
        });
      } else {
        formElements.push({
          tag: 'input',
          name: fieldName,
          placeholder: { tag: 'plain_text', content: '请输入回复内容' },
        });
      }
    });
    formElements.push({
      tag: 'button',
      name: 'submit_btn',
      text: { tag: 'plain_text', content: '提交回答' },
      type: 'primary_filled',
      size: 'small',
      action_type: 'form_submit',
      value: { kind: 'question_form', id },
    });
    elements.push({
      tag: 'form',
      name: `form_${id.slice(0, 8)}`,
      elements: formElements,
    });
    // Placed outside the form so dismissing or switching sessions never triggers form validation.
    const footerButtons = avatarChatId
      ? avatarQuickActionButtons({ sessionId, chatId: avatarChatId, suspendLabel: '挂起并取消' })
      : [];
    footerButtons.push(cardButton('关闭', { kind: 'question_close', id }, 'text', { size: 'small' }));
    elements.push(buttonRow(footerButtons));
  }

  const qTag = resolved
    ? (resolved.cancelled ? headerTag('已取消', 'neutral') : headerTag('已回答', 'green'))
    : headerTag('待确认', 'blue');

  return {
    schema: '2.0',
    config: { update_multi: true, wide_screen_mode: true },
    header: {
      template: resolved ? (resolved.cancelled ? 'grey' : 'green') : 'blue',
      padding: CARD_PADDING,
      title: {
        tag: 'plain_text',
        content: formatCardTitle(botName, '需要确认'),
      },
      ...(sourceLabel ? { subtitle: { tag: 'plain_text', content: String(sourceLabel) } } : {}),
      text_tag_list: [qTag],
    },
    body: { padding: CARD_PADDING, elements },
  };
}

/** Build the unified Card 2.0 session manager & focused-session settings card (`/会话`). */
export function buildSessionSwitcherCard({
  botName = '',
  adminName = '',
  adminOpenId = '',
  busyMode = 'queue',
  reactionEnabled = true,
  sessions = [],
  activeSessionId = null,
  activeConfig = null,
  query = '',
  includeArchived = false,
  page = 0,
  pageSize = DEFAULT_PAGE_SIZE,
  notice = '',
} = {}) {
  const list = Array.isArray(sessions) ? sessions : [];
  const safeSize = clampPageSize(pageSize);
  const totalPages = Math.max(1, Math.ceil(list.length / safeSize));
  const safePage = clampPage(page, totalPages);
  const start = safePage * safeSize;
  const shown = list.slice(start, start + safeSize);
  const cleanQuery = typeof query === 'string' ? query.trim() : '';
  const isSteer = busyMode === 'steer';
  const listState = {
    ...(cleanQuery ? { query: cleanQuery } : {}),
    ...(includeArchived ? { includeArchived: true } : {}),
    page: safePage,
  };

  const elements = [];
  if (notice) {
    elements.push(noticeBanner(notice));
  }

  const activeItem = list.find((s) => s.sessionId === activeSessionId);
  const focusedSid = String(activeConfig?.sessionId || activeSessionId || '');
  const focusedIsControl = activeConfig?.isControl ?? activeItem?.isControl === true;
  const focusedRunning = activeConfig?.running ?? activeItem?.running === true;
  const focusedPlanActive = activeConfig?.planActive === true;

  // 1-3. Inline settings rows for the currently focused session (all compact dropdown rows, no extra pills)
  if (activeConfig && focusedSid) {
    const curModel = activeConfig.currentModel;
    const defModel = activeConfig.defaultModel;
    const effectiveModel = curModel?.provider && curModel?.model
      ? curModel
      : (defModel?.provider && defModel?.model ? defModel : null);
    const currentModelKey = effectiveModel ? `${effectiveModel.provider}::${effectiveModel.model}` : '';
    const currentEffort = String(curModel?.reasoningEffort ?? effectiveModel?.reasoningEffort ?? '').trim();

    const normalizedModels = normalizeModelEntries(activeConfig.models);
    const targetModel = normalizedModels.find((m) => m.key === currentModelKey) ?? null;
    const modelOpts = selectModelOptions(normalizedModels, effectiveModel, 100);

    // Row 1: 模型
    elements.push(labeledRow(
      '模型',
      modelOpts.length > 0
        ? cardSelect({
          name: 'session_model',
          placeholder: '选择模型',
          initialOption: currentModelKey,
          options: modelOpts,
          value: { kind: 'bridge_action', op: 'session_set_model', sessionId: focusedSid, ...listState },
        })
        : { tag: 'markdown', content: '<font color=\'grey\'>暂无可用模型</font>' },
    ));

    // Row 2: 思考强度
    const effortChoices = resolveEffortChoices(targetModel);
    const matchedEffort = effortChoices.find((e) => e.value.toLowerCase() === currentEffort.toLowerCase());
    elements.push(labeledRow(
      '思考强度',
      effortChoices.length > 0
        ? cardSelect({
          name: 'session_effort',
          placeholder: '跟随默认',
          initialOption: matchedEffort ? matchedEffort.value : '',
          disabled: !effectiveModel,
          options: effortChoices,
          value: { kind: 'bridge_action', op: 'session_set_effort', sessionId: focusedSid, ...listState },
        })
        : { tag: 'markdown', content: '<font color=\'grey\'>不支持调节</font>' },
    ));

    // Row 3: 权限档位
    const currentPermission = String(activeConfig.currentPermission ?? '').trim();
    const selectablePerms = toSelectablePermissions(activeConfig.permissionPresets);
    elements.push(labeledRow(
      '权限档位',
      selectablePerms.length > 0
        ? cardSelect({
          name: 'session_permission',
          placeholder: currentPermission === 'custom' ? '自定义 (custom)' : '选择权限档位',
          initialOption: currentPermission !== 'custom' ? currentPermission : '',
          options: selectablePerms,
          value: { kind: 'bridge_action', op: 'session_set_permission', sessionId: focusedSid, ...listState },
        })
        : { tag: 'markdown', content: '<font color=\'grey\'>暂无可选权限档位</font>' },
    ));
  }

  // Row 4: 会话控制
  const ctrlButtons = [
    cardButton('+ 新建会话', { kind: 'bridge_action', op: 'new_session' }, 'primary_filled', { size: 'small' }),
    cardButton(
      isSteer ? '繁忙：引导' : '繁忙：排队',
      { kind: 'bridge_action', op: 'bridge_busy_toggle', busyMode: isSteer ? 'queue' : 'steer', ...listState },
      'default',
      { size: 'small' },
    ),
    cardButton(
      reactionEnabled ? '表情：开' : '表情：关',
      { kind: 'bridge_action', op: 'bridge_reaction_toggle', enabled: !reactionEnabled, ...listState },
      'default',
      { size: 'small' },
    ),
  ];
  if (focusedSid && !focusedIsControl && activeConfig) {
    ctrlButtons.push(cardButton(
      focusedPlanActive ? '计划：开' : '计划：关',
      { kind: 'bridge_action', op: 'session_toggle_plan', sessionId: focusedSid, enabled: !focusedPlanActive, ...listState },
      focusedPlanActive ? 'primary' : 'default',
      { size: 'small' },
    ));
  }
  if (focusedSid && !focusedIsControl) {
    ctrlButtons.push(cardButton('回总控', { kind: 'bridge_action', op: 'home', ...listState }, 'default', { size: 'small' }));
  }
  if (focusedSid && focusedRunning) {
    ctrlButtons.push(cardButton('停止', { kind: 'bridge_action', op: 'stop', sessionId: focusedSid, ...listState }, 'danger', { size: 'small' }));
  }
  elements.push(labeledRow('会话控制', equalButtonRow(ctrlButtons, { horizontalSpacing: 'small' })));

  elements.push({ tag: 'hr' });

  // 3. Paginated session list (alternating 2-color rounded single-line rows)
  if (shown.length === 0) {
    elements.push({ tag: 'markdown', content: '<font color=\'grey\'>暂无匹配的会话。</font>' });
  } else {
    shown.forEach((s, idx) => {
      const globalIdx = start + idx + 1;
      const pills = [];
      const wsTag = (typeof s.workspaceLabel === 'string' && s.workspaceLabel.trim()) || pathBasename(s.cwd);
      if (wsTag) pills.push(inlineTag(clipTag(wsTag, 18), 'neutral'));
      if (s.sessionId === activeSessionId) pills.push(inlineTag('当前焦点', 'blue'));
      if (s.isControl) pills.push(inlineTag('总控', 'green'));
      if (s.isAvatar) {
        pills.push(inlineTag('分身', 'turquoise'));
        if (s.avatarSuspended) pills.push(inlineTag('已挂起', 'orange'));
      }
      if (s.running) pills.push(inlineTag('运行中', 'wathet'));
      if (s.archived) pills.push(inlineTag('已归档', 'neutral'));
      const pillStr = pills.length ? ` ${pills.join(' ')}` : '';
      const safeTitle = escCardMd(s.title || s.sessionId);
      const label = `**${globalIdx}. ${safeTitle}**${pillStr}`;
      const isFocused = s.sessionId === activeSessionId;
      const actionEl = s.archived
        ? { tag: 'markdown', content: '<font color=\'grey\'>已归档</font>' }
        : cardButton(
          isFocused ? '当前' : '切换',
          { kind: 'bridge_action', op: 'focus', sessionId: s.sessionId, ...listState },
          isFocused ? 'primary_text' : 'text',
          { size: 'small', disabled: isFocused },
        );
      elements.push(stripedRow(label, actionEl, idx));
    });
  }

  if (totalPages > 1) {
    elements.push(buildPagerRow({
      safePage,
      totalPages,
      totalItems: list.length,
      prevValue: { kind: 'bridge_action', op: 'list_sessions', ...listState, page: Math.max(0, safePage - 1), paging: true },
      nextValue: { kind: 'bridge_action', op: 'list_sessions', ...listState, page: Math.min(totalPages - 1, safePage + 1), paging: true },
    }));
  }

  elements.push({ tag: 'hr' });
  elements.push(buildMenuNavRow('sessions', {
    botName,
    closeLabel: formatCardTitle(botName, '会话管理'),
    refreshValue: { kind: 'bridge_action', op: 'list_sessions', ...listState },
  }));

  // Header tags (<= 3): workspace first, then focused session name, then count/filter (fallback to admin name)
  const focusedWs = (typeof activeConfig?.workspaceLabel === 'string' && activeConfig.workspaceLabel.trim())
    || (typeof activeItem?.workspaceLabel === 'string' && activeItem.workspaceLabel.trim())
    || '';
  const focusedTitle = (typeof activeConfig?.title === 'string' && activeConfig.title.trim())
    || (typeof activeItem?.title === 'string' && activeItem.title.trim())
    || '';
  const headerTags = [];
  if (focusedWs) headerTags.push(headerTag(clipTag(focusedWs, 16), 'neutral'));
  if (focusedTitle) headerTags.push(headerTag(clipTag(focusedTitle, 14), focusedIsControl ? 'green' : 'blue'));
  if (cleanQuery && headerTags.length < 3) headerTags.push(headerTag(clipTag(`筛选:${cleanQuery}`, 12), 'turquoise'));
  if (includeArchived && headerTags.length < 3) headerTags.push(headerTag('含归档', 'neutral'));
  if (headerTags.length < 3) headerTags.push(headerTag(`${list.length} 个`, 'blue'));
  const resolvedAdmin = clipTag(
    (typeof adminName === 'string' && adminName.trim()) || shortOpenId(adminOpenId),
    16,
  );
  if (resolvedAdmin && headerTags.length < 3) {
    headerTags.push(headerTag(resolvedAdmin, 'neutral'));
  }

  return {
    schema: '2.0',
    config: { update_multi: true, wide_screen_mode: true },
    header: {
      template: 'blue',
      padding: CARD_PADDING,
      title: { tag: 'plain_text', content: formatCardTitle(botName, '会话管理') },
      text_tag_list: headerTags.slice(0, 3),
    },
    body: { padding: CARD_PADDING, elements },
  };
}

const DEFAULT_EFFORT_OPTIONS = [
  { value: 'off', label: '关闭' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
  { value: 'max', label: '最高' },
];

const EFFORT_ZH_LABELS = {
  off: '关闭',
  none: '关闭',
  minimal: '极低',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '超高',
  max: '最高',
};

function formatEffortLabel(value, fallbackLabel = '') {
  const key = String(value ?? '').trim().toLowerCase();
  if (EFFORT_ZH_LABELS[key]) return EFFORT_ZH_LABELS[key];
  return String(fallbackLabel || value || '').trim();
}

function resolveEffortChoices(targetModel) {
  const r = targetModel?.reasoning;
  if (r === false || r?.supported === false) return [];
  const rawEfforts = r?.efforts;
  if (Array.isArray(rawEfforts) && rawEfforts.length > 0) {
    return rawEfforts
      .map((e) => {
        const value = typeof e === 'string' ? e : String(e?.id ?? e?.value ?? '').trim();
        if (!value) return null;
        const rawLabel = typeof e === 'string' ? e : (e?.label || e?.name || value);
        return { value, label: formatEffortLabel(value, rawLabel) };
      })
      .filter(Boolean);
  }
  return DEFAULT_EFFORT_OPTIONS;
}

export const NEW_SESSION_DEFAULT_SENTINEL = '__default__';

function renderDefaultOrChoices({
  elements,
  label,
  tagText,
  tagColor,
  field,
  selectName,
  placeholder,
  selected,
  choices,
  maxButtons,
  baseVal,
  caseInsensitive = false,
}) {
  elements.push({ tag: 'markdown', content: `**${label}** ${inlineTag(tagText, selected ? tagColor : 'neutral')}` });
  if (choices.length <= maxButtons) {
    const isMatch = (v) => (caseInsensitive ? selected.toLowerCase() === v.toLowerCase() : selected === v);
    elements.push(buttonRow([
      cardButton(
        '默认',
        { ...baseVal, op: 'new_session_set', field, val: NEW_SESSION_DEFAULT_SENTINEL },
        !selected ? 'primary_filled' : 'default',
        { size: 'tiny' },
      ),
      ...choices.map((c) => cardButton(
        c.label,
        { ...baseVal, op: 'new_session_set', field, val: c.value },
        isMatch(c.value) ? 'primary_filled' : 'default',
        { size: 'tiny' },
      )),
    ]));
    return;
  }
  elements.push(cardSelect({
    name: selectName,
    placeholder,
    initialOption: selected || NEW_SESSION_DEFAULT_SENTINEL,
    options: [{ value: NEW_SESSION_DEFAULT_SENTINEL, label: '跟随默认' }, ...choices],
    value: { ...baseVal, op: 'new_session_set', field },
  }));
}

/** Build a Card 2.0 interactive new-session configuration card (`/新建` or `+ 新建会话`). */
export function buildNewSessionCard({
  botName = '',
  draftId = '',
  draft = {},
  bridgeDefaults = {},
  workspaces = [],
  models = [],
  defaultModel = null,
  permissionPresets = [],
  agentPresets = [],
  notice = '',
} = {}) {
  const d = draft && typeof draft === 'object' ? draft : {};
  const bDef = bridgeDefaults && typeof bridgeDefaults === 'object' ? bridgeDefaults : {};
  const baseVal = { kind: 'bridge_action', ...(draftId ? { draftId } : {}) };
  const safeId = (draftId || 'default').replace(/[^A-Za-z0-9_]/g, '').slice(0, 12);
  const formatWsOption = (path, title) => ({
    value: path,
    title,
    label: title === path ? path : `${title} (${path.replace(/^\/Users\/[^/]+/, '~')})`,
  });

  const wsList = [];
  const seenWs = new Set();
  for (const w of Array.isArray(workspaces) ? workspaces : []) {
    const path = typeof (w?.path ?? w?.rootPath) === 'string' ? (w.path ?? w.rootPath).trim() : '';
    if (!path || seenWs.has(path)) continue;
    seenWs.add(path);
    const title = (typeof (w?.title ?? w?.name) === 'string' && (w.title ?? w.name).trim()) || pathBasename(path);
    wsList.push(formatWsOption(path, title));
  }
  const selectedWs = typeof d.workspace === 'string' && d.workspace.trim() ? d.workspace.trim() : '';
  if (selectedWs && !seenWs.has(selectedWs)) {
    wsList.unshift(formatWsOption(selectedWs, pathBasename(selectedWs)));
  }
  const defaultWsHint = bDef.workspace
    ? (wsList.find((w) => w.value === bDef.workspace)?.title || pathBasename(bDef.workspace))
    : '';
  const activeWsTitle = selectedWs
    ? (wsList.find((w) => w.value === selectedWs)?.title || pathBasename(selectedWs))
    : '';

  const normalizedModels = normalizeModelEntries(models);
  const selectedModelKey = d.model?.provider && d.model?.model ? `${d.model.provider}::${d.model.model}` : '';
  const inheritedModel = (bDef.model?.provider && bDef.model?.model ? bDef.model : null)
    ?? (defaultModel?.provider && defaultModel?.model ? defaultModel : null);
  const effectiveModelKey = selectedModelKey || (inheritedModel ? `${inheritedModel.provider}::${inheritedModel.model}` : '');
  const targetModel = normalizedModels.find((m) => m.key === effectiveModelKey) ?? null;

  const bridgeModelKey = bDef.model?.provider && bDef.model?.model ? `${bDef.model.provider}::${bDef.model.model}` : '';
  const modelDiffersFromBridge = Boolean(selectedModelKey && selectedModelKey !== bridgeModelKey);
  const selectedEffort = typeof d.reasoningEffort === 'string' && d.reasoningEffort.trim() ? d.reasoningEffort.trim() : '';
  const inheritedEffort = modelDiffersFromBridge
    ? ''
    : String(bDef.reasoningEffort ?? bDef.model?.reasoningEffort ?? defaultModel?.reasoningEffort ?? '').trim();
  const effortChoices = resolveEffortChoices(targetModel);

  const selectablePerms = toSelectablePermissions(permissionPresets);
  const selectedPerm = typeof d.permissionPreset === 'string' && d.permissionPreset.trim() ? d.permissionPreset.trim() : '';
  const inheritedPerm = typeof bDef.permissionPreset === 'string' && bDef.permissionPreset.trim() ? bDef.permissionPreset.trim() : '';

  const selectablePresets = (Array.isArray(agentPresets) ? agentPresets : [])
    .map((p) => {
      const value = String(p?.value ?? p?.id ?? p?.name ?? '').trim();
      return value && value !== 'feishu-control'
        ? { value, label: String(p?.label || p?.name || value).trim() }
        : null;
    })
    .filter(Boolean);
  const selectedPreset = typeof d.agentPreset === 'string' && d.agentPreset.trim() ? d.agentPreset.trim() : '';
  const inheritedPreset = typeof bDef.agentPreset === 'string' && bDef.agentPreset.trim() && bDef.agentPreset !== 'feishu-control'
    ? bDef.agentPreset.trim()
    : '';

  const labelOf = (list, val) => list.find((item) => item.value === val)?.label || val;
  const elements = [];
  if (notice) elements.push(noticeBanner(notice));

  // 1. Workspace
  elements.push({
    tag: 'markdown',
    content: `**工作区** ${inlineTag(activeWsTitle || (defaultWsHint ? `默认 · ${defaultWsHint}` : '默认'), selectedWs ? 'blue' : 'neutral')}`,
  });
  elements.push(cardSelect({
    name: 'new_ws',
    placeholder: '选择工作区',
    initialOption: selectedWs || NEW_SESSION_DEFAULT_SENTINEL,
    options: [
      { value: NEW_SESSION_DEFAULT_SENTINEL, label: defaultWsHint ? `跟随默认 · ${defaultWsHint}` : '跟随默认' },
      ...wsList.slice(0, 99).map((w) => ({ value: w.value, label: w.label })),
    ],
    value: { ...baseVal, op: 'new_session_set', field: 'workspace' },
  }));

  // 2. Model
  elements.push({
    tag: 'markdown',
    content: `**模型** ${inlineTag(selectedModelKey ? '已指定' : '默认', selectedModelKey ? 'blue' : 'neutral')}`,
  });
  elements.push(cardSelect({
    name: 'new_model',
    placeholder: '选择模型',
    initialOption: selectedModelKey || NEW_SESSION_DEFAULT_SENTINEL,
    options: [
      { value: NEW_SESSION_DEFAULT_SENTINEL, label: inheritedModel?.model ? `跟随默认 · ${inheritedModel.model}` : '跟随默认' },
      ...selectModelOptions(normalizedModels, selectedModelKey ? d.model : null, 99),
    ],
    value: { ...baseVal, op: 'new_session_set', field: 'model' },
  }));

  // 3. Reasoning effort
  const effortTagText = selectedEffort
    ? formatEffortLabel(selectedEffort)
    : (inheritedEffort ? `默认 · ${formatEffortLabel(inheritedEffort)}` : '默认');
  if (effortChoices.length === 0) {
    elements.push({ tag: 'markdown', content: `**思考强度** ${inlineTag(effortTagText, 'neutral')}` });
    elements.push({ tag: 'markdown', content: '<font color=\'grey\'>当前模型不支持调节</font>' });
  } else {
    renderDefaultOrChoices({
      elements,
      label: '思考强度',
      tagText: effortTagText,
      tagColor: 'turquoise',
      field: 'effort',
      selectName: 'new_effort',
      placeholder: '选择思考强度',
      selected: selectedEffort,
      choices: effortChoices,
      maxButtons: 5,
      baseVal,
      caseInsensitive: true,
    });
  }

  // 4. Permission preset
  if (selectablePerms.length > 0) {
    const permTag = selectedPerm
      ? labelOf(selectablePerms, selectedPerm)
      : (inheritedPerm ? `默认 · ${labelOf(selectablePerms, inheritedPerm)}` : '默认');
    renderDefaultOrChoices({
      elements,
      label: '权限档位',
      tagText: permTag,
      tagColor: 'blue',
      field: 'permission',
      selectName: 'new_permission',
      placeholder: '选择权限档位',
      selected: selectedPerm,
      choices: selectablePerms,
      maxButtons: 4,
      baseVal,
    });
  }

  // 5. Agent preset (only shown when non-control presets exist)
  if (selectablePresets.length > 0) {
    const presetTag = selectedPreset
      ? labelOf(selectablePresets, selectedPreset)
      : (inheritedPreset ? `默认 · ${labelOf(selectablePresets, inheritedPreset)}` : '默认');
    renderDefaultOrChoices({
      elements,
      label: 'Agent 预设',
      tagText: presetTag,
      tagColor: 'violet',
      field: 'agentPreset',
      selectName: 'new_preset',
      placeholder: '选择 Agent 预设',
      selected: selectedPreset,
      choices: selectablePresets,
      maxButtons: 4,
      baseVal,
    });
  }

  // 6. Optional title input + Confirm Create submit button
  elements.push(inlineInputForm({
    formName: `new_sess_${safeId}`,
    inputName: 'session_title',
    placeholder: '会话标题（可选，留空自动生成）',
    defaultValue: typeof d.title === 'string' ? d.title.trim() : '',
    buttonName: 'create_session_btn',
    buttonLabel: '确认创建',
    buttonType: 'primary_filled',
    value: { ...baseVal, op: 'new_session_create' },
  }));

  // 7. Sub-view equal-column footer (child of `会话`)
  elements.push({ tag: 'hr' });
  elements.push(equalButtonRow([
    cardButton('← 返回会话', { kind: 'bridge_action', op: 'list_sessions' }, 'default', { size: 'small' }),
    cardButton('重置', { ...baseVal, op: 'new_session_reset' }, 'default', { size: 'small' }),
    closeCardButton(formatCardTitle(botName, '新建会话'), { type: 'default' }),
  ], { horizontalSpacing: 'medium' }));

  const headerTags = [];
  if (activeWsTitle || defaultWsHint) {
    headerTags.push(headerTag(clipTag(activeWsTitle || defaultWsHint, 18), activeWsTitle ? 'blue' : 'neutral'));
  }

  return {
    schema: '2.0',
    config: { update_multi: true, wide_screen_mode: true },
    header: {
      template: 'blue',
      padding: CARD_PADDING,
      title: { tag: 'plain_text', content: formatCardTitle(botName, '新建会话') },
      ...(headerTags.length ? { text_tag_list: headerTags } : {}),
    },
    body: { padding: CARD_PADDING, elements },
  };
}

function avatarChatTier(c) {
  if (c.suspended) return 0;
  return c.chatType === 'group' ? 1 : 2;
}

function emptyAvatarFilterHint(filter, directEnabled) {
  if (filter === 'group') return '暂无关注群聊，点击上方「+ 添加群聊」搜索加入。';
  if (filter === 'p2p') {
    return directEnabled
      ? '暂无活跃私聊记录。'
      : '活跃私聊监听已关闭，点击上方「开启私聊」即可自动跟踪。';
  }
  if (filter === 'suspended') return '当前没有待恢复的挂起会话。';
  return '暂无受管会话，可开启私聊或点击上方「+ 添加群聊」添加群聊。';
}

/** Build a Card 2.0 interactive Avatar control & paginated overview card for `/分身`. */
export function buildAvatarStatusCard({
  botName = '',
  avatarStatus,
  notice = '',
  filter = 'all',
  page = 0,
  pageSize = DEFAULT_PAGE_SIZE,
} = {}) {
  const enabled = Boolean(avatarStatus?.enabled);
  const directEnabled = Boolean(avatarStatus?.directEnabled);
  const authorized = Boolean(avatarStatus?.authorized);
  const chats = Array.isArray(avatarStatus?.chats) ? avatarStatus.chats : [];
  const configuredChats = chats.filter((c) => c && c.configured !== false);

  const isGroup = (c) => c.chatType === 'group';
  const isP2p = (c) => c.chatType !== 'group';
  const isSuspended = (c) => Boolean(c.suspended);

  const suspendedChats = configuredChats.filter(isSuspended);
  const totalCount = configuredChats.length;
  const groupCount = configuredChats.filter(isGroup).length;
  const p2pCount = configuredChats.filter(isP2p).length;
  const suspendedCount = suspendedChats.length;

  const activeFilter = AVATAR_FILTER_KEYS.has(filter) ? filter : 'all';

  let filtered;
  if (activeFilter === 'group') filtered = configuredChats.filter(isGroup);
  else if (activeFilter === 'p2p') filtered = configuredChats.filter(isP2p);
  else if (activeFilter === 'suspended') filtered = suspendedChats;
  else filtered = configuredChats;

  const sorted = [...filtered].sort((a, b) => (
    (avatarChatTier(a) - avatarChatTier(b))
    || (chatActivityMs(b) - chatActivityMs(a))
    || String(a.title || a.chatId || '').localeCompare(String(b.title || b.chatId || ''))
    || String(a.chatId || '').localeCompare(String(b.chatId || ''))
  ));

  const safeSize = clampPageSize(pageSize);
  const totalPages = Math.max(1, Math.ceil(sorted.length / safeSize));
  const safePage = clampPage(page, totalPages);
  const pageItems = sorted.slice(safePage * safeSize, (safePage + 1) * safeSize);
  const viewState = { filter: activeFilter, page: safePage };

  const elements = [];
  if (notice) elements.push(noticeBanner(notice));

  // 4-column KPI strip
  const suspKpi = suspendedCount > 0
    ? `<font color='orange'>**${suspendedCount}**</font>`
    : '**0**';
  const kpiCol = (label, valueMd, padding) => ({
    tag: 'column',
    width: 'weighted',
    weight: 1,
    padding,
    elements: [{ tag: 'markdown', content: `<font color='grey'>${label}</font>\n${valueMd}` }],
  });
  elements.push({
    tag: 'column_set',
    flex_mode: 'stretch',
    background_style: 'grey',
    horizontal_spacing: 'small',
    columns: [
      kpiCol('受管会话', `**${totalCount}**`, '10px 4px 10px 12px'),
      kpiCol('关注群聊', `**${groupCount}**`, '10px 4px 10px 4px'),
      kpiCol('活跃私聊', `**${p2pCount}**${directEnabled ? '' : ' <font color=\'grey\'>(关)</font>'}`, '10px 4px 10px 4px'),
      kpiCol('待恢复', suspKpi, '10px 12px 10px 4px'),
    ],
  });

  // Top control row (single row, preserving active filter & page)
  const topControls = [
    cardButton(
      '+ 添加群聊',
      { kind: 'bridge_action', op: 'avatar_add_group_open', ...viewState },
      'primary_filled',
      { size: 'small' },
    ),
    cardButton(
      enabled ? '关闭分身' : '开启分身',
      { kind: 'bridge_action', op: 'avatar_toggle', enabled: !enabled, ...viewState },
      enabled ? 'default' : 'primary',
      { size: 'small' },
    ),
    cardButton(
      directEnabled ? '关闭私聊' : '开启私聊',
      { kind: 'bridge_action', op: 'avatar_direct_toggle', enabled: !directEnabled, ...viewState },
      'default',
      { size: 'small' },
    ),
    cardButton('立即轮询', { kind: 'bridge_action', op: 'avatar_poll', ...viewState }, 'default', { size: 'small' }),
  ];
  if (suspendedCount > 0) {
    topControls.push(cardButton(
      `全部恢复 (${suspendedCount})`,
      { kind: 'bridge_action', op: 'avatar_resume_all', ...viewState },
      'primary',
      { size: 'small' },
    ));
  }
  elements.push(equalButtonRow(topControls, { horizontalSpacing: 'small' }));

  elements.push({ tag: 'hr' });

  // Filter tabs
  const tabs = [
    { key: 'all', label: `全部 (${totalCount})` },
    { key: 'group', label: `群聊 (${groupCount})` },
    { key: 'p2p', label: `私聊 (${p2pCount})` },
    { key: 'suspended', label: `已挂起 (${suspendedCount})` },
  ];
  elements.push(buttonRow(
    tabs.map((t) => cardButton(
      t.label,
      { kind: 'bridge_action', op: 'avatar_page', filter: t.key, page: 0 },
      activeFilter === t.key ? 'primary_filled' : 'text',
      { size: 'tiny' },
    )),
  ));

  // Paginated zebra-striped session rows
  if (pageItems.length === 0) {
    elements.push({
      tag: 'markdown',
      content: `<font color='grey'>${emptyAvatarFilterHint(activeFilter, directEnabled)}</font>`,
    });
  } else {
    pageItems.forEach((c, idx) => {
      const safeTitle = escCardMd(c.title || c.chatId);
      const typePill = isGroup(c) ? inlineTag('群聊', 'blue') : inlineTag('私聊', 'neutral');
      let statusPill;
      let actionBtn;
      if (isSuspended(c)) {
        const reasonLabel = c.suspendReason === 'manual' ? '手动挂起' : '本人接管';
        statusPill = inlineTag(reasonLabel, 'orange');
        actionBtn = cardButton(
          '恢复',
          { kind: 'bridge_action', op: 'avatar_resume', chatId: c.chatId, ...viewState },
          'primary',
          { size: 'small' },
        );
      } else {
        statusPill = enabled ? inlineTag('监听中', 'green') : inlineTag('已暂停', 'neutral');
        actionBtn = cardButton(
          '挂起',
          { kind: 'bridge_action', op: 'avatar_pause', chatId: c.chatId, ...viewState },
          'text',
          { size: 'small' },
        );
      }

      const pills = [typePill, statusPill];
      if (isGroup(c)) {
        const modeLabel = formatGroupMode(c.mode);
        if (modeLabel) pills.push(inlineTag(modeLabel, 'neutral'));
      }
      if (c.pendingCount > 0) pills.push(inlineTag(`待处理 ${c.pendingCount}`, 'orange'));
      const ts = formatCompactTime(chatActivityMs(c));
      if (ts) pills.push(inlineTag(ts, 'neutral'));

      elements.push(stripedRow(`**${safeTitle}** ${pills.join(' ')}`, actionBtn, idx));
    });
  }

  if (totalPages > 1) {
    elements.push(buildPagerRow({
      safePage,
      totalPages,
      totalItems: sorted.length,
      prevValue: { kind: 'bridge_action', op: 'avatar_page', filter: activeFilter, page: Math.max(0, safePage - 1) },
      nextValue: { kind: 'bridge_action', op: 'avatar_page', filter: activeFilter, page: Math.min(totalPages - 1, safePage + 1) },
    }));
  }

  // Unified single-row navigation bar
  elements.push({ tag: 'hr' });
  elements.push(buildMenuNavRow('avatar', {
    botName,
    closeLabel: formatCardTitle(botName, '分身管理'),
    refreshValue: { kind: 'bridge_action', op: 'avatar_page', ...viewState },
  }));

  // Header status pills (<= 3); unified `blue` header, `orange` only when attention is needed.
  const headerTags = [enabled ? headerTag('值守中', 'green') : headerTag('已关闭', 'neutral')];
  if (suspendedCount > 0) headerTags.push(headerTag(`待恢复 ${suspendedCount}`, 'orange'));
  if (!authorized) headerTags.push(headerTag('未授权', 'red'));
  const needsAttention = suspendedCount > 0 || !authorized;

  return {
    schema: '2.0',
    config: { update_multi: true, wide_screen_mode: true },
    header: {
      template: needsAttention ? 'orange' : 'blue',
      padding: CARD_PADDING,
      title: { tag: 'plain_text', content: formatCardTitle(botName, '分身管理') },
      text_tag_list: headerTags.slice(0, 3),
    },
    body: { padding: CARD_PADDING, elements },
  };
}

/** Build a Card 2.0 sub-view card for searching and adding monitored Avatar group chats. */
export function buildAvatarAddGroupCard({
  botName = '',
  draftId = '',
  query = '',
  mode = 'mention',
  keywords = [],
  groups = [],
  monitoredIds = new Set(),
  authorized = true,
  page = 0,
  pageSize = DEFAULT_PAGE_SIZE,
  returnFilter = 'all',
  returnPage = 0,
  notice = '',
} = {}) {
  const monitored = monitoredIds instanceof Set ? monitoredIds : new Set(monitoredIds ?? []);
  const cleanQuery = typeof query === 'string' ? query.trim() : '';
  const activeMode = (mode === 'keyword' || mode === 'all') ? mode : 'mention';
  const kwList = Array.isArray(keywords) ? keywords.map((k) => String(k ?? '').trim()).filter(Boolean) : [];
  const baseVal = { kind: 'bridge_action', ...(draftId ? { draftId } : {}) };
  const safeId = (draftId || 'default').replace(/[^A-Za-z0-9_]/g, '').slice(0, 12);

  const list = Array.isArray(groups) ? groups.filter((g) => g?.chatId) : [];
  const safeSize = clampPageSize(pageSize);
  const totalPages = Math.max(1, Math.ceil(list.length / safeSize));
  const safePage = clampPage(page, totalPages);
  const shown = list.slice(safePage * safeSize, (safePage + 1) * safeSize);

  const elements = [];
  if (notice) elements.push(noticeBanner(notice));

  if (!authorized) {
    elements.push({
      tag: 'markdown',
      content: '<font color=\'orange\'>⚠️ 尚未完成个人飞书授权，请先在 DSH 中控台扫码授权后再搜索群聊。</font>',
    });
  } else {
    // 1. Search form row
    elements.push(inlineInputForm({
      formName: `av_grp_search_${safeId}`,
      inputName: 'group_query',
      placeholder: '搜索群名称（留空显示最近活跃群）',
      defaultValue: cleanQuery,
      buttonName: 'search_group_btn',
      buttonLabel: '搜索',
      buttonType: 'primary_filled',
      value: { ...baseVal, op: 'avatar_add_group_search' },
    }));

    // 2. Default trigger mode selector row
    const modeItems = [
      { key: 'mention', label: '仅@我' },
      { key: 'keyword', label: '关键词' },
      { key: 'all', label: '全量' },
    ];
    elements.push({
      tag: 'markdown',
      content: `**添加模式** ${inlineTag(formatGroupMode(activeMode), 'blue')}${activeMode === 'keyword' && kwList.length ? ` ${kwList.slice(0, 4).map((k) => inlineTag(clipTag(k, 10), 'neutral')).join(' ')}` : ''}`,
    });
    elements.push(buttonRow(
      modeItems.map((m) => cardButton(
        m.label,
        { ...baseVal, op: 'avatar_add_group_mode', mode: m.key },
        activeMode === m.key ? 'primary_filled' : 'default',
        { size: 'tiny' },
      )),
    ));

    if (activeMode === 'keyword') {
      elements.push(inlineInputForm({
        formName: `av_grp_kw_${safeId}`,
        inputName: 'group_keywords',
        placeholder: '触发关键词，逗号分隔（如：告警, 审批）',
        defaultValue: kwList.join(', '),
        buttonName: 'save_kw_btn',
        buttonLabel: '确定',
        buttonType: 'default',
        value: { ...baseVal, op: 'avatar_add_group_keywords' },
      }));
    }

    elements.push({ tag: 'hr' });

    // 3. Candidate group rows (same alternating 2-color rounded row style)
    if (shown.length === 0) {
      elements.push({
        tag: 'markdown',
        content: `<font color='grey'>${cleanQuery ? `未找到包含「${escCardMd(cleanQuery)}」的群聊。` : '暂无可添加的群聊。'}</font>`,
      });
    } else {
      shown.forEach((g, idx) => {
        const safeTitle = escCardMd(g.title || g.chatId);
        const isAdded = monitored.has(g.chatId);
        const pills = isAdded ? [inlineTag('已关注', 'green')] : [];
        const pillStr = pills.length ? ` ${pills.join(' ')}` : '';
        const btn = isAdded
          ? cardButton(
            '移除',
            { ...baseVal, op: 'avatar_remove_group', chatId: g.chatId, page: safePage },
            'text',
            { size: 'small' },
          )
          : cardButton(
            '添加',
            { ...baseVal, op: 'avatar_add_group_confirm', chatId: g.chatId, page: safePage },
            'primary_text',
            { size: 'small' },
          );
        elements.push(stripedRow(`**${safeTitle}**${pillStr}`, btn, idx));
      });
    }

    if (totalPages > 1) {
      elements.push(buildPagerRow({
        safePage,
        totalPages,
        totalItems: list.length,
        prevValue: { ...baseVal, op: 'avatar_add_group_page', page: Math.max(0, safePage - 1) },
        nextValue: { ...baseVal, op: 'avatar_add_group_page', page: Math.min(totalPages - 1, safePage + 1) },
      }));
    }
  }

  // Sub-view equal-column footer (child of `分身`)
  elements.push({ tag: 'hr' });
  elements.push(equalButtonRow([
    cardButton('← 返回分身', { kind: 'bridge_action', op: 'avatar_page', filter: returnFilter, page: returnPage }, 'default', { size: 'small' }),
    closeCardButton(formatCardTitle(botName, '添加关注群'), { type: 'default' }),
  ], { horizontalSpacing: 'medium' }));

  const headerTags = [headerTag(`${list.length} 个`, 'blue')];
  if (cleanQuery) headerTags.push(headerTag(clipTag(`搜索:${cleanQuery}`, 14), 'turquoise'));
  if (!authorized) headerTags.push(headerTag('未授权', 'red'));

  return {
    schema: '2.0',
    config: { update_multi: true, wide_screen_mode: true },
    header: {
      template: authorized ? 'blue' : 'orange',
      padding: CARD_PADDING,
      title: { tag: 'plain_text', content: formatCardTitle(botName, '添加关注群') },
      text_tag_list: headerTags.slice(0, 3),
    },
    body: { padding: CARD_PADDING, elements },
  };
}

export class InteractionController {
  #sendCard;
  #updateCard;
  #canApprove;
  #getBotName;
  #timeoutMs;
  #logger;
  #pending = new Map();
  #dismissedTotal = 0;
  #disposed = false;

  constructor({
    sendCard,
    updateCard,
    canApprove = () => true,
    getBotName = () => '',
    timeoutMs = DEFAULT_TIMEOUT_MS,
    logger = console,
  }) {
    this.#sendCard = sendCard;
    this.#updateCard = updateCard;
    this.#canApprove = canApprove;
    this.#getBotName = getBotName;
    this.#timeoutMs = timeoutMs;
    this.#logger = logger;
  }

  get pendingCount() { return this.#pending.size; }
  get dismissedTotal() { return this.#dismissedTotal; }

  approve(request, next, { chatId = null, openId = null, chatType = 'p2p', sourceLabel = '', allowTargetOpenId = false, sessionId = null, avatarChatId = '' } = {}) {
    const hostKey = resolveApprovalHostKey(request);
    if (hostKey && [...this.#pending.values()].some((e) => e.hostKey === hostKey)) {
      return next();
    }
    return this.#runInteraction({ kind: 'approval', chatId, openId, chatType, sourceLabel, allowTargetOpenId, sessionId, avatarChatId, hostKey, request }, next);
  }

  ask(request, next, { chatId = null, openId = null, chatType = 'p2p', sourceLabel = '', allowTargetOpenId = false, sessionId = null, avatarChatId = '' } = {}) {
    const questions = Array.isArray(request?.questions) ? request.questions : [];
    if (!questions.length) return next();
    return this.#runInteraction({ kind: 'question', chatId, openId, chatType, sourceLabel, allowTargetOpenId, sessionId, avatarChatId, questions, request }, next);
  }

  #buildCard(entry, resolved = null) {
    const botName = typeof this.#getBotName === 'function' ? (this.#getBotName() || '') : '';
    const shared = {
      id: entry.id,
      sourceLabel: entry.sourceLabel,
      resolved,
      botName,
      sessionId: entry.sessionId || '',
      avatarChatId: entry.avatarChatId || '',
    };
    if (entry.kind === 'approval') {
      return buildApprovalCard({ ...shared, request: entry.request });
    }
    return buildQuestionCard({ ...shared, questions: entry.questions });
  }

  #runInteraction(spec, next) {
    const id = randomUUID();
    const sessionId = spec.sessionId ?? spec.request?.agent?.session?.id ?? null;
    const entry = { ...spec, id, sessionId, messageId: null, done: false, resolvedViaCard: false };
    const signal = entry.request?.signal;
    let timer;

    const promise = new Promise((resolve, reject) => {
      const onAbort = () => entry.finish(null, createQuestionAbortedError('Cancelled'), { source: 'abort' });

      entry.finish = (outcome, error, { source = 'external', operator = '', closed = false } = {}) => {
        if (entry.done) return null;
        entry.done = true;
        clearTimeout(timer);
        signal?.removeEventListener?.('abort', onAbort);
        this.#pending.delete(id);

        const resolved = this.#formatResolution(entry, { outcome, error, source, operator, closed });
        entry.resolvedCard = this.#buildCard(entry, resolved);

        if (source === 'card') {
          entry.resolvedViaCard = true;
        } else if (entry.messageId) {
          void Promise.resolve(this.#updateCard(entry.messageId, entry.resolvedCard))
            .catch((e) => this.#logger.warn?.('[feishu-im] async interaction card update failed:', e?.message));
        }

        if (error) {
          if (entry.kind === 'approval') resolve('cancelled');
          else reject(error);
        } else {
          resolve(outcome);
        }
        return entry.resolvedCard;
      };

      if (this.#disposed || signal?.aborted) {
        entry.finish(null, createQuestionAbortedError('Cancelled'), { source: 'abort' });
        return;
      }

      this.#pending.set(id, entry);
      signal?.addEventListener?.('abort', onAbort, { once: true });
      timer = setTimeout(() => {
        entry.finish(null, createQuestionAbortedError('Timed out'), { source: 'timeout' });
      }, this.#timeoutMs);
      timer.unref?.();
    });

    if (!entry.done) {
      // Race with native DSH Web UI
      void Promise.resolve().then(next).then(
        (answer) => entry.finish(answer, null, { source: 'web' }),
        () => undefined,
      );
      // Send Feishu Card 2.0 (supports direct chatId or owner openId target)
      const target = entry.chatId ? entry.chatId : { openId: entry.openId };
      void Promise.resolve(this.#sendCard(target, this.#buildCard(entry)))
        .then((sent) => {
          const messageId = typeof sent === 'string' ? sent : (sent?.messageId ?? '');
          const resolvedChatId = typeof sent === 'object' && sent?.chatId ? sent.chatId : null;
          entry.messageId = messageId;
          if (!entry.chatId && resolvedChatId) entry.chatId = resolvedChatId;
          if (entry.done && !entry.resolvedViaCard && entry.resolvedCard && messageId) {
            return this.#updateCard(messageId, entry.resolvedCard);
          }
        })
        .catch((err) => this.#logger.warn?.('[feishu-im] send interaction card failed:', err?.message));
    }

    return promise;
  }

  #formatResolution(entry, { outcome, error, source, operator, closed = false }) {
    if (source === 'suspended') {
      return entry.kind === 'approval'
        ? { approved: false, rejected: true, text: '🔴 已自动拒绝（分身已挂起）' }
        : { cancelled: true, text: '⚪ 已自动取消（分身已挂起）' };
    }
    const via = source === 'web' ? '（已在桌面端处理）' : (operator ? `（操作人：${operator}）` : '');
    if (closed) {
      return entry.kind === 'approval'
        ? { approved: false, text: `⚪ 已关闭并取消${via}` }
        : { cancelled: true, text: `⚪ 已关闭并取消${via}` };
    }
    if (entry.kind === 'approval') {
      if (error || outcome === 'cancelled') return { approved: false, text: `⚪ 已取消或超时${via}` };
      const approved = outcome === 'allowed-once' || outcome === 'allowed-always' || outcome === true;
      return { approved, rejected: !approved, text: approved ? `✅ 已批准${via}` : `🚫 已拒绝${via}` };
    }
    if (error) return { cancelled: true, text: `⚪ 已取消或超时${via}` };
    const summary = (outcome?.answers ?? [])
      .map((a) => (Array.isArray(a.selected) ? a.selected.join(', ') : (a.text ?? '')))
      .filter(Boolean)
      .join(' / ');
    return { text: summary ? `✅ 已提交：${summary}${via}` : `✅ 已完成回答${via}` };
  }

  /**
   * Handle raw `card.action.trigger` event and synchronously build `{ toast, card }` / close descriptor
   * for `BotConnector` to patch/close asynchronously after the WS callback ACK.
   */
  handleCardTrigger(rawEvent) {
    const action = rawEvent?.action ?? {};
    const val = action.value && typeof action.value === 'object' ? action.value : null;
    if (!val?.kind || !val?.id) return undefined;

    const botName = typeof this.#getBotName === 'function' ? (this.#getBotName() || '') : '';
    const isApprovalClose = val.kind === 'approval' && val.decision === 'close';
    const isQuestionClose = val.kind === 'question_close';
    const entry = this.#pending.get(val.id);
    if (!entry) {
      if (isApprovalClose || isQuestionClose) {
        const closeLabel = formatCardTitle(botName, isApprovalClose ? '工具审批' : '需要确认');
        return {
          ...toastResp('已关闭卡片', 'info', buildClosedCard(closeLabel)),
          shouldClose: true,
          closeLabel,
          stale: true,
        };
      }
      return toastResp('该交互已处理或已过期', 'info');
    }

    const chatId = rawEvent?.context?.open_chat_id ?? rawEvent?.open_chat_id ?? rawEvent?.chatId ?? '';
    const operatorId = rawEvent?.operator?.open_id ?? rawEvent?.operator?.openId ?? '';
    const operatorName = rawEvent?.operator?.name || operatorId;

    if (chatId && entry.chatId && chatId !== entry.chatId) {
      return toastResp('请在原发起会话中操作', 'warning');
    }
    if (entry.openId && operatorId !== entry.openId) {
      return toastResp('仅指定接收人可处理该请求', 'warning');
    }

    if (val.kind === 'approval' && entry.kind === 'approval') {
      if (!this.#canApprove({
        chatId: entry.chatId,
        chatType: entry.chatType,
        openId: operatorId,
        allowTargetOpenId: Boolean(entry.allowTargetOpenId && entry.openId && operatorId === entry.openId),
      })) {
        return toastResp('当前账号无权审批该请求', 'warning');
      }
      if (val.decision === 'close') {
        const lockedCard = entry.finish('cancelled', null, { source: 'card', operator: operatorName, closed: true });
        return {
          ...toastResp('已关闭审批卡片', 'info', lockedCard),
          shouldClose: true,
          closeLabel: formatCardTitle(botName, '工具审批'),
        };
      }
      const decision = val.decision === 'allowed-once' ? 'allowed-once' : 'rejected';
      const lockedCard = entry.finish(decision, null, { source: 'card', operator: operatorName });
      return toastResp(decision === 'allowed-once' ? '已批准' : '已拒绝', 'success', lockedCard);
    }

    if (isQuestionClose && entry.kind === 'question') {
      const lockedCard = entry.finish(
        null,
        createQuestionAbortedError('管理员已关闭提问卡片'),
        { source: 'card', operator: operatorName, closed: true },
      );
      return {
        ...toastResp('已关闭提问卡片', 'info', lockedCard),
        shouldClose: true,
        closeLabel: formatCardTitle(botName, '需要确认'),
      };
    }

    if (val.kind === 'question_pick' && entry.kind === 'question') {
      const q = entry.questions[val.qIndex ?? 0];
      const opt = q?.options?.[val.optIndex];
      if (!opt) return toastResp('选项无效', 'warning');
      const label = opt.label ?? String(opt);
      const outcome = { answers: [{ id: q.id ?? 'q_0', selected: [label] }] };
      const lockedCard = entry.finish(outcome, null, { source: 'card', operator: operatorName });
      return toastResp('已提交选择', 'success', lockedCard);
    }

    if (val.kind === 'question_form' && entry.kind === 'question') {
      const formValue = action.form_value && typeof action.form_value === 'object' ? action.form_value : {};
      const answers = entry.questions.map((q, idx) => {
        const raw = formValue[`q_${idx}`];
        if (Array.isArray(raw)) return { id: q.id ?? `q_${idx}`, selected: raw.map(String) };
        if (typeof raw === 'string' && raw.trim()) {
          return Array.isArray(q.options) && q.options.length
            ? { id: q.id ?? `q_${idx}`, selected: [raw.trim()] }
            : { id: q.id ?? `q_${idx}`, text: raw.trim() };
        }
        return { id: q.id ?? `q_${idx}`, selected: [] };
      });
      const lockedCard = entry.finish({ answers }, null, { source: 'card', operator: operatorName });
      return toastResp('已提交回答', 'success', lockedCard);
    }

    return undefined;
  }

  /** Auto-reject/dismiss all pending interactions belonging to `sessionId` (e.g. avatar suspended). */
  dismissSession(sessionId, { reason = 'suspended' } = {}) {
    if (!sessionId) return 0;
    let count = 0;
    for (const entry of [...this.#pending.values()]) {
      if (entry.done || entry.sessionId !== sessionId) continue;
      count += 1;
      this.#dismissedTotal += 1;
      if (entry.kind === 'approval') {
        entry.finish('rejected', null, { source: reason });
      } else {
        entry.finish(null, createQuestionAbortedError('当前飞书分身会话已挂起，已自动取消提问。'), { source: reason });
      }
    }
    return count;
  }

  dispose() {
    this.#disposed = true;
    for (const entry of [...this.#pending.values()]) {
      entry.finish(null, createQuestionAbortedError('Disposed'), { source: 'abort' });
    }
  }
}
