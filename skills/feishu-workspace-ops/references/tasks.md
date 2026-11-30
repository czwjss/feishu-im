# 任务（Task v2）

- 列我的任务：`GET /open-apis/task/v2/tasks`（`params: { completed: false, user_id_type: "open_id" }`）
- 创建任务：`POST /open-apis/task/v2/tasks`
  - `body`：`{ summary, description, due: { timestamp, is_all_day }, members: [{ id, type: "user", role: "assignee" }] }`
- 更新/完成任务：`PATCH /open-apis/task/v2/tasks/:task_guid`（`body: { task: { completed_at }, update_fields: ["completed_at"] }`）
- 列任务清单：`GET /open-apis/task/v2/tasklists`

## 查我的未完成待办

```json
{"identity":"user","method":"GET","path":"task/v2/tasks","params":{"completed":false,"user_id_type":"open_id"},"pageAll":true}
```

从返回的 `items` 读取任务。若 `hasMore=true`，沿用查询条件，把 `nextPageToken` 填到 `params.page_token` 继续。按截止时间汇总时，保留用户指定的范围，并把未设截止时间的任务单列（如果用户也要看这些任务）。任务截止时间的时间戳单位是毫秒。
