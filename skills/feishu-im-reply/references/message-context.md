# 消息上下文速查

优先结合当前消息、引用与附件判断；需要补查时再调用 `feishu_im`（找人用 `feishu_contact`）。

## 线索 → 调用方式

| 已有线索 | 工具动作与关键参数 |
| --- | --- |
| 原消息 ID | `feishu_im(action="get", messageId)`（自动展开合并转发） |
| 会话 / 话题 / 私聊对象 | `feishu_im(action="history", chatId \| threadId \| userId)`；可加 `startTime`/`endTime`、`order="oldest"`、`concise: true` |
| 关键词搜消息 | `feishu_im(action="search", query)`；已知会话时加 `chatId`，优先用标题/单号等高区分词，支持 `concise: true`（输出紧凑文本且不重复返回 `items`） |
| 群列表 / 搜群 | `feishu_im(action="chats", query?)` |
| 群成员 `@` 核对 | `feishu_im(action="members", chatId, query?)` → 取 `openId` |
| 姓名找人 | `feishu_contact(action="search", query)` → 取 `openId` |
| 邮箱 / 手机找人 | `feishu_contact(action="lookup", emails? \| mobiles?)` |

- `hasMore: true` 时透传 `pageToken` 翻页；仅读取**机器人私信自身**的消息或资源时传 `identity="bot"`。

## 图片与附件

- 正文已带 `[附件已保存: 路径]`：直接读该本地文件，不重复下载。
- 查看未附带的原图：`feishu_im(action="read_image", messageId, fileKey)`（引用图取引用/原消息的 `messageId`）。
- 下载附件文件：`feishu_im(action="download_file", messageId, fileKey, savePath)`（受工作区沙箱与写权限限制；挂起态分身自动回合会在拉取前直接拦截）。
- 资源不可用时直接请对方补发。
