# 订会议室

用户要给新会议订会议室，或给已有日程添加会议室时使用。用 `identity="user"` 操作用户的日程。查询会议室时按下方接口选择身份。

## 1. 确定时段和会议室

沿用本次对话中已确认的城市、楼宇、楼层、时段、人数和审批要求。用户只改一项时，保留其余条件。已有日程时，先定位日程并取得起止时间、`calendar_id` 和 `event_id`。

### 按名称搜索

使用实际房名或地点作为 `body.keyword`，从 `data.rooms` 取会议室信息。搜索有下一页时，将 `data.page_token` 放入下一次请求的 `body.page_token`。

```json
{"identity":"user","method":"POST","path":"vc/v1/rooms/search","body":{"keyword":"<会议室或地点关键词>","search_level_name":true}}
```

用户授权缺少搜索权限时，按错误提示补权。若已有足够的地点条件，也可直接按层级列候选。

### 按地点列候选

优先使用上方的 `vc/v1/rooms/search`（用户身份）。若必须按层级列候选，先以 `user` 身份查询会议室层级；若接口提示仅支持应用身份且应用已手动开通 `vc:room:readonly`，再显式改用 `identity="bot"`。先查根层，从 `data.items` 取得下一级的 `room_level_id`，再将它传回同一接口，逐层定位城市、楼宇和楼层。

```json
{"identity":"user","method":"GET","path":"vc/v1/room_levels","params":{"room_level_id":"<上一级层级 ID>"}}
```

查根层时省略 `room_level_id`。确定目标层级后，用该层级列会议室。

```json
{"identity":"user","method":"GET","path":"vc/v1/rooms","params":{"room_level_id":"<目标层级 ID>"}}
```

从 `data.rooms` 读取候选。有下一页时在 `params.page_token` 续查。同名楼层按城市和楼宇的完整路径匹配。已有 `room_id` 时，沿用已核对的地点信息，直接查忙闲。

## 2. 查目标时段的忙闲

```json
{"identity":"user","method":"POST","path":"calendar/v4/freebusy/list","body":{"room_id":"<room_id>","time_min":"<带时区的开始时间>","time_max":"<带时区的结束时间>"}}
```

查会议室忙闲默认使用用户身份（`identity="user"`）。查询成功后，检查 `data.freebusy_list` 中是否有区间与目标时段重叠。有多个符合条件的会议室时，按用户给出的偏好筛选。仍无法唯一确定时，列出候选及其差异。没有空闲会议室时，给出已查到的可用候选时段或如实反馈无可用结果。

## 3. 把会议室加入日程

写入前核对所选会议室的城市、楼宇、楼层、名称和时段。用户要求「无需审批」时，先从该房间的实际预订规则确认，符合条件才提交。规则无法核实时，说明缺少这项信息，或继续查找已确认符合条件的候选。

已有日程使用原 `event_id`。新会议按[日历引用](calendar.md#创建日程)创建，保存返回的 `event_id`。

```json
{"identity":"user","method":"POST","path":"calendar/v4/calendars/<calendar_id>/events/<event_id>/attendees","body":{"attendees":[{"type":"resource","room_id":"<room_id>"}]}}
```

会议室要求审批时，使用已知的申请原因填 `attendees[].approval_reason`。

### 会议室要求填写预订表单

以该会议室的预订表单为准，核对必填项、字段 ID（`index_key`）和选项 ID（`option_key`）。拿到配置后，用 `attendees[].resource_customization` 提交答案，文本填 `input_content`，选项填 `options[].option_key`。当前步骤拿不到完整配置时，可引导用户在飞书日程中选中该会议室并填写表单，交付时说明仍待完成预订。

## 4. 核对结果

从添加结果的 `data.attendees` 按 `room_id` 核对 `rsvp_status`。收到 `needs_action` 时，用同一路径的 `GET` 列出参与方，在 `data.items` 中查同一个 `room_id`。审批要求以预订规则为准，预订结果以参与方状态为准。

| 状态 | 如何交付 |
| --- | --- |
| `accept` | 报告已订，给出会议室名称、城市、楼宇、楼层、时段和日程信息 |
| `needs_action` | 报告预订处理中，有明确审批信息时说明待审批 |
| `decline` 或接口报错 | 报告预订失败及原因。日程已创建时保留原 `event_id`，后续在该日程上继续 |

## 补充参考

- [搜索会议室](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/vc-v1/room/search.md)
- [查询会议室列表](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/vc-v1/room/list.md)
- [查询会议室忙闲](https://open.feishu.cn/document/quickly-build-a-feishu-calendar-schedule/step-4-view-user-or-conference-room-schedule-freebusy)
- [添加会议室资源](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/calendar-v4/calendar-event-attendee/create.md)
- [参与方查询与状态](https://open.feishu.cn/document/server-docs/calendar-v4/calendar-event-attendee/list.md)
