import { accessSync, constants, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import Electrobun, { BrowserView, BrowserWindow, Utils } from "electrobun/bun";
import { getTapuxStateDir } from "../../packages/mcp/src/bridge.ts";
import type { TapuxRPCSchema } from "../shared/rpc.ts";
import { TapuxDesktopHost } from "./bridge-server.ts";

function isWritableDir(dir: string): boolean {
  try {
    accessSync(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function resolveDesktopWorkspace(): { repoRoot: string; sampleDir: string } {
  const userSamplesDir = join(getTapuxStateDir(), "samples");
  if (process.env.TAPUX_WORKSPACE) {
    const ws = resolve(process.env.TAPUX_WORKSPACE);
    return {
      repoRoot: ws,
      sampleDir: isWritableDir(ws) ? join(ws, "design") : userSamplesDir,
    };
  }
  const cwd = process.cwd();
  const isInsideAppBundle = cwd.includes(".app/Contents");
  const isUsableCwd =
    cwd !== "/" &&
    !isInsideAppBundle &&
    isWritableDir(cwd) &&
    (existsSync(join(cwd, "design")) || existsSync(join(cwd, "package.json")));

  if (isUsableCwd) {
    return { repoRoot: cwd, sampleDir: join(cwd, "design") };
  }
  return { repoRoot: userSamplesDir, sampleDir: userSamplesDir };
}

const { repoRoot, sampleDir } = resolveDesktopWorkspace();

let mainWindow: BrowserWindow<any> | null = null;

// Desktop app uses native Electrobun RPC exclusively; keep HTTP `/ui/*` routes disabled!
const host = new TapuxDesktopHost(
  repoRoot,
  {
    onFlowUpdated(payload) {
      try {
        mainWindow?.webview?.rpc?.send?.flowUpdated(payload);
      } catch {}
    },
    onMcpActivity(evt) {
      try {
        mainWindow?.webview?.rpc?.send?.mcpActivity(evt);
      } catch {}
    },
    onCaptureScreenshot(req) {
      try {
        mainWindow?.webview?.rpc?.send?.captureScreenshot(req);
      } catch {}
    },
  },
  { enableUiRoutes: false, sampleDir },
);

const bridgePort = host.start(0);

// Auto-open CLI argument file, single file in design/, or sample subscription upgrade flow
const argFile = process.argv.slice(2).find((a) => !a.startsWith("-") && existsSync(a));
if (argFile) {
  try {
    host.loadFile(argFile, "open");
  } catch (err) {
    console.error("[TapUX] Failed to load CLI file:", err);
  }
} else {
  const existingFiles = host.scanWorkspaceFiles();
  if (existingFiles.length > 0) {
    try {
      host.loadFile(existingFiles[0].path, "open");
    } catch {}
  } else {
    try {
      host.loadSample("01-subscription-upgrade");
    } catch {}
  }
}

const rpc = BrowserView.defineRPC<TapuxRPCSchema>({
  maxRequestTime: 15000,
  handlers: {
    requests: {
      getBootstrap: async () => host.getBootstrap(),
      openFile: async ({ filePath }) => {
        try {
          const flow = host.loadFile(filePath, "open");
          return { ok: true, flow };
        } catch (err: any) {
          return { ok: false, error: String(err?.message ?? err) };
        }
      },
      pickFileDialog: async () => {
        try {
          const paths = await Utils.openFileDialog({
            startingFolder: existsSync(resolve(repoRoot, "design")) ? resolve(repoRoot, "design") : sampleDir,
            allowedFileTypes: "tapux",
            canChooseFiles: true,
            canChooseDirectory: false,
            allowsMultipleSelection: false,
          });
          const picked = paths.find((p) => p && p.trim().length > 0);
          if (!picked) {
            return { ok: false, canceled: true };
          }
          const flow = host.loadFile(picked, "open");
          return { ok: true, flow };
        } catch (err: any) {
          return { ok: false, error: String(err?.message ?? err) };
        }
      },
      loadSample: async ({ sampleId }) => {
        try {
          const flow = host.loadSample(sampleId);
          return { ok: true, flow };
        } catch (err: any) {
          return { ok: false, error: String(err?.message ?? err) };
        }
      },
      copyText: async ({ text }) => {
        try {
          Utils.clipboardWriteText(text);
          return { ok: true };
        } catch {
          return { ok: false };
        }
      },
      installAgentMcp: async ({ client }) => host.installAgentMcp(client),
    },
    messages: {
      updateContext: (ctx) => {
        host.updateContext(ctx);
      },
      screenshotResult: (res) => {
        host.resolveScreenshot(
          res.requestId,
          res.pngBase64 ? { pngBase64: res.pngBase64, width: res.width, height: res.height } : null,
        );
      },
    },
  },
});

async function resolveWindowUrl(): Promise<string> {
  if (process.env.TAPUX_DEV_URL) {
    return process.env.TAPUX_DEV_URL;
  }
  return "views://main/index.html";
}

const url = await resolveWindowUrl();

mainWindow = new BrowserWindow({
  title: "TapUX",
  url,
  frame: {
    width: 1360,
    height: 860,
    x: 80,
    y: 60,
  },
  titleBarStyle: "default",
  rpc,
});

// Handle macOS Finder double-click / "Open With TapUX" / tapux:// deep link
try {
  (Electrobun as any).events?.on?.("open-url", (e: { data?: { url?: string } }) => {
    const rawUrl = e?.data?.url;
    if (!rawUrl) return;
    if (rawUrl.startsWith("file://")) {
      const filePath = decodeURIComponent(rawUrl.replace(/^file:\/\//, ""));
      if (existsSync(filePath)) {
        host.loadFile(filePath, "open");
      }
    } else if (rawUrl.startsWith("tapux://open")) {
      const parsed = new URL(rawUrl);
      const fileParam = parsed.searchParams.get("file");
      if (fileParam && existsSync(fileParam)) {
        host.loadFile(fileParam, "open");
      }
    }
  });
} catch {}

console.log(`[TapUX] Desktop ready (MCP bridge port ${bridgePort}, workspace ${repoRoot}, samples ${sampleDir})`);
