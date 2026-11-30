# 创建在线文档

已有可写入的正文时用 `feishu_docs(action="create")`。从本地文件转换时走[导入在线文档](import-doc.md)。

```json
{"action":"create","title":"项目周报","content":"本周完成事项","parentToken":"<父文件夹或 Wiki 节点 token>"}
```

指定父级时传实际 token。Markdown 内容由工具处理标题，正文已有一级标题时，以正文中的标题为准。

拿到 `document.document_id` 后报告已创建，优先使用返回的文档链接。若返回的是异步创建任务，取 `task.task_id` 或返回的 `task_id`，用创建时相同的身份调用 `feishu_api` 查询原任务。

```json
{"method":"GET","path":"docs_ai/v1/async_tasks/<task_id>","identity":"user"}
```

上例的 `user` 取自创建结果的 `identity`。任务成功后，从 `data.task.result.create_document` 中解析文档信息。仍在处理时报告任务状态并保留任务 ID。
