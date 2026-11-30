---
name: feishu-workspace-ops
description: 用于处理飞书日程、待办、表格数据、审批、会议记录和邮件等办公事项。
---

# 飞书办公操作

## 怎么使用

1. **选入口。** 按用户目标选基础操作或任务级工作流。办公接口用 `feishu_api`，通讯录、消息和云文档分别用 `feishu_contact`、`feishu_im`、`feishu_docs`。
2. **定位资源。** 按引用取得资源 ID。个人日程、待办、邮箱和妙记优先用 `identity="user"`。
3. **执行操作。** 先读本地引用。接口或参数未覆盖时，再查引用末尾的补充参考或[场景索引](references/domains.md)。查询参数放 `params`，请求体放 `body`。删除或不可逆变更前确认目标并取得用户确认，调用 `DELETE` 时传入 `confirm: true`。
4. **核对结果。** 返回 `data.items`、`has_more` 和 `page_token` 的接口可用 `pageAll: true`，其余按接口字段翻页。权限错误按工具给出的原因和补权入口处理。

## 基础操作

| 场景 | 常用操作 | 操作指引 |
| --- | --- | --- |
| 日历 | 查日历和日程、查忙闲、创建日程 | [日历](references/calendar.md) |
| 待办 | 查我的任务或清单、创建和完成任务 | [待办](references/tasks.md) |
| 多维表格 | 定位数据表、查字段、筛选和更新记录 | [多维表格](references/bitable.md) |
| 电子表格 | 定位工作表、读取或写入单元格范围 | [电子表格](references/sheets.md) |
| 审批 | 查待审批事项、实例 ID 和单据详情 | [审批](references/approval.md) |
| 会议与妙记 | 按会议号查记录、获取妙记信息或逐字稿 | [会议与妙记](references/meetings.md) |
| 邮件 | 列邮件、读取邮件详情 | [邮件](references/mail.md) |

## 任务级工作流

| 用户目标 | 交付结果 | 操作指引 |
| --- | --- | --- |
| 订会议室 | 会议室、时段、日程信息和预订状态 | [订会议室](references/book-meeting-room.md) |
