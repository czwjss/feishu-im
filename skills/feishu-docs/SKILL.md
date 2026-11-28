---
name: feishu-docs
description: 飞书云文档（docs_ai/v1）、知识库（Wiki）与云空间（Drive）协作规范：长文省 Token 读取、原子编辑防误覆盖与文件边界。
---

## 长文档读取策略（省 Token）
1. **先大纲**：篇幅未知或较长时，先调 `feishu_docs(action="fetch", doc, readMode="outline")` 看结构。
2. **再局部**：按需传 `readMode="section" | "keyword" | "range"` 精准拉取；用户若发来带 `#share-...` 的选区链接，直接传入 `doc` 即可自动按选区读取。
3. **改前拿 ID**：准备块级编辑前，用 `detail="with-ids"` 拿到准确的 `blockId` 与乐观锁 `revisionId`。

## 编辑命令选型（防误覆盖）
- **局部改字/改一段**：首选 `command="str_replace"`，保留原块格式且风险最低。
- **末尾追加**：用 `command="append"`；插到指定位置用 `command="block_insert_after"`。
- **整块重写/删除**：用 `command="block_replace"` 或 `block_delete`（先确认 `blockId`）。
- **整篇覆写**：仅在用户明确要求重写全文时才用 `command="overwrite"`，严禁对已有长文档随手全量覆盖。
- 完整编辑参数见 `references/docs-ai.md`。

## 文件上传与知识库挂载（Drive ↔ Wiki）
- **本地文件直接上传到知识库**：
  - 挂到指定知识库页面下：`feishu_docs(action="upload", localPath, destination="<wiki节点链接或token>")`（自动走 `parent_type="wiki"`，超 20 MB 自动分片上传）。
  - 挂到知识空间根目录（含我的文档库）：`feishu_docs(action="upload", localPath, spaceId="<spaceId或my_library>")`（自动上传并迁入空间根目录）。
- **已有云盘文件/文档迁入知识库**：用 `feishu_docs(action="move", target="<file_token或链接>", targetType="file", spaceId="<spaceId或my_library>", destination="<可选父节点>")`（走 `move_docs_to_wiki` 并自动轮询异步任务）。
- **知识库节点移出到云盘**：用 `feishu_docs(action="move", target="<wiki节点链接>", destination="<云盘文件夹链接或drive_root>")`。
- **云文档 vs 云盘 `.md` 文件**：在线飞书文档（`/docx/`、`/wiki/`）用 `fetch / create / update`；云盘原始 `.md` 文件用 `download / replace`（`targetType="markdown"`）。
- **我的文档库**：归属 Wiki（`action="list", target="my_library"`），不在 Drive 根目录。
- **定位入口**：不确定路径或 token 时先用 `feishu_docs(action="search", query)`。
- **破坏性操作**：`delete` 云文件或知识库节点、全量 `overwrite` 或 `replace` 覆盖原文件前，必须先列出目标标题与链接并征得用户确认。
