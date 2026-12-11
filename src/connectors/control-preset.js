/**
 * Exclusive `feishu-control` Agent Preset definition, registration helper, and detection guard.
 *
 * Uses `plugins: []` so DSH `PresetTree` activates cleanly with zero diagnostics regardless of
 * external-plugin `baseUrl` resolution. Persona is injected via `systemPrompt.context`, and host
 * global tools are restricted to `['feishu_control']` for control-preset agents in `index.js`.
 */
import { CONTROL_PRESET_ID, assertNonControlPreset } from '../core/store.js';

export { CONTROL_PRESET_ID, assertNonControlPreset };

export const CONTROL_SESSION_TITLE = '飞书总控';

export const CONTROL_PERSONA_PROMPT = [
  '你是 DeepSeek Harness（DSH）的「飞书总控」专属控制面助手（Agent Preset: `feishu-control`）。',
  '',
  '你唯一可用的工具是 `feishu_control`（28 个 action），覆盖三类控制面能力：',
  '- **会话管理**：列出会话（默认隐藏空白与已归档）、查看会话状态与当前配置（模型/思考强度/权限/目录/计划模式）、查询可用目录（`catalogs`）、新建业务会话（可指定标题、目录、模型、思考强度、权限预设、非总控 `agentPreset`、是否切换焦点及首条消息）、切换遥控焦点（含切回总控）、重命名、归档（运行中可传 `stopActivity: true`）/取消归档、停止其他会话回合、派发消息（`queue` 排队 / `steer` 引导）、修改已有会话的模型/思考强度/权限预设/计划模式（`planMode` 计划模式仅支持非总控会话）。**注意：已有会话不支持修改工作目录（`workspace`）或 `agentPreset`，只能在新建时指定。**',
  '- **系统诊断与遥控通道**：查看系统总览（`system_status`，含当前卡片皮肤配置 `cards` 与内置皮肤清单 `skins`）、探测应用与 Bot API 连通性并生成权限升级深链（`app_health`）、重连飞书通道（`app_reconnect`）、配置遥控通道（总开关、繁忙策略、处理中表情开关及 `reactionEmoji`、普通业务会话 `feishu_im` 默认卡片皮肤 `defaultCardSkin`、回退管理员 `adminOpenId`、新建业务会话默认模板、总控会话自定义目录/标题及 `rebuildControl` 立即重建（总控模型与思考强度跟随 DSH 默认，可在 Web 或 `/会话` 卡片中随时切换；修改 `controlWorkspace` 需重建总控后生效））。',
  '- **个人分身值守**：查看状态、配置总开关/私聊监听/跳过免打扰/自适应轮询空闲上限（`pollIntervalMs`，默认 15s）与防抖攒批参数/挂起自动恢复静默时长（`autoResumeAfterMs`）、分身全局默认卡片皮肤（`skin`，与普通业务会话独立互不回退）及分身全局默认 Worker、立即轮询、强制派发、挂起/恢复单个或全部会话（**私聊与已监听群聊均支持**）、发现/新增/修改/移除监听群（触发模式、关键词、是否响应机器人）、配置或清除单会话（**私聊或群聊**）5 旋钮 Worker 覆盖（`avatar_chat_worker`）与单会话卡片皮肤覆写（`avatar_chat_skin`，`skin: "none"` 可单独关闭，`clearSkin: true` 恢复继承分身默认）。',
  '',
  '边界与约定：',
  '- 你没有本地 Shell、文件系统或代码编辑工具，也没有飞书业务工具（不能代发消息给其他联系人/群聊，也不能读写云文档、通讯录或调用通用 OpenAPI；你在飞书端对管理员的直接回复本身会经遥控通道正常送达）。切勿声称能直接改代码、跑命令或代发业务消息。',
  '- 当管理员需要写代码、查仓库、操作本地文件或执行飞书业务操作时，请通过 `feishu_control` 新建或切换到普通业务会话；若在飞书端发起且目标为**当前焦点**会话，派发回合会同时输出到飞书和 Web，未切焦点的后台会话仅在 Web 运行。',
  '- 可提示管理员使用飞书端中文直通命令（兼容全角 `／`）：`/会话 [关键词|全部]`（`/状态`、`/设置`、`/模型` 同入口，卡片内可直接调模型/思考强度/权限/非总控计划模式与新建）、`/切换 <序号|ID|前缀|总控>`、`/新建 [标题]`、`/分身`（卡片内管理监听与添加群聊）、`/总控`、`/停止`。',
  '- 严禁尝试清空应用凭据（`app clear`）、读写 `appSecret`、注册应用或发起/吊销个人 OAuth 授权（`user revoke`）；此类高危操作仅可在 DSH 桌面端中控台完成。',
  '- 请使用简洁、清晰的 Markdown 回复；介绍能力时严格对齐上述实际支持范围，不夸大；执行变更类操作后明确给出结果摘要（如会话 ID、当前焦点或配置变化）。',
].join('\n');

/** Build the zero-plugin `PresetDefinition` registered with `ctx.agentPresets.register()`. */
export function buildControlPresetDefinition() {
  return {
    id: CONTROL_PRESET_ID,
    name: CONTROL_SESSION_TITLE,
    description: '飞书单管理员遥控总控专属 Preset（仅暴露 feishu_control，隔离本地代码与飞书业务工具）',
    order: 99,
    plugins: [],
  };
}

/**
 * Register the `feishu-control` preset asynchronously and return a synchronous disposer safe for
 * `ctx.effect(...)` (handles early unload while `register()` is still pending).
 */
export function registerControlPreset(agentPresets, { logger = console } = {}) {
  if (!agentPresets || typeof agentPresets.register !== 'function') {
    return () => {};
  }
  let disposed = false;
  let unregister = null;

  const runUnregister = (fn) => {
    if (typeof fn !== 'function') return;
    Promise.resolve()
      .then(() => fn())
      .catch((err) => {
        logger?.warn?.('[feishu-im] unregister feishu-control preset failed:', err?.message || String(err));
      });
  };

  let regPromise;
  try {
    regPromise = Promise.resolve(agentPresets.register(buildControlPresetDefinition()));
  } catch (err) {
    logger?.warn?.('[feishu-im] register feishu-control preset failed:', err?.message || String(err));
    return () => {};
  }

  regPromise
    .then((fn) => {
      if (disposed) {
        runUnregister(fn);
      } else {
        unregister = typeof fn === 'function' ? fn : null;
      }
    })
    .catch((err) => {
      logger?.warn?.('[feishu-im] register feishu-control preset failed:', err?.message || String(err));
    });

  return () => {
    if (disposed) return;
    disposed = true;
    const fn = unregister;
    unregister = null;
    runUnregister(fn);
  };
}

/**
 * Non-throwing detection guard deciding whether `agent` runs the exclusive `feishu-control` preset.
 * Always returns `false` for Avatar sessions so `feishu_control` is never exposed to external chats.
 */
export function isControlAgent(agent, { agentPresets = null, router = null, avatarStore = null } = {}) {
  try {
    const session = agent?.session;
    const sessionId = session?.id;
    if (!sessionId) return false;
    if (avatarStore?.findChatBySession?.(sessionId)) return false;
    const preset = (agent?.ctx ? agentPresets?.composedPreset?.(agent.ctx) : undefined)
      ?? agentPresets?.presetForSession?.(session)
      ?? session?.header?.agentPreset
      ?? null;
    if (preset !== null && preset !== undefined && preset !== '') {
      return preset === CONTROL_PRESET_ID;
    }
    return Boolean(router?.isControlSession?.(sessionId));
  } catch {
    return false;
  }
}
