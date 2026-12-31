# TapUX

**开源、纯本地运行的低保真交互原型工作台——专为 Coding Agent 与开发者打造。**

[![CI](https://github.com/LcpMarvel/tapux/actions/workflows/ci.yml/badge.svg)](https://github.com/LcpMarvel/tapux/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Runtime: Bun >=1.2](https://img.shields.io/badge/Bun-%3E%3D1.2-black.svg)](https://bun.sh)
[![Protocol: MCP](https://img.shields.io/badge/Protocol-MCP-6d28d9.svg)](https://modelcontextprotocol.io)

[English](./README.md) · **简体中文**

---

TapUX 把「写代码前的交互与视觉对齐」变成 Coding Agent 与人之间可点击、可演练、可定调、可验收的闭环。Agent 用紧凑的声明式 DSL 生成单文件 `.tapux` 流程；你在 **Flow** 看全貌、在 **Play** 点原型、在 **Look** 看单页高保真视觉定调网页（`*.design.html`），直接在原有对话里说「**这里**把失败提示改成网络超时，并保留我刚填的内容」。TapUX 原地热更新，同时自动同步 **Play 演练**、**Look 视觉定调**、**零依赖离线 HTML 原型（桌面 & 390px 手机自适应）**与 **Markdown 自动验收清单**。

```mermaid
flowchart LR
  A["Coding Agent<br/>tapux_write (DSL / Patch / Look)"] --> B["单文件 .tapux + 伴生 .design.html"]
  B --> C["Flow 画布<br/>全貌与改动高亮"]
  B --> D["Play 演练<br/>点击、校验与模拟"]
  B --> G["Look 视觉定调<br/>核心屏 1:1 + CSS 变量"]
  D -->|"“把这里失败提示改一下”<br/>tapux_read(context)"| A
  G -->|"自然语言微调视觉"| A
  B --> E["离线 HTML 原型<br/>桌面 & 390px 手机"]
  B --> F["自动验收清单<br/>tapux_read(checks)"]
```

- **开源协议**：[MIT License](./LICENSE) — 100% 开源，零费用本地运行与分发。
- **隐私与安全**：纯本地运行，零云端遥测；MCP `context` 仅暴露当前页面/浮层位置，不传任何演练输入值。详见 [SECURITY.md](./SECURITY.md)。
- **免安装在线演示**：由真实 `.tapux` 流程经 `bun run build:demo` 生成（开启 GitHub Pages 后访问 `https://lcpmarvel.github.io/tapux/`）。

---

## 核心特性

| 能力 | 解决的问题与体验 |
| --- | --- |
| **Flow · 全貌画布** | 基于 Excalidraw Frame 呈现页面、弹窗（Modal）、抽屉（Drawer）与浮层（Overlay）。横向主流程、纵向同屏多状态（`variantOf`）；支持按列折叠、`⌘K` 快速跳转、单击控件高亮关联连线与规则、Agent 局部改动绿色 Diff 高亮环，热更新后保持视口与选中对象。 |
| **Play · 真交互演练** | 内置 30 种高频低保真控件与多列布局（`section` / `bar` / `row` / `grid` / `split` / `footer`），支持 `enabledWhen` 条件启用与 `required` 提交校验、选中项 `with` 传参与表格行自动按列名绑定（`{{var \| fallback}}`）、跨记录表单隔离（切单不串值），以及多分支 `on ... when` 与异步 `result` 结果模拟。 |
| **Look · 单页高保真视觉定调** | 在写业务代码前，通过同名伴生 `*.design.html` 单页呈现「上半部 1～2 个核心屏 1:1 实景 + 下半部 `:root` CSS 变量色板与控件状态切片」。严格沙盒隔离，支持全宽 / 1280 / 390 视口切换与原地保留滚动位置热更新，彻底消除从灰白线框到真实代码的视觉盲盒。 |
| **规则驱动自动验收清单** | 每次写入自动执行确定性静态检查（缺入口、断链、等待态缺失失败出口或未禁用提交控件、混用 `&&`/`\|\|` 条件报错等），派生带语义哈希 ID 的拒绝/放行双向验收清单；开发前 Agent 可通过 `tapux_read(mode="checks")` 直接读取交接。 |
| **零依赖离线 HTML 原型** | 一键导出单文件离线 HTML，无需服务器、无外链 CDN，桌面与 390px 手机视口自适应；发给同事或在微信/飞书双击打开即可点演练、切状态并勾选验收项。 |
| **无损本地 MCP 与桥接隔离** | 断线缓存绝不跨项目覆盖文件；非法 DSL 或非 TapUX 文件中止写入并逐字节保留原稿；CLI `init` 拒绝覆盖既有文件；桌面端彻底禁用 `/ui/*` HTTP 路由，浏览器预览模式强制同源校验与会话令牌鉴权。 |

---

## 快速开始

### 方式一：从源码启动浏览器工作台（全平台 · 推荐当前内测使用）

前置要求：[Bun](https://bun.sh) `>= 1.2`、Node.js `>= 20`。

```bash
git clone https://github.com/LcpMarvel/tapux.git
cd tapux
bun install

# 启动浏览器工作台 + 本机 MCP 实时桥接（macOS / Linux / Windows 全平台）
bun run build:web
bun run scripts/serve-web.ts

# 或在 macOS 上启动本地 Electrobun 桌面端
bun run dev
```

### 方式二：编译独立 `tapux-mcp` 二进制并接入 Coding Agent

支持编译免 Bun 运行时的独立原生二进制 `tapux-mcp`，一键接入 **Claude Code**、**Codex**、**Cursor** 与 **Antigravity**：

```bash
# 编译独立原生二进制 -> dist/bin/tapux-mcp
bun run build:mcp

# 查看各客户端配置片段
dist/bin/tapux-mcp setup

# 一键写入指定客户端配置（保留既有配置并自动备份 .tapux.bak）
dist/bin/tapux-mcp install codex      # 支持 claude | codex | cursor | antigravity | all

# 初始化示例 .tapux 文件（目标已存在时拒绝覆盖保护原稿）
dist/bin/tapux-mcp init design/my-flow.tapux

# 命令行执行静态检查并打印验收清单
dist/bin/tapux-mcp check design/my-flow.tapux

# 命令行直接导出零依赖离线 HTML 原型
dist/bin/tapux-mcp export design/my-flow.tapux
```

### 方式三：macOS Homebrew 或 GitHub Releases 安装（发版后可用）

TapUX 走免费开源分发，未使用付费 Apple 开发者证书公证。发布首个 Release Tag（如 `v0.1.0`）后可用：

**Homebrew Cask**（配置说明见 [packaging/homebrew/README.md](./packaging/homebrew/README.md)）：

```bash
brew tap LcpMarvel/tapux
brew install --cask tapux
# 开源版未经 Apple 公证，首次启动前移除隔离属性：
xattr -cr /Applications/TapUX.app
```

**手动下载 `.dmg`**：
1. 前往 [GitHub Releases](https://github.com/LcpMarvel/tapux/releases) 下载 `TapUX-<version>-macos-arm64.dmg`，将 `TapUX.app` 拖入「应用程序」。
2. 首次打开前在终端执行一行移除浏览器下载隔离属性即可启动：
   ```bash
   xattr -cr /Applications/TapUX.app
   ```

---

## MCP 工具一览

`tapux-mcp` 提供 4 个高信噪比工具，11 套基准流程平均完整交互仅约 `~2,004 tokens`：

| 工具 | 职责 |
| --- | --- |
| `tapux_guide` | 返回紧凑 DSL 语法、控件清单、条件启用/必填校验、传参示例与 Look 视觉定调单页规范。 |
| `tapux_read` | 按需读取 `overview`（全貌摘要与 Look 状态）、`screens`（指定屏 DSL）、`context`（当前位于 Flow / Play / Look 的位置上下文）、`checks`（Markdown 验收清单）或 `look`（伴生 `*.design.html` 视觉单页）。 |
| `tapux_write` | 全量创建（`mode="dsl"`）、增量修改（`mode="patch"`）或写入伴生高保真视觉定调单页（`mode="look"`），内置无损校验门禁并触发桌面端/浏览器端原地热重载。 |
| `tapux_shot` | 按需渲染指定屏幕、全貌设计图或 `view="look"` 视觉定调页（PNG，无本地光栅器时干净回退 SVG）用于核对排版。 |

---

## DSL 速览

### 条件启用、必填校验与失败保留重试

```text
flow "删除工作区" preset:desktop

# settings (entry) "工作区设置"
heading "危险区域"
button#delete_btn "删除工作区" danger -> modal confirm_delete

# confirm_delete (modal) "确认删除工作区"
back -> close
input#confirm_name "输入工作区名称" placeholder:"tapux-demo" required
checkbox#ack "我已了解此操作不可撤销"
button#confirm "永久删除" danger enabledWhen:confirm_name="tapux-demo" && ack=on -> state pending

# confirm_delete:pending (variantOf: confirm_delete)
disable confirm, confirm_name, ack
text "正在清理工作区资源..." tone:muted
result failure -> state error keep confirm_delete.confirm_name
result success -> close + navigate deleted

# confirm_delete:error (variantOf: confirm_delete)
text "删除失败：仍有正在运行的任务" tone:error
button#confirm "重试删除" danger -> state pending

# deleted "已删除"
heading "工作区已移除"
back -> settings
```

### 选中项传参与表格行自动绑定

```text
tile#shuang "霜" "shuāng" -> navigate detail with char="霜", pinyin="shuāng"

# detail "单字详情 · {{char | 行}}"
heading "{{char | 行}} · {{pinyin | xíng}}"
```

点击 `table` 表格行会自动按列名（及 `col1`、`col2`...）注入参数，目标抽屉或详情页用 `{{订单号 | #1042}}`、`{{团队 | 星火工坊}}` 动态展示所选行，并在切换不同记录时自动隔离表单输入。

---

## 本地验证与开源自动发布

```bash
# 1. 单元测试（30 项 / 456 次断言：Core 引擎 + 安全桥接 + 真实 MCP stdio + 打包路径）
bun test

# 2. PRD 第 7 节全链路验收测试
bun run eval:e2e

# 3. 11 套基准流程评测（0 重叠、布局耗时 <4 ms、平均 ~2k MCP tokens）
bun run bench

# 4. 生成 5 套零依赖在线演示页（dist/pages/）
bun run build:demo

# 5. 本地构建无证书 macOS DMG + ZIP + SHA256SUMS + tapux.rb
TAPUX_CREATE_DMG=1 bun run release:macos -- --stable
```

### GitHub Actions 自动化（零成本）

- **CI**（[.github/workflows/ci.yml](./.github/workflows/ci.yml)）：每次 push / PR 在 `ubuntu-latest` 与 `macos-15` 自动跑完单测、E2E、11 组基准与三端构建。
- **在线 Demo 站**（[.github/workflows/pages.yml](./.github/workflows/pages.yml)）：推送到主分支自动构建并部署 5 套交互演示页到 GitHub Pages（在仓库 **Settings → Pages → Source** 选择 **GitHub Actions** 启用）。
- **无证书 macOS Release**（[.github/workflows/release.yml](./.github/workflows/release.yml)）：推送版本标签（`git tag v0.1.0 && git push origin v0.1.0`）自动在 `macos-15` 上构建 ad-hoc 签名 `.dmg` / `.zip`、独立 `tapux-mcp`、`SHA256SUMS.txt` 与最新 `tapux.rb`，通过二进制冒烟测试后发布 GitHub Release。

---

## 项目结构

```text
packages/
  core/        # 纯 TypeScript 核心引擎：DSL、继承解析、静态检查、验收清单、CJK 布局、
               # Excalidraw 编解码、Play 状态机、SVG 渲染、离线 HTML 导出
  mcp/         # tapux-mcp stdio 服务、无损写入门禁、本机桥接客户端与 Agent 配置器
src/
  shared/      # Electrobun Bun <-> WebView 强类型 RPC 协议
  bun/         # 桌面主进程：窗口生命周期、文件监听、macOS 文件关联、鉴权桥接服务
  mainview/    # React + Excalidraw 工作台界面（Flow、Play、验收清单、快速跳转、MCP 配置）
packaging/     # Homebrew Cask 模板与分发说明
scripts/       # eval-e2e.ts、bench.ts、serve-web.ts、build-demo-pages.ts、release-macos.ts
.github/       # CI、GitHub Pages 与 macOS Release 工作流
```

---

## 参与贡献与协议

欢迎提交 Issue、PR 或补充基准流程，详见 [CONTRIBUTING.md](./CONTRIBUTING.md) 与 [SECURITY.md](./SECURITY.md)。

本项目基于 [MIT License](./LICENSE) 开源。
