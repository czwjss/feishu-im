/**
 * Layer 2 · Orthogonal tool suite assembly & DSH `ctx.tools` registration.
 */
import { createImSendTool } from './im-send.js';
import { createImReadTool } from './im-read.js';
import { createImMediaTool } from './im-media.js';
import { createDocTool } from './doc.js';
import { createDriveWikiTool } from './drive-wiki.js';
import { createRawApiTool } from './raw-api.js';

export * from './contract.js';
export { createImSendTool, normalizeMentions, sanitizeCardMarkdown } from './im-send.js';
export { createImReadTool } from './im-read.js';
export { createImMediaTool, sniffImageMediaType } from './im-media.js';
export { createDocTool } from './doc.js';
export { createDriveWikiTool } from './drive-wiki.js';
export { createRawApiTool } from './raw-api.js';

export function createFeishuTools({ core, harness = null }) {
  return [
    createImSendTool({ core, harness }),
    createImReadTool({ core, harness }),
    createImMediaTool({ core, harness }),
    createDocTool({ core, harness }),
    createDriveWikiTool({ core, harness }),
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
