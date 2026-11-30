/**
 * Layer 3B · Connectors barrel & assembly (Bot WebSocket channel + User Avatar poller).
 */
import { HarnessAdapter } from './harness.js';
import { SessionRouter } from './session-router.js';
import { InteractionController } from './interactions.js';
import { BotConnector } from './bot-channel.js';
import { AvatarStore } from './avatar-store.js';
import { AvatarDispatcher } from './avatar-dispatcher.js';
import { UserAvatarPoller } from './avatar-poller.js';

export { HarnessAdapter } from './harness.js';
export { withTurnReaction } from './reaction.js';
export { TurnStreamManager } from './turn-stream.js';
export * from './worker-session.js';
export { SessionRouter } from './session-router.js';
export { InteractionController, buildApprovalCard, buildQuestionCard } from './interactions.js';
export { BotConnector } from './bot-channel.js';
export * from './avatar-store.js';
export { AvatarDispatcher, renderAvatarBatchText } from './avatar-dispatcher.js';
export { UserAvatarPoller } from './avatar-poller.js';

export async function createBotConnectors({
  ctx,
  core,
  harness = new HarnessAdapter(ctx),
  channelFactory = undefined,
  logger = console,
}) {
  const router = await new SessionRouter({
    path: core.paths.bindings,
    configStore: core.configStore,
    harness,
    dshHome: core.paths.home,
  }).load();

  const avatarStore = await new AvatarStore({
    configPath: core.paths.avatarConfig,
    statePath: core.paths.avatarState,
  }).load();

  let bot = null;
  let avatar = null;
  const interactions = new InteractionController({
    sendCard: (target, card) => bot.sendCard(target, card),
    updateCard: (messageId, card) => bot.updateCard(messageId, card),
    canApprove: (info) => bot.canManage(info),
    logger,
  });

  bot = new BotConnector({
    core,
    harness,
    router,
    interactions,
    avatarStore,
    onGroupActivity: (chatId) => avatar?.notifyGroupActivity?.(chatId),
    ...(channelFactory ? { channelFactory } : {}),
    logger,
  });

  const avatarDispatcher = new AvatarDispatcher({
    core,
    store: avatarStore,
    harness,
    logger,
  });

  avatar = new UserAvatarPoller({
    core,
    store: avatarStore,
    dispatcher: avatarDispatcher,
    logger,
  });

  return {
    harness,
    router,
    interactions,
    bot,
    avatar,
    async dispose() {
      avatar.dispose();
      interactions.dispose();
      await bot.stop();
    },
  };
}
