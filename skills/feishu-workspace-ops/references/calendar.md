# 日历（Calendar v4）

- 查日历列表：`GET /open-apis/calendar/v4/calendars`（`pageAll: true`）
- 查主日历 ID：`POST /open-apis/calendar/v4/calendars/primary`，使用当前用户身份，取返回日历的 `calendar_id`。
- 展开指定时段的日程实例：`GET /open-apis/calendar/v4/calendars/:calendar_id/events/instance_view`，在 `params` 传秒级 `start_time` 和 `end_time`。
- 查指定日历的日程：`GET /open-apis/calendar/v4/calendars/:calendar_id/events`
  - 常用 `params`：`start_time` / `end_time`（秒级 Unix 时间戳字符串）、`page_size`
- 创建日程：`POST /open-apis/calendar/v4/calendars/:calendar_id/events`
  - `body`：`{ summary, description, start_time: { timestamp }, end_time: { timestamp } }`
- 查忙闲：`POST /open-apis/calendar/v4/freebusy/list`
