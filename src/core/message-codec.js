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

export function buildPostMarkdownObject(markdown, title = '') {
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

function collectCardText(node, out = []) {
  if (!node) return out;
  if (typeof node === 'string') {
    const s = node.trim();
    if (s) out.push(s);
    return out;
  }
  if (Array.isArray(node)) {
    for (const item of node) collectCardText(item, out);
    return out;
  }
  if (typeof node !== 'object') return out;

  const tag = node.tag;
  const props = node.property && typeof node.property === 'object' ? node.property : null;
  if (tag === 'button') return out;

  if (tag === 'markdown' || tag === 'plain_text' || tag === 'lark_md') {
    const content = typeof node.content === 'string'
      ? node.content
      : (typeof props?.content === 'string' ? props.content : '');
    if (content.trim()) {
      out.push(content.trim());
      return out;
    }
    if (props?.elements) collectCardText(props.elements, out);
    if (props?.markdownElements) collectCardText(props.markdownElements, out);
    if (node.elements) collectCardText(node.elements, out);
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

  if (node.title) collectCardText(node.title, out);
  if (node.header?.title) collectCardText(node.header.title, out);
  if (node.header?.property?.title) collectCardText(node.header.property.title, out);
  if (node.text) collectCardText(node.text, out);
  if (node.fields) collectCardText(node.fields, out);
  if (node.body?.elements) collectCardText(node.body.elements, out);
  if (node.body?.property?.elements) collectCardText(node.body.property.elements, out);
  if (node.elements) collectCardText(node.elements, out);
  if (node.columns) collectCardText(node.columns, out);
  if (props) {
    if (props.title) collectCardText(props.title, out);
    if (props.text) collectCardText(props.text, out);
    if (props.fields) collectCardText(props.fields, out);
    if (props.elements) collectCardText(props.elements, out);
    if (props.columns) collectCardText(props.columns, out);
  }
  return out;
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

export function extractInteractiveCardText(parsed, raw = '', maxChars = 1200) {
  if (!parsed || typeof parsed !== 'object') return String(raw).slice(0, 800);
  const card = unwrapCardPayload(parsed);
  const title = extractCardTitle(card);
  const parts = [];
  if (card.body?.elements) collectCardText(card.body.elements, parts);
  else if (card.body?.property?.elements) collectCardText(card.body.property.elements, parts);
  else if (card.elements) collectCardText(card.elements, parts);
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
 * image keys, and a streaming-card indicator.
 */
export function extractMessageContent(msg, { includeKeys = false } = {}) {
  const msgType = msg?.msg_type ?? 'unknown';
  const raw = msg?.body?.content ?? '';
  let parsed = null;
  try { parsed = raw ? JSON.parse(raw) : null; } catch {}

  const imageKeys = [];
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
          return `[图片:${node.image_key ?? ''}]`;
        }
        return '';
      }).join(''));
    }
    text = lines.join('\n').trim() || raw;
  } else if (msgType === 'image') {
    if (parsed?.image_key) imageKeys.push(parsed.image_key);
    text = includeKeys ? `[图片 image_key=${parsed?.image_key ?? ''}]` : '[图片]';
  } else if (msgType === 'file') {
    text = includeKeys
      ? `[文件 ${parsed?.file_name ?? ''} file_key=${parsed?.file_key ?? ''}]`
      : `[文件: ${parsed?.file_name ?? parsed?.file_key ?? ''}]`;
  } else if (msgType === 'audio') {
    text = includeKeys ? `[语音 file_key=${parsed?.file_key ?? ''}]` : '[语音消息]';
  } else if (msgType === 'media') {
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
    text = extractInteractiveCardText(card, raw);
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

  return { text: text.trim(), imageKeys, streamingCard };
}

/**
 * Fetch a quoted/parent Feishu message by `messageId` with `card_msg_content_type=raw_card_content`
 * so CardKit 2.0 `json_card` bodies are returned and unwrapped cleanly.
 * Returns `null` on any fetch/parse failure so callers degrade gracefully.
 */
export async function fetchQuotedMessageSummary(client, messageId, { identity = 'bot', maxChars = 1200 } = {}) {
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
    return {
      messageId: id,
      msgType: item.msg_type ?? 'unknown',
      senderId: item.sender?.id ?? '',
      senderName: item.sender?.sender_name ?? item.sender?.name ?? '',
      text: cleanText,
      imageKeys,
    };
  } catch {
    return null;
  }
}

export function formatQuotedMessage(quote) {
  if (!quote?.text) return '';
  const meta = [quote.senderName, quote.messageId].filter(Boolean).join(' · ');
  return `[引用消息${meta ? ` · ${meta}` : ''}]\n${quote.text}`;
}
