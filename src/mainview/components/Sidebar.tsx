import React from "react";
import {
  AlertTriangle,
  CornerDownRight,
  Flag,
  Layers,
  Layout,
  PanelRight,
  Square,
} from "lucide-react";
import type { ResolvedGraph, ResolvedScreen } from "../../../packages/core/src/types.ts";

interface SidebarProps {
  graph: ResolvedGraph | null;
  activeScreenId?: string;
  mode: "flow" | "play";
  onSelectScreen: (screenId: string) => void;
}

function ScreenIcon({ screen }: { screen: ResolvedScreen }) {
  if (screen.isEntry) return <Flag size={13} color="#2563eb" />;
  if (screen.kind === "drawer") return <PanelRight size={13} color="#6d28d9" />;
  if (screen.kind === "modal") return <Square size={13} color="#b45309" />;
  if (screen.kind === "overlay") return <Layers size={13} color="#0284c7" />;
  return <Layout size={13} color="#64748b" />;
}

export const Sidebar: React.FC<SidebarProps> = ({
  graph,
  activeScreenId,
  mode,
  onSelectScreen,
}) => {
  if (!graph) {
    return (
      <aside className="sidebar">
        <div className="sidebar-header">
          <span className="sidebar-title">页面与状态</span>
        </div>
        <div style={{ padding: 14, color: "var(--ink-muted)", fontSize: 12.5 }}>
          尚未加载流程文件
        </div>
      </aside>
    );
  }

  const diags = graph.diagnostics.filter((d) => d.severity === "error" || d.severity === "warning");
  const diagByScreen = new Set(diags.map((d) => d.screenId).filter(Boolean));

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <span className="sidebar-title">
          页面与状态 ({graph.screenOrder.length})
        </span>
        <span className="kind-chip">
          {graph.document.preset === "desktop" ? "桌面" : "手机"}
        </span>
      </div>

      <div className="sidebar-tree">
        {graph.baseScreens.map((baseId) => {
          const base = graph.screens.get(baseId);
          if (!base) return null;
          const variants = graph.variantsByBase.get(baseId) ?? [];
          const isBaseActive = activeScreenId === base.id;

          return (
            <div key={baseId} className="tree-group">
              <button
                type="button"
                className={`tree-row ${isBaseActive ? "active" : ""}`}
                onClick={() => onSelectScreen(base.id)}
                title={mode === "flow" ? `定位并选中 #${base.id}` : `在 Play 中试玩 #${base.id}`}
              >
                <ScreenIcon screen={base} />
                <span className="tree-label">{base.title}</span>
                {base.isEntry && <span className="kind-chip entry">入口</span>}
                {base.kind === "drawer" && <span className="kind-chip drawer">抽屉</span>}
                {base.kind === "modal" && <span className="kind-chip modal">弹窗</span>}
                {base.kind === "overlay" && <span className="kind-chip">浮层</span>}
                {diagByScreen.has(base.id) && (
                  <span className="status-dot warn" title="存在规则检查提示" />
                )}
              </button>

              {variants.map((vId) => {
                const variant = graph.screens.get(vId);
                if (!variant) return null;
                const isVarActive = activeScreenId === variant.id;
                const isErr = variant.stateName === "error";
                return (
                  <button
                    key={vId}
                    type="button"
                    className={`tree-row variant ${isVarActive ? "active" : ""}`}
                    onClick={() => onSelectScreen(variant.id)}
                    title={
                      mode === "flow"
                        ? `定位状态 #${variant.id}`
                        : `直接切换至状态 #${variant.id}`
                    }
                  >
                    <CornerDownRight size={12} color="#94a3b8" />
                    <span className="tree-label">{variant.stateName}</span>
                    {variant.isWaitingState && <span className="kind-chip">等待</span>}
                    {isErr && <span className="kind-chip error">异常</span>}
                    {diagByScreen.has(variant.id) && (
                      <span className="status-dot warn" title="存在规则检查提示" />
                    )}
                  </button>
                );
              })}
            </div>
          );
        })}

        {graph.document.shared.length > 0 && (
          <div style={{ marginTop: 14, paddingTop: 10, borderTop: "1px solid var(--border)" }}>
            <div className="menu-section-label">公共布局 (@shared)</div>
            {graph.document.shared.map((sh) => (
              <div
                key={sh.id}
                style={{
                  padding: "4px 10px",
                  fontSize: 12,
                  color: "var(--ink-muted)",
                  display: "flex",
                  justifyContent: "space-between",
                }}
              >
                <span className="mono">@{sh.id}</span>
                <span className="tabular">{sh.controls.length} 控件</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {diags.length > 0 && (
        <div className="sidebar-diag">
          <div style={{ fontSize: 11.5, fontWeight: 600, color: "var(--amber)", marginBottom: 4 }}>
            规则检查提示 ({diags.length})
          </div>
          {diags.map((d, idx) => (
            <button
              key={`${d.code}-${idx}`}
              type="button"
              className={`sidebar-diag-item ${d.severity === "error" ? "error" : ""}`}
              onClick={() => {
                if (d.screenId) onSelectScreen(d.screenId);
              }}
            >
              <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{d.message}</span>
            </button>
          ))}
        </div>
      )}
    </aside>
  );
};
