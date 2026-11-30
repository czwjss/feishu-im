---
name: feishu-im-reply
description: 用于回复飞书消息，按当前请求和引用理解上下文，组织手机端易读的答复并选择送达方式。
---

# 飞书消息回复

## 确认对方的来意

- 先读对方最新的请求，再结合引用原文、已附图片和前文，确认对方问的是哪件事。
- 缺少影响答复的线索时，按需查原消息、相关历史或附件。见[消息上下文](references/message-context.md)。

## 组织答复

- 首句给结论、当前状态或所需确认。复杂内容按要点分组。
- 手机上优先用短段和列表，用加粗区分小节。需要表格时控制在三列以内，多字段对比按对象分组。
- 用户明确要求 @ 某人，或群聊中需要特定成员确认、补充信息或跟进时，核对对方的 `openId`，在正文写入 `<at user_id="ou_...">姓名</at>`。
- 编写新的卡片模板或布局时，参考[自定义卡片](references/card-2.0.md)。

## 发送答复

| 场景 | 做法 |
| --- | --- |
| 当前机器人会话 | 直接输出 Markdown，由插件以 CardKit 流式卡片送达。 |
| 当前分身会话 | 参照 `feishu-avatar` 技能，决定回复、静默或转交授权本人。 |
| 用户要求另发 | 核对目标后，将 Markdown 放入 `content`，以分身身份调用 `feishu_im(action="send", identity="user")`。工具默认以 Card 2.0 发送。 |

## 回复模板

| 场景 | 回复方式 |
| --- | --- |
| 简单问答、确认或状态告知 | **默认直接回复。** 用一到三句话给出答案或状态。 |
| 汇报进度、总结会议或文档 | [进展与总结](references/template-progress-summary.md) |
| 说明故障影响、处理进度或核验结果 | [故障排查](references/template-troubleshooting.md) |
| 比较方案并给出建议或待确认项 | [方案对比](references/template-option-comparison.md) |
| 说明交付结果、产物和待办事项 | [交付清单](references/template-delivery-checklist.md) |

## 处理权限不足

| 场景 | 做法 |
| --- | --- |
| 应用缺权限（`99991672`） | 将工具返回的 `consoleUrl` 提供给管理员。 |
| 用户授权缺权限（`99991679`） | 引导授权用户在中控台增量授权。 |
