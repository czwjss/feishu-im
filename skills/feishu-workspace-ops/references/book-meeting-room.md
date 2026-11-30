# 订会议室

用户要给新会议订会议室，或给已有日程添加会议室时使用。用 `identity="user"` 沿用同一飞书账号。

## 1. 确定时段和会议室

已有日程时，先按标题和时间定位日程，从中取得起止时间、`calendar_id` 和 `event_id`。新会议使用用户给出的时段和时区。按用户提供的名称、地点或人数筛选会议室。

```json
{"identity":"user","method":"POST","path":"vc/v1/rooms/search","body":{"keyword":"<会议室或地点关键词>","search_level_name":true}}
```

从 `data.rooms` 取名称、容量和 `room_id`。已知 `room_id` 时直接查忙闲。搜索有下一页时，把返回的 `page_token` 放进下一次请求的 `body.page_token`。

## 2. 查目标时段的忙闲

```json
{"identity":"user","method":"POST","path":"calendar/v4/freebusy/list","body":{"room_id":"<room_id>","time_min":"<带时区的开始时间>","time_max":"<带时区的结束时间>"}}
```

查询成功后，检查忙碌区间是否与目标时段重叠。有多个符合条件的会议室时，按用户给出的偏好筛选。仍无法唯一确定时，列出候选及其差异。没有空闲会议室时，给出已查到的可用候选时段或如实反馈无可用结果。

## 3. 把会议室加入日程

已有日程使用原 `event_id`。新会议按[日历引用](calendar.md#创建日程)创建，保存返回的 `event_id`。

```json
{"identity":"user","method":"POST","path":"calendar/v4/calendars/<calendar_id>/events/<event_id>/attendees","body":{"attendees":[{"type":"resource","room_id":"<room_id>"}]}}
```

会议室要求审批时，使用已知的申请原因填 `attendees[].approval_reason`。

### 会议室要求填写预订表单

以该会议室的预订表单为准，核对必填项、字段 ID（`index_key`）和选项 ID（`option_key`）。拿到配置后，用 `attendees[].resource_customization` 提交答案，文本填 `input_content`，选项填 `options[].option_key`。当前步骤拿不到完整配置时，可引导用户在飞书日程中选中该会议室并填写表单，交付时说明仍待完成预订。

## 4. 核对结果

从添加结果的 `data.attendees` 找到对应会议室，核对 `rsvp_status`。需要续查时，用同一路径的 `GET` 列出参与方。

| 状态 | 如何交付 |
| --- | --- |
| `accept` | 报告已订，给出会议室名称、时段和日程信息 |
| `needs_action` | 报告预订处理中，有明确审批信息时说明待审批 |
| `decline` 或接口报错 | 报告预订失败及原因。日程已创建时保留原 `event_id`，后续在该日程上继续 |

## 补充参考

- [搜索会议室](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/vc-v1/room/search.md)
- [查询会议室忙闲](https://open.feishu.cn/document/quickly-build-a-feishu-calendar-schedule/step-4-view-user-or-conference-room-schedule-freebusy)
- [添加会议室资源](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/calendar-v4/calendar-event-attendee/create.md)
- [参与方查询与状态](https://open.feishu.cn/document/server-docs/calendar-v4/calendar-event-attendee/list.md)
