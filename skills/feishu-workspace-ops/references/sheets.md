# 电子表格（Sheets v3 / v2）

- 查工作表列表：`GET /open-apis/sheets/v3/spreadsheets/:spreadsheet_token/sheets/query`
- 读单元格范围：`GET /open-apis/sheets/v2/spreadsheets/:spreadsheet_token/values/:range`（`range` 如 `sheetId!A1:F30`）
- 写单元格范围：`PUT /open-apis/sheets/v2/spreadsheets/:spreadsheet_token/values`
