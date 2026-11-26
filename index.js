/**
 * @czwjss/feishu-im — DeepSeek Harness Feishu plugin (v2 architecture).
 *
 * Entry point only wires the four layers:
 *   - Layer 1: Skills (ctx.skills bundled + custom directory provider)
 *   - Layer 2: Tools (6 orthogonal tools with unified bot/user identity)
 *   - Layer 3: Core + Bot Connector (SDK LarkChannel, registerApp, Card 2.0 interactions, stateless reactions)
 *   - Layer 4: Management Console RPC (~9 grouped endpoints)
 */

export const name = 'feishu-im';
export const inject = ['agents', 'connection', 'credentials', 'typertGateway'];

export async function apply(ctx, _config = {}) {
  const logger = typeof ctx.logger === 'function' ? ctx.logger('feishu-im') : console;
  logger.info?.('[feishu-im] skeleton loaded; awaiting Phase 1–4 implementation');
}
