# @czwjss/feishu-im

DeepSeek Harness（DSH）新一代极简飞书插件，参考飞书官方 `lark-cli` 设计哲学与 `@larksuiteoapi/node-sdk@1.73.0` 原生能力构建，全面兼容 DSH `0.2.2+`（含 `ToolsService` 结构化输出契约）。

## 四位一体架构

- **Layer 1 · 技能层（`skills/` + `src/skills/provider.js`）**
  - 接入 DSH 原生 `ctx.skills`，随包提供 3 个按工作流划分的高内聚技能（`feishu-im-reply`、`feishu-docs`、`feishu-workspace-ops`，配套 `references/` 速查手册，`rank=600`）。
  - 支持 `~/.dsh/feishu-skills/`（`rank=350`）热监听、自定义扩展与同名覆盖；仅在 `feishu-control` 预设注入控制面人设，仅在分身会话注入单行来源头（遥控通道切入会话后直接使用目标会话原生上下文，对业务与 Web 回合零额外技能或提示词注入）。
- **Layer 2 · 工具层（`src/tools/`）**
  - **4 个 UAT 优先业务域工具**（`feishu_contact`、`feishu_im`、`feishu_docs`、`feishu_api`，全 21 域 OpenAPI）：默认严格以个人身份（`identity="user"`）执行、**零静默回落 `bot`**（未授权直接返回可操作的 `user_not_authorized` 提示）；保留显式 `identity="bot"`（`feishu_im.send` 未指定目标时默认私发唯一管理员）；已移除云文档自动赋权 `autoGrantOwnerDrivePerm`。在 `feishu-control` 会话中自动隐藏。
  - **1 个独占总控工具 `feishu_control`**（29 个 action）：仅在独占的 `feishu-control` preset 会话中暴露（且 `agent/created` 时屏蔽其余全局工具），永不对分身会话开放；严格排除 `app clear` 与 `user revoke` 等高危凭据操作，支持统一管理 DSH 会话（默认隐藏空白会话）、遥控通道与总控会话自定义、分身值守及个人分身默认绑定技能。
  - 统一只读会话写操作拦截、分身出站护栏、责任人错误分流，以及符合 DSH `0.2.2+` 标准的 `output: { schema, render }` 无损 JSON 契约。
- **Layer 3 · 统一内核与双通道对接（`src/core/` + `src/connectors/`）**
  - **统一内核**：`config.json` v2 将 `app`、`bridge`（含 4 项 `control*` 总控会话自定义字段）与顶层 `boundSkills`（仅 `{ avatarDefault }`）彻底解耦；单一管理员 `resolveAdmin()` 自动优先绑定个人 OAuth 身份（支持手动回退 `adminOpenId`）；Bot 仅申领 **9 项最小核心租户权限 + 1 事件（`im.message.receive_v1`）+ 1 回调（`card.action.trigger`）**，个人身份（UAT）保持官方 `lark-cli` 全 **21 域**（在线同步 `scopes.json` + 离线快照回退）与防丢刷新锁（脱离上游 `AbortSignal`）。
  - **遥控桥接通道（单管理员 P2P）**：默认 fail-closed（未设管理员或关闭总开关即拦截全部私聊，丢弃群聊/机器人/非管理员消息）；内置可自定义工作区/标题/模型/思考强度的独占 `feishu-control` 单例总控会话（留空直接跟随 DSH 全局默认，不继承业务会话模板）与 `BridgeRouter`（`bridge-state.json`），支持中文直通命令（兼容全角 `／`：`/总控`、`/会话 [关键词|全部]`、`/切换`、`/新建 [标题]`、`/停止`、`/分身`，`/状态`/`/设置`/`/模型` 均打开 `会话管理`）；收敛为双 Tab 单活 `Card 2.0` 面板（`会话管理` 内联模型/思考强度/权限/计划/繁忙/表情控制 + 8 条/页单行交替底色列表 + `新建会话` 配置子视图；`分身管理` 含 4 列 KPI、等宽控制行、筛选 Tab、`MM/DD HH:mm:ss` 时间标签 + `添加关注群` 子视图）、空白会话自动过滤、全量交互卡一键「关闭」（优先撤回，失败折叠为灰卡）与全局单活自动撤回旧卡，回调先 ACK 后串行 `updateCard` 并附按钮短 nonce 防 SDK 去重；入站引用直接内联为可见 Markdown 引用，**按发起端分流输出**（飞书发起回合双端输出，Web 发起回合仅留 Web 端且不推飞书审批，`requestId` 准入队列防串轮）、**CardKit 2.0 流式卡片**（30KB 翻卡 + 纯文本兜底）、`AdminNotifier` 解耦的 3 秒同步审批/表单提问与无状态 Per-Turn 表情反馈。
  - **个人分身值守（与遥控通道完全独立）**：独立 5 旋钮默认 Worker 与独立 `boundSkills.avatarDefault`（零 `app`/`bridge` 回退）；Rank-Diff + Top-3 热检测 P2P 与关注群 **3 路有界并发**轮询（429 即时熔断退避、零静默写盘、持久化 `botP2pIds`、3 分钟免打扰增量缓存）、5s 默认防抖合批（含图片、引用正文展开与最近 20 条只读上下文同步）、**工具驱动显式回复**（默认发 Card 2.0 卡片并自动生成幂等 `uuid`，零魔术字、零 UAT 伪流式、统一出站串行护栏 + fail-closed `preflight` + 结构化超时指纹防自激）；**本人接管显式挂起（单会话粒度）**：区分 `owner_takeover` / `manual`（计入提醒且永久保护）与 `owner_initiated`（不亮红点、>14 天不活跃自动清理）；挂起后不打断进行中回合，仅收敛 `feishu-avatar-*` 自动回合副作用（Web 输入及遥控通道发出的 `feishu-bridge-*` / `feishu-bridge-ctrl-*` 均为 `#manualTurns` 手动指令不受拦）；支持中控台、遥控 `/分身` 或 DSH 会话窗口（Dock 横幅、顶栏胶囊、`/avatar`）显式恢复并经 SSE 实时同步 UI。
  - **共享执行原语**：遥控通道与分身共享 `message-codec.js`（CardKit 2.0 `json_card` 解包与引用消息自动拉取）与 `worker-session.js`（5 旋钮 Worker 配置、Session 装配与 `feishu-control` 保留预设守卫）；遥控通道独享 `turn-stream.js`（`requestId` 关联流式队列）。
- **Layer 4 · 管理中控台（`src/console/` + `client/`）**
  - 独立侧边栏主面板（JSX + esbuild 打包至 `client.js`）+ **9 组**聚合 RPC（含 `bridge.manage` 总控自定义与 `createControlService` 共享控制服务）+ 4 大视图（**接入** / **遥控通道**[2 卡片：总控中心与策略统一保存 + 会话切换器] / **分身** / **技能工坊**[仅配置个人分身默认技能]）+ `/api/feishu-im/events` 双通道（`avatar` + `bridge`）惰性 SSE 实时推送，显式保存。

## 交互式技术架构文档

在浏览器中打开：[docs/architecture-design.html](./docs/architecture-design.html)（含四层全景图、核心时序图、官方 `lark-cli` 21 域权限计算器与演进台账）。

## 开发与验证

```bash
pnpm install
npm run build:client   # esbuild 打包 client/ -> client.js
npm test               # 自动构建并运行全部单元测试（含真实 DSH 宿主契约冒烟测试）
```

### 发版流程（GitHub Actions）

- **日常 CI**（`.github/workflows/ci.yml`）：`main` 分支 push / PR 自动在 Node 22 & 24 上执行 `pnpm test`。
- **自动发版**（`.github/workflows/release.yml`）：推送 `vX.Y.Z`（或预发布 `vX.Y.Z-rc.1`）tag 自动校验版本号、构建测试、打包 `.tgz`、发布至 npm（预发布自动打 `--tag next`）并创建附带 `.tgz` 的 GitHub Release；未配置 `NPM_TOKEN` 时默认走 **npm OIDC Trusted Publishing**（免长期 token），若配置了 `NPM_TOKEN` secret 则使用 token + provenance 发布；也可在 Actions 页面手动 `workflow_dispatch`（默认 `dry_run: true`）预演。
- **一键触发**：确保工作区干净后执行 `npm version patch`（或 `minor` / `major` / `preminor --preid=rc`）→ `git push origin main --follow-tags`。

## 当前状态与演进边界

- **已落地并实测验证**：单应用双身份统一内核（`config.json` v2 + 9 项最小租户权限 + 21 域 UAT）、4 个 UAT 优先业务域工具 + 独占 `feishu_control` 控制工具（DSH `0.2.2+` 实测通过）、3 个内置技能与自定义多文件热加载、单管理员 P2P 遥控桥接通道（`feishu-control` 单例、中文直通指令、双 Tab 单活 Card 2.0 面板含内联会话配置/新建/添加关注群与关闭自动撤回、按发起端分流输出、CardKit 2.0 流式与 `AdminNotifier` 审批）、独立个人分身轮询与工具驱动显式回复（本人接管自动挂起 + 多端解除挂起）、9 组 RPC / 双通道 SSE / 4 视图 JSX 管理中控台。
- **后续演进预留**：多应用实例扩展（底层 `AppRuntime` 已按独立实例封装，后续可平滑扩展为多应用数组）。
