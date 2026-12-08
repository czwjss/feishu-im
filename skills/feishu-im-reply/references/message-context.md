# 查找飞书消息上下文

先结合当前请求、引用和附件定位对象。分身收到连发消息时，按整批顺序理解。需要补查时，依次用原消息 ID、话题或会话 ID、关键词缩小范围。

## 定位消息、群聊或联系人

下表调用参数均传给 `feishu_im`（联系人查找用 `feishu_contact`）。所有工具默认以 `identity="user"`（个人授权）调用，未授权时返回 `user_not_authorized` 而不静默降级为机器人。机器人仅申请 9 项最小私信/卡片权限，仅在读取**机器人私信自身**收到的消息或附件时显式传 `identity="bot"`。

| 已有线索 | 可用身份 | 调用与核对方式 |
| --- | --- | --- |
| 原消息 ID | `user`（默认） / `bot`（仅机器人私信消息） | 用 `action="get"` 和 `messageId` 查原文（自动展开合并转发）。遥控通道私信切入后使用会话原生上下文，引用内容已内联在用户消息开头；如需补查机器人私信原消息，搭配 `identity="bot"` 调用。 |
| 会话 ID | `user`（默认） / `bot`（仅机器人私信） | 用 `action="history"` 和 `chatId` 查前后文（注意取 `oc_...` 裸 ID）。知道大致时间时，用 `startTime`、`endTime` 缩小范围。 |
| 话题 ID | `user`（默认） | 用 `action="history"` 和 `threadId`，把查询限定在话题内。 |
| 群内成员姓名 | `user`（默认） | 用 `action="members"`、`chatId` 和可选 `query` 查当前群成员的 `openId`，便于核对群聊 `@` 对象。 |
| 个人已加入的群聊 | `user`（默认） | 用 `action="chats"`（不传 `query`）列出可见群聊。 |
| 私聊对象的 Open ID | 仅 `user` | 用 `action="history"` 和 `userId`，由工具定位单聊会话。 |
| 消息关键词 | 仅 `user` | 用 `action="search"` 和 `query`。已知会话时加 `chatId`，并优先搜索标题、订单号等有辨识度的词。 |
| 群名关键词 | 仅 `user` | 用 `action="chats"` 和 `query` 找群。核对群名和描述后，取 `chatId` 查历史或搜索。 |
| 联系人姓名 | 仅 `user` | 用 `feishu_contact(action="search", query)`。重名时结合已有邮箱或显示信息核对，取返回的 `openId`。 |
| 联系人邮箱或手机号 | `user`（默认，需应用额外权限时才可显式 `bot`） | 用 `feishu_contact(action="lookup")`，将邮箱或手机号分别放进 `emails` 或 `mobiles` 数组。 |

## 核对结果

- 用 `items` 中的正文、作者、时间和会话核对目标。用 `parentId` 继续追查引用。
- `history` 默认先返回最新消息。需要查看讨论如何展开时，可设 `order="oldest"`，并限定时间范围；消息较多时可设 `concise: true` 节省上下文。
- 需要继续查且 `hasMore=true` 时，沿用查询条件并传回 `pageToken`。结果有歧义时，请对方补充日期、作者或关键词。

以下示例在指定群里搜索某天下午的评审结果。起止时间按用户所在时区填写。

```json
{
  "action": "search",
  "identity": "user",
  "chatId": "oc_example",
  "query": "评审结果",
  "startTime": "2026-11-29T12:00:00+08:00",
  "endTime": "2026-11-30T00:00:00+08:00",
  "limit": 10
}
```

## 读取图片和附件

| 内容 | 调用与注意 |
| --- | --- |
| 机器人已自动保存的附件 | 正文中已带 `[附件已保存: 路径]` 时，直接读取该本地路径，无需重复调用 `download_file`。 |
| 未随消息附带的图片 | 用 `action="read_image"`。取图片所属的 `messageId`（引用消息中的图片取内联引用、`parentId` 或 `get` 返回的 `messageId`），将正文摘要里的图片 key 传给 `fileKey`。 |
| 需要下载的附件文件 | 用 `action="download_file"`。提供附件所属的 `messageId`、文件 key 和工作区内的新 `savePath`，再读取返回路径里的文件。该动作向工作区写文件，受会话写权限与沙箱限制。 |

默认以 `identity="user"` 读取个人消息资源；仅读取机器人私信自身收到的消息资源时显式传 `identity="bot"`。资源不可用时，请对方补发所需材料。
