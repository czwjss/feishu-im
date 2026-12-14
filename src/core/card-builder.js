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
const CRLF_RE = /\r\n?/g;
const CRLF_NL_RE = /[\r\n]+/g;
const MULTI_WS_RE = /\s+/g;
const HORIZ_SPACE_RE = /[ \t]+/g;
const TRIPLE_NEWLINE_RE = /\n{3,}/g;
const FENCE_RE = /^(```+|~~~+)/;
const NORMALIZED_FONT_TAG_RE = /(<font\s+color='[^']+'>[\s\S]*?<\/font>)/g;
const FONT_TAG_RE = /<\/?font\b[^>]*>/gi;
const KNOWN_CARD_TAG_RE = /<\/?(?:at|font|text_tag)\b[^>]*>/gi;
const HTML_TAG_RE = /<\/?[a-z][^>]*>/gi;
const CONTROL_PICTURES_RE = /[\u2400-\u243F]/g;
const HAS_HTTP_URL_RE = /https?:\/\//i;
const TRAILING_URL_PUNCT_RE = /[.,;:!?]+$/;
const BARE_URL_RE = /https?:\/\/(?:[^\s<>()\[\]"'\u3000-\u303F\uFF00-\uFFEF]|\([^\s<>()\[\]"'\u3000-\u303F\uFF00-\uFFEF]*\))+/gi;
const SAFE_LINK_SCHEME_RE = /^(?:https?:\/\/|mailto:|lark:\/\/|feishu:\/\/)/i;
const PROTECT_SCAN_RE = /`|<(?:pre|code)(?=[\s>])/gi;
const OPEN_PRE_Y_RE = /<pre(?:\s[^>]*)?>/iy;
const CLOSE_PRE_RE = /<\/pre>/gi;
const OPEN_CODE_Y_RE = /<code(?:\s[^>]*)?>/iy;
const CLOSE_CODE_RE = /<\/code>/gi;
const NESTED_CODE_OPEN_RE = /<code(?:\s[^>]*)?>/i;
const INNER_PRE_CODE_RE = /^\s*<code(?:\s[^>]*)?>([\s\S]*?)<\/code>\s*$/i;
const PRE_TAG_HINT_RE = /<pre(?=[\s>])/i;
const PRE_BLOCK_RE = /<pre(?:\s[^>]*)?>[\s\S]*?<\/pre>/i;
const PAIRED_BOLD_RE = /<(strong|b)(?:\s[^>]*)?>((?:(?!<(?:strong|b)(?:\s|>))[\s\S])*?)<\/\1>/gi;
const PAIRED_ITALIC_RE = /<(em|i)(?:\s[^>]*)?>((?:(?!<(?:em|i)(?:\s|>))[\s\S])*?)<\/\1>/gi;
const PAIRED_STRIKE_RE = /<(s|del)(?:\s[^>]*)?>((?:(?!<(?:s|del)(?:\s|>))[\s\S])*?)<\/\1>/gi;
const PAIRED_UNDERLINE_RE = /<(u)(?:\s[^>]*)?>((?:(?!<(?:u)(?:\s|>))[\s\S])*?)<\/\1>/gi;
const BOLD_DUP_RE = /\*\*/g;
const ITALIC_DUP_RE = /(?<!\*)\*(?!\*)/g;
const STRIKE_DUP_RE = /~~/g;
const WRAP_LINE_TRIM_RE = /^([ \t]*)([\s\S]*?)([ \t]*)$/;
const HTML_LINK_HREF_RE = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))[^>]*>([\s\S]*?)<\/a>/gi;
const HTML_LINK_BARE_RE = /<a(?:\s[^>]*)?>([\s\S]*?)<\/a>/gi;
const HTML_FONT_RE = /<font\s+color=["']?([^"'\s>]+)["']?\s*>([\s\S]*?)<\/font>/gi;
const HTML_BLOCK_WRAPPER_RE = /<\/?(?:p|div)\b[^>]*>/gi;
const HTML_SPAN_RE = /<\/?span\b[^>]*>/gi;
const DEFAULT_PROTECT_MARKER = '\uE000CS';
const DEFAULT_RESTORE_RE = /\uE000CS(\d+)\uE001/g;
const INLINE_CODE_UNWRAP_RE = /^(`+)([\s\S]*?)\1$/;
const MD_BOLD_ITALIC_RE = /\*\*\*([^*\n]+?)\*\*\*/g;
const MD_BOLD_RE = /\*\*((?:[^*\n]|\*(?!\*))+?)\*\*/g;
const MD_STRIKE_RE = /~~([^~\n]+?)~~/g;
const MD_DOUBLE_UNDER_RE = /(^|[^\w])__([^_\n]+?)__(?=$|[^\w])/g;
const MD_ITALIC_STAR_RE = /\*(?!\s)([^*\n]+?)(?<!\s)\*/g;
const MD_ITALIC_UNDER_RE = /(^|[^\w])_(?!\s)([^_\n]+?)(?<!\s)_(?=$|[^\w])/g;
const MD_ESCAPE_RE = /\\([\\`*_{}[\]()#+\-.!|>~])/g;
const HEADING_PREFIX_RE = /^#{1,6}\s+/;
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
  const s = String(value ?? '').replace(CONTROL_PICTURES_RE, '').replace(MULTI_WS_RE, ' ').trim();
  if (maxLen > 0 && s.length > maxLen) return `${s.slice(0, maxLen - 1)}…`;
  return s;
}

function escapeAngles(value) {
  return String(value ?? '').replace(/</g, '＜').replace(/>/g, '＞');
}

function measureDisplayWidth(str, limit = Infinity) {
  let w = 0;
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i += 1;
    }
    w += code > 0x7f ? 2 : 1;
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
 * Locate the matching closing backtick run for an inline code span starting at `openStart`
 * (CommonMark exact-backtick-count rule). Returns `{ tickEnd, closeEnd }` (`closeEnd = -1` if unclosed).
 */
function findInlineCodeClose(src, openStart, limit = src.length) {
  let tickEnd = openStart + 1;
  while (tickEnd < limit && src.charCodeAt(tickEnd) === 96) tickEnd += 1;
  const tickLen = tickEnd - openStart;
  let j = tickEnd;
  while (j < limit) {
    const next = src.indexOf('`', j);
    if (next === -1 || next >= limit) return { tickEnd, closeEnd: -1 };
    let runEnd = next + 1;
    while (runEnd < limit && src.charCodeAt(runEnd) === 96) runEnd += 1;
    if (runEnd - next === tickLen) {
      return { tickEnd, closeEnd: next > tickEnd ? runEnd : -1 };
    }
    j = runEnd;
  }
  return { tickEnd, closeEnd: -1 };
}

function maxBacktickRun(str) {
  let max = 0;
  let i = str.indexOf('`');
  while (i !== -1) {
    let end = i + 1;
    while (end < str.length && str.charCodeAt(end) === 96) end += 1;
    if (end - i > max) max = end - i;
    i = str.indexOf('`', end);
  }
  return max;
}

/**
 * Split a single line into alternating `[prose, codeSpan, prose, ...]` chunks
 * following CommonMark exact-backtick-count matching (supports 1, 2, 3, 4+ backticks).
 */
function splitInlineCode(line) {
  const src = String(line ?? '');
  let i = src.indexOf('`');
  if (i === -1) return [src];
  const parts = [];
  let proseStart = 0;
  while (i !== -1) {
    const { tickEnd, closeEnd } = findInlineCodeClose(src, i);
    if (closeEnd !== -1) {
      parts.push(src.slice(proseStart, i), src.slice(i, closeEnd));
      proseStart = closeEnd;
      i = src.indexOf('`', closeEnd);
    } else {
      i = src.indexOf('`', tickEnd);
    }
  }
  parts.push(src.slice(proseStart));
  return parts;
}

function escapeFieldLabel(value) {
  return escapeAngles(cleanInlineText(value, 40));
}

function wrapInlineBackticks(raw) {
  const inner = String(raw ?? '').replace(BR_TAG_RE, ' ').replace(CRLF_NL_RE, ' ').trim();
  if (!inner) return '';
  const ticks = '`'.repeat(maxBacktickRun(inner) + 1);
  const pad = inner.startsWith('`') || inner.endsWith('`') ? ' ' : '';
  return `${ticks}${pad}${inner}${pad}${ticks}`;
}

function wrapMarkdownInline(raw, marker, stripDuplicateRe = null) {
  const text = String(raw ?? '');
  if (!text.trim()) return text;
  const cleaned = stripDuplicateRe ? text.replace(stripDuplicateRe, '') : text;
  if (!cleaned.trim()) return text;
  const wrapLine = (line) => {
    const m = WRAP_LINE_TRIM_RE.exec(line);
    if (!m || !m[2]) return line;
    return `${m[1]}${marker}${m[2]}${marker}${m[3]}`;
  };
  return cleaned.includes('\n') ? cleaned.split('\n').map(wrapLine).join('\n') : wrapLine(cleaned);
}

function replacePairedHtmlTag(input, re, renderInner) {
  let out = input;
  for (let pass = 0; pass < 4; pass += 1) {
    const next = out.replace(re, (_full, _tag, inner) => renderInner(inner));
    if (next === out) break;
    out = next;
  }
  return out;
}

function sanitizeProseSegment(out) {
  if (!out || (!out.includes('<') && !out.includes('!['))) return out;
  if (!out.includes('`') && !out.includes('<')) {
    return sanitizeCardMarkdown(out);
  }

  // Protect existing Markdown inline code spans and converted HTML `<pre>`/`<code>` blocks
  // in a single left-to-right scan so literal markup inside code is never altered and
  // backticks inside HTML `<code>`/`<pre>` do not get misread as Markdown spans.
  const protectedSpans = [];
  let marker = '';
  const stash = (rendered) => {
    if (!marker) {
      marker = DEFAULT_PROTECT_MARKER;
      while (out.includes(marker)) marker += '_';
    }
    const idx = protectedSpans.push(rendered) - 1;
    return `${marker}${idx}\uE001`;
  };

  let masked = out;
  PROTECT_SCAN_RE.lastIndex = 0;
  let match = PROTECT_SCAN_RE.exec(out);
  if (match) {
    const chunks = [];
    let cursor = 0;
    while (match !== null) {
      const i = match.index;
      if (out.charCodeAt(i) === 96) {
        const lineEnd = out.indexOf('\n', i);
        const limit = lineEnd === -1 ? out.length : lineEnd;
        const { tickEnd, closeEnd } = findInlineCodeClose(out, i, limit);
        if (closeEnd !== -1) {
          chunks.push(out.slice(cursor, i), stash(out.slice(i, closeEnd)));
          cursor = closeEnd;
          PROTECT_SCAN_RE.lastIndex = closeEnd;
        } else {
          PROTECT_SCAN_RE.lastIndex = tickEnd;
        }
      } else {
        OPEN_PRE_Y_RE.lastIndex = i;
        const preOpen = OPEN_PRE_Y_RE.exec(out);
        if (preOpen) {
          const innerStart = i + preOpen[0].length;
          CLOSE_PRE_RE.lastIndex = innerStart;
          const preClose = CLOSE_PRE_RE.exec(out);
          if (preClose) {
            const rawInner = out.slice(innerStart, preClose.index);
            const nestedCode = INNER_PRE_CODE_RE.exec(rawInner);
            const unwrapped = nestedCode && !NESTED_CODE_OPEN_RE.test(nestedCode[1]) ? nestedCode[1] : rawInner;
            const body = unwrapped.replace(BR_TAG_RE, '\n').replace(/^\n+|\n+$/g, '');
            chunks.push(out.slice(cursor, i));
            if (body) {
              const fence = '`'.repeat(Math.max(3, maxBacktickRun(body) + 1));
              chunks.push(stash(`\n${fence}\n${body}\n${fence}\n`));
            }
            cursor = preClose.index + preClose[0].length;
            PROTECT_SCAN_RE.lastIndex = cursor;
            match = PROTECT_SCAN_RE.exec(out);
            continue;
          }
        }
        OPEN_CODE_Y_RE.lastIndex = i;
        const codeOpen = OPEN_CODE_Y_RE.exec(out);
        if (codeOpen) {
          const innerStart = i + codeOpen[0].length;
          CLOSE_CODE_RE.lastIndex = innerStart;
          const codeClose = CLOSE_CODE_RE.exec(out);
          if (codeClose) {
            const inner = out.slice(innerStart, codeClose.index);
            // Skip unclosed `<code>` if another opening `<code>` appears before `</code>`.
            if (!NESTED_CODE_OPEN_RE.test(inner)) {
              const wrapped = wrapInlineBackticks(inner);
              chunks.push(out.slice(cursor, i));
              if (wrapped) chunks.push(stash(wrapped));
              cursor = codeClose.index + codeClose[0].length;
              PROTECT_SCAN_RE.lastIndex = cursor;
              match = PROTECT_SCAN_RE.exec(out);
              continue;
            }
          }
          PROTECT_SCAN_RE.lastIndex = innerStart;
        }
      }
      match = PROTECT_SCAN_RE.exec(out);
    }
    if (cursor > 0) {
      chunks.push(out.slice(cursor));
      masked = chunks.join('');
    }
  }

  let res = masked;
  if (res.includes('<')) res = normalizeMentions(res);
  if (res.includes('![')) res = sanitizeCardMarkdown(res);
  if (res.includes('<')) {
    res = res.replace(BR_TAG_RE, '\n');
    if (res.includes('</')) {
      res = replacePairedHtmlTag(res, PAIRED_BOLD_RE, (inner) => wrapMarkdownInline(inner, '**', BOLD_DUP_RE));
      res = replacePairedHtmlTag(res, PAIRED_ITALIC_RE, (inner) => wrapMarkdownInline(inner, '*', ITALIC_DUP_RE));
      res = replacePairedHtmlTag(res, PAIRED_STRIKE_RE, (inner) => wrapMarkdownInline(inner, '~~', STRIKE_DUP_RE));
      res = replacePairedHtmlTag(res, PAIRED_UNDERLINE_RE, (inner) => inner);
      if (res.includes('</')) {
        res = res.replace(HTML_LINK_HREF_RE, (_full, dq, sq, uq, inner) => {
          const href = String(dq ?? sq ?? uq ?? '').trim();
          const label = String(inner ?? '').replace(CRLF_NL_RE, ' ').trim();
          if (!href || !SAFE_LINK_SCHEME_RE.test(href)) return label;
          return label ? `[${label}](${href})` : href;
        });
        res = res.replace(HTML_LINK_BARE_RE, '$1');
        res = res.replace(HTML_FONT_RE, (_full, rawColor, inner) => {
          const color = String(rawColor).trim().toLowerCase();
          return VALID_FONT_COLORS.has(color) ? `<font color='${color}'>${inner}</font>` : inner;
        });
      }
    }
    if (res.includes('<')) {
      res = res.replace(HTML_BLOCK_WRAPPER_RE, '\n');
      res = res.replace(HTML_SPAN_RE, '');
    }
  }

  if (protectedSpans.length > 0) {
    const restoreRe = marker === DEFAULT_PROTECT_MARKER
      ? DEFAULT_RESTORE_RE
      : new RegExp(`${marker}(\\d+)\uE001`, 'g');
    res = res.replace(restoreRe, (_m, idx) => protectedSpans[Number(idx)] ?? '');
  }
  return res;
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
  if (typeof markdown !== 'string' || !markdown) return '';
  let normalized = markdown.includes('\r') ? markdown.replace(CRLF_RE, '\n') : markdown;
  normalized = normalized.replace(CONTROL_PICTURES_RE, '');
  if (!normalized.includes('```') && !normalized.includes('~~~')) {
    const sanitized = sanitizeProseSegment(normalized);
    return (sanitized.includes('\n\n\n') ? sanitized.replace(TRIPLE_NEWLINE_RE, '\n\n') : sanitized).trim();
  }

  const lines = normalized.split('\n');
  const chunks = [];
  let proseLines = [];
  let fence = '';

  const flushProse = (beforeFence = false, afterFence = false) => {
    if (proseLines.length === 0) return;
    let sanitized = sanitizeProseSegment(proseLines.join('\n'));
    if (sanitized.includes('\n\n\n')) sanitized = sanitized.replace(TRIPLE_NEWLINE_RE, '\n\n');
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

function normalizeFieldItems(fields) {
  if (!Array.isArray(fields)) throw validationError('fields 必须是 { label, value } 数组', 'invalid_param');
  if (fields.length === 0) return [];
  if (fields.length > MAX_FIELDS) {
    throw validationError(`fields 最多允许 ${MAX_FIELDS} 项；更多条目请改用 table 或 details。`, 'invalid_param');
  }
  return fields.map((item, idx) => {
    if (!isPlainObject(item)) throw validationError(`fields[${idx}] 必须是对象 { label, value }`, 'invalid_param');
    const label = escapeFieldLabel(item.label);
    const value = sanitizeRichMarkdown(String(item.value ?? ''));
    if (!label || !value) throw validationError(`fields[${idx}] 必须包含非空的 label 与 value`, 'invalid_param');
    return { label, value };
  });
}

function renderFieldRows(normalized, fieldBgToken = 'grey') {
  if (normalized.length === 0) return [];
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
  const lower = target.toLowerCase();
  let ciExact = -1;
  let partial = -1;
  let partialCount = 0;
  for (let i = 0; i < sections.length; i += 1) {
    const heading = sections[i].heading;
    if (heading === target) return i;
    const hLower = heading.toLowerCase();
    if (ciExact === -1 && hLower === lower) {
      ciExact = i;
    } else if (hLower.includes(lower)) {
      partial = i;
      partialCount += 1;
    }
  }
  if (ciExact >= 0) return ciExact;
  return partialCount === 1 ? partial : -1;
}

function cleanHeadingContent(raw) {
  let sanitized = sanitizeRichMarkdown(String(raw ?? ''));
  if (sanitized.includes('<')) sanitized = sanitized.replace(FONT_TAG_RE, '');
  const singleLine = cleanInlineText(sanitized, 100);
  if (!singleLine || !singleLine.includes('**')) return singleLine;
  return splitInlineCode(singleLine)
    .map((part, idx) => (idx % 2 === 1 ? part : part.replace(BOLD_DUP_RE, '')))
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
  const m = INLINE_CODE_UNWRAP_RE.exec(part);
  if (!m) return part;
  let inner = m[2];
  if (inner.length >= 2 && inner.startsWith(' ') && inner.endsWith(' ') && inner.trim()) {
    inner = inner.slice(1, -1);
  }
  return inner;
}

function stripProseMarkdownForWidth(part) {
  let out = part;
  if (out.includes('](')) out = out.replace(MD_LINK_OR_IMG_RE, '$1');
  if (out.includes('<')) out = out.replace(KNOWN_CARD_TAG_RE, '');
  if (out.includes('*')) {
    out = out.replace(MD_BOLD_ITALIC_RE, '$1').replace(MD_BOLD_RE, '$1');
  }
  if (out.includes('~')) out = out.replace(MD_STRIKE_RE, '$1');
  if (out.includes('_')) out = out.replace(MD_DOUBLE_UNDER_RE, '$1$2');
  if (out.includes('*')) out = out.replace(MD_ITALIC_STAR_RE, '$1');
  if (out.includes('_')) out = out.replace(MD_ITALIC_UNDER_RE, '$1$2');
  if (out.includes('\\')) out = out.replace(MD_ESCAPE_RE, '$1');
  return out;
}

function stripInlineMarkdownForWidth(text) {
  const src = String(text ?? '');
  if (!src) return '';
  const stripped = !src.includes('`')
    ? stripProseMarkdownForWidth(src)
    : splitInlineCode(src)
      .map((part, idx) => (idx % 2 === 1 ? unwrapInlineCodeSpan(part) : stripProseMarkdownForWidth(part)))
      .join('');
  return (stripped.includes('  ') || stripped.includes('\t') ? stripped.replace(HORIZ_SPACE_RE, ' ') : stripped).trim();
}

function scanBareLongUrlsInLine(line, out) {
  if (!HAS_HTTP_URL_RE.test(line)) return;
  const parts = splitInlineCode(line);
  for (let i = 0; i < parts.length; i += 2) {
    const part = parts[i];
    if (!HAS_HTTP_URL_RE.test(part)) continue;
    const strippedLinks = part.includes('](') ? part.replace(MD_LINK_OR_IMG_RE, ' ') : part;
    BARE_URL_RE.lastIndex = 0;
    let match;
    while ((match = BARE_URL_RE.exec(strippedLinks)) !== null) {
      const url = match[0].replace(TRAILING_URL_PUNCT_RE, '');
      if (url.length > CARD_DENSITY_LIMITS.MAX_BARE_URL_LENGTH) {
        out.push(url);
      }
    }
  }
}

function findBareLongUrls(sanitizedText) {
  const src = String(sanitizedText ?? '');
  if (!HAS_HTTP_URL_RE.test(src)) return [];
  const found = [];
  if (!src.includes('\n') && !src.includes('\r')) {
    if (!FENCE_RE.test(src.trimStart())) scanBareLongUrlsInLine(src, found);
    return found;
  }
  const normalized = src.includes('\r') ? src.replace(CRLF_RE, '\n') : src;
  let fence = '';
  for (const line of normalized.split('\n')) {
    const step = stepFenceState(line.trimStart(), fence);
    fence = step.fence;
    if (step.matched || fence) continue;
    scanBareLongUrlsInLine(line, found);
  }
  return found;
}

function formatCjkCount(displayWidth) {
  return Math.ceil(displayWidth / 2);
}

function pickMaxByWidth(items) {
  let worst = items[0];
  for (let i = 1; i < items.length; i += 1) {
    if (items[i].width > worst.width) worst = items[i];
  }
  return worst;
}

function formatWidthLimit(width, maxWidth) {
  return `（当前约 ${formatCjkCount(width)} 字 / 宽度 ${width}，上限 ${maxWidth / 2} 字 / 宽度 ${maxWidth}）`;
}

function pushBareUrlViolation(violations, fieldName, urls) {
  if (urls.length === 0) return;
  const sample = urls[0];
  const preview = sample.length > 44 ? `${sample.slice(0, 41)}...` : sample;
  violations.push(
    `${fieldName} 包含 ${urls.length} 个裸长链接（如 "${preview}"，长度 ${sample.length} 字符，上限 ${CARD_DENSITY_LIMITS.MAX_BARE_URL_LENGTH} 字符，请改用 [说明](url)）`,
  );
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
  _parsedContent = null,
} = {}) {
  const violations = [];
  const rawContent = typeof content === 'string' ? content : '';
  const parsed = _parsedContent ?? parseContentSegments(rawContent, { measureWidth: false });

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
    let textWithNormalizedLocalImgs = seg.text;
    if (seg.text.includes('![')) {
      let segFence = '';
      textWithNormalizedLocalImgs = seg.text.split('\n').flatMap((line) => {
        const step = stepFenceState(line.trimStart(), segFence);
        segFence = step.fence;
        if (step.matched || segFence || !line.includes('![')) return [line];
        const m = STANDALONE_IMAGE_LINE_RE.exec(line.trim());
        if (m && (FEISHU_IMG_KEY_RE.test(m[2].trim()) || parseLocalImageTarget(m[2]))) {
          return [];
        }
        const rewritten = splitInlineCode(line)
          .map((part, idx) => (idx % 2 === 1
            ? part
            : part.replace(MD_IMAGE_RE, (full, alt, rawTarget) => (parseLocalImageTarget(rawTarget) ? `![${alt}](img_local_ref)` : full))))
          .join('');
        return [rewritten];
      }).join('\n');
    }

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
      const unquoted = trimmed.charCodeAt(0) === 62 ? trimmed.replace(/^(?:>\s*)+/, '') : trimmed;
      const quotedList = LIST_ITEM_LINE_RE.exec(unquoted);
      if (quotedList) {
        totalContentWidth += measureDisplayWidth(stripInlineMarkdownForWidth(quotedList[1]));
        continue;
      }
      const proseLine = unquoted.charCodeAt(0) === 35 ? unquoted.replace(HEADING_PREFIX_RE, '') : unquoted;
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
    violations.push(`主屏 content 过长${formatWidthLimit(totalContentWidth, CARD_DENSITY_LIMITS.MAX_CONTENT_DISPLAY_WIDTH)}`);
  }
  if (overParagraphs.length > 0) {
    const worst = pickMaxByWidth(overParagraphs);
    const extra = overParagraphs.length > 1 ? `（共 ${overParagraphs.length} 段超限，最长第 ${worst.idx} 段）` : `（第 ${worst.idx} 段）`;
    violations.push(`单段正文过长${extra}${formatWidthLimit(worst.width, CARD_DENSITY_LIMITS.MAX_PARAGRAPH_DISPLAY_WIDTH)}`);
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
      const worst = pickMaxByWidth(overHeaders);
      const extra = overHeaders.length > 1 ? `（共 ${overHeaders.length} 列超限，最长「${worst.col}」）` : `（「${worst.col}」）`;
      violations.push(`${labelPrefix}表头过长${extra}${formatWidthLimit(worst.width, CARD_DENSITY_LIMITS.MAX_TABLE_CELL_DISPLAY_WIDTH)}`);
    }
    const overCells = [];
    for (let rIdx = 0; rIdx < tbl.rows.length; rIdx += 1) {
      const row = tbl.rows[rIdx];
      const isArr = Array.isArray(row);
      const isObj = !isArr && isPlainObject(row);
      for (let cIdx = 0; cIdx < cols.length; cIdx += 1) {
        const col = cols[cIdx];
        let rawVal = '';
        if (isArr) rawVal = cIdx < row.length && row[cIdx] != null ? String(row[cIdx]) : '';
        else if (isObj) rawVal = row[col.key] != null ? String(row[col.key]) : '';
        if (!rawVal) continue;
        const sanitizedCell = sanitizeRichMarkdown(rawVal);
        if (!sanitizedCell) continue;
        if (checkUrls) contentBareUrls.push(...findBareLongUrls(sanitizedCell));
        const visible = stripInlineMarkdownForWidth(sanitizedCell.includes('\n') ? sanitizedCell.replace(/\n+/g, ' ') : sanitizedCell);
        const w = measureDisplayWidth(visible);
        if (w > CARD_DENSITY_LIMITS.MAX_TABLE_CELL_DISPLAY_WIDTH) {
          overCells.push({ row: rIdx + 1, col: col.label, width: w });
        }
      }
    }
    if (overCells.length > 0) {
      const worst = pickMaxByWidth(overCells);
      const extra = overCells.length > 1 ? `（共 ${overCells.length} 格超限，最长第 ${worst.row} 行「${worst.col}」）` : `（第 ${worst.row} 行「${worst.col}」）`;
      violations.push(`${labelPrefix}单元格过长${extra}${formatWidthLimit(worst.width, CARD_DENSITY_LIMITS.MAX_TABLE_CELL_DISPLAY_WIDTH)}`);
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
    const footerVisible = stripInlineMarkdownForWidth(cleanFooter.includes('\n') ? cleanFooter.replace(/\n+/g, ' ') : cleanFooter);
    const footerWidth = measureDisplayWidth(footerVisible);
    if (footerWidth > CARD_DENSITY_LIMITS.MAX_FOOTER_DISPLAY_WIDTH) {
      violations.push(`footer 过长${formatWidthLimit(footerWidth, CARD_DENSITY_LIMITS.MAX_FOOTER_DISPLAY_WIDTH)}`);
    }
    footerBareUrls.push(...findBareLongUrls(cleanFooter));
  }

  pushBareUrlViolation(violations, 'content', contentBareUrls);
  pushBareUrlViolation(violations, 'footer', footerBareUrls);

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
  const str = String(raw ?? '');
  const cap = CARD_DENSITY_LIMITS.MAX_TABLE_CELL_DISPLAY_WIDTH;
  let maxLine = 0;
  if (!str.includes('\n')) {
    maxLine = measureDisplayWidth(stripInlineMarkdownForWidth(str), cap);
  } else {
    for (const line of str.split('\n')) {
      const w = measureDisplayWidth(stripInlineMarkdownForWidth(line), cap);
      if (w > maxLine) {
        maxLine = w;
        if (maxLine >= cap) break;
      }
    }
  }
  return Math.max(2, Math.min(cap, maxLine));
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
  if (!body.includes('`') && !body.includes('\\|')) {
    return body.split('|').map((c) => c.trim());
  }
  const cells = [];
  let cur = '';
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === '\\' && body[i + 1] === '|') {
      cur += '|';
      i += 1;
    } else if (ch === '`') {
      const { tickEnd, closeEnd } = findInlineCodeClose(body, i);
      if (closeEnd !== -1) {
        const span = body.slice(i, closeEnd);
        cur += span.includes('\\|') ? span.replace(/\\\|/g, '|') : span;
        i = closeEnd - 1;
      } else {
        cur += body.slice(i, tickEnd);
        i = tickEnd - 1;
      }
    } else if (ch === '|') {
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
  const headerLine = lines[startIdx];
  const sepLine = lines[startIdx + 1];
  if (!sepLine.includes('-') || !headerLine.includes('|') || !sepLine.includes('|')) return null;
  const sepRaw = sepLine.trim();
  const headerCells = splitGfmPipeRow(headerLine);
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

function stripAutoWidthLine(line) {
  const withoutHeading = line.charCodeAt(0) === 35 ? line.replace(HEADING_PREFIX_RE, '') : line;
  const stripProse = (part) => {
    let out = part;
    if (out.includes('](')) out = out.replace(MD_LINK_OR_IMG_RE, '$1');
    if (HAS_HTTP_URL_RE.test(out)) out = out.replace(BARE_URL_RE, '');
    if (out.includes('<')) out = out.replace(HTML_TAG_RE, '');
    return stripProseMarkdownForWidth(out);
  };
  const cleaned = !withoutHeading.includes('`')
    ? stripProse(withoutHeading)
    : splitInlineCode(withoutHeading)
      .map((part, idx) => (idx % 2 === 1 ? unwrapInlineCodeSpan(part) : stripProse(part)))
      .join('');
  return (cleaned.includes('  ') || cleaned.includes('\t') ? cleaned.replace(HORIZ_SPACE_RE, ' ') : cleaned).trim();
}

function parseContentSegments(rawContent, { measureWidth = true } = {}) {
  const raw = String(rawContent ?? '');
  const src = raw.includes('\r') ? raw.replace(CRLF_RE, '\n') : raw;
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
    if (!fence && trimmed) {
      const firstCode = trimmed.charCodeAt(0);
      if ((firstCode === 45 || firstCode === 42 || firstCode === 95) && HR_LINE_RE.test(trimmed)) {
        flushProse();
        if (segments.length > 0 && segments.at(-1).type !== 'hr') {
          segments.push({ type: 'hr' });
        }
        continue;
      }
      if (firstCode === 35) {
        const headingMatch = HEADING_LINE_RE.exec(trimmed);
        if (headingMatch) {
          const headingText = cleanHeadingContent(headingMatch[1]);
          if (headingText) {
            flushProse();
            segments.push({ type: 'heading', text: headingText });
            continue;
          }
        }
      }
      if (firstCode === 33 && trimmed.startsWith('![')) {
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

  if (measureWidth && !hasCodeFence) {
    for (const seg of segments) {
      if (seg.type !== 'markdown' || !PRE_TAG_HINT_RE.test(seg.text)) continue;
      // Only treat `<pre>...</pre>` outside inline code spans as a code block.
      const proseOnly = seg.text
        .split('\n')
        .map((l) => (!l.includes('`') ? l : splitInlineCode(l).filter((_p, idx) => idx % 2 === 0).join(' ')))
        .join('\n');
      if (PRE_BLOCK_RE.test(proseOnly)) {
        hasCodeFence = true;
        break;
      }
    }
  }

  let displayWidth = 0;
  const alreadyWide = hasCodeFence || hasMarkdownTable || hasImage || nonEmptyLines >= AUTO_DEFAULT_NON_EMPTY_LINES;
  if (measureWidth && !alreadyWide) {
    const plainForWidth = src
      .replace(CONTROL_PICTURES_RE, '')
      .split('\n')
      .map(stripAutoWidthLine)
      .join(' ')
      .replace(MULTI_WS_RE, ' ')
      .trim();
    displayWidth = measureDisplayWidth(plainForWidth, AUTO_DEFAULT_DISPLAY_WIDTH);
  }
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
    if (!hasSkin || tableColCount > 0 || detailsCount > 0 || fieldsCount >= AUTO_DEFAULT_MIN_FIELDS) {
      resolvedWidth = 'default';
    } else {
      const info = _parsedContent ?? parseContentSegments(content);
      const needsWide = info.hasMarkdownTable
        || info.hasImage
        || info.hasCodeFence
        || info.displayWidth > AUTO_DEFAULT_DISPLAY_WIDTH
        || info.nonEmptyLines >= AUTO_DEFAULT_NON_EMPTY_LINES;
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

/**
 * Stage 1 · Validate, parse, and sanitize all skin-independent card parts ONCE so callers
 * can run `assertCardDensity` and emit plain + skinned cards without re-parsing Markdown/tables/details.
 */
export function prepareStructuredCard({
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
} = {}, { allowAutoWidth = true } = {}) {
  if (widthMode !== undefined && !VALID_WIDTH_MODES.has(widthMode)) {
    throw validationError(`无效的 widthMode: "${widthMode}"（仅支持 default / compact，已禁用全宽 fill）`, 'invalid_param');
  }
  const header = buildHeader({ title, subtitle, tone, tags });
  const rawTableColCount = Array.isArray(table?.columns) ? table.columns.length : 0;
  const fieldsCount = Array.isArray(fields) ? fields.length : 0;
  const detailsCount = Array.isArray(details) ? details.length : 0;
  const needsMeasure = allowAutoWidth
    && widthMode === undefined
    && rawTableColCount === 0
    && detailsCount === 0
    && fieldsCount < AUTO_DEFAULT_MIN_FIELDS;
  const parsedContent = parseContentSegments(typeof content === 'string' ? content : '', {
    measureWidth: needsMeasure,
  });
  // Tables always resolve to `default` under auto width (both plain and skinned), so `widthMode ?? 'default'` is invariant.
  const tableWidthMode = widthMode ?? 'default';

  // Split content into optional intro elements (before any `#`/`##` heading) and ordered
  // Level-1 sections so overview `fields` sit above sections and `details[].section` panels
  // nest directly under their owning Level-1 section with explicit `hr` section dividers.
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
      currentSection = { heading: seg.text, elements: [], detailPanels: [] };
      sections.push(currentSection);
    } else if (seg.type === 'table') {
      pushBodyEl(buildTableElement(seg.table, { widthMode: tableWidthMode }).element);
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

  const builtTable = table !== undefined ? buildTableElement(table, { widthMode: tableWidthMode }) : null;
  const normalizedFields = fields !== undefined ? normalizeFieldItems(fields) : [];
  const detailEntries = details !== undefined ? buildDetailPanels(details) : [];
  const cleanFooter = sanitizeRichMarkdown(String(footer ?? ''));
  const footerMarkdown = cleanFooter ? formatFooterMarkdown(cleanFooter) : '';

  if (introElements.length === 0 && sections.length === 0 && normalizedFields.length === 0 && !builtTable) {
    throw validationError('发送卡片至少需要提供 content、fields 或 table 之一', 'missing_param');
  }

  const trailingDetailPanels = [];
  if (sections.length > 0) {
    for (const entry of detailEntries) {
      const idx = matchDetailSectionIndex(entry.section, sections);
      if (idx >= 0) sections[idx].detailPanels.push(entry.panel);
      else trailingDetailPanels.push(entry.panel);
    }
  } else {
    for (const entry of detailEntries) trailingDetailPanels.push(entry.panel);
  }

  return {
    widthMode,
    tone,
    header,
    parsedContent,
    rawTableColCount,
    fieldsCount,
    detailsCount,
    introElements,
    sections,
    builtTable,
    normalizedFields,
    trailingDetailPanels,
    footerMarkdown,
  };
}

/** Stage 2 · Assemble a prepared card descriptor into a plain or skinned Card JSON 2.0 (immutable over `prepared`). */
export function finalizeStructuredCard(prepared, { skin = null, activeSkin = resolveActiveSkin(skin) } = {}) {
  const layout = resolveStructuredCardLayout({
    widthMode: prepared.widthMode,
    tableColCount: prepared.rawTableColCount,
    fieldsCount: prepared.fieldsCount,
    detailsCount: prepared.detailsCount,
    hasSkin: Boolean(activeSkin),
    skinDefaultWidthMode: activeSkin?.defaultWidthMode ?? 'compact',
    _parsedContent: prepared.parsedContent,
  });

  const sectionHeadingColor = resolveHeadingColor({ tone: prepared.tone, activeSkin });
  const sectionHeadingSize = prepared.header ? 'heading-4' : 'heading-3';
  const fieldRows = renderFieldRows(prepared.normalizedFields, activeSkin?.fieldBg ? 'cus-skin-field-bg' : 'grey');

  const elements = [];
  const appendSection = (items, { divider = false } = {}) => {
    if (!items.length) return;
    if (divider && elements.length > 0 && elements.at(-1).tag !== 'hr') {
      elements.push({ tag: 'hr' });
    }
    elements.push(...items);
  };

  appendSection(prepared.introElements);
  appendSection(fieldRows);
  if (prepared.sections.length > 0) {
    for (const sec of prepared.sections) {
      appendSection([
        {
          tag: 'markdown',
          content: formatColoredHeading(sec.heading, sectionHeadingColor),
          text_size: sectionHeadingSize,
        },
        ...sec.elements,
        ...sec.detailPanels,
      ], { divider: true });
    }
    if (prepared.builtTable) appendSection([prepared.builtTable.element], { divider: true });
  } else if (prepared.builtTable) {
    appendSection([prepared.builtTable.element]);
  }
  appendSection(prepared.trailingDetailPanels, { divider: true });

  if (prepared.footerMarkdown) {
    appendSection([{ tag: 'markdown', content: prepared.footerMarkdown, text_size: 'notation' }], { divider: true });
  }

  if (activeSkin) {
    const inlineHeaderItems = prepared.header ? buildInlineSkinHeader(prepared.header) : [];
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
    return assertCardByteSize({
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
    });
  }

  return assertCardByteSize({
    schema: '2.0',
    config: { update_multi: true, width_mode: layout.widthMode },
    ...(prepared.header ? { header: prepared.header } : {}),
    body: {
      padding: CARD_PADDING,
      direction: 'vertical',
      vertical_spacing: '8px',
      elements,
    },
  });
}

/** Compile declarative semantic fields into a normalized, style-consistent Feishu Card JSON 2.0. */
export function buildStructuredCard({ skin = null, ...input } = {}) {
  const activeSkin = resolveActiveSkin(skin);
  const prepared = prepareStructuredCard(input, { allowAutoWidth: Boolean(activeSkin) });
  return finalizeStructuredCard(prepared, { activeSkin });
}

