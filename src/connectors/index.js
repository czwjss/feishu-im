/**
 * Layer 3B · Connectors barrel & assembly.
 */
import { HarnessAdapter } from './harness.js';
import { SessionRouter } from './session-router.js';
import { InteractionController } from './interactions.js';
import { BotConnector } from './bot-channel.js';

export { HarnessAdapter } from './harness.js';
export { withTurnReaction } from './reaction.js';
export { SessionRouter } from './session-router.js';
export { InteractionController, buildApprovalCard, buildQuestionCard } from './interactions.js';
export { BotConnector } from './bot-channel.js';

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

  let bot = null;
  const interactions = new InteractionController({
    sendCard: (chatId, card) => bot.sendCard(chatId, card),
    updateCard: (messageId, card) => bot.updateCard(messageId, card),
    canApprove: (info) => bot.canManage(info),
    logger,
  });

  bot = new BotConnector({
    core,
    harness,
    router,
    interactions,
    ...(channelFactory ? { channelFactory } : {}),
    logger,
  });

  return {
    harness,
    router,
    interactions,
    bot,
    async dispose() {
      interactions.dispose();
      await bot.stop();
    },
  };
}
