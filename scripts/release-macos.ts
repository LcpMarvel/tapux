#!/usr/bin/env bun
/**
 * macOS Release Packager (supports BOTH free open-source ad-hoc unsigned DMG and optional Apple codesign/notarize):
 * 1. Compiles standalone Mach-O `tapux-mcp` binary (`bun build --compile`) embedded into app bundle
 * 2. Generates macOS `.iconset` / `.icns` from `assets/icon.svg`
 * 3. Builds production React + Excalidraw webview bundle (`dist/web`)
 * 4. Builds Electrobun macOS `.app`
 * 5. Ad-hoc signs unsigned `.app` on Apple Silicon (free, zero Apple Developer cert), builds drag-to-Applications `.dmg`, `.zip`,
 *    standalone `tapux-mcp` artifact, `SHA256SUMS.txt`, and ready-to-publish Homebrew Cask (`tapux.rb`).
 */

import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { execFileSync, execSync } from "node:child_process";

const root = resolve(import.meta.dir, "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string };
const version = process.env.TAPUX_VERSION?.replace(/^v/, "") || pkg.version || "0.1.0";
const githubRepo = process.env.TAPUX_GITHUB_REPO || "LcpMarvel/tapux";
const envMode = process.argv.includes("--stable") ? "stable" : "dev";
const skipElectrobun = process.argv.includes("--prep-only");
const wantDmg = process.argv.includes("--dmg") || process.env.TAPUX_CREATE_DMG === "1";
const wantCodesign = process.env.TAPUX_CODESIGN === "1";
const archLabel = process.arch === "arm64" ? "arm64" : "x64";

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

function sha256File(filePath: string): string {
  const hash = createHash("sha256");
  hash.update(readFileSync(filePath));
  return hash.digest("hex");
}

function findBuiltApp(buildDir: string): string | null {
  if (!existsSync(buildDir)) return null;
  const subDirs = readdirSync(buildDir)
    .map((n) => join(buildDir, n))
    .filter((p) => {
      try {
        return statSync(p).isDirectory();
      } catch {
        return false;
      }
    });
  // Prefer matching envMode folder first
  subDirs.sort((a, b) => {
    const aMatch = basename(a).includes(envMode) ? 0 : 1;
    const bMatch = basename(b).includes(envMode) ? 0 : 1;
    return aMatch - bMatch;
  });
  for (const sub of subDirs) {
    const appName = readdirSync(sub).find((n) => n.endsWith(".app"));
    if (appName) return join(sub, appName);
  }
  return null;
}

function renderHomebrewCask(ver: string, dmgSha256: string, repoSlug: string): string {
  const tapPrefix = repoSlug.split("/")[0] || "LcpMarvel";
  return `cask "tapux" do
  version "${ver}"
  sha256 "${dmgSha256}"

  url "https://github.com/${repoSlug}/releases/download/v#{version}/TapUX-#{version}-macos-${archLabel}.dmg"
  name "TapUX"
  desc "Low-fidelity interactive prototyping workbench for Coding Agents and developers"
  homepage "https://github.com/${repoSlug}"

  depends_on arch: :${archLabel}
  depends_on macos: ">= :ventura"

  app "TapUX.app"
  binary "#{appdir}/TapUX.app/Contents/Resources/app/bin/tapux-mcp"

  zap trash: [
    "~/.tapux",
  ]

  caveats <<~EOS
    TapUX is open-source and distributed without a paid Apple Developer certificate.
    Before launching TapUX.app for the first time on macOS, remove the quarantine attribute:
      xattr -cr /Applications/TapUX.app
  EOS
end
`;
}

console.log(`[1/5] Compiling standalone tapux-mcp native binary...`);
mkdirSync(join(root, "dist/bin"), { recursive: true });
execSync("bun run build:mcp", { cwd: root, stdio: "inherit" });
const mcpBin = join(root, "dist/bin/tapux-mcp");
if (existsSync(mcpBin)) {
  chmodSync(mcpBin, 0o755);
  console.log(`  tapux-mcp binary: ${mcpBin} (${(statSync(mcpBin).size / (1024 * 1024)).toFixed(2)} MB)`);
}

console.log(`[2/5] Generating macOS app iconset from assets/icon.svg...`);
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
  }

  try {
    execSync(`iconutil -c icns "${iconsetDir}" -o "${join(root, "assets/icon.icns")}"`, { stdio: "ignore" });
    console.log(`  Generated assets/icon.iconset & assets/icon.icns`);
  } catch {
    console.log(`  Generated assets/icon.iconset (iconutil skipped)`);
  }
}

console.log(`[3/5] Building Vite webview bundle...`);
execSync("bun run build:web", { cwd: root, stdio: "inherit" });
console.log(`  dist/web size: ${(dirSizeBytes(join(root, "dist/web")) / (1024 * 1024)).toFixed(2)} MB`);

if (skipElectrobun) {
  console.log(`[4/5] --prep-only complete! Skipping Electrobun app wrapping.`);
  process.exit(0);
}

console.log(`[4/5] Building Electrobun macOS bundle (--env=${envMode}, codesign=${wantCodesign})...`);
execSync(`bunx electrobun build --env=${envMode}`, {
  cwd: root,
  stdio: "inherit",
  env: {
    ...process.env,
    // Handle DMG cleanly in step 5 with ad-hoc signing + /Applications shortcut when unsigned
    TAPUX_CREATE_DMG: wantCodesign && wantDmg ? "1" : "0",
  },
});

console.log(`[5/5] Finalizing release artifacts (ad-hoc sign, DMG, ZIP, SHA256SUMS, Homebrew Cask)...`);
const appPath = findBuiltApp(join(root, "build"));
if (!appPath) {
  console.error("Failed to locate built TapUX.app under build/");
  process.exit(1);
}

// Ensure embedded tapux-mcp binary exists and is executable inside the .app bundle
const embeddedMcp = join(appPath, "Contents/Resources/app/bin/tapux-mcp");
if (!existsSync(embeddedMcp)) {
  console.error(`Missing bundled tapux-mcp at expected path: ${embeddedMcp}`);
  process.exit(1);
}
chmodSync(embeddedMcp, 0o755);

// Free ad-hoc signing for Apple Silicon when not using a paid Apple Developer certificate
if (!wantCodesign) {
  console.log(`  Ad-hoc signing ${basename(appPath)} (free, no Apple certificate required)...`);
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", appPath], { stdio: "inherit" });
}

console.log(`  App bundle: ${appPath} (${(dirSizeBytes(appPath) / (1024 * 1024)).toFixed(2)} MB)`);

const releaseDir = join(root, "artifacts/release");
mkdirSync(releaseDir, { recursive: true });

const releaseFiles: string[] = [];

// Copy standalone tapux-mcp binary
const standaloneMcpOut = join(releaseDir, `tapux-mcp-${version}-macos-${archLabel}`);
copyFileSync(mcpBin, standaloneMcpOut);
chmodSync(standaloneMcpOut, 0o755);
releaseFiles.push(standaloneMcpOut);

// Create .zip archive preserving macOS app bundle metadata/symlinks
const zipOut = join(releaseDir, `TapUX-${version}-macos-${archLabel}.zip`);
if (existsSync(zipOut)) rmSync(zipOut, { force: true });
execFileSync("ditto", ["-c", "-k", "--keepParent", appPath, zipOut], { stdio: "inherit" });
releaseFiles.push(zipOut);

// Create clean drag-to-Applications .dmg (free via macOS built-in hdiutil)
let dmgOut: string | null = null;
if (wantDmg || envMode === "stable") {
  dmgOut = join(releaseDir, `TapUX-${version}-macos-${archLabel}.dmg`);
  if (existsSync(dmgOut)) rmSync(dmgOut, { force: true });
  const dmgStage = mkdtempSync(join(tmpdir(), "tapux-dmg-stage-"));
  try {
    execFileSync("ditto", [appPath, join(dmgStage, basename(appPath))], { stdio: "inherit" });
    symlinkSync("/Applications", join(dmgStage, "Applications"));
    execFileSync(
      "hdiutil",
      [
        "create",
        "-volname",
        "TapUX",
        "-srcfolder",
        dmgStage,
        "-ov",
        "-format",
        "UDZO",
        dmgOut,
      ],
      { stdio: "inherit" },
    );
    releaseFiles.push(dmgOut);
  } finally {
    rmSync(dmgStage, { recursive: true, force: true });
  }
}

// Write SHA256SUMS.txt
const checksumLines: string[] = [];
let dmgSha = "";
for (const file of releaseFiles) {
  const digest = sha256File(file);
  if (file === dmgOut) dmgSha = digest;
  checksumLines.push(`${digest}  ${basename(file)}`);
  console.log(`  Artifact: ${basename(file)} (${(statSync(file).size / (1024 * 1024)).toFixed(2)} MB) sha256=${digest.slice(0, 12)}...`);
}
const sumsPath = join(releaseDir, "SHA256SUMS.txt");
writeFileSync(sumsPath, checksumLines.join("\n") + "\n", "utf8");

// Emit updated Homebrew Cask file ready to copy to homebrew-tapux
if (dmgSha) {
  const caskOut = join(releaseDir, "tapux.rb");
  writeFileSync(caskOut, renderHomebrewCask(version, dmgSha, githubRepo), "utf8");
  console.log(`  Homebrew Cask generated: ${caskOut}`);
}

console.log(`\nRelease artifacts ready in ${releaseDir}`);
