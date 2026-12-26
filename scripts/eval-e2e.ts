#!/usr/bin/env bun
/**
 * PRD Section 7 Full End-to-End Acceptance Verification Suite:
 * 1. From-scratch generation of Subscription Upgrade flow + overlap audit
 * 2. Two-round conversational edits via live TapuxDesktopHost + MCP ("modal -> right drawer", "keep plan on failure & retry") without copying node IDs
 * 3. Local verification: untouched screens preserved, live Play reconciliation, close & reopen persistence
 * 4. Checklist accuracy: 6 expected business assertions + deliberate failure branch deletion triggers "未声明失败处理" and removes retry claim
 * 5. Cost & latency measurement: 5-screen incremental render (<150ms) and full MCP token budget (<6,000 tokens)
 */

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  auditLayout,
  buildPlayUserContext,
  computeFlowLayout,
  createPlayState,
  generateAcceptanceChecklist,
  readTapuxFromExcalidraw,
  reconcilePlayState,
  resolveTapuxGraph,
  serializeToExcalidraw,
  setFieldValue,
  simulateResult,
  SUBSCRIPTION_UPGRADE_DSL,
  triggerBack,
  triggerControl,
} from "../packages/core/src/index.ts";
import { createTapuxHandlers } from "../packages/mcp/src/server.ts";
import { TapuxDesktopHost } from "../src/bun/bridge-server.ts";

function estimateTokens(text: string): number {
  // Conservative cross-tokenizer estimate (CJK ~1.25 chars/tok, ASCII ~3.8 chars/tok)
  let cjk = 0;
  let other = 0;
  for (const ch of text) {
    if ((ch.codePointAt(0) ?? 0) > 0x2e80) cjk++;
    else other++;
  }
  return Math.ceil(cjk / 1.25 + other / 3.8);
}

const workDir = mkdtempSync(join(tmpdir(), "tapux-e2e-work-"));
const stateDir = mkdtempSync(join(tmpdir(), "tapux-e2e-state-"));
const prevStateDir = process.env.TAPUX_STATE_DIR;
process.env.TAPUX_STATE_DIR = stateDir;

let host: TapuxDesktopHost | null = null;
const mcpTraffic: Array<{ step: string; reqTokens: number; resTokens: number }> = [];

function recordTraffic(step: string, reqObj: unknown, resText: string) {
  const reqStr = typeof reqObj === "string" ? reqObj : JSON.stringify(reqObj);
  mcpTraffic.push({
    step,
    reqTokens: estimateTokens(reqStr),
    resTokens: estimateTokens(resText),
  });
}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

try {
  let receivedReloads = 0;
  host = new TapuxDesktopHost(workDir, {
    onFlowUpdated: () => {
      receivedReloads++;
    },
    onMcpActivity: () => {},
  });
  const port = host.start(0);
  const handlers = createTapuxHandlers({ cwd: workDir });

  console.log("=== TapUX PRD Section 7 E2E Acceptance Suite ===\n");
  console.log(`Live desktop bridge started on 127.0.0.1:${port}`);

  // ---------------------------------------------------------------------------
  // 1. From-scratch generation (initial modal version)
  // ---------------------------------------------------------------------------
  const guide = await handlers.guide();
  recordTraffic("1a. tapux_guide", {}, guide.text);

  const initialModalDsl = `flow "订阅升级" preset:mobile

# upgrade (entry) "升级套餐"
heading "选择订阅方案"
select#plan "套餐" [月付, 年付] default:月付
text "年付立省 20%，随时可取消" tone:muted
button#open "升级" primary -> modal confirm

# confirm (modal) "确认订阅"
back -> close
text "请确认升级到当前所选套餐并完成支付"
button#pay "确认支付" primary -> state pending

# confirm:pending (variantOf: confirm)
disable pay
text "正在处理支付，请勿重复点击..." tone:muted
result failure -> state error
result success -> close + navigate success

# confirm:error (variantOf: confirm)
text "支付失败" tone:error
button#pay "重试" primary -> state pending

# success "升级成功"
heading "升级成功"
text "您的专业版订阅已生效" tone:success
back -> upgrade
`;

  const w1Args = { file: "design/subscription-upgrade.tapux.excalidraw", mode: "dsl" as const, dsl: initialModalDsl };
  const tCreateStart = performance.now();
  const w1 = await handlers.write(w1Args);
  const createMs = performance.now() - tCreateStart;
  recordTraffic("1b. tapux_write (initial 5-screen modal)", w1Args, w1.text);
  const w1Data = w1.data as any;

  assert(w1Data.ok === true, "Initial write should succeed");
  assert(w1Data.layoutOk === true, "Initial 5-screen layout must have 0 overlaps");
  assert(w1Data.appNotified === true, "Desktop bridge should be notified on write");
  assert(receivedReloads >= 1, "Desktop host should reload on write");
  console.log(`✓ [1/5] 从零生成 5 屏完成 (${createMs.toFixed(1)} ms, 0 遮挡/重叠, appNotified=true)`);

  // ---------------------------------------------------------------------------
  // 2. Conversational 2-round edit via Play context ("这里") WITHOUT node IDs
  // ---------------------------------------------------------------------------
  const loaded1 = readTapuxFromExcalidraw(readFileSync(w1Data.file, "utf8"));
  const graph1 = resolveTapuxGraph(loaded1.document);

  // User plays: select 年付 -> open confirm modal -> pay -> double-click guard -> simulate failure
  let playState = createPlayState(graph1);
  playState = setFieldValue(playState, "upgrade", "plan", "年付");
  playState = triggerControl(graph1, playState, "open");
  playState = triggerControl(graph1, playState, "pay");
  playState = triggerControl(graph1, playState, "pay"); // double click!
  assert(playState.submitCount === 1, "Double click during pending must keep submitCount === 1");
  playState = simulateResult(graph1, playState, "failure");
  assert(playState.overlays[0].activeScreenId === "confirm:error", "User should be on confirm:error");

  // Desktop app pushes location-only context (NO form values!)
  const userCtx = buildPlayUserContext(graph1, playState, w1Data.file);
  host.updateContext(userCtx);

  // Round 1: User says "把这个弹窗改成右侧抽屉" -> Agent reads context & patches!
  const ctxRead1 = await handlers.read({ mode: "context" });
  recordTraffic("2a. tapux_read(context) round 1", { mode: "context" }, ctxRead1.text);
  const ctx1Data = ctxRead1.data as any;
  assert(ctx1Data.connected === true, "MCP context must connect to live desktop bridge");
  assert(ctx1Data.path === "upgrade → confirm → error", `Expected path upgrade → confirm → error, got ${ctx1Data.path}`);
  assert(!ctxRead1.text.includes("年付"), "Context must NEVER leak user-entered Play values");

  const tPatch1 = performance.now();
  const patch1Args = {
    mode: "patch" as const,
    patch: { updateScreens: [{ id: ctx1Data.activeOverlay, kind: "drawer" as const, placement: "right" as const }] },
  };
  const w2 = await handlers.write(patch1Args);
  const patch1Ms = performance.now() - tPatch1;
  recordTraffic("2b. tapux_write(patch) modal -> drawer right", patch1Args, w2.text);
  const w2Data = w2.data as any;
  assert(w2Data.ok === true && w2Data.layoutOk === true, "Patch 1 must succeed with clean layout");
  assert(w2Data.changed.includes("confirm"), "Changed scope must include confirm");
  assert(w2Data.impacted.includes("confirm:pending") && w2Data.impacted.includes("confirm:error"), "Impacted scope must list child variants");
  assert(w2Data.untouched.includes("success"), "Unrelated screen 'success' must stay untouched");

  // Reconcile user's Play session in place!
  const loaded2 = readTapuxFromExcalidraw(readFileSync(w1Data.file, "utf8"));
  const graph2 = resolveTapuxGraph(loaded2.document);
  playState = reconcilePlayState(graph2, playState);
  assert(playState.overlays[0].activeScreenId === "confirm:error", "Play position must remain on confirm:error");
  assert(playState.overlays[0].kind === "drawer" && playState.overlays[0].placement === "right", "Overlay must hot-swap into right drawer in place");
  assert(playState.values["upgrade.plan"] === "年付", "Selected plan 年付 must remain preserved");

  // Round 2: User says "失败后保留我刚选的套餐，可以直接重试"
  const tPatch2 = performance.now();
  const patch2Args = {
    mode: "patch" as const,
    dsl: `# confirm:pending (variantOf: confirm)
disable pay
text "正在处理支付，请勿重复点击..." tone:muted
result failure -> state error keep upgrade.plan
result success -> close + navigate success`,
  };
  const w3 = await handlers.write(patch2Args);
  const patch2Ms = performance.now() - tPatch2;
  recordTraffic("2c. tapux_write(patch) keep upgrade.plan on failure", patch2Args, w3.text);
  const w3Data = w3.data as any;
  assert(w3Data.ok === true && w3Data.layoutOk === true, "Patch 2 must succeed with clean layout");
  assert(w3Data.untouched.includes("upgrade") && w3Data.untouched.includes("success"), "Patch 2 must not touch upgrade or success");
  console.log(`✓ [2/5] 两轮对话改图完成（无手抄节点 ID，增量耗时 ${patch1Ms.toFixed(1)} ms / ${patch2Ms.toFixed(1)} ms，目标 < 150 ms）`);

  // ---------------------------------------------------------------------------
  // 3. Local inspection, untouched preservation & close/reopen persistence
  // ---------------------------------------------------------------------------
  const loaded3 = readTapuxFromExcalidraw(readFileSync(w1Data.file, "utf8"));
  const graph3 = resolveTapuxGraph(loaded3.document);
  playState = reconcilePlayState(graph3, playState);

  // Retry -> pending -> success -> back to upgrade without re-submitting
  playState = triggerControl(graph3, playState, "pay");
  assert(playState.overlays[0].activeScreenId === "confirm:pending" && playState.submitCount === 2, "Retry should re-enter pending");
  playState = simulateResult(graph3, playState, "success");
  assert(playState.overlays.length === 0 && playState.pageStack[playState.pageStack.length - 1].activeScreenId === "success", "Success must close drawer and open success page");
  playState = triggerBack(graph3, playState);
  assert(playState.pageStack[playState.pageStack.length - 1].activeScreenId === "upgrade" && playState.submitCount === 2, "Back from success must return to upgrade without re-submitting");

  // Close & reopen verification: fresh read from disk produces identical graph & checklist
  const freshDiskRead = readTapuxFromExcalidraw(readFileSync(w1Data.file, "utf8"));
  const freshGraph = resolveTapuxGraph(freshDiskRead.document);
  const checksBefore = generateAcceptanceChecklist(graph3);
  const checksAfter = generateAcceptanceChecklist(freshGraph);
  assert(checksBefore.markdown === checksAfter.markdown, "Close & reopen must yield identical checklist");
  console.log(`✓ [3/5] 就地复查与重开一致性通过（关闭抽屉、重试、成功与返回全链路闭环）`);

  // ---------------------------------------------------------------------------
  // 4. Checklist accuracy + deliberate failure-branch deletion check
  // ---------------------------------------------------------------------------
  const checksRead = await handlers.read({ mode: "checks" });
  recordTraffic("4a. tapux_read(checks) for handoff", { mode: "checks" }, checksRead.text);
  const checksMd = checksRead.text;
  assert(checksMd.includes("年付"), "Checklist must mention 年付");
  assert(checksMd.includes("右侧抽屉"), "Checklist must reflect updated right drawer");
  assert(checksMd.includes("1 次提交事件"), "Checklist must verify double-submit guard");
  assert(checksMd.includes("支付失败"), "Checklist must verify failure text");
  assert(checksMd.includes("重试"), "Checklist must verify retry cycle");
  assert(checksMd.includes("升级成功"), "Checklist must verify success page");

  // Deliberately remove failure branch -> must warn "未声明失败处理" and NOT claim retry!
  const noFailPatch = await handlers.write({
    mode: "patch",
    dsl: `# confirm:pending (variantOf: confirm)
disable pay
text "正在处理支付..." tone:muted
result success -> close + navigate success`,
    openInApp: false,
  });
  const noFailChecks = await handlers.read({ mode: "checks" });
  assert((noFailPatch.data as any).ok === true, "No-failure write should succeed");
  assert(noFailChecks.text.includes("未声明失败处理"), "Must explicitly warn '未声明失败处理'");
  assert(!noFailChecks.text.includes("重试"), "Must NOT fabricate retry check when failure branch is missing");
  console.log(`✓ [4/5] 验收清单精准度与缺失失败分支检测通过（删除 failure 后准确告警「未声明失败处理」且停止声称重试）`);

  // ---------------------------------------------------------------------------
  // 5. Performance & MCP Token Budget Report
  // ---------------------------------------------------------------------------
  const totalReq = mcpTraffic.reduce((acc, t) => acc + t.reqTokens, 0);
  const totalRes = mcpTraffic.reduce((acc, t) => acc + t.resTokens, 0);
  const totalTokens = totalReq + totalRes;

  console.log(`\n✓ [5/5] MCP Token 预算与性能统计：`);
  for (const row of mcpTraffic) {
    console.log(`   - ${row.step}: req ~${row.reqTokens} tok, res ~${row.resTokens} tok (subtotal ${row.reqTokens + row.resTokens})`);
  }
  console.log(`   => 完整 5 屏生成 + 2 轮对话改图 + 清单交接合计：~${totalTokens} tokens（目标 < 6,000 tokens）`);

  // Measure pure 5-screen incremental layout+serialize speed (average over 20 runs)
  const sampleGraph = resolveTapuxGraph(readTapuxFromExcalidraw(readFileSync(w1Data.file, "utf8")).document);
  const prevPositions = freshDiskRead.previousPositions;
  const tBenchStart = performance.now();
  for (let i = 0; i < 20; i++) {
    const { layout } = serializeToExcalidraw(sampleGraph, { previousPositions: prevPositions });
    auditLayout(layout);
  }
  const avgIncrementalMs = (performance.now() - tBenchStart) / 20;
  console.log(`   => 5 屏增量布局与序列化平均耗时：${avgIncrementalMs.toFixed(2)} ms（目标 < 150 ms）`);

  assert(totalTokens < 6000, `MCP token budget exceeded 6000: ${totalTokens}`);
  assert(avgIncrementalMs < 150, `Incremental render exceeded 150ms: ${avgIncrementalMs}`);

  console.log("\nALL PRD SECTION 7 ACCEPTANCE CHECKS PASSED!");
} finally {
  host?.stop();
  if (prevStateDir === undefined) delete process.env.TAPUX_STATE_DIR;
  else process.env.TAPUX_STATE_DIR = prevStateDir;
  rmSync(workDir, { recursive: true, force: true });
  rmSync(stateDir, { recursive: true, force: true });
}
