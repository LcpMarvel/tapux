import React, { useEffect, useMemo, useRef, useState } from "react";
import { CornerDownLeft, Layers, Search, SlidersHorizontal, X } from "lucide-react";
import {
  interpolateTemplate,
  type ControlType,
  type ResolvedGraph,
  type WorkspaceMode,
} from "../../../packages/core/src/index.ts";

export interface QuickJumpTarget {
  kind: "screen" | "control";
  screenId: string;
  title: string;
  subtitle: string;
  control?: {
    screenId: string;
    controlId: string;
    controlType: ControlType;
    label: string;
  };
}

interface QuickJumpModalProps {
  graph: ResolvedGraph;
  mode: WorkspaceMode;
  onJump: (target: QuickJumpTarget) => void;
  onClose: () => void;
}

export const QuickJumpModal: React.FC<QuickJumpModalProps> = ({
  graph,
  mode,
  onJump,
  onClose,
}) => {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const activeItemRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    activeItemRef.current?.scrollIntoView({ block: "nearest" });
  }, [activeIdx]);

  const allTargets = useMemo<QuickJumpTarget[]>(() => {
    const screenItems: QuickJumpTarget[] = [];
    const controlItems: QuickJumpTarget[] = [];
    for (const sId of graph.screenOrder) {
      const sc = graph.screens.get(sId);
      if (!sc) continue;
      const scTitle = interpolateTemplate(sc.title);
      screenItems.push({
        kind: "screen",
        screenId: sc.id,
        title: sc.stateName !== "default" ? `${scTitle} · ${sc.stateName}` : scTitle,
        subtitle: `#${sc.id} · ${sc.kind}${sc.isEntry ? " · 入口" : ""}`,
      });
      if (mode === "flow") {
        for (const ctrl of sc.controls) {
          if (ctrl.inherited || ctrl.type === "divider") continue;
          const ctrlLabel = interpolateTemplate(ctrl.label);
          controlItems.push({
            kind: "control",
            screenId: sc.id,
            title: ctrlLabel || ctrl.id,
            subtitle: `${ctrl.type}#${ctrl.id} @ #${sc.id}`,
            control: {
              screenId: sc.id,
              controlId: ctrl.id,
              controlType: ctrl.type,
              label: ctrlLabel,
            },
          });
        }
      }
    }
    return [...screenItems, ...controlItems];
  }, [graph, mode]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allTargets.slice(0, 18);
    return allTargets
      .filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.subtitle.toLowerCase().includes(q) ||
          t.screenId.toLowerCase().includes(q),
      )
      .slice(0, 18);
  }, [allTargets, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => Math.min(Math.max(0, filtered.length - 1), i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" && filtered[activeIdx]) {
      e.preventDefault();
      onJump(filtered[activeIdx]);
      onClose();
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="快速定位页面或控件"
        style={{ width: "min(520px, 96%)", maxHeight: "72vh" }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "12px 14px",
            borderBottom: "1px solid var(--border)",
          }}
        >
          <Search size={16} color="#64748b" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              mode === "flow"
                ? "搜索页面、状态或控件名称 / #id（回车直接定位并选中）"
                : mode === "look"
                  ? "搜索页面（回车在 Look 视觉稿中滚动定位）"
                  : "搜索页面或状态（回车直接跳转演练）"
            }
            style={{
              flex: 1,
              border: "none",
              outline: "none",
              fontSize: 14,
              color: "var(--ink-primary)",
              background: "transparent",
            }}
          />
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={15} />
          </button>
        </div>

        <div style={{ overflowY: "auto", padding: 6 }}>
          {filtered.length === 0 ? (
            <div style={{ padding: 24, textAlign: "center", color: "var(--ink-muted)", fontSize: 13 }}>
              未找到匹配对象
            </div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={`${item.kind}-${item.screenId}-${item.control?.controlId ?? ""}-${idx}`}
                ref={idx === activeIdx ? activeItemRef : undefined}
                type="button"
                className={`menu-item ${idx === activeIdx ? "active" : ""}`}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => {
                  onJump(item);
                  onClose();
                }}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                  {item.kind === "screen" ? (
                    <Layers size={14} color={idx === activeIdx ? "#2563eb" : "#64748b"} />
                  ) : (
                    <SlidersHorizontal size={13} color={idx === activeIdx ? "#2563eb" : "#94a3b8"} />
                  )}
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {item.title}
                  </span>
                </span>
                <span className="mono" style={{ fontSize: 11, color: "var(--ink-muted)", flexShrink: 0 }}>
                  {item.subtitle}
                </span>
              </button>
            ))
          )}
        </div>

        <div
          style={{
            padding: "8px 14px",
            borderTop: "1px solid var(--border)",
            background: "var(--bg-subtle)",
            display: "flex",
            justifyContent: "space-between",
            fontSize: 11.5,
            color: "var(--ink-muted)",
          }}
        >
          <span>↑↓ 选择 · Enter 跳转 · Esc 关闭</span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <CornerDownLeft size={12} />{" "}
            {mode === "flow"
              ? "定位并高亮规则"
              : mode === "look"
                ? "在视觉稿中滚动定位"
                : "直接跳转该屏"}
          </span>
        </div>
      </div>
    </div>
  );
};
