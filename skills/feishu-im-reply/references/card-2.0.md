# 自定义 Card 2.0

## 选择发送参数

用 `feishu_im(action="send")` 发送。默认 `identity="auto"` 以个人身份（`user`）调用；显式传 `identity="bot"` 且省略目标时，自动发往管理员私信。常规发送按目标填写 `chatId`（`oc_...` 裸 ID）、`openId`（私聊对象）、`email` 或 `replyToMessageId`（引用回复，按需加 `replyInThread: true`）。

| 需求 | 参数 |
| --- | --- |
| Markdown 正文 | 将正文传入 `content`（上限 8,000 字符）。 |
| 标题或配色 | 在 `content` 基础上加 `title` 或 `cardColor`。颜色可选 `blue`、`green`、`orange`、`red`、`grey`。 |
| 自定义布局 | 将完整 Card 2.0 对象传入 `card`。飞书拒绝时直接返回错误，不降级为 `post`。 |
| 图片、文件或纯文本 | 传 `format="image"` / `"file"`（配 `filePath`，可选 `fileName`）或 `format="text"`。 |

## 常用写法

### 正文强调

- 先给结论，用加粗区分要点。
- 在 Markdown 组件中，用 `<font color='green'>…</font>` 给关键短语、状态或数字标色。
- 保留明确的文字标签，让颜色辅助阅读。

### 折叠细节

- 结论和相关状态直接展示。
- 把核验记录、日志和备注放入 `collapsible_panel.elements`，设置 `expanded: false` 默认收起。
- 在 `header.title` 写主题或一句摘要，供读者判断是否展开。

## 按需添加组件

| 用途 | 做法 |
| --- | --- |
| 顶栏 | 用 `header.title` 写短标题，用 `header.template` 设配色。 |
| 分栏 | 并列短信息用分栏，设 `flex_mode: "stretch"` 让窄屏上下排列。长内容用纵向分组。 |
| 表格 | 多条记录需要逐项比较时用 `table`，放在 `body.elements` 根层级。 |
| 图片 | 用已有消息的 `img_...` key 或经 `feishu_api` 上传图片接口获取的 `img_...` key 嵌入图片（不要用 `feishu_im(action="send", format="image")` 代替上传，它会直接发送一条独立图片消息）。 |

## 组装卡片

- 在 `card` 顶层写 `schema: "2.0"`，组件放入 `body.elements`。
- 默认用普通宽度。内容必须保持一行且默认宽度放不下时，设 `config.width_mode: "fill"`。
- 卡片 JSON 控制在 30 KB 内，`content` 控制在 8,000 字符内。长材料提炼结论，用 Markdown 链接指向全文。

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
        { "tag": "markdown", "content": "<font color='green'>评审通过</font>，可以进入试点发布。" },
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
- 分身收到 `blocked: true` 时：`owner_takeover`（含 `manual` / `owner_initiated`）表示会话已挂起或本人已接管，`preflight_unavailable` 表示因限流/网络异常暂无法核验接管状态；两种情况均直接结束本轮，不要重试或转交。
- 未传 `idempotencyKey` 时，工具会自动生成 50 字符以内的幂等 `uuid`。遇到超时或连接异常，先查目标会话的送达情况，再决定是否重试；跨调用显式去重时可传入相同的 `idempotencyKey`（≤50 字符）。

## 补充参考

- [飞书 Card 2.0 富文本规范](https://open.feishu.cn/document/feishu-cards/card-json-v2-components/content-components/rich-text)
- [卡片顶栏](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/content-components/title)
- [普通文本](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/content-components/plain-text)
- [图片](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/content-components/image)
- [表格](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/content-components/table)
- [分割线](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/content-components/divider)
- [分栏](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/containers/column-set)
- [折叠面板](https://open.feishu.cn/document/uAjLw4CM/ukzMukzMukzM/feishu-cards/card-json-v2-components/containers/collapsible-panel)
