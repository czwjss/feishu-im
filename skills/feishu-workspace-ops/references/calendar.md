# 日历（Calendar v4）

- 查日历列表：`GET /open-apis/calendar/v4/calendars`（`pageAll: true`）
- 查主日历 ID：`POST /open-apis/calendar/v4/calendars/primary`，使用当前用户身份，取返回日历的 `calendar_id`。
- 展开指定时段的日程实例：`GET /open-apis/calendar/v4/calendars/:calendar_id/events/instance_view`，在 `params` 传秒级 `start_time` 和 `end_time`。
- 查指定日历的日程：`GET /open-apis/calendar/v4/calendars/:calendar_id/events`
  - 常用 `params`：`start_time` / `end_time`（秒级 Unix 时间戳字符串）、`page_size`
- 创建日程：`POST /open-apis/calendar/v4/calendars/:calendar_id/events`
  - `body`：`{ summary, description, start_time: { timestamp }, end_time: { timestamp } }`
- 查忙闲：`POST /open-apis/calendar/v4/freebusy/list`

## 查某天的日程

用用户身份查个人日历。已知日历 ID 时直接查询日程实例。查看主日历且 ID 未知时，先调用下列接口，从 `data.calendars[].calendar.calendar_id` 取主日历 ID。

```json
{"identity":"user","method":"POST","path":"calendar/v4/calendars/primary"}
```

将日历 ID 填入路径，起止时间使用用户时区换算的 Unix 秒级时间戳。

```json
{"identity":"user","method":"GET","path":"calendar/v4/calendars/<calendar_id>/events/instance_view","params":{"start_time":"<开始时间戳>","end_time":"<结束时间戳>"}}
```

从 `data.items` 读取日程实例，按开始时间排序，排除已取消的实例。查询成功且列表为空时，报告该时段没有日程。
