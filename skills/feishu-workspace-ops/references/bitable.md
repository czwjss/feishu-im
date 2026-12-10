# 多维表格

## 定位表和字段

从多维表格链接（`/base/<app_token>`）取得 `app_token`；若链接为知识库页面（`/wiki/<node_token>`），先调用 `feishu_docs(action="inspect", target="wiki:<node_token>")` 取 `node.obj_token` 作为 `app_token`。已知 `table_id` 可直接读字段；仅有表名时，先用 `GET bitable/v1/apps/<app_token>/tables` 查看表列表，再用 `GET bitable/v1/apps/<app_token>/tables/<table_id>/fields` 核对字段名、类型和选项。Bot 默认仅含 9 项最小 IM 租户权限，请默认使用 `identity="user"`，仅在应用已手动开通对应多维表格租户权限时再传 `identity="bot"`。

## 筛选记录

查询条件和要返回的列放在 `body`，分页放在 `params`。例如筛选状态为「进行中」的记录。

```json
{"identity":"user","method":"POST","path":"bitable/v1/apps/<app_token>/tables/<table_id>/records/search","params":{"page_size":50},"body":{"field_names":["名称","状态"],"filter":{"conjunction":"and","conditions":[{"field_name":"状态","operator":"is","value":["进行中"]}]}}}
```

从 `data.items` 取记录，按需保留 `record_id`。若 `data.has_more=true`，用 `data.page_token` 继续，直到取到用户所需范围。

## 新增或更新记录

新增用 `POST .../records`。更新用 `PUT .../records/<record_id>`，先按条件定位唯一记录。两者都在 `body.fields` 传字段值，值的结构按字段类型填写。

```json
{"identity":"user","method":"PUT","path":"bitable/v1/apps/<app_token>/tables/<table_id>/records/<record_id>","body":{"fields":{"状态":"已完成"}}}
```

核对 `data.record` 的记录 ID 和变更字段。
