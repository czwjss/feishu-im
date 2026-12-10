# 把本地文件放进 Wiki

用户给出本地文件和 Wiki 目标时使用。例如把 `report.html` 放进「我的文档库」或指定 Wiki 页面下。

## 1. 确定目标与形式

「我的文档库」根目录用 `spaceId="my_library"`，全程用 `identity="user"`。指定页面下用该页面的 Wiki 链接作为目标。

## 2. 按交付形式上传并挂载

- **保留原文件格式**：可直接用[上传原文件](upload-file.md)一步完成——传目标 Wiki 链接到 `destination`，或传 `spaceId="my_library"` 与 `identity="user"`。若文件已先上传到云盘，直接用已有 `fileToken` [迁入 Wiki](move-to-wiki.md)。
- **转换为可编辑在线文档**：先按[上传原文件](upload-file.md)上传到云盘（无指定目录时省略 `destination` 传到云盘根目录），再用 `fileToken` [导入在线文档](import-doc.md)，最后用 `result.url` 或 `docx:<result.token>` [迁入 Wiki](move-to-wiki.md)。

## 3. 核对并交付

迁入或直传完成后返回 Wiki 节点链接。异步处理中用任务 ID 以 `identity="user"` 查询，待审批时报告当前状态。

上传已完成时，沿用已有文件 token 从后续步骤继续。原文件迁入成功后离开云盘原文件夹；走导入流程时，上传的原文件留在云盘。
