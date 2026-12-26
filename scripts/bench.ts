#!/usr/bin/env bun
/**
 * M2 10-Task Benchmark Suite:
 * Evaluates all 10 diverse flows across mobile & desktop presets for:
 * - DSL parse & static check health
 * - Zero layout/text overlaps
 * - Incremental write latency (<150ms)
 * - Auto-generated Acceptance Checklist coverage
 * - Estimated MCP Token budget (guide + create + 1 local patch + read checks)
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  auditLayout,
  computeFlowLayout,
  generateAcceptanceChecklist,
  M2_BENCHMARK_FLOWS,
  parseTapuxDsl,
  resolveTapuxGraph,
  serializeToExcalidraw,
} from "../packages/core/src/index.ts";
import { createTapuxHandlers } from "../packages/mcp/src/server.ts";

function estimateTokens(text: string): number {
  let cjk = 0;
  let other = 0;
  for (const ch of text) {
    if ((ch.codePointAt(0) ?? 0) > 0x2e80) cjk++;
    else other++;
  }
  return Math.ceil(cjk / 1.25 + other / 3.8);
}

const workDir = mkdtempSync(join(tmpdir(), "tapux-bench-"));
const stateDir = mkdtempSync(join(tmpdir(), "tapux-bench-state-"));
const prevStateDir = process.env.TAPUX_STATE_DIR;
process.env.TAPUX_STATE_DIR = stateDir;

try {
  const handlers = createTapuxHandlers({ cwd: workDir });
  const guideTok = estimateTokens((await handlers.guide()).text);

  console.log(`=== TapUX Benchmark Report (${M2_BENCHMARK_FLOWS.length} Flows) ===\n`);
  console.log("| # | Flow | Preset | Screens | Checks | Overlaps | Render(ms) | MCP Tokens |");
  console.log("|---|---|---|---:|---:|---:|---:|---:|");

  let maxRenderMs = 0;
  let totalTokensSum = 0;
  let allPassed = true;

  for (const sample of M2_BENCHMARK_FLOWS) {
    const file = `design/${sample.id}.tapux`;
    const parsed = parseTapuxDsl(sample.dsl);
    const graph = resolveTapuxGraph(parsed.document);

    const t0 = performance.now();
    const { layout } = serializeToExcalidraw(graph);
    const renderMs = performance.now() - t0;
    const audit = auditLayout(layout);
    const checklist = generateAcceptanceChecklist(graph);

    const wRes = await handlers.write({ file, mode: "dsl", dsl: sample.dsl, openInApp: false });
    const cRes = await handlers.read({ file, mode: "checks" });

    // Token cost for 1 create + 1 overview/checks handoff (guide amortized or included)
    const flowTokens =
      guideTok +
      estimateTokens(sample.dsl) +
      estimateTokens(wRes.text) +
      estimateTokens(cRes.text);

    const overlapCount =
      audit.frameOverlaps.length +
      audit.controlOverlaps.length +
      audit.controlOutOfBounds.length;

    const errors = graph.diagnostics.filter((d) => d.severity === "error");
    if (!audit.ok || errors.length > 0 || checklist.items.length === 0) {
      allPassed = false;
    }

    maxRenderMs = Math.max(maxRenderMs, renderMs);
    totalTokensSum += flowTokens;

    console.log(
      `| ${sample.id.slice(0, 2)} | ${sample.name} | ${parsed.document.preset} | ${graph.screenOrder.length} | ${checklist.items.length} | ${overlapCount} | ${renderMs.toFixed(2)} | ~${flowTokens} |`,
    );
  }

  const totalFlows = M2_BENCHMARK_FLOWS.length;
  const avgTok = Math.round(totalTokensSum / totalFlows);
  console.log(
    `\nSummary: ${totalFlows}/${totalFlows} flows tested | Max render: ${maxRenderMs.toFixed(2)} ms (<150ms target) | Avg MCP tokens: ~${avgTok} (<6000 target) | Status: ${allPassed ? "PASS" : "FAIL"}`,
  );

  if (!allPassed || maxRenderMs >= 150 || avgTok >= 6000) {
    process.exit(1);
  }
} finally {
  if (prevStateDir === undefined) delete process.env.TAPUX_STATE_DIR;
  else process.env.TAPUX_STATE_DIR = prevStateDir;
  rmSync(workDir, { recursive: true, force: true });
  rmSync(stateDir, { recursive: true, force: true });
}
