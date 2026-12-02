# 日历

| 要做什么 | 起点 |
| --- | --- |
| 查看某天有哪些安排 | 取得日历 ID，再查询该时段的日程实例 |
| 查看某人何时忙 | 用参与人的 Open ID 和时间范围查忙闲 |
| 创建日程 | 确定目标日历、标题和起止时间 |
| 添加参会人 | 取得日历 ID、日程 ID 和参会人 Open ID |

## 查看日程

已知日历 ID 时直接查实例。查看个人主日历且 ID 未知时，用以下调用，从 `data.calendars[].calendar.calendar_id` 取 ID。指定其他日历时可用 `GET calendar/v4/calendars` 列出可访问日历，按名称确认目标。

```json
{"identity":"user","method":"POST","path":"calendar/v4/calendars/primary"}
```

```json
{"identity":"user","method":"GET","path":"calendar/v4/calendars/<calendar_id>/events/instance_view","params":{"start_time":"<开始秒级时间戳>","end_time":"<结束秒级时间戳>"}}
```

按用户时区计算时间，从 `data.items` 读取日程实例，按开始时间排序，排除已取消实例。需要查看日程对象列表时，用同一日历下的 `GET .../events`，按该接口的时间和分页规则查询。

## 查忙闲

使用参与人的 Open ID（未知时先用 `feishu_contact(action="search" | "lookup" | "me")` 获取）。时间为带时区的 RFC 3339 字符串，结果查看 `data.freebusy_list`。

```json
{"identity":"user","method":"POST","path":"calendar/v4/freebusy/list","params":{"user_id_type":"open_id"},"body":{"user_id":"<open_id>","time_min":"2026-11-30T09:00:00+08:00","time_max":"2026-11-30T18:00:00+08:00"}}
```

## 创建日程

使用已确认的日历 ID、标题和时间。以下示例创建一个定时日程。

```json
{"identity":"user","method":"POST","path":"calendar/v4/calendars/<calendar_id>/events","body":{"summary":"产品评审","start_time":{"timestamp":"<开始秒级时间戳>"},"end_time":{"timestamp":"<结束秒级时间戳>"}}}
```

从 `data.event` 核对 `event_id`、标题和时间。用户要邀请参会人时，用返回的 `event_id` 继续[添加参会人](#添加参会人)。

## 添加参会人

已有日程时，确认其 `calendar_id` 和 `event_id`。用参会人的 Open ID 添加参与方。

```json
{"identity":"user","method":"POST","path":"calendar/v4/calendars/<calendar_id>/events/<event_id>/attendees","params":{"user_id_type":"open_id"},"body":{"attendees":[{"type":"user","user_id":"<open_id>"}]}}
```

核对 `data.attendees` 中的目标参会人。添加失败时保留日程 ID，后续在同一日程上继续。

## 补充参考

- [飞书忙闲查询](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/calendar-v4/freebusy/list.md)
