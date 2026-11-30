# 读取在线文档

使用 `feishu_docs(action="fetch")`，`doc` 传文档链接或 token。遇到类型未知的 Wiki 链接，先[定位资源](locate-resource.md)。

| 阅读范围 | 传入参数 |
| --- | --- |
| 用户给了带 `#share-…` 的选区链接 | 原样传入 `doc`，省略 `readMode` |
| 按已知标题块 ID 读取章节 | `readMode="section"`，传入 `startBlockId` |
| 按块范围读取 | `readMode="range"`，传入`startBlockId` 和 `endBlockId` |
| 查找指定关键词 | `readMode="keyword"`，传入 `keyword` |
| 了解长文结构 | `readMode="outline"`，再按所需章节读取 |
| 读取短文或明确要求的全文 | `readMode="full"` |

```json
{"action":"fetch","doc":"<带选区的原始链接>"}
```

只有标题文字时，先用 `outline` 加 `detail="with-ids"` 找到标题块 ID，再读该章节。准备块级编辑时，也在目标范围使用 `detail="with-ids"`。只需要正文时可传 `includeComments=false`。检查返回内容是否覆盖所需范围，再引用或总结。
