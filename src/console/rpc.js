/**
 * Layer 4 · Management Console RPC handler & DSH Host carrier registration.
 *
 * Exposes 9 grouped RPC methods over DSH's authenticated `/api/feishu-im` channel:
 *   1. console.snapshot
 *   2. app.register   (begin | poll | cancel)
 *   3. app.update     (single-patch explicit save + optional clear)
 *   4. app.reconnect
 *   5. app.health     (live bot/API probe + /page/launcher deep links)
 *   6. user.auth      (begin | poll | cancel | refresh | revoke)
 *   7. binding.list
 *   8. binding.set    (bind | unbind | workspace)
 *   9. skill.manage   (list | read | save | delete | bind)
 */
import {
  buildLauncherUrl,
  buildRegisterAddons,
  loadOfflineScopesSnapshot,
  SCOPE_PRESETS,
} from '../core/scopes.js';
import { isPlaceholderTitle } from '../connectors/session-router.js';

export const RPC_ENDPOINT = 'feishu-im';
export const RPC_PATH = `/api/${RPC_ENDPOINT}`;

export const RPC_METHODS = Object.freeze({
  CONSOLE_SNAPSHOT: 'console.snapshot',
  APP_REGISTER: 'app.register',
  APP_UPDATE: 'app.update',
  APP_RECONNECT: 'app.reconnect',
  APP_HEALTH: 'app.health',
  USER_AUTH: 'user.auth',
  BINDING_LIST: 'binding.list',
  BINDING_SET: 'binding.set',
  SKILL_MANAGE: 'skill.manage',
  AVATAR_MANAGE: 'avatar.manage',
});

function ok(value) {
  return { ok: true, value };
}

function fail(code, message, details = {}) {
  return { ok: false, error: { code, message, details } };
}

function cleanStr(v) {
  return typeof v === 'string' && v.trim() ? v.trim() : '';
}

function summarizePresets() {
  const catalog = loadOfflineScopesSnapshot();
  const defs = [
    { id: SCOPE_PRESETS.ALL, label: '全量 21 域（推荐）', desc: '对齐官方 lark-cli 全量权限与机器人基础事件/回调' },
    { id: SCOPE_PRESETS.CORE, label: '核心 11 域', desc: 'IM、文档、云盘、知识库、多维表格、表格、日历、任务等高频能力' },
    { id: SCOPE_PRESETS.MIN, label: '最小 6 域', desc: '仅 IM、文档、云盘、知识库、Markdown、通讯录' },
  ];
  return {
    catalogVersion: catalog.version,
    domainCount: Object.keys(catalog.domains).length,
    items: defs.map((def) => {
      const withSend = buildRegisterAddons({ preset: def.id, includeSendAsUser: true, catalog });
      const withoutSend = buildRegisterAddons({ preset: def.id, includeSendAsUser: false, catalog });
      return {
        ...def,
        tenantScopes: withSend.scopes.tenant.length,
        userScopes: withSend.scopes.user.length,
        userScopesWithoutSendAsUser: withoutSend.scopes.user.length,
        events: withSend.events.items.tenant.length,
        callbacks: withSend.callbacks.items.length,
      };
    }),
  };
}

function normalizeModelCatalog(modelCatalog) {
  if (!modelCatalog || typeof modelCatalog !== 'object') return [];
  // Official DSH `session.modelCatalog` returns `{ groups: [{ id, name, models: [{ id, name, reasoning }] }], default }`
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

function normalizeSessions(rawSessions, archivedIds = new Set()) {
  if (!Array.isArray(rawSessions)) return [];
  return rawSessions
    .filter((s) => {
      const id = cleanStr(s?.sessionId ?? s?.id);
      if (!id) return false;
      if (archivedIds.has(id)) return false;
      if (s?.origin === 'subagent') return false;
      if (s?.formatStatus === 'migration-required') return false;
      return true;
    })
    .map((s) => {
      const sessionId = cleanStr(s?.sessionId ?? s?.id);
      const title = cleanStr(s?.projections?.values?.title)
        || cleanStr(s?.title)
        || cleanStr(s?.name)
        || sessionId;
      return {
        sessionId,
        title,
        cwd: cleanStr(s?.cwd) || null,
        updatedAt: s?.updatedAt ?? null,
        running: s?.running === true,
      };
    })
    .sort((a, b) => (Number(new Date(b.updatedAt)) || 0) - (Number(new Date(a.updatedAt)) || 0));
}

async function fetchCatalogs(harness, listAgentPresets = null) {
  if (!harness?.available) {
    return { sessions: [], workspaces: [], models: [], permissionPresets: [], agentPresets: [] };
  }
  const [rawSessions, workspaceBaseline, modelCatalog, permCatalog] = await Promise.all([
    harness.listSessions().catch(() => []),
    harness.workspaceBaseline().catch(() => ({ items: [] })),
    harness.modelCatalog().catch(() => null),
    harness.invoke('permissionPresets', 'catalog', {}).catch(() => null),
  ]);

  let agentPresets = [];
  if (typeof listAgentPresets === 'function') {
    try {
      const raw = await listAgentPresets();
      agentPresets = Array.isArray(raw) ? raw : [];
    } catch {}
  }

  const archivedIds = new Set(Array.isArray(workspaceBaseline?.archivedSessionIds) ? workspaceBaseline.archivedSessionIds : []);
  const sessions = normalizeSessions(rawSessions, archivedIds);
  const workspaces = Array.isArray(workspaceBaseline?.items) ? workspaceBaseline.items : [];
  const models = normalizeModelCatalog(modelCatalog);
  const defaultModel = modelCatalog?.default ?? null;
  const permissionPresets = Array.isArray(permCatalog?.options) ? permCatalog.options : [];

  return { sessions, workspaces, models, defaultModel, permissionPresets, agentPresets };
}

function buildLauncherLinks(app, { includeSendAsUser = true } = {}) {
  if (!app?.appId) return null;
  const catalog = loadOfflineScopesSnapshot();
  return {
    all: buildLauncherUrl({
      brand: app.brand,
      appId: app.appId,
      addons: buildRegisterAddons({ preset: SCOPE_PRESETS.ALL, includeSendAsUser, catalog }),
    }),
    core: buildLauncherUrl({
      brand: app.brand,
      appId: app.appId,
      addons: buildRegisterAddons({ preset: SCOPE_PRESETS.CORE, includeSendAsUser, catalog }),
    }),
    min: buildLauncherUrl({
      brand: app.brand,
      appId: app.appId,
      addons: buildRegisterAddons({ preset: SCOPE_PRESETS.MIN, includeSendAsUser, catalog }),
    }),
  };
}

export function createConsoleRpcHandler({
  core,
  skills,
  connectors,
  listAgentPresets = null,
  version = '0.1.0',
  logger = console,
}) {
  async function ensureBotStartedIfReady() {
    const botStatus = connectors.bot.getStatus();
    if (core.configStore.app && (botStatus.state === 'stopped' || botStatus.state === 'unconfigured')) {
      await connectors.bot.start().catch((err) => {
        logger.warn?.('[feishu-im] auto-start bot failed:', err?.message);
      });
    }
  }

  async function enrichBindingTitles(sessions = []) {
    if (typeof connectors?.bot?.resolveChatTitle !== 'function' || !core.configStore.app) return;
    const bindings = connectors.router.listBindings();
    const stale = bindings.filter((b) => isPlaceholderTitle(b.title));
    if (!stale.length) return;
    const sessionTitleMap = new Map(sessions.map((s) => [s.sessionId, s.title]));
    await Promise.all(stale.slice(0, 10).map(async (b) => {
      try {
        const title = await connectors.bot.resolveChatTitle({
          chatId: b.chatId,
          chatType: b.chatType,
        });
        if (!title) return;
        await connectors.router.updateTitle(b.chatId, title);
        const curSessTitle = b.sessionId ? sessionTitleMap.get(b.sessionId) : '';
        if (b.sessionId && (isPlaceholderTitle(curSessTitle) || curSessTitle === b.chatId.slice(-6))) {
          await connectors.harness?.renameSession?.(b.sessionId, title).catch(() => undefined);
          const sessObj = sessions.find((s) => s.sessionId === b.sessionId);
          if (sessObj) sessObj.title = title;
        }
      } catch {}
    }));
  }

  return async function handle(method, payload) {
    const input = payload && typeof payload === 'object' ? payload : {};

    switch (method) {
      case RPC_METHODS.CONSOLE_SNAPSHOT: {
        const [hasSecret, skillList, catalogs] = await Promise.all([
          core.configStore.resolveSecret().then(Boolean).catch(() => false),
          skills.listAll(),
          fetchCatalogs(connectors.harness, listAgentPresets),
        ]);
        await enrichBindingTitles(catalogs.sessions);
        const app = core.configStore.app;
        return ok({
          version,
          app,
          hasSecret,
          bot: connectors.bot.getStatus(),
          avatar: connectors.avatar?.status?.() ?? null,
          registration: core.registration.status(),
          userAuth: core.userAuth.status(),
          bindings: connectors.router.listBindings(),
          skills: { ...skillList, customDir: skills.customDir },
          presets: summarizePresets(),
          launcherUrls: buildLauncherLinks(app),
          catalogs,
        });
      }

      case RPC_METHODS.APP_REGISTER: {
        const action = cleanStr(input.action) || 'poll';
        if (action === 'begin') {
          const result = await core.registration.begin({
            brand: input.brand,
            preset: input.preset,
            domains: Array.isArray(input.domains) ? input.domains : null,
            includeSendAsUser: input.includeSendAsUser !== false,
            appId: cleanStr(input.appId) || null,
            createOnly: input.createOnly === true,
            ...(input.appPreset && typeof input.appPreset === 'object' ? { appPreset: input.appPreset } : {}),
          });
          return ok({ registration: result });
        }
        if (action === 'cancel') {
          return ok({ registration: core.registration.cancel() });
        }
        if (action === 'poll') {
          const reg = core.registration.status();
          if (reg.state === 'succeeded') {
            await ensureBotStartedIfReady();
          }
          return ok({
            registration: reg,
            app: core.configStore.app,
            bot: connectors.bot.getStatus(),
            launcherUrls: buildLauncherLinks(core.configStore.app),
          });
        }
        return fail('bad-request', `未知 app.register action: ${action}`);
      }

      case RPC_METHODS.APP_UPDATE: {
        if (input.clear === true) {
          await connectors.avatar?.updateConfig?.({ enabled: false, directEnabled: false }).catch(() => undefined);
          await connectors.bot.stop().catch(() => undefined);
          await core.userAuth.revoke().catch(() => undefined);
          await core.configStore.clearApp();
          core.client.invalidate();
          return ok({ app: null, hasSecret: false, bot: connectors.bot.getStatus() });
        }

        const existing = core.configStore.app;
        const appId = cleanStr(input.appId) || existing?.appId || '';
        const appSecret = cleanStr(input.appSecret) || undefined;
        if (!appId) {
          return fail('bad-request', '缺少 appId，请先扫码创建或手动填写飞书应用 App ID');
        }

        const credentialChanged = Boolean(
          appSecret
          || (input.appId && input.appId !== existing?.appId)
          || (input.brand && input.brand !== existing?.brand),
        );

        const patch = { appId };
        const copyFields = [
          'brand', 'botName', 'workspace', 'model', 'reasoningEffort', 'agentPreset',
          'permissionPreset', 'busyMode', 'reactionEnabled', 'reactionEmoji',
          'respondToBotMessages', 'access', 'boundSkills',
        ];
        for (const key of copyFields) {
          if (Object.hasOwn(input, key)) patch[key] = input[key];
        }
        if (!existing) {
          patch.connectedAt = new Date().toISOString();
        }

        const saved = await core.configStore.saveApp(patch, { appSecret });
        if (credentialChanged) {
          core.client.invalidate();
          await connectors.bot.start().catch((err) => {
            logger.warn?.('[feishu-im] bot start after app.update failed:', err?.message);
          });
        } else {
          connectors.bot.syncPolicy();
          await ensureBotStartedIfReady();
        }

        const hasSecret = Boolean(await core.configStore.resolveSecret().catch(() => null));
        return ok({
          app: saved,
          hasSecret,
          bot: connectors.bot.getStatus(),
          launcherUrls: buildLauncherLinks(saved),
        });
      }

      case RPC_METHODS.APP_RECONNECT: {
        await connectors.bot.reconnect();
        return ok({ bot: connectors.bot.getStatus() });
      }

      case RPC_METHODS.APP_HEALTH: {
        const app = core.configStore.app;
        const hasSecret = Boolean(await core.configStore.resolveSecret().catch(() => null));
        const includeSendAsUser = input.includeSendAsUser !== false;
        let apiOk = false;
        let apiError = null;
        let botInfo = null;

        if (app && hasSecret) {
          try {
            const res = await core.client.request({
              method: 'GET',
              path: '/open-apis/bot/v3/info',
              identity: 'bot',
            });
            botInfo = res?.bot ?? res?.data?.bot ?? null;
            apiOk = true;
            if (botInfo && (botInfo.app_name || botInfo.open_id)) {
              await core.configStore.saveApp({
                ...(botInfo.app_name ? { botName: botInfo.app_name } : {}),
                ...(botInfo.open_id ? { botOpenId: botInfo.open_id } : {}),
              }).catch(() => undefined);
            }
          } catch (err) {
            apiOk = false;
            apiError = err?.message || String(err);
          }
        }

        const latestApp = core.configStore.app;
        return ok({
          configured: Boolean(latestApp && hasSecret),
          apiOk,
          apiError,
          botInfo,
          app: latestApp,
          bot: connectors.bot.getStatus(),
          userAuth: core.userAuth.status(),
          launcherUrls: buildLauncherLinks(latestApp, { includeSendAsUser }),
        });
      }

      case RPC_METHODS.USER_AUTH: {
        const action = cleanStr(input.action) || 'poll';
        if (action === 'begin') {
          const status = await core.userAuth.beginLogin({
            preset: input.preset,
            domains: Array.isArray(input.domains) ? input.domains : null,
            extraScopes: Array.isArray(input.extraScopes) ? input.extraScopes : [],
            includeSendAsUser: input.includeSendAsUser !== false,
          });
          return ok({ userAuth: status });
        }
        if (action === 'poll') {
          return ok({ userAuth: core.userAuth.status() });
        }
        if (action === 'cancel') {
          core.userAuth.cancelLogin();
          return ok({ userAuth: core.userAuth.status() });
        }
        if (action === 'refresh') {
          await core.userAuth.refreshAccessToken({ force: true });
          return ok({ userAuth: core.userAuth.status() });
        }
        if (action === 'revoke') {
          await connectors.avatar?.updateConfig?.({ enabled: false, directEnabled: false }).catch(() => undefined);
          const status = await core.userAuth.revoke();
          return ok({ userAuth: status, avatar: connectors.avatar?.status?.() ?? null });
        }
        return fail('bad-request', `未知 user.auth action: ${action}`);
      }

      case RPC_METHODS.BINDING_LIST: {
        const action = cleanStr(input.action) || 'list';
        if (action === 'discover') {
          if (typeof connectors?.bot?.discoverBindTargets !== 'function') {
            return ok({ targets: [] });
          }
          const targets = await connectors.bot.discoverBindTargets({ query: cleanStr(input.query) });
          return ok({ targets });
        }
        const [rawSessions, baseline] = connectors.harness?.available
          ? await Promise.all([
            connectors.harness.listSessions().catch(() => []),
            connectors.harness.workspaceBaseline().catch(() => ({})),
          ])
          : [[], {}];
        const archivedIds = new Set(Array.isArray(baseline?.archivedSessionIds) ? baseline.archivedSessionIds : []);
        const sessions = normalizeSessions(rawSessions, archivedIds);
        await enrichBindingTitles(sessions);
        return ok({
          bindings: connectors.router.listBindings(),
          sessions,
        });
      }

      case RPC_METHODS.BINDING_SET: {
        const action = cleanStr(input.action);
        const chatId = cleanStr(input.chatId);
        if (!chatId) return fail('bad-request', '缺少 chatId');

        if (action === 'bind') {
          const sessionId = cleanStr(input.sessionId);
          if (!sessionId) return fail('bad-request', '缺少 sessionId');
          const binding = await connectors.router.bind(chatId, sessionId, {
            chatType: cleanStr(input.chatType) || undefined,
            title: cleanStr(input.title) || undefined,
          });
          return ok({ binding, bindings: connectors.router.listBindings() });
        }
        if (action === 'unbind') {
          const binding = await connectors.router.unbind(chatId);
          return ok({ binding, bindings: connectors.router.listBindings() });
        }
        if (action === 'workspace') {
          const binding = await connectors.router.setNextWorkspace(chatId, input.workspace ?? null);
          return ok({ binding, bindings: connectors.router.listBindings() });
        }
        if (action === 'worker') {
          const binding = await connectors.router.setChatWorker(chatId, input.worker ?? null, { busyMode: input.busyMode });
          return ok({ binding, bindings: connectors.router.listBindings() });
        }
        return fail('bad-request', `未知 binding.set action: ${action}`);
      }

      case RPC_METHODS.SKILL_MANAGE: {
        const action = cleanStr(input.action) || 'list';
        if (action === 'list') {
          const list = await skills.listAll();
          return ok({
            ...list,
            customDir: skills.customDir,
            boundSkills: core.configStore.app?.boundSkills ?? { default: [], avatarDefault: [], chats: {} },
          });
        }
        if (action === 'read') {
          const name = cleanStr(input.name);
          if (!name) return fail('bad-request', '缺少技能名称');
          const doc = await skills.readRaw(name, { prefer: input.prefer === 'bundled' ? 'bundled' : 'custom' });
          if (!doc) return fail('not-found', `未找到技能: ${name}`);
          return ok({ skill: doc });
        }
        if (action === 'save') {
          const name = cleanStr(input.name);
          if (!name) return fail('bad-request', '缺少技能名称');
          const saved = await skills.saveCustom(name, input.content, { file: input.file, derive: input.derive === true, create: input.create === true });
          const list = await skills.listAll();
          return ok({ saved, ...list, customDir: skills.customDir });
        }
        if (action === 'delete_file') {
          const name = cleanStr(input.name);
          if (!name) return fail('bad-request', '缺少技能名称');
          return ok(await skills.deleteCustomFile(name, input.file));
        }
        if (action === 'delete') {
          const name = cleanStr(input.name);
          if (!name) return fail('bad-request', '缺少技能名称');
          const result = await skills.deleteCustom(name);
          const list = await skills.listAll();
          return ok({ ...result, ...list, customDir: skills.customDir });
        }
        if (action === 'bind') {
          const app = core.configStore.app;
          if (!app) {
            return fail('bad-request', '请先完成飞书应用接入，再绑定会话默认技能');
          }
          const chatId = cleanStr(input.chatId);
          const boundSkills = await core.configStore.updateBoundSkills((prev) => {
            const next = {
              default: Array.isArray(input.defaultSkills) ? input.defaultSkills : prev.default,
              avatarDefault: Array.isArray(input.avatarDefaultSkills) ? input.avatarDefaultSkills : prev.avatarDefault,
              chats: { ...prev.chats },
            };
            if (chatId) {
              if (Array.isArray(input.chatSkills) && input.chatSkills.length > 0) {
                next.chats[chatId] = input.chatSkills;
              } else {
                delete next.chats[chatId];
              }
            }
            return next;
          });
          return ok({ boundSkills });
        }
        return fail('bad-request', `未知 skill.manage action: ${action}`);
      }

      case RPC_METHODS.AVATAR_MANAGE: {
        const avatar = connectors.avatar;
        if (!avatar) return fail('unavailable', '分身轮询模块未加载');
        const action = cleanStr(input.action) || 'status';
        if (action === 'status') {
          return ok({ avatar: avatar.status() });
        }
        if (action === 'config') {
          const updated = await avatar.updateConfig(input);
          return ok({ avatar: updated });
        }
        if (action === 'poll') {
          const result = await avatar.pollOnce({ forceAll: true });
          return ok({ result, avatar: avatar.status() });
        }
        if (action === 'flush') {
          const result = await avatar.flush(cleanStr(input.chatId) || null);
          return ok({ result, avatar: avatar.status() });
        }
        if (action === 'discover') {
          const groups = await avatar.discoverGroups({
            query: cleanStr(input.query),
            limit: input.limit,
          });
          return ok({ groups });
        }
        if (action === 'add_group') {
          const updated = await avatar.addGroup({
            chatId: input.chatId,
            title: cleanStr(input.title),
            mode: cleanStr(input.mode) || 'mention',
            keywords: Array.isArray(input.keywords) ? input.keywords : [],
            replyToBots: input.replyToBots === true,
          });
          return ok({ avatar: updated });
        }
        if (action === 'update_group') {
          const updated = await avatar.updateGroup(input.chatId, input);
          return ok({ avatar: updated });
        }
        if (action === 'chat_worker') {
          const updated = await avatar.updateChatWorker(input.chatId, input.worker ?? null);
          return ok({ avatar: updated });
        }
        if (action === 'remove_group') {
          const updated = await avatar.removeGroup(input.chatId);
          return ok({ avatar: updated });
        }
        if (action === 'resume_chat') {
          const updated = avatar.resumeChat(input.chatId);
          return ok({ avatar: updated });
        }
        return fail('bad-request', `未知 avatar.manage action: ${action}`);
      }

      default:
        return fail('bad-request', `unknown method: ${String(method)}`);
    }
  };
}

function reply(rpcId, result) {
  const value = result.ok === false
    ? { ...result, error: { ...result.error, details: result.error.details ?? {} } }
    : result;
  return Response.json({ type: 'server-response', rpcId, result: value });
}

/** Register the Management Console RPC handler on DSH Host `ctx.connection.fetch`. */
export function installConsoleRpc(ctx, handler) {
  if (typeof ctx?.connection?.fetch?.register !== 'function') {
    return () => {};
  }
  return ctx.connection.fetch.register({
    path: RPC_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    async fetch(request) {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });
      const contentType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
      if (contentType !== 'application/json') {
        return new Response('content type must be application/json', { status: 415 });
      }
      let body;
      try {
        body = await request.json();
      } catch {
        return new Response('body is not JSON', { status: 400 });
      }
      const rpcId = typeof body?.rpcId === 'string' ? body.rpcId : 'invalid-request';
      const call = body?.payload;
      if (
        body?.type !== 'client-request'
        || typeof body.rpcId !== 'string'
        || body.method !== RPC_ENDPOINT
        || !call
        || typeof call.method !== 'string'
        || !Object.hasOwn(call, 'payload')
      ) {
        return reply(rpcId, fail('bad-request', '无效的管理控制台 RPC 请求'));
      }
      try {
        return reply(rpcId, await handler(call.method, call.payload));
      } catch (error) {
        return reply(rpcId, fail(error?.code ?? 'internal', error?.message ?? String(error)));
      }
    },
  });
}
