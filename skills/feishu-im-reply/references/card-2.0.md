# 自定义 Card 2.0

## 选择需要的结构

| 需求 | 做法 |
| --- | --- |
| 仅需段落、列表或链接 | 将 Markdown 放入 `content`，由工具生成默认卡片。 |
| 需要独立标题或主题色 | 在 `content` 基础上加 `title` 或 `cardColor`。 |
| 需要分栏、表格或交互组件 | 组装完整对象放入 `card`。 |

当前机器人会话的自然回复沿用 CardKit 流式送达。下文的 `card` 参数用于显式调用 `feishu_im(action="send")` 发送自定义卡片。

## 组装与发送

1. 在 `card` 对象中设 `schema: "2.0"`，将组件放进 `body.elements`。
2. 用 `header.title` 放短标题，用 `markdown` 组件放结论、状态和链接。需要分栏时，把各列放入 `column_set.columns`，每列用 `elements` 装内容。
3. 按发送场景选择身份。确认目标后，群或会话用 `chatId`，私聊可用 `openId`，引用回复用 `replyToMessageId`。
4. 发卡片时用对象形式传 `card`。可同时提供简短的 Markdown `content` 作为备用正文。成功发送的自定义卡片正文由 `card` 决定。飞书拒绝卡片并返回符合降级条件的业务错误时，工具可以用备用正文发送富文本。

以下示例向指定会话另发一张分栏卡片。使用时替换示例目标和内容。

```json
{
  "action": "send",
  "identity": "user",
  "chatId": "oc_example",
  "content": "评审已通过。文档已更新，发布时间待确认。",
  "card": {
    "schema": "2.0",
    "header": {
      "template": "blue",
      "title": { "tag": "plain_text", "content": "评审结果" }
    },
    "body": {
      "elements": [
        { "tag": "markdown", "content": "**评审已通过**" },
        {
          "tag": "column_set",
          "flex_mode": "none",
          "columns": [
            {
              "tag": "column",
              "width": "auto",
              "elements": [{ "tag": "markdown", "content": "**已完成**\n文档更新" }]
            },
            {
              "tag": "column",
              "width": "auto",
              "elements": [{ "tag": "markdown", "content": "**待确认**\n发布时间" }]
            }
          ]
        }
      ]
    }
  }
}
```

## 组件与手机端可读性

- 分栏适合并列展示少量短信息。内容较长时用纵向分组，让窄屏上也能顺序阅读。
- 将 `table` 放在 `body.elements` 根层级。需要表单时，将 `form` 放在折叠面板之外。
- 仅需让对方查看材料时，优先用 Markdown 链接。有现成业务回调时，再使用承载该回调的交互组件。
- 内嵌图片用飞书已上传的 `img_...` key。需要把本地图片作为图片消息发送时，用 `format="image"` 并提供 `filePath`。
- 将单张卡片 JSON 控制在 30 KB 内。长内容在卡片里放结论和行动项，并附完整材料链接。

快捷 `cardColor` 可用 `blue`、`green`、`orange`、`red`、`grey`。自定义卡片可在 `header.template` 中设置顶栏颜色。

## 核对发送结果

成功后以返回的 `messageId` 为准。`msgType="interactive"` 表示卡片，`msgType="post"` 表示工具已用富文本送达。遇到超时或连接异常时，先核对目标会话里是否已经收到，再决定是否重试。
