---
name: feishu-im
description: Send Feishu messages (natural markdown bubbles or Card 2.0), fetch chat history on demand instead of passive eavesdropping, search messages across chats, resolve people/chats, and inspect message attachments.
---

# Feishu IM Workflow

## 1. Fetch Context On Demand
- There is no passive eavesdrop buffer. When an inbound group `@` message refers to earlier discussion, call `feishu_im_read({ action: "history", chatId, limit: 20 })` first to get authoritative history with sender names.
- For finding specific past discussions across chats, prefer `feishu_im_read({ action: "search", query })` (real server-side search) over scanning pages manually.
- To inspect a P2P chat by `userId` (`ou_...`), pass `userId` to `feishu_im_read({ action: "history" })` — it resolves the P2P `chatId` automatically when using `identity: "user"`.

## 2. Choose the Right Message Format
- **Default (`format: "markdown"`)**: Sends Feishu native `post` with `tag: "md"`. Looks like a clean, natural chat bubble with rich formatting and no 30 KB card limit. **Always use this for daily replies and `identity: "user"` messages.**
- **`format: "text"`**: Plain short text.
- **`format: "card"`**: Only when you genuinely need structured columns, headers, status badges, or interactive buttons. Before authoring a complex Card 2.0 JSON, read `references/card-2.0.md`.
- **Mentions**: Use `<at user_id="ou_xxx">Name</at>` (the tool also normalizes `<at id="ou_xxx">` automatically). Never emit `@all` unless explicitly requested.

## 3. Attachments & Idempotency
- Use `feishu_im_media` to view original images from history (`action: "read_image"`) or download file attachments safely into the workspace (`action: "download_file"`).
- Pass `idempotencyKey` when retrying important sends to prevent duplicate delivery.
