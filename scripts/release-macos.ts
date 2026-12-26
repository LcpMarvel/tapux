#!/usr/bin/env bun
/**
 * M3 / P2 macOS Release Packager:
 * 1. Compiles standalone Mach-O `tapux-mcp` binary (`bun build --compile`) embedded into app bundle
 * 2. Generates macOS `.iconset` / `.icns` from `assets/icon.svg`
 * 3. Builds production React + Excalidraw webview bundle (`dist/web`)
 * 4. Builds Electrobun macOS `.app` (and optional signed/notarized `.dmg` when TAPUX_CODESIGN=1)
 * 5. Reports binary, webview, and `.app` bundle sizes against targets
 */

import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { execSync } from "node:child_process";

const root = resolve(import.meta.dir, "..");
const envMode = process.argv.includes("--stable") ? "stable" : "dev";
const skipElectrobun = process.argv.includes("--prep-only");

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

console.log(`[1/4] Compiling standalone tapux-mcp native binary...`);
mkdirSync(join(root, "dist/bin"), { recursive: true });
execSync("bun run build:mcp", { cwd: root, stdio: "inherit" });
const mcpBin = join(root, "dist/bin/tapux-mcp");
if (existsSync(mcpBin)) {
  console.log(`  tapux-mcp binary: ${mcpBin} (${(statSync(mcpBin).size / (1024 * 1024)).toFixed(2)} MB)`);
}

console.log(`[2/4] Generating macOS app iconset from assets/icon.svg...`);
const iconSvg = join(root, "assets/icon.svg");
const iconsetDir = join(root, "assets/icon.iconset");
if (existsSync(iconSvg)) {
  mkdirSync(iconsetDir, { recursive: true });
  const sizes = [16, 32, 64, 128, 256, 512];
  let hasRsvg = false;
  try {
    execSync("which rsvg-convert", { stdio: "ignore" });
    hasRsvg = true;
  } catch {}

  if (hasRsvg) {
    for (const sz of sizes) {
      execSync(`rsvg-convert -w ${sz} -h ${sz} "${iconSvg}" -o "${join(iconsetDir, `icon_${sz}x${sz}.png`)}"`, {
        stdio: "ignore",
      });
      execSync(
        `rsvg-convert -w ${sz * 2} -h ${sz * 2} "${iconSvg}" -o "${join(iconsetDir, `icon_${sz}x${sz}@2x.png`)}"`,
        { stdio: "ignore" },
      );
    }
  } else {
    // Fallback using built-in macOS qlmanage + sips (zero external deps)
    const tmpBase = join(root, "dist/icon-1024.png");
    try {
      execSync(`qlmanage -t -s 1024 -o "${join(root, "dist")}" "${iconSvg}"`, { stdio: "ignore" });
      const qlOut = join(root, "dist/icon.svg.png");
      if (existsSync(qlOut)) {
        for (const sz of sizes) {
          execSync(`sips -z ${sz} ${sz} "${qlOut}" --out "${join(iconsetDir, `icon_${sz}x${sz}.png`)}"`, {
            stdio: "ignore",
          });
          execSync(
            `sips -z ${sz * 2} ${sz * 2} "${qlOut}" --out "${join(iconsetDir, `icon_${sz}x${sz}@2x.png`)}"`,
            { stdio: "ignore" },
          );
        }
      }
    } catch {}
    if (existsSync(tmpBase)) {
      // unused
    }
  }

  try {
    execSync(`iconutil -c icns "${iconsetDir}" -o "${join(root, "assets/icon.icns")}"`, { stdio: "ignore" });
    console.log(`  Generated assets/icon.iconset & assets/icon.icns`);
  } catch {
    console.log(`  Generated assets/icon.iconset (iconutil skipped)`);
  }
}

console.log(`[3/4] Building Vite webview bundle...`);
execSync("bun run build:web", { cwd: root, stdio: "inherit" });
console.log(`  dist/web size: ${(dirSizeBytes(join(root, "dist/web")) / (1024 * 1024)).toFixed(2)} MB`);

if (skipElectrobun) {
  console.log(`[4/4] --prep-only complete! Run without --prep-only (with HTTPS_PROXY if needed) to wrap TapUX.app / .dmg.`);
  process.exit(0);
}

console.log(`[4/4] Building Electrobun macOS bundle (--env=${envMode})...`);
execSync(`bunx electrobun build --env=${envMode}`, {
  cwd: root,
  stdio: "inherit",
  env: process.env,
});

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
