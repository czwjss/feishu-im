# 将云盘资源迁入 Wiki

已有云盘文件或在线文档需要放入 Wiki 时使用。本地文件先[上传](upload-file.md)取得 token。

```json
{"action":"move","target":"file:<文件 token>","destination":"wiki:<目标父节点 token>"}
```

源在线文档传原文档链接或 `docx:<token>`。目标可传完整 Wiki 节点链接，工具会解析所属空间。迁入空间根目录时，改传 `spaceId`。迁入我的文档库根目录时用 `spaceId="my_library"` 和 `identity="user"`。

- 返回 `wikiToken` 时，用它定位迁入后的节点。需要核对父级时，用 `inspect` 查新节点的 `node.parent_node_token`，与目标父节点 token 对照。交付已核对的新节点链接。
- 返回 `taskId` 且仍在处理时，查原任务，使用提交时的身份。
- 返回 `applied=true` 时报告待审批。用户要在缺少迁入权限时提交申请，可传 `apply: true`。

```json
{"action":"task","taskKind":"wiki","taskType":"move","taskId":"<taskId>","identity":"user"}
```

将查询示例的 `user` 换成迁入操作返回的 `identity`。查询结果的 `task.move_result` 给出迁入状态。状态为 `0` 时，使用该项的 `node.node_token` 定位迁入后的节点。失败时按 `status_msg` 报告原因。上传完成后保留原文件 token，后续从迁入或任务查询继续。

## 补充参考

- [飞书迁入 Wiki 接口及错误码](https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/wiki-v2/space-node/move_docs_to_wiki.md)
