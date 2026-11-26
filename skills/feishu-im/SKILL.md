---
name: feishu-im
description: 飞书消息与会话工作流：按需拉取群聊历史替代旁听、选择自然气泡（post md）或卡片 2.0 发消息、跨群服务端搜索消息、查人查群及读取历史图片/文件附件。
---

# 飞书 IM 消息工作流

## 1. 按需获取上下文（替代旧版“群聊旁听”）
- 本插件不再在后台默默缓存群聊旁听记录。当群里有人 `@` 机器人并引用前文讨论时，直接按需调用 `feishu_im_read({ action: "history", chatId, limit: 20 })` 获取最新权威历史（自带发送者姓名）。
- 跨群找历史讨论时，优先调用 `feishu_im_read({ action: "search", query })` 走飞书服务端全文搜索，不要手动翻几十页历史。
- 需要按用户 `open_id` 查与某人的单聊记录时，直接把 `userId` 传给 `feishu_im_read({ action: "history", identity: "user" })`，工具会自动反查单聊 `chatId`。

## 2. 选择最合适的发送格式（`feishu_im_send`）
- **默认 `format: "markdown"`（推荐）**：发送飞书原生 `post` 的 `md` 富文本，呈现为自然聊天气泡、支持加粗/列表/代码块且无 30 KB 卡片限制。**日常回复和 `identity: "user"` 本人发消息一律优先用这个，不要包成灰框卡片。**
- **`format: "text"`**：极简纯文本。
- **`format: "card"`**：仅在确实需要多栏布局、标题头、状态标签或交互按钮时使用；写复杂 Card 2.0 JSON 前先按需阅读 `references/card-2.0.md`。
- **`@` 提及规范**：使用 `<at user_id="ou_xxx">姓名</at>`（工具也会自动把误写的 `<at id=...>` 纠偏）。除非用户明确要求，不要 `@all`。

## 3. 附件与幂等
- 读取历史消息原图或下载历史文件附件到工作区，统一使用 `feishu_im_media`。
- 重要消息重试发送时传 `idempotencyKey`，避免重复送达。
