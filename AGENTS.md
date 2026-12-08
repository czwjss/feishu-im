# feishu-im 开发指南

DeepSeek Harness（DSH）新一代飞书插件（npm `@czwjss/feishu-im`）。完整交互式架构设计文档见 [docs/architecture-design.html](./docs/architecture-design.html)。

## 四层架构与共享原语

1. **Layer 1 · 技能层（`skills/` + `src/skills/provider.js`）**
   - 接入 DSH 原生 `ctx.skills`，随包提供 3 个按工作流划分的高内聚技能（`feishu-im-reply`、`feishu-docs`、`feishu-workspace-ops`，`rank=600`，含 `references/` 深度手册），并监听 `~/.dsh/feishu-skills/`（`rank=350`，若启动后才创建目录会自动补挂 `fs.watch`）支持自定义扩展与同名覆盖。
   - 严禁向无关 DSH 会话常驻注入全局 System Prompt：仅向 `feishu-control` preset 会话注入控制面人设（`feishu-im:control-persona`，`order: 10`，返回 `CONTROL_PERSONA_PROMPT`）；单行来源头（`feishu-im:source`，`order: 120`）**仅**针对分身会话调用 `avatar.dispatcher.contextForSession(sid)`（遥控通道切入会话后直接使用目标会话原生上下文，零额外技能或 `<feishu_context>` 注入；入站引用消息直接作为内联 Markdown 引用拼入用户消息正文，Web 与飞书所见一致）。
2. **Layer 2 · 工具层（`src/tools/`）**
   - **4 个全局业务域工具**：`feishu_contact`、`feishu_im`、`feishu_docs`、`feishu_api`（全 21 域 OpenAPI 通用入口）：
     - 统一通过 `identity?: 'auto' | 'bot' | 'user'` 切换身份（禁止复制 Bot/User 镜像工具）；**`identity="auto"` 严格默认走个人身份 `'user'`（UAT），零静默回落 `'bot'`**，未授权时立即抛出 `FeishuError('auth', 'user_not_authorized', ...)` 并附可操作提示。
     - 保留显式 `identity="bot"`；`feishu_im(action="send", identity="bot")` 未指定目标时默认发往唯一管理员私信（`resolveAdminOpenId()`，未设置则抛 `missing_target`）。已移除 `autoGrantOwnerDrivePerm`（云文档 `create`/`upload` 不再自动赋权或返回 `autoGranted`）。
     - 在工具层按当前会话权限（`read-only`）统一拦截写操作；分身自动回合的出站与写操作统一接入 `guardAvatarOutbound` / `runWithAvatarOutboundGuard` 护栏（`feishu_im` 媒体上传前预检、覆盖 `user`/`bot` 转交卡与 `react`/`unreact`/`recall`、按 `chatId` 字典序串行化、`feishu_api` 对 `feishu_im` 已覆盖消息写路径返回 `use_feishu_im` 并对其余写消息路径接入护栏与自发追踪，挂起态下同步拦截 `feishu_docs`/`feishu_api` 非 IM 写操作及本地下载）。
     - 通过 `when: (ctx) => Boolean(core.configStore.app) && !checkControl(ctx?.agent)` 动态注册，并配运行时 `beforeExecute` 守卫（`tool_not_available_in_control_session`），在 `feishu-control` 会话中完全隐藏。
   - **1 个独占预设作用域控制面工具 `feishu_control`（`src/tools/control.js`）**：
     - 提供 **29 个 action**（8 个只读 `isConcurrencySafe: true` + 21 个写操作 `isConcurrencySafe: false` 接入 `assertWriteAllowed`，含 `session_list(includeBlank)`、`bridge_config` 的 `control*`/`clearControl*`/`rebuildControl` 与仅接受 `avatarDefault` 的 `skill_bind`），通过 `when: (ctx) => checkControl(ctx?.agent)` **仅在 `feishu-control` preset 会话中暴露**（未接入应用前在 Web 总控会话亦可用），配运行时 `control_preset_required` 守卫，**永远不对分身会话暴露**（`isControlAgent` 遇分身会话恒返回 `false`）。
     - `index.js` 监听 `ctx.on('agent/created', ...)`（兼容 `{ agent }` 载荷），对 `feishu-control` agent 调用 `agent.ctx.tools.restrict({ allow: ['feishu_control'] })`，彻底隔离宿主全局工具与第三方工具。
     - 复用 Layer 4 共享 `createControlService`，**严格排除** `app clear`、`appSecret`、`app.register`、`user revoke` 与 `user.auth`（此类高危操作仅限桌面端已鉴权中控台）；拒绝将 `feishu-control` 设为业务/分身 preset（`reserved_preset`）、拦截向总控会话递归发送 `prompt`（`self_prompt_blocked`）与归档总控会话；委托派发统一携带 `requestId: feishu-bridge-ctrl-<uuid>`。
   - 遵循 **DSH `0.2.2+` 工具输出契约**（`src/tools/contract.js`）：所有工具通过 `defineFeishuTool()` 声明 `output: { schema, render }`，经 `renderToolResult()` 剥离 `undefined` / `BigInt` 返回无损 JSON 对象，再由 `output.render` 投影为文本或 `{ type: 'image', attachment }`。
   - 错误统一结构化分类并按责任人分流（`99991672` 输出 `/page/launcher` 一键深链，`99991679` 引导增量 Device Flow，`429` 读取 `x-ogw-ratelimit-reset`，`user_not_authorized` 引导完成个人扫码授权）。
3. **Layer 3 · 统一内核与双通道对接（`src/core/` + `src/connectors/`）**
   - **共享原语（遥控桥接与分身共同复用）**：
     - `src/core/message-codec.js`：统一 @ 提及归一化、Card 2.0 Markdown 清理、图片格式嗅探、流读取、`post` 富文本 / 交互卡片拼装、CardKit 2.0 `json_card` 解包（含导出 `extractInteractiveCardText` / `stripCardImagePlaceholders` 与 `table`/`subtitle`/`div.extra` 提取、`fileKey` 返回）及引用消息自动拉取格式化（`fetchQuotedMessageSummary`）。
     - `src/connectors/worker-session.js`：统一 5 旋钮 Worker 配置归一化、独立优先级合并（遥控通道仅继承 `bridge`，分身仅继承 `avatar.worker`，**互不回退**）与 DSH Session 装配（`workspace / model / reasoningEffort / permissionPreset / agentPreset`），并在加载期与 `provisionWorkerSession(..., { allowControlPreset = false })` 拦截保留预设 `feishu-control`。
     - `src/connectors/turn-stream.js`：`TurnStreamManager` 基于 `requestId` 关联准入（`enqueue` / `admit` / `admitMirror` / `markUnbound`），防止中途 `/切换` 切换焦点时既有未镜像 Web 回合劫持排队桥接回合，维护多 step `\n\n` 分隔、`assistant/message` 兜底及取消清理。
   - **`src/core/`（`config.json` v2 + 单管理员 + 最小化租户权限）**：
     - `CONFIG_VERSION = 2` 彻底拆分为 3 个独立区块：`app`（`{ appId, brand, secretRef, botName, botOpenId, adminOpenId, connectedAt }`）、`bridge`（`{ enabled, busyMode, reactionEnabled, reactionEmoji, workspace, model, reasoningEffort, agentPreset, permissionPreset, controlWorkspace, controlTitle, controlModel, controlReasoningEffort }`）与顶层 `boundSkills`（仅 `{ avatarDefault }`，已移除 `bridgeDefault` 与 `chats` 映射，未接入应用前可预先编辑）。
     - 单管理员解析 `resolveAdmin()` / `resolveAdminOpenId()`：已授权 `user_auth` 优先，其次手动回退 `app.adminOpenId`，否则 `none`；扫码注册自动从 `user_info.open_id` 预填 `adminOpenId`（同应用升级权限时保留已有手动值）。
     - 直接复用 `@larksuiteoapi/node-sdk` 的 `registerApp()`；在线同步官方 `open.feishu.cn/lark-cli/apis/scopes.json`（失败回退 `src/core/scopes-snapshot.json`）。Bot 权限清单严格收敛为 **`BOT_MINIMAL_TENANT_SCOPES`（9 项核心租户权限）+ 1 个事件（`im.message.receive_v1`）+ 1 个回调（`card.action.trigger`）**（`all`/`core`/`min` 档位一致），个人身份（UAT）保持官方全 **21 域**。
     - `FeishuCoreClient` 默认身份严格为 `'user'`（无静默回落 `'bot'`）；UAT 刷新加互斥锁、双检且脱离上游 `AbortSignal` 完成落盘。
   - **遥控桥接通道（`bot-channel.js` + `session-router.js` + `control-preset.js` + `turn-stream.js` + `interactions.js` + `reaction.js`）**：
     - `control-preset.js`：向 `ctx.agentPresets` 注册零插件独占 `feishu-control` preset（`plugins: []`、`order: 99`，规避外部插件 `baseUrl` 解析风险），导出同步释放器 `registerControlPreset`、`CONTROL_PERSONA_PROMPT` 与非抛错守卫 `isControlAgent`。
     - `session-router.js`（`BridgeRouter` + `bridge-state.json`）：取代多会话 `bindings.json`，持久化单管理员焦点状态（`adminChatId` / `controlSessionId` / `activeSessionId` / `activeSessionTitle`），提供串行单例 `ensureControlSession`（支持自定义 `controlWorkspace`/`controlTitle`/`controlModel`/`controlReasoningEffort`，严格按 **显式参数 → `control*` → DSH 默认** 解析，**零回退 `bridge.*` 业务模板**，`agentPreset` 固定 `feishu-control`）、`focusSession` / `focusControl`、`createBusinessSession`（禁止 `feishu-control`，仅合并 `configStore.bridge`）、会话归档焦点自动回退总控、`onStateChange`，以及共享空白会话过滤原语 `extractRawSessionTitle` / `isBlankSession`（`sessionListMetadata.blank === false` 直接视为非空白）/ `filterVisibleSessions`（默认隐藏空白未命名会话，始终保护总控、焦点、分身与运行中会话）。已移除 `contextForSession` 等桥接提示词注入方法。
     - `bot-channel.js`（`BotConnector`）：基于 SDK 原生 `createLarkChannel({ chatQueue: false, includeRawEvent: true })`（禁用 SDK 串行队列以保证 `/停止` 与 `busyMode: 'steer'` 实时生效），卡片点击通过 `channel.on('cardAction', ...)` 挂载并严格校验 `operator.openId === adminOpenId`。**单管理员 P2P fail-closed 门禁**：未设管理员或 `bridge.enabled === false` 时 `dmMode: 'disabled'`；启用时 `dmMode: 'allowlist'` + `[adminOpenId]`，丢弃全部群聊、机器人及非管理员私聊消息。
     - 内置中文直通斜杠命令（兼容中文输入法全角 `／`：`/总控`、`/会话 [关键词|全部]`、`/切换 <序号|ID|前缀|总控>`、`/新建 [标题]`、`/停止`、`/分身`，`/状态`、`/设置`、`/模型` 统一打开 `会话管理` 面板；菜单卡片不引用触发消息，已移除旧英文命令与飞书分身文本子命令）：收敛为 **双顶层 Tab + 双对称子视图 Card 2.0 面板**（统一标题 `{botName} · {类型}`，无副标题与冗余成功提示，无单独「刷新」按钮，点击当前高亮 Tab 原地刷新）：
       - `会话管理`（`/会话`）：顶栏 `[工作区][当前会话名][N 个]` 标签，4 行对齐表单（模型/思考强度/权限档位下拉 + 等宽 `会话控制` 按钮行含 `+ 新建会话`、繁忙模式、处理中表情、非总控 `计划` 与 `回总控`、运行中 `停止`），下方 8 条/页单行交替底色（`blue-50`/`grey-50`）会话列表（不显示会话 ID、工作区紧跟 `<text_tag>`）；子视图 `新建会话`（`/新建` 或 `+ 新建会话`）支持工作区/模型/思考强度/权限/预设配置与内联标题表单创建。
       - `分身管理`（`/分身`）：4 列 KPI 条、4 列等宽顶部控制行（`+ 添加群聊`、分身开关、私聊开关、立即轮询，有挂起时附 `全部恢复`）、筛选 Tab（`全部`/`群聊`/`私聊`/`已挂起`/`本人发起`）、8 条/页单行交替底色列表（完整 `MM/DD HH:mm:ss` 时间标签）；子视图 `添加关注群` 支持搜索、模式选择（`仅@我`/`关键词`/`全量`）与原地添加/移除。
       - **全部交互式 Card 2.0**（菜单面板及待处理/已处理审批与提问卡片）均附带 `关闭` 按钮（优先 `im.v1.message.delete` 撤回，失败回退紧凑灰卡 `buildClosedCard`），全局仅保留单张活跃菜单卡（`#activeMenuCard`），发新菜单卡自动撤回上一张；`cardAction` 立即返回让 SDK 先回 WS `{ code: 200 }` ACK，按 `messageId` 串行队列延迟 `CARD_PATCH_AFTER_ACK_MS`（200ms）执行 `updateCard`/`delete`，所有按钮/下拉 `value` 前置单调短 nonce `n` 规避 SDK 5 分钟 `seenCache` 去重。焦点会话被删除时，总控会话自动透明重建，业务会话切回总控并通知管理员。
     - **按发起端分流的焦点会话输出**：飞书侧发起的回合（`feishu-bridge-*`、飞书触发的 `feishu-bridge-ctrl-*`、焦点分身懒启动 `feishu-avatar-*`）在 Web 与飞书**双端输出**并将审批/提问卡片推至飞书；Web 端发起的回合（直接 Web 输入、Web 重试、Web 触发的 `feishu-bridge-ctrl-*`）**仅在 Web 端输出**（零飞书镜像，标记槽位 `unbound` 不劫持排队桥接回合，且不向飞书推审批/提问）；非焦点会话静默抑制，中途切换焦点时旧回合附 `**[title]**` 标题收尾。
     - **`AdminNotifier` 解耦**（`bot.asAdminNotifier()`）：离线时 `isOnline: false`、`sendCard` 返回 `null`；挂起态分身自动回合在检查 `#channel` **之前**即自动拒绝审批与提问（并同步取消已发卡片），其余离线审批/提问平滑交回 `next()` 由桌面端处理；在线时通过 **CardKit 2.0 流式卡片**（30KB 自动翻卡 + 单级纯文本兜底）与 3s 同步审批/表单提问卡片直推管理员私信；表情反馈采用无状态 Per-Turn `try/finally`（`reaction.js`）；入站引用回复自动按 `card_msg_content_type=raw_card_content` 拉取并解包 CardKit 2.0 正文。
   - **个人分身值守（`avatar-poller.js` + `avatar-dispatcher.js` + `avatar-store.js`）**：
     - **与遥控通道完全解耦**：独立 5 旋钮默认 Worker（单聊覆盖 → `avatar.worker`，**零 `app`/`bridge` 回退**；加载期静默剥离、写入期拒绝 `feishu-control`）与独立顶层 `boundSkills.avatarDefault`（无每会话技能覆盖）。
     - 轮询器采用 `ByActiveTimeDesc` Rank-Diff + Top-3 热检测、关注群每轮巡检（`WARM_GROUP_STRIDE = 1`）、**3 路有界并发**（`POLL_CONCURRENCY = 3`，命中 `429` 立即 `AbortController` 熔断并写入 `#backoffUntil`）、3 页补追分页、严格过滤人类私聊（自动识别隔离未返回 `p2p_target_type` 的机器人私聊并持久化 `botP2pIds`，上限 200）、`#isReplyToOwner` 本轮 `rawItems` 内存 Map 优先命中、3 分钟/100 批免打扰增量缓存、惰性持久化与内存遥测（静默轮询 0 次写盘）；去重窗口 `AVATAR_MAX_RECENT_IDS = 250` + 同毫秒边界 `cursorIds`（上限 100）；每会话 `withChatLock` + Delta 原子合并防竞态覆盖，`#pollChat` 在 HTTP 返回后重算 `effectiveFloor` 与受管配置校验。
     - 派发器默认 5s 防抖 / 60s 最大等待（含失败指数退避重试与删除 Session 自动重建），派发前 `preflightChat` 在退避/网络异常时保留 `pending` 延迟重调度，发信前 `checkSendAllowed` 瞬时非退避错误重试 1 次后 **fail-closed**（`preflight_unavailable`）；首次新会话 / 归档与 `session/not-found` 重建会话、以及解除挂起后的首次派发，均自动拉取最近 **20 条**消息拼装 `<recent_chat_context>` 只读背景块（排除当前 `pending` 批次、标注 `[主人]` / `[挂起期间]`，明确不重复回复）。**出站严格工具驱动**（无 `[NO_REPLY]` / `[REPLY]` 魔术字、无 UAT 伪流式卡片状态机）：需要回复时由 Agent 显式调 `feishu_im(action="send", identity="user", ...)`（默认发 Card 2.0 卡片，未传 `idempotencyKey` 时自动生成幂等 `uuid`），无需回复时不调发信工具即静默结束；自动回写 `recentSelfIds` 与结构化超时指纹（`msgType` + 卡片/文本 `snippet` + `imageKeys`/`fileKey`，空指纹保守 `return false` 绝不通配放行）。
     - **本人接管显式挂起（单会话 `chatId` 粒度）**：轮询或 `preflightChat` 检测到本人亲自发言时**立即挂起该会话**（清空未派发 `pending`、彻底停止轮询，并拆分 `suspendReason`：中途接管 `owner_takeover` 与手动挂起 `manual` 计入 `suspendedCount` 提醒且休眠清理永久豁免；从未有分身介入的 P2P 主动开聊记为 `owner_initiated`，不计入提醒徽标，掉出 Top-30 且 >14 天不活跃可自动清理）。**不打断**正在运行的回合，仅收敛自动回合副作用：撤销尚未开始的排队 `feishu-avatar-*` 批次（`HarnessAdapter.removeQueuedPrompts`）、拦截出站消息/转交卡/写操作/下载，并通过 `AdminNotifier` 自动拒绝挂起态自动回合的审批与提问（`interactions.js` 同步取消已发卡片）；**仅 `feishu-avatar-*` 视为自动回合**，Web 输入以及通过遥控通道发出的 `feishu-bridge-*` / `feishu-bridge-ctrl-*` 均归入 `#manualTurns` 手动指令（及 `retry` 继承的 `lastTurnWasManual`），挂起态不受拦。挂起/恢复均经 `withChatLock` 串行化并校验 `isChatConfigured`（未受管返回 `not_configured`）；解除挂起时拉取飞书服务端最新 1 条消息锚定 `cursorMs` / `resumedAt` / `cursorIds`（失败回退本地 `now`）并记录 `pendingContextSync`，可通过中控台（`resume_all` 默认仅恢复 `owner_takeover`/`manual`）、遥控通道 `/分身` 指令或 DSH 会话窗口（输入框上方 Dock 横幅、顶栏状态胶囊、`/avatar resume` 命令）操作，经客户端 `command/executed` 事件与 `GET /api/feishu-im/events` SSE 实时同步 UI。
4. **Layer 4 · 管理中控台（`src/console/` + `client/`）**
   - **9 组**资源化聚合 RPC（`console.snapshot`、`app.register`、`app.update`、`app.reconnect`、`app.health`、`user.auth`、`bridge.manage`[含 `control*`/`rebuildControl`]、`skill.manage`、`avatar.manage`，已移除旧 `binding.list`/`binding.set`）+ 共享 **`createControlService`**（33 个方法，供中控台 RPC 与 `feishu_control` 复用，严格排除 `clearApp` / `revokeUserAuth`）。
   - 双通道惰性订阅 SSE 推送端点（`GET /api/feishu-im/events`，同时广播 `event: avatar` 与 `event: bridge`，仅在已确认分身会话或中控台可见时开启；`event: bridge` 仅刷新中控台而不触发会话窗口 `session_status` RPC；非分身会话 0 SSE、0 focus 轮询，早失败 3 次优雅降级至 30s 兜底）。
   - 4 大视图 JSX 前端（`AccessView`「接入」/ `BotView`「遥控通道」[合并为 2 张卡片：总控中心含管理员回退 ID 与 3 个独立分区——`总控会话`（固定 `feishu-control`，直落 DSH 默认）、`通道交互`、默认折叠的`新建业务会话默认模板`——统一保存 + 会话切换器默认隐藏空白会话] / `AvatarView`「分身」/ `SkillsView`「技能工坊」[仅配置 `个人分身默认技能`]，esbuild 打包至 `client.js`），显式保存，不做多路高频轮询对抗草稿。

## 禁止回归的 10 项旧版冗余

- 不做群聊旁听内存滚动缓冲（Agent 按需调 `feishu_im(action="history")`）
- 不做 5 字段开关 + 8000 字上下文增强配置表单（固定 1 行来源头，规则归 Skills）
- 不做飞书聊天内重型 `/menu` 双草稿表单（单管理员私聊仅保留中文轻量直通指令：`/总控`、`/会话`、`/切换`、`/新建`、`/停止`、`/分身` 及 `/状态`/`/设置`/`/模型` 快捷别名，兼容全角 `／`，配套双 Tab 单活 Card 2.0 交互卡片与自动撤回旧卡）
- 不做插件内存 `#batchQueue` 攒批队列（直接透传 DSH 原生 `session.prompt({ mode: 'queue' | 'steer' })`）
- 不做硬编码转人工关键词子串拦截（交由 `feishu-im-reply` 技能语义判断）
- 不做流式卡片 10 分钟定时等待收尾轮询
- 不做多套并行流式降级与高频刷新（遥控通道仅留原生 CardKit 2.0 + 纯文本兜底；分身走工具驱动 `feishu_im` 显式发信，不做魔术字与 UAT 伪流式）
- 不做全局常驻 `FEISHU_POLICY` 提示词
- 不做 20 页群成员全量 6 小时本地缓存
- 不做 5 秒定时 `status.json` 写盘、自造日志轮转与纯文本正则审批

## 演进边界

- 当前版本已完整落地单应用双身份（单管理员飞书私聊遥控桥接 + `feishu-control` 独占总控 + UAT 优先业务工具 + 独立个人分身被动值守）；**多应用实例支持（`AppRuntime[]`）** 延后至后续版本独立演进。

## 常用命令

```bash
npm install
npm run build:client
npm test
```
