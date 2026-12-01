# 故障排查

先写状态和影响，再列核验结果和后续动作。

## 流式回复正文

```markdown
<font color='green'>已恢复</font>　消息发送正常，失败时段的通知待核对。

**原因**　用户授权缺少发送权限。<br>
**核验**　增量授权后，两条测试消息均已送达。

---

**下一步**　核对通知清单，确认补发范围。
```

## 自定义卡片

将以下对象传入 `card`，按示例结构替换内容。默认宽度能容纳单行内容时沿用默认布局，确实需要让长内容保持一行时才用 `width_mode: "fill"`。发送后核对 `msgType="interactive"`。

```json
{
  "schema": "2.0",
  "header": {"template": "orange", "title": {"tag": "plain_text", "content": "故障排查"}},
  "body": {
    "elements": [
      {"tag": "div", "text": {"tag": "plain_text", "content": "消息发送已恢复", "text_size": "heading"}},
      {"tag": "markdown", "content": "**影响**　<font color='grey'>待核对</font> 失败时段的通知。\n\n**原因**　用户授权缺少发送权限。\n\n**核验**　增量授权后，两条测试消息均已送达。"},
      {"tag": "hr"},
      {"tag": "markdown", "content": "**下一步**　核对通知清单，确认补发范围。"}
    ]
  }
}
```
