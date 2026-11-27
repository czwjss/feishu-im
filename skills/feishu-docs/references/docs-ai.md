# `docs_ai/v1` 原子编辑速查表

`feishu_docs({ action: "update", doc, command, ... })` 对应飞书 `PUT /open-apis/docs_ai/v1/documents/:document_id`：

| `command` | 必填参数 | 适用场景 |
| --- | --- | --- |
| `str_replace` | `pattern`、`content`（可选 `replaceAll`） | 精准文本替换，不破坏周围块样式（最安全首选） |
| `append` | `content`、`format`（`markdown` \| `xml`） | 追加内容到文档末尾（自动映射 `block_insert_after` + `"-1"`） |
| `block_insert_after` | `blockId`（`"0"` 文档头，`"-1"` 文档尾）、`content` | 在指定块后插入新内容 |
| `block_replace` | `blockId` 或 `startBlockId`+`endBlockId`、`content` | 替换单个块或连续块范围 |
| `block_delete` | `blockId` 或 `startBlockId`+`endBlockId` | 删除目标块（勿传 `content`） |
| `block_move_after` | `blockId`、`srcBlockIds` | 移动已有块到目标块后 |
| `block_copy_insert_after` | `blockId`、`srcBlockIds` | 复制已有块到目标块后 |
| `overwrite` | `content`、`format` | 覆盖整篇正文（高风险，须用户明确同意） |

## 实操提示
- 块级命令（`block_*`）执行前先用 `fetch(detail="with-ids")` 获取最新 `blockId` 与 `revisionId`，避免并发编辑冲突。
- 带 `#share-xxxx` 的飞书选区链接可直接传给 `fetch`，工具会自动切换为 `range` 模式仅返回选中段落。
