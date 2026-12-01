# 自定义 Card 2.0

## 选择发送参数

用 `feishu_im(action="send")` 发送。按场景选择身份，按目标填写 `chatId`（会话）、`openId`（私聊对象）或 `replyToMessageId`（引用回复）。

| 需求 | 参数 |
| --- | --- |
| Markdown 正文 | 将正文传入 `content`。 |
| 标题或配色 | 在 `content` 基础上加 `title` 或 `cardColor`。颜色可选 `blue`、`green`、`orange`、`red`、`grey`。 |
| 自定义布局 | 将完整 Card 2.0 对象传入 `card`。飞书拒绝时返回错误。 |

## 编写布局

| 用途 | 做法 |
| --- | --- |
| 卡片结构 | 在 `card` 顶层设置 `schema: "2.0"`，与 `body` 同级。将组件数组放入 `body.elements`，按官方组件文档选用字段。 |
| 卡片宽度 | 默认用普通宽度。短行、常规段落和列表沿用默认布局。仅当默认宽度会让应保持在一行的内容换行时，设 `config.width_mode: "fill"`。不确定时用默认宽度。 |
| 顶栏 | 用 `header.title` 写简短文字标题，用 `header.template` 设置配色。 |
| 正文与状态 | 先写结论，再按要点分组。用加粗区分小节，用文字标明状态，可用 `<font color='green'>已完成</font>` 突出状态。 |
| 分栏 | 短内容用分栏，设 `flex_mode: "stretch"` 让窄屏自动纵向排列。长内容用纵向分组。 |
| 折叠面板 | 用 `collapsible_panel` 收起评审细节、日志摘要或备注，设 `expanded: false` 默认折叠。结论和行动项放在面板外。 |
| 数据与表格 | 数据用关键数字或简表。将 `table` 放在 `body.elements` 根层级。 |
| 链接与图片 | 材料用 Markdown 链接，内嵌图片用已上传的 `img_...` key。 |
| 卡片大小 | 将卡片 JSON 控制在 30 KB 内。长材料保留结论和行动项，再附全文链接。 |

## 发送示例

示例组合了顶栏、状态色、分栏、折叠面板和分割线。按实际内容选择、组合或扩展组件，并替换发送目标和材料链接。

```json
{
  "action": "send",
  "identity": "user",
  "chatId": "oc_example",
  "card": {
    "schema": "2.0",
    "header": {
      "template": "blue",
      "title": { "tag": "plain_text", "content": "评审结果 · 参考示例" }
    },
    "body": {
      "elements": [
        { "tag": "markdown", "content": "<font color='green'>评审已通过</font>，发布窗口待确认。" },
        {
          "tag": "column_set",
          "flex_mode": "stretch",
          "columns": [
            {
              "tag": "column",
              "width": "auto",
              "elements": [{ "tag": "markdown", "content": "**已完成**\n\n评审文档已更新。" }]
            },
            {
              "tag": "column",
              "width": "auto",
              "elements": [{ "tag": "markdown", "content": "**待确认**\n\n发布时间。" }]
            }
          ]
        },
        {
          "tag": "collapsible_panel",
          "expanded": false,
          "header": {
            "title": { "tag": "plain_text", "content": "评审细节" }
          },
          "elements": [
            { "tag": "markdown", "content": "- 已核对消息发送权限。\n- 私聊和群聊各验证了一条测试消息。" }
          ]
        },
        { "tag": "hr" },
        { "tag": "markdown", "content": "**下一步** 发布负责人确认窗口后更新发布日程。\n\n[查看评审记录](https://example.com/review-notes)" }
      ]
    }
  }
}
```

## 核对结果

- 发送后核对 `msgType` 和 `messageId`。`interactive` 表示卡片已发送。工具生成的卡片若降级为 `post`，表示富文本已送达。自定义卡片被拒时，按返回错误核对字段，再发送修正后的卡片。
- 遇到超时或连接异常，先查目标会话的送达情况，再决定是否重试。

## 补充参考

- [飞书 Card 2.0 富文本规范](https://open.feishu.cn/document/feishu-cards/card-json-v2-components/content-components/rich-text)
- [卡片顶栏](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/content-components/title)
- [普通文本](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/content-components/plain-text)
- [图片](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/content-components/image)
- [表格](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/content-components/table)
- [分割线](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/content-components/divider)
- [分栏](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/containers/column-set)
- [折叠面板](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/containers/collapsible-panel)
