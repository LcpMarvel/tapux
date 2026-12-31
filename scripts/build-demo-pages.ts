#!/usr/bin/env bun
/**
 * Builds zero-dependency static GitHub Pages showcase (`dist/pages/`) containing:
 * - Interactive landing index (`index.html`)
 * - 5 live clickable offline TapUX prototypes (desktop & mobile 390px responsive)
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  exportStandaloneHtmlPrototype,
  M2_BENCHMARK_FLOWS,
  parseTapuxDsl,
  resolveTapuxGraph,
} from "../packages/core/src/index.ts";

const root = resolve(import.meta.dir, "..");
const outDir = join(root, "dist/pages");
const demosDir = join(outDir, "demos");
mkdirSync(demosDir, { recursive: true });

interface DemoEntry {
  slug: string;
  title: string;
  tag: string;
  preset: "mobile" | "desktop";
  summary: string;
  tryHint: string;
  html: string;
  designHtml?: string;
}

function fromSample(id: string) {
  const sample = M2_BENCHMARK_FLOWS.find((s) => s.id === id);
  if (!sample) throw new Error(`Missing sample: ${id}`);
  const graph = resolveTapuxGraph(parseTapuxDsl(sample.dsl).document);
  return {
    html: exportStandaloneHtmlPrototype(graph),
    designHtml: sample.designHtml,
  };
}

const demos: DemoEntry[] = [
  {
    slug: "saas-admin-console",
    title: "SaaS 订单与订阅后台",
    tag: "桌面 B 端 · 选中行传参",
    preset: "desktop",
    summary: "点击任意订单行（如 #1040 木兰教育），右侧抽屉动态展示该行订单详情；选择「发起退款」显示原因输入框，模拟失败后保留输入并重试。",
    tryHint: "试试点击表格第 3 行 #1040 → 切到「发起退款」→ 提交并模拟失败",
    ...fromSample("11-saas-admin-console"),
  },
  {
    slug: "subscription-upgrade",
    title: "订阅升级流程",
    tag: "移动端 · 含 Look 视觉定调单页",
    preset: "mobile",
    summary: "选年付 → 打开右侧抽屉 → 连点确认支付验证防连点禁用（仅 1 次提交）→ 模拟失败保留套餐 → 重试成功并返回；附伴生 Look 高保真视觉定调单页。",
    tryHint: "试试选「年付」→ 升级 → 连点两次「确认支付」，或对比高保真 Look 定调单页",
    ...fromSample("01-subscription-upgrade"),
  },
  {
    slug: "delete-workspace",
    title: "高危删除二次确认",
    tag: "桌面弹窗 · 条件启用",
    preset: "desktop",
    summary: "演示 enabledWhen 条件启用与 required 校验：必须输入 tapux-demo 且勾选确认框后「永久删除」才会解锁，自动派生允许/拒绝两条验收项。",
    tryHint: "试试直接点「永久删除」（锁定）→ 输入 tapux-demo 并勾选复选框解锁",
    ...fromSample("04-delete-workspace-confirm"),
  },
  {
    slug: "oauth-login-branch",
    title: "登录与新手引导分支",
    tag: "移动端 · 必填校验 + 双分支",
    preset: "mobile",
    summary: "空邮箱提交会被必填校验拦截；填写后进入验证态，可在演练栏分别模拟「老用户 → 工作台」与「新用户 → 完善资料」两条路径。",
    tryHint: "试试空邮箱直接点「继续」→ 填邮箱提交 → 分别模拟新/老用户",
    ...fromSample("03-oauth-login-branch"),
  },
  {
    slug: "checkout-coupon",
    title: "电商结算与优惠券浮层",
    tag: "移动端 · 浮层叠加 + 状态保留",
    preset: "mobile",
    summary: "切换配送方式与电子发票开关，叠加优惠券浮层选择后关闭；提交下单进入等待态，模拟失败保留已选配送与发票状态并重试成功。",
    tryHint: "试试切换「次日达」与电子发票 → 选择优惠券 → 提交并模拟失败",
    ...fromSample("05-checkout-coupon"),
  },
];

for (const d of demos) {
  writeFileSync(join(demosDir, `${d.slug}.html`), d.html, "utf8");
  if (d.designHtml) {
    writeFileSync(join(demosDir, `${d.slug}.design.html`), d.designHtml, "utf8");
  }
}

const cardsHtml = demos
  .map(
    (d) => `<div class="card">
      <div class="card-top">
        <span class="tag">${d.tag}</span>
        <span class="preset">${d.preset}</span>
      </div>
      <h2><a class="card-main-link" href="./demos/${d.slug}.html">${d.title}</a></h2>
      <p class="desc">${d.summary}</p>
      <div class="hint">${d.tryHint}</div>
      <div class="card-links">
        <span class="cta">打开可点原型 →</span>
        ${
          d.designHtml
            ? `<a class="cta look-link" href="./demos/${d.slug}.design.html">查看 Look 视觉定调单页 →</a>`
            : ""
        }
      </div>
    </div>`,
  )
  .join("\n");

const indexHtml = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>TapUX · Coding Agent 低保真交互原型工作台（开源演示）</title>
<style>
  :root{--bg:#f8fafc;--surface:#ffffff;--border:#e2e8f0;--ink:#0f172a;--ink2:#475569;--muted:#64748b;--accent:#2563eb;--accent-s:#eff6ff;--accent-b:#bfdbfe;}
  *{box-sizing:border-box}
  body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",sans-serif;background:var(--bg);color:var(--ink);line-height:1.55}
  .wrap{max-width:1020px;margin:0 auto;padding:40px 20px 64px}
  .hero{display:flex;flex-direction:column;gap:14px;margin-bottom:34px}
  .brand{display:inline-flex;align-items:center;gap:10px;font-weight:800;font-size:18px}
  .mark{width:30px;height:30px;border-radius:8px;background:var(--ink);color:#fff;display:inline-flex;align-items:center;justify-content:center;font-size:15px}
  h1{margin:0;font-size:clamp(26px,4.5vw,38px);letter-spacing:-0.025em;line-height:1.2}
  .lead{margin:0;max-width:720px;font-size:16px;color:var(--ink2)}
  .actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:6px}
  .btn{display:inline-flex;align-items:center;gap:6px;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:600;font-size:14px;border:1px solid var(--border);background:var(--surface);color:var(--ink)}
  .btn.primary{background:var(--ink);border-color:var(--ink);color:#fff}
  .btn:hover{opacity:.9}
  .install{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:14px 16px;margin-bottom:32px}
  .install-title{font-size:12.5px;font-weight:700;color:var(--muted);margin-bottom:8px;text-transform:uppercase;letter-spacing:.04em}
  pre{margin:0;padding:10px 12px;border-radius:8px;background:#0f172a;color:#e2e8f0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px;overflow-x:auto}
  .sec-title{font-size:18px;font-weight:700;margin:0 0 14px}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:16px}
  .card{position:relative;display:flex;flex-direction:column;gap:10px;padding:18px;border-radius:14px;background:var(--surface);border:1px solid var(--border);color:inherit;transition:border-color .15s,transform .15s,box-shadow .15s}
  .card:hover{border-color:var(--accent);transform:translateY(-2px);box-shadow:0 12px 28px rgba(15,23,42,.08)}
  .card-main-link{color:inherit;text-decoration:none}
  .card-main-link::after{content:"";position:absolute;inset:0;z-index:1;border-radius:14px}
  .card-links{display:flex;flex-wrap:wrap;gap:12px;align-items:center}
  .look-link{position:relative;z-index:2;text-decoration:none;color:#15803d}
  .look-link:hover{text-decoration:underline}
  .card-top{display:flex;justify-content:space-between;align-items:center;gap:8px}
  .tag{font-size:11.5px;font-weight:600;padding:2px 8px;border-radius:999px;background:var(--accent-s);color:var(--accent);border:1px solid var(--accent-b)}
  .preset{font-size:11px;font-family:ui-monospace,Menlo,monospace;color:var(--muted)}
  .card h2{margin:0;font-size:16.5px}
  .desc{margin:0;font-size:13.5px;color:var(--ink2);flex:1}
  .hint{font-size:12px;color:var(--muted);background:var(--bg);border:1px dashed var(--border);border-radius:8px;padding:8px 10px}
  .cta{font-size:13px;font-weight:600;color:var(--accent)}
  footer{margin-top:44px;padding-top:18px;border-top:1px solid var(--border);font-size:12.5px;color:var(--muted);display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px}
  footer a{color:var(--ink2)}
</style>
</head>
<body>
<div class="wrap">
  <header class="hero">
    <div class="brand"><span class="mark">T</span><span>TapUX</span></div>
    <h1>Agent 画交互流程，人在原型里直接说「这里怎么改」</h1>
    <p class="lead">开源、纯本地运行的低保真交互原型工作台。同一份声明式规则同时驱动 Flow 全貌、Play 演练、零依赖离线 HTML 与自动验收清单，适配 Claude Code / Codex / Cursor / Antigravity。</p>
    <div class="actions">
      <a class="btn primary" href="./demos/saas-admin-console.html">立即体验 SaaS 后台原型</a>
      <a class="btn" href="https://github.com/LcpMarvel/tapux" target="_blank" rel="noreferrer">GitHub 源码 (MIT)</a>
    </div>
  </header>

  <section class="install">
    <div class="install-title">立即在本地体验（全平台源码运行 · 已实测验证）</div>
    <pre>git clone https://github.com/LcpMarvel/tapux.git && cd tapux
bun install && bun run build:web && bun run scripts/serve-web.ts</pre>
  </section>

  <h2 class="sec-title">5 个免安装可点原型（桌面与手机 390px 均自适应）</h2>
  <div class="grid">
    ${cardsHtml}
  </div>

  <footer>
    <span>MIT License · 纯本地运行，零云端遥测</span>
    <span><a href="https://github.com/LcpMarvel/tapux">github.com/LcpMarvel/tapux</a></span>
  </footer>
</div>
</body>
</html>
`;

writeFileSync(join(outDir, "index.html"), indexHtml, "utf8");
console.log(`Built GitHub Pages showcase in ${outDir} (${demos.length} live interactive demos)`);
