/**
 * Per-session FIFO DSH Turn Stream coordinator (used by `BotConnector` CardKit 2.0 streaming).
 *
 * Guarantees:
 * - FIFO turn queueing (concurrent prompts never clobber an active turn)
 * - Multi-step tool-call paragraph separation on `frame.type === 'start'`
 * - Authoritative `assistant/message` fallback when a model skips streaming frames
 * - Unified terminal handling for `turn/end | turn/error | turn/cancelled | turn/aborted`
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

export class TurnStreamManager {
  #queues = new Map(); // sessionId -> Turn[]

  get activeCount() {
    let total = 0;
    for (const list of this.#queues.values()) total += list.length;
    return total;
  }

  hasActiveTurn(sessionId) {
    return Boolean(this.#queues.get(sessionId)?.length);
  }

  headTurn(sessionId) {
    const list = this.#queues.get(sessionId);
    return list?.length ? list[0] : null;
  }

  /**
   * Enqueue a turn onto `sessionId`'s FIFO stream queue.
   *
   * `sink` callbacks:
   * - `onDelta(delta, fullText, turn)` — called on each text delta
   * - `onEnd(finalText, { event, turn })` — called once on terminal session event (may return Promise)
   * - `onCancel(turn)` — called if cancelled explicitly via `cancelSession()` / `dispose()` (may return Promise)
   */
  enqueue(sessionId, { sink = {}, meta = {} } = {}) {
    let resolveDone;
    const donePromise = new Promise((r) => { resolveDone = r; });

    const turn = {
      sessionId,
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

    const list = this.#queues.get(sessionId);
    if (list) list.push(turn);
    else this.#queues.set(sessionId, [turn]);
    return turn;
  }

  /** Remove a turn whose `harness.prompt()` failed before executing. */
  remove(sessionId, turn) {
    const list = this.#queues.get(sessionId);
    if (!list) return;
    const idx = list.indexOf(turn);
    if (idx !== -1) list.splice(idx, 1);
    if (list.length === 0) this.#queues.delete(sessionId);
    if (!turn.ended) {
      turn.ended = true;
      Promise.resolve(turn.sink.onCancel?.(turn)).catch(() => undefined).finally(() => turn.resolveDone());
    }
  }

  /** Handle DSH `agent/assistant-stream` frame. */
  dispatchAssistantStream(agent, frame) {
    const sessionId = agent?.session?.id ?? agent?.sessionId ?? null;
    if (!sessionId || !frame) return;
    const turn = this.headTurn(sessionId);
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
    const turn = this.headTurn(sessionId);
    if (!turn || turn.ended) return;

    if (event.type === 'assistant/message') {
      const text = extractAssistantMessageText(event.data?.message ?? event.message).trim();
      if (text) turn.fallbackText = text;
      return;
    }

    if (!TERMINAL_EVENTS.has(event.type)) return;

    const list = this.#queues.get(sessionId);
    if (list?.length && list[0] === turn) {
      list.shift();
      if (list.length === 0) this.#queues.delete(sessionId);
    }

    turn.ended = true;
    const fallback = turn.fallbackText || (typeof event.data?.text === 'string' ? event.data.text.trim() : '');
    const finalText = (turn.buffer || fallback).trim();

    Promise.resolve(turn.sink.onEnd?.(finalText, { event, turn }))
      .catch(() => undefined)
      .finally(() => turn.resolveDone());
  }

  /** Cancel & drain all active and queued turns for a session (e.g. `/stop` or `/new`). */
  cancelSession(sessionId) {
    const list = this.#queues.get(sessionId);
    if (!list?.length) return 0;
    this.#queues.delete(sessionId);
    for (const turn of list) {
      if (turn.ended) continue;
      turn.ended = true;
      Promise.resolve(turn.sink.onCancel?.(turn)).catch(() => undefined).finally(() => turn.resolveDone());
    }
    return list.length;
  }

  dispose() {
    for (const sessionId of [...this.#queues.keys()]) {
      this.cancelSession(sessionId);
    }
  }
}
