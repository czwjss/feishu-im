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
var import_react5 = __toESM(require("react"), 1);

// client/App.jsx
var import_react4 = __toESM(require("react"), 1);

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
  height: 100%;
  min-height: 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  container-type: inline-size;
  background: var(--dsw-alias-bg-base, #f8f9fb);
  color: var(--dsw-alias-label-primary, #1c1c1e);
  font-size: 13px;
  line-height: 1.5;
}
.fim-root *, .fim-root *::before, .fim-root *::after { box-sizing: border-box; }
.fim-root button, .fim-root input, .fim-root select, .fim-root textarea { font: inherit; }
.fim-root button { cursor: pointer; }
.fim-root button:disabled { opacity: .5; cursor: not-allowed; }
.fim-root a { color: var(--dsw-alias-brand-primary, #3370ff); text-decoration: none; }
.fim-root a:hover { text-decoration: underline; }
.fim-root code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  padding: 1px 5px;
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-2, #f1f3f5);
}

.fim-header {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 12px 20px;
  background: var(--dsw-alias-bg-layer-1, #fff);
  border-bottom: 1px solid var(--dsw-alias-border-l1, #e5e7eb);
}
.fim-brand { display: flex; align-items: center; gap: 10px; }
.fim-brand h1 { margin: 0; font-size: 17px; font-weight: 650; letter-spacing: -.3px; }
.fim-version { font-size: 11px; color: var(--dsw-alias-label-secondary, #6b7280); }
.fim-status-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }

.fim-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 12px;
  border: 1px solid var(--dsw-alias-border-l1, #e5e7eb);
  background: var(--dsw-alias-bg-layer-2, #f7f8fa);
  color: var(--dsw-alias-label-secondary, #6b7280);
}
.fim-pill-dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
.fim-pill[data-tone="ok"] { color: var(--dsw-alias-state-success-primary, #059669); }
.fim-pill[data-tone="warn"] { color: #d97706; }
.fim-pill[data-tone="err"] { color: var(--dsw-alias-state-error-primary, #dc2626); }

.fim-tabs {
  flex: none;
  display: flex;
  gap: 4px;
  padding: 0 16px;
  background: var(--dsw-alias-bg-layer-1, #fff);
  border-bottom: 1px solid var(--dsw-alias-border-l1, #e5e7eb);
}
.fim-tab {
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #6b7280);
  padding: 10px 16px;
  font-weight: 500;
}
.fim-tab[aria-selected="true"] {
  color: var(--dsw-alias-label-primary, #1c1c1e);
  border-bottom-color: var(--dsw-alias-brand-primary, #3370ff);
  font-weight: 650;
}

.fim-main {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 20px;
}
.fim-container {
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
.fim-skills-grid {
  display: grid;
  grid-template-columns: minmax(260px, 340px) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
@container (max-width: 780px) {
  .fim-grid-2, .fim-skills-grid { grid-template-columns: 1fr; }
}

.fim-card {
  min-width: 0;
  padding: 18px 20px;
  border-radius: 12px;
  border: 1px solid var(--dsw-alias-border-l1, #e5e7eb);
  background: var(--dsw-alias-bg-layer-1, #fff);
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.fim-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.fim-card-head h2 { margin: 0; font-size: 15px; font-weight: 650; }
.fim-muted { color: var(--dsw-alias-label-secondary, #6b7280); font-size: 12px; }
.fim-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.fim-stack { display: flex; flex-direction: column; gap: 10px; }

.fim-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.fim-field > label { font-size: 12px; font-weight: 500; color: var(--dsw-alias-label-secondary, #6b7280); }
.fim-input, .fim-select, .fim-textarea {
  width: 100%;
  min-width: 0;
  padding: 7px 10px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2, #d1d5db);
  background: var(--dsw-alias-bg-base, #fff);
  color: var(--dsw-alias-label-primary, #1c1c1e);
}
.fim-textarea {
  resize: vertical;
  min-height: 84px;
}
.fim-editor {
  width: 100%;
  min-height: 320px;
  padding: 12px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2, #d1d5db);
  background: var(--dsw-alias-bg-base, #fafbfc);
  color: var(--dsw-alias-label-primary, #1c1c1e);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.55;
  resize: vertical;
}
.fim-check {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  user-select: none;
}
.fim-check input { width: 15px; height: 15px; accent-color: var(--dsw-alias-brand-primary, #3370ff); }

.fim-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 13px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l2, #d1d5db);
  background: var(--dsw-alias-bg-layer-1, #fff);
  color: var(--dsw-alias-label-primary, #1c1c1e);
  font-weight: 500;
  white-space: nowrap;
}
.fim-btn:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2, #f3f4f6); }
.fim-btn-primary {
  border-color: transparent;
  background: var(--dsw-alias-brand-primary, #3370ff);
  color: #fff;
}
.fim-btn-primary:hover:not(:disabled) { opacity: .92; background: var(--dsw-alias-brand-primary, #3370ff); }
.fim-btn-danger {
  border-color: var(--dsw-alias-state-error-primary, #dc2626);
  color: var(--dsw-alias-state-error-primary, #dc2626);
  background: transparent;
}
.fim-btn-sm { padding: 4px 10px; font-size: 12px; }

.fim-facts {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  gap: 6px 12px;
  margin: 0;
  font-size: 12.5px;
}
.fim-facts dt { color: var(--dsw-alias-label-secondary, #6b7280); }
.fim-facts dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }

.fim-qr-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 16px;
  border-radius: 10px;
  border: 1px dashed var(--dsw-alias-border-l2, #d1d5db);
  background: var(--dsw-alias-bg-layer-2, #f7f8fa);
  text-align: center;
}
.fim-qr-box img {
  width: 210px;
  height: 210px;
  border-radius: 8px;
  background: #fff;
  padding: 6px;
}

.fim-alert {
  padding: 10px 14px;
  border-radius: 9px;
  font-size: 12.5px;
  border: 1px solid var(--dsw-alias-border-l1, #e5e7eb);
  background: var(--dsw-alias-bg-layer-1, #fff);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.fim-alert[data-tone="err"] {
  border-color: var(--dsw-alias-state-error-primary, #dc2626);
  color: var(--dsw-alias-state-error-primary, #dc2626);
}
.fim-alert[data-tone="ok"] {
  border-color: var(--dsw-alias-state-success-primary, #059669);
  color: var(--dsw-alias-state-success-primary, #059669);
}

.fim-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.fim-table th, .fim-table td {
  text-align: left;
  padding: 10px 8px;
  border-bottom: 1px solid var(--dsw-alias-border-l1, #e5e7eb);
  vertical-align: middle;
}
.fim-table th {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--dsw-alias-label-secondary, #6b7280);
}
.fim-table tr:last-child td { border-bottom: 0; }

.fim-list-item {
  width: 100%;
  text-align: left;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--dsw-alias-border-l1, #e5e7eb);
  background: transparent;
  color: inherit;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.fim-list-item:hover { background: var(--dsw-alias-bg-layer-2, #f7f8fa); }
.fim-list-item[aria-current="true"] {
  border-color: var(--dsw-alias-brand-primary, #3370ff);
  background: var(--dsw-alias-bg-layer-2, #f7f8fa);
}
.fim-badge {
  display: inline-block;
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--dsw-alias-bg-layer-2, #eef2ff);
  color: var(--dsw-alias-brand-primary, #3370ff);
}
.fim-divider {
  height: 1px;
  background: var(--dsw-alias-border-l1, #e5e7eb);
  margin: 2px 0;
}
`;

// client/AccessView.jsx
var import_react = __toESM(require("react"), 1);
function formatTime(msOrIso) {
  if (!msOrIso) return "\u2014";
  const d = new Date(msOrIso);
  return Number.isNaN(d.getTime()) ? String(msOrIso) : d.toLocaleString();
}
function AccessView({ connection, snapshot, onRefresh, onNotify }) {
  const app = snapshot?.app ?? null;
  const presets = snapshot?.presets?.items ?? [];
  const [brand, setBrand] = import_react.default.useState(app?.brand ?? "feishu");
  const [preset, setPreset] = import_react.default.useState("all");
  const [includeSendAsUser, setIncludeSendAsUser] = import_react.default.useState(true);
  const [reg, setReg] = import_react.default.useState(snapshot?.registration ?? { state: "idle" });
  const [showManual, setShowManual] = import_react.default.useState(false);
  const [manualAppId, setManualAppId] = import_react.default.useState(app?.appId ?? "");
  const [manualSecret, setManualSecret] = import_react.default.useState("");
  const [confirmClear, setConfirmClear] = import_react.default.useState(false);
  const [health, setHealth] = import_react.default.useState(null);
  const [busy, setBusy] = import_react.default.useState("");
  const [userAuth, setUserAuth] = import_react.default.useState(snapshot?.userAuth ?? { authorized: false, login: { state: "idle" } });
  const [userPreset, setUserPreset] = import_react.default.useState("all");
  const [userSendAsUser, setUserSendAsUser] = import_react.default.useState(true);
  const [extraScopes, setExtraScopes] = import_react.default.useState("");
  import_react.default.useEffect(() => {
    if (snapshot?.registration) setReg(snapshot.registration);
    if (snapshot?.userAuth) setUserAuth(snapshot.userAuth);
    if (snapshot?.app?.appId && !manualAppId) setManualAppId(snapshot.app.appId);
    if (snapshot?.app?.brand) setBrand(snapshot.app.brand);
  }, [snapshot]);
  import_react.default.useEffect(() => {
    if (reg?.state !== "pending") return void 0;
    const timer = setInterval(async () => {
      try {
        const res = await callRpc(connection, "app.register", { action: "poll" });
        if (res?.registration) setReg(res.registration);
        if (res?.registration?.state === "succeeded") {
          onNotify("ok", `\u5E94\u7528 ${res.registration.appId} \u63A5\u5165\u6210\u529F\uFF0C\u5DF2\u81EA\u52A8\u8FDE\u63A5\u673A\u5668\u4EBA`);
          onRefresh();
        } else if (res?.registration?.state === "failed") {
          onNotify("err", `\u5E94\u7528\u63A5\u5165\u5931\u8D25\uFF1A${res.registration.error || "\u672A\u77E5\u9519\u8BEF"}`);
        }
      } catch {
      }
    }, 2e3);
    return () => clearInterval(timer);
  }, [reg?.state, connection, onNotify, onRefresh]);
  import_react.default.useEffect(() => {
    if (userAuth?.login?.state !== "pending") return void 0;
    const timer = setInterval(async () => {
      try {
        const res = await callRpc(connection, "user.auth", { action: "poll" });
        if (res?.userAuth) setUserAuth(res.userAuth);
        if (res?.userAuth?.login?.state === "succeeded") {
          onNotify("ok", `\u7528\u6237\u8EAB\u4EFD\u6388\u6743\u6210\u529F\uFF1A${res.userAuth.user?.name || "\u5DF2\u6388\u6743"}`);
          onRefresh();
        } else if (["failed", "denied", "expired"].includes(res?.userAuth?.login?.state)) {
          onNotify("err", res.userAuth.login.error || "\u7528\u6237\u6388\u6743\u672A\u5B8C\u6210");
        }
      } catch {
      }
    }, 2e3);
    return () => clearInterval(timer);
  }, [userAuth?.login?.state, connection, onNotify, onRefresh]);
  const runAction = async (key, fn) => {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      onNotify("err", err?.message || String(err));
    } finally {
      setBusy("");
    }
  };
  const beginAppRegister = (upgradeExisting) => runAction("reg", async () => {
    const res = await callRpc(connection, "app.register", {
      action: "begin",
      brand,
      preset,
      includeSendAsUser,
      ...upgradeExisting && app?.appId ? { appId: app.appId } : {}
    });
    setReg(res.registration);
  });
  const cancelAppRegister = () => runAction("reg-cancel", async () => {
    const res = await callRpc(connection, "app.register", { action: "cancel" });
    setReg(res.registration);
  });
  const saveManualApp = (e) => {
    e.preventDefault();
    runAction("manual", async () => {
      await callRpc(connection, "app.update", {
        appId: manualAppId.trim(),
        ...manualSecret.trim() ? { appSecret: manualSecret.trim() } : {},
        brand
      });
      setManualSecret("");
      setShowManual(false);
      onNotify("ok", "\u98DE\u4E66\u5E94\u7528\u51ED\u8BC1\u5DF2\u4FDD\u5B58");
      await onRefresh();
    });
  };
  const clearApp = () => runAction("clear", async () => {
    await callRpc(connection, "app.update", { clear: true });
    setConfirmClear(false);
    setHealth(null);
    onNotify("ok", "\u5DF2\u6E05\u9664\u5E94\u7528\u914D\u7F6E\u4E0E\u7528\u6237\u6388\u6743");
    await onRefresh();
  });
  const checkHealth = () => runAction("health", async () => {
    const res = await callRpc(connection, "app.health", { includeSendAsUser });
    setHealth(res);
    onNotify(res.apiOk ? "ok" : "err", res.apiOk ? "\u5E94\u7528\u51ED\u8BC1\u4E0E\u98DE\u4E66 OpenAPI \u8FDE\u901A\u6B63\u5E38" : res.apiError || "\u5E94\u7528\u672A\u914D\u7F6E\u5B8C\u6574");
    if (res.apiOk) await onRefresh();
  });
  const beginUserAuth = () => runAction("user-begin", async () => {
    const extras = extraScopes.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
    const res = await callRpc(connection, "user.auth", {
      action: "begin",
      preset: userPreset,
      includeSendAsUser: userSendAsUser,
      extraScopes: extras
    });
    setUserAuth(res.userAuth);
  });
  const cancelUserAuth = () => runAction("user-cancel", async () => {
    const res = await callRpc(connection, "user.auth", { action: "cancel" });
    setUserAuth(res.userAuth);
  });
  const refreshUserToken = () => runAction("user-refresh", async () => {
    const res = await callRpc(connection, "user.auth", { action: "refresh" });
    setUserAuth(res.userAuth);
    onNotify("ok", "\u7528\u6237 Token \u5DF2\u5237\u65B0");
  });
  const revokeUserAuth = () => runAction("user-revoke", async () => {
    const res = await callRpc(connection, "user.auth", { action: "revoke" });
    setUserAuth(res.userAuth);
    onNotify("ok", "\u5DF2\u64A4\u9500\u4E2A\u4EBA\u7528\u6237\u6388\u6743");
    await onRefresh();
  });
  const launcherUrls = health?.launcherUrls ?? snapshot?.launcherUrls ?? null;
  return /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-grid-2" }, /* @__PURE__ */ import_react.default.createElement("section", { className: "fim-card" }, /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-card-head" }, /* @__PURE__ */ import_react.default.createElement("div", null, /* @__PURE__ */ import_react.default.createElement("h2", null, "\u98DE\u4E66\u5E94\u7528\u63A5\u5165"), /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-muted" }, "\u5355\u4E00\u5E94\u7528\u627F\u8F7D\u673A\u5668\u4EBA\u901A\u9053\u4E0E 21 \u57DF OpenAPI \u80FD\u529B\uFF08\u76EE\u5F55\u7248\u672C ", snapshot?.presets?.catalogVersion || "\u2014", "\uFF09")), /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-pill", "data-tone": app ? "ok" : "idle" }, /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-pill-dot" }), app ? "\u5DF2\u63A5\u5165" : "\u672A\u914D\u7F6E")), app && /* @__PURE__ */ import_react.default.createElement("dl", { className: "fim-facts" }, /* @__PURE__ */ import_react.default.createElement("dt", null, "App ID"), /* @__PURE__ */ import_react.default.createElement("dd", null, /* @__PURE__ */ import_react.default.createElement("code", null, app.appId)), /* @__PURE__ */ import_react.default.createElement("dt", null, "\u73AF\u5883"), /* @__PURE__ */ import_react.default.createElement("dd", null, app.brand === "lark" ? "Lark \u56FD\u9645\u7248" : "\u98DE\u4E66\u4E2D\u56FD\u7248"), /* @__PURE__ */ import_react.default.createElement("dt", null, "\u673A\u5668\u4EBA\u540D\u79F0"), /* @__PURE__ */ import_react.default.createElement("dd", null, app.botName || snapshot?.bot?.botName || "\u2014"), /* @__PURE__ */ import_react.default.createElement("dt", null, "\u5E94\u7528\u5BC6\u94A5"), /* @__PURE__ */ import_react.default.createElement("dd", null, snapshot?.hasSecret ? "\u5DF2\u52A0\u5BC6\u5B58\u5165 DSH Credentials" : "\u7F3A\u5C11\u5BC6\u94A5\uFF0C\u8BF7\u91CD\u65B0\u63A5\u5165\u6216\u624B\u52A8\u586B\u5199")), /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-stack" }, /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-grid-2" }, /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react.default.createElement("label", null, "\u5F00\u653E\u5E73\u53F0\u73AF\u5883"), /* @__PURE__ */ import_react.default.createElement("select", { className: "fim-select", value: brand, onChange: (e) => setBrand(e.target.value) }, /* @__PURE__ */ import_react.default.createElement("option", { value: "feishu" }, "\u98DE\u4E66\u4E2D\u56FD (open.feishu.cn)"), /* @__PURE__ */ import_react.default.createElement("option", { value: "lark" }, "Lark \u56FD\u9645 (open.larksuite.com)"))), /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react.default.createElement("label", null, "\u6743\u9650\u9884\u8BBE\u6863\u4F4D"), /* @__PURE__ */ import_react.default.createElement("select", { className: "fim-select", value: preset, onChange: (e) => setPreset(e.target.value) }, presets.map((p) => /* @__PURE__ */ import_react.default.createElement("option", { key: p.id, value: p.id }, p.label, "\uFF08\u79DF\u6237 ", p.tenantScopes, " / \u7528\u6237 ", includeSendAsUser ? p.userScopes : p.userScopesWithoutSendAsUser, "\uFF09"))))), /* @__PURE__ */ import_react.default.createElement("label", { className: "fim-check" }, /* @__PURE__ */ import_react.default.createElement(
    "input",
    {
      type: "checkbox",
      checked: includeSendAsUser,
      onChange: (e) => setIncludeSendAsUser(e.target.checked)
    }
  ), /* @__PURE__ */ import_react.default.createElement("span", null, "\u5305\u542B\u4EE5\u4E2A\u4EBA\u8EAB\u4EFD\u53D1\u6D88\u606F\u6743\u9650 ", /* @__PURE__ */ import_react.default.createElement("code", null, "im:message.send_as_user"))), /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-primary",
      disabled: busy === "reg",
      onClick: () => beginAppRegister(false)
    },
    busy === "reg" ? "\u751F\u6210\u4E8C\u7EF4\u7801\u4E2D\u2026" : app ? "\u626B\u7801\u521B\u5EFA\u65B0\u5E94\u7528" : "\u626B\u7801\u4E00\u952E\u521B\u5EFA\u5E94\u7528"
  ), app && /* @__PURE__ */ import_react.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn",
      disabled: busy === "reg",
      onClick: () => beginAppRegister(true)
    },
    "\u626B\u7801\u5347\u7EA7\u5F53\u524D\u5E94\u7528\u6743\u9650"
  ), /* @__PURE__ */ import_react.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn",
      onClick: () => setShowManual((v) => !v)
    },
    showManual ? "\u6536\u8D77\u624B\u52A8\u914D\u7F6E" : "\u624B\u52A8\u586B\u5199\u51ED\u8BC1"
  ))), reg?.state === "pending" && /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-qr-box" }, /* @__PURE__ */ import_react.default.createElement("strong", null, "\u8BF7\u4F7F\u7528\u98DE\u4E66\u626B\u7801\u786E\u8BA4\u521B\u5EFA/\u5F00\u901A\u6743\u9650"), reg.qrDataUrl && /* @__PURE__ */ import_react.default.createElement("img", { src: reg.qrDataUrl, alt: "\u98DE\u4E66\u5E94\u7528\u626B\u7801\u63A5\u5165\u4E8C\u7EF4\u7801" }), /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-muted" }, "\u72B6\u6001\uFF1A", reg.statusHint || "waiting_scan", reg.addonsSummary ? ` \xB7 \u79DF\u6237\u6743\u9650 ${reg.addonsSummary.tenantScopes} \xB7 \u7528\u6237\u6743\u9650 ${reg.addonsSummary.userScopes}` : ""), /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-row" }, reg.qrUrl && /* @__PURE__ */ import_react.default.createElement("a", { className: "fim-btn fim-btn-sm", href: reg.qrUrl, target: "_blank", rel: "noreferrer" }, "\u6D4F\u89C8\u5668\u6253\u5F00\u6388\u6743\u9875"), /* @__PURE__ */ import_react.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm", onClick: cancelAppRegister }, "\u53D6\u6D88\u626B\u7801"))), showManual && /* @__PURE__ */ import_react.default.createElement("form", { className: "fim-stack", onSubmit: saveManualApp }, /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-divider" }), /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react.default.createElement("label", null, "App ID"), /* @__PURE__ */ import_react.default.createElement(
    "input",
    {
      className: "fim-input",
      placeholder: "cli_xxxxxxxxxxxxxxxx",
      value: manualAppId,
      onChange: (e) => setManualAppId(e.target.value),
      required: true
    }
  )), /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react.default.createElement("label", null, "App Secret\uFF08\u7559\u7A7A\u8868\u793A\u4FDD\u7559\u5F53\u524D\u5BC6\u94A5\uFF09"), /* @__PURE__ */ import_react.default.createElement(
    "input",
    {
      className: "fim-input",
      type: "password",
      placeholder: "\u8F93\u5165\u5E94\u7528 App Secret",
      value: manualSecret,
      onChange: (e) => setManualSecret(e.target.value)
    }
  )), /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react.default.createElement("button", { type: "submit", className: "fim-btn fim-btn-primary", disabled: busy === "manual" }, busy === "manual" ? "\u4FDD\u5B58\u4E2D\u2026" : "\u4FDD\u5B58\u51ED\u8BC1\u5E76\u8FDE\u63A5"))), app && /* @__PURE__ */ import_react.default.createElement(import_react.default.Fragment, null, /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-divider" }), /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn",
      disabled: busy === "health",
      onClick: checkHealth
    },
    busy === "health" ? "\u68C0\u67E5\u4E2D\u2026" : "\u5065\u5EB7\u68C0\u67E5"
  ), launcherUrls?.all && /* @__PURE__ */ import_react.default.createElement("a", { className: "fim-btn", href: launcherUrls.all, target: "_blank", rel: "noreferrer" }, "\u4E00\u952E\u5F00\u901A\u5168\u91CF\u6743\u9650"), launcherUrls?.core && /* @__PURE__ */ import_react.default.createElement("a", { className: "fim-btn", href: launcherUrls.core, target: "_blank", rel: "noreferrer" }, "\u4E00\u952E\u5F00\u901A\u6838\u5FC3\u6743\u9650"), !confirmClear ? /* @__PURE__ */ import_react.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-danger",
      onClick: () => setConfirmClear(true)
    },
    "\u89E3\u7ED1\u5E94\u7528"
  ) : /* @__PURE__ */ import_react.default.createElement(import_react.default.Fragment, null, /* @__PURE__ */ import_react.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-danger",
      disabled: busy === "clear",
      onClick: clearApp
    },
    "\u786E\u8BA4\u6E05\u9664\u5E94\u7528\u4E0E\u7528\u6237\u51ED\u8BC1"
  ), /* @__PURE__ */ import_react.default.createElement("button", { type: "button", className: "fim-btn", onClick: () => setConfirmClear(false) }, "\u53D6\u6D88"))), health && /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-alert", "data-tone": health.apiOk ? "ok" : "err" }, /* @__PURE__ */ import_react.default.createElement("span", null, health.apiOk ? `API \u8FDE\u901A\u6B63\u5E38\uFF08Bot: ${health.botInfo?.app_name || app.botName || app.appId}\uFF09` : `API \u68C0\u67E5\u5931\u8D25\uFF1A${health.apiError || "\u8BF7\u68C0\u67E5\u51ED\u8BC1\u6216\u7F51\u7EDC"}`)))), /* @__PURE__ */ import_react.default.createElement("section", { className: "fim-card" }, /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-card-head" }, /* @__PURE__ */ import_react.default.createElement("div", null, /* @__PURE__ */ import_react.default.createElement("h2", null, "\u4E2A\u4EBA\u7528\u6237\u8EAB\u4EFD\u6388\u6743"), /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-muted" }, "\u590D\u7528\u540C\u4E00\u5E94\u7528\u7684 OAuth v3 Device Flow\uFF0C\u4F9B\u641C\u7D22\u6D88\u606F\u3001\u8BFB\u5199\u4E91\u6587\u6863\u3001\u7BA1\u7406\u65E5\u5386\u4EFB\u52A1\u7B49\u7528\u6237\u89C6\u89D2\u8C03\u7528")), /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-pill", "data-tone": userAuth?.authorized ? "ok" : "idle" }, /* @__PURE__ */ import_react.default.createElement("span", { className: "fim-pill-dot" }), userAuth?.authorized ? "\u5DF2\u6388\u6743" : "\u672A\u6388\u6743")), userAuth?.authorized ? /* @__PURE__ */ import_react.default.createElement("dl", { className: "fim-facts" }, /* @__PURE__ */ import_react.default.createElement("dt", null, "\u5F53\u524D\u7528\u6237"), /* @__PURE__ */ import_react.default.createElement("dd", null, userAuth.user?.name || "\u2014", " ", userAuth.user?.email ? `(${userAuth.user.email})` : ""), /* @__PURE__ */ import_react.default.createElement("dt", null, "Open ID"), /* @__PURE__ */ import_react.default.createElement("dd", null, /* @__PURE__ */ import_react.default.createElement("code", null, userAuth.user?.openId || "\u2014")), /* @__PURE__ */ import_react.default.createElement("dt", null, "\u5DF2\u6388\u6743\u9650"), /* @__PURE__ */ import_react.default.createElement("dd", null, userAuth.grantedScopeCount ?? 0, " \u9879\uFF08\u542B offline_access \u81EA\u52A8\u4FDD\u6D3B\uFF09"), /* @__PURE__ */ import_react.default.createElement("dt", null, "\u6388\u6743\u65F6\u95F4"), /* @__PURE__ */ import_react.default.createElement("dd", null, formatTime(userAuth.authorizedAt)), /* @__PURE__ */ import_react.default.createElement("dt", null, "Access \u8FC7\u671F"), /* @__PURE__ */ import_react.default.createElement("dd", null, formatTime(userAuth.accessTokenExpiresAt)), /* @__PURE__ */ import_react.default.createElement("dt", null, "Refresh \u8FC7\u671F"), /* @__PURE__ */ import_react.default.createElement("dd", null, formatTime(userAuth.refreshTokenExpiresAt))) : /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-muted" }, app ? "\u5C1A\u672A\u5B8C\u6210\u4E2A\u4EBA\u8EAB\u4EFD\u6388\u6743\u3002\u5DE5\u5177\u9047\u5230\u9700\u7528\u6237\u8EAB\u4EFD\u7684\u8C03\u7528\u65F6\u4F1A\u5F15\u5BFC\u81F3\u6B64\u626B\u7801\u6388\u6743\u3002" : "\u8BF7\u5148\u5728\u5DE6\u4FA7\u5B8C\u6210\u98DE\u4E66\u5E94\u7528\u63A5\u5165\u3002"), /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-stack" }, /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react.default.createElement("label", null, "\u6388\u6743\u6743\u9650\u96C6"), /* @__PURE__ */ import_react.default.createElement(
    "select",
    {
      className: "fim-select",
      value: userPreset,
      onChange: (e) => setUserPreset(e.target.value),
      disabled: !app
    },
    presets.map((p) => /* @__PURE__ */ import_react.default.createElement("option", { key: p.id, value: p.id }, p.label, "\uFF08", userSendAsUser ? p.userScopes : p.userScopesWithoutSendAsUser, " \u9879\u7528\u6237\u6743\u9650\uFF09"))
  )), /* @__PURE__ */ import_react.default.createElement("label", { className: "fim-check" }, /* @__PURE__ */ import_react.default.createElement(
    "input",
    {
      type: "checkbox",
      checked: userSendAsUser,
      onChange: (e) => setUserSendAsUser(e.target.checked),
      disabled: !app
    }
  ), /* @__PURE__ */ import_react.default.createElement("span", null, "\u8BF7\u6C42 ", /* @__PURE__ */ import_react.default.createElement("code", null, "im:message.send_as_user"), "\uFF08\u5141\u8BB8\u4EE5\u4E2A\u4EBA\u8EAB\u4EFD\u53D1\u9001\u6D88\u606F\uFF09")), /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react.default.createElement("label", null, "\u989D\u5916\u589E\u91CF\u6743\u9650\uFF08\u53EF\u9009\uFF0C\u9017\u53F7\u6216\u7A7A\u683C\u5206\u9694\uFF09"), /* @__PURE__ */ import_react.default.createElement(
    "input",
    {
      className: "fim-input",
      placeholder: "\u4F8B\u5982: calendar:calendar:readonly task:task:read",
      value: extraScopes,
      onChange: (e) => setExtraScopes(e.target.value),
      disabled: !app
    }
  )), /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-primary",
      disabled: !app || busy === "user-begin",
      onClick: beginUserAuth
    },
    busy === "user-begin" ? "\u53D1\u8D77\u6388\u6743\u4E2D\u2026" : userAuth?.authorized ? "\u91CD\u65B0\u626B\u7801 / \u589E\u91CF\u8865\u7B7E" : "\u626B\u7801\u6388\u6743\u4E2A\u4EBA\u8EAB\u4EFD"
  ), userAuth?.authorized && /* @__PURE__ */ import_react.default.createElement(import_react.default.Fragment, null, /* @__PURE__ */ import_react.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn",
      disabled: busy === "user-refresh",
      onClick: refreshUserToken
    },
    busy === "user-refresh" ? "\u5237\u65B0\u4E2D\u2026" : "\u5237\u65B0 Token"
  ), /* @__PURE__ */ import_react.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-danger",
      disabled: busy === "user-revoke",
      onClick: revokeUserAuth
    },
    "\u64A4\u9500\u6388\u6743"
  )))), userAuth?.login?.state === "pending" && /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-qr-box" }, /* @__PURE__ */ import_react.default.createElement("strong", null, "\u8BF7\u4F7F\u7528\u98DE\u4E66\u626B\u7801\u5B8C\u6210\u4E2A\u4EBA\u8EAB\u4EFD\u6388\u6743"), userAuth.login.qrDataUrl && /* @__PURE__ */ import_react.default.createElement("img", { src: userAuth.login.qrDataUrl, alt: "\u7528\u6237\u8EAB\u4EFD\u6388\u6743\u4E8C\u7EF4\u7801" }), userAuth.login.userCode && /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-muted" }, "\u786E\u8BA4\u7801\uFF1A", /* @__PURE__ */ import_react.default.createElement("code", null, userAuth.login.userCode)), /* @__PURE__ */ import_react.default.createElement("div", { className: "fim-row" }, userAuth.login.qrUrl && /* @__PURE__ */ import_react.default.createElement("a", { className: "fim-btn fim-btn-sm", href: userAuth.login.qrUrl, target: "_blank", rel: "noreferrer" }, "\u6D4F\u89C8\u5668\u6253\u5F00\u6388\u6743\u9875"), /* @__PURE__ */ import_react.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm", onClick: cancelUserAuth }, "\u53D6\u6D88")))));
}

// client/BotView.jsx
var import_react2 = __toESM(require("react"), 1);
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
function parseIdLines(text) {
  return [...new Set(String(text ?? "").split(/[\r\n,\s]+/).map((s) => s.trim()).filter(Boolean))];
}
function botStateTone(state) {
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
  const [form, setForm] = import_react2.default.useState(() => toFormState(app));
  const [dirty, setDirty] = import_react2.default.useState(false);
  const [busy, setBusy] = import_react2.default.useState("");
  const [newChatId, setNewChatId] = import_react2.default.useState("");
  const [newSessionId, setNewSessionId] = import_react2.default.useState("");
  const [newChatType, setNewChatType] = import_react2.default.useState("group");
  const [workspaceDrafts, setWorkspaceDrafts] = import_react2.default.useState({});
  import_react2.default.useEffect(() => {
    if (!dirty) {
      setForm(toFormState(app));
    }
  }, [app, dirty]);
  const setField = (key, val) => {
    setForm((prev) => ({ ...prev, [key]: val }));
    setDirty(true);
  };
  const runAction = async (key, fn) => {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      onNotify("err", err?.message || String(err));
    } finally {
      setBusy("");
    }
  };
  const savePolicy = (e) => {
    e.preventDefault();
    if (!app) {
      onNotify("err", "\u8BF7\u5148\u5728\u201C\u63A5\u5165\u4E0E\u6388\u6743\u201D\u5B8C\u6210\u98DE\u4E66\u5E94\u7528\u63A5\u5165");
      return;
    }
    runAction("save", async () => {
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
          allowOpenIds: parseIdLines(form.allowOpenIds),
          managers: parseIdLines(form.managers)
        }
      });
      setDirty(false);
      onNotify("ok", "\u673A\u5668\u4EBA\u914D\u7F6E\u5DF2\u4FDD\u5B58");
      await onRefresh();
    });
  };
  const reconnect = () => runAction("reconnect", async () => {
    await callRpc(connection, "app.reconnect", {});
    onNotify("ok", "\u5DF2\u53D1\u8D77\u91CD\u8FDE");
    await onRefresh();
  });
  const bindChat = (chatId, sessionId, chatType) => runAction(`bind:${chatId}`, async () => {
    await callRpc(connection, "binding.set", {
      action: "bind",
      chatId,
      sessionId,
      ...chatType ? { chatType } : {}
    });
    onNotify("ok", "\u4F1A\u8BDD\u7ED1\u5B9A\u5DF2\u66F4\u65B0");
    await onRefresh();
  });
  const unbindChat = (chatId) => runAction(`unbind:${chatId}`, async () => {
    await callRpc(connection, "binding.set", { action: "unbind", chatId });
    onNotify("ok", "\u5DF2\u89E3\u9664\u4F1A\u8BDD\u7ED1\u5B9A");
    await onRefresh();
  });
  const saveNextWorkspace = (chatId) => runAction(`ws:${chatId}`, async () => {
    const val = workspaceDrafts[chatId] ?? "";
    await callRpc(connection, "binding.set", { action: "workspace", chatId, workspace: val.trim() || null });
    onNotify("ok", "\u4E0B\u6B21\u65B0\u5EFA\u4F1A\u8BDD\u7684\u5DE5\u4F5C\u76EE\u5F55\u5DF2\u66F4\u65B0");
    await onRefresh();
  });
  const addManualBinding = (e) => {
    e.preventDefault();
    if (!newChatId.trim() || !newSessionId.trim()) return;
    runAction("bind-new", async () => {
      await callRpc(connection, "binding.set", {
        action: "bind",
        chatId: newChatId.trim(),
        sessionId: newSessionId.trim(),
        chatType: newChatType
      });
      setNewChatId("");
      setNewSessionId("");
      onNotify("ok", "\u5DF2\u6DFB\u52A0\u4F1A\u8BDD\u7ED1\u5B9A");
      await onRefresh();
    });
  };
  const sessionMap = import_react2.default.useMemo(() => {
    const m = /* @__PURE__ */ new Map();
    for (const s of catalogs.sessions ?? []) {
      const id = s?.sessionId ?? s?.id;
      if (id) m.set(id, s);
    }
    return m;
  }, [catalogs.sessions]);
  return /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-stack" }, /* @__PURE__ */ import_react2.default.createElement("section", { className: "fim-card" }, /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-card-head" }, /* @__PURE__ */ import_react2.default.createElement("div", null, /* @__PURE__ */ import_react2.default.createElement("h2", null, "\u673A\u5668\u4EBA\u8FDE\u63A5\u4E0E\u7B56\u7565"), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-muted" }, "\u901A\u9053\u72B6\u6001\uFF1A", bot.state, " \xB7 \u8FDB\u884C\u4E2D\u8F6E\u6B21\uFF1A", bot.activeTurns ?? 0, " \xB7 \u5F85\u5904\u7406\u4EA4\u4E92\u5361\u7247\uFF1A", bot.pendingInteractions ?? 0)), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-pill", "data-tone": botStateTone(bot.state) }, /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-pill-dot" }), bot.state), /* @__PURE__ */ import_react2.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn",
      disabled: !app || busy === "reconnect",
      onClick: reconnect
    },
    busy === "reconnect" ? "\u91CD\u8FDE\u4E2D\u2026" : "\u91CD\u65B0\u8FDE\u63A5"
  ))), bot.lastError && /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-alert", "data-tone": "err" }, /* @__PURE__ */ import_react2.default.createElement("span", null, "\u6700\u8FD1\u9519\u8BEF\uFF1A", bot.lastError)), /* @__PURE__ */ import_react2.default.createElement("form", { className: "fim-stack", onSubmit: savePolicy }, /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-grid-2" }, /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react2.default.createElement("label", null, "\u9ED8\u8BA4\u5DE5\u4F5C\u76EE\u5F55"), /* @__PURE__ */ import_react2.default.createElement(
    "input",
    {
      className: "fim-input",
      list: "fim-workspaces",
      placeholder: "\u7559\u7A7A\u5219\u4F7F\u7528 DSH \u9ED8\u8BA4\u76EE\u5F55",
      value: form.workspace,
      onChange: (e) => setField("workspace", e.target.value),
      disabled: !app
    }
  ), /* @__PURE__ */ import_react2.default.createElement("datalist", { id: "fim-workspaces" }, (catalogs.workspaces ?? []).map((w) => {
    const p = w?.path ?? w?.rootPath ?? "";
    return p ? /* @__PURE__ */ import_react2.default.createElement("option", { key: p, value: p }) : null;
  }))), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react2.default.createElement("label", null, "\u9ED8\u8BA4\u6A21\u578B"), /* @__PURE__ */ import_react2.default.createElement(
    "select",
    {
      className: "fim-select",
      value: form.modelKey,
      onChange: (e) => setField("modelKey", e.target.value),
      disabled: !app
    },
    /* @__PURE__ */ import_react2.default.createElement("option", { value: "" }, "\u8DDF\u968F DSH \u9ED8\u8BA4\u6A21\u578B"),
    (catalogs.models ?? []).map((m) => {
      const provider = m?.provider ?? "";
      const model = m?.model ?? m?.id ?? "";
      if (!provider || !model) return null;
      const key = `${provider}::${model}`;
      return /* @__PURE__ */ import_react2.default.createElement("option", { key, value: key }, m.label || `${provider} / ${model}`);
    })
  )), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react2.default.createElement("label", null, "\u6743\u9650\u6863\u4F4D"), /* @__PURE__ */ import_react2.default.createElement(
    "select",
    {
      className: "fim-select",
      value: form.permissionPreset,
      onChange: (e) => setField("permissionPreset", e.target.value),
      disabled: !app
    },
    /* @__PURE__ */ import_react2.default.createElement("option", { value: "" }, "\u8DDF\u968F DSH \u9ED8\u8BA4\u6743\u9650"),
    (catalogs.permissionPresets ?? []).map((p) => /* @__PURE__ */ import_react2.default.createElement("option", { key: p.value, value: p.value }, p.label || p.value))
  )), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react2.default.createElement("label", null, "Agent \u9884\u8BBE"), /* @__PURE__ */ import_react2.default.createElement(
    "input",
    {
      className: "fim-input",
      list: "fim-agent-presets",
      placeholder: "\u7559\u7A7A\u4F7F\u7528\u9ED8\u8BA4 Agent",
      value: form.agentPreset,
      onChange: (e) => setField("agentPreset", e.target.value),
      disabled: !app
    }
  ), /* @__PURE__ */ import_react2.default.createElement("datalist", { id: "fim-agent-presets" }, (catalogs.agentPresets ?? []).map((p) => {
    const v = p?.value ?? p?.id ?? p?.name ?? "";
    return v ? /* @__PURE__ */ import_react2.default.createElement("option", { key: v, value: v }) : null;
  }))), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react2.default.createElement("label", null, "\u4F1A\u8BDD\u7E41\u5FD9\u7B56\u7565"), /* @__PURE__ */ import_react2.default.createElement(
    "select",
    {
      className: "fim-select",
      value: form.busyMode,
      onChange: (e) => setField("busyMode", e.target.value),
      disabled: !app
    },
    /* @__PURE__ */ import_react2.default.createElement("option", { value: "queue" }, "\u6392\u961F\u987A\u5E8F\u5904\u7406 (queue)"),
    /* @__PURE__ */ import_react2.default.createElement("option", { value: "steer" }, "\u5B9E\u65F6\u63D2\u961F\u5F15\u5BFC (steer)")
  )), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react2.default.createElement("label", null, "\u7FA4\u804A\u51C6\u5165"), /* @__PURE__ */ import_react2.default.createElement(
    "select",
    {
      className: "fim-select",
      value: form.groupAccess,
      onChange: (e) => setField("groupAccess", e.target.value),
      disabled: !app
    },
    /* @__PURE__ */ import_react2.default.createElement("option", { value: "all" }, "\u6240\u6709\u88AB @ \u7684\u7FA4\u804A\u6210\u5458"),
    /* @__PURE__ */ import_react2.default.createElement("option", { value: "allowlist" }, "\u4EC5\u5141\u8BB8\u767D\u540D\u5355\u6210\u5458")
  ))), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-grid-2" }, /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react2.default.createElement("label", null, "\u7FA4\u804A\u767D\u540D\u5355 Open ID\uFF08\u6BCF\u884C\u6216\u9017\u53F7\u5206\u9694\uFF09"), /* @__PURE__ */ import_react2.default.createElement(
    "textarea",
    {
      className: "fim-textarea",
      placeholder: "ou_xxxxxxxxxxxxxxxx",
      value: form.allowOpenIds,
      onChange: (e) => setField("allowOpenIds", e.target.value),
      disabled: !app
    }
  )), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react2.default.createElement("label", null, "\u7BA1\u7406\u5458 Open ID\uFF08\u62E5\u6709\u5BA1\u6279/\u95EE\u9898\u5361\u7247\u4E0E /new /stop \u6743\u9650\uFF0C\u7559\u7A7A\u5219\u79C1\u804A\u672C\u4EBA\u53EF\u64CD\u4F5C\uFF09"), /* @__PURE__ */ import_react2.default.createElement(
    "textarea",
    {
      className: "fim-textarea",
      placeholder: "ou_xxxxxxxxxxxxxxxx",
      value: form.managers,
      onChange: (e) => setField("managers", e.target.value),
      disabled: !app
    }
  ))), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react2.default.createElement("label", { className: "fim-check" }, /* @__PURE__ */ import_react2.default.createElement(
    "input",
    {
      type: "checkbox",
      checked: form.reactionEnabled,
      onChange: (e) => setField("reactionEnabled", e.target.checked),
      disabled: !app
    }
  ), /* @__PURE__ */ import_react2.default.createElement("span", null, "\u5904\u7406\u4E2D\u8D34\u8868\u60C5\u53CD\u9988")), /* @__PURE__ */ import_react2.default.createElement(
    "input",
    {
      className: "fim-input",
      style: { width: 140 },
      value: form.reactionEmoji,
      onChange: (e) => setField("reactionEmoji", e.target.value),
      disabled: !app || !form.reactionEnabled,
      "aria-label": "\u53CD\u9988\u8868\u60C5\u7C7B\u578B"
    }
  ), /* @__PURE__ */ import_react2.default.createElement("label", { className: "fim-check" }, /* @__PURE__ */ import_react2.default.createElement(
    "input",
    {
      type: "checkbox",
      checked: form.respondToBotMessages,
      onChange: (e) => setField("respondToBotMessages", e.target.checked),
      disabled: !app
    }
  ), /* @__PURE__ */ import_react2.default.createElement("span", null, "\u54CD\u5E94\u5176\u4ED6\u673A\u5668\u4EBA\u53D1\u9001\u7684\u6D88\u606F"))), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react2.default.createElement(
    "button",
    {
      type: "submit",
      className: "fim-btn fim-btn-primary",
      disabled: !app || !dirty || busy === "save"
    },
    busy === "save" ? "\u4FDD\u5B58\u4E2D\u2026" : "\u4FDD\u5B58\u914D\u7F6E"
  ), /* @__PURE__ */ import_react2.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn",
      disabled: !dirty,
      onClick: () => {
        setForm(toFormState(app));
        setDirty(false);
      }
    },
    "\u653E\u5F03\u4FEE\u6539"
  ), dirty && /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-muted" }, "\u6709\u672A\u4FDD\u5B58\u66F4\u6539")))), /* @__PURE__ */ import_react2.default.createElement("section", { className: "fim-card" }, /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-card-head" }, /* @__PURE__ */ import_react2.default.createElement("div", null, /* @__PURE__ */ import_react2.default.createElement("h2", null, "\u98DE\u4E66\u4F1A\u8BDD \u2194 DSH Session \u7ED1\u5B9A"), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-muted" }, "\u5171 ", bindings.length, " \u6761\u8BB0\u5F55\u3002\u5728\u98DE\u4E66\u79C1\u804A\u6216 @ \u673A\u5668\u4EBA\u53D1\u6D88\u606F\u540E\u4F1A\u81EA\u52A8\u5EFA\u7ACB\u7ED1\u5B9A\u3002"))), bindings.length === 0 ? /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-muted" }, "\u6682\u65E0\u4F1A\u8BDD\u7ED1\u5B9A\u8BB0\u5F55\u3002") : /* @__PURE__ */ import_react2.default.createElement("div", { style: { overflowX: "auto" } }, /* @__PURE__ */ import_react2.default.createElement("table", { className: "fim-table" }, /* @__PURE__ */ import_react2.default.createElement("thead", null, /* @__PURE__ */ import_react2.default.createElement("tr", null, /* @__PURE__ */ import_react2.default.createElement("th", null, "\u98DE\u4E66\u4F1A\u8BDD"), /* @__PURE__ */ import_react2.default.createElement("th", null, "\u7ED1\u5B9A Session"), /* @__PURE__ */ import_react2.default.createElement("th", null, "\u4E0B\u6B21 /new \u76EE\u5F55"), /* @__PURE__ */ import_react2.default.createElement("th", null, "\u64CD\u4F5C"))), /* @__PURE__ */ import_react2.default.createElement("tbody", null, bindings.map((b) => {
    const sess = b.sessionId ? sessionMap.get(b.sessionId) : null;
    const wsDraft = workspaceDrafts[b.chatId] ?? b.nextWorkspace ?? "";
    return /* @__PURE__ */ import_react2.default.createElement("tr", { key: b.chatId }, /* @__PURE__ */ import_react2.default.createElement("td", null, /* @__PURE__ */ import_react2.default.createElement("div", null, /* @__PURE__ */ import_react2.default.createElement("strong", null, b.title || "\u672A\u547D\u540D\u4F1A\u8BDD"), " ", /* @__PURE__ */ import_react2.default.createElement("span", { className: "fim-badge" }, b.chatType)), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-muted" }, /* @__PURE__ */ import_react2.default.createElement("code", null, b.chatId))), /* @__PURE__ */ import_react2.default.createElement("td", null, /* @__PURE__ */ import_react2.default.createElement(
      "select",
      {
        className: "fim-select",
        value: b.sessionId ?? "",
        onChange: (e) => {
          const val = e.target.value;
          if (val) bindChat(b.chatId, val, b.chatType);
          else unbindChat(b.chatId);
        }
      },
      /* @__PURE__ */ import_react2.default.createElement("option", { value: "" }, "\uFF08\u672A\u7ED1\u5B9A\uFF0C\u4E0B\u6B21\u53D1\u8A00\u81EA\u52A8\u65B0\u5EFA\uFF09"),
      b.sessionId && !sess && /* @__PURE__ */ import_react2.default.createElement("option", { value: b.sessionId }, b.sessionId),
      (catalogs.sessions ?? []).map((s) => {
        const id = s?.sessionId ?? s?.id;
        if (!id) return null;
        return /* @__PURE__ */ import_react2.default.createElement("option", { key: id, value: id }, s.title || id);
      })
    )), /* @__PURE__ */ import_react2.default.createElement("td", null, /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react2.default.createElement(
      "input",
      {
        className: "fim-input",
        style: { minWidth: 160, flex: 1 },
        placeholder: "\u8DDF\u968F\u9ED8\u8BA4\u5DE5\u4F5C\u76EE\u5F55",
        value: wsDraft,
        onChange: (e) => setWorkspaceDrafts((prev) => ({ ...prev, [b.chatId]: e.target.value }))
      }
    ), /* @__PURE__ */ import_react2.default.createElement(
      "button",
      {
        type: "button",
        className: "fim-btn fim-btn-sm",
        disabled: busy === `ws:${b.chatId}`,
        onClick: () => saveNextWorkspace(b.chatId)
      },
      "\u4FDD\u5B58"
    ))), /* @__PURE__ */ import_react2.default.createElement("td", null, /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-row" }, b.sessionId && typeof openSession === "function" && /* @__PURE__ */ import_react2.default.createElement(
      "button",
      {
        type: "button",
        className: "fim-btn fim-btn-sm",
        onClick: () => openSession(b.sessionId)
      },
      "\u6253\u5F00\u4F1A\u8BDD"
    ), b.sessionId && /* @__PURE__ */ import_react2.default.createElement(
      "button",
      {
        type: "button",
        className: "fim-btn fim-btn-sm fim-btn-danger",
        disabled: busy === `unbind:${b.chatId}`,
        onClick: () => unbindChat(b.chatId)
      },
      "\u89E3\u7ED1"
    ))));
  })))), /* @__PURE__ */ import_react2.default.createElement("div", { className: "fim-divider" }), /* @__PURE__ */ import_react2.default.createElement("form", { className: "fim-row", onSubmit: addManualBinding }, /* @__PURE__ */ import_react2.default.createElement(
    "input",
    {
      className: "fim-input",
      style: { maxWidth: 220 },
      placeholder: "\u98DE\u4E66 chat_id (oc_...)",
      value: newChatId,
      onChange: (e) => setNewChatId(e.target.value)
    }
  ), /* @__PURE__ */ import_react2.default.createElement(
    "select",
    {
      className: "fim-select",
      style: { maxWidth: 100 },
      value: newChatType,
      onChange: (e) => setNewChatType(e.target.value)
    },
    /* @__PURE__ */ import_react2.default.createElement("option", { value: "group" }, "\u7FA4\u804A"),
    /* @__PURE__ */ import_react2.default.createElement("option", { value: "p2p" }, "\u79C1\u804A")
  ), /* @__PURE__ */ import_react2.default.createElement(
    "select",
    {
      className: "fim-select",
      style: { maxWidth: 260 },
      value: newSessionId,
      onChange: (e) => setNewSessionId(e.target.value)
    },
    /* @__PURE__ */ import_react2.default.createElement("option", { value: "" }, "\u9009\u62E9\u76EE\u6807 DSH Session"),
    (catalogs.sessions ?? []).map((s) => {
      const id = s?.sessionId ?? s?.id;
      if (!id) return null;
      return /* @__PURE__ */ import_react2.default.createElement("option", { key: id, value: id }, s.title || id);
    })
  ), /* @__PURE__ */ import_react2.default.createElement(
    "button",
    {
      type: "submit",
      className: "fim-btn",
      disabled: !newChatId.trim() || !newSessionId.trim() || busy === "bind-new"
    },
    "\u6DFB\u52A0\u7ED1\u5B9A"
  ))));
}

// client/SkillsView.jsx
var import_react3 = __toESM(require("react"), 1);
var NEW_SKILL_TEMPLATE = (name = "my-feishu-skill") => `---
name: ${name}
description: \u4E00\u53E5\u8BDD\u8BF4\u660E\u8BE5\u6280\u80FD\u89E3\u51B3\u4EC0\u4E48\u98DE\u4E66\u4EFB\u52A1
when-to-use: \u63CF\u8FF0\u4F55\u65F6\u89E6\u53D1\u6B64\u6280\u80FD
---

## \u6D41\u7A0B
1. \u8C03\u7528\u5BF9\u5E94 feishu_* \u5DE5\u5177\u8BFB\u53D6\u6570\u636E\u3002
2. \u6574\u7406\u7ED3\u679C\u5E76\u4EE5\u7B80\u6D01\u683C\u5F0F\u8F93\u51FA\u3002
`;
function SkillsView({ connection, snapshot, onRefresh, onNotify }) {
  const skillData = snapshot?.skills ?? { bundled: [], custom: [], customDir: "~/.dsh/feishu-skills" };
  const app = snapshot?.app ?? null;
  const boundDefault = app?.boundSkills?.default ?? [];
  const [selected, setSelected] = import_react3.default.useState(null);
  const [skillName, setSkillName] = import_react3.default.useState("");
  const [content, setContent] = import_react3.default.useState("");
  const [loadedSource, setLoadedSource] = import_react3.default.useState("");
  const [defaultSkills, setDefaultSkills] = import_react3.default.useState(boundDefault);
  const [confirmDelete, setConfirmDelete] = import_react3.default.useState(false);
  const [busy, setBusy] = import_react3.default.useState("");
  import_react3.default.useEffect(() => {
    setDefaultSkills(app?.boundSkills?.default ?? []);
  }, [app?.boundSkills?.default]);
  const allSkillNames = import_react3.default.useMemo(() => {
    const names = /* @__PURE__ */ new Set([
      ...(skillData.bundled ?? []).map((s) => s.name),
      ...(skillData.custom ?? []).map((s) => s.name)
    ]);
    return [...names].sort();
  }, [skillData.bundled, skillData.custom]);
  const runAction = async (key, fn) => {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      onNotify("err", err?.message || String(err));
    } finally {
      setBusy("");
    }
  };
  const openSkill = (name, prefer) => runAction("read", async () => {
    const res = await callRpc(connection, "skill.manage", { action: "read", name, prefer });
    setSelected({ name, source: res.skill.source, isNew: false });
    setSkillName(res.skill.name);
    setContent(res.skill.content);
    setLoadedSource(res.skill.source);
    setConfirmDelete(false);
  });
  const startCreate = () => {
    setSelected({ name: "", source: "custom", isNew: true });
    setSkillName("feishu-custom-workflow");
    setContent(NEW_SKILL_TEMPLATE("feishu-custom-workflow"));
    setLoadedSource("new");
    setConfirmDelete(false);
  };
  const saveSkill = (e) => {
    e.preventDefault();
    const cleanName = skillName.trim();
    if (!cleanName) return;
    runAction("save", async () => {
      await callRpc(connection, "skill.manage", {
        action: "save",
        name: cleanName,
        content
      });
      setSelected({ name: cleanName, source: "custom", isNew: false });
      setLoadedSource("custom");
      onNotify("ok", `\u6280\u80FD ${cleanName} \u5DF2\u4FDD\u5B58\u5230\u81EA\u5B9A\u4E49\u76EE\u5F55\u5E76\u70ED\u91CD\u8F7D`);
      await onRefresh();
    });
  };
  const deleteSkill = () => runAction("delete", async () => {
    const target = selected?.name;
    if (!target) return;
    await callRpc(connection, "skill.manage", { action: "delete", name: target });
    setConfirmDelete(false);
    setSelected(null);
    setSkillName("");
    setContent("");
    onNotify("ok", `\u5DF2\u5220\u9664\u81EA\u5B9A\u4E49\u6280\u80FD ${target}`);
    await onRefresh();
  });
  const toggleDefaultSkill = (name) => {
    setDefaultSkills((prev) => prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]);
  };
  const saveDefaultBindings = () => runAction("bind", async () => {
    await callRpc(connection, "skill.manage", {
      action: "bind",
      defaultSkills
    });
    onNotify("ok", "\u9ED8\u8BA4\u7ED1\u5B9A\u6280\u80FD\u5DF2\u4FDD\u5B58");
    await onRefresh();
  });
  return /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-skills-grid" }, /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-stack" }, /* @__PURE__ */ import_react3.default.createElement("section", { className: "fim-card" }, /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-card-head" }, /* @__PURE__ */ import_react3.default.createElement("div", null, /* @__PURE__ */ import_react3.default.createElement("h2", null, "\u5185\u7F6E\u6280\u80FD"), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-muted" }, "\u63D2\u4EF6\u968F\u9644\uFF0C\u540C\u540D\u81EA\u5B9A\u4E49\u6280\u80FD\u53EF\u8986\u76D6"))), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-stack" }, (skillData.bundled ?? []).map((s) => /* @__PURE__ */ import_react3.default.createElement(
    "button",
    {
      key: s.name,
      type: "button",
      className: "fim-list-item",
      "aria-current": selected?.name === s.name && loadedSource === "bundled",
      onClick: () => openSkill(s.name, "bundled")
    },
    /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-row", style: { justifyContent: "space-between" } }, /* @__PURE__ */ import_react3.default.createElement("strong", null, s.name), s.overridden && /* @__PURE__ */ import_react3.default.createElement("span", { className: "fim-badge" }, "\u5DF2\u88AB\u81EA\u5B9A\u4E49\u8986\u76D6")),
    /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-muted" }, s.description)
  )))), /* @__PURE__ */ import_react3.default.createElement("section", { className: "fim-card" }, /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-card-head" }, /* @__PURE__ */ import_react3.default.createElement("div", null, /* @__PURE__ */ import_react3.default.createElement("h2", null, "\u81EA\u5B9A\u4E49\u6280\u80FD"), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-muted" }, /* @__PURE__ */ import_react3.default.createElement("code", null, skillData.customDir))), /* @__PURE__ */ import_react3.default.createElement("button", { type: "button", className: "fim-btn fim-btn-primary fim-btn-sm", onClick: startCreate }, "\u65B0\u5EFA\u6280\u80FD")), (skillData.custom ?? []).length === 0 ? /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-muted" }, "\u6682\u65E0\u81EA\u5B9A\u4E49\u6280\u80FD\u3002\u53EF\u70B9\u51FB\u201C\u65B0\u5EFA\u6280\u80FD\u201D\u6216\u4ECE\u5185\u7F6E\u6280\u80FD\u6D3E\u751F\u8986\u76D6\u3002") : /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-stack" }, (skillData.custom ?? []).map((s) => /* @__PURE__ */ import_react3.default.createElement(
    "button",
    {
      key: s.name,
      type: "button",
      className: "fim-list-item",
      "aria-current": selected?.name === s.name && loadedSource === "custom",
      onClick: () => openSkill(s.name, "custom")
    },
    /* @__PURE__ */ import_react3.default.createElement("strong", null, s.name),
    /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-muted" }, s.description)
  )))), /* @__PURE__ */ import_react3.default.createElement("section", { className: "fim-card" }, /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-card-head" }, /* @__PURE__ */ import_react3.default.createElement("div", null, /* @__PURE__ */ import_react3.default.createElement("h2", null, "\u4F1A\u8BDD\u9ED8\u8BA4\u4F18\u5148\u6280\u80FD"), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-muted" }, "\u98DE\u4E66\u4F1A\u8BDD\u81EA\u52A8\u63D0\u793A\u4F18\u5148\u52A0\u8F7D\u8FD9\u4E9B\u6280\u80FD"))), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-stack" }, allSkillNames.map((name) => /* @__PURE__ */ import_react3.default.createElement("label", { key: name, className: "fim-check" }, /* @__PURE__ */ import_react3.default.createElement(
    "input",
    {
      type: "checkbox",
      checked: defaultSkills.includes(name),
      disabled: !app,
      onChange: () => toggleDefaultSkill(name)
    }
  ), /* @__PURE__ */ import_react3.default.createElement("span", null, /* @__PURE__ */ import_react3.default.createElement("code", null, name))))), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react3.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-sm fim-btn-primary",
      disabled: !app || busy === "bind",
      onClick: saveDefaultBindings
    },
    busy === "bind" ? "\u4FDD\u5B58\u4E2D\u2026" : "\u4FDD\u5B58\u9ED8\u8BA4\u7ED1\u5B9A"
  )))), /* @__PURE__ */ import_react3.default.createElement("section", { className: "fim-card" }, /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-card-head" }, /* @__PURE__ */ import_react3.default.createElement("div", null, /* @__PURE__ */ import_react3.default.createElement("h2", null, !selected ? "\u6280\u80FD\u7F16\u8F91\u5668" : selected.isNew ? "\u65B0\u5EFA\u81EA\u5B9A\u4E49\u6280\u80FD" : `${selected.name}\uFF08${loadedSource === "bundled" ? "\u5185\u7F6E\u539F\u6587" : "\u81EA\u5B9A\u4E49\u7248\u672C"}\uFF09`), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-muted" }, "\u7F16\u8F91\u5E76\u4FDD\u5B58\u540E\u4F1A\u5199\u5165\u81EA\u5B9A\u4E49\u6280\u80FD\u76EE\u5F55\uFF0CDSH \u7684 ", /* @__PURE__ */ import_react3.default.createElement("code", null, "ctx.skills"), " \u5C06\u7ACB\u5373\u70ED\u91CD\u8F7D\u3002"))), !selected ? /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-muted", style: { padding: "24px 0" } }, "\u4ECE\u5DE6\u4FA7\u9009\u62E9\u4E00\u4E2A\u5185\u7F6E\u6216\u81EA\u5B9A\u4E49\u6280\u80FD\u67E5\u770B\u4E0E\u7F16\u8F91\uFF0C\u6216\u70B9\u51FB\u201C\u65B0\u5EFA\u6280\u80FD\u201D\u3002") : /* @__PURE__ */ import_react3.default.createElement("form", { className: "fim-stack", onSubmit: saveSkill }, /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react3.default.createElement("label", null, "\u6280\u80FD\u6807\u8BC6\uFF08kebab-case\uFF0C\u5982 feishu-weekly-report\uFF09"), /* @__PURE__ */ import_react3.default.createElement(
    "input",
    {
      className: "fim-input",
      value: skillName,
      readOnly: !selected.isNew,
      onChange: (e) => setSkillName(e.target.value),
      pattern: "[a-z0-9]+(-[a-z0-9]+)*",
      required: true
    }
  )), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-field" }, /* @__PURE__ */ import_react3.default.createElement("label", null, "SKILL.md \u5185\u5BB9"), /* @__PURE__ */ import_react3.default.createElement(
    "textarea",
    {
      className: "fim-editor",
      value: content,
      onChange: (e) => setContent(e.target.value),
      required: true
    }
  )), /* @__PURE__ */ import_react3.default.createElement("div", { className: "fim-row" }, /* @__PURE__ */ import_react3.default.createElement(
    "button",
    {
      type: "submit",
      className: "fim-btn fim-btn-primary",
      disabled: busy === "save"
    },
    busy === "save" ? "\u4FDD\u5B58\u4E2D\u2026" : loadedSource === "bundled" ? "\u6D3E\u751F\u5E76\u4FDD\u5B58\u4E3A\u81EA\u5B9A\u4E49\u8986\u76D6" : "\u4FDD\u5B58\u5230\u81EA\u5B9A\u4E49\u76EE\u5F55"
  ), loadedSource === "custom" && !selected.isNew && (!confirmDelete ? /* @__PURE__ */ import_react3.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-danger",
      onClick: () => setConfirmDelete(true)
    },
    "\u5220\u9664\u81EA\u5B9A\u4E49\u7248\u672C"
  ) : /* @__PURE__ */ import_react3.default.createElement(import_react3.default.Fragment, null, /* @__PURE__ */ import_react3.default.createElement(
    "button",
    {
      type: "button",
      className: "fim-btn fim-btn-danger",
      disabled: busy === "delete",
      onClick: deleteSkill
    },
    "\u786E\u8BA4\u5220\u9664"
  ), /* @__PURE__ */ import_react3.default.createElement("button", { type: "button", className: "fim-btn", onClick: () => setConfirmDelete(false) }, "\u53D6\u6D88")))))));
}

// client/App.jsx
function FeishuIcon({ size = 20 }) {
  return /* @__PURE__ */ import_react4.default.createElement(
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
var TABS = [
  { id: "access", label: "\u63A5\u5165\u4E0E\u6388\u6743" },
  { id: "bot", label: "\u673A\u5668\u4EBA\u4E0E\u4F1A\u8BDD" },
  { id: "skills", label: "\u98DE\u4E66\u6280\u80FD" }
];
function ConsoleApp({ connection, openSession }) {
  const [tab, setTab] = import_react4.default.useState("access");
  const [snapshot, setSnapshot] = import_react4.default.useState(null);
  const [loading, setLoading] = import_react4.default.useState(true);
  const [notice, setNotice] = import_react4.default.useState(null);
  const notify = import_react4.default.useCallback((tone, text) => {
    setNotice({ tone, text });
  }, []);
  const refresh = import_react4.default.useCallback(async () => {
    setLoading(true);
    try {
      const data = await callRpc(connection, "console.snapshot", {});
      setSnapshot(data);
    } catch (err) {
      notify("err", err?.message || "\u52A0\u8F7D\u7BA1\u7406\u63A7\u5236\u53F0\u5931\u8D25");
    } finally {
      setLoading(false);
    }
  }, [connection, notify]);
  import_react4.default.useEffect(() => {
    refresh();
  }, [refresh]);
  const botState = snapshot?.bot?.state ?? "unconfigured";
  const botTone = botState === "connected" ? "ok" : botState === "connecting" || botState === "reconnecting" ? "warn" : "idle";
  const userAuthed = snapshot?.userAuth?.authorized === true;
  return /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-root" }, /* @__PURE__ */ import_react4.default.createElement("style", null, CONSOLE_CSS), /* @__PURE__ */ import_react4.default.createElement("header", { className: "fim-header" }, /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-brand" }, /* @__PURE__ */ import_react4.default.createElement(FeishuIcon, { size: 24 }), /* @__PURE__ */ import_react4.default.createElement("div", null, /* @__PURE__ */ import_react4.default.createElement("h1", null, "\u98DE\u4E66 IM"), snapshot?.version && /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-version" }, "v", snapshot.version))), /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-status-bar" }, /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-pill", "data-tone": botTone }, /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-pill-dot" }), "\u673A\u5668\u4EBA\uFF1A", botState), /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-pill", "data-tone": userAuthed ? "ok" : "idle" }, /* @__PURE__ */ import_react4.default.createElement("span", { className: "fim-pill-dot" }), "\u7528\u6237\u8EAB\u4EFD\uFF1A", userAuthed ? snapshot?.userAuth?.user?.name || "\u5DF2\u6388\u6743" : "\u672A\u6388\u6743"), /* @__PURE__ */ import_react4.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm", disabled: loading, onClick: refresh }, loading ? "\u5237\u65B0\u4E2D\u2026" : "\u5237\u65B0"))), /* @__PURE__ */ import_react4.default.createElement("nav", { className: "fim-tabs", role: "tablist", "aria-label": "\u98DE\u4E66 IM \u7BA1\u7406\u89C6\u56FE" }, TABS.map((item) => /* @__PURE__ */ import_react4.default.createElement(
    "button",
    {
      key: item.id,
      type: "button",
      role: "tab",
      className: "fim-tab",
      "aria-selected": tab === item.id,
      onClick: () => setTab(item.id)
    },
    item.label
  ))), /* @__PURE__ */ import_react4.default.createElement("main", { className: "fim-main" }, /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-container" }, notice && /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-alert", "data-tone": notice.tone }, /* @__PURE__ */ import_react4.default.createElement("span", null, notice.text), /* @__PURE__ */ import_react4.default.createElement("button", { type: "button", className: "fim-btn fim-btn-sm", onClick: () => setNotice(null) }, "\u5173\u95ED")), !snapshot && loading ? /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-card" }, /* @__PURE__ */ import_react4.default.createElement("div", { className: "fim-muted" }, "\u6B63\u5728\u52A0\u8F7D\u98DE\u4E66 IM \u7BA1\u7406\u63A7\u5236\u53F0\u2026")) : /* @__PURE__ */ import_react4.default.createElement(import_react4.default.Fragment, null, tab === "access" && /* @__PURE__ */ import_react4.default.createElement(
    AccessView,
    {
      connection,
      snapshot,
      onRefresh: refresh,
      onNotify: notify
    }
  ), tab === "bot" && /* @__PURE__ */ import_react4.default.createElement(
    BotView,
    {
      connection,
      snapshot,
      openSession,
      onRefresh: refresh,
      onNotify: notify
    }
  ), tab === "skills" && /* @__PURE__ */ import_react4.default.createElement(
    SkillsView,
    {
      connection,
      snapshot,
      onRefresh: refresh,
      onNotify: notify
    }
  )))));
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
        () => /* @__PURE__ */ import_react5.default.createElement(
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
