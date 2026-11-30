---
name: feishu-workspace-ops
description: 用于处理飞书日程、待办、表格数据、审批、会议记录和邮件等办公事项。
---

# 飞书办公操作

## 使用规则

- **查本地引用。** 遇到未覆盖的接口或参数时，查引用末尾的补充参考或[场景索引](references/domains.md)。
- **准备调用。** 用 `feishu_api`，查询参数放 `params`，请求体放 `body`。个人日程、待办、邮箱和妙记优先用 `identity="user"`。
- **确认高风险操作。** 删除或不可逆变更前，核对目标并取得用户确认。参见[删除操作](references/domains.md#删除操作)。
- **核对结果。** 接口返回 `data.items`、`data.has_more` 和 `data.page_token` 时可用 `pageAll: true`，其余按接口字段翻页。遇到权限错误时，按工具提供的原因和补权入口处理。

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
