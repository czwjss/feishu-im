/**
 * Shared 5-knob Worker configuration normalization and DSH Session provisioning.
 *
 * Used by both `BridgeRouter` (single-admin Bot remote bridge) and `AvatarDispatcher`
 * (Personal Avatar) so workspace, model, reasoningEffort, permissionPreset, and
 * agentPreset behave identically while strictly isolating the `feishu-control` preset.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { assertNonControlPreset, CONTROL_PRESET_ID } from '../core/store.js';

export { assertNonControlPreset, CONTROL_PRESET_ID };

function cleanStr(v) {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function sanitizeWorkerPreset(value) {
  const preset = cleanStr(value);
  return preset === CONTROL_PRESET_ID ? null : preset;
}

export function normalizeModelConfig(value) {
  if (!value || typeof value !== 'object') return null;
  const provider = cleanStr(value.provider);
  const model = cleanStr(value.model);
  if (!provider || !model) return null;
  const reasoningEffort = cleanStr(value.reasoningEffort);
  return Object.freeze({ provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) });
}

/** Normalize DSH `session.modelCatalog` (`{ groups }` / `{ models }` / `{ items }`) into a flat array. */
export function normalizeModelCatalog(modelCatalog) {
  if (!modelCatalog || typeof modelCatalog !== 'object') return [];
  if (Array.isArray(modelCatalog.groups)) {
    const out = [];
    for (const group of modelCatalog.groups) {
      const provider = cleanStr(group?.id);
      const groupName = cleanStr(group?.name) || provider;
      for (const m of group?.models ?? []) {
        const model = cleanStr(m?.id ?? m?.model);
        if (!provider || !model) continue;
        const name = cleanStr(m?.name) || model;
        out.push({
          provider,
          model,
          label: `${groupName} / ${name}`,
          reasoning: m?.reasoning ?? null,
        });
      }
    }
    return out;
  }
  if (Array.isArray(modelCatalog.models)) return modelCatalog.models;
  if (Array.isArray(modelCatalog.items)) return modelCatalog.items;
  return [];
}

export function normalizeWorkerDefaults(raw) {
  const w = raw && typeof raw === 'object' ? raw : {};
  const model = normalizeModelConfig(w.model);
  const reasoningEffort = cleanStr(w.reasoningEffort) ?? model?.reasoningEffort ?? null;
  return Object.freeze({
    workspace: cleanStr(w.workspace),
    model,
    reasoningEffort,
    permissionPreset: cleanStr(w.permissionPreset),
    agentPreset: sanitizeWorkerPreset(w.agentPreset),
  });
}

export function normalizeWorkerOverride(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const w = normalizeWorkerDefaults(raw);
  if (!w.workspace && !w.model && !w.reasoningEffort && !w.permissionPreset && !w.agentPreset) {
    return null;
  }
  return w;
}

/**
 * Resolve effective 5-knob Worker settings from highest-priority layer to lowest.
 * Example: `resolveEffectiveWorker(chatOverride, avatarDefault)` (never falls back to Bridge/App).
 */
export function resolveEffectiveWorker(...layers) {
  const valid = layers.filter((l) => l && typeof l === 'object');
  const pick = (key) => {
    for (const layer of valid) {
      const val = layer[key];
      if (val !== undefined && val !== null && val !== '') return val;
    }
    return null;
  };
  let modelLayerIdx = -1;
  let model = null;
  for (let i = 0; i < valid.length; i += 1) {
    const m = normalizeModelConfig(valid[i].model);
    if (m) {
      model = m;
      modelLayerIdx = i;
      break;
    }
  }
  let reasoningEffort = null;
  for (let i = 0; i < valid.length; i += 1) {
    // Do not inherit a lower layer's reasoningEffort after a higher layer overrides to a different model.
    if (modelLayerIdx >= 0 && i > modelLayerIdx) {
      const lowerModel = normalizeModelConfig(valid[i].model);
      if (!lowerModel || lowerModel.provider !== model.provider || lowerModel.model !== model.model) {
        break;
      }
    }
    const eff = cleanStr(valid[i].reasoningEffort) ?? cleanStr(valid[i].model?.reasoningEffort);
    if (eff) {
      reasoningEffort = eff;
      break;
    }
  }
  let agentPreset = null;
  for (const layer of valid) {
    const preset = sanitizeWorkerPreset(layer.agentPreset);
    if (preset) {
      agentPreset = preset;
      break;
    }
  }
  return {
    workspace: cleanStr(pick('workspace')),
    model,
    reasoningEffort,
    permissionPreset: cleanStr(pick('permissionPreset')),
    agentPreset,
  };
}

export function buildModelSelection(worker) {
  if (!worker) return null;
  if (worker.model) {
    return {
      ...worker.model,
      ...(worker.reasoningEffort ? { reasoningEffort: worker.reasoningEffort } : {}),
    };
  }
  if (worker.reasoningEffort) {
    return { reasoningEffort: worker.reasoningEffort };
  }
  return null;
}

export async function readDefaultWorkspaceId(dshHome) {
  if (!dshHome) return null;
  try {
    const raw = JSON.parse(await readFile(join(dshHome, 'storages', 'workspace.json'), 'utf8'));
    const id = raw?.global?.defaultWorkspaceId;
    return typeof id === 'string' && id ? id : null;
  } catch {
    return null;
  }
}

export function pickModelFromProjections(proj) {
  const sel = proj?.modelSelection;
  const picked = (sel?.next?.provider && sel?.next?.model)
    ? sel.next
    : ((sel?.lastUsed?.provider && sel?.lastUsed?.model) ? sel.lastUsed : null);
  return normalizeModelConfig(picked);
}

/**
 * Resolve a DSH-compliant `{ provider, model, reasoningEffort? }` payload for `session.selectModel`
 * (DSH strictly requires `provider` and `model`). When only `reasoningEffort` is given, completes
 * the base model from session projections -> catalog default -> first catalog model.
 */
export async function resolveSessionModelSelection(harness, sessionId, selection) {
  if (!selection || typeof selection !== 'object') return null;
  const provider = cleanStr(selection.provider);
  const model = cleanStr(selection.model);
  const reasoningEffort = cleanStr(selection.reasoningEffort);
  if (provider && model) {
    return { provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) };
  }
  if (!reasoningEffort || !harness) return null;

  let base = null;
  if (typeof harness.getSessionProjections === 'function' && sessionId) {
    const proj = await harness.getSessionProjections(sessionId).catch(() => null);
    base = pickModelFromProjections(proj);
  }
  if (!base) {
    const fetchCatalog = typeof harness.getModelCatalog === 'function'
      ? () => harness.getModelCatalog()
      : (typeof harness.modelCatalog === 'function' ? () => harness.modelCatalog() : null);
    if (fetchCatalog) {
      const catalog = await fetchCatalog().catch(() => null);
      base = normalizeModelConfig(catalog?.default)
        ?? normalizeModelConfig(normalizeModelCatalog(catalog)[0]);
    }
  }
  if (!base) return null;
  return { provider: base.provider, model: base.model, reasoningEffort };
}

export async function applyLiveWorkerConfig({ harness, sessionId, worker, silentPermission = false }) {
  if (!harness || !sessionId || harness.isSessionArchived?.(sessionId)) return;
  const rawSel = buildModelSelection(worker);
  if (rawSel) {
    const sel = await resolveSessionModelSelection(harness, sessionId, rawSel);
    if (sel) {
      await harness.selectModel?.(sessionId, sel).catch(() => undefined);
    }
  }
  if (worker?.permissionPreset) {
    await harness.setPermission?.(sessionId, worker.permissionPreset, { silent: silentPermission }).catch(() => undefined);
  }
}

export async function provisionWorkerSession({
  harness,
  dshHome = null,
  worker = {},
  title = '',
  allowControlPreset = false,
}) {
  if (!allowControlPreset) {
    assertNonControlPreset(worker?.agentPreset);
  }
  const workspaceId = worker.workspace
    ? await harness.ensureWorkspace(worker.workspace).catch(() => null)
    : await readDefaultWorkspaceId(dshHome);

  const sessionId = await harness.createSession({
    ...(workspaceId ? { workspaceId } : {}),
    ...(worker.workspace && !workspaceId ? { cwd: worker.workspace } : {}),
    ...(worker.agentPreset ? { agentPreset: worker.agentPreset } : {}),
  });

  if (title) {
    await harness.renameSession(sessionId, title).catch(() => undefined);
  }
  await applyLiveWorkerConfig({ harness, sessionId, worker, silentPermission: true });
  return sessionId;
}
