import React, { useState } from "react";
import { Check, Copy, Plug, X } from "lucide-react";
import type { UserContext } from "../../../packages/core/src/types.ts";
import type { ClientSetupSnippet } from "../../../packages/mcp/src/setup.ts";

interface McpSetupModalProps {
  bridgePort: number;
  snippets: ClientSetupSnippet[];
  context: UserContext;
  onCopy: (text: string) => Promise<boolean>;
  onClose: () => void;
}

export const McpSetupModal: React.FC<McpSetupModalProps> = ({
  bridgePort,
  snippets,
  context,
  onCopy,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState(snippets[0]?.client ?? "claude");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const selected = snippets.find((s) => s.client === activeTab) ?? snippets[0];

  const handleCopy = async (id: string, text: string) => {
    const ok = await onCopy(text);
    if (ok) {
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="MCP 连接与客户端配置"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Plug size={16} color="#2563eb" />
            <div>
              <div style={{ fontWeight: 600, fontSize: 14.5 }}>MCP 连接与客户端配置</div>
              <div style={{ fontSize: 12, color: "var(--ink-muted)" }}>
                {bridgePort > 0
                  ? `本机实时桥接已监听 127.0.0.1:${bridgePort} · 支持「这里」精准定位与热更新`
                  : "配置 Coding Agent 客户端接入 tapux-mcp"}
              </div>
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </div>

        <div className="drawer-body" style={{ gap: 14 }}>
          <div>
            <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 6 }}>
              当前暴露给 Agent 的「这里」定位上下文（仅位置，不含演练输入值）
            </div>
            <pre className="code-block">{JSON.stringify(context, null, 2)}</pre>
          </div>

          {snippets.length > 0 && (
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8 }}>
                一键接入 Coding Agent（暴露 tapux_guide / tapux_read / tapux_write / tapux_shot）
              </div>
              <div className="sim-chip-row" style={{ marginBottom: 8 }}>
                {snippets.map((s) => (
                  <button
                    key={s.client}
                    type="button"
                    className={`sim-chip ${selected?.client === s.client ? "active" : ""}`}
                    onClick={() => setActiveTab(s.client)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              {selected && (
                <div>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      marginBottom: 6,
                      fontSize: 12,
                      color: "var(--ink-muted)",
                    }}
                  >
                    <span className="mono">{selected.configPath}</span>
                    <button
                      type="button"
                      className="icon-btn bordered"
                      onClick={() => handleCopy(selected.client, selected.snippet)}
                    >
                      {copiedId === selected.client ? (
                        <Check size={13} color="#15803d" />
                      ) : (
                        <Copy size={13} />
                      )}
                      <span>{copiedId === selected.client ? "已复制" : "复制配置"}</span>
                    </button>
                  </div>
                  <pre className="code-block">{selected.snippet}</pre>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
