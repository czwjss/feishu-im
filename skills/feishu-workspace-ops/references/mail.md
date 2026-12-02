# 邮件

## 列出当前用户的邮件

用 `identity="user"` 访问 `me` 邮箱。先取得邮件 ID，再按需读取对应详情。

```json
{"identity":"user","method":"GET","path":"mail/v1/user_mailboxes/me/messages","params":{"page_size":20}}
```

`data.items` 是邮件 ID 列表。若 `data.has_more=true`，将 `data.page_token` 放到下一次请求的 `params.page_token`。已知邮件 ID 时直接查详情。

## 读取邮件详情

将邮件 ID 作为路径段使用，有特殊字符时先做 URL 编码。可传 `params.format` 控制返回范围（`plain_text_full` 仅取纯文本全文，`full` 含 HTML，`metadata` 仅元信息）。

```json
{"identity":"user","method":"GET","path":"mail/v1/user_mailboxes/me/messages/<message_id>","params":{"format":"plain_text_full"}}
```

从 `data.message` 读取主题、发件人和正文。注意 `body_plain_text` 和 `body_html` 为 **base64url 编码**，须先解码为 UTF-8 文本再阅读和总结（优先使用解码后的纯文本正文）。若只有元信息，说明正文当前不可用，并根据工具返回的错误或提示处理。

## 补充参考

- [飞书邮件详情](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/mail-v1/user_mailbox-message/get.md)
