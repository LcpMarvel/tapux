# Contributing to TapUX

感谢参与 TapUX 开源共建！TapUX 的核心定位是**给 Coding Agent 与开发者用的低保真交互原型工作台**——保持原语精简、语义清晰、Play / 离线 HTML / 验收清单三端行为一致。

## 本地开发环境

前置要求：
- [Bun](https://bun.sh) `>= 1.2`
- Node.js `>= 20`（用于 Vite 构建前端资源）

```bash
bun install
bun test
bun run eval:e2e
bun run bench
```

启动本地浏览器工作台（含本机实时 MCP 桥接）：

```bash
bun run build:web
bun run scripts/serve-web.ts
```

启动 macOS 原生桌面端（Electrobun）：

```bash
bun run dev
```

## 目录约定

- `packages/core/` — 纯 TypeScript 核心引擎（DSL 解析/序列化、继承与图解析、静态检查、验收清单、CJK 布局、Excalidraw 编解码、Play 运行时、SVG 渲染、独立离线 HTML 导出）
- `packages/mcp/` — `tapux-mcp` stdio 服务、安全写入校验、本机桥接客户端与 Agent 客户端配置工具
- `src/bun/` & `src/shared/` — 桌面主进程与 RPC 协议
- `src/mainview/` — React + Excalidraw 工作台界面

## 提交 PR 前检查清单

1. **三端一致性**：任何交互语义改动（状态流转、校验、分支、参数插值、禁用规则）必须同时保证 `runtime.ts`、`PlayView.tsx`、`export-html.ts` 与 `checklist.ts` 行为一致。
2. **安全边界**：保持桌面端禁用 `/ui/*` HTTP 路由、预览模式同源 + Token 鉴权、MCP `context` 仅暴露位置信息且不含用户输入值。
3. **验证通过**：提交前请确保以下全部命令通过：
   ```bash
   bun test
   bun run eval:e2e
   bun run bench
   bun run build:web
   bun run build:mcp
   ```
4. **克制新增原语**：在提出新控件原语前，请先说明现有 30 种基础控件与 `enabledWhen` / `visibleWhen` / `with` 传参为何无法表达该场景。
