# 上传原文件

用户要保留本地 HTML、PDF 或其他文件时，用 `feishu_docs(action="upload")`。路径相对当前会话工作区，目标传云盘文件夹链接或 `folder:<token>`。

```json
{"action":"upload","localPath":"report.html","destination":"folder:<云盘文件夹 token>"}
```

拿到 `fileToken` 后，可返回工具给出的文件链接。需要放到指定 Wiki 页面下时，保留这个 token，继续[迁入 Wiki](move-to-wiki.md)。需要转成在线文档时，继续[导入在线文档](import-doc.md)。
