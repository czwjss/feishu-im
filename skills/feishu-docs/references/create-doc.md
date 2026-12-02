# 创建在线文档

已有可写入的正文时用 `feishu_docs(action="create")`。从本地文件转换时走[导入在线文档](import-doc.md)。

```json
{"action":"create","title":"项目周报","content":"本周完成事项","parentToken":"<父文件夹或 Wiki 节点链接/token>"}
```

指定父级时，`parentToken` 支持文件夹或 Wiki 节点链接/token；创建到「我的文档库」时可传 `parentPosition: "my_library"` 并用 `identity: "user"`。`format="markdown"` 时工具会自动将 `title` 补为一级标题（正文已有一级标题时以正文为准）；`format="xml"` 时需在 XML 正文内自行定义标题。

工具内部会自动短暂轮询异步创建任务。拿到 `document.document_id` 后报告已创建，优先使用返回的文档链接。仅当工具轮询超时、返回 `status="pending"` 与 `task_id` 时，用创建时相同的身份调用 `feishu_api` 继续查询原任务：

```json
{"method":"GET","path":"docs_ai/v1/async_tasks/<task_id>","identity":"user"}
```

上例的 `user` 取自创建结果的 `identity`。任务成功后，从 `data.document` 或 `data.task.result.create_document` 中解析文档信息。仍在处理时报告任务状态并保留任务 ID。
