import { describe, expect, test } from "bun:test";
import {
  applyTapuxPatch,
  auditLayout,
  buildPlayUserContext,
  buildTableRowParams,
  computeFlowLayout,
  createPlayState,
  evalEnabledWhen,
  exportStandaloneHtmlPrototype,
  generateAcceptanceChecklist,
  getActiveParams,
  interpolateTemplate,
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
  triggerClose,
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

  test("Audit regression: disabling unrelated field in waiting state MUST warn and NEVER claim single submit", () => {
    const dsl = `flow "防重复提交精确检测" preset:mobile

# upgrade (entry) "升级套餐"
button#open "升级" primary -> drawer right confirm

# confirm (drawer right) "确认订阅"
back -> close
input#nick "称呼"
button#pay "确认支付" primary -> state pending

# confirm:pending (variantOf: confirm)
disable nick
text "正在处理支付..." tone:muted
result failure -> state error
result success -> close + navigate success

# confirm:error (variantOf: confirm)
text "支付失败" tone:error
button#pay "重试" primary -> state pending

# success "升级成功"
heading "升级成功"
`;
    const graph = resolveTapuxGraph(parseTapuxDsl(dsl).document);
    // Static checker MUST emit PENDING_WITHOUT_DISABLE naming #pay
    const warn = graph.diagnostics.find((d) => d.code === "PENDING_WITHOUT_DISABLE");
    expect(warn).toBeTruthy();
    expect(warn?.message).toContain("#pay");

    // Checklist MUST NOT falsely promise single submission
    const checklist = generateAcceptanceChecklist(graph);
    expect(checklist.warnings.some((w) => w.code === "PENDING_WITHOUT_DISABLE")).toBe(true);
    expect(checklist.markdown).not.toContain("仅产生 1 次提交事件");
    expect(checklist.markdown).toContain("未禁用提交控件");

    // Runtime confirms double-click submits twice
    let st = createPlayState(graph);
    st = triggerControl(graph, st, "open");
    st = triggerControl(graph, st, "pay");
    st = triggerControl(graph, st, "pay");
    expect(st.submitCount).toBe(2);
  });

  test("Audit regression: login result branches reach both old & new user paths and checklist covers both", () => {
    const loginFlow = M2_BENCHMARK_FLOWS.find((f) => f.id === "03-oauth-login-branch")!;
    const graph = resolveTapuxGraph(parseTapuxDsl(loginFlow.dsl).document);

    // Required validation blocks empty email submission
    let st = createPlayState(graph);
    st = triggerControl(graph, st, "next");
    expect(st.submitCount).toBe(0);
    expect(st.pageStack[0].activeScreenId).toBe("login");
    expect(st.validationErrors["login.email"]).toBeTruthy();

    // Fill email -> verifying -> success ("老用户") -> home
    st = setFieldValue(st, "login", "email", "dev@tapux.dev");
    st = triggerControl(graph, st, "next");
    expect(st.submitCount).toBe(1);
    expect(st.pageStack[0].activeScreenId).toBe("login:verifying");
    st = simulateResult(graph, st, "success", "老用户");
    expect(st.pageStack[st.pageStack.length - 1].activeScreenId).toBe("home");

    // Fresh run -> verifying -> success ("新用户") -> onboarding
    let st2 = createPlayState(graph);
    st2 = setFieldValue(st2, "login", "email", "new@tapux.dev");
    st2 = triggerControl(graph, st2, "next");
    st2 = simulateResult(graph, st2, "success", "新用户");
    expect(st2.pageStack[st2.pageStack.length - 1].activeScreenId).toBe("onboarding");

    // Checklist must list both branches and required validation
    const checklist = generateAcceptanceChecklist(graph);
    expect(checklist.markdown).toContain("老用户");
    expect(checklist.markdown).toContain("新用户");
    expect(checklist.markdown).toContain("完善资料");
    expect(checklist.markdown).toContain("必填项");

    // Exported HTML contains multi-branch simulation helpers & responsive mobile layout
    const html = exportStandaloneHtmlPrototype(graph);
    expect(html).toContain("simulateResult(r.resultName, b.condition)");
    expect(html).toContain("@media (max-width: 960px)");
    expect(html).toContain("mobile-sim");
  });

  test("Audit regression: switch action, closeRule priority (triggerClose), and semantic checklist IDs", () => {
    const dsl = `flow "开关与关闭规则一致性" preset:mobile

# main (entry) "消息设置"
switch#sub "订阅消息" off -> modal confirm_sub

# confirm_sub (modal) "确认订阅"
back -> close
close -> close + navigate closed_page
text "是否确认订阅消息推送？"

# closed_page "已通过关闭跳转"
heading "关闭后页面"
`;
    const graph = resolveTapuxGraph(parseTapuxDsl(dsl).document);
    let st = createPlayState(graph);
    // Toggle switch opens modal
    st = setFieldValue(st, "main", "sub", true);
    st = triggerControl(graph, st, "sub");
    expect(st.overlays.length).toBe(1);
    expect(st.overlays[0].activeScreenId).toBe("confirm_sub");

    // Back follows backRule (just close)
    const afterBack = triggerBack(graph, st);
    expect(afterBack.overlays.length).toBe(0);
    expect(afterBack.pageStack[afterBack.pageStack.length - 1].activeScreenId).toBe("main");

    // Close button (✕) follows closeRule (close + navigate closed_page)
    const afterClose = triggerClose(graph, st);
    expect(afterClose.overlays.length).toBe(0);
    expect(afterClose.pageStack[afterClose.pageStack.length - 1].activeScreenId).toBe("closed_page");

    // Exported HTML wires switch onChange action and closeRule via triggerClose
    const html = exportStandaloneHtmlPrototype(graph);
    expect(html).toContain("if (hasRule) triggerCtrl(c.id);");
    expect(html).toContain("onClick: triggerClose");

    // Semantic checklist IDs never collide across different flows and reset only edited items
    const subGraph = resolveTapuxGraph(parseTapuxDsl(SUBSCRIPTION_UPGRADE_DSL).document);
    const subCl = generateAcceptanceChecklist(subGraph);
    const switchCl = generateAcceptanceChecklist(graph);
    const subIds = new Set(subCl.items.map((i) => i.id));
    expect(switchCl.items.every((i) => !subIds.has(i.id))).toBe(true);
    expect(subCl.items[0].id.startsWith("chk_")).toBe(true);
  });

  test("New primitive 1: enabledWhen compound condition + required validation + auto-generated reject/allow checks", () => {
    const delFlow = M2_BENCHMARK_FLOWS.find((f) => f.id === "04-delete-workspace-confirm")!;
    const parsed = parseTapuxDsl(delFlow.dsl);
    expect(parsed.errors).toEqual([]);
    const graph = resolveTapuxGraph(parsed.document);
    expect(graph.diagnostics.filter((d) => d.severity === "error")).toEqual([]);

    const confirmBtn = graph.screens.get("confirm_delete")!.controls.find((c) => c.id === "confirm")!;
    expect(confirmBtn.enabledWhen).toBeTruthy();

    let st = createPlayState(graph);
    st = triggerControl(graph, st, "delete_btn");
    expect(st.overlays[0].activeScreenId).toBe("confirm_delete");

    // Neither condition met -> blocked
    expect(evalEnabledWhen(confirmBtn.enabledWhen, st.values, "confirm_delete")).toBe(false);
    st = triggerControl(graph, st, "confirm");
    expect(st.submitCount).toBe(0);
    expect(st.overlays[0].activeScreenId).toBe("confirm_delete");

    // Name only -> still blocked
    st = setFieldValue(st, "confirm_delete", "confirm_name", "tapux-demo");
    expect(evalEnabledWhen(confirmBtn.enabledWhen, st.values, "confirm_delete")).toBe(false);
    st = triggerControl(graph, st, "confirm");
    expect(st.submitCount).toBe(0);

    // Name + ack checked -> unlocked and submits!
    st = setFieldValue(st, "confirm_delete", "ack", true);
    expect(evalEnabledWhen(confirmBtn.enabledWhen, st.values, "confirm_delete")).toBe(true);
    st = triggerControl(graph, st, "confirm");
    expect(st.submitCount).toBe(1);
    expect(st.overlays[0].activeScreenId).toBe("confirm_delete:pending");

    // Checklist auto-generates both rejection and allowed checks
    const checklist = generateAcceptanceChecklist(graph);
    expect(checklist.items.some((i) => i.category === "validation" && i.text.includes("保持禁用"))).toBe(true);
    expect(checklist.markdown).toContain("tapux-demo");

    // Round-trip DSL preserves enabledWhen
    const reDsl = serializeTapuxDsl(parsed.document);
    expect(reDsl).toContain("enabledWhen:");
    expect(parseTapuxDsl(reDsl).errors).toEqual([]);
  });

  test("New primitive 2: selected-item with params, table row binding, and {{var | fallback}} interpolation", () => {
    // 1. Table row auto-binding in SaaS admin console
    const saas = M2_BENCHMARK_FLOWS.find((s) => s.id === "11-saas-admin-console")!;
    const saasGraph = resolveTapuxGraph(parseTapuxDsl(saas.dsl).document);
    const ordersCtrl = saasGraph.screens.get("dashboard")!.controls.find((c) => c.id === "orders")!;
    const drawerScreen = saasGraph.screens.get("order_drawer")!;

    // Static fallback when no row clicked
    expect(interpolateTemplate(drawerScreen.title)).toBe("订单详情 #1042");

    // Click row #1040 -> drawer shows #1040 / 木兰教育 / 年付 Team / ¥899 / 退款中
    let st = createPlayState(saasGraph);
    const row1040Params = buildTableRowParams(ordersCtrl.options!, ordersCtrl.rows![2], 2);
    st = triggerControl(saasGraph, st, "orders", undefined, row1040Params);
    expect(st.overlays[0].activeScreenId).toBe("order_drawer");
    expect(interpolateTemplate(drawerScreen.title, getActiveParams(st))).toBe("订单详情 #1040");
    const summaryCtrl = drawerScreen.controls.find((c) => c.id === "summary")!;
    expect(interpolateTemplate(summaryCtrl.label, getActiveParams(st))).toBe("木兰教育 · 年付 Team");

    // Close and click row #1041 -> updates cleanly to #1041
    st = triggerClose(saasGraph, st);
    const row1041Params = buildTableRowParams(ordersCtrl.options!, ordersCtrl.rows![1], 1);
    st = triggerControl(saasGraph, st, "orders", undefined, row1041Params);
    expect(interpolateTemplate(drawerScreen.title, getActiveParams(st))).toBe("订单详情 #1041");

    // 2. Explicit `with key="val"` params on tiles
    const tileDsl = `flow "字花传参" preset:mobile

# home (entry) "首页"
grid cols:2
  tile#xing "行" "xíng" -> navigate detail with char="行", pinyin="xíng"
  tile#shuang "霜" "shuāng" -> navigate detail with char="霜", pinyin="shuāng"

# detail "单字 · {{char | 行}}"
back -> back
heading "{{char | 行}} · {{pinyin | xíng}}"
`;
    const tileParsed = parseTapuxDsl(tileDsl);
    expect(tileParsed.errors).toEqual([]);
    const tileGraph = resolveTapuxGraph(tileParsed.document);
    let tst = createPlayState(tileGraph);
    tst = triggerControl(tileGraph, tst, "shuang");
    const detail = tileGraph.screens.get("detail")!;
    expect(interpolateTemplate(detail.title, getActiveParams(tst))).toBe("单字 · 霜");
    expect(interpolateTemplate(detail.controls[0].label, getActiveParams(tst))).toBe("霜 · shuāng");

    // Round-trip DSL preserves `with` params
    const reTileDsl = serializeTapuxDsl(tileParsed.document);
    expect(reTileDsl).toContain('with char="霜", pinyin="shuāng"');
    expect(parseTapuxDsl(reTileDsl).errors).toEqual([]);

    // Checklist interpolates `with` params into target screen titles!
    const tileCl = generateAcceptanceChecklist(tileGraph);
    expect(tileCl.markdown).toContain("跳转到「单字 · 霜」");

    // Edge cases: quote-safe toast containing `keep`/`reset` words & spaced `enabledWhen` operators
    const edgeDsl = `flow "边界解析" preset:mobile

# form (entry) "表单"
input#name "名称" required
checkbox#ack "同意"
button#go "提交" primary enabledWhen:name = "ok" && ack = on -> navigate done + toast "keep calm and reset nothing"

# done "完成"
heading "OK"
`;
    const edgeParsed = parseTapuxDsl(edgeDsl);
    expect(edgeParsed.errors).toEqual([]);
    const edgeGraph = resolveTapuxGraph(edgeParsed.document);
    const goCtrl = edgeGraph.screens.get("form")!.controls.find((c) => c.id === "go")!;
    expect(goCtrl.enabledWhen).toEqual({
      combinator: "and",
      clauses: [
        { field: "name", op: "=", value: "ok" },
        { field: "ack", op: "=", value: "on" },
      ],
    });
    const toastStep = goCtrl.action?.steps.find((s) => s.type === "toast");
    expect(toastStep && toastStep.type === "toast" ? toastStep.message : "").toBe("keep calm and reset nothing");
    expect(goCtrl.action?.keep).toBeUndefined();
    expect(goCtrl.action?.reset).toBeUndefined();

    // triggerBack clears validationErrors cleanly
    const loginFlow = M2_BENCHMARK_FLOWS.find((f) => f.id === "03-oauth-login-branch")!;
    const loginG = resolveTapuxGraph(parseTapuxDsl(loginFlow.dsl).document);
    let lst = createPlayState(loginG);
    lst = setFieldValue(lst, "login", "email", "a@b.com");
    lst = triggerControl(loginG, lst, "next");
    lst = simulateResult(loginG, lst, "success", "新用户");
    lst = triggerControl(loginG, lst, "finish"); // triggers required error on nickname
    expect(lst.validationErrors["onboarding.nickname"]).toBeTruthy();
    lst = triggerBack(loginG, lst);
    expect(lst.validationErrors).toEqual({});
  });

  test("Round 2: record-scoped form isolation resets drawer fields across orders while preserving retries & host values", () => {
    const saas = M2_BENCHMARK_FLOWS.find((s) => s.id === "11-saas-admin-console")!;
    const graph = resolveTapuxGraph(parseTapuxDsl(saas.dsl).document);
    const ordersCtrl = graph.screens.get("dashboard")!.controls.find((c) => c.id === "orders")!;

    let st = createPlayState(graph);
    // Modify host page search query so we can verify switching records does not touch host values
    st = setFieldValue(st, "dashboard", "q", "木兰");

    // 1. Open order #1040 -> select refund -> fill reason -> submit -> failure -> retry -> success
    const row1040 = buildTableRowParams(ordersCtrl.options!, ordersCtrl.rows![2], 2);
    st = triggerControl(graph, st, "orders", undefined, row1040);
    expect(st.overlays[0].activeScreenId).toBe("order_drawer");
    st = setFieldValue(st, "order_drawer", "action_type", "发起退款");
    st = setFieldValue(st, "order_drawer", "refund_reason", "重复扣款需要原路退回");
    st = triggerControl(graph, st, "submit");
    expect(st.overlays[0].activeScreenId).toBe("order_drawer:pending");
    st = simulateResult(graph, st, "failure");
    expect(st.overlays[0].activeScreenId).toBe("order_drawer:error");
    // Same record retry preserves values!
    expect(st.values["order_drawer.action_type"]).toBe("发起退款");
    expect(st.values["order_drawer.refund_reason"]).toBe("重复扣款需要原路退回");
    st = triggerControl(graph, st, "submit");
    st = simulateResult(graph, st, "success");
    expect(st.overlays.length).toBe(0);

    // 2. Open a different order #1041 -> drawer fields MUST reset to clean defaults (no leakage from #1040!)
    const row1041 = buildTableRowParams(ordersCtrl.options!, ordersCtrl.rows![1], 1);
    st = triggerControl(graph, st, "orders", undefined, row1041);
    expect(st.overlays[0].activeScreenId).toBe("order_drawer");
    expect(interpolateTemplate(graph.screens.get("order_drawer")!.title, getActiveParams(st))).toBe("订单详情 #1041");
    expect(st.values["order_drawer.action_type"]).toBe("仅开具发票");
    expect(st.values["order_drawer.refund_reason"]).toBe("");
    // Host page search query stays untouched
    expect(st.values["dashboard.q"]).toBe("木兰");

    // 3. Exported HTML contains record-scoped reset and jumpTo overlay params/scroll preservation
    const html = exportStandaloneHtmlPrototype(graph);
    expect(html).toContain("recordKeyByScreen");
    expect(html).toContain("syncRecordScope");
    expect(html).toContain("params: prev ? prev.params : undefined");
  });

  test("Round 2: combined enabledWhen + uncovered required emits both rejection checks and accurate allowed text", () => {
    const dsl = `flow "协议与必填组合" preset:mobile

# form (entry) "提交资料"
input#name "姓名" required
checkbox#agree "我已阅读并同意协议"
button#save "提交" primary enabledWhen:agree=on -> navigate done

# done "已提交"
heading "完成"
`;
    const parsed = parseTapuxDsl(dsl);
    expect(parsed.errors).toEqual([]);
    const graph = resolveTapuxGraph(parsed.document);

    // Runtime: agree unchecked -> disabled; agree checked with empty name -> blocked by required; both filled -> navigates
    let st = createPlayState(graph);
    st = triggerControl(graph, st, "save");
    expect(st.pageStack[0].activeScreenId).toBe("form");
    st = setFieldValue(st, "form", "agree", true);
    st = triggerControl(graph, st, "save");
    expect(st.pageStack[0].activeScreenId).toBe("form");
    expect(st.validationErrors["form.name"]).toContain("姓名");
    st = setFieldValue(st, "form", "name", "张三");
    st = triggerControl(graph, st, "save");
    expect(st.pageStack[st.pageStack.length - 1].activeScreenId).toBe("done");

    // Checklist: must emit BOTH disabled rejection AND empty-required rejection, and allowed text must mention BOTH!
    const checklist = generateAcceptanceChecklist(graph);
    const valItems = checklist.items.filter((i) => i.category === "validation");
    expect(valItems.some((i) => i.text.includes("保持禁用"))).toBe(true);
    expect(valItems.some((i) => i.text.includes("姓名") && i.text.includes("拦截"))).toBe(true);
    const navItem = checklist.items.find((i) => i.category === "flow" && i.text.includes("跳转到「已提交」"));
    expect(navItem).toBeTruthy();
    expect(navItem!.text).toContain("姓名");
    expect(navItem!.text).toContain("同意协议");
  });

  test("Round 2: non-submit picker modal button skips required validation in runtime and checklist", () => {
    const dsl = `flow "地址编辑与城市选择" preset:mobile

# addr (entry) "新增收货地址"
input#receiver "收货人" required
button#pick_city "选择城市" secondary -> modal city_picker
button#save "保存地址" primary -> navigate saved

# city_picker (modal) "选择城市"
back -> close
button#hz "杭州" -> close + toast "已选杭州"

# saved "保存成功"
heading "地址已保存"
`;
    const parsed = parseTapuxDsl(dsl);
    expect(parsed.errors).toEqual([]);
    const graph = resolveTapuxGraph(parsed.document);

    // Clicking picker with empty required receiver MUST open modal (not blocked!)
    let st = createPlayState(graph);
    st = triggerControl(graph, st, "pick_city");
    expect(st.overlays.length).toBe(1);
    expect(st.overlays[0].activeScreenId).toBe("city_picker");
    expect(st.validationErrors).toEqual({});

    // Close modal -> clicking primary save with empty receiver MUST be blocked
    st = triggerClose(graph, st);
    st = triggerControl(graph, st, "save");
    expect(st.pageStack[st.pageStack.length - 1].activeScreenId).toBe("addr");
    expect(st.validationErrors["addr.receiver"]).toContain("收货人");

    // Checklist must NOT claim picker validates required fields, and MUST claim save validates receiver
    const checklist = generateAcceptanceChecklist(graph);
    expect(checklist.items.some((i) => i.category === "validation" && i.text.includes("选择城市"))).toBe(false);
    expect(checklist.items.some((i) => i.category === "validation" && i.text.includes("保存地址"))).toBe(true);
  });

  test("Round 2: mixed && and || conditions emit explicit PARSE_ERROR diagnostic", () => {
    const badDsl = `flow "混合条件报错" preset:mobile

# form (entry) "权限检查"
checkbox#vip "VIP"
checkbox#invited "受邀"
checkbox#agree "同意协议"
button#go "继续" primary enabledWhen:vip=on || invited=on && agree=on -> navigate next

# next "下一页"
heading "OK"
`;
    const parsed = parseTapuxDsl(badDsl);
    expect(parsed.errors.length).toBeGreaterThan(0);
    expect(parsed.errors[0].code).toBe("PARSE_ERROR");
    expect(parsed.errors[0].severity).toBe("error");
    expect(parsed.errors[0].message).toContain("&&");
    expect(parsed.errors[0].message).toContain("||");

    const graph = resolveTapuxGraph(parsed.document);
    expect(graph.diagnostics.some((d) => d.code === "PARSE_ERROR" && d.severity === "error")).toBe(true);
  });

  test("Round 2: multiple on click#id when rules allow selecting every branch in runtime and exported HTML", () => {
    const dsl = `flow "多条件点击规则" preset:mobile

# gate (entry) "入口判断"
button#go "继续" primary
on click#go when "会员" -> navigate vip
on click#go when "游客" -> navigate guest

# vip "会员页"
heading "欢迎会员"

# guest "游客页"
heading "欢迎游客"
`;
    const parsed = parseTapuxDsl(dsl);
    expect(parsed.errors).toEqual([]);
    const graph = resolveTapuxGraph(parsed.document);

    const stVip = triggerControl(graph, createPlayState(graph), "go", "会员");
    expect(stVip.pageStack[stVip.pageStack.length - 1].activeScreenId).toBe("vip");

    const stGuest = triggerControl(graph, createPlayState(graph), "go", "游客");
    expect(stGuest.pageStack[stGuest.pageStack.length - 1].activeScreenId).toBe("guest");

    const html = exportStandaloneHtmlPrototype(graph);
    expect(html).toContain("collectControlBranches");
  });

  test("Round 2: multi-field tile with-params stay consistent across detail & state variants and render zero raw templates", () => {
    const dsl = `flow "多字段格阵传参" preset:mobile

# home (entry) "词条网格"
grid cols:2
  tile#item_a "行" "xíng" -> navigate detail with word="行", reading="多音字 · xíng / háng", sense="排成的横排 / 竖排", idiom="一目十行", tip="一眼看十行，形容读书极快。"
  tile#item_b "霜" "shuāng" -> navigate detail with word="霜", reading="单音字 · shuāng", sense="秋冬季凝结的白色冰晶", idiom="雪上加霜", tip="下雪之后又结霜，比喻接连遇挫。"

# detail "详情 · {{word | 行}}"
back -> back
heading "{{word | 行}} · {{reading | 多音字 · xíng / háng}}"
card#sense "义项：{{sense | 排成的横排 / 竖排}}"
button#show_tip "{{idiom | 一目十行}} · 释义" secondary -> state tip

# detail:tip (variantOf: detail)
card#tip_card "{{idiom | 一目十行}} · 白话" "{{tip | 一眼看十行，形容读书极快。}}" after:#show_tip
button#close_tip "关闭" secondary after:#show_tip -> state default
`;
    const parsed = parseTapuxDsl(dsl);
    expect(parsed.errors).toEqual([]);
    const graph = resolveTapuxGraph(parsed.document);
    expect(graph.diagnostics.filter((d) => d.severity === "error")).toEqual([]);

    // Excalidraw serialization must interpolate lane headers, frame titles, controls & edge labels with zero raw {{...}}
    const { file } = serializeToExcalidraw(graph);
    const rawTemplateEls = file.elements.filter(
      (e: any) => (e.type === "text" || e.type === "frame") && String(e.text ?? e.name ?? "").includes("{{"),
    );
    expect(rawTemplateEls).toEqual([]);

    // Click item_b (霜) -> every control on detail & detail:tip reflects 霜 with zero 行 leakage
    let st = createPlayState(graph);
    st = triggerControl(graph, st, "item_b");
    const params = getActiveParams(st);
    const detail = graph.screens.get("detail")!;
    expect(interpolateTemplate(detail.title, params)).toBe("详情 · 霜");
    const rendered = detail.controls.map((c) => interpolateTemplate(c.label, params)).join(" | ");
    expect(rendered).toContain("单音字 · shuāng");
    expect(rendered).toContain("白色冰晶");
    expect(rendered).toContain("雪上加霜 · 释义");
    expect(rendered).not.toContain("xíng");
    expect(rendered).not.toContain("一目十行");

    st = triggerControl(graph, st, "show_tip");
    const tipCard = graph.screens.get("detail:tip")!.controls.find((c) => c.id === "tip_card")!;
    expect(interpolateTemplate(tipCard.label, getActiveParams(st))).toContain("雪上加霜");
    expect(interpolateTemplate(tipCard.subtitle ?? "", getActiveParams(st))).toContain("接连遇挫");
  });
});
