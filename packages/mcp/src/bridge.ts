import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PatchImpact, UserContext } from "../../core/src/types.ts";

export interface BridgeSessionInfo {
  pid: number;
  port: number;
  token: string;
  startedAt: number;
  activeFile?: string;
}

export function getTapuxStateDir(): string {
  const dir = process.env.TAPUX_STATE_DIR || join(homedir(), ".tapux");
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  return dir;
}

export function getSessionFilePath(): string {
  return join(getTapuxStateDir(), "session.json");
}

export function getContextFilePath(): string {
  return join(getTapuxStateDir(), "context.json");
}

export function writeJsonAtomic(filePath: string, data: unknown): void {
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  renameSync(tmp, filePath);
}

export function readBridgeSession(): BridgeSessionInfo | null {
  const p = getSessionFilePath();
  if (!existsSync(p)) return null;
  try {
    const raw = JSON.parse(readFileSync(p, "utf8")) as BridgeSessionInfo;
    if (!raw || typeof raw.port !== "number" || typeof raw.token !== "string") return null;
    return raw;
  } catch {
    return null;
  }
}

export function saveFallbackContext(ctx: UserContext): void {
  // Strictly strip anything other than location fields
  const validViewport =
    ctx.lookViewport === "responsive" || ctx.lookViewport === "desktop" || ctx.lookViewport === "mobile"
      ? ctx.lookViewport
      : undefined;
  const safe: UserContext = {
    connected: ctx.connected,
    ...(ctx.file ? { file: ctx.file } : {}),
    ...(ctx.designFile ? { designFile: ctx.designFile } : {}),
    ...(typeof ctx.hasDesignHtml === "boolean" ? { hasDesignHtml: ctx.hasDesignHtml } : {}),
    mode: ctx.mode,
    ...(validViewport ? { lookViewport: validViewport } : {}),
    path: ctx.path,
    ...(ctx.currentScreen ? { currentScreen: ctx.currentScreen } : {}),
    ...(ctx.activeOverlay ? { activeOverlay: ctx.activeOverlay } : {}),
    ...(ctx.activeOverlayKind ? { activeOverlayKind: ctx.activeOverlayKind } : {}),
    ...(ctx.activeState ? { activeState: ctx.activeState } : {}),
    ...(ctx.activeSurfaceId ? { activeSurfaceId: ctx.activeSurfaceId } : {}),
    ...(ctx.selectedScreen ? { selectedScreen: ctx.selectedScreen } : {}),
    ...(ctx.selectedControl ? { selectedControl: ctx.selectedControl } : {}),
    updatedAt: ctx.updatedAt || Date.now(),
  };
  writeJsonAtomic(getContextFilePath(), safe);
}

export function readFallbackContext(): UserContext | null {
  const p = getContextFilePath();
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, "utf8")) as UserContext;
  } catch {
    return null;
  }
}

async function fetchBridge<T>(
  path: string,
  init?: { method?: string; body?: unknown; timeoutMs?: number },
): Promise<T | null> {
  const session = readBridgeSession();
  if (!session) return null;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), init?.timeoutMs ?? 1200);
  try {
    const res = await fetch(`http://127.0.0.1:${session.port}${path}`, {
      method: init?.method ?? "GET",
      headers: {
        "content-type": "application/json",
        "x-tapux-token": session.token,
      },
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function queryLiveContext(): Promise<UserContext> {
  const live = await fetchBridge<UserContext>("/api/context");
  if (live) {
    return { ...live, connected: true };
  }
  const fallback = readFallbackContext();
  if (fallback) {
    return { ...fallback, connected: false };
  }
  return {
    connected: false,
    mode: "flow",
    path: "",
    updatedAt: Date.now(),
  };
}

export async function notifyAppFileUpdated(payload: {
  file: string;
  impact?: PatchImpact;
  openInApp?: boolean;
}): Promise<boolean> {
  const res = await fetchBridge<{ ok: boolean }>("/api/notify-write", {
    method: "POST",
    body: payload,
    timeoutMs: 1500,
  });
  return Boolean(res?.ok);
}

export async function requestLiveScreenshot(payload: {
  file: string;
  screenId?: string;
  view?: "play" | "flow" | "look";
}): Promise<{ pngBase64: string; width: number; height: number } | null> {
  return fetchBridge<{ pngBase64: string; width: number; height: number }>("/api/screenshot", {
    method: "POST",
    body: payload,
    timeoutMs: 2500,
  });
}
