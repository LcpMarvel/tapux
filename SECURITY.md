# Security Policy

## 本地隐私与安全边界

TapUX 设计为**纯本地运行**的交互原型工具，不包含任何云端遥测或数据上传：

1. **仅暴露位置的 MCP 上下文**：`tapux_read(mode="context")` 仅向本机 Coding Agent 返回当前查看的文件、页面、叠层、状态与选中控件 ID，不返回用户在 Play 中填写的临时表单内容，也不自动上传截图。
2. **本机桥接隔离**：
   - 原生桌面端（Electrobun）仅通过进程内 RPC 与 WebView 通信，本地 HTTP 服务只开放带随机 `x-tapux-token` 鉴权的 `/api/*` MCP 桥接接口，不开启 `/ui/*` 路由，不设置通配 CORS。
   - 独立浏览器预览模式（`scripts/serve-web.ts`）仅监听 `127.0.0.1`，对 `/ui/*` 强制同源校验 + 会话级 `x-tapux-ui-token` 鉴权 + 文件目录范围限制，且禁止网页直接写入本机 Agent 配置文件。
3. **无损 MCP 写入保护**：断线缓存不会跨项目覆盖其他工作区文件；非法 DSL、空页面或存在阻断错误的写入会中止并逐字节保留原文件。
4. **Look 视觉单页沙盒隔离**：工作台预览伴生 `*.design.html` 时固定使用无 `allow-same-origin` 的 `<iframe sandbox="allow-scripts" srcDoc="...">` 渲染，设计稿运行在独立不透明源（opaque `null` origin）中，无法读取宿主会话令牌、本地存储或本机桥接接口。

## 漏洞反馈

如发现本地桥接越权、路径遍历、配置覆盖或其他安全问题，请通过 GitHub Security Advisories 私密提交，或联系维护者邮箱 `lcpmarvel@gmail.com`。请勿在修复发布前公开披露可利用细节。
