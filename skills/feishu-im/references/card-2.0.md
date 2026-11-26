# 飞书卡片 JSON 2.0 速查规范

仅在需要结构化排版或交互组件时才使用 Card 2.0，日常回复请优先用 `post` Markdown 自然气泡。

## 最小合法结构
```json
{
  "schema": "2.0",
  "config": {
    "update_multi": true,
    "wide_screen_mode": true
  },
  "header": {
    "template": "blue",
    "title": { "tag": "plain_text", "content": "标题" }
  },
  "body": {
    "elements": [
      { "tag": "markdown", "content": "**要点**\n- 条目 1\n- 条目 2" }
    ]
  }
}
```

## 必须遵守的硬限制（避免 400 / 230099 报错）
1. **禁止在卡片 Markdown 中塞入本地文件路径**（如 `![图](/path/to/a.png)`）：飞书只接受已上传的 `img_v...` key，否则必报 `200570` / `230099`。图片请改用 `format: "image"` 单独发送。
2. **体积上限**：单张卡片 JSON 须控制在 30 KB 以内，超长内容请拆条发送。
3. **组件嵌套限制**：
   - `table` 组件必须直接放在 `body.elements` 根层级，不能嵌套在分栏或折叠面板内；
   - `collapsible_panel` 折叠面板内不能嵌套 `form` 表单。
4. **顶栏配色模板**：`blue`、`wathet`、`turquoise`、`green`、`yellow`、`orange`、`red`、`carmine`、`violet`、`purple`、`indigo`、`grey`。
