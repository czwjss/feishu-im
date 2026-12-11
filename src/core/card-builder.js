/**
 * Declarative Feishu Card JSON 2.0 compiler (`buildStructuredCard`).
 *
 * Models emit flat semantic fields (`content`, `title`, `subtitle`, `tone`,
 * `tags`, `fields`, `table`, `details`, `footer`, `widthMode`) so card spacing,
 * color harmony, 2-column weighted grids, collapsible styling, and `schema: "2.0"`
 * compliance are guaranteed deterministically without shipping a custom AST validator.
 */
import { FeishuError } from './errors.js';
import { normalizeMentions, sanitizeCardMarkdown } from './message-codec.js';

export const MAX_CARD_JSON_BYTES = 30 * 1024;
export const CARD_PADDING = '12px 16px 12px 16px';

export const TONE_TO_TEMPLATE = Object.freeze({
  neutral: 'grey',
  info: 'blue',
  success: 'green',
  warning: 'orange',
  danger: 'red',
});

const TONE_TO_TAG_COLOR = Object.freeze({
  neutral: 'neutral',
  info: 'blue',
  success: 'green',
  warning: 'orange',
  danger: 'red',
});

const VALID_TEXT_TAG_COLORS = new Set([
  'neutral', 'blue', 'turquoise', 'lime', 'orange', 'violet',
  'indigo', 'wathet', 'green', 'yellow', 'red', 'purple', 'carmine',
]);

const VALID_FONT_COLORS = new Set([
  'neutral', 'grey', 'red', 'orange', 'yellow', 'green',
  'turquoise', 'wathet', 'blue', 'indigo', 'purple', 'violet', 'carmine', 'lime',
]);

const VALID_WIDTH_MODES = new Set(['default', 'compact']);
const VALID_TABLE_ALIGNS = new Set(['left', 'center', 'right']);

const CODE_SPAN_SPLIT_RE = /(```[\s\S]*?```|`[^`\n]+`)/g;
const NORMALIZED_FONT_TAG_RE = /(<font\s+color='[^']+'>[\s\S]*?<\/font>)/g;
const MAX_FIELDS = 12;
const MAX_TAGS = 3;
const MAX_TABLE_COLS = 6;
const MAX_TABLE_ROWS = 30;
const MAX_DETAILS = 6;

function validationError(message, subtype = 'invalid_param') {
  return new FeishuError({ type: 'validation', subtype, message });
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cleanInlineText(value, maxLen = 0) {
  const s = String(value ?? '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (maxLen > 0 && s.length > maxLen) return `${s.slice(0, maxLen - 1)}…`;
  return s;
}

function escapeFieldLabel(value) {
  return cleanInlineText(value, 40).replace(/</g, '＜').replace(/>/g, '＞');
}

function sanitizeProseSegment(segment) {
  let out = sanitizeCardMarkdown(normalizeMentions(segment));
  out = out.replace(/<br\s*\/?>/gi, '\n');
  out = out.replace(/<strong>([\s\S]*?)<\/strong>/gi, '**$1**');
  out = out.replace(/<em>([\s\S]*?)<\/em>/gi, '*$1*');
  out = out.replace(/<font\s+color=["']?([^"'\s>]+)["']?\s*>([\s\S]*?)<\/font>/gi, (_full, rawColor, inner) => {
    const color = String(rawColor).trim().toLowerCase();
    return VALID_FONT_COLORS.has(color) ? `<font color='${color}'>${inner}</font>` : inner;
  });
  out = out.replace(/<\/?(?:p|div)\b[^>]*>/gi, '\n');
  out = out.replace(/<\/?span\b[^>]*>/gi, '');
  return out;
}

/**
 * Normalize Feishu Card 2.0 Markdown outside fenced/inline code spans:
 * standardizes `<at user_id="...">`, drops non-`img_*` markdown images, turns `<br>`
 * into newlines, and strips invalid `<font color>` / raw HTML wrapper tags.
 */
export function sanitizeRichMarkdown(markdown) {
  if (typeof markdown !== 'string') return '';
  const parts = markdown.split(CODE_SPAN_SPLIT_RE);
  const rebuilt = parts.map((part, idx) => (idx % 2 === 1 ? part : sanitizeProseSegment(part))).join('');
  return rebuilt.replace(/\n{3,}/g, '\n\n').trim();
}

export function assertCardByteSize(cardObj) {
  const contentJson = JSON.stringify(cardObj);
  const bytes = Buffer.byteLength(contentJson, 'utf8');
  if (bytes > MAX_CARD_JSON_BYTES) {
    throw validationError(
      `卡片 JSON 体积为 ${bytes} 字节，超过飞书 30 KB（${MAX_CARD_JSON_BYTES} 字节）上限；请精简正文或表格行数，并用链接指向完整内容。`,
      'card_too_large',
    );
  }
  return { cardObj, contentJson };
}

function buildHeader({ title, subtitle, tone, tags }) {
  const cleanTitle = typeof title === 'string' ? cleanInlineText(title, 100) : '';
  const cleanSubtitle = typeof subtitle === 'string' ? cleanInlineText(subtitle, 120) : '';
  const rawTags = Array.isArray(tags) ? tags : [];

  if (tone != null && !Object.hasOwn(TONE_TO_TEMPLATE, tone)) {
    throw validationError(`无效的 tone: "${tone}"（可选 neutral / info / success / warning / danger）`, 'invalid_param');
  }

  if (!cleanTitle) {
    if (cleanSubtitle) throw validationError('subtitle 需要配合 title 使用', 'invalid_param');
    if (tone != null) throw validationError('tone 需要配合 title 使用', 'invalid_param');
    if (rawTags.length > 0) throw validationError('tags 需要配合 title 使用', 'invalid_param');
    return null;
  }

  const resolvedTone = tone ?? 'info';
  if (rawTags.length > MAX_TAGS) {
    throw validationError(`tags 最多允许 ${MAX_TAGS} 个状态标签`, 'invalid_param');
  }

  const textTagList = rawTags.map((item, idx) => {
    const label = typeof item === 'string' ? cleanInlineText(item, 18) : cleanInlineText(item?.text, 18);
    if (!label) throw validationError(`tags[${idx}] 不能为空`, 'invalid_param');
    const rawColor = typeof item === 'string' ? TONE_TO_TAG_COLOR[resolvedTone] : String(item?.color ?? '').trim().toLowerCase();
    const color = rawColor
      ? (VALID_TEXT_TAG_COLORS.has(rawColor) ? rawColor : null)
      : TONE_TO_TAG_COLOR[resolvedTone];
    if (!color) throw validationError(`tags[${idx}].color "${rawColor}" 不受飞书支持`, 'invalid_param');
    return {
      tag: 'text_tag',
      text: { tag: 'plain_text', content: label },
      color,
    };
  });

  return {
    template: TONE_TO_TEMPLATE[resolvedTone],
    padding: CARD_PADDING,
    title: { tag: 'plain_text', content: cleanTitle },
    ...(cleanSubtitle ? { subtitle: { tag: 'plain_text', content: cleanSubtitle } } : {}),
    ...(textTagList.length > 0 ? { text_tag_list: textTagList } : {}),
  };
}

function buildFieldRows(fields, { fieldBgToken = '' } = {}) {
  if (!Array.isArray(fields)) throw validationError('fields 必须是 { label, value } 数组', 'invalid_param');
  if (fields.length === 0) return [];
  if (fields.length > MAX_FIELDS) {
    throw validationError(`fields 最多允许 ${MAX_FIELDS} 项；更多条目请改用 table 或 details。`, 'invalid_param');
  }
  const normalized = fields.map((item, idx) => {
    if (!isPlainObject(item)) throw validationError(`fields[${idx}] 必须是对象 { label, value }`, 'invalid_param');
    const label = escapeFieldLabel(item.label);
    const value = sanitizeRichMarkdown(String(item.value ?? ''));
    if (!label || !value) throw validationError(`fields[${idx}] 必须包含非空的 label 与 value`, 'invalid_param');
    return { label, value };
  });

  const rows = [];
  for (let i = 0; i < normalized.length; i += 2) {
    const pair = normalized.slice(i, i + 2);
    const columns = pair.map(({ label, value }) => (
      fieldBgToken
        ? {
          tag: 'column',
          width: 'weighted',
          weight: 1,
          vertical_align: 'top',
          elements: [
            {
              tag: 'interactive_container',
              width: 'fill',
              height: 'auto',
              background_style: fieldBgToken,
              has_border: false,
              corner_radius: '6px',
              padding: '6px 10px',
              elements: [
                { tag: 'markdown', content: `<font color='grey'>${label}</font>\n${value}`, text_size: 'notation' },
              ],
            },
          ],
        }
        : {
          tag: 'column',
          width: 'weighted',
          weight: 1,
          vertical_align: 'top',
          padding: '8px 12px 8px 12px',
          elements: [
            { tag: 'markdown', content: `<font color='grey'>${label}</font>\n${value}` },
          ],
        }
    ));
    rows.push(
      fieldBgToken
        ? {
          tag: 'column_set',
          flex_mode: columns.length === 1 ? 'stretch' : 'bisect',
          horizontal_spacing: '6px',
          columns,
        }
        : {
          tag: 'column_set',
          flex_mode: 'stretch',
          background_style: 'grey',
          horizontal_spacing: '8px',
          columns,
        },
    );
  }
  return rows;
}

function buildTableElement(table) {
  if (!isPlainObject(table)) throw validationError('table 必须是包含 columns 与 rows 的对象', 'invalid_param');
  if (!Array.isArray(table.columns) || table.columns.length === 0) {
    throw validationError('table.columns 必须是非空数组', 'invalid_param');
  }
  if (table.columns.length > MAX_TABLE_COLS) {
    throw validationError(`table.columns 最多 ${MAX_TABLE_COLS} 列（建议 ≤4 列以保证可读性）`, 'invalid_param');
  }
  if (!Array.isArray(table.rows) || table.rows.length === 0) {
    throw validationError('table.rows 必须是非空数组', 'invalid_param');
  }
  if (table.rows.length > MAX_TABLE_ROWS) {
    throw validationError(`table.rows 最多 ${MAX_TABLE_ROWS} 行；更多数据请提供文档链接。`, 'invalid_param');
  }

  const colDefs = table.columns.map((col, idx) => {
    if (typeof col === 'string') {
      const srcKey = col.trim();
      const label = cleanInlineText(col, 40);
      if (!srcKey || !label) throw validationError(`table.columns[${idx}] 不能为空`, 'invalid_param');
      return { srcKey, name: `c${idx}`, label, align: 'left' };
    }
    if (!isPlainObject(col)) {
      throw validationError(`table.columns[${idx}] 必须是字符串或 { key, label } 对象`, 'invalid_param');
    }
    const rawLabel = col.label ?? col.display_name ?? col.key ?? col.name;
    const label = cleanInlineText(rawLabel, 40);
    const srcKey = String(col.key ?? col.name ?? rawLabel ?? '').trim();
    if (!label || !srcKey) throw validationError(`table.columns[${idx}] 缺少有效 label/key`, 'invalid_param');
    const align = col.align ? String(col.align).trim().toLowerCase() : 'left';
    if (!VALID_TABLE_ALIGNS.has(align)) {
      throw validationError(`table.columns[${idx}].align 仅支持 left / center / right`, 'invalid_param');
    }
    return { srcKey, name: `c${idx}`, label, align };
  });

  const allowedKeys = new Set(colDefs.map((c) => c.srcKey));
  const rows = table.rows.map((row, rIdx) => {
    const out = {};
    if (Array.isArray(row)) {
      if (row.length > colDefs.length) {
        throw validationError(`table.rows[${rIdx}] 有 ${row.length} 列，超过 table.columns 的 ${colDefs.length} 列`, 'invalid_param');
      }
      colDefs.forEach((col, cIdx) => {
        const raw = cIdx < row.length && row[cIdx] != null ? String(row[cIdx]) : '—';
        out[col.name] = sanitizeRichMarkdown(raw) || '—';
      });
      return out;
    }
    if (isPlainObject(row)) {
      for (const k of Object.keys(row)) {
        if (!allowedKeys.has(k)) {
          throw validationError(`table.rows[${rIdx}] 包含未定义的列键 "${k}"`, 'invalid_param');
        }
      }
      for (const col of colDefs) {
        const raw = row[col.srcKey] != null ? String(row[col.srcKey]) : '—';
        out[col.name] = sanitizeRichMarkdown(raw) || '—';
      }
      return out;
    }
    throw validationError(`table.rows[${rIdx}] 必须是字符串数组或对象`, 'invalid_param');
  });

  const requestedPageSize = Number(table.pageSize);
  const pageSize = Number.isFinite(requestedPageSize) && requestedPageSize >= 1
    ? Math.min(rows.length, Math.min(20, Math.round(requestedPageSize)))
    : Math.min(rows.length, 10);

  const colWidths = computeAdaptiveColumnWidths(colDefs, rows);

  return {
    colCount: colDefs.length,
    element: {
      tag: 'table',
      page_size: pageSize,
      row_height: 'low',
      header_style: {
        text_align: 'left',
        text_size: 'normal',
        background_style: 'none',
        bold: true,
        lines: 1,
      },
      columns: colDefs.map((col, idx) => ({
        name: col.name,
        display_name: col.label,
        data_type: 'lark_md',
        horizontal_align: col.align,
        width: colWidths[idx],
      })),
      rows,
    },
  };
}

function buildDetailPanels(details) {
  if (!Array.isArray(details)) throw validationError('details 必须是 { title, content } 数组', 'invalid_param');
  if (details.length === 0) return [];
  if (details.length > MAX_DETAILS) {
    throw validationError(`details 最多允许 ${MAX_DETAILS} 个折叠面板`, 'invalid_param');
  }
  return details.map((item, idx) => {
    if (!isPlainObject(item)) throw validationError(`details[${idx}] 必须是对象 { title, content }`, 'invalid_param');
    const title = cleanInlineText(item.title, 80);
    const body = sanitizeRichMarkdown(String(item.content ?? ''));
    if (!title || !body) throw validationError(`details[${idx}] 必须包含非空的 title 与 content`, 'invalid_param');
    return {
      tag: 'collapsible_panel',
      expanded: item.expanded === true,
      padding: '8px 12px 8px 12px',
      border: { color: 'grey', corner_radius: '6px' },
      header: {
        padding: '4px 4px 4px 4px',
        title: { tag: 'plain_text', content: title },
        icon: { tag: 'standard_icon', token: 'down-small-ccm_outlined', size: '16px 16px' },
        icon_position: 'right',
        icon_expanded_angle: -180,
      },
      elements: [{ tag: 'markdown', content: body }],
    };
  });
}

function wrapGreyOutsideFontTags(segment) {
  return segment
    .split(NORMALIZED_FONT_TAG_RE)
    .map((chunk, idx) => {
      if (!chunk || idx % 2 === 1 || !chunk.trim() || /<\/?font\b/i.test(chunk)) return chunk;
      return `<font color='grey'>${chunk}</font>`;
    })
    .join('');
}

function formatFooterMarkdown(cleanFooter) {
  if (!cleanFooter.includes('<font')) return `<font color='grey'>${cleanFooter}</font>`;
  return cleanFooter
    .split(CODE_SPAN_SPLIT_RE)
    .map((part, idx) => {
      if (!part) return '';
      if (idx % 2 === 1) return `<font color='grey'>${part}</font>`;
      return wrapGreyOutsideFontTags(part);
    })
    .join('');
}

function buildInlineSkinHeader(header) {
  if (!header) return [];
  const titleText = String(header.title?.content ?? '').trim();
  const tagMarkup = (header.text_tag_list ?? [])
    .map((t) => `<text_tag color='${t.color}'>${t.text.content}</text_tag>`)
    .join(' ');
  const headline = tagMarkup ? `**${titleText}** ${tagMarkup}` : `**${titleText}**`;
  const items = [{ tag: 'markdown', content: headline }];
  const sub = String(header.subtitle?.content ?? '').trim();
  if (sub) {
    items.push({ tag: 'markdown', content: `<font color='grey'>${sub}</font>`, text_size: 'notation' });
  }
  return items;
}

function estimateDisplayWidth(raw) {
  const plain = String(raw ?? '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/[*_~`]+/g, '');
  let maxLine = 0;
  for (const line of plain.split('\n')) {
    let w = 0;
    for (const ch of line.trim()) {
      w += ch.codePointAt(0) > 0x7f ? 2 : 1;
    }
    if (w > maxLine) maxLine = w;
  }
  return Math.max(2, Math.min(48, maxLine));
}

function computeAdaptiveColumnWidths(colDefs, rows) {
  const count = colDefs.length;
  if (count === 1) return ['100%'];
  // Leave wide 6+ column tables on `auto` so Feishu enables comfortable horizontal scrolling.
  if (count >= 6) return colDefs.map(() => 'auto');

  const weights = colDefs.map((col) => {
    let best = estimateDisplayWidth(col.label) + 2;
    for (const row of rows) {
      const w = estimateDisplayWidth(row[col.name]);
      if (w > best) best = w;
    }
    return best;
  });

  const minPct = count <= 4 ? 18 : 14;
  const maxPct = count === 2 ? 70 : 58;
  const allocated = new Array(count).fill(null);
  let remaining = 100;

  while (true) {
    const freeIdx = [];
    let weightSum = 0;
    for (let i = 0; i < count; i += 1) {
      if (allocated[i] === null) {
        freeIdx.push(i);
        weightSum += weights[i];
      }
    }
    if (freeIdx.length === 0) break;
    let clamped = false;
    for (const i of freeIdx) {
      const share = weightSum > 0 ? (remaining * weights[i]) / weightSum : remaining / freeIdx.length;
      if (share < minPct) {
        allocated[i] = minPct;
        remaining -= minPct;
        clamped = true;
      } else if (share > maxPct) {
        allocated[i] = maxPct;
        remaining -= maxPct;
        clamped = true;
      }
    }
    if (!clamped) {
      for (const i of freeIdx) {
        allocated[i] = weightSum > 0 ? (remaining * weights[i]) / weightSum : remaining / freeIdx.length;
      }
      break;
    }
  }

  const rounded = allocated.map((v) => Math.max(1, Math.round(v)));
  const drift = 100 - rounded.reduce((sum, v) => sum + v, 0);
  if (drift !== 0) {
    let targetIdx = 0;
    for (let i = 1; i < count; i += 1) {
      if (rounded[i] > rounded[targetIdx]) targetIdx = i;
    }
    rounded[targetIdx] = Math.max(1, rounded[targetIdx] + drift);
  }
  return rounded.map((v) => `${v}%`);
}

/** Resolve effective Card 2.0 `width_mode` (`compact` / `default`, `fill` globally disabled) and matching 35px banner variant. */
export function resolveStructuredCardLayout({
  widthMode,
  tableColCount = 0,
  hasSkin = false,
  skinDefaultWidthMode = 'compact',
} = {}) {
  const resolvedWidth = widthMode ?? (
    hasSkin ? (tableColCount > 0 ? 'default' : skinDefaultWidthMode) : 'default'
  );
  return {
    widthMode: resolvedWidth,
    skinVariant: resolvedWidth === 'default' ? 'default' : 'compact',
  };
}

function resolveActiveSkin(skin) {
  if (!isPlainObject(skin)) return null;
  const headerBg = skin.colors?.headerBg;
  if (!isPlainObject(headerBg) || !headerBg.light_mode || !headerBg.dark_mode) return null;
  const bannerImageKey = typeof skin.bannerImageKey === 'string' ? skin.bannerImageKey.trim() : '';
  if (!bannerImageKey) return null;
  const fieldBg = isPlainObject(skin.colors?.fieldBg) && skin.colors.fieldBg.light_mode && skin.colors.fieldBg.dark_mode
    ? skin.colors.fieldBg
    : null;
  return {
    bannerImageKey,
    headerBg,
    fieldBg,
    defaultWidthMode: VALID_WIDTH_MODES.has(skin.defaultWidthMode) ? skin.defaultWidthMode : 'compact',
  };
}

function createSkinContainer(children) {
  return {
    tag: 'interactive_container',
    width: 'fill',
    height: 'auto',
    background_style: 'cus-skin-header-bg',
    has_border: false,
    corner_radius: '0px',
    padding: '0px',
    direction: 'vertical',
    vertical_spacing: '0px',
    elements: children,
  };
}

function createSkinImage(imgKey) {
  return {
    tag: 'img',
    img_key: imgKey,
    alt: { tag: 'plain_text', content: '' },
    scale_type: 'fit_horizontal',
    corner_radius: '0px',
    transparent: true,
    preview: false,
  };
}

function padVerticalElements(items, { firstTop = '6px', bottomPad = '13px', spacing = '6px' } = {}) {
  return items.map((el, idx) => {
    const top = idx === 0 ? firstTop : (el.tag === 'column_set' ? '8px' : spacing);
    const bottom = idx === items.length - 1 ? bottomPad : '0px';
    return { ...el, margin: `${top} 16px ${bottom} 16px` };
  });
}

/** Compile declarative semantic fields into a normalized, style-consistent Feishu Card JSON 2.0. */
export function buildStructuredCard({
  content = '',
  title = '',
  subtitle = '',
  tone,
  tags,
  fields,
  table,
  details,
  footer = '',
  widthMode,
  skin = null,
} = {}) {
  if (widthMode !== undefined && !VALID_WIDTH_MODES.has(widthMode)) {
    throw validationError(`无效的 widthMode: "${widthMode}"（仅支持 default / compact，已禁用全宽 fill）`, 'invalid_param');
  }
  const header = buildHeader({ title, subtitle, tone, tags });
  const cleanContent = sanitizeRichMarkdown(String(content ?? ''));
  const builtTable = table !== undefined ? buildTableElement(table) : null;
  const tableColCount = builtTable?.colCount ?? 0;
  const activeSkin = resolveActiveSkin(skin);
  const layout = resolveStructuredCardLayout({
    widthMode,
    tableColCount,
    hasSkin: Boolean(activeSkin),
    skinDefaultWidthMode: activeSkin?.defaultWidthMode ?? 'compact',
  });
  const fieldRows = fields !== undefined
    ? buildFieldRows(fields, { fieldBgToken: activeSkin?.fieldBg ? 'cus-skin-field-bg' : '' })
    : [];
  const detailPanels = details !== undefined ? buildDetailPanels(details) : [];
  const cleanFooter = sanitizeRichMarkdown(String(footer ?? ''));

  if (!cleanContent && fieldRows.length === 0 && !builtTable) {
    throw validationError('发送卡片至少需要提供 content、fields 或 table 之一', 'missing_param');
  }

  const inlineHeaderItems = activeSkin && header ? buildInlineSkinHeader(header) : [];
  const elements = [];
  const appendSection = (items, { divider = true } = {}) => {
    if (!items.length) return;
    if (divider && elements.length > 0 && elements.at(-1).tag !== 'hr') {
      elements.push({ tag: 'hr' });
    }
    elements.push(...items);
  };

  if (cleanContent) appendSection([{ tag: 'markdown', content: cleanContent }], { divider: false });
  appendSection(fieldRows, { divider: false });
  if (builtTable) appendSection([builtTable.element], { divider: true });
  appendSection(detailPanels, { divider: Boolean(builtTable) });
  if (cleanFooter) {
    appendSection([{ tag: 'markdown', content: formatFooterMarkdown(cleanFooter), text_size: 'notation' }], { divider: true });
  }

  if (activeSkin) {
    const bannerImg = createSkinImage(activeSkin.bannerImageKey);
    const allBodyItems = [...inlineHeaderItems, ...elements];
    const styleColors = {
      'cus-skin-header-bg': activeSkin.headerBg,
      ...(activeSkin.fieldBg && fieldRows.length > 0 ? { 'cus-skin-field-bg': activeSkin.fieldBg } : {}),
    };
    // Keep all skinned cards (with or without `table`) on the same two-zone layout:
    // a 35px tinted banner strip over the native card body, since Card 2.0 disallows `table` inside tinted containers.
    const bodyElements = [
      createSkinContainer([bannerImg]),
      { tag: 'hr', margin: '0px' },
      ...padVerticalElements(allBodyItems, { firstTop: '12px', bottomPad: '14px', spacing: '8px' }),
    ];
    const cardObj = {
      schema: '2.0',
      config: {
        update_multi: true,
        width_mode: layout.widthMode,
        style: { color: styleColors },
      },
      body: {
        direction: 'vertical',
        padding: '0px',
        vertical_spacing: '0px',
        elements: bodyElements,
      },
    };
    return assertCardByteSize(cardObj);
  }

  const cardObj = {
    schema: '2.0',
    config: { update_multi: true, width_mode: layout.widthMode },
    ...(header ? { header } : {}),
    body: {
      padding: CARD_PADDING,
      direction: 'vertical',
      vertical_spacing: '8px',
      elements,
    },
  };
  return assertCardByteSize(cardObj);
}

