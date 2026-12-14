/**
 * @czwjss/feishu-im — DeepSeek Harness Feishu plugin.
 *
 * Entry point wires all four layers:
 *   - Layer 1: Skills (ctx.skills bundled provider)
 *   - Layer 2: Tools (4 UAT-first domain tools + exclusive `feishu_control` for `feishu-control` preset)
 *   - Layer 3: Unified Core + Single-Admin Remote Bridge (`BotConnector` / `BridgeRouter`) + User Avatar poller
 *   - Layer 4: Management Console RPC (/api/feishu-im) & SSE (/api/feishu-im/events)
 */
import { readFileSync } from 'node:fs';
import { createCoreRuntime } from './src/core/index.js';
import { FeishuSkillManager } from './src/skills/provider.js';
import { registerFeishuTools } from './src/tools/index.js';
import {
  CONTROL_PERSONA_PROMPT,
  createConnectors,
  isControlAgent,
  registerControlPreset,
} from './src/connectors/index.js';
import {
  createConsoleRpcHandler,
  createControlService,
  installConsoleEvents,
  installConsoleRpc,
  installConsoleSkinPreview,
} from './src/console/index.js';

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
  let agentPresetsSvc = null;
  let disposed = false;

  const shouldStartBridge = () => Boolean(
    core.configStore.app && core.configStore.bridge?.enabled !== false,
  );

  // Layer 3A · Unified single-app dual-identity core
  const core = await createCoreRuntime({
    config,
    credentials: ctx.credentials,
    logger,
    onRegistered: async () => {
      if (disposed || !shouldStartBridge()) return;
      await connectors?.bot?.start?.().catch((err) => {
        logger.warn?.('[feishu-im] bridge connect after registration failed:', err?.message);
      });
    },
  });
  core.userAuth.startKeepalive();
  ctx.effect(() => () => {
    disposed = true;
    return core.dispose();
  }, 'feishu-im: core runtime');

  // Layer 3B · Single-admin remote bridge connector, focus router, AdminNotifier & Avatar poller
  connectors = await createConnectors({ ctx, core, logger });
  if (disposed) {
    await connectors.dispose();
    return;
  }
  ctx.effect(() => () => {
    disposed = true;
    return connectors.dispose();
  }, 'feishu-im: connectors');

  // Layer 1 · Built-in generic skills provider
  const skills = new FeishuSkillManager();
  ctx.inject(['skills'], (skillCtx) => {
    const dispose = skills.install(skillCtx.skills);
    skillCtx.effect(() => dispose, 'feishu-im: skills provider');
  });

  // Exclusive `feishu-control` preset registration (lazy catalog reads — never call list() in apply())
  const listAgentPresets = () => agentPresetsSvc?.list?.() ?? [];
  ctx.inject(['agentPresets'], (presetCtx) => {
    presetCtx.effect(() => {
      agentPresetsSvc = presetCtx.agentPresets ?? null;
      const unregisterPreset = typeof registerControlPreset === 'function' && agentPresetsSvc
        ? registerControlPreset(agentPresetsSvc, { logger })
        : null;
      return () => {
        if (agentPresetsSvc === presetCtx.agentPresets) agentPresetsSvc = null;
        return unregisterPreset?.();
      };
    }, 'feishu-im: agent presets');
  });

  const checkControl = (agent) => isControlAgent(agent, {
    agentPresets: agentPresetsSvc,
    router: connectors?.router,
    avatarStore: connectors?.avatar?.store,
  });

  // Shared control service reused by both HTTP Console RPC and `feishu_control` tool (excludes clearApp / revokeUserAuth)
  const controlService = createControlService({
    core,
    connectors,
    listAgentPresets: () => listAgentPresets(),
    version: PKG_VERSION,
    logger,
  });

  // System prompt contexts & avatar-scoped non-decaying rules (zero pollution to unrelated DSH sessions)
  ctx.inject(['systemPrompt'], (promptCtx) => {
    promptCtx.effect(() => promptCtx.systemPrompt.context({
      name: 'feishu-im:control-persona',
      order: 10,
      interpolate: false,
      text: (assembly) => (checkControl(assembly?.agent) ? CONTROL_PERSONA_PROMPT : ''),
    }), 'feishu-im: control persona');

    if (typeof promptCtx.systemPrompt.section === 'function') {
      promptCtx.effect(() => promptCtx.systemPrompt.section({
        name: 'feishu-im:avatar-rules',
        order: 9500,
        interpolate: false,
        text: (assembly) => connectors.avatar.dispatcher.systemSectionForSession(assembly?.agent?.session),
      }), 'feishu-im: avatar rules');
    }

    promptCtx.effect(() => promptCtx.systemPrompt.context({
      name: 'feishu-im:source',
      order: 120,
      interpolate: false,
      text: (assembly) => connectors.avatar.dispatcher.contextForSession(assembly?.agent?.session),
    }), 'feishu-im: source context');
  });

  // Layer 2 · 4 UAT-first domain tools + exclusive `feishu_control` tool
  ctx.inject(['tools'], (toolCtx) => {
    toolCtx.effect(() => {
      const registered = registerFeishuTools(toolCtx.tools, {
        core,
        harness: connectors.harness,
        avatarSendTracker: connectors.avatar.dispatcher,
        adminNotifier: connectors.adminNotifier,
        isControlAgent: checkControl,
        controlDeps: controlService,
        logger,
      });
      return () => registered.dispose?.();
    }, 'feishu-im: tools');
  });

  // Restrict host global tools (`working_directory`, `load_workspace_dependencies`, 3rd-party globals) inside `feishu-control` agents
  const agentRestrictDisposers = new Set();
  ctx.effect(() => {
    const off = ctx.on('agent/created', (payload) => {
      try {
        const agent = payload?.agent ?? payload;
        if (!checkControl(agent)) return;
        const toolsSvc = agent?.ctx?.tools;
        if (typeof toolsSvc?.restrict !== 'function') return;
        let tracked = null;
        let cleaned = false;
        const applyRestrict = () => {
          let rawDispose;
          try {
            rawDispose = toolsSvc.restrict({ allow: ['feishu_control'] });
          } catch (err) {
            logger.warn?.('[feishu-im] restrict host tools on feishu-control agent failed:', err?.message);
            return undefined;
          }
          let rawDisposed = false;
          return () => {
            cleaned = true;
            if (tracked) agentRestrictDisposers.delete(tracked);
            if (!rawDisposed && typeof rawDispose === 'function') {
              rawDisposed = true;
              try { rawDispose(); } catch {}
            }
          };
        };
        const dispose = typeof agent.ctx?.effect === 'function'
          ? agent.ctx.effect(applyRestrict, 'feishu-im: control tool restrict')
          : applyRestrict();
        if (!cleaned && typeof dispose === 'function') {
          tracked = () => {
            cleaned = true;
            agentRestrictDisposers.delete(tracked);
            try { dispose(); } catch {}
          };
          agentRestrictDisposers.add(tracked);
        }
      } catch (err) {
        logger.warn?.('[feishu-im] agent/created restrict hook error:', err?.message);
      }
    }, { global: true });
    return () => {
      off?.();
      for (const dispose of [...agentRestrictDisposers]) dispose();
      agentRestrictDisposers.clear();
    };
  }, 'feishu-im: control tool restriction');

  // Layer 4 · Management Console RPC (/api/feishu-im) & SSE (/api/feishu-im/events)
  const rpcHandler = createConsoleRpcHandler({
    core,
    connectors,
    controlService,
    listAgentPresets: () => listAgentPresets(),
    version: PKG_VERSION,
    logger,
  });
  ctx.effect(() => installConsoleRpc(ctx, rpcHandler), 'feishu-im: console rpc');
  ctx.effect(
    () => installConsoleEvents(ctx, connectors.avatar, { bridge: connectors.bot }),
    'feishu-im: console events',
  );
  ctx.effect(
    () => installConsoleSkinPreview(ctx, core.skins),
    'feishu-im: console skin preview',
  );

  // Host event bindings for Bridge streaming / mirroring & single-admin Card 2.0 approvals/questions
  const notifier = connectors.adminNotifier ?? connectors.bot;
  ctx.effect(() => ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    connectors.bot.dispatchAssistantStream(agent, frame);
  }, { global: true }), 'feishu-im: assistant stream');

  ctx.effect(() => ctx.on('agent/inbox/claimed', (payload) => {
    connectors.avatar.dispatcher.dispatchInboxClaimed(payload);
  }, { global: true }), 'feishu-im: inbox claimed');

  ctx.effect(() => ctx.on('session/event', (session, event) => {
    connectors.avatar.dispatcher.dispatchSessionEvent(session, event);
    connectors.bot.dispatchSessionEvent(session, event);
  }, { global: true }), 'feishu-im: session events');

  ctx.effect(() => ctx.on('approval/request', (request, next) => (
    notifier.handleApproval(request, next)
  ), { global: true, prepend: true }), 'feishu-im: approvals');

  ctx.effect(() => ctx.on('user-questions/request', (request, next) => (
    notifier.handleQuestion(request, next)
  ), { global: true, prepend: true }), 'feishu-im: questions');

  // Start Bot WebSocket remote bridge if configured and enabled
  if (!disposed && shouldStartBridge()) {
    await connectors.bot.start().catch((err) => {
      logger.warn?.('[feishu-im] initial bridge connect failed:', err?.message);
    });
  }

  // Start User Avatar poller if enabled in config
  if (!disposed) {
    connectors.avatar.start();
  }
}
