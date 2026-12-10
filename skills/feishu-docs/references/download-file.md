# 下载原文件与导出文档

从云盘取回原文件时，`target` 传文件链接或 `file:<token>`。文件挂在 Wiki 节点下时，先[确认节点类型](locate-resource.md)，将文件的 `node.obj_token` 用作文件 token。`localPath` 须为工作区内尚不存在的新路径（禁止覆盖已有文件，受会话写权限与沙箱限制，只读会话不可落盘）。

```json
{"action":"download","target":"file:<文件 token>","localPath":"downloads/report.html"}
```

读取飞书原生 Markdown 文件时，传 `targetType="markdown"` 走专用下载路径。调用返回 `path` 和 `bytes` 后，使用该本地路径读取或交付文件。

## 导出在线文档为本地文件

需要将在线文档或表格导出为 PDF、DOCX、XLSX 等本地文件时，先提交导出任务：

```json
{"action":"export","target":"docx:<文档 token>","fileExtension":"pdf"}
```

拿到 `ticket` 后以 `identity="user"` 查询状态（`target` 传原文档链接或 token）：

```json
{"action":"task","taskKind":"export","taskId":"<ticket>","target":"docx:<文档 token>","identity":"user"}
```

任务完成后从 `result.file_token` 取导出文件 token，再按上方 `download` 下载到工作区新路径。
