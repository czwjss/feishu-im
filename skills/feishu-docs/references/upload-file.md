# 上传原文件

用户要保留本地 HTML、PDF 或其他文件时，用 `feishu_docs(action="upload")`。路径相对当前会话工作区，目标传云盘文件夹链接或 `folder:<token>`。

```json
{"action":"upload","localPath":"report.html","destination":"folder:<云盘文件夹 token>"}
```

上传成功后保留 `fileToken`、`identity` 和工具返回的文件链接。

需要把本地文件放进 Wiki 时，按[放入 Wiki 工作流](local-file-to-wiki.md)继续。

## 补充参考

- [飞书上传接口](https://open.feishu.cn/document/server-docs/docs/drive-v1/upload/upload_all.md)
- [飞书分片上传准备](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/drive-v1/file/upload_prepare)
