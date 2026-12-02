# 审批

| 要做什么 | 使用的标识 |
| --- | --- |
| 看我有哪些审批任务 | `identity="user"`、`topic`（`1` 待办、`2` 已办、`3` 已发起、`17` 未读抄送、`18` 已读抄送） |
| 看某一单的表单和进度 | `instance_code` |
| 按审批类型和时间列历史实例 ID | `approval_code`、起止时间 |

## 查我的审批任务

```json
{"identity":"user","method":"GET","path":"approval/v4/tasks","params":{"topic":"1","user_id_type":"open_id"}}
```

从 `data.tasks` 取标题、状态和 `instance_code`（该接口返回 `data.tasks` 而非 `items`，不要传 `pageAll: true`）。可按需加 `definition_code`、`start_timestamp`、`end_timestamp` 缩小范围。若 `data.has_more=true`，将 `data.page_token` 传回 `params.page_token`。若需改用 `GET approval/v4/tasks/query` 按指定用户查询，须同时传必填参数 `user_id`（可先用 `feishu_contact` 获取 `open_id`）。

## 查看单据详情

将上一步的 `instance_code` 或用户明确给出的实例编号放入路径。

```json
{"identity":"user","method":"GET","path":"approval/v4/instances/<instance_code>"}
```

响应中的 `data.form` 通常是 JSON 字符串，解析后再提取各表单字段，按请求返回表单摘要、审批状态或当前节点。

## 按审批定义列实例 ID

使用 `GET approval/v4/instances`，传 `approval_code` 与毫秒级 `start_time`、`end_time`，从 `data.instance_code_list` 取实例编号。
