---
name: feishu-docs
description: 用于查找和编辑飞书云文档、管理云盘文件，以及整理和迁移飞书知识库（Wiki）中的资料。
---

# 飞书文档、云盘与知识库

## 使用规则

- **优先本地引用。** 特殊参数或异常状态未覆盖时，再查引用末尾的补充参考。
- **按目标操作。** 使用 `feishu_docs`。目标已明确时直接使用对应链接或 ID，串联操作时沿用对应的身份和 ID，按用户指定的范围修改。
- **高风险操作先确认。** 删除云盘资源、覆写文档全文或替换原文件前，核对目标和变更范围并取得用户确认。调用 `delete` 时传入 `confirm: true`。
- **按实际状态交付。** 异步操作按引用查询，区分已完成、处理中和待审批，返回已确认的链接或本地路径。

## 基础操作

| 场景 | 常用操作 | 操作指引 |
| --- | --- | --- |
| 资源定位 | 按名称查找、浏览目录、确认 Wiki 节点挂载内容 | [定位资源](references/locate-resource.md) |
| 在线文档 | 读取在线正文或选区（`fetch`） | [读取文档](references/read-doc.md) |
| 在线文档 | 创建新的在线文档（`create`） | [创建文档](references/create-doc.md) |
| 在线文档 | 修改已有在线正文（`update`） | [编辑文档](references/docs-ai.md) |
| 原文件 | 上传本地原文件（`upload`） | [上传原文件](references/upload-file.md) |
| 原文件 | 取回云端原文件（`download`） | [下载原文件](references/download-file.md) |
| 原文件 | 用本地稿覆盖已有原文件（`replace`） | [替换原文件](references/replace-file.md) |
| 原文件 | 将已上传的文件导入为在线文档（`import`） | [导入在线文档](references/import-doc.md) |
| 知识库 | 将已有云盘资源迁入指定 Wiki 位置（`move`） | [迁入 Wiki](references/move-to-wiki.md) |
| 知识库 | 将已有 Wiki 节点移出到指定云盘位置（`move`） | [移出 Wiki](references/move-out-of-wiki.md) |
| 云盘 | 删除云盘资源（`delete`） | 核对目标标题和链接，得到用户确认后传入 `confirm: true`。 |

## 任务级工作流

| 用户目标 | 交付结果 | 操作指引 |
| --- | --- | --- |
| 把本地文件放进 Wiki | 目标 Wiki 中的原文件或可编辑文档链接 | [把本地文件放进 Wiki](references/local-file-to-wiki.md) |
