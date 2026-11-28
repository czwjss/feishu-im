# feishu-im 开发指南

DeepSeek Harness（DSH）新一代飞书插件（npm `@czwjss/feishu-im`）。完整交互式架构设计文档见 [docs/architecture-design.html](./docs/architecture-design.html)。

## 四层架构与共享原语

1. **Layer 1 · 技能层（`skills/` + `src/skills/provider.js`）**
   - 接入 DSH 原生 `ctx.skills`，随包提供 4 个按工作流划分的高内聚技能（`feishu-im-reply`、`feishu-docs`、`feishu-workspace-ops`、`feishu-avatar`，`rank=600`，含 `references/` 深度手册），并监听 `~/.dsh/feishu-skills/`（`rank=350`，若启动后才创建目录会自动补挂 `fs.watch`）支持自定义扩展与同名覆盖。
   - 严禁向无关 DSH 会话常驻注入全局 System Prompt；仅对飞书 Bot / 分身绑定的会话注入单行来源头（`feishu-im:source`）。
2. **Layer 2 · 工具层（`src/tools/`）**
   - 仅暴露 4 个业务域工具：`feishu_contact`、`feishu_im`、`feishu_docs`、`feishu_api`（全 21 域 OpenAPI 通用入口），并在工具层按当前会话权限（`read-only`）统一拦截写操作。
   - 通过 `ctx.tools.register(tool, { when: () => Boolean(core.configStore.app) })` 进行**全局注册**（对未用 `tools.restrict` 过滤的任意 preset 自动可见）。
   - 遵循 **DSH `0.2.2+` 工具输出契约**（`src/tools/contract.js`）：所有工具通过 `defineFeishuTool()` 声明 `output: { schema, render }`，经 `renderToolResult()` 剥离 `undefined` / `BigInt` 返回无损 JSON 对象，再由 `output.render` 投影为文本或 `{ type: 'image', attachment }`。
   - 统一通过 `identity?: 'auto' | 'bot' | 'user'` 切换应用与用户身份，禁止复制 Bot/User 镜像工具。
   - 错误统一结构化分类并按责任人分流（`99991672` 输出 `/page/launcher` 一键深链，`99991679` 引导增量 Device Flow，`429` 读取 `x-ogw-ratelimit-reset`）。
3. **Layer 3 · 统一内核与双通道对接（`src/core/` + `src/connectors/`）**
   - **共享原语（Bot 与分身共同复用）**：
     - `src/core/message-codec.js`：统一 @ 提及归一化、Card 2.0 Markdown 清理、图片格式嗅探、流读取、`post` 富文本 / 交互卡片拼装、CardKit 2.0 `json_card` 解包及引用消息自动拉取格式化（`fetchQuotedMessageSummary`）。
     - `src/connectors/worker-session.js`：统一 5 旋钮 Worker 配置归一化、优先级合并（单聊覆盖 → 分身默认 → 应用默认）与 DSH Session 装配（`workspace / model / reasoningEffort / permissionPreset / agentPreset`）。
     - `src/connectors/turn-stream.js`：`TurnStreamManager` 维护 Bot 会话的 FIFO 回合流式队列、多 step `\n\n` 分隔、`assistant/message` 兜底及取消清理。
   - `src/core/`：单应用 `AppRuntime`（封装独立实例便于未来扩展数组）驱动 TAT + UAT；直接复用 `@larksuiteoapi/node-sdk` 的 `registerApp()`；在线同步官方 `open.feishu.cn/lark-cli/apis/scopes.json`（失败回退 `src/core/scopes-snapshot.json`）；UAT 刷新加互斥锁、双检且脱离上游 `AbortSignal` 完成落盘。
   - **Bot 通道（`bot-channel.js` + `session-router.js` + `interactions.js` + `reaction.js`）**：
     - 基于 SDK 原生 `createLarkChannel({ chatQueue: false, includeRawEvent: true })`（禁用 SDK 串行队列以保证 `/stop` 与 `busyMode: 'steer'` 运行中实时生效），卡片点击事件通过 `channel.on('cardAction', ...)` 挂载（避免与 SDK 内部重复注册 `card.action.trigger`）。
     - 入站收到引用回复（`replyToMessageId`）时自动按 `card_msg_content_type=raw_card_content` 拉取原消息并解包 CardKit 2.0 卡片正文，与用户输入一同送入模型；支持单会话 `busyMode` 覆盖与 `/new` 旧消息时间屏蔽。
     - 出站走飞书原生 **CardKit 2.0 流式卡片**（30KB 自动翻卡）+ 失败单级纯文本兜底；审批与提问采用 Card 2.0 3s 同步回写 `{ toast, card }` + 表单支持（配置 `managers[0]` 时 Bot 审批转发管理员私信）；表情反馈采用无状态 Per-Turn `try/finally`（`reaction.js`）。
     - 强制执行 `access.allowOpenIds`（`senderId`/`chatId`）与 `respondToBotMessages` 门禁。
   - **个人分身值守（`avatar-poller.js` + `avatar-dispatcher.js` + `avatar-store.js`）**：
     - 轮询器采用热/温分级递归 `setTimeout` + 3 页补追分页、严格过滤人类私聊（`p2p_target_type === 'user'` 并排除 `botOpenId`）、3 分钟/100 批免打扰缓存、惰性持久化与内存遥测（静默轮询 0 次写盘），支持 `429` 退避（`type === 'rate_limit' || subtype === 'throttled'`）。
     - 派发器默认 5s 防抖 / 60s 最大等待，将合批消息、图片与引用原消息正文投递给专属 Worker 会话；**出站严格工具驱动**（无 `[NO_REPLY]` / `[REPLY]` 魔术字、无 UAT 伪流式卡片状态机）：需要回复时由 Agent 显式调 `feishu_im(action="send", identity="user", ...)`（默认发 Card 2.0 卡片，显式传 `markdown`/`text` 严格按指定格式发送），无需回复时不调发信工具即静默结束；`feishu_im` 自动回写 `recentSelfIds` 防自激。
     - **优雅本人接管**：轮询检测到本人亲自发言时**不打断**正在进行的回复，仅清空未派发的 `pending` 队列并为该会话开启 **3 分钟静默退让期**（`ownerCooldownMs = 180_000`，可配置，本人继续发言自动顺延，窗口内推进游标但不再触发分身，亦可在中控台手动 `resume_chat`）；分身 Worker 触发的审批与提问统一经 Bot 私信转交 Owner。
4. **Layer 4 · 管理中控台（`src/console/` + `client/`）**
   - 10 组资源化聚合 RPC（`console.snapshot`、`app.register`、`app.update`、`app.reconnect`、`app.health`、`user.auth`、`binding.list`、`binding.set`、`skill.manage`、`avatar.manage`）+ 4 大视图 JSX 前端（`AccessView` / `BotView` / `AvatarView` / `SkillsView`，esbuild 打包至 `client.js`），显式保存，不做多路高频轮询对抗草稿。

## 禁止回归的 10 项旧版冗余

- 不做群聊旁听内存滚动缓冲（Agent 按需调 `feishu_im(action="history")`）
- 不做 5 字段开关 + 8000 字上下文增强配置表单（固定 1 行来源头，规则归 Skills）
- 不做飞书聊天内 `/menu` 双草稿表单（聊天内仅留极简 `/new`、`/stop`、`/status`）
- 不做插件内存 `#batchQueue` 攒批队列（直接透传 DSH 原生 `session.prompt({ mode: 'queue' | 'steer' })`）
- 不做硬编码转人工关键词子串拦截（交由 `feishu-avatar` 技能语义判断）
- 不做流式卡片 10 分钟定时等待收尾轮询
- 不做多套并行流式降级与高频刷新（Bot 仅留原生 CardKit 2.0 + 纯文本兜底；分身走工具驱动 `feishu_im` 显式发信，不做魔术字与 UAT 伪流式）
- 不做全局常驻 `FEISHU_POLICY` 提示词
- 不做 20 页群成员全量 6 小时本地缓存
- 不做 5 秒定时 `status.json` 写盘、自造日志轮转与纯文本正则审批

## 演进边界

- 当前版本已完整落地单应用双身份（Bot + 个人分身主动工具 & 轻量被动值守）；**多应用实例支持（`AppRuntime[]`）** 延后至后续版本独立演进。

## 常用命令

```bash
npm install
npm run build:client
npm test
```
