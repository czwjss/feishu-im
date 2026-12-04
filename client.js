window.__ModuleLoader__.load({
  id: "@czwjss/feishu-im",
  factory(require) {
    const module = { exports: {} };
    (function (module, exports, require) {
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// client/index.jsx
var index_exports = {};
__export(index_exports, {
  createPlugin: () => createPlugin
});
module.exports = __toCommonJS(index_exports);
var import_react7 = __toESM(require("react"), 1);

// client/App.jsx
var import_react6 = __toESM(require("react"), 1);

// icon.svg
var icon_default = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256" role="img" aria-label="Feishu">%0A  <!-- Official Feishu app icon: unchanged 256px PNG from Lark.app/Contents/Resources/app.icns (ic08); bundle name Feishu, identifier com.electron.lark. -->%0A  <image width="256" height="256" href="data:image/png;base64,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"/>%0A</svg>%0A';

// client/rpc.js
var RPC_ENDPOINT = "feishu-im";
async function callRpc(connection, method, payload = {}) {
  if (!connection?.rpc || typeof connection.rpc.call !== "function") {
    throw new Error("DSH \u5BA2\u6237\u7AEF\u8FDE\u63A5\u670D\u52A1\u4E0D\u53EF\u7528");
  }
  const result = await connection.rpc.call("/api", RPC_ENDPOINT, { method, payload }, void 0);
  if (result?.ok === true) {
    return result.value;
  }
  const err = new Error(result?.error?.message || `RPC \u8C03\u7528\u5931\u8D25: ${method}`);
  err.code = result?.error?.code ?? "rpc-failed";
  err.details = result?.error?.details ?? {};
  throw err;
}

// client/styles.js
var CONSOLE_CSS = `
.fim-root {
  --fim-surface: var(--dsw-alias-bg-base, #ffffff);
  --fim-bg: color-mix(in srgb, var(--dsw-alias-bg-base, #ffffff) 96%, var(--dsw-alias-label-primary, #0f1115));
  --fim-subtle: color-mix(in srgb, var(--dsw-alias-bg-base, #ffffff) 93.5%, var(--dsw-alias-label-primary, #0f1115));
  --fim-subtle-hover: color-mix(in srgb, var(--dsw-alias-bg-base, #ffffff) 89.5%, var(--dsw-alias-label-primary, #0f1115));
  --fim-fg: var(--dsw-alias-label-primary, #141923);
  --fim-muted: var(--dsw-alias-label-secondary, #647084);
  --fim-border: color-mix(in srgb, var(--dsw-alias-label-primary, #0f1115) 9%, transparent);
  --fim-border-strong: color-mix(in srgb, var(--dsw-alias-label-primary, #0f1115) 15%, transparent);
  --fim-border-hover: color-mix(in srgb, var(--dsw-alias-label-primary, #0f1115) 24%, transparent);
  --fim-brand: #3370ff;
  --fim-brand-2: #245be6;
  --fim-brand-soft: color-mix(in srgb, #3370ff 11%, transparent);
  --fim-brand-soft-hover: color-mix(in srgb, #3370ff 17%, transparent);
  --fim-brand-ring: rgba(51, 112, 255, 0.16);
  --fim-ok: #00b365;
  --fim-ok-soft: color-mix(in srgb, #00b365 12%, transparent);
  --fim-warn: #e5930b;
  --fim-warn-soft: color-mix(in srgb, #e5930b 13%, transparent);
  --fim-err: #e5484d;
  --fim-err-soft: color-mix(in srgb, #e5484d 11%, transparent);
  --fim-violet: #6d5dfc;
  --fim-violet-soft: color-mix(in srgb, #6d5dfc 12%, transparent);
  --fim-shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.05);
  --fim-shadow: 0 1px 2px rgba(15, 23, 42, 0.04), 0 6px 20px rgba(15, 23, 42, 0.035);
  --fim-shadow-pop: 0 10px 30px rgba(15, 23, 42, 0.14), 0 2px 8px rgba(15, 23, 42, 0.06);
  --fim-radius: 14px;
  --fim-radius-md: 10px;
  --fim-radius-sm: 8px;
  --fim-h: 34px;
  --fim-h-sm: 28px;

  height: 100%;
  min-height: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  container-type: inline-size;
  background: var(--fim-bg);
  color: var(--fim-fg);
  font-size: 13px;
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}

:where(.fim-root) *, :where(.fim-root) *::before, :where(.fim-root) *::after { box-sizing: border-box; }
:where(.fim-root) button, :where(.fim-root) input, :where(.fim-root) select, :where(.fim-root) textarea { font: inherit; }
:where(.fim-root) button {
  cursor: pointer;
  transition: background .16s ease, border-color .16s ease, color .16s ease, box-shadow .16s ease, opacity .16s ease, transform .1s ease;
}
:where(.fim-root) button:active:not(:disabled) { transform: scale(0.985); }
:where(.fim-root) button:disabled { opacity: .46; cursor: not-allowed; }
:where(.fim-root) a { color: var(--fim-brand); text-decoration: none; }
:where(.fim-root) a:hover { text-decoration: underline; }
.fim-root code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  padding: 2px 6px;
  border-radius: 6px;
  background: var(--fim-subtle);
  color: var(--fim-fg);
}

@keyframes fim-spin { to { transform: rotate(360deg); } }
@keyframes fim-pulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(0, 179, 101, 0.42); } 50% { box-shadow: 0 0 0 5px rgba(0, 179, 101, 0); } }
@keyframes fim-pop-in { from { opacity: 0; transform: translateY(-4px) scale(0.985); } to { opacity: 1; transform: translateY(0) scale(1); } }
@keyframes fim-fade-in { from { opacity: 0; transform: translateY(-3px); } to { opacity: 1; transform: translateY(0); } }
.fim-spin { animation: fim-spin .8s linear infinite; }

/* \u2500\u2500\u2500 Top Workspace Header \u2500\u2500\u2500 */
.fim-topbar {
  flex: none;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  padding: 11px 22px;
  background: var(--fim-surface);
  border-bottom: 1px solid var(--fim-border);
  z-index: 20;
}
@container (max-width: 780px) {
  .fim-topbar {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    padding: 10px 14px;
  }
}
.fim-brand { display: flex; align-items: center; gap: 10px; min-width: 0; }
.fim-brand-logo {
  width: 30px;
  height: 30px;
  border-radius: 9px;
  background: linear-gradient(135deg, rgba(51, 112, 255, 0.14), rgba(0, 179, 101, 0.1));
  border: 1px solid rgba(51, 112, 255, 0.16);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}
.fim-brand h1 { margin: 0; font-size: 15px; font-weight: 680; letter-spacing: -.3px; white-space: nowrap; }
.fim-ver {
  font-size: 10.5px;
  font-weight: 560;
  color: var(--fim-muted);
  background: var(--fim-subtle);
  padding: 1px 6px;
  border-radius: 999px;
}

/* \u2500\u2500\u2500 Segmented Navigation / Inline Segmented Control \u2500\u2500\u2500 */
.fim-seg {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px;
  border-radius: 11px;
  background: var(--fim-subtle);
  border: 1px solid var(--fim-border);
}
.fim-seg-inline {
  display: inline-flex;
  width: 100%;
  height: var(--fim-h);
  padding: 3px;
  border-radius: var(--fim-radius-sm);
  background: var(--fim-subtle);
  border: 1px solid var(--fim-border);
}
.fim-seg-inline .fim-seg-btn {
  flex: 1;
  height: 100%;
  padding: 0 10px;
  font-size: 12px;
}
.fim-root .fim-seg-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 0;
  background: transparent;
  color: var(--fim-muted);
  padding: 6px 13px;
  border-radius: 8px;
  font-size: 12.5px;
  font-weight: 540;
  white-space: nowrap;
}
.fim-root .fim-seg-btn:hover:not(:disabled) { color: var(--fim-fg); }
.fim-root .fim-seg-btn[aria-selected="true"],
.fim-root .fim-seg-btn[data-active="true"] {
  background: var(--fim-surface);
  color: var(--fim-fg);
  font-weight: 630;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08), 0 0 0 1px var(--fim-border);
}
.fim-seg-badge {
  font-size: 10.5px;
  font-weight: 650;
  padding: 0 5px;
  min-width: 17px;
  height: 17px;
  border-radius: 999px;
  background: var(--fim-brand-soft);
  color: var(--fim-brand);
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.fim-seg-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--fim-ok);
  flex: none;
}

.fim-top-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: wrap;
}

/* \u2500\u2500\u2500 Status Chips \u2500\u2500\u2500 */
.fim-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  height: 24px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 560;
  background: var(--fim-subtle);
  color: var(--fim-muted);
  border: 1px solid transparent;
  white-space: nowrap;
}
.fim-chip-sm { height: 20px; padding: 0 7px; font-size: 11px; }
.fim-chip[data-tone="ok"] { background: var(--fim-ok-soft); color: var(--fim-ok); border-color: rgba(0, 179, 101, 0.16); }
.fim-chip[data-tone="warn"] { background: var(--fim-warn-soft); color: var(--fim-warn); border-color: rgba(229, 147, 11, 0.18); }
.fim-chip[data-tone="err"] { background: var(--fim-err-soft); color: var(--fim-err); border-color: rgba(229, 72, 77, 0.18); }
.fim-chip[data-tone="brand"] { background: var(--fim-brand-soft); color: var(--fim-brand); border-color: rgba(51, 112, 255, 0.18); }
.fim-dot { width: 6.5px; height: 6.5px; border-radius: 50%; background: currentColor; flex: none; }
.fim-chip[data-tone="ok"][data-pulse="true"] .fim-dot { animation: fim-pulse 2.2s ease-in-out infinite; }

/* \u2500\u2500\u2500 Hover Tooltips \u2500\u2500\u2500 */
.fim-tip {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.fim-root .fim-tip-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 15px;
  height: 15px;
  border-radius: 50%;
  border: 1px solid var(--fim-border-strong);
  color: var(--fim-muted);
  font-size: 10px;
  font-weight: 650;
  line-height: 1;
  cursor: help;
  flex: none;
  background: transparent;
  padding: 0;
}
.fim-root .fim-tip-icon:hover,
.fim-root .fim-tip-icon:focus-visible {
  border-color: var(--fim-brand);
  color: var(--fim-brand);
  background: var(--fim-brand-soft);
  outline: none;
}
.fim-tip-pop {
  position: absolute;
  left: 50%;
  bottom: calc(100% + 8px);
  transform: translateX(-50%) translateY(3px);
  width: max-content;
  max-width: 248px;
  padding: 7px 11px;
  border-radius: 9px;
  background: #161b26;
  color: #f8fafc;
  font-size: 11.5px;
  font-weight: 450;
  line-height: 1.45;
  white-space: normal;
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.24);
  opacity: 0;
  pointer-events: none;
  transition: opacity .14s ease, transform .14s ease;
  z-index: 60;
}
.fim-tip[data-align="left"] .fim-tip-pop { left: 0; transform: translateY(3px); }
.fim-tip[data-align="right"] .fim-tip-pop { left: auto; right: 0; transform: translateY(3px); }
.fim-tip[data-pos="bottom"] .fim-tip-pop { bottom: auto; top: calc(100% + 8px); transform: translateX(-50%) translateY(-3px); }
.fim-tip[data-pos="bottom"][data-align="left"] .fim-tip-pop,
.fim-tip[data-pos="bottom"][data-align="right"] .fim-tip-pop { transform: translateY(-3px); }
.fim-tip:hover .fim-tip-pop,
.fim-tip:focus-within .fim-tip-pop {
  opacity: 1;
  transform: translateX(-50%) translateY(0);
}
.fim-tip[data-align="left"]:hover .fim-tip-pop,
.fim-tip[data-align="left"]:focus-within .fim-tip-pop,
.fim-tip[data-align="right"]:hover .fim-tip-pop,
.fim-tip[data-align="right"]:focus-within .fim-tip-pop {
  transform: translateY(0);
}

/* \u2500\u2500\u2500 Main Scroll Canvas & Layout \u2500\u2500\u2500 */
.fim-main {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 20px 24px 32px;
}
.fim-canvas {
  max-width: 1120px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.fim-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  align-items: start;
}
.fim-grid-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  align-items: start;
}
.fim-workbench {
  display: grid;
  grid-template-columns: 280px minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
@container (max-width: 780px) {
  .fim-grid-2, .fim-grid-3, .fim-workbench { grid-template-columns: 1fr; }
  .fim-main { padding: 14px; }
}

/* \u2500\u2500\u2500 Cards \u2500\u2500\u2500 */
.fim-card {
  min-width: 0;
  padding: 18px 20px;
  border-radius: var(--fim-radius);
  border: 1px solid var(--fim-border);
  background: var(--fim-surface);
  box-shadow: var(--fim-shadow);
  display: flex;
  flex-direction: column;
  gap: 15px;
  transition: border-color .16s ease;
}
.fim-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.fim-card-title {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  font-size: 14.5px;
  font-weight: 660;
  letter-spacing: -.15px;
  margin: 0;
}
.fim-icon-badge {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  background: var(--fim-brand-soft);
  color: var(--fim-brand);
}
.fim-icon-badge[data-tone="ok"] { background: var(--fim-ok-soft); color: var(--fim-ok); }
.fim-icon-badge[data-tone="violet"] { background: var(--fim-violet-soft); color: var(--fim-violet); }
.fim-icon-badge[data-tone="warn"] { background: var(--fim-warn-soft); color: var(--fim-warn); }

.fim-section-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  font-weight: 640;
  color: var(--fim-muted);
  letter-spacing: .25px;
}
.fim-muted { color: var(--fim-muted); font-size: 12px; }
.fim-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.fim-between { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.fim-stack { display: flex; flex-direction: column; gap: 10px; }

/* \u2500\u2500\u2500 Compact Fact Strip (KV) \u2500\u2500\u2500 */
.fim-kv {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.fim-kv-item {
  padding: 10px 12px;
  border-radius: var(--fim-radius-md);
  background: var(--fim-subtle);
  border: 1px solid var(--fim-border);
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.fim-kv-label { font-size: 11px; color: var(--fim-muted); font-weight: 500; }
.fim-kv-val {
  font-size: 12.5px;
  font-weight: 580;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.fim-kv-val code { padding: 0; background: transparent; font-size: 12px; }

/* \u2500\u2500\u2500 Form Controls & Inputs \u2500\u2500\u2500 */
.fim-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.fim-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 560;
  color: var(--fim-muted);
}
.fim-input, .fim-textarea {
  width: 100%;
  min-width: 0;
  padding: 0 11px;
  height: var(--fim-h);
  border-radius: var(--fim-radius-sm);
  border: 1px solid var(--fim-border-strong);
  background: var(--fim-surface);
  color: var(--fim-fg);
  font-size: 12.5px;
  box-shadow: inset 0 1px 2px rgba(15, 23, 42, 0.025);
  transition: border-color .15s ease, box-shadow .15s ease, background .15s ease;
}
.fim-input-sm { height: var(--fim-h-sm); padding: 0 9px; font-size: 12px; }
.fim-input:hover:not(:disabled), .fim-textarea:hover:not(:disabled) { border-color: var(--fim-border-hover); }
.fim-input:focus, .fim-textarea:focus, .fim-editor:focus {
  outline: none;
  border-color: var(--fim-brand);
  box-shadow: 0 0 0 3px var(--fim-brand-ring);
}
.fim-input:disabled, .fim-textarea:disabled {
  background: var(--fim-subtle);
  color: var(--fim-muted);
  cursor: not-allowed;
}
.fim-input-wrap {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
  min-width: 0;
}
.fim-input-wrap .fim-input { padding-left: 31px; }
.fim-input-icon {
  position: absolute;
  left: 10px;
  color: var(--fim-muted);
  pointer-events: none;
  display: inline-flex;
  align-items: center;
}
.fim-textarea {
  height: auto;
  padding: 8px 11px;
  resize: vertical;
  min-height: 72px;
  line-height: 1.5;
}
.fim-editor {
  width: 100%;
  min-height: 390px;
  padding: 14px 16px;
  border-radius: var(--fim-radius-md);
  border: 1px solid var(--fim-border-strong);
  background: var(--fim-bg);
  color: var(--fim-fg);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.65;
  resize: vertical;
  transition: border-color .15s ease, box-shadow .15s ease;
}

/* \u2500\u2500\u2500 Custom Popover Select \u2500\u2500\u2500 */
.fim-sel {
  position: relative;
  width: 100%;
  min-width: 0;
}
.fim-root .fim-sel-trigger {
  width: 100%;
  min-width: 0;
  height: var(--fim-h);
  padding: 0 10px 0 11px;
  border-radius: var(--fim-radius-sm);
  border: 1px solid var(--fim-border-strong);
  background: var(--fim-surface);
  color: var(--fim-fg);
  font-size: 12.5px;
  font-weight: 480;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  text-align: left;
  box-shadow: var(--fim-shadow-sm);
}
.fim-root .fim-sel-trigger[data-size="sm"] {
  height: var(--fim-h-sm);
  padding: 0 8px 0 9px;
  font-size: 12px;
  border-radius: 7px;
}
.fim-root .fim-sel-trigger:hover:not(:disabled) { border-color: var(--fim-border-hover); }
.fim-root .fim-sel-trigger[aria-expanded="true"],
.fim-root .fim-sel-trigger:focus-visible {
  outline: none;
  border-color: var(--fim-brand);
  box-shadow: 0 0 0 3px var(--fim-brand-ring);
}
.fim-root .fim-sel-trigger:disabled {
  background: var(--fim-subtle);
  color: var(--fim-muted);
  box-shadow: none;
}
.fim-sel-val {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
  min-width: 0;
}
.fim-sel-val[data-placeholder="true"] { color: var(--fim-muted); }
.fim-sel-chev {
  flex: none;
  color: var(--fim-muted);
  display: inline-flex;
  align-items: center;
  transition: transform .16s ease;
}
.fim-sel-trigger[aria-expanded="true"] .fim-sel-chev {
  transform: rotate(180deg);
  color: var(--fim-brand);
}
.fim-sel-pop {
  position: absolute;
  left: 0;
  right: 0;
  top: calc(100% + 5px);
  min-width: 180px;
  padding: 5px;
  border-radius: var(--fim-radius-md);
  border: 1px solid var(--fim-border-strong);
  background: var(--fim-surface);
  box-shadow: var(--fim-shadow-pop);
  z-index: 80;
  animation: fim-pop-in .14s ease;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.fim-sel-pop[data-dir="up"] { top: auto; bottom: calc(100% + 5px); }
.fim-sel-pop[data-align="right"] { left: auto; right: 0; }

/* \u2500\u2500\u2500 Inline Per-Chat Skill Picker Popover \u2500\u2500\u2500 */
.fim-skill-pop-wrap {
  position: relative;
  display: inline-flex;
}
.fim-skill-pop {
  position: absolute;
  right: 0;
  top: calc(100% + 6px);
  width: 280px;
  padding: 12px;
  border-radius: var(--fim-radius-md);
  border: 1px solid var(--fim-border-strong);
  background: var(--fim-surface);
  box-shadow: var(--fim-shadow-pop);
  z-index: 85;
  animation: fim-pop-in .14s ease;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.fim-skill-pop[data-dir="up"] { top: auto; bottom: calc(100% + 6px); }
.fim-sel-search {
  padding: 3px 3px 4px;
  border-bottom: 1px solid var(--fim-border);
}
.fim-sel-list {
  max-height: 230px;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.fim-root .fim-sel-opt {
  width: 100%;
  border: 0;
  background: transparent;
  color: var(--fim-fg);
  padding: 6px 9px;
  border-radius: 7px;
  font-size: 12.5px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  text-align: left;
}
.fim-root .fim-sel-opt:hover { background: var(--fim-subtle); }
.fim-root .fim-sel-opt[aria-selected="true"] {
  background: var(--fim-brand-soft);
  color: var(--fim-brand);
  font-weight: 580;
}
.fim-sel-opt-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
  min-width: 0;
}
.fim-sel-opt-meta {
  font-size: 11px;
  color: var(--fim-muted);
  flex: none;
}

/* \u2500\u2500\u2500 Pill Switch Control \u2500\u2500\u2500 */
.fim-switch-wrap {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  user-select: none;
  font-size: 12.5px;
  font-weight: 500;
}
.fim-switch-wrap[data-disabled="true"] { opacity: .5; cursor: not-allowed; }
.fim-root .fim-switch {
  position: relative;
  width: 34px;
  height: 20px;
  border-radius: 999px;
  border: 0;
  padding: 2px;
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #0f1115) 20%, transparent);
  display: inline-flex;
  align-items: center;
  flex: none;
  transition: background .18s ease, box-shadow .16s ease;
}
.fim-root .fim-switch[data-size="sm"] { width: 28px; height: 16px; }
.fim-root .fim-switch[aria-checked="true"] { background: var(--fim-brand); }
.fim-root .fim-switch:focus-visible { outline: none; box-shadow: 0 0 0 3px var(--fim-brand-ring); }
.fim-switch-thumb {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.22);
  transform: translateX(0);
  transition: transform .18s cubic-bezier(0.22, 1, 0.36, 1);
}
.fim-switch[data-size="sm"] .fim-switch-thumb { width: 12px; height: 12px; }
.fim-switch[aria-checked="true"] .fim-switch-thumb { transform: translateX(14px); }
.fim-switch[data-size="sm"][aria-checked="true"] .fim-switch-thumb { transform: translateX(12px); }

.fim-switch-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 13px;
  border-radius: var(--fim-radius-md);
  background: var(--fim-subtle);
  border: 1px solid var(--fim-border);
  transition: border-color .16s ease, background .16s ease;
}
.fim-switch-card[data-active="true"] {
  background: var(--fim-brand-soft);
  border-color: rgba(51, 112, 255, 0.24);
}

/* \u2500\u2500\u2500 Buttons \u2500\u2500\u2500 */
.fim-root .fim-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: var(--fim-h);
  padding: 0 13px;
  border-radius: var(--fim-radius-sm);
  border: 1px solid var(--fim-border-strong);
  background: var(--fim-surface);
  color: var(--fim-fg);
  font-size: 12.5px;
  font-weight: 560;
  white-space: nowrap;
  text-decoration: none;
  box-shadow: var(--fim-shadow-sm);
}
.fim-root .fim-btn:hover:not(:disabled) {
  background: var(--fim-subtle);
  border-color: var(--fim-border-hover);
  text-decoration: none;
}
.fim-root .fim-btn:focus-visible {
  outline: none;
  box-shadow: 0 0 0 3px var(--fim-brand-ring);
}
.fim-root .fim-btn-primary {
  border-color: transparent;
  background: linear-gradient(180deg, #3b78ff 0%, #2b66f2 100%);
  color: #ffffff;
  box-shadow: 0 1px 2px rgba(51, 112, 255, 0.25), 0 4px 12px rgba(51, 112, 255, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.18);
}
.fim-root .fim-btn-primary:hover:not(:disabled) {
  background: linear-gradient(180deg, #2d6bff 0%, #1e57e0 100%);
  color: #ffffff;
  box-shadow: 0 2px 4px rgba(51, 112, 255, 0.3), 0 6px 16px rgba(51, 112, 255, 0.22);
}
.fim-root .fim-btn-soft {
  border-color: rgba(51, 112, 255, 0.18);
  background: var(--fim-brand-soft);
  color: var(--fim-brand);
  box-shadow: none;
}
.fim-root .fim-btn-soft:hover:not(:disabled) {
  background: var(--fim-brand-soft-hover);
  border-color: rgba(51, 112, 255, 0.3);
  color: var(--fim-brand);
}
.fim-root .fim-btn-ghost {
  border-color: transparent;
  background: transparent;
  color: var(--fim-muted);
  box-shadow: none;
}
.fim-root .fim-btn-ghost:hover:not(:disabled) {
  background: var(--fim-subtle);
  color: var(--fim-fg);
}
.fim-root .fim-btn-danger {
  border-color: rgba(229, 72, 77, 0.16);
  background: var(--fim-err-soft);
  color: var(--fim-err);
  box-shadow: none;
}
.fim-root .fim-btn-danger:hover:not(:disabled) {
  background: color-mix(in srgb, #e5484d 18%, transparent);
  border-color: rgba(229, 72, 77, 0.3);
  color: var(--fim-err);
}
.fim-root .fim-btn-sm { height: var(--fim-h-sm); padding: 0 10px; font-size: 12px; border-radius: 7px; }
.fim-root .fim-btn-icon { width: var(--fim-h-sm); padding: 0; }

/* \u2500\u2500\u2500 Collapsible Drawer \u2500\u2500\u2500 */
.fim-drawer {
  padding: 14px;
  border-radius: var(--fim-radius-md);
  background: var(--fim-subtle);
  border: 1px solid var(--fim-border);
  display: flex;
  flex-direction: column;
  gap: 12px;
  animation: fim-fade-in .15s ease;
}

/* \u2500\u2500\u2500 QR Panel \u2500\u2500\u2500 */
.fim-qr {
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 16px;
  border-radius: 12px;
  border: 1px solid rgba(51, 112, 255, 0.24);
  background: linear-gradient(135deg, var(--fim-brand-soft), transparent);
  animation: fim-fade-in .18s ease;
}
.fim-qr img {
  width: 212px;
  height: 212px;
  border-radius: 12px;
  background: #ffffff;
  padding: 10px;
  border: 1px solid rgba(15, 23, 42, 0.08);
  box-shadow: 0 4px 14px rgba(15, 23, 42, 0.06);
  image-rendering: pixelated;
  flex: none;
}

/* \u2500\u2500\u2500 Toast Banner \u2500\u2500\u2500 */
.fim-toast {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 12px 9px 14px;
  border-radius: var(--fim-radius-md);
  font-size: 12.5px;
  font-weight: 540;
  background: var(--fim-surface);
  border: 1px solid var(--fim-border);
  box-shadow: var(--fim-shadow);
  animation: fim-fade-in .16s ease;
}
.fim-toast-body { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
.fim-toast[data-tone="ok"] { border-color: rgba(0, 179, 101, 0.35); color: var(--fim-ok); background: var(--fim-ok-soft); }
.fim-toast[data-tone="err"] { border-color: rgba(229, 72, 77, 0.38); color: var(--fim-err); background: var(--fim-err-soft); }

/* \u2500\u2500\u2500 Chat Cards (Bot Routing & Avatar Monitored Chats) \u2500\u2500\u2500 */
.fim-chat-grid {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.fim-chat-card {
  display: flex;
  flex-direction: column;
  gap: 11px;
  padding: 13px 15px;
  border-radius: var(--fim-radius-md);
  background: var(--fim-subtle);
  border: 1px solid var(--fim-border);
  transition: border-color .16s ease, box-shadow .16s ease, background .16s ease;
}
.fim-chat-card:hover {
  border-color: var(--fim-border-strong);
}
.fim-chat-card[data-expanded="true"] {
  background: var(--fim-surface);
  border-color: rgba(51, 112, 255, 0.28);
  box-shadow: var(--fim-shadow);
}
.fim-chat-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.fim-chat-title-row {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex-wrap: wrap;
}
.fim-chat-title {
  font-size: 13.5px;
  font-weight: 630;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 300px;
}
.fim-chat-error {
  font-size: 11.5px;
  color: var(--fim-err);
  overflow-wrap: anywhere;
}
.fim-chat-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.fim-chat-head-compact {
  align-items: center;
  justify-content: flex-start;
  gap: 8px 14px;
}
.fim-chat-head-compact .fim-chat-title-row {
  flex: 0 1 180px;
  flex-wrap: nowrap;
}
.fim-chat-head-compact .fim-chat-title {
  flex: 1;
  min-width: 0;
  max-width: none;
}
.fim-chat-head-compact .fim-chat-title-row > .fim-chip {
  flex: none;
}
.fim-chat-activity {
  flex: 0 0 112px;
  white-space: nowrap;
}
.fim-bot-chat-target {
  flex: 0 1 360px;
  min-width: 0;
}
.fim-chat-actions {
  margin-inline-start: auto;
}
.fim-chat-worker-box {
  padding: 12px 13px;
  border-radius: var(--fim-radius-sm);
  background: var(--fim-bg);
  border: 1px solid var(--fim-border);
  display: flex;
  flex-direction: column;
  gap: 11px;
  animation: fim-fade-in .14s ease;
}
.fim-worker-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
@container (max-width: 780px) {
  .fim-worker-grid { grid-template-columns: 1fr; }
}

/* \u2500\u2500\u2500 Empty State \u2500\u2500\u2500 */
.fim-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 28px 16px;
  border-radius: var(--fim-radius-md);
  border: 1px dashed var(--fim-border-strong);
  background: var(--fim-bg);
  color: var(--fim-muted);
  text-align: center;
}
.fim-empty-icon {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: var(--fim-surface);
  border: 1px solid var(--fim-border);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--fim-muted);
}

/* \u2500\u2500\u2500 Skill Rail Items \u2500\u2500\u2500 */
.fim-root .fim-skill-item {
  width: 100%;
  text-align: left;
  padding: 8px 11px;
  border-radius: var(--fim-radius-sm);
  border: 1px solid transparent;
  background: transparent;
  color: var(--fim-fg);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  position: relative;
}
.fim-root .fim-skill-item:hover { background: var(--fim-subtle); }
.fim-root .fim-skill-item[aria-current="true"] {
  background: var(--fim-brand-soft);
  border-color: rgba(51, 112, 255, 0.25);
  color: var(--fim-brand);
  font-weight: 600;
}
.fim-skill-name { font-weight: 560; font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* \u2500\u2500\u2500 Tag Pills \u2500\u2500\u2500 */
.fim-root .fim-tag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid var(--fim-border-strong);
  background: var(--fim-surface);
  font-size: 11.5px;
  font-weight: 500;
  color: var(--fim-muted);
  cursor: pointer;
}
.fim-root .fim-tag:hover:not(:disabled) {
  border-color: var(--fim-border-hover);
  color: var(--fim-fg);
}
.fim-root .fim-tag[data-active="true"] {
  border-color: rgba(51, 112, 255, 0.35);
  background: var(--fim-brand-soft);
  color: var(--fim-brand);
  font-weight: 600;
}

.fim-divider { height: 1px; background: var(--fim-border); }

/* \u2500\u2500\u2500 Save Action Bar \u2500\u2500\u2500 */
.fim-savebar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  border-radius: var(--fim-radius-md);
  background: var(--fim-brand-soft);
  border: 1px solid rgba(51, 112, 255, 0.24);
  animation: fim-fade-in .15s ease;
}
`;

// client/ui.jsx
var import_react = __toESM(require("react"), 1);
function botStateLabel(state) {
  switch (state) {
    case "connected":
      return "\u5728\u7EBF";
    case "connecting":
      return "\u8FDE\u63A5\u4E2D";
    case "reconnecting":
      return "\u91CD\u8FDE\u4E2D";
    case "disconnected":
      return "\u5DF2\u65AD\u5F00";
    case "error":
      return "\u5F02\u5E38";
    case "unconfigured":
    default:
      return "\u672A\u914D\u7F6E";
  }
}
var ICON_PATHS = {
  plug: '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>',
  bot: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  radio: '<path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.1 19.1 19"/>',
  sparkles: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>',
  qr: '<rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3"/><path d="M21 21v.01"/><path d="M12 7v3a2 2 0 0 1-2 2H7"/><path d="M3 12h.01"/><path d="M12 3h.01"/><path d="M12 16v.01"/><path d="M16 12h1"/><path d="M21 12v.01"/><path d="M12 21v-1"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  sliders: '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  alert: '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',
  save: '<path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0 1 1h7"/>',
  activity: '<path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/>',
  code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>'
};
function Icon({ name, size = 14, className = "", style }) {
  const html = ICON_PATHS[name];
  if (!html) return null;
  return /* @__PURE__ */ import_react.default.createElement(
    "svg",
    {
      width: size,
      height: size,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: "1.9",
      strokeLinecap: "round",
      strokeLinejoin: "round",
      "aria-hidden": "true",
      className,
      style: { flexShrink: 0, display: "inline-block", ...style },
      dangerouslySetInnerHTML: { __html: html }
    }
  );
}
function Tip({ text, align = "center", pos = "bottom", children }) {
  if (!text) return children ?? null;
  return /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-tip", "data-align": align, "data-pos": pos }, children ?? /* @__PURE__ */ import_react.default.createElement("button", { type: "button", className: "fim-tip-icon", "aria-label": text, tabIndex: 0 }, "?"), /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-tip-pop", role: "tooltip" }, text));
}
function StatusChip({ tone = "idle", pulse = false, tip, align = "center", pos = "bottom", children }) {
  const chip = /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-chip", "data-tone": tone, "data-pulse": pulse ? "true" : void 0 }, /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-dot" }), children);
  return tip ? /* @__PURE__ */ import_react.default.createElement(Tip, { text: tip, align, pos }, chip) : chip;
}
function Switch({ checked, onChange, disabled = false, size = "md", label, tip, id }) {
  const handleToggle = () => {
    if (!disabled) onChange?.(!checked);
  };
  return /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-switch-wrap", "data-disabled": disabled ? "true" : void 0 }, /* @__PURE__ */ import_react.default.createElement(
    "button",
    {
      id,
      type: "button",
      role: "switch",
      "aria-checked": checked === true,
      "aria-label": typeof label === "string" ? label : void 0,
      className: "fim-switch",
      "data-size": size,
      disabled,
      onClick: handleToggle
    },
    /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-switch-thumb" })
  ), label && /* @__PURE__ */ import_react.default.createElement("span", { onClick: handleToggle }, label), tip && /* @__PURE__ */ import_react.default.createElement(Tip, { text: tip }));
}
function Segmented({ value, options, onChange, disabled = false, ariaLabel }) {
  return /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-seg-inline", role: "radiogroup", "aria-label": ariaLabel }, options.map((opt) => {
    const active = opt.value === value;
    return /* @__PURE__ */ import_react.default.createElement(
      "button",
      {
        key: opt.value,
        type: "button",
        role: "radio",
        "aria-checked": active,
        "data-active": active ? "true" : void 0,
        className: "fim-seg-btn",
        disabled: disabled || opt.disabled,
        onClick: () => onChange?.(opt.value)
      },
      opt.icon && /* @__PURE__ */ import_react.default.createElement(Icon, { name: opt.icon, size: 13 }),
      /* @__PURE__ */ import_react.default.createElement("span", null, opt.label)
    );
  }));
}
function Select({
  value,
  options = [],
  onChange,
  placeholder = "\u8BF7\u9009\u62E9",
  disabled = false,
  size = "md",
  searchable,
  align = "left",
  ariaLabel,
  style
}) {
  const [open, setOpen] = import_react.default.useState(false);
  const [dir, setDir] = import_react.default.useState("down");
  const [query, setQuery] = import_react.default.useState("");
  const wrapRef = import_react.default.useRef(null);
  const searchRef = import_react.default.useRef(null);
  const selected = options.find((o) => o.value === value);
  const showSearch = searchable ?? options.length > 7;
  const toggleOpen = () => {
    if (disabled) return;
    setOpen((prev) => {
      if (!prev && wrapRef.current && typeof window !== "undefined") {
        const rect = wrapRef.current.getBoundingClientRect();
        const below = window.innerHeight - rect.bottom;
        const above = rect.top;
        setDir(below < 240 && above > below ? "up" : "down");
      }
      return !prev;
    });
  };
  import_react.default.useEffect(() => {
    if (!open) return void 0;
    const onDocClick = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const onKey = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  import_react.default.useEffect(() => {
    if (open && showSearch) {
      setTimeout(() => searchRef.current?.focus?.(), 10);
    } else if (!open) {
      setQuery("");
    }
  }, [open, showSearch]);
  const filtered = import_react.default.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => String(o.label ?? "").toLowerCase().includes(q) || String(o.value ?? "").toLowerCase().includes(q) || String(o.meta ?? "").toLowerCase().includes(q));
  }, [options, query]);
  return /* @__PURE__ */ import_react.default.createElement("div", { ref: wrapRef, className: "fim-sel", style }, /* @__PURE__ */ import_react.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-sel-trigger",
      "data-size": size,
      "aria-haspopup": "listbox",
      "aria-expanded": open,
      "aria-label": ariaLabel,
      disabled,
      onClick: toggleOpen
    },
    /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-sel-val", "data-placeholder": !selected ? "true" : void 0 }, selected ? selected.label : placeholder),
    /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-sel-chev" }, /* @__PURE__ */ import_react.default.createElement(Icon, { name: "chevronDown", size: 14 }))
  ), open && /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-sel-pop", "data-dir": dir, "data-align": align, role: "listbox", "aria-label": ariaLabel }, showSearch && /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-sel-search" }, /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-input-wrap" }, /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-input-icon" }, /* @__PURE__ */ import_react.default.createElement(Icon, { name: "search", size: 13 })), /* @__PURE__ */ import_react.default.createElement(
    "input",
    {
      ref: searchRef,
      className: "fim-input fim-input-sm",
      placeholder: "\u7B5B\u9009\u9009\u9879\u2026",
      value: query,
      onChange: (e) => setQuery(e.target.value)
    }
  ))), /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-sel-list" }, filtered.length === 0 ? /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-muted", style: { padding: "10px 8px", textAlign: "center" } }, "\u65E0\u5339\u914D\u9879") : filtered.map((opt) => {
    const isSel = opt.value === value;
    return /* @__PURE__ */ import_react.default.createElement(
      "button",
      {
        key: String(opt.value),
        type: "button",
        role: "option",
        "aria-selected": isSel,
        className: "fim-sel-opt",
        disabled: opt.disabled,
        onClick: () => {
          onChange?.(opt.value);
          setOpen(false);
        }
      },
      /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-sel-opt-label" }, opt.label),
      opt.meta && /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-sel-opt-meta" }, opt.meta),
      isSel && /* @__PURE__ */ import_react.default.createElement(Icon, { name: "check", size: 13 })
    );
  }))));
}
function buildWorkspaceOptions(workspaces = [], currentValue = "", defaultLabel = "\u8DDF\u968F DSH \u9ED8\u8BA4") {
  const seen = /* @__PURE__ */ new Set();
  const list = [{ value: "", label: defaultLabel }];
  for (const w of workspaces ?? []) {
    const path = typeof (w?.path ?? w?.rootPath) === "string" ? (w.path ?? w.rootPath).trim() : "";
    if (!path || seen.has(path)) continue;
    seen.add(path);
    const title = typeof (w?.title ?? w?.name) === "string" && (w.title ?? w.name).trim() ? (w.title ?? w.name).trim() : path.split("/").filter(Boolean).pop() || path;
    const shortPath = path.replace(/^\/Users\/[^/]+/, "~").replace(/^\/home\/[^/]+/, "~");
    list.push({
      value: path,
      label: title,
      meta: shortPath !== title ? shortPath : void 0
    });
  }
  const cur = typeof currentValue === "string" ? currentValue.trim() : "";
  if (cur && !seen.has(cur)) {
    list.push({ value: cur, label: cur, meta: "\u81EA\u5B9A\u4E49" });
  }
  return list;
}
function buildAllSkillNames(skills) {
  const set = /* @__PURE__ */ new Set([
    ...(skills?.bundled ?? []).map((s) => s.name),
    ...(skills?.custom ?? []).map((s) => s.name)
  ]);
  return [...set].sort();
}
function SkillPicker({
  selected = [],
  allSkills = [],
  disabled = false,
  saving = false,
  onSave
}) {
  const [open, setOpen] = import_react.default.useState(false);
  const [dir, setDir] = import_react.default.useState("down");
  const [draft, setDraft] = import_react.default.useState(selected);
  const wrapRef = import_react.default.useRef(null);
  import_react.default.useEffect(() => {
    if (!open) setDraft(selected);
  }, [selected, open]);
  import_react.default.useEffect(() => {
    if (!open) return void 0;
    const onDoc = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const toggleOpen = () => {
    if (disabled) return;
    setOpen((prev) => {
      if (!prev && wrapRef.current && typeof window !== "undefined") {
        const rect = wrapRef.current.getBoundingClientRect();
        const below = window.innerHeight - rect.bottom;
        setDir(below < 230 && rect.top > below ? "up" : "down");
      }
      return !prev;
    });
  };
  const toggleItem = (name) => {
    setDraft((prev) => prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]);
  };
  const dirty = draft.length !== selected.length || draft.some((x) => !selected.includes(x));
  const count = selected.length;
  return /* @__PURE__ */ import_react.default.createElement("div", { ref: wrapRef, className: "fim-skill-pop-wrap" }, /* @__PURE__ */ import_react.default.createElement(
    "button",
    {
      type: "button",
      className: `fim-btn fim-btn-sm ${count > 0 ? "fim-btn-soft" : "fim-btn-ghost"}`,
      disabled,
      onClick: toggleOpen,
      title: count > 0 ? `\u4E13\u5C5E\u6280\u80FD\uFF1A${selected.join(", ")}` : "\u4E3A\u6B64\u4F1A\u8BDD\u914D\u5907\u4E13\u5C5E\u4F18\u5148\u6280\u80FD"
    },
    /* @__PURE__ */ import_react.default.createElement(Icon, { name: "sparkles", size: 12 }),
    /* @__PURE__ */ import_react.default.createElement("span", null, count > 0 ? `\u6280\u80FD ${count}` : "\u6280\u80FD")
  ), open && /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-skill-pop", "data-dir": dir }, /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-between" }, /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-section-label" }, /* @__PURE__ */ import_react.default.createElement(Icon, { name: "sparkles", size: 12 }), /* @__PURE__ */ import_react.default.createElement("span", null, "\u8BE5\u4F1A\u8BDD\u4F18\u5148\u6280\u80FD")), draft.length > 0 && /* @__PURE__ */ import_react.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm fim-btn-ghost", onClick: () => setDraft([]) }, "\u6E05\u7A7A")), /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-row", style: { gap: 6 } }, allSkills.length === 0 ? /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-muted" }, "\u6682\u65E0\u53EF\u9009\u6280\u80FD") : allSkills.map((name) => {
    const active = draft.includes(name);
    return /* @__PURE__ */ import_react.default.createElement(
      "button",
      {
        key: name,
        type: "button",
        className: "fim-tag",
        "data-active": active,
        onClick: () => toggleItem(name)
      },
      active && /* @__PURE__ */ import_react.default.createElement(Icon, { name: "check", size: 11 }),
      /* @__PURE__ */ import_react.default.createElement("span", null, name)
    );
  })), /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-between" }, /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-muted", style: { fontSize: 11 } }, "\u4E0E\u5168\u5C40\u6280\u80FD\u53E0\u52A0\u751F\u6548"), /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-row", style: { gap: 6 } }, /* @__PURE__ */ import_react.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm fim-btn-ghost", onClick: () => setOpen(false) }, "\u53D6\u6D88"), /* @__PURE__ */ import_react.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-sm fim-btn-primary",
      disabled: !dirty || saving,
      onClick: async () => {
        await onSave?.(draft);
        setOpen(false);
      }
    },
    saving ? "\u4FDD\u5B58\u4E2D\u2026" : "\u4FDD\u5B58"
  )))));
}
function formatActiveTime(ms) {
  if (!ms) return "";
  const ts = typeof ms === "number" ? ms : Date.parse(ms);
  if (!Number.isFinite(ts) || ts <= 0) return "";
  const diffSec = Math.floor((Date.now() - ts) / 1e3);
  if (diffSec >= 0 && diffSec < 60) return "\u521A\u521A";
  if (diffSec >= 60 && diffSec < 3600) return `${Math.floor(diffSec / 60)} \u5206\u949F\u524D`;
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, "0");
  const now = /* @__PURE__ */ new Date();
  if (d.toDateString() === now.toDateString()) {
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function workerToDraft(worker) {
  const w = worker && typeof worker === "object" ? worker : {};
  const modelKey = w.model?.provider && w.model?.model ? `${w.model.provider}::${w.model.model}` : "";
  return {
    workspace: w.workspace ?? "",
    modelKey,
    reasoningEffort: w.reasoningEffort ?? w.model?.reasoningEffort ?? "",
    permissionPreset: w.permissionPreset ?? "",
    agentPreset: w.agentPreset ?? ""
  };
}
function draftToWorkerPayload(draft) {
  let model = null;
  if (draft.modelKey) {
    const [provider, ...rest] = draft.modelKey.split("::");
    const modelName = rest.join("::");
    if (provider && modelName) {
      model = {
        provider,
        model: modelName,
        ...draft.reasoningEffort ? { reasoningEffort: draft.reasoningEffort } : {}
      };
    }
  }
  const workspace = (draft.workspace ?? "").trim() || null;
  const reasoningEffort = (draft.reasoningEffort ?? "").trim() || null;
  const permissionPreset = (draft.permissionPreset ?? "").trim() || null;
  const agentPreset = (draft.agentPreset ?? "").trim() || null;
  if (!workspace && !model && !reasoningEffort && !permissionPreset && !agentPreset) return null;
  return { workspace, model, reasoningEffort, permissionPreset, agentPreset };
}
function countWorkerOverrides(worker) {
  if (!worker || typeof worker !== "object") return 0;
  let n = 0;
  if (worker.workspace) n += 1;
  if (worker.model?.provider && worker.model?.model) n += 1;
  if (worker.reasoningEffort || worker.model?.reasoningEffort) n += 1;
  if (worker.permissionPreset) n += 1;
  if (worker.agentPreset) n += 1;
  return n;
}
function summarizeWorkerOverrides(worker, catalogs = {}) {
  if (!worker || typeof worker !== "object") return [];
  const pills = [];
  if (worker.permissionPreset) {
    const p = (catalogs.permissionPresets ?? []).find((x) => x.value === worker.permissionPreset);
    pills.push(`\u6863\u4F4D: ${p?.label || worker.permissionPreset}`);
  }
  if (worker.workspace) {
    const w = (catalogs.workspaces ?? []).find((x) => (x.path ?? x.rootPath) === worker.workspace);
    const label = w?.title || w?.name || worker.workspace.split("/").filter(Boolean).pop() || worker.workspace;
    pills.push(`\u5DE5\u4F5C\u533A: ${label}`);
  }
  if (worker.model?.model) {
    const m = (catalogs.models ?? []).find((x) => x.provider === worker.model.provider && (x.model ?? x.id) === worker.model.model);
    pills.push(`\u6A21\u578B: ${m?.model || worker.model.model}`);
  }
  const effort = worker.reasoningEffort || worker.model?.reasoningEffort;
  if (effort) pills.push(`\u601D\u8003: ${effort}`);
  if (worker.agentPreset) {
    const a = (catalogs.agentPresets ?? []).find((x) => (x.value ?? x.id ?? x.name) === worker.agentPreset);
    pills.push(`\u9884\u8BBE: ${a?.label || a?.name || worker.agentPreset}`);
  }
  return pills;
}
var DEFAULT_EFFORT_OPTIONS = [
  { value: "off", label: "\u5173\u95ED (off)" },
  { value: "low", label: "\u4F4E (low)" },
  { value: "medium", label: "\u4E2D (medium)" },
  { value: "high", label: "\u9AD8 (high)" },
  { value: "max", label: "\u6700\u9AD8 (max)" }
];
function buildReasoningEffortOptions({ modelKey, catalogs = {}, fallbackModel = null, defaultLabel = "\u8DDF\u968F\u9ED8\u8BA4" }) {
  const models = catalogs.models ?? [];
  let targetModel = null;
  if (modelKey) {
    const [provider, ...rest] = modelKey.split("::");
    const id = rest.join("::");
    targetModel = models.find((m) => m.provider === provider && (m.model ?? m.id) === id) ?? null;
  } else if (fallbackModel?.provider && fallbackModel?.model) {
    targetModel = models.find((m) => m.provider === fallbackModel.provider && (m.model ?? m.id) === fallbackModel.model) ?? null;
  } else if (catalogs.defaultModel?.provider && catalogs.defaultModel?.model) {
    targetModel = models.find((m) => m.provider === catalogs.defaultModel.provider && (m.model ?? m.id) === catalogs.defaultModel.model) ?? null;
  }
  const rawEfforts = targetModel?.reasoning?.efforts;
  const efforts = Array.isArray(rawEfforts) && rawEfforts.length > 0 ? rawEfforts.map((e) => ({
    value: typeof e === "string" ? e : e.id ?? e.value ?? "",
    label: typeof e === "string" ? e : e.label || e.name || e.id || e.value || ""
  })).filter((e) => e.value) : DEFAULT_EFFORT_OPTIONS;
  return [{ value: "", label: defaultLabel }, ...efforts];
}
function WorkerConfigFields({
  draft,
  onChange,
  catalogs = {},
  disabled = false,
  defaultLabel = "\u8DDF\u968F\u9ED8\u8BA4",
  fallbackModel = null,
  size = "md",
  columns = 2
}) {
  const workspaceOptions = import_react.default.useMemo(
    () => buildWorkspaceOptions(catalogs.workspaces, draft.workspace, defaultLabel),
    [catalogs.workspaces, draft.workspace, defaultLabel]
  );
  const modelOptions = import_react.default.useMemo(() => [
    { value: "", label: defaultLabel },
    ...(catalogs.models ?? []).map((m) => {
      const provider = m?.provider ?? "";
      const model = m?.model ?? m?.id ?? "";
      if (!provider || !model) return null;
      return { value: `${provider}::${model}`, label: m.label || `${provider} / ${model}` };
    }).filter(Boolean)
  ], [catalogs.models, defaultLabel]);
  const effortOptions = import_react.default.useMemo(
    () => buildReasoningEffortOptions({ modelKey: draft.modelKey, catalogs, fallbackModel, defaultLabel }),
    [draft.modelKey, catalogs, fallbackModel, defaultLabel]
  );
  const permissionOptions = import_react.default.useMemo(() => [
    { value: "", label: defaultLabel },
    ...(catalogs.permissionPresets ?? []).map((p) => ({
      value: p.value,
      label: p.label || p.value
    }))
  ], [catalogs.permissionPresets, defaultLabel]);
  const agentPresetOptions = import_react.default.useMemo(() => {
    const list = (catalogs.agentPresets ?? []).map((p) => {
      const v = p?.value ?? p?.id ?? p?.name ?? "";
      return v ? { value: v, label: p?.label || p?.name || v } : null;
    }).filter(Boolean);
    return [{ value: "", label: defaultLabel }, ...list];
  }, [catalogs.agentPresets, defaultLabel]);
  return /* @__PURE__ */ import_react.default.createElement("div", { className: columns === 3 ? "fim-worker-grid" : "fim-grid-2" }, /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-label" }, "\u5DE5\u4F5C\u533A ", /* @__PURE__ */ import_react.default.createElement(Tip, { text: "\u65B0\u5EFA\u4F1A\u8BDD\u65F6\u4F7F\u7528\u7684\u76EE\u5F55\uFF1B\u7559\u7A7A\u8DDF\u968F\u4E0A\u7EA7\u9ED8\u8BA4" })), /* @__PURE__ */ import_react.default.createElement(
    Select,
    {
      size,
      value: draft.workspace,
      options: workspaceOptions,
      onChange: (v) => onChange("workspace", v),
      disabled,
      searchable: true,
      ariaLabel: "\u5DE5\u4F5C\u533A"
    }
  )), /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-label" }, "\u6A21\u578B"), /* @__PURE__ */ import_react.default.createElement(
    Select,
    {
      size,
      value: draft.modelKey,
      options: modelOptions,
      onChange: (v) => onChange("modelKey", v),
      disabled,
      searchable: true,
      ariaLabel: "\u6A21\u578B"
    }
  )), /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-label" }, "\u601D\u8003\u5F3A\u5EA6 ", /* @__PURE__ */ import_react.default.createElement(Tip, { text: "\u6309\u5F53\u524D\u9009\u5B9A\u6A21\u578B\u652F\u6301\u7684\u601D\u8003\u6863\u4F4D\u8C03\u8282\u63A8\u7406\u6DF1\u5EA6" })), /* @__PURE__ */ import_react.default.createElement(
    Select,
    {
      size,
      value: draft.reasoningEffort,
      options: effortOptions,
      onChange: (v) => onChange("reasoningEffort", v),
      disabled,
      searchable: false,
      ariaLabel: "\u601D\u8003\u5F3A\u5EA6"
    }
  )), /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-label" }, "\u6743\u9650\u6863\u4F4D ", /* @__PURE__ */ import_react.default.createElement(Tip, { text: "\u53EA\u8BFB\u6863\u4F4D\u4E0B\u98DE\u4E66\u5DE5\u5177\u81EA\u52A8\u62E6\u622A\u6240\u6709\u5199\u64CD\u4F5C\uFF1B\u5BA1\u6279\u6863\u4F4D\u53D1\u6D88\u606F\u524D\u5148\u7ECF\u786E\u8BA4" })), /* @__PURE__ */ import_react.default.createElement(
    Select,
    {
      size,
      value: draft.permissionPreset,
      options: permissionOptions,
      onChange: (v) => onChange("permissionPreset", v),
      disabled,
      ariaLabel: "\u6743\u9650\u6863\u4F4D"
    }
  )), /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-label" }, "Agent \u9884\u8BBE"), agentPresetOptions.length > 1 ? /* @__PURE__ */ import_react.default.createElement(
    Select,
    {
      size,
      value: draft.agentPreset,
      options: agentPresetOptions,
      onChange: (v) => onChange("agentPreset", v),
      disabled,
      ariaLabel: "Agent \u9884\u8BBE"
    }
  ) : /* @__PURE__ */ import_react.default.createElement(
    "input",
    {
      className: `fim-input ${size === "sm" ? "fim-input-sm" : ""}`,
      placeholder: defaultLabel,
      value: draft.agentPreset,
      onChange: (e) => onChange("agentPreset", e.target.value),
      disabled
    }
  )));
}
function CopyButton({ text, title = "\u590D\u5236" }) {
  const [copied, setCopied] = import_react.default.useState(false);
  return /* @__PURE__ */ import_react.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-ghost fim-btn-sm fim-btn-icon",
      title: copied ? "\u5DF2\u590D\u5236" : title,
      onClick: () => {
        navigator?.clipboard?.writeText?.(text).catch(() => {
        });
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }
    },
    /* @__PURE__ */ import_react.default.createElement(Icon, { name: copied ? "check" : "copy", size: 13, style: copied ? { color: "var(--fim-ok)" } : void 0 })
  );
}

// client/AccessView.jsx
var import_react2 = __toESM(require("react"), 1);
function shortTime(v) {
  if (!v) return "\u2014";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
var BRAND_OPTIONS = [
  { value: "feishu", label: "\u98DE\u4E66\u4E2D\u56FD" },
  { value: "lark", label: "Lark \u56FD\u9645" }
];
function AccessView({ connection, snapshot, onRefresh, onNotify }) {
  const app = snapshot?.app ?? null;
  const presets = snapshot?.presets?.items ?? [];
  const [brand, setBrand] = import_react2.default.useState(app?.brand ?? "feishu");
  const [preset, setPreset] = import_react2.default.useState("quick");
  const [includeSendAsUser, setIncludeSendAsUser] = import_react2.default.useState(true);
  const [reg, setReg] = import_react2.default.useState(snapshot?.registration ?? { state: "idle" });
  const [showDenseQr, setShowDenseQr] = import_react2.default.useState(false);
  const [showAppAdvanced, setShowAppAdvanced] = import_react2.default.useState(false);
  const [showManual, setShowManual] = import_react2.default.useState(false);
  const [manualAppId, setManualAppId] = import_react2.default.useState(app?.appId ?? "");
  const [manualSecret, setManualSecret] = import_react2.default.useState("");
  const [confirmClear, setConfirmClear] = import_react2.default.useState(false);
  const [health, setHealth] = import_react2.default.useState(null);
  const [userAuth, setUserAuth] = import_react2.default.useState(snapshot?.userAuth ?? { authorized: false, login: { state: "idle" } });
  const [userPreset, setUserPreset] = import_react2.default.useState("all");
  const [userSendAsUser, setUserSendAsUser] = import_react2.default.useState(true);
  const [extraScopes, setExtraScopes] = import_react2.default.useState("");
  const [showUserAdvanced, setShowUserAdvanced] = import_react2.default.useState(false);
  const [busy, setBusy] = import_react2.default.useState("");
  import_react2.default.useEffect(() => {
    if (snapshot?.registration) setReg(snapshot.registration);
    if (snapshot?.userAuth) setUserAuth(snapshot.userAuth);
    if (snapshot?.app?.appId && !manualAppId) setManualAppId(snapshot.app.appId);
    if (snapshot?.app?.brand) setBrand(snapshot.app.brand);
  }, [snapshot]);
  import_react2.default.useEffect(() => {
    if (reg?.state !== "pending") return void 0;
    const timer = setInterval(async () => {
      try {
        const res = await callRpc(connection, "app.register", { action: "poll" });
        if (res?.registration) setReg(res.registration);
        if (res?.registration?.state === "succeeded") {
          onNotify("ok", `\u5E94\u7528 ${res.registration.appId} \u5DF2\u63A5\u5165`);
          onRefresh();
        } else if (res?.registration?.state === "failed") {
          onNotify("err", res.registration.error || "\u626B\u7801\u63A5\u5165\u5931\u8D25");
        }
      } catch {
      }
    }, 2e3);
    return () => clearInterval(timer);
  }, [reg?.state, connection, onNotify, onRefresh]);
  import_react2.default.useEffect(() => {
    if (userAuth?.login?.state !== "pending") return void 0;
    const timer = setInterval(async () => {
      try {
        const res = await callRpc(connection, "user.auth", { action: "poll" });
        if (res?.userAuth) setUserAuth(res.userAuth);
        if (res?.userAuth?.login?.state === "succeeded") {
          onNotify("ok", `\u5DF2\u6388\u6743\uFF1A${res.userAuth.user?.name || "\u7528\u6237\u8EAB\u4EFD"}`);
          onRefresh();
        } else if (["failed", "denied", "expired"].includes(res?.userAuth?.login?.state)) {
          onNotify("err", res.userAuth.login.error || "\u6388\u6743\u672A\u5B8C\u6210");
        }
      } catch {
      }
    }, 2e3);
    return () => clearInterval(timer);
  }, [userAuth?.login?.state, connection, onNotify, onRefresh]);
  const run = async (key, fn) => {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      onNotify("err", err?.message || String(err));
    } finally {
      setBusy("");
    }
  };
  const launcherUrls = health?.launcherUrls ?? snapshot?.launcherUrls ?? null;
  const activePresetMeta = presets.find((p) => p.id === preset);
  const appPresetOptions = import_react2.default.useMemo(() => [
    { value: "quick", label: "\u626B\u7801\u901F\u914D\uFF08\u63A8\u8350\uFF09", meta: "\u5E73\u53F0\u6A21\u677F" },
    ...presets.map((p) => ({
      value: p.id,
      label: p.label,
      meta: `${p.tenantScopes}T / ${includeSendAsUser ? p.userScopes : p.userScopesWithoutSendAsUser}U`
    }))
  ], [presets, includeSendAsUser]);
  const userPresetOptions = import_react2.default.useMemo(() => presets.map((p) => ({
    value: p.id,
    label: p.label,
    meta: `${userSendAsUser ? p.userScopes : p.userScopesWithoutSendAsUser} \u9879`
  })), [presets, userSendAsUser]);
  const manualCredentialsButton = /* @__PURE__ */ import_react2.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-ghost fim-btn-sm",
      "aria-expanded": showManual,
      onClick: () => setShowManual((v) => !v)
    },
    /* @__PURE__ */ import_react2.default.createElement(Icon, { name: "key", size: 13 }),
    /* @__PURE__ */ import_react2.default.createElement("span", null, "\u624B\u52A8\u51ED\u8BC1")
  );
  return /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-grid-2" }, /* @__PURE__ */ import_react2.default.createElement("section", { className: "fim-card" }, /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-card-head" }, /* @__PURE__ */ import_react2.default.createElement("h2", { className: "fim-card-title" }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-icon-badge" }, /* @__PURE__ */ import_react2.default.createElement(Icon, { name: "bot", size: 15 })), /* @__PURE__ */ import_react2.default.createElement("span", null, "\u98DE\u4E66\u5E94\u7528"), /* @__PURE__ */ import_react2.default.createElement(Tip, { align: "left", text: `\u5355\u4E00\u98DE\u4E66\u5E94\u7528\u627F\u8F7D\u673A\u5668\u4EBA\u957F\u8FDE\u63A5\u4E0E\u5168 21 \u57DF OpenAPI\uFF08\u76EE\u5F55 ${snapshot?.presets?.catalogVersion || "v1"}\uFF09` })), /* @__PURE__ */ import_react2.default.createElement(
    StatusChip,
    {
      tone: app ? "ok" : "idle",
      pulse: Boolean(app && snapshot?.bot?.state === "connected"),
      align: "right",
      tip: app ? snapshot?.hasSecret ? "\u51ED\u8BC1\u5DF2\u52A0\u5BC6\u5B58\u5165 DSH Credentials" : "\u7F3A\u5C11 App Secret" : "\u626B\u7801\u4E00\u952E\u521B\u5EFA\u6216\u624B\u52A8\u586B\u5199\u51ED\u8BC1"
    },
    app ? "\u5DF2\u63A5\u5165" : "\u672A\u914D\u7F6E"
  )), app && /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-kv" }, /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-kv-item" }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-kv-label" }, "\u673A\u5668\u4EBA"), /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-kv-val" }, app.botName || snapshot?.bot?.botName || "\u2014")), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-kv-item" }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-kv-label" }, "\u73AF\u5883"), /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-kv-val" }, app.brand === "lark" ? "Lark \u56FD\u9645" : "\u98DE\u4E66\u4E2D\u56FD")), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-kv-item", style: { gridColumn: "1 / -1" } }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-kv-label" }, "App ID"), /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-kv-val" }, /* @__PURE__ */ import_react2.default.createElement("code", null, app.appId), /* @__PURE__ */ import_react2.default.createElement(CopyButton, { text: app.appId, title: "\u590D\u5236 App ID" })))), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react2.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-primary",
      disabled: busy === "reg",
      onClick: () => run("reg", async () => {
        const res = await callRpc(connection, "app.register", {
          action: "begin",
          brand,
          preset,
          includeSendAsUser,
          ...app?.appId ? { appId: app.appId } : {}
        });
        setReg(res.registration);
      })
    },
    /* @__PURE__ */ import_react2.default.createElement(Icon, { name: "qr", size: 14 }),
    /* @__PURE__ */ import_react2.default.createElement("span", null, busy === "reg" ? "\u751F\u6210\u4E2D\u2026" : app ? "\u626B\u7801\u5347\u7EA7\u6743\u9650" : "\u626B\u7801\u4E00\u952E\u63A5\u5165")
  ), app && launcherUrls?.all && /* @__PURE__ */ import_react2.default.createElement("a", { className: "fim-btn fim-btn-soft", href: launcherUrls.all, target: "_blank", rel: "noreferrer" }, /* @__PURE__ */ import_react2.default.createElement(Icon, { name: "external", size: 13.5 }), /* @__PURE__ */ import_react2.default.createElement("span", null, "\u4E00\u952E\u5F00\u901A\u5168\u91CF")), app && /* @__PURE__ */ import_react2.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn",
      disabled: busy === "health",
      onClick: () => run("health", async () => {
        const res = await callRpc(connection, "app.health", { includeSendAsUser });
        setHealth(res);
        onNotify(res.apiOk ? "ok" : "err", res.apiOk ? "\u5E94\u7528\u8FDE\u901A\u6B63\u5E38" : res.apiError || "\u68C0\u67E5\u5931\u8D25");
        if (res.apiOk) await onRefresh();
      })
    },
    /* @__PURE__ */ import_react2.default.createElement(Icon, { name: "activity", size: 13.5 }),
    /* @__PURE__ */ import_react2.default.createElement("span", null, busy === "health" ? "\u68C0\u6D4B\u4E2D\u2026" : "\u8FDE\u901A\u68C0\u6D4B")
  ), /* @__PURE__ */ import_react2.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-ghost fim-btn-sm",
      onClick: () => setShowAppAdvanced((v) => {
        if (v) {
          setShowManual(false);
          setConfirmClear(false);
        }
        return !v;
      })
    },
    /* @__PURE__ */ import_react2.default.createElement(Icon, { name: "sliders", size: 13 }),
    /* @__PURE__ */ import_react2.default.createElement("span", null, showAppAdvanced ? "\u6536\u8D77\u9009\u9879" : "\u6743\u9650\u4E0E\u73AF\u5883")
  ), !app && manualCredentialsButton), reg?.state === "pending" && /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-qr" }, reg.qrDataUrl && (!reg.qrTooDense || showDenseQr) && /* @__PURE__ */ import_react2.default.createElement("img", { src: reg.qrDataUrl, alt: "\u5E94\u7528\u626B\u7801\u4E8C\u7EF4\u7801" }), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-stack", style: { gap: 8 } }, /* @__PURE__ */ import_react2.default.createElement("strong", { style: { fontSize: 13.5 } }, reg.qrTooDense ? "\u5728\u6D4F\u89C8\u5668\u6253\u5F00\u786E\u8BA4\u9875" : "\u98DE\u4E66\u626B\u7801\u786E\u8BA4"), /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-muted" }, reg.qrTooDense ? "\u5168\u91CF\u6743\u9650\u94FE\u63A5\u8F83\u957F\uFF0C\u76F4\u63A5\u70B9\u51FB\u7F51\u9875\u6253\u5F00\u66F4\u5FEB" : reg.addonsSummary?.mode === "quick" ? "\u98DE\u4E66\u5E73\u53F0\u9ED8\u8BA4\u6A21\u677F \xB7 \u63A5\u5165\u540E\u53EF\u4E00\u952E\u8865\u5F00\u5168\u91CF 21 \u57DF" : `${reg.addonsSummary?.tenantScopes ?? 0} \u79DF\u6237 / ${reg.addonsSummary?.userScopes ?? 0} \u7528\u6237`), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-row" }, reg.qrUrl && /* @__PURE__ */ import_react2.default.createElement(
    "a",
    {
      className: `fim-btn fim-btn-sm ${reg.qrTooDense ? "fim-btn-primary" : ""}`,
      href: reg.qrUrl,
      target: "_blank",
      rel: "noreferrer"
    },
    /* @__PURE__ */ import_react2.default.createElement(Icon, { name: "external", size: 13 }),
    /* @__PURE__ */ import_react2.default.createElement("span", null, "\u7F51\u9875\u6253\u5F00")
  ), reg.qrTooDense && /* @__PURE__ */ import_react2.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-sm fim-btn-ghost",
      onClick: () => setShowDenseQr((v) => !v)
    },
    showDenseQr ? "\u9690\u85CF\u4E8C\u7EF4\u7801" : "\u663E\u793A\u4E8C\u7EF4\u7801"
  ), /* @__PURE__ */ import_react2.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-sm fim-btn-ghost",
      onClick: () => run("reg-cancel", async () => {
        const res = await callRpc(connection, "app.register", { action: "cancel" });
        setReg(res.registration);
        setShowDenseQr(false);
      })
    },
    "\u53D6\u6D88"
  )))), showAppAdvanced && /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-drawer" }, /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-grid-2" }, /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-label" }, "\u5F00\u653E\u5E73\u53F0"), /* @__PURE__ */ import_react2.default.createElement(Segmented, { value: brand, options: BRAND_OPTIONS, onChange: setBrand, ariaLabel: "\u5F00\u653E\u5E73\u53F0" })), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-label" }, "\u6743\u9650\u6863\u4F4D", activePresetMeta && /* @__PURE__ */ import_react2.default.createElement(Tip, { text: `\u79DF\u6237 ${activePresetMeta.tenantScopes} \u9879 \xB7 \u7528\u6237 ${includeSendAsUser ? activePresetMeta.userScopes : activePresetMeta.userScopesWithoutSendAsUser} \u9879 \xB7 \u4E8B\u4EF6 ${activePresetMeta.events} \u9879` })), /* @__PURE__ */ import_react2.default.createElement(
    Select,
    {
      value: preset,
      options: appPresetOptions,
      onChange: setPreset,
      ariaLabel: "\u6743\u9650\u6863\u4F4D"
    }
  ))), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-between" }, /* @__PURE__ */ import_react2.default.createElement(
    Switch,
    {
      checked: includeSendAsUser,
      onChange: setIncludeSendAsUser,
      label: /* @__PURE__ */ import_react2.default.createElement("span", null, "\u5305\u542B ", /* @__PURE__ */ import_react2.default.createElement("code", null, "im:message.send_as_user")),
      tip: "\u5141\u8BB8\u4EE5\u4E2A\u4EBA\u8EAB\u4EFD\u5BF9\u5916\u53D1\u6D88\u606F\uFF1B\u82E5\u4F01\u4E1A\u9650\u5236\u8BE5\u6743\u9650\u5BA1\u6838\u53EF\u5173\u95ED"
    }
  )), app && /* @__PURE__ */ import_react2.default.createElement(import_react2.default.Fragment, null, /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-divider" }), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-row" }, launcherUrls?.all && /* @__PURE__ */ import_react2.default.createElement("a", { className: "fim-btn fim-btn-sm", href: launcherUrls.all, target: "_blank", rel: "noreferrer" }, /* @__PURE__ */ import_react2.default.createElement(Icon, { name: "external", size: 12.5 }), /* @__PURE__ */ import_react2.default.createElement("span", null, "\u4E00\u952E\u5F00\u901A\u5168\u91CF")), launcherUrls?.core && /* @__PURE__ */ import_react2.default.createElement("a", { className: "fim-btn fim-btn-sm", href: launcherUrls.core, target: "_blank", rel: "noreferrer" }, /* @__PURE__ */ import_react2.default.createElement(Icon, { name: "external", size: 12.5 }), /* @__PURE__ */ import_react2.default.createElement("span", null, "\u4E00\u952E\u5F00\u901A\u6838\u5FC3")), manualCredentialsButton, !confirmClear ? /* @__PURE__ */ import_react2.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm fim-btn-danger", onClick: () => setConfirmClear(true) }, /* @__PURE__ */ import_react2.default.createElement(Icon, { name: "trash", size: 12.5 }), /* @__PURE__ */ import_react2.default.createElement("span", null, "\u89E3\u7ED1\u5E94\u7528")) : /* @__PURE__ */ import_react2.default.createElement(import_react2.default.Fragment, null, /* @__PURE__ */ import_react2.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-sm fim-btn-danger",
      disabled: busy === "clear",
      onClick: () => run("clear", async () => {
        await callRpc(connection, "app.update", { clear: true });
        setConfirmClear(false);
        setHealth(null);
        onNotify("ok", "\u5DF2\u6E05\u9664\u5E94\u7528\u914D\u7F6E");
        await onRefresh();
      })
    },
    "\u786E\u8BA4\u89E3\u7ED1"
  ), /* @__PURE__ */ import_react2.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm fim-btn-ghost", onClick: () => setConfirmClear(false) }, "\u53D6\u6D88"))))), showManual && (!app || showAppAdvanced) && /* @__PURE__ */ import_react2.default.createElement(
    "form",
    {
      className: "fim-drawer",
      onSubmit: (e) => {
        e.preventDefault();
        run("manual", async () => {
          await callRpc(connection, "app.update", {
            appId: manualAppId.trim(),
            ...manualSecret.trim() ? { appSecret: manualSecret.trim() } : {},
            brand
          });
          setManualSecret("");
          setShowManual(false);
          onNotify("ok", "\u51ED\u8BC1\u5DF2\u4FDD\u5B58");
          await onRefresh();
        });
      }
    },
    /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-label" }, "App ID"), /* @__PURE__ */ import_react2.default.createElement("input", { className: "fim-input", placeholder: "cli_...", value: manualAppId, onChange: (e) => setManualAppId(e.target.value), required: true })),
    /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-label" }, "App Secret ", /* @__PURE__ */ import_react2.default.createElement(Tip, { text: "\u7559\u7A7A\u5219\u4FDD\u7559\u5F53\u524D\u5DF2\u5B58\u5BC6\u94A5" })), /* @__PURE__ */ import_react2.default.createElement("input", { className: "fim-input", type: "password", placeholder: "\u8F93\u5165 App Secret", value: manualSecret, onChange: (e) => setManualSecret(e.target.value) })),
    /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react2.default.createElement("button", { type: "submit", className: "fim-btn fim-btn-primary fim-btn-sm", disabled: busy === "manual" }, /* @__PURE__ */ import_react2.default.createElement(Icon, { name: "save", size: 13 }), /* @__PURE__ */ import_react2.default.createElement("span", null, "\u4FDD\u5B58\u5E76\u8FDE\u63A5")), /* @__PURE__ */ import_react2.default.createElement("button", { type: "button", className: "fim-btn fim-btn-ghost fim-btn-sm", onClick: () => setShowManual(false) }, "\u53D6\u6D88"))
  )), /* @__PURE__ */ import_react2.default.createElement("section", { className: "fim-card" }, /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-card-head" }, /* @__PURE__ */ import_react2.default.createElement("h2", { className: "fim-card-title" }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-icon-badge", "data-tone": "ok" }, /* @__PURE__ */ import_react2.default.createElement(Icon, { name: "user", size: 15 })), /* @__PURE__ */ import_react2.default.createElement("span", null, "\u4E2A\u4EBA\u8EAB\u4EFD"), /* @__PURE__ */ import_react2.default.createElement(Tip, { align: "left", text: "\u590D\u7528\u540C\u4E00\u5E94\u7528 OAuth v3\uFF0C\u4F9B\u641C\u4EBA\u3001\u8DE8\u7FA4\u641C\u6D88\u606F\u3001\u8BFB\u5199\u4E2A\u4EBA\u6587\u6863\u4E0E\u5206\u8EAB\u8F6E\u8BE2\u4F7F\u7528\uFF0C\u81EA\u52A8\u4FDD\u6D3B\u5237\u65B0" })), /* @__PURE__ */ import_react2.default.createElement(
    StatusChip,
    {
      tone: userAuth?.authorized ? "ok" : "idle",
      align: "right",
      tip: userAuth?.authorized ? `\u5DF2\u6388 ${userAuth.grantedScopeCount ?? 0} \u9879\u6743\u9650` : "\u672A\u5B8C\u6210\u4E2A\u4EBA\u626B\u7801\u6388\u6743"
    },
    userAuth?.authorized ? "\u5DF2\u6388\u6743" : "\u672A\u6388\u6743"
  )), userAuth?.authorized ? /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-kv" }, /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-kv-item" }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-kv-label" }, "\u8D26\u53F7"), /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-kv-val" }, userAuth.user?.name || "\u2014")), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-kv-item" }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-kv-label" }, "\u5DF2\u6388\u6743\u9650"), /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-kv-val" }, userAuth.grantedScopeCount ?? 0, " \u9879")), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-kv-item" }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-kv-label" }, "Access \u6709\u6548\u671F"), /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-kv-val" }, shortTime(userAuth.accessTokenExpiresAt))), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-kv-item" }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-kv-label" }, "Refresh \u6709\u6548\u671F"), /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-kv-val" }, shortTime(userAuth.refreshTokenExpiresAt)))) : /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-kv" }, /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-kv-item", style: { gridColumn: "1 / -1" } }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-kv-label" }, "\u72B6\u6001"), /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-kv-val" }, app ? "\u5F85\u626B\u7801\u6388\u6743" : "\u8BF7\u5148\u63A5\u5165\u5DE6\u4FA7\u98DE\u4E66\u5E94\u7528"))), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react2.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-primary",
      disabled: !app || busy === "user-begin",
      onClick: () => run("user-begin", async () => {
        const extras = extraScopes.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
        const res = await callRpc(connection, "user.auth", {
          action: "begin",
          preset: userPreset,
          includeSendAsUser: userSendAsUser,
          extraScopes: extras
        });
        setUserAuth(res.userAuth);
      })
    },
    /* @__PURE__ */ import_react2.default.createElement(Icon, { name: "qr", size: 14 }),
    /* @__PURE__ */ import_react2.default.createElement("span", null, busy === "user-begin" ? "\u53D1\u8D77\u4E2D\u2026" : userAuth?.authorized ? "\u8865\u7B7E / \u91CD\u65B0\u6388\u6743" : "\u626B\u7801\u6388\u6743")
  ), userAuth?.authorized && /* @__PURE__ */ import_react2.default.createElement(import_react2.default.Fragment, null, /* @__PURE__ */ import_react2.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn",
      disabled: busy === "user-refresh",
      onClick: () => run("user-refresh", async () => {
        const res = await callRpc(connection, "user.auth", { action: "refresh" });
        setUserAuth(res.userAuth);
        onNotify("ok", "Token \u5DF2\u5237\u65B0");
      })
    },
    /* @__PURE__ */ import_react2.default.createElement(Icon, { name: "refresh", size: 13.5, className: busy === "user-refresh" ? "fim-spin" : "" }),
    /* @__PURE__ */ import_react2.default.createElement("span", null, "\u5237\u65B0")
  ), /* @__PURE__ */ import_react2.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-danger",
      disabled: busy === "user-revoke",
      onClick: () => run("user-revoke", async () => {
        const res = await callRpc(connection, "user.auth", { action: "revoke" });
        setUserAuth(res.userAuth);
        onNotify("ok", "\u5DF2\u64A4\u9500\u6388\u6743");
        await onRefresh();
      })
    },
    "\u64A4\u9500"
  )), /* @__PURE__ */ import_react2.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-ghost fim-btn-sm",
      disabled: !app,
      onClick: () => setShowUserAdvanced((v) => !v)
    },
    /* @__PURE__ */ import_react2.default.createElement(Icon, { name: "shield", size: 13 }),
    /* @__PURE__ */ import_react2.default.createElement("span", null, showUserAdvanced ? "\u6536\u8D77\u9009\u9879" : "\u6743\u9650\u8303\u56F4")
  )), userAuth?.login?.state === "pending" && /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-qr" }, userAuth.login.qrDataUrl && /* @__PURE__ */ import_react2.default.createElement("img", { src: userAuth.login.qrDataUrl, alt: "\u7528\u6237\u6388\u6743\u4E8C\u7EF4\u7801" }), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-stack", style: { gap: 8 } }, /* @__PURE__ */ import_react2.default.createElement("strong", { style: { fontSize: 13.5 } }, userAuth.login.qrDataUrl ? "\u98DE\u4E66\u626B\u7801\u6388\u6743" : "\u5728\u6D4F\u89C8\u5668\u5B8C\u6210\u6388\u6743"), userAuth.login.qrDataUrl && userAuth.login.qrNeedsUserCode && /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-muted" }, "\u626B\u7801\u540E\u8F93\u5165\u4E0B\u65B9\u786E\u8BA4\u7801\u3002"), userAuth.login.userCode && /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-muted" }, "\u786E\u8BA4\u7801\uFF1A", /* @__PURE__ */ import_react2.default.createElement("code", null, userAuth.login.userCode)), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-row" }, userAuth.login.qrUrl && /* @__PURE__ */ import_react2.default.createElement("a", { className: "fim-btn fim-btn-sm", href: userAuth.login.qrUrl, target: "_blank", rel: "noreferrer" }, /* @__PURE__ */ import_react2.default.createElement(Icon, { name: "external", size: 13 }), /* @__PURE__ */ import_react2.default.createElement("span", null, "\u7F51\u9875\u6253\u5F00")), /* @__PURE__ */ import_react2.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-sm fim-btn-ghost",
      onClick: () => run("user-cancel", async () => {
        const res = await callRpc(connection, "user.auth", { action: "cancel" });
        setUserAuth(res.userAuth);
      })
    },
    "\u53D6\u6D88"
  )))), showUserAdvanced && /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-drawer" }, /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-label" }, "\u6388\u6743\u6863\u4F4D"), /* @__PURE__ */ import_react2.default.createElement(
    Select,
    {
      value: userPreset,
      options: userPresetOptions,
      onChange: setUserPreset,
      ariaLabel: "\u6388\u6743\u6863\u4F4D"
    }
  )), /* @__PURE__ */ import_react2.default.createElement(
    Switch,
    {
      checked: userSendAsUser,
      onChange: setUserSendAsUser,
      label: /* @__PURE__ */ import_react2.default.createElement("span", null, "\u8BF7\u6C42 ", /* @__PURE__ */ import_react2.default.createElement("code", null, "im:message.send_as_user")),
      tip: "\u5141\u8BB8\u5206\u8EAB\u6216\u5DE5\u5177\u4EE5\u4F60\u7684\u8EAB\u4EFD\u53D1\u9001\u6D88\u606F"
    }
  ), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-label" }, "\u589E\u91CF\u6743\u9650 ", /* @__PURE__ */ import_react2.default.createElement(Tip, { text: "\u7A7A\u683C\u6216\u9017\u53F7\u5206\u9694\uFF0C\u7528\u4E8E\u6309\u9700\u8865\u7B7E\u5355\u4E2A\u7F3A\u5931 scope" })), /* @__PURE__ */ import_react2.default.createElement(
    "input",
    {
      className: "fim-input",
      placeholder: "calendar:calendar:readonly",
      value: extraScopes,
      onChange: (e) => setExtraScopes(e.target.value)
    }
  )))));
}

// client/BotView.jsx
var import_react3 = __toESM(require("react"), 1);
function toFormState(app) {
  return {
    ...workerToDraft({
      workspace: app?.workspace,
      model: app?.model,
      reasoningEffort: app?.reasoningEffort,
      permissionPreset: app?.permissionPreset,
      agentPreset: app?.agentPreset
    }),
    busyMode: app?.busyMode ?? "queue",
    groupAccess: app?.access?.group ?? "all",
    allowOpenIds: (app?.access?.allowOpenIds ?? []).join("\n"),
    managers: (app?.access?.managers ?? []).join("\n"),
    reactionEnabled: app?.reactionEnabled !== false,
    reactionEmoji: app?.reactionEmoji ?? "Typing",
    respondToBotMessages: app?.respondToBotMessages === true
  };
}
function parseIds(text) {
  return [...new Set(String(text ?? "").split(/[\r\n,\s]+/).map((s) => s.trim()).filter(Boolean))];
}
function toneOf(state) {
  if (state === "connected") return "ok";
  if (state === "connecting" || state === "reconnecting") return "warn";
  if (state === "error") return "err";
  return "idle";
}
var BUSY_OPTIONS = [
  { value: "queue", label: "\u6392\u961F\u7B49\u5F85" },
  { value: "steer", label: "\u5B9E\u65F6\u5F15\u5BFC" }
];
var CHAT_BUSY_OPTIONS = [{ value: "", label: "\u8DDF\u968F\u5168\u5C40\u7B56\u7565" }, ...BUSY_OPTIONS];
var ACCESS_OPTIONS = [
  { value: "all", label: "\u5168\u90E8\u6210\u5458" },
  { value: "allowlist", label: "\u4EC5\u767D\u540D\u5355" }
];
var CHAT_TYPE_OPTIONS = [
  { value: "group", label: "\u7FA4\u804A" },
  { value: "p2p", label: "\u79C1\u804A" }
];
function BotView({ connection, snapshot, openSession, onRefresh, onNotify }) {
  const app = snapshot?.app ?? null;
  const bot = snapshot?.bot ?? { state: "unconfigured" };
  const bindings = snapshot?.bindings ?? [];
  const catalogs = snapshot?.catalogs ?? { sessions: [], workspaces: [], models: [], defaultModel: null, permissionPresets: [], agentPresets: [] };
  const [form, setForm] = import_react3.default.useState(() => toFormState(app));
  const [dirty, setDirty] = import_react3.default.useState(false);
  const [showAddBind, setShowAddBind] = import_react3.default.useState(false);
  const [bindTargets, setBindTargets] = import_react3.default.useState([]);
  const [manualChatMode, setManualChatMode] = import_react3.default.useState(false);
  const [newChatId, setNewChatId] = import_react3.default.useState("");
  const [newChatTitle, setNewChatTitle] = import_react3.default.useState("");
  const [newSessionId, setNewSessionId] = import_react3.default.useState("");
  const [newChatType, setNewChatType] = import_react3.default.useState("group");
  const [openWorkerId, setOpenWorkerId] = import_react3.default.useState(null);
  const [workerDrafts, setWorkerDrafts] = import_react3.default.useState({});
  const [busy, setBusy] = import_react3.default.useState("");
  const allSkillNames = import_react3.default.useMemo(
    () => buildAllSkillNames(snapshot?.skills),
    [snapshot?.skills]
  );
  const chatBoundSkills = app?.boundSkills?.chats ?? {};
  import_react3.default.useEffect(() => {
    if (!dirty) setForm(toFormState(app));
  }, [app, dirty]);
  const set = (k, v) => {
    setForm((prev) => ({ ...prev, [k]: v }));
    setDirty(true);
  };
  const run = async (key, fn) => {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      onNotify("err", err?.message || String(err));
    } finally {
      setBusy("");
    }
  };
  const loadBindTargets = () => run("discover-bind", async () => {
    const res = await callRpc(connection, "binding.list", { action: "discover" });
    setBindTargets(res?.targets ?? []);
  });
  const sessionMap = import_react3.default.useMemo(() => {
    const m = /* @__PURE__ */ new Map();
    for (const s of catalogs.sessions ?? []) {
      const id = s?.sessionId ?? s?.id;
      if (id) m.set(id, s);
    }
    return m;
  }, [catalogs.sessions]);
  const sessionBaseOptions = import_react3.default.useMemo(() => (catalogs.sessions ?? []).map((s) => {
    const id = s?.sessionId ?? s?.id;
    if (!id) return null;
    const folder = typeof s?.cwd === "string" && s.cwd ? s.cwd.split("/").filter(Boolean).pop() : "";
    return { value: id, label: s.title || id, meta: folder || void 0 };
  }).filter(Boolean), [catalogs.sessions]);
  const bindTargetOptions = import_react3.default.useMemo(() => bindTargets.map((t) => ({
    value: t.chatId,
    label: t.title || t.chatId,
    meta: t.chatType === "p2p" ? "\u79C1\u804A" : "\u7FA4\u804A"
  })), [bindTargets]);
  const toggleChatWorker = (binding) => {
    if (openWorkerId === binding.chatId) {
      setOpenWorkerId(null);
      return;
    }
    setWorkerDrafts((prev) => ({
      ...prev,
      [binding.chatId]: {
        ...workerToDraft(binding.worker ?? null),
        busyMode: binding.busyMode ?? ""
      }
    }));
    setOpenWorkerId(binding.chatId);
  };
  const updateChatWorkerDraft = (chatId, key, val) => {
    setWorkerDrafts((prev) => ({
      ...prev,
      [chatId]: { ...workerToDraft(null), busyMode: "", ...prev[chatId] ?? {}, [key]: val }
    }));
  };
  const savePolicy = (e) => {
    e.preventDefault();
    if (!app) return;
    run("save", async () => {
      const w = draftToWorkerPayload(form);
      await callRpc(connection, "app.update", {
        workspace: w?.workspace ?? null,
        model: w?.model ?? null,
        reasoningEffort: w?.reasoningEffort ?? null,
        agentPreset: w?.agentPreset ?? null,
        permissionPreset: w?.permissionPreset ?? null,
        busyMode: form.busyMode,
        reactionEnabled: form.reactionEnabled,
        reactionEmoji: form.reactionEmoji.trim() || "Typing",
        respondToBotMessages: form.respondToBotMessages,
        access: {
          group: form.groupAccess,
          allowOpenIds: parseIds(form.allowOpenIds),
          managers: parseIds(form.managers)
        }
      });
      setDirty(false);
      onNotify("ok", "\u7B56\u7565\u5DF2\u4FDD\u5B58");
      await onRefresh();
    });
  };
  return /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-stack", style: { gap: 16 } }, /* @__PURE__ */ import_react3.default.createElement("section", { className: "fim-card" }, /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-card-head" }, /* @__PURE__ */ import_react3.default.createElement("h2", { className: "fim-card-title" }, /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-icon-badge" }, /* @__PURE__ */ import_react3.default.createElement(Icon, { name: "chat", size: 14.5 })), /* @__PURE__ */ import_react3.default.createElement("span", null, "\u4F1A\u8BDD\u8DEF\u7531"), /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-chip fim-chip-sm" }, bindings.length), /* @__PURE__ */ import_react3.default.createElement(Tip, { align: "left", text: "\u6309\u6700\u8FD1\u6D3B\u8DC3\u5012\u5E8F\u6392\u5217\uFF1B\u6BCF\u4E2A\u4F1A\u8BDD\u53EF\u72EC\u7ACB\u914D\u7F6E Session\u3001\u4E13\u5C5E\u6280\u80FD\u4E0E Worker\uFF08\u5DE5\u4F5C\u533A/\u6A21\u578B/\u601D\u8003\u5F3A\u5EA6/\u6743\u9650\u6863\u4F4D/\u9884\u8BBE\uFF09" })), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react3.default.createElement(
    StatusChip,
    {
      tone: toneOf(bot.state),
      pulse: bot.state === "connected",
      tip: `\u8FDB\u884C\u4E2D ${bot.activeTurns ?? 0} \u8F6E \xB7 \u5F85\u5904\u7406\u5361\u7247 ${bot.pendingInteractions ?? 0}`
    },
    botStateLabel(bot.state)
  ), /* @__PURE__ */ import_react3.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-sm",
      disabled: !app || busy === "reconnect",
      onClick: () => run("reconnect", async () => {
        await callRpc(connection, "app.reconnect", {});
        onNotify("ok", "\u5DF2\u91CD\u65B0\u8FDE\u63A5");
        await onRefresh();
      })
    },
    /* @__PURE__ */ import_react3.default.createElement(Icon, { name: "refresh", size: 12.5, className: busy === "reconnect" ? "fim-spin" : "" }),
    /* @__PURE__ */ import_react3.default.createElement("span", null, busy === "reconnect" ? "\u91CD\u8FDE\u4E2D\u2026" : "\u91CD\u8FDE")
  ), /* @__PURE__ */ import_react3.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-sm fim-btn-soft",
      onClick: () => {
        const next = !showAddBind;
        setShowAddBind(next);
        if (next && bindTargets.length === 0 && app) loadBindTargets();
      }
    },
    /* @__PURE__ */ import_react3.default.createElement(Icon, { name: showAddBind ? "x" : "plus", size: 12.5 }),
    /* @__PURE__ */ import_react3.default.createElement("span", null, showAddBind ? "\u6536\u8D77" : "\u624B\u52A8\u7ED1\u5B9A")
  ))), bot.lastError && /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-toast", "data-tone": "err" }, /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-toast-body" }, /* @__PURE__ */ import_react3.default.createElement(Icon, { name: "alert", size: 14 }), /* @__PURE__ */ import_react3.default.createElement("span", null, bot.lastError))), showAddBind && /* @__PURE__ */ import_react3.default.createElement(
    "form",
    {
      className: "fim-drawer",
      onSubmit: (e) => {
        e.preventDefault();
        if (!newChatId.trim() || !newSessionId.trim()) return;
        run("bind-new", async () => {
          await callRpc(connection, "binding.set", {
            action: "bind",
            chatId: newChatId.trim(),
            sessionId: newSessionId.trim(),
            chatType: newChatType,
            ...newChatTitle ? { title: newChatTitle } : {}
          });
          setNewChatId("");
          setNewChatTitle("");
          setNewSessionId("");
          setShowAddBind(false);
          onNotify("ok", "\u5DF2\u7ED1\u5B9A\u4F1A\u8BDD");
          await onRefresh();
        });
      }
    },
    /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-row" }, !manualChatMode ? /* @__PURE__ */ import_react3.default.createElement(import_react3.default.Fragment, null, /* @__PURE__ */ import_react3.default.createElement(
      Select,
      {
        value: newChatId,
        options: bindTargetOptions,
        placeholder: busy === "discover-bind" ? "\u52A0\u8F7D\u8054\u7CFB\u4EBA\u4E0E\u7FA4\u7EC4\u2026" : "\u9009\u62E9\u8054\u7CFB\u4EBA\u6216\u7FA4\u7EC4",
        searchable: true,
        style: { flex: 1.2, minWidth: 200 },
        ariaLabel: "\u9009\u62E9\u8054\u7CFB\u4EBA\u6216\u7FA4\u7EC4",
        onChange: (val) => {
          setNewChatId(val);
          const hit = bindTargets.find((t) => t.chatId === val);
          if (hit) {
            setNewChatType(hit.chatType === "p2p" ? "p2p" : "group");
            setNewChatTitle(hit.title || "");
          }
        }
      }
    ), /* @__PURE__ */ import_react3.default.createElement(
      "button",
      {
        type: "button",
        className: "fim-btn fim-btn-sm fim-btn-icon",
        title: "\u5237\u65B0\u98DE\u4E66\u8054\u7CFB\u4EBA\u4E0E\u7FA4\u7EC4",
        disabled: busy === "discover-bind" || !app,
        onClick: loadBindTargets
      },
      /* @__PURE__ */ import_react3.default.createElement(Icon, { name: "refresh", size: 13, className: busy === "discover-bind" ? "fim-spin" : "" })
    )) : /* @__PURE__ */ import_react3.default.createElement(import_react3.default.Fragment, null, /* @__PURE__ */ import_react3.default.createElement(
      "input",
      {
        className: "fim-input",
        style: { flex: 1, minWidth: 160 },
        placeholder: "chat_id (oc_...)",
        value: newChatId,
        onChange: (e) => {
          setNewChatId(e.target.value);
          setNewChatTitle("");
        }
      }
    ), /* @__PURE__ */ import_react3.default.createElement(
      Select,
      {
        value: newChatType,
        options: CHAT_TYPE_OPTIONS,
        onChange: setNewChatType,
        searchable: false,
        style: { width: 92 },
        ariaLabel: "\u4F1A\u8BDD\u7C7B\u578B"
      }
    )), /* @__PURE__ */ import_react3.default.createElement(
      Select,
      {
        value: newSessionId,
        options: sessionBaseOptions,
        placeholder: "\u9009\u62E9\u76EE\u6807\u4F1A\u8BDD",
        onChange: setNewSessionId,
        searchable: true,
        style: { flex: 1.2, minWidth: 190 },
        ariaLabel: "\u76EE\u6807\u4F1A\u8BDD"
      }
    ), /* @__PURE__ */ import_react3.default.createElement("button", { type: "submit", className: "fim-btn fim-btn-primary", disabled: !newChatId.trim() || !newSessionId.trim() }, /* @__PURE__ */ import_react3.default.createElement(Icon, { name: "check", size: 13.5 }), /* @__PURE__ */ import_react3.default.createElement("span", null, "\u7ED1\u5B9A")), /* @__PURE__ */ import_react3.default.createElement(
      "button",
      {
        type: "button",
        className: "fim-btn fim-btn-sm fim-btn-ghost",
        onClick: () => {
          setManualChatMode((v) => !v);
          setNewChatId("");
          setNewChatTitle("");
        }
      },
      manualChatMode ? "\u4ECE\u5217\u8868\u9009" : "\u8F93 ID"
    ))
  ), bindings.length === 0 ? /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-empty" }, /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-empty-icon" }, /* @__PURE__ */ import_react3.default.createElement(Icon, { name: "chat", size: 16 })), /* @__PURE__ */ import_react3.default.createElement("span", null, "\u6682\u65E0\u98DE\u4E66\u4F1A\u8BDD\u8DEF\u7531\uFF0C\u5728\u98DE\u4E66\u79C1\u804A\u6216 @ \u673A\u5668\u4EBA\u540E\u5C06\u81EA\u52A8\u51FA\u73B0\u5728\u8FD9\u91CC")) : /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-chat-grid" }, bindings.map((b) => {
    const sess = b.sessionId ? sessionMap.get(b.sessionId) : null;
    const rowSessionOptions = [
      { value: "", label: "\u672A\u7ED1\u5B9A\uFF08\u81EA\u52A8\u65B0\u5EFA\uFF09" },
      ...b.sessionId && !sess ? [{ value: b.sessionId, label: b.sessionId }] : [],
      ...sessionBaseOptions
    ];
    const overrideCount = countWorkerOverrides(b.worker) + Number(Boolean(b.busyMode));
    const workerSummary = [
      ...summarizeWorkerOverrides(b.worker, catalogs),
      BUSY_OPTIONS.find((option) => option.value === b.busyMode)?.label
    ].filter(Boolean).join(" \xB7 ");
    const expanded = openWorkerId === b.chatId;
    const activeTime = formatActiveTime(b.lastActiveAt || b.updatedAt);
    const draft = workerDrafts[b.chatId] ?? { ...workerToDraft(b.worker), busyMode: b.busyMode ?? "" };
    return /* @__PURE__ */ import_react3.default.createElement("article", { key: b.chatId, className: "fim-chat-card", "data-expanded": expanded ? "true" : void 0 }, /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-chat-head fim-chat-head-compact" }, /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-chat-title-row" }, /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-chat-title", title: `${b.title || "\u672A\u547D\u540D\u4F1A\u8BDD"}
${b.chatId}` }, b.title || "\u672A\u547D\u540D\u4F1A\u8BDD"), /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-chip fim-chip-sm" }, b.chatType === "p2p" ? "\u79C1\u804A" : "\u7FA4\u804A")), /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-muted fim-chat-activity" }, activeTime ? `\u6D3B\u8DC3 ${activeTime}` : ""), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-bot-chat-target" }, /* @__PURE__ */ import_react3.default.createElement(
      Select,
      {
        size: "sm",
        value: b.sessionId ?? "",
        options: rowSessionOptions,
        searchable: true,
        ariaLabel: "\u76EE\u6807\u4F1A\u8BDD",
        onChange: (val) => run(`bind:${b.chatId}`, async () => {
          await callRpc(connection, "binding.set", val ? { action: "bind", chatId: b.chatId, sessionId: val, chatType: b.chatType } : { action: "unbind", chatId: b.chatId });
          onNotify("ok", val ? "\u5DF2\u5207\u6362\u7ED1\u5B9A" : "\u5DF2\u89E3\u7ED1");
          await onRefresh();
        })
      }
    )), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-row fim-chat-actions" }, /* @__PURE__ */ import_react3.default.createElement(
      SkillPicker,
      {
        selected: chatBoundSkills[b.chatId] ?? [],
        allSkills: allSkillNames,
        disabled: !app,
        saving: busy === `skill:${b.chatId}`,
        onSave: (skills) => run(`skill:${b.chatId}`, async () => {
          await callRpc(connection, "skill.manage", {
            action: "bind",
            chatId: b.chatId,
            chatSkills: skills
          });
          onNotify("ok", "\u4F1A\u8BDD\u6280\u80FD\u5DF2\u66F4\u65B0");
          await onRefresh();
        })
      }
    ), /* @__PURE__ */ import_react3.default.createElement(
      "button",
      {
        type: "button",
        className: `fim-btn fim-btn-sm ${expanded || overrideCount > 0 ? "fim-btn-soft" : "fim-btn-ghost"}`,
        title: workerSummary || void 0,
        onClick: () => toggleChatWorker(b)
      },
      /* @__PURE__ */ import_react3.default.createElement(Icon, { name: "sliders", size: 12 }),
      /* @__PURE__ */ import_react3.default.createElement("span", null, "\u8BBE\u7F6E")
    ), b.sessionId && typeof openSession === "function" && /* @__PURE__ */ import_react3.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm", onClick: () => openSession(b.sessionId) }, /* @__PURE__ */ import_react3.default.createElement(Icon, { name: "external", size: 12 }), /* @__PURE__ */ import_react3.default.createElement("span", null, "\u6253\u5F00")))), expanded && /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-chat-worker-box" }, /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-between" }, /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-section-label" }, /* @__PURE__ */ import_react3.default.createElement(Icon, { name: "sliders", size: 12 }), /* @__PURE__ */ import_react3.default.createElement("span", null, "\u5355\u4F1A\u8BDD Worker \u8986\u76D6"), /* @__PURE__ */ import_react3.default.createElement(Tip, { align: "left", text: "\u7559\u7A7A\u9879\u81EA\u52A8\u7EE7\u627F\u4E0B\u65B9\u300C\u673A\u5668\u4EBA\u7B56\u7565\u300D\u9ED8\u8BA4\u914D\u7F6E\uFF1B\u6A21\u578B/\u601D\u8003\u5F3A\u5EA6/\u6743\u9650\u6863\u4F4D\u4F1A\u7ACB\u5373\u540C\u6B65\u5230\u5F53\u524D\u7ED1\u5B9A\u4F1A\u8BDD\uFF0C\u5DE5\u4F5C\u533A\u4E0E\u9884\u8BBE\u5728\u4E0B\u6B21 /new \u65F6\u751F\u6548" })), overrideCount > 0 && /* @__PURE__ */ import_react3.default.createElement(
      "button",
      {
        type: "button",
        className: "fim-btn fim-btn-sm fim-btn-ghost",
        disabled: busy === `worker:${b.chatId}`,
        onClick: () => run(`worker:${b.chatId}`, async () => {
          await callRpc(connection, "binding.set", { action: "worker", chatId: b.chatId, worker: null, busyMode: null });
          setOpenWorkerId(null);
          onNotify("ok", "\u5DF2\u6062\u590D\u8DDF\u968F\u9ED8\u8BA4\u7B56\u7565");
          await onRefresh();
        })
      },
      "\u6062\u590D\u9ED8\u8BA4"
    )), /* @__PURE__ */ import_react3.default.createElement(
      WorkerConfigFields,
      {
        size: "sm",
        columns: 3,
        draft,
        onChange: (k, v) => updateChatWorkerDraft(b.chatId, k, v),
        catalogs,
        fallbackModel: app?.model,
        defaultLabel: "\u8DDF\u968F\u5168\u5C40\u7B56\u7565"
      }
    ), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-label" }, "\u7E41\u5FD9\u5904\u7406"), /* @__PURE__ */ import_react3.default.createElement(
      Segmented,
      {
        value: draft.busyMode ?? "",
        options: CHAT_BUSY_OPTIONS,
        onChange: (value) => updateChatWorkerDraft(b.chatId, "busyMode", value),
        ariaLabel: "\u5355\u4F1A\u8BDD\u7E41\u5FD9\u5904\u7406"
      }
    )), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-row", style: { justifyContent: "flex-end" } }, /* @__PURE__ */ import_react3.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm fim-btn-ghost", onClick: () => setOpenWorkerId(null) }, "\u53D6\u6D88"), /* @__PURE__ */ import_react3.default.createElement(
      "button",
      {
        type: "button",
        className: "fim-btn fim-btn-sm fim-btn-primary",
        disabled: busy === `worker:${b.chatId}`,
        onClick: () => run(`worker:${b.chatId}`, async () => {
          const payload = draftToWorkerPayload(draft);
          await callRpc(connection, "binding.set", {
            action: "worker",
            chatId: b.chatId,
            worker: payload,
            busyMode: draft.busyMode || null
          });
          setOpenWorkerId(null);
          onNotify("ok", "\u5355\u4F1A\u8BDD Worker \u914D\u7F6E\u5DF2\u751F\u6548");
          await onRefresh();
        })
      },
      /* @__PURE__ */ import_react3.default.createElement(Icon, { name: "save", size: 12.5 }),
      /* @__PURE__ */ import_react3.default.createElement("span", null, busy === `worker:${b.chatId}` ? "\u4FDD\u5B58\u4E2D\u2026" : "\u4FDD\u5B58\u914D\u7F6E")
    ))));
  }))), /* @__PURE__ */ import_react3.default.createElement("section", { className: "fim-card" }, /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-card-head" }, /* @__PURE__ */ import_react3.default.createElement("h2", { className: "fim-card-title" }, /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-icon-badge", "data-tone": "violet" }, /* @__PURE__ */ import_react3.default.createElement(Icon, { name: "sliders", size: 14.5 })), /* @__PURE__ */ import_react3.default.createElement("span", null, "\u673A\u5668\u4EBA\u9ED8\u8BA4\u7B56\u7565"), /* @__PURE__ */ import_react3.default.createElement(Tip, { align: "left", text: "\u5168\u5C40\u9ED8\u8BA4 Worker \u914D\u7F6E\uFF08\u5DE5\u4F5C\u533A\u3001\u6A21\u578B\u3001\u601D\u8003\u5F3A\u5EA6\u3001\u6743\u9650\u6863\u4F4D\u3001Agent \u9884\u8BBE\uFF09\u4E0E\u51C6\u5165\u89C4\u5219\uFF1B\u4FEE\u6539\u540E\u70B9\u51FB\u4FDD\u5B58\u7EDF\u4E00\u751F\u6548" }))), /* @__PURE__ */ import_react3.default.createElement("form", { className: "fim-stack", style: { gap: 14 }, onSubmit: savePolicy }, /* @__PURE__ */ import_react3.default.createElement(
    WorkerConfigFields,
    {
      columns: 3,
      draft: form,
      onChange: set,
      catalogs,
      disabled: !app,
      defaultLabel: "\u8DDF\u968F DSH \u9ED8\u8BA4"
    }
  ), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-divider" }), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-grid-2" }, /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-label" }, "\u7E41\u5FD9\u5904\u7406 ", /* @__PURE__ */ import_react3.default.createElement(Tip, { text: "\u6392\u961F\u7B49\u5F85\uFF1A\u7B49\u4E0A\u8F6E\u5B8C\u6210\u540E\u6267\u884C\uFF1B\u5B9E\u65F6\u5F15\u5BFC\uFF1A\u63D2\u5165\u5F15\u5BFC\u5F53\u524D\u8F6E" })), /* @__PURE__ */ import_react3.default.createElement(Segmented, { value: form.busyMode, options: BUSY_OPTIONS, onChange: (v) => set("busyMode", v), disabled: !app, ariaLabel: "\u7E41\u5FD9\u5904\u7406" })), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-label" }, "\u7FA4\u804A\u51C6\u5165"), /* @__PURE__ */ import_react3.default.createElement(Segmented, { value: form.groupAccess, options: ACCESS_OPTIONS, onChange: (v) => set("groupAccess", v), disabled: !app, ariaLabel: "\u7FA4\u804A\u51C6\u5165" }))), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-grid-2" }, form.groupAccess === "allowlist" && /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-label" }, "\u767D\u540D\u5355 Open ID ", /* @__PURE__ */ import_react3.default.createElement(Tip, { text: "\u6BCF\u884C\u6216\u9017\u53F7\u5206\u9694" })), /* @__PURE__ */ import_react3.default.createElement("textarea", { className: "fim-textarea", placeholder: "ou_...", value: form.allowOpenIds, onChange: (e) => set("allowOpenIds", e.target.value), disabled: !app })), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-field", style: form.groupAccess !== "allowlist" ? { gridColumn: "1 / -1" } : void 0 }, /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-label" }, "\u7BA1\u7406\u5458 Open ID ", /* @__PURE__ */ import_react3.default.createElement(Tip, { text: "Bot \u5BA1\u6279\u79C1\u53D1\u7ED9\u540D\u5355\u7B2C\u4E00\u4F4D\uFF1B\u7559\u7A7A\u65F6\u53D1\u56DE\u539F\u4F1A\u8BDD\uFF0C\u4EC5\u79C1\u804A\u53EF\u5BA1\u6279" })), /* @__PURE__ */ import_react3.default.createElement("input", { className: "fim-input", placeholder: "ou_...\uFF08\u591A\u4E2A\u7528\u9017\u53F7\u5206\u9694\uFF09", value: form.managers.replace(/\n/g, ", "), onChange: (e) => set("managers", e.target.value), disabled: !app }))), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-row", style: { gap: 18 } }, /* @__PURE__ */ import_react3.default.createElement(
    Switch,
    {
      checked: form.reactionEnabled,
      onChange: (v) => set("reactionEnabled", v),
      disabled: !app,
      label: "\u5904\u7406\u4E2D\u8868\u60C5"
    }
  ), form.reactionEnabled && /* @__PURE__ */ import_react3.default.createElement(
    "input",
    {
      className: "fim-input fim-input-sm",
      style: { width: 112 },
      value: form.reactionEmoji,
      onChange: (e) => set("reactionEmoji", e.target.value),
      disabled: !app,
      "aria-label": "\u8868\u60C5"
    }
  ), /* @__PURE__ */ import_react3.default.createElement(
    Switch,
    {
      checked: form.respondToBotMessages,
      onChange: (v) => set("respondToBotMessages", v),
      disabled: !app,
      label: "\u54CD\u5E94\u5176\u4ED6\u673A\u5668\u4EBA",
      tip: "\u9ED8\u8BA4\u5173\u95ED\uFF0C\u9632\u6B62\u673A\u5668\u4EBA\u4E92\u76F8\u5FAA\u73AF\u89E6\u53D1"
    }
  )), dirty && /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-savebar" }, /* @__PURE__ */ import_react3.default.createElement("span", { style: { fontWeight: 580, color: "var(--fim-brand)" } }, "\u5B58\u5728\u672A\u4FDD\u5B58\u4FEE\u6539"), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react3.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm fim-btn-ghost", onClick: () => {
    setForm(toFormState(app));
    setDirty(false);
  } }, "\u653E\u5F03"), /* @__PURE__ */ import_react3.default.createElement("button", { type: "submit", className: "fim-btn fim-btn-sm fim-btn-primary", disabled: busy === "save" }, /* @__PURE__ */ import_react3.default.createElement(Icon, { name: "save", size: 13 }), /* @__PURE__ */ import_react3.default.createElement("span", null, busy === "save" ? "\u4FDD\u5B58\u4E2D\u2026" : "\u4FDD\u5B58\u7B56\u7565")))))));
}

// client/AvatarView.jsx
var import_react4 = __toESM(require("react"), 1);
function shortClock(ms) {
  if (!ms) return "\u2014";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "\u2014";
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function toWorkerForm(avatar) {
  return {
    pollSec: Math.round((avatar?.pollIntervalMs ?? 3e4) / 1e3),
    debounceSec: Math.round((avatar?.debounceMs ?? 5e3) / 1e3),
    maxWaitSec: Math.round((avatar?.maxWaitMs ?? 6e4) / 1e3),
    ownerCooldownSec: Math.round((avatar?.ownerCooldownMs ?? 12e4) / 1e3),
    ...workerToDraft(avatar?.worker)
  };
}
function formatRemaining(untilMs, nowMs = Date.now()) {
  if (!untilMs) return "";
  const sec = Math.max(1, Math.ceil((untilMs - nowMs) / 1e3));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}\u5206${s ? `${s}\u79D2` : ""}` : `${s}\u79D2`;
}
var GROUP_MODE_OPTIONS = [
  { value: "mention", label: "\u4EC5 @\u6211" },
  { value: "keyword", label: "\u5173\u952E\u8BCD" },
  { value: "all", label: "\u5168\u90E8\u6D88\u606F" }
];
function AvatarView({ connection, snapshot, openSession, onRefresh, onNotify }) {
  const avatar = snapshot?.avatar ?? null;
  const app = snapshot?.app ?? null;
  const catalogs = snapshot?.catalogs ?? { workspaces: [], models: [], defaultModel: null, permissionPresets: [], agentPresets: [] };
  const authorized = avatar?.authorized === true;
  const chats = avatar?.chats ?? [];
  const p2pChats = import_react4.default.useMemo(() => chats.filter((c) => c.chatType !== "group"), [chats]);
  const groupChats = import_react4.default.useMemo(() => chats.filter((c) => c.chatType === "group"), [chats]);
  const totalPending = chats.reduce((acc, c) => acc + (c.pendingCount || 0), 0);
  const allSkillNames = import_react4.default.useMemo(() => buildAllSkillNames(snapshot?.skills), [snapshot?.skills]);
  const chatBoundSkills = app?.boundSkills?.chats ?? {};
  const [showAdvanced, setShowAdvanced] = import_react4.default.useState(false);
  const [form, setForm] = import_react4.default.useState(() => toWorkerForm(avatar));
  const [dirty, setDirty] = import_react4.default.useState(false);
  const [showAddGroup, setShowAddGroup] = import_react4.default.useState(false);
  const [groupQuery, setGroupQuery] = import_react4.default.useState("");
  const [candidates, setCandidates] = import_react4.default.useState([]);
  const [kwDrafts, setKwDrafts] = import_react4.default.useState({});
  const [openWorkerId, setOpenWorkerId] = import_react4.default.useState(null);
  const [workerDrafts, setWorkerDrafts] = import_react4.default.useState({});
  const [busy, setBusy] = import_react4.default.useState("");
  const [nowMs, setNowMs] = import_react4.default.useState(() => Date.now());
  const hasActiveTakeover = import_react4.default.useMemo(
    () => chats.some((c) => c.ownerTakeoverUntil && c.ownerTakeoverUntil > nowMs),
    [chats, nowMs]
  );
  import_react4.default.useEffect(() => {
    setNowMs(Date.now());
  }, [snapshot]);
  import_react4.default.useEffect(() => {
    if (!hasActiveTakeover) return void 0;
    const timer = setInterval(() => setNowMs(Date.now()), 1e3);
    return () => clearInterval(timer);
  }, [hasActiveTakeover]);
  import_react4.default.useEffect(() => {
    if (!dirty && avatar) setForm(toWorkerForm(avatar));
  }, [avatar, dirty]);
  const set = (k, v) => {
    setForm((prev) => ({ ...prev, [k]: v }));
    setDirty(true);
  };
  const run = async (key, fn) => {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      onNotify("err", err?.message || String(err));
    } finally {
      setBusy("");
    }
  };
  const toggleConfig = (patch, okText) => run("cfg", async () => {
    await callRpc(connection, "avatar.manage", { action: "config", ...patch });
    if (okText) onNotify("ok", okText);
    await onRefresh();
  });
  const saveAdvanced = (e) => {
    e.preventDefault();
    run("save-adv", async () => {
      const w = draftToWorkerPayload(form) ?? {
        workspace: null,
        model: null,
        reasoningEffort: null,
        permissionPreset: null,
        agentPreset: null
      };
      await callRpc(connection, "avatar.manage", {
        action: "config",
        pollIntervalMs: Math.max(5, Number(form.pollSec) || 30) * 1e3,
        debounceMs: Math.max(0, Number.isFinite(Number(form.debounceSec)) ? Number(form.debounceSec) : 5) * 1e3,
        maxWaitMs: Math.max(10, Number(form.maxWaitSec) || 60) * 1e3,
        ownerCooldownMs: Math.max(0, Number.isFinite(Number(form.ownerCooldownSec)) ? Number(form.ownerCooldownSec) : 120) * 1e3,
        worker: w
      });
      setDirty(false);
      onNotify("ok", "\u5206\u8EAB\u8282\u62CD\u4E0E\u9ED8\u8BA4 Worker \u5DF2\u4FDD\u5B58");
      await onRefresh();
    });
  };
  const searchGroups = (e) => {
    e?.preventDefault?.();
    run("discover", async () => {
      const res = await callRpc(connection, "avatar.manage", { action: "discover", query: groupQuery });
      setCandidates(res.groups ?? []);
    });
  };
  const toggleChatWorker = (chat) => {
    if (openWorkerId === chat.chatId) {
      setOpenWorkerId(null);
      return;
    }
    setWorkerDrafts((prev) => ({
      ...prev,
      [chat.chatId]: workerToDraft(chat.worker)
    }));
    setOpenWorkerId(chat.chatId);
  };
  const updateChatWorkerDraft = (chatId, key, val) => {
    setWorkerDrafts((prev) => ({
      ...prev,
      [chatId]: { ...prev[chatId] ?? workerToDraft(null), [key]: val }
    }));
  };
  const existingGroupIds = new Set(groupChats.map((c) => c.chatId));
  const defaultWorkerFallbackModel = avatar?.worker?.model ?? app?.model ?? null;
  const renderChatCard = (c) => {
    const isGroup = c.chatType === "group";
    const kwVal = kwDrafts[c.chatId] ?? (c.keywords ?? []).join(", ");
    const kwDirty = isGroup && c.mode === "keyword" && kwVal !== (c.keywords ?? []).join(", ");
    const overrideCount = countWorkerOverrides(c.worker);
    const workerSummary = summarizeWorkerOverrides(c.worker, catalogs).join(" \xB7 ");
    const expanded = openWorkerId === c.chatId;
    const draft = workerDrafts[c.chatId] ?? workerToDraft(c.worker);
    const ownerTakingOver = c.ownerTakeoverUntil > nowMs;
    const activeLabel = c.lastDispatchAt ? `\u4E0A\u6B21\u5904\u7406 ${formatActiveTime(c.lastDispatchAt)}` : c.lastActivityAt ? `\u6700\u8FD1\u6D3B\u8DC3 ${formatActiveTime(c.lastActivityAt)}` : c.lastPollAt ? `\u5DF2\u67E5 ${shortClock(c.lastPollAt)}` : "\u5F85\u8F6E\u8BE2";
    return /* @__PURE__ */ import_react4.default.createElement("article", { key: c.chatId, className: "fim-chat-card", "data-expanded": expanded ? "true" : void 0 }, /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-chat-head fim-chat-head-compact" }, /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-chat-title-row" }, /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-chat-title", title: `${c.title || "\u672A\u547D\u540D\u4F1A\u8BDD"}
${c.chatId}` }, c.title || "\u672A\u547D\u540D\u4F1A\u8BDD")), /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-muted fim-chat-activity" }, activeLabel), ownerTakingOver && /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-chip fim-chip-sm", "data-tone": "warn" }, "\u672C\u4EBA\u63A5\u7BA1\u4E2D \xB7 \u5269 ", formatRemaining(c.ownerTakeoverUntil, nowMs)), c.pendingCount > 0 && /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-chip fim-chip-sm", "data-tone": "brand" }, "\u5F85\u6D3E\u53D1 ", c.pendingCount, c.retryCount > 0 ? ` \xB7 \u91CD\u8BD5 ${c.retryCount}` : ""), /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-row fim-chat-actions" }, /* @__PURE__ */ import_react4.default.createElement(
      SkillPicker,
      {
        selected: chatBoundSkills[c.chatId] ?? [],
        allSkills: allSkillNames,
        disabled: !app,
        saving: busy === `skill:${c.chatId}`,
        onSave: (skills) => run(`skill:${c.chatId}`, async () => {
          await callRpc(connection, "skill.manage", {
            action: "bind",
            chatId: c.chatId,
            chatSkills: skills
          });
          onNotify("ok", "\u4F1A\u8BDD\u6280\u80FD\u5DF2\u66F4\u65B0");
          await onRefresh();
        })
      }
    ), /* @__PURE__ */ import_react4.default.createElement(
      "button",
      {
        type: "button",
        className: `fim-btn fim-btn-sm ${expanded || overrideCount > 0 ? "fim-btn-soft" : "fim-btn-ghost"}`,
        title: workerSummary || void 0,
        onClick: () => toggleChatWorker(c)
      },
      /* @__PURE__ */ import_react4.default.createElement(Icon, { name: "sliders", size: 12 }),
      /* @__PURE__ */ import_react4.default.createElement("span", null, "\u8BBE\u7F6E")
    ), ownerTakingOver && /* @__PURE__ */ import_react4.default.createElement(
      "button",
      {
        type: "button",
        className: "fim-btn fim-btn-sm fim-btn-soft",
        disabled: busy === `resume:${c.chatId}`,
        onClick: () => run(`resume:${c.chatId}`, async () => {
          await callRpc(connection, "avatar.manage", { action: "resume_chat", chatId: c.chatId });
          onNotify("ok", "\u5DF2\u63D0\u524D\u7ED3\u675F\u672C\u4EBA\u63A5\u7BA1\u9759\u9ED8\uFF0C\u6062\u590D\u5206\u8EAB\u503C\u5B88");
          await onRefresh();
        })
      },
      "\u6062\u590D\u503C\u5B88"
    ), c.pendingCount > 0 && /* @__PURE__ */ import_react4.default.createElement(
      "button",
      {
        type: "button",
        className: "fim-btn fim-btn-sm fim-btn-primary",
        disabled: busy === `flush:${c.chatId}`,
        onClick: () => run(`flush:${c.chatId}`, async () => {
          await callRpc(connection, "avatar.manage", { action: "flush", chatId: c.chatId });
          onNotify("ok", "\u5DF2\u7ACB\u5373\u6D3E\u53D1");
          await onRefresh();
        })
      },
      /* @__PURE__ */ import_react4.default.createElement(Icon, { name: "send", size: 12 }),
      /* @__PURE__ */ import_react4.default.createElement("span", null, "\u5904\u7406")
    ), c.sessionId && typeof openSession === "function" && /* @__PURE__ */ import_react4.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm", onClick: () => openSession(c.sessionId) }, /* @__PURE__ */ import_react4.default.createElement(Icon, { name: "external", size: 12 }), /* @__PURE__ */ import_react4.default.createElement("span", null, "\u6253\u5F00")), isGroup && /* @__PURE__ */ import_react4.default.createElement(
      "button",
      {
        type: "button",
        className: "fim-btn fim-btn-sm fim-btn-danger",
        onClick: () => run(`rm:${c.chatId}`, async () => {
          await callRpc(connection, "avatar.manage", { action: "remove_group", chatId: c.chatId });
          onNotify("ok", "\u5DF2\u79FB\u9664\u76D1\u542C");
          await onRefresh();
        })
      },
      "\u79FB\u9664"
    ))), c.lastError && /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-chat-error" }, c.lastError), isGroup && /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-chat-controls" }, /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-row", style: { gap: 10, flex: 1 } }, /* @__PURE__ */ import_react4.default.createElement(
      Select,
      {
        size: "sm",
        style: { width: 112 },
        value: c.mode,
        options: GROUP_MODE_OPTIONS,
        searchable: false,
        ariaLabel: "\u89E6\u53D1\u6A21\u5F0F",
        onChange: (val) => run(`mode:${c.chatId}`, async () => {
          await callRpc(connection, "avatar.manage", {
            action: "update_group",
            chatId: c.chatId,
            mode: val
          });
          await onRefresh();
        })
      }
    ), c.mode === "keyword" && /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-row", style: { gap: 5, flex: 1, minWidth: 180, maxWidth: 320, flexWrap: "nowrap" } }, /* @__PURE__ */ import_react4.default.createElement(
      "input",
      {
        className: "fim-input fim-input-sm",
        placeholder: "\u89E6\u53D1\u5173\u952E\u8BCD\uFF0C\u9017\u53F7\u5206\u9694",
        value: kwVal,
        onChange: (e) => setKwDrafts((p) => ({ ...p, [c.chatId]: e.target.value }))
      }
    ), kwDirty && /* @__PURE__ */ import_react4.default.createElement(
      "button",
      {
        type: "button",
        className: "fim-btn fim-btn-sm fim-btn-primary",
        onClick: () => run(`kw:${c.chatId}`, async () => {
          const keywords = kwVal.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
          await callRpc(connection, "avatar.manage", {
            action: "update_group",
            chatId: c.chatId,
            keywords
          });
          onNotify("ok", "\u5173\u952E\u8BCD\u5DF2\u66F4\u65B0");
          await onRefresh();
        })
      },
      "\u5B58"
    )), /* @__PURE__ */ import_react4.default.createElement(
      Switch,
      {
        size: "sm",
        checked: c.replyToBots === true,
        label: /* @__PURE__ */ import_react4.default.createElement("span", { style: { fontSize: 12 } }, "\u542B\u673A\u5668\u4EBA"),
        onChange: (checked) => run(`bot:${c.chatId}`, async () => {
          await callRpc(connection, "avatar.manage", {
            action: "update_group",
            chatId: c.chatId,
            replyToBots: checked
          });
          await onRefresh();
        })
      }
    ))), expanded && /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-chat-worker-box" }, /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-between" }, /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-section-label" }, /* @__PURE__ */ import_react4.default.createElement(Icon, { name: "sliders", size: 12 }), /* @__PURE__ */ import_react4.default.createElement("span", null, "\u5355\u4F1A\u8BDD Worker \u8986\u76D6"), /* @__PURE__ */ import_react4.default.createElement(Tip, { align: "left", text: "\u7559\u7A7A\u9879\u81EA\u52A8\u7EE7\u627F\u4E0A\u65B9\u300C\u9ED8\u8BA4 Worker\u300D\u6216\u5168\u5C40\u7B56\u7565\uFF1B\u6A21\u578B/\u601D\u8003\u5F3A\u5EA6/\u6743\u9650\u6863\u4F4D\u4F1A\u7ACB\u5373\u540C\u6B65\u5230\u5F53\u524D\u5206\u8EAB\u4F1A\u8BDD" })), overrideCount > 0 && /* @__PURE__ */ import_react4.default.createElement(
      "button",
      {
        type: "button",
        className: "fim-btn fim-btn-sm fim-btn-ghost",
        disabled: busy === `cworker:${c.chatId}`,
        onClick: () => run(`cworker:${c.chatId}`, async () => {
          await callRpc(connection, "avatar.manage", { action: "chat_worker", chatId: c.chatId, worker: null });
          setOpenWorkerId(null);
          onNotify("ok", "\u5DF2\u6062\u590D\u8DDF\u968F\u9ED8\u8BA4 Worker");
          await onRefresh();
        })
      },
      "\u6062\u590D\u9ED8\u8BA4"
    )), /* @__PURE__ */ import_react4.default.createElement(
      WorkerConfigFields,
      {
        size: "sm",
        columns: 3,
        draft,
        onChange: (k, v) => updateChatWorkerDraft(c.chatId, k, v),
        catalogs,
        fallbackModel: defaultWorkerFallbackModel,
        defaultLabel: "\u8DDF\u968F\u9ED8\u8BA4 Worker"
      }
    ), /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-row", style: { justifyContent: "flex-end" } }, /* @__PURE__ */ import_react4.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm fim-btn-ghost", onClick: () => setOpenWorkerId(null) }, "\u53D6\u6D88"), /* @__PURE__ */ import_react4.default.createElement(
      "button",
      {
        type: "button",
        className: "fim-btn fim-btn-sm fim-btn-primary",
        disabled: busy === `cworker:${c.chatId}`,
        onClick: () => run(`cworker:${c.chatId}`, async () => {
          const payload = draftToWorkerPayload(draft);
          await callRpc(connection, "avatar.manage", {
            action: "chat_worker",
            chatId: c.chatId,
            worker: payload
          });
          setOpenWorkerId(null);
          onNotify("ok", "\u5355\u4F1A\u8BDD Worker \u914D\u7F6E\u5DF2\u751F\u6548");
          await onRefresh();
        })
      },
      /* @__PURE__ */ import_react4.default.createElement(Icon, { name: "save", size: 12.5 }),
      /* @__PURE__ */ import_react4.default.createElement("span", null, busy === `cworker:${c.chatId}` ? "\u4FDD\u5B58\u4E2D\u2026" : "\u4FDD\u5B58\u914D\u7F6E")
    ))));
  };
  return /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-stack", style: { gap: 16 } }, /* @__PURE__ */ import_react4.default.createElement("section", { className: "fim-card" }, /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-card-head" }, /* @__PURE__ */ import_react4.default.createElement("h2", { className: "fim-card-title" }, /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-icon-badge", "data-tone": "ok" }, /* @__PURE__ */ import_react4.default.createElement(Icon, { name: "radio", size: 14.5 })), /* @__PURE__ */ import_react4.default.createElement("span", null, "\u5206\u8EAB\u8F6E\u8BE2"), /* @__PURE__ */ import_react4.default.createElement(Tip, { align: "left", text: "\u4EE5\u4E2A\u4EBA\u8EAB\u4EFD\u8F6E\u8BE2\u65B0\u6D88\u606F\u5E76\u9632\u6296\u5408\u6279\u6D3E\u7ED9\u4E13\u5C5E DSH \u4F1A\u8BDD\uFF1B\u7531 Agent \u6309\u9700\u8C03\u7528 feishu_im \u663E\u5F0F\u56DE\u590D\uFF0C\u6309 feishu-im-reply \u6280\u80FD\u9009\u62E9\u5904\u7406\u65B9\u5F0F\u548C\u5361\u7247\u7248\u5F0F" })), /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react4.default.createElement(
    StatusChip,
    {
      tone: !authorized ? "idle" : avatar?.enabled ? "ok" : "idle",
      pulse: Boolean(authorized && avatar?.enabled),
      align: "right",
      tip: avatar?.lastCycleAt ? `\u4E0A\u6B21\u8F6E\u8BE2 ${shortClock(avatar.lastCycleAt)}` : "\u5C1A\u672A\u6267\u884C\u8F6E\u8BE2"
    },
    !authorized ? "\u9700\u5148\u6388\u6743\u4E2A\u4EBA\u8EAB\u4EFD" : avatar?.enabled ? "\u503C\u5B88\u4E2D" : "\u5DF2\u6682\u505C"
  ), /* @__PURE__ */ import_react4.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-sm fim-btn-soft",
      disabled: !authorized || !avatar?.enabled || busy === "poll",
      onClick: () => run("poll", async () => {
        const res = await callRpc(connection, "avatar.manage", { action: "poll" });
        const n = res?.result?.queuedMessages ?? 0;
        onNotify("ok", `\u5DF2\u8F6E\u8BE2 ${res?.result?.polledChats ?? 0} \u4E2A\u4F1A\u8BDD${n ? `\uFF0C\u65B0\u5165\u961F ${n} \u6761` : ""}`);
        await onRefresh();
      })
    },
    /* @__PURE__ */ import_react4.default.createElement(Icon, { name: "refresh", size: 12.5, className: busy === "poll" ? "fim-spin" : "" }),
    /* @__PURE__ */ import_react4.default.createElement("span", null, busy === "poll" ? "\u8F6E\u8BE2\u4E2D\u2026" : "\u7ACB\u5373\u8F6E\u8BE2")
  ), totalPending > 0 && /* @__PURE__ */ import_react4.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-sm fim-btn-primary",
      disabled: busy === "flush-all",
      onClick: () => run("flush-all", async () => {
        await callRpc(connection, "avatar.manage", { action: "flush" });
        onNotify("ok", "\u5DF2\u6D3E\u53D1\u5168\u90E8\u5F85\u5904\u7406\u6279\u6B21");
        await onRefresh();
      })
    },
    /* @__PURE__ */ import_react4.default.createElement(Icon, { name: "send", size: 12.5 }),
    /* @__PURE__ */ import_react4.default.createElement("span", null, "\u6D3E\u53D1\u5168\u90E8 (", totalPending, ")")
  ), /* @__PURE__ */ import_react4.default.createElement(
    "button",
    {
      type: "button",
      className: `fim-btn fim-btn-sm ${showAdvanced ? "fim-btn-soft" : "fim-btn-ghost"}`,
      onClick: () => setShowAdvanced((v) => !v)
    },
    /* @__PURE__ */ import_react4.default.createElement(Icon, { name: "sliders", size: 12.5 }),
    /* @__PURE__ */ import_react4.default.createElement("span", null, showAdvanced ? "\u6536\u8D77\u53C2\u6570" : "\u8282\u62CD\u4E0E\u9ED8\u8BA4 Worker")
  ))), avatar?.lastCycleError && /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-toast", "data-tone": "err" }, /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-toast-body" }, /* @__PURE__ */ import_react4.default.createElement(Icon, { name: "alert", size: 14 }), /* @__PURE__ */ import_react4.default.createElement("span", null, avatar.lastCycleError))), /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-grid-3" }, /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-switch-card", "data-active": avatar?.enabled === true ? "true" : void 0 }, /* @__PURE__ */ import_react4.default.createElement("span", { style: { fontWeight: 560 } }, "\u603B\u5F00\u5173"), /* @__PURE__ */ import_react4.default.createElement(
    Switch,
    {
      checked: avatar?.enabled === true,
      disabled: !authorized || busy === "cfg",
      onChange: (checked) => toggleConfig({ enabled: checked }, checked ? "\u5DF2\u5F00\u542F\u5206\u8EAB\u8F6E\u8BE2" : "\u5DF2\u6682\u505C\u5206\u8EAB\u8F6E\u8BE2")
    }
  )), /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-switch-card", "data-active": avatar?.directEnabled === true ? "true" : void 0 }, /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-row", style: { gap: 5, fontWeight: 560 } }, /* @__PURE__ */ import_react4.default.createElement("span", null, "\u76D1\u542C\u6D3B\u8DC3\u79C1\u804A"), /* @__PURE__ */ import_react4.default.createElement(Tip, { text: "\u6309\u6700\u8FD1\u6D3B\u8DC3\u65F6\u95F4\u81EA\u52A8\u53D1\u73B0\u79C1\u804A\uFF0C\u4ECE\u5F00\u542F\u65F6\u523B\u8D77\u7B97\uFF1B\u672C\u4EBA\u56DE\u590D\u540E\u76F4\u63A5\u62E6\u4F4F\u51B2\u7A81\u53D1\u9001\uFF0C\u7A97\u53E3\u5185\uFF08\u9ED8\u8BA4 2 \u5206\u949F\uFF09\u65B0\u6D88\u606F\u6682\u5B58\u7B49\u5F85\uFF0C\u82E5\u4F60\u6301\u7EED\u56DE\u590D\u5219\u6E05\u7A7A\u987A\u5EF6\uFF0C\u8D85\u65F6\u672A\u56DE\u81EA\u52A8\u8865\u63A5" })), /* @__PURE__ */ import_react4.default.createElement(
    Switch,
    {
      checked: avatar?.directEnabled === true,
      disabled: !authorized || busy === "cfg",
      onChange: (checked) => toggleConfig({ directEnabled: checked }, checked ? "\u5DF2\u5F00\u542F\u6D3B\u8DC3\u79C1\u804A\u76D1\u542C\uFF08\u4ECE\u5F53\u524D\u65F6\u523B\u8D77\uFF09" : "\u5DF2\u5173\u95ED\u79C1\u804A\u76D1\u542C")
    }
  )), /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-switch-card" }, /* @__PURE__ */ import_react4.default.createElement("span", { style: { fontWeight: 560 } }, "\u8DF3\u8FC7\u514D\u6253\u6270"), /* @__PURE__ */ import_react4.default.createElement(
    Switch,
    {
      checked: avatar?.excludeMuted !== false,
      disabled: !authorized || busy === "cfg",
      onChange: (checked) => toggleConfig({ excludeMuted: checked })
    }
  ))), showAdvanced && /* @__PURE__ */ import_react4.default.createElement("form", { className: "fim-drawer", onSubmit: saveAdvanced }, /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-grid-3" }, /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-label" }, "\u8F6E\u8BE2\u95F4\u9694\uFF08\u79D2\uFF09", /* @__PURE__ */ import_react4.default.createElement(Tip, { text: "\u8303\u56F4 5\u2013120 \u79D2\uFF0C\u9ED8\u8BA4 30 \u79D2" })), /* @__PURE__ */ import_react4.default.createElement("input", { className: "fim-input", type: "number", min: "5", max: "120", value: form.pollSec, onChange: (e) => set("pollSec", e.target.value) })), /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-label" }, "\u8FDE\u53D1\u9632\u6296\uFF08\u79D2\uFF09", /* @__PURE__ */ import_react4.default.createElement(Tip, { text: "\u5BF9\u65B9\u8FDE\u53D1\u591A\u6761\u6D88\u606F\u65F6\u5408\u5E76\u4E3A\u4E00\u6279\u6D3E\u53D1\uFF0C\u9ED8\u8BA4 5 \u79D2" })), /* @__PURE__ */ import_react4.default.createElement("input", { className: "fim-input", type: "number", min: "0", max: "60", value: form.debounceSec, onChange: (e) => set("debounceSec", e.target.value) })), /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-label" }, "\u6700\u957F\u5408\u6279\u7B49\u5F85\uFF08\u79D2\uFF09"), /* @__PURE__ */ import_react4.default.createElement("input", { className: "fim-input", type: "number", min: "10", max: "300", value: form.maxWaitSec, onChange: (e) => set("maxWaitSec", e.target.value) })), /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-label" }, "\u672C\u4EBA\u63A5\u7BA1\u9759\u9ED8\uFF08\u79D2\uFF09", /* @__PURE__ */ import_react4.default.createElement(Tip, { text: "\u672C\u4EBA\u624B\u52A8\u53D1\u6D88\u606F\u540E\u62E6\u4F4F\u51B2\u7A81\u53D1\u9001\uFF0C\u5E76\u5728\u8BE5\u65F6\u957F\u5185\u6682\u5B58\u65B0\u6D88\u606F\uFF08\u9ED8\u8BA4 120 \u79D2 / 2 \u5206\u949F\uFF09\uFF1A\u7EE7\u7EED\u53D1\u8A00\u4F1A\u6E05\u7A7A\u6682\u5B58\u5E76\u987A\u5EF6\u7A97\u53E3\uFF0C\u8D85\u8FC7\u8BE5\u65F6\u957F\u672A\u56DE\u5219\u7531\u5206\u8EAB\u81EA\u52A8\u8865\u63A5" })), /* @__PURE__ */ import_react4.default.createElement("input", { className: "fim-input", type: "number", min: "0", max: "3600", value: form.ownerCooldownSec, onChange: (e) => set("ownerCooldownSec", e.target.value) }))), /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-divider" }), /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-section-label" }, /* @__PURE__ */ import_react4.default.createElement(Icon, { name: "sliders", size: 12 }), /* @__PURE__ */ import_react4.default.createElement("span", null, "\u9ED8\u8BA4 Worker \u914D\u7F6E"), /* @__PURE__ */ import_react4.default.createElement(Tip, { align: "left", text: "\u5BF9\u9F50\u673A\u5668\u4EBA\u7B56\u7565\u7684\u5168\u90E8 5 \u9879\u9ED8\u8BA4\u914D\u7F6E\uFF1B\u7559\u7A7A\u5219\u7EE7\u627F\u673A\u5668\u4EBA\u7B56\u7565\u6216 DSH \u9ED8\u8BA4" })), /* @__PURE__ */ import_react4.default.createElement(
    WorkerConfigFields,
    {
      columns: 3,
      draft: form,
      onChange: set,
      catalogs,
      fallbackModel: app?.model,
      defaultLabel: "\u8DDF\u968F\u673A\u5668\u4EBA\u9ED8\u8BA4"
    }
  ), dirty && /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-savebar" }, /* @__PURE__ */ import_react4.default.createElement("span", { style: { fontWeight: 580, color: "var(--fim-brand)" } }, "\u53C2\u6570\u672A\u4FDD\u5B58"), /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react4.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm fim-btn-ghost", onClick: () => {
    setForm(toWorkerForm(avatar));
    setDirty(false);
  } }, "\u653E\u5F03"), /* @__PURE__ */ import_react4.default.createElement("button", { type: "submit", className: "fim-btn fim-btn-sm fim-btn-primary", disabled: busy === "save-adv" }, /* @__PURE__ */ import_react4.default.createElement(Icon, { name: "save", size: 13 }), /* @__PURE__ */ import_react4.default.createElement("span", null, "\u4FDD\u5B58\u53C2\u6570")))))), /* @__PURE__ */ import_react4.default.createElement("section", { className: "fim-card" }, /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-card-head" }, /* @__PURE__ */ import_react4.default.createElement("h2", { className: "fim-card-title" }, /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-icon-badge", "data-tone": "ok" }, /* @__PURE__ */ import_react4.default.createElement(Icon, { name: "user", size: 14.5 })), /* @__PURE__ */ import_react4.default.createElement("span", null, "\u6D3B\u8DC3\u79C1\u804A"), /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-chip fim-chip-sm" }, p2pChats.length), /* @__PURE__ */ import_react4.default.createElement(Tip, { align: "left", text: "\u6309\u6D3B\u8DC3\u5EA6\u4E0E\u6700\u8FD1\u5904\u7406\u65F6\u95F4\u5012\u5E8F\u6392\u5217\uFF1B\u5F00\u542F\u300C\u76D1\u542C\u6D3B\u8DC3\u79C1\u804A\u300D\u540E\u81EA\u52A8\u8DDF\u8E2A\uFF0C\u6BCF\u4E2A\u8054\u7CFB\u4EBA\u53EF\u5355\u72EC\u8986\u76D6 Worker \u4E0E\u6280\u80FD" })), /* @__PURE__ */ import_react4.default.createElement(StatusChip, { tone: avatar?.directEnabled ? "ok" : "idle" }, avatar?.directEnabled ? "\u81EA\u52A8\u8DDF\u8E2A\u4E2D" : "\u672A\u5F00\u542F")), p2pChats.length === 0 ? /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-empty" }, /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-empty-icon" }, /* @__PURE__ */ import_react4.default.createElement(Icon, { name: "user", size: 16 })), /* @__PURE__ */ import_react4.default.createElement("span", null, avatar?.directEnabled ? "\u6682\u65E0\u6D3B\u8DC3\u79C1\u804A\u8BB0\u5F55\uFF0C\u65B0\u6D88\u606F\u5230\u6765\u540E\u5C06\u6309\u6D3B\u8DC3\u5EA6\u6392\u5728\u6700\u524D" : "\u5F00\u542F\u4E0A\u65B9\u300C\u76D1\u542C\u6D3B\u8DC3\u79C1\u804A\u300D\u540E\u81EA\u52A8\u53D1\u73B0\u5E76\u8DDF\u8E2A\u79C1\u804A\u8054\u7CFB\u4EBA")) : /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-chat-grid" }, p2pChats.map(renderChatCard))), /* @__PURE__ */ import_react4.default.createElement("section", { className: "fim-card" }, /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-card-head" }, /* @__PURE__ */ import_react4.default.createElement("h2", { className: "fim-card-title" }, /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-icon-badge" }, /* @__PURE__ */ import_react4.default.createElement(Icon, { name: "chat", size: 14.5 })), /* @__PURE__ */ import_react4.default.createElement("span", null, "\u5173\u6CE8\u7FA4\u804A"), /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-chip fim-chip-sm" }, groupChats.length), /* @__PURE__ */ import_react4.default.createElement(Tip, { align: "left", text: "\u624B\u52A8\u6DFB\u52A0\u5173\u6CE8\u7FA4\uFF08\u6700\u591A 20 \u4E2A\uFF09\uFF0C\u6309\u6D3B\u8DC3\u5EA6\u4E0E\u6700\u8FD1\u5904\u7406\u65F6\u95F4\u5012\u5E8F\u6392\u5217\uFF1B\u652F\u6301\u9010\u7FA4\u914D\u7F6E\u89E6\u53D1\u6A21\u5F0F\u3001\u4E13\u5C5E\u6280\u80FD\u4E0E Worker" })), /* @__PURE__ */ import_react4.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-sm fim-btn-primary",
      disabled: !authorized,
      onClick: () => {
        const next = !showAddGroup;
        setShowAddGroup(next);
        if (next && candidates.length === 0) searchGroups();
      }
    },
    /* @__PURE__ */ import_react4.default.createElement(Icon, { name: showAddGroup ? "x" : "plus", size: 13 }),
    /* @__PURE__ */ import_react4.default.createElement("span", null, showAddGroup ? "\u6536\u8D77" : "\u6DFB\u52A0\u5173\u6CE8\u7FA4")
  )), showAddGroup && /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-drawer" }, /* @__PURE__ */ import_react4.default.createElement("form", { className: "fim-row", onSubmit: searchGroups }, /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-input-wrap", style: { flex: 1 } }, /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-input-icon" }, /* @__PURE__ */ import_react4.default.createElement(Icon, { name: "search", size: 13.5 })), /* @__PURE__ */ import_react4.default.createElement(
    "input",
    {
      className: "fim-input",
      placeholder: "\u641C\u7D22\u7FA4\u540D\uFF08\u7559\u7A7A\u5217\u6700\u8FD1\u6D3B\u8DC3\u7FA4\uFF09",
      value: groupQuery,
      onChange: (e) => setGroupQuery(e.target.value)
    }
  )), /* @__PURE__ */ import_react4.default.createElement("button", { type: "submit", className: "fim-btn", disabled: busy === "discover" }, busy === "discover" ? "\u641C\u7D22\u4E2D\u2026" : "\u641C\u7D22")), candidates.length > 0 && /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-stack", style: { gap: 6, maxHeight: 230, overflow: "auto" } }, candidates.map((g) => {
    const added = existingGroupIds.has(g.chatId);
    return /* @__PURE__ */ import_react4.default.createElement("div", { key: g.chatId, className: "fim-between", style: { padding: "8px 10px", borderRadius: 8, background: "var(--fim-surface)", border: "1px solid var(--fim-border)" } }, /* @__PURE__ */ import_react4.default.createElement("div", { style: { minWidth: 0 } }, /* @__PURE__ */ import_react4.default.createElement("strong", null, g.title || g.chatId), /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-muted", style: { marginLeft: 8 } }, /* @__PURE__ */ import_react4.default.createElement("code", null, g.chatId))), /* @__PURE__ */ import_react4.default.createElement(
      "button",
      {
        type: "button",
        className: `fim-btn fim-btn-sm ${added ? "" : "fim-btn-primary"}`,
        disabled: added || busy === `add:${g.chatId}`,
        onClick: () => run(`add:${g.chatId}`, async () => {
          await callRpc(connection, "avatar.manage", {
            action: "add_group",
            chatId: g.chatId,
            title: g.title,
            mode: "mention"
          });
          onNotify("ok", `\u5DF2\u52A0\u5165\u76D1\u542C\uFF1A${g.title || g.chatId}`);
          await onRefresh();
        })
      },
      added ? "\u5DF2\u6DFB\u52A0" : "\u6DFB\u52A0"
    ));
  }))), groupChats.length === 0 ? /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-empty" }, /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-empty-icon" }, /* @__PURE__ */ import_react4.default.createElement(Icon, { name: "chat", size: 16 })), /* @__PURE__ */ import_react4.default.createElement("span", null, "\u6682\u65E0\u5173\u6CE8\u7FA4\u804A\uFF0C\u70B9\u51FB\u53F3\u4E0A\u89D2\u300C\u6DFB\u52A0\u5173\u6CE8\u7FA4\u300D\u641C\u7D22\u52A0\u5165")) : /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-chat-grid" }, groupChats.map(renderChatCard))));
}

// client/SkillsView.jsx
var import_react5 = __toESM(require("react"), 1);
var NEW_TEMPLATE = (name = "feishu-custom-skill") => `---
name: ${name}
description: \u4E00\u53E5\u8BDD\u8BF4\u660E\u8BE5\u6280\u80FD\u89E3\u51B3\u4EC0\u4E48\u4EFB\u52A1
---

## \u89C4\u5219
- \u5728\u8FD9\u91CC\u7F16\u5199\u6267\u884C\u6B65\u9AA4\u6216\u56DE\u590D\u6A21\u677F\u3002
`;
function SkillsView({ connection, snapshot, onRefresh, onNotify }) {
  const skillData = snapshot?.skills ?? { bundled: [], custom: [], customDir: "~/.dsh/feishu-skills" };
  const app = snapshot?.app ?? null;
  const boundSkills = app?.boundSkills ?? { default: [], chats: {} };
  const [selected, setSelected] = import_react5.default.useState(null);
  const [skillName, setSkillName] = import_react5.default.useState("");
  const [files, setFiles] = import_react5.default.useState({});
  const [savedFiles, setSavedFiles] = import_react5.default.useState({});
  const [activeFile, setActiveFile] = import_react5.default.useState("SKILL.md");
  const [newFilePath, setNewFilePath] = import_react5.default.useState("");
  const [fileToDelete, setFileToDelete] = import_react5.default.useState(null);
  const editableFile = files[activeFile] !== null;
  const content = files[activeFile] ?? "";
  const [loadedSource, setLoadedSource] = import_react5.default.useState("");
  const [confirmDelete, setConfirmDelete] = import_react5.default.useState(false);
  const [defaultSkills, setDefaultSkills] = import_react5.default.useState(boundSkills.default ?? []);
  const [avatarDefaultSkills, setAvatarDefaultSkills] = import_react5.default.useState(boundSkills.avatarDefault ?? boundSkills.default ?? []);
  const [bindDirty, setBindDirty] = import_react5.default.useState(false);
  const [busy, setBusy] = import_react5.default.useState("");
  import_react5.default.useEffect(() => {
    if (bindDirty) return;
    setDefaultSkills(boundSkills.default ?? []);
    setAvatarDefaultSkills(boundSkills.avatarDefault ?? boundSkills.default ?? []);
  }, [app?.boundSkills, bindDirty]);
  const dirtyFiles = import_react5.default.useMemo(
    () => Object.keys(files).filter((f) => files[f] !== null && files[f] !== savedFiles[f]),
    [files, savedFiles]
  );
  const defaultSelectableSkills = import_react5.default.useMemo(
    () => buildAllSkillNames(skillData),
    [skillData]
  );
  const run = async (key, fn) => {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      onNotify("err", err?.message || String(err));
    } finally {
      setBusy("");
    }
  };
  const loadSkill = async (name, prefer, file = "SKILL.md") => {
    const { skill } = await callRpc(connection, "skill.manage", { action: "read", name, prefer });
    const nextFiles = Object.fromEntries([
      ["SKILL.md", skill.content],
      ...(skill.files ?? []).map(({ file: file2, content: content2 }) => [file2, content2])
    ]);
    setNewFilePath("");
    setFileToDelete(null);
    setSelected({ name, source: skill.source, isNew: false });
    setSkillName(skill.name);
    setFiles(nextFiles);
    setSavedFiles(nextFiles);
    setActiveFile(Object.hasOwn(nextFiles, file) ? file : "SKILL.md");
    setLoadedSource(skill.source);
    setConfirmDelete(false);
  };
  const openSkill = (name, prefer) => run("read", () => loadSkill(name, prefer));
  const startNew = () => {
    const initial = { "SKILL.md": NEW_TEMPLATE("feishu-custom-workflow") };
    setSelected({ name: "", source: "custom", isNew: true });
    setSkillName("feishu-custom-workflow");
    setNewFilePath("");
    setFileToDelete(null);
    setFiles(initial);
    setSavedFiles({});
    setActiveFile("SKILL.md");
    setLoadedSource("new");
    setConfirmDelete(false);
  };
  const toggleDefaultSkill = (setSkills, name) => {
    setSkills((prev) => prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]);
    setBindDirty(true);
  };
  const saveDefaultBindings = () => run("bind", async () => {
    await callRpc(connection, "skill.manage", { action: "bind", defaultSkills, avatarDefaultSkills });
    setBindDirty(false);
    onNotify("ok", "\u5168\u5C40\u4F18\u5148\u6280\u80FD\u5DF2\u66F4\u65B0");
    await onRefresh();
  });
  return /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-workbench" }, /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-stack", style: { gap: 14 } }, /* @__PURE__ */ import_react5.default.createElement("section", { className: "fim-card", style: { padding: 14, gap: 10 } }, /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-between" }, /* @__PURE__ */ import_react5.default.createElement("span", { className: "fim-section-label" }, /* @__PURE__ */ import_react5.default.createElement(Icon, { name: "sparkles", size: 12.5 }), /* @__PURE__ */ import_react5.default.createElement("span", null, "\u5185\u7F6E\u6280\u80FD"), /* @__PURE__ */ import_react5.default.createElement("span", { className: "fim-chip fim-chip-sm" }, (skillData.bundled ?? []).length), /* @__PURE__ */ import_react5.default.createElement(Tip, { align: "left", text: "\u968F\u63D2\u4EF6\u6CE8\u518C\u5230 ctx.skills\uFF1B\u540C\u540D\u81EA\u5B9A\u4E49\u6280\u80FD\u4F1A\u81EA\u52A8\u8986\u76D6\u5185\u7F6E\u7248\u672C" }))), /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-stack", style: { gap: 3 } }, (skillData.bundled ?? []).map((s) => /* @__PURE__ */ import_react5.default.createElement(Tip, { key: s.name, text: s.description, align: "left" }, /* @__PURE__ */ import_react5.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-skill-item",
      "aria-current": selected?.name === s.name && loadedSource === "bundled",
      onClick: () => openSkill(s.name, "bundled")
    },
    /* @__PURE__ */ import_react5.default.createElement("span", { className: "fim-skill-name" }, s.name),
    s.overridden && /* @__PURE__ */ import_react5.default.createElement("span", { className: "fim-chip fim-chip-sm", "data-tone": "brand" }, "\u5DF2\u8986\u76D6")
  )))), /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-divider" }), /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-between" }, /* @__PURE__ */ import_react5.default.createElement("span", { className: "fim-section-label" }, /* @__PURE__ */ import_react5.default.createElement(Icon, { name: "code", size: 12.5 }), /* @__PURE__ */ import_react5.default.createElement("span", null, "\u81EA\u5B9A\u4E49"), /* @__PURE__ */ import_react5.default.createElement(Tip, { align: "left", text: `\u4FDD\u5B58\u76EE\u5F55\uFF1A${skillData.customDir}\uFF0C\u4FEE\u6539\u540E\u81EA\u52A8\u70ED\u91CD\u8F7D` })), /* @__PURE__ */ import_react5.default.createElement("button", { type: "button", className: "fim-btn fim-btn-primary fim-btn-sm", onClick: startNew }, /* @__PURE__ */ import_react5.default.createElement(Icon, { name: "plus", size: 12.5 }), /* @__PURE__ */ import_react5.default.createElement("span", null, "\u65B0\u5EFA"))), (skillData.custom ?? []).length === 0 ? /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-muted", style: { padding: "4px 6px" } }, "\u6682\u65E0\u81EA\u5B9A\u4E49\u6280\u80FD") : /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-stack", style: { gap: 3 } }, (skillData.custom ?? []).map((s) => /* @__PURE__ */ import_react5.default.createElement(Tip, { key: s.name, text: s.description, align: "left" }, /* @__PURE__ */ import_react5.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-skill-item",
      "aria-current": selected?.name === s.name && loadedSource === "custom",
      onClick: () => openSkill(s.name, "custom")
    },
    /* @__PURE__ */ import_react5.default.createElement("span", { className: "fim-skill-name" }, s.name)
  ))))), /* @__PURE__ */ import_react5.default.createElement("section", { className: "fim-card", style: { padding: 14, gap: 10 } }, /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-between" }, /* @__PURE__ */ import_react5.default.createElement("span", { className: "fim-section-label" }, /* @__PURE__ */ import_react5.default.createElement(Icon, { name: "sliders", size: 12.5 }), /* @__PURE__ */ import_react5.default.createElement("span", null, "\u5168\u5C40\u9ED8\u8BA4\u6280\u80FD"), /* @__PURE__ */ import_react5.default.createElement(Tip, { align: "left", text: "\u52FE\u9009\u7684\u6280\u80FD\u4F1A\u52A0\u5165\u5BF9\u5E94\u4F1A\u8BDD\u7684\u4F18\u5148\u63D0\u793A" }))), [
    { label: "\u673A\u5668\u4EBA", skills: defaultSkills, setSkills: setDefaultSkills },
    { label: "\u4E2A\u4EBA\u5206\u8EAB", skills: avatarDefaultSkills, setSkills: setAvatarDefaultSkills }
  ].map(({ label, skills, setSkills }) => /* @__PURE__ */ import_react5.default.createElement("div", { key: label, className: "fim-field" }, /* @__PURE__ */ import_react5.default.createElement("span", { className: "fim-label" }, label), /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-row", style: { gap: 6 } }, defaultSelectableSkills.map((name) => {
    const active = skills.includes(name);
    return /* @__PURE__ */ import_react5.default.createElement(
      "button",
      {
        key: name,
        type: "button",
        className: "fim-tag",
        "data-active": active,
        "aria-pressed": active,
        disabled: !app || busy === "bind",
        onClick: () => toggleDefaultSkill(setSkills, name)
      },
      active && /* @__PURE__ */ import_react5.default.createElement(Icon, { name: "check", size: 11.5 }),
      /* @__PURE__ */ import_react5.default.createElement("span", null, name)
    );
  })))), bindDirty && /* @__PURE__ */ import_react5.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-primary fim-btn-sm",
      disabled: !app || busy === "bind",
      onClick: saveDefaultBindings
    },
    /* @__PURE__ */ import_react5.default.createElement(Icon, { name: "save", size: 12.5 }),
    /* @__PURE__ */ import_react5.default.createElement("span", null, busy === "bind" ? "\u4FDD\u5B58\u4E2D\u2026" : "\u4FDD\u5B58\u9ED8\u8BA4\u6280\u80FD")
  ))), /* @__PURE__ */ import_react5.default.createElement("section", { className: "fim-card" }, !selected ? /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-empty", style: { minHeight: 380 } }, /* @__PURE__ */ import_react5.default.createElement("span", { className: "fim-empty-icon" }, /* @__PURE__ */ import_react5.default.createElement(Icon, { name: "sparkles", size: 18 })), /* @__PURE__ */ import_react5.default.createElement("span", null, "\u9009\u62E9\u5DE6\u4FA7\u6280\u80FD\u67E5\u770B\u6E90\u7801\u3001\u6D3E\u751F\u8986\u76D6\uFF0C\u6216\u65B0\u5EFA\u81EA\u5B9A\u4E49\u6280\u80FD"), /* @__PURE__ */ import_react5.default.createElement("button", { type: "button", className: "fim-btn fim-btn-primary fim-btn-sm", onClick: startNew }, /* @__PURE__ */ import_react5.default.createElement(Icon, { name: "plus", size: 12.5 }), /* @__PURE__ */ import_react5.default.createElement("span", null, "\u65B0\u5EFA\u6280\u80FD"))) : /* @__PURE__ */ import_react5.default.createElement(
    "form",
    {
      className: "fim-stack",
      style: { gap: 12 },
      onSubmit: (e) => {
        e.preventDefault();
        const clean = skillName.trim();
        if (!clean) return;
        run("save", async () => {
          if (loadedSource === "bundled") {
            await callRpc(connection, "skill.manage", { action: "save", name: clean, derive: true });
            await loadSkill(clean, "custom", activeFile);
            onNotify("ok", `${clean} \u5DF2\u6D3E\u751F\u4E3A\u81EA\u5B9A\u4E49\u6280\u80FD`);
          } else {
            const targets = selected.isNew ? ["SKILL.md", ...dirtyFiles.filter((f) => f !== "SKILL.md")] : dirtyFiles.length > 0 ? dirtyFiles : editableFile ? [activeFile] : [];
            for (const file of targets) {
              await callRpc(connection, "skill.manage", { action: "save", name: clean, file, content: files[file] });
            }
            if (selected.isNew) {
              await loadSkill(clean, "custom", activeFile);
            } else {
              setSavedFiles((prev) => {
                const next = { ...prev };
                for (const file of targets) next[file] = files[file];
                return next;
              });
            }
            onNotify("ok", targets.length > 1 ? `\u5DF2\u4FDD\u5B58 ${targets.length} \u4E2A\u6587\u4EF6\u5E76\u70ED\u91CD\u8F7D` : `${targets[0] ?? activeFile} \u5DF2\u4FDD\u5B58\u5E76\u70ED\u91CD\u8F7D`);
          }
          await onRefresh();
        });
      }
    },
    /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-between" }, /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-row", style: { flex: 1, minWidth: 0 } }, /* @__PURE__ */ import_react5.default.createElement(
      "input",
      {
        className: "fim-input",
        style: { maxWidth: 260, fontWeight: 600 },
        value: skillName,
        readOnly: !selected.isNew,
        onChange: (e) => setSkillName(e.target.value),
        pattern: "[a-z0-9]+(-[a-z0-9]+)*",
        placeholder: "kebab-case-name",
        required: true
      }
    ), /* @__PURE__ */ import_react5.default.createElement("span", { className: "fim-chip", "data-tone": loadedSource === "custom" ? "brand" : "idle" }, loadedSource === "new" ? "\u65B0\u5EFA" : loadedSource === "bundled" ? "\u5185\u7F6E\u539F\u6587" : "\u81EA\u5B9A\u4E49")), /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-row" }, loadedSource === "custom" && !selected.isNew && (!confirmDelete ? /* @__PURE__ */ import_react5.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm fim-btn-danger", onClick: () => setConfirmDelete(true) }, /* @__PURE__ */ import_react5.default.createElement(Icon, { name: "trash", size: 12.5 }), /* @__PURE__ */ import_react5.default.createElement("span", null, "\u5220\u9664\u6280\u80FD")) : /* @__PURE__ */ import_react5.default.createElement(import_react5.default.Fragment, null, /* @__PURE__ */ import_react5.default.createElement(
      "button",
      {
        type: "button",
        className: "fim-btn fim-btn-sm fim-btn-danger",
        disabled: busy === "delete",
        onClick: () => run("delete", async () => {
          await callRpc(connection, "skill.manage", { action: "delete", name: selected.name });
          setConfirmDelete(false);
          setSelected(null);
          setSkillName("");
          setFiles({});
          setSavedFiles({});
          onNotify("ok", `\u5DF2\u5220\u9664 ${selected.name}`);
          await onRefresh();
        })
      },
      "\u786E\u8BA4\u5220\u9664"
    ), /* @__PURE__ */ import_react5.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm fim-btn-ghost", onClick: () => setConfirmDelete(false) }, "\u53D6\u6D88"))), /* @__PURE__ */ import_react5.default.createElement("button", { type: "submit", className: "fim-btn fim-btn-sm fim-btn-primary", disabled: Boolean(busy) || !editableFile && loadedSource !== "bundled" }, /* @__PURE__ */ import_react5.default.createElement(Icon, { name: "save", size: 12.5 }), /* @__PURE__ */ import_react5.default.createElement("span", null, busy === "save" ? "\u4FDD\u5B58\u4E2D\u2026" : loadedSource === "bundled" ? "\u6D3E\u751F\u8986\u76D6" : "\u4FDD\u5B58")))),
    /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react5.default.createElement("span", { className: "fim-label" }, "\u6280\u80FD\u6587\u4EF6"), /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-row" }, Object.keys(files).map((file) => {
      const isDirty = loadedSource !== "bundled" && files[file] !== null && files[file] !== savedFiles[file];
      return /* @__PURE__ */ import_react5.default.createElement(
        "button",
        {
          key: file,
          type: "button",
          className: `fim-btn fim-btn-sm ${file === activeFile ? "fim-btn-soft" : "fim-btn-ghost"}`,
          "aria-pressed": file === activeFile,
          disabled: Boolean(busy),
          onClick: () => {
            setFileToDelete(null);
            setActiveFile(file);
          }
        },
        /* @__PURE__ */ import_react5.default.createElement("span", null, file, isDirty ? " \u2022" : "")
      );
    }))),
    loadedSource !== "bundled" && /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react5.default.createElement(
      "input",
      {
        className: "fim-input",
        style: { flex: "1 1 210px" },
        "aria-label": "\u65B0\u6587\u4EF6\u76F8\u5BF9\u8DEF\u5F84",
        placeholder: "\u4F8B\u5982 references/faq.md \u6216 examples/demo.txt",
        value: newFilePath,
        onChange: (e) => setNewFilePath(e.target.value),
        onKeyDown: (e) => {
          if (e.key === "Enter") e.preventDefault();
        },
        disabled: Boolean(busy)
      }
    ), /* @__PURE__ */ import_react5.default.createElement(
      "button",
      {
        type: "button",
        className: "fim-btn fim-btn-sm",
        disabled: !newFilePath.trim() || Boolean(busy),
        onClick: () => run("create-file", async () => {
          const file = newFilePath.trim();
          const name = skillName.trim();
          if (selected.isNew) {
            await callRpc(connection, "skill.manage", {
              action: "save",
              name,
              content: files["SKILL.md"]
            });
            await loadSkill(name, "custom");
            await onRefresh();
          }
          await callRpc(connection, "skill.manage", {
            action: "save",
            name,
            file,
            content: "",
            create: true
          });
          setFiles((prev) => ({ ...prev, [file]: "" }));
          setSavedFiles((prev) => ({ ...prev, [file]: "" }));
          setActiveFile(file);
          setFileToDelete(null);
          setNewFilePath("");
          onNotify("ok", `${file} \u5DF2\u521B\u5EFA`);
        })
      },
      /* @__PURE__ */ import_react5.default.createElement(Icon, { name: "plus", size: 12.5 }),
      /* @__PURE__ */ import_react5.default.createElement("span", null, "\u65B0\u5EFA\u6587\u4EF6")
    )),
    loadedSource === "custom" && activeFile !== "SKILL.md" && /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-row" }, fileToDelete === activeFile ? /* @__PURE__ */ import_react5.default.createElement(import_react5.default.Fragment, null, /* @__PURE__ */ import_react5.default.createElement(
      "button",
      {
        type: "button",
        className: "fim-btn fim-btn-sm fim-btn-danger",
        disabled: Boolean(busy),
        onClick: () => run("delete-file", async () => {
          await callRpc(connection, "skill.manage", {
            action: "delete_file",
            name: skillName,
            file: activeFile
          });
          setFiles((prev) => Object.fromEntries(Object.entries(prev).filter(([file]) => file !== activeFile)));
          setSavedFiles((prev) => Object.fromEntries(Object.entries(prev).filter(([file]) => file !== activeFile)));
          setActiveFile("SKILL.md");
          setFileToDelete(null);
          onNotify("ok", `${activeFile} \u5DF2\u5220\u9664`);
        })
      },
      "\u786E\u8BA4\u5220\u9664 ",
      activeFile
    ), /* @__PURE__ */ import_react5.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm fim-btn-ghost", onClick: () => setFileToDelete(null) }, "\u53D6\u6D88")) : /* @__PURE__ */ import_react5.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm fim-btn-danger", disabled: Boolean(busy), onClick: () => setFileToDelete(activeFile) }, /* @__PURE__ */ import_react5.default.createElement(Icon, { name: "trash", size: 12.5 }), /* @__PURE__ */ import_react5.default.createElement("span", null, "\u5220\u9664\u5F53\u524D\u6587\u4EF6"))),
    editableFile ? /* @__PURE__ */ import_react5.default.createElement(
      "textarea",
      {
        className: "fim-editor",
        value: content,
        onChange: (e) => setFiles((prev) => ({ ...prev, [activeFile]: e.target.value })),
        readOnly: loadedSource === "bundled" || busy === "save",
        spellCheck: false,
        required: activeFile === "SKILL.md"
      }
    ) : /* @__PURE__ */ import_react5.default.createElement("span", { className: "fim-muted" }, "\u6B64\u6587\u4EF6\u4E3A\u4E8C\u8FDB\u5236\u3001\u975E UTF-8 \u6587\u672C\u6216\u8D85\u8FC7 1 MB\uFF0C\u53EF\u5728\u672C\u5730\u7F16\u8F91\u3002")
  )));
}

// client/App.jsx
function FeishuIcon({ size = 20 }) {
  return /* @__PURE__ */ import_react6.default.createElement(
    "img",
    {
      src: icon_default,
      width: size,
      height: size,
      alt: "",
      "aria-hidden": "true",
      draggable: false,
      style: { display: "block", objectFit: "contain", flexShrink: 0 }
    }
  );
}
var VIEWS = [
  { id: "access", label: "\u63A5\u5165", icon: "plug" },
  { id: "bot", label: "\u4F1A\u8BDD\u4E0E\u7B56\u7565", icon: "bot" },
  { id: "avatar", label: "\u5206\u8EAB", icon: "radio" },
  { id: "skills", label: "\u6280\u80FD\u5DE5\u574A", icon: "sparkles" }
];
function ConsoleApp({ connection, openSession }) {
  const [view, setView] = import_react6.default.useState("access");
  const [snapshot, setSnapshot] = import_react6.default.useState(null);
  const [loading, setLoading] = import_react6.default.useState(true);
  const [notice, setNotice] = import_react6.default.useState(null);
  const noticeTimerRef = import_react6.default.useRef(null);
  const notify = import_react6.default.useCallback((tone, text) => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    setNotice({ tone, text });
    if (tone === "ok") {
      noticeTimerRef.current = setTimeout(() => setNotice(null), 4500);
    }
  }, []);
  import_react6.default.useEffect(() => () => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
  }, []);
  const refresh = import_react6.default.useCallback(async () => {
    setLoading(true);
    try {
      const data = await callRpc(connection, "console.snapshot", {});
      setSnapshot(data);
    } catch (err) {
      notify("err", err?.message || "\u52A0\u8F7D\u5931\u8D25");
    } finally {
      setLoading(false);
    }
  }, [connection, notify]);
  import_react6.default.useEffect(() => {
    refresh();
  }, [refresh]);
  const botState = snapshot?.bot?.state ?? "unconfigured";
  const botTone = botState === "connected" ? "ok" : botState === "connecting" || botState === "reconnecting" ? "warn" : botState === "error" ? "err" : "idle";
  const userAuthed = snapshot?.userAuth?.authorized === true;
  const avatarEnabled = snapshot?.avatar?.enabled === true;
  const avatarPending = (snapshot?.avatar?.chats ?? []).reduce((sum, c) => sum + (c.pendingCount || 0), 0);
  return /* @__PURE__ */ import_react6.default.createElement("div", { className: "fim-root" }, /* @__PURE__ */ import_react6.default.createElement("style", null, CONSOLE_CSS), /* @__PURE__ */ import_react6.default.createElement("header", { className: "fim-topbar" }, /* @__PURE__ */ import_react6.default.createElement("div", { className: "fim-brand" }, /* @__PURE__ */ import_react6.default.createElement("span", { className: "fim-brand-logo" }, /* @__PURE__ */ import_react6.default.createElement(FeishuIcon, { size: 18 })), /* @__PURE__ */ import_react6.default.createElement("h1", null, "\u98DE\u4E66 IM"), snapshot?.version && /* @__PURE__ */ import_react6.default.createElement("span", { className: "fim-ver" }, "v", snapshot.version)), /* @__PURE__ */ import_react6.default.createElement("nav", { className: "fim-seg", role: "tablist", "aria-label": "\u98DE\u4E66 IM \u4E3B\u9762\u677F" }, VIEWS.map((item) => /* @__PURE__ */ import_react6.default.createElement(
    "button",
    {
      key: item.id,
      type: "button",
      role: "tab",
      className: "fim-seg-btn",
      "aria-selected": view === item.id,
      onClick: () => setView(item.id)
    },
    /* @__PURE__ */ import_react6.default.createElement(Icon, { name: item.icon, size: 13.5 }),
    /* @__PURE__ */ import_react6.default.createElement("span", null, item.label),
    item.id === "avatar" && avatarPending > 0 && /* @__PURE__ */ import_react6.default.createElement("span", { className: "fim-seg-badge" }, avatarPending),
    item.id === "avatar" && avatarPending === 0 && avatarEnabled && /* @__PURE__ */ import_react6.default.createElement("span", { className: "fim-seg-dot" })
  ))), /* @__PURE__ */ import_react6.default.createElement("div", { className: "fim-top-right" }, /* @__PURE__ */ import_react6.default.createElement(
    StatusChip,
    {
      tone: botTone,
      pulse: botState === "connected",
      align: "right",
      tip: snapshot?.app?.appId ? `App: ${snapshot.app.appId}` : "\u672A\u63A5\u5165\u98DE\u4E66\u5E94\u7528"
    },
    "Bot \xB7 ",
    botStateLabel(botState)
  ), /* @__PURE__ */ import_react6.default.createElement(
    StatusChip,
    {
      tone: userAuthed ? "ok" : "idle",
      align: "right",
      tip: userAuthed ? `${snapshot.userAuth.user?.email || snapshot.userAuth.user?.openId || "\u5DF2\u6388\u6743"}` : "\u672A\u6388\u6743\u4E2A\u4EBA\u8EAB\u4EFD"
    },
    userAuthed ? snapshot.userAuth.user?.name || "\u5DF2\u6388\u6743" : "\u672A\u6388\u6743"
  ), /* @__PURE__ */ import_react6.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-sm fim-btn-icon",
      disabled: loading,
      onClick: refresh,
      title: "\u5237\u65B0\u72B6\u6001",
      "aria-label": "\u5237\u65B0\u72B6\u6001"
    },
    /* @__PURE__ */ import_react6.default.createElement(Icon, { name: "refresh", size: 13.5, className: loading ? "fim-spin" : "" })
  ))), /* @__PURE__ */ import_react6.default.createElement("main", { className: "fim-main" }, /* @__PURE__ */ import_react6.default.createElement("div", { className: "fim-canvas" }, notice && /* @__PURE__ */ import_react6.default.createElement("div", { className: "fim-toast", "data-tone": notice.tone }, /* @__PURE__ */ import_react6.default.createElement("span", { className: "fim-toast-body" }, /* @__PURE__ */ import_react6.default.createElement(Icon, { name: notice.tone === "ok" ? "check" : "alert", size: 14 }), /* @__PURE__ */ import_react6.default.createElement("span", null, notice.text)), /* @__PURE__ */ import_react6.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm fim-btn-ghost fim-btn-icon", onClick: () => setNotice(null), "aria-label": "\u5173\u95ED\u63D0\u793A" }, /* @__PURE__ */ import_react6.default.createElement(Icon, { name: "x", size: 13 }))), !snapshot && loading ? /* @__PURE__ */ import_react6.default.createElement("div", { className: "fim-card" }, /* @__PURE__ */ import_react6.default.createElement("div", { className: "fim-empty", style: { border: "none", background: "transparent" } }, /* @__PURE__ */ import_react6.default.createElement(Icon, { name: "refresh", size: 18, className: "fim-spin" }), /* @__PURE__ */ import_react6.default.createElement("span", null, "\u6B63\u5728\u540C\u6B65\u98DE\u4E66\u72B6\u6001\u2026"))) : /* @__PURE__ */ import_react6.default.createElement(import_react6.default.Fragment, null, view === "access" && /* @__PURE__ */ import_react6.default.createElement(AccessView, { connection, snapshot, onRefresh: refresh, onNotify: notify }), view === "bot" && /* @__PURE__ */ import_react6.default.createElement(BotView, { connection, snapshot, openSession, onRefresh: refresh, onNotify: notify }), view === "avatar" && /* @__PURE__ */ import_react6.default.createElement(AvatarView, { connection, snapshot, openSession, onRefresh: refresh, onNotify: notify }), view === "skills" && /* @__PURE__ */ import_react6.default.createElement(SkillsView, { connection, snapshot, onRefresh: refresh, onNotify: notify })))));
}

// client/index.jsx
function createPlugin() {
  return {
    inject: ["slots", "connection", "uiWorkspace"],
    apply(ctx) {
      const connection = ctx.connection;
      if (!connection || typeof connection.rpc?.call !== "function") {
        console.error("[feishu-im] client connection service is missing; skipping UI registration");
        return;
      }
      ctx.slots.inject("main", () => ctx.slots.register(
        { name: "main", key: "feishu-im" },
        () => /* @__PURE__ */ import_react7.default.createElement(
          ConsoleApp,
          {
            connection,
            openSession: (sessionId) => ctx.uiWorkspace?.openSession?.(sessionId)
          }
        )
      ));
      ctx.slots.inject("sidebar.panellist", () => ctx.slots.register(
        {
          name: "sidebar.panellist",
          id: "feishu-im",
          order: 24,
          label: () => "\u98DE\u4E66 IM"
        },
        FeishuIcon
      ));
    }
  };
}

    })(module, module.exports, require);
    return module.exports.createPlugin();
  },
});
