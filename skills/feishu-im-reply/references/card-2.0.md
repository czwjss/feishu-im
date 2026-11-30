# 飞书卡片 JSON 2.0 速查规范

只需标题或配色时，用 `feishu_im(action="send")` 的 `title` 和 `cardColor`。需要自定义布局或组件时，再传完整的 `card`。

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

## 组装规则

- 卡片内嵌图用已上传的 `img_...` key。需要发送本地图片时，用 `feishu_im(action="send", format="image", filePath)`。
- 将单张卡片 JSON 控制在 30 KB 内。长内容保留重点，按需附原文链接。
- 将 `table` 放在 `body.elements` 根层级。需要表单时，将 `form` 放在折叠面板之外。
- `header.template` 可用 `blue`、`wathet`、`turquoise`、`green`、`yellow`、`orange`、`red`、`carmine`、`violet`、`purple`、`indigo`、`grey`。
