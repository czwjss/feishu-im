# feishu-im 开发指南

DeepSeek Harness（DSH）飞书插件（npm `@czwjss/feishu-im`，Node ≥ 22，ESM）。

## 四层架构

1. **Layer 1 · 技能层**（`skills/` + `src/skills/provider.js`）
   - 仅注册内置 provider `feishu-im:bundled`（`rank=600`），随包提供 `feishu-im-reply`、`feishu-docs`、`feishu-workspace-ops` 3 个按工作流划分的技能及 `references/` 手册。
   - **严禁向无关 DSH 会话注入全局 System Prompt**：仅 `feishu-control` 会话注入控制面人设；仅分身会话注入防衰减系统规则段落（`feishu-im:avatar-rules`，`order: 9500`）与来源头（`feishu-im:source`，`order: 120`），所有动态段落均设 `interpolate: false`。通过 `agent/inbox/claimed`（`user/message` 兜底）即时区分自动回合与手动回合。
2. **Layer 2 · 工具层**（`src/tools/`）
   - **4 个业务工具**（`feishu-control` 会话中自动隐藏并运行时拦截）：
     - `feishu_contact`（5 action）、`feishu_docs`（17 action）：**仅支持个人身份（UAT）**，传 `identity="bot"` 确定性拒绝（`user_identity_required`）。
     - `feishu_im`（12 action，含 `handover`）、`feishu_api`（全 21 域 OpenAPI）：`identity="auto"` **严格默认走 `'user'`（UAT），零静默回落 `'bot'`**；需机器人私信管理员时显式传 `identity="bot"`。
   - **1 个控制面独占工具 `feishu_control`**（27 action，复用 Layer 4 `createControlService`）：仅在 `feishu-control` preset 会话暴露且通过 `agent.ctx.tools.restrict({ allow: ['feishu_control'] })` 隔离其余工具；**永远不对业务/分身会话暴露**，严格排除 `app clear`、`appSecret`、`app.register`、`user revoke`、`user.auth` 等高危凭据操作。
   - 遵循 DSH `0.2.2+` `defineFeishuTool` 输出契约；工具层按会话 `read-only` 权限与分身挂起态统一拦截写操作和本地下载。
3. **Layer 3 · 内核与双通道**（`src/core/` + `src/connectors/`）
   - **权限与配置**：`config.json` v2 独立拆分 `app` / `bridge` / `cards`；Bot 仅申请 9 项最小租户权限 + `im.message.receive_v1` + `card.action.trigger`；应用注册支持 `quick`（扫码速配）/ `all`（21 域），个人 UAT 走 Device Flow（缺权限走 `99991679` 增量补签）。
   - **声明式 Card 2.0**（`card-builder.js` + `card-skins.js`）：`feishu_im.send` 仅支持 `card | image | file`，走两阶段不可变 `prepareStructuredCard` / `finalizeStructuredCard`（30 KB UTF-8 预检、全局禁用 `fill`、35px 双宽动态 WebP 皮肤、引用回复默认跳过隐式皮肤、本地图自动上传内嵌、GFM 表格单行横向滚动、正文 `#`/`##` 彩色一级章节 + `details[].section` 二级折叠）。发卡前统一执行 `assertCardDensity` 硬护栏（`card_too_dense`，无绕过项：主屏 ≤220 字 / 单段 ≤90 字 / 表单元格 ≤30 字 / `footer` 单行 ≤50 字 / 禁 >30 字符裸 URL / `details` 豁免）。
   - **遥控桥接**（`bot-channel.js` + `interactions.js` + `session-router.js`）：单管理员 P2P fail-closed 门禁；中文斜杠命令 + 双 Tab 交互卡片（单活自动撤旧卡、全部带关闭按钮）；按发起端分流输出（飞书回合双端输出，Web 回合不镜像飞书）；CardKit 2.0 流式输出 + 审批/提问/转交卡。
   - **个人分身**（`avatar-*.js`）：与遥控通道完全解耦（独立 5 旋钮 Worker 配置与皮肤，零跨通道回退）；单调前缀早停轮询 + 自适应节拍 + AIMD 并发；出站严格工具驱动（无魔术字/无 UAT 伪流式）；全会话共享 `message_id` 确定性自发追踪（含落盘 `selfIds`）；本人亲自发言即 `owner_takeover` 挂起并阻断自动回合副作用（不拦 Web/遥控手动指令）；手动/批量/静默自动恢复统一锚定到本人最后发言之后补追尾随消息，断层首轮回填最近 20 条上下文（区分 `[助理]`/`[主人]`）。
4. **Layer 4 · 中控台**（`src/console/rpc.js` + `client/`）
   - 8 组资源化 RPC + 共享 `createControlService` + 惰性双通道 SSE（`GET /api/feishu-im/events`）+ 3 视图前端（接入 / 遥控通道 / 分身），esbuild 打包至 `client.js`。

## 禁止回归的 10 项旧版冗余

1. 不做群聊旁听内存滚动缓冲（按需调 `feishu_im(action="history")`）
2. 不做多字段上下文增强开关表单（固定来源头，规则归 Skills）
3. 不做重型 `/menu` 双草稿表单（保留轻量中文直通命令 + 单活双 Tab 交互卡）
4. 不做插件内存攒批队列（透传 DSH 原生 `queue` / `steer`）
5. 不做硬编码转人工关键词拦截（交由 `feishu-im-reply` 语义判断）
6. 不做流式卡片 10 分钟定时收尾轮询
7. 不做多套并行流式降级与 UAT 伪流式 / 魔术字回复
8. 不做全局常驻 System Prompt 策略注入
9. 不做全量群成员 6 小时本地缓存
10. 不做定时 `status.json` 写盘、自造日志轮转与纯文本正则审批

## 协作与交付约定

- **分支与发版**：云端会话改动默认切特性分支并提 PR，不直推 `main`；未获明确指令不主动 `commit` / `push` / 发版（发版统一走 `npm version patch && git push origin main --follow-tags` 由 GitHub Actions 发布 npm）。
- **克制范围**：做优化或重构时严格保持原有能力与对外契约不变，**禁止擅自新增未要求的功能、配置项或冗余防御逻辑**。
- **构建与验证**：改动 `client/` 必跑 `pnpm run build:client`；代码交付前必跑 `pnpm test` 全量通过并如实汇报结果，不得削弱既有断言。
- **DSH 契约核对**：云端环境无本机 DSH，排查 DSH 宿主升级兼容时可在 `/tmp` 临时拉取 `@deepseek-ai/dsh` 核对接口，切勿凭空猜测；不向仓库写入任何密钥或 Token。

## 演进边界与常用命令

- 当前版本聚焦**单应用双身份**；多应用实例支持留待后续独立演进。

```bash
pnpm install
pnpm run build:client   # 打包 client/ -> client.js
pnpm test               # 自动构建并运行全部单测
```
