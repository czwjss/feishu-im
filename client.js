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
  --fim-bg: color-mix(in srgb, var(--dsw-alias-bg-base, #ffffff) 96.5%, var(--dsw-alias-label-primary, #0f1115));
  --fim-subtle: color-mix(in srgb, var(--dsw-alias-bg-base, #ffffff) 93%, var(--dsw-alias-label-primary, #0f1115));
  --fim-fg: var(--dsw-alias-label-primary, #141923);
  --fim-muted: var(--dsw-alias-label-secondary, #647084);
  --fim-border: var(--dsw-alias-border-l2, rgba(15, 23, 42, 0.1));
  --fim-border-strong: color-mix(in srgb, var(--dsw-alias-label-primary, #0f1115) 16%, transparent);
  --fim-brand: #3370ff;
  --fim-brand-hover: #255ee8;
  --fim-brand-soft: color-mix(in srgb, #3370ff 11%, transparent);
  --fim-ok: var(--dsw-alias-state-success-primary, #00b365);
  --fim-ok-soft: rgba(0, 179, 101, 0.12);
  --fim-warn: #e5930b;
  --fim-warn-soft: rgba(229, 147, 11, 0.12);
  --fim-err: var(--dsw-alias-state-error-primary, #e5484d);
  --fim-err-soft: rgba(229, 72, 77, 0.11);
  --fim-shadow: 0 1px 2px rgba(15, 23, 42, 0.04), 0 4px 14px rgba(15, 23, 42, 0.03);
  --fim-radius: 14px;
  --fim-radius-sm: 9px;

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
:where(.fim-root) button { cursor: pointer; transition: background .15s ease, border-color .15s ease, color .15s ease, opacity .15s ease, transform .1s ease; }
:where(.fim-root) button:active:not(:disabled) { transform: scale(0.985); }
:where(.fim-root) button:disabled { opacity: .45; cursor: not-allowed; }
:where(.fim-root) a { color: var(--fim-brand); text-decoration: none; }
:where(.fim-root) a:hover { text-decoration: underline; }
.fim-root code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  padding: 2px 6px;
  border-radius: 6px;
  background: var(--fim-subtle);
}

/* Top Workspace Header */
.fim-topbar {
  flex: none;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  padding: 12px 22px;
  background: var(--fim-surface);
  border-bottom: 1px solid var(--fim-border);
}
@container (max-width: 720px) {
  .fim-topbar {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    padding: 10px 14px;
  }
}
.fim-brand { display: flex; align-items: center; gap: 10px; min-width: 0; }
.fim-brand h1 { margin: 0; font-size: 15.5px; font-weight: 680; letter-spacing: -.3px; white-space: nowrap; }
.fim-ver { font-size: 11px; color: var(--fim-muted); font-weight: 500; }

/* Segmented Nav */
.fim-seg {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px;
  border-radius: 11px;
  background: var(--fim-subtle);
  border: 1px solid var(--fim-border);
}
.fim-seg-btn {
  border: 0;
  background: transparent;
  color: var(--fim-muted);
  padding: 6px 14px;
  border-radius: 8px;
  font-size: 12.5px;
  font-weight: 550;
  white-space: nowrap;
}
.fim-seg-btn:hover { color: var(--fim-fg); }
.fim-seg-btn[aria-selected="true"] {
  background: var(--fim-surface);
  color: var(--fim-fg);
  font-weight: 650;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08);
}

.fim-top-right {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  flex-wrap: wrap;
}

/* Status Chips */
.fim-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 500;
  background: var(--fim-subtle);
  color: var(--fim-muted);
  border: 1px solid transparent;
  white-space: nowrap;
}
.fim-chip[data-tone="ok"] { background: var(--fim-ok-soft); color: var(--fim-ok); }
.fim-chip[data-tone="warn"] { background: var(--fim-warn-soft); color: var(--fim-warn); }
.fim-chip[data-tone="err"] { background: var(--fim-err-soft); color: var(--fim-err); }
.fim-chip[data-tone="brand"] { background: var(--fim-brand-soft); color: var(--fim-brand); }
.fim-dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; flex: none; }

/* Hover Tooltips */
.fim-tip {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.fim-tip-icon {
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
.fim-tip-icon:hover, .fim-tip-icon:focus-visible {
  border-color: var(--fim-brand);
  color: var(--fim-brand);
  outline: none;
}
.fim-tip-pop {
  position: absolute;
  left: 50%;
  bottom: calc(100% + 8px);
  transform: translateX(-50%) translateY(3px);
  width: max-content;
  max-width: 240px;
  padding: 7px 10px;
  border-radius: 8px;
  background: #141923;
  color: #f8fafc;
  font-size: 11.5px;
  font-weight: 450;
  line-height: 1.45;
  white-space: normal;
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.24);
  opacity: 0;
  pointer-events: none;
  transition: opacity .14s ease, transform .14s ease;
  z-index: 40;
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

/* Main Scroll Canvas */
.fim-main {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 20px 24px 28px;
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
.fim-workbench {
  display: grid;
  grid-template-columns: 272px minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
@container (max-width: 780px) {
  .fim-grid-2, .fim-workbench { grid-template-columns: 1fr; }
  .fim-main { padding: 14px; }
}

/* Cards */
.fim-card {
  min-width: 0;
  padding: 18px 20px;
  border-radius: var(--fim-radius);
  border: 1px solid var(--fim-border);
  background: var(--fim-surface);
  box-shadow: var(--fim-shadow);
  display: flex;
  flex-direction: column;
  gap: 14px;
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
  gap: 7px;
  font-size: 14.5px;
  font-weight: 660;
  margin: 0;
}
.fim-section-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  font-weight: 620;
  color: var(--fim-muted);
  text-transform: uppercase;
  letter-spacing: .4px;
}
.fim-muted { color: var(--fim-muted); font-size: 12px; }
.fim-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.fim-between { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.fim-stack { display: flex; flex-direction: column; gap: 10px; }

/* Compact Fact Strip */
.fim-kv {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.fim-kv-item {
  padding: 9px 11px;
  border-radius: var(--fim-radius-sm);
  background: var(--fim-subtle);
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.fim-kv-label { font-size: 11px; color: var(--fim-muted); }
.fim-kv-val { font-size: 12.5px; font-weight: 560; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* Form Controls */
.fim-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.fim-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 550;
  color: var(--fim-muted);
}
.fim-input, .fim-select, .fim-textarea {
  width: 100%;
  min-width: 0;
  padding: 7px 10px;
  border-radius: var(--fim-radius-sm);
  border: 1px solid var(--fim-border-strong);
  background: var(--fim-bg);
  color: var(--fim-fg);
  font-size: 12.5px;
  transition: border-color .15s ease, box-shadow .15s ease;
}
.fim-input:focus, .fim-select:focus, .fim-textarea:focus, .fim-editor:focus {
  outline: none;
  border-color: var(--fim-brand);
  box-shadow: 0 0 0 3px var(--fim-brand-soft);
}
.fim-textarea { resize: vertical; min-height: 68px; }
.fim-editor {
  width: 100%;
  min-height: 360px;
  padding: 13px 14px;
  border-radius: var(--fim-radius-sm);
  border: 1px solid var(--fim-border-strong);
  background: var(--fim-bg);
  color: var(--fim-fg);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.6;
  resize: vertical;
}

/* Switch / Toggle */
.fim-toggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  user-select: none;
  font-size: 12.5px;
}
.fim-toggle input { width: 15px; height: 15px; accent-color: var(--fim-brand); margin: 0; }

/* Buttons */
.fim-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 13px;
  border-radius: var(--fim-radius-sm);
  border: 1px solid var(--fim-border-strong);
  background: var(--fim-surface);
  color: var(--fim-fg);
  font-size: 12.5px;
  font-weight: 550;
  white-space: nowrap;
}
.fim-btn:hover:not(:disabled) { background: var(--fim-subtle); text-decoration: none; }
.fim-root .fim-btn-primary {
  border-color: transparent;
  background: var(--fim-brand);
  color: #ffffff;
}
.fim-root .fim-btn-primary:hover:not(:disabled) { background: var(--fim-brand-hover); color: #ffffff; }
.fim-btn-ghost {
  border-color: transparent;
  background: transparent;
  color: var(--fim-muted);
}
.fim-btn-ghost:hover:not(:disabled) { background: var(--fim-subtle); color: var(--fim-fg); }
.fim-btn-danger {
  border-color: transparent;
  background: var(--fim-err-soft);
  color: var(--fim-err);
}
.fim-btn-danger:hover:not(:disabled) { background: rgba(229, 72, 77, 0.18); }
.fim-btn-sm { padding: 4px 10px; font-size: 12px; border-radius: 7px; }
.fim-btn-icon { padding: 5px 8px; }

/* Collapsible Drawer */
.fim-drawer {
  padding: 12px;
  border-radius: var(--fim-radius-sm);
  background: var(--fim-subtle);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

/* QR Panel */
.fim-qr {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 14px;
  border-radius: 12px;
  border: 1px dashed var(--fim-brand);
  background: var(--fim-brand-soft);
}
.fim-qr img {
  width: 220px;
  height: 220px;
  border-radius: 10px;
  background: #ffffff;
  padding: 8px;
  image-rendering: pixelated;
  flex: none;
}

/* Toast Banner */
.fim-toast {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 14px;
  border-radius: 10px;
  font-size: 12.5px;
  font-weight: 500;
  background: var(--fim-surface);
  border: 1px solid var(--fim-border);
  box-shadow: var(--fim-shadow);
}
.fim-toast[data-tone="ok"] { border-color: var(--fim-ok); color: var(--fim-ok); background: var(--fim-ok-soft); }
.fim-toast[data-tone="err"] { border-color: var(--fim-err); color: var(--fim-err); background: var(--fim-err-soft); }

/* Chat Binding Cards */
.fim-binding-row {
  display: grid;
  grid-template-columns: minmax(150px, 1.1fr) minmax(170px, 1.1fr) minmax(160px, 1.1fr) auto;
  align-items: center;
  gap: 10px;
  padding: 11px 12px;
  border-radius: var(--fim-radius-sm);
  background: var(--fim-subtle);
}
@container (max-width: 760px) {
  .fim-binding-row { grid-template-columns: 1fr; }
}

/* Skill Rail Items */
.fim-skill-item {
  width: 100%;
  text-align: left;
  padding: 9px 11px;
  border-radius: var(--fim-radius-sm);
  border: 1px solid transparent;
  background: transparent;
  color: inherit;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.fim-skill-item:hover { background: var(--fim-subtle); }
.fim-skill-item[aria-current="true"] {
  background: var(--fim-brand-soft);
  border-color: rgba(51, 112, 255, 0.28);
  color: var(--fim-brand);
}
.fim-skill-name { font-weight: 580; font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* Tag Pills */
.fim-tag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid var(--fim-border-strong);
  background: var(--fim-surface);
  font-size: 12px;
  color: var(--fim-muted);
  cursor: pointer;
}
.fim-tag[data-active="true"] {
  border-color: var(--fim-brand);
  background: var(--fim-brand-soft);
  color: var(--fim-brand);
  font-weight: 560;
}

.fim-divider { height: 1px; background: var(--fim-border); }

/* Save Action Bar */
.fim-savebar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
  border-radius: var(--fim-radius-sm);
  background: var(--fim-brand-soft);
  border: 1px solid rgba(51, 112, 255, 0.25);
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
function Tip({ text, align = "center", pos = "bottom", children }) {
  if (!text) return children ?? null;
  return /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-tip", "data-align": align, "data-pos": pos }, children ?? /* @__PURE__ */ import_react.default.createElement("button", { type: "button", className: "fim-tip-icon", "aria-label": text, tabIndex: 0 }, "?"), /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-tip-pop", role: "tooltip" }, text));
}
function StatusChip({ tone = "idle", tip, align = "center", pos = "bottom", children }) {
  const chip = /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-chip", "data-tone": tone }, /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-dot" }), children);
  return tip ? /* @__PURE__ */ import_react.default.createElement(Tip, { text: tip, align, pos }, chip) : chip;
}

// client/AccessView.jsx
var import_react2 = __toESM(require("react"), 1);
function shortTime(v) {
  if (!v) return "\u2014";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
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
  return /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-grid-2" }, /* @__PURE__ */ import_react2.default.createElement("section", { className: "fim-card" }, /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-card-head" }, /* @__PURE__ */ import_react2.default.createElement("h2", { className: "fim-card-title" }, "\u98DE\u4E66\u5E94\u7528", /* @__PURE__ */ import_react2.default.createElement(Tip, { align: "left", text: `\u5355\u4E00\u98DE\u4E66\u5E94\u7528\u627F\u8F7D\u673A\u5668\u4EBA\u957F\u8FDE\u63A5\u4E0E\u5168 21 \u57DF OpenAPI\uFF08\u76EE\u5F55 ${snapshot?.presets?.catalogVersion || "v1"}\uFF09` })), /* @__PURE__ */ import_react2.default.createElement(
    StatusChip,
    {
      tone: app ? "ok" : "idle",
      align: "right",
      tip: app ? snapshot?.hasSecret ? "\u51ED\u8BC1\u5DF2\u52A0\u5BC6\u5B58\u5165 DSH Credentials" : "\u7F3A\u5C11 App Secret" : "\u626B\u7801\u4E00\u952E\u521B\u5EFA\u6216\u624B\u52A8\u586B\u5199\u51ED\u8BC1"
    },
    app ? "\u5DF2\u63A5\u5165" : "\u672A\u914D\u7F6E"
  )), app && /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-kv" }, /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-kv-item" }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-kv-label" }, "\u673A\u5668\u4EBA"), /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-kv-val" }, app.botName || snapshot?.bot?.botName || "\u2014")), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-kv-item" }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-kv-label" }, "\u73AF\u5883"), /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-kv-val" }, app.brand === "lark" ? "Lark \u56FD\u9645" : "\u98DE\u4E66\u4E2D\u56FD")), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-kv-item", style: { gridColumn: "1 / -1" } }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-kv-label" }, "App ID"), /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-kv-val" }, /* @__PURE__ */ import_react2.default.createElement("code", null, app.appId)))), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react2.default.createElement(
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
    busy === "reg" ? "\u751F\u6210\u4E2D\u2026" : app ? "\u626B\u7801\u5347\u7EA7\u6743\u9650" : "\u626B\u7801\u4E00\u952E\u63A5\u5165"
  ), app && launcherUrls?.all && /* @__PURE__ */ import_react2.default.createElement("a", { className: "fim-btn", href: launcherUrls.all, target: "_blank", rel: "noreferrer" }, "\u4E00\u952E\u5F00\u901A\u5168\u91CF\u6743\u9650"), app && /* @__PURE__ */ import_react2.default.createElement(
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
    busy === "health" ? "\u68C0\u6D4B\u4E2D\u2026" : "\u8FDE\u901A\u68C0\u6D4B"
  ), /* @__PURE__ */ import_react2.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-ghost fim-btn-sm",
      onClick: () => setShowAppAdvanced((v) => !v)
    },
    showAppAdvanced ? "\u6536\u8D77\u9009\u9879" : "\u6743\u9650\u4E0E\u73AF\u5883"
  ), /* @__PURE__ */ import_react2.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-ghost fim-btn-sm",
      onClick: () => setShowManual((v) => !v)
    },
    "\u624B\u52A8\u51ED\u8BC1"
  )), reg?.state === "pending" && /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-qr" }, reg.qrDataUrl && (!reg.qrTooDense || showDenseQr) && /* @__PURE__ */ import_react2.default.createElement("img", { src: reg.qrDataUrl, alt: "\u5E94\u7528\u626B\u7801\u4E8C\u7EF4\u7801" }), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-stack", style: { gap: 6 } }, /* @__PURE__ */ import_react2.default.createElement("strong", null, reg.qrTooDense ? "\u5728\u6D4F\u89C8\u5668\u6253\u5F00\u786E\u8BA4\u9875" : "\u98DE\u4E66\u626B\u7801\u786E\u8BA4"), /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-muted" }, reg.qrTooDense ? "\u5168\u91CF\u6743\u9650\u94FE\u63A5\u8F83\u957F\uFF0C\u76F4\u63A5\u70B9\u51FB\u7F51\u9875\u6253\u5F00\u66F4\u5FEB" : reg.addonsSummary?.mode === "quick" ? "\u98DE\u4E66\u5E73\u53F0\u9ED8\u8BA4\u6A21\u677F \xB7 \u63A5\u5165\u540E\u53EF\u4E00\u952E\u8865\u5F00\u5168\u91CF 21 \u57DF" : `${reg.addonsSummary?.tenantScopes ?? 0} \u79DF\u6237 / ${reg.addonsSummary?.userScopes ?? 0} \u7528\u6237`), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-row" }, reg.qrUrl && /* @__PURE__ */ import_react2.default.createElement(
    "a",
    {
      className: `fim-btn fim-btn-sm ${reg.qrTooDense ? "fim-btn-primary" : ""}`,
      href: reg.qrUrl,
      target: "_blank",
      rel: "noreferrer"
    },
    "\u7F51\u9875\u6253\u5F00"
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
  )))), showAppAdvanced && /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-drawer" }, /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-grid-2" }, /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-label" }, "\u5F00\u653E\u5E73\u53F0"), /* @__PURE__ */ import_react2.default.createElement("select", { className: "fim-select", value: brand, onChange: (e) => setBrand(e.target.value) }, /* @__PURE__ */ import_react2.default.createElement("option", { value: "feishu" }, "\u98DE\u4E66\u4E2D\u56FD"), /* @__PURE__ */ import_react2.default.createElement("option", { value: "lark" }, "Lark \u56FD\u9645"))), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-label" }, "\u6743\u9650\u6863\u4F4D", activePresetMeta && /* @__PURE__ */ import_react2.default.createElement(Tip, { text: `\u79DF\u6237 ${activePresetMeta.tenantScopes} \u9879 \xB7 \u7528\u6237 ${includeSendAsUser ? activePresetMeta.userScopes : activePresetMeta.userScopesWithoutSendAsUser} \u9879 \xB7 \u4E8B\u4EF6 ${activePresetMeta.events} \u9879` })), /* @__PURE__ */ import_react2.default.createElement("select", { className: "fim-select", value: preset, onChange: (e) => setPreset(e.target.value) }, /* @__PURE__ */ import_react2.default.createElement("option", { value: "quick" }, "\u626B\u7801\u901F\u914D\uFF08\u63A8\u8350 \xB7 \u5E73\u53F0\u9ED8\u8BA4\u6A21\u677F\uFF09"), presets.map((p) => /* @__PURE__ */ import_react2.default.createElement("option", { key: p.id, value: p.id }, p.label))))), /* @__PURE__ */ import_react2.default.createElement("label", { className: "fim-toggle" }, /* @__PURE__ */ import_react2.default.createElement("input", { type: "checkbox", checked: includeSendAsUser, onChange: (e) => setIncludeSendAsUser(e.target.checked) }), /* @__PURE__ */ import_react2.default.createElement("span", null, "\u5305\u542B ", /* @__PURE__ */ import_react2.default.createElement("code", null, "im:message.send_as_user")), /* @__PURE__ */ import_react2.default.createElement(Tip, { text: "\u5141\u8BB8\u4EE5\u4E2A\u4EBA\u8EAB\u4EFD\u5BF9\u5916\u53D1\u6D88\u606F\uFF1B\u82E5\u4F01\u4E1A\u9650\u5236\u8BE5\u6743\u9650\u5BA1\u6838\u53EF\u53D6\u6D88\u52FE\u9009" })), app && /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-row" }, launcherUrls?.all && /* @__PURE__ */ import_react2.default.createElement("a", { className: "fim-btn fim-btn-sm", href: launcherUrls.all, target: "_blank", rel: "noreferrer" }, "\u4E00\u952E\u5F00\u901A\u5168\u91CF"), launcherUrls?.core && /* @__PURE__ */ import_react2.default.createElement("a", { className: "fim-btn fim-btn-sm", href: launcherUrls.core, target: "_blank", rel: "noreferrer" }, "\u4E00\u952E\u5F00\u901A\u6838\u5FC3"), !confirmClear ? /* @__PURE__ */ import_react2.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm fim-btn-danger", onClick: () => setConfirmClear(true) }, "\u89E3\u7ED1\u5E94\u7528") : /* @__PURE__ */ import_react2.default.createElement(import_react2.default.Fragment, null, /* @__PURE__ */ import_react2.default.createElement(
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
  ), /* @__PURE__ */ import_react2.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm fim-btn-ghost", onClick: () => setConfirmClear(false) }, "\u53D6\u6D88")))), showManual && /* @__PURE__ */ import_react2.default.createElement(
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
    /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react2.default.createElement("button", { type: "submit", className: "fim-btn fim-btn-primary fim-btn-sm", disabled: busy === "manual" }, "\u4FDD\u5B58\u5E76\u8FDE\u63A5"), /* @__PURE__ */ import_react2.default.createElement("button", { type: "button", className: "fim-btn fim-btn-ghost fim-btn-sm", onClick: () => setShowManual(false) }, "\u53D6\u6D88"))
  )), /* @__PURE__ */ import_react2.default.createElement("section", { className: "fim-card" }, /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-card-head" }, /* @__PURE__ */ import_react2.default.createElement("h2", { className: "fim-card-title" }, "\u4E2A\u4EBA\u8EAB\u4EFD", /* @__PURE__ */ import_react2.default.createElement(Tip, { align: "left", text: "\u590D\u7528\u540C\u4E00\u5E94\u7528 OAuth v3\uFF0C\u4F9B\u641C\u4EBA\u3001\u8DE8\u7FA4\u641C\u6D88\u606F\u3001\u8BFB\u5199\u4E2A\u4EBA\u6587\u6863\u4E0E\u65E5\u7A0B\u4F7F\u7528\uFF0C\u81EA\u52A8\u4FDD\u6D3B\u5237\u65B0" })), /* @__PURE__ */ import_react2.default.createElement(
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
    busy === "user-begin" ? "\u53D1\u8D77\u4E2D\u2026" : userAuth?.authorized ? "\u8865\u7B7E / \u91CD\u65B0\u6388\u6743" : "\u626B\u7801\u6388\u6743"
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
    "\u5237\u65B0"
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
    showUserAdvanced ? "\u6536\u8D77\u9009\u9879" : "\u6743\u9650\u8303\u56F4"
  )), userAuth?.login?.state === "pending" && /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-qr" }, userAuth.login.qrDataUrl && /* @__PURE__ */ import_react2.default.createElement("img", { src: userAuth.login.qrDataUrl, alt: "\u7528\u6237\u6388\u6743\u4E8C\u7EF4\u7801" }), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-stack", style: { gap: 6 } }, /* @__PURE__ */ import_react2.default.createElement("strong", null, "\u98DE\u4E66\u626B\u7801\u6388\u6743"), userAuth.login.userCode && /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-muted" }, "\u786E\u8BA4\u7801\uFF1A", /* @__PURE__ */ import_react2.default.createElement("code", null, userAuth.login.userCode)), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-row" }, userAuth.login.qrUrl && /* @__PURE__ */ import_react2.default.createElement("a", { className: "fim-btn fim-btn-sm", href: userAuth.login.qrUrl, target: "_blank", rel: "noreferrer" }, "\u7F51\u9875\u6253\u5F00"), /* @__PURE__ */ import_react2.default.createElement(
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
  )))), showUserAdvanced && /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-drawer" }, /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-label" }, "\u6388\u6743\u6863\u4F4D"), /* @__PURE__ */ import_react2.default.createElement("select", { className: "fim-select", value: userPreset, onChange: (e) => setUserPreset(e.target.value) }, presets.map((p) => /* @__PURE__ */ import_react2.default.createElement("option", { key: p.id, value: p.id }, p.label)))), /* @__PURE__ */ import_react2.default.createElement("label", { className: "fim-toggle" }, /* @__PURE__ */ import_react2.default.createElement("input", { type: "checkbox", checked: userSendAsUser, onChange: (e) => setUserSendAsUser(e.target.checked) }), /* @__PURE__ */ import_react2.default.createElement("span", null, "\u8BF7\u6C42 ", /* @__PURE__ */ import_react2.default.createElement("code", null, "im:message.send_as_user"))), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-label" }, "\u589E\u91CF\u6743\u9650 ", /* @__PURE__ */ import_react2.default.createElement(Tip, { text: "\u7A7A\u683C\u6216\u9017\u53F7\u5206\u9694\uFF0C\u7528\u4E8E\u6309\u9700\u8865\u7B7E\u5355\u4E2A\u7F3A\u5931 scope" })), /* @__PURE__ */ import_react2.default.createElement(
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
    workspace: app?.workspace ?? "",
    modelKey: app?.model?.provider && app?.model?.model ? `${app.model.provider}::${app.model.model}` : "",
    agentPreset: app?.agentPreset ?? "",
    permissionPreset: app?.permissionPreset ?? "",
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
function BotView({ connection, snapshot, openSession, onRefresh, onNotify }) {
  const app = snapshot?.app ?? null;
  const bot = snapshot?.bot ?? { state: "unconfigured" };
  const bindings = snapshot?.bindings ?? [];
  const catalogs = snapshot?.catalogs ?? { sessions: [], workspaces: [], models: [], permissionPresets: [], agentPresets: [] };
  const [form, setForm] = import_react3.default.useState(() => toFormState(app));
  const [dirty, setDirty] = import_react3.default.useState(false);
  const [showAddBind, setShowAddBind] = import_react3.default.useState(false);
  const [newChatId, setNewChatId] = import_react3.default.useState("");
  const [newSessionId, setNewSessionId] = import_react3.default.useState("");
  const [newChatType, setNewChatType] = import_react3.default.useState("group");
  const [wsDrafts, setWsDrafts] = import_react3.default.useState({});
  const [busy, setBusy] = import_react3.default.useState("");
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
  const sessionMap = import_react3.default.useMemo(() => {
    const m = /* @__PURE__ */ new Map();
    for (const s of catalogs.sessions ?? []) {
      const id = s?.sessionId ?? s?.id;
      if (id) m.set(id, s);
    }
    return m;
  }, [catalogs.sessions]);
  const savePolicy = (e) => {
    e.preventDefault();
    if (!app) return;
    run("save", async () => {
      let model = null;
      if (form.modelKey) {
        const [provider, ...rest] = form.modelKey.split("::");
        const modelName = rest.join("::");
        if (provider && modelName) model = { provider, model: modelName };
      }
      await callRpc(connection, "app.update", {
        workspace: form.workspace.trim() || null,
        model,
        agentPreset: form.agentPreset.trim() || null,
        permissionPreset: form.permissionPreset.trim() || null,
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
  return /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-stack", style: { gap: 16 } }, /* @__PURE__ */ import_react3.default.createElement("section", { className: "fim-card" }, /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-card-head" }, /* @__PURE__ */ import_react3.default.createElement("h2", { className: "fim-card-title" }, "\u4F1A\u8BDD\u8DEF\u7531", /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-chip" }, bindings.length), /* @__PURE__ */ import_react3.default.createElement(Tip, { align: "left", text: "\u5728\u98DE\u4E66\u79C1\u804A\u6216 @ \u673A\u5668\u4EBA\u540E\u81EA\u52A8\u5EFA\u7ED1\u5B9A\uFF1B\u53EF\u5207\u6362\u76EE\u6807 Session \u6216\u9884\u8BBE /new \u76EE\u5F55" })), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react3.default.createElement(StatusChip, { tone: toneOf(bot.state), tip: `\u8FDB\u884C\u4E2D ${bot.activeTurns ?? 0} \u8F6E \xB7 \u5F85\u5904\u7406\u5361\u7247 ${bot.pendingInteractions ?? 0}` }, botStateLabel(bot.state)), /* @__PURE__ */ import_react3.default.createElement(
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
    busy === "reconnect" ? "\u91CD\u8FDE\u4E2D\u2026" : "\u91CD\u8FDE"
  ), /* @__PURE__ */ import_react3.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-sm fim-btn-ghost",
      onClick: () => setShowAddBind((v) => !v)
    },
    showAddBind ? "\u6536\u8D77" : "+ \u624B\u52A8\u7ED1\u5B9A"
  ))), bot.lastError && /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-toast", "data-tone": "err" }, /* @__PURE__ */ import_react3.default.createElement("span", null, bot.lastError)), showAddBind && /* @__PURE__ */ import_react3.default.createElement(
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
            chatType: newChatType
          });
          setNewChatId("");
          setNewSessionId("");
          setShowAddBind(false);
          onNotify("ok", "\u5DF2\u7ED1\u5B9A\u4F1A\u8BDD");
          await onRefresh();
        });
      }
    },
    /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react3.default.createElement("input", { className: "fim-input", style: { flex: 1, minWidth: 160 }, placeholder: "chat_id (oc_...)", value: newChatId, onChange: (e) => setNewChatId(e.target.value) }), /* @__PURE__ */ import_react3.default.createElement("select", { className: "fim-select", style: { width: 92 }, value: newChatType, onChange: (e) => setNewChatType(e.target.value) }, /* @__PURE__ */ import_react3.default.createElement("option", { value: "group" }, "\u7FA4\u804A"), /* @__PURE__ */ import_react3.default.createElement("option", { value: "p2p" }, "\u79C1\u804A")), /* @__PURE__ */ import_react3.default.createElement("select", { className: "fim-select", style: { flex: 1, minWidth: 180 }, value: newSessionId, onChange: (e) => setNewSessionId(e.target.value) }, /* @__PURE__ */ import_react3.default.createElement("option", { value: "" }, "\u9009\u62E9 Session"), (catalogs.sessions ?? []).map((s) => {
      const id = s?.sessionId ?? s?.id;
      return id ? /* @__PURE__ */ import_react3.default.createElement("option", { key: id, value: id }, s.title || id) : null;
    })), /* @__PURE__ */ import_react3.default.createElement("button", { type: "submit", className: "fim-btn fim-btn-primary fim-btn-sm", disabled: !newChatId.trim() || !newSessionId.trim() }, "\u7ED1\u5B9A"))
  ), bindings.length === 0 ? /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-muted", style: { padding: "6px 0" } }, "\u6682\u65E0\u4F1A\u8BDD\u8BB0\u5F55") : /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-stack", style: { gap: 8 } }, bindings.map((b) => {
    const sess = b.sessionId ? sessionMap.get(b.sessionId) : null;
    const wsVal = wsDrafts[b.chatId] ?? b.nextWorkspace ?? "";
    const wsChanged = wsVal !== (b.nextWorkspace ?? "");
    return /* @__PURE__ */ import_react3.default.createElement("div", { key: b.chatId, className: "fim-binding-row" }, /* @__PURE__ */ import_react3.default.createElement("div", { style: { minWidth: 0 } }, /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-row", style: { gap: 6 } }, /* @__PURE__ */ import_react3.default.createElement("strong", { style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, b.title || "\u672A\u547D\u540D\u4F1A\u8BDD"), /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-chip", style: { padding: "1px 7px", fontSize: 11 } }, b.chatType)), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-muted" }, /* @__PURE__ */ import_react3.default.createElement("code", null, b.chatId))), /* @__PURE__ */ import_react3.default.createElement(
      "select",
      {
        className: "fim-select",
        value: b.sessionId ?? "",
        "aria-label": "\u7ED1\u5B9A Session",
        onChange: (e) => {
          const val = e.target.value;
          run(`bind:${b.chatId}`, async () => {
            await callRpc(connection, "binding.set", val ? { action: "bind", chatId: b.chatId, sessionId: val, chatType: b.chatType } : { action: "unbind", chatId: b.chatId });
            onNotify("ok", val ? "\u5DF2\u5207\u6362\u7ED1\u5B9A" : "\u5DF2\u89E3\u7ED1");
            await onRefresh();
          });
        }
      },
      /* @__PURE__ */ import_react3.default.createElement("option", { value: "" }, "\u672A\u7ED1\u5B9A\uFF08\u81EA\u52A8\u65B0\u5EFA\uFF09"),
      b.sessionId && !sess && /* @__PURE__ */ import_react3.default.createElement("option", { value: b.sessionId }, b.sessionId),
      (catalogs.sessions ?? []).map((s) => {
        const id = s?.sessionId ?? s?.id;
        return id ? /* @__PURE__ */ import_react3.default.createElement("option", { key: id, value: id }, s.title || id) : null;
      })
    ), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-row", style: { gap: 5, flexWrap: "nowrap" } }, /* @__PURE__ */ import_react3.default.createElement(
      "input",
      {
        className: "fim-input",
        placeholder: "/new \u5DE5\u4F5C\u76EE\u5F55",
        value: wsVal,
        onChange: (e) => setWsDrafts((p) => ({ ...p, [b.chatId]: e.target.value }))
      }
    ), wsChanged && /* @__PURE__ */ import_react3.default.createElement(
      "button",
      {
        type: "button",
        className: "fim-btn fim-btn-primary fim-btn-sm",
        onClick: () => run(`ws:${b.chatId}`, async () => {
          await callRpc(connection, "binding.set", {
            action: "workspace",
            chatId: b.chatId,
            workspace: wsVal.trim() || null
          });
          onNotify("ok", "\u76EE\u5F55\u5DF2\u66F4\u65B0");
          await onRefresh();
        })
      },
      "\u5B58"
    )), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-row", style: { justifyContent: "flex-end" } }, b.sessionId && typeof openSession === "function" && /* @__PURE__ */ import_react3.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm", onClick: () => openSession(b.sessionId) }, "\u6253\u5F00"), b.sessionId && /* @__PURE__ */ import_react3.default.createElement(
      "button",
      {
        type: "button",
        className: "fim-btn fim-btn-sm fim-btn-danger",
        onClick: () => run(`unbind:${b.chatId}`, async () => {
          await callRpc(connection, "binding.set", { action: "unbind", chatId: b.chatId });
          onNotify("ok", "\u5DF2\u89E3\u7ED1");
          await onRefresh();
        })
      },
      "\u89E3\u7ED1"
    )));
  }))), /* @__PURE__ */ import_react3.default.createElement("section", { className: "fim-card" }, /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-card-head" }, /* @__PURE__ */ import_react3.default.createElement("h2", { className: "fim-card-title" }, "\u673A\u5668\u4EBA\u7B56\u7565", /* @__PURE__ */ import_react3.default.createElement(Tip, { align: "left", text: "\u4FEE\u6539\u540E\u70B9\u51FB\u4FDD\u5B58\u7EDF\u4E00\u751F\u6548\uFF0C\u4E0D\u4F1A\u81EA\u52A8\u63D0\u4EA4\u8986\u76D6\u8349\u7A3F" }))), /* @__PURE__ */ import_react3.default.createElement("form", { className: "fim-stack", style: { gap: 14 }, onSubmit: savePolicy }, /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-grid-2" }, /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-label" }, "\u9ED8\u8BA4\u5DE5\u4F5C\u76EE\u5F55 ", /* @__PURE__ */ import_react3.default.createElement(Tip, { text: "\u98DE\u4E66\u65B0\u5EFA\u4F1A\u8BDD\u65F6\u4F7F\u7528\u7684\u76EE\u5F55\uFF0C\u7559\u7A7A\u8DDF\u968F DSH \u9ED8\u8BA4\u5DE5\u4F5C\u533A" })), /* @__PURE__ */ import_react3.default.createElement("input", { className: "fim-input", list: "fim-ws-list", placeholder: "\u8DDF\u968F DSH \u9ED8\u8BA4", value: form.workspace, onChange: (e) => set("workspace", e.target.value), disabled: !app }), /* @__PURE__ */ import_react3.default.createElement("datalist", { id: "fim-ws-list" }, (catalogs.workspaces ?? []).map((w) => {
    const p = w?.path ?? w?.rootPath ?? "";
    return p ? /* @__PURE__ */ import_react3.default.createElement("option", { key: p, value: p }) : null;
  }))), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-label" }, "\u9ED8\u8BA4\u6A21\u578B"), /* @__PURE__ */ import_react3.default.createElement("select", { className: "fim-select", value: form.modelKey, onChange: (e) => set("modelKey", e.target.value), disabled: !app }, /* @__PURE__ */ import_react3.default.createElement("option", { value: "" }, "\u8DDF\u968F DSH \u9ED8\u8BA4"), (catalogs.models ?? []).map((m) => {
    const provider = m?.provider ?? "";
    const model = m?.model ?? m?.id ?? "";
    if (!provider || !model) return null;
    const key = `${provider}::${model}`;
    return /* @__PURE__ */ import_react3.default.createElement("option", { key, value: key }, m.label || `${provider} / ${model}`);
  }))), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-label" }, "\u6743\u9650\u6863\u4F4D ", /* @__PURE__ */ import_react3.default.createElement(Tip, { text: "\u53EA\u8BFB\u6863\u4F4D\u4E0B\u98DE\u4E66\u5DE5\u5177\u4F1A\u81EA\u52A8\u62E6\u622A\u6240\u6709\u5199\u64CD\u4F5C" })), /* @__PURE__ */ import_react3.default.createElement("select", { className: "fim-select", value: form.permissionPreset, onChange: (e) => set("permissionPreset", e.target.value), disabled: !app }, /* @__PURE__ */ import_react3.default.createElement("option", { value: "" }, "\u8DDF\u968F DSH \u9ED8\u8BA4"), (catalogs.permissionPresets ?? []).map((p) => /* @__PURE__ */ import_react3.default.createElement("option", { key: p.value, value: p.value }, p.label || p.value)))), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-label" }, "Agent \u9884\u8BBE"), /* @__PURE__ */ import_react3.default.createElement("input", { className: "fim-input", list: "fim-agent-list", placeholder: "\u9ED8\u8BA4 Agent", value: form.agentPreset, onChange: (e) => set("agentPreset", e.target.value), disabled: !app }), /* @__PURE__ */ import_react3.default.createElement("datalist", { id: "fim-agent-list" }, (catalogs.agentPresets ?? []).map((p) => {
    const v = p?.value ?? p?.id ?? p?.name ?? "";
    return v ? /* @__PURE__ */ import_react3.default.createElement("option", { key: v, value: v }) : null;
  }))), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-label" }, "\u7E41\u5FD9\u5904\u7406 ", /* @__PURE__ */ import_react3.default.createElement(Tip, { text: "queue\uFF1A\u7B49\u5F85\u4E0A\u8F6E\u5B8C\u6210\u540E\u6267\u884C\uFF1Bsteer\uFF1A\u5B9E\u65F6\u63D2\u5165\u5F15\u5BFC\u5F53\u524D\u8F6E" })), /* @__PURE__ */ import_react3.default.createElement("select", { className: "fim-select", value: form.busyMode, onChange: (e) => set("busyMode", e.target.value), disabled: !app }, /* @__PURE__ */ import_react3.default.createElement("option", { value: "queue" }, "\u6392\u961F\u7B49\u5F85 (queue)"), /* @__PURE__ */ import_react3.default.createElement("option", { value: "steer" }, "\u5B9E\u65F6\u5F15\u5BFC (steer)"))), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-label" }, "\u7FA4\u804A\u51C6\u5165"), /* @__PURE__ */ import_react3.default.createElement("select", { className: "fim-select", value: form.groupAccess, onChange: (e) => set("groupAccess", e.target.value), disabled: !app }, /* @__PURE__ */ import_react3.default.createElement("option", { value: "all" }, "\u5168\u90E8\u6210\u5458"), /* @__PURE__ */ import_react3.default.createElement("option", { value: "allowlist" }, "\u4EC5\u767D\u540D\u5355")))), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-grid-2" }, form.groupAccess === "allowlist" && /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-label" }, "\u767D\u540D\u5355 Open ID ", /* @__PURE__ */ import_react3.default.createElement(Tip, { text: "\u6BCF\u884C\u6216\u9017\u53F7\u5206\u9694" })), /* @__PURE__ */ import_react3.default.createElement("textarea", { className: "fim-textarea", placeholder: "ou_...", value: form.allowOpenIds, onChange: (e) => set("allowOpenIds", e.target.value), disabled: !app })), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-field", style: form.groupAccess !== "allowlist" ? { gridColumn: "1 / -1" } : void 0 }, /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-label" }, "\u7BA1\u7406\u5458 Open ID ", /* @__PURE__ */ import_react3.default.createElement(Tip, { text: "\u5BA1\u6279\u5361\u7247\u4E0E\u7FA4\u7BA1\u7406\u6307\u4EE4\u6743\u9650\uFF1B\u7559\u7A7A\u5219\u79C1\u804A\u672C\u4EBA\u53EF\u64CD\u4F5C" })), /* @__PURE__ */ import_react3.default.createElement("input", { className: "fim-input", placeholder: "ou_...\uFF08\u591A\u4E2A\u7528\u9017\u53F7\u5206\u9694\uFF09", value: form.managers.replace(/\n/g, ", "), onChange: (e) => set("managers", e.target.value), disabled: !app }))), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-row", style: { gap: 16 } }, /* @__PURE__ */ import_react3.default.createElement("label", { className: "fim-toggle" }, /* @__PURE__ */ import_react3.default.createElement("input", { type: "checkbox", checked: form.reactionEnabled, onChange: (e) => set("reactionEnabled", e.target.checked), disabled: !app }), /* @__PURE__ */ import_react3.default.createElement("span", null, "\u5904\u7406\u4E2D\u8868\u60C5")), form.reactionEnabled && /* @__PURE__ */ import_react3.default.createElement("input", { className: "fim-input", style: { width: 112 }, value: form.reactionEmoji, onChange: (e) => set("reactionEmoji", e.target.value), disabled: !app, "aria-label": "\u8868\u60C5" }), /* @__PURE__ */ import_react3.default.createElement("label", { className: "fim-toggle" }, /* @__PURE__ */ import_react3.default.createElement("input", { type: "checkbox", checked: form.respondToBotMessages, onChange: (e) => set("respondToBotMessages", e.target.checked), disabled: !app }), /* @__PURE__ */ import_react3.default.createElement("span", null, "\u54CD\u5E94\u5176\u4ED6\u673A\u5668\u4EBA"), /* @__PURE__ */ import_react3.default.createElement(Tip, { text: "\u9ED8\u8BA4\u5173\u95ED\uFF0C\u9632\u6B62\u673A\u5668\u4EBA\u4E92\u76F8\u5FAA\u73AF\u89E6\u53D1" }))), dirty && /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-savebar" }, /* @__PURE__ */ import_react3.default.createElement("span", { style: { fontWeight: 560, color: "var(--fim-brand)" } }, "\u5B58\u5728\u672A\u4FDD\u5B58\u4FEE\u6539"), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react3.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm fim-btn-ghost", onClick: () => {
    setForm(toFormState(app));
    setDirty(false);
  } }, "\u653E\u5F03"), /* @__PURE__ */ import_react3.default.createElement("button", { type: "submit", className: "fim-btn fim-btn-sm fim-btn-primary", disabled: busy === "save" }, busy === "save" ? "\u4FDD\u5B58\u4E2D\u2026" : "\u4FDD\u5B58\u7B56\u7565"))))));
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
  const w = avatar?.worker ?? {};
  return {
    pollSec: Math.round((avatar?.pollIntervalMs ?? 3e4) / 1e3),
    debounceSec: Math.round((avatar?.debounceMs ?? 2e4) / 1e3),
    maxWaitSec: Math.round((avatar?.maxWaitMs ?? 9e4) / 1e3),
    workspace: w.workspace ?? "",
    modelKey: w.model?.provider && w.model?.model ? `${w.model.provider}::${w.model.model}` : "",
    permissionPreset: w.permissionPreset ?? "",
    agentPreset: w.agentPreset ?? ""
  };
}
function AvatarView({ connection, snapshot, openSession, onRefresh, onNotify }) {
  const avatar = snapshot?.avatar ?? null;
  const catalogs = snapshot?.catalogs ?? { workspaces: [], models: [], permissionPresets: [], agentPresets: [] };
  const authorized = avatar?.authorized === true;
  const chats = avatar?.chats ?? [];
  const totalPending = chats.reduce((acc, c) => acc + (c.pendingCount || 0), 0);
  const [showAdvanced, setShowAdvanced] = import_react4.default.useState(false);
  const [form, setForm] = import_react4.default.useState(() => toWorkerForm(avatar));
  const [dirty, setDirty] = import_react4.default.useState(false);
  const [showAddGroup, setShowAddGroup] = import_react4.default.useState(false);
  const [groupQuery, setGroupQuery] = import_react4.default.useState("");
  const [candidates, setCandidates] = import_react4.default.useState([]);
  const [kwDrafts, setKwDrafts] = import_react4.default.useState({});
  const [busy, setBusy] = import_react4.default.useState("");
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
      let model = null;
      if (form.modelKey) {
        const [provider, ...rest] = form.modelKey.split("::");
        const m = rest.join("::");
        if (provider && m) model = { provider, model: m };
      }
      await callRpc(connection, "avatar.manage", {
        action: "config",
        pollIntervalMs: Math.max(5, Number(form.pollSec) || 30) * 1e3,
        debounceMs: Math.max(0, Number(form.debounceSec) || 20) * 1e3,
        maxWaitMs: Math.max(10, Number(form.maxWaitSec) || 90) * 1e3,
        worker: {
          workspace: form.workspace.trim() || null,
          model,
          permissionPreset: form.permissionPreset.trim() || null,
          agentPreset: form.agentPreset.trim() || null
        }
      });
      setDirty(false);
      onNotify("ok", "\u5206\u8EAB\u53C2\u6570\u5DF2\u4FDD\u5B58");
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
  const existingIds = new Set(chats.filter((c) => c.chatType === "group").map((c) => c.chatId));
  return /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-stack", style: { gap: 16 } }, /* @__PURE__ */ import_react4.default.createElement("section", { className: "fim-card" }, /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-card-head" }, /* @__PURE__ */ import_react4.default.createElement("h2", { className: "fim-card-title" }, "\u5206\u8EAB\u8F6E\u8BE2", /* @__PURE__ */ import_react4.default.createElement(Tip, { align: "left", text: "\u4EE5\u4E2A\u4EBA\u8EAB\u4EFD\u8F6E\u8BE2\u65B0\u6D88\u606F\u5E76\u9632\u6296\u5408\u6279\u6D3E\u7ED9\u4E13\u5C5E DSH \u4F1A\u8BDD\uFF1B\u56DE\u590D\u7B56\u7565\u7531 feishu-avatar-reply \u6280\u80FD\u9A71\u52A8" })), /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react4.default.createElement(
    StatusChip,
    {
      tone: !authorized ? "idle" : avatar?.enabled ? "ok" : "idle",
      align: "right",
      tip: avatar?.lastCycleAt ? `\u4E0A\u6B21\u8F6E\u8BE2 ${shortClock(avatar.lastCycleAt)}` : "\u5C1A\u672A\u6267\u884C\u8F6E\u8BE2"
    },
    !authorized ? "\u9700\u5148\u6388\u6743\u4E2A\u4EBA\u8EAB\u4EFD" : avatar?.enabled ? "\u503C\u5B88\u4E2D" : "\u5DF2\u6682\u505C"
  ), /* @__PURE__ */ import_react4.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-sm",
      disabled: !authorized || !avatar?.enabled || busy === "poll",
      onClick: () => run("poll", async () => {
        const res = await callRpc(connection, "avatar.manage", { action: "poll" });
        const n = res?.result?.queuedMessages ?? 0;
        onNotify("ok", `\u5DF2\u8F6E\u8BE2 ${res?.result?.polledChats ?? 0} \u4E2A\u4F1A\u8BDD${n ? `\uFF0C\u65B0\u5165\u961F ${n} \u6761` : ""}`);
        await onRefresh();
      })
    },
    busy === "poll" ? "\u8F6E\u8BE2\u4E2D\u2026" : "\u7ACB\u5373\u8F6E\u8BE2"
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
    "\u6D3E\u53D1\u5168\u90E8 (",
    totalPending,
    ")"
  ), /* @__PURE__ */ import_react4.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-sm fim-btn-ghost",
      onClick: () => setShowAdvanced((v) => !v)
    },
    showAdvanced ? "\u6536\u8D77\u53C2\u6570" : "\u8282\u62CD\u4E0E Worker"
  ))), avatar?.lastCycleError && /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-toast", "data-tone": "err" }, /* @__PURE__ */ import_react4.default.createElement("span", null, avatar.lastCycleError)), /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-row", style: { gap: 18 } }, /* @__PURE__ */ import_react4.default.createElement("label", { className: "fim-toggle" }, /* @__PURE__ */ import_react4.default.createElement(
    "input",
    {
      type: "checkbox",
      checked: avatar?.enabled === true,
      disabled: !authorized || busy === "cfg",
      onChange: (e) => toggleConfig({ enabled: e.target.checked }, e.target.checked ? "\u5DF2\u5F00\u542F\u5206\u8EAB\u8F6E\u8BE2" : "\u5DF2\u6682\u505C\u5206\u8EAB\u8F6E\u8BE2")
    }
  ), /* @__PURE__ */ import_react4.default.createElement("span", null, "\u603B\u5F00\u5173")), /* @__PURE__ */ import_react4.default.createElement("label", { className: "fim-toggle" }, /* @__PURE__ */ import_react4.default.createElement(
    "input",
    {
      type: "checkbox",
      checked: avatar?.directEnabled === true,
      disabled: !authorized || busy === "cfg",
      onChange: (e) => toggleConfig({ directEnabled: e.target.checked }, e.target.checked ? "\u5DF2\u5F00\u542F\u6D3B\u8DC3\u79C1\u804A\u76D1\u542C\uFF08\u4ECE\u5F53\u524D\u65F6\u523B\u8D77\uFF09" : "\u5DF2\u5173\u95ED\u79C1\u804A\u76D1\u542C")
    }
  ), /* @__PURE__ */ import_react4.default.createElement("span", null, "\u76D1\u542C\u6D3B\u8DC3\u79C1\u804A"), /* @__PURE__ */ import_react4.default.createElement(Tip, { text: "\u6309\u6700\u8FD1\u6D3B\u8DC3\u65F6\u95F4\u81EA\u52A8\u53D1\u73B0\u79C1\u804A\uFF0C\u4ECE\u5F00\u542F\u65F6\u523B\u8D77\u7B97\uFF1B\u672C\u4EBA\u56DE\u590D\u540E\u81EA\u52A8\u6E05\u79EF\u538B\u4E0D\u62A2\u7B54" })), /* @__PURE__ */ import_react4.default.createElement("label", { className: "fim-toggle" }, /* @__PURE__ */ import_react4.default.createElement(
    "input",
    {
      type: "checkbox",
      checked: avatar?.excludeMuted !== false,
      disabled: !authorized || busy === "cfg",
      onChange: (e) => toggleConfig({ excludeMuted: e.target.checked })
    }
  ), /* @__PURE__ */ import_react4.default.createElement("span", null, "\u8DF3\u8FC7\u514D\u6253\u6270"))), showAdvanced && /* @__PURE__ */ import_react4.default.createElement("form", { className: "fim-drawer", onSubmit: saveAdvanced }, /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-grid-2" }, /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-label" }, "\u8F6E\u8BE2\u95F4\u9694\uFF08\u79D2\uFF09", /* @__PURE__ */ import_react4.default.createElement(Tip, { text: "\u8303\u56F4 5\u2013120 \u79D2\uFF0C\u9ED8\u8BA4 30 \u79D2" })), /* @__PURE__ */ import_react4.default.createElement("input", { className: "fim-input", type: "number", min: "5", max: "120", value: form.pollSec, onChange: (e) => set("pollSec", e.target.value) })), /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-label" }, "\u8FDE\u53D1\u9632\u6296\uFF08\u79D2\uFF09", /* @__PURE__ */ import_react4.default.createElement(Tip, { text: "\u5BF9\u65B9\u8FDE\u53D1\u591A\u6761\u6D88\u606F\u65F6\u5408\u5E76\u4E3A\u4E00\u6279\u6D3E\u53D1\uFF0C\u9ED8\u8BA4 20 \u79D2" })), /* @__PURE__ */ import_react4.default.createElement("input", { className: "fim-input", type: "number", min: "0", max: "60", value: form.debounceSec, onChange: (e) => set("debounceSec", e.target.value) })), /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-label" }, "\u6700\u957F\u5408\u6279\u7B49\u5F85\uFF08\u79D2\uFF09"), /* @__PURE__ */ import_react4.default.createElement("input", { className: "fim-input", type: "number", min: "10", max: "300", value: form.maxWaitSec, onChange: (e) => set("maxWaitSec", e.target.value) })), /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-label" }, "Worker \u6743\u9650\u6863\u4F4D ", /* @__PURE__ */ import_react4.default.createElement(Tip, { text: "\u9009\u62E9\u5BA1\u6279\u6863\u4F4D\u53EF\u5728\u4EE5\u672C\u4EBA\u540D\u4E49\u53D1\u6D88\u606F\u524D\u5148\u7ECF\u786E\u8BA4" })), /* @__PURE__ */ import_react4.default.createElement("select", { className: "fim-select", value: form.permissionPreset, onChange: (e) => set("permissionPreset", e.target.value) }, /* @__PURE__ */ import_react4.default.createElement("option", { value: "" }, "\u8DDF\u968F\u673A\u5668\u4EBA\u9ED8\u8BA4"), (catalogs.permissionPresets ?? []).map((p) => /* @__PURE__ */ import_react4.default.createElement("option", { key: p.value, value: p.value }, p.label || p.value)))), /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-label" }, "Worker \u5DE5\u4F5C\u76EE\u5F55"), /* @__PURE__ */ import_react4.default.createElement("input", { className: "fim-input", list: "fim-avatar-ws", placeholder: "\u8DDF\u968F\u9ED8\u8BA4\u5DE5\u4F5C\u533A", value: form.workspace, onChange: (e) => set("workspace", e.target.value) }), /* @__PURE__ */ import_react4.default.createElement("datalist", { id: "fim-avatar-ws" }, (catalogs.workspaces ?? []).map((w) => {
    const p = w?.path ?? w?.rootPath ?? "";
    return p ? /* @__PURE__ */ import_react4.default.createElement("option", { key: p, value: p }) : null;
  }))), /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-label" }, "Worker \u6A21\u578B"), /* @__PURE__ */ import_react4.default.createElement("select", { className: "fim-select", value: form.modelKey, onChange: (e) => set("modelKey", e.target.value) }, /* @__PURE__ */ import_react4.default.createElement("option", { value: "" }, "\u8DDF\u968F\u9ED8\u8BA4\u6A21\u578B"), (catalogs.models ?? []).map((m) => {
    const provider = m?.provider ?? "";
    const model = m?.model ?? m?.id ?? "";
    if (!provider || !model) return null;
    const key = `${provider}::${model}`;
    return /* @__PURE__ */ import_react4.default.createElement("option", { key, value: key }, m.label || `${provider} / ${model}`);
  })))), dirty && /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-savebar" }, /* @__PURE__ */ import_react4.default.createElement("span", { style: { fontWeight: 560, color: "var(--fim-brand)" } }, "\u53C2\u6570\u672A\u4FDD\u5B58"), /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react4.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm fim-btn-ghost", onClick: () => {
    setForm(toWorkerForm(avatar));
    setDirty(false);
  } }, "\u653E\u5F03"), /* @__PURE__ */ import_react4.default.createElement("button", { type: "submit", className: "fim-btn fim-btn-sm fim-btn-primary", disabled: busy === "save-adv" }, "\u4FDD\u5B58\u53C2\u6570"))))), /* @__PURE__ */ import_react4.default.createElement("section", { className: "fim-card" }, /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-card-head" }, /* @__PURE__ */ import_react4.default.createElement("h2", { className: "fim-card-title" }, "\u76D1\u542C\u5217\u8868", /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-chip" }, chats.length), /* @__PURE__ */ import_react4.default.createElement(Tip, { align: "left", text: "\u7FA4\u804A\u624B\u52A8\u6DFB\u52A0\uFF08\u6700\u591A 20 \u4E2A\uFF09\uFF1B\u79C1\u804A\u5F00\u542F\u4E0A\u65B9\u5F00\u5173\u540E\u81EA\u52A8\u6309\u6D3B\u8DC3\u5EA6\u8DDF\u8E2A" })), /* @__PURE__ */ import_react4.default.createElement(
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
    showAddGroup ? "\u6536\u8D77" : "+ \u6DFB\u52A0\u5173\u6CE8\u7FA4"
  )), showAddGroup && /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-drawer" }, /* @__PURE__ */ import_react4.default.createElement("form", { className: "fim-row", onSubmit: searchGroups }, /* @__PURE__ */ import_react4.default.createElement(
    "input",
    {
      className: "fim-input",
      style: { flex: 1 },
      placeholder: "\u641C\u7D22\u7FA4\u540D\uFF08\u7559\u7A7A\u5217\u6700\u8FD1\u6D3B\u8DC3\u7FA4\uFF09",
      value: groupQuery,
      onChange: (e) => setGroupQuery(e.target.value)
    }
  ), /* @__PURE__ */ import_react4.default.createElement("button", { type: "submit", className: "fim-btn fim-btn-sm", disabled: busy === "discover" }, busy === "discover" ? "\u641C\u7D22\u4E2D\u2026" : "\u641C\u7D22")), candidates.length > 0 && /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-stack", style: { gap: 5, maxHeight: 220, overflow: "auto" } }, candidates.map((g) => {
    const added = existingIds.has(g.chatId);
    return /* @__PURE__ */ import_react4.default.createElement("div", { key: g.chatId, className: "fim-between", style: { padding: "6px 8px", borderRadius: 7, background: "var(--fim-surface)" } }, /* @__PURE__ */ import_react4.default.createElement("div", { style: { minWidth: 0 } }, /* @__PURE__ */ import_react4.default.createElement("strong", null, g.title || g.chatId), /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-muted", style: { marginLeft: 8 } }, /* @__PURE__ */ import_react4.default.createElement("code", null, g.chatId))), /* @__PURE__ */ import_react4.default.createElement(
      "button",
      {
        type: "button",
        className: "fim-btn fim-btn-sm fim-btn-primary",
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
  }))), chats.length === 0 ? /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-muted", style: { padding: "6px 0" } }, "\u6682\u65E0\u76D1\u542C\u4F1A\u8BDD") : /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-stack", style: { gap: 8 } }, chats.map((c) => {
    const isGroup = c.chatType === "group";
    const kwVal = kwDrafts[c.chatId] ?? (c.keywords ?? []).join(", ");
    const kwDirty = isGroup && c.mode === "keyword" && kwVal !== (c.keywords ?? []).join(", ");
    return /* @__PURE__ */ import_react4.default.createElement("div", { key: c.chatId, className: "fim-binding-row" }, /* @__PURE__ */ import_react4.default.createElement("div", { style: { minWidth: 0 } }, /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-row", style: { gap: 6 } }, /* @__PURE__ */ import_react4.default.createElement("strong", { style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, c.title || "\u672A\u547D\u540D\u4F1A\u8BDD"), /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-chip", style: { padding: "1px 7px", fontSize: 11 } }, c.chatType), c.pendingCount > 0 && /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-chip", "data-tone": "brand", style: { padding: "1px 7px", fontSize: 11 } }, "\u5F85\u6D3E\u53D1 ", c.pendingCount)), /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-muted" }, /* @__PURE__ */ import_react4.default.createElement("code", null, c.chatId), c.lastError && /* @__PURE__ */ import_react4.default.createElement("span", { style: { color: "var(--fim-err)", marginLeft: 6 } }, c.lastError))), isGroup ? /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-row", style: { gap: 6 } }, /* @__PURE__ */ import_react4.default.createElement(
      "select",
      {
        className: "fim-select",
        style: { width: 110 },
        value: c.mode,
        onChange: (e) => run(`mode:${c.chatId}`, async () => {
          await callRpc(connection, "avatar.manage", {
            action: "update_group",
            chatId: c.chatId,
            mode: e.target.value
          });
          await onRefresh();
        })
      },
      /* @__PURE__ */ import_react4.default.createElement("option", { value: "mention" }, "\u4EC5 @\u6211"),
      /* @__PURE__ */ import_react4.default.createElement("option", { value: "keyword" }, "\u5173\u952E\u8BCD"),
      /* @__PURE__ */ import_react4.default.createElement("option", { value: "all" }, "\u5168\u90E8\u6D88\u606F")
    ), /* @__PURE__ */ import_react4.default.createElement("label", { className: "fim-toggle", style: { fontSize: 11.5 } }, /* @__PURE__ */ import_react4.default.createElement(
      "input",
      {
        type: "checkbox",
        checked: c.replyToBots === true,
        onChange: (e) => run(`bot:${c.chatId}`, async () => {
          await callRpc(connection, "avatar.manage", {
            action: "update_group",
            chatId: c.chatId,
            replyToBots: e.target.checked
          });
          await onRefresh();
        })
      }
    ), /* @__PURE__ */ import_react4.default.createElement("span", null, "\u542B\u673A\u5668\u4EBA"))) : /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-muted" }, "\u79C1\u804A\u5168\u90E8\u771F\u4EBA\u6D88\u606F"), isGroup && c.mode === "keyword" ? /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-row", style: { gap: 4, flexWrap: "nowrap" } }, /* @__PURE__ */ import_react4.default.createElement(
      "input",
      {
        className: "fim-input",
        placeholder: "\u5173\u952E\u8BCD\uFF0C\u9017\u53F7\u5206\u9694",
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
    )) : /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-muted" }, c.lastDispatchAt ? `\u4E0A\u6B21\u6D3E\u53D1 ${shortClock(c.lastDispatchAt)}` : c.lastPollAt ? `\u5DF2\u67E5 ${shortClock(c.lastPollAt)}` : "\u5F85\u8F6E\u8BE2"), /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-row", style: { justifyContent: "flex-end" } }, c.pendingCount > 0 && /* @__PURE__ */ import_react4.default.createElement(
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
      "\u7ACB\u5373\u5904\u7406"
    ), c.sessionId && typeof openSession === "function" && /* @__PURE__ */ import_react4.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm", onClick: () => openSession(c.sessionId) }, "\u6253\u5F00"), isGroup && /* @__PURE__ */ import_react4.default.createElement(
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
    )));
  }))));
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
  const knownChats = import_react5.default.useMemo(() => {
    const map = /* @__PURE__ */ new Map();
    for (const b of snapshot?.bindings ?? []) {
      map.set(b.chatId, { chatId: b.chatId, title: b.title || b.chatId, chatType: b.chatType });
    }
    for (const c of snapshot?.avatar?.chats ?? []) {
      if (!map.has(c.chatId)) map.set(c.chatId, { chatId: c.chatId, title: c.title || c.chatId, chatType: c.chatType });
    }
    return [...map.values()];
  }, [snapshot?.bindings, snapshot?.avatar?.chats]);
  const boundSkills = app?.boundSkills ?? { default: [], chats: {} };
  const [selected, setSelected] = import_react5.default.useState(null);
  const [skillName, setSkillName] = import_react5.default.useState("");
  const [content, setContent] = import_react5.default.useState("");
  const [loadedSource, setLoadedSource] = import_react5.default.useState("");
  const [confirmDelete, setConfirmDelete] = import_react5.default.useState(false);
  const [bindScope, setBindScope] = import_react5.default.useState("default");
  const [scopeSkills, setScopeSkills] = import_react5.default.useState(boundSkills.default ?? []);
  const [bindDirty, setBindDirty] = import_react5.default.useState(false);
  const [busy, setBusy] = import_react5.default.useState("");
  import_react5.default.useEffect(() => {
    const next = bindScope === "default" ? boundSkills.default ?? [] : boundSkills.chats?.[bindScope] ?? [];
    setScopeSkills(next);
    setBindDirty(false);
  }, [bindScope, app?.boundSkills]);
  const allSkillNames = import_react5.default.useMemo(() => {
    const set = /* @__PURE__ */ new Set([
      ...(skillData.bundled ?? []).map((s) => s.name),
      ...(skillData.custom ?? []).map((s) => s.name)
    ]);
    return [...set].sort();
  }, [skillData.bundled, skillData.custom]);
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
  const openSkill = (name, prefer) => run("read", async () => {
    const res = await callRpc(connection, "skill.manage", { action: "read", name, prefer });
    setSelected({ name, source: res.skill.source, isNew: false });
    setSkillName(res.skill.name);
    setContent(res.skill.content);
    setLoadedSource(res.skill.source);
    setConfirmDelete(false);
  });
  const startNew = () => {
    setSelected({ name: "", source: "custom", isNew: true });
    setSkillName("feishu-custom-workflow");
    setContent(NEW_TEMPLATE("feishu-custom-workflow"));
    setLoadedSource("new");
    setConfirmDelete(false);
  };
  const toggleScopeSkill = (name) => {
    setScopeSkills((prev) => prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]);
    setBindDirty(true);
  };
  const saveScopeBindings = () => run("bind", async () => {
    const payload = bindScope === "default" ? { action: "bind", defaultSkills: scopeSkills } : { action: "bind", chatId: bindScope, chatSkills: scopeSkills };
    await callRpc(connection, "skill.manage", payload);
    setBindDirty(false);
    onNotify("ok", "\u4F18\u5148\u6280\u80FD\u5DF2\u66F4\u65B0");
    await onRefresh();
  });
  return /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-workbench" }, /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-stack", style: { gap: 14 } }, /* @__PURE__ */ import_react5.default.createElement("section", { className: "fim-card", style: { padding: 14, gap: 10 } }, /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-between" }, /* @__PURE__ */ import_react5.default.createElement("span", { className: "fim-section-label" }, "\u5185\u7F6E\u6280\u80FD", /* @__PURE__ */ import_react5.default.createElement(Tip, { align: "left", text: "\u968F\u63D2\u4EF6\u6CE8\u518C\u5230 ctx.skills\uFF1B\u540C\u540D\u81EA\u5B9A\u4E49\u6280\u80FD\u4F1A\u81EA\u52A8\u8986\u76D6\u5185\u7F6E\u7248\u672C" }))), /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-stack", style: { gap: 3 } }, (skillData.bundled ?? []).map((s) => /* @__PURE__ */ import_react5.default.createElement(Tip, { key: s.name, text: s.description, align: "left" }, /* @__PURE__ */ import_react5.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-skill-item",
      "aria-current": selected?.name === s.name && loadedSource === "bundled",
      onClick: () => openSkill(s.name, "bundled")
    },
    /* @__PURE__ */ import_react5.default.createElement("span", { className: "fim-skill-name" }, s.name),
    s.overridden && /* @__PURE__ */ import_react5.default.createElement("span", { className: "fim-chip", "data-tone": "brand", style: { padding: "1px 6px", fontSize: 10.5 } }, "\u5DF2\u8986\u76D6")
  )))), /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-divider" }), /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-between" }, /* @__PURE__ */ import_react5.default.createElement("span", { className: "fim-section-label" }, "\u81EA\u5B9A\u4E49", /* @__PURE__ */ import_react5.default.createElement(Tip, { align: "left", text: `\u4FDD\u5B58\u76EE\u5F55\uFF1A${skillData.customDir}\uFF0C\u4FEE\u6539\u540E\u81EA\u52A8\u70ED\u91CD\u8F7D` })), /* @__PURE__ */ import_react5.default.createElement("button", { type: "button", className: "fim-btn fim-btn-primary fim-btn-sm", onClick: startNew }, "+ \u65B0\u5EFA")), (skillData.custom ?? []).length === 0 ? /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-muted", style: { padding: "2px 4px" } }, "\u6682\u65E0\u81EA\u5B9A\u4E49\u6280\u80FD") : /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-stack", style: { gap: 3 } }, (skillData.custom ?? []).map((s) => /* @__PURE__ */ import_react5.default.createElement(Tip, { key: s.name, text: s.description, align: "left" }, /* @__PURE__ */ import_react5.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-skill-item",
      "aria-current": selected?.name === s.name && loadedSource === "custom",
      onClick: () => openSkill(s.name, "custom")
    },
    /* @__PURE__ */ import_react5.default.createElement("span", { className: "fim-skill-name" }, s.name)
  ))))), /* @__PURE__ */ import_react5.default.createElement("section", { className: "fim-card", style: { padding: 14, gap: 10 } }, /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-between" }, /* @__PURE__ */ import_react5.default.createElement("span", { className: "fim-section-label" }, "\u4F18\u5148\u6280\u80FD", /* @__PURE__ */ import_react5.default.createElement(Tip, { align: "left", text: "\u63D0\u793A Agent \u5728\u5BF9\u5E94\u98DE\u4E66\u4F1A\u8BDD\u91CC\u4F18\u5148\u52A0\u8F7D\u9009\u4E2D\u7684\u6280\u80FD\uFF1B\u652F\u6301\u5168\u5C40\u9ED8\u8BA4\u6216\u6309\u5355\u7FA4\u5355\u72EC\u914D\u7F6E" }))), /* @__PURE__ */ import_react5.default.createElement(
    "select",
    {
      className: "fim-select",
      value: bindScope,
      onChange: (e) => setBindScope(e.target.value),
      disabled: !app,
      "aria-label": "\u7ED1\u5B9A\u8303\u56F4"
    },
    /* @__PURE__ */ import_react5.default.createElement("option", { value: "default" }, "\u5168\u90E8\u98DE\u4E66\u4F1A\u8BDD\uFF08\u5168\u5C40\uFF09"),
    knownChats.map((b) => /* @__PURE__ */ import_react5.default.createElement("option", { key: b.chatId, value: b.chatId }, b.title || b.chatId, " (", b.chatType, ")"))
  ), /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-row", style: { gap: 6 } }, allSkillNames.map((name) => {
    const active = scopeSkills.includes(name);
    return /* @__PURE__ */ import_react5.default.createElement(
      "button",
      {
        key: name,
        type: "button",
        className: "fim-tag",
        "data-active": active,
        disabled: !app,
        onClick: () => toggleScopeSkill(name)
      },
      active ? "\u2713 " : "",
      name
    );
  })), bindDirty && /* @__PURE__ */ import_react5.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-primary fim-btn-sm",
      disabled: !app || busy === "bind",
      onClick: saveScopeBindings
    },
    busy === "bind" ? "\u4FDD\u5B58\u4E2D\u2026" : "\u4FDD\u5B58\u7ED1\u5B9A"
  ))), /* @__PURE__ */ import_react5.default.createElement("section", { className: "fim-card" }, !selected ? /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-stack", style: { alignItems: "center", justifyContent: "center", minHeight: 360, gap: 10 } }, /* @__PURE__ */ import_react5.default.createElement("span", { className: "fim-muted" }, "\u9009\u62E9\u5DE6\u4FA7\u6280\u80FD\u67E5\u770B\u6216\u7F16\u8F91"), /* @__PURE__ */ import_react5.default.createElement("button", { type: "button", className: "fim-btn fim-btn-primary fim-btn-sm", onClick: startNew }, "+ \u65B0\u5EFA\u6280\u80FD")) : /* @__PURE__ */ import_react5.default.createElement(
    "form",
    {
      className: "fim-stack",
      style: { gap: 12 },
      onSubmit: (e) => {
        e.preventDefault();
        const clean = skillName.trim();
        if (!clean) return;
        run("save", async () => {
          await callRpc(connection, "skill.manage", { action: "save", name: clean, content });
          setSelected({ name: clean, source: "custom", isNew: false });
          setLoadedSource("custom");
          onNotify("ok", `${clean} \u5DF2\u4FDD\u5B58\u5E76\u70ED\u91CD\u8F7D`);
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
    ), /* @__PURE__ */ import_react5.default.createElement("span", { className: "fim-chip", "data-tone": loadedSource === "custom" ? "brand" : "idle" }, loadedSource === "new" ? "\u65B0\u5EFA" : loadedSource === "bundled" ? "\u5185\u7F6E\u539F\u6587" : "\u81EA\u5B9A\u4E49")), /* @__PURE__ */ import_react5.default.createElement("div", { className: "fim-row" }, loadedSource === "custom" && !selected.isNew && (!confirmDelete ? /* @__PURE__ */ import_react5.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm fim-btn-danger", onClick: () => setConfirmDelete(true) }, "\u5220\u9664") : /* @__PURE__ */ import_react5.default.createElement(import_react5.default.Fragment, null, /* @__PURE__ */ import_react5.default.createElement(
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
          setContent("");
          onNotify("ok", `\u5DF2\u5220\u9664 ${selected.name}`);
          await onRefresh();
        })
      },
      "\u786E\u8BA4\u5220\u9664"
    ), /* @__PURE__ */ import_react5.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm fim-btn-ghost", onClick: () => setConfirmDelete(false) }, "\u53D6\u6D88"))), /* @__PURE__ */ import_react5.default.createElement("button", { type: "submit", className: "fim-btn fim-btn-sm fim-btn-primary", disabled: busy === "save" }, busy === "save" ? "\u4FDD\u5B58\u4E2D\u2026" : loadedSource === "bundled" ? "\u6D3E\u751F\u8986\u76D6" : "\u4FDD\u5B58"))),
    /* @__PURE__ */ import_react5.default.createElement(
      "textarea",
      {
        className: "fim-editor",
        value: content,
        onChange: (e) => setContent(e.target.value),
        spellCheck: false,
        required: true
      }
    )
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
  { id: "access", label: "\u63A5\u5165" },
  { id: "bot", label: "\u4F1A\u8BDD\u4E0E\u7B56\u7565" },
  { id: "avatar", label: "\u5206\u8EAB" },
  { id: "skills", label: "\u6280\u80FD\u5DE5\u574A" }
];
function ConsoleApp({ connection, openSession }) {
  const [view, setView] = import_react6.default.useState("access");
  const [snapshot, setSnapshot] = import_react6.default.useState(null);
  const [loading, setLoading] = import_react6.default.useState(true);
  const [notice, setNotice] = import_react6.default.useState(null);
  const notify = import_react6.default.useCallback((tone, text) => {
    setNotice({ tone, text });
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
  const botTone = botState === "connected" ? "ok" : botState === "connecting" || botState === "reconnecting" ? "warn" : "idle";
  const userAuthed = snapshot?.userAuth?.authorized === true;
  return /* @__PURE__ */ import_react6.default.createElement("div", { className: "fim-root" }, /* @__PURE__ */ import_react6.default.createElement("style", null, CONSOLE_CSS), /* @__PURE__ */ import_react6.default.createElement("header", { className: "fim-topbar" }, /* @__PURE__ */ import_react6.default.createElement("div", { className: "fim-brand" }, /* @__PURE__ */ import_react6.default.createElement(FeishuIcon, { size: 24 }), /* @__PURE__ */ import_react6.default.createElement("h1", null, "\u98DE\u4E66 IM"), snapshot?.version && /* @__PURE__ */ import_react6.default.createElement("span", { className: "fim-ver" }, "v", snapshot.version)), /* @__PURE__ */ import_react6.default.createElement("nav", { className: "fim-seg", role: "tablist", "aria-label": "\u98DE\u4E66 IM \u4E3B\u9762\u677F" }, VIEWS.map((item) => /* @__PURE__ */ import_react6.default.createElement(
    "button",
    {
      key: item.id,
      type: "button",
      role: "tab",
      className: "fim-seg-btn",
      "aria-selected": view === item.id,
      onClick: () => setView(item.id)
    },
    item.label
  ))), /* @__PURE__ */ import_react6.default.createElement("div", { className: "fim-top-right" }, /* @__PURE__ */ import_react6.default.createElement(
    StatusChip,
    {
      tone: botTone,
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
      title: "\u5237\u65B0\u72B6\u6001"
    },
    loading ? "\u2026" : "\u21BB"
  ))), /* @__PURE__ */ import_react6.default.createElement("main", { className: "fim-main" }, /* @__PURE__ */ import_react6.default.createElement("div", { className: "fim-canvas" }, notice && /* @__PURE__ */ import_react6.default.createElement("div", { className: "fim-toast", "data-tone": notice.tone }, /* @__PURE__ */ import_react6.default.createElement("span", null, notice.text), /* @__PURE__ */ import_react6.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm fim-btn-ghost", onClick: () => setNotice(null) }, "\u2715")), !snapshot && loading ? /* @__PURE__ */ import_react6.default.createElement("div", { className: "fim-card" }, /* @__PURE__ */ import_react6.default.createElement("span", { className: "fim-muted" }, "\u52A0\u8F7D\u4E2D\u2026")) : /* @__PURE__ */ import_react6.default.createElement(import_react6.default.Fragment, null, view === "access" && /* @__PURE__ */ import_react6.default.createElement(AccessView, { connection, snapshot, onRefresh: refresh, onNotify: notify }), view === "bot" && /* @__PURE__ */ import_react6.default.createElement(BotView, { connection, snapshot, openSession, onRefresh: refresh, onNotify: notify }), view === "avatar" && /* @__PURE__ */ import_react6.default.createElement(AvatarView, { connection, snapshot, openSession, onRefresh: refresh, onNotify: notify }), view === "skills" && /* @__PURE__ */ import_react6.default.createElement(SkillsView, { connection, snapshot, onRefresh: refresh, onNotify: notify })))));
}

// client/index.jsx
function createPlugin() {
  return {
    inject: ["slots", "connection", "uiWorkspace"],
    apply(ctx) {
      const connection = ctx.connection;
      if (!connection || typeof connection.rpc?.call !== "function") {
        console.error("[feishu-im] client connection service is missing");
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
          order: 23,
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
