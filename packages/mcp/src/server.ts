import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  applyTapuxPatch,
  auditLayout,
  buildLookPromptTemplate,
  extractDesignScreenRefs,
  generateAcceptanceChecklist,
  getCompanionDesignHtmlPath,
  getTapuxPathFromDesignHtml,
  parseTapuxDsl,
  readTapuxFromExcalidraw,
  recommendHeroScreens,
  renderScreenToSvg,
  resolveTapuxGraph,
  serializeScreenDsl,
  serializeToExcalidraw,
  summarizeRule,
  type PatchImpact,
  type TapuxDocument,
  type TapuxPatch,
  type UserContext,
} from "../../core/src/index.ts";
import {
  notifyAppFileUpdated,
  queryLiveContext,
  requestLiveScreenshot,
} from "./bridge.ts";

export const TAPUX_GUIDE_TEXT = `# TapUX DSL & MCP Guide

File format: \`design/<name>.tapux\` (single-file Excalidraw-compatible JSON with \`customData.tapux\`).

## 1. DSL Syntax (compact, copy-paste ready, no inline \`#\` comments)
\`\`\`text
flow "订阅升级" preset:mobile

@shared header_bar
  badge "安全提示"

# upgrade (entry) "升级套餐"
use header_bar
heading "选择订阅方案"
select#plan "套餐" [月付, 年付] default:月付
button#open "升级" primary -> drawer right confirm

# confirm (drawer right) "确认订阅"
back -> close
text "确认升级当前所选套餐"
button#pay "确认支付" primary -> state pending

# confirm:pending (variantOf: confirm)
disable pay
text "正在处理支付..." tone:muted
result failure -> state error keep upgrade.plan
result success -> close + navigate success

# confirm:error (variantOf: confirm)
text "支付失败" tone:error
button#pay "重试" primary -> state pending

# success "升级成功"
heading "升级成功"
back -> upgrade
\`\`\`
Notes:
- \`preset\`: \`mobile\` or \`desktop\`. Whole-line comments use \`//\`; do not place \`#\` comments inside DSL lines.
- Screen header: \`# <id> (entry | modal | drawer right|left|bottom | overlay | variantOf: <base> | playback) "Title"\`.
- Inside \`variantOf\`: \`disable <submitId>\` disables the submitting control during waiting states; reusing \`#id\` overrides the inherited control.

## 2. Controls & Layout Containers
- Layout containers (indent children; \`section\` can wrap \`bar\`/\`row\`/\`grid\`):
  - \`section ["title"] [muted|dashed]\` (bordered card), \`bar\` (left-flex + right-compact), \`row\` (equal horizontal), \`grid cols:2|3|4\`, \`split\` (\`left\`/\`right\` panes), \`footer\` (sticky bottom action bar on page/drawer)
  - \`@shared nav (bottom)\` pins bottom tabbar; \`@shared topbar (top)\` pins desktop header bar
- Display: \`heading [sm]\`, \`text [tone:muted|error|success|warning]\`, \`badge\`, \`divider\`, \`breadcrumb [a, b, c]\`, \`avatar#id "name" "sub" [badge:"Pro"] [-> action]\`, \`progress "label" 68% [tone:...]\`, \`chart "title" [line|bar|pie] [h:136]\`, \`bubble user|ai "msg"\`, \`image "alt" [h:120]\`, \`card#id "title" "sub" [-> action]\`, \`tile#id "main" "sub" [badge:"多"] [tone:success|muted] [-> action]\`, \`stat "label" "val" [tone:...]\`, \`stepper [s1, s2, s3] default:s1\`, \`empty "title" "sub"\`, \`list#id "label" [a, b]\`, \`note "remark"\`
- Interactive: \`button#id "label" [primary|secondary|danger|ghost|link] [sm] [disabled] [enabledWhen:...] -> <action>\`, \`item#id "title" ["sub"] [badge:"val"] -> <action>\`, \`chips#id ["label"] [a, b, c] [default:a] [multi] [-> action]\`, \`searchbar#id "placeholder" -> <action>\`, \`upload#id "title" ["hint"] [-> action]\`, \`table#id "title" [col1, col2] rows:["a | b", ...] -> <action>\`, \`input#id "label" [placeholder:"..."] [required]\`, \`textarea#id "label" [required]\`, \`select#id "label" [a, b] [default:a]\`, \`radio#id "label" [a, b]\`, \`switch#id "label" [on|off] [-> action]\`, \`checkbox#id "label" [checked|unchecked] [required] [-> action]\`, \`tabs#id "label" [a, b] [default:a]\`
- Conditional visibility, conditional enable & anchors:
  - \`visibleWhen:field="val"\` (supports \`=\`, \`!=\`, \`~\`, single combinator \`&&\` or \`||\`; do not mix \`&&\` and \`||\` in one expression)
  - \`enabledWhen:name="tapux-demo" && ack=on\` (gates button click/submit until satisfied; \`required\` fields also block form submissions when empty)
  - \`after:#ctrlId\` / \`before:#ctrlId\` inside \`variantOf\`

## 3. Rules, Actions & Data Params
- Triggers: inline \`control -> <action>\`, \`back -> <action>\`, \`close -> <action>\`, \`result success|failure -> <action>\`, \`on click#id when "cond" -> <action>\`
- Actions (chain with \`+\`): \`navigate <screen> [with k="v", ...]\`, \`modal|drawer [right|left|bottom]|overlay <screen> [with k="v", ...]\`, \`close [all]\`, \`state <stateName|default>\`, \`back\`, \`toast "提示文案"\`
- Selected-item params & interpolation:
  - Explicit params: \`tile#shuang "霜" -> navigate detail with char="霜", pinyin="shuāng"\`
  - Table rows auto-bind clicked row cells by column header name (and \`col1\`..\`colN\`), e.g. \`{{订单号 | #1042}}\`, \`{{团队 | 星火工坊}}\`
  - Use \`{{key}}\` or \`{{key | fallback}}\` in target screen titles, labels, subtitles, badges, breadcrumbs, and toasts.
- Modifiers: \`keep <screen.field, ...>\`, \`reset <field, ...>\`, \`branch "condA": <act> | "condB": <act>\` (works on both controls and \`result\` rules)
- Inheritance directives inside \`variantOf\`: \`disable id1, id2\`, \`enable id\`, \`hide id\`; add \`playback\` modifier on header for non-submitting media playback states.

## 4. Workflow Tips
- Call \`tapux_read(mode="context")\` when user says "这里" to locate active screen/overlay/state/control (or \`mode="look"\` when viewing visual sheet).
- Use \`tapux_write(mode="patch", patch={ updateScreens:[...] | dsl:"..." })\` for local edits — untouched screens stay intact.
- Always pass explicit \`file\` when creating or replacing a whole flow with \`mode="dsl"\`.
- Call \`tapux_read(mode="checks")\` before coding to get the auto-generated Acceptance Checklist.

## 5. Look · Single-Page Visual Design Sheet (\`design/<name>.design.html\`)
- After UX flow works, lock high-fi visual direction before coding via \`tapux_write(mode="look", html="...")\` (or direct file edit on \`<name>.design.html\`; TapUX \`Look\` tab hot-reloads in place).
- 1-Page Structure: (1) Upper stage: 1:1 high-fidelity Hero Screens for 1–2 core screens (add \`data-tapux-screen="<screenId>"\`; do NOT duplicate all flow branches); (2) Lower strip: \`:root\` CSS variables (palette, typography, radius) + key component states (\`pending\` disabled & \`error\` retry).
- Coding handoff: combine \`tapux_read(mode="checks")\` (every interaction rule) + \`<name>.design.html\` (confirmed \`:root\` tokens & DOM styles).
`;

export interface TapuxMcpOptions {
  cwd?: string;
}

function safeRealpath(p: string): string {
  const abs = resolve(p);
  if (existsSync(abs)) {
    try {
      return realpathSync(abs);
    } catch {
      return abs;
    }
  }
  const parent = dirname(abs);
  if (parent !== abs && existsSync(parent)) {
    try {
      return join(realpathSync(parent), basename(abs));
    } catch {
      return abs;
    }
  }
  return abs;
}

function isPathWithinDir(targetPath: string, rootDir: string): boolean {
  const normRoot = safeRealpath(rootDir);
  const normTarget = safeRealpath(targetPath);
  const rel = relative(normRoot, normTarget);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function listWorkspaceDesignFiles(cwd: string): string[] {
  const designDir = resolve(cwd, "design");
  if (!existsSync(designDir)) return [];
  try {
    return readdirSync(designDir)
      .filter((f) => f.endsWith(".tapux"))
      .sort()
      .map((f) => join(designDir, f));
  } catch {
    return [];
  }
}

function resolveReadFilePath(
  fileArg: string | undefined,
  cwd: string,
  ctx?: UserContext | null,
): string | null {
  if (fileArg && fileArg.trim()) {
    const normalized = getTapuxPathFromDesignHtml(fileArg.trim());
    return isAbsolute(normalized) ? resolve(normalized) : resolve(cwd, normalized);
  }
  const workspaceFiles = listWorkspaceDesignFiles(cwd);
  // Prefer live connected app file when it belongs to current workspace
  if (ctx?.connected && ctx.file && existsSync(ctx.file) && isPathWithinDir(ctx.file, cwd)) {
    return ctx.file;
  }
  // Auto-discover single .tapux in current project's ./design
  if (workspaceFiles.length === 1) {
    return workspaceFiles[0];
  }
  // Live connected app file outside cwd is still readable when workspace has no design files
  if (ctx?.connected && ctx.file && existsSync(ctx.file) && workspaceFiles.length === 0) {
    return ctx.file;
  }
  // Disconnected fallback cache is ONLY used if it belongs to current workspace
  if (ctx?.file && existsSync(ctx.file) && isPathWithinDir(ctx.file, cwd)) {
    return ctx.file;
  }
  return null;
}

function resolveWriteTarget(
  fileArg: string | undefined,
  effectiveMode: "dsl" | "patch",
  cwd: string,
  ctx: UserContext | null,
): { ok: true; targetPath: string } | { ok: false; error: string } {
  if (fileArg && fileArg.trim()) {
    const normalized = getTapuxPathFromDesignHtml(fileArg.trim());
    const abs = isAbsolute(normalized) ? resolve(normalized) : resolve(cwd, normalized);
    return { ok: true, targetPath: abs };
  }

  const workspaceFiles = listWorkspaceDesignFiles(cwd);

  // Live connected desktop session
  if (ctx?.connected && ctx.file) {
    if (!isPathWithinDir(ctx.file, cwd)) {
      return {
        ok: false,
        error: `拒绝跨目录写入：当前应用打开的文件 (${ctx.file}) 不在当前工作目录 (${cwd}) 内。请显式传入 file 参数。`,
      };
    }
    if (effectiveMode === "dsl" && existsSync(ctx.file)) {
      return {
        ok: false,
        error: `全量写入（mode="dsl"）覆盖已有文件时必须显式传入 file 参数（当前文件：${ctx.file}）；若只需局部修改请使用 mode="patch"。`,
      };
    }
    return { ok: true, targetPath: ctx.file };
  }

  // Disconnected state: cached context is location-only and NEVER targets another project
  const crossWorkspaceNote =
    ctx?.file && !isPathWithinDir(ctx.file, cwd)
      ? `（已忽略跨项目断线缓存：${ctx.file}）`
      : "";

  if (effectiveMode === "dsl") {
    if (workspaceFiles.length > 0) {
      return {
        ok: false,
        error: `省略 file 时拒绝全量覆盖：当前项目 design/ 已有 ${workspaceFiles.length} 个 .tapux 文件，请显式传入 file 参数。${crossWorkspaceNote}`,
      };
    }
    const defaultNew = resolve(cwd, "design/flow.tapux");
    if (existsSync(defaultNew)) {
      return {
        ok: false,
        error: `目标文件 ${defaultNew} 已存在，全量替换请显式传入 file 参数。${crossWorkspaceNote}`,
      };
    }
    return { ok: true, targetPath: defaultNew };
  }

  // effectiveMode === "patch" when disconnected
  if (workspaceFiles.length === 1) {
    if (
      ctx?.file &&
      isPathWithinDir(ctx.file, cwd) &&
      existsSync(ctx.file) &&
      safeRealpath(ctx.file) !== safeRealpath(workspaceFiles[0])
    ) {
      return {
        ok: false,
        error: `未连接实时应用且本地存在多个候选文件，请显式传入 file 参数。`,
      };
    }
    return { ok: true, targetPath: workspaceFiles[0] };
  }

  return {
    ok: false,
    error: `未连接实时应用且无法在当前工作目录唯一确定 patch 目标（design/ 中有 ${workspaceFiles.length} 个 .tapux 文件），请显式传入 file 参数。${crossWorkspaceNote}`,
  };
}

function loadDocumentFromFile(filePath: string) {
  const raw = readFileSync(filePath, "utf8");
  return readTapuxFromExcalidraw(raw);
}

function writeFileAtomic(filePath: string, content: string): void {
  const dir = dirname(filePath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, content, "utf8");
  renameSync(tmp, filePath);
}

function rasterizeSvgToPng(svg: string, maxDim = 2200): Buffer | null {
  const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const tmpSvg = join(tmpdir(), `tapux-shot-${stamp}.svg`);
  const tmpOutDir = join(tmpdir(), `tapux-shot-out-${stamp}`);
  try {
    mkdirSync(tmpOutDir, { recursive: true });
    writeFileSync(tmpSvg, svg, "utf8");
    // Cap huge overview renders cleanly so multi-screen PNGs stay crisp & lightweight for agent vision
    const wm = svg.match(/width="(\d+)"/);
    const hm = svg.match(/height="(\d+)"/);
    const rawW = wm ? Number(wm[1]) : 0;
    const rawH = hm ? Number(hm[1]) : 0;
    const rsvgArgs = ["-f", "png"];
    if (rawW > maxDim || rawH > maxDim) {
      const scale = Math.min(maxDim / Math.max(1, rawW), maxDim / Math.max(1, rawH));
      rsvgArgs.push("-z", scale.toFixed(3));
    }
    rsvgArgs.push(tmpSvg);

    try {
      const pngBuf = execFileSync("rsvg-convert", rsvgArgs, {
        maxBuffer: 16 * 1024 * 1024,
        timeout: 4000,
      });
      if (pngBuf && pngBuf.length > 0) return Buffer.from(pngBuf);
    } catch {}

    execFileSync("qlmanage", ["-t", "-s", "1000", "-o", tmpOutDir, tmpSvg], {
      stdio: "ignore",
      timeout: 5000,
    });
    const pngPath = join(tmpOutDir, `tapux-shot-${stamp}.svg.png`);
    if (existsSync(pngPath)) {
      const buf = readFileSync(pngPath);
      try {
        unlinkSync(pngPath);
      } catch {}
      return buf;
    }
    return null;
  } catch {
    return null;
  } finally {
    try {
      unlinkSync(tmpSvg);
    } catch {}
    try {
      rmSync(tmpOutDir, { recursive: true, force: true });
    } catch {}
  }
}

function escapeXmlText(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderLookSummarySvg(flowTitle: string, designPath: string, html: string): {
  svg: string;
  width: number;
  height: number;
} {
  const width = 960;
  const height = 520;
  const refs = extractDesignScreenRefs(html);
  const tokenMatches = Array.from(
    html.matchAll(/(--[a-zA-Z0-9_-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\b/g),
  ).slice(0, 6);
  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  const sheetTitle = (titleMatch?.[1] ?? `${flowTitle} · Look Visual Sheet`).trim();

  const swatchesSvg = tokenMatches
    .map((m, idx) => {
      const x = 40 + idx * 146;
      const name = escapeXmlText(m[1]);
      const hex = escapeXmlText(m[2]);
      return `<g transform="translate(${x}, 368)">
        <rect width="134" height="84" rx="10" fill="#f8fafc" stroke="#e2e8f0" />
        <rect x="12" y="12" width="32" height="32" rx="7" fill="${hex}" stroke="#cbd5e1" />
        <text x="12" y="60" font-family="ui-monospace, monospace" font-size="11" fill="#0f172a">${name}</text>
        <text x="12" y="75" font-family="ui-monospace, monospace" font-size="10.5" fill="#64748b">${hex}</text>
      </g>`;
    })
    .join("\n");

  const screensSvg = (refs.length > 0 ? refs : ["entry"]).slice(0, 3).map((sid, idx) => {
    const x = 40 + idx * 296;
    return `<g transform="translate(${x}, 126)">
      <rect width="276" height="196" rx="14" fill="#ffffff" stroke="#cbd5e1" />
      <rect x="16" y="16" width="88" height="22" rx="11" fill="#eff6ff" />
      <text x="26" y="31" font-family="ui-monospace, monospace" font-size="11" fill="#2563eb">#${escapeXmlText(sid)}</text>
      <rect x="16" y="52" width="180" height="16" rx="4" fill="#0f172a" opacity="0.85" />
      <rect x="16" y="78" width="244" height="54" rx="8" fill="#f1f5f9" />
      <rect x="16" y="146" width="244" height="34" rx="8" fill="#1b4332" />
    </g>`;
  }).join("\n");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="${width}" height="${height}" fill="#f5f3ee" />
    <text x="40" y="52" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-size="12" font-weight="700" fill="#1b4332">TAPUX LOOK · HIGH-FI VISUAL SHEET</text>
    <text x="40" y="82" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-size="22" font-weight="700" fill="#0f172a">${escapeXmlText(sheetTitle)}</text>
    <text x="40" y="104" font-family="ui-monospace, monospace" font-size="12" fill="#64748b">${escapeXmlText(basename(designPath))} · hero screens: ${escapeXmlText(refs.join(", ") || "custom")}</text>
    ${screensSvg}
    <text x="40" y="352" font-family="-apple-system, BlinkMacSystemFont, sans-serif" font-size="13" font-weight="700" fill="#0f172a">:root Design Tokens (${tokenMatches.length} colors detected)</text>
    ${swatchesSvg}
  </svg>`;
  return { svg, width, height };
}

function rasterizeHtmlToPng(htmlPath: string): Buffer | null {
  const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const tmpOutDir = join(tmpdir(), `tapux-look-out-${stamp}`);
  try {
    mkdirSync(tmpOutDir, { recursive: true });
    execFileSync("qlmanage", ["-t", "-s", "1280", "-o", tmpOutDir, htmlPath], {
      stdio: "ignore",
      timeout: 5000,
    });
    const pngPath = join(tmpOutDir, `${basename(htmlPath)}.png`);
    if (existsSync(pngPath)) {
      return readFileSync(pngPath);
    }
    return null;
  } catch {
    return null;
  } finally {
    try {
      rmSync(tmpOutDir, { recursive: true, force: true });
    } catch {}
  }
}

export interface TapuxToolHandlers {
  guide: () => Promise<{ text: string }>;
  read: (args: {
    mode: "overview" | "screens" | "context" | "checks" | "look";
    file?: string;
    screens?: string[];
  }) => Promise<{ text: string; data?: unknown }>;
  write: (args: {
    file?: string;
    mode?: "dsl" | "patch" | "look";
    dsl?: string;
    patch?: TapuxPatch;
    html?: string;
    openInApp?: boolean;
  }) => Promise<{ text: string; data?: unknown }>;
  shot: (args: {
    file?: string;
    screen?: string;
    state?: string;
    view?: "play" | "flow" | "look";
    format?: "png" | "svg";
  }) => Promise<{
    text: string;
    imageBase64?: string;
    mimeType?: string;
    width?: number;
    height?: number;
  }>;
}

/**
 * Pure callable tool handlers (used directly by McpServer AND by automated E2E/benchmark tests!).
 */
export function createTapuxHandlers(options: TapuxMcpOptions = {}): TapuxToolHandlers {
  const cwd = options.cwd ?? process.cwd();

  return {
    async guide() {
      return { text: TAPUX_GUIDE_TEXT };
    },

    async read(args) {
      if (args.mode === "context") {
        const ctx = await queryLiveContext();
        const filePath = resolveReadFilePath(args.file, cwd, ctx);
        const contextFileInWorkspace = ctx.file ? isPathWithinDir(ctx.file, cwd) : null;
        const isStaleForeign = !ctx.connected && contextFileInWorkspace === false;
        const effectiveFile = isStaleForeign ? (filePath ?? null) : (ctx.file ?? filePath ?? null);
        let availableScreens: string[] = [];
        if (effectiveFile && existsSync(effectiveFile)) {
          try {
            const loaded = loadDocumentFromFile(effectiveFile);
            availableScreens = loaded.document.screens.map((s) => s.id);
          } catch {}
        }
        const effectiveDesignFile = effectiveFile
          ? getCompanionDesignHtmlPath(effectiveFile)
          : null;
        const hasDesignHtml = effectiveDesignFile ? existsSync(effectiveDesignFile) : false;
        const effectiveMode = isStaleForeign ? "flow" : ctx.mode;
        const payload = {
          connected: ctx.connected,
          file: effectiveFile,
          designFile: effectiveDesignFile,
          hasDesignHtml,
          fileInWorkspace: effectiveFile ? isPathWithinDir(effectiveFile, cwd) : null,
          ...(isStaleForeign && ctx.file
            ? { staleForeignContext: { file: ctx.file, path: ctx.path } }
            : {}),
          workspaceFiles: listWorkspaceDesignFiles(cwd),
          mode: effectiveMode,
          ...(effectiveMode === "look"
            ? { lookViewport: ctx.lookViewport ?? "responsive" }
            : {}),
          path: isStaleForeign ? "" : ctx.path,
          currentScreen: isStaleForeign ? null : (ctx.currentScreen ?? null),
          activeOverlay: isStaleForeign ? null : (ctx.activeOverlay ?? null),
          activeOverlayKind: isStaleForeign ? null : (ctx.activeOverlayKind ?? null),
          activeState: isStaleForeign ? null : (ctx.activeState ?? null),
          activeSurfaceId: isStaleForeign ? null : (ctx.activeSurfaceId ?? null),
          selectedScreen: isStaleForeign ? null : (ctx.selectedScreen ?? null),
          selectedControl: isStaleForeign ? null : (ctx.selectedControl ?? null),
          availableScreens,
        };
        return {
          text: JSON.stringify(payload, null, 2),
          data: payload,
        };
      }

      const ctx = args.file ? null : await queryLiveContext();
      const filePath = resolveReadFilePath(args.file, cwd, ctx);
      if (!filePath || !existsSync(filePath)) {
        const msg = filePath
          ? `未找到文件：${filePath}`
          : `未指定文件且当前 design/ 目录下无法唯一确定 .tapux 文件，请传入 file 参数。`;
        return { text: JSON.stringify({ ok: false, error: msg }) };
      }

      let loaded: ReturnType<typeof loadDocumentFromFile>;
      try {
        loaded = loadDocumentFromFile(filePath);
      } catch (err: any) {
        return {
          text: JSON.stringify({
            ok: false,
            error: `读取失败，文件不是有效的 JSON/TapUX 格式：${String(err?.message ?? err)}`,
            file: filePath,
          }),
        };
      }
      if (!loaded.isTapuxFile) {
        return {
          text: JSON.stringify({
            ok: false,
            error: `目标文件不包含有效的 TapUX 页面数据：${filePath}`,
            file: filePath,
          }),
        };
      }
      const graph = resolveTapuxGraph(loaded.document);
      const companionDesignPath = getCompanionDesignHtmlPath(filePath);
      const hasCompanionDesign = existsSync(companionDesignPath);

      if (args.mode === "look") {
        if (!hasCompanionDesign) {
          const recommendedScreens = recommendHeroScreens(graph).map((s) => s.id);
          const missingPayload = {
            ok: true,
            exists: false,
            file: filePath,
            designFile: companionDesignPath,
            recommendedScreens,
            promptHint: buildLookPromptTemplate(filePath, graph),
          };
          return {
            text: JSON.stringify(missingPayload, null, 2),
            data: missingPayload,
          };
        }
        const html = readFileSync(companionDesignPath, "utf8");
        const referencedScreens = extractDesignScreenRefs(html);
        const lookData = {
          ok: true,
          exists: true,
          file: filePath,
          designFile: companionDesignPath,
          referencedScreens,
          bytes: Buffer.byteLength(html, "utf8"),
        };
        return {
          text: html,
          data: lookData,
        };
      }

      if (args.mode === "overview") {
        const lines: string[] = [
          `# Flow: ${loaded.document.title} (${loaded.document.preset})`,
          `file: ${filePath}`,
          `look: ${companionDesignPath} (${hasCompanionDesign ? "ready" : "not created"})`,
          `entry: ${graph.entryScreenId ?? "(missing)"}`,
          `screens: ${graph.screenOrder.length} (${graph.baseScreens.length} base, ${graph.screenOrder.length - graph.baseScreens.length} variants)`,
        ];
        if (loaded.document.shared.length > 0) {
          lines.push(`shared: ${loaded.document.shared.map((s) => s.id).join(", ")}`);
        }
        lines.push("", "## Structure");
        for (const baseId of graph.baseScreens) {
          const base = graph.screens.get(baseId)!;
          const kindTag = base.kind === "drawer" ? `drawer ${base.placement ?? "right"}` : base.kind;
          const entryTag = base.isEntry ? " [entry]" : "";
          const ctrls = base.controls
            .map((c) => `${c.type}#${c.id}("${c.label}")`)
            .join(", ");
          const edges = graph.edges
            .filter((e) => e.fromScreenId === base.id)
            .map((e) => `${e.label} => ${e.toScreenId}`)
            .join("; ");
          lines.push(`- ${base.id} (${kindTag})${entryTag} "${base.title}"`);
          if (ctrls) lines.push(`  controls: ${ctrls}`);
          if (edges) lines.push(`  transitions: ${edges}`);
          if (base.backRule && !edges.includes("返回")) {
            lines.push(`  rule: ${summarizeRule(base.backRule)}`);
          }

          for (const vId of graph.variantsByBase.get(baseId) ?? []) {
            const v = graph.screens.get(vId)!;
            const vEdges = graph.edges
              .filter((e) => e.fromScreenId === v.id)
              .map((e) => `${e.label} => ${e.toScreenId}`)
              .join("; ");
            const dis = v.disabledControlIds.length > 0 ? ` disable:[${v.disabledControlIds.join(",")}]` : "";
            lines.push(`  └─ ${v.id} (state:${v.stateName}${dis})`);
            if (vEdges) lines.push(`     transitions: ${vEdges}`);
          }
        }

        if (graph.diagnostics.length > 0) {
          lines.push("", "## Diagnostics");
          for (const d of graph.diagnostics) {
            lines.push(`- [${d.severity}:${d.code}] ${d.message}`);
          }
        }

        return { text: lines.join("\n"), data: { file: filePath, screens: graph.screenOrder, diagnostics: graph.diagnostics } };
      }

      if (args.mode === "screens") {
        const wanted =
          args.screens && args.screens.length > 0
            ? args.screens
            : graph.document.screens.map((s) => s.id);
        const rawById = new Map(graph.document.screens.map((s) => [s.id, s]));
        const chunks: string[] = [];
        const missing: string[] = [];

        for (const id of wanted) {
          const raw = rawById.get(id);
          if (!raw) {
            missing.push(id);
            continue;
          }
          chunks.push(serializeScreenDsl(raw));
        }

        if (missing.length > 0) {
          chunks.push(`// Not found: ${missing.join(", ")}`);
        }
        return { text: chunks.join("\n\n"), data: { screens: wanted, missing } };
      }

      // mode === "checks"
      const checklist = generateAcceptanceChecklist(graph);
      return {
        text: checklist.markdown,
        data: checklist,
      };
    },

    async write(args) {
      const effectiveMode: "dsl" | "patch" | "look" =
        args.mode ?? (args.html ? "look" : args.patch ? "patch" : "dsl");
      const ctx = args.file ? null : await queryLiveContext();

      if (effectiveMode === "look") {
        const resolvedLookTarget = resolveWriteTarget(args.file, "patch", cwd, ctx);
        if (!resolvedLookTarget.ok) {
          const errPayload = { ok: false, error: resolvedLookTarget.error, mode: "look" as const };
          return { text: JSON.stringify(errPayload, null, 2), data: errPayload };
        }
        const tapuxPath = resolvedLookTarget.targetPath;
        if (!/\.tapux$/i.test(tapuxPath)) {
          const errPayload = {
            ok: false,
            file: tapuxPath,
            mode: "look" as const,
            error: `关联流程文件必须为 .tapux 文件：${tapuxPath}`,
          };
          return { text: JSON.stringify(errPayload, null, 2), data: errPayload };
        }
        const designPath = getCompanionDesignHtmlPath(tapuxPath);
        const existingDesign = existsSync(designPath);
        try {
          if (lstatSync(designPath).isSymbolicLink()) {
            const errPayload = {
              ok: false,
              file: tapuxPath,
              designFile: designPath,
              mode: "look" as const,
              preservedOriginal: true,
              error: `拒绝写入符号链接目标：${designPath}`,
            };
            return { text: JSON.stringify(errPayload, null, 2), data: errPayload };
          }
        } catch {}

        if (!existsSync(tapuxPath)) {
          const errPayload = {
            ok: false,
            file: tapuxPath,
            designFile: designPath,
            mode: "look" as const,
            preservedOriginal: existingDesign,
            error: `未找到关联的交互流程文件 ${tapuxPath}。请先通过 mode="dsl" 创建 .tapux 流程，再生成伴生 Look 视觉定调单页。`,
          };
          return { text: JSON.stringify(errPayload, null, 2), data: errPayload };
        }

        const rawHtml = args.html ?? "";
        if (!rawHtml.trim() || !/<[a-zA-Z!]/.test(rawHtml)) {
          const errPayload = {
            ok: false,
            file: tapuxPath,
            designFile: designPath,
            mode: "look" as const,
            preservedOriginal: existingDesign,
            error: `mode="look" 需要提供非空的单页 HTML 内容（html 参数）。已中止写入并保留原文件。`,
          };
          return { text: JSON.stringify(errPayload, null, 2), data: errPayload };
        }

        let loadedFlow: ReturnType<typeof loadDocumentFromFile>;
        try {
          loadedFlow = loadDocumentFromFile(tapuxPath);
        } catch (err: any) {
          const errPayload = {
            ok: false,
            file: tapuxPath,
            designFile: designPath,
            mode: "look" as const,
            preservedOriginal: existingDesign,
            error: `关联的 .tapux 文件不是有效格式：${String(err?.message ?? err)}`,
          };
          return { text: JSON.stringify(errPayload, null, 2), data: errPayload };
        }
        if (!loadedFlow.isTapuxFile) {
          const errPayload = {
            ok: false,
            file: tapuxPath,
            designFile: designPath,
            mode: "look" as const,
            preservedOriginal: existingDesign,
            error: `关联文件不是有效的 TapUX 文档：${tapuxPath}`,
          };
          return { text: JSON.stringify(errPayload, null, 2), data: errPayload };
        }

        const flowGraph = resolveTapuxGraph(loadedFlow.document);
        const referencedScreens = extractDesignScreenRefs(rawHtml);
        const unknownScreenRefs = referencedScreens.filter(
          (sid) => !flowGraph.screens.has(sid) && !flowGraph.baseScreens.includes(sid),
        );

        writeFileAtomic(designPath, rawHtml);

        const lookImpact: PatchImpact = {
          changed: ["look"],
          impacted: referencedScreens.filter((sid) => !unknownScreenRefs.includes(sid)),
          removed: [],
          untouched: flowGraph.screenOrder,
        };

        let appNotified = false;
        if (args.openInApp !== false) {
          appNotified = await notifyAppFileUpdated({
            file: tapuxPath,
            impact: lookImpact,
            openInApp: true,
          });
        }

        const lookReceipt = {
          ok: true,
          file: tapuxPath,
          designFile: designPath,
          mode: "look" as const,
          appNotified,
          referencedScreens,
          ...(unknownScreenRefs.length > 0 ? { unknownScreenRefs } : {}),
          bytes: Buffer.byteLength(rawHtml, "utf8"),
        };
        return {
          text: JSON.stringify(lookReceipt, null, 2),
          data: lookReceipt,
        };
      }

      const resolvedTarget = resolveWriteTarget(args.file, effectiveMode, cwd, ctx);
      if (!resolvedTarget.ok) {
        const errPayload = { ok: false, error: resolvedTarget.error, mode: effectiveMode };
        return { text: JSON.stringify(errPayload, null, 2), data: errPayload };
      }

      const targetPath = resolvedTarget.targetPath;
      const fileExists = existsSync(targetPath);

      let existingLoaded: ReturnType<typeof loadDocumentFromFile> | null = null;
      if (fileExists) {
        try {
          existingLoaded = loadDocumentFromFile(targetPath);
        } catch (err: any) {
          const errPayload = {
            ok: false,
            file: targetPath,
            mode: effectiveMode,
            preservedOriginal: true,
            error: `目标文件不是有效的 TapUX JSON 格式，已拒绝覆盖并保留原文件：${String(err?.message ?? err)}`,
          };
          return { text: JSON.stringify(errPayload, null, 2), data: errPayload };
        }
        if (!existingLoaded.isTapuxFile) {
          const errPayload = {
            ok: false,
            file: targetPath,
            mode: effectiveMode,
            preservedOriginal: true,
            error: `目标文件不是有效的 TapUX 文档（缺少 customData.tapux 页面结构），已拒绝覆盖并保留原文件。`,
          };
          return { text: JSON.stringify(errPayload, null, 2), data: errPayload };
        }
      }

      let nextDoc: TapuxDocument;
      let impact: PatchImpact;
      let previousPositions: Map<string, { x: number; y: number }> | undefined;
      let preservedExtraElements: Record<string, any>[] | undefined;
      const parseErrors: string[] = [];

      if (effectiveMode === "patch") {
        if (!fileExists || !existingLoaded) {
          const errPayload = {
            ok: false,
            file: targetPath,
            mode: effectiveMode,
            error: `Patch 目标文件不存在：${targetPath}。首次创建请使用 mode="dsl"。`,
          };
          return { text: JSON.stringify(errPayload, null, 2), data: errPayload };
        }
        previousPositions = existingLoaded.previousPositions;
        preservedExtraElements = existingLoaded.extraElements;

        const patchObj: TapuxPatch = {
          ...(args.patch ?? {}),
          ...(args.dsl && !args.patch?.dsl ? { dsl: args.dsl } : {}),
        };
        const applied = applyTapuxPatch(existingLoaded.document, patchObj);
        nextDoc = applied.document;
        impact = applied.impact;
        parseErrors.push(...applied.parseErrors);
      } else {
        if (!args.dsl || !args.dsl.trim()) {
          const errPayload = {
            ok: false,
            file: targetPath,
            mode: effectiveMode,
            preservedOriginal: fileExists,
            error: `mode="dsl" 需要提供非空的 dsl 内容。`,
          };
          return { text: JSON.stringify(errPayload, null, 2), data: errPayload };
        }
        if (existingLoaded) {
          preservedExtraElements = existingLoaded.extraElements;
        }
        const parsed = parseTapuxDsl(args.dsl);
        nextDoc = parsed.document;
        parseErrors.push(...parsed.errors.map((e) => e.message));
        impact = {
          changed: nextDoc.screens.map((s) => s.id),
          impacted: [],
          removed: [],
          untouched: [],
        };
      }

      const graph = resolveTapuxGraph(nextDoc);
      const blockingDiagnostics = graph.diagnostics.filter((d) => d.severity === "error");

      // Non-destructive validation gate: never overwrite an existing file with broken DSL, empty screens, or blocking errors
      if (parseErrors.length > 0 || nextDoc.screens.length === 0 || blockingDiagnostics.length > 0) {
        const reasons: string[] = [];
        if (parseErrors.length > 0) reasons.push(`DSL 解析失败（${parseErrors.length} 处）`);
        if (nextDoc.screens.length === 0) reasons.push("未定义任何页面（请以 `# <screenId> (entry) \"标题\"` 声明页面）");
        if (blockingDiagnostics.length > 0) {
          reasons.push(
            `存在 ${blockingDiagnostics.length} 处阻断错误（${blockingDiagnostics.map((d) => d.code).join(", ")}）`,
          );
        }
        const errPayload = {
          ok: false,
          file: targetPath,
          mode: effectiveMode,
          preservedOriginal: fileExists,
          error: `写入已中止并保留原文件：${reasons.join("；")}`,
          ...(parseErrors.length > 0 ? { parseErrors } : {}),
          diagnostics: graph.diagnostics.map((d) => ({
            severity: d.severity,
            code: d.code,
            message: d.message,
            ...(d.screenId ? { screenId: d.screenId } : {}),
          })),
        };
        return { text: JSON.stringify(errPayload, null, 2), data: errPayload };
      }

      const { file: excalidrawFile, layout } = serializeToExcalidraw(graph, {
        previousPositions,
        preservedExtraElements,
      });
      const layoutAudit = auditLayout(layout);
      const checklist = generateAcceptanceChecklist(graph);

      writeFileAtomic(targetPath, JSON.stringify(excalidrawFile, null, 2));

      let appNotified = false;
      if (args.openInApp !== false) {
        appNotified = await notifyAppFileUpdated({
          file: targetPath,
          impact,
          openInApp: true,
        });
      }

      const receipt = {
        ok: true,
        file: targetPath,
        mode: effectiveMode,
        appNotified,
        changed: impact.changed,
        impacted: impact.impacted,
        removed: impact.removed,
        untouched: impact.untouched,
        layoutOk: layoutAudit.ok,
        ...(!layoutAudit.ok ? { layoutIssues: layoutAudit } : {}),
        diagnostics: graph.diagnostics.map((d) => ({
          severity: d.severity,
          code: d.code,
          message: d.message,
          ...(d.screenId ? { screenId: d.screenId } : {}),
        })),
        checksCount: checklist.items.length,
        checksWarnings: checklist.warnings.map((w) => w.message),
      };

      return {
        text: JSON.stringify(receipt, null, 2),
        data: receipt,
      };
    },

    async shot(args) {
      const ctx = args.file ? null : await queryLiveContext();
      const filePath = resolveReadFilePath(args.file, cwd, ctx);
      if (!filePath || !existsSync(filePath)) {
        return {
          text: JSON.stringify({ ok: false, error: `未找到文件：${filePath ?? "(未指定)"}` }),
        };
      }

      let loaded: ReturnType<typeof loadDocumentFromFile>;
      try {
        loaded = loadDocumentFromFile(filePath);
      } catch (err: any) {
        return {
          text: JSON.stringify({
            ok: false,
            error: `读取失败，文件不是有效的 JSON/TapUX 格式：${String(err?.message ?? err)}`,
            file: filePath,
          }),
        };
      }
      if (!loaded.isTapuxFile) {
        return {
          text: JSON.stringify({ ok: false, error: `目标文件不是有效的 TapUX 文档：${filePath}` }),
        };
      }
      const graph = resolveTapuxGraph(loaded.document);

      if (args.view === "look") {
        const designPath = getCompanionDesignHtmlPath(filePath);
        if (!existsSync(designPath)) {
          return {
            text: JSON.stringify({
              ok: false,
              error: `尚未生成高保真视觉定调单页：${designPath}`,
              file: filePath,
              designFile: designPath,
            }),
          };
        }
        const designHtml = readFileSync(designPath, "utf8");

        if ((args.format ?? "png") === "png") {
          const liveLook = await requestLiveScreenshot({
            file: filePath,
            view: "look",
          });
          if (liveLook && liveLook.pngBase64) {
            return {
              text: `Rendered Look visual sheet PNG (${basename(designPath)}, ${liveLook.width}x${liveLook.height})`,
              imageBase64: liveLook.pngBase64,
              mimeType: "image/png",
              width: liveLook.width,
              height: liveLook.height,
            };
          }

          const nativeHtmlPng = rasterizeHtmlToPng(designPath);
          if (nativeHtmlPng) {
            return {
              text: `Rendered Look visual sheet PNG (${basename(designPath)})`,
              imageBase64: nativeHtmlPng.toString("base64"),
              mimeType: "image/png",
              width: 1280,
              height: 960,
            };
          }
        }

        const summarySvg = renderLookSummarySvg(loaded.document.title, designPath, designHtml);
        if (args.format === "svg") {
          return {
            text: `Rendered Look visual sheet summary SVG (${basename(designPath)}, ${summarySvg.width}x${summarySvg.height})`,
            imageBase64: Buffer.from(summarySvg.svg, "utf8").toString("base64"),
            mimeType: "image/svg+xml",
            width: summarySvg.width,
            height: summarySvg.height,
          };
        }

        const summaryPng = rasterizeSvgToPng(summarySvg.svg);
        if (summaryPng) {
          return {
            text: `Rendered Look visual sheet summary PNG (${basename(designPath)}, ${summarySvg.width}x${summarySvg.height})`,
            imageBase64: summaryPng.toString("base64"),
            mimeType: "image/png",
            width: summarySvg.width,
            height: summarySvg.height,
          };
        }

        return {
          text: `Rendered Look visual sheet summary SVG fallback (${basename(designPath)}, ${summarySvg.width}x${summarySvg.height})`,
          imageBase64: Buffer.from(summarySvg.svg, "utf8").toString("base64"),
          mimeType: "image/svg+xml",
          width: summarySvg.width,
          height: summarySvg.height,
        };
      }

      const sameLiveFile = Boolean(
        ctx?.connected && ctx.file && safeRealpath(ctx.file) === safeRealpath(filePath),
      );
      let targetScreenId: string | undefined;
      if (args.screen) {
        if (args.state && args.state !== "default") {
          targetScreenId = `${args.screen}:${args.state}`;
        } else {
          targetScreenId = args.screen;
        }
      } else if (args.view === "play" && sameLiveFile && ctx?.activeSurfaceId && graph.screens.has(ctx.activeSurfaceId)) {
        targetScreenId = ctx.activeSurfaceId;
      }

      // 1. Try desktop WebView rasterizer ONLY when targeting the exact file open in desktop
      if ((args.format ?? "png") === "png") {
        const liveShot = await requestLiveScreenshot({
          file: filePath,
          screenId: targetScreenId,
          view: args.view ?? "play",
        });
        if (liveShot && liveShot.pngBase64) {
          return {
            text: `Rendered design PNG for ${targetScreenId ?? "overview"} (${basename(filePath)}, ${liveShot.width}x${liveShot.height}) [design render, not live Play state]`,
            imageBase64: liveShot.pngBase64,
            mimeType: "image/png",
            width: liveShot.width,
            height: liveShot.height,
          };
        }
      }

      // 2. Crisp deterministic SVG renderer (+ native macOS PNG rasterization if png requested)
      const rendered = renderScreenToSvg(graph, targetScreenId);
      if (args.format === "svg") {
        return {
          text: `Rendered design SVG for ${targetScreenId ?? "overview"} (${basename(filePath)}, ${rendered.width}x${rendered.height})`,
          imageBase64: Buffer.from(rendered.svg, "utf8").toString("base64"),
          mimeType: "image/svg+xml",
          width: rendered.width,
          height: rendered.height,
        };
      }

      const pngBuf = rasterizeSvgToPng(rendered.svg);
      if (pngBuf) {
        return {
          text: `Rendered design PNG for ${targetScreenId ?? "overview"} (${basename(filePath)}, ${rendered.width}x${rendered.height}) [design render, not live Play state]`,
          imageBase64: pngBuf.toString("base64"),
          mimeType: "image/png",
          width: rendered.width,
          height: rendered.height,
        };
      }

      return {
        text: `Rendered design SVG fallback for ${targetScreenId ?? "overview"} (${basename(filePath)}, ${rendered.width}x${rendered.height})`,
        imageBase64: Buffer.from(rendered.svg, "utf8").toString("base64"),
        mimeType: "image/svg+xml",
        width: rendered.width,
        height: rendered.height,
      };
    },
  };
}

export function createTapuxMcpServer(options: TapuxMcpOptions = {}): McpServer {
  const handlers = createTapuxHandlers(options);
  const server = new McpServer({
    name: "tapux",
    version: "0.1.0",
  });

  server.registerTool(
    "tapux_guide",
    {
      description:
        "Returns TapUX compact DSL syntax, available controls, surface kinds (page/modal/drawer/overlay), interaction rules, and patch usage examples.",
      inputSchema: {},
    },
    async () => {
      const res = await handlers.guide();
      return { content: [{ type: "text", text: res.text }] };
    },
  );

  server.registerTool(
    "tapux_read",
    {
      description:
        "Read TapUX flow semantics without raw Excalidraw geometry. Modes: 'overview' (full flow summary + Look status), 'screens' (selected screens DSL), 'context' (user's live Flow/Play/Look position for '这里', location-only without user inputs), 'checks' (auto-generated Acceptance Checklist Markdown & warnings), 'look' (companion <name>.design.html visual design sheet).",
      inputSchema: {
        mode: z.enum(["overview", "screens", "context", "checks", "look"]),
        file: z.string().optional().describe("Path to .tapux file (optional if app is open or single file exists in design/)"),
        screens: z.array(z.string()).optional().describe("Screen/variant IDs to inspect when mode='screens'"),
      },
    },
    async (args) => {
      const res = await handlers.read(args);
      return { content: [{ type: "text", text: res.text }] };
    },
  );

  server.registerTool(
    "tapux_write",
    {
      description:
        "Create (mode='dsl'), locally patch (mode='patch') a .tapux file, or write the companion single-page high-fi visual design sheet <name>.design.html (mode='look'). Notifies the live TapUX app to hot-reload in place.",
      inputSchema: {
        file: z.string().optional().describe("Target .tapux path (defaults to active file or design/flow.tapux)"),
        mode: z.enum(["dsl", "patch", "look"]).optional().describe("'dsl' for full flow; 'patch' for local flow edits; 'look' for companion <name>.design.html visual sheet"),
        dsl: z.string().optional().describe("Full TapUX DSL (mode='dsl') or mini-DSL snippet of screens/shared blocks to add/update (mode='patch')"),
        patch: z
          .object({
            title: z.string().optional(),
            preset: z.enum(["mobile", "desktop"]).optional(),
            dsl: z.string().optional(),
            updateScreens: z.array(z.any()).optional(),
            removeScreens: z.array(z.string()).optional(),
            removeShared: z.array(z.string()).optional(),
          })
          .optional()
          .describe("Structured partial patch for mode='patch' (supports updateScreens, dsl snippet, removeScreens, removeShared)"),
        html: z.string().optional().describe("Self-contained single-page HTML+CSS visual design sheet when mode='look'"),
        openInApp: z.boolean().optional().describe("Notify running TapUX app to reload/focus (default true)"),
      },
    },
    async (args) => {
      const res = await handlers.write(args as any);
      return { content: [{ type: "text", text: res.text }] };
    },
  );

  server.registerTool(
    "tapux_shot",
    {
      description:
        "Capture a visual screenshot of a specific screen/state, full overview, or companion Look visual sheet (view='look') on demand to check layout and legibility.",
      inputSchema: {
        file: z.string().optional().describe("Target .tapux file"),
        screen: z.string().optional().describe("Screen or variant ID, e.g. 'confirm' or 'confirm:error'"),
        state: z.string().optional().describe("Optional state name when screen is base ID, e.g. 'error'"),
        view: z.enum(["play", "flow", "look"]).optional().describe("Preferred view style ('play', 'flow', or 'look')"),
        format: z.enum(["png", "svg"]).optional().describe("Image format (default 'png')"),
      },
    },
    async (args) => {
      const res = await handlers.shot(args);
      const content: Array<any> = [{ type: "text", text: res.text }];
      if (res.imageBase64 && res.mimeType) {
        content.push({
          type: "image",
          data: res.imageBase64,
          mimeType: res.mimeType,
        });
      }
      return { content };
    },
  );

  return server;
}

export async function startTapuxMcpStdio(options: TapuxMcpOptions = {}): Promise<void> {
  const server = createTapuxMcpServer(options);
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
