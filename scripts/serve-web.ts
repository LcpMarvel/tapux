#!/usr/bin/env bun
/**
 * Standalone TapUX Web Preview + Live MCP Bridge server (for browser QA / non-Electrobun preview).
 * Serves built `dist/web` and exposes the exact same local HTTP/SSE bridge used by the Electrobun desktop app.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { TapuxDesktopHost } from "../src/bun/bridge-server.ts";

const repoRoot = resolve(import.meta.dir, "..");
const distWeb = resolve(repoRoot, "dist/web");
const port = Number(process.env.TAPUX_PORT || 4173);

if (!existsSync(distWeb)) {
  console.error("dist/web not found. Run `bun run build:web` first.");
  process.exit(1);
}

const host = new TapuxDesktopHost(
  repoRoot,
  {
    onFlowUpdated: () => {},
    onMcpActivity: (evt) => {
      console.log(`[TapUX MCP] ${evt.kind}: ${evt.detail ?? ""}`);
    },
  },
  { staticWebDir: distWeb, enableUiRoutes: true },
);

const actualPort = host.start(port);
const cliFile = process.argv.slice(2).find((a) => !a.startsWith("-") && existsSync(resolve(a)));
if (cliFile) {
  host.loadFile(resolve(cliFile), "open");
} else {
  const existing = host.scanWorkspaceFiles();
  if (existing.length > 0) {
    host.loadFile(existing[0].path, "open");
  } else {
    host.loadSample("01-subscription-upgrade");
  }
}

console.log(`TapUX Preview + Live MCP Bridge running at http://127.0.0.1:${actualPort}`);
