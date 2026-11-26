---
name: feishu-openapi-explorer
description: 飞书全 21 域 OpenAPI 探索与调用指南：借助 open.feishu.cn/llms.txt 与 feishu_api 逃生舱，零代码扩展日历、多维表格、电子表格、任务、审批、邮箱、妙记、视频会议、OKR 等全部飞书能力。
---

# 飞书全 21 域 OpenAPI 探索指南（L3 逃生舱）

本插件的应用与用户权限已对齐飞书官方 `lark-cli` 的 21 个业务域。遇到日历、多维表格（Base）、电子表格、任务、审批、邮箱、妙记、会议、OKR、幻灯片、考勤等需求时，**无需新增插件代码**，直接按以下三步执行：

## 执行步骤
1. **查最新接口文档**：
   - 先读 `https://open.feishu.cn/llms.txt` 找到目标业务域索引（`llms-<module>.txt`）。
   - 飞书开放平台任意文档网址末尾加上 `.md` 即可直接获取纯 Markdown 接口说明。
2. **用 `feishu_api` 直接调用**：
   - 传入相对路径（如 `calendar/v4/calendars`、`bitable/v1/apps/:token/tables`、`task/v2/tasks`）、`method`、`params`、`body` 和 `identity`（`"bot"` 或 `"user"`）。
   - 标准分页列表接口可传 `pageAll: true` 自动翻页收敛。
   - `DELETE` 删除接口必须先征得用户确认再传 `confirm: true`。
3. **沉淀高频场景**：
   - 如果某个跨领域流程经常复用，可直接保存为自定义技能（放到 `~/.dsh/feishu-skills/<技能名>/SKILL.md` 或在管理中控台新建），下次自动按需生效。
