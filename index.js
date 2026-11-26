/**
 * @czwjss/feishu-im — DeepSeek Harness Feishu plugin (v2 architecture).
 *
 * Entry point only wires the four layers:
 *   - Layer 1: Skills (ctx.skills bundled + custom directory provider)
 *   - Layer 2: Tools (6 orthogonal tools with unified bot/user identity)
 *   - Layer 3: Core + Bot Connector (SDK LarkChannel, registerApp, Card 2.0 interactions, stateless reactions)
 *   - Layer 4: Management Console RPC (9 grouped endpoints)
 */
import { createCoreRuntime } from './src/core/index.js';

export const name = 'feishu-im';
export const inject = ['agents', 'connection', 'credentials', 'typertGateway'];

export async function apply(ctx, config = {}) {
  const logger = typeof ctx.logger === 'function' ? ctx.logger('feishu-im') : console;
  const core = await createCoreRuntime({
    config,
    credentials: ctx.credentials,
    logger,
  });
  core.userAuth.startKeepalive();
  ctx.effect(() => () => core.dispose(), 'feishu-im: core runtime');
  logger.info?.('[feishu-im] core runtime initialized');
  return core;
}
