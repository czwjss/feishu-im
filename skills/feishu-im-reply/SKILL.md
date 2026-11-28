---
name: feishu-im-reply
description: 飞书聊天、消息检索、回复排版与卡片规范：涵盖身份选择、上下文获取、手机端高可读排版与卡片模板。
---

## 回复与身份规范
- **统一卡片送达**：在当前 Bot 会话直接输出 Markdown，插件自动以原生流式卡片呈现；向其他群或联系人发消息时调用 `feishu_im(action="send")`，直接以 Card 2.0 卡片发送（遇飞书限制时由工具自动降级）。
- **身份分工**：面向其他群/人发通知用 `identity="bot"`；模糊搜人、跨群全文检索、查本人私聊/群列表用 `identity="user"`。
- **权限与高危操作**：`99991672` 直接把 `consoleUrl` 发给管理员扫码补权；`99991679` 引导用户在中控台补签缺失 scope；撤回历史消息或 `@all` 前先征得用户确认。

## 找目标与补上下文
- 私聊或 `@` 某人前，先用 `feishu_contact(action="search")` 查 `open_id`（姓名模糊搜用 `user`；邮箱/手机号反查均可）。
- 找群用 `feishu_im(action="chats", query)`；补群聊上下文用 `feishu_im(action="history", chatId, limit=20)`；跨群找线索优先 `action="search"`。
- 看历史图片用 `action="read_image"`，下载附件用 `action="download_file"`。

## 排版与模板（适配手机端）
- **结论先行**：第一行给结论或状态，单段控制在 3 行以内；简单问答 1–3 句直接回答，复杂任务只写结果与关键依据。
- **忌宽表格**：手机端避免超过 3 列的宽表格，多字段对比改用加粗分组列表。
- **按需用模板与自定义卡片**：汇报总结、问题排查、方案对比或任务清单参考 `references/templates.md`；需要顶栏配色、分栏或交互组件时参考 `references/card-2.0.md` 传入 `card`。
