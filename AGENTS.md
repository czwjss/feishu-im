# feishu-im 开发指南

DeepSeek Harness（DSH）新一代飞书插件（npm `@czwjss/feishu-im`）。完整交互式架构蓝图见 `docs/architecture-design.html`。

## 四层架构铁律

1. **Layer 1 · 技能层（`skills/` + `src/skills/`）**
   - 接入 DSH 原生 `ctx.skills`，随包提供 6 个精简通用技能（`feishu-shared`, `feishu-im`, `feishu-reply-style`, `feishu-avatar-reply`, `feishu-docs-wiki`, `feishu-openapi-explorer`，`rank=600`），并监听 `~/.dsh/feishu-skills/`（`rank=350`）支持自定义扩展与同名覆盖。
   - 严禁向无关 DSH 会话常驻注入全局 System Prompt。
2. **Layer 2 · 工具层（`src/tools/`）**
   - 仅暴露 4 个业务域工具：`feishu_contact`、`feishu_im`、`feishu_docs`、`feishu_api`（全 21 域 OpenAPI 通用入口），并在工具层按当前会话权限（`read-only`）统一拦截写操作。
   - 统一通过 `identity?: 'auto' | 'bot' | 'user'` 切换应用与用户身份，禁止复制 Bot/User 镜像工具。
   - 错误统一结构化分类并按责任人分流（`99991672` 输出 `/page/launcher` 一键深链，`99991679` 引导增量 Device Flow，`429` 读取 `x-ogw-ratelimit-reset`）。
3. **Layer 3 · 统一内核与对接程序（`src/core/` + `src/connectors/`）**
   - `src/core/`：单应用 `AppRuntime`（封装独立实例便于未来扩展数组）驱动 TAT + UAT；直接复用 `@larksuiteoapi/node-sdk` 的 `registerApp()`；在线同步官方 `open.feishu.cn/lark-cli/apis/scopes.json`（失败回退 `src/core/scopes-snapshot.json`）；UAT 刷新必须加互斥锁、双检且脱离上游 `AbortSignal` 完成落盘。
   - `src/connectors/`：基于 SDK 原生 `createLarkChannel()`；审批与提问采用 Card 2.0 `card.action.trigger` 3s 同步回写 `{ toast, card }` + 表单支持；表情反馈采用无状态 Per-Turn `try/finally`（`reaction.js`）。
4. **Layer 4 · 管理中控台（`src/console/` + `client/`）**
   - 9 组资源化聚合 RPC + JSX 前端（esbuild 打包至 `client.js`），显式保存，不做多路高频轮询对抗草稿。

## 禁止回归的 10 项旧版冗余

- 不做群聊旁听内存滚动缓冲（Agent 按需调 `feishu_im(action="history")`）
- 不做 5 字段开关 + 8000 字上下文增强配置表单（固定 1 行来源头，规则归 Skills）
- 不做飞书聊天内 `/menu` 双草稿表单（聊天内仅留极简 `/new`, `/stop`）
- 不做插件内存 `#batchQueue` 攒批队列（直接透传 DSH 原生 `session.prompt({ mode: 'queue' | 'steer' })`）
- 不做硬编码转人工关键词子串拦截
- 不做流式卡片 10 分钟定时等待收尾轮询
- 不做三套并行流式降级与每秒双刷工具/Token 折叠面板（仅 CardKit 2.0 主流式 + 单级纯文本兜底）
- 不做全局常驻 `FEISHU_POLICY` 提示词
- 不做 20 页群成员全量 6 小时本地缓存
- 不做 5 秒定时 `status.json` 写盘、自造日志轮转与纯文本正则审批

## 演进边界

- v2.0 聚焦单应用 + 分身主动工具；**分身被动值守**与**多应用支持**明确延后至 v2.1+ 独立设计与挂载。

## 常用命令

```bash
pnpm install
pnpm run build:client
pnpm test
```
