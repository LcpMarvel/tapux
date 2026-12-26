#!/usr/bin/env bun
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  exportStandaloneHtmlPrototype,
  generateAcceptanceChecklist,
  parseTapuxDsl,
  readTapuxFromExcalidraw,
  resolveTapuxGraph,
  serializeToExcalidraw,
  SUBSCRIPTION_UPGRADE_DSL,
} from "../../core/src/index.ts";
import { startTapuxMcpStdio } from "./server.ts";
import { getAgentSetupSnippets, installAgentMcpConfig, type AgentClient } from "./setup.ts";

const args = process.argv.slice(2);
const sub = args[0];

if (!sub || sub === "stdio" || sub === "serve") {
  await startTapuxMcpStdio({ cwd: process.cwd() });
} else if (sub === "setup") {
  const clientFilter = args[1];
  const snippets = getAgentSetupSnippets(resolve(dirname(new URL(import.meta.url).pathname), "../../.."));
  const filtered = clientFilter
    ? snippets.filter((s) => s.client === clientFilter)
    : snippets;
  if (filtered.length === 0) {
    console.error(`Unknown client: ${clientFilter}. Supported: claude | codex | cursor | antigravity`);
    process.exit(1);
  }
  const unavailable = filtered.find((s) => s.available === false);
  if (unavailable) {
    console.error(unavailable.error ?? "未找到可用的 tapux-mcp 可执行文件。");
    process.exit(1);
  }
  for (const s of filtered) {
    console.log(`\n=== ${s.label} (${s.configPath}) ===\n${s.snippet}`);
  }
} else if (sub === "init") {
  const target = resolve(process.cwd(), args[1] || "design/subscription-upgrade.tapux");
  if (existsSync(target)) {
    console.error(`目标文件已存在，已拒绝覆盖以保护原稿：${target}`);
    process.exit(1);
  }
  const dir = dirname(target);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const graph = resolveTapuxGraph(parseTapuxDsl(SUBSCRIPTION_UPGRADE_DSL).document);
  const { file } = serializeToExcalidraw(graph);
  writeFileSync(target, JSON.stringify(file, null, 2), "utf8");
  console.log(`Created sample TapUX file: ${target}`);
} else if (sub === "check") {
  const target = args[1];
  if (!target || !existsSync(target)) {
    console.error("Usage: tapux-mcp check <file.tapux>");
    process.exit(1);
  }
  const loaded = readTapuxFromExcalidraw(readFileSync(target, "utf8"));
  const graph = resolveTapuxGraph(loaded.document);
  const checklist = generateAcceptanceChecklist(graph);
  console.log(checklist.markdown);
  const hasError = graph.diagnostics.some((d) => d.severity === "error");
  process.exit(hasError ? 1 : 0);
} else if (sub === "install") {
  const client = args[1] as AgentClient | "all" | undefined;
  const valid: AgentClient[] = ["claude", "codex", "cursor", "antigravity"];
  const targets: AgentClient[] =
    client === "all"
      ? valid
      : client && valid.includes(client)
        ? [client]
        : [];
  if (targets.length === 0) {
    console.error("Usage: tapux-mcp install <claude|codex|cursor|antigravity|all>");
    process.exit(1);
  }
  const root = resolve(dirname(new URL(import.meta.url).pathname), "../../..");
  let anyFailed = false;
  for (const t of targets) {
    const res = installAgentMcpConfig(t, root);
    console.log(`${res.ok ? "✓" : "✗"} [${t}] ${res.message}`);
    if (!res.ok) anyFailed = true;
  }
  if (anyFailed) {
    process.exit(1);
  }
} else if (sub === "export") {
  const src = args[1];
  if (!src || !existsSync(src)) {
    console.error("Usage: tapux-mcp export <file.tapux> [out.html]");
    process.exit(1);
  }
  const outPath = resolve(process.cwd(), args[2] || src.replace(/\.tapux$/i, "") + ".prototype.html");
  const loaded = readTapuxFromExcalidraw(readFileSync(src, "utf8"));
  const graph = resolveTapuxGraph(loaded.document);
  const html = exportStandaloneHtmlPrototype(graph);
  writeFileSync(outPath, html, "utf8");
  console.log(`Exported offline clickable prototype: ${outPath} (${(html.length / 1024).toFixed(1)} KB)`);
} else {
  console.log(`TapUX CLI & MCP Server

Usage:
  tapux-mcp                       Start MCP stdio server (for Codex / Claude Code / Cursor / Antigravity)
  tapux-mcp setup [client]        Print MCP config for claude | codex | cursor | antigravity
  tapux-mcp install <client|all>  Safely write tapux MCP config (with .tapux.bak backup)
  tapux-mcp init [path]           Create starter subscription-upgrade .tapux file
  tapux-mcp check <file>          Print auto-generated acceptance checklist and diagnostics
  tapux-mcp export <file> [out]   Export standalone offline clickable HTML prototype
`);
}
