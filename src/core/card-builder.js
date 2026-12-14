/**
 * Declarative Feishu Card JSON 2.0 compiler (`buildStructuredCard`).
 *
 * Models emit flat semantic fields (`content`, `title`, `subtitle`, `tone`,
 * `tags`, `fields`, `table`, `details`, `footer`, `widthMode`) so card spacing,
 * color harmony, 2-column weighted grids, collapsible styling, and `schema: "2.0"`
 * compliance are guaranteed deterministically without shipping a custom AST validator.
 */
import { fileURLToPath } from 'node:url';
import { FeishuError } from './errors.js';
import { normalizeMentions, sanitizeCardMarkdown } from './message-codec.js';

export const MAX_CARD_JSON_BYTES = 30 * 1024;
export const MAX_EMBEDDED_IMAGES = 5;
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

export const CARD_DENSITY_LIMITS = Object.freeze({
  MAX_CONTENT_DISPLAY_WIDTH: 440,   // 220 CJK-equivalent chars
  MAX_PARAGRAPH_DISPLAY_WIDTH: 180, // 90 CJK-equivalent chars
  MAX_TABLE_CELL_DISPLAY_WIDTH: 60, // 30 CJK-equivalent chars
  MAX_FOOTER_DISPLAY_WIDTH: 100,    // 50 CJK-equivalent chars
  MAX_BARE_URL_LENGTH: 30,
});

const TONE_TO_TITLE_COLOR = Object.freeze({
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

const MD_IMAGE_RE = /!\[([^\]]*)\]\(([^)\n]+)\)/g;
const MD_LINK_OR_IMG_RE = /!?\[((?:[^\[\]\\\n]|\\.|\[[^\[\]\n]*\])*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g;
const STANDALONE_IMAGE_LINE_RE = /^!\[([^\]]*)\]\(([^)\n]+)\)$/;
const FEISHU_IMG_KEY_RE = /^img_[A-Za-z0-9_-]+$/;
const LOCAL_IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp)$/i;
const BR_TAG_RE = /<br\s*\/?>/gi;
const FENCE_RE = /^(```+|~~~+)/;
const NORMALIZED_FONT_TAG_RE = /(<font\s+color='[^']+'>[\s\S]*?<\/font>)/g;
const KNOWN_CARD_TAG_RE = /<\/?(?:at|font|text_tag)\b[^>]*>/gi;
const HTML_TAG_RE = /<\/?[a-z][^>]*>/gi;
const CONTROL_PICTURES_RE = /[\u2400-\u243F]/g;
const BARE_URL_RE = /https?:\/\/(?:[^\s<>()\[\]"'\u3000-\u303F\uFF00-\uFFEF]|\([^\s<>()\[\]"'\u3000-\u303F\uFF00-\uFFEF]*\))+/gi;
const SAFE_LINK_SCHEME_RE = /^(?:https?:\/\/|mailto:|lark:\/\/|feishu:\/\/)/i;
const OPEN_PRE_RE = /^<pre(?:\s[^>]*)?>/i;
const CLOSE_PRE_RE = /<\/pre>/gi;
const OPEN_CODE_RE = /^<code(?:\s[^>]*)?>/i;
const CLOSE_CODE_RE = /<\/code>/gi;
const INNER_PRE_CODE_RE = /^\s*<code(?:\s[^>]*)?>([\s\S]*?)<\/code>\s*$/i;
const LIST_ITEM_LINE_RE = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/;
const HEADING_LINE_RE = /^#{1,6}\s+(.+?)\s*#*$/;
const HR_LINE_RE = /^(?:[-*_]\s*){3,}$/;
const MAX_FIELDS = 12;
const MAX_TAGS = 3;
const MAX_TABLE_COLS = 6;
const MAX_TABLE_ROWS = 30;
const MAX_DETAILS = 6;
const AUTO_DEFAULT_DISPLAY_WIDTH = 200; // ~100 CJK chars or ~200 ASCII chars
const AUTO_DEFAULT_NON_EMPTY_LINES = 5;
const AUTO_DEFAULT_MIN_FIELDS = 4;
const TABLE_MIN_COL_PX = 80;
const TABLE_MAX_COL_PX = 600;
const TABLE_MAX_NATURAL_COL_PX = 480;
const TABLE_CELL_PAD_PX = 28;
const TABLE_PX_PER_WIDTH_UNIT = 7.5;

function validationError(message, subtype = 'invalid_param') {
  return new FeishuError({ type: 'validation', subtype, message });
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cleanInlineText(value, maxLen = 0) {
  const s = String(value ?? '').replace(CONTROL_PICTURES_RE, '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (maxLen > 0 && s.length > maxLen) return `${s.slice(0, maxLen - 1)}…`;
  return s;
}

function escapeAngles(value) {
  return String(value ?? '').replace(/</g, '＜').replace(/>/g, '＞');
}

function measureDisplayWidth(str, limit = Infinity) {
  let w = 0;
  for (const ch of str) {
    w += ch.codePointAt(0) > 0x7f ? 2 : 1;
    if (w > limit) return w;
  }
  return w;
}

function stepFenceState(trimmedLine, currentFence) {
  const m = FENCE_RE.exec(trimmedLine);
  if (!m) return { matched: false, fence: currentFence };
  if (!currentFence) return { matched: true, fence: m[1] };
  const closes = m[1][0] === currentFence[0]
    && m[1].length >= currentFence.length
    && !trimmedLine.slice(m[1].length).trim();
  return { matched: true, fence: closes ? '' : currentFence };
}

/**
 * Split a single line into alternating `[prose, codeSpan, prose, ...]` chunks
 * following CommonMark exact-backtick-count matching (supports 1, 2, 3, 4+ backticks).
 */
function splitInlineCode(line) {
  const src = String(line ?? '');
  if (!src.includes('`')) return [src];
  const parts = [];
  let proseStart = 0;
  let i = 0;
  while (i < src.length) {
    if (src[i] !== '`') {
      i += 1;
      continue;
    }
    let tickEnd = i;
    while (tickEnd < src.length && src[tickEnd] === '`') tickEnd += 1;
    const tickLen = tickEnd - i;
    let closeStart = -1;
    let j = tickEnd;
    while (j < src.length) {
      if (src[j] !== '`') {
        j += 1;
        continue;
      }
      let runEnd = j;
      while (runEnd < src.length && src[runEnd] === '`') runEnd += 1;
      if (runEnd - j === tickLen) {
        closeStart = j;
        break;
      }
      j = runEnd;
    }
    if (closeStart !== -1 && closeStart > tickEnd) {
      parts.push(src.slice(proseStart, i));
      parts.push(src.slice(i, closeStart + tickLen));
      i = closeStart + tickLen;
      proseStart = i;
    } else {
      i = tickEnd;
    }
  }
  parts.push(src.slice(proseStart));
  return parts;
}

function escapeFieldLabel(value) {
  return escapeAngles(cleanInlineText(value, 40));
}

function wrapInlineBackticks(raw) {
  const inner = String(raw ?? '').replace(BR_TAG_RE, ' ').replace(/[\r\n]+/g, ' ').trim();
  if (!inner) return '';
  const maxTicks = Math.max(0, ...[...inner.matchAll(/`+/g)].map((m) => m[0].length));
  const ticks = '`'.repeat(maxTicks + 1);
  const pad = inner.startsWith('`') || inner.endsWith('`') ? ' ' : '';
  return `${ticks}${pad}${inner}${pad}${ticks}`;
}

function wrapMarkdownInline(raw, marker, stripDuplicateRe = null) {
  const text = String(raw ?? '');
  if (!text.trim()) return text;
  const cleaned = stripDuplicateRe ? text.replace(stripDuplicateRe, '') : text;
  if (!cleaned.trim()) return text;
  const wrapLine = (line) => {
    const m = /^([ \t]*)([\s\S]*?)([ \t]*)$/.exec(line);
    if (!m || !m[2]) return line;
    return `${m[1]}${marker}${m[2]}${marker}${m[3]}`;
  };
  return cleaned.includes('\n') ? cleaned.split('\n').map(wrapLine).join('\n') : wrapLine(cleaned);
}

function replacePairedHtmlTag(input, tagPattern, renderInner) {
  const re = new RegExp(`<(${tagPattern})(?:\\s[^>]*)?>((?:(?!<(?:${tagPattern})(?:\\s|>))[\\s\\S])*?)<\\/\\1>`, 'gi');
  let out = input;
  for (let pass = 0; pass < 4; pass += 1) {
    const next = out.replace(re, (_full, _tag, inner) => renderInner(inner));
    if (next === out) break;
    out = next;
  }
  return out;
}

function sanitizeProseSegment(segment) {
  let out = String(segment ?? '').replace(CONTROL_PICTURES_RE, '');

  // Protect existing Markdown inline code spans and converted HTML `<pre>`/`<code>` blocks
  // in a single left-to-right pass so literal markup inside code is never altered and
  // backticks inside HTML `<code>`/`<pre>` do not get misread as Markdown spans.
  const protectedSpans = [];
  let marker = '\uE000CS';
  while (out.includes(marker)) marker += '_';
  const stash = (rendered) => {
    const idx = protectedSpans.push(rendered) - 1;
    return `${marker}${idx}\uE001`;
  };

  let masked = '';
  let i = 0;
  while (i < out.length) {
    const ch = out[i];
    if (ch === '`') {
      let tickEnd = i;
      while (tickEnd < out.length && out[tickEnd] === '`') tickEnd += 1;
      const tickLen = tickEnd - i;
      const lineEnd = out.indexOf('\n', tickEnd);
      const limit = lineEnd === -1 ? out.length : lineEnd;
      let closeStart = -1;
      let j = tickEnd;
      while (j < limit) {
        if (out[j] !== '`') {
          j += 1;
          continue;
        }
        let runEnd = j;
        while (runEnd < limit && out[runEnd] === '`') runEnd += 1;
        if (runEnd - j === tickLen) {
          closeStart = j;
          break;
        }
        j = runEnd;
      }
      if (closeStart !== -1 && closeStart > tickEnd) {
        masked += stash(out.slice(i, closeStart + tickLen));
        i = closeStart + tickLen;
        continue;
      }
      masked += out.slice(i, tickEnd);
      i = tickEnd;
      continue;
    }

    if (ch === '<') {
      const rest = out.slice(i);
      const preOpen = OPEN_PRE_RE.exec(rest);
      if (preOpen) {
        CLOSE_PRE_RE.lastIndex = i + preOpen[0].length;
        const preClose = CLOSE_PRE_RE.exec(out);
        if (preClose) {
          const rawInner = out.slice(i + preOpen[0].length, preClose.index);
          const nestedCode = INNER_PRE_CODE_RE.exec(rawInner);
          const unwrapped = nestedCode && !/<code(?:\s[^>]*)?>/i.test(nestedCode[1]) ? nestedCode[1] : rawInner;
          const body = unwrapped.replace(BR_TAG_RE, '\n').replace(/^\n+|\n+$/g, '');
          if (body) {
            const maxTicks = Math.max(0, ...[...body.matchAll(/`+/g)].map((m) => m[0].length));
            const fence = '`'.repeat(Math.max(3, maxTicks + 1));
            masked += stash(`\n${fence}\n${body}\n${fence}\n`);
          }
          i = preClose.index + preClose[0].length;
          continue;
        }
      }

      const codeOpen = OPEN_CODE_RE.exec(rest);
      if (codeOpen) {
        const innerStart = i + codeOpen[0].length;
        CLOSE_CODE_RE.lastIndex = innerStart;
        const codeClose = CLOSE_CODE_RE.exec(out);
        if (codeClose) {
          const inner = out.slice(innerStart, codeClose.index);
          // Skip unclosed `<code>` if another opening `<code>` appears before `</code>`.
          if (!/<code(?:\s[^>]*)?>/i.test(inner)) {
            const wrapped = wrapInlineBackticks(inner);
            if (wrapped) masked += stash(wrapped);
            i = codeClose.index + codeClose[0].length;
            continue;
          }
        }
        masked += codeOpen[0];
        i = innerStart;
        continue;
      }
    }

    masked += ch;
    i += 1;
  }

  out = sanitizeCardMarkdown(normalizeMentions(masked));
  out = out.replace(BR_TAG_RE, '\n');
  out = replacePairedHtmlTag(out, 'strong|b', (inner) => wrapMarkdownInline(inner, '**', /\*\*/g));
  out = replacePairedHtmlTag(out, 'em|i', (inner) => wrapMarkdownInline(inner, '*', /(?<!\*)\*(?!\*)/g));
  out = replacePairedHtmlTag(out, 's|del', (inner) => wrapMarkdownInline(inner, '~~', /~~/g));
  out = replacePairedHtmlTag(out, 'u', (inner) => inner);
  out = out.replace(
    /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))[^>]*>([\s\S]*?)<\/a>/gi,
    (_full, dq, sq, uq, inner) => {
      const href = String(dq ?? sq ?? uq ?? '').trim();
      const label = String(inner ?? '').replace(/[\r\n]+/g, ' ').trim();
      if (!href || !SAFE_LINK_SCHEME_RE.test(href)) return label;
      return label ? `[${label}](${href})` : href;
    },
  );
  out = out.replace(/<a(?:\s[^>]*)?>([\s\S]*?)<\/a>/gi, '$1');
  out = out.replace(/<font\s+color=["']?([^"'\s>]+)["']?\s*>([\s\S]*?)<\/font>/gi, (_full, rawColor, inner) => {
    const color = String(rawColor).trim().toLowerCase();
    return VALID_FONT_COLORS.has(color) ? `<font color='${color}'>${inner}</font>` : inner;
  });
  out = out.replace(/<\/?(?:p|div)\b[^>]*>/gi, '\n');
  out = out.replace(/<\/?span\b[^>]*>/gi, '');

  if (protectedSpans.length > 0) {
    const restoreRe = new RegExp(`${marker}(\\d+)\uE001`, 'g');
    out = out.replace(restoreRe, (_m, idx) => protectedSpans[Number(idx)] ?? '');
  }
  return out;
}

/**
 * Normalize Feishu Card 2.0 Markdown outside fenced/inline code spans:
 * normalizes line endings, strips Unicode Control Pictures everywhere, preserves
 * CommonMark fenced code blocks (any fence length) and inline code spans,
 * standardizes `<at user_id="...">`, drops non-`img_*` markdown images, turns `<br>`
 * into newlines, converts HTML formatting/code tags, and strips invalid `<font color>`
 * and raw HTML wrapper tags.
 */
export function sanitizeRichMarkdown(markdown) {
  if (typeof markdown !== 'string') return '';
  const normalized = markdown.replace(/\r\n?/g, '\n').replace(CONTROL_PICTURES_RE, '');
  const lines = normalized.split('\n');
  const chunks = [];
  let proseLines = [];
  let fence = '';

  const flushProse = (beforeFence = false, afterFence = false) => {
    if (proseLines.length === 0) return;
    let sanitized = sanitizeProseSegment(proseLines.join('\n')).replace(/\n{3,}/g, '\n\n');
    if (beforeFence && afterFence && !sanitized.trim()) {
      sanitized = '';
    } else {
      if (beforeFence) sanitized = sanitized.replace(/\n{2,}$/, '\n');
      if (afterFence) sanitized = sanitized.replace(/^\n{2,}/, '\n');
    }
    chunks.push(sanitized);
    proseLines = [];
  };

  let hadFence = false;
  for (const line of lines) {
    const step = stepFenceState(line.trimStart(), fence);
    if (step.matched) {
      if (!fence) flushProse(true, hadFence);
      fence = step.fence;
      hadFence = true;
      chunks.push(line);
      continue;
    }
    if (fence) {
      chunks.push(line);
    } else {
      proseLines.push(line);
    }
  }
  flushProse(false, hadFence);

  return chunks.join('\n').trim();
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

function buildFieldRows(fields, { fieldBgToken = 'grey' } = {}) {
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
    const columns = pair.map(({ label, value }) => ({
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
          direction: 'vertical',
          vertical_spacing: '2px',
          elements: [
            { tag: 'markdown', content: `<font color='grey'>${label}</font>`, text_size: 'notation' },
            { tag: 'markdown', content: value, text_size: 'normal' },
          ],
        },
      ],
    }));
    rows.push({
      tag: 'column_set',
      flex_mode: columns.length === 1 ? 'stretch' : 'bisect',
      horizontal_spacing: '8px',
      columns,
    });
  }
  return rows;
}

function buildTableElement(table, { widthMode = 'default' } = {}) {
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

  const colWidths = computeAdaptiveColumnWidths(colDefs, rows, widthMode);

  return {
    colCount: colDefs.length,
    element: {
      tag: 'table',
      page_size: pageSize,
      row_height: 'low',
      header_style: {
        text_align: 'left',
        text_size: 'normal',
        background_style: 'grey',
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
    if (item.section !== undefined && typeof item.section !== 'string') {
      throw validationError(`details[${idx}].section 必须是字符串`, 'invalid_param');
    }
    const title = cleanInlineText(item.title, 80);
    const body = sanitizeRichMarkdown(String(item.content ?? ''));
    if (!title || !body) throw validationError(`details[${idx}] 必须包含非空的 title 与 content`, 'invalid_param');
    const section = typeof item.section === 'string'
      ? cleanHeadingContent(item.section.replace(/^#{1,6}\s+/, ''))
      : '';
    return {
      section,
      panel: {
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
      },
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
  return splitInlineCode(cleanFooter)
    .map((part, idx) => {
      if (!part) return '';
      if (idx % 2 === 1) return `<font color='grey'>${part}</font>`;
      return wrapGreyOutsideFontTags(part);
    })
    .join('');
}

function resolveHeadingColor({ tone, activeSkin } = {}) {
  if (tone && Object.hasOwn(TONE_TO_TITLE_COLOR, tone)) return TONE_TO_TITLE_COLOR[tone];
  if (activeSkin?.headingColor && VALID_FONT_COLORS.has(activeSkin.headingColor)) {
    return activeSkin.headingColor;
  }
  return 'blue';
}

function matchDetailSectionIndex(target, sections) {
  if (!target || sections.length === 0) return -1;
  const exact = sections.findIndex((s) => s.heading === target);
  if (exact >= 0) return exact;
  const lower = target.toLowerCase();
  const ciExact = sections.findIndex((s) => s.heading.toLowerCase() === lower);
  if (ciExact >= 0) return ciExact;
  const partial = [];
  sections.forEach((s, idx) => {
    if (s.heading.toLowerCase().includes(lower)) partial.push(idx);
  });
  return partial.length === 1 ? partial[0] : -1;
}

function cleanHeadingContent(raw) {
  const sanitized = sanitizeRichMarkdown(String(raw ?? ''))
    .replace(/<\/?font\b[^>]*>/gi, '');
  const singleLine = cleanInlineText(sanitized, 100);
  if (!singleLine) return '';
  return splitInlineCode(singleLine)
    .map((part, idx) => (idx % 2 === 1 ? part : part.replace(/\*\*/g, '')))
    .join('')
    .trim();
}

function formatColoredHeading(text, color) {
  return color ? `<font color='${color}'>**${text}**</font>` : `**${text}**`;
}

function buildInlineSkinHeader(header) {
  if (!header) return [];
  const titleText = cleanHeadingContent(header.title?.content ?? '');
  if (!titleText) return [];
  const tagMarkup = (header.text_tag_list ?? [])
    .map((t) => `<text_tag color='${t.color}'>${t.text.content}</text_tag>`)
    .join(' ');
  // Keep top-level card title bold dark (no dot ●, no tinted font) so it clearly commands
  // the card while colored bold Level-1 headings visually stand apart as section headers.
  const headline = tagMarkup ? `**${titleText}** ${tagMarkup}` : `**${titleText}**`;
  const items = [{ tag: 'markdown', content: headline, text_size: 'heading-3' }];
  const sub = String(header.subtitle?.content ?? '').trim();
  if (sub) {
    items.push({ tag: 'markdown', content: `<font color='grey'>${sub}</font>`, text_size: 'notation' });
  }
  return items;
}

function unwrapInlineCodeSpan(part) {
  const m = /^(`+)([\s\S]*?)\1$/.exec(part);
  if (!m) return part;
  let inner = m[2];
  if (inner.length >= 2 && inner.startsWith(' ') && inner.endsWith(' ') && inner.trim()) {
    inner = inner.slice(1, -1);
  }
  return inner;
}

function stripInlineMarkdownForWidth(text) {
  return splitInlineCode(text)
    .map((part, idx) => {
      if (idx % 2 === 1) return unwrapInlineCodeSpan(part);
      let out = part
        .replace(MD_LINK_OR_IMG_RE, '$1')
        .replace(KNOWN_CARD_TAG_RE, '');
      out = out.replace(/\*\*\*([^*\n]+?)\*\*\*/g, '$1');
      out = out.replace(/\*\*((?:[^*\n]|\*(?!\*))+?)\*\*/g, '$1');
      out = out.replace(/~~([^~\n]+?)~~/g, '$1');
      out = out.replace(/(^|[^\w])__([^_\n]+?)__(?=$|[^\w])/g, '$1$2');
      out = out.replace(/\*(?!\s)([^*\n]+?)(?<!\s)\*/g, '$1');
      out = out.replace(/(^|[^\w])_(?!\s)([^_\n]+?)(?<!\s)_(?=$|[^\w])/g, '$1$2');
      out = out.replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, '$1');
      return out;
    })
    .join('')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function findBareLongUrls(sanitizedText) {
  const found = [];
  const lines = String(sanitizedText ?? '').replace(/\r\n?/g, '\n').split('\n');
  let fence = '';
  for (const line of lines) {
    const step = stepFenceState(line.trimStart(), fence);
    fence = step.fence;
    if (step.matched || fence) continue;
    const parts = splitInlineCode(line);
    for (let i = 0; i < parts.length; i += 2) {
      const strippedLinks = parts[i].replace(MD_LINK_OR_IMG_RE, ' ');
      BARE_URL_RE.lastIndex = 0;
      let match;
      while ((match = BARE_URL_RE.exec(strippedLinks)) !== null) {
        const url = match[0].replace(/[.,;:!?]+$/, '');
        if (url.length > CARD_DENSITY_LIMITS.MAX_BARE_URL_LENGTH) {
          found.push(url);
        }
      }
    }
  }
  return found;
}

function formatCjkCount(displayWidth) {
  return Math.ceil(displayWidth / 2);
}

/**
 * Enforce global unified Card 2.0 main-view density limits on `feishu_im(action="send", format="card")`.
 * Rejects BEFORE sending or uploading media/skins with a structured `FeishuError('validation', 'card_too_dense')`.
 * Collapsible `details` panels are intentionally excluded so detailed reasoning/steps/logs live there.
 */
export function assertCardDensity({
  content = '',
  table,
  footer = '',
} = {}) {
  const violations = [];
  const rawContent = typeof content === 'string' ? content : '';
  const parsed = parseContentSegments(rawContent);

  let totalContentWidth = 0;
  let proseParaIdx = 0;
  const overParagraphs = [];
  const contentBareUrls = [];
  const embeddedTables = [];

  for (const seg of parsed.segments) {
    if (seg.type === 'table') {
      embeddedTables.push(seg.table);
      continue;
    }
    if (seg.type === 'image' || seg.type === 'hr') continue;
    if (seg.type === 'heading') {
      contentBareUrls.push(...findBareLongUrls(seg.text));
      const headingWidth = measureDisplayWidth(stripInlineMarkdownForWidth(seg.text));
      if (headingWidth > 0) {
        totalContentWidth += headingWidth;
        proseParaIdx += 1;
        if (headingWidth > CARD_DENSITY_LIMITS.MAX_PARAGRAPH_DISPLAY_WIDTH) {
          overParagraphs.push({ idx: proseParaIdx, width: headingWidth });
        }
      }
      continue;
    }

    // Normalize local Markdown image references outside fenced/inline code blocks so
    // pre-upload and post-upload density measurements match identically:
    // - standalone local-image lines become promoted `img` elements (skipped from prose width)
    // - inline local-image refs become `![alt](img_...)` rather than `[图片: alt]`
    let segFence = '';
    const textWithNormalizedLocalImgs = seg.text.split('\n').flatMap((line) => {
      const step = stepFenceState(line.trimStart(), segFence);
      segFence = step.fence;
      if (step.matched || segFence) return [line];
      const m = STANDALONE_IMAGE_LINE_RE.exec(line.trim());
      if (m && (FEISHU_IMG_KEY_RE.test(m[2].trim()) || parseLocalImageTarget(m[2]))) {
        return [];
      }
      if (!line.includes('![')) return [line];
      const rewritten = splitInlineCode(line)
        .map((part, idx) => (idx % 2 === 1
          ? part
          : part.replace(MD_IMAGE_RE, (full, alt, rawTarget) => (parseLocalImageTarget(rawTarget) ? `![${alt}](img_local_ref)` : full))))
        .join('');
      return [rewritten];
    }).join('\n');

    const cleaned = sanitizeRichMarkdown(textWithNormalizedLocalImgs);
    if (!cleaned) continue;
    contentBareUrls.push(...findBareLongUrls(cleaned));

    const lines = cleaned.split('\n');
    let fence = '';
    let inListItem = false;

    for (const line of lines) {
      const step = stepFenceState(line.trimStart(), fence);
      if (step.matched) {
        fence = step.fence;
        inListItem = false;
        continue;
      }
      if (fence) {
        totalContentWidth += measureDisplayWidth(line.trim());
        continue;
      }

      const trimmed = line.trim();
      if (!trimmed) {
        inListItem = false;
        continue;
      }
      if (STANDALONE_IMAGE_LINE_RE.test(trimmed) || HR_LINE_RE.test(trimmed)) {
        inListItem = false;
        continue;
      }

      const listMatch = LIST_ITEM_LINE_RE.exec(line);
      if (listMatch) {
        inListItem = true;
        totalContentWidth += measureDisplayWidth(stripInlineMarkdownForWidth(listMatch[1]));
        continue;
      }
      if (inListItem && /^\s{2,}\S/.test(line)) {
        totalContentWidth += measureDisplayWidth(stripInlineMarkdownForWidth(trimmed));
        continue;
      }

      inListItem = false;
      const unquoted = trimmed.replace(/^(?:>\s*)+/, '');
      const quotedList = LIST_ITEM_LINE_RE.exec(unquoted);
      if (quotedList) {
        totalContentWidth += measureDisplayWidth(stripInlineMarkdownForWidth(quotedList[1]));
        continue;
      }
      const proseLine = unquoted.replace(/^#{1,6}\s+/, '');
      const lineWidth = measureDisplayWidth(stripInlineMarkdownForWidth(proseLine));
      if (lineWidth === 0) continue;
      totalContentWidth += lineWidth;
      proseParaIdx += 1;
      if (lineWidth > CARD_DENSITY_LIMITS.MAX_PARAGRAPH_DISPLAY_WIDTH) {
        overParagraphs.push({ idx: proseParaIdx, width: lineWidth });
      }
    }
  }

  if (totalContentWidth > CARD_DENSITY_LIMITS.MAX_CONTENT_DISPLAY_WIDTH) {
    violations.push(
      `主屏 content 过长（当前约 ${formatCjkCount(totalContentWidth)} 字 / 宽度 ${totalContentWidth}，上限 220 字 / 宽度 ${CARD_DENSITY_LIMITS.MAX_CONTENT_DISPLAY_WIDTH}）`,
    );
  }
  if (overParagraphs.length > 0) {
    const worst = overParagraphs.reduce((a, b) => (b.width > a.width ? b : a));
    const extra = overParagraphs.length > 1 ? `（共 ${overParagraphs.length} 段超限，最长第 ${worst.idx} 段）` : `（第 ${worst.idx} 段）`;
    violations.push(
      `单段正文过长${extra}（当前约 ${formatCjkCount(worst.width)} 字 / 宽度 ${worst.width}，上限 90 字 / 宽度 ${CARD_DENSITY_LIMITS.MAX_PARAGRAPH_DISPLAY_WIDTH}）`,
    );
  }

  const checkTableCells = (tbl, labelPrefix, checkUrls = false) => {
    if (!isPlainObject(tbl) || !Array.isArray(tbl.columns) || !Array.isArray(tbl.rows)) return;
    const overHeaders = [];
    const cols = tbl.columns.map((col, idx) => {
      const rawLabel = typeof col === 'string'
        ? col
        : (col?.label ?? col?.display_name ?? col?.key ?? col?.name ?? '');
      const fullLabel = cleanInlineText(rawLabel, 40);
      const key = typeof col === 'string'
        ? col.trim()
        : String(col?.key ?? col?.name ?? rawLabel).trim();
      const shortLabel = cleanInlineText(rawLabel, 24) || `第${idx + 1}列`;
      if (fullLabel) {
        const headerWidth = measureDisplayWidth(stripInlineMarkdownForWidth(fullLabel));
        if (headerWidth > CARD_DENSITY_LIMITS.MAX_TABLE_CELL_DISPLAY_WIDTH) {
          overHeaders.push({ col: shortLabel, width: headerWidth });
        }
      }
      return { key, label: shortLabel };
    });
    if (overHeaders.length > 0) {
      const worst = overHeaders.reduce((a, b) => (b.width > a.width ? b : a));
      const extra = overHeaders.length > 1 ? `（共 ${overHeaders.length} 列超限，最长「${worst.col}」）` : `（「${worst.col}」）`;
      violations.push(
        `${labelPrefix}表头过长${extra}（当前约 ${formatCjkCount(worst.width)} 字 / 宽度 ${worst.width}，上限 30 字 / 宽度 ${CARD_DENSITY_LIMITS.MAX_TABLE_CELL_DISPLAY_WIDTH}）`,
      );
    }
    const overCells = [];
    tbl.rows.forEach((row, rIdx) => {
      cols.forEach((col, cIdx) => {
        let rawVal = '';
        if (Array.isArray(row)) rawVal = cIdx < row.length && row[cIdx] != null ? String(row[cIdx]) : '';
        else if (isPlainObject(row)) rawVal = row[col.key] != null ? String(row[col.key]) : '';
        const sanitizedCell = sanitizeRichMarkdown(rawVal);
        if (checkUrls && sanitizedCell) {
          contentBareUrls.push(...findBareLongUrls(sanitizedCell));
        }
        const visible = stripInlineMarkdownForWidth(sanitizedCell.replace(/\n+/g, ' '));
        const w = measureDisplayWidth(visible);
        if (w > CARD_DENSITY_LIMITS.MAX_TABLE_CELL_DISPLAY_WIDTH) {
          overCells.push({ row: rIdx + 1, col: col.label, width: w });
        }
      });
    });
    if (overCells.length > 0) {
      const worst = overCells.reduce((a, b) => (b.width > a.width ? b : a));
      const extra = overCells.length > 1 ? `（共 ${overCells.length} 格超限，最长第 ${worst.row} 行「${worst.col}」）` : `（第 ${worst.row} 行「${worst.col}」）`;
      violations.push(
        `${labelPrefix}单元格过长${extra}（当前约 ${formatCjkCount(worst.width)} 字 / 宽度 ${worst.width}，上限 30 字 / 宽度 ${CARD_DENSITY_LIMITS.MAX_TABLE_CELL_DISPLAY_WIDTH}）`,
      );
    }
  };

  embeddedTables.forEach((tbl, idx) => {
    checkTableCells(tbl, embeddedTables.length > 1 ? `正文内嵌表格 #${idx + 1}` : '正文内嵌表格', true);
  });
  if (table !== undefined) {
    checkTableCells(table, 'table ');
  }

  const cleanFooter = sanitizeRichMarkdown(typeof footer === 'string' ? footer : '');
  const footerBareUrls = [];
  if (cleanFooter) {
    if (cleanFooter.includes('\n')) {
      violations.push('footer 包含换行（仅允许单行备注）');
    }
    const footerVisible = stripInlineMarkdownForWidth(cleanFooter.replace(/\n+/g, ' '));
    const footerWidth = measureDisplayWidth(footerVisible);
    if (footerWidth > CARD_DENSITY_LIMITS.MAX_FOOTER_DISPLAY_WIDTH) {
      violations.push(
        `footer 过长（当前约 ${formatCjkCount(footerWidth)} 字 / 宽度 ${footerWidth}，上限 50 字 / 宽度 ${CARD_DENSITY_LIMITS.MAX_FOOTER_DISPLAY_WIDTH}）`,
      );
    }
    footerBareUrls.push(...findBareLongUrls(cleanFooter));
  }

  if (contentBareUrls.length > 0) {
    const sample = contentBareUrls[0];
    const preview = sample.length > 44 ? `${sample.slice(0, 41)}...` : sample;
    violations.push(
      `content 包含 ${contentBareUrls.length} 个裸长链接（如 "${preview}"，长度 ${sample.length} 字符，上限 ${CARD_DENSITY_LIMITS.MAX_BARE_URL_LENGTH} 字符，请改用 [说明](url)）`,
    );
  }
  if (footerBareUrls.length > 0) {
    const sample = footerBareUrls[0];
    const preview = sample.length > 44 ? `${sample.slice(0, 41)}...` : sample;
    violations.push(
      `footer 包含 ${footerBareUrls.length} 个裸长链接（如 "${preview}"，长度 ${sample.length} 字符，上限 ${CARD_DENSITY_LIMITS.MAX_BARE_URL_LENGTH} 字符，请改用 [说明](url)）`,
    );
  }

  if (violations.length > 0) {
    throw new FeishuError({
      type: 'validation',
      subtype: 'card_too_dense',
      message: `卡片主视图内容过密，已拦截发送：${violations.join('；')}。`,
      hint: '请压缩主视图正文/单元格/footer（长链接改用 [说明](url) 命名链接），将排查过程、原理说明、步骤细节或日志移入默认收起的 details 折叠面板（不计入主屏 220 字上限）后重新发送。',
    });
  }
}

function estimateDisplayWidth(raw) {
  const lines = String(raw ?? '').split('\n');
  let maxLine = 0;
  for (const line of lines) {
    const w = measureDisplayWidth(stripInlineMarkdownForWidth(line));
    if (w > maxLine) maxLine = w;
  }
  return Math.max(2, Math.min(CARD_DENSITY_LIMITS.MAX_TABLE_CELL_DISPLAY_WIDTH, maxLine));
}

function computeAdaptiveColumnWidths(colDefs, rows, widthMode = 'default') {
  const count = colDefs.length;
  const totalPx = widthMode === 'compact' ? 368 : 568;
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

  // Compute natural minimum pixel widths from header + content display widths so
  // single-line headers and cells are not crushed down to 80px.
  const natural = weights.map((w) => Math.min(
    TABLE_MAX_NATURAL_COL_PX,
    Math.max(TABLE_MIN_COL_PX, Math.ceil(w * TABLE_PX_PER_WIDTH_UNIT + TABLE_CELL_PAD_PX)),
  ));
  if (count === 1) return [`${Math.max(totalPx, natural[0])}px`];
  const naturalSum = natural.reduce((sum, v) => sum + v, 0);

  // When total needed width exceeds the card budget, preserve bounded natural widths
  // so Feishu activates native horizontal scrolling without truncating headers/cells.
  if (naturalSum > totalPx) {
    return natural.map((v) => `${v}px`);
  }

  // Otherwise fill cleanly to the card budget by distributing remaining space proportionally
  // on top of each column's natural minimum width.
  const allocated = [...natural];
  let leftover = totalPx - naturalSum;
  const capped = new Array(count).fill(false);

  while (leftover > 0) {
    let weightSum = 0;
    for (let i = 0; i < count; i += 1) {
      if (!capped[i]) weightSum += weights[i];
    }
    if (weightSum <= 0) break;
    let hitCap = false;
    for (let i = 0; i < count; i += 1) {
      if (capped[i]) continue;
      const add = (leftover * weights[i]) / weightSum;
      if (allocated[i] + add >= TABLE_MAX_COL_PX) {
        leftover -= (TABLE_MAX_COL_PX - allocated[i]);
        allocated[i] = TABLE_MAX_COL_PX;
        capped[i] = true;
        hitCap = true;
      }
    }
    if (!hitCap) {
      for (let i = 0; i < count; i += 1) {
        if (!capped[i]) allocated[i] += (leftover * weights[i]) / weightSum;
      }
      leftover = 0;
    }
  }

  const rounded = allocated.map((v, i) => Math.min(TABLE_MAX_COL_PX, Math.max(natural[i], Math.round(v))));
  let drift = totalPx - rounded.reduce((sum, v) => sum + v, 0);
  while (drift !== 0) {
    let targetIdx = -1;
    if (drift > 0) {
      for (let i = 0; i < count; i += 1) {
        if (rounded[i] < TABLE_MAX_COL_PX && (targetIdx === -1 || rounded[i] > rounded[targetIdx])) {
          targetIdx = i;
        }
      }
      if (targetIdx === -1) break;
      rounded[targetIdx] += 1;
      drift -= 1;
    } else {
      for (let i = 0; i < count; i += 1) {
        if (rounded[i] > natural[i] && (targetIdx === -1 || (rounded[i] - natural[i]) > (rounded[targetIdx] - natural[targetIdx]))) {
          targetIdx = i;
        }
      }
      if (targetIdx === -1) break;
      rounded[targetIdx] -= 1;
      drift += 1;
    }
  }
  return rounded.map((v) => `${v}px`);
}

function splitGfmPipeRow(line) {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return null;
  let body = trimmed.startsWith('|') ? trimmed.slice(1) : trimmed;
  if (/(^|[^\\])\|$/.test(body)) body = body.slice(0, -1);
  const cells = [];
  let cur = '';
  let codeTickLen = 0;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === '\\' && body[i + 1] === '|') {
      cur += '|';
      i += 1;
    } else if (ch === '`') {
      let runEnd = i;
      while (runEnd < body.length && body[runEnd] === '`') runEnd += 1;
      const runLen = runEnd - i;
      if (codeTickLen === 0) {
        // Only enter inline code if a matching run of `runLen` backticks exists ahead.
        let foundClose = false;
        let j = runEnd;
        while (j < body.length) {
          if (body[j] !== '`') {
            j += 1;
            continue;
          }
          let closeEnd = j;
          while (closeEnd < body.length && body[closeEnd] === '`') closeEnd += 1;
          if (closeEnd - j === runLen) {
            foundClose = true;
            break;
          }
          j = closeEnd;
        }
        if (foundClose) codeTickLen = runLen;
      } else if (runLen === codeTickLen) {
        codeTickLen = 0;
      }
      cur += body.slice(i, runEnd);
      i = runEnd - 1;
    } else if (ch === '|' && codeTickLen === 0) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseGfmSeparatorCell(cell) {
  const m = /^(:?)-+(:?)$/.exec(cell);
  if (!m) return null;
  if (m[1] && m[2]) return 'center';
  if (m[2]) return 'right';
  return 'left';
}

function parseGfmTableBlock(lines, startIdx) {
  if (startIdx + 2 >= lines.length) return null;
  const sepRaw = lines[startIdx + 1].trim();
  const headerCells = splitGfmPipeRow(lines[startIdx]);
  const sepCells = splitGfmPipeRow(sepRaw);
  if (!headerCells || !sepCells || headerCells.length !== sepCells.length) return null;
  if (headerCells.length < 1 || headerCells.length > MAX_TABLE_COLS) return null;
  if (headerCells.length === 1 && !(sepRaw.startsWith('|') && sepRaw.endsWith('|'))) return null;

  const aligns = sepCells.map(parseGfmSeparatorCell);
  if (aligns.some((a) => !a)) return null;
  const columns = headerCells.map((raw, idx) => ({
    key: `g${idx}`,
    label: cleanInlineText(stripInlineMarkdownForWidth(sanitizeRichMarkdown(raw.replace(BR_TAG_RE, ' '))), 40),
    align: aligns[idx],
  }));
  if (columns.some((c) => !c.label)) return null;

  const rows = [];
  let endIdx = startIdx + 2;
  while (endIdx < lines.length) {
    const line = lines[endIdx];
    const trimmed = line.trim();
    if (!trimmed || !trimmed.includes('|') || FENCE_RE.test(trimmed)) break;
    const cells = splitGfmPipeRow(line);
    if (!cells || cells.length > columns.length) return null;
    rows.push(cells.map((c) => c.replace(BR_TAG_RE, ' ').trim()));
    endIdx += 1;
  }
  if (rows.length === 0 || rows.length > MAX_TABLE_ROWS) return null;
  return { table: { columns, rows }, nextIdx: endIdx };
}

function parseLocalImageTarget(rawTarget) {
  let target = String(rawTarget ?? '').trim();
  if (!target) return '';
  if (target.startsWith('<') && target.endsWith('>')) {
    target = target.slice(1, -1).trim();
  } else {
    const titleMatch = /^([^"']+?)\s+(?:"[^"]*"|'[^']*')$/.exec(target);
    if (titleMatch) target = titleMatch[1].trim();
  }
  if (!target || FEISHU_IMG_KEY_RE.test(target)) return '';
  if (/^file:\/\//i.test(target)) {
    try { target = fileURLToPath(target); } catch { return ''; }
  } else if (/^[a-z][a-z0-9+.-]+:/i.test(target)) {
    return '';
  }
  return LOCAL_IMAGE_EXT_RE.test(target) ? target : '';
}

function mapMarkdownOutsideCode(markdown, onProse) {
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n');
  let fence = '';
  return lines.map((line) => {
    const step = stepFenceState(line.trimStart(), fence);
    fence = step.fence;
    if (step.matched || fence) return line;
    return splitInlineCode(line).map((part, idx) => (idx % 2 === 1 ? part : onProse(part))).join('');
  }).join('\n');
}

/** Extract local PNG/JPEG/GIF/WebP Markdown image references outside fenced/inline code blocks. */
export function extractLocalMarkdownImages(markdown) {
  const src = String(markdown ?? '');
  if (!src.includes('![')) return [];
  const seen = new Set();
  const out = [];
  mapMarkdownOutsideCode(src, (part) => {
    part.replace(MD_IMAGE_RE, (full, _alt, rawTarget) => {
      if (seen.has(rawTarget)) return full;
      const filePath = parseLocalImageTarget(rawTarget);
      if (filePath) {
        seen.add(rawTarget);
        out.push({ rawTarget, filePath });
      }
      return full;
    });
    return part;
  });
  return out;
}

/** Rewrite matched local Markdown image targets outside fenced/inline code blocks to uploaded Feishu `img_key`s. */
export function replaceLocalMarkdownImages(markdown, targetToKey) {
  const src = String(markdown ?? '');
  if (!targetToKey?.size || !src.includes('![')) return src;
  return mapMarkdownOutsideCode(src, (part) => part.replace(MD_IMAGE_RE, (full, alt, rawTarget) => {
    const key = targetToKey.get(rawTarget);
    return key ? `![${alt}](${key})` : full;
  }));
}

function parseContentSegments(rawContent) {
  const src = String(rawContent ?? '').replace(/\r\n?/g, '\n');
  const lines = src.split('\n');
  const segments = [];
  let proseLines = [];
  let fence = '';
  let nonEmptyLines = 0;
  let hasCodeFence = false;
  let hasMarkdownTable = false;
  let hasImage = false;

  const scanLineImages = (line) => {
    if (hasImage || !line.includes('![')) return;
    splitInlineCode(line).forEach((part, idx) => {
      if (idx % 2 === 1 || hasImage) return;
      part.replace(MD_IMAGE_RE, (full, _alt, rawTarget) => {
        if (FEISHU_IMG_KEY_RE.test(rawTarget.trim()) || parseLocalImageTarget(rawTarget)) hasImage = true;
        return full;
      });
    });
  };

  const flushProse = () => {
    if (proseLines.length === 0) return;
    const text = proseLines.join('\n');
    proseLines = [];
    if (text.trim()) segments.push({ type: 'markdown', text });
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed) nonEmptyLines += 1;
    const step = stepFenceState(line.trimStart(), fence);
    if (step.matched) {
      if (!fence) hasCodeFence = true;
      fence = step.fence;
      proseLines.push(line);
      continue;
    }
    if (!fence) {
      if (HR_LINE_RE.test(trimmed)) {
        flushProse();
        if (segments.length > 0 && segments.at(-1).type !== 'hr') {
          segments.push({ type: 'hr' });
        }
        continue;
      }
      const headingMatch = HEADING_LINE_RE.exec(trimmed);
      if (headingMatch) {
        const headingText = cleanHeadingContent(headingMatch[1]);
        if (headingText) {
          flushProse();
          segments.push({ type: 'heading', text: headingText });
          continue;
        }
      }
      if (trimmed.startsWith('![')) {
        const imgMatch = STANDALONE_IMAGE_LINE_RE.exec(trimmed);
        if (imgMatch && FEISHU_IMG_KEY_RE.test(imgMatch[2].trim())) {
          flushProse();
          hasImage = true;
          segments.push({ type: 'image', alt: cleanInlineText(imgMatch[1], 120), imgKey: imgMatch[2].trim() });
          continue;
        }
      }
      const parsedTable = parseGfmTableBlock(lines, i);
      if (parsedTable) {
        flushProse();
        hasMarkdownTable = true;
        segments.push({ type: 'table', table: parsedTable.table });
        nonEmptyLines += parsedTable.nextIdx - i - 1;
        i = parsedTable.nextIdx - 1;
        continue;
      }
      scanLineImages(line);
    }
    proseLines.push(line);
  }
  flushProse();

  if (!hasCodeFence) {
    for (const seg of segments) {
      if (seg.type !== 'markdown') continue;
      // Only treat `<pre>...</pre>` outside inline code spans as a code block.
      const proseOnly = seg.text
        .split('\n')
        .map((l) => splitInlineCode(l).filter((_p, idx) => idx % 2 === 0).join(' '))
        .join('\n');
      if (/<pre(?:\s[^>]*)?>[\s\S]*?<\/pre>/i.test(proseOnly)) {
        hasCodeFence = true;
        break;
      }
    }
  }

  const alreadyWide = hasCodeFence || hasMarkdownTable || hasImage || nonEmptyLines >= AUTO_DEFAULT_NON_EMPTY_LINES;
  const plainForWidth = alreadyWide
    ? ''
    : src
      .replace(CONTROL_PICTURES_RE, '')
      .split('\n')
      .map((line) => stripInlineMarkdownForWidth(
        splitInlineCode(line.replace(/^#{1,6}\s+/, ''))
          .map((part, idx) => (idx % 2 === 1
            ? part
            : part.replace(MD_LINK_OR_IMG_RE, '$1').replace(BARE_URL_RE, '').replace(HTML_TAG_RE, '')))
          .join(''),
      ))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  const displayWidth = alreadyWide ? 0 : measureDisplayWidth(plainForWidth, AUTO_DEFAULT_DISPLAY_WIDTH);
  return { segments, hasCodeFence, hasMarkdownTable, hasImage, nonEmptyLines, displayWidth };
}

/** Resolve effective Card 2.0 `width_mode` (`compact` / `default`, `fill` globally disabled) and matching 35px banner variant. */
export function resolveStructuredCardLayout({
  widthMode,
  tableColCount = 0,
  content = '',
  fieldsCount = 0,
  detailsCount = 0,
  hasSkin = false,
  skinDefaultWidthMode = 'compact',
  _parsedContent = null,
} = {}) {
  let resolvedWidth = widthMode;
  if (resolvedWidth === undefined) {
    if (!hasSkin) {
      resolvedWidth = 'default';
    } else {
      const info = _parsedContent ?? parseContentSegments(content);
      const needsWide = tableColCount > 0
        || info.hasMarkdownTable
        || info.hasImage
        || info.hasCodeFence
        || info.displayWidth > AUTO_DEFAULT_DISPLAY_WIDTH
        || info.nonEmptyLines >= AUTO_DEFAULT_NON_EMPTY_LINES
        || detailsCount > 0
        || fieldsCount >= AUTO_DEFAULT_MIN_FIELDS;
      resolvedWidth = needsWide ? 'default' : skinDefaultWidthMode;
    }
  }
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
  const headingColor = typeof skin.headingColor === 'string' && VALID_FONT_COLORS.has(skin.headingColor.trim().toLowerCase())
    ? skin.headingColor.trim().toLowerCase()
    : 'blue';
  return {
    bannerImageKey,
    headerBg,
    fieldBg,
    headingColor,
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

function createCardImage(imgKey, { alt = '', cornerRadius = '0px', transparent = false, preview = false } = {}) {
  return {
    tag: 'img',
    img_key: imgKey,
    alt: { tag: 'plain_text', content: alt },
    scale_type: 'fit_horizontal',
    corner_radius: cornerRadius,
    ...(transparent ? { transparent: true } : {}),
    preview,
  };
}

function padVerticalElements(items, { firstTop = '6px', bottomPad = '13px', spacing = '8px' } = {}) {
  return items.map((el, idx) => {
    const isImgCaption = idx > 0 && items[idx - 1].tag === 'img' && el.tag === 'markdown' && el.text_size === 'notation';
    const top = idx === 0 ? firstTop : (isImgCaption ? '4px' : (el.tag === 'table' ? '10px' : spacing));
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
  const parsedContent = parseContentSegments(typeof content === 'string' ? content : '');
  const rawTableColCount = Array.isArray(table?.columns) ? table.columns.length : 0;
  const fieldsCount = Array.isArray(fields) ? fields.length : 0;
  const detailsCount = Array.isArray(details) ? details.length : 0;
  const activeSkin = resolveActiveSkin(skin);
  const layout = resolveStructuredCardLayout({
    widthMode,
    tableColCount: rawTableColCount,
    fieldsCount,
    detailsCount,
    hasSkin: Boolean(activeSkin),
    skinDefaultWidthMode: activeSkin?.defaultWidthMode ?? 'compact',
    _parsedContent: parsedContent,
  });
  // Split content into optional intro elements (before any `#`/`##` heading) and ordered
  // Level-1 sections so overview `fields` sit above sections and `details[].section` panels
  // nest directly under their owning Level-1 section with explicit `hr` section dividers.
  const sectionHeadingColor = resolveHeadingColor({ tone, activeSkin });
  const sectionHeadingSize = header ? 'heading-4' : 'heading-3';
  const introElements = [];
  const sections = [];
  let currentSection = null;
  const pushBodyEl = (el) => {
    const target = currentSection ? currentSection.elements : introElements;
    if (el.tag === 'hr' && (target.length === 0 || target.at(-1).tag === 'hr')) return;
    target.push(el);
  };
  for (const seg of parsedContent.segments) {
    if (seg.type === 'hr') {
      pushBodyEl({ tag: 'hr' });
    } else if (seg.type === 'heading') {
      currentSection = { heading: seg.text, elements: [] };
      sections.push(currentSection);
    } else if (seg.type === 'table') {
      pushBodyEl(buildTableElement(seg.table, { widthMode: layout.widthMode }).element);
    } else if (seg.type === 'image') {
      pushBodyEl(createCardImage(seg.imgKey, { alt: seg.alt, cornerRadius: '6px', preview: true }));
      if (seg.alt) {
        pushBodyEl({ tag: 'markdown', content: `<font color='grey'>${escapeAngles(seg.alt)}</font>`, text_size: 'notation' });
      }
    } else {
      const cleaned = sanitizeRichMarkdown(seg.text);
      if (cleaned) pushBodyEl({ tag: 'markdown', content: cleaned });
    }
  }
  while (introElements.at(-1)?.tag === 'hr') introElements.pop();
  for (const sec of sections) {
    while (sec.elements.at(-1)?.tag === 'hr') sec.elements.pop();
  }

  const builtTable = table !== undefined ? buildTableElement(table, { widthMode: layout.widthMode }) : null;
  const fieldRows = fields !== undefined
    ? buildFieldRows(fields, { fieldBgToken: activeSkin?.fieldBg ? 'cus-skin-field-bg' : 'grey' })
    : [];
  const detailEntries = details !== undefined ? buildDetailPanels(details) : [];
  const cleanFooter = sanitizeRichMarkdown(String(footer ?? ''));

  const hasContent = introElements.length > 0 || sections.length > 0;
  if (!hasContent && fieldRows.length === 0 && !builtTable) {
    throw validationError('发送卡片至少需要提供 content、fields 或 table 之一', 'missing_param');
  }

  const inlineHeaderItems = activeSkin && header ? buildInlineSkinHeader(header) : [];
  const elements = [];
  const appendSection = (items, { divider = false } = {}) => {
    if (!items.length) return;
    if (divider && elements.length > 0 && elements.at(-1).tag !== 'hr') {
      elements.push({ tag: 'hr' });
    }
    elements.push(...items);
  };

  if (sections.length > 0) {
    const sectionDetails = sections.map(() => []);
    const trailingDetailPanels = [];
    for (const entry of detailEntries) {
      const idx = matchDetailSectionIndex(entry.section, sections);
      if (idx >= 0) sectionDetails[idx].push(entry.panel);
      else trailingDetailPanels.push(entry.panel);
    }

    appendSection(introElements);
    appendSection(fieldRows);
    sections.forEach((sec, idx) => {
      appendSection([
        {
          tag: 'markdown',
          content: formatColoredHeading(sec.heading, sectionHeadingColor),
          text_size: sectionHeadingSize,
        },
        ...sec.elements,
        ...sectionDetails[idx],
      ], { divider: true });
    });
    if (builtTable) appendSection([builtTable.element], { divider: true });
    appendSection(trailingDetailPanels, { divider: true });
  } else {
    appendSection(introElements);
    appendSection(fieldRows);
    if (builtTable) appendSection([builtTable.element]);
    appendSection(detailEntries.map((e) => e.panel), { divider: true });
  }

  if (cleanFooter) {
    appendSection([{ tag: 'markdown', content: formatFooterMarkdown(cleanFooter), text_size: 'notation' }], { divider: true });
  }

  if (activeSkin) {
    const bannerImg = createCardImage(activeSkin.bannerImageKey, { transparent: true });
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

