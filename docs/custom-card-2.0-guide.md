# 定制飞书 Card JSON 2.0 主题卡片制作指南

> 沉淀自「手绘趴边小猫 · 暖色氛围卡」的完整调研、设计与飞书真机实测流程。用于在遵守 **Card JSON 2.0** 平台边界的前提下，制作轻量、克制、浅/深色双主题自然融合的定制卡片（含透明动态 **WebP** 微动装饰带）。

---

## 一、核心结论与能力边界（实测验证）

在动手画图之前，先对齐飞书客户端对 `schema: "2.0"` 互动卡片的真实约束：

| 能力项 | 支持情况 | 说明与实测细节 |
| --- | --- | --- |
| 卡片外层去边框 / 背景全透明 | 不支持 | 最外层圆角矩形壳由飞书客户端原生渲染（浅色白底 + 浅灰细边，深色灰底 + 弱描边），无法做成 QQ 那样直接悬浮在聊天底色上的异形透明气泡 |
| 自适应文字宽度 | 不支持 | `config.width_mode` 仅支持 `compact`（约 400px）、`default`（约 600px）、`fill`（撑满）三档，无法随短句自动收缩 |
| 容器背景图 / 九宫格 / 绝对定位 | 不支持 | 无 `background-image`、`position: absolute`、`z-index`；Card 2.0 也已移除 `size: "stretch_without_padding"` |
| 内嵌 SVG 动画 / CSS / Lottie | 不支持 | 动效需通过 `img` 组件加载已上传的动图 `img_key` 实现 |
| 双主题自定义底色 | **支持** | 在 `config.style.color` 中声明自定义 token（`light_mode` / `dark_mode` RGBA），交由 `interactive_container` 的 `background_style` 引用 |
| 紧贴外框满铺色块 | **支持** | `body.padding: "0px"` + 单层无边框 `interactive_container`（`has_border: false`、`corner_radius: "0px"`），由飞书原生外框自动裁切圆角 |
| 透明动态 WebP 展示 | **支持** | `img` 组件开启 `transparent: true`、`preview: false`、`scale_type: "fit_horizontal"`，飞书实测可展示无损透明动态 WebP |
| 像素列宽下限 | 受限 | `column.width` 除 `auto` / `weighted` 外，固定像素最小为 `16px`（不要设计 4px 窄色条分栏） |
| 负边距微调 | **支持** | `margin` 支持 `[-99, 99]px`，`padding` / `spacing` 支持 `[0, 99]px` |

### 推荐设计范式（顺框而为）

- **不推荐**：上下两张大插画 + 中间带边框圆角 `interactive_container` 的「三明治异形框」。实测暴露三个问题：
  1. 装饰高度过大（`~154px`），超过两行正文，高频聊天容易刷屏；
  2. 飞书外框套内部圆角框形成双层套娃；
  3. 内部容器的上下直边会硬截断插画主体（深色模式下尤其明显）。
- **推荐（2+3 组合：微装饰 + 暖色氛围）**：
  1. 用 `width_mode: "compact"`（400px）控制横向占位；
  2. 单层无边框 `interactive_container` 满铺低饱和浅/深双色暖底，彻底消除双层套框；
  3. 仅在顶部放一条 **`30–32px` 高** 的超矮透明装饰带（装饰高度比三明治缩减约 80%），小角色靠右平衡左对齐正文，不干扰阅读起视线。

---

## 二、动图格式与性能预算

**约定：后续飞书卡片动图默认统一使用无损透明动态 WebP。**

| 维度 | 无损透明动态 WebP（默认推荐） | 透明 GIF89a（仅极端兜底） |
| --- | --- | --- |
| 透明通道 | **8-bit Alpha（256 级）**，抗锯齿边缘丝滑 | 1-bit（全透 / 全不透），无羽化 |
| 色彩数量 | 真彩色（1677 万色） | 单帧最多 256 色 |
| 延迟精度 | `1 ms` 步进 | `10 ms` 步进 |
| 适用性 | 矢量线条、微动贴纸与浅/深色双主题适配最佳 | 仅当目标端明确将 WebP 压成静态首帧时退回 |

### 体积与节奏预算（以 `800×64` 顶带实测为基准）

- **尺寸**：按 `compact` 卡片 `400px` 宽的 `@2x` Retina 分辨率出图，即 **`800×64` px**（`viewBox="0 0 400 32"`，远低于飞书 `1500×3000` 推荐上限）。
- **单文件体积**：12 个唯一关键帧 / 24 帧 / 12 秒无损 WebP 实测约 **41.1 KB**（`42,078 B`，不到飞书 `10 MB` 上传上限的 `0.4%`）；若仅简单 3 秒 10 帧循环约 **18.4 KB**。
- **解码内存**：单帧 RGBA 约 `800 × 64 × 4 = 200 KB`。
- **网络复用**：同一飞书应用只需上传 **1 次** 并缓存 `img_key`；每条消息仅多引用几十字节，客户端按 `img_key` 缓存，不重复下载。
- **节奏防晃眼原则**（比硬件压力更重要）：
  - 循环总时长控制在 **`10–15 s`**；
  - **纯静止默认帧占比 `≥ 70%`**（各组动作之间停顿 `1.8–4 s`）；
  - 动作短促克制（如双眨眼、单耳轻抖两下、偷瞄拍爪、短暂停留的 `^ ^` 眯眼笑），通过复用静止帧将平均帧率压到 **`~2 fps`**，即使一屏多条回复也不分散注意力。

---

## 三、单素材双主题（浅/深色）绘制规范

卡片背景色可以随主题切换，但 **单张 WebP 插画在浅色和深色模式下共用同一份像素**。实测最耐看的画法是「底透、点实、线柔和」：

1. **主体内部完全透明（`fill="none"`）**：不要给猫头/角色内部垫极淡的白色或米色半透明填充（如 `opacity: 0.24`）——浅色底上几乎看不出，深色暖底上会显出一层发灰的雾感。直接抠透，让卡片的双主题底色自然穿过去。
2. **局部点缀用实色填充**：内耳、腮红、小爪、星星等小面积色块优先使用实色（搭配 WebP 自身的 8-bit 抗锯齿边缘），在深色底上依然清透利落。
3. **中等明度暖色描边 + 半透明细底线**：主描边（`1.25–1.85px`）选浅/深底色下都有清晰对比的中等明度色；贯穿卡片顶部的分隔细线降低透明度（如 `stroke-opacity: 0.46`），压低存在感。
4. **遮挡交界用 SVG `<mask>` 裁切**：活动前景（例如抬起或趴在边线上的小爪）不要直接盖在轮廓线上，用同路径略扩 `0.3px` 的 `<mask>` 抠除底层线条；爪子抬起时底层边线还能自然露出，无穿线也无重影。
5. **变形部件保持单路径参数化**：像耳朵抖动这类动作，把耳尖与耳侧控制点绕耳根枢轴（pivot）做三角函数旋转，直接写进同一条闭合 `<path>`，避免拆图层转动出现裂口。
6. **整体呼吸缩放锚定基线**：做眯眼下沉这类微压缩时，绕底线做极轻的 squash-and-stretch（如 `translate(cx 30.5) scale(1.022 0.94) translate(-cx -30.5)`），确保底部严丝合缝贴住基线。
7. **四周预留安全边距**：SVG 坐标上下各留至少 `1.5px` 余量，避免描边外沿、星星上浮或耳朵回弹帧贴边被裁。

### 预设暖色双主题 Token（可直接复用）

| 色调 | 卡片底色 `cus-warm-bg`（浅 / 深） | 字段块底色 `cus-field-bg`（浅 / 深） | 主描边参考色 |
| --- | --- | --- | --- |
| **珊瑚暖杏（基准）** | `rgba(255, 247, 239, 0.92)` / `rgba(58, 47, 44, 0.88)` | `rgba(245, 220, 205, 0.34)` / `rgba(255, 228, 214, 0.06)` | `#ec897c` |
| **蜂蜜燕麦** | `rgba(252, 246, 233, 0.94)` / `rgba(55, 49, 41, 0.88)` | `rgba(226, 202, 160, 0.28)` / `rgba(255, 238, 205, 0.06)` | `#d49654` |
| **灰雾玫瑰** | `rgba(253, 246, 247, 0.94)` / `rgba(56, 46, 50, 0.88)` | `rgba(232, 196, 204, 0.28)` / `rgba(255, 224, 232, 0.06)` | `#da8695` |

> 珊瑚暖杏实色点缀参考：内耳 `#f4b0a0`、腮红 `#f6a494`（微笑帧可微提至 `#f79988`）、小爪 `#fadab2`、星星 `#ffe07a`（高光帧 `#fff0b2`）。

---

## 四、制作流水线（SVG → 透明 PNG 帧 → 无损动态 WebP）

```mermaid
flowchart LR
  A["1. Node 生成参数化 SVG"] --> B["2. 无头 Edge 渲染 800x64 透明 PNG"]
  B --> C["3. img2webp 按时间轴无损合成"]
  C --> D["4. webpmux 清零 bgcolor + 浅/深色拼图目检"]
  D --> E["5. 上传 im/v1/images 缓存 img_key"]
```

### 环境依赖（macOS 轻量方案，无需 `ffmpeg` 或 Python `Pillow`）

- **Node.js**：生成关键帧 SVG、编排时间轴与批量调用渲染；
- **Chromium / Microsoft Edge**：无头高保真渲染 SVG（完整支持 `<mask>` 与准确抗锯齿）；
- **libwebp**：`brew install webp`（提供 `img2webp` 与 `webpmux`）。

### 执行步骤

1. **拆分「唯一关键帧」与「播放序列」**
   - `UNIQUE_FRAMES` 只定义画面不同的帧（如 12 帧），`SEQUENCE` 编排 `{ id, ms }` 顺序与时长（如 24 步、合计 `12000 ms`）。后续想调慢节奏，只需改 `ms` 重新打包，不必重画。

2. **无头渲染透明 `@2x` PNG 帧**
   - 为每帧包一层极简 HTML 容器，防止浏览器默认边距或白底污染：
     ```html
     <!DOCTYPE html>
     <html>
     <head>
       <meta charset="utf-8">
       <style>
         html, body { margin: 0; padding: 0; width: 800px; height: 64px; background: transparent; overflow: hidden; }
         img { display: block; width: 800px; height: 64px; }
       </style>
     </head>
     <body><img src="f0.svg" width="800" height="64"></body>
     </html>
     ```
   - 使用无头 Edge 截成 8-bit RGBA 透明 PNG（可按 3–4 并发分批跑）：
     ```bash
     "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" \
       --headless=new --disable-gpu --no-sandbox --hide-scrollbars \
       --force-device-scale-factor=1 \
       --default-background-color=00000000 \
       --window-size=800,64 \
       --screenshot="f0.png" \
       "file:///abs/path/to/f0.html"
     ```

3. **无损合成动态 WebP 并清零 `ANIM` 背景色**
   ```bash
   img2webp -loop 0 -lossless -m 6 -q 90 \
     -d 2100 f0.png \
     -d 65 f2.png \
     -d 115 f3.png \
     -d 55 f2.png \
     ... \
     -o raw.webp

   # 关键步骤：将 ANIM 头背景色显式设为全透明，避免部分解码器在 dispose=background 清帧时闪白块
   webpmux -set bgcolor 0,0,0,0 raw.webp -o custom-top.webp
   ```

4. **头信息校验与浅/深色拼图目检**
   ```bash
   webpmux -info custom-top.webp | head -n 5
   ```
   确认输出满足：
   - `Canvas size: 800 x 64`
   - `Features present: animation transparency`
   - `Background color : 0x00000000`
   - `Loop Count : 0`（无限循环）
   - `Number of frames` 与 `SEQUENCE.length` 一致

   随后把 `f0` 及每个动作的峰值帧渲染到同一张 HTML 核验页（左栏背景 `#fff7ef`，右栏背景 `#3a2f2c`），截图目视检查：边缘是否干净、活动遮罩是否露线、高光/耳朵/爪子是否贴边裁切。

---

## 五、Card JSON 2.0 最小可复用模板

### 1. 日常短句版

> 正文 `markdown` 直接写 `margin`，避免多包一层默认白底容器（不要随意写 `background_style: "default"`，否则可能盖掉外层暖底）。

```json
{
  "schema": "2.0",
  "config": {
    "update_multi": true,
    "width_mode": "compact",
    "style": {
      "color": {
        "cus-warm-bg": {
          "light_mode": "rgba(255, 247, 239, 0.92)",
          "dark_mode": "rgba(58, 47, 44, 0.88)"
        }
      }
    }
  },
  "body": {
    "direction": "vertical",
    "padding": "0px",
    "vertical_spacing": "0px",
    "elements": [
      {
        "tag": "interactive_container",
        "width": "fill",
        "height": "auto",
        "background_style": "cus-warm-bg",
        "has_border": false,
        "corner_radius": "0px",
        "padding": "0px",
        "direction": "vertical",
        "vertical_spacing": "0px",
        "elements": [
          {
            "tag": "img",
            "img_key": "img_v3_replace_with_uploaded_key",
            "alt": { "tag": "plain_text", "content": "" },
            "scale_type": "fit_horizontal",
            "corner_radius": "0px",
            "transparent": true,
            "preview": false
          },
          {
            "tag": "markdown",
            "content": "收到啦～ 这边看完了，**接口逻辑没问题**，晚点 20:00 一起发灰度。",
            "margin": "8px 16px 13px 16px"
          }
        ]
      }
    ]
  }
}
```

### 2. 结构化版（标题标签 + 2 列暖底字段）

在 `config.style.color` 中追加 `cus-field-bg`，并将 `markdown` 替换为标题、正文和等宽 `column_set`（字段卡片同样使用无边框 `interactive_container`）：

```json
{
  "tag": "column_set",
  "flex_mode": "bisect",
  "horizontal_spacing": "6px",
  "margin": "10px 16px 13px 16px",
  "columns": [
    {
      "tag": "column",
      "width": "weighted",
      "weight": 1,
      "elements": [
        {
          "tag": "interactive_container",
          "width": "fill",
          "height": "auto",
          "background_style": "cus-field-bg",
          "has_border": false,
          "corner_radius": "6px",
          "padding": "6px 10px",
          "elements": [
            {
              "tag": "markdown",
              "content": "<font color='grey'>预计窗口</font>\n**今日 20:00**",
              "text_size": "notation"
            }
          ]
        }
      ]
    },
    {
      "tag": "column",
      "width": "weighted",
      "weight": 1,
      "elements": [
        {
          "tag": "interactive_container",
          "width": "fill",
          "height": "auto",
          "background_style": "cus-field-bg",
          "has_border": false,
          "corner_radius": "6px",
          "padding": "6px 10px",
          "elements": [
            {
              "tag": "markdown",
              "content": "<font color='grey'>回归用例</font>\n**9 / 9 通过**",
              "text_size": "notation"
            }
          ]
        }
      ]
    }
  ]
}
```

### 关键字段注意点

- `body.padding` 与 `vertical_spacing` 均设为 `"0px"`，否则色块四周会露出客户端原生底边。
- 外层 `interactive_container` 必须设为 `has_border: false`、`corner_radius: "0px"`，交给系统外壳统一裁圆角。
- 装饰 `img` 建议设 `preview: false`（避免误点放大一条细长横条）和空 `alt.content: ""`。
- 通过 `POST /open-apis/im/v1/messages` 发送时，`body.content` 必须是 **`JSON.stringify` 后的字符串**，不能直接传 JSON 对象。

---

## 六、通过 DSH / 本插件上传与真机联调

当不直接持有明文 `appSecret`（凭据托管在 `dsh web` 的 `ctx.credentials` 内）时，可直接在 **DSH Web 普通业务会话** 完成上传与预览：

1. **检查会话前提**
   - 不能在 `feishu-control` 总控会话（已隐藏 `feishu_im` / `feishu_api`）。
   - 不能在分身自动回合（[raw-api.js](../src/tools/raw-api.js) 会在自动回合拦截 IM 发信并返回 `use_feishu_im`；普通业务会话手动触发不受拦）。
   - 权限档位不能是 `read-only`；若当前权限非 `danger-full-access` 且存在工作区目录，需先把 `.webp` 临时复制到当前工作区目录内以通过 [sandbox.js](../src/core/sandbox.js) 的路径校验，测完删除临时目录。
   - 全程传 `identity: "bot"`：[scopes.js](../src/core/scopes.js) 的 `BOT_MINIMAL_TENANT_SCOPES` 已涵盖 `im:resource`、`im:message`、`im:message:readonly`、`im:message:send_as_bot`，且省略目标时自动发往管理员本人私信。

2. **上传 WebP**：`feishu_api` 仅接受 JSON 请求体，需借用 [im.js](../src/tools/im.js) 的媒体上传路径（无扩展名白名单限制）：
   ```json
   { "action": "send", "identity": "bot", "format": "image", "filePath": "<abs-or-workspace-path>/custom-top.webp" }
   ```
   记录返回的 `messageId` 与 `chatId`。

3. **反查 `image_key`**：`feishu_im.send` 返回值不包含 `imageKey`，紧接着查询该消息体并解析 `data.items[0].body.content` 中的 `image_key`：
   ```json
   { "identity": "bot", "method": "GET", "path": "im/v1/messages/<messageId>" }
   ```

4. **发送定制卡片**：因 [im.js](../src/tools/im.js) 已收敛为纯声明式入参（不接受原始 `card` JSON），联调阶段统一走 `feishu_api`（`oc_` 用 `chat_id`，`ou_` 用 `open_id`）：
   ```json
   {
     "identity": "bot",
     "method": "POST",
     "path": "im/v1/messages",
     "params": { "receive_id_type": "chat_id" },
     "body": {
       "receive_id": "<chatId>",
       "msg_type": "interactive",
       "content": "<JSON.stringify(cardJson)>"
     }
   }
   ```
   确认渲染无误后，可按需调用 `feishu_im({ "action": "recall", "identity": "bot", "messageId": "<临时图 messageId>" })` 清理原图消息。

5. **真机验收清单**
   - 桌面端 + 移动端、浅色 + 深色模式分别核对；
   - 暖底四周是否贴紧外框无白缝/暗边；
   - 动图循环清帧时深色模式下是否无白块闪烁、无残影；
   - 连发 3–5 条消息观察静止占比是否足够耐看。

---

## 七、后续沉淀为插件内置皮肤的建议

本仓库坚持 **声明式卡片编译**（避免把原始 `card` JSON 暴露给 LLM 导致格式错乱），且 [card-builder.js](../src/core/card-builder.js) 与 [im.js](../src/tools/im.js) 已支持 `widthMode: "compact"`。后续如需正式启用定制皮肤，建议采用最小侵入设计：

- 将定稿 `.webp` 放进随包静态目录（如 `assets/skins/<name>.webp`）；
- 扩展 `buildStructuredCard()` 接收可选 `skin`（如 `'default' | 'cat-peek'`）及对应的已解析 `bannerImageKey`；
- 按 **`appId` + 文件 SHA-256** 首次发送时惰性调用 `im.v1.image.create(image_type: 'message')` 并将 `image_key` 持久化缓存（切应用或替换素材时自动失效重传）；
- 若上传失败或离线缺失 key，直接静默回退标准声明式 Card 2.0，不阻塞消息发送。

---

## 八、常见坑位速查

| 现象 / 坑位 | 根因 | 解决方式 |
| --- | --- | --- |
| 卡片外圈仍有白框 / 灰框 | 飞书原生卡片壳不可透明或去边 | 放弃异形外轮廓，用 `body.padding: "0px"` + 单层暖底贴满系统壳 |
| 卡片显大、刷屏 | 装饰过高或默认 `600px` 宽 + 双层内框 | 切 `width_mode: "compact"`，去底图与内框，顶带压在 `30–32px` |
| 深色模式下角色内部发灰起雾 | 使用了低 alpha 白色/米色半透明底色 | 角色主体设 `fill="none"` 完全透空，局部点缀改实色 |
| 动态部件交界出现穿线或叠色 | 图层直接叠加或拆段旋转 | 交界用 SVG `<mask>` 裁切，旋转关节写成单条闭合 `<path>` |
| 深色模式播放到某帧偶发闪白块 | `img2webp` 默认写入 `bgcolor: 0xFFFFFFFF` | 合成后统一执行 `webpmux -set bgcolor 0,0,0,0` |
| 窄装饰列宽在飞书变形 | Card 2.0 像素 `column.width` 最小 `16px` | 列宽保持 `≥ 16px`，或改用顶部横条装饰 |
| `feishu_im.send` 拿不到 `image_key` | 发送响应仅返回 `messageId` / `chatId` | 紧接 `GET im/v1/messages/<messageId>` 从 `body.content` 提取 |
| 调 `POST im/v1/messages` 报内容解析错误 | `body.content` 误传 JSON 对象 | 先 `JSON.stringify(card)` 再传入 |
