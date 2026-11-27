---
name: feishu-workspace-ops
description: 飞书泛办公域 OpenAPI 实战指南：调用日历、任务、多维表格、电子表格、审批、会议、妙记、邮箱等其余业务域。
---

## 工具分工
- 通讯录用 `feishu_contact`、消息用 `feishu_im`、云文档/知识库/云盘用 `feishu_docs`。
- 其余飞书办公域统一走 `feishu_api`，传入 `/open-apis/...` 相对路径即可。

## 高效调用流程
1. **先查速查表**：日历、任务、多维表格、电子表格、审批、妙记、邮箱等高频接口直接读 `references/domains.md`，无需每次重查官网。
2. **未知接口探索**：速查表未覆盖时，抓取 `https://open.feishu.cn/llms.txt` 定位文档；开放平台文档链接末尾加 `.md` 可直接获取干净 Markdown 定义。
3. **身份与分页**：个人日程、我的任务、个人邮箱、妙记优先 `identity="user"`；标准 `page_token` 列表接口可开启 `pageAll: true` 自动翻页。
4. **错误与安全**：遇到 `99991672` 发 `consoleUrl` 给管理员、`99991679` 提示用户中控台补签；执行 `DELETE` 或不可逆变更前先列目标并征得确认。

## 沉淀高频流程
- 若某跨领域办公流程（如周报汇总、值班排班、审批跟进）会被反复使用，可在征得用户同意后沉淀到 `~/.dsh/feishu-skills/<技能名>/SKILL.md`，下次直接复用。
