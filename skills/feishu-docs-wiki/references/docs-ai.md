# `docs_ai/v1` Atomic Update Reference

`feishu_doc({ action: "update", doc, command, ... })` maps directly to `PUT /open-apis/docs_ai/v1/documents/:document_id`:

| `command` | Required Fields | Behavior |
| --- | --- | --- |
| `str_replace` | `pattern`, `content` (optional `replaceAll`) | Replaces matching text cleanly without breaking surrounding blocks |
| `append` | `content`, `format` (`markdown` \| `xml`) | Appends content to the end of the document |
| `overwrite` | `content`, `format` | Replaces the entire document body |
| `block_insert_after` | `blockId` (`"0"` = start, `"-1"` = end), `content` | Inserts new blocks right after `blockId` |
| `block_replace` | (`blockId` OR `startBlockId`+`endBlockId`), `content` | Replaces one block or an inclusive block range |
| `block_delete` | `blockId` OR `startBlockId`+`endBlockId` | Deletes target block(s); do not pass `content` |
| `block_move_after` | `blockId`, `srcBlockIds` | Moves existing blocks after `blockId` |
| `block_copy_insert_after` | `blockId`, `srcBlockIds` | Copies existing blocks after `blockId` |

Always fetch with `detail: "with-ids"` first to obtain exact `blockId` and `revisionId`.
