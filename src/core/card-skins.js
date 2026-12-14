/**
 * Built-in Card JSON 2.0 visual skins & SHA-256-keyed lazy Feishu `image_key` cache.
 *
 * Design notes:
 * - Animated WebP banners stay under `assets/skins/` (never base64-inlined into `client.js`).
 * - Uploading uses `identity: 'bot'` (`BOT_MINIMAL_TENANT_SCOPES` already grants `im:resource`).
 * - Cache keys scope by `${brand}:${appId}:${skinId}:${sha256}` so app switches, brand flips,
 *   and asset updates invalidate automatically without mutating `config.json`.
 * - Concurrent cold uploads coalesce via in-memory singleflight; failures log a warning and
 *   return `null` so message delivery smoothly falls back to standard declarative Card 2.0.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JsonStore, normalizeBrand } from './store.js';
import { buildStructuredCard, finalizeStructuredCard, resolveStructuredCardLayout } from './card-builder.js';

export const NO_SKIN_ID = 'none';
export const SKIN_PREVIEW_PATH = '/api/feishu-im/skin-preview';
const MAX_CACHE_ENTRIES = 100;
const DEFAULT_SKINS_DIR = fileURLToPath(new URL('../../assets/skins', import.meta.url));

export const BUILTIN_CARD_SKINS = Object.freeze([
  Object.freeze({
    id: 'whale-tailtoss',
    name: '小鲸鱼抛饭',
    description: '蓝发鲸鱼女仆甩尾拍浪抛饭团 · 海盐雾蓝顶栏',
    file: 'whale-tailtoss.webp',
    defaultFile: 'whale-tailtoss-default.webp',
    mimeType: 'image/webp',
    width: 640,
    height: 56,
    defaultWidthMode: 'compact',
    headingColor: 'blue',
    colors: Object.freeze({
      headerBg: Object.freeze({
        light_mode: 'rgba(220, 236, 255, 0.96)',
        dark_mode: 'rgba(28, 44, 70, 0.96)',
      }),
      fieldBg: Object.freeze({
        light_mode: 'rgba(196, 219, 252, 0.44)',
        dark_mode: 'rgba(156, 198, 255, 0.09)',
      }),
    }),
    swatch: Object.freeze({
      light: '#edf4ff',
      dark: '#222d40',
      accent: '#4da3f5',
    }),
  }),
  Object.freeze({
    id: 'cat-peek',
    name: '趴边小猫',
    description: '手绘珊瑚粉小猫趴边眨眼抖耳拍爪 · 珊瑚暖杏顶栏',
    file: 'cat-peek.webp',
    defaultFile: 'cat-peek-default.webp',
    mimeType: 'image/webp',
    width: 800,
    height: 70,
    defaultWidthMode: 'compact',
    headingColor: 'orange',
    colors: Object.freeze({
      headerBg: Object.freeze({
        light_mode: 'rgba(255, 240, 226, 0.96)',
        dark_mode: 'rgba(62, 48, 44, 0.94)',
      }),
      fieldBg: Object.freeze({
        light_mode: 'rgba(245, 220, 205, 0.34)',
        dark_mode: 'rgba(255, 228, 214, 0.06)',
      }),
    }),
    swatch: Object.freeze({
      light: '#fff7ef',
      dark: '#3a2f2c',
      accent: '#ec897c',
    }),
  }),
]);

const SKIN_MAP = new Map(BUILTIN_CARD_SKINS.map((s) => [s.id, s]));

export const CARD_SKIN_IDS = Object.freeze([
  NO_SKIN_ID,
  ...BUILTIN_CARD_SKINS.map((s) => s.id),
]);

const VALID_SKIN_ID_SET = new Set(CARD_SKIN_IDS);

export function isValidCardSkinId(value) {
  return typeof value === 'string' && VALID_SKIN_ID_SET.has(value.trim());
}

export function normalizeCardSkinId(value, fallback = NO_SKIN_ID) {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return VALID_SKIN_ID_SET.has(trimmed) ? trimmed : fallback;
}

export function assertValidCardSkinId(value, { allowInherit = false, fieldName = 'skin' } = {}) {
  if (allowInherit && (value === null || value === '' || (typeof value === 'string' && value.trim() === 'inherit'))) {
    return null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (VALID_SKIN_ID_SET.has(trimmed)) return trimmed;
  }
  const choices = allowInherit ? ['inherit', ...CARD_SKIN_IDS] : CARD_SKIN_IDS;
  throw Object.assign(
    new Error(`无效的 ${fieldName}: "${String(value ?? '')}"（可选 ${choices.join(' / ')}）`),
    { code: 'bad-request' },
  );
}

export function getCardSkin(skinId, { skinsDir = DEFAULT_SKINS_DIR } = {}) {
  if (typeof skinId !== 'string') return null;
  const entry = SKIN_MAP.get(skinId.trim());
  if (!entry) return null;
  return {
    ...entry,
    filePath: join(skinsDir, entry.file),
    defaultFilePath: entry.defaultFile ? join(skinsDir, entry.defaultFile) : null,
    previewUrl: `${SKIN_PREVIEW_PATH}?id=${encodeURIComponent(entry.id)}`,
  };
}

export function listCardSkins() {
  return [
    {
      id: NO_SKIN_ID,
      name: '默认无皮肤',
      description: '飞书原生声明式 Card 2.0 样式',
      defaultWidthMode: 'default',
      width: null,
      height: null,
      previewUrl: null,
      colors: null,
      swatch: { light: '#ffffff', dark: '#292929', accent: '#3370ff' },
    },
    ...BUILTIN_CARD_SKINS.map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
      defaultWidthMode: s.defaultWidthMode,
      width: s.width,
      height: s.height,
      previewUrl: `${SKIN_PREVIEW_PATH}?id=${encodeURIComponent(s.id)}`,
      colors: s.colors,
      swatch: s.swatch,
    })),
  ];
}

/**
 * Shared single-source-of-truth pipeline used by both `feishu_im.send` and handover suggested reply:
 * resolves the exact `compact` / `default` banner variant (outside `beginSelfSend`), compiles the
 * themed Card 2.0, and silently retains `baseCard` on upload unavailability or 30 KiB overflow.
 */
export async function applyCardSkin(skins, skinId, cardInput, baseCard, prepared = null) {
  if (!skinId || skinId === NO_SKIN_ID || typeof skins?.resolveSkin !== 'function') {
    return { contentJson: baseCard.contentJson, skinId: NO_SKIN_ID };
  }
  const tableColCount = Array.isArray(cardInput?.table?.columns) ? cardInput.table.columns.length : 0;
  const skinMeta = typeof skins.get === 'function' ? skins.get(skinId) : null;
  const { skinVariant } = resolveStructuredCardLayout({
    widthMode: cardInput?.widthMode,
    tableColCount,
    content: cardInput?.content,
    fieldsCount: Array.isArray(cardInput?.fields) ? cardInput.fields.length : 0,
    detailsCount: Array.isArray(cardInput?.details) ? cardInput.details.length : 0,
    hasSkin: true,
    skinDefaultWidthMode: skinMeta?.defaultWidthMode ?? 'compact',
    _parsedContent: prepared?.parsedContent ?? null,
  });
  const resolvedSkin = await skins.resolveSkin(skinId, { variant: skinVariant });
  if (!resolvedSkin) {
    return { contentJson: baseCard.contentJson, skinId: NO_SKIN_ID };
  }
  try {
    const compiled = prepared
      ? finalizeStructuredCard(prepared, { skin: resolvedSkin })
      : buildStructuredCard({ ...cardInput, skin: resolvedSkin });
    return { contentJson: compiled.contentJson, skinId: resolvedSkin.id };
  } catch (err) {
    if (err?.subtype === 'card_too_large') {
      return { contentJson: baseCard.contentJson, skinId: NO_SKIN_ID };
    }
    throw err;
  }
}

/**
 * Resolve effective skin ID without falling back across isolated channel configs:
 * - Explicit tool argument always wins when non-empty.
 * - Avatar sends (auto/manual turns & handover suggested reply): `chatSkins[chatId]` -> `avatar.skin` -> `'none'`.
 * - Non-avatar sends: `cards.defaultSkin` -> `'none'`.
 */
export function resolveEffectiveCardSkinId({
  explicitSkin,
  isAvatar = false,
  chatId = '',
  avatarConfig = null,
  cardsConfig = null,
} = {}) {
  if (typeof explicitSkin === 'string' && explicitSkin.trim()) {
    return normalizeCardSkinId(explicitSkin);
  }
  if (isAvatar) {
    const cleanChat = typeof chatId === 'string' ? chatId.trim() : '';
    if (cleanChat && avatarConfig?.chatSkins && Object.hasOwn(avatarConfig.chatSkins, cleanChat)) {
      return normalizeCardSkinId(avatarConfig.chatSkins[cleanChat]);
    }
    return normalizeCardSkinId(avatarConfig?.skin);
  }
  return normalizeCardSkinId(cardsConfig?.defaultSkin);
}

function normalizeSkinCache(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const rawEntries = src.entries && typeof src.entries === 'object' ? src.entries : {};
  const pairs = [];
  for (const [key, val] of Object.entries(rawEntries)) {
    const cleanKey = typeof key === 'string' && key.trim() ? key.trim() : '';
    const imageKey = typeof val?.imageKey === 'string' && val.imageKey.trim() ? val.imageKey.trim() : '';
    const uploadedAt = Number.isFinite(Number(val?.uploadedAt)) ? Number(val.uploadedAt) : 0;
    if (cleanKey && imageKey) pairs.push([cleanKey, Object.freeze({ imageKey, uploadedAt })]);
  }
  pairs.sort((a, b) => a[1].uploadedAt - b[1].uploadedAt);
  const trimmed = pairs.slice(-MAX_CACHE_ENTRIES);
  return Object.freeze({
    version: 1,
    entries: Object.freeze(Object.fromEntries(trimmed)),
  });
}

export class CardSkinStore {
  #store;
  #configStore;
  #client;
  #logger;
  #skinsDir;
  #uploadFn;
  #digestCache = new Map();
  #inflight = new Map();

  constructor({
    path,
    configStore,
    client,
    logger = console,
    skinsDir = DEFAULT_SKINS_DIR,
    uploadFn = null,
  }) {
    this.#store = new JsonStore(path, normalizeSkinCache, { compact: true });
    this.#configStore = configStore;
    this.#client = client;
    this.#logger = logger;
    this.#skinsDir = skinsDir;
    this.#uploadFn = typeof uploadFn === 'function' ? uploadFn : null;
  }

  async load() {
    await this.#store.load();
    return this;
  }

  list() {
    return listCardSkins();
  }

  get(skinId) {
    return getCardSkin(skinId, { skinsDir: this.#skinsDir });
  }

  invalidate() {
    this.#digestCache.clear();
  }

  dispose() {
    this.#digestCache.clear();
    this.#inflight.clear();
    this.#store.flushSync?.();
  }

  async #fileSha256(filePath, existingBuffer = null) {
    const info = await stat(filePath);
    const cached = this.#digestCache.get(filePath);
    if (cached && cached.size === info.size && cached.mtimeMs === info.mtimeMs) {
      return cached.sha256;
    }
    const buf = existingBuffer ?? await readFile(filePath);
    const sha256 = createHash('sha256').update(buf).digest('hex').slice(0, 24);
    this.#digestCache.set(filePath, { size: info.size, mtimeMs: info.mtimeMs, sha256 });
    return sha256;
  }

  async #uploadImageFile(skin, filePath, variant) {
    if (this.#uploadFn) {
      const key = await this.#uploadFn({ ...skin, filePath, variant });
      return typeof key === 'string' ? key.trim() : '';
    }
    const uploaded = await this.#client.call(
      (sdk, opt) => sdk.im.v1.image.create(
        { data: { image_type: 'message', image: createReadStream(filePath) } },
        opt,
      ),
      { identity: 'bot' },
    );
    return String(uploaded?.data?.image_key ?? uploaded?.image_key ?? '').trim();
  }

  async #resolveCachedImageKey(skin, app, { filePath, cacheTag, variant }) {
    let sha256;
    try {
      sha256 = await this.#fileSha256(filePath);
    } catch (err) {
      this.#logger?.warn?.(`[feishu-im] card skin asset unreadable (${cacheTag}): ${err?.message ?? String(err)}`);
      return null;
    }

    const cacheKey = `${normalizeBrand(app.brand)}:${app.appId}:${cacheTag}:${sha256}`;
    const hit = this.#store.value.entries[cacheKey]?.imageKey;
    if (hit) return hit;

    let pending = this.#inflight.get(cacheKey);
    if (!pending) {
      pending = (async () => {
        try {
          const imageKey = await this.#uploadImageFile(skin, filePath, variant);
          if (!imageKey) {
            this.#logger?.warn?.(`[feishu-im] card skin upload returned empty image_key (${cacheTag})`);
            return null;
          }
          await this.#store.update((prev) => ({
            version: 1,
            entries: {
              ...prev.entries,
              [cacheKey]: { imageKey, uploadedAt: Date.now() },
            },
          })).catch((err) => {
            this.#logger?.warn?.(`[feishu-im] failed to persist card skin cache (${cacheTag}): ${err?.message ?? String(err)}`);
          });
          return imageKey;
        } catch (err) {
          this.#logger?.warn?.(`[feishu-im] card skin upload failed (${cacheTag}), falling back to default card: ${err?.message ?? String(err)}`);
          return null;
        } finally {
          this.#inflight.delete(cacheKey);
        }
      })();
      this.#inflight.set(cacheKey, pending);
    }

    return pending;
  }

  /**
   * Resolve a skin banner asset ready to pass into `buildStructuredCard({ skin })`.
   * `variant`: `'compact'` (400×35px banner) or `'default'` (600×35px banner).
   * Returns `null` for `'none'`, unknown IDs, missing app config, or upload/IO failure.
   */
  async resolveSkin(skinId, { variant = 'compact' } = {}) {
    const skin = this.get(skinId);
    if (!skin) return null;
    const app = this.#configStore?.app;
    if (!app?.appId) return null;

    const useDefault = variant === 'default' && Boolean(skin.defaultFilePath);
    const resolvedVariant = useDefault ? 'default' : 'compact';
    const bannerImageKey = await this.#resolveCachedImageKey(skin, app, {
      filePath: useDefault ? skin.defaultFilePath : skin.filePath,
      cacheTag: useDefault ? `${skin.id}:default` : skin.id,
      variant: resolvedVariant,
    });
    return bannerImageKey ? { ...skin, bannerImageKey, bannerVariant: resolvedVariant } : null;
  }

  /** Read raw banner bytes for the authenticated console preview endpoint. */
  async readPreview(skinId) {
    const skin = this.get(skinId);
    if (!skin) return null;
    try {
      const buffer = await readFile(skin.filePath);
      const sha256 = await this.#fileSha256(skin.filePath, buffer);
      return {
        buffer,
        mimeType: skin.mimeType,
        etag: `"${skin.id}-${sha256}"`,
        skin,
      };
    } catch {
      return null;
    }
  }
}
