# 飞书高频办公域 OpenAPI 速查

配合 `feishu_api({ method, path, params, body, identity, pageAll })` 使用。多数个人办公数据优先 `identity: "user"`。

## 1. 日历（Calendar v4）
- 查日历列表：`GET /open-apis/calendar/v4/calendars`（`pageAll: true`）
- 查主日历日程：`GET /open-apis/calendar/v4/calendars/primary/events`
  - 常用 `params`：`start_time` / `end_time`（秒级 Unix 时间戳字符串）、`page_size`
- 创建日程：`POST /open-apis/calendar/v4/calendars/primary/events`
  - `body`：`{ summary, description, start_time: { timestamp }, end_time: { timestamp } }`
- 查忙闲：`POST /open-apis/calendar/v4/freebusy/list`

## 2. 任务（Task v2）
- 列我的任务：`GET /open-apis/task/v2/tasks`（`params: { completed: false, user_id_type: "open_id" }`）
- 创建任务：`POST /open-apis/task/v2/tasks`
  - `body`：`{ summary, description, due: { timestamp, is_all_day }, members: [{ id, type: "user", role: "assignee" }] }`
- 更新/完成任务：`PATCH /open-apis/task/v2/tasks/:task_guid`（`body: { task: { completed_at }, update_fields: ["completed_at"] }`）
- 列任务清单：`GET /open-apis/task/v2/tasklists`

## 3. 多维表格（Bitable v1）
- 查数据表列表：`GET /open-apis/bitable/v1/apps/:app_token/tables`
- 查字段定义：`GET /open-apis/bitable/v1/apps/:app_token/tables/:table_id/fields`
- 条件检索记录（推荐）：`POST /open-apis/bitable/v1/apps/:app_token/tables/:table_id/records/search`
  - `body`：`{ filter, sort, field_names, page_size }`
- 新增记录：`POST /open-apis/bitable/v1/apps/:app_token/tables/:table_id/records`
- 更新记录：`PUT /open-apis/bitable/v1/apps/:app_token/tables/:table_id/records/:record_id`

## 4. 电子表格（Sheets v3 / v2）
- 查工作表列表：`GET /open-apis/sheets/v3/spreadsheets/:spreadsheet_token/sheets/query`
- 读单元格范围：`GET /open-apis/sheets/v2/spreadsheets/:spreadsheet_token/values/:range`（`range` 如 `sheetId!A1:F30`）
- 写单元格范围：`PUT /open-apis/sheets/v2/spreadsheets/:spreadsheet_token/values`

## 5. 审批（Approval v4）
- 查审批实例列表：`GET /open-apis/approval/v4/instances`（需 `approval_code`、`start_time`、`end_time` 毫秒级）
- 查单条实例详情：`GET /open-apis/approval/v4/instances/:instance_id`
- 查待我审批任务：`GET /open-apis/approval/v4/tasks/query`（`params: { user_id, topic: "1", user_id_type: "open_id" }`）

## 6. 妙记 & 会议（Minutes / VC v1）
- 查妙记元信息：`GET /open-apis/minutes/v1/minutes/:minute_token`
- 导出妙记逐字稿：`GET /open-apis/minutes/v1/minutes/:minute_token/transcript`
- 查会议列表：`GET /open-apis/vc/v1/meetings/list_by_no` 或按时间段查会议记录

## 7. 邮箱（Mail v1）
- 查邮件列表：`GET /open-apis/mail/v1/user_mailboxes/me/messages`
- 读邮件详情：`GET /open-apis/mail/v1/user_mailboxes/me/messages/:message_id`
