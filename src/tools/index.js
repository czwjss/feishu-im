/**
 * Layer 2 · 4 Domain Tools assembly & DSH `ctx.tools` registration:
 *   - feishu_contact: 通讯录查人 / 查自己 / 查部门
 *   - feishu_im:      聊天收发 / 查群 / 查成员 / 搜消息 / 拉历史 / 看图与附件
 *   - feishu_docs:    云文档读写 / 知识库 / 云盘文件管理
 *   - feishu_api:     其余 21 域 OpenAPI 通用调用
 */
import { createContactTool } from './contact.js';
import { createImTool } from './im.js';
import { createDocsTool } from './docs.js';
import { createRawApiTool } from './raw-api.js';

export * from './contract.js';
export { createContactTool, normalizeSearchUserItem } from './contact.js';
export { createImTool, normalizeMentions, sanitizeCardMarkdown, sniffImageMediaType } from './im.js';
export { createDocsTool } from './docs.js';
export { createRawApiTool } from './raw-api.js';

export function createFeishuTools({ core, harness = null }) {
  return [
    createContactTool({ core, harness }),
    createImTool({ core, harness }),
    createDocsTool({ core, harness }),
    createRawApiTool({ core, harness }),
  ];
}

export function registerFeishuTools(toolsRegistry, { core, harness = null }) {
  if (!toolsRegistry || typeof toolsRegistry.register !== 'function') return [];
  const isConfigured = () => Boolean(core.configStore.app);
  const tools = createFeishuTools({ core, harness });
  for (const tool of tools) {
    toolsRegistry.register(tool, { when: isConfigured });
  }
  return tools;
}
