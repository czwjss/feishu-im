---
name: feishu-docs-wiki
description: 飞书云文档、云盘与知识库操作决策：先大纲后局部读、在线文档与云盘 .md 区分、知识库路由。
---

## 长文档读取（省 Token）
1. 先用 `feishu_doc(action="fetch", readMode="outline")` 看大纲。
2. 再按 `section` / `keyword` / `range`（或直接传带 `#share-` 的选区链接）局部读取。
3. 准备修改前用 `detail="with-ids"` 拿 `blockId` 与 `revisionId`，原子编辑参数见 `references/docs-ai.md`。

## 容易混淆的边界
- 在线云文档用 `feishu_doc`；云盘原始 `.md` 文件用 `feishu_drive_wiki`（`targetType="markdown"`）。
- “我的文档库”归属 Wiki（`target="my_library"`），不属于云盘根目录。
