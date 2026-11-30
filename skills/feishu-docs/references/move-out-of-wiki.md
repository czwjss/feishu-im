# 将 Wiki 节点移出到云盘

用户要将已有 Wiki 节点移到云盘时，`target` 传完整 Wiki 链接或 `wiki:<节点 token>`。目标传云盘文件夹链接或 `folder:<token>`，云盘根目录传 `drive_root`。

```json
{"action":"move","target":"wiki:<源节点 token>","destination":"folder:<云盘文件夹 token>"}
```

返回 `ready=true` 时报告已移出。任务仍在处理时，沿用提交时的身份查询。

```json
{"action":"task","taskKind":"wiki","taskType":"move_wiki_to_docs","taskId":"<taskId>","identity":"user"}
```

将查询示例的 `user` 换成移出操作返回的 `identity`。根据 `task.move_wiki_to_docs_result` 判断结果。状态为 `0` 时，按返回的资源 token 或目标文件夹核对新位置。
