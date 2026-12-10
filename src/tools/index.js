/**
 * Layer 2 · Domain Tools + Exclusive `feishu_control` assembly & DSH `ctx.tools` registration:
 *   - feishu_contact: 通讯录查人 / 查自己 / 查部门
 *   - feishu_im:      聊天收发 / 查群 / 查成员 / 搜消息 / 拉历史 / 看图与附件
 *   - feishu_docs:    云文档读写 / 知识库 / 云盘文件管理
 *   - feishu_api:     其余 21 域 OpenAPI 通用调用
 *   - feishu_control: 飞书总控专用工具（仅 `feishu-control` 预设会话可见，与 4 业务工具双向隔离）
 */
import { createContactTool } from './contact.js';
import { createControlTool } from './control.js';
import { createImTool } from './im.js';
import { createDocsTool } from './docs.js';
import { createRawApiTool } from './raw-api.js';
import { isControlSessionAgent } from './contract.js';

export * from './contract.js';
export { createContactTool, normalizeSearchUserItem } from './contact.js';
export { createControlTool } from './control.js';
export { createImTool, normalizeMentions, sanitizeCardMarkdown, sniffImageMediaType } from './im.js';
export { createDocsTool } from './docs.js';
export { createRawApiTool } from './raw-api.js';

export function createFeishuTools({
  core,
  harness = null,
  avatarSendTracker = null,
  adminNotifier = null,
  isControlAgent = null,
}) {
  return [
    createContactTool({ core, harness, avatarSendTracker, isControlAgent }),
    createImTool({ core, harness, avatarSendTracker, adminNotifier, isControlAgent }),
    createDocsTool({ core, harness, avatarSendTracker, isControlAgent }),
    createRawApiTool({ core, harness, avatarSendTracker, isControlAgent }),
  ];
}

export function registerFeishuTools(
  toolsRegistry,
  {
    core,
    harness = null,
    avatarSendTracker = null,
    adminNotifier = null,
    controlDeps = null,
    isControlAgent = null,
    logger = console,
  },
) {
  const registered = [];
  const disposers = [];
  const disposeAll = () => {
    for (const dispose of disposers.splice(0).reverse()) {
      try {
        dispose();
      } catch (err) {
        logger?.warn?.(`[feishu-im] failed to dispose tool registration: ${err?.message ?? String(err)}`);
      }
    }
  };
  Object.defineProperty(registered, 'dispose', {
    value: disposeAll,
    configurable: true,
  });

  if (!toolsRegistry || typeof toolsRegistry.register !== 'function') return registered;
  const isConfigured = () => Boolean(core.configStore.app);
  const checkControl = (agent) => isControlSessionAgent(agent, { isControlAgent, avatarSendTracker });
  const businessWhen = (ctx) => isConfigured() && !checkControl(ctx?.agent);
  const controlWhen = (ctx) => checkControl(ctx?.agent);

  const registerOne = (tool, when) => {
    try {
      const dispose = toolsRegistry.register(tool, { when });
      if (typeof dispose === 'function') disposers.push(dispose);
      registered.push(tool);
    } catch (err) {
      logger?.error?.(
        `[feishu-im] failed to register tool "${tool?.name ?? 'unknown'}" (DSH tool contract mismatch?): ${err?.message ?? String(err)}`,
      );
    }
  };

  for (const tool of createFeishuTools({ core, harness, avatarSendTracker, adminNotifier, isControlAgent })) {
    registerOne(tool, businessWhen);
  }

  if (controlDeps) {
    const controlTool = createControlTool({
      controlService: controlDeps,
      harness,
      isControlAgent,
      avatarSendTracker,
    });
    registerOne(controlTool, controlWhen);
  }

  return registered;
}
