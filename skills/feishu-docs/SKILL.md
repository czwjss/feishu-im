---
name: feishu-docs
description: 查找、读取、创建或编辑飞书云文档，上传、下载或导入原文件，以及在云盘与知识库之间迁移资源时使用。
---

# 飞书文档、云盘与知识库

1. **确定结果。** 先区分在线正文、原文件和资源位置，再按下表选择 `feishu_docs` 的动作。
2. **定位资源。** 有明确类型和链接就直接用。按名称找、按目录找或判断 Wiki 节点挂载的资源时，读[定位资源](references/locate-resource.md)。
3. **按任务执行。** 对照下表读取一篇引用。串联上传、导入、迁移或查询时，沿用上一步返回的 `identity` 和对应的文件、文档或任务 ID。修改已有内容时按用户指定的范围操作。
4. **报告结果。** 返回已确认的链接或本地路径。收到任务 ID 时按对应引用查询，区分已完成、处理中和待审批。

| 要做的事 | `action` | 读取引用 |
| --- | --- | --- |
| 读取在线正文或选区 | `fetch` | [读取文档](references/read-doc.md) |
| 创建新的在线文档 | `create` | [创建文档](references/create-doc.md) |
| 修改已有在线正文 | `update` | [编辑文档](references/docs-ai.md) |
| 上传本地原文件 | `upload` | [上传原文件](references/upload-file.md) |
| 取回云端原文件 | `download` | [下载原文件](references/download-file.md) |
| 用本地稿覆盖已有原文件 | `replace` | [替换原文件](references/replace-file.md) |
| 将文件转成在线文档 | `import` | [导入在线文档](references/import-doc.md) |
| 将云盘资源迁入 Wiki | `move` | [迁入 Wiki](references/move-to-wiki.md) |
| 将 Wiki 节点移出到云盘 | `move` | [移出 Wiki](references/move-out-of-wiki.md) |

删除云盘资源时，先确认目标标题和链接，获得用户确认后调用 `delete` 并传入 `confirm: true`。
