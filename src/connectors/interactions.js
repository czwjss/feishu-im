/**
 * Card 2.0 interactive approvals and structured form questions.
 *
 * Design highlights:
 * - Synchronous `card.action.trigger` response returns `{ toast, card }` within 3s,
 *   locking the card in place with zero flash or race.
 * - Supports single-choice button questions AND Card 2.0 native `form`
 *   (multi-select dropdown + free-text input) for rich user-questions.
 * - Races cleanly with DSH Web UI; if Web UI resolves first, updates the card once asynchronously.
 * - Strictly card-callback only (no fragile plain-text regex interception).
 */
import { randomUUID } from 'node:crypto';

const DEFAULT_TIMEOUT_MS = 10 * 60_000;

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

function summarizeApprovalArgs(request, sourceLabel = '') {
  const lines = [];
  if (sourceLabel) lines.push(`**来源**：${sourceLabel}`);
  lines.push(`**工具**：\`${request.toolName ?? 'unknown'}\``);
  if (request.reason) lines.push(`**说明**：${request.reason}`);
  if (request.input && typeof request.input === 'object') {
    const preview = JSON.stringify(request.input);
    lines.push(`**参数**：\`${preview.length > 360 ? `${preview.slice(0, 360)}…` : preview}\``);
  }
  return lines.join('\n');
}

export function buildApprovalCard({ id, request, sourceLabel = '', resolved = null }) {
  const headerTemplate = resolved
    ? (resolved.approved ? 'green' : 'grey')
    : 'orange';
  const elements = [
    { tag: 'markdown', content: summarizeApprovalArgs(request, sourceLabel) },
  ];

  if (resolved) {
    elements.push({
      tag: 'markdown',
      content: `---\n${resolved.text}`,
    });
  } else {
    elements.push({
      tag: 'column_set',
      flex_mode: 'none',
      columns: [
        {
          tag: 'column',
          width: 'auto',
          elements: [{
            tag: 'button',
            text: { tag: 'plain_text', content: '批准一次' },
            type: 'primary',
            value: { kind: 'approval', id, decision: 'allowed-once' },
          }],
        },
        {
          tag: 'column',
          width: 'auto',
          elements: [{
            tag: 'button',
            text: { tag: 'plain_text', content: '拒绝' },
            type: 'danger',
            value: { kind: 'approval', id, decision: 'rejected' },
          }],
        },
      ],
    });
  }

  return {
    schema: '2.0',
    config: { update_multi: true, wide_screen_mode: true },
    header: {
      template: headerTemplate,
      title: { tag: 'plain_text', content: resolved ? '工具审批 · 已处理' : '需要工具审批' },
    },
    body: { elements },
  };
}

export function buildQuestionCard({ id, questions, sourceLabel = '', resolved = null }) {
  const isSingleSimple = questions.length === 1
    && questions[0].multiSelect !== true
    && Array.isArray(questions[0].options)
    && questions[0].options.length > 0
    && questions[0].options.length <= 6;

  const elements = [];
  if (sourceLabel) {
    elements.push({ tag: 'markdown', content: `**来源**：${sourceLabel}` });
  }

  if (resolved) {
    for (const q of questions) {
      elements.push({ tag: 'markdown', content: `**${q.question ?? q.header ?? '问题'}**` });
    }
    elements.push({ tag: 'markdown', content: `---\n${resolved.text}` });
  } else if (isSingleSimple) {
    const q = questions[0];
    elements.push({ tag: 'markdown', content: `**${q.question ?? q.header ?? '请选择'}**` });
    const buttons = q.options.map((opt, idx) => ({
      tag: 'button',
      text: { tag: 'plain_text', content: opt.label ?? String(opt) },
      type: idx === 0 ? 'primary' : 'default',
      value: { kind: 'question_pick', id, qIndex: 0, optIndex: idx },
    }));
    elements.push({
      tag: 'column_set',
      flex_mode: 'none',
      columns: buttons.map((b) => ({ tag: 'column', width: 'auto', elements: [b] })),
    });
  } else {
    // Rich Card 2.0 Form supporting multi-question, multi-select, and free-text answers
    const formElements = [];
    questions.forEach((q, idx) => {
      const fieldName = `q_${idx}`;
      formElements.push({ tag: 'markdown', content: `**${idx + 1}. ${q.question ?? q.header ?? '请回答'}**` });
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
      type: 'primary',
      action_type: 'form_submit',
      value: { kind: 'question_form', id },
    });
    elements.push({
      tag: 'form',
      name: `form_${id.slice(0, 8)}`,
      elements: formElements,
    });
  }

  return {
    schema: '2.0',
    config: { update_multi: true, wide_screen_mode: true },
    header: {
      template: resolved ? 'green' : 'blue',
      title: { tag: 'plain_text', content: resolved ? '提问 · 已回答' : '需要你的确认' },
    },
    body: { elements },
  };
}

export class InteractionController {
  #sendCard;
  #updateCard;
  #canApprove;
  #timeoutMs;
  #logger;
  #pending = new Map();
  #disposed = false;

  constructor({
    sendCard,
    updateCard,
    canApprove = () => true,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    logger = console,
  }) {
    this.#sendCard = sendCard;
    this.#updateCard = updateCard;
    this.#canApprove = canApprove;
    this.#timeoutMs = timeoutMs;
    this.#logger = logger;
  }

  get pendingCount() { return this.#pending.size; }

  approve(request, next, { chatId = null, openId = null, chatType = 'p2p', sourceLabel = '', allowTargetOpenId = false } = {}) {
    const hostKey = resolveApprovalHostKey(request);
    if (hostKey && [...this.#pending.values()].some((e) => e.hostKey === hostKey)) {
      return next();
    }
    return this.#runInteraction({ kind: 'approval', chatId, openId, chatType, sourceLabel, allowTargetOpenId, hostKey, request }, next);
  }

  ask(request, next, { chatId = null, openId = null, chatType = 'p2p', sourceLabel = '' } = {}) {
    const questions = Array.isArray(request?.questions) ? request.questions : [];
    if (!questions.length) return next();
    return this.#runInteraction({ kind: 'question', chatId, openId, chatType, sourceLabel, questions, request }, next);
  }

  #buildCard(entry, resolved = null) {
    if (entry.kind === 'approval') {
      return buildApprovalCard({ id: entry.id, request: entry.request, sourceLabel: entry.sourceLabel, resolved });
    }
    return buildQuestionCard({ id: entry.id, questions: entry.questions, sourceLabel: entry.sourceLabel, resolved });
  }

  #runInteraction(spec, next) {
    const id = randomUUID();
    const entry = { ...spec, id, messageId: null, done: false, resolvedViaCard: false };
    const signal = entry.request?.signal;
    let timer;

    const promise = new Promise((resolve, reject) => {
      const onAbort = () => entry.finish(null, Object.assign(new Error('Cancelled'), { code: 'ASK_ABORTED' }), { source: 'abort' });

      entry.finish = (outcome, error, { source = 'external', operator = '' } = {}) => {
        if (entry.done) return null;
        entry.done = true;
        clearTimeout(timer);
        signal?.removeEventListener?.('abort', onAbort);
        this.#pending.delete(id);

        const resolved = this.#formatResolution(entry, { outcome, error, source, operator });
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
        entry.finish(null, new Error('Cancelled'), { source: 'abort' });
        return;
      }

      this.#pending.set(id, entry);
      signal?.addEventListener?.('abort', onAbort, { once: true });
      timer = setTimeout(() => {
        entry.finish(null, Object.assign(new Error('Timed out'), { code: 'ASK_ABORTED' }), { source: 'timeout' });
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

  #formatResolution(entry, { outcome, error, source, operator }) {
    const via = source === 'web' ? '（已在桌面端处理）' : (operator ? `（操作人：${operator}）` : '');
    if (entry.kind === 'approval') {
      if (error || outcome === 'cancelled') return { approved: false, text: `⚪ 已取消或超时${via}` };
      const approved = outcome === 'allowed-once' || outcome === 'allowed-always' || outcome === true;
      return { approved, text: approved ? `✅ 已批准${via}` : `🚫 已拒绝${via}` };
    }
    if (error) return { text: `⚪ 已取消或超时${via}` };
    const summary = (outcome?.answers ?? [])
      .map((a) => (Array.isArray(a.selected) ? a.selected.join(', ') : (a.text ?? '')))
      .filter(Boolean)
      .join(' / ');
    return { text: summary ? `✅ 已提交：${summary}${via}` : `✅ 已完成回答${via}` };
  }

  /**
   * Handle raw `card.action.trigger` event and synchronously return `{ toast, card }`.
   */
  handleCardTrigger(rawEvent) {
    const action = rawEvent?.action ?? {};
    const val = action.value && typeof action.value === 'object' ? action.value : null;
    if (!val?.kind || !val?.id) return undefined;

    const entry = this.#pending.get(val.id);
    if (!entry) return toastResp('该交互已处理或已过期', 'info');

    const chatId = rawEvent?.context?.open_chat_id ?? rawEvent?.open_chat_id ?? '';
    const operatorId = rawEvent?.operator?.open_id ?? '';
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
      const decision = val.decision === 'allowed-once' ? 'allowed-once' : 'rejected';
      const lockedCard = entry.finish(decision, null, { source: 'card', operator: operatorName });
      return toastResp(decision === 'allowed-once' ? '已批准' : '已拒绝', 'success', lockedCard);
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

  dispose() {
    this.#disposed = true;
    for (const entry of this.#pending.values()) {
      entry.finish(null, new Error('Disposed'), { source: 'abort' });
    }
  }
}
