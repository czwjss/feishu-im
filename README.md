# @czwjss/feishu-im

DeepSeek Harness（DSH）新一代极简飞书插件，参考飞书官方 `lark-cli` 设计哲学与 `@larksuiteoapi/node-sdk@1.73.0` 原生能力构建，全面兼容 DSH `0.2.2+`（含 `ToolsService` 结构化输出契约）。

## 四位一体架构

- **Layer 1 · 技能层（`skills/` + `src/skills/provider.js`）**
  - 接入 DSH 原生 `ctx.skills`，随包提供 4 个按工作流划分的高内聚技能（`feishu-im-reply`、`feishu-docs`、`feishu-workspace-ops`、`feishu-avatar`，配套 `references/` 速查手册，`rank=600`）。
  - 支持 `~/.dsh/feishu-skills/`（`rank=350`）热监听、自定义扩展与同名覆盖，对非飞书会话零常驻提示词污染。
- **Layer 2 · 工具层（`src/tools/`）**
  - 全局注册 4 个业务域工具（`feishu_contact`、`feishu_im`、`feishu_docs`、`feishu_api`），通过 `when: () => Boolean(core.configStore.app)` 动态生效，所有未显式屏蔽全局工具的 preset 均可直接使用。
  - 统一 `identity: "auto" | "bot" | "user"` 双身份切换、只读会话写操作自动拦截、责任人错误分流，以及符合 DSH `0.2.2+` 标准的 `output: { schema, render }` 无损 JSON 契约。
- **Layer 3 · 统一内核与双通道对接（`src/core/` + `src/connectors/`）**
  - **统一内核**：单应用 `AppRuntime` 同时管理 TAT + UAT、SDK 原生 `registerApp`、在线同步 `lark-cli` 21 域 `scopes.json`（离线快照回退）、防丢刷新锁（脱离上游 `AbortSignal`）与共享消息编解码（`message-codec.js`）。
  - **Bot 通道**：基于 SDK `createLarkChannel`（禁用内置串行队列确保 `/stop` 与 `steer` 即时生效）、入站引用消息自动拉取与 CardKit 2.0 正文展开、飞书原生 **CardKit 2.0 流式卡片**（30KB 翻卡 + 纯文本兜底）、Card 2.0 3 秒同步审批/表单提问（支持管理员私信转发）、无状态 Per-Turn 表情反馈（`Typing` / 失败 `DIZZY`）与极简指令（`/new`、`/stop`、`/status`）。
  - **个人分身值守**：热/温分级 P2P + 指定群聊轮询（零静默写盘、3 分钟免打扰批量缓存）、5s 默认防抖合批（含图片与引用正文展开）、**工具驱动显式回复**（需要回复调 `feishu_im(action="send", identity="user")`，默认发 Card 2.0 卡片且严格尊重显式 `markdown`/`text`；无需回复直接不调工具静默结束，零魔术字、零 UAT 伪流式状态机，自动记录 `recentSelfIds` 防自激）；本人手动介入时不打断进行中的回复，而是清空未发队列并开启 **3 分钟退让静默窗口**（可配置，继续发言自动顺延）；分身 Worker 审批/提问经 Bot 私信转交 Owner。
  - **共享执行原语**：Bot 与分身共享 `message-codec.js`（含 CardKit 2.0 `json_card` 解包与引用消息自动拉取）与 `worker-session.js`（5 旋钮 Worker 配置与 Session 装配）；Bot 独享极简 `turn-stream.js`（FIFO 流式队列）。
- **Layer 4 · 管理中控台（`src/console/` + `client/`）**
  - 独立侧边栏主面板（JSX + esbuild 打包至 `client.js`）+ 10 组聚合 RPC（接入与权限 / 机器人与路由 / 个人分身 / 技能工坊），显式保存。

## 交互式技术架构文档

在浏览器中打开：[docs/architecture-design.html](./docs/architecture-design.html)（含四层全景图、4 条核心时序图、内置官方 `lark-cli` 21 域权限计算器、减法与演进台账及最新目录拓扑 SVG）。

## 开发与验证

```bash
npm install
npm run build:client   # esbuild 打包 client/ -> client.js
npm test               # 自动构建并运行全部 36 项单元测试（含真实 DSH 宿主契约冒烟测试）
```

## 当前状态与演进边界

- **已落地并实测验证**：单应用双身份统一内核、4 个全局域工具（DSH `0.2.2-rc.5` 实测通过，`feishu_im` 默认发 Card 2.0 卡片并尊重显式格式）、4 个内置技能与自定义多文件热加载、Bot 通道（CardKit 2.0 流式、引用原消息展开、`/status`、审批与表情）、个人分身轮询与工具驱动显式回复（3 分钟本人接管退让）、10 组 RPC / 4 视图 JSX 管理中控台。
- **后续演进预留**：多应用实例扩展（底层 `AppRuntime` 已按独立实例封装，后续可平滑扩展为多应用数组）。
