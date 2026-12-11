/**
 * Feishu IM Main Panel Design System (v2).
 *
 * Feishu-inspired craft: soft layered slate canvas, crisp elevated cards,
 * signature #3370ff accents, custom Select popovers, pill Switches,
 * segmented controls, crisp 16px SVG icons, and hover tooltips —
 * mapped onto DSH host tokens so light & dark themes adapt cleanly.
 */
export const CONSOLE_CSS = `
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

/* ─── Top Workspace Header ─── */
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

/* ─── Segmented Navigation / Inline Segmented Control ─── */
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

/* ─── Status Chips ─── */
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

/* ─── Hover Tooltips ─── */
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

/* ─── Main Scroll Canvas & Layout ─── */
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
@container (max-width: 780px) {
  .fim-grid-2, .fim-grid-3 { grid-template-columns: 1fr; }
  .fim-main { padding: 14px; }
}

/* ─── Cards ─── */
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

/* ─── Compact Fact Strip (KV) ─── */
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

/* ─── Form Controls & Inputs ─── */
.fim-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.fim-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 560;
  color: var(--fim-muted);
}
.fim-input {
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
.fim-input:hover:not(:disabled) { border-color: var(--fim-border-hover); }
.fim-input:focus {
  outline: none;
  border-color: var(--fim-brand);
  box-shadow: 0 0 0 3px var(--fim-brand-ring);
}
.fim-input:disabled {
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

/* ─── Custom Popover Select ─── */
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

/* ─── Pill Switch Control ─── */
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

/* ─── Buttons ─── */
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

/* ─── Collapsible Drawer ─── */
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

/* ─── QR Panel ─── */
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

/* ─── Toast Banner ─── */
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

/* ─── Chat Cards (Bot Routing & Avatar Monitored Chats) ─── */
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

/* ─── Empty State ─── */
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

.fim-divider { height: 1px; background: var(--fim-border); }

/* ─── Save Action Bar ─── */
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

/* ─── Card Skin Picker ─── */
.fim-skin-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(188px, 1fr));
  gap: 10px;
}
.fim-skin-grid[data-compact="true"] {
  grid-template-columns: repeat(auto-fill, minmax(162px, 1fr));
  gap: 8px;
}
.fim-root .fim-skin-card {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 8px;
  text-align: left;
  border-radius: var(--fim-radius-md);
  border: 1px solid var(--fim-border-strong);
  background: var(--fim-surface);
  color: var(--fim-fg);
  box-shadow: var(--fim-shadow-sm);
  min-width: 0;
}
.fim-root .fim-skin-card:hover:not(:disabled) {
  border-color: var(--fim-border-hover);
  background: var(--fim-subtle);
}
.fim-root .fim-skin-card[data-active="true"] {
  border-color: var(--fim-brand);
  background: var(--fim-brand-soft);
  box-shadow: 0 0 0 2px var(--fim-brand-ring);
}
.fim-root .fim-skin-card:focus-visible {
  outline: none;
  box-shadow: 0 0 0 3px var(--fim-brand-ring);
}
.fim-root .fim-skin-card:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.fim-skin-thumb {
  position: relative;
  height: 58px;
  border-radius: 7px;
  overflow: hidden;
  border: 1px solid var(--fim-border-strong);
  display: flex;
  flex-direction: column;
  justify-content: center;
  background: var(--fim-bg);
}
.fim-skin-grid[data-compact="true"] .fim-skin-thumb {
  height: 50px;
}
.fim-skin-thumb[data-kind="image"] {
  justify-content: flex-start;
}
.fim-skin-thumb[data-kind="plain"] {
  align-items: center;
}
.fim-skin-thumb[data-kind="inherit"] {
  border-style: dashed;
  align-items: center;
  color: var(--fim-muted);
  font-size: 11.5px;
  gap: 5px;
}
.fim-skin-banner {
  flex: none;
  height: 30px;
  width: 100%;
  overflow: hidden;
}
.fim-skin-grid[data-compact="true"] .fim-skin-banner {
  height: 26px;
}
.fim-skin-banner img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: right bottom;
  display: block;
}
.fim-skin-mock-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 4px;
  padding: 0 9px;
}
.fim-skin-mock-body span {
  display: block;
  height: 4px;
  border-radius: 999px;
  width: 72%;
  background: rgba(15, 23, 42, 0.16);
}
.fim-skin-mock-body span:last-child {
  width: 46%;
  opacity: 0.7;
}
.fim-skin-wireframe {
  width: 76%;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.fim-skin-wireframe span {
  display: block;
  height: 4.5px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.14);
}
.fim-skin-wireframe span:first-child {
  width: 48%;
  height: 5.5px;
}
.fim-skin-wireframe span:last-child {
  width: 68%;
}
.fim-skin-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}
.fim-skin-name {
  font-size: 12.5px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fim-skin-grid[data-compact="true"] .fim-skin-name {
  font-size: 12px;
}
.fim-skin-swatches {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: none;
}
.fim-skin-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 1px solid rgba(15, 23, 42, 0.2);
}
.fim-skin-desc {
  font-size: 11px;
  line-height: 1.35;
  color: var(--fim-muted);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.fim-skin-grid[data-compact="true"] .fim-skin-desc {
  -webkit-line-clamp: 1;
}
.fim-skin-check {
  position: absolute;
  top: 4px;
  left: 4px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--fim-brand);
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 1px 4px rgba(15, 23, 42, 0.28);
}
`;
