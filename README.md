# 飞书 IM

把 DeepSeek Harness 接入飞书：私聊遥控所有 DSH 会话、用个人身份读写全量飞书办公数据、开启个人分身自动值守。

[![npm](https://img.shields.io/npm/v/@czwjss/feishu-im)](https://www.npmjs.com/package/@czwjss/feishu-im)
[![CI](https://github.com/czwjss/feishu-im/actions/workflows/ci.yml/badge.svg)](https://github.com/czwjss/feishu-im/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22-brightgreen)](package.json)
[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek%20Harness-%3E%3D0.2.2-blue)](https://www.npmjs.com/package/@deepseek-ai/dsh)

## 它能做什么

- **独立管理中控台**：侧栏「飞书 IM」入口，内置 **接入 / 遥控通道 / 分身** 三个视图；采用显式保存避免打断编辑草稿，并通过 SSE 实时同步通道与分身状态。
- **一键扫码接入与最小权限**：支持飞书 / Lark 扫码自动创建应用并补齐权限（也支持手动填写 App ID / Secret）；机器人仅申请 **9 项最小核心租户权限 + 1 个消息事件 + 1 个卡片回调**。应用注册提供 **扫码速配（`quick`，平台模板 · 短二维码）** 与 **全量 21 域（`all`）** 两档（均附可选 `includeSendAsUser` 开关）；个人身份授权直接申请官方 `lark-cli` 全量 **21 域**（附可选 `includeSendAsUser`，缺权限走 `99991679` 增量补签）。
- **单管理员私聊遥控（默认 fail-closed）**：自动优先绑定已扫码授权的个人账号为唯一管理员（支持手动填写回退 Open ID）；未设置管理员或暂停通道时拦截全部私聊，自动忽略群聊、机器人和非管理员消息。
- **专属「飞书总控」会话（`feishu-control`）**：内置单例控制面预设，仅开放 `feishu_control`（完全隔离本地 Shell、文件读写和飞书业务工具，也不包含清空应用 / 吊销授权等高危操作），可用自然语言管理 DSH 会话、遥控通道与个人分身；支持自定义工作目录与标题及立即重建（留空跟随 DSH 全局默认；模型与思考强度直接使用 DSH 默认，可在 Web 或 `/会话` 卡片随时切换）。
- **双 Tab 交互式 Card 2.0 面板**：在飞书私聊发送 `/会话` 或 `/分身` 打开统一卡片面板，全局仅保留一张活跃菜单卡（发新卡自动撤回旧卡），所有交互卡均支持一键「关闭」撤回（撤回失败自动折叠为紧凑灰卡）：
  - **会话管理**：内联切换当前焦点会话的模型、思考强度、权限档位、计划模式、繁忙处理模式与处理中表情；支持 8 条/页会话列表（默认隐藏未命名空白会话），以及可配置工作区 / 模型 / 思考强度 / 权限 / 预设的「新建会话」子视图；
  - **分身管理**：展示 4 列 KPI、一键启停分身 / 私聊 / 立即轮询 / 全部恢复、按状态筛选（全部 / 群聊 / 私聊 / 已挂起）、8 条/页完整时间戳列表，以及支持搜索与原地添加 / 移除的「添加关注群」子视图。
- **CardKit 2.0 流式回复与表情反馈**：AI 回复通过 CardKit 2.0 实时流式输出（超 30 KB 自动翻卡，不可用时降级纯文本）；处理期间自动给触发消息贴 `Typing` 表情（可自定义），结束后自动移除；入站引用消息（含 CardKit 2.0 卡片）自动展开为内联 Markdown 引用，Web 与飞书所见一致。
- **按发起端分流输出**：从飞书发起的回合（含飞书触发的总控派发、当前焦点的分身回合）在**飞书与 Web 双端输出**，审批与提问同步推至飞书；在 Web 端发起的回合**仅留在 Web 端**，不向飞书刷屏也不推飞书审批。
- **飞书内审批、提问与分身转交卡**：工具审批可在飞书卡片中直接批准 / 拒绝 / 关闭，提问支持单选与多题表单提交，并与桌面端竞速同步（任一端处理后另一端自动锁定）；分身来源的审批 / 提问卡额外提供「切入会话」与「挂起并拒绝 / 挂起并取消」快捷按钮。分身调用 `feishu_im(action="handover")` 可推送 `{botName} · 分身转交` 交互卡片至管理员私信，支持一键「按建议回复 / 切入会话 / 挂起接管 / 关闭」。
- **个人身份优先的全域业务工具**：`feishu_contact`（5 action）与 `feishu_docs`（17 action）**仅支持个人身份（`user`，传 `bot` 报错 `user_identity_required`）**，匹配最小 9 项机器人权限；`feishu_im`（12 action，含 `handover`）与 `feishu_api`（全 21 域）支持 `auto | bot | user`，默认严格以个人身份（`user`）执行、**零静默回落机器人**，需要机器人发通知 / 转交卡给管理员时可显式指定 `identity="bot"`；只读权限（`read-only`）会话自动拦截全部写操作。
- **个人分身被动值守（与遥控通道独立）**：独立的 5 旋钮默认 Worker 配置与单会话（私聊 / 群聊）覆盖；私聊发现**先过滤**机器人私聊与**自己和自己的自聊**再截断取最近活跃 **Top-20** 人类单聊，配合最多 20 个手动关注群聊（`仅@我` / `关键词` / `全量`，同样按活跃时间排序、未入榜回退全量）执行精确单调有序前缀早停轮询（连续 `K = 2` 个未前移会话头部未变即停、每 5 分钟全量对账；自适应 `5s` 活跃 / `10s` 温档 / 默认 `15s` 静默上限与 AIMD `2–8` 动态并发）；默认 5 秒防抖合批、跳过免打扰会话、派发与出站预检复用 Singleflight / 派发 `<500ms` 新鲜跳过 / 出站单条 HEAD 快查、冷启动会话装配与媒体 / 引用 / 最近 20 条只读背景上下文并行加载，派发时以个人身份为最新来信贴处理中表情（完成后自动撤销）。
- **纯声明式 Card 2.0 显式发信与防自激**：分身是否回复完全由模型按需调用 `feishu_im` 决定（无需回复即静默，无魔术字）；文字消息统一由 `src/core/card-builder.js` 编译为声明式 Card 2.0（`format` 为 `card | image | file`，30 KB UTF-8 预检，无 `format="text"`、原始 `card` JSON 或静默 `post` 降级）；`identity="user"` 出站全会话共享自发追踪，基于确定性 `message_id`（500 会话 LRU + 落盘 `recentIds`）与在途 `beginSelfSend` 识别 AI 代发，避免误判为本人发言。
- **本人接管自动挂起与静默自动恢复**：轮询或发信前预检一旦发现本人在飞书亲自发言（含主动发起的新私聊），**立即以 `owner_takeover` 挂起该会话**（清空未派发队列、停止轮询并拦截自动回合出站、写操作与下载，不打断正在执行的回合，也不拦截你在 Web 或遥控通道发的手动指令）；`owner_takeover` 与 `manual` 挂起均统一计入待恢复提醒，支持可配置的静默自动恢复（默认 **10 分钟**无新消息后自动锚定恢复，`0` 关闭），也可在中控台「分身」页、飞书 `/分身` 卡片或交互式转交 / 审批卡片中随时挂起、单个恢复或「全部恢复」。
- **内置原生技能**：随包提供 3 个按工作流组织的飞书技能（含 `references/` 深度手册），直接注册至 DSH `ctx.skills`。

## 快速开始

**方式 A：从 npm 安装（推荐）**

在 DSH 的插件设置中安装 `@czwjss/feishu-im`，或直接输入包名：

```text
@czwjss/feishu-im
```

**方式 B：从源码启用**

```bash
git clone https://github.com/czwjss/feishu-im.git
cd feishu-im
pnpm install    # 或 npm install
pnpm run build:client
```

然后在 DSH Web 的插件设置中启用该本地目录。

**接入飞书：**

1. 打开侧栏「飞书 IM → 接入」，选择 **扫码速配（`quick`，短二维码）** 或 **全量 21 域（`all`）**（按需勾选 `includeSendAsUser`），点击生成二维码并用飞书扫码创建应用（或手动填写 App ID / App Secret）；
2. 在同一页面点击个人身份授权，使用飞书扫码完成设备授权（Device Flow，无需回调地址）；授权后你的账号会自动绑定为唯一遥控管理员；
3. 在飞书私聊该机器人，直接发消息进入「飞书总控」会话，或发送 `/会话` 打开交互面板切换 / 新建业务会话；
4. 如需自动代回消息，打开侧栏「飞书 IM → 分身」（或在飞书发 `/分身`），开启分身总开关，按需开启活跃私聊监听或添加关注群聊。

## 工具与内置技能

除了飞书遥控通道，插件向 DSH 注册 4 个业务工具（在 `feishu-control` 会话中自动隐藏）和 1 个独占总控工具（仅在 `feishu-control` 会话中可见）：

```text
业务会话（严格默认个人身份 identity="user"，零静默回落 bot）：
  仅个人身份（auto / user）：feishu_contact（5 action）· feishu_docs（17 action）
  支持显式 bot（auto / bot / user）：feishu_im（12 action，含 handover）· feishu_api（全 21 域 OpenAPI）

飞书总控会话（Agent Preset: feishu-control，隔离其余全部工具）：
  feishu_control（27 个控制面 action，不含清空应用 / 吊销授权等高危操作）
```

| 工具 | 作用 |
| --- | --- |
| `feishu_contact` | 仅 UAT：搜索联系人、按邮箱 / 手机号查人、查询部门与当前登录用户 |
| `feishu_im` | 声明式 Card 2.0 / 图片 / 文件收发与回复、分身转交卡（`handover`）、表情回复、撤回、查群与群成员、搜消息、拉历史、读取原图与下载附件 |
| `feishu_docs` | 仅 UAT：读写云文档、管理云盘文件（上传 / 替换 / 删除确认）、知识库（Wiki）查阅与迁移 |
| `feishu_api` | 调用其余 21 域飞书 OpenAPI（日程、待办、多维表格、审批、妙记、邮件等），`DELETE` 带确认保护 |
| `feishu_control` | 仅在总控会话可用：管理 DSH 会话、遥控通道与总控自定义及分身值守（私聊与群聊） |

随包内置 **3 个原生技能**：

| 技能 | 适用场景 |
| --- | --- |
| `feishu-im-reply` | 个人助理身份设定（动态读取 `assistant` 名称）、正向引导与禁令、Card 2.0 三档选型、`handover` 转交与消息上下文补查 |
| `feishu-docs` | 查找与编辑云文档、管理云盘文件、整理与迁移知识库资料 |
| `feishu-workspace-ops` | 日程与会议室预定、待办、多维表格、电子表格、审批、会议纪要与邮件 |

深入文档（可在浏览器直接打开）：[交互式架构设计（历史归档 · v2.1）](docs/architecture-design.html) · [分身工作流图解](docs/avatar-workflow.html) · [定制原始 Card 2.0 皮肤指南](docs/custom-card-2.0-guide.md)。

## 常用命令

### 飞书私聊直通命令

在管理员与机器人的私聊中直接发送，不消耗大模型 Token，兼容中文输入法全角 `／`：

| 命令 | 作用 |
| --- | --- |
| `/会话 [关键词\|全部]` | 打开 `会话管理` 卡片（调模型 / 思考强度 / 权限 / 计划模式 / 繁忙 / 表情、分页切换会话、进入新建会话）；传关键词筛选，传 `全部` 包含已归档 |
| `/状态` · `/设置` · `/模型` | `/会话` 的快捷别名，直接打开 `会话管理` 卡片 |
| `/切换 <序号\|ID\|前缀\|总控>` | 快速切换遥控焦点会话（序号对应最近一次 `/会话` 列表） |
| `/新建 [标题]` | 打开 `新建会话` 配置卡片（可预填标题，选好工作区 / 模型 / 思考强度 / 权限 / 预设后再创建） |
| `/分身` | 打开 `分身管理` 卡片（启停、立即轮询、筛选 / 分页、挂起 / 恢复、全部恢复、搜索并添加关注群） |
| `/总控` | 立即将遥控焦点切回「飞书总控」会话 |
| `/停止` | 取消当前焦点会话正在执行的回合 |

## 使用提示

### 飞书总控与业务会话

- **飞书总控**只负责控制面操作（查 / 建 / 切 / 改 / 停 / 派发会话、看系统状态与连通性、改通道与分身配置），不能直接写代码、改本地文件或代发飞书业务消息。
- 已有会话支持修改 **模型、推理强度、权限档位、计划模式**；**工作目录（`workspace`）与 `agentPreset` 只能在新建会话时指定**，不支持中途修改。
- 切入普通业务会话后，直接使用该会话的原生上下文，不会悄悄注入额外的隐藏系统提示词或默认技能。

### 输出分流与多端协作

- 从飞书私聊发出的消息、飞书端通过总控派发到**当前焦点**会话的任务，以及当前焦点分身会话的自动回合，都会在 **飞书与 Web 双端同步输出**，审批与提问也会推送到飞书。
- 直接在 DSH Web 端发起的对话、重试以及 Web 端总控派发，**仅在 Web 端输出**，不会镜像到飞书。
- 未切换为焦点的后台会话静默运行；若在回合中途切换了焦点，旧回合收尾时会自动附带会话标题避免混淆。
- 繁忙模式下可选择 **排队（`queue`）** 或 **插话引导（`steer`）**，可在 `/会话` 卡片或中控台随时切换。

### 个人分身与本人接管

- 开启活跃私聊监听后，仅追踪人类同事的单聊：自动识别并持久化隔离**机器人 / 应用私聊**以及**自己和自己的自聊**（对缺少 `p2p_target_id` 的同名会话会核验成员信息，不会误杀同名同事）。
- 关注群聊支持三种触发模式：`仅@我`（含回复本人消息）、`关键词`（逗号分隔）、`全量`，并可单独设置是否响应其他机器人消息。
- 本人在飞书亲自发言（包括主动发起的新私聊）后，该会话立即挂起（`owner_takeover`）不再自动回复；`owner_takeover` 与 `manual` 挂起默认在连续 **10 分钟**无新消息后自动锚定恢复（可在配置中调整 `autoResumeAfterMs` 或设为 `0` 关闭），并统一计入待恢复提醒与「全部恢复」。
- 挂起后不会拦截你在 DSH Web 端或飞书遥控通道里下达的手动指令，你可以直接在同一 Worker 会话里继续让 AI 协助处理。

### 权限与常见报错

- **`user_identity_required`**：`feishu_contact` 与 `feishu_docs` 仅支持个人身份（`auto` / `user`），请勿传入 `identity="bot"`。
- **`user_not_authorized`**：尚未完成个人身份扫码授权，请在「飞书 IM → 接入」扫码授权；若仅需机器人给管理员发私信通知，可在 `feishu_im` / `feishu_api` 显式传 `identity="bot"`。
- **`99991672`（应用权限未开通）**：错误提示会附带飞书开放平台一键补齐深链，由应用管理员确认发布即可。
- **`99991679`（个人授权缺少 scope）**：按提示在接入页重新 / 增量扫码授权即可。
- **只读会话拦截**：会话权限为 `read-only` 时，飞书远端写操作会返回 `session_read_only`，本地附件与文件下载会返回 `read_only_sandbox`，切换至可写权限档位后重试。
- **安全边界**：清空应用凭据、读写 `appSecret`、重新注册应用，以及发起或吊销个人 OAuth 授权，**仅限桌面端已鉴权的管理中控台**操作，总控工具故意不暴露。

## 数据存储

默认位于 `~/.dsh/`（可通过 `DSH_HOME` 覆盖），密钥均存入 DSH `credentials` 服务，不以明文落盘：

- `~/.dsh/integrations/feishu-im/config.json`：应用信息、遥控通道与总控配置（v2 格式）
- `~/.dsh/integrations/feishu-im/bridge-state.json`：管理员私聊 ID、总控与当前焦点会话指针
- `~/.dsh/integrations/feishu-im/avatar-config.json` / `avatar-state.json`：分身开关、关注群、Worker 覆盖、游标、挂起状态与已隔离 P2P 列表

## License

[MIT](LICENSE) © 2026 czwjss

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=czwjss/feishu-im&type=Date)](https://star-history.com/#czwjss/feishu-im&Date)

## 开发 / 构建 / 发版

Client 源码位于 `client/`，使用 `esbuild` 打包为单文件 `client.js`：

```bash
pnpm install
pnpm run build:client   # 打包 client/ -> client.js
pnpm test               # 自动构建并运行全部单元测试与本地 DSH 契约冒烟
```

### 自动发版（GitHub Actions）

- **日常 CI**（[ci.yml](.github/workflows/ci.yml)）：`main` 分支的 push / PR 自动在 Node 22 & 24 上执行 `pnpm install --frozen-lockfile` 与 `pnpm test`。
- **自动发版**（[release.yml](.github/workflows/release.yml)）：推送 `vX.Y.Z`（或预发布 `vX.Y.Z-rc.1`）tag 后，自动校验 tag 与 `package.json` 版本号一致、构建并测试、打包 `.tgz`、幂等发布到 npm（含 Sigstore Provenance 溯源证明，预发布自动打 `--tag next`）并创建附带同份 `.tgz` 的 GitHub Release。未配置 `NPM_TOKEN` secret 时默认走 **npm OIDC Trusted Publishing**；也可在 Actions 页面手动触发 `workflow_dispatch`（默认 `dry_run: true`）预演。

```bash
npm version patch   # 或 minor / major / preminor --preid=rc（自动重建并暂存 client.js）
git push origin main --follow-tags
```

### 核心模块

| 模块 | 职责 |
| --- | --- |
| `index.js` | 插件入口：装配四层模块、总控工具隔离（`tools.restrict`）与宿主事件 |
| `src/core/` | `config.json` v2 存储（`JsonStore` 支持可选 50ms 微批紧凑落盘与 `flushSync`）、Keep-Alive HTTP/HTTPS Agent 复用、单管理员解析、扫码注册（`quick`/`all` 预设）、UAT 设备流与刷新锁、21 域权限清单、错误分流、路径沙箱、消息编解码与声明式 Card 2.0 编译器（`card-builder.js`） |
| `src/skills/provider.js` | `ctx.skills` 接入，加载 `skills/` 内置技能（`rank=600`） |
| `src/tools/` | `feishu_contact`（5）/ `feishu_docs`（17，仅 UAT）、`feishu_im`（12，含 `handover`）/ `feishu_api`（21 域，UAT 优先）与独占 `feishu_control`（27 action） |
| `src/connectors/bot-channel.js` | 单管理员 P2P 门禁、中文直通命令（`/会话` 复用单次 `workspaceBaseline()` 与 15s 翻页 / 30s 目录短缓存）、CardKit 2.0 流式回复、按发起端分流与 post-ACK 卡片回调队列 |
| `src/connectors/interactions.js` | Card 2.0 交互面板（双 Tab + 双子视图）、审批 / 提问 / 分身转交卡与关闭撤回兜底 |
| `src/connectors/session-router.js` | `BridgeRouter`（`bridge-state.json`）、单例总控生命周期（`controlWorkspace` / `controlTitle` / 重建）与空白会话过滤 |
| `src/connectors/control-preset.js` | 独占 `feishu-control` 零插件预设定义、控制面人设提示词与检测守卫 |
| `src/connectors/turn-stream.js` | `TurnStreamManager` 按 `requestId` 关联准入与流式回合管理 |
| `src/connectors/worker-session.js` | 共享 5 旋钮 Worker 归一化、模型目录解析、Session 装配与保留预设拦截 |
| `src/connectors/avatar-*.js` | 含 `avatar-service.js` 管理服务：先过滤后截断 Top-20 人类私聊、单调有序前缀早停（`K = 2` + 5m 全量对账）、自适应 `5s/10s/15s` 轮询与 AIMD `2–8` 动态并发、预检 Singleflight / `<500ms` 跳过 / 轻量 HEAD 校验、冷启动并行装配、50ms 微批紧凑落盘与惰性 `O(1)` 会话索引、防抖合批、处理中表情、确定性 `message_id` 自发追踪（无超时指纹）、挂起护栏与静默自动恢复状态机 |
| `src/console/rpc.js` | 8 组聚合 RPC、31 方法共享 `createControlService` 与 `/api/feishu-im/events` 双通道惰性 SSE |
| `client/` | 3 视图 JSX 管理中控台（`AccessView` / `BotView` / `AvatarView`）与 `client/index.jsx` 轻量惰性 SSE 总线 |

当前版本聚焦**单应用双身份**（单管理员遥控桥接 + 独立个人分身值守）；多应用实例支持预留至后续版本独立演进。
