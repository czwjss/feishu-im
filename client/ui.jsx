import React from 'react';

export function botStateLabel(state) {
  switch (state) {
    case 'connected': return '在线';
    case 'connecting': return '连接中';
    case 'reconnecting': return '重连中';
    case 'disconnected': return '已断开';
    case 'error': return '异常';
    case 'unconfigured':
    default:
      return '未配置';
  }
}

/* ─── Crisp 16px SVG Icon Set (zero runtime dependencies) ─── */
const ICON_PATHS = {
  plug: '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>',
  bot: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  radio: '<path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.1 19.1 19"/>',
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
  code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
};

export function Icon({ name, size = 14, className = '', style }) {
  const html = ICON_PATHS[name];
  if (!html) return null;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      style={{ flexShrink: 0, display: 'inline-block', ...style }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/**
 * Compact hover/focus tooltip (`?` badge or wrapping any child) to keep UI free of static text walls.
 */
export function Tip({ text, align = 'center', pos = 'bottom', children }) {
  if (!text) return children ?? null;
  return (
    <span className="fim-tip" data-align={align} data-pos={pos}>
      {children ?? (
        <button type="button" className="fim-tip-icon" aria-label={text} tabIndex={0}>
          ?
        </button>
      )}
      <span className="fim-tip-pop" role="tooltip">{text}</span>
    </span>
  );
}

export function StatusChip({ tone = 'idle', pulse = false, tip, align = 'center', pos = 'bottom', children }) {
  const chip = (
    <span className="fim-chip" data-tone={tone} data-pulse={pulse ? 'true' : undefined}>
      <span className="fim-dot" />
      {children}
    </span>
  );
  return tip ? <Tip text={tip} align={align} pos={pos}>{chip}</Tip> : chip;
}

/**
 * Pill Switch control replacing raw browser checkboxes.
 */
export function Switch({ checked, onChange, disabled = false, size = 'md', label, tip, id }) {
  const handleToggle = () => {
    if (!disabled) onChange?.(!checked);
  };
  return (
    <span className="fim-switch-wrap" data-disabled={disabled ? 'true' : undefined}>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked === true}
        aria-label={typeof label === 'string' ? label : undefined}
        className="fim-switch"
        data-size={size}
        disabled={disabled}
        onClick={handleToggle}
      >
        <span className="fim-switch-thumb" />
      </button>
      {label && <span onClick={handleToggle}>{label}</span>}
      {tip && <Tip text={tip} />}
    </span>
  );
}

/**
 * Inline segmented toggle for 2-3 mutually exclusive choices (e.g., queue/steer, feishu/lark).
 */
export function Segmented({ value, options, onChange, disabled = false, ariaLabel }) {
  return (
    <div className="fim-seg-inline" role="radiogroup" aria-label={ariaLabel}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            data-active={active ? 'true' : undefined}
            className="fim-seg-btn"
            disabled={disabled || opt.disabled}
            onClick={() => onChange?.(opt.value)}
          >
            {opt.icon && <Icon name={opt.icon} size={13} />}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Custom accessible Popover Select replacing native browser <select>.
 * Automatically enables inline search filtering when there are > 7 options.
 */
export function Select({
  value,
  options = [],
  onChange,
  placeholder = '请选择',
  disabled = false,
  size = 'md',
  searchable,
  align = 'left',
  ariaLabel,
  style,
}) {
  const [open, setOpen] = React.useState(false);
  const [dir, setDir] = React.useState('down');
  const [query, setQuery] = React.useState('');
  const wrapRef = React.useRef(null);
  const searchRef = React.useRef(null);

  const selected = options.find((o) => o.value === value);
  const showSearch = searchable ?? options.length > 7;

  const toggleOpen = () => {
    if (disabled) return;
    setOpen((prev) => {
      if (!prev && wrapRef.current && typeof window !== 'undefined') {
        const rect = wrapRef.current.getBoundingClientRect();
        const below = window.innerHeight - rect.bottom;
        const above = rect.top;
        setDir(below < 240 && above > below ? 'up' : 'down');
      }
      return !prev;
    });
  };

  React.useEffect(() => {
    if (!open) return undefined;
    const onDocClick = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  React.useEffect(() => {
    if (open && showSearch) {
      const timer = setTimeout(() => searchRef.current?.focus?.(), 10);
      return () => clearTimeout(timer);
    }
    if (!open) {
      setQuery('');
    }
    return undefined;
  }, [open, showSearch]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => (
      String(o.label ?? '').toLowerCase().includes(q)
      || String(o.value ?? '').toLowerCase().includes(q)
      || String(o.meta ?? '').toLowerCase().includes(q)
    ));
  }, [options, query]);

  return (
    <div ref={wrapRef} className="fim-sel" style={style}>
      <button
        type="button"
        className="fim-sel-trigger"
        data-size={size}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={toggleOpen}
      >
        <span className="fim-sel-val" data-placeholder={!selected ? 'true' : undefined}>
          {selected ? selected.label : placeholder}
        </span>
        <span className="fim-sel-chev">
          <Icon name="chevronDown" size={14} />
        </span>
      </button>

      {open && (
        <div className="fim-sel-pop" data-dir={dir} data-align={align} role="listbox" aria-label={ariaLabel}>
          {showSearch && (
            <div className="fim-sel-search">
              <div className="fim-input-wrap">
                <span className="fim-input-icon"><Icon name="search" size={13} /></span>
                <input
                  ref={searchRef}
                  className="fim-input fim-input-sm"
                  placeholder="筛选选项…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
            </div>
          )}
          <div className="fim-sel-list">
            {filtered.length === 0 ? (
              <div className="fim-muted" style={{ padding: '10px 8px', textAlign: 'center' }}>无匹配项</div>
            ) : filtered.map((opt) => {
              const isSel = opt.value === value;
              return (
                <button
                  key={String(opt.value)}
                  type="button"
                  role="option"
                  aria-selected={isSel}
                  className="fim-sel-opt"
                  disabled={opt.disabled}
                  onClick={() => {
                    onChange?.(opt.value);
                    setOpen(false);
                  }}
                >
                  <span className="fim-sel-opt-label">{opt.label}</span>
                  {opt.meta && <span className="fim-sel-opt-meta">{opt.meta}</span>}
                  {isSel && <Icon name="check" size={13} />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function buildWorkspaceOptions(workspaces = [], currentValue = '', defaultLabel = '跟随 DSH 默认') {
  const seen = new Set();
  const list = [{ value: '', label: defaultLabel }];
  for (const w of workspaces ?? []) {
    const path = typeof (w?.path ?? w?.rootPath) === 'string' ? (w.path ?? w.rootPath).trim() : '';
    if (!path || seen.has(path)) continue;
    seen.add(path);
    const title = typeof (w?.title ?? w?.name) === 'string' && (w.title ?? w.name).trim()
      ? (w.title ?? w.name).trim()
      : path.split('/').filter(Boolean).pop() || path;
    const shortPath = path.replace(/^\/Users\/[^/]+/, '~').replace(/^\/home\/[^/]+/, '~');
    list.push({
      value: path,
      label: title,
      meta: shortPath !== title ? shortPath : undefined,
    });
  }
  const cur = typeof currentValue === 'string' ? currentValue.trim() : '';
  if (cur && !seen.has(cur)) {
    list.push({ value: cur, label: cur, meta: '自定义' });
  }
  return list;
}

export function formatActiveTime(ms) {
  if (!ms) return '';
  const ts = typeof ms === 'number' ? ms : Date.parse(ms);
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec >= 0 && diffSec < 60) return '刚刚';
  if (diffSec >= 60 && diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function workerToDraft(worker) {
  const w = worker && typeof worker === 'object' ? worker : {};
  const modelKey = w.model?.provider && w.model?.model ? `${w.model.provider}::${w.model.model}` : '';
  return {
    workspace: w.workspace ?? '',
    modelKey,
    reasoningEffort: w.reasoningEffort ?? w.model?.reasoningEffort ?? '',
    permissionPreset: w.permissionPreset ?? '',
    agentPreset: w.agentPreset ?? '',
  };
}

export function draftToWorkerPayload(draft) {
  let model = null;
  if (draft.modelKey) {
    const [provider, ...rest] = draft.modelKey.split('::');
    const modelName = rest.join('::');
    if (provider && modelName) {
      model = {
        provider,
        model: modelName,
        ...(draft.reasoningEffort ? { reasoningEffort: draft.reasoningEffort } : {}),
      };
    }
  }
  const workspace = (draft.workspace ?? '').trim() || null;
  const reasoningEffort = (draft.reasoningEffort ?? '').trim() || null;
  const permissionPreset = (draft.permissionPreset ?? '').trim() || null;
  const agentPreset = (draft.agentPreset ?? '').trim() || null;
  if (!workspace && !model && !reasoningEffort && !permissionPreset && !agentPreset) return null;
  return { workspace, model, reasoningEffort, permissionPreset, agentPreset };
}

export function countWorkerOverrides(worker) {
  if (!worker || typeof worker !== 'object') return 0;
  let n = 0;
  if (worker.workspace) n += 1;
  if (worker.model?.provider && worker.model?.model) n += 1;
  if (worker.reasoningEffort || worker.model?.reasoningEffort) n += 1;
  if (worker.permissionPreset) n += 1;
  if (worker.agentPreset) n += 1;
  return n;
}

export function summarizeWorkerOverrides(worker, catalogs = {}) {
  if (!worker || typeof worker !== 'object') return [];
  const pills = [];
  if (worker.permissionPreset) {
    const p = (catalogs.permissionPresets ?? []).find((x) => x.value === worker.permissionPreset);
    pills.push(`档位: ${p?.label || worker.permissionPreset}`);
  }
  if (worker.workspace) {
    const w = (catalogs.workspaces ?? []).find((x) => (x.path ?? x.rootPath) === worker.workspace);
    const label = w?.title || w?.name || worker.workspace.split('/').filter(Boolean).pop() || worker.workspace;
    pills.push(`工作区: ${label}`);
  }
  if (worker.model?.model) {
    const m = (catalogs.models ?? []).find((x) => x.provider === worker.model.provider && (x.model ?? x.id) === worker.model.model);
    pills.push(`模型: ${m?.model || worker.model.model}`);
  }
  const effort = worker.reasoningEffort || worker.model?.reasoningEffort;
  if (effort) pills.push(`思考: ${effort}`);
  if (worker.agentPreset) {
    const a = (catalogs.agentPresets ?? []).find((x) => (x.value ?? x.id ?? x.name) === worker.agentPreset);
    pills.push(`预设: ${a?.label || a?.name || worker.agentPreset}`);
  }
  return pills;
}

const DEFAULT_EFFORT_OPTIONS = [
  { value: 'off', label: '关闭 (off)' },
  { value: 'low', label: '低 (low)' },
  { value: 'medium', label: '中 (medium)' },
  { value: 'high', label: '高 (high)' },
  { value: 'max', label: '最高 (max)' },
];

function buildReasoningEffortOptions({ modelKey, catalogs = {}, fallbackModel = null, defaultLabel = '跟随默认' }) {
  const models = catalogs.models ?? [];
  let targetModel = null;
  if (modelKey) {
    const [provider, ...rest] = modelKey.split('::');
    const id = rest.join('::');
    targetModel = models.find((m) => m.provider === provider && (m.model ?? m.id) === id) ?? null;
  } else if (fallbackModel?.provider && fallbackModel?.model) {
    targetModel = models.find((m) => m.provider === fallbackModel.provider && (m.model ?? m.id) === fallbackModel.model) ?? null;
  } else if (catalogs.defaultModel?.provider && catalogs.defaultModel?.model) {
    targetModel = models.find((m) => m.provider === catalogs.defaultModel.provider && (m.model ?? m.id) === catalogs.defaultModel.model) ?? null;
  }

  const rawEfforts = targetModel?.reasoning?.efforts;
  const efforts = Array.isArray(rawEfforts) && rawEfforts.length > 0
    ? rawEfforts.map((e) => ({
      value: typeof e === 'string' ? e : (e.id ?? e.value ?? ''),
      label: typeof e === 'string' ? e : (e.label || e.name || e.id || e.value || ''),
    })).filter((e) => e.value)
    : DEFAULT_EFFORT_OPTIONS;

  return [{ value: '', label: defaultLabel }, ...efforts];
}

/**
 * Unified 5-knob Worker / Session configuration grid (工作区 · 模型 · 思考强度 · 权限档位 · Agent 预设).
 * Shared across Bridge new-session default template, Avatar default worker, and Avatar per-chat override.
 */
export function WorkerConfigFields({
  draft,
  onChange,
  catalogs = {},
  disabled = false,
  defaultLabel = '跟随默认',
  fallbackModel = null,
  size = 'md',
  columns = 2,
}) {
  const workspaceOptions = React.useMemo(
    () => buildWorkspaceOptions(catalogs.workspaces, draft.workspace, defaultLabel),
    [catalogs.workspaces, draft.workspace, defaultLabel],
  );

  const modelOptions = React.useMemo(() => [
    { value: '', label: defaultLabel },
    ...(catalogs.models ?? [])
      .map((m) => {
        const provider = m?.provider ?? '';
        const model = m?.model ?? m?.id ?? '';
        if (!provider || !model) return null;
        return { value: `${provider}::${model}`, label: m.label || `${provider} / ${model}` };
      })
      .filter(Boolean),
  ], [catalogs.models, defaultLabel]);

  const effortOptions = React.useMemo(
    () => buildReasoningEffortOptions({ modelKey: draft.modelKey, catalogs, fallbackModel, defaultLabel }),
    [draft.modelKey, catalogs, fallbackModel, defaultLabel],
  );

  const permissionOptions = React.useMemo(() => [
    { value: '', label: defaultLabel },
    ...(catalogs.permissionPresets ?? []).map((p) => ({
      value: p.value,
      label: p.label || p.value,
    })),
  ], [catalogs.permissionPresets, defaultLabel]);

  const agentPresetOptions = React.useMemo(() => {
    const list = (catalogs.agentPresets ?? [])
      .map((p) => {
        const v = p?.value ?? p?.id ?? p?.name ?? '';
        return v ? { value: v, label: p?.label || p?.name || v } : null;
      })
      .filter(Boolean);
    return [{ value: '', label: defaultLabel }, ...list];
  }, [catalogs.agentPresets, defaultLabel]);

  return (
    <div className={columns === 3 ? 'fim-worker-grid' : 'fim-grid-2'}>
      <div className="fim-field">
        <span className="fim-label">工作区 <Tip text="新建会话时使用的目录；留空跟随上级默认" /></span>
        <Select
          size={size}
          value={draft.workspace}
          options={workspaceOptions}
          onChange={(v) => onChange('workspace', v)}
          disabled={disabled}
          searchable
          ariaLabel="工作区"
        />
      </div>

      <div className="fim-field">
        <span className="fim-label">模型</span>
        <Select
          size={size}
          value={draft.modelKey}
          options={modelOptions}
          onChange={(v) => onChange('modelKey', v)}
          disabled={disabled}
          searchable
          ariaLabel="模型"
        />
      </div>

      <div className="fim-field">
        <span className="fim-label">思考强度 <Tip text="按当前选定模型支持的思考档位调节推理深度" /></span>
        <Select
          size={size}
          value={draft.reasoningEffort}
          options={effortOptions}
          onChange={(v) => onChange('reasoningEffort', v)}
          disabled={disabled}
          searchable={false}
          ariaLabel="思考强度"
        />
      </div>

      <div className="fim-field">
        <span className="fim-label">权限档位 <Tip text="只读档位下飞书工具自动拦截所有写操作；审批档位发消息前先经确认" /></span>
        <Select
          size={size}
          value={draft.permissionPreset}
          options={permissionOptions}
          onChange={(v) => onChange('permissionPreset', v)}
          disabled={disabled}
          ariaLabel="权限档位"
        />
      </div>

      <div className="fim-field">
        <span className="fim-label">Agent 预设</span>
        {agentPresetOptions.length > 1 ? (
          <Select
            size={size}
            value={draft.agentPreset}
            options={agentPresetOptions}
            onChange={(v) => onChange('agentPreset', v)}
            disabled={disabled}
            ariaLabel="Agent 预设"
          />
        ) : (
          <input
            className={`fim-input ${size === 'sm' ? 'fim-input-sm' : ''}`}
            placeholder={defaultLabel}
            value={draft.agentPreset}
            onChange={(e) => onChange('agentPreset', e.target.value)}
            disabled={disabled}
          />
        )}
      </div>
    </div>
  );
}

/**
 * Click-to-copy compact inline button for IDs (e.g. App ID).
 */
export function CopyButton({ text, title = '复制' }) {
  const [copied, setCopied] = React.useState(false);
  const timerRef = React.useRef(null);
  React.useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);
  return (
    <button
      type="button"
      className="fim-btn fim-btn-ghost fim-btn-sm fim-btn-icon"
      title={copied ? '已复制' : title}
      onClick={() => {
        const write = navigator?.clipboard?.writeText?.(text);
        if (!write || typeof write.then !== 'function') return;
        write.then(() => {
          setCopied(true);
          if (timerRef.current) clearTimeout(timerRef.current);
          timerRef.current = setTimeout(() => {
            timerRef.current = null;
            setCopied(false);
          }, 1500);
        }).catch(() => {});
      }}
    >
      <Icon name={copied ? 'check' : 'copy'} size={13} style={copied ? { color: 'var(--fim-ok)' } : undefined} />
    </button>
  );
}

export function skinLabel(skins, skinId) {
  if (!skinId || skinId === 'none') return '默认无皮肤';
  const hit = Array.isArray(skins) ? skins.find((s) => s?.id === skinId) : null;
  return hit?.name || skinId;
}

/**
 * Visual miniature-card radio selector backed by `/api/feishu-im/skin-preview?id=...`.
 * Supports light/dark live preview toggle, roving keyboard focus, and wireframe fallback on load error.
 */
export function SkinPicker({
  skins = [],
  value = 'none',
  onChange,
  disabled = false,
  allowInherit = false,
  inheritLabel = '跟随默认',
  inheritDescription = '继承分身默认卡片皮肤',
  compact = false,
  ariaLabel = '卡片皮肤',
}) {
  const [failedUrls, setFailedUrls] = React.useState(() => ({}));

  const options = React.useMemo(() => {
    const base = Array.isArray(skins) && skins.length > 0
      ? skins
      : [{ id: 'none', name: '默认无皮肤', description: '飞书原生声明式 Card 2.0 样式', previewUrl: null, swatch: null }];
    if (!allowInherit) return base;
    return [
      {
        id: '',
        name: inheritLabel,
        description: inheritDescription,
        previewUrl: null,
        colors: null,
        swatch: null,
        isInherit: true,
      },
      ...base,
    ];
  }, [allowInherit, inheritDescription, inheritLabel, skins]);

  const rawSelectedId = allowInherit && (value === null || value === undefined || value === '')
    ? ''
    : (typeof value === 'string' && value ? value : 'none');
  const selectedId = options.some((o) => o.id === rawSelectedId)
    ? rawSelectedId
    : (allowInherit ? '' : 'none');

  return (
    <div
      className="fim-skin-grid"
      data-compact={compact ? 'true' : undefined}
      role="radiogroup"
      aria-label={ariaLabel}
    >
      {options.map((opt) => {
        const active = selectedId === opt.id;
        const showImg = Boolean(opt.previewUrl && !failedUrls[opt.previewUrl]);
        const bodyBg = opt.isInherit ? undefined : '#ffffff';
        const bannerBg = opt.colors?.headerBg?.light_mode || undefined;
        return (
          <button
            key={opt.id || '__inherit__'}
            type="button"
            role="radio"
            aria-checked={active}
            className="fim-skin-card"
            data-active={active ? 'true' : undefined}
            disabled={disabled}
            onClick={() => {
              if (disabled || selectedId === opt.id) return;
              onChange?.(opt.isInherit ? null : opt.id);
            }}
          >
            <span
              className="fim-skin-thumb"
              data-kind={opt.isInherit ? 'inherit' : (showImg ? 'image' : 'plain')}
              style={bodyBg ? { background: bodyBg } : undefined}
            >
              {opt.isInherit ? (
                <span>继承上级设置</span>
              ) : showImg ? (
                <>
                  <span className="fim-skin-banner" style={bannerBg ? { background: bannerBg } : undefined}>
                    <img
                      src={opt.previewUrl}
                      alt={opt.name}
                      loading="lazy"
                      onError={() => setFailedUrls((prev) => (prev[opt.previewUrl] ? prev : { ...prev, [opt.previewUrl]: true }))}
                    />
                  </span>
                  <span className="fim-skin-mock-body" aria-hidden="true">
                    <span />
                    <span />
                  </span>
                </>
              ) : (
                <span className="fim-skin-wireframe" aria-hidden="true">
                  <span style={opt.swatch?.accent ? { background: opt.swatch.accent, opacity: 0.72 } : undefined} />
                  <span />
                  <span />
                </span>
              )}
              {active && (
                <span className="fim-skin-check" aria-hidden="true">
                  <Icon name="check" size={10} />
                </span>
              )}
            </span>
            <span className="fim-skin-head">
              <span className="fim-skin-name" title={opt.name}>{opt.name}</span>
              {opt.swatch && (
                <span className="fim-skin-swatches" aria-hidden="true">
                  <span className="fim-skin-dot" style={{ background: opt.swatch.light }} />
                  <span className="fim-skin-dot" style={{ background: opt.swatch.dark }} />
                </span>
              )}
            </span>
            {opt.description && (
              <span className="fim-skin-desc" title={opt.description}>{opt.description}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
