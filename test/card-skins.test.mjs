import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  BUILTIN_CARD_SKINS,
  CARD_SKIN_IDS,
  CardSkinStore,
  NO_SKIN_ID,
  SKIN_PREVIEW_PATH,
  applyCardSkin,
  assertValidCardSkinId,
  createCoreRuntime,
  getCardSkin,
  listCardSkins,
  resolveEffectiveCardSkinId,
} from '../src/core/index.js';
import {
  assertCardDensity,
  buildStructuredCard,
  CARD_DENSITY_LIMITS,
  finalizeStructuredCard,
  prepareStructuredCard,
  sanitizeRichMarkdown,
} from '../src/core/card-builder.js';
import { AvatarStore } from '../src/connectors/avatar-store.js';
import { createAvatarService } from '../src/connectors/avatar-service.js';
import { CONTROL_PERSONA_PROMPT } from '../src/connectors/control-preset.js';
import { createControlTool, createFeishuTools } from '../src/tools/index.js';
import {
  RPC_METHODS,
  createConsoleRpcHandler,
  createControlService,
  installConsoleSkinPreview,
} from '../src/console/rpc.js';

function createMemoryCredentials() {
  const map = new Map();
  return {
    async set(key, value) { map.set(key, value); },
    async resolve(key) { return map.has(key) ? { value: map.get(key) } : null; },
    async unset(key) { map.delete(key); },
  };
}

function sampleResolvedSkin(id = 'whale-tailtoss', bannerImageKey = 'img_skin_123') {
  const meta = getCardSkin(id);
  assert.ok(meta, `missing built-in skin ${id}`);
  return { ...meta, bannerImageKey };
}

test('card-skins metadata: ships compact and default 35px animated WebP assets with valid helpers', async () => {
  assert.deepEqual(CARD_SKIN_IDS, ['none', 'whale-tailtoss', 'cat-peek']);
  const listed = listCardSkins();
  assert.equal(listed.length, 3);
  assert.equal(listed[0].id, NO_SKIN_ID);
  assert.equal(listed[0].previewUrl, null);
  for (const meta of BUILTIN_CARD_SKINS) {
    const skin = getCardSkin(meta.id);
    for (const filePath of [skin.filePath, skin.defaultFilePath]) {
      const bytes = await readFile(filePath);
      assert.equal(bytes.subarray(0, 4).toString('ascii'), 'RIFF');
      assert.equal(bytes.subarray(8, 12).toString('ascii'), 'WEBP');
    }
  }
  assert.equal(assertValidCardSkinId('whale-tailtoss'), 'whale-tailtoss');
  assert.equal(assertValidCardSkinId(null, { allowInherit: true }), null);
  assert.equal(assertValidCardSkinId('inherit', { allowInherit: true }), null);
  assert.throws(() => assertValidCardSkinId('unknown-skin'), (err) => err?.code === 'bad-request');
});

test('resolveEffectiveCardSkinId: enforces explicit override and zero cross-channel fallback', () => {
  const avatarConfig = {
    skin: 'whale-tailtoss',
    chatSkins: {
      oc_cat: 'cat-peek',
      oc_plain: 'none',
    },
  };
  const cardsConfig = { defaultSkin: 'cat-peek' };

  // Explicit tool arg always wins
  assert.equal(
    resolveEffectiveCardSkinId({ explicitSkin: 'none', isAvatar: true, chatId: 'oc_cat', avatarConfig, cardsConfig }),
    'none',
  );
  assert.equal(
    resolveEffectiveCardSkinId({ explicitSkin: 'whale-tailtoss', isAvatar: false, chatId: 'oc_any', avatarConfig, cardsConfig }),
    'whale-tailtoss',
  );

  // Avatar precedence: chatSkins (including explicit 'none') -> avatar.skin -> 'none'
  assert.equal(resolveEffectiveCardSkinId({ isAvatar: true, chatId: 'oc_cat', avatarConfig, cardsConfig }), 'cat-peek');
  assert.equal(resolveEffectiveCardSkinId({ isAvatar: true, chatId: 'oc_plain', avatarConfig, cardsConfig }), 'none');
  assert.equal(resolveEffectiveCardSkinId({ isAvatar: true, chatId: 'oc_other', avatarConfig, cardsConfig }), 'whale-tailtoss');
  // Never falls back to cards.defaultSkin when avatar.skin is 'none'
  assert.equal(
    resolveEffectiveCardSkinId({ isAvatar: true, chatId: 'oc_other', avatarConfig: { skin: 'none', chatSkins: {} }, cardsConfig }),
    'none',
  );

  // Non-avatar precedence: cards.defaultSkin -> 'none' (never falls back to avatar.skin)
  assert.equal(resolveEffectiveCardSkinId({ isAvatar: false, chatId: 'oc_cat', avatarConfig, cardsConfig }), 'cat-peek');
  assert.equal(
    resolveEffectiveCardSkinId({ isAvatar: false, chatId: 'oc_cat', avatarConfig, cardsConfig: { defaultSkin: 'none' } }),
    'none',
  );
});

test('buildStructuredCard: compact banner, fixed-width wide badge header, two-zone adaptive table, and odd field stretch', () => {
  const skin = sampleResolvedSkin('whale-tailtoss', 'img_banner_whale', 'img_badge_whale');
  const plain = buildStructuredCard({ content: '收到啦~' });
  const plainExplicitNull = buildStructuredCard({ content: '收到啦~', skin: null });
  assert.equal(plain.contentJson, plainExplicitNull.contentJson);

  const styled = buildStructuredCard({
    title: '灰度发布核对完成',
    subtitle: '20:00 窗口',
    tags: ['待发布'],
    content: '已复核回调幂等与边界重试。',
    fields: [
      { label: '预计窗口', value: '今日 20:00' },
      { label: '回归用例', value: '9 / 9 通过' },
      { label: '卡点', value: '配置联动口径' },
    ],
    skin,
  });
  const card = JSON.parse(styled.contentJson);
  assert.equal(card.schema, '2.0');
  assert.equal(card.header, undefined);
  assert.equal(card.config.width_mode, 'compact');
  assert.deepEqual(card.config.style.color['cus-skin-header-bg'], skin.colors.headerBg);
  assert.equal(card.config.style.color['cus-skin-bg'], undefined);
  assert.deepEqual(card.config.style.color['cus-skin-field-bg'], skin.colors.fieldBg);
  assert.equal(card.body.padding, '0px');

  const bannerBox = card.body.elements[0];
  assert.equal(bannerBox.tag, 'interactive_container');
  assert.equal(bannerBox.background_style, 'cus-skin-header-bg');
  assert.equal(bannerBox.has_border, false);
  assert.equal(bannerBox.elements.length, 1);
  assert.equal(bannerBox.elements[0].tag, 'img');
  assert.equal(bannerBox.elements[0].img_key, 'img_banner_whale');
  assert.equal(bannerBox.elements[0].transparent, true);
  assert.deepEqual(card.body.elements[1], { tag: 'hr', margin: '0px' });
  const bodyItems = card.body.elements.slice(2);
  assert.match(bodyItems[0].content, /\*\*灰度发布核对完成\*\*/);
  assert.match(bodyItems[0].content, /待发布/);
  assert.equal(bodyItems[1].content, `<font color='grey'>20:00 窗口</font>`);
  const fieldRows = bodyItems.filter((el) => el.tag === 'column_set');
  assert.equal(fieldRows.length, 2);
  assert.equal(fieldRows[0].flex_mode, 'bisect');
  assert.equal(fieldRows[0].columns.length, 2);
  assert.equal(fieldRows[0].columns[0].elements[0].background_style, 'cus-skin-field-bg');
  // Odd trailing field spans full width instead of inserting an empty placeholder column
  assert.equal(fieldRows[1].flex_mode, 'stretch');
  assert.equal(fieldRows[1].columns.length, 1);

  // Global `fill` ban: buildStructuredCard strictly rejects widthMode: 'fill'
  assert.throws(
    () => buildStructuredCard({ content: '禁止全宽', widthMode: 'fill', skin }),
    (err) => err?.subtype === 'invalid_param',
  );
  assert.throws(
    () => buildStructuredCard({ content: '禁止全宽', widthMode: 'fill' }),
    (err) => err?.subtype === 'invalid_param',
  );

  // Explicit widthMode: 'default' without table shares the same tinted banner + native body layout
  const defaultSkin = sampleResolvedSkin('whale-tailtoss', 'img_default_whale');
  const defaultCard = JSON.parse(buildStructuredCard({ title: '默认卡', content: '内容', widthMode: 'default', skin: defaultSkin }).contentJson);
  assert.equal(defaultCard.config.width_mode, 'default');
  assert.equal(defaultCard.header, undefined);
  assert.equal(defaultCard.config.style.color['cus-skin-bg'], undefined);
  assert.equal(defaultCard.body.elements[0].background_style, 'cus-skin-header-bg');
  assert.equal(defaultCard.body.elements[0].elements[0].tag, 'img');
  assert.equal(defaultCard.body.elements[0].elements[0].img_key, 'img_default_whale');
  assert.deepEqual(defaultCard.body.elements[1], { tag: 'hr', margin: '0px' });
  assert.match(defaultCard.body.elements[2].content, /\*\*默认卡\*\*/);
  assert.equal(defaultCard.body.elements[3].content, '内容');

  // 3-column complex card uses two-zone layout (single 35px themed banner + full-width native body with title)
  // and single-line native table with unified 'none' header background and adaptive % widths
  const complex3Col = JSON.parse(buildStructuredCard({
    title: '交付自查清单（模板）',
    tags: ['模板', '4 项'],
    content: '以下事项按顺序核对：',
    fields: [
      { label: '适用场景', value: '服务端改动交付前自查' },
      { label: '耗时预估', value: '约 15 分钟' },
      { label: '卡点', value: '配置联动口径' },
    ],
    table: {
      columns: ['检查项', '判定口径', '状态'],
      rows: [
        ['代码改动范围', '仅动本次需求涉及的仓库和模块', '待执行'],
        ['服务端 / 元配置联动', '两边字段名与默认值一致', '待执行'],
      ],
    },
    details: [{ title: '为什么口径要对齐', content: '避免线上偏差' }],
    footer: '自动汇总',
    skin: defaultSkin,
  }).contentJson);
  assert.equal(complex3Col.config.width_mode, 'default');
  assert.deepEqual(complex3Col.config.style.color['cus-skin-header-bg'], defaultSkin.colors.headerBg);
  assert.equal(complex3Col.config.style.color['cus-skin-bg'], undefined);
  assert.deepEqual(complex3Col.config.style.color['cus-skin-field-bg'], defaultSkin.colors.fieldBg);
  assert.equal(complex3Col.body.elements[0].tag, 'interactive_container');
  assert.equal(complex3Col.body.elements[0].background_style, 'cus-skin-header-bg');
  assert.equal(complex3Col.body.elements[0].elements.length, 1);
  assert.equal(complex3Col.body.elements[0].elements[0].tag, 'img');
  assert.equal(complex3Col.body.elements[0].elements[0].img_key, 'img_default_whale');
  assert.deepEqual(complex3Col.body.elements[1], { tag: 'hr', margin: '0px' });
  const nativeBody = complex3Col.body.elements.slice(2);
  // Title renders full-width as the first element of the native body
  assert.match(nativeBody[0].content, /\*\*交付自查清单（模板）\*\*/);
  // Single hero container only (no second tinted band creating a white-stripe sandwich)
  assert.ok(!nativeBody.some((el) => el.tag === 'interactive_container'));
  const rootTable = nativeBody.find((el) => el.tag === 'table');
  assert.ok(rootTable);
  assert.equal(rootTable.row_height, 'low');
  assert.equal(rootTable.row_max_height, undefined);
  assert.equal(rootTable.header_style.background_style, 'grey');
  assert.equal(rootTable.header_style.lines, 1);
  const widthsPx = rootTable.columns.map((c) => Number(c.width.match(/^(\d+)px$/)?.[1]));
  assert.equal(widthsPx.reduce((a, b) => a + b, 0), 568);
  assert.ok(widthsPx.every((w) => w >= 80 && w <= 600));
  assert.ok(widthsPx[1] > widthsPx[0] && widthsPx[0] > widthsPx[2], `expected proportional px widths, got ${widthsPx.join('/')}`);
  assert.ok(nativeBody.some((el) => el.tag === 'collapsible_panel'));
  // Both `details` (Level-2 section) and `footer` get explicit `hr` dividers
  assert.equal(nativeBody.filter((el) => el.tag === 'hr').length, 2);
  // Inline title stays dark bold heading-3 (no dot ●, no tinted font) so colored Level-1 section headings stand apart
  assert.equal(nativeBody[0].text_size, 'heading-3');
  assert.ok(!nativeBody[0].content.includes('●'));
  assert.match(nativeBody[0].content, /^\*\*交付自查清单（模板）\*\*/);
  const dangerCard = JSON.parse(buildStructuredCard({ title: '告警', tone: 'danger', content: '## 根因\n异常', skin: defaultSkin }).contentJson);
  assert.equal(dangerCard.body.elements[2].text_size, 'heading-3');
  assert.equal(dangerCard.body.elements[2].content, '**告警**');
  // No redundant hr between dark top title and first Level-1 heading when there is no intro/fields
  assert.equal(dangerCard.body.elements[3].text_size, 'heading-4');
  assert.equal(dangerCard.body.elements[3].content, `<font color='red'>**根因**</font>`);
  const catSkin = sampleResolvedSkin('cat-peek', 'img_skin_cat');
  const catSectionCard = JSON.parse(buildStructuredCard({ title: '提醒', content: '## 今日事项\n记得喝水', skin: catSkin }).contentJson);
  assert.equal(catSectionCard.body.elements[2].content, '**提醒**');
  assert.equal(catSectionCard.body.elements[3].content, `<font color='orange'>**今日事项**</font>`);
  // Unskinned fields share the same rounded interactive_container grid with 8px spacing and notation/normal hierarchy
  const plainFieldsCard = JSON.parse(buildStructuredCard({
    content: '素卡',
    fields: [{ label: '项1', value: '值1' }, { label: '项2', value: '值2' }],
  }).contentJson);
  const plainFieldRow = plainFieldsCard.body.elements[1];
  assert.equal(plainFieldRow.horizontal_spacing, '8px');
  assert.equal(plainFieldRow.flex_mode, 'bisect');
  assert.equal(plainFieldRow.columns[0].elements[0].tag, 'interactive_container');
  assert.equal(plainFieldRow.columns[0].elements[0].background_style, 'grey');
  assert.equal(plainFieldRow.columns[0].elements[0].corner_radius, '6px');
  assert.equal(plainFieldRow.columns[0].elements[0].elements.length, 2);
  assert.equal(plainFieldRow.columns[0].elements[0].elements[0].text_size, 'notation');
  assert.equal(plainFieldRow.columns[0].elements[0].elements[0].content, `<font color='grey'>项1</font>`);
  assert.equal(plainFieldRow.columns[0].elements[0].elements[1].text_size, 'normal');
  assert.equal(plainFieldRow.columns[0].elements[0].elements[1].content, '值1');

  // >= 4-column table stays on 'default' (fill is globally disabled)
  const wideTable = JSON.parse(buildStructuredCard({
    title: '发布总览',
    content: '汇总',
    table: {
      columns: ['A', 'B', 'C', 'D'],
      rows: [['1', '2', '3', '4']],
    },
    skin: defaultSkin,
  }).contentJson);
  assert.equal(wideTable.config.width_mode, 'default');
  assert.equal(wideTable.body.elements[0].elements[0].img_key, 'img_default_whale');
  assert.ok(wideTable.body.elements.some((el) => el.tag === 'table'));

  // 6-column table keeps column widths on 'auto' for native horizontal scrolling
  const sixCol = JSON.parse(buildStructuredCard({
    table: {
      columns: ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'],
      rows: [['1', '2', '3', '4', '5', '6']],
    },
  }).contentJson);
  assert.deepEqual(sixCol.body.elements[0].columns.map((c) => c.width), ['auto', 'auto', 'auto', 'auto', 'auto', 'auto']);
});

test('CardSkinStore: coalesces uploads, persists disk cache by brand/app/sha256, degrades silently, and guards preview', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-skins-'));
  try {
    const skinsDir = join(dir, 'skins');
    const cachePath = join(dir, 'skin-cache.json');
    const whaleFile = join(skinsDir, 'whale-tailtoss.webp');
    await import('node:fs/promises').then((fs) => fs.mkdir(skinsDir, { recursive: true }));
    await writeFile(whaleFile, Buffer.from('RIFF\x00\x00\x00\x00WEBPv1'));
    await writeFile(join(skinsDir, 'whale-tailtoss-default.webp'), Buffer.from('RIFF\x00\x00\x00\x00WEBPdefault1'));

    let app = { appId: 'cli_a', brand: 'feishu' };
    const configStore = { get app() { return app; } };
    let uploads = 0;
    let releaseUpload;
    const uploadFn = async (skin) => {
      uploads += 1;
      const seq = uploads;
      if (releaseUpload) await releaseUpload;
      return `img_${skin.id}_${seq}`;
    };

    const store = await new CardSkinStore({
      path: cachePath,
      configStore,
      skinsDir,
      uploadFn,
      logger: { warn() {} },
    }).load();

    // Concurrent cold calls share one upload (singleflight)
    let resolveGate;
    releaseUpload = new Promise((r) => { resolveGate = r; });
    const p1 = store.resolveSkin('whale-tailtoss');
    const p2 = store.resolveSkin('whale-tailtoss');
    resolveGate();
    releaseUpload = null;
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(uploads, 1);
    assert.equal(r1.bannerImageKey, 'img_whale-tailtoss_1');
    assert.equal(r2.bannerImageKey, 'img_whale-tailtoss_1');

    // Reloaded store hits disk cache with zero re-uploads
    const reloaded = await new CardSkinStore({
      path: cachePath,
      configStore,
      skinsDir,
      uploadFn,
      logger: { warn() {} },
    }).load();
    const r3 = await reloaded.resolveSkin('whale-tailtoss');
    assert.equal(uploads, 1);
    assert.equal(r3.bannerImageKey, 'img_whale-tailtoss_1');

    // Switching appId invalidates lookup scope automatically
    app = { appId: 'cli_b', brand: 'feishu' };
    const r4 = await reloaded.resolveSkin('whale-tailtoss');
    assert.equal(uploads, 2);
    assert.equal(r4.bannerImageKey, 'img_whale-tailtoss_2');

    // Updating asset bytes changes SHA-256 and triggers upload
    await writeFile(whaleFile, Buffer.from('RIFF\x00\x00\x00\x00WEBPv2-longer'));
    const r5 = await reloaded.resolveSkin('whale-tailtoss');
    assert.equal(uploads, 3);
    assert.equal(r5.bannerImageKey, 'img_whale-tailtoss_3');

    // Default (600x35) variant caches separately from compact (400x35) variant
    const defaultRes = await reloaded.resolveSkin('whale-tailtoss', { variant: 'default' });
    assert.equal(uploads, 4);
    assert.equal(defaultRes.bannerImageKey, 'img_whale-tailtoss_4');
    assert.equal(defaultRes.bannerVariant, 'default');
    await reloaded.resolveSkin('whale-tailtoss', { variant: 'default' });
    assert.equal(uploads, 4);

    // Missing file and upload failures degrade cleanly to null
    assert.equal(await reloaded.resolveSkin('cat-peek'), null);
    assert.equal(await reloaded.resolveSkin('none'), null);
    const failing = await new CardSkinStore({
      path: join(dir, 'fail-cache.json'),
      configStore,
      skinsDir,
      uploadFn: async () => { throw new Error('network down'); },
      logger: { warn() {} },
    }).load();
    assert.equal(await failing.resolveSkin('whale-tailtoss'), null);

    // Preview read strictly enforces whitelist
    assert.equal(await reloaded.readPreview('../skin-cache.json'), null);
    assert.equal(await reloaded.readPreview('none'), null);
    const preview = await reloaded.readPreview('whale-tailtoss');
    assert.equal(preview.mimeType, 'image/webp');
    assert.ok(preview.etag.startsWith('"whale-tailtoss-'));
    assert.equal(preview.buffer.toString('utf8'), 'RIFF\x00\x00\x00\x00WEBPv2-longer');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('feishu_im.send: applies isolated skin rules, blocks upload when avatar suspended, and degrades on errors', async () => {
  const sent = [];
  const resolveCalls = [];
  let nextResolvedSkin = (id, variant = 'compact') => ({
    ...getCardSkin(id),
    bannerImageKey: variant === 'default' ? `img_${id}_default` : `img_${id}`,
  });
  let guardAllowed = true;
  let avatarMode = false;

  const core = {
    configStore: {
      app: { appId: 'cli_t1', brand: 'feishu' },
      cards: { defaultSkin: 'cat-peek' },
    },
    skins: {
      get: (id) => getCardSkin(id),
      async resolveSkin(id, opts) {
        resolveCalls.push({ id, variant: opts?.variant ?? 'compact' });
        return nextResolvedSkin(id, opts?.variant ?? 'compact');
      },
    },
    userAuth: {
      status: () => ({ authorized: true, user: { openId: 'ou_me', name: '我' } }),
    },
    client: {
      resolveIdentity: (req = 'auto') => (req === 'bot' ? 'bot' : 'user'),
      async call(op) {
        return op({
          im: {
            v1: {
              message: {
                create: async (p) => {
                  sent.push(JSON.parse(p.data.content));
                  return { code: 0, data: { message_id: `om_${sent.length}`, chat_id: p.data.receive_id } };
                },
              },
            },
          },
        }, undefined);
      },
    },
  };

  const avatarSendTracker = {
    isEnabled: true,
    avatarConfig: { skin: 'whale-tailtoss', chatSkins: { oc_plain: 'none' } },
    isAvatarSession: () => avatarMode,
    isAvatarAutoTurn: () => avatarMode,
    chatIdForSession: () => 'oc_av',
    guardAvatarOutbound: async () => (guardAllowed ? { allowed: true } : { allowed: false, reason: 'owner_takeover' }),
    beginSelfSend: () => {},
    releaseSelfSend: () => {},
    recordSelfMessage: async () => {},
  };

  const im = createFeishuTools({ core, avatarSendTracker }).find((t) => t.name === 'feishu_im');
  const ctx = { agent: { session: { id: 'sess_1', cwd: '/tmp' } } };

  // Non-avatar compact card uses cards.defaultSkin ('cat-peek') compact variant
  const r1 = await im.execute({ action: 'send', chatId: 'oc_biz', content: '你好' }, ctx);
  assert.equal(r1.skin, 'cat-peek');
  assert.deepEqual(resolveCalls.at(-1), { id: 'cat-peek', variant: 'compact' });
  assert.equal(sent.at(-1).body.elements[0].elements[0].img_key, 'img_cat-peek');

  // Table card resolves single-image default (600x35) variant
  const rTable = await im.execute({
    action: 'send',
    chatId: 'oc_biz',
    title: '清单',
    table: { columns: ['项', '值'], rows: [['a', '1']] },
  }, ctx);
  assert.equal(rTable.skin, 'cat-peek');
  assert.deepEqual(resolveCalls.at(-1), { id: 'cat-peek', variant: 'default' });
  assert.equal(sent.at(-1).config.width_mode, 'default');
  assert.equal(sent.at(-1).body.elements[0].elements[0].tag, 'img');
  assert.equal(sent.at(-1).body.elements[0].elements[0].img_key, 'img_cat-peek_default');

  // Tool schema rejects widthMode: 'fill'
  await assert.rejects(
    () => im.execute({ action: 'send', chatId: 'oc_biz', content: '全宽', widthMode: 'fill' }, ctx),
    (err) => err?.code === 'invalid_enum' || err?.code === 'invalid_param',
  );

  // Explicit skin: 'none' bypasses default skin without touching core.skins
  resolveCalls.length = 0;
  const r2 = await im.execute({ action: 'send', chatId: 'oc_biz', content: '朴素卡片', skin: 'none' }, ctx);
  assert.equal(r2.skin, undefined);
  assert.deepEqual(resolveCalls, []);
  assert.equal(sent.at(-1).config.style, undefined);

  // Avatar session uses avatar.skin ('whale-tailtoss'), and per-chat 'none' opts out
  avatarMode = true;
  const r3 = await im.execute({ action: 'send', chatId: 'oc_av', content: '分身消息' }, ctx);
  assert.equal(r3.skin, 'whale-tailtoss');
  assert.equal(sent.at(-1).body.elements[0].elements[0].img_key, 'img_whale-tailtoss');

  resolveCalls.length = 0;
  const r4 = await im.execute({ action: 'send', chatId: 'oc_plain', content: '关闭该聊皮肤' }, ctx);
  assert.equal(r4.skin, undefined);
  assert.deepEqual(resolveCalls, []);

  // Suspended avatar auto-turn aborts before resolving/uploading banner
  guardAllowed = false;
  resolveCalls.length = 0;
  const r5 = await im.execute({ action: 'send', chatId: 'oc_av', content: '不应上传' }, ctx);
  assert.equal(r5.ok, false);
  assert.deepEqual(resolveCalls, []);

  // Upload failure (resolveSkin -> null) silently sends native card
  guardAllowed = true;
  nextResolvedSkin = () => null;
  const r6 = await im.execute({ action: 'send', chatId: 'oc_av', content: '降级发送' }, ctx);
  assert.equal(r6.ok, true);
  assert.equal(r6.skin, undefined);
  assert.equal(sent.at(-1).config.style, undefined);

  // Invalid skin enum fails fast before any skin upload or message create
  await assert.rejects(
    () => im.execute({ action: 'send', chatId: 'oc_av', content: '非法皮肤', skin: 'bad-skin' }, ctx),
    (err) => err?.code === 'invalid_enum' || err?.code === 'invalid_param',
  );

  // Oversized skinned payload (density-compliant main view + near-30KiB details) falls back cleanly to plain baseCard
  nextResolvedSkin = (id) => ({ ...getCardSkin(id), bannerImageKey: `img_${id}` });
  const r7 = await im.execute({
    action: 'send',
    chatId: 'oc_av',
    content: '汇总',
    details: [
      { title: '详情1', content: '中'.repeat(5000) },
      { title: '详情2', content: '测'.repeat(4850) },
    ],
  }, ctx);
  assert.equal(r7.ok, true);
  assert.equal(r7.skin, undefined);
  assert.equal(sent.at(-1).config.style, undefined);
});

test('AvatarStore, console RPC, feishu_control, and skin-preview endpoint wire config & ETag properly', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-skin-rpc-'));
  try {
    const core = await createCoreRuntime({
      config: { dataDir: dir },
      credentials: createMemoryCredentials(),
      logger: { warn() {}, error() {}, info() {} },
    });
    const avatarStore = await new AvatarStore({
      configPath: join(dir, 'avatar-config.json'),
      statePath: join(dir, 'avatar-state.json'),
    }).load();
    await avatarStore.updateConfig((prev) => ({
      ...prev,
      groups: { oc_g1: { chatId: 'oc_g1', title: '群1', mode: 'mention', keywords: [], replyToBots: false } },
    }));

    const avatarService = createAvatarService({
      core,
      store: avatarStore,
      dispatcher: {
        cancel() {},
        clearRetryState() {},
        status: () => ({ dispatching: false, scheduledAt: null, retryCount: 0, lastError: null }),
        telemetryFor: () => ({ dispatching: false, scheduledAt: null, retryCount: 0, lastError: null }),
      },
      telemetry: new Map(),
      botP2pCache: new Set(),
      muteCache: new Map(),
      now: () => Date.now(),
      getPollConcurrency: () => 4,
      parseCreateTimeMs: (v) => Number(v) || 0,
      isRateLimitError: () => false,
      runWithConcurrency: async (items, _n, fn) => { for (const x of items) await fn(x); },
      getCycleMeta: () => ({ lastCycleAt: null, lastCycleError: null, backoffUntil: 0 }),
      recordRateLimit() {},
      setTelemetry() {},
      resolveChatId: (t) => (typeof t === 'string' ? t : t?.chatId || ''),
      notifyDispatcherSuspended: async () => {},
      emitStateChange() {},
      rescheduleAdaptive() {},
      stop() {},
    });
    const st1 = await avatarService.updateChatSkin('oc_g1', 'cat-peek');
    assert.equal(avatarStore.config.chatSkins.oc_g1, 'cat-peek');
    assert.equal(st1.chats.find((c) => c.chatId === 'oc_g1')?.skin, 'cat-peek');
    await avatarService.updateChatSkin('oc_g1', 'none');
    assert.equal(avatarStore.config.chatSkins.oc_g1, 'none');
    await avatarService.updateChatSkin('oc_g1', null);
    assert.equal(Object.hasOwn(avatarStore.config.chatSkins, 'oc_g1'), false);
    await avatarService.updateChatSkin('oc_g1', 'whale-tailtoss');
    await avatarService.removeGroup('oc_g1');
    assert.equal(Object.hasOwn(avatarStore.config.chatSkins, 'oc_g1'), false);

    const connectors = {
      avatar: avatarService,
      bot: { getStatus: () => ({ state: 'unconfigured' }), syncPolicy() {} },
      router: { state: {} },
      harness: {
        available: true,
        listSessions: async () => ({ items: [] }),
        sessionBaseline: async () => ({ items: [] }),
        workspaceBaseline: async () => ({ items: [], archivedSessionIds: [] }),
        modelCatalog: async () => ({ groups: [], default: null }),
        invoke: async () => ({ options: [] }),
      },
    };
    const svc = createControlService({ core, connectors });
    const rpc = createConsoleRpcHandler({ core, connectors, controlService: svc });

    const snap = await rpc(RPC_METHODS.CONSOLE_SNAPSHOT, {});
    assert.equal(snap.ok, true, snap.error?.message);
    assert.deepEqual(snap.value.cards, { defaultSkin: 'none' });
    assert.equal(snap.value.skins.length, 3);

    const updatedBridge = await rpc(RPC_METHODS.BRIDGE_MANAGE, {
      action: 'config',
      defaultCardSkin: 'whale-tailtoss',
    });
    assert.equal(updatedBridge.ok, true, updatedBridge.error?.message);
    assert.deepEqual(updatedBridge.value.cards, { defaultSkin: 'whale-tailtoss' });

    const bridgeStatus = await rpc(RPC_METHODS.BRIDGE_MANAGE, { action: 'status' });
    assert.equal(bridgeStatus.ok, true, bridgeStatus.error?.message);
    assert.deepEqual(bridgeStatus.value.cards, { defaultSkin: 'whale-tailtoss' });

    const badBridge = await rpc(RPC_METHODS.BRIDGE_MANAGE, {
      action: 'config',
      defaultCardSkin: 'nope',
    });
    assert.equal(badBridge.ok, false);
    assert.equal(badBridge.error.code, 'bad-request');

    const chatSkinRes = await rpc(RPC_METHODS.AVATAR_MANAGE, {
      action: 'chat_skin',
      chatId: 'oc_p1',
      skin: 'cat-peek',
    });
    assert.equal(chatSkinRes.ok, true, chatSkinRes.error?.message);
    assert.equal(chatSkinRes.value.avatar.chatSkins.oc_p1, 'cat-peek');

    // feishu_control covers bridge_config defaultCardSkin, avatar_config skin, avatar_chat_skin set/clear
    const ctrl = createControlTool({
      controlService: svc,
      harness: { sandboxModeOf: () => 'workspace-write' },
      isControlAgent: (agent) => agent?.preset === 'feishu-control',
    });
    const ctrlCtx = { agent: { preset: 'feishu-control', session: { id: 'sess_ctrl' } } };
    await ctrl.execute({ action: 'bridge_config', defaultCardSkin: 'cat-peek' }, ctrlCtx);
    assert.equal(core.configStore.cards.defaultSkin, 'cat-peek');
    await ctrl.execute({ action: 'avatar_config', skin: 'whale-tailtoss' }, ctrlCtx);
    assert.equal(avatarStore.config.skin, 'whale-tailtoss');
    await ctrl.execute({ action: 'avatar_chat_skin', chatId: 'oc_p2', skin: 'none' }, ctrlCtx);
    assert.equal(avatarStore.config.chatSkins.oc_p2, 'none');
    await ctrl.execute({ action: 'avatar_chat_skin', chatId: 'oc_p2', clearSkin: true }, ctrlCtx);
    assert.equal(Object.hasOwn(avatarStore.config.chatSkins, 'oc_p2'), false);
    await assert.rejects(
      () => ctrl.execute({ action: 'avatar_chat_skin', chatId: 'oc_p2', skin: 'invalid' }, ctrlCtx),
      (err) => err?.code === 'invalid_enum' || err?.code === 'bad_request',
    );

    // HTTP preview route serves WebP with ETag / 304 and rejects missing/unknown IDs
    let route = null;
    installConsoleSkinPreview({
      connection: { fetch: { register: (spec) => { route = spec; return () => {}; } } },
    }, core.skins);
    assert.equal(route.path, SKIN_PREVIEW_PATH);
    assert.equal((await route.fetch(new Request(`http://localhost${SKIN_PREVIEW_PATH}`))).status, 400);
    assert.equal((await route.fetch(new Request(`http://localhost${SKIN_PREVIEW_PATH}?id=..%2Fpackage.json`))).status, 404);
    const okRes = await route.fetch(new Request(`http://localhost${SKIN_PREVIEW_PATH}?id=cat-peek`));
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('content-type'), 'image/webp');
    assert.equal(okRes.headers.get('cache-control'), 'private, no-cache');
    assert.equal(okRes.headers.get('x-content-type-options'), 'nosniff');
    const etag = okRes.headers.get('etag');
    assert.ok(etag);
    assert.equal((await okRes.arrayBuffer()).byteLength > 1000, true);
    const notMod = await route.fetch(new Request(`http://localhost${SKIN_PREVIEW_PATH}?id=cat-peek`, {
      headers: { 'if-none-match': etag },
    }));
    assert.equal(notMod.status, 304);
    assert.equal(notMod.headers.get('cache-control'), 'private, no-cache');
    assert.equal(notMod.headers.get('x-content-type-options'), 'nosniff');

    core.dispose();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('applyCardSkin selects default variant for tables and falls back on 30 KiB overflow', async () => {
  const seenVariants = [];
  const fakeSkins = {
    get: (id) => getCardSkin(id),
    resolveSkin: async (id, { variant }) => {
      seenVariants.push(variant);
      return { ...getCardSkin(id), bannerImageKey: `img_${variant}`, bannerVariant: variant };
    },
  };

  const compactInput = { content: '短回复' };
  const compactBase = buildStructuredCard(compactInput);
  const compactApplied = await applyCardSkin(fakeSkins, 'cat-peek', compactInput, compactBase);
  assert.equal(compactApplied.skinId, 'cat-peek');
  assert.deepEqual(seenVariants, ['compact']);

  const tableInput = {
    content: '带表卡片',
    table: { columns: ['列1', '列2'], rows: [['a', 'b']] },
  };
  const tableBase = buildStructuredCard(tableInput);
  const tableApplied = await applyCardSkin(fakeSkins, 'whale-tailtoss', tableInput, tableBase);
  assert.equal(tableApplied.skinId, 'whale-tailtoss');
  assert.deepEqual(seenVariants, ['compact', 'default']);

  // Near-30KiB (30_720B) base card overflowing after skin decoration falls back to baseCard silently
  const bigInput = { content: 'A'.repeat(30_450) };
  const bigBase = buildStructuredCard(bigInput);
  const bigApplied = await applyCardSkin(fakeSkins, 'whale-tailtoss', bigInput, bigBase);
  assert.equal(bigApplied.skinId, NO_SKIN_ID);
  assert.equal(bigApplied.contentJson, bigBase.contentJson);
});

test('skin write no-op guards, cards normalization, and control persona stay consistent', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-skin-noop-'));
  try {
    let emitCount = 0;
    const avatarStore = await new AvatarStore({
      configPath: join(dir, 'avatar-config.json'),
      statePath: join(dir, 'avatar-state.json'),
    }).load();
    const avatarService = createAvatarService({
      core: {
        configStore: { app: null },
        userAuth: { status: () => ({ authorized: false }) },
      },
      store: avatarStore,
      dispatcher: {
        cancel() {},
        clearRetryState() {},
        status: () => ({ dispatching: false, scheduledAt: null, retryCount: 0, lastError: null }),
        telemetryFor: () => ({ dispatching: false, scheduledAt: null, retryCount: 0, lastError: null }),
      },
      telemetry: new Map(),
      botP2pCache: new Set(),
      muteCache: new Map(),
      now: () => Date.now(),
      getPollConcurrency: () => 4,
      parseCreateTimeMs: (v) => Number(v) || 0,
      isRateLimitError: () => false,
      runWithConcurrency: async () => {},
      getCycleMeta: () => ({ lastCycleAt: null, lastCycleError: null, backoffUntil: 0 }),
      recordRateLimit() {},
      setTelemetry() {},
      resolveChatId: (t) => (typeof t === 'string' ? t : t?.chatId || ''),
      notifyDispatcherSuspended: async () => {},
      emitStateChange() { emitCount += 1; },
      rescheduleAdaptive() {},
      stop() {},
    });

    await avatarService.updateChatSkin('oc_same', null);
    assert.equal(emitCount, 0);
    await avatarService.updateChatSkin('oc_same', 'cat-peek');
    assert.equal(emitCount, 1);
    await avatarService.updateChatSkin('oc_same', 'cat-peek');
    assert.equal(emitCount, 1);

    // Invalid persisted cards.defaultSkin normalizes to 'none' and identical bridge update skips saveCards
    let saveCardsCalls = 0;
    const fakeCore = {
      configStore: {
        app: null,
        bridge: { enabled: true },
        cards: { defaultSkin: 'deleted-skin' },
        async resolveSecret() { return ''; },
        async saveBridge(patch) { return { ...this.bridge, ...patch }; },
        async saveCards(patch) {
          saveCardsCalls += 1;
          this.cards = { defaultSkin: patch.defaultSkin };
          return this.cards;
        },
      },
      userAuth: { status: () => ({ authorized: false }) },
      skins: { list: () => listCardSkins() },
      resolveAdmin: () => ({ source: 'none', openId: '' }),
    };
    const svc = createControlService({
      core: fakeCore,
      connectors: {
        avatar: avatarService,
        bot: { getStatus: () => ({ state: 'unconfigured' }), syncPolicy() {} },
        router: { state: {} },
        harness: { available: false },
      },
    });
    assert.deepEqual((await svc.getSystemStatus()).cards, { defaultSkin: 'none' });
    await svc.updateBridgeConfig({ defaultCardSkin: 'none' });
    assert.equal(saveCardsCalls, 0);
    await svc.updateBridgeConfig({ defaultCardSkin: 'cat-peek' });
    assert.equal(saveCardsCalls, 1);
    await svc.updateBridgeConfig({ defaultCardSkin: 'cat-peek' });
    assert.equal(saveCardsCalls, 1);

    assert.match(CONTROL_PERSONA_PROMPT, /28 个 action/);
    assert.match(CONTROL_PERSONA_PROMPT, /defaultCardSkin/);
    assert.match(CONTROL_PERSONA_PROMPT, /avatar_chat_skin/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('embedded GFM tables in content promote in-place to native single-line tables and complex cards auto-widen to default', async () => {
  const skin = sampleResolvedSkin('whale-tailtoss', 'img_default_whale');
  const interleavedInput = {
    title: '么么狐确实是少配了一天',
    tone: 'warning',
    tags: ['配置漏配'],
    content: [
      '是的，少了一天：12-10 开不了新轮。',
      '',
      '| **活动（分组）** | 期次 | 可触发日 |',
      '| :--- | :---: | ---: |',
      '| 拯救么么狐（G1） | 12-07 10:00<br>12-10 08:00 | 7、8、9（3 天） |',
      '| 赏金 \\| `G2 | G3` | 12-09 10:00 ~ 12-11 | 7、8、9、10（4 天） |',
      '',
      '根因：改期次时漏改么么狐。',
    ].join('\n'),
    details: [
      { title: '配置依据', content: '| 键 | 值 |\n| --- | --- |\n| k | v |' },
    ],
  };

  const card = JSON.parse(buildStructuredCard({ ...interleavedInput, skin }).contentJson);
  assert.equal(card.config.width_mode, 'default');
  const body = card.body.elements.slice(2);
  assert.equal(body[0].tag, 'markdown'); // inline heading
  assert.equal(body[1].tag, 'markdown'); // leading prose
  assert.match(body[1].content, /少了一天/);
  assert.equal(body[2].tag, 'table'); // promoted native table in-place
  assert.equal(body[2].row_height, 'low');
  assert.equal(body[2].header_style.background_style, 'grey');
  assert.deepEqual(body[2].columns.map((c) => c.display_name), ['活动（分组）', '期次', '可触发日']);
  assert.deepEqual(body[2].columns.map((c) => c.horizontal_align), ['left', 'center', 'right']);
  assert.equal(body[2].columns.reduce((sum, c) => sum + parseInt(c.width, 10), 0), 568);
  assert.equal(body[2].rows[0].c1, '12-07 10:00 12-10 08:00');
  assert.equal(body[2].rows[1].c0, '赏金 | `G2 | G3`');
  assert.equal(body[3].tag, 'markdown'); // trailing prose preserved after table
  assert.match(body[3].content, /根因/);
  // Level-2 collapsible_panel is separated from main prose by an `hr` divider, and table inside stays Markdown
  assert.equal(body[4].tag, 'hr');
  assert.equal(body[5].tag, 'collapsible_panel');
  assert.equal(body[5].elements[0].tag, 'markdown');

  // applyCardSkin requests matching 'default' banner variant for complex/embedded-table cards
  const requested = [];
  const fakeSkins = {
    get: (id) => getCardSkin(id),
    resolveSkin: async (id, { variant }) => {
      requested.push(variant);
      return { ...getCardSkin(id), bannerImageKey: `img_${variant}` };
    },
  };
  await applyCardSkin(fakeSkins, 'whale-tailtoss', interleavedInput, buildStructuredCard(interleavedInput));
  assert.deepEqual(requested, ['default']);

  // Fenced code blocks containing pipe syntax stay markdown while widening to default
  const fenced = JSON.parse(buildStructuredCard({
    content: '```md\n| a | b |\n| - | - |\n| 1 | 2 |\n```',
    skin,
  }).contentJson);
  assert.equal(fenced.config.width_mode, 'default');
  assert.equal(fenced.body.elements.some((e) => e.tag === 'table'), false);
  // Longer closing fence (```` closing ```) still terminates the block per CommonMark
  const longerClose = JSON.parse(buildStructuredCard({
    content: '```\ncode\n````\n| a | b |\n| - | - |\n| 1 | 2 |',
    skin,
  }).contentJson);
  assert.equal(longerClose.body.elements.some((e) => e.tag === 'table'), true);

  // Auto-width thresholds: long prose, >=5 lines, and >=4 fields widen; short replies stay compact; explicit compact honored
  assert.equal(JSON.parse(buildStructuredCard({ content: '短回复。', skin }).contentJson).config.width_mode, 'compact');
  assert.equal(JSON.parse(buildStructuredCard({ content: '字'.repeat(105), skin }).contentJson).config.width_mode, 'default');
  assert.equal(JSON.parse(buildStructuredCard({ content: '1\n2\n3\n4\n5', skin }).contentJson).config.width_mode, 'default');
  assert.equal(JSON.parse(buildStructuredCard({
    content: '汇总',
    fields: [{ label: 'A', value: '1' }, { label: 'B', value: '2' }, { label: 'C', value: '3' }, { label: 'D', value: '4' }],
    skin,
  }).contentJson).config.width_mode, 'default');
  assert.equal(JSON.parse(buildStructuredCard({ content: '字'.repeat(150), widthMode: 'compact', skin }).contentJson).config.width_mode, 'compact');
});

test('feishu_im.send scheme A: uploads local Markdown images via bot, promotes standalone img, enforces sandbox & limits', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'feishu-embed-img-'));
  const outsideDir = await mkdtemp(join(tmpdir(), 'feishu-embed-out-'));
  try {
    // Minimal valid 16-byte PNG header
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);
    for (let i = 1; i <= 6; i += 1) {
      await writeFile(join(dir, `p${i}.png`), pngBytes);
    }
    await writeFile(join(dir, 'fake.png'), 'not really a png');
    const outsidePng = join(outsideDir, 'secret.png');
    await writeFile(outsidePng, pngBytes);

    const uploads = [];
    const sent = [];
    const resolveSkins = [];
    let guardAllowed = true;
    let isAuto = false;

    const core = {
      configStore: { app: { appId: 'cli_embed', brand: 'feishu' }, cards: { defaultSkin: 'whale-tailtoss' } },
      skins: {
        get: (id) => getCardSkin(id),
        resolveSkin: async (id, { variant }) => {
          resolveSkins.push({ id, variant });
          return { ...getCardSkin(id), bannerImageKey: `img_skin_${variant}` };
        },
      },
      client: {
        call: async (fn, opts) => fn({
          im: {
            v1: {
              image: {
                create: async () => {
                  uploads.push(opts.identity);
                  return { data: { image_key: `img_v3_up_${uploads.length}` } };
                },
              },
              message: {
                create: async (req) => {
                  sent.push(JSON.parse(req.data.content));
                  return { data: { message_id: `om_${sent.length}`, chat_id: req.data.receive_id } };
                },
              },
            },
          },
        }, {}),
      },
    };
    const avatarSendTracker = {
      isAvatarSession: () => isAuto,
      isAutoTurn: () => isAuto,
      chatIdForSession: () => 'oc_av',
      avatarConfig: { skin: 'none', chatSkins: {} },
      guardAvatarOutbound: async () => (guardAllowed ? { allowed: true } : { allowed: false, reason: 'owner_takeover' }),
      withOutboundLocks: async (_c, fn) => fn(),
      beginSelfSend: () => {},
      releaseSelfSend: () => {},
      recordSelfMessage: async () => {},
    };

    const im = createFeishuTools({ core, avatarSendTracker }).find((t) => t.name === 'feishu_im');
    const ctx = { agent: { session: { id: 'sess_img', cwd: dir, sandboxMode: 'workspace-write' } } };

    // Deduplicates ./p1.png and p1.png, uploads once via bot, promotes standalone img + caption, ignores code/https
    const ok = await im.execute({
      action: 'send',
      chatId: 'oc_1',
      content: [
        '先看架构图：',
        '![架构总览](./p1.png)',
        '同图再引用 `![code](./missing.png)` 与 ![外链](https://example.com/a.png)：',
        '![](p1.png)',
      ].join('\n'),
    }, ctx);
    assert.equal(ok.ok, true);
    assert.deepEqual(uploads, ['bot']);
    assert.deepEqual(resolveSkins, [{ id: 'whale-tailtoss', variant: 'default' }]);
    const card = sent[0];
    assert.equal(card.config.width_mode, 'default');
    const body = card.body.elements.slice(2);
    assert.equal(body[0].tag, 'markdown');
    assert.equal(body[1].tag, 'img');
    assert.equal(body[1].img_key, 'img_v3_up_1');
    assert.equal(body[1].scale_type, 'fit_horizontal');
    assert.equal(body[1].corner_radius, '6px');
    assert.equal(body[1].preview, true);
    assert.equal(body[2].tag, 'markdown');
    assert.equal(body[2].text_size, 'notation');
    assert.equal(body[2].content, `<font color='grey'>架构总览</font>`);
    assert.match(body[2].margin, /^4px /);
    assert.equal(body[3].tag, 'markdown');
    assert.match(body[3].content, /`!\[code\]\(\.\/missing\.png\)`/);
    assert.match(body[3].content, /\[图片: 外链\]/);
    // Standalone image without alt emits no caption element
    assert.equal(body[4].tag, 'img');
    assert.equal(body[4].img_key, 'img_v3_up_1');
    assert.equal(body.length, 5);

    // Invalid magic bytes rejected with zero upload
    uploads.length = 0;
    await assert.rejects(
      () => im.execute({ action: 'send', chatId: 'oc_1', content: '![坏图](./fake.png)' }, ctx),
      (err) => err?.code === 'unsupported_image_type' || String(err?.message).includes('"unsupported_image_type"'),
    );
    assert.equal(uploads.length, 0);

    // Outside workspace rejected by sandbox with zero upload
    await assert.rejects(
      () => im.execute({ action: 'send', chatId: 'oc_1', content: `![越权](${outsidePng})` }, ctx),
      (err) => String(err?.message).includes('"type":"policy"'),
    );
    assert.equal(uploads.length, 0);

    // > 5 distinct local images rejected with zero upload
    const sixLines = [1, 2, 3, 4, 5, 6].map((i) => `![图${i}](./p${i}.png)`).join('\n');
    await assert.rejects(
      () => im.execute({ action: 'send', chatId: 'oc_1', content: sixLines }, ctx),
      (err) => err?.code === 'too_many_images' || String(err?.message).includes('"too_many_images"'),
    );
    assert.equal(uploads.length, 0);

    // Suspended avatar auto-turn aborts before uploading
    isAuto = true;
    guardAllowed = false;
    const blocked = await im.execute({ action: 'send', chatId: 'oc_av', content: '![图](./p1.png)' }, ctx);
    assert.equal(blocked.ok, false);
    assert.equal(uploads.length, 0);

    // Inline existing img_key stays inside markdown while widening card to default
    const skin = sampleResolvedSkin('whale-tailtoss', 'img_skin_default');
    const inlineImgCard = JSON.parse(buildStructuredCard({ content: '如图 ![小图](img_v3_keep) 所示', skin }).contentJson);
    assert.equal(inlineImgCard.config.width_mode, 'default');
    assert.equal(inlineImgCard.body.elements[2].tag, 'markdown');
    assert.match(inlineImgCard.body.elements[2].content, /!\[小图\]\(img_v3_keep\)/);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(outsideDir, { recursive: true, force: true });
  }
});

test('feishu_im.send skips implicit skin on quoted replies unless skin is explicit or replyInThread is true', async () => {
  const replies = [];
  let resolveCount = 0;
  const core = {
    configStore: {
      app: { appId: 'cli_reply' },
      cards: { defaultSkin: 'whale-tailtoss' },
      resolveAdminOpenId: () => 'ou_admin',
    },
    userAuth: { status: () => ({ authorized: true, user: { openId: 'ou_owner' } }) },
    paths: { inboxDir: tmpdir() },
    skins: {
      get: (id) => getCardSkin(id),
      resolveSkin: async (id) => {
        resolveCount += 1;
        return sampleResolvedSkin(id, 'img_skin_reply');
      },
    },
    client: {
      call: async (fn) => fn({
        im: {
          v1: {
            message: {
              reply: async (req) => {
                replies.push(JSON.parse(req.data.content));
                return { data: { message_id: `om_r_${replies.length}`, chat_id: 'oc_1' } };
              },
            },
          },
        },
      }, {}),
    },
  };
  const im = createFeishuTools({ core }).find((t) => t.name === 'feishu_im');
  const ctx = { session: { id: 'sess_1' }, permission: { mode: 'default' } };

  await im.execute({ action: 'send', replyToMessageId: 'om_parent', content: '引用回复内容' }, ctx);
  assert.equal(resolveCount, 0);
  assert.equal(replies[0].body.elements[0].tag, 'markdown');
  assert.equal(replies[0].config.style, undefined);

  await im.execute({ action: 'send', replyToMessageId: 'om_parent', skin: 'whale-tailtoss', content: '显式皮肤引用' }, ctx);
  assert.equal(resolveCount, 1);
  assert.equal(replies[1].body.elements[0].tag, 'interactive_container');

  await im.execute({ action: 'send', replyToMessageId: 'om_parent', replyInThread: true, content: '话题回复内容' }, ctx);
  assert.equal(resolveCount, 2);
  assert.equal(replies[2].body.elements[0].tag, 'interactive_container');
});

test('assertCardDensity & feishu_im.send: enforces unified card_too_dense guardrail before uploads with zero bypass', async () => {
  // 1. Exact boundary checks for main-view content (<=220 CJK / 440 width) and single prose paragraph (<=90 CJK / 180 width)
  const threeOkParas = ['字'.repeat(90), '字'.repeat(90), '字'.repeat(40)].join('\n\n');
  assert.doesNotThrow(() => assertCardDensity({ content: threeOkParas }));
  assert.throws(
    () => assertCardDensity({ content: `${threeOkParas}超` }),
    (err) => err?.type === 'validation' && err?.subtype === 'card_too_dense' && err.message.includes('220') && err.hint.includes('details'),
  );
  // 440 ASCII across 3 lines passes; 441 fails
  assert.doesNotThrow(() => assertCardDensity({ content: `${'a'.repeat(180)}\n${'b'.repeat(180)}\n${'c'.repeat(80)}` }));
  assert.throws(
    () => assertCardDensity({ content: `${'a'.repeat(180)}\n${'b'.repeat(180)}\n${'c'.repeat(81)}` }),
    (err) => err?.subtype === 'card_too_dense',
  );
  // Single prose paragraph: 90 CJK passes, 91 CJK fails
  assert.doesNotThrow(() => assertCardDensity({ content: '字'.repeat(90) }));
  assert.throws(
    () => assertCardDensity({ content: '字'.repeat(91) }),
    (err) => err?.subtype === 'card_too_dense' && err.message.includes('90'),
  );
  // List items & fenced code blocks excluded from 90-char single-paragraph rule, while still counted toward 220-char main-view limit
  assert.doesNotThrow(() => assertCardDensity({ content: `- ${'字'.repeat(110)}` }));
  assert.doesNotThrow(() => assertCardDensity({ content: `\`\`\`\n${'字'.repeat(110)}\n\`\`\`` }));
  assert.throws(
    () => assertCardDensity({ content: `\`\`\`\n${'字'.repeat(221)}\n\`\`\`` }),
    (err) => err?.subtype === 'card_too_dense' && err.message.includes('220'),
  );
  // Markdown syntax, <at>, <font>, and link URLs are stripped before measuring visible prose
  const richUnderLimit = `你好 <at user_id="ou_1234567890abcdef1234567890">张三</at> **<font color='green'>正常</font>** [查看完整报告文档](https://example.com/very/long/url/that/would/otherwise/blow/up/the/limit/1234567890) ${'字'.repeat(70)}`;
  assert.doesNotThrow(() => assertCardDensity({ content: richUnderLimit }));

  // 2. Table cell limit (<=30 CJK / 60 width) on both top-level table and embedded GFM pipe tables
  assert.doesNotThrow(() => assertCardDensity({
    content: '结论',
    table: { columns: ['项', '说明'], rows: [['A', '字'.repeat(30)]] },
  }));
  assert.throws(
    () => assertCardDensity({
      content: '结论',
      table: { columns: ['项', '说明'], rows: [['A', '字'.repeat(31)]] },
    }),
    (err) => err?.subtype === 'card_too_dense' && err.message.includes('30') && err.message.includes('说明'),
  );
  // Link URL inside table cell is stripped, counting only visible label
  assert.doesNotThrow(() => assertCardDensity({
    table: { columns: ['项', '链接'], rows: [['单据', '[查看发布单](https://example.com/very/long/release/url/exceeding/60/chars/total)']] },
  }));
  // Embedded GFM pipe table cell > 30 CJK rejected
  assert.throws(
    () => assertCardDensity({
      content: `结论\n\n| 列A | 列B |\n| --- | --- |\n| 1 | ${'字'.repeat(31)} |`,
    }),
    (err) => err?.subtype === 'card_too_dense' && err.message.includes('正文内嵌表格'),
  );

  // 3. Footer: single-line (no \n / <br>) and <= 50 CJK (100 width)
  assert.doesNotThrow(() => assertCardDensity({ content: 'ok', footer: '字'.repeat(50) }));
  assert.throws(
    () => assertCardDensity({ content: 'ok', footer: '字'.repeat(51) }),
    (err) => err?.subtype === 'card_too_dense' && err.message.includes('50'),
  );
  assert.throws(
    () => assertCardDensity({ content: 'ok', footer: '第一行\n第二行' }),
    (err) => err?.subtype === 'card_too_dense' && err.message.includes('换行'),
  );
  assert.throws(
    () => assertCardDensity({ content: 'ok', footer: '第一行<br>第二行' }),
    (err) => err?.subtype === 'card_too_dense' && err.message.includes('换行'),
  );
  assert.doesNotThrow(() => assertCardDensity({
    content: 'ok',
    footer: '[查看完整日志](https://example.com/very/long/footer/link/that/exceeds/thirty/chars)',
  }));

  // 4. Bare long URLs (>30 chars outside [label](url) or inline/fenced code) in content or footer
  assert.doesNotThrow(() => assertCardDensity({ content: '短链 https://example.com/1234567890。' }));
  assert.throws(
    () => assertCardDensity({ content: '长链 https://example.com/12345678901' }),
    (err) => err?.subtype === 'card_too_dense' && err.message.includes('裸长链接'),
  );
  assert.throws(
    () => assertCardDensity({ content: 'ok', footer: '见 https://example.com/12345678901' }),
    (err) => err?.subtype === 'card_too_dense' && err.message.includes('footer') && err.message.includes('裸长链接'),
  );
  // Inline code (single & double backticks), fenced code, and <a href="...">label</a> are allowed
  assert.doesNotThrow(() => assertCardDensity({
    content: '命令 `https://example.com/very/long/url/inside/inline/code/12345` 与 <code>https://example.com/very/long/`tick`/url/12345</code> 与 <a href="https://example.com/very/long/html/link/12345">文档</a>',
  }));
  assert.doesNotThrow(() => assertCardDensity({
    content: '```\nhttps://example.com/very/long/url/inside/fenced/code/12345\n```',
  }));

  // 5. Collapsible details are excluded from the 220-char main-view limit and bare URL check
  assert.doesNotThrow(() => assertCardDensity({
    content: '结论已确认，详情见下方折叠区。',
    details: [{
      title: '完整排查日志',
      content: `${'字'.repeat(600)}\nhttps://example.com/very/long/log/url/allowed/in/details/12345`,
    }],
  }));

  // 6. Integration in feishu_im.send: rejects BEFORE local image read/upload, skin upload, or message.create (both auto & manual, no bypass)
  const dir = await mkdtemp(join(tmpdir(), 'feishu-density-'));
  try {
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);
    await writeFile(join(dir, 'shot.png'), pngBytes);
    let imgUploads = 0;
    let skinResolves = 0;
    let sends = 0;
    let handoverCalls = 0;

    const core = {
      configStore: { app: { appId: 'cli_den', brand: 'feishu' }, cards: { defaultSkin: 'whale-tailtoss' } },
      userAuth: { status: () => ({ authorized: true, user: { openId: 'ou_me' } }) },
      skins: {
        get: (id) => getCardSkin(id),
        resolveSkin: async (id) => { skinResolves += 1; return sampleResolvedSkin(id, 'img_skin'); },
      },
      client: {
        call: async (fn) => fn({
          im: {
            v1: {
              image: { create: async () => { imgUploads += 1; return { data: { image_key: 'img_up' } }; } },
              message: { create: async () => { sends += 1; return { data: { message_id: 'om_ok', chat_id: 'oc_1' } }; } },
            },
          },
        }, {}),
      },
    };
    const adminNotifier = {
      sendHandoverCard: async () => { handoverCalls += 1; return { messageId: 'om_ho', handoverId: 'ho_1' }; },
    };
    let avatarAuto = false;
    let avatarSuspended = false;
    let preflightCalls = 0;
    const avatarSendTracker = {
      isAvatarSession: (sid) => sid === 'sess_av_den',
      isAvatarAutoTurn: (session) => session?.id === 'sess_av_den' && avatarAuto,
      chatIdForSession: (sid) => (sid === 'sess_av_den' ? 'oc_1' : ''),
      avatarConfig: { skin: 'whale-tailtoss', chatSkins: {} },
      guardAvatarOutbound: async (_session, { preflight }) => {
        if (preflight) preflightCalls += 1;
        return avatarSuspended ? { allowed: false, reason: 'owner_takeover', chatId: 'oc_1' } : { allowed: true };
      },
      runWithAvatarOutboundGuard: async (_session, _opts, fn) => ({ blocked: false, result: await fn() }),
      recordSelfMessage: async () => {},
    };
    const im = createFeishuTools({ core, adminNotifier, avatarSendTracker }).find((t) => t.name === 'feishu_im');
    const ctx = { agent: { session: { id: 'sess_manual', header: { cwd: dir } } } };
    const avCtx = { agent: { session: { id: 'sess_av_den', header: { cwd: dir } } } };

    // Schema descriptions reflect quantified limits and removed stale >=4 col fill wording
    assert.ok(!im.parameters.properties.table.description.includes('自动宽屏'));
    assert.ok(im.parameters.properties.content.description.includes('220'));
    assert.ok(im.parameters.properties.content.description.includes('90'));
    assert.ok(im.parameters.properties.table.description.includes('30'));
    assert.ok(im.parameters.properties.footer.description.includes('50'));

    // Dense card with local image & skin rejects in manual turn with ZERO uploads/resolves/sends
    await assert.rejects(
      () => im.execute({
        action: 'send',
        chatId: 'oc_1',
        content: `![截图](./shot.png)\n${'字'.repeat(95)}`,
        footer: '字'.repeat(55),
      }, ctx),
      (err) => err?.code === 'card_too_dense'
        && err.message.includes('单段正文过长（第 1 段）')
        && err.message.includes('footer 过长'),
    );
    assert.equal(imgUploads, 0);
    assert.equal(skinResolves, 0);
    assert.equal(sends, 0);

    // Dense card in active avatar auto-turn also rejects BEFORE network preflight, uploads, or skins
    avatarAuto = true;
    await assert.rejects(
      () => im.execute({ action: 'send', chatId: 'oc_1', content: `![截图](./shot.png)\n${'字'.repeat(95)}` }, avCtx),
      (err) => err?.code === 'card_too_dense',
    );
    assert.equal(preflightCalls, 0);
    assert.equal(imgUploads, 0);
    assert.equal(skinResolves, 0);
    assert.equal(sends, 0);

    // Already-suspended avatar auto-turn fast-blocks immediately rather than prompting a density retry
    avatarSuspended = true;
    const fastBlocked = await im.execute({ action: 'send', chatId: 'oc_1', content: '字'.repeat(95) }, avCtx);
    assert.equal(fastBlocked.ok, false);
    assert.equal(fastBlocked.blocked, true);
    assert.equal(sends, 0);

    // Manual owner-instructed turn in the same avatar session STILL obeys unified card_too_dense guardrail
    avatarAuto = false;
    avatarSuspended = false;
    await assert.rejects(
      () => im.execute({ action: 'send', chatId: 'oc_1', content: '字'.repeat(95) }, avCtx),
      (err) => err?.code === 'card_too_dense',
    );

    // No model bypass parameter accepted
    await assert.rejects(
      () => im.execute({ action: 'send', chatId: 'oc_1', content: 'hi', bypassDensity: true }, ctx),
      (err) => err?.code === 'unknown_param',
    );

    // Handover is NOT subject to card_too_dense
    const ho = await im.execute({
      action: 'handover',
      chatId: 'oc_1',
      content: '字'.repeat(260),
      suggestedReply: '字'.repeat(120),
    }, ctx);
    assert.equal(ho.ok, true);
    assert.equal(handoverCalls, 1);
    assert.equal(CARD_DENSITY_LIMITS.MAX_CONTENT_DISPLAY_WIDTH, 440);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('table adaptive column widths, sanitization, and bare URL compact-width preservation', () => {
  const skin = sampleResolvedSkin('whale-tailtoss', 'img_compact_whale');

  // 1. Wide 4-column table preserves natural pixel widths (>568px total) instead of crushing headers/cells to 80px
  const wide4 = JSON.parse(buildStructuredCard({
    title: '排查对比',
    tone: 'info',
    content: '详见下表：',
    table: {
      columns: ['检查项', '查询存量逻辑', '完整错误信息', '处理建议'],
      rows: [
        ['接口超时', '查询存量订单表 t_order_v2', '完整错误堆栈 timeout 3000ms', '加索引并调大超时'],
      ],
    },
    skin,
  }).contentJson);
  const tbl4 = wide4.body.elements.find((e) => e.tag === 'table');
  assert.equal(tbl4.row_height, 'low');
  assert.equal(tbl4.header_style.background_style, 'grey');
  assert.equal(tbl4.header_style.lines, 1);
  const px4 = tbl4.columns.map((c) => Number(c.width.match(/^(\d+)px$/)?.[1]));
  assert.ok(px4.reduce((a, b) => a + b, 0) > 568, `expected horizontal-scroll natural total > 568px, got ${px4.join('/')}`);
  assert.ok(px4[1] >= 180 && px4[2] >= 200, `expected wide content columns preserved without truncation, got ${px4.join('/')}`);
  assert.ok(px4.every((w) => w >= 80 && w <= 480));

  // Header wider than all cells still preserves header pixel width
  const wideHeader = JSON.parse(buildStructuredCard({
    table: {
      columns: ['查询存量配置项', '完整错误码说明', '线上影响范围评估', '推荐处理方案说明'],
      rows: [['无', '0', '小', '忽略']],
    },
  }).contentJson);
  const pxH = wideHeader.body.elements[0].columns.map((c) => Number(c.width.match(/^(\d+)px$/)?.[1]));
  assert.ok(pxH.every((w) => w >= 120), `headers must not be crushed below natural width: ${pxH.join('/')}`);

  // Compact 3-col table overflowing 368px budget preserves natural widths
  const compactOverflow = JSON.parse(buildStructuredCard({
    widthMode: 'compact',
    table: {
      columns: ['服务名称', '当前状态说明', '负责人姓名'],
      rows: [['gateway-api', '健康检查持续通过', '张明轩']],
    },
  }).contentJson);
  const pxCompact = compactOverflow.body.elements[0].columns.map((c) => Number(c.width.match(/^(\d+)px$/)?.[1]));
  assert.ok(pxCompact.reduce((a, b) => a + b, 0) > 368, `expected compact overflow > 368px, got ${pxCompact.join('/')}`);

  // 2. Bare URL does not falsely widen a short skinned card from compact (400px) to default (600px)
  const bareUrlShort = JSON.parse(buildStructuredCard({
    content: '见 https://internal.example.com/very/long/path/that/exceeds/two/hundred/ascii/characters/abcdefghijklmnopqrstuvwxyz0123456789/abcdefghijklmnopqrstuvwxyz0123456789/end',
    skin,
  }).contentJson);
  assert.equal(bareUrlShort.config.width_mode, 'compact');

  // 3. Deterministic HTML & Unicode Control Picture sanitization
  assert.equal(
    sanitizeRichMarkdown('文件 <code>row_race_2v2_qa.jsp</code>␊报错␀␍␤'),
    '文件 `row_race_2v2_qa.jsp`报错',
  );
  assert.equal(
    sanitizeRichMarkdown('<b><code>row_race_2v2_qa.jsp</code></b> 与 <code><b>kept</b></code>'),
    '**`row_race_2v2_qa.jsp`** 与 `<b>kept</b>`',
  );
  assert.equal(
    sanitizeRichMarkdown('<code>a `b` c</code> 和 <code>`x`</code>'),
    '``a `b` c`` 和 `` `x` ``',
  );
  assert.equal(
    sanitizeRichMarkdown('<b>粗</b> <i>斜</i> <s>删</s> <del>删2</del> <u>底线</u><br/>下一行'),
    '**粗** *斜* ~~删~~ ~~删2~~ 底线\n下一行',
  );
  assert.equal(
    sanitizeRichMarkdown('<a href="https://example.com/doc" target="_blank">文档</a> <a href="javascript:alert(1)">安全</a>'),
    '[文档](https://example.com/doc) 安全',
  );
  assert.equal(
    sanitizeRichMarkdown('片段：<pre><code>const a = 1;\nconst b = 2;</code></pre>'),
    '片段：\n```\nconst a = 1;\nconst b = 2;\n```',
  );
  // Existing inline code spans remain untouched
  assert.equal(sanitizeRichMarkdown('`<code>raw</code>`'), '`<code>raw</code>`');
  // `<pre>` triggers default width mode on skinned card and Control Pictures are stripped from titles/labels
  const preCard = JSON.parse(buildStructuredCard({
    title: '日志␊检查',
    content: '<pre>line1\nline2</pre>',
    skin,
  }).contentJson);
  assert.equal(preCard.config.width_mode, 'default');
  assert.ok(!preCard.body.elements[2].content.includes('\u240A'));
  assert.ok(preCard.body.elements[3].content.includes('```\nline1\nline2\n```'));
});

test('card-builder hardening: bracketed link labels, paren bare URLs, multi-backtick spans, nested HTML, table headers, and compact invariants', () => {
  const skin = sampleResolvedSkin('whale-tailtoss', 'img_compact_whale');

  // 1. Markdown links & <a href> with bracketed Feishu doc titles or escaped brackets must NOT falsely trigger bare-URL errors
  assert.doesNotThrow(() => assertCardDensity({
    content: '详见 [[PRD] 排位赛匹配方案](https://bytedance.feishu.cn/docx/AbCdEfGhIjKlMnOpQrStUvWxYz) 与 [方案 \\[v2\\]](https://bytedance.feishu.cn/wiki/AbCdEfGhIjKlMnOpQrStUvWxYz)',
  }));
  assert.doesNotThrow(() => assertCardDensity({
    content: '详见 <a href="https://bytedance.feishu.cn/docx/AbCdEfGhIjKlMnOpQrStUvWxYz">[PRD] 方案</a>',
  }));
  assert.doesNotThrow(() => assertCardDensity({
    content: '进度 [进行中] 日志 [未闭合 详见 [发布单](https://example.com/very/long/url/over/30/chars)',
  }));

  // 2. Bare URL containing parentheses > 30 chars must be rejected, and bare \r in footer must be rejected
  assert.throws(
    () => assertCardDensity({ content: '看 https://a.co/foo(bar_baz_qux_123456789)' }),
    (err) => err?.subtype === 'card_too_dense' && err.message.includes('裸长链接'),
  );
  assert.throws(
    () => assertCardDensity({ content: 'ok', footer: '第一行\r第二行' }),
    (err) => err?.subtype === 'card_too_dense' && err.message.includes('换行'),
  );

  // 3. 3+/4+ backtick inline code spans & double-backtick footer with <font>
  assert.doesNotThrow(() => assertCardDensity({
    content: '看 ````https://example.com/a/b/c/d/e/f/g/h```` 与 <code>https://example.com/a/b/c/d/e/f ``x``</code>',
  }));
  const multiTickFooterCard = JSON.parse(buildStructuredCard({
    content: 'ok',
    footer: '<font color="red">注意</font> ``a`b``',
  }).contentJson);
  assert.equal(
    multiTickFooterCard.body.elements.at(-1).content,
    `<font color='red'>注意</font> <font color='grey'>\`\`a\`b\`\`</font>`,
  );

  // 4. Control Pictures stripped inside inline code & fenced code blocks; 4-backtick fences preserve inner ``` and HTML
  assert.equal(sanitizeRichMarkdown('`row_race_2v2_qa.jsp␊`'), '`row_race_2v2_qa.jsp`');
  assert.equal(sanitizeRichMarkdown('```\nfoo␊bar\n```'), '```\nfoobar\n```');
  assert.equal(
    sanitizeRichMarkdown('````md\n```\n<b>keep</b>\n```\n````'),
    '````md\n```\n<b>keep</b>\n```\n````',
  );
  assert.equal(
    sanitizeRichMarkdown('前文\n\n\n```js\ncode\n```\n\n\n后文'),
    '前文\n\n```js\ncode\n```\n\n后文',
  );

  // 5. Nested/mixed HTML formatting, whitespace padding, multiline <br> inside <b>, mismatched tags, and unclosed <code>
  assert.equal(sanitizeRichMarkdown('<b>outer <b>inner</b> end</b>'), '**outer inner end**');
  assert.equal(sanitizeRichMarkdown('<b>outer <strong>inner</strong> end</b> <u><u>底</u></u>'), '**outer inner end** 底');
  assert.equal(sanitizeRichMarkdown('<b><i>粗斜</i></b> <i><b>斜粗</b></i>'), '***粗斜*** ***斜粗***');
  assert.equal(sanitizeRichMarkdown('测试<b> 重点 </b>结束'), '测试 **重点** 结束');
  assert.equal(sanitizeRichMarkdown('<b>第一行<br>第二行</b>'), '**第一行**\n**第二行**');
  assert.equal(sanitizeRichMarkdown('<strong>x</b>'), '<strong>x</b>');
  assert.equal(sanitizeRichMarkdown('a <code>oops and <code>real</code>'), 'a <code>oops and `real`');

  // 6. Table header cells > 30 CJK rejected on both top-level and embedded GFM tables
  assert.throws(
    () => assertCardDensity({ table: { columns: ['字'.repeat(31), '值'], rows: [['a', 'b']] } }),
    (err) => err?.subtype === 'card_too_dense' && err.message.includes('表头'),
  );
  assert.throws(
    () => assertCardDensity({ content: `| ${'字'.repeat(31)} | 值 |\n| --- | --- |\n| a | b |` }),
    (err) => err?.subtype === 'card_too_dense' && err.message.includes('表头'),
  );

  // 7. GFM pipe table supports double-backtick pipes and cleans HTML tags in column headers
  const gfmHardened = JSON.parse(buildStructuredCard({
    content: '| <code>id</code> | <b>名称</b> |\n| --- | --- |\n| ``x|y`` | ok |',
  }).contentJson);
  assert.equal(gfmHardened.body.elements[0].tag, 'table');
  assert.deepEqual(gfmHardened.body.elements[0].columns.map((c) => c.display_name), ['id', '名称']);
  assert.equal(gfmHardened.body.elements[0].rows[0].c0, '``x|y``');

  // 8. Inline `<pre>` in backticks and bold emphasis near 100 CJK stay compact; 1-col compact wide table preserves natural width
  const inlinePreCard = JSON.parse(buildStructuredCard({ content: '请勿输出 `<pre>` 标签', skin }).contentJson);
  assert.equal(inlinePreCard.config.width_mode, 'compact');
  const boldCompactContent = `**${'字'.repeat(24)}** **${'字'.repeat(24)}** **${'字'.repeat(24)}** **${'字'.repeat(24)}**`;
  const boldCompactCard = JSON.parse(buildStructuredCard({ content: boldCompactContent, skin }).contentJson);
  assert.equal(boldCompactCard.config.width_mode, 'compact');
  const wide1ColCompact = JSON.parse(buildStructuredCard({
    widthMode: 'compact',
    table: { columns: ['说明'], rows: [['字'.repeat(26)]] },
  }).contentJson);
  assert.ok(parseInt(wide1ColCompact.body.elements[0].columns[0].width, 10) > 368);

  // 9. Pre-upload inline local image density matches post-upload `img_*` measurement identically
  assert.doesNotThrow(() => assertCardDensity({ content: `${'字'.repeat(88)} ![图](/tmp/a.png)` }));
  assert.doesNotThrow(() => assertCardDensity({ content: `${'字'.repeat(88)} ![图](img_v3_123)` }));
});

test('two-level section layout: colored bold Level-1 headings, automatic hr dividers without duplicates, and Level-2 details', () => {
  const whaleSkin = sampleResolvedSkin('whale-tailtoss', 'img_skin_whale');
  const catSkin = sampleResolvedSkin('cat-peek', 'img_skin_cat');

  // 1. Without top-level title: Level-1 headings render as heading-3, bold & colored, separated by `hr`
  const noTitleCard = JSON.parse(buildStructuredCard({
    content: [
      '## 一、**核心**结论',
      '服务已恢复正常。',
      '---',
      '### 二、后续跟进',
      '- 明日上午补压测',
    ].join('\n'),
    details: [{ title: '排查过程明细', content: '14:12 触发告警，14:18 扩容完成。' }],
    skin: whaleSkin,
  }).contentJson);
  const body1 = noTitleCard.body.elements.slice(2);
  assert.equal(body1[0].tag, 'markdown');
  assert.equal(body1[0].text_size, 'heading-3');
  assert.equal(body1[0].content, `<font color='blue'>**一、核心结论**</font>`);
  assert.equal(body1[1].tag, 'markdown');
  assert.equal(body1[2].tag, 'hr');
  // Explicit `---` before `###` must NOT emit a duplicate `hr`
  assert.equal(body1[3].tag, 'markdown');
  assert.equal(body1[3].text_size, 'heading-3');
  assert.equal(body1[3].content, `<font color='blue'>**二、后续跟进**</font>`);
  assert.equal(body1[4].tag, 'markdown');
  assert.equal(body1[5].tag, 'hr');
  assert.equal(body1[6].tag, 'collapsible_panel');

  // 2. Hierarchical Option 2: dark title + overview `fields` hoisted before sections + `details[].section`
  //    nested directly under owning Level-1 section + unbound `details` fallback at bottom
  const withTitleCard = JSON.parse(buildStructuredCard({
    title: '版本复盘',
    subtitle: '口径对齐',
    tone: 'success',
    tags: ['已对齐'],
    fields: [{ label: '活动 ID', value: 'actId 4111' }, { label: '单测', value: '94/94' }],
    content: '## 联调结论\n核心链路通过。\n## 遗留事项\n客户端刷新 Info。',
    details: [
      { title: '服务端排查链路', section: '联调结论', content: 'RowRace2v2Manager 校验正常。' },
      { title: '验收顺序建议', section: '## 遗留事项', content: '先查存档再加分。' },
      { title: '通用附录', content: '未绑定 section 时兜底置底。' },
    ],
    footer: '完整文档见 [设计](https://example.com/doc)',
    skin: catSkin,
  }).contentJson);
  const body2 = withTitleCard.body.elements.slice(2);
  assert.equal(body2[0].text_size, 'heading-3');
  assert.equal(body2[0].content, `**版本复盘** <text_tag color='green'>已对齐</text_tag>`);
  assert.equal(body2[1].text_size, 'notation'); // subtitle
  assert.equal(body2[2].tag, 'column_set'); // overview fields hoisted above Level-1 sections
  assert.equal(body2[3].tag, 'hr'); // overview -> Section 1
  assert.equal(body2[4].text_size, 'heading-4');
  assert.equal(body2[4].content, `<font color='green'>**联调结论**</font>`);
  assert.equal(body2[5].tag, 'markdown');
  assert.equal(body2[6].tag, 'collapsible_panel'); // Level-2 directly inside Section 1
  assert.equal(body2[6].header.title.content, '服务端排查链路');
  assert.equal(body2[7].tag, 'hr'); // Section 1 -> Section 2
  assert.equal(body2[8].text_size, 'heading-4');
  assert.equal(body2[8].content, `<font color='green'>**遗留事项**</font>`);
  assert.equal(body2[9].tag, 'markdown');
  assert.equal(body2[10].tag, 'collapsible_panel'); // Level-2 directly inside Section 2
  assert.equal(body2[10].header.title.content, '验收顺序建议');
  assert.equal(body2[11].tag, 'hr'); // Section 2 -> unbound trailing details
  assert.equal(body2[12].tag, 'collapsible_panel');
  assert.equal(body2[12].header.title.content, '通用附录');
  assert.equal(body2[13].tag, 'hr'); // -> footer
  assert.equal(body2[14].text_size, 'notation');

  // Invalid non-string details[].section rejected
  assert.throws(
    () => buildStructuredCard({ content: '## A\n正文', details: [{ title: 't', content: 'c', section: 123 }] }),
    (err) => err?.subtype === 'invalid_param',
  );

  // 3. Fenced `# comment` is preserved inside code block and NOT promoted to a section heading
  const fencedCard = JSON.parse(buildStructuredCard({
    content: '```sh\n# not a heading\necho ok\n```',
  }).contentJson);
  assert.equal(fencedCard.body.elements.length, 1);
  assert.match(fencedCard.body.elements[0].content, /# not a heading/);

  // 4. Density guardrail still enforces bare URL & length limits on heading segments
  assert.throws(
    () => assertCardDensity({ content: '## 详见 https://rzvo5fieru.feishu.cn/wiki/JhcJwPTjZik00gkcVfVcsvBZntd' }),
    (err) => err?.subtype === 'card_too_dense' && err.message.includes('裸长链接'),
  );
  assert.throws(
    () => assertCardDensity({ content: `## ${'字'.repeat(91)}` }),
    (err) => err?.subtype === 'card_too_dense' && err.message.includes('单段正文过长'),
  );
});

test('card-builder optimization invariants: prepared reuse immutability, linear HTML scan, and fast-path edge cases', async () => {
  const whaleSkin = sampleResolvedSkin('whale-tailtoss', 'img_whale_default');
  const catSkin = sampleResolvedSkin('cat-peek', 'img_cat_default');
  const input = {
    title: '优化回归验证',
    subtitle: '两次编译与换皮等价性',
    tags: ['通过'],
    fields: [
      { label: '项A', value: '值 `a`' },
      { label: '项B', value: '值 **b**' },
    ],
    content: '## 结论\n核心路径稳定，内联 `![keep](bad.png)` 保留，外部 ![drop](https://evil/x.png) 降级。\n\n| 列A | 列B |\n| --- | --- |\n| `a \\| b` | 正常 |',
    details: [
      { title: '明细', section: '结论', content: '检查 `foo.js` 与 <code>bar.js</code>' },
      { title: '附录', content: '底部附录' },
    ],
    footer: '见 [文档](https://example.com/doc)',
  };

  const prepared = prepareStructuredCard(input);
  const plainFromPrepared = finalizeStructuredCard(prepared);
  const whaleFromPrepared = finalizeStructuredCard(prepared, { skin: whaleSkin });
  const catFromPrepared = finalizeStructuredCard(prepared, { skin: catSkin });
  const plainRepeat = finalizeStructuredCard(prepared);

  // Byte-for-byte parity with direct buildStructuredCard and zero cross-call mutation
  assert.equal(plainFromPrepared.contentJson, buildStructuredCard(input).contentJson);
  assert.equal(plainRepeat.contentJson, plainFromPrepared.contentJson);
  assert.equal(whaleFromPrepared.contentJson, buildStructuredCard({ ...input, skin: whaleSkin }).contentJson);
  assert.equal(catFromPrepared.contentJson, buildStructuredCard({ ...input, skin: catSkin }).contentJson);

  // applyCardSkin with prepared matches 4-arg applyCardSkin identically
  const fakeSkins = {
    get: (id) => getCardSkin(id),
    resolveSkin: async (id) => (id === 'cat-peek' ? catSkin : whaleSkin),
  };
  const styledLegacy = await applyCardSkin(fakeSkins, 'cat-peek', input, plainFromPrepared);
  const styledPrepared = await applyCardSkin(fakeSkins, 'cat-peek', input, plainFromPrepared, prepared);
  assert.deepEqual(styledPrepared, styledLegacy);

  // Embedded GFM table keeps escaped pipe inside inline code span
  const parsedPlain = JSON.parse(plainFromPrepared.contentJson);
  const tableEl = parsedPlain.body.elements.find((e) => e.tag === 'table');
  assert.equal(tableEl.rows[0].c0, '`a | b`');

  // Fast-path edge cases: empty <code></code>, backticks+image protection, and linear-time scan on 5000 `<`
  assert.equal(sanitizeRichMarkdown('前<code></code>后'), '前后');
  assert.equal(sanitizeRichMarkdown('`![inside](bad)` ![outside](bad)'), '`![inside](bad)` [图片: outside]');
  const adversarial = `${'x < y '.repeat(5000)}<b>ok</b> <code>k</code>`;
  const t0 = performance.now();
  const sanitized = sanitizeRichMarkdown(adversarial);
  const elapsedMs = performance.now() - t0;
  assert.ok(sanitized.endsWith('**ok** `k`'));
  assert.ok(elapsedMs < 200, `expected linear-time sanitize (<200ms), got ${elapsedMs.toFixed(1)}ms`);
});
