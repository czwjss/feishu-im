# 消息上下文

优先用随消息提供的引用和附件。需要补查时，按已有线索选对应工具。

| 已有线索 | 调用 |
| --- | --- |
| 原消息 ID | `feishu_im(action="get", messageId)`。机器人回合引用正文未附带时，可用 `reply_to` 定位。 |
| 会话或话题 ID | `feishu_im(action="history", chatId)` 或传入 `threadId`，按需限定时间。 |
| 私聊对象的 Open ID | `feishu_im(action="history", identity="user", userId)`。 |
| 消息关键词 | `feishu_im(action="search", identity="user", query)`，已知会话时加 `chatId` 缩小范围。 |
| 群名 | `feishu_im(action="chats", identity="user", query)`，核对返回的群名和 `chatId`。 |
| 联系人姓名 | `feishu_contact(action="search", identity="user", query)`，核对联系人后取 `openId`。 |
| 联系人邮箱或手机号 | `feishu_contact(action="lookup", emails)` 或传入 `mobiles`，取匹配的 `openId`。 |

找到消息后，核对作者、时间和话题。需要读取未随消息附带的图片时，用 `feishu_im(action="read_image", messageId, fileKey)`。需要处理附件文件时，用 `action="download_file"` 并提供 `messageId`、`fileKey` 和 `savePath`。
