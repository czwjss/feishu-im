# 自定义 Card 2.0

## 选择发送参数

| 需求 | 做法 |
| --- | --- |
| 仅需段落、列表或链接 | 将 Markdown 放入 `content`，由工具生成默认卡片。 |
| 需要独立标题或主题色 | 在 `content` 基础上加 `title` 或 `cardColor`。 |
| 需要分栏、表格或交互组件 | 组装完整对象放入 `card`。 |

用 `feishu_im(action="send")` 发送自定义卡片。

## 组装与发送

1. 在 `card` 对象中设 `schema: "2.0"`，将组件放进 `body.elements`。复杂卡片设置 `config.wide_screen_mode: true`，使用飞书客户端允许的全宽布局。
2. 用 `header.title` 放短标题，用 `markdown` 组件放结论、状态和链接。需要分栏时，把各列放入 `column_set.columns`，每列用 `elements` 装内容。
3. 按发送场景选择身份。确认目标后，群或会话用 `chatId`，私聊可用 `openId`，引用回复用 `replyToMessageId`。
4. 在 `card` 中传完整对象。需要富文本备用正文时，同时传 Markdown `content`，供工具在符合降级条件时使用。

以下是另发分栏卡片的参数示例。

```json
{
  "action": "send",
  "identity": "user",
  "chatId": "oc_example",
  "content": "评审已通过。文档已更新，发布时间待确认。",
  "card": {
    "schema": "2.0",
    "config": { "wide_screen_mode": true },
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

## 布局与组件

- 用加粗区分正文小节。状态可用 `<font color='green'>已完成</font>`、`<font color='red'>阻塞</font>` 或 `<font color='grey'>待确认</font>` 标记。
- 短信息用分栏，长内容用纵向分组。
- 将 `table` 放在 `body.elements` 根层级。需要表单时，将 `form` 放在折叠面板之外。
- 材料入口用 Markdown 链接，业务操作用已接入回调的交互组件。
- 内嵌图片用飞书已上传的 `img_...` key。需要把本地图片作为图片消息发送时，用 `format="image"` 并提供 `filePath`。
- 将单张卡片 JSON 控制在 30 KB 内。长内容在卡片里放结论和行动项，并附完整材料链接。

快捷 `cardColor` 可用 `blue`、`green`、`orange`、`red`、`grey`。自定义卡片可在 `header.template` 中设置顶栏颜色。

## 核对发送结果

- 用 `messageId` 核对消息，按 `msgType` 区分卡片（`interactive`）和富文本（`post`）。
- 遇到超时或连接异常时，先查目标会话是否收到，再决定是否重试。

## 补充参考

- [飞书 Card 2.0 富文本规范](https://open.feishu.cn/document/feishu-cards/card-json-v2-components/content-components/rich-text)
- [卡片组件总览](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/component-json-v2-overview)
- [卡片顶栏](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/content-components/title)
- [普通文本](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/content-components/plain-text)
- [图片](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/content-components/image)
- [多图组合](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/content-components/multi-image-laylout)
- [表格](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/content-components/table)
- [图表](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/content-components/chart)
- [分割线](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/content-components/divider)
- [分栏](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/containers/column-set)
- [折叠面板](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/containers/collapsible-panel)
- [按钮](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/interactive-components/button)
- [表单容器](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/containers/form-container)
