/**
 * Stateless per-turn emoji reaction helper.
 *
 * Adds a processing indicator (`Typing` by default) to the triggering message,
 * removes it in `finally` to keep the chat clean, and marks `DIZZY` only on failure.
 * All reaction calls are best-effort and never block or break the main turn.
 */
export async function withTurnReaction(channel, messageId, fn, {
  enabled = true,
  emoji = 'Typing',
  errorEmoji = 'DIZZY',
} = {}) {
  if (!enabled || !channel || !messageId) return fn();
  const reactionId = await Promise.resolve()
    .then(() => channel.addReaction(messageId, emoji))
    .catch(() => null);
  try {
    return await fn();
  } catch (err) {
    if (errorEmoji) {
      void Promise.resolve().then(() => channel.addReaction(messageId, errorEmoji)).catch(() => undefined);
    }
    throw err;
  } finally {
    if (reactionId) {
      void Promise.resolve().then(() => channel.removeReaction(messageId, reactionId)).catch(() => undefined);
    }
  }
}
