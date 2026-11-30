# 进展与总结

先给结论，再列已确定事项和下一步。

## 流式回复正文

```markdown
<font color='green'>评审已通过</font>，发布窗口待确认。

**已确定**
- 首批覆盖内部试用账号。
- 上线前核对权限和消息送达。

---

**下一步**　发布负责人确认可用窗口。
```

## 自定义卡片

按[自定义卡片指引](card-2.0.md)将以下对象放入 `card`。

```json
{
  "schema": "2.0",
  "config": { "wide_screen_mode": true },
  "header": {"template": "green", "title": {"tag": "plain_text", "content": "进展与总结"}},
  "body": {
    "elements": [
      {"tag": "markdown", "content": "<font color='green'>评审已通过</font>，发布窗口待确认。"},
      {"tag": "markdown", "content": "**已确定**\n- 首批覆盖内部试用账号。\n- 上线前核对权限和消息送达。"},
      {"tag": "hr"},
      {"tag": "markdown", "content": "**下一步**　发布负责人确认可用窗口。"}
    ]
  }
}
```
