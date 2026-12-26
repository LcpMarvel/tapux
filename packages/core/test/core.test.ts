import { describe, expect, test } from "bun:test";
import {
  applyTapuxPatch,
  auditLayout,
  buildPlayUserContext,
  computeFlowLayout,
  createPlayState,
  exportStandaloneHtmlPrototype,
  generateAcceptanceChecklist,
  M2_BENCHMARK_FLOWS,
  parseTapuxDsl,
  readTapuxFromExcalidraw,
  reconcilePlayState,
  renderScreenToSvg,
  resolveTapuxGraph,
  serializeTapuxDsl,
  serializeToExcalidraw,
  setFieldValue,
  simulateResult,
  SUBSCRIPTION_UPGRADE_DSL,
  triggerBack,
  triggerControl,
} from "../src/index.ts";

describe("TapUX Core Engine", () => {
  test("parses PRD subscription upgrade flow, resolves variantOf inheritance, and passes static checks", () => {
    const parsed = parseTapuxDsl(SUBSCRIPTION_UPGRADE_DSL);
    expect(parsed.errors).toEqual([]);
    expect(parsed.document.screens.length).toBe(5);

    const graph = resolveTapuxGraph(parsed.document);
    expect(graph.entryScreenId).toBe("upgrade");
    expect(graph.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(graph.diagnostics.filter((d) => d.severity === "warning")).toEqual([]);

    const pending = graph.screens.get("confirm:pending")!;
    expect(pending.kind).toBe("drawer");
    expect(pending.placement).toBe("right");
    expect(pending.isWaitingState).toBe(true);
    expect(pending.disabledControlIds).toContain("pay");
    expect(pending.controls.find((c) => c.id === "pay")?.effectiveDisabled).toBe(true);

    const error = graph.screens.get("confirm:error")!;
    expect(error.kind).toBe("drawer");
    expect(error.controls.find((c) => c.id === "pay")?.label).toBe("重试");
    expect(error.controls.find((c) => c.id === "pay")?.effectiveDisabled).toBe(false);
    expect(error.controls.some((c) => c.label === "支付失败")).toBe(true);
  });

  test("generates accurate acceptance checklist and warns when failure branch is deleted", () => {
    const graph = resolveTapuxGraph(parseTapuxDsl(SUBSCRIPTION_UPGRADE_DSL).document);
    const checklist = generateAcceptanceChecklist(graph);

    expect(checklist.warnings).toEqual([]);
    expect(checklist.items.length).toBe(6);
    expect(checklist.markdown).toContain("年付");
    expect(checklist.markdown).toContain("右侧抽屉");
    expect(checklist.markdown).toContain("1 次提交事件");
    expect(checklist.markdown).toContain("支付失败");
    expect(checklist.markdown).toContain("重试");
    expect(checklist.markdown).toContain("升级成功");

    // Deliberately remove failure branch (PRD Section 7 #4)
    const noFailureDsl = SUBSCRIPTION_UPGRADE_DSL
      .split("\n")
      .filter((line) => !line.includes("result failure"))
      .join("\n");
    const brokenGraph = resolveTapuxGraph(parseTapuxDsl(noFailureDsl).document);
    const brokenChecklist = generateAcceptanceChecklist(brokenGraph);

    expect(brokenChecklist.warnings.some((w) => w.code === "PENDING_WITHOUT_FAILURE")).toBe(true);
    expect(brokenChecklist.markdown).toContain("未声明失败处理");
    expect(brokenChecklist.markdown).not.toContain("重试");
  });

  test("Play runtime: double-submit guard, failure keep plan, retry, success, back without re-submit, and live reload preservation", () => {
    const modalDsl = SUBSCRIPTION_UPGRADE_DSL
      .replace("drawer right confirm", "modal confirm")
      .replace("(drawer right)", "(modal)");
    const modalGraph = resolveTapuxGraph(parseTapuxDsl(modalDsl).document);

    let state = createPlayState(modalGraph);
    // Select 年付
    state = setFieldValue(state, "upgrade", "plan", "年付");
    // Open modal
    state = triggerControl(modalGraph, state, "open");
    expect(state.overlays.length).toBe(1);
    expect(state.overlays[0].kind).toBe("modal");

    // Back closes modal, preserves 年付
    state = triggerBack(modalGraph, state);
    expect(state.overlays.length).toBe(0);
    expect(state.values["upgrade.plan"]).toBe("年付");

    // Reopen and click pay TWICE (double-submit test)
    state = triggerControl(modalGraph, state, "open");
    state = triggerControl(modalGraph, state, "pay");
    expect(state.overlays[0].activeScreenId).toBe("confirm:pending");
    expect(state.submitCount).toBe(1);
    state = triggerControl(modalGraph, state, "pay"); // disabled!
    expect(state.submitCount).toBe(1); // still 1!

    // Simulate payment failure
    state = simulateResult(modalGraph, state, "failure");
    expect(state.overlays[0].activeScreenId).toBe("confirm:error");
    expect(state.values["upgrade.plan"]).toBe("年付");

    // Verify UserContext is strictly location-only (NO form values!)
    const ctx = buildPlayUserContext(modalGraph, state, "design/sub.tapux");
    expect(ctx.path).toBe("upgrade → confirm → error");
    expect(ctx.activeOverlay).toBe("confirm");
    expect(ctx.activeState).toBe("error");
    expect(JSON.stringify(ctx)).not.toContain("年付");

    // Agent patches modal -> drawer right while user is on confirm:error!
    const patched = applyTapuxPatch(modalGraph.document, {
      updateScreens: [{ id: "confirm", kind: "drawer", placement: "right" }],
    });
    expect(patched.impact.changed).toEqual(["confirm"]);
    expect(patched.impact.impacted).toContain("confirm:pending");
    expect(patched.impact.impacted).toContain("confirm:error");
    expect(patched.impact.impacted).toContain("upgrade");
    expect(patched.impact.untouched).toEqual(["success"]);

    const drawerGraph = resolveTapuxGraph(patched.document);
    state = reconcilePlayState(drawerGraph, state);
    // Still right on confirm:error, now rendered as a right drawer, with 年付 preserved!
    expect(state.overlays[0].activeScreenId).toBe("confirm:error");
    expect(state.overlays[0].kind).toBe("drawer");
    expect(state.overlays[0].placement).toBe("right");
    expect(state.values["upgrade.plan"]).toBe("年付");

    // Retry -> pending -> success -> closes drawer + navigates to success
    state = triggerControl(drawerGraph, state, "pay");
    expect(state.overlays[0].activeScreenId).toBe("confirm:pending");
    expect(state.submitCount).toBe(2);
    state = simulateResult(drawerGraph, state, "success");
    expect(state.overlays.length).toBe(0);
    expect(state.pageStack[state.pageStack.length - 1].activeScreenId).toBe("success");

    // Back from success returns to upgrade without re-submitting
    state = triggerBack(drawerGraph, state);
    expect(state.pageStack[state.pageStack.length - 1].activeScreenId).toBe("upgrade");
    expect(state.submitCount).toBe(2);
    expect(state.values["upgrade.plan"]).toBe("年付");
  });

  test("reconcilePlayState falls back cleanly when current state or screen is removed", () => {
    const graph1 = resolveTapuxGraph(parseTapuxDsl(SUBSCRIPTION_UPGRADE_DSL).document);
    let state = createPlayState(graph1);
    state = triggerControl(graph1, state, "open");
    state = triggerControl(graph1, state, "pay");
    state = simulateResult(graph1, state, "failure");
    expect(state.overlays[0].activeScreenId).toBe("confirm:error");

    const patched = applyTapuxPatch(graph1.document, { removeScreens: ["confirm:error"] });
    const graph2 = resolveTapuxGraph(patched.document);
    state = reconcilePlayState(graph2, state);
    expect(state.overlays[0].activeScreenId).toBe("confirm");
    expect(state.notice).toContain("confirm:error");
  });

  test("Excalidraw round-trip preserves semantics, entry flag on frame, and non-TapUX extra elements", () => {
    const doc = parseTapuxDsl(SUBSCRIPTION_UPGRADE_DSL).document;
    const graph = resolveTapuxGraph(doc);
    const { file, layout } = serializeToExcalidraw(graph);

    const audit = auditLayout(layout);
    expect(audit.ok).toBe(true);

    // Entry flag lives on the Frame element customData.tapux
    const upgradeFrame = file.elements.find((e) => e.id === "tapux-frame-upgrade");
    expect(upgradeFrame?.type).toBe("frame");
    expect(upgradeFrame?.customData?.tapux?.isEntry).toBe(true);

    // Add a user freehand element externally; round-trip must NOT fabricate requirements from it
    file.elements.push({ id: "user-doodle-1", type: "freedraw", x: 10, y: 10, width: 30, height: 30 });
    const loaded = readTapuxFromExcalidraw(JSON.stringify(file));
    expect(loaded.isTapuxFile).toBe(true);
    expect(loaded.document.screens.length).toBe(5);
    expect(loaded.extraElements.length).toBe(1);

    const reResolved = resolveTapuxGraph(loaded.document);
    const origChecks = generateAcceptanceChecklist(graph);
    const reloadChecks = generateAcceptanceChecklist(reResolved);
    expect(reloadChecks.markdown).toBe(origChecks.markdown);

    // DSL round-trip check
    const reSerialized = serializeTapuxDsl(loaded.document);
    expect(parseTapuxDsl(reSerialized).errors).toEqual([]);
  });

  test("All 10 M2 benchmark flows parse cleanly, pass layout overlap audit, and render SVGs", () => {
    for (const sample of M2_BENCHMARK_FLOWS) {
      const parsed = parseTapuxDsl(sample.dsl);
      expect(parsed.errors).toEqual([]);
      const graph = resolveTapuxGraph(parsed.document);
      const errors = graph.diagnostics.filter((d) => d.severity === "error");
      expect(errors).toEqual([]);

      const layout = computeFlowLayout(graph);
      const audit = auditLayout(layout);
      expect(audit.ok).toBe(true);

      const checklist = generateAcceptanceChecklist(graph);
      expect(checklist.items.length).toBeGreaterThanOrEqual(4);

      const svg = renderScreenToSvg(graph, graph.entryScreenId);
      expect(svg.svg).toContain("<svg");
      expect(svg.width).toBeGreaterThan(200);
    }
  });

  test("Dogfooding fixes: @shared bottom position, variant anchors, reset before +, playback state, accurate retry & keep wording", () => {
    const dsl = `flow "字花回归测试" preset:mobile

@shared bottom_tabs
  divider
  button#tab_home "字表" -> navigate home
  button#tab_my "我的" -> navigate my

# home (entry) "首页"
tabs#book "册次" [一上, 一下, 二上, 二下, 三上, 三下, 四上, 四下] default:一上
divider
button#go_search "搜字" -> navigate search
button#go_detail "看字" -> navigate detail
button#go_print "打印" -> navigate print
use bottom_tabs

# search "查字"
input#query "搜索词"
button#clear "清空" -> reset query + state default
back -> navigate home

# detail "单字详情"
text#sense1 "义项1"
button#play_char "朗读本字" -> state playing
button#play_lesson "连播本课" -> state playing

# detail:playing (variantOf: detail, playback)
button#play_char "暂停朗读" -> state paused
card#tip "加分词释义" "白话解释" after:#sense1
result failure -> state audio_error
result success -> state default

# detail:paused (variantOf: detail)
button#play_char "继续朗读" -> state playing

# detail:audio_error (variantOf: detail)
text "音频加载失败" tone:error
button#play_char "重新朗读" -> state playing

# print "A4打印"
checkbox#show_grids "含小字田字格" checked
button#save_img "存为长图" -> state exporting
button#export_pdf "导出PDF" primary -> state exporting

# print:exporting (variantOf: print)
disable save_img, export_pdf
result failure -> state limit_error keep print.show_grids
result success -> state default

# print:limit_error (variantOf: print)
text "已达单日上限" tone:error
button#export_pdf "重新导出" primary -> state exporting

# my "我的"
use bottom_tabs
`;
    const parsed = parseTapuxDsl(dsl);
    expect(parsed.errors).toEqual([]);
    const graph = resolveTapuxGraph(parsed.document);
    // No broken target for `reset` and no false-positive PENDING_WITHOUT_DISABLE on playback state!
    expect(graph.diagnostics.filter((d) => d.code === "BROKEN_TARGET")).toEqual([]);
    expect(graph.diagnostics.filter((d) => d.code === "PENDING_WITHOUT_DISABLE")).toEqual([]);

    // @shared bottom_tabs sits at the BOTTOM of `home`, with collision-free divider ID & no self-nav rule
    const home = graph.screens.get("home")!;
    expect(home.controls[home.controls.length - 1].id).toBe("tab_my");
    expect(home.controls.filter((c) => c.type === "divider").length).toBe(2);
    expect(graph.edges.some((e) => e.fromScreenId === "home" && e.toScreenId === "home")).toBe(false);

    // `after:#sense1` placed `card#tip` directly after `text#sense1`
    const playing = graph.screens.get("detail:playing")!;
    const s1Idx = playing.controls.findIndex((c) => c.id === "sense1");
    const tipIdx = playing.controls.findIndex((c) => c.id === "tip");
    expect(tipIdx).toBe(s1Idx + 1);

    // Checklist accuracy:
    const checklist = generateAcceptanceChecklist(graph);
    // 1. Reset is surfaced cleanly
    expect(checklist.markdown).toContain("清空「搜索词」");
    // 2. Retry on print:limit_error picks overridden `重新导出`, NOT inherited `存为长图`!
    expect(checklist.markdown).toContain("重新导出");
    expect(checklist.markdown).not.toContain("和可用的「存为长图」");
    // 3. `keep print.show_grids` on a page says `当前页面` (NOT `底页`) and never invents `保持关闭状态`!
    expect(checklist.markdown).toContain("当前页面「含小字田字格」保持已选状态");
    expect(checklist.markdown).not.toContain("底页「含小字田字格」");
    expect(checklist.markdown).not.toContain("保持关闭状态");
    // 4. `detail:playing` playback state doesn't claim disabled double-submit mismatch
    expect(checklist.markdown).toContain("操作切换为「暂停朗读」");
    expect(checklist.markdown).toContain("重新朗读");
  });

  test("P0 primitives: row, grid, split, table, searchbar, stepper, stat, empty, visibleWhen, toast, and bottom tabbar", () => {
    const saas = M2_BENCHMARK_FLOWS.find((s) => s.id === "11-saas-admin-console")!;
    expect(saas).toBeTruthy();
    const parsed = parseTapuxDsl(saas.dsl);
    expect(parsed.errors).toEqual([]);

    const graph = resolveTapuxGraph(parsed.document);
    expect(graph.diagnostics.filter((d) => d.severity === "error")).toEqual([]);

    const layout = computeFlowLayout(graph);
    const audit = auditLayout(layout);
    expect(audit.ok).toBe(true);

    // Verify table rows:["a | b", ...] parsed all 3 data rows cleanly
    const ordersTable = graph.screens.get("dashboard")!.controls.find((c) => c.id === "orders")!;
    expect(ordersTable.rows?.length).toBe(3);
    expect(ordersTable.rows?.[0]).toEqual(["#1042", "星火工坊", "年付 Pro", "¥299", "已支付"]);

    // Verify split left & right panes are laid out side by side on desktop
    const navOrdersBox = layout.controls.get("dashboard::nav_orders")!;
    const kpiMrrBox = layout.controls.get("dashboard::kpi_mrr")!;
    const kpiActiveBox = layout.controls.get("dashboard::kpi_active")!;
    expect(kpiMrrBox.x).toBeGreaterThan(navOrdersBox.x + navOrdersBox.width);
    // Verify row puts kpi_mrr and kpi_active side by side at same Y
    expect(kpiMrrBox.y).toBe(kpiActiveBox.y);
    expect(kpiActiveBox.x).toBeGreaterThan(kpiMrrBox.x + kpiMrrBox.width);

    // Verify visibleWhen + toast + non-submitting searchbar + intact row in error variant
    const errDrawer = graph.screens.get("order_drawer:error")!;
    const errCancelIdx = errDrawer.controls.findIndex((c) => c.id === "cancel");
    const errSubmitIdx = errDrawer.controls.findIndex((c) => c.id === "submit");
    const errTextIdx = errDrawer.controls.findIndex((c) => c.tone === "error");
    expect(errTextIdx).toBeLessThan(errCancelIdx);
    expect(errSubmitIdx).toBe(errCancelIdx + 1);

    let st = createPlayState(graph);
    // Searchbar filter should NOT increment submitCount!
    st = triggerControl(graph, st, "q", "无匹配");
    expect(st.pageStack[0].activeScreenId).toBe("dashboard:empty");
    expect(st.submitCount).toBe(0);
    st = triggerControl(graph, st, "clear_q");
    expect(st.pageStack[0].activeScreenId).toBe("dashboard");
    expect(st.submitCount).toBe(0);

    st = triggerControl(graph, st, "orders");
    expect(st.overlays[0].activeScreenId).toBe("order_drawer");

    const drawerScreen = graph.screens.get("order_drawer")!;
    const { formatRuleReadable } = require("../src/resolver.ts");
    expect(formatRuleReadable(drawerScreen.backRule!, drawerScreen)).toBe("返回 → 关闭抽屉");
    const reasonCtrl = drawerScreen.controls.find((c) => c.id === "refund_reason")!;
    expect(reasonCtrl.visibleWhen).toEqual({ field: "action_type", op: "=", value: "发起退款" });

    // Default action_type is 仅开具发票 -> refund_reason hidden; switch to 发起退款 -> visible!
    const { evalVisibleWhen } = require("../src/runtime.ts");
    expect(evalVisibleWhen(reasonCtrl.visibleWhen, st.values, "order_drawer")).toBe(false);
    st = setFieldValue(st, "order_drawer", "action_type", "发起退款");
    expect(evalVisibleWhen(reasonCtrl.visibleWhen, st.values, "order_drawer")).toBe(true);

    // Submit -> pending -> success triggers toast "订单处理已完成"
    st = triggerControl(graph, st, "submit");
    st = simulateResult(graph, st, "success");
    expect(st.overlays.length).toBe(0);
    expect(st.toast?.message).toBe("订单处理已完成");

    // DSL round-trip preserves row, grid, split, table rows, visibleWhen, toast
    const reDsl = serializeTapuxDsl(parsed.document);
    expect(reDsl).toContain("split");
    expect(reDsl).toContain("row");
    expect(reDsl).toContain("grid cols:2");
    expect(reDsl).toContain("visibleWhen:");
    expect(reDsl).toContain('toast "订单处理已完成"');
    expect(parseTapuxDsl(reDsl).errors).toEqual([]);
  });

  test("P1 offline standalone HTML prototype export is self-contained and includes checklist & runtime", () => {
    const saas = M2_BENCHMARK_FLOWS.find((s) => s.id === "11-saas-admin-console")!;
    const graph = resolveTapuxGraph(parseTapuxDsl(saas.dsl).document);
    const html = exportStandaloneHtmlPrototype(graph);

    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("TapUX 离线可点原型");
    expect(html).toContain("订单管理后台");
    expect(html).toContain("订单处理已完成");
    expect(html).toContain("验收清单");
    // Zero external CDN script or stylesheet dependencies
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+href=/i);
  });

  test("Static layout primitives (section, bar, tile, sm button, trigger searchbar) and row-safe variant anchors", () => {
    const dsl = `flow "字花词典测试" preset:mobile

# home (entry) "字花词典"
searchbar#go_search "查汉字或拼音" -> navigate search
bar
  heading "第一单元 · 识字" sm
  badge "免费"
  button#print_u "打印本单元" secondary sm -> navigate search
section
  bar
    text "1. 春夏秋冬"
    button#play_l "▶ 连播本课" ghost sm -> navigate detail:playing
  grid cols:4
    tile#c1 "行" "xíng" badge:"多" -> navigate detail
    tile#c2 "霜" "shuāng" badge:"✓" tone:success -> navigate detail
    tile#c3 "道" "dào" -> navigate detail
    tile#c4 "剥" "bō" badge:"多" -> navigate detail
section dashed
  bar
    text "第 2–8 单元 · 待解锁"
    badge "¥6.8 起"
  button#unlock_all "解锁完整字库" primary -> navigate search

# search "查字"
back -> home
searchbar#q "输入汉字" -> state default

# detail "单字详情"
back -> back
row
  button#play_char "朗读本字" primary -> state playing
  button#play_lesson "连播本课" secondary -> state playing

# detail:playing (variantOf: detail, playback)
button#play_char "暂停朗读" primary -> state paused
badge "伴读播放中" after:#play_char
result success -> state default
result failure -> state default

# detail:paused (variantOf: detail)
badge "已暂停" before:#play_char
button#play_char "继续朗读" primary -> state playing
button#restart "↺ 重听" secondary after:#play_char -> state playing
`;
    const parsed = parseTapuxDsl(dsl);
    expect(parsed.errors).toEqual([]);
    const graph = resolveTapuxGraph(parsed.document);
    expect(graph.diagnostics.filter((d) => d.severity === "error")).toEqual([]);

    // CRITICAL REGRESSION: `after:#play_char` & `before:#play_char` must NEVER split `row` into duplicate non-contiguous segments!
    for (const sid of ["detail:playing", "detail:paused"]) {
      const ctrls = graph.screens.get(sid)!.controls;
      const seenClosed = new Set<string>();
      let prevG: string | undefined;
      for (const c of ctrls) {
        const gid = c.group?.id;
        if (gid && gid !== prevG) {
          expect(seenClosed.has(gid)).toBe(false);
        }
        if (prevG && prevG !== gid) seenClosed.add(prevG);
        prevG = gid;
      }
    }

    // Verify section boxes, bar asymmetric layout, 4-col tiles, and zero layout overlaps
    const layout = computeFlowLayout(graph);
    expect(auditLayout(layout).ok).toBe(true);
    expect(layout.sections.filter((s) => s.screenId === "home").length).toBe(2);

    // 4 tiles in grid cols:4 sit side-by-side on the exact same Y
    const c1 = layout.controls.get("home::c1")!;
    const c4 = layout.controls.get("home::c4")!;
    expect(c1.y).toBe(c4.y);
    expect(c4.x).toBeGreaterThan(c1.x + c1.width * 2);

    // Round-trip DSL preserves section, bar, tile, sm, badge
    const reDsl = serializeTapuxDsl(parsed.document);
    expect(reDsl).toContain("section");
    expect(reDsl).toContain("bar");
    expect(reDsl).toContain("tile#c1");
    expect(reDsl).toContain('badge:"多"');
    expect(reDsl).toContain(" sm");
    expect(parseTapuxDsl(reDsl).errors).toEqual([]);
  });

  test("Tier 1 & Tier 2 primitives (footer, @shared top, item subtitle+badge, chips, progress, chart, upload, bubble, avatar, breadcrumb)", () => {
    const dsl = `flow "全原语综合校验" preset:desktop

@shared top_nav (top)
  heading "TapUX Cloud" sm
  badge "Beta"
  button#help "帮助文档" ghost sm -> navigate chat

# overview (entry) "工作台"
use top_nav
breadcrumb [首页, 工作台, 概览]
avatar#me "林小满" "产品负责人" badge:"Pro" -> navigate chat
progress#quota "本月额度 · 78 / 100 GB" 78% tone:warning
chips#tags "筛选标签" [全部, 活跃, 风险, 归档] default:活跃 multi
row
  chart#c1 "每日趋势" line h:120
  chart#c2 "柱状分布" bar h:120
  chart#c3 "占比环形" pie h:120
item#set_notify "通知提醒" "接收审核与异常通知" badge:"已开启" -> navigate chat
upload#doc "拖拽或点击上传原型文档" "支持 PDF / PNG"
footer
  bar
    text "共 3 项待确认" tone:muted
    button#go_chat "打开 AI 助手" primary sm -> navigate chat

# chat "AI 助手对话"
back -> overview
bubble#m1 user "帮我把这个抽屉改成吸底操作栏"
bubble#m2 ai "已完成改造，按钮现已固定在抽屉底部，滚动正文不会顶走操作栏。"
footer
  bar
    input#prompt "输入修改指令..."
    button#send "发送" primary sm -> toast "指令已发送"
`;
    const parsed = parseTapuxDsl(dsl);
    expect(parsed.errors).toEqual([]);

    const graph = resolveTapuxGraph(parsed.document);
    expect(graph.diagnostics.filter((d) => d.severity === "error")).toEqual([]);

    const layout = computeFlowLayout(graph);
    const audit = auditLayout(layout);
    expect(audit.ok).toBe(true);

    // Verify parsed properties
    const ov = graph.screens.get("overview")!;
    expect(ov.controls.find((c) => c.id === "quota")?.value).toBe(78);
    expect(ov.controls.find((c) => c.id === "tags")?.multi).toBe(true);
    expect(ov.controls.find((c) => c.id === "c2")?.chartType).toBe("bar");
    expect(ov.controls.find((c) => c.id === "c3")?.chartType).toBe("pie");
    expect(ov.controls.find((c) => c.id === "set_notify")?.subtitle).toBe("接收审核与异常通知");
    expect(ov.controls.find((c) => c.id === "set_notify")?.badge).toBe("已开启");
    expect(ov.controls.find((c) => c.id === "go_chat")?.dock).toBe("footer");
    expect(ov.controls.find((c) => c.id === "help")?.dock).toBe("top");

    const chat = graph.screens.get("chat")!;
    expect(chat.controls.find((c) => c.id === "m1")?.role).toBe("user");
    expect(chat.controls.find((c) => c.id === "m2")?.role).toBe("ai");

    // Round-trip DSL + Excalidraw + SVG + standalone HTML all succeed cleanly
    const reDsl = serializeTapuxDsl(parsed.document);
    expect(reDsl).toContain("footer");
    expect(reDsl).toContain("78%");
    expect(reDsl).toContain("multi");
    expect(reDsl).toContain("bubble#m1 user");
    expect(reDsl).toContain("breadcrumb [首页, 工作台, 概览]");
    expect(parseTapuxDsl(reDsl).errors).toEqual([]);

    const { file } = serializeToExcalidraw(graph);
    expect(file.elements.length).toBeGreaterThan(20);
    const svg = renderScreenToSvg(graph, "overview").svg;
    expect(svg).toContain("<polyline");
    expect(svg).toContain("78%");
    const html = exportStandaloneHtmlPrototype(graph);
    expect(html).toContain("wf-chips");
    expect(html).toContain("dock-footer");
    expect(html).toContain("dock-top");
  });
});
