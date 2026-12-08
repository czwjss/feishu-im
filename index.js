/**
 * @czwjss/feishu-im — DeepSeek Harness Feishu plugin.
 *
 * Entry point wires all four layers:
 *   - Layer 1: Skills (ctx.skills bundled + custom directory provider)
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
} from './src/console/index.js';

const PKG_VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version ?? '0.1.0';
  } catch {
    return '0.1.0';
  }
})();

function formatClock(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatSuspendReason(reason) {
  if (reason === 'manual') return '手动挂起';
  if (reason === 'owner_initiated') return '本人发起';
  return '本人接管';
}

function unconfiguredAvatarText(chat, label, action) {
  const isGroup = chat?.chatType === 'group';
  if (action === 'pause') {
    return isGroup
      ? `该群聊（${label}）已移出分身监听列表，无法挂起。`
      : `当前未开启活跃私聊监听，无法挂起（${label}）。`;
  }
  if (action === 'resume') {
    return isGroup
      ? `该群聊（${label}）已移出分身监听列表，请先在中控台重新添加。`
      : `当前未开启活跃私聊监听，请先在中控台开启后再恢复（${label}）。`;
  }
  if (isGroup) {
    return `飞书分身（${label}）：该群聊已移出分身监听列表。`;
  }
  if (chat?.suspended) {
    return `飞书分身（${label}）：活跃私聊监听未开启（此前已挂起 · ${formatSuspendReason(chat.suspendReason)}）。`;
  }
  return `飞书分身（${label}）：活跃私聊监听未开启。`;
}

/** Build native DSH `/avatar` slash command for pausing/resuming the active Avatar session. */
export function createAvatarCommand(avatar) {
  return {
    name: 'avatar',
    description: '查看、挂起或恢复当前飞书分身会话的自动监听',
    input: { hint: 'resume | pause | status' },
    async handler(invocation) {
      const sessionId = invocation?.agent?.session?.id ?? '';
      const info = avatar.sessionStatus(sessionId);
      if (!info.isAvatarSession || !info.chat) {
        return { kind: 'error', text: '当前会话不是飞书分身会话。' };
      }
      const sub = String(invocation?.rawInput ?? '').trim().toLowerCase();
      const label = info.chat.title || info.chat.chatId;
      const configured = info.configured !== false && info.chat.configured !== false;

      if (!sub || sub === 'status' || sub === '状态') {
        if (!configured) {
          return { kind: 'success', text: unconfiguredAvatarText(info.chat, label, 'status') };
        }
        if (info.chat.suspended) {
          const reason = formatSuspendReason(info.chat.suspendReason);
          const at = formatClock(info.chat.suspendedAt);
          if (info.chat.suspendReason === 'owner_initiated') {
            return {
              kind: 'success',
              text: `飞书分身（${label}）：未接入（${reason}${at ? ` · ${at}` : ''}），不计入接管提醒。执行 /avatar resume 可开启监听。`,
            };
          }
          return {
            kind: 'success',
            text: `飞书分身（${label}）：已挂起（${reason}${at ? ` · ${at}` : ''}），已停止监听。执行 /avatar resume 可恢复。`,
          };
        }
        return {
          kind: 'success',
          text: info.enabled
            ? `飞书分身（${label}）：监听中。执行 /avatar pause 可手动挂起。`
            : `飞书分身（${label}）：全局分身轮询未开启。`,
        };
      }

      if (sub === 'resume' || sub === 'on' || sub === '恢复') {
        if (!configured) {
          return { kind: 'error', text: unconfiguredAvatarText(info.chat, label, 'resume') };
        }
        if (!info.chat.suspended) {
          return { kind: 'success', text: `飞书分身（${label}）当前未挂起。` };
        }
        try {
          await avatar.resumeChat({ sessionId });
        } catch (err) {
          if (err?.code === 'not_configured') {
            return { kind: 'error', text: err.message || unconfiguredAvatarText(info.chat, label, 'resume') };
          }
          throw err;
        }
        return {
          kind: 'success',
          text: `已恢复飞书分身（${label}）监听，将从当前时刻起接收新消息并自动同步近期对话上下文。`,
        };
      }

      if (sub === 'pause' || sub === 'suspend' || sub === 'off' || sub === '挂起') {
        if (!configured) {
          return { kind: 'error', text: unconfiguredAvatarText(info.chat, label, 'pause') };
        }
        if (info.chat.suspended) {
          return { kind: 'success', text: `飞书分身（${label}）当前已处于挂起状态。` };
        }
        try {
          await avatar.suspendChat({ sessionId });
        } catch (err) {
          if (err?.code === 'not_configured') {
            return { kind: 'error', text: err.message || unconfiguredAvatarText(info.chat, label, 'pause') };
          }
          throw err;
        }
        return {
          kind: 'success',
          text: `已挂起飞书分身（${label}），不再监听或自动回复新消息。`,
        };
      }

      return { kind: 'error', text: '用法：/avatar [status | resume | pause]' };
    },
  };
}

export const name = 'feishu-im';
export const inject = ['agents', 'connection', 'credentials', 'typertGateway'];

export async function apply(ctx, config = {}) {
  const logger = typeof ctx.logger === 'function' ? ctx.logger('feishu-im') : console;
  let connectors = null;
  let agentPresetsSvc = null;

  const shouldStartBridge = () => Boolean(
    core.configStore.app && core.configStore.bridge?.enabled !== false,
  );

  // Layer 3A · Unified single-app dual-identity core
  const core = await createCoreRuntime({
    config,
    credentials: ctx.credentials,
    logger,
    onRegistered: async () => {
      if (!shouldStartBridge()) return;
      await connectors?.bot?.start?.().catch((err) => {
        logger.warn?.('[feishu-im] bridge connect after registration failed:', err?.message);
      });
    },
  });
  core.userAuth.startKeepalive();
  ctx.effect(() => () => core.dispose(), 'feishu-im: core runtime');

  // Layer 3B · Single-admin remote bridge connector, focus router, AdminNotifier & Avatar poller
  connectors = await createConnectors({ ctx, core, logger });
  ctx.effect(() => () => { void connectors.dispose(); }, 'feishu-im: connectors');

  // Layer 1 · Built-in generic skills + custom directory provider
  const skills = new FeishuSkillManager({
    customDir: core.paths.customSkillsDir,
    logger,
  });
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
    skills,
    connectors,
    listAgentPresets: () => listAgentPresets(),
    version: PKG_VERSION,
    logger,
  });

  // System prompt contexts: exclusive control persona + Avatar-only source header (zero bridge prompt injection)
  ctx.inject(['systemPrompt'], (promptCtx) => {
    promptCtx.effect(() => promptCtx.systemPrompt.context({
      name: 'feishu-im:control-persona',
      order: 10,
      text: (assembly) => (checkControl(assembly?.agent) ? CONTROL_PERSONA_PROMPT : ''),
    }), 'feishu-im: control persona');

    promptCtx.effect(() => promptCtx.systemPrompt.context({
      name: 'feishu-im:source',
      order: 120,
      text: (assembly) => connectors.avatar.dispatcher.contextForSession(assembly?.agent?.session?.id),
    }), 'feishu-im: source context');
  });

  // Layer 2 · 4 UAT-first domain tools + exclusive `feishu_control` tool
  ctx.inject(['tools'], (toolCtx) => {
    toolCtx.effect(() => {
      const registered = registerFeishuTools(toolCtx.tools, {
        core,
        harness: connectors.harness,
        avatarSendTracker: connectors.avatar.dispatcher,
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

  // Optional DSH slash command `/avatar [status | resume | pause]` in session composer
  ctx.inject(['commands'], (cmdCtx) => {
    if (typeof cmdCtx.commands?.register !== 'function') return;
    cmdCtx.effect(
      () => cmdCtx.commands.register(createAvatarCommand(connectors.avatar)),
      'feishu-im: avatar command',
    );
  });

  // Layer 4 · Management Console RPC (/api/feishu-im) & SSE (/api/feishu-im/events)
  const rpcHandler = createConsoleRpcHandler({
    core,
    skills,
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

  // Host event bindings for Bridge streaming / mirroring & single-admin Card 2.0 approvals/questions
  const notifier = connectors.adminNotifier ?? connectors.bot;
  ctx.effect(() => ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    connectors.bot.dispatchAssistantStream(agent, frame);
  }, { global: true }), 'feishu-im: assistant stream');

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
  if (shouldStartBridge()) {
    await connectors.bot.start().catch((err) => {
      logger.warn?.('[feishu-im] initial bridge connect failed:', err?.message);
    });
  }

  // Start User Avatar poller if enabled in config
  connectors.avatar.start();
}
