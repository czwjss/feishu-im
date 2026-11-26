---
name: feishu-openapi-explorer
description: 通过 open.feishu.cn/llms.txt 与 feishu_api 调用日历、多维表格、表格、审批、任务、邮箱、妙记、会议等其余 OpenAPI 域。
---

## 探索与调用
1. 通讯录用 `feishu_contact`、消息用 `feishu_im`、文档/云盘/知识库用 `feishu_docs`；其余飞书业务域走 `feishu_api`。
2. 读 `https://open.feishu.cn/llms.txt` 定位接口路径；开放平台文档链接末尾加 `.md` 可直接拿 Markdown。
3. 用 `feishu_api` 传入相对路径直接调用（标准列表接口可开 `pageAll: true`）；高频跨领域流程可沉淀到 `~/.dsh/feishu-skills/<技能名>/SKILL.md`。
