# 替换原文件

用户确认用本地稿覆盖已有文件时，用 `feishu_docs(action="replace")`。先确认远端文件的标题、链接和本地稿。文件位于 Wiki 时，[定位节点](locate-resource.md)并取 `node.obj_token` 作为文件 token。

```json
{"action":"replace","target":"file:<已有文件 token>","localPath":"report.html"}
```

核对返回的文件信息。用户需要确认内容时，按[下载原文件](download-file.md)取回文件核验，再交付原文件链接。
