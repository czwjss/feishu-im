# @czwjss/feishu-im

DeepSeek Harness（DSH）新一代极简飞书插件，参考飞书官方 `lark-cli` 设计哲学与 `@larksuiteoapi/node-sdk@1.73.0` 原生能力重构。

## 四位一体架构

- **Layer 1 · 技能层**：接入 DSH 原生 `ctx.skills`，内置 4 个通用技能 + 支持 `~/.dsh/feishu-skills/` 自定义扩展与同名覆盖
- **Layer 2 · 工具层**：6 个正交工具（`feishu_im_send`、`feishu_im_read`、`feishu_im_media`、`feishu_doc`、`feishu_drive_wiki`、`feishu_api`），统一 `bot | user` 双身份
- **Layer 3 · 必要对接程序**：统一双身份内核 + SDK `registerApp` / `createLarkChannel` + CardKit 2.0 流式 + Card 2.0 同步审批与表单提问 + 无状态表情反馈
- **Layer 4 · 管理中控台**：JSX 重写 + 9 组聚合 RPC（接入与权限 / 机器人与会话路由 / 技能中心）

## 架构文档

在浏览器中打开交互式架构设计文档：[docs/architecture-design.html](./docs/architecture-design.html)（含四层全景图、时序图、内置官方 `lark-cli` 21 域权限计算器与目录拓扑 SVG）。

## 实施路线

- **Phase 1**：`src/core/` 统一内核（双身份客户端、防丢刷新锁、`registerApp`、`scopes.json` 同步、责任人错误自愈与沙箱）
- **Phase 2**：`src/tools/` 6 个正交工具 + `skills/` 4 个通用技能与 `ctx.skills` 提供方
- **Phase 3**：`src/connectors/` 基于 `createLarkChannel` 的 Bot 桥接、Card 2.0 审批与无状态表情反馈
- **Phase 4**：`src/console/` + `client/` JSX 管理中控台与端到端测试验收
