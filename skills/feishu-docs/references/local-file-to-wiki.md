# 把本地文件放进 Wiki

用户给出本地文件和 Wiki 目标时使用。例如把 `report.html` 放进「我的文档库」或指定 Wiki 页面下。

## 1. 确定目标

「我的文档库」根目录用 `spaceId="my_library"`，全程用 `identity="user"`。指定页面下用该页面的 Wiki 链接作为迁入目标。

## 2. 上传

按[上传原文件](upload-file.md)上传到云盘，保留返回的 `fileToken`、`identity` 和文件链接。

## 3. 按交付形式迁入

保留原格式时，直接用 `fileToken` [迁入 Wiki](move-to-wiki.md)。需要在线编辑时，先用 `fileToken` [导入在线文档](import-doc.md)，再用 `result.url` 或 `docx:<result.token>` 作为待迁入资源（`target`）。

## 4. 核对并交付

迁入完成后返回 Wiki 节点链接。处理中用任务 ID 查询，待审批时报告当前状态。

上传已完成时，沿用已有文件 token 从后续步骤继续。原文件迁入成功后离开云盘原文件夹。走导入流程时，上传的原文件留在云盘。
