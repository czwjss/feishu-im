# 编辑在线文档

先[读取目标范围](read-doc.md)，确定需要改的文字或块。调用 `feishu_docs(action="update")` 时，`doc` 传文档链接或 token。

| 要做的改动 | `command` | 参数 |
| --- | --- | --- |
| 替换一处明确的行内文字 | `str_replace` | `pattern`、`content` |
| 追加到文末 | `append` | `content` |
| 插入到文首或指定块后 | `block_insert_after` | `blockId`（`"0"` 文档头，`"-1"` 文档尾）、`content` |
| 重写一个块或同级连续块 | `block_replace` | `blockId` 或起止块 ID，以及 `content` |
| 删除指定块 | `block_delete` | `blockId` 或起止块 ID |
| 移动或复制块到指定块后 | `block_move_after` / `block_copy_insert_after` | `blockId`、`srcBlockIds` |
| 按用户确认的范围替换全文 | `overwrite` | `content` |

```json
{"action":"update","doc":"<文档链接>","command":"str_replace","pattern":"旧文字","content":"新文字"}
```

相同文字出现多次且只改其中一处时，读取目标块的完整内容，用该块的 ID 执行 `block_replace`，保留块内其余内容。用户要替换全部匹配项时，传 `replaceAll: true`。块级操作用当前读取结果里的块 ID，起止块参数是 `startBlockId` 和 `endBlockId`。结构调整后重新读取再使用块 ID。

`format` 默认是 `markdown`，写 XML 时显式传 `xml`。读取结果提供版本号时，可传入 `revisionId`；需要查阅文档修订历史时，调用 `feishu_docs(action="history", doc="<文档链接>")`。遇到版本冲突时，重新读取目标范围，再基于最新内容修改。更新后复读改动处，确认结果符合请求。
