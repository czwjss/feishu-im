# 任务（Task v2）

- 列我的任务：`GET /open-apis/task/v2/tasks`（`params: { completed: false, user_id_type: "open_id" }`）
- 创建任务：`POST /open-apis/task/v2/tasks`
  - `body`：`{ summary, description, due: { timestamp, is_all_day }, members: [{ id, type: "user", role: "assignee" }] }`
- 更新/完成任务：`PATCH /open-apis/task/v2/tasks/:task_guid`（`body: { task: { completed_at }, update_fields: ["completed_at"] }`）
- 列任务清单：`GET /open-apis/task/v2/tasklists`
