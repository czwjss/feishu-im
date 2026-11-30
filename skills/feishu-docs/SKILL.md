---
name: feishu-docs
description: 用于查找和编辑飞书云文档、管理云盘文件，以及整理和迁移飞书知识库（Wiki）中的资料。
---

# 飞书文档、云盘与知识库

1. **确定结果。** 先确认用户要交付什么。有匹配的任务时从工作流开始，动作已明确时查基础操作表。
2. **定位资源。** 有明确类型和链接就直接用。按名称找、按目录找或判断 Wiki 节点挂载的资源时，读[定位资源](references/locate-resource.md)。
3. **按引用执行。** 先用本地引用。特殊参数或异常状态未覆盖时，再查该引用末尾的补充参考。 串联上传、导入、迁移或查询时，沿用上一步返回的 `identity` 和对应的文件、文档或任务 ID。修改已有内容时按用户指定的范围操作。
4. **报告结果。** 返回已确认的链接或本地路径。收到任务 ID 时按对应引用查询，区分已完成、处理中和待审批。

## 任务级工作流

| 用户目标 | 交付结果 | 读取引用 |
| --- | --- | --- |
| 把本地文件放进 Wiki | 目标 Wiki 中的原文件或可编辑文档链接 | [把本地文件放进 Wiki](references/local-file-to-wiki.md) |

## 基础操作

| 要做的事 | `feishu_docs` 动作 | 操作指引 |
| --- | --- | --- |
| 读取在线正文或选区 | `fetch` | [读取文档](references/read-doc.md) |
| 创建新的在线文档 | `create` | [创建文档](references/create-doc.md) |
| 修改已有在线正文 | `update` | [编辑文档](references/docs-ai.md) |
| 上传本地原文件 | `upload` | [上传原文件](references/upload-file.md) |
| 取回云端原文件 | `download` | [下载原文件](references/download-file.md) |
| 用本地稿覆盖已有原文件 | `replace` | [替换原文件](references/replace-file.md) |
| 将已上传的文件导入为在线文档 | `import` | [导入在线文档](references/import-doc.md) |
| 将已有云盘资源迁入指定 Wiki 位置 | `move` | [迁入 Wiki](references/move-to-wiki.md) |
| 将已有 Wiki 节点移出到指定云盘位置 | `move` | [移出 Wiki](references/move-out-of-wiki.md) |
| 删除云盘资源 | `delete` | 核对目标标题和链接，得到用户确认后传入 `confirm: true`。 |
