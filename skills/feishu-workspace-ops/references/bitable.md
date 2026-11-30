# 多维表格（Bitable v1）

- 查数据表列表：`GET /open-apis/bitable/v1/apps/:app_token/tables`
- 查字段定义：`GET /open-apis/bitable/v1/apps/:app_token/tables/:table_id/fields`
- 条件检索记录（推荐）：`POST /open-apis/bitable/v1/apps/:app_token/tables/:table_id/records/search`
  - `body`：`{ filter, sort, field_names }`
  - `params`：`page_size`、`page_token`
- 新增记录：`POST /open-apis/bitable/v1/apps/:app_token/tables/:table_id/records`
- 更新记录：`PUT /open-apis/bitable/v1/apps/:app_token/tables/:table_id/records/:record_id`
