# 下载原文件

从云盘取回原文件时，`target` 传文件链接或 `file:<token>`。文件挂在 Wiki 节点下时，先[确认节点类型](locate-resource.md)，将文件的 `node.obj_token` 用作文件 token。选择会话工作区内可写的新路径。

```json
{"action":"download","target":"file:<文件 token>","localPath":"downloads/report.html"}
```

读取飞书原生 Markdown 文件时，可用 `targetType="markdown"` 选择专用下载路径。调用返回 `path` 和 `bytes` 后，使用该本地路径读取或交付文件。
