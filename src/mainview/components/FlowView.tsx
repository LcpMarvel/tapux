import React, { useEffect, useMemo, useRef, useState } from "react";
import { Excalidraw, viewportCoordsToSceneCoords } from "@excalidraw/excalidraw";
import {
  Crosshair,
  FoldVertical,
  GitCommitHorizontal,
  Maximize2,
  Minus,
  Play,
  Plus,
  UnfoldVertical,
  X,
} from "lucide-react";
import {
  formatRuleReadable,
  interpolateTemplate,
  type ControlType,
  type ResolvedGraph,
  type TapuxExcalidrawFile,
} from "../../../packages/core/src/index.ts";

export interface FlowSelection {
  screenId: string;
  control?: {
    screenId: string;
    controlId: string;
    controlType: ControlType;
    label: string;
  };
}

type EdgeVisibilityMode = "primary" | "selected" | "all";

interface FlowViewProps {
  filePath: string;
  excalidraw: TapuxExcalidrawFile;
  graph: ResolvedGraph;
  selection: FlowSelection | null;
  onSelect: (sel: FlowSelection | null) => void;
  focusRequest: { screenId: string; seq: number } | null;
  collapsedBases: Set<string>;
  onToggleCollapseAll: () => void;
  recentChangedIds: Set<string>;
  onJumpToPlay: (screenId: string) => void;
}

const FRAME_RENDERING_NO_TITLE = {
  enabled: true,
  clip: true,
  name: false,
  outline: false,
};

export const FlowView: React.FC<FlowViewProps> = ({
  filePath,
  excalidraw,
  graph,
  selection,
  onSelect,
  focusRequest,
  collapsedBases,
  onToggleCollapseAll,
  recentChangedIds,
  onJumpToPlay,
}) => {
  const apiRef = useRef<any>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const pointerDownRef = useRef<{ x: number; y: number } | null>(null);
  const fittedFileRef = useRef<string | null>(null);
  const [zoomPct, setZoomPct] = useState(100);
  const [apiReady, setApiReady] = useState(false);

  // Count distinct bundled arrow elements to pick a clean default edge visibility mode
  const arrowCount = useMemo(
    () =>
      (excalidraw.elements ?? []).filter(
        (el) => el.customData?.tapux?.role === "edge" && !el.customData?.tapux?.subrole,
      ).length,
    [excalidraw],
  );

  const [edgeMode, setEdgeMode] = useState<EdgeVisibilityMode>(() =>
    arrowCount > 10 ? "primary" : "all",
  );

  // Reset sensible default edge visibility only when opening a different file
  const modeInitFileRef = useRef<string>(filePath);
  useEffect(() => {
    if (modeInitFileRef.current !== filePath) {
      modeInitFileRef.current = filePath;
      setEdgeMode(arrowCount > 10 ? "primary" : "all");
    }
  }, [filePath, arrowCount]);

  const hasAnyVariants = useMemo(
    () => Array.from(graph.variantsByBase.values()).some((v) => v.length > 0),
    [graph],
  );
  const allCollapsed = useMemo(() => {
    const basesWithVariants = Array.from(graph.variantsByBase.entries())
      .filter(([, v]) => v.length > 0)
      .map(([b]) => b);
    return basesWithVariants.length > 0 && basesWithVariants.every((b) => collapsedBases.has(b));
  }, [graph, collapsedBases]);

  // Progressive disclosure, per-column variant collapse, Agent diff glow & selection highlighting
  const decoratedElements = useMemo(() => {
    const raw = excalidraw.elements ?? [];
    const selScreenId = selection?.screenId;
    const selCtrlId = selection?.control?.controlId;
    const hideLabelsWhenFarOut = !selection && zoomPct < 42;

    // Identify hidden variant screenIds when their base column is collapsed
    const hiddenVariantScreenIds = new Set<string>();
    const hiddenFrameIds = new Set<string>();
    const collapsedBaseFrames = new Map<string, { x: number; y: number; width: number; height: number; count: number }>();

    for (const baseId of collapsedBases) {
      const variants = graph.variantsByBase.get(baseId) ?? [];
      if (variants.length === 0) continue;
      for (const vId of variants) {
        hiddenVariantScreenIds.add(vId);
        hiddenFrameIds.add(`tapux-frame-${vId}`);
      }
      const bf = raw.find((e) => e.id === `tapux-frame-${baseId}`);
      if (bf) {
        collapsedBaseFrames.set(baseId, {
          x: bf.x,
          y: bf.y,
          width: bf.width,
          height: bf.height,
          count: variants.length,
        });
      }
    }

    const result: Record<string, any>[] = [];
    let highlightBox: { x: number; y: number; width: number; height: number } | null = null;
    const diffBoxes: Array<{ id: string; x: number; y: number; width: number; height: number }> = [];

    for (const el of raw) {
      // Skip elements inside collapsed variant frames
      if (el.frameId && hiddenFrameIds.has(el.frameId)) continue;
      if (hiddenFrameIds.has(el.id)) continue;

      // Shrink swimlane backdrop height cleanly when its base column is collapsed
      if (typeof el.id === "string" && el.id.startsWith("tapux-lane-")) {
        const laneBaseId = el.id.slice("tapux-lane-".length);
        const collapsedInfo = collapsedBaseFrames.get(laneBaseId);
        if (collapsedInfo) {
          result.push({
            ...el,
            height: collapsedInfo.height + 116,
          });
          continue;
        }
      }

      const tapux = el.customData?.tapux;

      if (tapux?.role === "screen" && recentChangedIds.has(tapux.screenId)) {
        diffBoxes.push({ id: tapux.screenId, x: el.x, y: el.y, width: el.width, height: el.height });
      }

      if (
        selCtrlId &&
        tapux?.role === "control" &&
        tapux.screenId === selScreenId &&
        tapux.controlId === selCtrlId
      ) {
        highlightBox = { x: el.x, y: el.y, width: el.width, height: el.height };
      } else if (!selCtrlId && selScreenId && tapux?.role === "screen" && tapux.screenId === selScreenId) {
        highlightBox = { x: el.x, y: el.y, width: el.width, height: el.height };
      }

      if (tapux?.role === "edge") {
        // Hide edges whose endpoints are hidden inside a collapsed variant column
        if (hiddenVariantScreenIds.has(tapux.fromScreenId) || hiddenVariantScreenIds.has(tapux.toScreenId)) {
          continue;
        }
        const isLabelPart = tapux.subrole === "edge-label";
        const isSecondary = tapux.tier === "secondary";

        if (selection) {
          const ctrlMatch = selCtrlId
            ? tapux.fromScreenId === selScreenId &&
              (tapux.fromControlId === selCtrlId ||
                (Array.isArray(tapux.fromControlIds) && tapux.fromControlIds.includes(selCtrlId)))
            : false;
          const isRelated = selCtrlId
            ? ctrlMatch
            : tapux.fromScreenId === selScreenId || tapux.toScreenId === selScreenId;

          if (!isRelated) {
            if (isLabelPart || isSecondary || edgeMode === "selected") {
              continue;
            }
            result.push({ ...el, opacity: 12 });
            continue;
          }

          result.push({
            ...el,
            opacity: 100,
            strokeWidth: el.type === "arrow" ? 2.6 : el.strokeWidth,
          });
          continue;
        }

        if (edgeMode === "selected") continue;
        if (edgeMode === "primary" && isSecondary) continue;
        if (isLabelPart && hideLabelsWhenFarOut) continue;

        result.push(el);
        continue;
      }

      result.push(el);
    }

    // Add compact "▶ N 个状态已折叠" badge below each collapsed base screen
    for (const [baseId, info] of collapsedBaseFrames.entries()) {
      const pillW = Math.min(info.width, 196);
      const px = info.x + (info.width - pillW) / 2;
      const py = info.y + info.height + 14;
      result.push({
        id: `__tapux-collapsed-pill-${baseId}`,
        type: "rectangle",
        x: px,
        y: py,
        width: pillW,
        height: 26,
        angle: 0,
        strokeColor: "#94a3b8",
        backgroundColor: "#ffffff",
        fillStyle: "solid",
        strokeWidth: 1.25,
        strokeStyle: "dashed",
        roughness: 0,
        opacity: 96,
        groupIds: [],
        frameId: null,
        roundness: { type: 3, value: 12 },
        seed: 77,
        version: 1,
        versionNonce: 77,
        isDeleted: false,
        boundElements: null,
        updated: Date.now(),
        link: null,
        locked: true,
      });
      result.push({
        id: `__tapux-collapsed-txt-${baseId}`,
        type: "text",
        x: px + 8,
        y: py + 6,
        width: pillW - 16,
        height: 15,
        angle: 0,
        strokeColor: "#475569",
        backgroundColor: "transparent",
        fillStyle: "solid",
        strokeWidth: 1,
        strokeStyle: "solid",
        roughness: 0,
        opacity: 100,
        groupIds: [],
        frameId: null,
        roundness: null,
        seed: 78,
        version: 1,
        versionNonce: 78,
        isDeleted: false,
        boundElements: null,
        updated: Date.now(),
        link: null,
        locked: true,
        text: `▸ 已折叠 ${info.count} 个状态`,
        originalText: `▸ 已折叠 ${info.count} 个状态`,
        fontSize: 11.5,
        fontFamily: 2,
        textAlign: "center",
        verticalAlign: "top",
        lineHeight: 1.35,
        containerId: null,
        autoResize: true,
      });
    }

    // Add emerald Agent recent-edit highlight rings around freshly changed screens
    for (const db of diffBoxes) {
      result.push({
        id: `__tapux-diff-ring-${db.id}`,
        type: "rectangle",
        x: db.x - 8,
        y: db.y - 8,
        width: db.width + 16,
        height: db.height + 16,
        angle: 0,
        strokeColor: "#16a34a",
        backgroundColor: "rgba(22, 163, 74, 0.06)",
        fillStyle: "solid",
        strokeWidth: 3,
        strokeStyle: "solid",
        roughness: 0,
        opacity: 100,
        groupIds: [],
        frameId: null,
        roundness: { type: 3, value: 12 },
        seed: 88,
        version: 1,
        versionNonce: 88,
        isDeleted: false,
        boundElements: null,
        updated: Date.now(),
        link: null,
        locked: true,
      });
    }

    if (highlightBox) {
      result.push({
        id: "__tapux-selection-ring__",
        type: "rectangle",
        x: highlightBox.x - 6,
        y: highlightBox.y - 6,
        width: highlightBox.width + 12,
        height: highlightBox.height + 12,
        angle: 0,
        strokeColor: "#2563eb",
        backgroundColor: "rgba(37, 99, 235, 0.06)",
        fillStyle: "solid",
        strokeWidth: 2.5,
        strokeStyle: "solid",
        roughness: 0,
        opacity: 100,
        groupIds: [],
        frameId: null,
        roundness: { type: 3, value: 10 },
        seed: 42,
        version: 1,
        versionNonce: 42,
        isDeleted: false,
        boundElements: null,
        updated: Date.now(),
        link: null,
        locked: true,
      });
    }

    return result;
  }, [excalidraw, graph, selection, edgeMode, zoomPct, collapsedBases, recentChangedIds]);

  // Compute exact continuous viewport fit (avoids Excalidraw snapping 20% zoom all the way down to 10%)
  const fitElementsSmooth = (
    targetEls: Record<string, any>[],
    maxZoom = 1,
    rightReservePx = 0,
    leftReservePx = 0,
    scenePad = 0,
  ) => {
    const api = apiRef.current;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!api || !rect || targetEls.length === 0) return;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const el of targetEls) {
      if (el.isDeleted) continue;
      const x1 = el.x ?? 0;
      const y1 = el.y ?? 0;
      if (Array.isArray(el.points) && el.points.length > 0) {
        for (const [dx, dy] of el.points) {
          minX = Math.min(minX, x1 + dx);
          maxX = Math.max(maxX, x1 + dx);
          minY = Math.min(minY, y1 + dy);
          maxY = Math.max(maxY, y1 + dy);
        }
      } else {
        minX = Math.min(minX, x1);
        maxX = Math.max(maxX, x1 + (el.width ?? 0));
        minY = Math.min(minY, y1);
        maxY = Math.max(maxY, y1 + (el.height ?? 0));
      }
    }
    if (!Number.isFinite(minX)) return;

    minX -= scenePad;
    maxX += scenePad;
    minY -= scenePad * 0.7;
    maxY += scenePad * 0.7;

    const boundsW = Math.max(100, maxX - minX);
    const boundsH = Math.max(100, maxY - minY);
    const availW = Math.max(240, rect.width - leftReservePx - rightReservePx);
    const availH = Math.max(200, rect.height - 72);
    const zoom = Math.min(maxZoom, Math.max(0.14, Math.min((availW * 0.9) / boundsW, (availH * 0.88) / boundsH)));
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    const scrollX = (leftReservePx + availW / 2) / zoom - centerX;
    const scrollY = (rect.height - 28) / (2 * zoom) - centerY;

    api.updateScene({
      appState: {
        zoom: { value: zoom },
        scrollX,
        scrollY,
        frameRendering: FRAME_RENDERING_NO_TITLE,
      },
    });
    setZoomPct(Math.round(zoom * 100));
  };

  // Sync elements into Excalidraw while strictly preserving viewport on same-file Agent updates!
  useEffect(() => {
    const api = apiRef.current;
    if (!api || !apiReady) return;

    api.updateScene({
      elements: decoratedElements,
      appState: {
        frameRendering: FRAME_RENDERING_NO_TITLE,
      },
    });

    if (fittedFileRef.current !== filePath) {
      fittedFileRef.current = filePath;
      requestAnimationFrame(() => {
        try {
          fitElementsSmooth(decoratedElements, 0.95, 0);
        } catch {}
      });
    }
  }, [decoratedElements, filePath, apiReady]);

  // Handle explicit focus/locate requests from Sidebar or QuickJump (leave generous margins for Sidebar & Inspector)
  useEffect(() => {
    const api = apiRef.current;
    if (!api || !apiReady || !focusRequest) return;
    const frameEl = (excalidraw.elements ?? []).find(
      (el) => el.customData?.tapux?.role === "screen" && el.customData?.tapux?.screenId === focusRequest.screenId,
    );
    if (frameEl) {
      try {
        fitElementsSmooth([frameEl], 0.85, 348, 56, 72);
      } catch {}
    }
  }, [focusRequest, apiReady, excalidraw]);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest(".flow-inspector, .flow-zoom-bar")) return;
    pointerDownRef.current = { x: e.clientX, y: e.clientY };
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    const down = pointerDownRef.current;
    pointerDownRef.current = null;
    if (!down) return;
    if ((e.target as HTMLElement).closest(".flow-inspector, .flow-zoom-bar")) return;

    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    if (moved > 6) return;

    const api = apiRef.current;
    if (!api) return;

    const appState = api.getAppState();
    const zoom = appState?.zoom?.value ?? 1;
    const canvasEl = containerRef.current?.querySelector("canvas");
    const rect = canvasEl?.getBoundingClientRect() ?? containerRef.current?.getBoundingClientRect();
    const { x: sceneX, y: sceneY } = viewportCoordsToSceneCoords(
      { clientX: e.clientX, clientY: e.clientY },
      {
        zoom: appState?.zoom ?? { value: zoom },
        offsetLeft: rect ? rect.left : (appState?.offsetLeft ?? 0),
        offsetTop: rect ? rect.top : (appState?.offsetTop ?? 0),
        scrollX: appState?.scrollX ?? 0,
        scrollY: appState?.scrollY ?? 0,
      },
    );

    const els = decoratedElements;
    const slop = Math.min(8, 3 / Math.max(0.2, zoom));

    // 1. Hit-test visible controls first (with subtle zoom-aware hit padding)
    for (let i = els.length - 1; i >= 0; i--) {
      const el = els[i];
      const tapux = el.customData?.tapux;
      if (tapux?.role !== "control") continue;
      if (
        sceneX >= el.x - slop &&
        sceneX <= el.x + el.width + slop &&
        sceneY >= el.y - slop &&
        sceneY <= el.y + el.height + slop
      ) {
        onSelect({
          screenId: tapux.screenId,
          control: {
            screenId: tapux.screenId,
            controlId: tapux.controlId,
            controlType: tapux.controlType,
            label: tapux.label,
          },
        });
        return;
      }
    }

    // 2. Hit-test visible frames
    for (let i = els.length - 1; i >= 0; i--) {
      const el = els[i];
      const tapux = el.customData?.tapux;
      if (tapux?.role !== "screen") continue;
      if (
        sceneX >= el.x &&
        sceneX <= el.x + el.width &&
        sceneY >= el.y &&
        sceneY <= el.y + el.height
      ) {
        onSelect({ screenId: tapux.screenId });
        return;
      }
    }

    onSelect(null);
  };

  const adjustZoom = (delta: number) => {
    const api = apiRef.current;
    if (!api) return;
    const cur = api.getAppState()?.zoom?.value ?? 1;
    const next = Math.min(2.5, Math.max(0.15, Number((cur + delta).toFixed(2))));
    api.updateScene({ appState: { zoom: { value: next } } });
    setZoomPct(Math.round(next * 100));
  };

  const fitAll = () => {
    fitElementsSmooth(decoratedElements, 0.95, 0);
  };

  const selectedScreen = selection ? graph.screens.get(selection.screenId) : undefined;
  const relatedEdges = useMemo(() => {
    if (!selection) return [];
    if (selection.control) {
      return graph.edges.filter(
        (e) =>
          e.fromScreenId === selection.screenId &&
          e.fromControlId === selection.control!.controlId,
      );
    }
    return graph.edges.filter(
      (e) => e.fromScreenId === selection.screenId || e.toScreenId === selection.screenId,
    );
  }, [graph, selection]);

  return (
    <div
      ref={containerRef}
      className="flow-container"
      onPointerDownCapture={handlePointerDown}
      onPointerUpCapture={handlePointerUp}
    >
      <Excalidraw
        excalidrawAPI={(api) => {
          apiRef.current = api;
          setApiReady(true);
        }}
        initialData={{
          elements: decoratedElements as any,
          appState: {
            viewBackgroundColor: "#f4f6f9",
            viewModeEnabled: true,
            frameRendering: FRAME_RENDERING_NO_TITLE,
          },
        }}
        viewModeEnabled={true}
        zenModeEnabled={true}
        gridModeEnabled={false}
        onScrollChange={(_sx, _sy, zoom) => {
          if (zoom?.value) setZoomPct(Math.round(zoom.value * 100));
        }}
        UIOptions={{
          canvasActions: {
            changeViewBackgroundColor: false,
            clearCanvas: false,
            export: false,
            loadScene: false,
            saveAsImage: false,
            saveToActiveFile: false,
            toggleTheme: false,
          },
          tools: { image: false },
        }}
      />

      {/* Floating Zoom & Progressive Edge Visibility Controls */}
      <div className="flow-zoom-bar">
        <button type="button" className="icon-btn" onClick={() => adjustZoom(-0.15)} title="缩小">
          <Minus size={14} />
        </button>
        <span
          className="tabular"
          style={{ minWidth: 46, textAlign: "center", fontSize: 12, fontWeight: 600, color: "var(--ink-secondary)" }}
        >
          {zoomPct}%
        </span>
        <button type="button" className="icon-btn" onClick={() => adjustZoom(0.15)} title="放大">
          <Plus size={14} />
        </button>
        <div style={{ width: 1, height: 18, background: "var(--border)", margin: "0 3px" }} />
        <button type="button" className="icon-btn" onClick={fitAll} title="适应全貌">
          <Maximize2 size={13} />
          <span style={{ fontSize: 12 }}>全貌</span>
        </button>

        <div style={{ width: 1, height: 18, background: "var(--border)", margin: "0 3px" }} />
        <GitCommitHorizontal size={13} color="#64748b" style={{ marginLeft: 3, marginRight: 2 }} />
        <button
          type="button"
          className={`icon-btn ${edgeMode === "primary" ? "active" : ""}`}
          style={{ height: 26, padding: "0 8px", fontSize: 12 }}
          onClick={() => setEdgeMode("primary")}
          title="默认只显示主流程与状态连线，点选任意屏展开全部关联连线"
        >
          主流程
        </button>
        <button
          type="button"
          className={`icon-btn ${edgeMode === "selected" ? "active" : ""}`}
          style={{ height: 26, padding: "0 8px", fontSize: 12 }}
          onClick={() => setEdgeMode("selected")}
          title="平时隐藏连线，仅在选中页面或控件时高亮关联连线"
        >
          仅选中
        </button>
        <button
          type="button"
          className={`icon-btn ${edgeMode === "all" ? "active" : ""}`}
          style={{ height: 26, padding: "0 8px", fontSize: 12 }}
          onClick={() => setEdgeMode("all")}
          title="显示全部归并后的连线"
        >
          全部
        </button>

        {hasAnyVariants && (
          <>
            <div style={{ width: 1, height: 18, background: "var(--border)", margin: "0 3px" }} />
            <button
              type="button"
              className={`icon-btn ${allCollapsed ? "active" : ""}`}
              style={{ height: 26, padding: "0 8px", fontSize: 12 }}
              onClick={onToggleCollapseAll}
              title={allCollapsed ? "展开所有页面的状态变体" : "折叠所有状态变体，仅看主页面架构"}
            >
              {allCollapsed ? <UnfoldVertical size={13} /> : <FoldVertical size={13} />}
              <span>{allCollapsed ? "展开状态" : "折叠状态"}</span>
            </button>
          </>
        )}
      </div>

      {/* Floating Rule Inspector when a Screen or Control is selected */}
      {selectedScreen && (
        <div className="flow-inspector">
          <div className="inspector-here-tag">
            <Crosshair size={12} />
            <span>
              Agent 定位「这里」：
              <strong className="mono">
                {selection?.control
                  ? `${selectedScreen.id}#${selection.control.controlId}`
                  : selectedScreen.id}
              </strong>
            </span>
          </div>

          <div className="inspector-header">
            <div>
              <div style={{ fontWeight: 700, fontSize: 14 }}>
                {selection?.control
                  ? `控件「${interpolateTemplate(selection.control.label)}」`
                  : interpolateTemplate(selectedScreen.title)}
              </div>
              <div className="mono" style={{ fontSize: 11.5, color: "var(--ink-muted)", marginTop: 2 }}>
                {selection?.control
                  ? `${selection.control.controlType}#${selection.control.controlId} @ ${selectedScreen.id}`
                  : `#${selectedScreen.id} · ${selectedScreen.kind}${selectedScreen.placement ? ` (${selectedScreen.placement})` : ""}`}
              </div>
            </div>
            <button type="button" className="icon-btn" onClick={() => onSelect(null)} title="取消选中">
              <X size={14} />
            </button>
          </div>

          <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
            {selection?.control && (
              <button
                type="button"
                className="icon-btn bordered"
                style={{ flexShrink: 0 }}
                onClick={() => onSelect({ screenId: selectedScreen.id })}
                title="返回整屏规则视图"
              >
                整屏
              </button>
            )}
            <button
              type="button"
              className="icon-btn bordered"
              style={{ width: "100%" }}
              onClick={() => onJumpToPlay(selectedScreen.id)}
            >
              <Play size={13} />
              <span>在 Play 中从此屏演练</span>
            </button>
          </div>

          {!selection?.control && (() => {
            const actionCtrls = selectedScreen.controls.filter(
              (c) =>
                !c.effectiveDisabled &&
                selectedScreen.rules.some((r) => r.controlId === c.id),
            );
            if (actionCtrls.length === 0) return null;
            return (
              <div style={{ marginBottom: 8 }}>
                <div style={{ fontSize: 11.5, fontWeight: 600, color: "var(--ink-muted)", marginBottom: 5 }}>
                  按控件聚焦连线（也可直接点画布控件）
                </div>
                <div className="sim-chip-row">
                  {actionCtrls.slice(0, 10).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className="sim-chip"
                      onClick={() =>
                        onSelect({
                          screenId: selectedScreen.id,
                          control: {
                            screenId: selectedScreen.id,
                            controlId: c.id,
                            controlType: c.type,
                            label: c.label || c.id,
                          },
                        })
                      }
                    >
                      {c.label || `#${c.id}`}
                    </button>
                  ))}
                </div>
              </div>
            );
          })()}

          {selectedScreen.disabledControlIds.length > 0 && !selection?.control && (
            <div className="rule-card" style={{ marginBottom: 6, background: "#f8fafc" }}>
              <strong>等待期禁用：</strong>
              <span className="mono">
                {selectedScreen.disabledControlIds.map((id) => `#${id}`).join(", ")}
              </span>
            </div>
          )}

          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-secondary)" }}>
            关联规则与连线 ({relatedEdges.length + (selectedScreen.backRule && !selection?.control ? 1 : 0)})
          </div>

          <div className="rule-list">
            {relatedEdges.map((edge) => (
              <div key={edge.id} className="rule-card">
                <div style={{ fontWeight: 500, color: "var(--ink-primary)" }}>{edge.label}</div>
                <div className="mono" style={{ fontSize: 11, color: "var(--ink-muted)", marginTop: 2 }}>
                  {edge.fromScreenId} → {edge.toScreenId}
                </div>
              </div>
            ))}

            {!selection?.control && selectedScreen.backRule && (
              <div className="rule-card">
                <div style={{ fontWeight: 500, color: "var(--ink-primary)" }}>
                  {formatRuleReadable(selectedScreen.backRule, selectedScreen)}
                </div>
              </div>
            )}

            {relatedEdges.length === 0 && (!selectedScreen.backRule || selection?.control) && (
              <div style={{ fontSize: 12, color: "var(--ink-muted)", padding: "4px 0" }}>
                该对象暂无直接触发规则。
              </div>
            )}
          </div>

          {selectedScreen.notes.length > 0 && !selection?.control && (
            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 11.5, fontWeight: 600, color: "#854d0e", marginBottom: 4 }}>
                背景备注（不参与演练与清单）
              </div>
              {selectedScreen.notes.map((n, idx) => (
                <div key={idx} className="wf-note" style={{ marginBottom: 4 }}>
                  {n}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
