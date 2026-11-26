---
name: feishu-im
description: 飞书消息收发与检索决策：按需拉取历史上下文、自然气泡与卡片 2.0 选型、服务端搜索优先。
---

## 上下文与检索
- 群聊消息缺少前文时，先调 `feishu_im_read(action="history", chatId, limit=20)` 拉取历史。
- 跨群找消息优先用 `action="search"` 走服务端全文检索，不要逐页翻历史。

## 发送格式选型
- 日常回复与本人发消息一律用默认 `format="markdown"`（自然气泡），不要包成交互卡片。
- 仅在需要结构化排版或交互按钮时用 `format="card"`，写复杂卡片前先读 `references/card-2.0.md`。
- 除非用户明确要求，不要 `@all`。
