# 飞书 IM（`@czwjss/feishu-im`）

把 DeepSeek Harness（DSH）接入飞书：私聊遥控全部 DSH 会话、用个人身份读写全量飞书办公数据、开启个人分身被动值守。

[![npm](https://img.shields.io/npm/v/@czwjss/feishu-im)](https://www.npmjs.com/package/@czwjss/feishu-im)
[![CI](https://github.com/czwjss/feishu-im/actions/workflows/ci.yml/badge.svg)](https://github.com/czwjss/feishu-im/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22-brightgreen)](package.json)

## 核心能力

- **一键扫码接入**：侧栏「飞书 IM」三视图中控台（接入 / 遥控通道 / 分身），支持飞书 / Lark 扫码创建应用（`quick` 速配或全量 21 域）与个人身份 Device Flow 授权；机器人仅申最小 9 项租户权限。
- **单管理员私聊遥控**：默认 fail-closed，仅放行管理员私聊。内置隔离的「飞书总控」会话（`feishu-control`），支持 `/会话`、`/分身` 双 Tab 交互卡、CardKit 2.0 流式回复、审批 / 提问 / 分身转交卡，并按发起端分流（Web 回合不刷屏到飞书）。
- **个人身份优先的全域工具**：默认以个人身份（UAT）调用通讯录、消息、云文档 / 云盘 / 知识库及 21 域 OpenAPI，零静默回落机器人；支持 `read-only` 会话自动拦截写操作。
- **声明式 Card 2.0 与皮肤**：支持 35px 双宽动态 WebP 皮肤、本地图片自动上传内嵌、GFM 表格单行横向滚动、正文一级章节 + `details` 二级折叠面板，并内置主屏密度硬护栏防刷屏。
- **个人分身被动值守**：与遥控通道完全独立，追踪最近活跃私聊（自动过滤机器人与自聊）及关注群（`仅@我` / `关键词` / `全量`），支持中控台手动建会话。本人在飞书亲自发言即自动挂起接管，挂起期满或手动恢复后自动补追本人最后发言之后的尾随消息，断层首轮自动注入最近 20 条历史背景（区分 `[助理]` / `[主人]`）。

## 快速开始

**从 npm 安装（推荐）**：在 DSH 插件设置中安装 `@czwjss/feishu-im`。

**从源码启用**：

```bash
git clone https://github.com/czwjss/feishu-im.git && cd feishu-im
pnpm install && pnpm run build:client
```

**接入步骤**：

1. 打开侧栏「飞书 IM → 接入」，扫码创建应用（或手填 App ID / Secret）；
2. 在同页完成个人身份扫码授权（自动绑定为唯一遥控管理员）；
3. 飞书私聊机器人即可进入「飞书总控」，或发 `/会话` 切换 / 新建业务会话；
4. 按需在「飞书 IM → 分身」或飞书 `/分身` 卡片开启私聊监听 / 添加关注群。

## 工具与内置技能

| 工具 | 身份 | 说明 |
| --- | --- | --- |
| `feishu_contact` | 仅 UAT | 搜联系人、查邮箱 / 手机号、查部门与当前用户（5 action） |
| `feishu_docs` | 仅 UAT | 读写云文档、管理云盘文件与知识库迁移（17 action） |
| `feishu_im` | 默认 UAT / 可选 Bot | 声明式 Card 2.0 与图片/文件收发、转交卡 `handover`、历史/搜索/群成员（12 action） |
| `feishu_api` | 默认 UAT / 可选 Bot | 全 21 域 OpenAPI 通用入口（日程/待办/多维表/审批/邮件等，`DELETE` 带确认） |
| `feishu_control` | 仅 `feishu-control` 会话 | 管理会话、遥控通道与分身（27 action，排除清空应用/吊销授权等高危操作） |

随包内置 3 个原生技能：`feishu-im-reply`（助理边界与 Card 2.0 排版规范）、`feishu-docs`（文档/云盘/知识库）、`feishu-workspace-ops`（日程/会议室/审批/多维表/表格/邮件/任务）。

## 飞书私聊直通命令

在管理员私聊中直接发送（兼容全角 `／`，不消耗大模型 Token）：

| 命令 | 作用 |
| --- | --- |
| `/会话 [关键词\|全部]` | 打开会话管理卡片（切模型/思考强度/权限/计划/繁忙/表情、分页切会话）；别名 `/状态` `/设置` `/模型` |
| `/切换 <序号\|ID\|前缀\|总控>` | 切换遥控焦点会话 |
| `/新建 [标题]` | 打开新建会话配置卡片 |
| `/分身` | 打开分身管理卡片（启停、立即轮询、挂起/恢复、全部恢复、添加关注群） |
| `/总控` · `/停止` | 切回「飞书总控」会话 / 取消当前焦点会话运行中的回合 |

## 数据目录

默认位于 `~/.dsh/integrations/feishu-im/`（密钥存入 DSH `credentials`，不明文落盘）：

- `config.json`：应用信息、遥控通道与卡片默认皮肤配置
- `bridge-state.json`：管理员私聊、总控与当前焦点会话状态
- `avatar-config.json` / `avatar-state.json`：分身配置、关注群、游标与挂起状态

## 开发与发版

```bash
pnpm install
pnpm run build:client   # client/ -> client.js
pnpm test               # 构建并运行全部单元测试

npm version patch       # 自动重建并暂存 client.js
git push origin main --follow-tags   # 触发 GitHub Actions 自动测试并发布 npm + GitHub Release
```

## License

[MIT](LICENSE) © 2026 czwjss
