---
name: feishu-docs-wiki
description: Read, create, and atomically edit Feishu online documents via docs_ai/v1, manage Drive folders and native .md files, navigate Wiki spaces (including my_library), and run import/export tasks.
---

# Feishu Docs, Drive & Wiki Workflow

## 1. Reading Long Documents Efficiently (`feishu_doc`)
1. Start with `feishu_doc({ action: "fetch", doc, readMode: "outline", format: "markdown" })` to inspect headings without burning context tokens.
2. Fetch only the needed slice using `readMode: "section"` / `"keyword"` / `"range"` (passing a Feishu share-selection URL containing `#share-...` automatically targets that range).
3. Request `detail: "simple"` for reading, or `detail: "with-ids"` when you plan to follow up with block-level edits.

## 2. Creating & Atomically Editing Documents
- **Create**: `feishu_doc({ action: "create", title, content, format: "markdown", parentToken })`.
- **Edit**: `feishu_doc({ action: "update", doc, command, ... })` supports 8 atomic operations: `str_replace`, `block_replace`, `block_insert_after`, `block_delete`, `block_move_after`, `block_copy_insert_after`, `append`, `overwrite`. Pass `revisionId` when optimistic locking is needed. See `references/docs-ai.md` for exact parameters.

## 3. Drive, Native `.md` Files & Wiki (`feishu_drive_wiki`)
- **Online Docx ≠ Drive `.md` file**: Online Feishu docs use `feishu_doc`; raw `.md` files stored in Drive use `feishu_drive_wiki` (`download` / `upload` / `replace`).
- **Wiki URLs (`/wiki/<token>`)**: Pass the URL or token directly — the tool resolves `node_by_token` to the underlying `obj_token` and `space_id`.
- **"My Library" (我的文档库)** lives in Wiki (`my_library`), not the Drive root folder.
- **Deletions** require explicit `confirm: true` after user confirmation.
