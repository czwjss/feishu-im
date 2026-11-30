# 审批

| 要做什么 | 使用的标识 |
| --- | --- |
| 看我还有哪些单据待审批 | 当前用户身份、`topic="1"` |
| 看某一单的表单和进度 | `instance_code` |
| 按审批类型和时间列历史实例 ID | `approval_code`、起止时间 |

## 查我的待审批单据

```json
{"identity":"user","method":"GET","path":"approval/v4/tasks/query","params":{"topic":"1","user_id_type":"open_id"}}
```

从 `data.tasks` 取标题、状态和 `instance_code`。若 `data.has_more=true`，将 `data.page_token` 传回 `params.page_token`。

## 查看单据详情

将上一步的 `instance_code` 或用户明确给出的实例编号放入路径。

```json
{"identity":"user","method":"GET","path":"approval/v4/instances/<instance_code>"}
```

按请求返回表单摘要、审批状态或当前节点。

## 按审批定义列实例 ID

使用 `GET approval/v4/instances`，传 `approval_code` 与毫秒级 `start_time`、`end_time`，从 `data.instance_code_list` 取实例编号。
