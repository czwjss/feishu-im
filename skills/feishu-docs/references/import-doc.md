# 将文件导入为在线文档

用户要把 HTML、Markdown 或 Word 转换为可编辑的飞书文档时使用。先[上传文件](upload-file.md)取得 `fileToken`。扩展名与实际后缀一致，例如 `.md` 对应 `md`。

```json
{"action":"import","target":"file:<文件 token>","fileExtension":"html","targetType":"docx"}
```

指定云盘位置时，`destination` 传文件夹原始 token。拿到 `ticket` 后沿用同一调用身份查询。

```json
{"action":"task","taskKind":"import","taskId":"<ticket>"}
```

`result.job_status=0` 时返回结果里的新文档链接，并说明接口返回的截断提示（如有）。状态 `1` 或 `2` 表示处理中，其余状态按返回的失败原因报告。用户要把在线文档放入 Wiki 时，把新文档链接交给[迁入 Wiki](move-to-wiki.md)。
