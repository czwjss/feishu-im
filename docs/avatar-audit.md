# 飞书个人分身（Avatar）流程审核与优化方案

> [!NOTE]
> **历史归档快照（2026-12-07）**：本文档记录早期审计与优化过程，部分实现细节已被后续重构取代；当前运行时基线请以 [avatar-workflow.html](./avatar-workflow.html) 为准。

> **审核日期**：2026-12-07  
> **代码基线**：`main`（`f71e947` + 本地「显式挂起 · 无定时静默」与全量审核修复工作区）  
> **配套流程图**：[avatar-workflow.html](./avatar-workflow.html)  
> **状态**：**已完成落地**（P0-1 按决策移除；D3 刻意保留单会话群挂起；其余 P0-2、P1-1~P1-3、P2-1~P2-5、D1/D2/D4/D5 均已实现并补齐单测）

## 总览

当前分身架构的主干方向合理：受限于飞书 OpenAPI 未提供个人账号私聊的长连接事件推送，P2P 采用 `ByActiveTimeDesc` Rank-Diff 轮询 + 惰性持久化 + `withChatLock` Delta 合并 + 工具驱动出站 + 显式二态挂起，整体复杂度受控。

逐行核查源码后，共识别出 **10 项代码缺陷/边界问题**（2 项 P0、3 项 P1、5 项 P2）与 **5 项架构/产品设计改进点**。

| 类别 | 数量 | 处理结果 |
| --- | --- | --- |
| **P0 · 功能失效 / 漏判接管** | 2 | **P0-1 已移除**（彻底删除群聊 Bot WS 300ms 唤醒，改由 `WARM_GROUP_STRIDE = 1` + 3 路并发每轮巡检）；**P0-2 已修复**（卡片/图片/文件结构化指纹 + 自动 `uuid` + 空指纹保守 `false`） |
| **P1 · 竞态 / 护栏旁路 / 盲区放行** | 3 | **全部已修复**（`withChatLock` + 服务端锚点；统一 `runWithAvatarOutboundGuard` + `feishu_api` 接入；`preflightChat` fail-closed 与延迟重调度） |
| **P2 · 边界缺陷与清理** | 5 | **全部已修复**（非分身 0 focus RPC；`configured` 受管校验；`retry` 继承手动态；`force` flush 复用 `resumeChat`；去重窗口 250 + `cursorIds` + 注释清理） |
| **设计演进（体验 / 成本）** | 5 | **D1/D2/D4/D5 已落地**；**D3 刻意保留**单会话 `chatId` 级群挂起（不引入 `takeoverScope`） |

---

## 一、已确认的代码缺陷与竞态

### 【P0-1】群聊 Bot WS 300ms 唤醒（已按决策彻底移除）

- **状态**：`[x] 已移除`（按用户决策删除群聊 Bot WS 300ms 唤醒机制，**不**添加 `channel.on('reject')` 唤醒监听）
- **原根因**：`@larksuiteoapi/node-sdk` 内部的 `SafetyPipeline` 会在触发 `'message'` 之前执行 `PolicyGate.evaluateGroup`（`requireMention: true`），未 `@机器人` 的群消息不会触发 `'message'`，且额外耦合 Bot 群全量消息权限与去抖定时器。
- **落地变更**：
  1. 彻底删除 `avatar-poller.js` 中的 `GROUP_WAKE_COALESCE_MS`、`#groupWakeTimers`、`#clearGroupWake` 与 `notifyGroupActivity`。
  2. 删除 `src/connectors/index.js` 与 `src/connectors/bot-channel.js` 中的 `onGroupActivity` / `#onGroupActivity` 接线及调用点，并移除 `test/connectors.test.mjs` 中的旧唤醒断言（新增断言确认未挂载 `reject` 监听）。
  3. 配合 D5 将 `WARM_GROUP_STRIDE` 调整为 **`1`**（所有非免打扰关注群每轮经 3 路有界并发巡检）。

---

### 【P0-2】自定义卡片 / 图片 / 文件超时后，60 秒内漏判真实接管

- **状态**：`[x] 已修复`
- **位置**：
  - [message-codec.js](../src/core/message-codec.js)（导出 `extractInteractiveCardText`、`stripCardImagePlaceholders`，`collectCardText` 补齐 `table`/`subtitle`/`div.extra`/`i18n_elements` 与环/深度保护，`extractMessageContent` 新增 `fileKey`）
  - [im.js](../src/tools/im.js)（结构化指纹 + 自动 `uuid`）
  - [avatar-poller.js](../src/connectors/avatar-poller.js)（结构化 `{ createTimeMs, msgType, text, imageKey, imageKeys, fileKey }` 传入 `consumeAmbiguousSelfSend`）
  - [avatar-dispatcher.js](../src/connectors/avatar-dispatcher.js)（`recordAmbiguousSelfSend` / `consumeAmbiguousSelfSend`）
- **落地变更**：
  1. 自定义 `args.card` 复用 `extractInteractiveCardText(cardObj, '', ...)` + `stripCardImagePlaceholders` 提取纯文本（纯图卡片输出 `text: ''` + `imageKeys`，空卡片不回退原始 JSON）。
  2. `image` / `file` 发送及轮询均记录 `msgType` 与 `imageKey`/`imageKeys`/`fileKey`（`text: ''`，避免 `[图片]` 占位符误匹配）。
  3. `feishu_im(action="send")` 未显式传 `idempotencyKey` 时，对 `message.create` 与 `message.reply` 默认自动生成 `randomUUID()`（≤50 字符；`interactive → post` 回退使用 `${uuid.slice(0, 45)}-post`）。
  4. `recordAmbiguousSelfSend` 丢弃 `snippet` 与媒体 key 均为空的指纹，`consumeAmbiguousSelfSend` 保守 **`return false`**（并加入短文本防误匹配阈值 `Math.min(e.snippet.length, 16)`）。

---

### 【P1-1】`suspendChat` / `resumeChat` 未走 `withChatLock`，且 `resumedAt` 受时钟偏差影响

- **状态**：`[x] 已修复`
- **位置**：[avatar-poller.js](../src/connectors/avatar-poller.js)
- **落地变更**：
  1. `suspendChat`、`resumeChat`、`resumeAllSuspended`（3 路并发逐会话加锁）、`addGroup`、`removeGroup` 统一通过 `this.#store.withChatLock(chatId, ...)` 串行化；`suspendChat` 不再用本地 `now` 覆盖 `cursorMs`。
  2. `#pollChat` 在 `#fetchChatMessagesSince` 返回后重读实时配置与 `live.resumedAt`，重新计算 `effectiveFloor = Math.max(target.floorMs ?? 0, live?.resumedAt ?? 0)`（若期间群被移除或关闭 `directEnabled` 则中止落盘）。
  3. `resumeChat(target, { preservePending = false })` 主动拉取 1 条最新消息（`GET /open-apis/im/v1/messages?sort_type=ByCreateTimeDesc&page_size=1`），以其服务端 `create_time` 与 `message_id` 锚定 `cursorMs` / `resumedAt` / `recentIds` / `cursorIds`；请求失败、无消息、未授权或退避时降级到本地 `now`。

---

### 【P1-2】发信护栏存在 4 处旁路与顺序瑕疵

- **状态**：`[x] 已修复`
- **位置**：
  - [avatar-dispatcher.js](../src/connectors/avatar-dispatcher.js)（`isAvatarAutoTurn`、`guardAvatarOutbound`、`runWithAvatarOutboundGuard`、`#outboundChains`）
  - [im.js](../src/tools/im.js)（上传前预检、`bot` 转交卡、`react`/`unreact`/`recall`、`openId` P2P 解析）
  - [raw-api.js](../src/tools/raw-api.js)（IM 消息写路径 Option A 拦截与护栏接入）
- **落地变更**：
  1. 抽离 `guardAvatarOutbound(session, { targetChatId, preflight })` 与 `runWithAvatarOutboundGuard(...)`，在 `feishu_im.send` **上传图片/文件之前**执行预检（上传在 `beginSelfSend` 外执行，入锁后再次复查防上传期间被接管）。
  2. 分身自动回合（`isAvatarSession && !isManualTurn`）同时校验**源会话 `sourceChatId`** 与目标 `targetChatId`（未解析的 `openId`/`email` 不再污染 `sourceChatId` 的自发追踪），覆盖 `identity="user"`、`identity="bot"` 转交卡以及 `react` / `unreact` / `recall`。
  3. 使用独立于 `store.withChatLock` 的 per-`chatId` `#outboundChains`（多会话按字典序加锁防 AB/BA 死锁），串行化 `checkSendAllowed + send + recordSelfMessage`。
  4. `feishu_api` 落地 Option A：规范化/解码路径后，`/open-apis/im/v1/messages/reactions/batch_query` 归入只读白名单；分身自动回合对 `feishu_im` 已覆盖路径（`POST /messages`、`.../reply`、`DELETE /messages/:id`、`.../reactions*`）返回 `blocked: true, reason: 'use_feishu_im'`，对其余 IM 消息写路径接入 `runWithAvatarOutboundGuard`；手动回合及允许的 `user` 造消息调用均记录 `beginSelfSend` / `recordSelfMessage` / 结构化 `recordAmbiguousSelfSend`。

---

### 【P1-3】`preflightChat` 在 429 限流或网络抖动时 Fail-Open（静默放行）

- **状态**：`[x] 已修复`
- **位置**：[avatar-poller.js](../src/connectors/avatar-poller.js)、[avatar-dispatcher.js](../src/connectors/avatar-dispatcher.js)
- **落地变更**：
  1. `preflightChat` 永不抛错，返回结构化 `status: 'ok' | 'skipped' | 'backoff' | 'error'`（含 `backoffUntil` / `retryAfterMs` 与 `lastSuccessPollAt`）。
  2. **派发前（`#dispatchOnce`）**：`backoff` 时保留 `pending` 并按 `clamp(retryAfterMs, 1s, 300s)` 重调度（不消耗 `#retryAttempts`）；`error` 时保留 `pending` 走有界指数退避。
  3. **发信前（`checkSendAllowed`）**：先查本地 `suspendedAt` 与水位线；`backoff`/429 不重试直接 **fail-closed**；瞬时非退避错误快速重试 1 次，仍失败则返回 `{ allowed: false, reason: 'preflight_unavailable', retryAfterMs?, detail? }`（`not_monitored` 目标放行跨会话发信）。

---

### 【P2】其他边界缺陷与文档清理

| 编号 | 状态 | 位置 | 问题描述 | 落地修复 |
| --- | --- | --- | --- | --- |
| **P2-1** | `[x]` | [AvatarSessionControls.jsx](../client/AvatarSessionControls.jsx) | `window.focus` / `visibilitychange` 触发 `refreshActiveSessions()` 时未过滤非分身会话 | `refreshActiveSessions()` 与 `invalidateAll()` 仅刷新 `isAvatarSession === true` 的会话；`subscribe()` 对已知非分身会话仅首次 mount 查询一次（首次失败无缓存时仍重试） |
| **P2-2** | `[x]` | [avatar-store.js](../src/connectors/avatar-store.js)、[avatar-poller.js](../src/connectors/avatar-poller.js)、[index.js](../index.js)、[rpc.js](../src/console/rpc.js)、[AvatarSessionControls.jsx](../client/AvatarSessionControls.jsx) | 已移除群保留 `sessionId` 导致 `/avatar pause` 产生幽灵挂起态与 Dock 横幅 | 新增 `isChatConfigured(chatId)`；`suspendChat` 与 `resumeChat` 均拒绝未受管会话（`err.code = 'not_configured'`）；`sessionStatus` 返回 `configured`；`/avatar` 命令拦截未受管 `pause`/`resume`；Dock 在 `configured === false` 时返回 `null`，顶栏胶囊对已移除群返回 `null`、对关闭的 P2P 显示禁用 `分身未开启` |
| **P2-3** | `[x]` | [avatar-dispatcher.js](../src/connectors/avatar-dispatcher.js) | `source.kind === 'retry'` 一律清空 `#manualTurns` | `#manualTurns` 与有界 `#lastTurnWasManual` 改按 `session.id` 索引；`retry` 时校验 owner principal 并继承 `#lastTurnWasManual`（重启后回退倒序扫描 `session.snapshotEvents()`） |
| **P2-4** | `[x]` | [avatar-dispatcher.js](../src/connectors/avatar-dispatcher.js)、[avatar-poller.js](../src/connectors/avatar-poller.js) | `flush(chatId, { force: true })` 仅清 `suspendedAt`/`suspendReason` | `pending.length === 0` 时 no-op；有待发批次且已挂起时统一调用 `resumeChat(chatId, { preservePending: true })` |
| **P2-5** | `[x]` | [avatar-store.js](../src/connectors/avatar-store.js)、[avatar-poller.js](../src/connectors/avatar-poller.js)、[avatar-dispatcher.js](../src/connectors/avatar-dispatcher.js)、[im.js](../src/tools/im.js) | `AVATAR_MAX_RECENT_IDS = 100` 小于单轮拉取上限 150，且遗留旧注释 | 提升 `AVATAR_MAX_RECENT_IDS = 250`，新增同毫秒边界 `cursorIds`（上限 100）；清理 `takeoverUntil` 与 `default post md` 过期注释 |

---

## 二、架构与产品设计改进点

### 【D1】首次建会话与恢复监听后的“上下文同步”

- **状态**：`[x] 已落地`
- **落地变更**：
  - `UserAvatarPoller.fetchRecentMessages(chatId, { limit = 20, fromMs, toMs, excludeIds })` 按 `ByCreateTimeDesc` 拉取并过滤 `deleted`/`system`/`excludeIds`，返回按时间升序排列的 `{ ok, messages, error?, rateLimited? }`。
  - **覆盖两类场景**：(a) **首次新会话 / 归档会话 / `session/not-found` → `forceNew` 重建会话**；(b) **解除挂起后的首次派发**（`resumeChat` 写入 `pendingContextSync: { reason: 'resume', fromMs, toMs }`，派发时拉取最新 20 条而非仅限 `fromMs` 窄窗，并对 `[fromMs, toMs]` 区间标注 `[挂起期间]`、本人消息标注 `[主人]`）。两者同时命中时仅注入一次。
  - 拼装 `<recent_chat_context>` 只读前置块（单条限 500 字、总块限 10,000 字保留最新、转义闭合标签，明确指令勿重复回复）；仅当 `prompt()` 成功且 `fetchRecentMessages` 返回 `ok: true` 时清除 `pendingContextSync`，拉取失败记录告警但不阻塞派发。

### 【D2】拆分「主动发起新私聊（`owner_initiated`）」与「中途接管（`owner_takeover`）」

- **状态**：`[x] 已落地`
- **落地变更**：
  - P2P 中当本人发言且 `!live?.sessionId && !live?.pending?.length && addedPending.length === 0` 时写入 `suspendReason: 'owner_initiated'`；否则（同批对方先发言、已有会话/待发批次、或任意群聊）写入 `'owner_takeover'`。
  - `status()` 返回 `suspendedCount`（**仅**计 `owner_takeover + manual`，彻底排除 `owner_initiated`）、`takeoverCount`、`manualSuspendedCount`、`ownerInitiatedCount`。
  - `resumeAllSuspended({ includeOwnerInitiated = false })` 默认仅恢复 `owner_takeover` 与 `manual`（且跳过未受管会话）。
  - `#pruneDormantP2pStates` 允许清理掉出 Top-30 且超过 **14 天**不活跃（或 `MAX_P2P_STATE_ENTRIES = 100` 溢出）的 `owner_initiated` 记录；`owner_takeover` 与 `manual` 仍永久保护。
  - 中控台 `App.jsx` 顶栏徽标不受 `owner_initiated` 膨胀；`AvatarView.jsx` 提供独立「本人发起 (N)」筛选标签、中性灰芯片（`未接入 · 本人发起`）与柔和 `开启监听` 按钮；Dock / 顶栏胶囊与 `/avatar status` 同步区分展示。

### 【D3】群聊挂起粒度（刻意保留单会话 `chatId` 级）

- **状态**：`[x] 按决策保留现状`（**不**引入 `takeoverScope`）
- **决策说明**：群聊与私聊统一维持 `chatId` 级显式挂起与恢复，保持心智模型简单、避免多话题/批次状态机膨胀。代码与 UI 均不包含 `takeoverScope`。

### 【D4】不 `cancel` 运行中回合时的外部副作用收敛

- **状态**：`[x] 已落地`
- **落地变更**：
  1. 挂起时通过 `dispatcher.onChatSuspended(chatId)`（在 `withChatLock` 外调用）触发：`HarnessAdapter.removeQueuedPrompts(sessionId, { rpcIdPrefix: 'feishu-avatar-' })` 仅移除活跃 `agent.inbox` 中尚未开始的自动排队批次（绝不冷激活空闲会话、不取消运行中 turn、不删主人手动队列）；`InteractionController.dismissSession(sessionId)` 自动结束已发出的待处理审批/提问并回写飞书卡片为「已自动取消（分身已挂起）」。
  2. `BotConnector.handleApproval`（返回 `'rejected'`）与 `handleQuestion`（拒绝 `ASK_ABORTED`）对挂起态自动回合在 `#channel` / `next()` 之前短路，不再向主人飞书弹审批/提问卡片；手动回合不受影响。
  3. 非 IM 写操作与本地下载（`feishu_docs` 全部写操作 + `download`、`feishu_api` 非 IM 写、`feishu_im.download_file`）在挂起态自动回合内复用 `guardAvatarOutbound(session, { preflight: false })` 拦截（0 额外 IM QPS，保留只读权限错误优先级，读操作与手动回合放行）。

### 【D5】轮询吞吐、缓存持久化与 UI 实时同步

- **状态**：`[x] 已落地`
- **落地变更**：
  1. `pollOnce` 改为 **3 路有界并发**（`POLL_CONCURRENCY = 3`）+ 共享 `AbortController`，任意请求命中 429 立即熔断终止剩余任务并写入 `#backoffUntil`（抑制次生 `AbortError` 遥测）；关注群 `WARM_GROUP_STRIDE = 1` 每轮巡检。
  2. `#isReplyToOwner` 优先查本轮 `rawItems` 内存 Map（`msgId -> senderId`），未命中再查 `#parentSenderCache` / 调 API，且不再吞掉 429/abort。
  3. `#botP2pCache` 启动时从 `avatar-state.json` 的 `botP2pIds`（上限 200）恢复，仅当本轮有新增脏标记时在周期末写盘一次（静默轮询仍 0 次写盘）。
  4. **即时 UI 同步**：`UserAvatarPoller.onStateChange` + `installConsoleEvents` 注册受 DSH 鉴权保护的 `GET /api/feishu-im/events` 惰性 SSE 端点（立即 flush `: connected`、25s `.unref()` 心跳、上限 32 连接、unload 全量关闭）；客户端同时监听 Cordis `command/executed`（`name === 'avatar'`）与 `connection/reset` 事件，仅在可见且存在已确认分身会话或中控台挂载时开启 1 条共享 `EventSource('api/feishu-im/events')`（非分身会话 0 SSE），SSE 在线时暂停 30s 轮询，早失败 3 次优雅降级至 30s 兜底；中控台 250ms 防抖仅局部 patch `snapshot.avatar`，不闪烁 loading、不覆盖未保存草稿。

---

## 三、分阶段落地清单（Roadmap）

### 第一批 · 必修正确性
- [x] **P0-1**：按决策**彻底移除**群聊 Bot WS 300ms 唤醒（不加 `reject` 监听，改由 `WARM_GROUP_STRIDE = 1` 每轮并发巡检）
- [x] **P0-2**：修复空 `snippet` 无条件放行（提取 `card` 文本与 `table`/`subtitle`/`div.extra`、匹配 `imageKeys`/`fileKey`、自动生成幂等 `uuid`、空指纹保守 `return false`）
- [x] **P1-1**：`suspendChat` / `resumeChat` / `resumeAllSuspended` / `addGroup` / `removeGroup` 加 `withChatLock` + await 后重算 `effectiveFloor` + `resumeChat` 使用飞书服务端最新消息锚点
- [x] **P1-2**：统一 `guardAvatarOutbound` / `runWithAvatarOutboundGuard` 并前移至上传前，覆盖 `bot` 转交卡、`react`/`unreact`/`recall`、源会话校验、独立 `#outboundChains` 字典序串行化与 `feishu_api` Option A
- [x] **P1-3**：`preflightChat` 结构化返回并在 429 / 网络失败时改为延迟重调度（派发前）与 fail-closed（发信前）

### 第二批 · 核心体验升级
- [x] **D1**：首次/重建会话及恢复监听后首轮派发自动注入最近 20 条只读上下文（`<recent_chat_context>`）
- [x] **D2**：拆分 `owner_initiated` 与 `owner_takeover`/`manual`，排除红点膨胀、支持独立筛选与 >14 天惰性清理
- [x] **D3**：按决策**刻意保留**单会话 `chatId` 级群挂起（不引入 `takeoverScope`）

### 第三批 · 性能、边界与同步收敛
- [x] **D4**：挂起时自动拒绝/撤销自动回合审批与提问弹窗、移除未开始的 `feishu-avatar-*` 排队批次、拦截非 IM 写操作与下载
- [x] **D5**：3 路有界并发轮询、`#isReplyToOwner` 本轮内存命中、`botP2pIds` 持久化、`command/executed` + SSE `/api/feishu-im/events` 即时同步 UI
- [x] **P2-1 ~ P2-5**：修复普通会话 `focus` 冗余 RPC、已移除群 `/avatar pause` 与幽灵 Dock、手动指令 Retry 误拦、`force` flush 统一复用 `resumeChat`、提升 `AVATAR_MAX_RECENT_IDS = 250` + `cursorIds` 及清理过期注释

---

## 四、刻意保留的设计决策（暂不推翻）

1. **P2P 走 `ByActiveTimeDesc` Rank-Diff 轮询**：飞书 OpenAPI 当前不提供个人账号私聊收消息的长连接推送，仅企业机器人有事件订阅；在平台限制下，Rank-Diff + Top-3 零跳过 + 惰性落盘是最省 QPS 且低延迟的方案。
2. **显式二态挂起（无定时静默）**：已按确认决策彻底移除 `ownerCooldownMs` / `ownerTakeoverUntil` / `deferredUntil`，避免"主人还在沟通时定时器提前到期插嘴"。
3. **默认不强杀运行中 Turn**：保留正在推理的回合正常收尾（仅收敛对外发信与弹窗等副作用），避免打断上下文或产生半截工具状态。
4. **仅在 DSH 会话窗口内呈现挂起态**：不向飞书 Bot 私信主动推送"已挂起"通知卡片，避免打扰；通过 `command/executed` 与 `/api/feishu-im/events` SSE 毫秒级同步 DSH Dock、顶栏胶囊与中控台。
5. **群聊保持单会话 `chatId` 级挂起（D3）**：不引入 `takeoverScope`，保持群聊与私聊一致的二态显式挂起体验。
