---
name: feishu-im
description: 飞书消息收发与检索决策：找人找群、按需拉取历史、服务端搜索与气泡/卡片选型。
---

## 找目标与查上下文
- 给某人发私聊或 @ 某人前，先用 `feishu_contact(action="search")` 查 `open_id`；查群用 `feishu_im(action="chats", query)`。
- 群聊缺少前文时，按需调 `feishu_im(action="history", chatId, limit=20)` 拉取历史；跨群找消息优先用 `action="search"` 服务端全文检索。
- 看历史图片用 `feishu_im(action="read_image")`，下载文件附件用 `action="download_file"`。

## 发送格式选型
- 日常回复与本人发消息一律用默认 `format="markdown"`（自然气泡），不要包成交互卡片。
- 仅在需要结构化排版或交互按钮时用 `format="card"`，写复杂卡片前先读 `references/card-2.0.md`。
- 除非用户明确要求，不要 `@all`。
