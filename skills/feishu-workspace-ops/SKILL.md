---
name: feishu-workspace-ops
description: 用于处理飞书日程、待办、表格数据、审批、会议记录和邮件等办公事项。
---

# 飞书办公操作

按场景读基础操作引用，依次定位资源、调用接口并核对结果。

办公接口使用 `feishu_api`。通讯录、消息和云文档分别使用 `feishu_contact`、`feishu_im`、`feishu_docs`。

## 基础操作

| 场景 | 常用操作 | 读取引用 |
| --- | --- | --- |
| 日历 | 查日历和日程、查忙闲、创建日程 | [日历](references/calendar.md) |
| 待办 | 查我的任务或清单、创建和完成任务 | [待办](references/tasks.md) |
| 多维表格 | 定位数据表、查字段、筛选和更新记录 | [多维表格](references/bitable.md) |
| 电子表格 | 定位工作表、读取或写入单元格范围 | [电子表格](references/sheets.md) |
| 审批 | 查待审批事项、实例 ID 和单据详情 | [审批](references/approval.md) |
| 会议与妙记 | 按会议号查记录、获取妙记信息或逐字稿 | [会议与妙记](references/meetings.md) |
| 邮件 | 列邮件、读取邮件详情 | [邮件](references/mail.md) |

## 任务级工作流

| 用户目标 | 交付结果 | 读取引用 |
| --- | --- | --- |
| 订会议室 | 会议室、时段、日程信息和预订状态 | [订会议室](references/book-meeting-room.md) |

## 调用与核对

1. **确认身份和资源。** 个人日程、待办、邮箱和妙记优先用 `identity="user"`。先按本地引用执行。接口或参数未覆盖时，查对应引用末尾的补充参考，或从[场景索引](references/domains.md)查找官方文档。
2. **按接口传参。** URL 查询参数放 `params`，请求体放 `body`。返回 `data.items`、`has_more` 和 `page_token` 的接口可用 `pageAll: true`，其余按各自的结果字段翻页。
3. **核对结果。** 按工具返回的权限原因和补权入口处理。执行删除或不可逆变更前核对目标并取得用户确认，调用 `DELETE` 时传入 `confirm: true`。
