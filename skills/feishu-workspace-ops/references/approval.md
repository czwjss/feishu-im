# 审批（Approval v4）

- 按审批定义列实例 ID：`GET /open-apis/approval/v4/instances`（需 `approval_code`、`start_time`、`end_time` 毫秒级）
- 查单条实例详情：`GET /open-apis/approval/v4/instances/:instance_id`
- 查待我审批任务：`GET /open-apis/approval/v4/tasks/query`（`params: { user_id, topic: "1", user_id_type: "open_id" }`）
