# 查找飞书消息上下文

## 先用当前消息提供的线索

1. 先读对方这次说的话，确认要回答的问题或要做的事。
2. 结合引用原文、随消息提供的图片和附件，确定请求里的「这个」「上面那个」指什么。分身收到一批连发消息时，按顺序结合整批内容理解。
3. 只有当缺失的信息会改变答复时才补查。优先查明确引用的那条消息，其次查相关话题或会话，最后按关键词搜索。

## 按已有线索选择调用

下表调用参数均传给 `feishu_im`，联系人查找除外。

| 已有线索 | 调用与核对方式 |
| --- | --- |
| 原消息 ID | 用 `action="get"` 和 `messageId` 查原文。机器人回合缺引用正文时，可用上下文中的 `reply_to` 作消息 ID。 |
| 会话 ID | 用 `action="history"` 和 `chatId` 查前后文。知道大致时间时，用 `startTime`、`endTime` 缩小范围。 |
| 话题 ID | 用 `action="history"` 和 `threadId`，把查询限定在话题内。 |
| 私聊对象的 Open ID | 用 `action="history"`、`identity="user"` 和 `userId`，由工具定位单聊会话。 |
| 消息关键词 | 用 `action="search"`、`identity="user"` 和 `query`。已知会话时加 `chatId`，并优先搜索标题、订单号等有辨识度的词。 |
| 群名 | 用 `action="chats"`、`identity="user"` 和 `query` 找群。核对群名和描述后，取 `chatId` 查历史或搜索。 |
| 联系人姓名 | 用 `feishu_contact(action="search", identity="user", query)`。重名时结合已有邮箱或显示信息核对，取返回的 `openId`。 |
| 联系人邮箱或手机号 | 用 `feishu_contact(action="lookup")`，将邮箱或手机号分别放进 `emails` 或 `mobiles` 数组。 |

## 从结果确认是哪一条

- 在 `items` 中结合 `text`、`senderName`、`time` 和 `chatId` 区分同名事项。需要继续追查引用时，可用消息的 `parentId`。
- `history` 默认先返回最新消息。需要查看讨论如何展开时，可设 `order="oldest"`，并限定时间范围。
- 结果里 `hasMore=true` 且还缺关键消息时，保留原查询条件，把返回的 `pageToken` 用于下一页。匹配多条且无法确定时，询问能区分它们的具体线索。

例如，在已知群里查昨天下午发布的评审结果：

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

时间范围按对方所说的日期和时区换算。

## 读取图片和附件

| 内容 | 调用 |
| --- | --- |
| 未随消息附带的图片 | 用 `action="read_image"`。取图片所属的 `messageId`，将正文摘要里的图片 key 传给 `fileKey`。 |
| 需要处理的附件文件 | 用 `action="download_file"`。提供附件所属的 `messageId`、文件 key 和工作区内的新 `savePath`，再读取返回路径里的文件。 |

分身读取会话资源时使用用户身份。机器人读取当前接收的消息资源时可沿用工具默认的机器人身份。遇到资源不可用时，说明缺少哪项材料，并请对方补发所需部分。
