# 交付清单

先给交付状态，再列产物及待补充的输入。用实际产物链接替换示例链接。

## 流式回复正文

```markdown
<font color='green'>操作指南已交付</font>，验收样例待补充。

**已交付**　[会议室预订指南](https://example.com/booking-guide)
- 日程查询与会议室预订步骤。
- 权限不足时的处理方式。

---

**待补充**　请测试负责人提供一条可公开的群聊样例。
```

## 自定义卡片

将以下对象传入 `card`，按示例结构替换内容。默认宽度能容纳单行内容时沿用默认布局，确实需要让长内容保持一行时才用 `width_mode: "fill"`。发送后核对 `msgType="interactive"`。

```json
{
  "schema": "2.0",
  "header": {"template": "blue", "title": {"tag": "plain_text", "content": "交付清单"}},
  "body": {
    "elements": [
      {"tag": "div", "text": {"tag": "plain_text", "content": "操作指南已交付", "text_size": "heading"}},
      {"tag": "markdown", "content": "**产物**　[会议室预订指南](https://example.com/booking-guide)\n\n- 日程查询与会议室预订步骤。\n- 权限不足时的处理方式。"},
      {"tag": "hr"},
      {"tag": "markdown", "content": "<font color='grey'>待补充</font>　请测试负责人提供一条可公开的群聊样例。"}
    ]
  }
}
```
