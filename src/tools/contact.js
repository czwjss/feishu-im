/**
 * Layer 2 · `feishu_contact` — Contact & directory lookup tool.
 *
 * Actions (all read-only):
 * - `search`:      POST /open-apis/contact/v3/users/search (user-only, unpacks meta_data/display_info)
 * - `lookup`:      POST /open-apis/contact/v3/users/batch_get_id (email/mobile -> open_id, bot or user)
 * - `get`:         GET  /open-apis/contact/v3/users/:userId (bot or user)
 * - `me`:          GET  /open-apis/authen/v1/user_info (user-only)
 * - `departments`: POST /open-apis/contact/v3/departments/search (user-only)
 */
import { FeishuError } from '../core/errors.js';
import {
  assertNotControlSession,
  defineFeishuTool,
  renderToolResult,
  resolveActionIdentity,
  resolveErrorIdentity,
  resolveToolEnv,
} from './contract.js';

function pickI18nName(names) {
  if (!names || typeof names !== 'object') return '';
  for (const key of ['zh_cn', 'zh-CN', 'en_us', 'en-US', 'ja_jp']) {
    if (typeof names[key] === 'string' && names[key].trim()) return names[key].trim();
  }
  for (const val of Object.values(names)) {
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return '';
}

export function normalizeSearchUserItem(item) {
  const meta = item?.meta_data ?? {};
  const openId = item?.id ?? item?.open_id ?? item?.user_id ?? '';
  const name = pickI18nName(meta.i18n_names) || item?.name || '';
  const email = meta.enterprise_mail_address || meta.mail_address || item?.email || '';
  const displayInfo = typeof item?.display_info === 'string'
    ? item.display_info.replace(/<\/?h>/g, '').trim()
    : '';
  return {
    openId,
    name,
    ...(email ? { email } : {}),
    ...(displayInfo ? { displayInfo } : {}),
  };
}

export function createContactTool({ core, harness = null, avatarSendTracker = null, isControlAgent = null }) {
  return defineFeishuTool({
    name: 'feishu_contact',
    description: '查询飞书通讯录：按姓名/拼音/邮箱模糊搜人（search，仅 user）、按邮箱/手机号精确反查 open_id（lookup，默认 user，支持显式 bot）、查用户详情（get）、查当前授权用户（me）、搜部门（departments）。默认以个人用户身份（user）调用。',
    timeoutMs: 30_000,
    isConcurrencySafe: () => true,
    beforeExecute: (_args, context) => assertNotControlSession(context, {
      isControlAgent,
      avatarSendTracker,
      toolName: 'feishu_contact',
    }),
    presentCall: (args) => {
      const action = args?.action ?? '';
      const detail = args?.query || args?.userId || args?.emails?.[0] || args?.mobiles?.[0] || '';
      const kind = action === 'search' || action === 'departments' ? 'search' : 'read';
      return { card: 'generic', kind, title: `查询飞书通讯录（${action}${detail ? `：${detail}` : ''}）` };
    },
    errorContext: (args) => ({
      brand: core.configStore.app?.brand,
      appId: core.configStore.app?.appId,
      identity: resolveErrorIdentity(args?.identity, {
        requireUser: ['search', 'me', 'departments'].includes(args?.action),
      }),
    }),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        identity: { type: 'string', enum: ['auto', 'bot', 'user'], default: 'auto', description: '调用身份：auto（默认 user，未授权直接报错不静默降级）/ user / bot（仅 lookup/get 支持显式 bot）。' },
        action: {
          type: 'string',
          enum: ['search', 'lookup', 'get', 'me', 'departments'],
          description: '查询动作。',
        },
        query: { type: 'string', description: '搜索关键词（姓名、拼音、邮箱或部门名；search/departments 使用）。' },
        userId: { type: 'string', description: '用户 open_id（get 时必填）。' },
        userIds: { type: 'array', items: { type: 'string' }, description: 'search 时按 open_id 数组批量过滤/查资料。' },
        emails: { type: 'array', items: { type: 'string' }, description: 'lookup 时要反查的邮箱列表。' },
        mobiles: { type: 'array', items: { type: 'string' }, description: 'lookup 时要反查的手机号列表。' },
        hasChatted: { type: 'boolean', description: 'search 时优先筛选最近聊过天的联系人。' },
        excludeExternal: { type: 'boolean', description: 'search 时排除外部联系人。' },
        includeResigned: { type: 'boolean', description: 'search 时筛选已离职员工。' },
        limit: { type: 'integer', default: 20, description: '每页条数，1–30，默认 20。' },
        pageToken: { type: 'string', description: '分页游标。' },
      },
      required: ['action'],
    },
    async execute(args, context) {
      const env = await resolveToolEnv(context, harness);
      const limit = Math.min(30, Math.max(1, args.limit ?? 20));

      // 1. Fuzzy search users (strictly user identity)
      if (args.action === 'search') {
        const identity = resolveActionIdentity(core, args.identity, { requireUser: true });
        const hasIds = Array.isArray(args.userIds) && args.userIds.length > 0;
        if (!args.query?.trim() && !hasIds) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'search 需要提供 query 或 userIds' });
        }
        const filter = {};
        if (hasIds) filter.user_ids = args.userIds;
        if (args.hasChatted === true) filter.has_contact = true;
        if (args.excludeExternal === true) filter.exclude_outer_contact = true;
        if (args.includeResigned === true) filter.is_resigned = true;

        const res = await core.client.request({
          method: 'POST',
          path: '/open-apis/contact/v3/users/search',
          params: {
            page_size: limit,
            ...(args.pageToken ? { page_token: args.pageToken } : {}),
          },
          data: {
            ...(args.query?.trim() ? { query: args.query.trim() } : {}),
            ...(Object.keys(filter).length ? { filter } : {}),
          },
          identity,
          signal: env.signal,
        });
        const items = (res?.data?.items ?? []).map(normalizeSearchUserItem);
        return renderToolResult(
          {
            ok: true,
            action: 'search',
            identity,
            items,
            hasMore: Boolean(res?.data?.has_more),
            ...(res?.data?.page_token ? { pageToken: res.data.page_token } : {}),
            ...(res?.data?.notice ? { notice: res.data.notice } : {}),
          },
          `命中 ${items.length} 位联系人`,
        );
      }

      // 2. Exact batch lookup by emails/mobiles (bot or user)
      if (args.action === 'lookup') {
        const emails = Array.isArray(args.emails) ? args.emails.filter(Boolean) : [];
        const mobiles = Array.isArray(args.mobiles) ? args.mobiles.filter(Boolean) : [];
        if (!emails.length && !mobiles.length) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'lookup 至少需要提供 emails 或 mobiles' });
        }
        const identity = resolveActionIdentity(core, args.identity, { defaultIdentity: 'user' });
        const res = await core.client.request({
          method: 'POST',
          path: '/open-apis/contact/v3/users/batch_get_id',
          params: { user_id_type: 'open_id' },
          data: {
            ...(emails.length ? { emails } : {}),
            ...(mobiles.length ? { mobiles } : {}),
          },
          identity,
          signal: env.signal,
        });
        const items = (res?.data?.user_list ?? []).map((u) => ({
          openId: u.user_id ?? '',
          ...(u.email ? { email: u.email } : {}),
          ...(u.mobile ? { mobile: u.mobile } : {}),
        }));
        return renderToolResult({ ok: true, action: 'lookup', identity, items });
      }

      // 3. Get single user profile by open_id (bot or user)
      if (args.action === 'get') {
        if (!args.userId?.trim()) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'get 需要提供 userId（open_id）' });
        }
        const identity = resolveActionIdentity(core, args.identity, { defaultIdentity: 'user' });
        const res = await core.client.request({
          method: 'GET',
          path: `/open-apis/contact/v3/users/${encodeURIComponent(args.userId.trim())}`,
          params: { user_id_type: 'open_id' },
          identity,
          signal: env.signal,
        });
        return renderToolResult({ ok: true, action: 'get', identity, user: res?.data?.user ?? res?.data ?? null });
      }

      // 4. Current authorized user info (user-only)
      if (args.action === 'me') {
        const identity = resolveActionIdentity(core, args.identity, { requireUser: true });
        const res = await core.client.request({
          method: 'GET',
          path: '/open-apis/authen/v1/user_info',
          identity,
          signal: env.signal,
        });
        return renderToolResult({ ok: true, action: 'me', identity, user: res?.data ?? null });
      }

      // 5. Search departments (user-only)
      if (args.action === 'departments') {
        if (!args.query?.trim()) {
          throw new FeishuError({ type: 'validation', subtype: 'missing_param', message: 'departments 需要提供 query 关键词' });
        }
        const identity = resolveActionIdentity(core, args.identity, { requireUser: true });
        const res = await core.client.request({
          method: 'POST',
          path: '/open-apis/contact/v3/departments/search',
          params: {
            department_id_type: 'open_department_id',
            page_size: limit,
            ...(args.pageToken ? { page_token: args.pageToken } : {}),
          },
          data: { query: args.query.trim() },
          identity,
          signal: env.signal,
        });
        const items = (res?.data?.items ?? []).map((d) => ({
          openDepartmentId: d.open_department_id ?? '',
          name: d.name ?? '',
          parentDepartmentId: d.parent_department_id ?? '',
        }));
        return renderToolResult({
          ok: true,
          action: 'departments',
          identity,
          items,
          hasMore: Boolean(res?.data?.has_more),
          ...(res?.data?.page_token ? { pageToken: res.data.page_token } : {}),
        });
      }
    },
  });
}
