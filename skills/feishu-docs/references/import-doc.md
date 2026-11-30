# 将文件导入为在线文档

用户要把 HTML、Markdown 或 Word 转换为可编辑的飞书文档时使用。先[上传文件](upload-file.md)取得 `fileToken`。扩展名与实际后缀一致，例如 `.md` 对应 `md`。

```json
{"action":"import","target":"file:<文件 token>","fileExtension":"html","targetType":"docx"}
```

指定云盘位置时，`destination` 传文件夹原始 token。拿到 `ticket` 后沿用同一调用身份查询。

```json
{"action":"task","taskKind":"import","taskId":"<ticket>","identity":"user"}
```

查询示例中的 `user` 换成导入返回的 `identity`。状态看 `result.job_status`。

- `0` 表示已完成。返回 `result.url`，同时说明 `result.extra` 中的截断提示（如有）。后续要迁入 Wiki 时，使用新文档链接，或将 `result.token` 作为 `docx:<token>` 交给[迁入 Wiki](move-to-wiki.md)。
- `1` 或 `2` 表示处理中，保留 `ticket` 并查询同一任务。
- 查询返回失败状态时，按 `result.job_error_msg` 报告原因。

## 补充参考

- [飞书导入支持的格式及限制](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/drive-v1/import_task/import-user-guide.md)
- [导入任务状态](https://open.feishu.cn/document/server-docs/docs/drive-v1/import_task/get.md)
