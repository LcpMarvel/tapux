import React, { useState } from "react";
import { Check, CheckCircle2, Copy, Download, Plug, X } from "lucide-react";
import type { UserContext } from "../../../packages/core/src/types.ts";
import type {
  AgentClient,
  AgentInstallResult,
  ClientSetupSnippet,
} from "../../../packages/mcp/src/setup.ts";

interface McpSetupModalProps {
  bridgePort: number;
  snippets: ClientSetupSnippet[];
  context: UserContext;
  onCopy: (text: string) => Promise<boolean>;
  onInstallAgent?: (client: AgentClient) => Promise<AgentInstallResult>;
  onClose: () => void;
}

export const McpSetupModal: React.FC<McpSetupModalProps> = ({
  bridgePort,
  snippets,
  context,
  onCopy,
  onInstallAgent,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<AgentClient>(snippets[0]?.client ?? "claude");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  const [installFeedback, setInstallFeedback] = useState<AgentInstallResult | null>(null);

  const selected = snippets.find((s) => s.client === activeTab) ?? snippets[0];
  const usingBinary = Boolean(selected?.usingBinary);

  const handleCopy = async (id: string, text: string) => {
    const ok = await onCopy(text);
    if (ok) {
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    }
  };

  const handleInstall = async (client: AgentClient) => {
    if (!onInstallAgent || installing) return;
    setInstalling(true);
    setInstallFeedback(null);
    try {
      const res = await onInstallAgent(client);
      setInstallFeedback(res);
    } catch (err: any) {
      setInstallFeedback({
        ok: false,
        client,
        configPath: selected?.configPath ?? "",
        message: `写入失败：${String(err?.message ?? err)}`,
      });
    } finally {
      setInstalling(false);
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
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontWeight: 600, fontSize: 14.5 }}>MCP 连接与客户端配置</span>
                {snippets.length > 0 && (
                  <span
                    className="badge"
                    style={{
                      fontSize: 10.5,
                      padding: "2px 7px",
                      borderRadius: 999,
                      background: usingBinary ? "var(--emerald-soft)" : "#eff6ff",
                      color: usingBinary ? "var(--emerald)" : "#1d4ed8",
                      border: `1px solid ${usingBinary ? "#86efac" : "#bfdbfe"}`,
                      fontWeight: 500,
                    }}
                  >
                    {usingBinary ? "独立二进制 · 免 Bun 运行时" : "Bun 开发模式"}
                  </span>
                )}
              </div>
              <div style={{ fontSize: 12, color: "var(--ink-muted)", marginTop: 2 }}>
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
              <div className="sim-chip-row" style={{ marginBottom: 10 }}>
                {snippets.map((s) => (
                  <button
                    key={s.client}
                    type="button"
                    className={`sim-chip ${selected?.client === s.client ? "active" : ""}`}
                    style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
                    onClick={() => {
                      setActiveTab(s.client);
                      setInstallFeedback(null);
                    }}
                  >
                    <span>{s.label}</span>
                    {s.installed && (
                      <span
                        title="已检测到 tapux MCP 配置"
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          fontSize: 10.5,
                          color: selected?.client === s.client ? "#bbf7d0" : "#15803d",
                          fontWeight: 600,
                        }}
                      >
                        ✓
                      </span>
                    )}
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
                      gap: 8,
                      marginBottom: 8,
                      fontSize: 12,
                      color: "var(--ink-muted)",
                      flexWrap: "wrap",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                      <span className="mono" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                        {selected.configPath}
                      </span>
                      <span
                        style={{
                          fontSize: 11,
                          padding: "1px 6px",
                          borderRadius: 999,
                          background: selected.installed ? "var(--emerald-soft)" : "#f3f4f6",
                          color: selected.installed ? "var(--emerald)" : "var(--ink-muted)",
                          border: `1px solid ${selected.installed ? "#86efac" : "var(--border)"}`,
                          flexShrink: 0,
                        }}
                      >
                        {selected.installed ? "已配置" : "未配置"}
                      </span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      {onInstallAgent && selected.available !== false && (
                        <button
                          type="button"
                          className="icon-btn bordered"
                          style={{
                            background: "#eff6ff",
                            borderColor: "#bfdbfe",
                            color: "#1d4ed8",
                            fontWeight: 500,
                          }}
                          disabled={installing}
                          onClick={() => handleInstall(selected.client)}
                        >
                          {selected.installed ? <CheckCircle2 size={13} /> : <Download size={13} />}
                          <span>
                            {installing
                              ? "写入中…"
                              : selected.installed
                                ? "重新写入本机配置"
                                : "一键写入本机配置"}
                          </span>
                        </button>
                      )}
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
                  </div>

                  {installFeedback && (
                    <div
                      style={{
                        marginBottom: 8,
                        padding: "7px 10px",
                        borderRadius: 8,
                        fontSize: 12,
                        background: installFeedback.ok ? "var(--emerald-soft)" : "#fef2f2",
                        border: `1px solid ${installFeedback.ok ? "#86efac" : "#fecaca"}`,
                        color: installFeedback.ok ? "var(--emerald)" : "#b91c1c",
                      }}
                    >
                      <div>{installFeedback.message}</div>
                      {installFeedback.backupPath && (
                        <div className="mono" style={{ fontSize: 11, opacity: 0.85, marginTop: 2 }}>
                          已自动备份原配置：{installFeedback.backupPath}
                        </div>
                      )}
                    </div>
                  )}

                  {selected.available === false && (
                    <div
                      style={{
                        marginBottom: 8,
                        padding: "7px 10px",
                        borderRadius: 8,
                        fontSize: 12,
                        background: "#fef2f2",
                        border: "1px solid #fecaca",
                        color: "#b91c1c",
                      }}
                    >
                      {selected.error ?? "未找到可用的 tapux-mcp 可执行文件，请重新安装或构建独立二进制。"}
                    </div>
                  )}

                  {!onInstallAgent && selected.available !== false && (
                    <div
                      style={{
                        marginBottom: 8,
                        padding: "6px 10px",
                        borderRadius: 8,
                        fontSize: 11.5,
                        background: "var(--bg-subtle)",
                        border: "1px solid var(--border)",
                        color: "var(--ink-muted)",
                      }}
                    >
                      当前为浏览器预览模式，为保障本机配置安全已隐藏一键写入入口；请复制下方配置或在 TapUX 桌面应用内一键接入。
                    </div>
                  )}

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
