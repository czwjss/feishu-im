---
name: feishu-docs-wiki
description: 飞书云文档、知识库与云盘操作决策：统一使用 feishu_docs，先大纲后局部读，区分在线文档与云盘文件。
---

## 长文档读取（省 Token）
1. 先用 `feishu_docs(action="fetch", readMode="outline")` 看大纲。
2. 再按 `section` / `keyword` / `range`（或直接传带 `#share-` 的选区链接）局部读取。
3. 准备修改前用 `detail="with-ids"` 拿 `blockId` 与 `revisionId`，原子编辑参数见 `references/docs-ai.md`。

## 容易混淆的边界
- 在线云文档读写用 `action="fetch" | "create" | "update"`；云盘原始 `.md` 文件读写用 `action="download" | "replace"`（`targetType="markdown"`）。
- “我的文档库”归属 Wiki（`action="list", target="my_library"`），不属于云盘根目录。
- 找文档或知识库节点先用 `feishu_docs(action="search", query)`。
