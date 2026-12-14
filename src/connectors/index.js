/**
 * Layer 3B · Connectors barrel & assembly (single-admin Bot P2P remote bridge + User Avatar poller).
 */
import { HarnessAdapter } from './harness.js';
import { BridgeRouter } from './session-router.js';
import { InteractionController } from './interactions.js';
import { BotConnector } from './bot-channel.js';
import { AvatarStore } from './avatar-store.js';
import { AvatarDispatcher } from './avatar-dispatcher.js';
import { UserAvatarPoller } from './avatar-poller.js';

export { HarnessAdapter } from './harness.js';
export { withTurnReaction } from './reaction.js';
export { TurnStreamManager } from './turn-stream.js';
export * from './worker-session.js';
export * from './control-preset.js';
export {
  BridgeRouter,
  extractRawSessionTitle,
  isBlankSession,
  filterVisibleSessions,
} from './session-router.js';
export {
  InteractionController,
  buildApprovalCard,
  buildQuestionCard,
  buildSessionSwitcherCard,
  buildNewSessionCard,
  buildAvatarStatusCard,
  buildAvatarAddGroupCard,
  buildClosedCard,
  createQuestionAbortedError,
} from './interactions.js';
export { BotConnector } from './bot-channel.js';
export * from './avatar-store.js';
export {
  AVATAR_SYSTEM_SECTION,
  AvatarDispatcher,
  renderAvatarBatchText,
  renderRecentContextBlock,
} from './avatar-dispatcher.js';
export { UserAvatarPoller } from './avatar-poller.js';

export async function createConnectors({
  ctx,
  core,
  harness = new HarnessAdapter(ctx),
  channelFactory = undefined,
  logger = console,
}) {
  const router = await new BridgeRouter({
    path: core.paths.bridgeState,
    configStore: core.configStore,
    harness,
    dshHome: core.paths.home,
  }).load();

  const avatarStore = await new AvatarStore({
    configPath: core.paths.avatarConfig,
    statePath: core.paths.avatarState,
  }).load();

  const avatarDispatcher = new AvatarDispatcher({
    core,
    store: avatarStore,
    harness,
    logger,
  });

  const avatar = new UserAvatarPoller({
    core,
    store: avatarStore,
    dispatcher: avatarDispatcher,
    logger,
  });

  let bot = null;
  const interactions = new InteractionController({
    sendCard: (target, card) => bot.sendCard(target, card),
    updateCard: (messageId, card) => bot.updateCard(messageId, card),
    canApprove: (info) => bot.canManage(info),
    getBotName: () => bot?.getStatus?.()?.botName ?? core?.configStore?.app?.botName ?? '',
    logger,
  });

  bot = new BotConnector({
    core,
    harness,
    router,
    interactions,
    avatar,
    avatarStore,
    avatarDispatcher,
    listAgentPresets: () => ctx?.get?.('agentPresets')?.list?.() ?? [],
    ...(channelFactory ? { channelFactory } : {}),
    logger,
  });

  const adminNotifier = bot.asAdminNotifier();
  avatarDispatcher.setSuspendSessionHook((sid) => adminNotifier.dismissSession(sid));

  return {
    harness,
    router,
    interactions,
    bot,
    adminNotifier,
    avatar,
    async dispose() {
      avatar.dispose();
      await avatarStore.flush().catch(() => undefined);
      router.dispose();
      interactions.dispose();
      await bot.dispose();
    },
  };
}
