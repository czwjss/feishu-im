---
name: feishu-docs-wiki
description: 飞书云文档、云盘与知识库工作流：用最新 docs_ai/v1 按大纲和局部高效读文档、原子编辑文档、管理云盘目录与原生 .md 文件、浏览知识库（含我的文档库）以及导入导出。
---

# 飞书云文档、云盘与知识库工作流

## 1. 高效读取长文档（省上下文 Token）
1. 先调用 `feishu_doc({ action: "fetch", doc, readMode: "outline", format: "markdown" })` 只拉文档大纲标题。
2. 再按需用 `readMode: "section"`（按章节）/ `"keyword"`（按关键词）/ `"range"`（按块范围）局部读取；如果用户给了带 `#share-...` 的分享选区链接，直接传给 `doc`，工具会自动切到该选区范围。
3. 只读内容传 `detail: "simple"`；准备后续精确修改时传 `detail: "with-ids"` 以获取 `blockId` 与 `revisionId`。

## 2. 创建与原子编辑文档
- **创建**：`feishu_doc({ action: "create", title, content, format: "markdown", parentToken })`；机器人身份创建后会自动给当前已授权用户回授 `full_access` 权限。
- **原子编辑**：`feishu_doc({ action: "update", doc, command, ... })` 支持 8 种原子操作（`str_replace`、`block_replace`、`block_insert_after`、`block_delete`、`block_move_after`、`block_copy_insert_after`、`append`、`overwrite`），精确参数见 `references/docs-ai.md`。

## 3. 云盘、原生 `.md` 文件与知识库（`feishu_drive_wiki`）
- **在线 Docx 文档 ≠ 云盘原生 `.md` 文件**：在线云文档走 `feishu_doc`；云盘里上传的原始 `.md` 文件走 `feishu_drive_wiki`（`download` 传 `targetType: "markdown"`，`replace` 原地覆盖保留版本历史）。
- **知识库链接（`/wiki/<token>`）**：直接传链接或 token，工具会自动解析底层的 `obj_token` 和 `space_id`。
- **“我的文档库”**属于 Wiki（`target: "my_library"`），不属于 Drive 根目录。
- **删除操作**必须经用户确认后传 `confirm: true`。
