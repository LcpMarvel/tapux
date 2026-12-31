import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  getCompanionDesignHtmlPath,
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
  onCaptureScreenshot?: (req: { requestId: string; file?: string; screenId?: string; view?: "play" | "flow" | "look" }) => void;
}

export interface TapuxHostOptions {
  /** Optional static dist/web directory (for standalone browser preview only) */
  staticWebDir?: string;
  /** Enable local browser preview `/ui/*` endpoints (MUST stay false in native Electrobun desktop app) */
  enableUiRoutes?: boolean;
  /** Writable directory where built-in sample .tapux files are materialized */
  sampleDir?: string;
  /** Directories allowed for `/ui/open-file` in browser preview mode */
  allowedFileRoots?: string[];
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

function isPathWithinRoot(targetPath: string, rootDir: string): boolean {
  const normRoot = safeRealpath(rootDir);
  const normTarget = safeRealpath(targetPath);
  const rel = relative(normRoot, normTarget);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export class TapuxDesktopHost {
  private server: ReturnType<typeof Bun.serve> | null = null;
  private token: string = randomBytes(16).toString("hex");
  private uiToken: string = randomBytes(16).toString("hex");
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
  private readonly staticWebDir?: string;
  private readonly enableUiRoutes: boolean;
  private readonly sampleDir: string;
  private readonly allowedFileRoots: string[];

  private context: UserContext = {
    connected: true,
    mode: "flow",
    path: "",
    updatedAt: Date.now(),
  };

  constructor(
    private readonly repoRoot: string,
    private readonly callbacks: BridgeCallbacks,
    optionsOrStaticDir?: string | TapuxHostOptions,
  ) {
    const opts: TapuxHostOptions =
      typeof optionsOrStaticDir === "string"
        ? { staticWebDir: optionsOrStaticDir, enableUiRoutes: true }
        : (optionsOrStaticDir ?? {});
    this.staticWebDir = opts.staticWebDir;
    this.enableUiRoutes = Boolean(opts.enableUiRoutes);
    this.sampleDir = opts.sampleDir ? resolve(opts.sampleDir) : resolve(repoRoot, "design");
    this.allowedFileRoots =
      opts.allowedFileRoots && opts.allowedFileRoots.length > 0
        ? opts.allowedFileRoots.map((r) => resolve(r))
        : Array.from(new Set([resolve(repoRoot, "design"), this.sampleDir]));
  }

  getPort(): number {
    return this.port;
  }

  getUiToken(): string {
    return this.uiToken;
  }

  isUiFilePathAllowed(filePath: string): boolean {
    if (!filePath || !filePath.trim().toLowerCase().endsWith(".tapux")) return false;
    const abs = resolve(filePath);
    return this.allowedFileRoots.some((root) => isPathWithinRoot(abs, root));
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
    const seen = new Set<string>();
    const dirs = Array.from(new Set([resolve(this.repoRoot, "design"), this.sampleDir]));
    for (const designDir of dirs) {
      if (!existsSync(designDir)) continue;
      for (const name of readdirSync(designDir)) {
        if (name.endsWith(".tapux")) {
          const full = join(designDir, name);
          const norm = safeRealpath(full);
          if (seen.has(norm)) continue;
          seen.add(norm);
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
    const activeFilePath = ctx.file || this.activeFile || undefined;
    const designFilePath = activeFilePath
      ? getCompanionDesignHtmlPath(activeFilePath)
      : ctx.designFile;
    const validViewport =
      ctx.lookViewport === "responsive" || ctx.lookViewport === "desktop" || ctx.lookViewport === "mobile"
        ? ctx.lookViewport
        : undefined;
    const safeMode = ctx.mode === "play" || ctx.mode === "look" ? ctx.mode : "flow";
    this.context = {
      connected: true,
      ...(activeFilePath ? { file: activeFilePath } : {}),
      ...(designFilePath ? { designFile: designFilePath } : {}),
      ...(designFilePath ? { hasDesignHtml: existsSync(designFilePath) } : {}),
      mode: safeMode,
      ...(validViewport ? { lookViewport: validViewport } : {}),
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

  private readCompanionDesign(tapuxAbsPath: string): {
    designHtmlPath: string;
    designHtml?: string;
    designUpdatedAt?: number;
  } {
    const designHtmlPath = getCompanionDesignHtmlPath(tapuxAbsPath);
    if (!existsSync(designHtmlPath)) {
      return { designHtmlPath };
    }
    try {
      const st = statSync(designHtmlPath);
      if (!st.isFile() || st.size > 5 * 1024 * 1024) {
        return { designHtmlPath };
      }
      const designHtml = readFileSync(designHtmlPath, "utf8");
      return {
        designHtmlPath,
        designHtml,
        designUpdatedAt: st.mtimeMs,
      };
    } catch {
      return { designHtmlPath };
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
    let fileMtime = Date.now();
    try {
      fileMtime = statSync(absPath).mtimeMs;
    } catch {}
    const companion = this.readCompanionDesign(absPath);

    const payload: LoadedFlowPayload = {
      filePath: absPath,
      fileName: basename(absPath),
      designHtmlPath: companion.designHtmlPath,
      ...(companion.designHtml !== undefined ? { designHtml: companion.designHtml } : {}),
      ...(companion.designUpdatedAt !== undefined ? { designUpdatedAt: companion.designUpdatedAt } : {}),
      isTapuxFile: loaded.isTapuxFile,
      document: loaded.document,
      excalidraw: loaded.rawFile,
      updatedAt: fileMtime,
      ...(lastImpact ? { lastImpact } : {}),
      source,
    };

    const switchedFile = this.activeFile !== absPath;
    this.activeFile = absPath;
    this.activeFlow = payload;
    this.context = {
      ...this.context,
      file: absPath,
      designFile: companion.designHtmlPath,
      hasDesignHtml: companion.designHtml !== undefined,
      updatedAt: Date.now(),
    };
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
    const designDir = this.sampleDir;
    if (!existsSync(designDir)) mkdirSync(designDir, { recursive: true });

    const filePath = join(
      designDir,
      slug === "01-subscription-upgrade"
        ? "subscription-upgrade.tapux"
        : `${slug}.tapux`,
    );

    if (!existsSync(filePath)) {
      const parsed = parseTapuxDsl(dsl);
      const graph = resolveTapuxGraph(parsed.document);
      const { file } = serializeToExcalidraw(graph);
      writeFileSync(filePath, JSON.stringify(file, null, 2), "utf8");
    }

    const companionPath = getCompanionDesignHtmlPath(filePath);
    if (sample?.designHtml && !existsSync(companionPath)) {
      writeFileSync(companionPath, sample.designHtml, "utf8");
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
    const designTargetName = basename(getCompanionDesignHtmlPath(absPath));
    if (!existsSync(dir)) return;

    try {
      this.watcher = watch(dir, (_eventType, filename) => {
        const changedName = filename ? filename.toString() : "";
        if (
          changedName &&
          changedName !== targetName &&
          changedName !== designTargetName &&
          !changedName.startsWith(`${targetName}.`) &&
          !changedName.startsWith(`${designTargetName}.`)
        ) {
          return;
        }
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
        const origin = req.headers.get("origin");
        const fetchSite = req.headers.get("sec-fetch-site");
        const allowedOrigins = new Set([
          `http://127.0.0.1:${host.port}`,
          `http://localhost:${host.port}`,
        ]);
        const isSameOriginRequest =
          (!origin || allowedOrigins.has(origin)) &&
          (!fetchSite || fetchSite === "same-origin" || fetchSite === "none");

        // Never grant wildcard CORS to cross-origin pages
        if (req.method === "OPTIONS") {
          return new Response(null, { status: 403 });
        }

        // Local UI endpoints (ONLY enabled in standalone browser preview, strictly same-origin + session token)
        if (url.pathname.startsWith("/ui/")) {
          if (!host.enableUiRoutes) {
            return Response.json({ ok: false, error: "not_found" }, { status: 404 });
          }
          if (!isSameOriginRequest) {
            return Response.json({ ok: false, error: "forbidden_origin" }, { status: 403 });
          }

          const suppliedUiToken =
            req.headers.get("x-tapux-ui-token") ??
            (url.pathname === "/ui/events" ? url.searchParams.get("token") : null);
          if (suppliedUiToken !== host.uiToken) {
            return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
          }

          if (url.pathname === "/ui/bootstrap" && req.method === "GET") {
            return Response.json(host.getBootstrap());
          }

          if (url.pathname === "/ui/open-file" && req.method === "POST") {
            let body: { filePath?: string };
            try {
              body = (await req.json()) as { filePath?: string };
            } catch {
              return Response.json({ ok: false, error: "invalid json" }, { status: 400 });
            }
            if (!body?.filePath || !host.isUiFilePathAllowed(body.filePath)) {
              return Response.json(
                { ok: false, error: "仅允许打开当前工作区 design 目录下的 .tapux 文件" },
                { status: 403 },
              );
            }
            try {
              const flow = host.loadFile(body.filePath, "open");
              return Response.json({ ok: true, flow });
            } catch (err: any) {
              return Response.json({ ok: false, error: String(err?.message ?? err) }, { status: 400 });
            }
          }

          if (url.pathname === "/ui/load-sample" && req.method === "POST") {
            const body = (await req.json().catch(() => ({}))) as { sampleId?: string };
            try {
              const flow = host.loadSample(body.sampleId);
              return Response.json({ ok: true, flow });
            } catch (err: any) {
              return Response.json({ ok: false, error: String(err?.message ?? err) }, { status: 400 });
            }
          }

          if (url.pathname === "/ui/context" && req.method === "POST") {
            let ctx: UserContext;
            try {
              ctx = (await req.json()) as UserContext;
            } catch {
              return Response.json({ ok: false, error: "invalid json" }, { status: 400 });
            }
            host.updateContext(ctx);
            return Response.json({ ok: true });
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
                "content-type": "text/event-stream",
                "cache-control": "no-cache",
                connection: "keep-alive",
              },
            });
          }

          return Response.json({ ok: false, error: "not_found" }, { status: 404 });
        }

        // Authenticated MCP bridge endpoints (strictly token-gated, reject browser cross-origin requests)
        if (url.pathname.startsWith("/api/")) {
          if (origin && !allowedOrigins.has(origin)) {
            return Response.json({ ok: false, error: "forbidden_origin" }, { status: 403 });
          }
          const supplied = req.headers.get("x-tapux-token");
          if (supplied !== host.token) {
            return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
          }

          if (url.pathname === "/api/health" && req.method === "GET") {
            return Response.json({
              ok: true,
              pid: process.pid,
              activeFile: host.activeFile,
              connected: true,
            });
          }

          if (url.pathname === "/api/context" && req.method === "GET") {
            host.mcpLastEventAt = Date.now();
            const evt = { kind: "read" as const, timestamp: host.mcpLastEventAt, detail: "读取当前定位 context" };
            host.callbacks.onMcpActivity(evt);
            host.broadcastSse("mcpActivity", evt);
            return Response.json(host.context);
          }

          if (url.pathname === "/api/notify-write" && req.method === "POST") {
            let body: { file: string; impact?: PatchImpact; openInApp?: boolean };
            try {
              body = (await req.json()) as { file: string; impact?: PatchImpact; openInApp?: boolean };
            } catch {
              return Response.json({ ok: false, error: "invalid json" }, { status: 400 });
            }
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
            return Response.json({ ok: true });
          }

          if (url.pathname === "/api/screenshot" && req.method === "POST") {
            let body: { file?: string; screenId?: string; view?: "play" | "flow" | "look" };
            try {
              body = (await req.json()) as { file?: string; screenId?: string; view?: "play" | "flow" | "look" };
            } catch {
              return Response.json({ ok: false, error: "invalid json" }, { status: 400 });
            }
            host.mcpLastEventAt = Date.now();
            const shotLabel = body.view === "look" ? "Look 视觉定调页" : (body.screenId ?? "overview");
            const evt = { kind: "shot" as const, timestamp: host.mcpLastEventAt, detail: `截取 ${shotLabel}` };
            host.callbacks.onMcpActivity(evt);
            host.broadcastSse("mcpActivity", evt);

            if (!host.callbacks.onCaptureScreenshot) {
              return Response.json({ ok: false }, { status: 404 });
            }

            // Only capture via desktop WebView when target file matches the currently loaded file!
            if (body.file && (!host.activeFile || safeRealpath(body.file) !== safeRealpath(host.activeFile))) {
              return Response.json({ ok: false, error: "file_mismatch" }, { status: 409 });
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
                  file: body.file,
                  screenId: body.screenId,
                  view: body.view,
                });
              },
            );

            if (result?.pngBase64) {
              return Response.json(result);
            }
            return Response.json({ ok: false }, { status: 504 });
          }
        }

        // Optional static web UI serving (for browser QA / standalone web preview mode)
        if (host.enableUiRoutes && host.staticWebDir && existsSync(host.staticWebDir)) {
          const cleanPath = url.pathname === "/" ? "/index.html" : url.pathname;
          const filePath = resolve(host.staticWebDir, cleanPath.replace(/^\/+/, ""));
          if (isPathWithinRoot(filePath, host.staticWebDir) && existsSync(filePath) && statSync(filePath).isFile()) {
            if (cleanPath === "/index.html") {
              const html = readFileSync(filePath, "utf8");
              const tokenScript = `<script>window.__TAPUX_UI_TOKEN__=${JSON.stringify(host.uiToken)};</script>`;
              const injected = html.includes("</head>")
                ? html.replace("</head>", `${tokenScript}</head>`)
                : `${tokenScript}${html}`;
              return new Response(injected, {
                headers: {
                  "content-type": "text/html; charset=utf-8",
                  "cache-control": "no-store",
                  "x-frame-options": "DENY",
                  "content-security-policy": "frame-ancestors 'none'",
                },
              });
            }
            return new Response(Bun.file(filePath));
          }
        }

        return new Response("Not Found", { status: 404 });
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
