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
import { FeishuSkillManager } from './src/skills/provider.js';
import { registerFeishuTools } from './src/tools/index.js';

export const name = 'feishu-im';
export const inject = ['agents', 'connection', 'credentials', 'typertGateway'];

export async function apply(ctx, config = {}) {
  const logger = typeof ctx.logger === 'function' ? ctx.logger('feishu-im') : console;

  // Layer 3A · Unified single-app dual-identity core
  const core = await createCoreRuntime({
    config,
    credentials: ctx.credentials,
    logger,
  });
  core.userAuth.startKeepalive();
  ctx.effect(() => () => core.dispose(), 'feishu-im: core runtime');

  // Layer 1 · Built-in generic skills + extensible custom directory
  const skills = new FeishuSkillManager({
    customDir: core.paths.customSkillsDir,
    logger,
  });
  ctx.inject(['skills'], (skillCtx) => {
    const dispose = skills.install(skillCtx.skills);
    skillCtx.effect(() => dispose, 'feishu-im: skills provider');
  });

  // Layer 2 · 6 orthogonal DSH tools (activated when app is configured)
  ctx.inject(['tools'], (toolCtx) => {
    registerFeishuTools(toolCtx.tools, { core });
  });

  logger.info?.('[feishu-im] core, skills and 6 orthogonal tools initialized');
  return { core, skills };
}
