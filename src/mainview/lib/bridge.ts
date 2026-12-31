import { Electroview } from "electrobun/view";
import type { UserContext } from "../../../packages/core/src/types.ts";
import {
  getCompanionDesignHtmlPath,
  M2_BENCHMARK_FLOWS,
  parseTapuxDsl,
  resolveTapuxGraph,
  serializeToExcalidraw,
  SUBSCRIPTION_UPGRADE_DSL,
} from "../../../packages/core/src/index.ts";
import type {
  AgentClient,
  AgentInstallResult,
  ClientSetupSnippet,
} from "../../../packages/mcp/src/setup.ts";
import type {
  AppBootstrapState,
  LoadedFlowPayload,
  TapuxRPCSchema,
} from "../../shared/rpc.ts";

export interface McpActivityEvent {
  kind: "read" | "write" | "shot" | "connected";
  timestamp: number;
  detail?: string;
}

export interface DesktopBridgeClient {
  isElectrobun: boolean;
  getBootstrap: () => Promise<AppBootstrapState>;
  openFile: (filePath: string) => Promise<{ ok: boolean; flow?: LoadedFlowPayload; error?: string }>;
  pickFileDialog: () => Promise<{ ok: boolean; flow?: LoadedFlowPayload; canceled?: boolean; error?: string }>;
  loadSample: (sampleId?: string) => Promise<{ ok: boolean; flow?: LoadedFlowPayload; error?: string }>;
  copyText: (text: string) => Promise<boolean>;
  installAgentMcp: (
    client: AgentClient,
  ) => Promise<{ result: AgentInstallResult; snippets: ClientSetupSnippet[] }>;
  updateContext: (ctx: UserContext) => void;
  sendScreenshotResult: (res: {
    requestId: string;
    pngBase64?: string;
    width?: number;
    height?: number;
    error?: string;
  }) => void;
  onFlowUpdated: (cb: (payload: LoadedFlowPayload) => void) => () => void;
  onMcpActivity: (cb: (evt: McpActivityEvent) => void) => () => void;
  onCaptureScreenshot: (
    cb: (req: { requestId: string; file?: string; screenId?: string; view?: "play" | "flow" | "look" }) => void,
  ) => () => void;
}

function buildLocalFallbackSample(sampleId?: string): LoadedFlowPayload {
  const sample =
    M2_BENCHMARK_FLOWS.find((s) => s.id === sampleId) ?? M2_BENCHMARK_FLOWS[0];
  const dsl = sample?.dsl ?? SUBSCRIPTION_UPGRADE_DSL;
  const parsed = parseTapuxDsl(dsl);
  const graph = resolveTapuxGraph(parsed.document);
  const { file } = serializeToExcalidraw(graph);
  const name =
    !sample || sample.id === "01-subscription-upgrade"
      ? "subscription-upgrade.tapux"
      : `${sample.id}.tapux`;
  const filePath = `design/${name}`;
  const now = Date.now();
  return {
    filePath,
    fileName: name,
    designHtmlPath: getCompanionDesignHtmlPath(filePath),
    ...(sample?.designHtml ? { designHtml: sample.designHtml, designUpdatedAt: now } : {}),
    isTapuxFile: true,
    document: parsed.document,
    excalidraw: file,
    updatedAt: now,
    source: "sample",
  };
}

export function createDesktopBridge(): DesktopBridgeClient {
  const flowListeners = new Set<(payload: LoadedFlowPayload) => void>();
  const mcpListeners = new Set<(evt: McpActivityEvent) => void>();
  const shotListeners = new Set<
    (req: { requestId: string; file?: string; screenId?: string; view?: "play" | "flow" | "look" }) => void
  >();

  const hasElectrobun =
    typeof window !== "undefined" &&
    Boolean((window as any).__electrobunWebviewId || (window as any).__electrobun);

  if (hasElectrobun) {
    const rpc = Electroview.defineRPC<TapuxRPCSchema>({
      maxRequestTime: 15000,
      handlers: {
        requests: {},
        messages: {
          flowUpdated: (payload) => {
            for (const fn of flowListeners) fn(payload);
          },
          mcpActivity: (evt) => {
            for (const fn of mcpListeners) fn(evt);
          },
          captureScreenshot: (req) => {
            for (const fn of shotListeners) fn(req);
          },
        },
      },
    });
    const view = new Electroview({ rpc });

    return {
      isElectrobun: true,
      getBootstrap: () => view.rpc!.request.getBootstrap({}),
      openFile: (filePath) => view.rpc!.request.openFile({ filePath }),
      pickFileDialog: () => view.rpc!.request.pickFileDialog({}),
      loadSample: (sampleId) => view.rpc!.request.loadSample({ sampleId }),
      copyText: async (text) => {
        try {
          const res = await view.rpc!.request.copyText({ text });
          if (res.ok) return true;
        } catch {}
        try {
          await navigator.clipboard.writeText(text);
          return true;
        } catch {
          return false;
        }
      },
      installAgentMcp: (client) => view.rpc!.request.installAgentMcp({ client }),
      updateContext: (ctx) => {
        try {
          view.rpc!.send.updateContext(ctx);
        } catch {}
      },
      sendScreenshotResult: (res) => {
        try {
          view.rpc!.send.screenshotResult(res);
        } catch {}
      },
      onFlowUpdated: (cb) => {
        flowListeners.add(cb);
        return () => flowListeners.delete(cb);
      },
      onMcpActivity: (cb) => {
        mcpListeners.add(cb);
        return () => mcpListeners.delete(cb);
      },
      onCaptureScreenshot: (cb) => {
        shotListeners.add(cb);
        return () => shotListeners.delete(cb);
      },
    };
  }

  // Browser / Vite dev fallback communicating with local TapuxDesktopHost HTTP+SSE (same-origin + session token)
  const apiBase =
    (typeof window !== "undefined" && (window as any).__TAPUX_API_BASE__) ||
    (typeof window !== "undefined" && window.location.origin.startsWith("http")
      ? window.location.origin
      : "");
  const uiToken: string =
    (typeof window !== "undefined" && typeof (window as any).__TAPUX_UI_TOKEN__ === "string"
      ? (window as any).__TAPUX_UI_TOKEN__
      : "") || "";
  const uiHeaders = (json = false): Record<string, string> => ({
    ...(json ? { "content-type": "application/json" } : {}),
    ...(uiToken ? { "x-tapux-ui-token": uiToken } : {}),
  });

  let sseConnected = false;
  if (apiBase && uiToken && typeof EventSource !== "undefined") {
    try {
      const es = new EventSource(`${apiBase}/ui/events?token=${encodeURIComponent(uiToken)}`);
      es.addEventListener("connected", () => {
        sseConnected = true;
      });
      es.addEventListener("flowUpdated", (e) => {
        try {
          const data = JSON.parse((e as MessageEvent).data) as LoadedFlowPayload;
          for (const fn of flowListeners) fn(data);
        } catch {}
      });
      es.addEventListener("mcpActivity", (e) => {
        try {
          const data = JSON.parse((e as MessageEvent).data) as McpActivityEvent;
          for (const fn of mcpListeners) fn(data);
        } catch {}
      });
    } catch {}
  }

  return {
    isElectrobun: false,
    getBootstrap: async () => {
      if (apiBase && uiToken) {
        try {
          const res = await fetch(`${apiBase}/ui/bootstrap`, { headers: uiHeaders() });
          if (res.ok) return (await res.json()) as AppBootstrapState;
        } catch {}
      }
      const sample = buildLocalFallbackSample();
      return {
        activeFlow: sample,
        recentFiles: [{ path: sample.filePath, name: sample.fileName, updatedAt: Date.now() }],
        workspaceFiles: [],
        bridgePort: 0,
        mcpSnippets: [],
        mcpLastEventAt: null,
      };
    },
    openFile: async (filePath) => {
      const res = await fetch(`${apiBase}/ui/open-file`, {
        method: "POST",
        headers: uiHeaders(true),
        body: JSON.stringify({ filePath }),
      });
      return (await res.json()) as { ok: boolean; flow?: LoadedFlowPayload; error?: string };
    },
    pickFileDialog: async () => ({
      ok: false,
      canceled: true,
      error: "浏览器预览模式不支持原生文件选择器，请在桌面端或列表中选择文件",
    }),
    loadSample: async (sampleId) => {
      if (apiBase && uiToken) {
        try {
          const res = await fetch(`${apiBase}/ui/load-sample`, {
            method: "POST",
            headers: uiHeaders(true),
            body: JSON.stringify({ sampleId }),
          });
          if (res.ok) return (await res.json()) as { ok: boolean; flow?: LoadedFlowPayload; error?: string };
        } catch {}
      }
      const flow = buildLocalFallbackSample(sampleId);
      for (const fn of flowListeners) fn(flow);
      return { ok: true, flow };
    },
    copyText: async (text) => {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        return false;
      }
    },
    installAgentMcp: async (client) => ({
      result: {
        ok: false,
        client,
        configPath: "",
        message: "浏览器预览模式不直接修改本机 Agent 配置，请在 TapUX 桌面应用中一键写入或复制上方配置。",
      },
      snippets: [],
    }),
    updateContext: (ctx) => {
      if (!apiBase || !uiToken) return;
      fetch(`${apiBase}/ui/context`, {
        method: "POST",
        headers: uiHeaders(true),
        body: JSON.stringify(ctx),
      }).catch(() => {});
    },
    sendScreenshotResult: () => {},
    onFlowUpdated: (cb) => {
      flowListeners.add(cb);
      return () => flowListeners.delete(cb);
    },
    onMcpActivity: (cb) => {
      mcpListeners.add(cb);
      return () => mcpListeners.delete(cb);
    },
    onCaptureScreenshot: (cb) => {
      shotListeners.add(cb);
      return () => shotListeners.delete(cb);
    },
  };
}
