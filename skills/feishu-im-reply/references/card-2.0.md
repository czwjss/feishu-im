# 飞书卡片 JSON 2.0 速查规范

需要自定义顶栏配色、结构化分栏或交互组件时，按下方结构组装 `card` 参数传入 `feishu_im(action="send")`。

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

## 硬限制（避免 400 / 230099 报错）
1. **禁止在卡片 Markdown 中放本地文件路径**（如 `![图](/path/to/a.png)`）：飞书只接受已上传的 `img_v...` key，否则必报 `200570` / `230099`。发图改用 `feishu_im(action="send", format="image", filePath)`。
2. **体积上限**：单张卡片 JSON 须 ≤ 30 KB，超长内容拆条发送。
3. **嵌套限制**：
   - `table` 必须直接放在 `body.elements` 根层级，不能嵌套在分栏或折叠面板内；
   - `collapsible_panel` 内不能嵌套 `form`。
4. **顶栏配色 `header.template`**：`blue`、`wathet`、`turquoise`、`green`、`yellow`、`orange`、`red`、`carmine`、`violet`、`purple`、`indigo`、`grey`。
