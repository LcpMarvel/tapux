import React, { useEffect, useRef, useState } from "react";
import {
  CheckSquare,
  ChevronDown,
  Download,
  FileCode2,
  FolderOpen,
  Globe,
  Image,
  Palette,
  PanelLeft,
  Play,
  Plug,
  Search,
  Sparkles,
  Workflow,
} from "lucide-react";
import { M2_BENCHMARK_FLOWS } from "../../../packages/core/src/samples.ts";
import type { WorkspaceMode } from "../../../packages/core/src/types.ts";
import type { RecentFileItem } from "../../shared/rpc.ts";
import type { McpActivityEvent } from "../lib/bridge.ts";

interface TopBarProps {
  fileName: string;
  filePath: string;
  mode: WorkspaceMode;
  onModeChange: (mode: WorkspaceMode) => void;
  hasDesignHtml: boolean;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  checklistOpen: boolean;
  onToggleChecklist: () => void;
  checksCount: number;
  warningsCount: number;
  bridgePort: number;
  mcpActivity: McpActivityEvent | null;
  onOpenMcpModal: () => void;
  workspaceFiles: RecentFileItem[];
  recentFiles: RecentFileItem[];
  onPickFile: () => void;
  onSelectFile: (path: string) => void;
  onLoadSample: (sampleId: string) => void;
  onOpenQuickJump: () => void;
  onExportHtml: () => void;
  onExportSvg: () => void;
  onExportDesignHtml: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  fileName,
  filePath,
  mode,
  onModeChange,
  hasDesignHtml,
  sidebarOpen,
  onToggleSidebar,
  checklistOpen,
  onToggleChecklist,
  checksCount,
  warningsCount,
  bridgePort,
  mcpActivity,
  onOpenMcpModal,
  workspaceFiles,
  recentFiles,
  onPickFile,
  onSelectFile,
  onLoadSample,
  onOpenQuickJump,
  onExportHtml,
  onExportSvg,
  onExportDesignHtml,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen && !exportOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
      if (exportRef.current && !exportRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    window.addEventListener("mousedown", onDocClick);
    return () => window.removeEventListener("mousedown", onDocClick);
  }, [menuOpen, exportOpen]);

  const recentMcpPulse =
    mcpActivity && Date.now() - mcpActivity.timestamp < 8000;

  return (
    <header className="topbar">
      <div className="topbar-left">
        <span className="brand-mark" title="TapUX · Coding Agent 交互原型工作台">
          <span className="brand-icon">T</span>
          <span>TapUX</span>
        </span>

        <button
          type="button"
          className={`icon-btn ${sidebarOpen ? "active" : ""}`}
          onClick={onToggleSidebar}
          title="切换左侧页面目录"
          aria-label="切换左侧页面目录"
        >
          <PanelLeft size={15} />
        </button>

        <div className="file-menu-wrap" ref={menuRef}>
          <button
            type="button"
            className="file-trigger"
            onClick={() => setMenuOpen((v) => !v)}
            title={filePath || "选择流程文件"}
          >
            <FileCode2 size={14} color="#64748b" />
            <span className="file-trigger-name">{fileName || "未打开文件"}</span>
            <ChevronDown size={13} color="#64748b" />
          </button>

          {menuOpen && (
            <div className="popover-menu">
              <button
                type="button"
                className="menu-item"
                onClick={() => {
                  setMenuOpen(false);
                  onPickFile();
                }}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                  <FolderOpen size={14} /> 打开本地 .tapux…
                </span>
              </button>

              {workspaceFiles.length > 0 && (
                <>
                  <div className="menu-divider" />
                  <div className="menu-section-label">当前项目 design/</div>
                  {workspaceFiles.map((f) => (
                    <button
                      key={f.path}
                      type="button"
                      className={`menu-item ${f.path === filePath ? "active" : ""}`}
                      onClick={() => {
                        setMenuOpen(false);
                        onSelectFile(f.path);
                      }}
                    >
                      <span className="file-trigger-name">{f.name}</span>
                    </button>
                  ))}
                </>
              )}

              {(() => {
                const wsPaths = new Set(workspaceFiles.map((w) => w.path));
                const externalRecents = recentFiles.filter((r) => !wsPaths.has(r.path)).slice(0, 5);
                if (externalRecents.length === 0) return null;
                return (
                  <>
                    <div className="menu-divider" />
                    <div className="menu-section-label">最近打开</div>
                    {externalRecents.map((f) => (
                      <button
                        key={f.path}
                        type="button"
                        className={`menu-item ${f.path === filePath ? "active" : ""}`}
                        onClick={() => {
                          setMenuOpen(false);
                          onSelectFile(f.path);
                        }}
                      >
                        <span className="file-trigger-name">{f.name}</span>
                      </button>
                    ))}
                  </>
                );
              })()}

              <div className="menu-divider" />
              <div className="menu-section-label">内置示例流程</div>
              {[
                M2_BENCHMARK_FLOWS[0],
                M2_BENCHMARK_FLOWS[M2_BENCHMARK_FLOWS.length - 1],
                ...M2_BENCHMARK_FLOWS.slice(1, 5),
              ]
                .filter(Boolean)
                .map((sample) => (
                <button
                  key={sample.id}
                  type="button"
                  className="menu-item"
                  onClick={() => {
                    setMenuOpen(false);
                    onLoadSample(sample.id);
                  }}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                    <Sparkles size={13} color="#2563eb" />
                    <span>{sample.name}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="topbar-center">
        <div className="segmented" role="tablist" aria-label="视图模式">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "flow"}
            className={`segmented-btn ${mode === "flow" ? "active" : ""}`}
            onClick={() => onModeChange("flow")}
            title="Flow 看全貌 (⌘1)"
          >
            <Workflow size={14} />
            <span>Flow</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "play"}
            className={`segmented-btn ${mode === "play" ? "active" : ""}`}
            onClick={() => onModeChange("play")}
            title="Play 演练交互 (⌘2)"
          >
            <Play size={14} />
            <span>Play</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "look"}
            className={`segmented-btn ${mode === "look" ? "active" : ""}`}
            onClick={() => onModeChange("look")}
            title="Look 高保真视觉定调 (⌘3)"
          >
            <Palette size={14} />
            <span>Look</span>
            {hasDesignHtml && (
              <span
                className="look-ready-dot"
                title="已生成伴生高保真视觉定调单页"
              />
            )}
          </button>
        </div>
      </div>

      <div className="topbar-right">
        <button
          type="button"
          className="icon-btn bordered"
          onClick={onOpenQuickJump}
          title="快速搜索定位页面或控件 (⌘K)"
          aria-label="快速搜索定位页面或控件"
        >
          <Search size={13.5} />
          <span className="mono" style={{ fontSize: 11, color: "var(--ink-muted)" }}>
            ⌘K
          </span>
        </button>

        <div className="file-menu-wrap" ref={exportRef}>
          <button
            type="button"
            className="icon-btn bordered"
            onClick={() => setExportOpen((v) => !v)}
            title="导出离线可点原型或矢量总览图"
          >
            <Download size={13.5} />
            <span>导出</span>
          </button>

          {exportOpen && (
            <div className="popover-menu" style={{ left: "auto", right: 0, width: 256 }}>
              <div className="menu-section-label">分享与导出</div>
              <button
                type="button"
                className="menu-item"
                onClick={() => {
                  setExportOpen(false);
                  onExportHtml();
                }}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  <Globe size={14} color="#2563eb" />
                  <span>离线可点 HTML 原型</span>
                </span>
              </button>
              <button
                type="button"
                className="menu-item"
                onClick={() => {
                  setExportOpen(false);
                  onExportSvg();
                }}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  <Image size={14} color="#64748b" />
                  <span>Flow 全貌矢量 SVG</span>
                </span>
              </button>
              {hasDesignHtml && (
                <button
                  type="button"
                  className="menu-item"
                  onClick={() => {
                    setExportOpen(false);
                    onExportDesignHtml();
                  }}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                    <Palette size={14} color="#15803d" />
                    <span>Look 单页视觉定调 HTML</span>
                  </span>
                </button>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          className={`icon-btn bordered ${checklistOpen ? "active" : ""}`}
          onClick={onToggleChecklist}
          title="查看或复制自动生成的验收清单"
        >
          <CheckSquare size={14} />
          <span>验收清单</span>
          <span className={`count-pill tabular ${warningsCount > 0 ? "warn" : ""}`}>
            {checksCount}
            {warningsCount > 0 ? ` · ${warningsCount} 提示` : ""}
          </span>
        </button>

        <button
          type="button"
          className="icon-btn bordered"
          onClick={onOpenMcpModal}
          title="MCP 连接状态与客户端配置"
        >
          <span
            className={`status-dot ${recentMcpPulse ? "pulse" : ""}`}
            style={{ background: bridgePort > 0 ? "#22c55e" : "#94a3b8" }}
          />
          <Plug size={13} />
          <span>
            {recentMcpPulse && mcpActivity?.detail
              ? mcpActivity.detail
              : bridgePort > 0
                ? "MCP 已就绪"
                : "MCP 配置"}
          </span>
        </button>
      </div>
    </header>
  );
};
