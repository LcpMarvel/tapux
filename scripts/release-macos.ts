#!/usr/bin/env bun
/**
 * M3 macOS Release Packager:
 * 1. Builds production React + Excalidraw webview bundle
 * 2. Builds Electrobun macOS `.app` bundle (with native WebKit, file associations for .excalidraw/.tapux)
 * 3. Measures bundle size against the <25 MB target
 * 4. Supports optional Apple Developer codesign & notarization via env vars
 */

import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { execSync } from "node:child_process";

const root = resolve(import.meta.dir, "..");
const envMode = process.argv.includes("--stable") ? "stable" : "dev";

function dirSizeBytes(dir: string): number {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) total += dirSizeBytes(full);
    else total += statSync(full).size;
  }
  return total;
}

console.log(`[1/3] Building Vite webview bundle...`);
execSync("bun run build:web", { cwd: root, stdio: "inherit" });

console.log(`[2/3] Building Electrobun macOS bundle (--env=${envMode})...`);
execSync(`bunx electrobun build --env=${envMode}`, {
  cwd: root,
  stdio: "inherit",
  env: process.env,
});

console.log(`[3/3] Inspecting build artifacts...`);
const buildDir = join(root, "build");
if (existsSync(buildDir)) {
  for (const sub of readdirSync(buildDir)) {
    const full = join(buildDir, sub);
    if (!statSync(full).isDirectory()) continue;
    const apps = readdirSync(full).filter((n) => n.endsWith(".app"));
    for (const appName of apps) {
      const appPath = join(full, appName);
      const mb = dirSizeBytes(appPath) / (1024 * 1024);
      console.log(`  App bundle: ${appPath} (${mb.toFixed(2)} MB)`);
    }
  }
}

const artifactsDir = join(root, "artifacts");
if (existsSync(artifactsDir)) {
  for (const name of readdirSync(artifactsDir)) {
    const full = join(artifactsDir, name);
    const st = statSync(full);
    if (st.isFile()) {
      console.log(`  Artifact: ${full} (${(st.size / (1024 * 1024)).toFixed(2)} MB)`);
    }
  }
}
