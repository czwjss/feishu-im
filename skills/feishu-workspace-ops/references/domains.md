# 飞书办公场景索引

- [日历（Calendar v4）](calendar.md)
- [任务（Task v2）](tasks.md)
- [多维表格（Bitable v1）](bitable.md)
- [电子表格（Sheets v3 / v2）](sheets.md)
- [审批（Approval v4）](approval.md)
- [妙记 & 会议（Minutes / VC v1）](meetings.md)
- [邮箱（Mail v1）](mail.md)

## 通用调用

- 查询参数放在 `params`，请求体放在 `body`。
- 个人日程、待办、邮箱和妙记优先用 `identity="user"`。
- 接口按 `page_token` 分页且返回 `data.items` 和 `data.has_more` 时，可用 `pageAll: true`。其余按接口字段翻页。

## 删除操作

用户确认删除目标后，用 `feishu_api` 调用对应接口，传入 `method="DELETE"` 和 `confirm: true`。

## 补充参考

场景引用未覆盖所需接口或参数时，先定位对应接口，再核对调用身份、参数和返回字段。

- [飞书开放平台文档索引](https://open.feishu.cn/llms.txt)
