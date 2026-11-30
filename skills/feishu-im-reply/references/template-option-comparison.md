# 方案对比

用相同维度比较各方案，最后列出待确认项。

## 流式回复正文

```markdown
**建议先在试用群上线**，验证送达和回复质量后再扩围。

- **试用群先行**　覆盖范围小，回退成本低。
- **全量上线**　覆盖范围大，需提前准备支持和回退流程。

**待确认**　首批覆盖哪些试用群？
```

## 自定义卡片

按[自定义卡片指引](card-2.0.md)将以下对象放入 `card`。

```json
{
  "schema": "2.0",
  "config": { "wide_screen_mode": true },
  "header": {"template": "blue", "title": {"tag": "plain_text", "content": "方案对比"}},
  "body": {
    "elements": [
      {"tag": "markdown", "content": "**建议先在试用群上线**，验证送达和回复质量后再扩围。"},
      {
        "tag": "column_set",
        "flex_mode": "stretch",
        "columns": [
          {
            "tag": "column",
            "width": "weighted",
            "weight": 1,
            "elements": [
              {
                "tag": "markdown",
                "content": "**试用群先行**\n\n覆盖范围小，回退成本低。"
              }
            ]
          },
          {
            "tag": "column",
            "width": "weighted",
            "weight": 1,
            "elements": [
              {
                "tag": "markdown",
                "content": "**全量上线**\n\n覆盖范围大，需提前准备支持和回退流程。"
              }
            ]
          }
        ]
      },
      {"tag": "markdown", "content": "**待确认**　首批覆盖哪些试用群？"}
    ]
  }
}
```
