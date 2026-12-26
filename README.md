# TapUX (`tapux.dev`)

**给 Coding Agent 和开发者用的低保真交互原型工作台。**

Agent 画流程，人看全貌（Flow）、点原型（Play）、在原来的对话里提修改意见（MCP「这里」定位）。TapUX 用同一套交互规则驱动原型并自动生成验收清单，视觉风格交给目标项目的组件库和主题。

---

## 核心能力

- **Flow · 看全貌**：基于 Excalidraw Frame 呈现页面、弹窗（Modal）、抽屉（Drawer）与浮层（Overlay）。横向主流程、纵向同屏状态（`variantOf`）；支持平移、缩放、定位、按列折叠/展开同屏状态、`⌘K` 快速跳转（搜页面/状态/控件）、Agent 增量改动的绿色 Diff 高亮环，以及单击选中控件/页面高亮关联连线与规则；屏蔽手工拖拽改图与绘图工具，Agent 更新后保留视口与选中目标。
- **Play · 从用户入口演练**：真实表单输入、单选/复选/开关/标签页、多列布局（`row` / `grid cols:N` / `split`）、B 端高频控件（`table` / `searchbar` / `stepper` / `stat` / `empty`）、条件显隐（`visibleWhen`）、轻提示（`toast`）、吸底导航栏（`@shared <id> (bottom)`）与长屏滚动；维护返回栈与叠层（默认返回先关闭顶层，保留底页表单值与滚动位置）；点击空白处高亮可交互热区；等待态禁用控件与本地防重复提交计数；结果模拟（成功/失败）、分支选择与直接切态统一放置在产品画框之外的演练栏；Agent 更新后就地保留演练位置，状态移除时自动退回默认态并提示。
- **分享交付 · 零依赖离线原型**：一键导出**离线可点 HTML 原型**（单文件、零外部依赖，双击浏览器打开即可交互演练与查看验收清单）或 **Flow 全貌矢量 SVG**，命令行同样支持 `tapux-mcp export <file> [out.html]`。
- **对话里说「这里」**：桌面端与 `tapux-mcp` 通过本机桥接实时同步定位上下文（例如 `upgrade → confirm → error`），仅返回位置信息，不返回用户输入值、不自动上传截图。
- **规则驱动自动验收清单**：每次写入自动执行静态检查（缺入口、断链、等待态缺失失败出口告警「未声明失败处理」等）并生成 Markdown 验收清单，可在 Play 侧栏查看/复制，也可由 Agent 通过 `tapux_read(mode="checks")` 直接读取。
- **独立二进制与一键配置 MCP**：`bun run build:mcp` 编译零依赖原生 `tapux-mcp` 二进制（不依赖用户机器装 Bun）；内置一键写入 Claude Code / Codex CLI / Cursor / Antigravity 本机配置（自动保留现有配置并生成 `.tapux.bak` 备份）。
- **单文件标准 Excalidraw**：沿用 `design/*.tapux.excalidraw`，语义存于元素 `customData.tapux`（入口标记跟随对应 Frame），标准 Excalidraw 可直接查看。

---

## 快速开始

### 1. 安装依赖

```bash
bun install
```

### 2. 启动桌面应用（macOS Electrobun）

```bash
bun run dev
```

或在浏览器中启动预览模式（同时启用本地 MCP 实时桥接）：

```bash
bun run build:web
bun run scripts/serve-web.ts
```

### 3. 接入 Coding Agent（MCP）

编译原生独立二进制（可选，推荐）并查看或一键写入 Claude Code / Codex CLI / Cursor / Antigravity 配置：

```bash
# 编译免运行时的原生 tapux-mcp 二进制到 dist/bin/tapux-mcp
bun run build:mcp

# 查看各客户端配置片段
dist/bin/tapux-mcp setup

# 一键写入指定客户端配置（自动备份原文件为 .tapux.bak）
dist/bin/tapux-mcp install cursor   # 支持 claude | codex | cursor | antigravity | all

# 命令行导出离线可点 HTML 原型
dist/bin/tapux-mcp export design/zizi-bloom.tapux.excalidraw
```

`tapux-mcp` 提供四个轻量工具：

| 工具 | 职责 |
| --- | --- |
| `tapux_guide` | 精简 DSL 语法、可用控件与交互规则示例 |
| `tapux_read` | `overview` 看全貌、`screens` 看指定页面、`context` 读用户正在看的位置（`这里`）、`checks` 获取验收清单 |
| `tapux_write` | 全量创建（`mode="dsl"`）或局部修改（`mode="patch"`），保留无关屏，返回改动/影响范围与静态检查结果 |
| `tapux_shot` | 按需截取指定屏幕/状态（PNG/SVG）核对呈现 |

---

## 常用脚本

```bash
# 单元测试（Core + 真实 MCP stdio 协议测试）
bun test

# PRD 第 7 节全链路验收测试（从零生成、两轮对话改图、重开一致、删失败分支告警、Token 预算与耗时）
bun run eval:e2e

# M2 10 任务基准评测（移动端 & 桌面端 10 套流程的零重叠审计、渲染耗时与 Token 成本）
bun run bench

# 仅预编译独立 MCP 二进制 + macOS 应用图标 + WebView 静态包（无需拉取 Electrobun CLI）
bun run release:macos -- --prep-only

# 构建 macOS Electrobun .app 安装包（若拉取 Electrobun Release 较慢，可配置 HTTPS_PROXY）
bun run release:macos
```

### macOS 签名与公证（M3 分发）

```bash
TAPUX_CODESIGN=1 TAPUX_NOTARIZE=1 TAPUX_CREATE_DMG=1 bun run release:macos -- --stable
```

---

## 项目结构

```text
packages/
  core/        # 纯 TypeScript 核心层：DSL 解析/序列化、继承与公共布局解析、静态检查、验收清单、CJK 布局、Excalidraw 编解码、Patch 影响分析、Play 状态机、无头 SVG 渲染
  mcp/         # tapux-mcp stdio 服务、本地实时桥接客户端、Agent 配置生成与 CLI
src/
  shared/      # Electrobun Bun <-> WebView 强类型 RPC 协议
  bun/         # Electrobun 主进程：窗口、文件监听、macOS 文件关联 open-url、本机 HTTP/SSE 桥接
  mainview/    # React + Excalidraw 桌面工作台（TopBar / Sidebar / FlowView / PlayView / ChecklistDrawer / McpSetupModal）
design/        # 示例 .tapux.excalidraw 流程文件
scripts/       # eval-e2e.ts、bench.ts、serve-web.ts、release-macos.ts
```
