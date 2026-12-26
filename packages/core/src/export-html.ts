import type { AcceptanceChecklist, ResolvedGraph, ResolvedScreen } from "./types.ts";
import { generateAcceptanceChecklist } from "./checklist.ts";

function escHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Generates a 100% self-contained, zero-dependency clickable offline HTML prototype
 * (works double-clicked in any browser, shareable directly in Feishu / WeChat / Slack,
 * responsive across desktop and 390px mobile viewports).
 * Includes full interactive Play engine parity (enabledWhen, required validation,
 * selected-item params & {{var}} interpolation, result branches, switch/checkbox actions,
 * closeRule priority, double-submit guard, overlays, toast) + embedded Acceptance Checklist.
 */
export function exportStandaloneHtmlPrototype(
  graph: ResolvedGraph,
  checklistOverride?: AcceptanceChecklist,
): string {
  const checklist = checklistOverride ?? generateAcceptanceChecklist(graph);

  const screensObj: Record<string, ResolvedScreen> = {};
  for (const id of graph.screenOrder) {
    const sc = graph.screens.get(id);
    if (sc) screensObj[id] = sc;
  }

  const variantsObj: Record<string, string[]> = {};
  for (const [k, v] of graph.variantsByBase.entries()) {
    variantsObj[k] = v;
  }

  const payload = {
    title: graph.document.title,
    preset: graph.document.preset,
    entryScreenId: graph.entryScreenId ?? graph.baseScreens[0] ?? graph.screenOrder[0] ?? "",
    baseScreens: graph.baseScreens,
    variantsByBase: variantsObj,
    screens: screensObj,
    checklist: {
      items: checklist.items,
      warnings: checklist.warnings,
      markdown: checklist.markdown,
    },
  };

  const safeJson = JSON.stringify(payload).replace(/<\/script/gi, "<\\/script");

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escHtml(graph.document.title)} · TapUX 离线可点原型</title>
<style>
  :root{--bg:#f4f6f9;--surface:#fff;--subtle:#f8fafc;--hover:#f1f5f9;--border:#e2e8f0;--border-s:#cbd5e1;--ink:#0f172a;--ink2:#475569;--muted:#64748b;--accent:#2563eb;--accent-s:#eff6ff;--accent-b:#93c5fd;--ok:#15803d;--ok-s:#f0fdf4;--err:#dc2626;--err-s:#fef2f2;--warn:#b45309;--warn-s:#fffbeb;}
  *{box-sizing:border-box}html,body{margin:0;height:100%;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",sans-serif;font-size:13.5px;color:var(--ink);background:var(--bg);overflow:hidden}
  .shell{display:flex;flex-direction:column;height:100%;width:100%}
  .top{height:48px;flex-shrink:0;background:var(--surface);border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;padding:0 12px;gap:8px;min-width:0}
  .brand{display:flex;align-items:center;gap:7px;font-weight:700;font-size:14px;min-width:0;overflow:hidden}
  .brand-t{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .brand-sub{font-weight:400;color:var(--muted);font-size:12px;white-space:nowrap}
  .mark{width:22px;height:22px;border-radius:6px;background:var(--ink);color:#fff;display:inline-flex;align-items:center;justify-content:center;font-size:11px;flex-shrink:0}
  .top-actions{display:flex;align-items:center;gap:6px;flex-shrink:0}
  .btn{height:30px;padding:0 10px;border-radius:6px;border:1px solid var(--border);background:var(--surface);color:var(--ink);font-size:12.5px;font-weight:500;cursor:pointer;display:inline-flex;align-items:center;gap:5px;white-space:nowrap;flex-shrink:0}
  .btn:hover{background:var(--hover)}.btn.active{background:var(--accent-s);color:var(--accent);border-color:var(--accent-b)}
  .mob-only{display:none}
  .body{flex:1;display:flex;min-height:0;min-width:0;position:relative;overflow:hidden}
  .side{width:228px;background:var(--surface);border-right:1px solid var(--border);overflow-y:auto;padding:10px 8px;flex-shrink:0}
  .side-item{width:100%;text-align:left;border:none;background:transparent;padding:6px 8px;border-radius:6px;font-size:13px;color:var(--ink);cursor:pointer;display:flex;justify-content:space-between;align-items:center;gap:6px}
  .side-item:hover{background:var(--hover)}.side-item.active{background:var(--accent-s);color:var(--accent);font-weight:600}
  .side-item.var{padding-left:22px;font-size:12px;color:var(--ink2)}
  .stage-wrap{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;position:relative}
  .stage{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:18px;overflow:auto;background-color:var(--bg);background-image:radial-gradient(#cbd5e1 .85px,transparent .85px);background-size:20px 20px;position:relative}
  .notice{position:absolute;top:10px;left:50%;transform:translateX(-50%);z-index:25;max-width:min(92%,460px);padding:7px 12px;border-radius:8px;background:var(--warn-s);border:1px solid #fcd34d;color:var(--warn);font-size:12px;display:flex;align-items:center;gap:8px;box-shadow:0 6px 18px rgba(15,23,42,.1)}
  .device{position:relative;background:#fff;border:1.5px solid var(--border-s);box-shadow:0 20px 50px rgba(15,23,42,.13);display:flex;flex-direction:column;overflow:hidden;max-width:100%}
  .device.mobile{width:390px;height:min(740px,calc(100vh - 96px));border-radius:26px}
  .device.desktop{width:min(860px,calc(100% - 20px));height:min(620px,calc(100vh - 96px));border-radius:12px}
  .nav{height:48px;flex-shrink:0;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 12px;border-bottom:1px solid var(--border)}
  .nav-title{flex:1;min-width:0;text-align:center;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .nav-id{max-width:110px;font-size:10.5px;font-family:ui-monospace,Menlo,monospace;color:var(--muted);background:var(--subtle);border:1px solid var(--border);border-radius:999px;padding:2px 7px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .scroll{flex:1;overflow-y:auto;padding:16px 16px 26px;display:flex;flex-direction:column;gap:12px;min-height:0}
  .tabbar{flex-shrink:0;display:flex;gap:6px;padding:6px 8px 10px;border-top:1px solid var(--border);background:#fff}
  .tabbtn{flex:1;height:34px;border-radius:8px;border:1px solid transparent;background:transparent;font-size:12.5px;font-weight:500;color:var(--ink2);cursor:pointer}
  .tabbtn.active{background:var(--accent-s);color:var(--accent);border-color:var(--accent-b);font-weight:600}
  .wf-h{margin:0;font-size:18px;font-weight:700}.wf-p{margin:0;font-size:13.5px;color:var(--ink2);line-height:1.5}.wf-p.muted{color:var(--muted)}
  .wf-callout{padding:10px 12px;border-radius:8px;font-size:13px;font-weight:500}
  .wf-callout.error{background:var(--err-s);border:1px solid #fca5a5;color:#b91c1c}
  .wf-callout.warning{background:var(--warn-s);border:1px solid #fcd34d;color:var(--warn)}
  .wf-callout.success{background:var(--ok-s);border:1px solid #86efac;color:var(--ok)}
  .wf-badge{display:inline-flex;align-self:flex-start;padding:3px 10px;border-radius:999px;font-size:12px;background:var(--hover);color:var(--ink2);border:1px solid var(--border)}
  .wf-btn{width:100%;min-height:38px;padding:8px 12px;border-radius:8px;font-size:13.5px;font-weight:600;cursor:pointer;border:1.5px solid var(--border-s);background:#fff;color:var(--ink)}
  .wf-btn.primary{background:var(--ink);border-color:var(--ink);color:#fff}.wf-btn.danger{background:var(--err);border-color:var(--err);color:#fff}.wf-btn.ghost,.wf-btn.link{background:var(--hover);border-color:var(--border);color:var(--accent);font-weight:500}.wf-btn.sm{width:auto;min-height:28px;padding:4px 10px;border-radius:6px;font-size:12px;white-space:nowrap;flex-shrink:0}.wf-btn.dis{background:#e2e8f0;border:1.5px dashed #94a3b8;color:#64748b;cursor:not-allowed}
  .wf-bar{display:flex;align-items:center;justify-content:space-between;gap:8px}.wf-bar>*{min-width:0}.wf-bar .wf-h,.wf-bar .wf-p{flex:1}
  .wf-sec{padding:12px;border-radius:12px;border:1px solid var(--border-s);background:#fff;display:flex;flex-direction:column;gap:10px}.wf-sec.muted{background:var(--subtle)}.wf-sec.dashed{background:var(--subtle);border-style:dashed}.wf-sec-t{font-size:12px;font-weight:600;color:var(--ink2)}
  .wf-tile{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-height:66px;padding:8px 4px;border-radius:10px;border:1px solid var(--border-s);background:#fff;cursor:pointer;color:var(--ink)}.wf-tile:hover{border-color:var(--accent);background:var(--accent-s)}.wf-tile.success{background:var(--ok-s);border-color:#86efac}.wf-tile.muted{background:var(--subtle);color:var(--muted)}.wf-tile-sub{font-size:10.5px;color:var(--muted)}.wf-tile-main{font-size:20px;font-weight:700;line-height:1.15}.wf-tile-bdg{position:absolute;top:4px;right:6px;font-size:10px;font-weight:700;color:var(--accent)}.wf-tile.success .wf-tile-bdg{color:var(--ok)}
  .wf-sb-trig{width:100%;display:flex;align-items:center;gap:8px;padding:9px 12px;border-radius:999px;border:1px solid var(--border-s);background:var(--hover);color:var(--muted);font-size:13px;cursor:pointer;text-align:left}
  .wf-chips{display:flex;flex-wrap:wrap;gap:6px}.wf-chip{padding:4px 11px;border-radius:999px;border:1px solid var(--border-s);background:var(--subtle);color:var(--ink2);font-size:12px;cursor:pointer}.wf-chip.sel{border-color:var(--accent);background:var(--accent-s);color:var(--accent);font-weight:600}
  .wf-prog-track{height:8px;border-radius:999px;background:var(--hover);overflow:hidden}.wf-prog-fill{height:100%;border-radius:999px;background:var(--accent)}.wf-prog-fill.success{background:var(--ok)}.wf-prog-fill.warning{background:var(--warn)}.wf-prog-fill.error{background:var(--err)}
  .wf-chart{padding:10px 12px;border-radius:10px;border:1px solid var(--border-s);background:var(--subtle);display:flex;flex-direction:column;gap:8px}
  .wf-upload{padding:18px 14px;border-radius:10px;border:1.5px dashed var(--border-s);background:var(--subtle);text-align:center;cursor:pointer;width:100%;color:var(--ink2)}
  .wf-bub-row{display:flex}.wf-bub-row.user{justify-content:flex-end}.wf-bub{max-width:84%;padding:9px 12px;border-radius:12px;font-size:13px;line-height:1.45;background:var(--hover);border:1px solid var(--border);color:var(--ink)}.wf-bub-row.user .wf-bub{background:var(--ink);border-color:var(--ink);color:#fff}
  .wf-avatar{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:10px;border:1px solid var(--border);background:#fff;width:100%;text-align:left}.wf-av-c{width:34px;height:34px;border-radius:999px;background:var(--accent-s);border:1px solid var(--accent-b);color:var(--accent);font-weight:700;display:flex;align-items:center;justify-content:center;flex-shrink:0}
  .wf-bc{display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--muted);flex-wrap:wrap}
  .dock-top{flex-shrink:0;display:flex;align-items:center;gap:8px;padding:7px 14px;border-bottom:1px solid var(--border);background:var(--subtle)}
  .dock-footer{flex-shrink:0;padding:10px 14px;border-top:1px solid var(--border);background:#fff;display:flex;flex-direction:column;gap:8px}
  .wf-field{display:flex;flex-direction:column;gap:5px}.wf-lbl{font-size:12px;font-weight:600;color:var(--ink2)}.wf-ferr{font-size:11.5px;color:var(--err)}
  .wf-in{width:100%;padding:8px 10px;border:1.5px solid var(--border-s);border-radius:8px;font-size:13.5px;outline:none}.wf-in.err{border-color:var(--err)}
  .wf-opts{display:grid;grid-template-columns:repeat(auto-fit,minmax(92px,1fr));gap:6px}
  .wf-opt{padding:8px;border-radius:8px;border:1.5px solid var(--border-s);background:#fff;font-size:12.5px;cursor:pointer;text-align:center}
  .wf-opt.sel{border-color:var(--accent);background:var(--accent-s);color:var(--accent);font-weight:600}
  .wf-row{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:8px}
  .wf-grid{display:grid;gap:8px}
  .wf-split{display:grid;grid-template-columns:210px minmax(0,1fr);gap:14px;align-items:start}
  .device.mobile .wf-split{grid-template-columns:1fr}
  .wf-split-l{padding:10px;border-radius:10px;background:var(--subtle);border:1px solid var(--border);display:flex;flex-direction:column;gap:8px}
  .wf-split-r{display:flex;flex-direction:column;gap:12px;min-width:0}
  .wf-card{padding:11px;border-radius:10px;border:1px solid var(--border);background:var(--subtle)}
  .wf-item{width:100%;display:flex;justify-content:space-between;align-items:center;padding:10px 12px;border-radius:8px;border:1px solid var(--border);background:#fff;cursor:pointer;text-align:left;font-size:13px}
  .wf-item:hover{background:var(--subtle)}.wf-item.err{border-color:var(--err)}
  .wf-item.nav-active{background:var(--accent-s);border-color:var(--accent-b);color:var(--accent);font-weight:600;box-shadow:inset 3px 0 0 var(--accent)}
  .wf-stat{padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--subtle)}
  .wf-stat-v{font-size:18px;font-weight:700;margin-top:3px}.wf-stat-v.success{color:var(--ok)}.wf-stat-v.warning{color:var(--warn)}.wf-stat-v.error{color:var(--err)}
  .wf-tbl-wrap{width:100%;overflow-x:auto}
  .wf-tbl{width:100%;border-collapse:collapse;font-size:12.5px;border:1px solid var(--border-s);border-radius:8px;overflow:hidden}
  .wf-tbl th{text-align:left;padding:8px;background:var(--hover);color:var(--ink2)}.wf-tbl td{padding:8px;border-top:1px solid var(--border)}.wf-tbl tr.click{cursor:pointer}.wf-tbl tr.click:hover{background:var(--accent-s)}
  .wf-sb{display:flex;align-items:center;gap:6px;padding:4px 4px 4px 10px;border:1.5px solid var(--border-s);border-radius:8px;background:#fff}
  .wf-sb input{flex:1;min-width:0;border:none;outline:none;font-size:13px}.wf-sb button{padding:6px 10px;border-radius:6px;border:none;background:var(--ink);color:#fff;font-size:12px;font-weight:600;cursor:pointer}
  .wf-empty{padding:22px 14px;border-radius:10px;border:1.5px dashed var(--border-s);background:var(--subtle);text-align:center}
  .wf-step{display:flex;justify-content:space-between;gap:6px;padding:8px 10px;border-radius:8px;background:var(--subtle);border:1px solid var(--border);font-size:12px;color:var(--muted)}
  .wf-step .on{color:var(--accent);font-weight:600}
  .wf-img{border-radius:10px;border:1.5px dashed var(--border-s);background:var(--subtle);display:flex;align-items:center;justify-content:center;color:var(--muted);font-size:12px;padding:0 12px;text-align:center}
  .scrim{position:absolute;inset:0;background:rgba(15,23,42,.34);display:flex;z-index:15}
  .scrim.modal{align-items:center;justify-content:center;padding:18px}.scrim.drawer-right{justify-content:flex-end}.scrim.drawer-left{justify-content:flex-start}.scrim.drawer-bottom,.scrim.overlay{align-items:flex-end;justify-content:center}
  .ov{background:#fff;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 50px rgba(15,23,42,.2)}
  .ov.modal{width:min(330px,92%);max-height:82%;border-radius:14px}.ov.drawer-right,.ov.drawer-left{width:min(330px,86%);height:100%}.ov.drawer-bottom,.ov.overlay{width:100%;max-height:76%;border-radius:16px 16px 0 0}
  .rail{width:280px;background:var(--surface);border-left:1px solid var(--border);padding:14px;display:flex;flex-direction:column;gap:12px;overflow-y:auto;flex-shrink:0}
  .rcard{padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--subtle);display:flex;flex-direction:column;gap:8px}
  .path{font-family:ui-monospace,Menlo,monospace;font-size:12px;color:var(--accent);background:var(--accent-s);border:1px solid var(--accent-b);padding:6px 8px;border-radius:6px;word-break:break-word}
  .sim-ok{border-color:#86efac;background:var(--ok-s);color:var(--ok);font-weight:600}.sim-err{border-color:#fca5a5;background:var(--err-s);color:var(--err);font-weight:600}
  .toast{position:absolute;left:50%;bottom:62px;transform:translateX(-50%);padding:8px 14px;border-radius:999px;background:rgba(15,23,42,.92);color:#fff;font-size:12.5px;z-index:30;max-width:86%;text-align:center}
  .pulse{outline:2.5px solid var(--accent)!important;outline-offset:2px;box-shadow:0 0 0 6px rgba(37,99,235,.22)!important}
  .drawer-cl{width:370px;max-width:100vw;background:#fff;border-left:1px solid var(--border);display:flex;flex-direction:column;flex-shrink:0}
  .cl-row{display:flex;gap:8px;padding:8px 10px;border:1px solid var(--border);border-radius:6px;cursor:pointer;font-size:12.5px;line-height:1.45}
  .cl-row.done{background:var(--ok-s);border-color:#bbf7d0;text-decoration:line-through;color:var(--muted)}
  .mob-sim{display:none;flex-shrink:0;background:var(--surface);border-top:1px solid var(--border);padding:8px 10px;gap:6px;flex-wrap:wrap;align-items:center}
  .drawer-backdrop{display:none;position:fixed;inset:48px 0 0 0;background:rgba(15,23,42,.36);z-index:35}
  @media (max-width: 960px){
    .brand-sub{display:none}
    .mob-only{display:inline-flex}
    .drawer-backdrop.open{display:block}
    .side,.rail,.drawer-cl{position:fixed;top:48px;bottom:0;z-index:40;display:none;box-shadow:0 12px 36px rgba(15,23,42,.2)}
    .side{left:0;width:min(280px,84vw)}.rail,.drawer-cl{right:0;width:min(320px,88vw)}
    .side.open{display:block}.rail.open,.drawer-cl.open{display:flex}
    .stage{padding:10px}
    .device.mobile{width:min(390px,100%);height:100%;border-radius:18px}
    .device.desktop{width:100%;height:100%;border-radius:10px}
    .mob-sim.visible{display:flex}
  }
  @media (max-width: 480px){
    .top{padding:0 8px;gap:6px}
    .btn{padding:0 8px;font-size:12px;height:28px}
    .stage{padding:0}
    .device.mobile{width:100%;height:100%;border:none;border-radius:0;box-shadow:none}
    .device.desktop{width:100%;height:100%;border:none;border-radius:0;box-shadow:none}
    .wf-split{grid-template-columns:1fr}
  }
</style>
</head>
<body>
<div class="shell">
  <header class="top">
    <div class="brand"><span class="mark">T</span><span class="brand-t">${escHtml(graph.document.title)}</span><span class="brand-sub">TapUX 离线可点原型</span></div>
    <div class="top-actions">
      <button class="btn mob-only" id="btn-side">页面</button>
      <button class="btn mob-only" id="btn-rail">演练</button>
      <button class="btn" id="btn-reset">重置</button>
      <button class="btn" id="btn-cl">清单 (${checklist.items.length})</button>
    </div>
  </header>
  <div class="body">
    <div class="drawer-backdrop" id="backdrop"></div>
    <aside class="side" id="sidebar"></aside>
    <div class="stage-wrap">
      <main class="stage" id="stage"></main>
      <div class="mob-sim" id="mobile-sim"></div>
    </div>
    <aside class="rail" id="rail"></aside>
    <aside class="drawer-cl" id="checklist" style="display:none"></aside>
  </div>
</div>
<script>
const DATA = ${safeJson};
const state = {
  pageStack: [],
  overlays: [],
  values: {},
  defaults: {},
  recordKeyByScreen: {},
  validationErrors: {},
  notice: null,
  submitCount: 0,
  lastIgnored: false,
  branchByCtrl: {},
  toast: null,
  hotspot: false,
  sideOpen: false,
  railOpen: false,
  clOpen: false,
  checked: {}
};

function computeParamsKey(params) {
  if (!params) return null;
  const keys = Object.keys(params).sort();
  if (!keys.length) return null;
  return JSON.stringify(keys.map((k) => [k, params[k]]));
}

function resetScreenValues(baseId) {
  const prefix = baseId + ".";
  for (const k of Object.keys(state.values)) {
    if (k.startsWith(prefix)) {
      state.values[k] = Object.prototype.hasOwnProperty.call(state.defaults, k) ? state.defaults[k] : "";
    }
  }
  for (const k of Object.keys(state.defaults)) {
    if (k.startsWith(prefix)) state.values[k] = state.defaults[k];
  }
}

function syncRecordScope(baseId, mergedParams) {
  const nextKey = computeParamsKey(mergedParams);
  if (!nextKey) return;
  const prevKey = state.recordKeyByScreen[baseId];
  if (prevKey !== undefined && prevKey !== nextKey) resetScreenValues(baseId);
  state.recordKeyByScreen[baseId] = nextKey;
}

function interpolate(text, params) {
  if (!text || text.indexOf("{{") === -1) return text;
  return text.replace(/\\{\\{\\s*([^}|]+?)\\s*(?:\\|\\s*([^}]+?)\\s*)?\\}\\}/g, (_, rawKey, rawFb) => {
    const k = String(rawKey).trim();
    if (params && Object.prototype.hasOwnProperty.call(params, k) && params[k] !== "") return params[k];
    if (rawFb !== undefined) return String(rawFb).trim();
    return "{{" + k + "}}";
  });
}

function buildRowParams(cols, row, rowIndex) {
  const p = { rowIndex: String(rowIndex + 1), row: row.join(" | ") };
  for (let i = 0; i < Math.max(cols.length, row.length); i++) {
    const v = row[i] || "";
    p["col" + (i + 1)] = v;
    if (cols[i]) p[cols[i].trim()] = v;
  }
  return p;
}

function activeParams() {
  const hp = state.pageStack[state.pageStack.length - 1];
  const merged = Object.assign({}, hp && hp.params ? hp.params : {});
  for (const ov of state.overlays) {
    if (ov.params) Object.assign(merged, ov.params);
  }
  return merged;
}

function initDefaults() {
  state.values = {};
  state.defaults = {};
  state.validationErrors = {};
  for (const s of Object.values(DATA.screens)) {
    if (s.variantOf) continue;
    for (const c of s.controls) {
      const k = s.baseScreenId + "." + c.id;
      let defVal;
      if (c.defaultValue !== undefined) defVal = c.defaultValue;
      else if (c.options && c.options.length) defVal = c.options[0];
      else if (c.type === "switch" || c.type === "checkbox") defVal = false;
      else if (c.type === "input" || c.type === "textarea" || c.type === "searchbar") defVal = "";
      if (defVal !== undefined) { state.values[k] = defVal; state.defaults[k] = defVal; }
    }
  }
}

function resetPlay(startId) {
  initDefaults();
  state.recordKeyByScreen = {};
  state.submitCount = 0; state.lastIgnored = false; state.toast = null; state.notice = null; state.overlays = [];
  const entry = DATA.screens[startId || DATA.entryScreenId];
  state.pageStack = entry ? [{ base: entry.baseScreenId, id: entry.id, scroll: 0 }] : [];
  render();
}

function activeSurface() {
  const hp = state.pageStack[state.pageStack.length - 1];
  const ov = state.overlays[state.overlays.length - 1];
  return { surface: DATA.screens[(ov || hp)?.id], isOverlay: Boolean(ov), host: hp ? DATA.screens[hp.id] : null };
}

function evalSingleClause(cl, baseId) {
  const key = cl.field.includes(".") ? cl.field : baseId + "." + cl.field;
  const raw = Object.prototype.hasOwnProperty.call(state.values, key) ? state.values[key] : state.values[cl.field];
  const v = raw === undefined ? "" : String(raw);
  if (cl.op === "truthy") return typeof raw === "boolean" ? raw : (v.trim().length > 0 && v !== "false" && v !== "off");
  if (cl.op === "falsy") return typeof raw === "boolean" ? !raw : (v.trim().length === 0 || v === "false" || v === "off");
  const wantTrue = cl.value === "on" || cl.value === "checked" || cl.value === "true";
  const wantFalse = cl.value === "off" || cl.value === "unchecked" || cl.value === "false";
  const isTrue = raw === true || v === "true" || v === "on";
  const isFalse = raw === false || v === "false" || v === "off" || raw === undefined;
  if (cl.op === "=") return wantTrue ? isTrue : (wantFalse ? isFalse : v === cl.value);
  if (cl.op === "!=") return wantTrue ? !isTrue : (wantFalse ? !isFalse : v !== cl.value);
  return v.includes(cl.value);
}

function evalCond(expr, baseId) {
  if (!expr) return true;
  if (expr.clauses) {
    return expr.combinator === "or"
      ? expr.clauses.some((c) => evalSingleClause(c, baseId))
      : expr.clauses.every((c) => evalSingleClause(c, baseId));
  }
  return evalSingleClause(expr, baseId);
}

function condMentionsField(expr, ctrlId, fullKey) {
  if (!expr) return false;
  const list = expr.clauses ? expr.clauses : [expr];
  return list.some((c) => c.field === ctrlId || c.field === fullKey);
}

function resolveStateId(cur, stName) {
  if (stName === "default" || stName === cur.baseScreenId) return cur.baseScreenId;
  const cand = cur.baseScreenId + ":" + stName;
  return DATA.screens[cand] ? cand : (DATA.screens[stName] ? stName : cand);
}

let toastTimer = null;
function showToast(msg) {
  state.toast = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { state.toast = null; render(); }, 2500);
}

function execSteps(steps, resetFields, runtimeParams) {
  state.validationErrors = {};
  state.notice = null;
  if (resetFields && resetFields.length) {
    const cur = activeSurface().surface;
    for (const r of resetFields) {
      const k = r.includes(".") ? r : (cur ? cur.baseScreenId + "." + r : r);
      state.values[k] = Object.prototype.hasOwnProperty.call(state.defaults, k) ? state.defaults[k] : "";
    }
  }
  const toastParams = Object.assign({}, activeParams(), runtimeParams || {});
  for (const st of steps) {
    if (st.type === "toast") { showToast(interpolate(st.message, toastParams)); continue; }
    if (st.type === "close") { if (st.all) state.overlays = []; else state.overlays.pop(); continue; }
    if (st.type === "back") { if (state.overlays.length) state.overlays.pop(); else if (state.pageStack.length > 1) state.pageStack.pop(); continue; }
    if (st.type === "open") {
      const t = DATA.screens[st.target];
      const merged = (runtimeParams || st.params) ? Object.assign({}, runtimeParams || {}, st.params || {}) : undefined;
      if (t) {
        syncRecordScope(t.baseScreenId, merged);
        state.overlays.push({ base: t.baseScreenId, id: t.id, kind: t.kind !== "page" ? t.kind : st.kind, placement: t.placement || st.placement, scroll: 0, params: merged });
      }
    } else if (st.type === "navigate") {
      const t = DATA.screens[st.target];
      if (!t) continue;
      const merged = (runtimeParams || st.params) ? Object.assign({}, runtimeParams || {}, st.params || {}) : undefined;
      syncRecordScope(t.baseScreenId, merged);
      if (t.kind !== "page") state.overlays.push({ base: t.baseScreenId, id: t.id, kind: t.kind, placement: t.placement, scroll: 0, params: merged });
      else {
        const idx = state.pageStack.findIndex((p) => p.base === t.baseScreenId);
        if (idx !== -1) {
          state.pageStack = state.pageStack.slice(0, idx + 1);
          state.pageStack[idx].id = t.id;
          if (merged) state.pageStack[idx].params = merged;
        } else {
          state.pageStack.push({ base: t.baseScreenId, id: t.id, scroll: 0, params: merged });
        }
      }
    } else if (st.type === "state") {
      const targetSlot = state.overlays.length ? state.overlays[state.overlays.length - 1] : state.pageStack[state.pageStack.length - 1];
      if (targetSlot) {
        const cur = DATA.screens[targetSlot.id];
        const nxt = resolveStateId(cur, st.state);
        if (DATA.screens[nxt]) {
          targetSlot.id = nxt;
          if (st.params) targetSlot.params = Object.assign({}, targetSlot.params || {}, st.params);
        }
      }
    }
  }
}

function getMissingRequired(surface) {
  const missing = [];
  for (const c of surface.controls) {
    if (!c.required || c.effectiveDisabled || !evalCond(c.visibleWhen, surface.baseScreenId)) continue;
    const v = state.values[surface.baseScreenId + "." + c.id];
    if (c.type === "checkbox" || c.type === "switch") {
      if (v !== true) missing.push(c);
    } else if (["input","textarea","select","radio","chips","upload"].includes(c.type)) {
      if (typeof v !== "string" || v.trim().length === 0) missing.push(c);
    }
  }
  return missing;
}

function triggerCtrl(ctrlId, runtimeParams) {
  const { surface } = activeSurface();
  if (!surface) return;
  const c = surface.controls.find((x) => x.id === ctrlId);
  if (!c) return;
  if (c.effectiveDisabled) { state.lastIgnored = true; render(); return; }
  if (c.enabledWhen && !evalCond(c.enabledWhen, surface.baseScreenId)) { state.lastIgnored = true; render(); return; }
  state.lastIgnored = false;
  const rules = surface.rules.filter((r) => r.controlId === ctrlId && (r.trigger === "click" || r.trigger === "submit" || r.trigger === "change"));
  if (!rules.length) return;
  const chosenCond = state.branchByCtrl[ctrlId];
  let chosenRule = null;
  let steps = [], reset;
  if (chosenCond) {
    const condMatch = rules.find((r) => r.condition === chosenCond);
    if (condMatch) {
      chosenRule = condMatch; steps = condMatch.steps; reset = condMatch.reset;
    } else {
      for (const r of rules) {
        const b = (r.branches || []).find((x) => x.condition === chosenCond);
        if (b) { chosenRule = r; steps = b.steps; reset = b.reset; break; }
      }
    }
  }
  if (!chosenRule) {
    chosenRule = rules[0];
    if (chosenRule.branches && chosenRule.branches.length) {
      steps = chosenRule.branches[0].steps; reset = chosenRule.branches[0].reset;
    } else {
      steps = chosenRule.steps; reset = chosenRule.reset;
    }
  }
  const entersWait = steps.some((s) => {
    if (s.type === "state") {
      const t = DATA.screens[resolveStateId(surface, s.state)];
      return Boolean(t?.isWaitingState && !t.passive);
    }
    if (s.type === "navigate" || s.type === "open") {
      const t = DATA.screens[s.target];
      return Boolean(t?.isWaitingState && !t.passive);
    }
    return false;
  });
  const isOnlyDismiss = steps.length > 0 && steps.every((s) => s.type === "close" || s.type === "back");
  const hasBranches = Boolean(chosenRule.branches && chosenRule.branches.length);
  const opensOverlay = steps.some((s) => s.type === "open");
  const isFormSubmit = !isOnlyDismiss && (
    entersWait ||
    (!hasBranches && !opensOverlay && (
      (chosenRule.trigger === "submit" && c.type !== "searchbar") ||
      (c.type === "button" && (c.variant === "primary" || c.variant === "danger") && steps.some((s) => s.type === "navigate" || s.type === "toast"))
    ))
  );
  if (isFormSubmit) {
    const missing = getMissingRequired(surface);
    if (missing.length) {
      const errs = {};
      for (const mc of missing) {
        errs[surface.baseScreenId + "." + mc.id] = (mc.type === "checkbox" || mc.type === "switch") ? ("请先勾选「" + mc.label + "」") : ("请填写「" + mc.label + "」");
      }
      state.validationErrors = errs;
      state.notice = "请先完成必填项：" + missing.map((m) => "「" + m.label + "」").join("、");
      state.lastIgnored = true;
      render();
      return;
    }
  }
  if (entersWait || (chosenRule.trigger === "submit" && c.type !== "searchbar")) state.submitCount++;
  const implicitParams = ["tile","card","item","avatar"].includes(c.type)
    ? Object.assign({ id: c.id, label: c.label }, c.subtitle ? { subtitle: c.subtitle } : {}, c.badge ? { badge: c.badge } : {})
    : undefined;
  const mergedRuntime = (implicitParams || runtimeParams) ? Object.assign({}, implicitParams || {}, runtimeParams || {}) : undefined;
  execSteps(steps, reset, mergedRuntime);
  render();
}

function simulateResult(resultName, branchCondition) {
  const { surface } = activeSurface();
  if (!surface) return;
  const rule = (surface.resultRules || []).find((r) => r.resultName === resultName);
  if (!rule) return;
  if (rule.branches && rule.branches.length) {
    const chosen = (branchCondition ? rule.branches.find((b) => b.condition === branchCondition) : null) || rule.branches[0];
    execSteps(chosen.steps, chosen.reset);
  } else {
    execSteps(rule.steps, rule.reset);
  }
  render();
}

function triggerBack() {
  const { surface } = activeSurface();
  state.validationErrors = {};
  state.notice = null;
  if (surface && surface.backRule) execSteps(surface.backRule.steps, surface.backRule.reset);
  else if (state.overlays.length) state.overlays.pop();
  else if (state.pageStack.length > 1) state.pageStack.pop();
  render();
}

function triggerClose() {
  const { surface } = activeSurface();
  if (surface && surface.closeRule) {
    execSteps(surface.closeRule.steps, surface.closeRule.reset);
    render();
    return;
  }
  triggerBack();
}

function jumpTo(id) {
  const t = DATA.screens[id];
  if (!t) return;
  state.validationErrors = {};
  state.notice = null;
  if (t.kind !== "page") {
    const idx = state.overlays.findIndex((o) => o.base === t.baseScreenId);
    const prev = idx !== -1 ? state.overlays[idx] : null;
    const entry = {
      base: t.baseScreenId,
      id: t.id,
      kind: t.kind,
      placement: t.placement,
      scroll: prev ? prev.scroll : 0,
      params: prev ? prev.params : undefined,
    };
    if (idx !== -1) state.overlays[idx] = entry; else state.overlays.push(entry);
  } else {
    state.overlays = [];
    const top = state.pageStack[state.pageStack.length - 1];
    if (top && top.base === t.baseScreenId) top.id = t.id;
    else state.pageStack = [{ base: t.baseScreenId, id: t.id, scroll: 0 }];
  }
  state.sideOpen = false;
  render();
}

function flashHotspot() {
  state.hotspot = true; render();
  setTimeout(() => { state.hotspot = false; render(); }, 600);
}

function el(tag, attrs, children) {
  const node = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else if (k === "style") node.style.cssText = v;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  if (children) for (const ch of (Array.isArray(children) ? children : [children])) {
    if (ch === null || ch === undefined || ch === false) continue;
    node.appendChild(typeof ch === "string" ? document.createTextNode(ch) : ch);
  }
  return node;
}

function renderCtrl(screen, rawC, isTop, params) {
  const c = Object.assign({}, rawC, {
    label: interpolate(rawC.label, params),
    subtitle: rawC.subtitle ? interpolate(rawC.subtitle, params) : undefined,
    placeholder: rawC.placeholder ? interpolate(rawC.placeholder, params) : undefined,
    badge: rawC.badge ? interpolate(rawC.badge, params) : undefined,
    options: rawC.options ? rawC.options.map((o) => interpolate(o, params)) : undefined,
  });
  const key = screen.baseScreenId + "." + c.id;
  const val = state.values[key];
  const ferr = state.validationErrors[key];
  const waitDis = Boolean(c.effectiveDisabled);
  const condMet = evalCond(c.enabledWhen, screen.baseScreenId);
  const dis = waitDis || !condMet;
  const hasRule = Boolean(c.action) || (screen.rules || []).some((r) => r.controlId === c.id);
  const interactive = ["button","input","textarea","searchbar","select","radio","switch","checkbox","tabs","chips","item","tile","upload"].includes(c.type) || ((c.type === "table" || c.type === "card" || c.type === "avatar") && hasRule);
  const pulse = state.hotspot && isTop && interactive && !dis ? " pulse" : "";

  if (c.type === "heading") return el("h2", { class: "wf-h", style: c.size === "sm" || c.group?.kind === "bar" ? "font-size:14.5px" : "" }, c.label);
  if (c.type === "text") {
    if (["error","warning","success"].includes(c.tone)) return el("div", { class: "wf-callout " + c.tone }, c.label);
    return el("p", { class: "wf-p" + (c.tone === "muted" ? " muted" : "") }, c.label);
  }
  if (c.type === "badge") return el("span", { class: "wf-badge" }, c.label);
  if (c.type === "divider") return el("hr", { style: "border:none;border-top:1px solid var(--border);margin:2px 0" });
  if (c.type === "button") {
    const sm = c.size === "sm" || c.group?.kind === "bar";
    const v = c.variant || (!sm && hasRule ? "primary" : "secondary");
    const cls = "wf-btn " + (dis ? "dis" : v) + (sm ? " sm" : "") + pulse;
    return el("button", { class: cls, "aria-disabled": dis ? "true" : "false", "data-i": "1", onClick: (e) => { e.stopPropagation(); triggerCtrl(c.id); } }, c.label + (waitDis && !sm ? "（处理中）" : ""));
  }
  if (c.type === "select" || c.type === "radio" || c.type === "tabs") {
    const cur = String(val ?? c.defaultValue ?? (c.options?.[0] ?? ""));
    const grid = el("div", { class: "wf-opts" + pulse, style: c.type === "tabs" && (c.options?.length || 0) > 4 ? "grid-template-columns:repeat(4,1fr)" : "" },
      (c.options || []).map((o) => el("button", {
        class: "wf-opt" + (cur === o ? " sel" : ""), "data-i": "1",
        onClick: (e) => { e.stopPropagation(); if (dis) return; state.values[key] = o; delete state.validationErrors[key]; state.notice = null; if (hasRule) triggerCtrl(c.id); else render(); }
      }, o))
    );
    return el("div", { class: "wf-field" }, [c.label && c.label !== c.id ? el("span", { class: "wf-lbl" }, c.label) : null, grid]);
  }
  if (c.type === "input" || c.type === "textarea") {
    const inp = el(c.type === "textarea" ? "textarea" : "input", {
      class: "wf-in" + (ferr ? " err" : "") + pulse, "data-i": "1", "data-field-key": key, placeholder: c.placeholder || ("输入" + c.label + "..."),
      onInput: (e) => {
        state.values[key] = e.target.value;
        const hadErr = Boolean(state.validationErrors[key]) || Boolean(state.notice);
        delete state.validationErrors[key];
        state.notice = null;
        const hasDep = hadErr || screen.controls.some((x) => condMentionsField(x.visibleWhen, c.id, key) || condMentionsField(x.enabledWhen, c.id, key));
        if (hasDep) {
          const pos = e.target.selectionStart;
          render();
          const matches = document.querySelectorAll('[data-field-key]');
          let ref = null;
          for (const m of matches) { if (m.getAttribute("data-field-key") === key) ref = m; }
          if (ref) { ref.focus(); try { ref.setSelectionRange(pos, pos); } catch {} }
        }
      },
      onKeydown: (e) => { if (c.type === "input" && e.key === "Enter" && hasRule) { e.preventDefault(); triggerCtrl(c.id); } }
    });
    inp.value = String(val ?? ""); if (dis) inp.disabled = true;
    return el("div", { class: "wf-field" }, [
      el("span", { class: "wf-lbl" }, c.label + (c.required ? " *" : "")),
      inp,
      ferr ? el("span", { class: "wf-ferr" }, ferr) : null
    ]);
  }
  if (c.type === "searchbar") {
    const isTrigger = c.action && !(c.action.branches && c.action.branches.length) && c.action.steps.some((s) => s.type === "navigate" || s.type === "open");
    if (isTrigger) {
      return el("button", { class: "wf-sb-trig" + pulse, "data-i": "1", onClick: (e) => { e.stopPropagation(); triggerCtrl(c.id); } }, "🔍 " + (c.placeholder || c.label || "搜索..."));
    }
    const inp = el("input", {
      "data-field-key": key,
      placeholder: c.placeholder || c.label || "搜索...",
      onInput: (e) => {
        state.values[key] = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const ref = document.querySelector('[data-field-key="' + key + '"]');
        if (ref) { ref.focus(); try { ref.setSelectionRange(pos, pos); } catch {} }
      },
      onKeydown: (e) => { if (e.key === "Enter" && hasRule) { e.preventDefault(); triggerCtrl(c.id); } }
    });
    inp.value = String(val ?? "");
    const clr = inp.value ? el("button", { style: "background:transparent;color:var(--muted);padding:4px 6px", onClick: () => { state.values[key] = ""; render(); } }, "×") : null;
    return el("div", { class: "wf-sb" + pulse, "data-i": "1", onClick: (e) => e.stopPropagation() }, [
      inp, clr, el("button", { onClick: () => triggerCtrl(c.id) }, "搜索")
    ]);
  }
  if (c.type === "switch" || c.type === "checkbox") {
    const chk = el("input", {
      type: "checkbox",
      onChange: (e) => {
        if (dis) return;
        state.values[key] = e.target.checked;
        delete state.validationErrors[key];
        state.notice = null;
        if (hasRule) triggerCtrl(c.id);
        else render();
      }
    });
    chk.checked = Boolean(val); if (dis) chk.disabled = true;
    return el("div", { class: "wf-field" }, [
      el("label", { class: "wf-item" + (ferr ? " err" : "") + pulse, "data-i": "1", onClick: (e) => e.stopPropagation() }, [el("span", null, c.label + (c.required ? " *" : "")), chk]),
      ferr ? el("span", { class: "wf-ferr" }, ferr) : null
    ]);
  }
  if (c.type === "card") {
    const body = [el("div", { style: "font-weight:600" }, c.label), c.subtitle ? el("div", { style: "font-size:12px;color:var(--muted);margin-top:3px" }, c.subtitle) : null];
    if (hasRule) return el("button", { class: "wf-card" + pulse, style: "width:100%;text-align:left;cursor:pointer", "data-i": "1", onClick: (e) => { e.stopPropagation(); triggerCtrl(c.id); } }, body);
    return el("div", { class: "wf-card" }, body);
  }
  if (c.type === "tile") {
    return el("button", { class: "wf-tile " + (c.tone || "") + pulse, "data-i": "1", onClick: (e) => { e.stopPropagation(); if (hasRule) triggerCtrl(c.id); } }, [
      c.badge ? el("span", { class: "wf-tile-bdg" }, c.badge) : null,
      c.subtitle ? el("span", { class: "wf-tile-sub" }, c.subtitle) : null,
      el("span", { class: "wf-tile-main" }, c.label)
    ]);
  }
  if (c.type === "stat") return el("div", { class: "wf-stat" }, [el("div", { style: "font-size:11.5px;color:var(--muted)" }, c.label), el("div", { class: "wf-stat-v " + (c.tone || "") }, c.subtitle || "—")]);
  if (c.type === "empty") return el("div", { class: "wf-empty" }, [el("div", { style: "font-weight:600;color:var(--ink2)" }, c.label), c.subtitle ? el("div", { style: "font-size:12px;color:var(--muted);margin-top:4px" }, c.subtitle) : null]);
  if (c.type === "stepper") {
    const steps = c.options || []; const ai = Math.max(0, steps.indexOf(String(c.defaultValue || steps[0] || "")));
    return el("div", { class: "wf-step" }, steps.map((s, i) => el("span", { class: i <= ai ? "on" : "" }, (i + 1) + ". " + s)));
  }
  if (c.type === "table") {
    const cols = c.options || ["名称","状态"]; const rows = c.rows || [cols.map(() => "—")];
    return el("div", { class: "wf-field" }, [
      c.label && c.label !== c.id ? el("span", { class: "wf-lbl" }, c.label) : null,
      el("div", { class: "wf-tbl-wrap" }, el("table", { class: "wf-tbl" + pulse, "data-i": hasRule ? "1" : undefined }, [
        el("thead", null, el("tr", null, cols.map((h) => el("th", null, h)))),
        el("tbody", null, rows.map((r, rIdx) => el("tr", { class: hasRule ? "click" : "", onClick: (e) => { if (hasRule) { e.stopPropagation(); triggerCtrl(c.id, buildRowParams(cols, r, rIdx)); } } }, cols.map((_, ci) => el("td", null, r[ci] || "")))))
      ]))
    ]);
  }
  if (c.type === "list") return el("div", { class: "wf-field" }, [el("span", { class: "wf-lbl" }, c.label), el("div", { class: "wf-card", style: "padding:0" }, (c.options || []).map((x, i) => el("div", { style: "padding:9px 11px;" + (i ? "border-top:1px solid var(--border)" : "") }, x)))]);
  if (c.type === "item") {
    const navStep = c.action?.steps?.find((s) => s.type === "navigate");
    const isLeftNavActive = c.group?.slot === "left" && navStep && navStep.target === screen.baseScreenId;
    return el("button", { class: "wf-item" + (isLeftNavActive ? " nav-active" : "") + pulse, "data-i": "1", onClick: (e) => { e.stopPropagation(); if (!isLeftNavActive) triggerCtrl(c.id); } }, [
      el("div", { style: "min-width:0;flex:1" }, [el("div", null, c.label), c.subtitle ? el("div", { style: "font-size:11.5px;color:var(--muted);margin-top:2px" }, c.subtitle) : null]),
      el("div", { style: "display:inline-flex;align-items:center;gap:6px;flex-shrink:0" }, [c.badge ? el("span", { style: "font-size:11.5px;color:var(--muted)" }, c.badge) : null, el("span", { style: isLeftNavActive ? "color:var(--accent)" : "color:#94a3b8" }, "›")])
    ]);
  }
  if (c.type === "chips") {
    const curRaw = String(val ?? c.defaultValue ?? (c.options?.[0] ?? ""));
    const curSet = new Set(c.multi ? curRaw.split(",").filter(Boolean) : [curRaw]);
    return el("div", { class: "wf-field" }, [
      c.label && c.label !== c.id ? el("span", { class: "wf-lbl" }, c.label) : null,
      el("div", { class: "wf-chips" + pulse }, (c.options || []).map((o) => el("button", {
        class: "wf-chip" + (curSet.has(o) ? " sel" : ""), "data-i": "1",
        onClick: (e) => {
          e.stopPropagation(); if (dis) return;
          if (c.multi) { const nxt = new Set(curSet); if (nxt.has(o)) nxt.delete(o); else nxt.add(o); state.values[key] = Array.from(nxt).join(","); }
          else state.values[key] = o;
          if (hasRule) triggerCtrl(c.id); else render();
        }
      }, o)))
    ]);
  }
  if (c.type === "progress") {
    const pct = Math.max(0, Math.min(100, c.value ?? 50));
    return el("div", { class: "wf-field" }, [
      el("div", { style: "display:flex;justify-content:space-between;font-size:12px" }, [el("span", { style: "color:var(--ink2);font-weight:500" }, c.label), el("strong", null, pct + "%")]),
      el("div", { class: "wf-prog-track" }, el("div", { class: "wf-prog-fill " + (c.tone || ""), style: "width:" + pct + "%" }))
    ]);
  }
  if (c.type === "chart") {
    const k = c.chartType || "line";
    const svg = k === "bar"
      ? '<svg viewBox="0 0 240 80" width="100%" height="84"><rect x="12" y="42" width="24" height="34" rx="3" fill="#cbd5e1"/><rect x="50" y="24" width="24" height="52" rx="3" fill="#cbd5e1"/><rect x="88" y="34" width="24" height="42" rx="3" fill="#cbd5e1"/><rect x="126" y="14" width="24" height="62" rx="3" fill="#cbd5e1"/><rect x="164" y="28" width="24" height="48" rx="3" fill="#cbd5e1"/><rect x="202" y="8" width="24" height="68" rx="3" fill="#2563eb"/></svg>'
      : (k === "pie"
        ? '<svg viewBox="0 0 240 80" width="100%" height="84"><circle cx="52" cy="40" r="28" fill="none" stroke="#e2e8f0" stroke-width="10"/><circle cx="52" cy="40" r="28" fill="none" stroke="#2563eb" stroke-width="10" stroke-dasharray="96 176"/><text x="104" y="36" font-size="11" fill="#334155">● 主项 54%</text><text x="104" y="54" font-size="11" fill="#64748b">● 其它 46%</text></svg>'
        : '<svg viewBox="0 0 240 80" width="100%" height="84"><line x1="8" y1="74" x2="232" y2="74" stroke="#cbd5e1"/><polyline points="12,58 56,42 100,48 144,26 188,32 228,12" fill="none" stroke="#2563eb" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>');
    const box = el("div", { class: "wf-chart" }, [el("div", { style: "font-size:12px;font-weight:600;color:var(--ink2)" }, c.label)]);
    const wrap = document.createElement("div"); wrap.innerHTML = svg; box.appendChild(wrap);
    return box;
  }
  if (c.type === "upload") {
    const picked = state.values[key];
    return el("div", { class: "wf-field" }, [
      el("button", { class: "wf-upload" + pulse, "data-i": "1", onClick: (e) => { e.stopPropagation(); state.values[key] = picked ? "" : "示例文件.pdf"; delete state.validationErrors[key]; state.notice = null; if (hasRule) triggerCtrl(c.id); else render(); } }, [
        el("div", { style: "font-weight:600;font-size:13px" }, picked ? "✓ 已选择：" + picked : "↑ " + c.label),
        c.subtitle ? el("div", { style: "font-size:11.5px;color:var(--muted);margin-top:4px" }, c.subtitle) : null
      ]),
      ferr ? el("span", { class: "wf-ferr" }, ferr) : null
    ]);
  }
  if (c.type === "bubble") return el("div", { class: "wf-bub-row " + (c.role || "ai") }, el("div", { class: "wf-bub" }, c.label));
  if (c.type === "avatar") {
    const init = Array.from((c.label || "U").trim())[0] || "U";
    const children = [el("div", { class: "wf-av-c" }, init), el("div", { style: "flex:1;min-width:0" }, [el("div", { style: "font-weight:600" }, c.label), c.subtitle ? el("div", { style: "font-size:11.5px;color:var(--muted)" }, c.subtitle) : null]), c.badge ? el("span", { class: "wf-badge" }, c.badge) : null];
    if (hasRule) return el("button", { class: "wf-avatar" + pulse, style: "cursor:pointer", "data-i": "1", onClick: (e) => { e.stopPropagation(); triggerCtrl(c.id); } }, children);
    return el("div", { class: "wf-avatar" }, children);
  }
  if (c.type === "breadcrumb") {
    const parts = (c.options && c.options.length ? c.options : [c.label]);
    const nodes = [];
    parts.forEach((p, idx) => { if (idx) nodes.push(el("span", null, "/")); nodes.push(el("span", { style: idx === parts.length - 1 ? "color:var(--ink);font-weight:600" : "" }, p)); });
    return el("div", { class: "wf-bc" }, nodes);
  }
  if (c.type === "image") return el("div", { class: "wf-img", style: "height:" + (c.height || 108) + "px" }, "[占位图] " + c.label);
  return el("div", { class: "wf-card", style: "background:#fefce8;border-style:dashed;color:#854d0e;font-size:12px" }, "备注：" + c.label);
}

function renderFlowItems(screen, list, isTop, params) {
  const out = [];
  for (let i = 0; i < list.length; ) {
    const g = list[i].group;
    if (g && (g.kind === "row" || g.kind === "grid" || g.kind === "bar")) {
      const batch = [list[i]]; let j = i + 1;
      while (j < list.length && list[j].group?.id === g.id) { batch.push(list[j]); j++; }
      const cls = g.kind === "bar" ? "wf-bar" : (g.kind === "row" ? "wf-row" : "wf-grid");
      out.push(el("div", { class: cls, style: g.kind === "grid" ? "grid-template-columns:repeat(" + (g.cols || 2) + ",minmax(0,1fr))" : "" }, batch.map((c) => renderCtrl(screen, c, isTop, params))));
      i = j; continue;
    }
    out.push(renderCtrl(screen, list[i], isTop, params)); i++;
  }
  return out;
}

function renderLinear(screen, list, isTop, params) {
  const out = [];
  for (let i = 0; i < list.length; ) {
    const sec = list[i].section;
    if (sec) {
      const batch = [list[i]]; let j = i + 1;
      while (j < list.length && list[j].section?.id === sec.id) { batch.push(list[j]); j++; }
      out.push(el("section", { class: "wf-sec " + (sec.tone || "") }, [
        sec.title ? el("div", { class: "wf-sec-t" }, interpolate(sec.title, params)) : null,
        ...renderFlowItems(screen, batch, isTop, params)
      ]));
      i = j; continue;
    }
    const run = []; let j = i;
    while (j < list.length && !list[j].section) { run.push(list[j]); j++; }
    out.push(...renderFlowItems(screen, run, isTop, params));
    i = j;
  }
  return out;
}

function renderBody(screen, isTop, params, scrollSlot) {
  const vis = screen.controls.filter((c) => c.dock !== "bottom" && c.dock !== "top" && c.dock !== "footer" && evalCond(c.visibleWhen, screen.baseScreenId));
  const nodes = [];
  for (let i = 0; i < vis.length; ) {
    if (vis[i].group?.slot || vis[i].group?.kind === "split") {
      const L = [], R = []; let j = i;
      while (j < vis.length && (vis[j].group?.slot || vis[j].group?.kind === "split")) { if (vis[j].group.slot === "left") L.push(vis[j]); else R.push(vis[j]); j++; }
      nodes.push(el("div", { class: "wf-split" }, [el("div", { class: "wf-split-l" }, renderLinear(screen, L, isTop, params)), el("div", { class: "wf-split-r" }, renderLinear(screen, R, isTop, params))]));
      i = j; continue;
    }
    const run = []; let j = i;
    while (j < vis.length && !(vis[j].group?.slot || vis[j].group?.kind === "split")) { run.push(vis[j]); j++; }
    nodes.push(...renderLinear(screen, run, isTop, params)); i = j;
  }
  const box = el("div", {
    class: "scroll",
    onScroll: (e) => { if (scrollSlot) scrollSlot.scroll = e.target.scrollTop; },
    onClick: (e) => { if (isTop && !e.target.closest("[data-i='1']")) flashHotspot(); }
  }, nodes);
  if (scrollSlot && scrollSlot.scroll) {
    queueMicrotask(() => { box.scrollTop = scrollSlot.scroll; });
  }
  return box;
}

function collectControlBranches(surface) {
  if (!surface) return [];
  const byCtrl = new Map();
  for (const r of (surface.rules || [])) {
    if (!r.controlId) continue;
    const conds = [];
    let hasInline = false;
    if (r.branches && r.branches.length) {
      hasInline = true;
      for (const b of r.branches) conds.push(b.condition);
    }
    if (r.condition) conds.push(r.condition);
    if (!conds.length) continue;
    let entry = byCtrl.get(r.controlId);
    if (!entry) {
      const ctrl = (surface.controls || []).find((c) => c.id === r.controlId);
      entry = { controlId: r.controlId, label: ctrl ? interpolate(ctrl.label) : r.controlId, conditions: [], hasInline: false };
      byCtrl.set(r.controlId, entry);
    }
    if (hasInline) entry.hasInline = true;
    for (const c of conds) { if (!entry.conditions.includes(c)) entry.conditions.push(c); }
  }
  return Array.from(byCtrl.values()).filter((e) => e.conditions.length >= 2 || e.hasInline);
}

function buildResultButtons(surface, compact) {
  const btns = [];
  for (const r of (surface.resultRules || [])) {
    const ok = r.resultName === "success" || r.resultName === "ok";
    const fail = r.resultName === "failure" || r.resultName === "error" || r.resultName === "fail";
    const cls = "btn " + (ok ? "sim-ok" : (fail ? "sim-err" : ""));
    const baseLabel = ok ? "模拟成功" : (fail ? "模拟失败" : "模拟 " + r.resultName);
    if (r.branches && r.branches.length) {
      for (const b of r.branches) {
        btns.push(el("button", {
          class: cls,
          style: compact ? "" : "width:100%;justify-content:center",
          onClick: () => simulateResult(r.resultName, b.condition)
        }, baseLabel + " · " + b.condition));
      }
    } else {
      btns.push(el("button", {
        class: cls,
        style: compact ? "" : "width:100%;justify-content:center",
        onClick: () => simulateResult(r.resultName)
      }, ok ? "模拟成功 (success)" : (fail ? "模拟失败 (failure)" : "模拟 " + r.resultName)));
    }
  }
  return btns;
}

function closeAllDrawers() {
  state.sideOpen = false;
  state.railOpen = false;
  state.clOpen = false;
  render();
}

function render() {
  const { surface, isOverlay, host } = activeSurface();
  const topPageEntry = state.pageStack[state.pageStack.length - 1];
  const hostParams = topPageEntry?.params;

  // Mobile backdrop & toggle states
  const anyMobDrawer = state.sideOpen || state.railOpen || state.clOpen;
  document.getElementById("backdrop").classList.toggle("open", anyMobDrawer);
  document.getElementById("btn-side").classList.toggle("active", state.sideOpen);
  document.getElementById("btn-rail").classList.toggle("active", state.railOpen);
  document.getElementById("btn-cl").classList.toggle("active", state.clOpen);

  // Sidebar
  const sb = document.getElementById("sidebar");
  sb.classList.toggle("open", state.sideOpen);
  sb.innerHTML = "";
  for (const bId of DATA.baseScreens) {
    const b = DATA.screens[bId]; if (!b) continue;
    sb.appendChild(el("button", { class: "side-item" + (surface?.id === b.id ? " active" : ""), onClick: () => jumpTo(b.id) }, [el("span", { style: "overflow:hidden;text-overflow:ellipsis;white-space:nowrap" }, interpolate(b.title)), el("span", { style: "font-size:10.5px;color:var(--muted);flex-shrink:0" }, b.isEntry ? "入口" : (b.kind !== "page" ? b.kind : ""))]));
    for (const vId of (DATA.variantsByBase[bId] || [])) {
      const v = DATA.screens[vId]; if (!v) continue;
      sb.appendChild(el("button", { class: "side-item var" + (surface?.id === v.id ? " active" : ""), onClick: () => jumpTo(v.id) }, "↳ " + v.stateName));
    }
  }

  // Stage
  const stg = document.getElementById("stage"); stg.innerHTML = "";
  stg.onclick = (e) => { if (e.target === stg) flashHotspot(); };
  if (state.notice) {
    stg.appendChild(el("div", { class: "notice" }, [
      el("span", null, state.notice),
      el("button", { style: "border:none;background:transparent;color:inherit;cursor:pointer;font-weight:700", onClick: () => { state.notice = null; render(); } }, "×")
    ]));
  }
  const dev = el("div", { class: "device " + (host?.preset || DATA.preset) });
  if (host) {
    const canBack = Boolean(host.backRule) || state.pageStack.length > 1;
    dev.appendChild(el("div", { class: "nav" }, [
      el("div", { style: "min-width:52px" }, canBack ? el("button", { class: "btn", style: "border:none", onClick: triggerBack }, "← 返回") : null),
      el("div", { class: "nav-title" }, interpolate(host.title, hostParams)),
      el("span", { class: "nav-id", title: "#" + host.id }, "#" + host.id)
    ]));
    const topDock = host.controls.filter((c) => c.dock === "top" && evalCond(c.visibleWhen, host.baseScreenId));
    if (topDock.length) dev.appendChild(el("div", { class: "dock-top" }, topDock.map((c) => renderCtrl(host, c, !isOverlay, hostParams))));
    dev.appendChild(renderBody(host, !isOverlay, hostParams, topPageEntry));
    const footDock = host.controls.filter((c) => c.dock === "footer" && evalCond(c.visibleWhen, host.baseScreenId));
    if (footDock.length) dev.appendChild(el("div", { class: "dock-footer" }, renderFlowItems(host, footDock, !isOverlay, hostParams)));
    const tabs = host.controls.filter((c) => c.dock === "bottom" && (c.type === "button" || c.type === "item"));
    if (tabs.length) {
      dev.appendChild(el("nav", { class: "tabbar" }, tabs.map((t) => {
        const nav = t.action?.steps.find((s) => s.type === "navigate");
        const act = nav && nav.target === host.baseScreenId;
        return el("button", { class: "tabbtn" + (act ? " active" : ""), onClick: () => { if (!act) triggerCtrl(t.id); } }, t.label);
      })));
    }
  }
  if (state.toast) dev.appendChild(el("div", { class: "toast" }, state.toast));
  state.overlays.forEach((ov, idx) => {
    const ovSc = DATA.screens[ov.id]; if (!ovSc) return;
    const isTop = idx === state.overlays.length - 1;
    const ovParams = Object.assign({}, hostParams || {});
    for (let k = 0; k <= idx; k++) { if (state.overlays[k].params) Object.assign(ovParams, state.overlays[k].params); }
    const cls = ov.kind === "modal" ? "modal" : (ov.kind === "drawer" ? "drawer-" + (ov.placement || "right") : "overlay");
    dev.appendChild(el("div", { class: "scrim " + cls, onClick: () => { if (isTop) triggerBack(); } },
      el("div", { class: "ov " + cls, onClick: (e) => e.stopPropagation() }, [
        el("div", { class: "nav" }, [
          el("button", { class: "btn", style: "border:none", onClick: triggerBack }, "← 返回"),
          el("div", { class: "nav-title" }, interpolate(ovSc.title, ovParams)),
          el("button", { class: "btn", style: "border:none", "aria-label": "关闭", onClick: triggerClose }, "✕")
        ]),
        renderBody(ovSc, isTop, ovParams, ov),
        (() => {
          const ovFoot = ovSc.controls.filter((c) => c.dock === "footer" && evalCond(c.visibleWhen, ovSc.baseScreenId));
          return ovFoot.length ? el("div", { class: "dock-footer" }, renderFlowItems(ovSc, ovFoot, isTop, ovParams)) : null;
        })()
      ])
    ));
  });
  stg.appendChild(dev);

  // Mobile bottom quick simulator bar (visible on <= 960px when waiting or branches exist)
  const mobSim = document.getElementById("mobile-sim");
  mobSim.innerHTML = "";
  const hasResults = Boolean(surface && surface.resultRules && surface.resultRules.length);
  const ctrlBranches = collectControlBranches(surface);
  if (hasResults || ctrlBranches.length) {
    mobSim.classList.add("visible");
    if (hasResults) {
      mobSim.appendChild(el("span", { style: "font-size:11.5px;font-weight:700;color:var(--accent);margin-right:2px" }, "模拟:"));
      for (const b of buildResultButtons(surface, true)) mobSim.appendChild(b);
    }
    if (ctrlBranches.length) {
      for (const bo of ctrlBranches) {
        for (const cond of bo.conditions) {
          const cur = state.branchByCtrl[bo.controlId] || bo.conditions[0];
          mobSim.appendChild(el("button", {
            class: "btn" + (cur === cond ? " active" : ""),
            style: "height:26px;font-size:11.5px",
            onClick: () => { state.branchByCtrl[bo.controlId] = cond; render(); }
          }, cond));
        }
      }
    }
  } else {
    mobSim.classList.remove("visible");
  }

  // External simulator rail
  const rail = document.getElementById("rail");
  rail.classList.toggle("open", state.railOpen);
  rail.innerHTML = "";
  const segs = [];
  if (host) { segs.push(host.baseScreenId); if (!isOverlay && host.stateName !== "default") segs.push(host.stateName); }
  for (const o of state.overlays) { const s = DATA.screens[o.id]; if (s) { segs.push(s.baseScreenId); if (s.stateName !== "default") segs.push(s.stateName); } }
  rail.appendChild(el("div", { style: "font-size:11px;font-weight:600;color:var(--muted)" }, "演练工具 · 不属于产品界面"));
  rail.appendChild(el("div", { class: "rcard" }, [el("div", { style: "font-size:12px;font-weight:600" }, "当前路径"), el("div", { class: "path" }, segs.join(" → ") || "—")]));

  if (hasResults) {
    rail.appendChild(el("div", { class: "rcard", style: "border-color:#93c5fd;background:#f8fbff" }, [
      el("div", { style: "font-size:12px;font-weight:700;color:var(--accent)" }, "模拟异步结果"),
      ...buildResultButtons(surface, false)
    ]));
  }

  if (surface) {
    if (ctrlBranches.length) {
      rail.appendChild(el("div", { class: "rcard" }, [
        el("div", { style: "font-size:12px;font-weight:600" }, "条件分支选择"),
        ...ctrlBranches.map((bo) => el("div", { style: "display:flex;flex-direction:column;gap:4px" }, [
          el("div", { style: "font-size:11.5px;color:var(--muted)" }, "点击「" + bo.label + "」时走："),
          el("div", { style: "display:flex;flex-wrap:wrap;gap:6px" }, bo.conditions.map((cond) => {
            const cur = state.branchByCtrl[bo.controlId] || bo.conditions[0];
            return el("button", { class: "btn" + (cur === cond ? " active" : ""), style: "height:26px;font-size:12px", onClick: () => { state.branchByCtrl[bo.controlId] = cond; render(); } }, cond);
          }))
        ]))
      ]));
    }
    const vars = DATA.variantsByBase[surface.baseScreenId] || [];
    if (vars.length) {
      rail.appendChild(el("div", { class: "rcard" }, [
        el("div", { style: "font-size:12px;font-weight:600" }, "直接切换当前屏状态"),
        el("div", { style: "display:flex;flex-wrap:wrap;gap:6px" }, [surface.baseScreenId, ...vars].map((id) => {
          const s = DATA.screens[id];
          return el("button", { class: "btn" + (surface.id === id ? " active" : ""), style: "height:26px;font-size:12px", onClick: () => jumpTo(id) }, s.stateName);
        }))
      ]));
    }
  }
  rail.appendChild(el("div", { class: "rcard" }, [
    el("div", { style: "display:flex;justify-content:space-between;font-size:12px;font-weight:600" }, [el("span", null, "本地提交事件"), el("span", null, state.submitCount + " 次")]),
    state.lastIgnored ? el("div", { style: "font-size:11.5px;color:var(--ok);background:var(--ok-s);padding:6px 8px;border-radius:6px" }, "已拦截无效/禁用/未满足条件的提交") : null
  ]));

  // Checklist drawer
  const cl = document.getElementById("checklist");
  cl.classList.toggle("open", state.clOpen);
  cl.style.display = state.clOpen ? "flex" : "none";
  if (state.clOpen) {
    cl.innerHTML = "";
    cl.appendChild(el("div", { style: "padding:12px 14px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:8px" }, [
      el("strong", null, "自动验收清单 (" + DATA.checklist.items.length + ")"),
      el("div", { style: "display:flex;gap:6px" }, [
        el("button", { class: "btn", onClick: () => { navigator.clipboard?.writeText(DATA.checklist.markdown); showToast("已复制 Markdown 验收清单"); } }, "复制 MD"),
        el("button", { class: "btn", onClick: () => { state.clOpen = false; render(); } }, "✕")
      ])
    ]));
    cl.appendChild(el("div", { style: "flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:8px" },
      DATA.checklist.items.map((it) => {
        const done = Boolean(state.checked[it.id]);
        const box = el("input", { type: "checkbox" }); box.checked = done;
        const jumpBtn = it.screens?.[0] ? el("button", { style: "border:none;background:transparent;color:var(--accent);font-family:ui-monospace,Menlo,monospace;font-size:11px;cursor:pointer;padding:0;margin-right:6px", onClick: (e) => { e.stopPropagation(); state.clOpen = false; jumpTo(it.screens[0]); } }, "#" + it.screens[0]) : null;
        return el("div", { class: "cl-row" + (done ? " done" : ""), onClick: () => { state.checked[it.id] = !state.checked[it.id]; render(); } }, [box, el("div", null, [jumpBtn, el("span", null, it.text)])]);
      })
    ));
  }
}

document.getElementById("backdrop").onclick = closeAllDrawers;
document.getElementById("btn-side").onclick = () => { const n = !state.sideOpen; state.sideOpen = n; state.railOpen = false; state.clOpen = false; render(); };
document.getElementById("btn-rail").onclick = () => { const n = !state.railOpen; state.railOpen = n; state.sideOpen = false; state.clOpen = false; render(); };
document.getElementById("btn-reset").onclick = () => resetPlay();
document.getElementById("btn-cl").onclick = () => { const n = !state.clOpen; state.clOpen = n; state.sideOpen = false; state.railOpen = false; render(); };
window.addEventListener("keydown", (e) => { if (e.key === "Escape") triggerBack(); });
resetPlay();
</script>
</body>
</html>`;
}
