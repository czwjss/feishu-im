# 电子表格

## 确定工作表和范围

从链接（`/sheets/<spreadsheet_token>`）取 `spreadsheet_token`；若链接为知识库页面（`/wiki/<node_token>`），先调用 `feishu_docs(action="inspect", target="wiki:<node_token>")` 取 `node.obj_token` 作为 `spreadsheet_token`。知道工作表名称时，用 `GET sheets/v3/spreadsheets/<spreadsheet_token>/sheets/query` 查 `data.sheets`，按名称取得 `sheet_id`。范围用 `sheetId!A1:F30` 表示。Bot 默认仅含 9 项最小 IM 租户权限，请默认使用 `identity="user"`，仅在应用已手动开通对应电子表格租户权限时再传 `identity="bot"`。

## 读取单元格

```json
{"identity":"user","method":"GET","path":"sheets/v2/spreadsheets/<spreadsheet_token>/values/<sheet_id>!A1:B5"}
```

从 `data.valueRange.values` 取二维数组，按首行表头或用户指定的列解释数据。

## 写入单元格

把数据整理成按行排列的二维数组，让写入范围与数组大小对应。

```json
{"identity":"user","method":"PUT","path":"sheets/v2/spreadsheets/<spreadsheet_token>/values","body":{"valueRange":{"range":"<sheet_id>!A2:B2","values":[["项目评审","已完成"]]}}}
```

核对返回的更新范围，必要时读回目标单元格。

## 补充参考

- [飞书写入单个范围](https://open.feishu.cn/document/server-docs/docs/sheets-v3/data-operation/write-data-to-a-single-range.md)
