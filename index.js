/**
 * @czwjss/feishu-im — DeepSeek Harness Feishu plugin.
 *
 * Entry point wires all four layers:
 *   - Layer 1: Skills (ctx.skills bundled + custom directory provider)
 *   - Layer 2: Tools (4 domain tools: feishu_contact, feishu_im, feishu_docs, feishu_api)
 *   - Layer 3: Unified Core + Bot Connector (LarkChannel, Card 2.0 interactions, stateless reactions)
 *   - Layer 4: Management Console RPC (/api/feishu-im)
 */
import { readFileSync } from 'node:fs';
import { createCoreRuntime } from './src/core/index.js';
import { FeishuSkillManager } from './src/skills/provider.js';
import { registerFeishuTools } from './src/tools/index.js';
import { createBotConnectors } from './src/connectors/index.js';
import { createConsoleRpcHandler, installConsoleRpc } from './src/console/index.js';

const PKG_VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version ?? '0.1.0';
  } catch {
    return '0.1.0';
  }
})();

export const name = 'feishu-im';
export const inject = ['agents', 'connection', 'credentials', 'typertGateway'];

export async function apply(ctx, config = {}) {
  const logger = typeof ctx.logger === 'function' ? ctx.logger('feishu-im') : console;
  let connectors = null;

  // Layer 3A · Unified single-app dual-identity core
  const core = await createCoreRuntime({
    config,
    credentials: ctx.credentials,
    logger,
    onRegistered: async () => {
      await connectors?.bot?.start?.().catch((err) => {
        logger.warn?.('[feishu-im] bot connect after registration failed:', err?.message);
      });
    },
  });
  core.userAuth.startKeepalive();
  ctx.effect(() => () => core.dispose(), 'feishu-im: core runtime');

  // Layer 3B · Bot channel connector, session router & Card 2.0 interactions
  connectors = await createBotConnectors({ ctx, core, logger });
  ctx.effect(() => () => { void connectors.dispose(); }, 'feishu-im: bot connectors');

  // Layer 1 · Built-in generic skills + custom directory provider
  const skills = new FeishuSkillManager({
    customDir: core.paths.customSkillsDir,
    logger,
  });
  ctx.inject(['skills'], (skillCtx) => {
    const dispose = skills.install(skillCtx.skills);
    skillCtx.effect(() => dispose, 'feishu-im: skills provider');
  });

  // Minimal per-session source header (only active for Feishu Bot or Avatar sessions)
  ctx.inject(['systemPrompt'], (promptCtx) => {
    promptCtx.effect(() => promptCtx.systemPrompt.context({
      name: 'feishu-im:source',
      order: 120,
      text: (assembly) => {
        const sid = assembly?.agent?.session?.id;
        return connectors.router.contextForSession(sid)
          || connectors.avatar.dispatcher.contextForSession(sid);
      },
    }), 'feishu-im: source context');
  });

  // Layer 2 · 4 domain DSH tools
  ctx.inject(['tools'], (toolCtx) => {
    toolCtx.effect(() => {
      const registered = registerFeishuTools(toolCtx.tools, {
        core,
        harness: connectors.harness,
        avatarSendTracker: connectors.avatar.dispatcher,
        logger,
      });
      return () => registered.dispose?.();
    }, 'feishu-im: tools');
  });

  // Optional DSH agentPresets service for console catalog
  let listAgentPresets = () => [];
  ctx.inject(['agentPresets'], (presetCtx) => {
    presetCtx.effect(() => {
      listAgentPresets = () => presetCtx.agentPresets?.list?.() ?? [];
      return () => { listAgentPresets = () => []; };
    }, 'feishu-im: agent presets');
  });

  // Layer 4 · Management Console RPC (/api/feishu-im)
  const rpcHandler = createConsoleRpcHandler({
    core,
    skills,
    connectors,
    listAgentPresets: () => listAgentPresets(),
    version: PKG_VERSION,
    logger,
  });
  ctx.effect(() => installConsoleRpc(ctx, rpcHandler), 'feishu-im: console rpc');

  // Host event bindings for Bot streaming replies & Card 2.0 interactive approvals/questions
  ctx.effect(() => ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    connectors.bot.dispatchAssistantStream(agent, frame);
  }, { global: true }), 'feishu-im: assistant stream');

  ctx.effect(() => ctx.on('session/event', (session, event) => {
    connectors.avatar.dispatcher.dispatchSessionEvent(session, event);
    connectors.bot.dispatchSessionEvent(session, event);
  }, { global: true }), 'feishu-im: session events');

  ctx.effect(() => ctx.on('approval/request', (request, next) => (
    connectors.bot.handleApproval(request, next)
  ), { global: true, prepend: true }), 'feishu-im: approvals');

  ctx.effect(() => ctx.on('user-questions/request', (request, next) => (
    connectors.bot.handleQuestion(request, next)
  ), { global: true, prepend: true }), 'feishu-im: questions');

  // Start Bot WebSocket connection if already configured
  if (core.configStore.app) {
    await connectors.bot.start().catch((err) => {
      logger.warn?.('[feishu-im] initial bot connect failed:', err?.message);
    });
  }

  // Start User Avatar poller if enabled in config
  connectors.avatar.start();
}
