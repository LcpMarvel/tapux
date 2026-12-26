import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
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
} from "../../core/src/index.ts";
import {
  notifyAppFileUpdated,
  queryLiveContext,
  requestLiveScreenshot,
} from "./bridge.ts";

export const TAPUX_GUIDE_TEXT = `# TapUX DSL & MCP Guide

File format: \`design/<name>.tapux\` (single-file Excalidraw-compatible JSON with \`customData.tapux\`).

## 1. DSL Syntax (compact, declarative)
\`\`\`text
flow "订阅升级" preset:mobile   # preset: mobile | desktop

@shared header_bar              # optional reusable layout block
  badge "安全提示"

# upgrade (entry) "升级套餐"     # entry marks flow entry; kinds: page(default), modal, drawer right|left|bottom, overlay
use header_bar
heading "选择订阅方案"
select#plan "套餐" [月付, 年付] default:月付
button#open "升级" primary -> drawer right confirm

# confirm (drawer right) "确认订阅"
back -> close
text "确认升级当前所选套餐"
button#pay "确认支付" primary -> state pending

# confirm:pending (variantOf: confirm)   # inherits controls, kind, back/close from confirm
disable pay                              # prevents double submit in Play & Checklist
text "正在处理支付..." tone:muted
result failure -> state error keep upgrade.plan
result success -> close + navigate success

# confirm:error (variantOf: confirm)
text "支付失败" tone:error
button#pay "重试" primary -> state pending   # same #id overrides inherited control

# success "升级成功"
heading "升级成功"
back -> upgrade
\`\`\`

## 2. Controls & Layout Containers
- Layout containers (indent children; \`section\` can wrap \`bar\`/\`row\`/\`grid\`):
  - \`section ["title"] [muted|dashed]\` (bordered card), \`bar\` (left-flex + right-compact), \`row\` (equal horizontal), \`grid cols:2|3|4\`, \`split\` (\`left\`/\`right\` panes), \`footer\` (sticky bottom action bar on page/drawer)
  - \`@shared nav (bottom)\` pins bottom tabbar; \`@shared topbar (top)\` pins desktop header bar
- Display: \`heading [sm]\`, \`text [tone:muted|error|success|warning]\`, \`badge\`, \`divider\`, \`breadcrumb [a, b, c]\`, \`avatar#id "name" "sub" [badge:"Pro"] [-> action]\`, \`progress "label" 68% [tone:...]\`, \`chart "title" [line|bar|pie] [h:136]\`, \`bubble user|ai "msg"\`, \`image "alt" [h:120]\`, \`card#id "title" "sub" [-> action]\`, \`tile#id "main" "sub" [badge:"多"] [tone:success|muted] [-> action]\`, \`stat "label" "val" [tone:...]\`, \`stepper [s1, s2, s3] default:s1\`, \`empty "title" "sub"\`, \`list#id "label" [a, b]\`, \`note "remark"\`
- Interactive: \`button#id "label" [primary|secondary|danger|ghost|link] [sm] [disabled] -> <action>\`, \`item#id "title" ["sub"] [badge:"val"] -> <action>\`, \`chips#id ["label"] [a, b, c] [default:a] [multi] [-> action]\`, \`searchbar#id "placeholder" -> <action>\`, \`upload#id "title" ["hint"] [-> action]\`, \`table#id "title" [col1, col2] rows:["a | b", ...] -> <action>\`, \`input#id "label" [placeholder:"..."] [required]\`, \`textarea#id "label"\`, \`select#id "label" [a, b] [default:a]\`, \`radio#id "label" [a, b]\`, \`switch#id "label" [on|off]\`, \`checkbox#id "label" [checked|unchecked]\`, \`tabs#id "label" [a, b] [default:a]\`
- Conditional visibility & inline anchors: \`visibleWhen:field="val"\` (or \`!=\` / \`~\` substring match); \`after:#ctrlId\` / \`before:#ctrlId\` inside \`variantOf\`.

## 3. Rules & Actions
- Triggers: inline \`control -> <action>\`, \`back -> <action>\`, \`close -> <action>\`, \`result success|failure -> <action>\`, \`on click#id when "cond" -> <action>\`
- Actions (chain with \`+\`): \`navigate <screen>\`, \`modal|drawer [right|left|bottom]|overlay <screen>\`, \`close [all]\`, \`state <stateName|default>\`, \`back\`, \`toast "提示文案"\`
- Modifiers: \`keep <screen.field, ...>\`, \`reset <field, ...>\`, \`branch "condA": <act> | "condB": <act>\`
- Inheritance directives inside \`variantOf\`: \`disable id1, id2\`, \`enable id\`, \`hide id\`; add \`playback\` modifier on header for non-submitting media playback states.

## 4. Workflow Tips
- Call \`tapux_read(mode="context")\` when user says "这里" to locate active screen/overlay/state/control.
- Use \`tapux_write(mode="patch", patch={ updateScreens:[...] | dsl:"..." })\` for local edits — untouched screens stay intact.
- Call \`tapux_read(mode="checks")\` before coding to get the auto-generated Acceptance Checklist.
`;

export interface TapuxMcpOptions {
  cwd?: string;
}

function resolveFilePath(
  fileArg: string | undefined,
  cwd: string,
  contextFile?: string,
): string | null {
  if (fileArg && fileArg.trim()) {
    return isAbsolute(fileArg) ? fileArg : resolve(cwd, fileArg);
  }
  if (contextFile && existsSync(contextFile)) {
    return contextFile;
  }
  // Auto-discover single .tapux in ./design
  const designDir = resolve(cwd, "design");
  if (existsSync(designDir)) {
    const candidates = readdirSync(designDir).filter((f) => f.endsWith(".tapux"));
    if (candidates.length === 1) {
      return join(designDir, candidates[0]);
    }
  }
  return null;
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
        let availableScreens: string[] = [];
        const filePath = resolveFilePath(args.file, cwd, ctx.file);
        if (filePath && existsSync(filePath)) {
          try {
            const loaded = loadDocumentFromFile(filePath);
            availableScreens = loaded.document.screens.map((s) => s.id);
          } catch {}
        }
        const payload = {
          connected: ctx.connected,
          file: ctx.file ?? filePath ?? null,
          mode: ctx.mode,
          path: ctx.path,
          currentScreen: ctx.currentScreen ?? null,
          activeOverlay: ctx.activeOverlay ?? null,
          activeOverlayKind: ctx.activeOverlayKind ?? null,
          activeState: ctx.activeState ?? null,
          activeSurfaceId: ctx.activeSurfaceId ?? null,
          selectedScreen: ctx.selectedScreen ?? null,
          selectedControl: ctx.selectedControl ?? null,
          availableScreens,
        };
        return {
          text: JSON.stringify(payload, null, 2),
          data: payload,
        };
      }

      const ctx = args.file ? null : await queryLiveContext();
      const filePath = resolveFilePath(args.file, cwd, ctx?.file);
      if (!filePath || !existsSync(filePath)) {
        const msg = filePath
          ? `未找到文件：${filePath}`
          : `未指定文件且当前 design/ 目录下无法唯一确定 .tapux 文件，请传入 file 参数。`;
        return { text: JSON.stringify({ ok: false, error: msg }) };
      }

      const loaded = loadDocumentFromFile(filePath);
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
      const ctx = args.file ? null : await queryLiveContext();
      const targetPath =
        resolveFilePath(args.file, cwd, ctx?.file) ??
        resolve(cwd, "design/flow.tapux");

      const fileExists = existsSync(targetPath);
      const effectiveMode: "dsl" | "patch" =
        args.mode ?? (args.patch ? "patch" : "dsl");

      let nextDoc: TapuxDocument;
      let impact: PatchImpact;
      let previousPositions: Map<string, { x: number; y: number }> | undefined;
      let preservedExtraElements: Record<string, any>[] | undefined;
      const parseWarnings: string[] = [];

      if (effectiveMode === "patch") {
        if (!fileExists) {
          return {
            text: JSON.stringify({
              ok: false,
              error: `Patch 目标文件不存在：${targetPath}。首次创建请使用 mode="dsl"。`,
            }),
          };
        }
        const loaded = loadDocumentFromFile(targetPath);
        previousPositions = loaded.previousPositions;
        preservedExtraElements = loaded.extraElements;

        const patchObj: TapuxPatch = {
          ...(args.patch ?? {}),
          ...(args.dsl && !args.patch?.dsl ? { dsl: args.dsl } : {}),
        };
        const applied = applyTapuxPatch(loaded.document, patchObj);
        nextDoc = applied.document;
        impact = applied.impact;
        parseWarnings.push(...applied.parseErrors);
      } else {
        if (!args.dsl || !args.dsl.trim()) {
          return {
            text: JSON.stringify({ ok: false, error: `mode="dsl" 需要提供非空的 dsl 内容。` }),
          };
        }
        if (fileExists) {
          try {
            const prev = loadDocumentFromFile(targetPath);
            preservedExtraElements = prev.extraElements;
          } catch {}
        }
        const parsed = parseTapuxDsl(args.dsl);
        nextDoc = parsed.document;
        parseWarnings.push(...parsed.errors.map((e) => e.message));
        impact = {
          changed: nextDoc.screens.map((s) => s.id),
          impacted: [],
          removed: [],
          untouched: [],
        };
      }

      const graph = resolveTapuxGraph(nextDoc);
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
        ...(parseWarnings.length > 0 ? { parseWarnings } : {}),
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
      const filePath = resolveFilePath(args.file, cwd, ctx?.file);
      if (!filePath || !existsSync(filePath)) {
        return {
          text: JSON.stringify({ ok: false, error: `未找到文件：${filePath ?? "(未指定)"}` }),
        };
      }

      const loaded = loadDocumentFromFile(filePath);
      const graph = resolveTapuxGraph(loaded.document);

      let targetScreenId: string | undefined;
      if (args.screen) {
        if (args.state && args.state !== "default") {
          targetScreenId = `${args.screen}:${args.state}`;
        } else {
          targetScreenId = args.screen;
        }
      } else if (args.view === "play" && ctx?.activeSurfaceId && graph.screens.has(ctx.activeSurfaceId)) {
        targetScreenId = ctx.activeSurfaceId;
      }

      // 1. Try live WebView screenshot from running desktop app first (PNG)
      if ((args.format ?? "png") === "png") {
        const liveShot = await requestLiveScreenshot({
          file: filePath,
          screenId: targetScreenId,
          view: args.view ?? "play",
        });
        if (liveShot && liveShot.pngBase64) {
          return {
            text: `Captured live screenshot for ${targetScreenId ?? "overview"} (${liveShot.width}x${liveShot.height})`,
            imageBase64: liveShot.pngBase64,
            mimeType: "image/png",
            width: liveShot.width,
            height: liveShot.height,
          };
        }
      }

      // 2. Fallback: crisp deterministic SVG renderer (+ native macOS PNG rasterization if png requested)
      const rendered = renderScreenToSvg(graph, targetScreenId);
      if (args.format === "svg") {
        return {
          text: `Rendered SVG for ${targetScreenId ?? "overview"} (${rendered.width}x${rendered.height})`,
          imageBase64: Buffer.from(rendered.svg, "utf8").toString("base64"),
          mimeType: "image/svg+xml",
          width: rendered.width,
          height: rendered.height,
        };
      }

      const pngBuf = rasterizeSvgToPng(rendered.svg);
      if (pngBuf) {
        return {
          text: `Captured screenshot for ${targetScreenId ?? "overview"} (${rendered.width}x${rendered.height})`,
          imageBase64: pngBuf.toString("base64"),
          mimeType: "image/png",
          width: rendered.width,
          height: rendered.height,
        };
      }

      return {
        text: `Rendered SVG fallback for ${targetScreenId ?? "overview"} (${rendered.width}x${rendered.height})`,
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
