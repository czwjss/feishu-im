/**
 * Per-session DSH Turn Stream coordinator with `requestId`-keyed admission and mirror support.
 *
 * Guarantees:
 * - Pre-enqueued Feishu bridge turns match their exact `user/message` `source.rpcId`, so switching
 *   focus mid-turn onto a session running an unmirrored Web turn never hijacks or mixes outputs.
 * - Supports live mirror sinks (Web UI, `feishu-bridge-ctrl-*` delegations, Avatar auto turns)
 *   without displacing queued bridge turns.
 * - Preserves fallback auto-admission when streaming frames arrive without a prior `user/message`.
 * - Multi-step tool-call paragraph separation on `frame.type === 'start'`.
 * - Authoritative `assistant/message` fallback and unified terminal cleanup.
 */
import { extractAssistantMessageText } from '../core/message-codec.js';

const TERMINAL_EVENTS = new Set(['turn/end', 'turn/error', 'turn/cancelled', 'turn/aborted']);

function extractDelta(frame) {
  if (!frame || typeof frame !== 'object') return '';
  if (frame.type === 'chunk' && frame.chunk?.type === 'text-delta' && typeof frame.chunk.text === 'string') {
    return frame.chunk.text;
  }
  if (typeof frame.delta === 'string') return frame.delta;
  if (frame.type === 'text-delta' && typeof frame.text === 'string') return frame.text;
  return '';
}

function makeTurn(sessionId, { sink = {}, meta = {}, requestId = null } = {}) {
  let resolveDone;
  const donePromise = new Promise((r) => { resolveDone = r; });
  return {
    sessionId,
    requestId: typeof requestId === 'string' && requestId ? requestId : null,
    sink,
    meta,
    buffer: '',
    fallbackText: '',
    attemptId: null,
    needsStepSeparator: false,
    ended: false,
    donePromise,
    resolveDone,
  };
}

export class TurnStreamManager {
  #slots = new Map(); // sessionId -> { active: Turn | null, pending: Turn[], unbound: boolean }

  #getOrCreate(sessionId) {
    let slot = this.#slots.get(sessionId);
    if (!slot) {
      slot = { active: null, pending: [], unbound: false };
      this.#slots.set(sessionId, slot);
    }
    return slot;
  }

  #gc(sessionId, slot) {
    if (slot && !slot.active && slot.pending.length === 0 && !slot.unbound) {
      this.#slots.delete(sessionId);
    }
  }

  /** Total active + queued bridge/mirror turns across all sessions. */
  get activeCount() {
    let total = 0;
    for (const slot of this.#slots.values()) {
      if (slot.active) total += 1;
      total += slot.pending.length;
    }
    return total;
  }

  /** Number of turns currently streaming (admitted) across all sessions. */
  get runningCount() {
    let total = 0;
    for (const slot of this.#slots.values()) {
      if (slot.active && !slot.active.ended) total += 1;
    }
    return total;
  }

  hasActiveTurn(sessionId) {
    const slot = this.#slots.get(sessionId);
    return Boolean(slot && (slot.active || slot.pending.length > 0));
  }

  hasRunningTurn(sessionId) {
    const slot = this.#slots.get(sessionId);
    return Boolean(slot?.active && !slot.active.ended);
  }

  headTurn(sessionId) {
    const slot = this.#slots.get(sessionId);
    if (!slot) return null;
    if (slot.active && !slot.active.ended) return slot.active;
    if (slot.unbound) return null;
    return slot.pending.length ? slot.pending[0] : null;
  }

  /** Pre-enqueue a Feishu Bridge turn waiting for DSH admission. */
  enqueue(sessionId, { sink = {}, meta = {}, requestId = null } = {}) {
    const turn = makeTurn(sessionId, { sink, meta, requestId });
    this.#getOrCreate(sessionId).pending.push(turn);
    return turn;
  }

  /**
   * Admit the pre-enqueued bridge turn matching `requestId` into `active`.
   * Returns the admitted turn, or `null` if no pending turn matches.
   */
  admit(sessionId, requestId) {
    const slot = this.#slots.get(sessionId);
    if (!slot || !requestId) return null;
    const idx = slot.pending.findIndex((t) => t.requestId === requestId);
    if (idx === -1) return null;
    const [turn] = slot.pending.splice(idx, 1);
    slot.active = turn;
    slot.unbound = false;
    return turn;
  }

  /** Attach an admitted mirror turn directly without disturbing queued bridge turns. */
  admitMirror(sessionId, { sink = {}, meta = {}, requestId = null } = {}) {
    const slot = this.#getOrCreate(sessionId);
    const turn = makeTurn(sessionId, { sink, meta, requestId });
    slot.active = turn;
    slot.unbound = false;
    return turn;
  }

  /** Mark the currently executing turn on `sessionId` as unmirrored so queued turns wait cleanly. */
  markUnbound(sessionId) {
    const slot = this.#getOrCreate(sessionId);
    if (!slot.active) slot.unbound = true;
  }

  /** Remove a turn whose `harness.prompt()` failed before executing. */
  remove(sessionId, turn) {
    const slot = this.#slots.get(sessionId);
    if (!slot) return;
    if (slot.active === turn) {
      slot.active = null;
    } else {
      const idx = slot.pending.indexOf(turn);
      if (idx !== -1) slot.pending.splice(idx, 1);
    }
    this.#gc(sessionId, slot);
    if (!turn.ended) {
      turn.ended = true;
      Promise.resolve(turn.sink.onCancel?.(turn)).catch(() => undefined).finally(() => turn.resolveDone());
    }
  }

  #resolveActiveForOutput(sessionId) {
    const slot = this.#slots.get(sessionId);
    if (!slot) return null;
    if (slot.active && !slot.active.ended) return slot.active;
    // Fallback auto-admission when streaming frames arrive without a `user/message` event.
    if (!slot.unbound && slot.pending.length > 0) {
      slot.active = slot.pending.shift();
      return slot.active;
    }
    return null;
  }

  /** Handle DSH `agent/assistant-stream` frame. */
  dispatchAssistantStream(agent, frame) {
    const sessionId = agent?.session?.id ?? agent?.sessionId ?? null;
    if (!sessionId || !frame) return;
    const turn = this.#resolveActiveForOutput(sessionId);
    if (!turn || turn.ended) return;

    if (frame.type === 'start') {
      turn.attemptId = frame.attemptId ?? null;
      if (turn.buffer.trim().length > 0) {
        turn.needsStepSeparator = true;
      }
      return;
    }

    const rawDelta = extractDelta(frame);
    if (!rawDelta) return;

    let emittedDelta = rawDelta;
    if (turn.needsStepSeparator) {
      turn.needsStepSeparator = false;
      if (!turn.buffer.endsWith('\n\n')) {
        const sep = turn.buffer.endsWith('\n') ? '\n' : '\n\n';
        emittedDelta = `${sep}${rawDelta}`;
      }
    }

    turn.buffer += emittedDelta;
    turn.sink.onDelta?.(emittedDelta, turn.buffer, turn);
  }

  /** Handle DSH `session/event`. */
  dispatchSessionEvent(session, event) {
    const sessionId = session?.id ?? session?.sessionId ?? null;
    if (!sessionId || !event) return;
    const slot = this.#slots.get(sessionId);
    if (!slot) return;

    if (event.type === 'turn/start') {
      if (!slot.active) slot.unbound = false;
      this.#gc(sessionId, slot);
      return;
    }

    if (event.type === 'assistant/message') {
      const turn = this.#resolveActiveForOutput(sessionId);
      if (!turn || turn.ended) return;
      const text = extractAssistantMessageText(event.data?.message ?? event.message).trim();
      if (text) turn.fallbackText = text;
      return;
    }

    if (!TERMINAL_EVENTS.has(event.type)) return;

    if (!slot.active && slot.unbound) {
      slot.unbound = false;
      this.#gc(sessionId, slot);
      return;
    }

    const turn = slot.active ?? (slot.pending.length > 0 ? slot.pending.shift() : null);
    slot.active = null;
    slot.unbound = false;
    this.#gc(sessionId, slot);
    if (!turn || turn.ended) return;

    turn.ended = true;
    const fallback = turn.fallbackText || (typeof event.data?.text === 'string' ? event.data.text.trim() : '');
    const finalText = (turn.buffer || fallback).trim();

    Promise.resolve(turn.sink.onEnd?.(finalText, { event, turn }))
      .catch(() => undefined)
      .finally(() => turn.resolveDone());
  }

  /** Cancel & drain all active and queued turns for a session (e.g. `/stop`). */
  cancelSession(sessionId) {
    const slot = this.#slots.get(sessionId);
    if (!slot) return 0;
    this.#slots.delete(sessionId);
    const list = [...(slot.active ? [slot.active] : []), ...slot.pending];
    for (const turn of list) {
      if (turn.ended) continue;
      turn.ended = true;
      Promise.resolve(turn.sink.onCancel?.(turn)).catch(() => undefined).finally(() => turn.resolveDone());
    }
    return list.length;
  }

  dispose() {
    for (const sessionId of [...this.#slots.keys()]) {
      this.cancelSession(sessionId);
    }
  }
}
