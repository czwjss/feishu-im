# 上传原文件

用户要保留本地 HTML、PDF 或其他文件时，用 `feishu_docs(action="upload")`。`localPath` 相对当前会话工作区（受沙箱限制），大于 20 MB 自动走分片上传（上限 500 MB）。

| 目标位置 | 参数 |
| --- | --- |
| 云盘根目录 | 省略 `destination` |
| 指定云盘文件夹 | `destination: "<文件夹链接或 folder:token>"` |
| 指定 Wiki 节点下（直接上传为原文件） | `destination: "<Wiki 节点链接或 wiki:token>"` |
| 「我的文档库」根目录（自动上传并挂载） | `spaceId: "my_library"`、`identity: "user"` |

```json
{"action":"upload","localPath":"report.html","destination":"folder:<云盘文件夹 token>"}
```

上传成功后保留 `fileToken`、`identity`、返回的链接（以及挂载后的 `wikiToken`，如有）。

需要导入为可编辑在线文档或按完整步骤放入 Wiki 时，见[放入 Wiki 工作流](local-file-to-wiki.md)。

## 补充参考

- [飞书上传接口](https://open.feishu.cn/document/server-docs/docs/drive-v1/upload/upload_all.md)
- [飞书分片上传准备](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/drive-v1/file/upload_prepare)
