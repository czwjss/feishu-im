# 待办任务

## 查我的任务或任务清单

查看我的未完成任务时，显式传 `completed: false`。

```json
{"identity":"user","method":"GET","path":"task/v2/tasks","params":{"completed":false,"user_id_type":"open_id"},"pageAll":true}
```

从 `items` 读取任务。若 `hasMore=true`，沿用查询条件，将 `nextPageToken` 填到 `params.page_token` 后续查。按截止时间筛选时以用户指定的日期范围为准，截止时间使用毫秒级时间戳。

查清单本身用 `GET task/v2/tasklists`。按名称匹配后保存清单 GUID，再用 `GET task/v2/tasklists/<tasklist_guid>/tasks`（可传 `completed: false`、`user_id_type: "open_id"` 和 `pageAll: true`）查询该清单内的任务。

## 创建任务

标题填 `summary`。有截止时间时填 `due.timestamp`，有负责人时先用 `feishu_contact` 核对其 Open ID 再填 `members`。

```json
{"identity":"user","method":"POST","path":"task/v2/tasks","params":{"user_id_type":"open_id"},"body":{"summary":"提交评审材料","due":{"timestamp":"<截止毫秒时间戳>","is_all_day":false},"members":[{"id":"<open_id>","type":"user","role":"assignee"}]}}
```

从 `data.task` 核对标题、负责人和截止时间，保存任务 `guid`。

## 完成任务

用已定位的任务 GUID 指定目标，并限定更新字段。

```json
{"identity":"user","method":"PATCH","path":"task/v2/tasks/<task_guid>","body":{"task":{"completed_at":"<完成时间的毫秒时间戳>"},"update_fields":["completed_at"]}}
```

核对返回的任务和完成时间。
