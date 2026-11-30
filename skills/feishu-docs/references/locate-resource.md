# 定位飞书资源

只有名称、有目录但没有资源链接，或需要确认 Wiki 节点内容时使用。

| 手头的信息 | 调用 `feishu_docs` |
| --- | --- |
| 文档名称或关键词 | `{"action":"search","identity":"user","query":"项目周报"}` |
| 云盘文件夹 | `{"action":"list","target":"folder:<文件夹 token>"}` |
| 可访问的知识空间 | `{"action":"list","targetType":"wiki_space"}` |
| 我的文档库 | `{"action":"list","identity":"user","target":"my_library"}` |
| Wiki 节点链接或 token | `{"action":"inspect","target":"wiki:<节点 token>"}` |
| Wiki 父节点的子项 | `{"action":"list","spaceId":"<空间 ID>","target":"wiki:<父节点 token>"}` |

有完整链接时可直接传链接。搜索和列目录收到下一页游标时，用 `pageToken` 继续查找。

Wiki 的 `inspect` 返回 `node.space_id`、`node.node_token`、`node.obj_type` 和 `node.obj_token`。列子节点时，将 `space_id` 填到 `spaceId`，将 `node_token` 填到 `target`（带 `wiki:` 前缀）。`obj_type=docx` 时用原 Wiki 链接[读正文](read-doc.md)。`obj_type=file` 时，用 `obj_token` [下载原文件](download-file.md)。云表格和多维表格按各自的办公流程读取内容。有同名结果时，按所在目录或链接确认目标。
