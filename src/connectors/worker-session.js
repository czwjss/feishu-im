/**
 * Shared 5-knob Worker configuration normalization and DSH Session provisioning.
 *
 * Used by both `SessionRouter` (Bot) and `AvatarDispatcher` (Personal Avatar) so
 * workspace, model, reasoningEffort, permissionPreset, and agentPreset behave
 * identically across all Feishu sessions.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

function cleanStr(v) {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

export function normalizeModelConfig(value) {
  if (!value || typeof value !== 'object') return null;
  const provider = cleanStr(value.provider);
  const model = cleanStr(value.model);
  if (!provider || !model) return null;
  const reasoningEffort = cleanStr(value.reasoningEffort);
  return Object.freeze({ provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) });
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
    agentPreset: cleanStr(w.agentPreset),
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
 * Example: `resolveEffectiveWorker(chatOverride, avatarDefault, appDefault)`.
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
  let reasoningEffort = null;
  for (const layer of valid) {
    const eff = cleanStr(layer.reasoningEffort) ?? cleanStr(layer.model?.reasoningEffort);
    if (eff) {
      reasoningEffort = eff;
      break;
    }
  }
  return {
    workspace: cleanStr(pick('workspace')),
    model: normalizeModelConfig(pick('model')),
    reasoningEffort,
    permissionPreset: cleanStr(pick('permissionPreset')),
    agentPreset: cleanStr(pick('agentPreset')),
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

export async function applyLiveWorkerConfig({ harness, sessionId, worker, silentPermission = false }) {
  if (!harness || !sessionId || harness.isSessionArchived?.(sessionId)) return;
  const sel = buildModelSelection(worker);
  if (sel) {
    await harness.selectModel?.(sessionId, sel).catch(() => undefined);
  }
  if (worker?.permissionPreset) {
    await harness.setPermission?.(sessionId, worker.permissionPreset, { silent: silentPermission }).catch(() => undefined);
  }
}

export async function provisionWorkerSession({ harness, dshHome = null, worker = {}, title = '' }) {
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
