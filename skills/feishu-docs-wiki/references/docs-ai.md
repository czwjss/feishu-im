# `docs_ai/v1` 原子编辑速查表

`feishu_docs({ action: "update", doc, command, ... })` 直接对应飞书 `PUT /open-apis/docs_ai/v1/documents/:document_id`：

| `command` | 必填参数 | 作用说明 |
| --- | --- | --- |
| `str_replace` | `pattern`、`content`（可选 `replaceAll`） | 精准文本替换，不破坏周围块格式 |
| `append` | `content`、`format`（`markdown` \| `xml`） | 追加内容到文档末尾（自动映射 `block_insert_after` + `"-1"`） |
| `overwrite` | `content`、`format` | 覆盖整篇文档正文 |
| `block_insert_after` | `blockId`（`"0"` 为文档头，`"-1"` 为文档尾）、`content` | 在指定块之后插入新块 |
| `block_replace` | `blockId` 或 `startBlockId`+`endBlockId`、`content` | 替换单个块或连续块范围 |
| `block_delete` | `blockId` 或 `startBlockId`+`endBlockId` | 删除目标块（不要传 `content`） |
| `block_move_after` | `blockId`、`srcBlockIds` | 将已有块移动到指定块之后 |
| `block_copy_insert_after` | `blockId`、`srcBlockIds` | 复制已有块并插入到指定块之后 |

执行块级修改前，先用 `detail: "with-ids"` 拉取拿到准确的 `blockId` 和乐观锁 `revisionId`。
