import type { RPCSchema } from "electrobun/bun";
import type {
  PatchImpact,
  TapuxDocument,
  TapuxExcalidrawFile,
  UserContext,
} from "../../packages/core/src/types.ts";
import type {
  AgentClient,
  AgentInstallResult,
  ClientSetupSnippet,
} from "../../packages/mcp/src/setup.ts";

export interface LoadedFlowPayload {
  filePath: string;
  fileName: string;
  designHtmlPath: string;
  designHtml?: string;
  designUpdatedAt?: number;
  isTapuxFile: boolean;
  document: TapuxDocument;
  excalidraw: TapuxExcalidrawFile;
  updatedAt: number;
  lastImpact?: PatchImpact;
  source: "open" | "watch" | "mcp" | "sample";
}

export interface RecentFileItem {
  path: string;
  name: string;
  updatedAt: number;
}

export interface AppBootstrapState {
  activeFlow: LoadedFlowPayload | null;
  recentFiles: RecentFileItem[];
  workspaceFiles: RecentFileItem[];
  bridgePort: number;
  mcpSnippets: ClientSetupSnippet[];
  mcpLastEventAt: number | null;
}

export type TapuxRPCSchema = {
  bun: RPCSchema<{
    requests: {
      getBootstrap: {
        params: Record<string, never> | undefined;
        response: AppBootstrapState;
      };
      openFile: {
        params: { filePath: string };
        response: { ok: boolean; flow?: LoadedFlowPayload; error?: string };
      };
      pickFileDialog: {
        params: Record<string, never> | undefined;
        response: { ok: boolean; flow?: LoadedFlowPayload; canceled?: boolean; error?: string };
      };
      loadSample: {
        params: { sampleId?: string };
        response: { ok: boolean; flow?: LoadedFlowPayload; error?: string };
      };
      copyText: {
        params: { text: string };
        response: { ok: boolean };
      };
      installAgentMcp: {
        params: { client: AgentClient };
        response: { result: AgentInstallResult; snippets: ClientSetupSnippet[] };
      };
    };
    messages: {
      updateContext: UserContext;
      screenshotResult: { requestId: string; pngBase64?: string; width?: number; height?: number; error?: string };
    };
  }>;
  webview: RPCSchema<{
    requests: Record<string, never>;
    messages: {
      flowUpdated: LoadedFlowPayload;
      mcpActivity: { kind: "read" | "write" | "shot" | "connected"; timestamp: number; detail?: string };
      captureScreenshot: { requestId: string; file?: string; screenId?: string; view?: "play" | "flow" | "look" };
    };
  }>;
};
