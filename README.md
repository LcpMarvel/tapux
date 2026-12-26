# TapUX

**开源、纯本地运行的低保真交互原型工作台——专为 Coding Agent 与开发者打造。**

Agent 用紧凑 DSL 生成单文件 `.tapux` 流程；人在 **Flow** 看全貌、在 **Play** 点原型、直接在原有对话里说「**这里**把失败提示改成网络超时，保留我刚填的内容」；同一套规则自动同步 Play 演练、**零依赖离线 HTML 原型（桌面 & 手机自适应）**与 **Markdown 验收清单**。

- **开源协议**：[MIT License](./LICENSE)
- **在线免安装体验**：开启 GitHub Pages 后访问 `https://lcpmarvel.github.io/tapux/`（本地也可通过 `bun run build:demo` 生成）
- **隐私承诺**：纯本地运行，零云端遥测；MCP `context` 仅暴露当前界面位置，不传演练输入值。详见 [SECURITY.md](./SECURITY.md)。

---

## 核心特性

- **Flow · 看全貌**：基于 Excalidraw Frame 呈现页面、弹窗（Modal）、抽屉（Drawer）与浮层（Overlay）。横向主流程、纵向同屏状态（`variantOf`）；支持按列折叠、`⌘K` 快速跳转、Agent 局部改动绿色 Diff 高亮环，以及单击控件高亮关联连线与规则；Agent 更新后保留视口与选中目标。
- **Play · 真演练**：支持 30 种高频低保真控件与多列布局（`section` / `bar` / `row` / `grid` / `split` / `footer`），以及：
  - **条件启用与表单校验**：`enabledWhen:confirm_name="tapux-demo" && ack=on` 与 `required` 显式提交拦截，自动派生允许与拒绝两条验收项；
  - **选中项传参与数据插值**：`tile` / `card` / `item` 支持 `-> navigate detail with char="霜"`，表格行点击自动按列名绑定数据，目标页用 `{{订单号 | #1042}}` / `{{char | 行}}` 展示所选行或项；
  - **异步结果多分支与防重复提交**：等待态校验真实提交控件禁用状态，结果模拟支持多条件分支（如 `老用户` / `新用户`），Agent 热改图后原地保留当前抽屉与已填内容。
- **零依赖离线 HTML 原型**：一键导出单文件 HTML（无需服务器、无外链 CDN，桌面与 390px 手机视口自适应），直接发给同事或在微信/飞书双击打开即可点击演练并勾选验收清单。
- **规则驱动自动验收清单**：每次写入自动执行静态检查（缺入口、断链、等待态缺失失败出口、未禁用提交控件等）并派生语义级哈希 ID 的 Markdown 验收清单，开发前可由 Agent 通过 `tapux_read(mode="checks")` 直接读取。
- **无损 MCP 写入与本机安全隔离**：断线缓存绝不跨项目覆盖文件；非法 DSL 或存在阻断错误时中止写入并逐字节保留原文件；桌面端禁用 `/ui/*` HTTP 路由，预览模式强制同源 + 会话令牌鉴权。

---

## 安装与启动

TapUX 走**免费开源分发**，不依赖付费 Apple 开发者证书，提供三种零成本使用方式：

### 方式一：从源码启动浏览器工作台（全平台 · 已实测验证，推荐当前内测使用）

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

### 方式二：macOS Homebrew 安装（发版后可用）

发布首个 GitHub Release 并同步 `homebrew-tapux` 后（见 [packaging/homebrew/README.md](./packaging/homebrew/README.md)），可通过 Homebrew 安装 `TapUX.app` 与 `tapux-mcp`：

```bash
brew tap LcpMarvel/tapux
brew install --cask tapux
# 开源版未经 Apple 开发者公证，首次启动前移除隔离属性：
xattr -cr /Applications/TapUX.app
```

### 方式三：手动下载 macOS `.dmg`（GitHub Releases，发版后可用）

1. 前往 [Releases](https://github.com/LcpMarvel/tapux/releases) 下载 `TapUX-<version>-macos-arm64.dmg`，将 `TapUX.app` 拖入「应用程序」。
2. **关于首次启动提示**：本项目开源免费、暂未购买 Apple 开发者证书公证。首次打开前在终端执行一行移除浏览器下载隔离属性即可正常打开：
   ```bash
   xattr -cr /Applications/TapUX.app
   ```

---

## 接入 Coding Agent（MCP）

桌面应用内置「MCP 配置」弹窗一键写入本机配置；命令行同样支持编译免 Bun 运行时的独立原生二进制 `tapux-mcp`：

```bash
# 编译独立二进制到 dist/bin/tapux-mcp
bun run build:mcp

# 查看各客户端配置片段
dist/bin/tapux-mcp setup

# 一键写入指定客户端配置（保留既有配置并自动备份 .tapux.bak）
dist/bin/tapux-mcp install codex    # 支持 claude | codex | cursor | antigravity | all

# 命令行直接导出零依赖离线 HTML 原型
dist/bin/tapux-mcp export design/saas-admin-console.tapux
```

`tapux-mcp` 提供 4 个轻量工具：

| 工具 | 职责 |
| --- | --- |
| `tapux_guide` | 返回可直接复制执行的紧凑 DSL 语法、控件列表、条件校验与传参示例 |
| `tapux_read` | `overview` 看全貌、`screens` 读指定屏、`context` 读用户当前位置（`这里`）、`checks` 读自动验收清单 |
| `tapux_write` | 全量创建（`mode="dsl"`）或局部修改（`mode="patch"`），含无损校验门禁，返回改动/影响范围与静态诊断 |
| `tapux_shot` | 按需渲染指定屏幕或全貌设计图（PNG / SVG）核对排版 |

---

## DSL 速览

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

选中项传参示例：

```text
tile#shuang "霜" "shuāng" -> navigate detail with char="霜", pinyin="shuāng"

# detail "单字详情 · {{char | 行}}"
heading "{{char | 行}} · {{pinyin | xíng}}"
```

表格行点击自动按列名绑定 `{{订单号 | #1042}}`、`{{团队 | 星火工坊}}` 等占位符。

---

## 验证与开源发版

```bash
# 1. 单元测试（23 项：Core 引擎 + 安全桥接 + 真实 MCP stdio + 打包路径模拟）
bun test

# 2. PRD 第 7 节全链路验收测试
bun run eval:e2e

# 3. 11 套基准流程布局零重叠与 Token 成本评测
bun run bench

# 4. 生成 5 套免安装在线演示页（dist/pages/）
bun run build:demo

# 5. 本地构建无证书 macOS DMG + ZIP + SHA256SUMS + tapux.rb
TAPUX_CREATE_DMG=1 bun run release:macos -- --stable
```

### 自动发布（GitHub Actions，零费用）

- **CI**（`.github/workflows/ci.yml`）：每次 push / PR 在 Ubuntu 与 macOS 上自动跑完测试、E2E、基准与构建。
- **无证书 Release**（`.github/workflows/release.yml`）：推送 tag（`git tag v0.1.0 && git push origin v0.1.0`）自动在 `macos-15` 上构建 ad-hoc 签名的 `.dmg`、`.zip`、独立 `tapux-mcp`、`SHA256SUMS.txt` 与最新 `tapux.rb` 并发布到 GitHub Releases。
- **在线 Demo 站**（`.github/workflows/pages.yml`）：推送到主分支自动构建并部署交互演示站到 GitHub Pages（在仓库 Settings → Pages → Source 选择 **GitHub Actions** 即可启用）。

---

## 项目结构

```text
packages/
  core/        # 纯 TypeScript 核心引擎：DSL、继承解析、静态检查、验收清单、CJK 布局、Excalidraw 编解码、Play 状态机、SVG 渲染、离线 HTML 导出
  mcp/         # tapux-mcp stdio 服务、安全写入校验、本机桥接客户端与 Agent 配置器
src/
  shared/      # Electrobun Bun <-> WebView 强类型 RPC 协议
  bun/         # 桌面主进程：窗口、文件监听、macOS 文件关联、鉴权桥接服务
  mainview/    # React + Excalidraw 工作台界面
design/        # 示例 .tapux 流程文件
packaging/     # Homebrew Cask 模板与发布指南
scripts/       # eval-e2e.ts、bench.ts、serve-web.ts、release-macos.ts、build-demo-pages.ts
.github/       # CI、无证书 macOS Release 与 GitHub Pages 工作流
```

欢迎阅读 [CONTRIBUTING.md](./CONTRIBUTING.md) 参与共建。本项目基于 [MIT License](./LICENSE) 开源。
