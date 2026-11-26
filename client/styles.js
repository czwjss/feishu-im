/**
 * Scoped stylesheet for the Feishu IM Management Console.
 * Uses DSH host theme tokens (--dsw-alias-*) with clean light fallbacks.
 */
export const CONSOLE_CSS = `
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
