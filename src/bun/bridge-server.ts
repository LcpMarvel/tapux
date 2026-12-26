import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  M2_BENCHMARK_FLOWS,
  parseTapuxDsl,
  readTapuxFromExcalidraw,
  resolveTapuxGraph,
  serializeToExcalidraw,
  SUBSCRIPTION_UPGRADE_DSL,
  type PatchImpact,
  type UserContext,
} from "../../packages/core/src/index.ts";
import {
  getSessionFilePath,
  saveFallbackContext,
  writeJsonAtomic,
} from "../../packages/mcp/src/bridge.ts";
import {
  getAgentSetupSnippets,
  installAgentMcpConfig,
  type AgentClient,
  type AgentInstallResult,
  type ClientSetupSnippet,
} from "../../packages/mcp/src/setup.ts";
import type { AppBootstrapState, LoadedFlowPayload, RecentFileItem } from "../shared/rpc.ts";

export interface BridgeCallbacks {
  onFlowUpdated: (payload: LoadedFlowPayload) => void;
  onMcpActivity: (evt: { kind: "read" | "write" | "shot" | "connected"; timestamp: number; detail?: string }) => void;
  onCaptureScreenshot?: (req: { requestId: string; screenId?: string; view?: "play" | "flow" }) => void;
}

export class TapuxDesktopHost {
  private server: ReturnType<typeof Bun.serve> | null = null;
  private token: string = randomBytes(16).toString("hex");
  private port = 0;
  private activeFile: string | null = null;
  private activeFlow: LoadedFlowPayload | null = null;
  private recentFiles: RecentFileItem[] = [];
  private watcher: FSWatcher | null = null;
  private watchDebounce: ReturnType<typeof setTimeout> | null = null;
  private mcpLastEventAt: number | null = null;
  private sseClients = new Set<ReadableStreamDefaultController<Uint8Array>>();
  private pendingShots = new Map<
    string,
    (res: { pngBase64?: string; width?: number; height?: number } | null) => void
  >();

  private context: UserContext = {
    connected: true,
    mode: "flow",
    path: "",
    updatedAt: Date.now(),
  };

  constructor(
    private readonly repoRoot: string,
    private readonly callbacks: BridgeCallbacks,
    private readonly staticWebDir?: string,
  ) {}

  getPort(): number {
    return this.port;
  }

  getBootstrap(): AppBootstrapState {
    return {
      activeFlow: this.activeFlow,
      recentFiles: this.recentFiles,
      workspaceFiles: this.scanWorkspaceFiles(),
      bridgePort: this.port,
      mcpSnippets: getAgentSetupSnippets(this.repoRoot),
      mcpLastEventAt: this.mcpLastEventAt,
    };
  }

  installAgentMcp(client: AgentClient): { result: AgentInstallResult; snippets: ClientSetupSnippet[] } {
    const result = installAgentMcpConfig(client, this.repoRoot);
    return {
      result,
      snippets: getAgentSetupSnippets(this.repoRoot),
    };
  }

  scanWorkspaceFiles(): RecentFileItem[] {
    const out: RecentFileItem[] = [];
    const designDir = join(this.repoRoot, "design");
    if (existsSync(designDir)) {
      for (const name of readdirSync(designDir)) {
        if (name.endsWith(".tapux.excalidraw") || name.endsWith(".excalidraw")) {
          const full = join(designDir, name);
          try {
            const st = statSync(full);
            out.push({ path: full, name, updatedAt: st.mtimeMs });
          } catch {}
        }
      }
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  updateContext(ctx: UserContext): void {
    // Strictly preserve location-only fields
    this.context = {
      connected: true,
      ...(ctx.file || this.activeFile ? { file: ctx.file || this.activeFile || undefined } : {}),
      mode: ctx.mode,
      path: ctx.path,
      ...(ctx.currentScreen ? { currentScreen: ctx.currentScreen } : {}),
      ...(ctx.activeOverlay ? { activeOverlay: ctx.activeOverlay } : {}),
      ...(ctx.activeOverlayKind ? { activeOverlayKind: ctx.activeOverlayKind } : {}),
      ...(ctx.activeState ? { activeState: ctx.activeState } : {}),
      ...(ctx.activeSurfaceId ? { activeSurfaceId: ctx.activeSurfaceId } : {}),
      ...(ctx.selectedScreen ? { selectedScreen: ctx.selectedScreen } : {}),
      ...(ctx.selectedControl ? { selectedControl: ctx.selectedControl } : {}),
      updatedAt: Date.now(),
    };
    saveFallbackContext(this.context);
  }

  resolveScreenshot(requestId: string, result: { pngBase64?: string; width?: number; height?: number } | null): void {
    const fn = this.pendingShots.get(requestId);
    if (fn) {
      this.pendingShots.delete(requestId);
      fn(result);
    }
  }

  loadFile(
    filePath: string,
    source: LoadedFlowPayload["source"] = "open",
    lastImpact?: PatchImpact,
  ): LoadedFlowPayload {
    const absPath = resolve(filePath);
    const rawText = readFileSync(absPath, "utf8");
    const loaded = readTapuxFromExcalidraw(rawText);

    const payload: LoadedFlowPayload = {
      filePath: absPath,
      fileName: basename(absPath),
      isTapuxFile: loaded.isTapuxFile,
      document: loaded.document,
      excalidraw: loaded.rawFile,
      updatedAt: Date.now(),
      ...(lastImpact ? { lastImpact } : {}),
      source,
    };

    const switchedFile = this.activeFile !== absPath;
    this.activeFile = absPath;
    this.activeFlow = payload;
    this.context = { ...this.context, file: absPath, updatedAt: Date.now() };
    saveFallbackContext(this.context);
    this.writeSessionFile();

    this.recordRecent(absPath);
    if (switchedFile || !this.watcher) {
      this.watchFile(absPath);
    }

    this.callbacks.onFlowUpdated(payload);
    this.broadcastSse("flowUpdated", payload);
    return payload;
  }

  loadSample(sampleId?: string): LoadedFlowPayload {
    const sample =
      M2_BENCHMARK_FLOWS.find((s) => s.id === sampleId) ??
      M2_BENCHMARK_FLOWS[0];
    const dsl = sample?.dsl ?? SUBSCRIPTION_UPGRADE_DSL;
    const slug = sample?.id ?? "subscription-upgrade";
    const designDir = join(this.repoRoot, "design");
    if (!existsSync(designDir)) mkdirSync(designDir, { recursive: true });

    const filePath = join(
      designDir,
      slug === "01-subscription-upgrade"
        ? "subscription-upgrade.tapux.excalidraw"
        : `${slug}.tapux.excalidraw`,
    );

    if (!existsSync(filePath)) {
      const parsed = parseTapuxDsl(dsl);
      const graph = resolveTapuxGraph(parsed.document);
      const { file } = serializeToExcalidraw(graph);
      writeFileSync(filePath, JSON.stringify(file, null, 2), "utf8");
    }

    return this.loadFile(filePath, "sample");
  }

  private recordRecent(absPath: string): void {
    const entry: RecentFileItem = {
      path: absPath,
      name: basename(absPath),
      updatedAt: Date.now(),
    };
    this.recentFiles = [entry, ...this.recentFiles.filter((r) => r.path !== absPath)].slice(0, 12);
  }

  private watchFile(absPath: string): void {
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {}
      this.watcher = null;
    }

    const dir = dirname(absPath);
    const targetName = basename(absPath);
    if (!existsSync(dir)) return;

    try {
      this.watcher = watch(dir, (_eventType, filename) => {
        if (filename && filename.toString() !== targetName) return;
        if (this.watchDebounce) clearTimeout(this.watchDebounce);
        this.watchDebounce = setTimeout(() => {
          if (this.activeFile === absPath && existsSync(absPath)) {
            try {
              this.loadFile(absPath, "watch");
            } catch {}
          }
        }, 90);
      });
    } catch {}
  }

  private broadcastSse(event: string, data: unknown): void {
    const chunk = new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    for (const ctrl of this.sseClients) {
      try {
        ctrl.enqueue(chunk);
      } catch {
        this.sseClients.delete(ctrl);
      }
    }
  }

  private writeSessionFile(): void {
    writeJsonAtomic(getSessionFilePath(), {
      pid: process.pid,
      port: this.port,
      token: this.token,
      startedAt: Date.now(),
      ...(this.activeFile ? { activeFile: this.activeFile } : {}),
    });
  }

  start(preferredPort = 0): number {
    if (this.server) return this.port;

    const host = this;
    this.server = Bun.serve({
      hostname: "127.0.0.1",
      port: preferredPort,
      idleTimeout: 255,
      async fetch(req) {
        const url = new URL(req.url);
        const corsHeaders: Record<string, string> = {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "content-type, x-tapux-token",
          "access-control-allow-methods": "GET, POST, OPTIONS",
        };

        if (req.method === "OPTIONS") {
          return new Response(null, { status: 204, headers: corsHeaders });
        }

        // Local UI endpoints (used when running WebView in Vite/browser fallback mode)
        if (url.pathname === "/ui/bootstrap" && req.method === "GET") {
          return Response.json(host.getBootstrap(), { headers: corsHeaders });
        }

        if (url.pathname === "/ui/open-file" && req.method === "POST") {
          const body = (await req.json()) as { filePath: string };
          try {
            const flow = host.loadFile(body.filePath, "open");
            return Response.json({ ok: true, flow }, { headers: corsHeaders });
          } catch (err: any) {
            return Response.json({ ok: false, error: String(err?.message ?? err) }, { status: 400, headers: corsHeaders });
          }
        }

        if (url.pathname === "/ui/load-sample" && req.method === "POST") {
          const body = (await req.json().catch(() => ({}))) as { sampleId?: string };
          try {
            const flow = host.loadSample(body.sampleId);
            return Response.json({ ok: true, flow }, { headers: corsHeaders });
          } catch (err: any) {
            return Response.json({ ok: false, error: String(err?.message ?? err) }, { status: 400, headers: corsHeaders });
          }
        }

        if (url.pathname === "/ui/context" && req.method === "POST") {
          const ctx = (await req.json()) as UserContext;
          host.updateContext(ctx);
          return Response.json({ ok: true }, { headers: corsHeaders });
        }

        if (url.pathname === "/ui/install-mcp" && req.method === "POST") {
          const body = (await req.json()) as { client?: AgentClient };
          const valid: AgentClient[] = ["claude", "codex", "cursor", "antigravity"];
          if (!body.client || !valid.includes(body.client)) {
            return Response.json(
              { ok: false, error: "invalid client" },
              { status: 400, headers: corsHeaders },
            );
          }
          const out = host.installAgentMcp(body.client);
          return Response.json(out, { headers: corsHeaders });
        }

        if (url.pathname === "/ui/events" && req.method === "GET") {
          let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;
          let heartbeat: ReturnType<typeof setInterval> | null = null;
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controllerRef = controller;
              host.sseClients.add(controller);
              controller.enqueue(new TextEncoder().encode(`event: connected\ndata: {"ok":true}\n\n`));
              heartbeat = setInterval(() => {
                try {
                  controller.enqueue(new TextEncoder().encode(`: keepalive\n\n`));
                } catch {
                  if (heartbeat) clearInterval(heartbeat);
                  host.sseClients.delete(controller);
                }
              }, 20000);
            },
            cancel() {
              if (heartbeat) clearInterval(heartbeat);
              if (controllerRef) host.sseClients.delete(controllerRef);
            },
          });
          return new Response(stream, {
            headers: {
              ...corsHeaders,
              "content-type": "text/event-stream",
              "cache-control": "no-cache",
              connection: "keep-alive",
            },
          });
        }

        // Authenticated MCP bridge endpoints
        if (url.pathname.startsWith("/api/")) {
          const supplied = req.headers.get("x-tapux-token");
          if (supplied !== host.token) {
            return Response.json({ ok: false, error: "unauthorized" }, { status: 401, headers: corsHeaders });
          }

          if (url.pathname === "/api/health" && req.method === "GET") {
            return Response.json(
              { ok: true, pid: process.pid, activeFile: host.activeFile, connected: true },
              { headers: corsHeaders },
            );
          }

          if (url.pathname === "/api/context" && req.method === "GET") {
            host.mcpLastEventAt = Date.now();
            const evt = { kind: "read" as const, timestamp: host.mcpLastEventAt, detail: "读取当前定位 context" };
            host.callbacks.onMcpActivity(evt);
            host.broadcastSse("mcpActivity", evt);
            return Response.json(host.context, { headers: corsHeaders });
          }

          if (url.pathname === "/api/notify-write" && req.method === "POST") {
            const body = (await req.json()) as { file: string; impact?: PatchImpact; openInApp?: boolean };
            host.mcpLastEventAt = Date.now();
            const evt = {
              kind: "write" as const,
              timestamp: host.mcpLastEventAt,
              detail: body.impact?.changed?.length
                ? `Agent 更新了 ${body.impact.changed.join(", ")}`
                : `Agent 更新了 ${basename(body.file)}`,
            };
            host.callbacks.onMcpActivity(evt);
            host.broadcastSse("mcpActivity", evt);
            try {
              if (body.file && existsSync(body.file)) {
                host.loadFile(body.file, "mcp", body.impact);
              }
            } catch {}
            return Response.json({ ok: true }, { headers: corsHeaders });
          }

          if (url.pathname === "/api/screenshot" && req.method === "POST") {
            const body = (await req.json()) as { file: string; screenId?: string; view?: "play" | "flow" };
            host.mcpLastEventAt = Date.now();
            const evt = { kind: "shot" as const, timestamp: host.mcpLastEventAt, detail: `截取 ${body.screenId ?? "overview"}` };
            host.callbacks.onMcpActivity(evt);
            host.broadcastSse("mcpActivity", evt);

            if (!host.callbacks.onCaptureScreenshot) {
              return Response.json({ ok: false }, { status: 404, headers: corsHeaders });
            }

            const requestId = `shot_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
            const result = await new Promise<{ pngBase64?: string; width?: number; height?: number } | null>(
              (resolvePromise) => {
                const timer = setTimeout(() => {
                  host.pendingShots.delete(requestId);
                  resolvePromise(null);
                }, 2000);
                host.pendingShots.set(requestId, (val) => {
                  clearTimeout(timer);
                  resolvePromise(val);
                });
                host.callbacks.onCaptureScreenshot!({
                  requestId,
                  screenId: body.screenId,
                  view: body.view,
                });
              },
            );

            if (result?.pngBase64) {
              return Response.json(result, { headers: corsHeaders });
            }
            return Response.json({ ok: false }, { status: 504, headers: corsHeaders });
          }
        }

        // Optional static web UI serving (for browser QA / standalone web mode)
        if (host.staticWebDir && existsSync(host.staticWebDir)) {
          const cleanPath = url.pathname === "/" ? "/index.html" : url.pathname;
          const filePath = join(host.staticWebDir, cleanPath.replace(/^\/+/, ""));
          if (existsSync(filePath) && statSync(filePath).isFile()) {
            return new Response(Bun.file(filePath));
          }
        }

        return new Response("Not Found", { status: 404, headers: corsHeaders });
      },
    });

    this.port = this.server.port ?? preferredPort;
    this.writeSessionFile();
    return this.port;
  }

  stop(): void {
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {}
      this.watcher = null;
    }
    if (this.server) {
      this.server.stop(true);
      this.server = null;
    }
  }
}
