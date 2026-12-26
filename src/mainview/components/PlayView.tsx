import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  GitBranch,
  RotateCcw,
  Search,
  ShieldCheck,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import {
  buildTableRowParams,
  evalEnabledWhen,
  evalVisibleWhen,
  formatFieldCondition,
  getActiveSurface,
  interpolateTemplate,
  type PlayState,
  type ResolvedControl,
  type ResolvedGraph,
  type ResolvedScreen,
  type UserContext,
} from "../../../packages/core/src/index.ts";

interface PlayViewProps {
  graph: ResolvedGraph;
  playState: PlayState;
  context: UserContext;
  onFieldChange: (baseScreenId: string, controlId: string, value: string | boolean) => void;
  onScrollChange: (isOverlay: boolean, index: number, scrollTop: number) => void;
  onTriggerControl: (
    controlId: string,
    branchCondition?: string,
    runtimeParams?: Record<string, string>,
  ) => void;
  onSimulateResult: (resultName: string, branchCondition?: string) => void;
  onBack: () => void;
  onCloseOverlay: () => void;
  onJumpState: (screenId: string) => void;
  onReset: () => void;
  onDismissNotice: () => void;
}

function isInteractiveControl(ctrl: ResolvedControl, hasRule: boolean): boolean {
  return (
    ctrl.type === "button" ||
    ctrl.type === "input" ||
    ctrl.type === "textarea" ||
    ctrl.type === "searchbar" ||
    ctrl.type === "select" ||
    ctrl.type === "radio" ||
    ctrl.type === "switch" ||
    ctrl.type === "checkbox" ||
    ctrl.type === "tabs" ||
    ctrl.type === "chips" ||
    ctrl.type === "item" ||
    ctrl.type === "tile" ||
    ctrl.type === "upload" ||
    ((ctrl.type === "table" || ctrl.type === "card" || ctrl.type === "avatar") && hasRule)
  );
}

interface SurfaceBodyProps {
  screen: ResolvedScreen;
  values: Record<string, string | boolean>;
  validationErrors: Record<string, string>;
  params?: Record<string, string>;
  hotspotActive: boolean;
  isTopActive: boolean;
  scrollTop: number;
  selectedBranchByControl: Record<string, string>;
  onScroll: (top: number) => void;
  onFieldChange: (baseScreenId: string, controlId: string, value: string | boolean) => void;
  onTriggerControl: (
    controlId: string,
    branchCondition?: string,
    runtimeParams?: Record<string, string>,
  ) => void;
  onBlankClick: () => void;
}

const SurfaceBody: React.FC<SurfaceBodyProps> = ({
  screen,
  values,
  validationErrors,
  params,
  hotspotActive,
  isTopActive,
  scrollTop,
  selectedBranchByControl,
  onScroll,
  onFieldChange,
  onTriggerControl,
  onBlankClick,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (scrollRef.current && Math.abs(scrollRef.current.scrollTop - scrollTop) > 2) {
      scrollRef.current.scrollTop = scrollTop;
    }
  }, [screen.id, scrollTop]);

  const handleContainerClick = (e: React.MouseEvent) => {
    if (!isTopActive) return;
    if ((e.target as HTMLElement).closest("[data-interactive='true']")) return;
    onBlankClick();
  };

  const topDockControls = useMemo(
    () =>
      screen.controls.filter(
        (c) => c.dock === "top" && evalVisibleWhen(c.visibleWhen, values, screen.baseScreenId),
      ),
    [screen.controls, values, screen.baseScreenId],
  );

  const bodyControls = useMemo(
    () =>
      screen.controls.filter(
        (c) =>
          c.dock !== "bottom" &&
          c.dock !== "top" &&
          c.dock !== "footer" &&
          evalVisibleWhen(c.visibleWhen, values, screen.baseScreenId),
      ),
    [screen.controls, values, screen.baseScreenId],
  );

  const footerDockControls = useMemo(
    () =>
      screen.controls.filter(
        (c) => c.dock === "footer" && evalVisibleWhen(c.visibleWhen, values, screen.baseScreenId),
      ),
    [screen.controls, values, screen.baseScreenId],
  );

  const renderControl = (rawCtrl: ResolvedControl): React.ReactNode => {
    const ctrl: ResolvedControl = {
      ...rawCtrl,
      label: interpolateTemplate(rawCtrl.label, params),
      ...(rawCtrl.subtitle ? { subtitle: interpolateTemplate(rawCtrl.subtitle, params) } : {}),
      ...(rawCtrl.placeholder ? { placeholder: interpolateTemplate(rawCtrl.placeholder, params) } : {}),
      ...(rawCtrl.badge ? { badge: interpolateTemplate(rawCtrl.badge, params) } : {}),
      ...(rawCtrl.options ? { options: rawCtrl.options.map((o) => interpolateTemplate(o, params)) } : {}),
    };
    const key = `${screen.baseScreenId}.${ctrl.id}`;
    const val = values[key];
    const fieldError = validationErrors[key];
    const waitingDisabled = ctrl.effectiveDisabled;
    const conditionMet = evalEnabledWhen(ctrl.enabledWhen, values, screen.baseScreenId);
    const disabled = waitingDisabled || !conditionMet;
    const hasRule = Boolean(ctrl.action) || screen.rules.some((r) => r.controlId === ctrl.id);
    const pulse = hotspotActive && isTopActive && isInteractiveControl(ctrl, hasRule) && !disabled;
    const pulseCls = pulse ? "hotspot-pulse" : "";

    switch (ctrl.type) {
      case "heading":
        return (
          <h2
            key={ctrl.id}
            className={`wf-heading ${ctrl.size === "sm" || ctrl.group?.kind === "bar" ? "sm" : ""}`}
          >
            {ctrl.label}
          </h2>
        );

      case "text":
        if (ctrl.tone === "error" || ctrl.tone === "warning" || ctrl.tone === "success") {
          return (
            <div key={ctrl.id} className={`wf-callout ${ctrl.tone}`}>
              {ctrl.label}
            </div>
          );
        }
        return (
          <p key={ctrl.id} className={`wf-text ${ctrl.tone === "muted" ? "muted" : ""}`}>
            {ctrl.label}
          </p>
        );

      case "badge":
        return (
          <span key={ctrl.id} className="wf-badge">
            {ctrl.label}
          </span>
        );

      case "divider":
        return <hr key={ctrl.id} style={{ border: "none", borderTop: "1px solid var(--border)", margin: "2px 0" }} />;

      case "button": {
        const isCompact = ctrl.size === "sm" || ctrl.group?.kind === "bar";
        const variantCls = disabled
          ? "disabled-btn"
          : ctrl.variant ?? (!isCompact && hasRule ? "primary" : "secondary");
        const condHint = !waitingDisabled && !conditionMet && ctrl.enabledWhen
          ? `需满足条件：${formatFieldCondition(ctrl.enabledWhen)}`
          : undefined;
        return (
          <button
            key={ctrl.id}
            type="button"
            data-interactive="true"
            aria-disabled={disabled}
            title={condHint}
            className={`wf-btn ${variantCls} ${isCompact ? "sm" : ""} ${pulseCls}`}
            onClick={(e) => {
              e.stopPropagation();
              onTriggerControl(ctrl.id, selectedBranchByControl[ctrl.id]);
            }}
          >
            {ctrl.label}
            {waitingDisabled && !isCompact ? "（处理中）" : ""}
          </button>
        );
      }

      case "select":
      case "radio": {
        const opts = ctrl.options ?? [];
        const currentVal = typeof val === "string" ? val : String(ctrl.defaultValue ?? opts[0] ?? "");
        const compactGrid4 = opts.length >= 6 && opts.length <= 8 && opts.every((o) => o.length <= 5);
        return (
          <div key={ctrl.id} className="wf-field" data-interactive="true">
            <span className="wf-field-label">{ctrl.label}</span>
            <div
              className={`wf-options-grid ${pulseCls}`}
              style={{
                borderRadius: 8,
                ...(compactGrid4 ? { gridTemplateColumns: "repeat(4, minmax(0, 1fr))" } : {}),
              }}
            >
              {opts.map((opt) => {
                const selected = currentVal === opt;
                return (
                  <button
                    key={opt}
                    type="button"
                    disabled={disabled}
                    aria-pressed={selected}
                    className={`wf-option-pill ${selected ? "selected" : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onFieldChange(screen.baseScreenId, ctrl.id, opt);
                      if (hasRule) {
                        onTriggerControl(ctrl.id, selectedBranchByControl[ctrl.id]);
                      }
                    }}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>
          </div>
        );
      }

      case "tabs": {
        const opts = ctrl.options ?? [];
        const currentVal = typeof val === "string" ? val : String(ctrl.defaultValue ?? opts[0] ?? "");
        const hasCustomLabel = Boolean(ctrl.label && ctrl.label !== ctrl.id);
        const isMultiRow = opts.length > 4;
        return (
          <div key={ctrl.id} className="wf-field" data-interactive="true">
            {hasCustomLabel && <span className="wf-field-label">{ctrl.label}</span>}
            <div
              className={`segmented ${pulseCls}`}
              style={
                isMultiRow
                  ? {
                      width: "100%",
                      display: "grid",
                      gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
                      gap: 3,
                    }
                  : { width: "100%", justifyContent: "space-between" }
              }
            >
              {opts.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  disabled={disabled}
                  aria-pressed={currentVal === opt}
                  className={`segmented-btn ${currentVal === opt ? "active" : ""}`}
                  style={{ flex: 1, justifyContent: "center", padding: "0 6px" }}
                  onClick={(e) => {
                    e.stopPropagation();
                    onFieldChange(screen.baseScreenId, ctrl.id, opt);
                    if (hasRule) onTriggerControl(ctrl.id, selectedBranchByControl[ctrl.id]);
                  }}
                >
                  {opt}
                </button>
              ))}
            </div>
          </div>
        );
      }

      case "input":
        return (
          <label key={ctrl.id} className="wf-field" data-interactive="true">
            <span className="wf-field-label">
              {ctrl.label}
              {ctrl.required ? " *" : ""}
            </span>
            <input
              type="text"
              disabled={disabled}
              className={`wf-input ${pulseCls}`}
              style={fieldError ? { borderColor: "var(--danger)" } : undefined}
              value={typeof val === "string" ? val : ""}
              placeholder={ctrl.placeholder ?? `输入${ctrl.label}...`}
              onChange={(e) => onFieldChange(screen.baseScreenId, ctrl.id, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && hasRule) {
                  onTriggerControl(ctrl.id, selectedBranchByControl[ctrl.id]);
                }
              }}
            />
            {fieldError && (
              <span style={{ fontSize: 11.5, color: "var(--danger)" }}>{fieldError}</span>
            )}
          </label>
        );

      case "searchbar": {
        const isTrigger =
          Boolean(ctrl.action) &&
          !(ctrl.action?.branches && ctrl.action.branches.length > 0) &&
          ctrl.action!.steps.some((s) => s.type === "navigate" || s.type === "open");
        if (isTrigger) {
          return (
            <button
              key={ctrl.id}
              type="button"
              data-interactive="true"
              disabled={disabled}
              className={`wf-searchbar-trigger ${pulseCls}`}
              onClick={(e) => {
                e.stopPropagation();
                onTriggerControl(ctrl.id, selectedBranchByControl[ctrl.id]);
              }}
            >
              <Search size={14} color="#64748b" style={{ flexShrink: 0 }} />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {ctrl.placeholder ?? ctrl.label ?? "搜索..."}
              </span>
            </button>
          );
        }
        const strVal = typeof val === "string" ? val : "";
        return (
          <div
            key={ctrl.id}
            data-interactive="true"
            className={`wf-searchbar ${pulseCls}`}
            onClick={(e) => e.stopPropagation()}
          >
            <input
              type="text"
              disabled={disabled}
              value={strVal}
              placeholder={ctrl.placeholder ?? ctrl.label ?? "搜索..."}
              onChange={(e) => onFieldChange(screen.baseScreenId, ctrl.id, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && hasRule) {
                  onTriggerControl(ctrl.id, selectedBranchByControl[ctrl.id]);
                }
              }}
            />
            {strVal && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => onFieldChange(screen.baseScreenId, ctrl.id, "")}
                style={{ border: "none", background: "transparent", color: "#94a3b8", cursor: "pointer", padding: 4 }}
              >
                <X size={13} />
              </button>
            )}
            <button
              type="button"
              disabled={disabled}
              className="wf-searchbar-go"
              onClick={() => {
                if (hasRule) onTriggerControl(ctrl.id, selectedBranchByControl[ctrl.id]);
              }}
            >
              搜索
            </button>
          </div>
        );
      }

      case "textarea":
        return (
          <label key={ctrl.id} className="wf-field" data-interactive="true">
            <span className="wf-field-label">
              {ctrl.label}
              {ctrl.required ? " *" : ""}
            </span>
            <textarea
              rows={3}
              disabled={disabled}
              className={`wf-textarea ${pulseCls}`}
              style={fieldError ? { borderColor: "var(--danger)" } : undefined}
              value={typeof val === "string" ? val : ""}
              placeholder={ctrl.placeholder ?? `输入${ctrl.label}...`}
              onChange={(e) => onFieldChange(screen.baseScreenId, ctrl.id, e.target.value)}
            />
            {fieldError && (
              <span style={{ fontSize: 11.5, color: "var(--danger)" }}>{fieldError}</span>
            )}
          </label>
        );

      case "switch":
      case "checkbox": {
        const checked = Boolean(val);
        return (
          <div key={ctrl.id} className="wf-field" data-interactive="true">
            <label
              className={`wf-toggle-row ${pulseCls}`}
              style={fieldError ? { borderColor: "var(--danger)" } : undefined}
              onClick={(e) => e.stopPropagation()}
            >
              <span style={{ fontSize: 13.5, fontWeight: 500 }}>
                {ctrl.label}
                {ctrl.required ? " *" : ""}
              </span>
              <input
                type="checkbox"
                disabled={disabled}
                checked={checked}
                style={{ width: 17, height: 17, accentColor: "#2563eb", cursor: disabled ? "not-allowed" : "pointer" }}
                onChange={(e) => {
                  onFieldChange(screen.baseScreenId, ctrl.id, e.target.checked);
                  if (hasRule) onTriggerControl(ctrl.id, selectedBranchByControl[ctrl.id]);
                }}
              />
            </label>
            {fieldError && (
              <span style={{ fontSize: 11.5, color: "var(--danger)" }}>{fieldError}</span>
            )}
          </div>
        );
      }

      case "card":
        if (hasRule) {
          return (
            <button
              key={ctrl.id}
              type="button"
              data-interactive="true"
              disabled={disabled}
              className={`wf-card clickable ${pulseCls}`}
              onClick={(e) => {
                e.stopPropagation();
                onTriggerControl(ctrl.id, selectedBranchByControl[ctrl.id]);
              }}
            >
              <div style={{ fontWeight: 600, fontSize: 14 }}>{ctrl.label}</div>
              {ctrl.subtitle && (
                <div style={{ fontSize: 12.5, color: "var(--ink-muted)", marginTop: 4 }}>
                  {ctrl.subtitle}
                </div>
              )}
            </button>
          );
        }
        return (
          <div key={ctrl.id} className="wf-card">
            <div style={{ fontWeight: 600, fontSize: 14 }}>{ctrl.label}</div>
            {ctrl.subtitle && (
              <div style={{ fontSize: 12.5, color: "var(--ink-muted)", marginTop: 4 }}>
                {ctrl.subtitle}
              </div>
            )}
          </div>
        );

      case "tile":
        return (
          <button
            key={ctrl.id}
            type="button"
            data-interactive="true"
            disabled={disabled}
            className={`wf-tile ${ctrl.tone && ctrl.tone !== "default" ? ctrl.tone : ""} ${pulseCls}`}
            onClick={(e) => {
              e.stopPropagation();
              if (hasRule) {
                onTriggerControl(ctrl.id, selectedBranchByControl[ctrl.id]);
              }
            }}
          >
            {ctrl.badge && <span className="wf-tile-badge">{ctrl.badge}</span>}
            {ctrl.subtitle && <span className="wf-tile-sub">{ctrl.subtitle}</span>}
            <span className="wf-tile-main">{ctrl.label}</span>
          </button>
        );

      case "list":
        return (
          <div key={ctrl.id} className="wf-field">
            <span className="wf-field-label">{ctrl.label}</span>
            <div className="wf-card" style={{ padding: 0, overflow: "hidden" }}>
              {(ctrl.options ?? []).map((item, idx) => (
                <div
                  key={item}
                  style={{
                    padding: "10px 12px",
                    fontSize: 13,
                    borderTop: idx > 0 ? "1px solid var(--border)" : "none",
                  }}
                >
                  {item}
                </div>
              ))}
            </div>
          </div>
        );

      case "table": {
        const cols = ctrl.options && ctrl.options.length > 0 ? ctrl.options : ["名称", "状态"];
        const rows = ctrl.rows && ctrl.rows.length > 0 ? ctrl.rows : [cols.map(() => "—")];
        const clickable = hasRule && !disabled;
        return (
          <div key={ctrl.id} className="wf-field" data-interactive={clickable ? "true" : undefined}>
            {ctrl.label && ctrl.label !== ctrl.id && <span className="wf-field-label">{ctrl.label}</span>}
            <div className={`wf-table-wrap ${pulseCls}`}>
              <table className="wf-table">
                <thead>
                  <tr>
                    {cols.map((col, idx) => (
                      <th key={idx}>{col}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, rIdx) => (
                    <tr
                      key={rIdx}
                      className={clickable ? "clickable" : ""}
                      onClick={(e) => {
                        if (!clickable) return;
                        e.stopPropagation();
                        onTriggerControl(
                          ctrl.id,
                          selectedBranchByControl[ctrl.id],
                          buildTableRowParams(cols, row, rIdx),
                        );
                      }}
                    >
                      {cols.map((_c, cIdx) => (
                        <td key={cIdx}>{row[cIdx] ?? ""}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      }

      case "stepper": {
        const steps = ctrl.options ?? [];
        const activeIdx = Math.max(0, steps.indexOf(String(ctrl.defaultValue ?? steps[0] ?? "")));
        return (
          <div key={ctrl.id} className="wf-stepper">
            {steps.map((st, idx) => (
              <span key={st} className={`wf-step-item ${idx <= activeIdx ? "active" : ""}`}>
                <span className="wf-step-num">{idx + 1}</span>
                <span>{st}</span>
              </span>
            ))}
          </div>
        );
      }

      case "stat":
        return (
          <div key={ctrl.id} className="wf-stat">
            <div className="wf-stat-label">{ctrl.label}</div>
            <div className={`wf-stat-value ${ctrl.tone && ctrl.tone !== "default" ? ctrl.tone : ""}`}>
              {ctrl.subtitle ?? "—"}
            </div>
          </div>
        );

      case "empty":
        return (
          <div key={ctrl.id} className="wf-empty">
            <div style={{ fontWeight: 600, fontSize: 14, color: "var(--ink-secondary)" }}>{ctrl.label}</div>
            {ctrl.subtitle && (
              <div style={{ fontSize: 12.5, color: "var(--ink-muted)", marginTop: 4 }}>{ctrl.subtitle}</div>
            )}
          </div>
        );

      case "item": {
        const navStep = ctrl.action?.steps.find((s) => s.type === "navigate");
        const isLeftNavActive =
          ctrl.group?.slot === "left" &&
          navStep?.type === "navigate" &&
          navStep.target === screen.baseScreenId;
        return (
          <button
            key={ctrl.id}
            type="button"
            data-interactive="true"
            disabled={disabled}
            aria-current={isLeftNavActive ? "page" : undefined}
            className={`wf-item-btn ${isLeftNavActive ? "nav-active" : ""} ${pulseCls}`}
            onClick={(e) => {
              e.stopPropagation();
              if (!isLeftNavActive) {
                onTriggerControl(ctrl.id, selectedBranchByControl[ctrl.id]);
              }
            }}
          >
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {ctrl.label}
              </div>
              {ctrl.subtitle && (
                <div
                  style={{
                    fontSize: 11.5,
                    color: "var(--ink-muted)",
                    marginTop: 2,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {ctrl.subtitle}
                </div>
              )}
            </div>
            <div style={{ display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
              {ctrl.badge && (
                <span style={{ fontSize: 11.5, color: "var(--ink-muted)", fontWeight: 500 }}>
                  {ctrl.badge}
                </span>
              )}
              <ChevronRight
                size={15}
                color={isLeftNavActive ? "#2563eb" : "#94a3b8"}
                style={{ flexShrink: 0 }}
              />
            </div>
          </button>
        );
      }

      case "chips": {
        const opts = ctrl.options ?? [];
        const hasCustomLabel = Boolean(ctrl.label && ctrl.label !== ctrl.id);
        const rawCur = typeof val === "string" ? val : String(ctrl.defaultValue ?? opts[0] ?? "");
        const selectedSet = new Set(ctrl.multi ? rawCur.split(",").filter(Boolean) : [rawCur]);
        return (
          <div key={ctrl.id} className="wf-field" data-interactive="true">
            {hasCustomLabel && <span className="wf-field-label">{ctrl.label}</span>}
            <div className={`wf-chips ${pulseCls}`}>
              {opts.map((opt) => {
                const selected = selectedSet.has(opt);
                return (
                  <button
                    key={opt}
                    type="button"
                    disabled={disabled}
                    aria-pressed={selected}
                    className={`wf-chip ${selected ? "selected" : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (ctrl.multi) {
                        const nxt = new Set(selectedSet);
                        if (nxt.has(opt)) nxt.delete(opt);
                        else nxt.add(opt);
                        onFieldChange(screen.baseScreenId, ctrl.id, Array.from(nxt).join(","));
                      } else {
                        onFieldChange(screen.baseScreenId, ctrl.id, opt);
                      }
                      if (hasRule) {
                        onTriggerControl(ctrl.id, selectedBranchByControl[ctrl.id]);
                      }
                    }}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>
          </div>
        );
      }

      case "progress": {
        const pct = Math.max(0, Math.min(100, ctrl.value ?? 50));
        return (
          <div key={ctrl.id} className="wf-progress">
            <div className="wf-progress-head">
              <span style={{ color: "var(--ink-secondary)", fontWeight: 500 }}>{ctrl.label}</span>
              <span className={`tabular wf-progress-pct ${ctrl.tone && ctrl.tone !== "default" ? ctrl.tone : ""}`}>
                {pct}%
              </span>
            </div>
            <div className="wf-progress-track">
              <div
                className={`wf-progress-fill ${ctrl.tone && ctrl.tone !== "default" ? ctrl.tone : ""}`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      }

      case "chart": {
        const kind = ctrl.chartType ?? "line";
        return (
          <div key={ctrl.id} className="wf-chart" style={ctrl.height ? { minHeight: ctrl.height } : undefined}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-secondary)" }}>{ctrl.label}</span>
              <span className="mono" style={{ fontSize: 10.5, color: "var(--ink-muted)" }}>
                {kind}
              </span>
            </div>
            {kind === "bar" ? (
              <svg viewBox="0 0 260 88" width="100%" height="88" aria-label={ctrl.label}>
                <line x1="8" y1="80" x2="252" y2="80" stroke="#e2e8f0" />
                <rect x="16" y="46" width="26" height="34" rx="4" fill="#cbd5e1" />
                <rect x="56" y="26" width="26" height="54" rx="4" fill="#cbd5e1" />
                <rect x="96" y="36" width="26" height="44" rx="4" fill="#cbd5e1" />
                <rect x="136" y="16" width="26" height="64" rx="4" fill="#cbd5e1" />
                <rect x="176" y="30" width="26" height="50" rx="4" fill="#cbd5e1" />
                <rect x="216" y="10" width="26" height="70" rx="4" fill="#2563eb" />
              </svg>
            ) : kind === "pie" ? (
              <svg viewBox="0 0 260 88" width="100%" height="88" aria-label={ctrl.label}>
                <circle cx="56" cy="44" r="30" fill="none" stroke="#e2e8f0" strokeWidth="11" />
                <circle
                  cx="56"
                  cy="44"
                  r="30"
                  fill="none"
                  stroke="#2563eb"
                  strokeWidth="11"
                  strokeDasharray="102 188"
                  transform="rotate(-90 56 44)"
                />
                <text x="112" y="36" fontSize="11.5" fill="#334155">● 主项 54%</text>
                <text x="112" y="54" fontSize="11.5" fill="#64748b">● 次项 31%</text>
                <text x="112" y="72" fontSize="11.5" fill="#94a3b8">● 其它 15%</text>
              </svg>
            ) : (
              <svg viewBox="0 0 260 88" width="100%" height="88" aria-label={ctrl.label}>
                <line x1="8" y1="24" x2="252" y2="24" stroke="#f1f5f9" />
                <line x1="8" y1="52" x2="252" y2="52" stroke="#f1f5f9" />
                <line x1="8" y1="80" x2="252" y2="80" stroke="#cbd5e1" />
                <polyline
                  points="14,62 60,46 106,52 152,28 198,35 244,14"
                  fill="none"
                  stroke="#2563eb"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {[
                  [14, 62],
                  [60, 46],
                  [106, 52],
                  [152, 28],
                  [198, 35],
                  [244, 14],
                ].map(([cx, cy], idx) => (
                  <circle key={idx} cx={cx} cy={cy} r="3.2" fill="#ffffff" stroke="#2563eb" strokeWidth="2" />
                ))}
              </svg>
            )}
          </div>
        );
      }

      case "upload": {
        const pickedName = typeof val === "string" && val.length > 0 ? val : "";
        return (
          <button
            key={ctrl.id}
            type="button"
            data-interactive="true"
            disabled={disabled}
            className={`wf-upload ${pickedName ? "picked" : ""} ${pulseCls}`}
            onClick={(e) => {
              e.stopPropagation();
              onFieldChange(screen.baseScreenId, ctrl.id, pickedName ? "" : "示例文件.pdf");
              if (hasRule) {
                onTriggerControl(ctrl.id, selectedBranchByControl[ctrl.id]);
              }
            }}
          >
            <Upload size={16} color={pickedName ? "#15803d" : "#64748b"} />
            <div style={{ fontWeight: 600, fontSize: 13 }}>
              {pickedName ? `已选择：${pickedName}（点击替换）` : ctrl.label}
            </div>
            {ctrl.subtitle && (
              <div style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>{ctrl.subtitle}</div>
            )}
          </button>
        );
      }

      case "bubble": {
        const isUser = ctrl.role === "user";
        return (
          <div key={ctrl.id} className={`wf-bubble-row ${isUser ? "user" : "ai"}`}>
            <div className={`wf-bubble ${isUser ? "user" : "ai"}`}>{ctrl.label}</div>
          </div>
        );
      }

      case "avatar": {
        const initial = Array.from(ctrl.label.trim())[0] ?? "U";
        const inner = (
          <>
            <span className="wf-avatar-circle">{initial}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 13.5, color: "var(--ink-primary)" }}>{ctrl.label}</div>
              {ctrl.subtitle && (
                <div style={{ fontSize: 11.5, color: "var(--ink-muted)", marginTop: 2 }}>{ctrl.subtitle}</div>
              )}
            </div>
            {ctrl.badge && <span className="wf-badge">{ctrl.badge}</span>}
          </>
        );
        if (hasRule) {
          return (
            <button
              key={ctrl.id}
              type="button"
              data-interactive="true"
              disabled={disabled}
              className={`wf-avatar clickable ${pulseCls}`}
              onClick={(e) => {
                e.stopPropagation();
                onTriggerControl(ctrl.id, selectedBranchByControl[ctrl.id]);
              }}
            >
              {inner}
            </button>
          );
        }
        return (
          <div key={ctrl.id} className="wf-avatar">
            {inner}
          </div>
        );
      }

      case "breadcrumb": {
        const crumbs = ctrl.options && ctrl.options.length > 0 ? ctrl.options : [ctrl.label];
        return (
          <nav key={ctrl.id} className="wf-breadcrumb" aria-label="面包屑">
            {crumbs.map((c, idx) => (
              <React.Fragment key={`${c}-${idx}`}>
                {idx > 0 && <span style={{ color: "var(--border-strong)" }}>/</span>}
                <span className={idx === crumbs.length - 1 ? "current" : ""}>{c}</span>
              </React.Fragment>
            ))}
          </nav>
        );
      }

      case "image":
        return (
          <div key={ctrl.id} className="wf-image" style={{ height: ctrl.height ?? 116 }}>
            [占位图] {ctrl.label}
          </div>
        );

      case "note":
        return (
          <div key={ctrl.id} className="wf-note">
            备注：{ctrl.label}
          </div>
        );
    }
  };

  const renderFlowItems = (list: ResolvedControl[]): React.ReactNode[] => {
    const out: React.ReactNode[] = [];
    let i = 0;
    while (i < list.length) {
      const c = list[i];
      const g = c.group;
      if (g && (g.kind === "row" || g.kind === "grid" || g.kind === "bar")) {
        const batch: ResolvedControl[] = [c];
        let j = i + 1;
        while (j < list.length && list[j].group?.id === g.id) {
          batch.push(list[j]);
          j++;
        }
        if (g.kind === "bar") {
          out.push(
            <div key={`${g.id}_${i}`} className="wf-bar">
              {batch.map(renderControl)}
            </div>,
          );
        } else if (g.kind === "row") {
          out.push(
            <div key={`${g.id}_${i}`} className="wf-row">
              {batch.map(renderControl)}
            </div>,
          );
        } else {
          out.push(
            <div
              key={`${g.id}_${i}`}
              className="wf-grid"
              style={{ gridTemplateColumns: `repeat(${g.cols ?? 2}, minmax(0, 1fr))` }}
            >
              {batch.map(renderControl)}
            </div>,
          );
        }
        i = j;
        continue;
      }
      out.push(renderControl(c));
      i++;
    }
    return out;
  };

  const renderLinearControls = (list: ResolvedControl[]): React.ReactNode[] => {
    const out: React.ReactNode[] = [];
    let i = 0;
    while (i < list.length) {
      const sec = list[i].section;
      if (sec) {
        const batch: ResolvedControl[] = [list[i]];
        let j = i + 1;
        while (j < list.length && list[j].section?.id === sec.id) {
          batch.push(list[j]);
          j++;
        }
        out.push(
          <section key={`${sec.id}_${i}`} className={`wf-section ${sec.tone ?? ""}`}>
            {sec.title && (
              <div className="wf-section-title">{interpolateTemplate(sec.title, params)}</div>
            )}
            {renderFlowItems(batch)}
          </section>,
        );
        i = j;
        continue;
      }
      const run: ResolvedControl[] = [];
      let j = i;
      while (j < list.length && !list[j].section) {
        run.push(list[j]);
        j++;
      }
      out.push(...renderFlowItems(run));
      i = j;
    }
    return out;
  };

  const renderTopLevel = (): React.ReactNode[] => {
    const nodes: React.ReactNode[] = [];
    let i = 0;
    while (i < bodyControls.length) {
      const inSplit = Boolean(bodyControls[i].group?.slot || bodyControls[i].group?.kind === "split");
      if (inSplit) {
        const left: ResolvedControl[] = [];
        const right: ResolvedControl[] = [];
        const keyId = bodyControls[i].group?.id ?? `split_${i}`;
        let j = i;
        while (j < bodyControls.length && (bodyControls[j].group?.slot || bodyControls[j].group?.kind === "split")) {
          if (bodyControls[j].group?.slot === "left") left.push(bodyControls[j]);
          else right.push(bodyControls[j]);
          j++;
        }
        nodes.push(
          <div key={keyId} className="wf-split">
            <div className="wf-split-left">{renderLinearControls(left)}</div>
            <div className="wf-split-right">{renderLinearControls(right)}</div>
          </div>,
        );
        i = j;
        continue;
      }
      const run: ResolvedControl[] = [];
      let j = i;
      while (j < bodyControls.length && !(bodyControls[j].group?.slot || bodyControls[j].group?.kind === "split")) {
        run.push(bodyControls[j]);
        j++;
      }
      nodes.push(...renderLinearControls(run));
      i = j;
    }
    return nodes;
  };

  return (
    <>
      {topDockControls.length > 0 && (
        <div className="device-top-dock">{renderFlowItems(topDockControls)}</div>
      )}
      <div
        ref={scrollRef}
        className="device-scroll-body"
        onScroll={(e) => onScroll(e.currentTarget.scrollTop)}
        onClick={handleContainerClick}
      >
        {renderTopLevel()}
      </div>
      {footerDockControls.length > 0 && (
        <div className="device-footer-dock">{renderFlowItems(footerDockControls)}</div>
      )}
    </>
  );
};

export const PlayView: React.FC<PlayViewProps> = ({
  graph,
  playState,
  context,
  onFieldChange,
  onScrollChange,
  onTriggerControl,
  onSimulateResult,
  onBack,
  onCloseOverlay,
  onJumpState,
  onReset,
  onDismissNotice,
}) => {
  const [hotspotActive, setHotspotActive] = useState(false);
  const [selectedBranchByControl, setSelectedBranchByControl] = useState<Record<string, string>>({});
  const [visibleToast, setVisibleToast] = useState<{ message: string; id: number } | null>(null);
  const hotspotTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!playState.toast) {
      setVisibleToast(null);
      return;
    }
    setVisibleToast(playState.toast);
    const t = setTimeout(() => setVisibleToast(null), 2600);
    return () => clearTimeout(t);
  }, [playState.toast]);

  const { surface: activeSurface, isOverlay, hostPage } = useMemo(
    () => getActiveSurface(graph, playState),
    [graph, playState],
  );

  // Allow Escape key to trigger back (closes top overlay first)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onBack();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onBack]);

  const flashHotspots = () => {
    if (hotspotTimer.current) clearTimeout(hotspotTimer.current);
    setHotspotActive(true);
    hotspotTimer.current = setTimeout(() => setHotspotActive(false), 650);
  };

  // Detect conditional branches on active surface (both inline `branch` and multiple `on ... when` rules)
  const branchOptions = useMemo(() => {
    if (!activeSurface) return [];
    const byCtrl = new Map<string, { controlId: string; controlLabel: string; conditions: string[]; hasInlineBranches: boolean }>();
    for (const rule of activeSurface.rules) {
      if (!rule.controlId) continue;
      const ctrl = activeSurface.controls.find((c) => c.id === rule.controlId);
      const label = ctrl ? interpolateTemplate(ctrl.label) : rule.controlId;
      const conds: string[] = [];
      let hasInline = false;
      if (rule.branches && rule.branches.length > 0) {
        hasInline = true;
        conds.push(...rule.branches.map((b) => b.condition));
      }
      if (rule.condition) {
        conds.push(rule.condition);
      }
      if (conds.length === 0) continue;
      const entry = byCtrl.get(rule.controlId) ?? {
        controlId: rule.controlId,
        controlLabel: label,
        conditions: [],
        hasInlineBranches: false,
      };
      if (hasInline) entry.hasInlineBranches = true;
      for (const c of conds) {
        if (!entry.conditions.includes(c)) entry.conditions.push(c);
      }
      byCtrl.set(rule.controlId, entry);
    }
    return Array.from(byCtrl.values()).filter(
      (e) => e.conditions.length >= 2 || e.hasInlineBranches,
    );
  }, [activeSurface]);

  // Variants of the current active surface's base screen
  const availableStates = useMemo(() => {
    if (!activeSurface) return [];
    const baseId = activeSurface.baseScreenId;
    const variantIds = graph.variantsByBase.get(baseId) ?? [];
    if (variantIds.length === 0) return [];
    return [baseId, ...variantIds].map((id) => graph.screens.get(id)!).filter(Boolean);
  }, [graph, activeSurface]);

  const topPageEntry = playState.pageStack[playState.pageStack.length - 1];
  const preset = hostPage?.preset ?? graph.document.preset;
  const canBackOnPage = Boolean(hostPage?.backRule) || playState.pageStack.length > 1;

  const lastIgnoredEvent = useMemo(() => {
    const last = playState.submitEvents[playState.submitEvents.length - 1];
    return last?.ignored ? last : null;
  }, [playState.submitEvents]);

  const bottomDockControls = useMemo(
    () =>
      (hostPage?.controls ?? []).filter(
        (c) => c.dock === "bottom" && (c.type === "button" || c.type === "item"),
      ),
    [hostPage],
  );

  return (
    <div className="play-stage">
      <div
        className="play-canvas-area"
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            flashHotspots();
          }
        }}
      >
        {playState.notice && (
          <div className="play-notice-banner">
            <AlertCircle size={15} />
            <span>{playState.notice}</span>
            <button
              type="button"
              onClick={onDismissNotice}
              style={{ border: "none", background: "transparent", cursor: "pointer", color: "inherit", padding: 0 }}
              aria-label="关闭提示"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {/* Low-Fidelity Product Viewport Frame */}
        <div className={`device-frame ${preset}`}>
          {hostPage ? (
            <>
              <div className="device-navbar">
                <div style={{ minWidth: 56, flexShrink: 0 }}>
                  {canBackOnPage && (
                    <button
                      type="button"
                      className="device-nav-btn"
                      onClick={onBack}
                      disabled={isOverlay}
                    >
                      <ArrowLeft size={15} />
                      <span>返回</span>
                    </button>
                  )}
                </div>
                <div className="device-nav-title" title={interpolateTemplate(hostPage.title, topPageEntry?.params)}>
                  {interpolateTemplate(hostPage.title, topPageEntry?.params)}
                </div>
                <span className="device-nav-id mono" title={`#${hostPage.id}`}>
                  #{hostPage.id}
                </span>
              </div>

              <SurfaceBody
                key={hostPage.id}
                screen={hostPage}
                values={playState.values}
                validationErrors={playState.validationErrors}
                params={topPageEntry?.params}
                hotspotActive={hotspotActive}
                isTopActive={!isOverlay}
                scrollTop={topPageEntry?.scrollTop ?? 0}
                selectedBranchByControl={selectedBranchByControl}
                onScroll={(top) =>
                  onScrollChange(false, Math.max(0, playState.pageStack.length - 1), top)
                }
                onFieldChange={onFieldChange}
                onTriggerControl={onTriggerControl}
                onBlankClick={flashHotspots}
              />

              {bottomDockControls.length > 0 && (
                <nav className="device-bottom-tabbar" aria-label="底部导航栏">
                  {bottomDockControls.map((ctrl) => {
                    const navStep = ctrl.action?.steps.find((s) => s.type === "navigate");
                    const isActiveTab =
                      navStep?.type === "navigate" && navStep.target === hostPage.baseScreenId;
                    const pulseCls =
                      hotspotActive && !isOverlay && !ctrl.effectiveDisabled && !isActiveTab
                        ? "hotspot-pulse"
                        : "";
                    return (
                      <button
                        key={ctrl.id}
                        type="button"
                        data-interactive="true"
                        aria-current={isActiveTab ? "page" : undefined}
                        className={`device-tab-item ${isActiveTab ? "active" : ""} ${pulseCls}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!isActiveTab) {
                            onTriggerControl(ctrl.id, selectedBranchByControl[ctrl.id]);
                          }
                        }}
                      >
                        {ctrl.label}
                      </button>
                    );
                  })}
                </nav>
              )}
            </>
          ) : (
            <div style={{ padding: 32, textAlign: "center", color: "var(--ink-muted)" }}>
              流程未定义入口页面
            </div>
          )}

          {/* Floating declarative toast notification inside device viewport */}
          {visibleToast && (
            <div key={visibleToast.id} className="play-toast" role="status">
              {visibleToast.message}
            </div>
          )}

          {/* Stacked Overlays (Modal / Right-Left-Bottom Drawer / Overlay Sheet) */}
          {playState.overlays.map((ov, idx) => {
            const ovScreen = graph.screens.get(ov.activeScreenId);
            if (!ovScreen) return null;
            const isTop = idx === playState.overlays.length - 1;
            const stackedParams: Record<string, string> = { ...(topPageEntry?.params ?? {}) };
            for (let k = 0; k <= idx; k++) {
              if (playState.overlays[k].params) Object.assign(stackedParams, playState.overlays[k].params);
            }
            const layoutCls =
              ov.kind === "modal"
                ? "modal"
                : ov.kind === "drawer"
                  ? `drawer-${ov.placement ?? "right"}`
                  : "overlay";

            return (
              <div
                key={`${ov.baseScreenId}-${idx}`}
                className={`overlay-scrim ${layoutCls}`}
                onClick={() => {
                  if (isTop) onBack();
                }}
              >
                <div
                  className={`overlay-surface ${layoutCls}`}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="device-navbar">
                    <button
                      type="button"
                      className="device-nav-btn"
                      onClick={onBack}
                      title="返回 / 关闭顶层 (Esc)"
                    >
                      <ArrowLeft size={14} />
                      <span>返回</span>
                    </button>
                    <div className="device-nav-title">
                      {interpolateTemplate(ovScreen.title, stackedParams)}
                    </div>
                    <button
                      type="button"
                      className="device-nav-btn"
                      onClick={onCloseOverlay}
                      aria-label="关闭"
                    >
                      <X size={15} />
                    </button>
                  </div>

                  <SurfaceBody
                    key={ovScreen.id}
                    screen={ovScreen}
                    values={playState.values}
                    validationErrors={playState.validationErrors}
                    params={stackedParams}
                    hotspotActive={hotspotActive}
                    isTopActive={isTop}
                    scrollTop={ov.scrollTop}
                    selectedBranchByControl={selectedBranchByControl}
                    onScroll={(top) => onScrollChange(true, idx, top)}
                    onFieldChange={onFieldChange}
                    onTriggerControl={onTriggerControl}
                    onBlankClick={flashHotspots}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* External Walkthrough Control Dock (outside product UI!) */}
      <aside className="sim-rail" aria-label="演练控制工具">
        <div className="sim-caption">
          <span>演练工具 · 不属于产品界面</span>
          <button
            type="button"
            className="icon-btn bordered"
            style={{ height: 24, padding: "0 7px", fontSize: 11.5 }}
            onClick={onReset}
            title="重置演练状态与输入值"
          >
            <RotateCcw size={12} />
            <span>重置</span>
          </button>
        </div>

        {/* Live Path for Agent "这里" */}
        <div className="sim-card">
          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-secondary)" }}>
            当前位置（Agent 读「这里」）
          </div>
          <div className="sim-path-box">{context.path || "—"}</div>
          <div style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
            点击空白处可高亮可交互热区；演练输入仅保存在本次会话，不写回设计文件。
          </div>
        </div>

        {/* Dynamic Result Simulator — shown ONLY when active state declares result rules */}
        {activeSurface && activeSurface.resultRules.length > 0 && (
          <div className="sim-card" style={{ borderColor: "#93c5fd", background: "#f8fbff" }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: "var(--accent)" }}>
              模拟异步结果（当前处于等待态）
            </div>
            {activeSurface.resultRules.flatMap((r) => {
              const name = r.resultName ?? "result";
              const isSuccess = name === "success" || name === "ok";
              const isFailure = name === "failure" || name === "error" || name === "fail";
              const baseLabel = isSuccess
                ? "模拟成功"
                : isFailure
                  ? "模拟失败"
                  : `模拟 ${name}`;

              if (r.branches && r.branches.length > 0) {
                return r.branches.map((b) => (
                  <button
                    key={`${r.id}:${b.condition}`}
                    type="button"
                    className={`sim-result-btn ${isSuccess ? "success" : isFailure ? "failure" : ""}`}
                    onClick={() => onSimulateResult(name, b.condition)}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      {isSuccess ? (
                        <CheckCircle2 size={15} />
                      ) : isFailure ? (
                        <XCircle size={15} />
                      ) : (
                        <GitBranch size={14} />
                      )}
                      <span>{`${baseLabel} · ${b.condition}`}</span>
                    </span>
                  </button>
                ));
              }

              return [
                <button
                  key={r.id}
                  type="button"
                  className={`sim-result-btn ${isSuccess ? "success" : isFailure ? "failure" : ""}`}
                  onClick={() => onSimulateResult(name)}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    {isSuccess ? (
                      <CheckCircle2 size={15} />
                    ) : isFailure ? (
                      <XCircle size={15} />
                    ) : (
                      <GitBranch size={14} />
                    )}
                    <span>
                      {isSuccess
                        ? "模拟成功 (success)"
                        : isFailure
                          ? "模拟失败 (failure)"
                          : `模拟 ${name}`}
                    </span>
                  </span>
                </button>,
              ];
            })}
          </div>
        )}

        {/* Dynamic Conditional Branch Selector */}
        {branchOptions.length > 0 && (
          <div className="sim-card">
            <div style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-secondary)" }}>
              条件分支选择
            </div>
            {branchOptions.map((bo) => {
              const cur = selectedBranchByControl[bo.controlId] ?? bo.conditions[0];
              return (
                <div key={bo.controlId}>
                  <div style={{ fontSize: 11.5, color: "var(--ink-muted)", marginBottom: 4 }}>
                    点击「{bo.controlLabel}」时走：
                  </div>
                  <div className="sim-chip-row">
                    {bo.conditions.map((cond) => (
                      <button
                        key={cond}
                        type="button"
                        className={`sim-chip ${cur === cond ? "active" : ""}`}
                        onClick={() =>
                          setSelectedBranchByControl((prev) => ({
                            ...prev,
                            [bo.controlId]: cond,
                          }))
                        }
                      >
                        {cond}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Direct State Switcher */}
        {availableStates.length > 1 && (
          <div className="sim-card">
            <div style={{ fontSize: 12, fontWeight: 600, color: "var(--ink-secondary)" }}>
              直接切换当前屏状态
            </div>
            <div className="sim-chip-row">
              {availableStates.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  className={`sim-chip ${activeSurface?.id === st.id ? "active" : ""}`}
                  onClick={() => onJumpState(st.id)}
                >
                  {st.stateName}
                </button>
              ))}
            </div>
            <div style={{ fontSize: 11, color: "var(--ink-muted)", lineHeight: 1.4 }}>
              直接切状态仅用于检查该态呈现，不证明主路径可达。
            </div>
          </div>
        )}

        {/* Submit Event Monitor */}
        <div className="sim-card">
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              fontSize: 12,
              fontWeight: 600,
              color: "var(--ink-secondary)",
            }}
          >
            <span>本地提交事件监测</span>
            <span className="count-pill tabular">{playState.submitCount} 次</span>
          </div>

          {lastIgnoredEvent && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                padding: "6px 8px",
                borderRadius: 6,
                background: "var(--emerald-soft)",
                color: "var(--emerald)",
                fontSize: 11.5,
                fontWeight: 500,
              }}
            >
              <ShieldCheck size={14} />
              <span>已拦截禁用控件的重复点击，未产生额外提交</span>
            </div>
          )}

          {playState.lastAction && (
            <div style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
              最近动作：{playState.lastAction}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
