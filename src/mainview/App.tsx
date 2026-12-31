import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildPlayUserContext,
  createPlayState,
  exportStandaloneHtmlPrototype,
  generateAcceptanceChecklist,
  getActiveSurface,
  getCompanionDesignHtmlPath,
  jumpToScreenOrState,
  reconcilePlayState,
  renderScreenToSvg,
  resolveTapuxGraph,
  setFieldValue,
  setSurfaceScroll,
  simulateResult,
  triggerBack,
  triggerClose,
  triggerControl,
  type LookViewport,
  type PatchImpact,
  type PlayState,
  type UserContext,
  type WorkspaceMode,
} from "../../packages/core/src/index.ts";
import type { LoadedFlowPayload, RecentFileItem } from "../shared/rpc.ts";
import type { AgentClient, ClientSetupSnippet } from "../../packages/mcp/src/setup.ts";
import { createDesktopBridge, type McpActivityEvent } from "./lib/bridge.ts";
import { TopBar } from "./components/TopBar.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { FlowView, type FlowSelection } from "./components/FlowView.tsx";
import { PlayView } from "./components/PlayView.tsx";
import { LookView } from "./components/LookView.tsx";
import { ChecklistDrawer } from "./components/ChecklistDrawer.tsx";
import { McpSetupModal } from "./components/McpSetupModal.tsx";
import { QuickJumpModal, type QuickJumpTarget } from "./components/QuickJumpModal.tsx";

function triggerBrowserDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function svgToPngBase64InBrowser(
  svg: string,
  width: number,
  height: number,
): Promise<{ pngBase64: string; width: number; height: number } | null> {
  try {
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    await new Promise<void>((res, rej) => {
      img.onload = () => res();
      img.onerror = (e) => rej(e);
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#f4f6f9";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0);
    URL.revokeObjectURL(url);
    const dataUrl = canvas.toDataURL("image/png");
    return {
      pngBase64: dataUrl.replace(/^data:image\/png;base64,/, ""),
      width,
      height,
    };
  } catch {
    return null;
  }
}

async function htmlToPngBase64InBrowser(
  rawHtml: string,
  width = 1120,
  height = 1080,
): Promise<{ pngBase64: string; width: number; height: number } | null> {
  try {
    const doc = new DOMParser().parseFromString(rawHtml, "text/html");
    doc.querySelectorAll("script, iframe, object, embed, link[rel='stylesheet']").forEach((n) => n.remove());
    doc.querySelectorAll("[src], [href]").forEach((el) => {
      const src = el.getAttribute("src");
      if (src && /^https?:/i.test(src)) el.removeAttribute("src");
      const href = el.getAttribute("href");
      if (href && /^https?:/i.test(href)) el.removeAttribute("href");
    });
    const styles = Array.from(doc.querySelectorAll("style"))
      .map((s) => s.textContent ?? "")
      .join("\n");
    const wrapper = document.createElement("div");
    wrapper.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
    wrapper.style.width = `${width}px`;
    wrapper.style.minHeight = `${height}px`;
    const styleEl = document.createElement("style");
    styleEl.textContent = styles;
    const bodyDiv = document.createElement("div");
    bodyDiv.innerHTML = doc.body?.innerHTML ?? "";
    wrapper.appendChild(styleEl);
    wrapper.appendChild(bodyDiv);

    const xhtml = new XMLSerializer().serializeToString(wrapper);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">${xhtml}</foreignObject></svg>`;
    const dataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    const img = new Image();
    await new Promise<void>((res, rej) => {
      img.onload = () => res();
      img.onerror = (e) => rej(e);
      img.src = dataUri;
    });
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0);
    const dataUrl = canvas.toDataURL("image/png");
    return {
      pngBase64: dataUrl.replace(/^data:image\/png;base64,/, ""),
      width,
      height,
    };
  } catch {
    return null;
  }
}

export default function App() {
  const bridge = useMemo(() => createDesktopBridge(), []);

  const [activeFlow, setActiveFlow] = useState<LoadedFlowPayload | null>(null);
  const [recentFiles, setRecentFiles] = useState<RecentFileItem[]>([]);
  const [workspaceFiles, setWorkspaceFiles] = useState<RecentFileItem[]>([]);
  const [bridgePort, setBridgePort] = useState(0);
  const [mcpSnippets, setMcpSnippets] = useState<ClientSetupSnippet[]>([]);
  const [mcpActivity, setMcpActivity] = useState<McpActivityEvent | null>(null);

  const [mode, setMode] = useState<WorkspaceMode>("flow");
  const [lookViewport, setLookViewport] = useState<LookViewport>("responsive");
  const [lookScrollRequest, setLookScrollRequest] = useState<{ screenId: string; seq: number } | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [checklistOpen, setChecklistOpen] = useState(false);
  const [mcpModalOpen, setMcpModalOpen] = useState(false);
  const [quickJumpOpen, setQuickJumpOpen] = useState(false);
  const [collapsedBases, setCollapsedBases] = useState<Set<string>>(() => new Set());
  const [recentDiff, setRecentDiff] = useState<{ impact: PatchImpact; at: number } | null>(null);
  const diffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [flowSelection, setFlowSelection] = useState<FlowSelection | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ screenId: string; seq: number } | null>(null);
  const [playState, setPlayState] = useState<PlayState | null>(null);
  const [checkedByFile, setCheckedByFile] = useState<Record<string, Record<string, boolean>>>({});

  const lastFilePathRef = useRef<string | null>(null);

  const graph = useMemo(() => {
    if (!activeFlow) return null;
    return resolveTapuxGraph(activeFlow.document);
  }, [activeFlow]);

  const checklist = useMemo(() => {
    if (!graph) {
      return { title: "", items: [], warnings: [], markdown: "" };
    }
    return generateAcceptanceChecklist(graph);
  }, [graph]);

  // Apply incoming flow update while preserving Flow selection and Play walkthrough position!
  const applyFlowPayload = useCallback((payload: LoadedFlowPayload) => {
    const nextGraph = resolveTapuxGraph(payload.document);
    const isSameFile = lastFilePathRef.current === payload.filePath;
    lastFilePathRef.current = payload.filePath;

    setActiveFlow(payload);
    if (!isSameFile) {
      setCollapsedBases(new Set());
    }

    // Surface live Agent edit diff banner + green highlight rings on canvas when updated via MCP
    if (isSameFile && payload.lastImpact && payload.lastImpact.changed.length > 0) {
      setRecentDiff({ impact: payload.lastImpact, at: Date.now() });
      if (diffTimerRef.current) clearTimeout(diffTimerRef.current);
      diffTimerRef.current = setTimeout(() => setRecentDiff(null), 6500);
    }

    // Keep Flow selection if the selected screen/control still exists
    setFlowSelection((prev) => {
      if (!prev || !isSameFile) return null;
      const sc = nextGraph.screens.get(prev.screenId);
      if (!sc) return null;
      if (prev.control && !sc.controls.some((c) => c.id === prev.control!.controlId)) {
        return { screenId: sc.id };
      }
      return prev;
    });

    // Reconcile Play state in place on same-file Agent updates; fresh start when opening another file
    setPlayState((prev) => {
      if (!prev || !isSameFile) {
        return createPlayState(nextGraph);
      }
      return reconcilePlayState(nextGraph, prev);
    });
  }, []);

  // Bootstrap and subscribe to live MCP/file-watch updates
  useEffect(() => {
    let mounted = true;

    bridge.getBootstrap().then((boot) => {
      if (!mounted) return;
      setRecentFiles(boot.recentFiles);
      setWorkspaceFiles(boot.workspaceFiles);
      setBridgePort(boot.bridgePort);
      setMcpSnippets(boot.mcpSnippets);
      if (boot.activeFlow) {
        applyFlowPayload(boot.activeFlow);
      }
    });

    const offFlow = bridge.onFlowUpdated((payload) => {
      applyFlowPayload(payload);
    });

    const offMcp = bridge.onMcpActivity((evt) => {
      setMcpActivity(evt);
    });

    return () => {
      mounted = false;
      offFlow();
      offMcp();
    };
  }, [bridge, applyFlowPayload]);

  // Handle live WebView screenshot requests from MCP `tapux_shot`
  useEffect(() => {
    return bridge.onCaptureScreenshot(async (req) => {
      if (!graph || !activeFlow) {
        bridge.sendScreenshotResult({ requestId: req.requestId, error: "no active flow" });
        return;
      }
      if (req.file && req.file !== activeFlow.filePath) {
        bridge.sendScreenshotResult({ requestId: req.requestId, error: "file mismatch" });
        return;
      }
      if (req.view === "look") {
        if (!activeFlow.designHtml) {
          bridge.sendScreenshotResult({ requestId: req.requestId, error: "no design html" });
          return;
        }
        const lookPng = await htmlToPngBase64InBrowser(activeFlow.designHtml);
        if (lookPng) {
          bridge.sendScreenshotResult({
            requestId: req.requestId,
            pngBase64: lookPng.pngBase64,
            width: lookPng.width,
            height: lookPng.height,
          });
        } else {
          bridge.sendScreenshotResult({ requestId: req.requestId, error: "look rasterize fallback" });
        }
        return;
      }
      const rendered = renderScreenToSvg(graph, req.screenId);
      const png = await svgToPngBase64InBrowser(rendered.svg, rendered.width, rendered.height);
      if (png) {
        bridge.sendScreenshotResult({
          requestId: req.requestId,
          pngBase64: png.pngBase64,
          width: png.width,
          height: png.height,
        });
      } else {
        bridge.sendScreenshotResult({ requestId: req.requestId, error: "rasterize failed" });
      }
    });
  }, [bridge, graph, activeFlow]);

  // Keyboard shortcuts: Cmd+1 -> Flow, Cmd+2 -> Play, Cmd+3 -> Look, Cmd+K -> Quick Jump
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey) {
        if (e.key === "1") {
          e.preventDefault();
          setMode("flow");
        } else if (e.key === "2") {
          e.preventDefault();
          setMode("play");
        } else if (e.key === "3") {
          e.preventDefault();
          setMode("look");
        } else if (e.key.toLowerCase() === "k") {
          e.preventDefault();
          setQuickJumpOpen((v) => !v);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Compute strict location-only UserContext for MCP "这里"
  const userContext = useMemo<UserContext>(() => {
    const designFile =
      activeFlow?.designHtmlPath ??
      (activeFlow?.filePath ? getCompanionDesignHtmlPath(activeFlow.filePath) : undefined);
    const hasDesignHtml = Boolean(activeFlow?.designHtml);

    if (!graph) {
      return {
        connected: true,
        file: activeFlow?.filePath,
        ...(designFile ? { designFile, hasDesignHtml } : {}),
        mode,
        ...(mode === "look" ? { lookViewport } : {}),
        path: "",
        updatedAt: Date.now(),
      };
    }

    if (mode === "look") {
      const designName =
        activeFlow?.fileName.replace(/\.tapux$/i, ".design.html") ?? "flow.design.html";
      return {
        connected: true,
        ...(activeFlow?.filePath ? { file: activeFlow.filePath } : {}),
        ...(designFile ? { designFile } : {}),
        hasDesignHtml,
        mode: "look",
        lookViewport,
        path: hasDesignHtml ? `look (${designName})` : "look (empty)",
        ...(flowSelection?.screenId ? { selectedScreen: flowSelection.screenId } : {}),
        updatedAt: Date.now(),
      };
    }

    if (mode === "play" && playState) {
      return {
        ...buildPlayUserContext(graph, playState, activeFlow?.filePath),
        ...(designFile ? { designFile, hasDesignHtml } : {}),
      };
    }

    // Flow mode context
    const selScreen = flowSelection ? graph.screens.get(flowSelection.screenId) : undefined;
    const pathParts: string[] = [];
    if (selScreen) {
      pathParts.push(selScreen.baseScreenId);
      if (selScreen.stateName !== "default") pathParts.push(selScreen.stateName);
      if (flowSelection?.control) pathParts.push(`#${flowSelection.control.controlId}`);
    }

    return {
      connected: true,
      ...(activeFlow?.filePath ? { file: activeFlow.filePath } : {}),
      ...(designFile ? { designFile, hasDesignHtml } : {}),
      mode: "flow",
      path: pathParts.join(" → "),
      ...(selScreen && selScreen.kind === "page" ? { currentScreen: selScreen.baseScreenId } : {}),
      ...(selScreen && selScreen.kind !== "page"
        ? { activeOverlay: selScreen.baseScreenId, activeOverlayKind: selScreen.kind }
        : {}),
      ...(selScreen ? { activeState: selScreen.stateName, activeSurfaceId: selScreen.id } : {}),
      ...(flowSelection ? { selectedScreen: flowSelection.screenId } : {}),
      ...(flowSelection?.control ? { selectedControl: flowSelection.control } : {}),
      updatedAt: Date.now(),
    };
  }, [graph, activeFlow, mode, lookViewport, playState, flowSelection]);

  // Push location-only context to desktop host whenever it changes
  useEffect(() => {
    bridge.updateContext(userContext);
  }, [bridge, userContext]);

  const activeSidebarScreenId = useMemo(() => {
    if (mode === "flow" || mode === "look") return flowSelection?.screenId;
    if (graph && playState) {
      return getActiveSurface(graph, playState).surface?.id;
    }
    return undefined;
  }, [mode, flowSelection, graph, playState]);

  const handleSidebarSelect = (screenId: string) => {
    // Auto-expand column if user jumps directly to a collapsed variant
    const sc = graph?.screens.get(screenId);
    if (sc?.variantOf && collapsedBases.has(sc.baseScreenId)) {
      setCollapsedBases((prev) => {
        const next = new Set(prev);
        next.delete(sc.baseScreenId);
        return next;
      });
    }
    if (mode === "flow") {
      setFlowSelection({ screenId });
      setFocusRequest((prev) => ({ screenId, seq: (prev?.seq ?? 0) + 1 }));
    } else if (mode === "look") {
      setFlowSelection({ screenId });
      setLookScrollRequest((prev) => ({ screenId, seq: (prev?.seq ?? 0) + 1 }));
    } else if (graph && playState) {
      setPlayState(jumpToScreenOrState(graph, playState, screenId));
    }
  };

  const handleToggleCollapseBase = (baseId: string) => {
    setCollapsedBases((prev) => {
      const next = new Set(prev);
      if (next.has(baseId)) next.delete(baseId);
      else next.add(baseId);
      return next;
    });
  };

  const handleToggleCollapseAll = () => {
    if (!graph) return;
    const basesWithVariants = Array.from(graph.variantsByBase.entries())
      .filter(([, v]) => v.length > 0)
      .map(([b]) => b);
    const allCollapsedNow =
      basesWithVariants.length > 0 && basesWithVariants.every((b) => collapsedBases.has(b));
    setCollapsedBases(allCollapsedNow ? new Set() : new Set(basesWithVariants));
  };

  const handleQuickJump = (target: QuickJumpTarget) => {
    const sc = graph?.screens.get(target.screenId);
    if (sc?.variantOf && collapsedBases.has(sc.baseScreenId)) {
      setCollapsedBases((prev) => {
        const next = new Set(prev);
        next.delete(sc.baseScreenId);
        return next;
      });
    }
    if (mode === "flow") {
      setFlowSelection(
        target.control
          ? { screenId: target.screenId, control: target.control }
          : { screenId: target.screenId },
      );
      setFocusRequest((prev) => ({ screenId: target.screenId, seq: (prev?.seq ?? 0) + 1 }));
    } else if (mode === "look") {
      setFlowSelection({ screenId: target.screenId });
      setLookScrollRequest((prev) => ({ screenId: target.screenId, seq: (prev?.seq ?? 0) + 1 }));
    } else if (graph && playState) {
      setPlayState(jumpToScreenOrState(graph, playState, target.screenId));
    }
  };

  const handleExportDesignHtml = () => {
    if (!activeFlow?.designHtml) return;
    const slug = (activeFlow.fileName || "tapux-flow").replace(/\.tapux$/i, "");
    triggerBrowserDownload(`${slug}.design.html`, activeFlow.designHtml, "text/html;charset=utf-8");
  };

  const handleExportHtml = () => {
    if (!graph) return;
    const html = exportStandaloneHtmlPrototype(graph, checklist);
    const slug = (activeFlow?.fileName || "tapux-flow").replace(/\.tapux$/i, "");
    triggerBrowserDownload(`${slug}.prototype.html`, html, "text/html;charset=utf-8");
  };

  const handleExportSvg = () => {
    if (!graph) return;
    const { svg } = renderScreenToSvg(graph);
    const slug = (activeFlow?.fileName || "tapux-flow").replace(/\.tapux$/i, "");
    triggerBrowserDownload(`${slug}.flow.svg`, svg, "image/svg+xml;charset=utf-8");
  };

  const recentChangedIds = useMemo(
    () => new Set(recentDiff?.impact.changed ?? []),
    [recentDiff],
  );

  const handleJumpToPlay = (screenId: string) => {
    if (!graph) return;
    setPlayState(createPlayState(graph, screenId));
    setMode("play");
  };

  const handleLookShortcut = useCallback((k: "1" | "2" | "3" | "k") => {
    if (k === "1") setMode("flow");
    else if (k === "2") setMode("play");
    else if (k === "3") setMode("look");
    else if (k === "k") setQuickJumpOpen((v) => !v);
  }, []);

  const handlePickFile = async () => {
    const res = await bridge.pickFileDialog();
    if (res.ok && res.flow) {
      applyFlowPayload(res.flow);
    }
  };

  const handleSelectFile = async (filePath: string) => {
    const res = await bridge.openFile(filePath);
    if (res.ok && res.flow) {
      applyFlowPayload(res.flow);
    }
  };

  const handleLoadSample = async (sampleId: string) => {
    const res = await bridge.loadSample(sampleId);
    if (res.ok && res.flow) {
      applyFlowPayload(res.flow);
    }
  };

  const handleInstallAgent = async (client: AgentClient) => {
    const out = await bridge.installAgentMcp(client);
    if (out.snippets) {
      setMcpSnippets(out.snippets);
    }
    return out.result;
  };

  return (
    <div className="app-shell">
      <TopBar
        fileName={activeFlow?.fileName ?? ""}
        filePath={activeFlow?.filePath ?? ""}
        mode={mode}
        onModeChange={setMode}
        hasDesignHtml={Boolean(activeFlow?.designHtml)}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        checklistOpen={checklistOpen}
        onToggleChecklist={() => setChecklistOpen((v) => !v)}
        checksCount={checklist.items.length}
        warningsCount={checklist.warnings.length}
        bridgePort={bridgePort}
        mcpActivity={mcpActivity}
        onOpenMcpModal={() => setMcpModalOpen(true)}
        workspaceFiles={workspaceFiles}
        recentFiles={recentFiles}
        onPickFile={handlePickFile}
        onSelectFile={handleSelectFile}
        onLoadSample={handleLoadSample}
        onOpenQuickJump={() => setQuickJumpOpen(true)}
        onExportHtml={handleExportHtml}
        onExportSvg={handleExportSvg}
        onExportDesignHtml={handleExportDesignHtml}
      />

      <div className="workspace-body">
        {sidebarOpen && (
          <Sidebar
            graph={graph}
            activeScreenId={activeSidebarScreenId}
            mode={mode}
            collapsedBases={collapsedBases}
            onToggleCollapseBase={handleToggleCollapseBase}
            onSelectScreen={handleSidebarSelect}
          />
        )}

        <main className="stage">
          {recentDiff && (
            <div
              className="play-notice-banner"
              style={{
                background: "var(--emerald-soft)",
                borderColor: "#86efac",
                color: "var(--emerald)",
              }}
            >
              <span>
                Agent 已更新：
                {recentDiff.impact.changed.length === 1 && recentDiff.impact.changed[0] === "look"
                  ? "Look 高保真视觉定调单页"
                  : recentDiff.impact.changed.join(", ")}
                {recentDiff.impact.impacted.length > 0
                  ? `（联动影响 ${recentDiff.impact.impacted.length} 处）`
                  : ""}
              </span>
              {recentDiff.impact.changed[0] === "look" ? (
                mode !== "look" && (
                  <button
                    type="button"
                    className="icon-btn bordered"
                    style={{ height: 22, padding: "0 8px", fontSize: 11.5 }}
                    onClick={() => setMode("look")}
                  >
                    查看 Look
                  </button>
                )
              ) : (
                recentDiff.impact.changed[0] && (
                  <button
                    type="button"
                    className="icon-btn bordered"
                    style={{ height: 22, padding: "0 8px", fontSize: 11.5 }}
                    onClick={() => handleSidebarSelect(recentDiff.impact.changed[0])}
                  >
                    定位改动
                  </button>
                )
              )}
            </div>
          )}

          {!activeFlow || !graph ? (
            <div
              style={{
                flex: 1,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 12,
                color: "var(--ink-secondary)",
              }}
            >
              <div style={{ fontSize: 16, fontWeight: 600, color: "var(--ink-primary)" }}>
                TapUX · 低保真交互原型工作台
              </div>
              <div style={{ fontSize: 13, color: "var(--ink-muted)" }}>
                让 Coding Agent 通过 MCP 写入 <span className="mono">design/*.tapux</span>，或打开内置示例开始演练。
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
                <button
                  type="button"
                  className="wf-btn primary"
                  style={{ width: "auto", padding: "0 18px" }}
                  onClick={() => handleLoadSample("01-subscription-upgrade")}
                >
                  打开示例：订阅升级流程
                </button>
                <button
                  type="button"
                  className="wf-btn secondary"
                  style={{ width: "auto", padding: "0 18px" }}
                  onClick={handlePickFile}
                >
                  打开本地文件…
                </button>
              </div>
            </div>
          ) : mode === "flow" ? (
            <FlowView
              filePath={activeFlow.filePath}
              excalidraw={activeFlow.excalidraw}
              graph={graph}
              selection={flowSelection}
              onSelect={setFlowSelection}
              focusRequest={focusRequest}
              collapsedBases={collapsedBases}
              onToggleCollapseAll={handleToggleCollapseAll}
              recentChangedIds={recentChangedIds}
              onJumpToPlay={handleJumpToPlay}
            />
          ) : mode === "look" ? (
            <LookView
              filePath={activeFlow.filePath}
              designHtmlPath={
                activeFlow.designHtmlPath || getCompanionDesignHtmlPath(activeFlow.filePath)
              }
              designHtml={activeFlow.designHtml}
              flowUpdatedAt={activeFlow.updatedAt}
              designUpdatedAt={activeFlow.designUpdatedAt}
              graph={graph}
              viewport={lookViewport}
              onViewportChange={setLookViewport}
              scrollToScreenRequest={lookScrollRequest}
              onShortcut={handleLookShortcut}
              onCopyText={bridge.copyText}
              onDownloadDesignHtml={handleExportDesignHtml}
            />
          ) : (
            playState && (
              <PlayView
                key={activeFlow.filePath}
                graph={graph}
                playState={playState}
                context={userContext}
                onFieldChange={(baseId, ctrlId, val) =>
                  setPlayState((prev) => (prev ? setFieldValue(prev, baseId, ctrlId, val) : prev))
                }
                onScrollChange={(isOv, idx, top) =>
                  setPlayState((prev) => (prev ? setSurfaceScroll(prev, isOv, idx, top) : prev))
                }
                onTriggerControl={(ctrlId, branchCond, runtimeParams) =>
                  setPlayState((prev) =>
                    prev ? triggerControl(graph, prev, ctrlId, branchCond, runtimeParams) : prev,
                  )
                }
                onSimulateResult={(resName, branchCond) =>
                  setPlayState((prev) =>
                    prev ? simulateResult(graph, prev, resName, branchCond) : prev,
                  )
                }
                onBack={() => setPlayState((prev) => (prev ? triggerBack(graph, prev) : prev))}
                onCloseOverlay={() =>
                  setPlayState((prev) => (prev ? triggerClose(graph, prev) : prev))
                }
                onJumpState={(sid) =>
                  setPlayState((prev) => (prev ? jumpToScreenOrState(graph, prev, sid) : prev))
                }
                onReset={() => setPlayState(createPlayState(graph))}
                onDismissNotice={() =>
                  setPlayState((prev) => (prev ? { ...prev, notice: undefined } : prev))
                }
              />
            )
          )}
        </main>

        {checklistOpen && (
          <ChecklistDrawer
            checklist={checklist}
            checkedIds={checkedByFile[activeFlow?.filePath ?? "__default__"] ?? {}}
            onToggleCheck={(itemId) => {
              const fk = activeFlow?.filePath ?? "__default__";
              setCheckedByFile((prev) => ({
                ...prev,
                [fk]: { ...(prev[fk] ?? {}), [itemId]: !prev[fk]?.[itemId] },
              }));
            }}
            onClearChecks={() => {
              const fk = activeFlow?.filePath ?? "__default__";
              setCheckedByFile((prev) => ({ ...prev, [fk]: {} }));
            }}
            onClose={() => setChecklistOpen(false)}
            onCopyMarkdown={bridge.copyText}
            onJumpScreen={handleSidebarSelect}
          />
        )}
      </div>

      {mcpModalOpen && (
        <McpSetupModal
          bridgePort={bridgePort}
          snippets={mcpSnippets}
          context={userContext}
          onCopy={bridge.copyText}
          onInstallAgent={bridge.isElectrobun ? handleInstallAgent : undefined}
          onClose={() => setMcpModalOpen(false)}
        />
      )}

      {quickJumpOpen && graph && (
        <QuickJumpModal
          graph={graph}
          mode={mode}
          onJump={handleQuickJump}
          onClose={() => setQuickJumpOpen(false)}
        />
      )}
    </div>
  );
}
