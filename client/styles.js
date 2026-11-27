/**
 * Feishu IM Main Panel Design System.
 *
 * Distinct Feishu-inspired visual language (clean slate surfaces, #3370ff / #00b96b accents,
 * segmented top switch, breathable cards, subtle hover tooltips) mapped cleanly onto DSH
 * host theme tokens so light and dark modes adapt automatically.
 */
export const CONSOLE_CSS = `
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
