import React, { useEffect, useRef, useState } from "react";
import {
  CheckSquare,
  ChevronDown,
  FileCode2,
  FolderOpen,
  Layers,
  PanelLeft,
  Play,
  Plug,
  Sparkles,
  Workflow,
} from "lucide-react";
import { M2_BENCHMARK_FLOWS } from "../../../packages/core/src/samples.ts";
import type { RecentFileItem } from "../../shared/rpc.ts";
import type { McpActivityEvent } from "../lib/bridge.ts";

interface TopBarProps {
  fileName: string;
  filePath: string;
  mode: "flow" | "play";
  onModeChange: (mode: "flow" | "play") => void;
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
}

export const TopBar: React.FC<TopBarProps> = ({
  fileName,
  filePath,
  mode,
  onModeChange,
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
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDocClick);
    return () => window.removeEventListener("mousedown", onDocClick);
  }, [menuOpen]);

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
                  <FolderOpen size={14} /> 打开本地 .tapux.excalidraw…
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

              {recentFiles.length > 0 && (
                <>
                  <div className="menu-divider" />
                  <div className="menu-section-label">最近打开</div>
                  {recentFiles.slice(0, 5).map((f) => (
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
        </div>
      </div>

      <div className="topbar-right">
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
