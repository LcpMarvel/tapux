import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  applyTapuxPatch,
  auditLayout,
  generateAcceptanceChecklist,
  parseTapuxDsl,
  readTapuxFromExcalidraw,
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
- Call \`tapux_read(mode="context")\` when user says "这里" to locate active screen/overlay/state/control.
- Use \`tapux_write(mode="patch", patch={ updateScreens:[...] | dsl:"..." })\` for local edits — untouched screens stay intact.
- Always pass explicit \`file\` when creating or replacing a whole flow with \`mode="dsl"\`.
- Call \`tapux_read(mode="checks")\` before coding to get the auto-generated Acceptance Checklist.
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
    return isAbsolute(fileArg) ? resolve(fileArg) : resolve(cwd, fileArg);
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
    const abs = isAbsolute(fileArg) ? resolve(fileArg) : resolve(cwd, fileArg);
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
  }
}

export interface TapuxToolHandlers {
  guide: () => Promise<{ text: string }>;
  read: (args: {
    mode: "overview" | "screens" | "context" | "checks";
    file?: string;
    screens?: string[];
  }) => Promise<{ text: string; data?: unknown }>;
  write: (args: {
    file?: string;
    mode?: "dsl" | "patch";
    dsl?: string;
    patch?: TapuxPatch;
    openInApp?: boolean;
  }) => Promise<{ text: string; data?: unknown }>;
  shot: (args: {
    file?: string;
    screen?: string;
    state?: string;
    view?: "play" | "flow";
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
        const payload = {
          connected: ctx.connected,
          file: effectiveFile,
          fileInWorkspace: effectiveFile ? isPathWithinDir(effectiveFile, cwd) : null,
          ...(isStaleForeign && ctx.file
            ? { staleForeignContext: { file: ctx.file, path: ctx.path } }
            : {}),
          workspaceFiles: listWorkspaceDesignFiles(cwd),
          mode: isStaleForeign ? "flow" : ctx.mode,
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

      if (args.mode === "overview") {
        const lines: string[] = [
          `# Flow: ${loaded.document.title} (${loaded.document.preset})`,
          `file: ${filePath}`,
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
      const effectiveMode: "dsl" | "patch" =
        args.mode ?? (args.patch ? "patch" : "dsl");
      const ctx = args.file ? null : await queryLiveContext();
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
        "Read TapUX flow semantics without raw Excalidraw geometry. Modes: 'overview' (full flow summary), 'screens' (selected screens DSL), 'context' (user's live screen/overlay/state/selected control for '这里', location-only without user inputs), 'checks' (auto-generated Acceptance Checklist Markdown & warnings).",
      inputSchema: {
        mode: z.enum(["overview", "screens", "context", "checks"]),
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
        "Create (mode='dsl') or locally patch (mode='patch') a .tapux file. Preserves untouched screens, updates acceptance checklist automatically, notifies the live TapUX desktop app, and returns changed/impacted scope plus static check diagnostics.",
      inputSchema: {
        file: z.string().optional().describe("Target .tapux path (defaults to active file or design/flow.tapux)"),
        mode: z.enum(["dsl", "patch"]).optional().describe("'dsl' for full flow creation/replacement; 'patch' for local edits preserving untouched screens"),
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
        "Capture a visual screenshot of a specific screen/state (or full overview if screen omitted) on demand to check layout and text legibility.",
      inputSchema: {
        file: z.string().optional().describe("Target .tapux file"),
        screen: z.string().optional().describe("Screen or variant ID, e.g. 'confirm' or 'confirm:error'"),
        state: z.string().optional().describe("Optional state name when screen is base ID, e.g. 'error'"),
        view: z.enum(["play", "flow"]).optional().describe("Preferred view style ('play' or 'flow')"),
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
