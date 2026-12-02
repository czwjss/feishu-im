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
| 卡片结构 | 在 `card` 顶层写 `schema: "2.0"`，与 `body` 同级。按官方组件文档填写 `body.elements`。 |
| 卡片宽度 | 默认用普通宽度。内容必须保持一行且默认宽度放不下时，设 `config.width_mode: "fill"`。 |
| 顶栏 | 用 `header.title` 写短标题，用 `header.template` 设配色。 |
| 正文 | 先给结论，再用加粗标题组织要点。 |
| 重点标色 | 在 Markdown 组件中用 `<font color='green'>…</font>` 标出关键短语、状态或数字。按含义选色，保留明确的文字标签。 |
| 分栏 | 并列短信息用分栏，设 `flex_mode: "stretch"` 让窄屏上下排列。长内容用纵向分组。 |
| 折叠面板 | 结论和行动项直接展示。核验记录、日志或备注放入 `collapsible_panel.elements`，设 `expanded: false` 默认收起。在 `header.title` 写明细节主题或一句摘要，供收起时浏览。 |
| 数据与表格 | 关键数字直接写，多条记录逐项比较时用简表。将 `table` 放在 `body.elements` 根层级。 |
| 链接与图片 | 用 Markdown 链接指向材料，用已上传的 `img_...` key 嵌入图片。 |
| 卡片大小 | 卡片 JSON 控制在 30 KB 内。长材料提炼结论和行动项，并附全文链接。 |

## 发送示例

这张发布评审卡用顶栏标明主题，分栏展示发布范围和待确认项，表格汇总验收结果，折叠面板收纳核验细节。按实际内容组合组件，并替换发送目标和材料链接。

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
        { "tag": "markdown", "content": "<font color='green'>评审通过</font>，可以进入试点发布。\n\n**下一步** 发布负责人周四 16:00 前确认上线窗口，再更新发布日程。" },
        {
          "tag": "column_set",
          "flex_mode": "stretch",
          "columns": [
            {
              "tag": "column",
              "width": "auto",
              "elements": [{ "tag": "markdown", "content": "**发布范围**\n\n客服群和运营群先行试点。" }]
            },
            {
              "tag": "column",
              "width": "auto",
              "elements": [{ "tag": "markdown", "content": "**待确认**\n\n上线窗口和当班联系人。" }]
            }
          ]
        },
        { "tag": "hr" },
        { "tag": "markdown", "content": "**验收记录**" },
        {
          "tag": "table",
          "page_size": 3,
          "columns": [
            { "name": "check", "display_name": "核验项", "data_type": "text" },
            { "name": "result", "display_name": "结果", "data_type": "text" }
          ],
          "rows": [
            { "check": "发送权限", "result": "通过" },
            { "check": "私聊与群聊送达", "result": "通过" },
            { "check": "试点群回退", "result": "演练通过" }
          ]
        },
        {
          "tag": "collapsible_panel",
          "expanded": false,
          "header": {
            "title": { "tag": "plain_text", "content": "核验细节 · 私聊与群聊送达、试点回退" }
          },
          "elements": [
            { "tag": "markdown", "content": "- 用试用账号验证私聊和群聊各一条，客户端均显示卡片正文。\n- 关闭测试群的试点开关后，验证新消息停止触发，其他群正常。" }
          ]
        },
        { "tag": "markdown", "content": "[查看评审记录](https://example.com/review-notes) · [查看试点回退步骤](https://example.com/pilot-rollback)" }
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
