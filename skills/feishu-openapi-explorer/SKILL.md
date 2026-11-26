---
name: feishu-openapi-explorer
description: 通过 open.feishu.cn/llms.txt 与 feishu_api 调用日历、多维表格、审批、任务、邮箱、妙记、会议等全 21 域 OpenAPI。
---

## 探索与调用
1. 读 `https://open.feishu.cn/llms.txt` 定位业务域索引；任意开放平台文档链接末尾加 `.md` 可直接拿 Markdown。
2. 用 `feishu_api` 传入相对路径直接调用（标准列表接口可开 `pageAll: true`）。
3. 高频跨领域流程可沉淀为 `~/.dsh/feishu-skills/<技能名>/SKILL.md`。
