import React, { useState } from "react";
import { AlertTriangle, Check, Copy, RotateCcw, X } from "lucide-react";
import type { AcceptanceChecklist } from "../../../packages/core/src/types.ts";

interface ChecklistDrawerProps {
  checklist: AcceptanceChecklist;
  checkedIds: Record<string, boolean>;
  onToggleCheck: (itemId: string) => void;
  onClearChecks: () => void;
  onClose: () => void;
  onCopyMarkdown: (md: string) => Promise<boolean>;
  onJumpScreen: (screenId: string) => void;
}

const CATEGORY_LABEL: Record<string, string> = {
  flow: "主路径",
  overlay: "叠层返回",
  waiting: "防重复提交",
  failure: "失败处理",
  retry: "失败重试",
  success: "成功闭环",
  back: "返回路径",
  branch: "条件分支",
  validation: "条件校验",
};

export const ChecklistDrawer: React.FC<ChecklistDrawerProps> = ({
  checklist,
  checkedIds,
  onToggleCheck,
  onClearChecks,
  onClose,
  onCopyMarkdown,
  onJumpScreen,
}) => {
  const [copied, setCopied] = useState(false);

  const doneCount = checklist.items.filter((i) => checkedIds[i.id]).length;

  const handleCopy = async () => {
    const ok = await onCopyMarkdown(checklist.markdown);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <aside className="drawer-panel" aria-label="自动验收清单">
      <div className="drawer-header">
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 14 }}>自动验收清单</div>
          <div style={{ fontSize: 11.5, color: "var(--ink-muted)", marginTop: 2 }}>
            由交互规则自动派生 · 本地勾选进度{" "}
            <span className="tabular" style={{ whiteSpace: "nowrap" }}>
              {doneCount}/{checklist.items.length}
            </span>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
          <button
            type="button"
            className="icon-btn bordered"
            onClick={handleCopy}
            title="复制 Markdown 验收清单"
          >
            {copied ? <Check size={14} color="#15803d" /> : <Copy size={14} />}
            <span>{copied ? "已复制" : "复制 MD"}</span>
          </button>
          {doneCount > 0 && (
            <button
              type="button"
              className="icon-btn"
              onClick={onClearChecks}
              title="清除本地勾选状态"
            >
              <RotateCcw size={14} />
            </button>
          )}
          <button type="button" className="icon-btn" onClick={onClose} title="收起清单">
            <X size={15} />
          </button>
        </div>
      </div>

      <div className="drawer-body">
        {checklist.warnings.length > 0 && (
          <div
            style={{
              padding: "10px 12px",
              borderRadius: 8,
              background: "var(--amber-soft)",
              border: "1px solid #fcd34d",
              display: "flex",
              flexDirection: "column",
              gap: 6,
            }}
          >
            <div
              style={{
                fontSize: 12.5,
                fontWeight: 600,
                color: "var(--amber)",
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <AlertTriangle size={14} />
              <span>规则检查发现 {checklist.warnings.length} 项待补全</span>
            </div>
            {checklist.warnings.map((w, i) => (
              <div
                key={`${w.code}-${i}`}
                style={{ fontSize: 12, color: w.severity === "error" ? "var(--danger)" : "var(--amber)", lineHeight: 1.45 }}
              >
                • {w.message}
              </div>
            ))}
          </div>
        )}

        {checklist.items.length === 0 ? (
          <div style={{ padding: 20, textAlign: "center", color: "var(--ink-muted)" }}>
            暂无可生成的交互验收项。请确认流程已声明入口和交互规则。
          </div>
        ) : (
          checklist.items.map((item) => {
            const checked = Boolean(checkedIds[item.id]);
            return (
              <div
                key={item.id}
                className={`check-row ${checked ? "checked" : ""}`}
                onClick={() => onToggleCheck(item.id)}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => {}}
                  style={{ marginTop: 3, accentColor: "#15803d", cursor: "pointer" }}
                />
                <div style={{ flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
                    <span className="kind-chip">{CATEGORY_LABEL[item.category] ?? item.category}</span>
                    {item.screens[0] && (
                      <button
                        type="button"
                        className="mono"
                        style={{
                          border: "none",
                          background: "transparent",
                          color: "var(--accent)",
                          fontSize: 11,
                          padding: 0,
                          cursor: "pointer",
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onJumpScreen(item.screens[0]);
                        }}
                      >
                        #{item.screens[0]}
                      </button>
                    )}
                  </div>
                  <div className="check-text">{item.text}</div>
                </div>
              </div>
            );
          })
        )}

        <div
          style={{
            marginTop: 6,
            padding: "8px 10px",
            borderRadius: 6,
            background: "var(--bg-subtle)",
            border: "1px solid var(--border)",
            fontSize: 11.5,
            color: "var(--ink-muted)",
            lineHeight: 1.5,
          }}
        >
          清单表达交互预期，Agent 可通过 <span className="mono">tapux_read(mode="checks")</span> 直接读取；真实请求与服务端行为需在代码实现后验证。
        </div>
      </div>
    </aside>
  );
};
