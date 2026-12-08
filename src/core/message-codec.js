/**
 * Shared Feishu message, rich-text, interactive Card 2.0, and media codecs.
 *
 * Used across Layer 2 (`feishu_im`) and Layer 3 (`bot-channel`, `avatar-poller`,
 * `avatar-dispatcher`) so message parsing, card rendering, mention normalization,
 * and image validation stay consistent in one place.
 */

export function normalizeMentions(text) {
  if (typeof text !== 'string') return '';
  return text.replace(
    /<at\s+(?:id|open_id|user_id)=["']?([^"'\s/>]+)["']?\s*>/gi,
    '<at user_id="$1">',
  );
}

export function sanitizeCardMarkdown(md) {
  if (typeof md !== 'string') return '';
  return md.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (full, alt, target) => {
    const cleanTarget = String(target).trim();
    if (/^img_[A-Za-z0-9_-]+$/.test(cleanTarget)) return full;
    return alt ? `[图片: ${alt}]` : '[图片]';
  });
}

export function sniffImageMediaType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 6).toString('ascii') === 'GIF87a' || buf.subarray(0, 6).toString('ascii') === 'GIF89a') return 'image/gif';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

export async function readStreamToBuffer(streamOrBuf, maxBytes = 10 * 1024 * 1024) {
  if (Buffer.isBuffer(streamOrBuf)) {
    if (streamOrBuf.length > maxBytes) throw new Error(`媒体大小超过 ${maxBytes} 字节上限`);
    return streamOrBuf;
  }
  if (!streamOrBuf || typeof streamOrBuf[Symbol.asyncIterator] !== 'function') return null;
  const chunks = [];
  let total = 0;
  for await (const chunk of streamOrBuf) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) throw new Error(`媒体大小超过 ${maxBytes} 字节上限`);
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

function buildPostMarkdownObject(markdown, title = '') {
  const normalized = normalizeMentions(String(markdown ?? ''));
  return {
    zh_cn: {
      ...(title ? { title } : {}),
      content: [[{ tag: 'md', text: normalized }]],
    },
  };
}

export function buildPostMarkdownContent(markdown, title = '') {
  return JSON.stringify(buildPostMarkdownObject(markdown, title));
}

export function buildMarkdownCard(markdown, {
  title = '',
  color = 'blue',
  streaming = false,
  footer = '',
} = {}) {
  const safe = sanitizeCardMarkdown(String(markdown || '…'));
  const elements = [
    { tag: 'markdown', content: streaming ? `${safe} ▍` : safe },
  ];
  if (footer) {
    elements.push({
      tag: 'markdown',
      content: `<font color='grey'>${footer}</font>`,
    });
  }
  return {
    schema: '2.0',
    config: { update_multi: true, wide_screen_mode: true },
    ...(title ? { header: { template: color, title: { tag: 'plain_text', content: title } } } : {}),
    body: { elements },
  };
}

export function extractAssistantMessageText(message) {
  if (!message || typeof message !== 'object') return '';
  if (typeof message.content === 'string') return message.content;
  if (Array.isArray(message.content)) {
    return message.content
      .filter((p) => p && (p.type === 'text' || p.type === 'output_text') && typeof p.text === 'string')
      .map((p) => p.text)
      .join('');
  }
  return '';
}

function unwrapCardPayload(parsed) {
  if (!parsed || typeof parsed !== 'object') return parsed;
  if (typeof parsed.json_card === 'string' && parsed.json_card.trim()) {
    try {
      const inner = JSON.parse(parsed.json_card);
      if (inner && typeof inner === 'object') return inner;
    } catch {}
  } else if (parsed.json_card && typeof parsed.json_card === 'object') {
    return parsed.json_card;
  }
  return parsed;
}

const MAX_CARD_DEPTH = 32;
const MAX_CARD_TEXT_PARTS = 512;

/**
 * Strip generic `[图片]` / `[图片 image_key=...]` placeholders emitted by `collectCardText`
 * so image-only cards yield `''` instead of colliding with unrelated plain image messages.
 */
export function stripCardImagePlaceholders(text) {
  return String(text ?? '')
    .replace(/\[图片(?:\s+image_key=[^\]]+)?\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function collectTableCell(cell, out, imageKeys, includeKeys, seen, depth) {
  if (cell == null || out.length >= MAX_CARD_TEXT_PARTS) return;
  if (typeof cell === 'string') {
    const s = cell.trim();
    if (s) out.push(s);
    return;
  }
  if (typeof cell === 'number' && Number.isFinite(cell)) {
    out.push(String(cell));
    return;
  }
  if (typeof cell === 'object') {
    collectCardText(cell, out, imageKeys, includeKeys, seen, depth + 1);
  }
}

function collectCardText(node, out = [], imageKeys = null, includeKeys = false, seen = new WeakSet(), depth = 0) {
  if (!node || depth > MAX_CARD_DEPTH || out.length >= MAX_CARD_TEXT_PARTS) return out;
  if (typeof node === 'string') {
    const s = node.trim();
    if (s) out.push(s);
    return out;
  }
  if (typeof node !== 'object') return out;
  if (seen.has(node)) return out;
  seen.add(node);

  try {
    if (Array.isArray(node)) {
      for (const item of node) {
        if (out.length >= MAX_CARD_TEXT_PARTS) break;
        collectCardText(item, out, imageKeys, includeKeys, seen, depth + 1);
      }
      return out;
    }

    const tag = node.tag;
    const props = node.property && typeof node.property === 'object' ? node.property : null;
    if (tag === 'button') return out;

    if (tag === 'img') {
      const key = node.img_key ?? props?.img_key ?? node.image_key ?? props?.image_key ?? '';
      if (key) {
        if (imageKeys) imageKeys.push(key);
        out.push(includeKeys ? `[图片 image_key=${key}]` : '[图片]');
      }
      return out;
    }

    if (tag === 'table') {
      const cols = Array.isArray(node.columns) ? node.columns : (Array.isArray(props?.columns) ? props.columns : []);
      const colNames = [];
      for (const col of cols) {
        if (out.length >= MAX_CARD_TEXT_PARTS) break;
        if (col && typeof col === 'object') {
          if (typeof col.name === 'string' && col.name) colNames.push(col.name);
          if (typeof col.display_name === 'string' && col.display_name.trim()) {
            out.push(col.display_name.trim());
          }
        }
      }
      const rows = Array.isArray(node.rows) ? node.rows : (Array.isArray(props?.rows) ? props.rows : []);
      for (const row of rows) {
        if (out.length >= MAX_CARD_TEXT_PARTS) break;
        if (!row || typeof row !== 'object') continue;
        const visitedKeys = new Set();
        for (const name of colNames) {
          if (Object.hasOwn(row, name)) {
            visitedKeys.add(name);
            collectTableCell(row[name], out, imageKeys, includeKeys, seen, depth);
          }
        }
        for (const [k, v] of Object.entries(row)) {
          if (!visitedKeys.has(k)) {
            collectTableCell(v, out, imageKeys, includeKeys, seen, depth);
          }
        }
      }
      return out;
    }

    if (tag === 'markdown' || tag === 'plain_text' || tag === 'lark_md') {
      const content = typeof node.content === 'string'
        ? node.content
        : (typeof props?.content === 'string' ? props.content : '');
      if (content.trim()) {
        out.push(content.trim());
        return out;
      }
      if (props?.elements) collectCardText(props.elements, out, imageKeys, includeKeys, seen, depth + 1);
      if (props?.markdownElements) collectCardText(props.markdownElements, out, imageKeys, includeKeys, seen, depth + 1);
      if (node.elements) collectCardText(node.elements, out, imageKeys, includeKeys, seen, depth + 1);
      return out;
    }
    if (tag === 'text') {
      const text = typeof node.text === 'string'
        ? node.text
        : (typeof props?.text === 'string' ? props.text : '');
      if (text.trim()) out.push(text.trim());
      return out;
    }
    if (tag === 'a') {
      const text = typeof node.text === 'string' ? node.text : (typeof props?.text === 'string' ? props.text : '');
      const href = typeof node.href === 'string' ? node.href : (typeof props?.href === 'string' ? props.href : '');
      const label = text || href;
      if (label) out.push(href ? `[${label}](${href})` : label);
      return out;
    }
    if (tag === 'at') {
      const who = node.user_name ?? props?.user_name ?? node.user_id ?? props?.user_id ?? '';
      out.push(`@${who}`);
      return out;
    }

    if (node.title) collectCardText(node.title, out, imageKeys, includeKeys, seen, depth + 1);
    if (node.header?.title) collectCardText(node.header.title, out, imageKeys, includeKeys, seen, depth + 1);
    if (node.header?.property?.title) collectCardText(node.header.property.title, out, imageKeys, includeKeys, seen, depth + 1);
    if (node.header?.subtitle) collectCardText(node.header.subtitle, out, imageKeys, includeKeys, seen, depth + 1);
    if (node.header?.property?.subtitle) collectCardText(node.header.property.subtitle, out, imageKeys, includeKeys, seen, depth + 1);
    if (node.text) collectCardText(node.text, out, imageKeys, includeKeys, seen, depth + 1);
    if (node.extra) collectCardText(node.extra, out, imageKeys, includeKeys, seen, depth + 1);
    if (node.fields) collectCardText(node.fields, out, imageKeys, includeKeys, seen, depth + 1);
    if (node.body?.elements) collectCardText(node.body.elements, out, imageKeys, includeKeys, seen, depth + 1);
    if (node.body?.property?.elements) collectCardText(node.body.property.elements, out, imageKeys, includeKeys, seen, depth + 1);
    if (node.elements) collectCardText(node.elements, out, imageKeys, includeKeys, seen, depth + 1);
    if (node.columns) collectCardText(node.columns, out, imageKeys, includeKeys, seen, depth + 1);
    if (props) {
      if (props.title) collectCardText(props.title, out, imageKeys, includeKeys, seen, depth + 1);
      if (props.text) collectCardText(props.text, out, imageKeys, includeKeys, seen, depth + 1);
      if (props.extra) collectCardText(props.extra, out, imageKeys, includeKeys, seen, depth + 1);
      if (props.fields) collectCardText(props.fields, out, imageKeys, includeKeys, seen, depth + 1);
      if (props.elements) collectCardText(props.elements, out, imageKeys, includeKeys, seen, depth + 1);
      if (props.columns) collectCardText(props.columns, out, imageKeys, includeKeys, seen, depth + 1);
    }
    return out;
  } finally {
    seen.delete(node);
  }
}

function extractCardTitle(card) {
  const candidates = [
    card?.title,
    card?.header?.title?.content,
    card?.header?.property?.title?.property?.content,
    card?.header?.property?.title?.content,
    typeof card?.header?.title === 'string' ? card.header.title : null,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim();
  }
  return '';
}

export function extractInteractiveCardText(parsed, raw = '', maxChars = 1200, { imageKeys = null, includeKeys = false } = {}) {
  if (!parsed || typeof parsed !== 'object') return String(raw).slice(0, 800);
  const card = unwrapCardPayload(parsed);
  if (!card || typeof card !== 'object') return String(raw).slice(0, 800);
  const title = extractCardTitle(card);
  const parts = [];
  if (card.header?.subtitle) collectCardText(card.header.subtitle, parts, imageKeys, includeKeys);
  else if (card.header?.property?.subtitle) collectCardText(card.header.property.subtitle, parts, imageKeys, includeKeys);
  if (card.body?.elements) collectCardText(card.body.elements, parts, imageKeys, includeKeys);
  else if (card.body?.property?.elements) collectCardText(card.body.property.elements, parts, imageKeys, includeKeys);
  else if (card.elements) collectCardText(card.elements, parts, imageKeys, includeKeys);
  else if (card.i18n_elements && typeof card.i18n_elements === 'object') {
    const locEls = card.i18n_elements.zh_cn ?? card.i18n_elements.en_us ?? Object.values(card.i18n_elements)[0];
    if (locEls) collectCardText(locEls, parts, imageKeys, includeKeys);
  }
  const bodyText = [...new Set(parts)].join('\n').trim();
  if (title && bodyText) return `[卡片: ${title}]\n${bodyText}`.slice(0, maxChars);
  if (bodyText) return bodyText.slice(0, maxChars);
  if (title) return `[卡片: ${title}]`;
  const summary = typeof card?.config?.summary?.content === 'string' ? card.config.summary.content.trim() : '';
  if (summary) return summary.slice(0, maxChars);
  return String(raw).slice(0, 800);
}

/**
 * Parse any Feishu OpenAPI message item into normalized plain text, embedded
 * image keys, file key, and a streaming-card indicator.
 */
export function extractMessageContent(msg, { includeKeys = false } = {}) {
  const msgType = msg?.msg_type ?? 'unknown';
  const raw = msg?.body?.content ?? '';
  let parsed = null;
  try { parsed = raw ? JSON.parse(raw) : null; } catch {}

  const imageKeys = [];
  let fileKey = '';
  let text = '';
  let streamingCard = false;

  if (msgType === 'text') {
    text = parsed?.text ?? raw;
  } else if (msgType === 'post') {
    const loc = parsed?.zh_cn ?? parsed?.en_us ?? parsed;
    const lines = [];
    if (loc?.title) lines.push(includeKeys ? `# ${loc.title}` : loc.title);
    for (const para of loc?.content ?? []) {
      if (!Array.isArray(para)) continue;
      lines.push(para.map((node) => {
        if (node.tag === 'text' || node.tag === 'md') return node.text ?? '';
        if (node.tag === 'a') return `[${node.text ?? node.href}](${node.href})`;
        if (node.tag === 'at') return `@${node.user_name ?? node.user_id ?? ''}`;
        if (node.tag === 'img') {
          if (node.image_key) imageKeys.push(node.image_key);
          return includeKeys ? `[图片 image_key=${node.image_key ?? ''}]` : '[图片]';
        }
        return '';
      }).join(''));
    }
    text = lines.join('\n').trim() || raw;
  } else if (msgType === 'image') {
    if (parsed?.image_key) imageKeys.push(parsed.image_key);
    text = includeKeys ? `[图片 image_key=${parsed?.image_key ?? ''}]` : '[图片]';
  } else if (msgType === 'file') {
    if (typeof parsed?.file_key === 'string' && parsed.file_key) fileKey = parsed.file_key;
    text = includeKeys
      ? `[文件 ${parsed?.file_name ?? ''} file_key=${parsed?.file_key ?? ''}]`
      : `[文件: ${parsed?.file_name ?? parsed?.file_key ?? ''}]`;
  } else if (msgType === 'audio') {
    if (typeof parsed?.file_key === 'string' && parsed.file_key) fileKey = parsed.file_key;
    text = includeKeys ? `[语音 file_key=${parsed?.file_key ?? ''}]` : '[语音消息]';
  } else if (msgType === 'media') {
    if (typeof parsed?.file_key === 'string' && parsed.file_key) fileKey = parsed.file_key;
    text = includeKeys
      ? `[视频 ${parsed?.file_name ?? ''} file_key=${parsed?.file_key ?? ''}]`
      : `[视频: ${parsed?.file_name ?? ''}]`;
  } else if (msgType === 'merge_forward') {
    text = '[合并转发消息]';
  } else if (msgType === 'interactive') {
    const card = unwrapCardPayload(parsed);
    streamingCard = card?.config?.streaming_mode === true
      || card?.config?.streamingMode === true
      || /"streaming_?[Mm]ode"\s*:\s*true/.test(raw);
    text = extractInteractiveCardText(card, raw, 1200, { imageKeys, includeKeys });
  } else {
    text = raw || `[${msgType}]`;
  }

  // Resolve @_user_N placeholders using message.mentions if present
  if (Array.isArray(msg?.mentions)) {
    for (const m of msg.mentions) {
      if (m?.key && m?.name) {
        text = text.replaceAll(m.key, `@${m.name}`);
      }
    }
  }

  return { text: text.trim(), imageKeys: [...new Set(imageKeys)], fileKey, streamingCard };
}

/**
 * Fetch a quoted/parent Feishu message by `messageId` with `card_msg_content_type=raw_card_content`
 * so CardKit 2.0 `json_card` bodies are returned and unwrapped cleanly.
 * Returns `null` on any fetch/parse failure so callers degrade gracefully.
 */
export async function fetchQuotedMessageSummary(client, messageId, {
  identity = 'bot',
  maxChars = 1200,
  resolveSenderName = null,
} = {}) {
  const id = typeof messageId === 'string' ? messageId.trim() : '';
  if (!id || typeof client?.request !== 'function') return null;
  try {
    const res = await client.request({
      method: 'GET',
      path: `/open-apis/im/v1/messages/${encodeURIComponent(id)}`,
      params: { card_msg_content_type: 'raw_card_content' },
      identity,
    });
    const item = res?.data?.items?.[0] ?? res?.data?.message ?? null;
    if (!item || item.deleted) return null;
    const { text, imageKeys } = extractMessageContent(item, { includeKeys: true });
    const cleanText = text ? text.slice(0, maxChars) : '';
    if (!cleanText) return null;
    const senderId = item.sender?.id ?? '';
    const senderType = item.sender?.sender_type ?? '';
    let senderName = item.sender?.sender_name ?? item.sender?.name ?? '';
    if (!senderName && senderId && typeof resolveSenderName === 'function') {
      try {
        senderName = String(await resolveSenderName(senderId, senderType) ?? '').trim();
      } catch {}
    }
    return {
      messageId: id,
      msgType: item.msg_type ?? 'unknown',
      senderId,
      senderName,
      text: cleanText,
      imageKeys,
    };
  } catch {
    return null;
  }
}

/**
 * Download and validate one Feishu message image as a DSH multimodal image part.
 * Returns `null` on any error or unsupported format so callers can degrade gracefully.
 */
export async function fetchMessageImagePart(client, {
  messageId,
  imageKey,
  identity = 'bot',
  harness = null,
  maxBytes = 10 * 1024 * 1024,
  namePrefix = 'feishu-img',
} = {}) {
  if (!messageId || !imageKey || typeof client?.call !== 'function') return null;
  try {
    const resp = await client.call(
      (sdk, opt) => sdk.im.v1.messageResource.get(
        { path: { message_id: messageId, file_key: imageKey }, params: { type: 'image' } },
        opt,
      ),
      { identity },
    );
    const streamOrBuf = typeof resp?.getReadableStream === 'function'
      ? resp.getReadableStream()
      : (Buffer.isBuffer(resp) ? resp : resp?.data);
    const buf = await readStreamToBuffer(streamOrBuf, maxBytes);
    const mediaType = sniffImageMediaType(buf);
    if (!buf || !mediaType) return null;
    const name = `${namePrefix}-${messageId}-${imageKey}`;
    await harness?.validateImage?.({ data: buf, mediaType, name });
    return { type: 'image', mediaType, data: buf.toString('base64'), name };
  } catch {
    return null;
  }
}

const CONTEXT_TAG_RE = /<\/?(?:feishu_context|session|quoted_message|delivery|priority_skills)\b[^>]*>/gi;

function escapeContextTags(text) {
  return String(text ?? '').replace(CONTEXT_TAG_RE, (tag) => tag.replace(/</g, '&lt;').replace(/>/g, '&gt;'));
}

function cleanInlineField(value) {
  return escapeContextTags(String(value ?? '').replace(/[\r\n]+/g, ' ').trim());
}

function escapeXmlAttr(value) {
  return cleanInlineField(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Render structured, boundary-isolated Feishu system-prompt context shared by
 * Bot (`mode="bot"`) and Personal Avatar (`mode="avatar"`) sessions.
 */
export function renderFeishuSystemContext({
  mode = 'bot',
  session = [],
  quoted = null,
  delivery = '',
  prioritySkills = [],
} = {}) {
  const blocks = [];

  const sessionLines = session
    .filter((entry) => entry && entry[0] && entry[1])
    .map(([key, val]) => `${key}: ${cleanInlineField(val)}`);
  if (sessionLines.length > 0) {
    blocks.push(`<session>\n${sessionLines.join('\n')}\n</session>`);
  }

  if (quoted?.text) {
    const attrs = [
      ...(quoted.senderName ? [`from="${escapeXmlAttr(quoted.senderName)}"`] : []),
      ...(quoted.messageId ? [`message_id="${escapeXmlAttr(quoted.messageId)}"`] : []),
    ];
    const open = attrs.length ? `<quoted_message ${attrs.join(' ')}>` : '<quoted_message>';
    blocks.push(`${open}\n${escapeContextTags(quoted.text.trim())}\n</quoted_message>`);
  }

  const cleanDelivery = String(delivery ?? '').trim();
  if (cleanDelivery) {
    blocks.push(`<delivery>\n${cleanDelivery}\n</delivery>`);
  }

  const cleanSkills = (prioritySkills ?? []).map((s) => cleanInlineField(s)).filter(Boolean);
  if (cleanSkills.length > 0) {
    blocks.push(`<priority_skills>\nBefore handling this request, use the skill tool to read the full instructions of each skill listed below.\n${cleanSkills.join(', ')}\n</priority_skills>`);
  }

  if (blocks.length === 0) return '';
  return `<feishu_context mode="${mode}">\n${blocks.join('\n\n')}\n</feishu_context>`;
}

export function formatQuotedMessage(quote) {
  if (!quote?.text) return '';
  const hasMedia = Boolean(quote.imageKeys?.length)
    || quote.msgType === 'file' || quote.msgType === 'audio' || quote.msgType === 'media';
  const who = quote.senderName ? ` ${quote.senderName}` : '';
  const idTag = hasMedia && quote.messageId ? ` (${quote.messageId})` : '';
  const lines = quote.text.split(/\r?\n/);
  if (lines.length === 1) return `> 引用${who}${idTag}：${lines[0]}`;
  return [`> 引用${who}${idTag}：`, ...lines.map((line) => `> ${line}`)].join('\n');
}
