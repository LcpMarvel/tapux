import type {
  ControlBox,
  FrameBox,
  LayoutResult,
  ResolvedControl,
  ResolvedGraph,
  ResolvedScreen,
} from "./types.ts";
import {
  computeFlowLayout,
  computeOptionCols,
  estimateTextWidth,
  routeFlowEdges,
  truncateText,
  wrapText,
} from "./layout.ts";
import { formatFieldCondition } from "./dsl.ts";
import { interpolateTemplate } from "./runtime.ts";

function escXml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function renderControlSvg(rawCtrl: ResolvedControl, box: ControlBox): string {
  const ctrl: ResolvedControl = {
    ...rawCtrl,
    label: interpolateTemplate(rawCtrl.label),
    ...(rawCtrl.subtitle ? { subtitle: interpolateTemplate(rawCtrl.subtitle) } : {}),
    ...(rawCtrl.badge ? { badge: interpolateTemplate(rawCtrl.badge) } : {}),
    ...(rawCtrl.options ? { options: rawCtrl.options.map((o) => interpolateTemplate(o)) } : {}),
  };
  const parts: string[] = [];
  const disabled = ctrl.effectiveDisabled;

  if (ctrl.visibleWhen) {
    const condText = `条件显示: ${formatFieldCondition(ctrl.visibleWhen)}`;
    parts.push(
      `<text x="${box.x}" y="${box.y + 11}" font-size="10" fill="#7c3aed">${escXml(truncateText(condText, box.width, 10))}</text>`,
    );
    box = { ...box, y: box.y + 16, height: Math.max(24, box.height - 16) };
  }
  if (ctrl.enabledWhen) {
    const condText = `条件启用: ${formatFieldCondition(ctrl.enabledWhen)}`;
    parts.push(
      `<text x="${box.x}" y="${box.y + 11}" font-size="10" fill="#b45309">${escXml(truncateText(condText, box.width, 10))}</text>`,
    );
    box = { ...box, y: box.y + 16, height: Math.max(24, box.height - 16) };
  }

  switch (ctrl.type) {
    case "heading": {
      const m = wrapText(ctrl.label, box.width, 18);
      m.lines.forEach((line, idx) => {
        parts.push(
          `<text x="${box.x}" y="${box.y + 18 + idx * 24}" font-size="18" font-weight="600" fill="#0f172a">${escXml(line)}</text>`,
        );
      });
      break;
    }
    case "text": {
      const isCallout = ctrl.tone === "error" || ctrl.tone === "warning" || ctrl.tone === "success";
      const m = wrapText(ctrl.label, box.width - (isCallout ? 24 : 4), 13);
      if (isCallout) {
        const pal =
          ctrl.tone === "error"
            ? { bg: "#fef2f2", stroke: "#ef4444", fg: "#b91c1c" }
            : ctrl.tone === "warning"
              ? { bg: "#fffbeb", stroke: "#f59e0b", fg: "#b45309" }
              : { bg: "#f0fdf4", stroke: "#22c55e", fg: "#15803d" };
        parts.push(
          `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="8" fill="${pal.bg}" stroke="${pal.stroke}" stroke-width="1.25"/>`,
        );
        m.lines.forEach((line, idx) => {
          parts.push(
            `<text x="${box.x + 12}" y="${box.y + 22 + idx * 18}" font-size="13" fill="${pal.fg}">${escXml(line)}</text>`,
          );
        });
      } else {
        const fg = ctrl.tone === "muted" ? "#64748b" : "#334155";
        m.lines.forEach((line, idx) => {
          parts.push(
            `<text x="${box.x}" y="${box.y + 16 + idx * 18}" font-size="13" fill="${fg}">${escXml(line)}</text>`,
          );
        });
      }
      break;
    }
    case "badge": {
      const w = Math.min(box.width, Math.max(68, Math.ceil(estimateTextWidth(ctrl.label, 12) + 22)));
      parts.push(
        `<rect x="${box.x}" y="${box.y}" width="${w}" height="24" rx="12" fill="#f1f5f9" stroke="#cbd5e1"/>`,
        `<text x="${box.x + w / 2}" y="${box.y + 16}" font-size="11.5" text-anchor="middle" fill="#334155">${escXml(ctrl.label)}</text>`,
      );
      break;
    }
    case "divider": {
      parts.push(
        `<line x1="${box.x}" y1="${box.y + 6}" x2="${box.x + box.width}" y2="${box.y + 6}" stroke="#e2e8f0" stroke-width="1"/>`,
      );
      break;
    }
    case "button": {
      const isCompact = ctrl.size === "sm" || ctrl.group?.kind === "bar";
      const isGhost = ctrl.variant === "ghost" || ctrl.variant === "link";
      const isPrimary = ctrl.variant === "primary" || (!ctrl.variant && !isCompact && Boolean(ctrl.action));
      const isDanger = ctrl.variant === "danger";
      const bg = disabled ? "#e2e8f0" : isDanger ? "#ef4444" : isPrimary ? "#0f172a" : isGhost ? "#f1f5f9" : "#ffffff";
      const stroke = disabled ? "#94a3b8" : isDanger ? "#dc2626" : isGhost ? "#cbd5e1" : isPrimary ? "#0f172a" : "#94a3b8";
      const fg = disabled ? "#64748b" : isPrimary || isDanger ? "#ffffff" : isGhost ? "#2563eb" : "#0f172a";
      const dash = disabled ? ` stroke-dasharray="4 3"` : "";
      const fz = isCompact ? 12 : 14;
      const txt = disabled && estimateTextWidth(`${ctrl.label} (已禁用)`, fz) <= box.width - 14 ? `${ctrl.label} (已禁用)` : truncateText(ctrl.label, box.width - 14, fz);
      parts.push(
        `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="${isCompact ? 6 : 8}" fill="${bg}" stroke="${stroke}" stroke-width="${isGhost ? 1 : 1.5}"${dash}/>`,
        `<text x="${box.x + box.width / 2}" y="${box.y + box.height / 2 + (isCompact ? 4 : 5)}" font-size="${fz}" font-weight="500" text-anchor="middle" fill="${fg}">${escXml(txt)}</text>`,
      );
      break;
    }
    case "select":
    case "radio": {
      parts.push(
        `<text x="${box.x}" y="${box.y + 14}" font-size="12" fill="#475569">${escXml(ctrl.label)}</text>`,
      );
      const rowY = box.y + 22;
      const rowH = box.height - 22;
      parts.push(
        `<rect x="${box.x}" y="${rowY}" width="${box.width}" height="${rowH}" rx="8" fill="#f8fafc" stroke="#cbd5e1"/>`,
      );
      const opts = ctrl.options ?? [];
      const cols = computeOptionCols(opts, box.width);
      const cellW = (box.width - 12 - (cols - 1) * 6) / cols;
      opts.forEach((opt, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const ox = box.x + 6 + col * (cellW + 6);
        const oy = rowY + 6 + row * 34;
        const sel = ctrl.defaultValue === opt;
        parts.push(
          `<rect x="${ox}" y="${oy}" width="${cellW}" height="28" rx="6" fill="${sel ? "#dbeafe" : "#ffffff"}" stroke="${sel ? "#2563eb" : "#cbd5e1"}" stroke-width="${sel ? "1.5" : "1"}"/>`,
          `<text x="${ox + cellW / 2}" y="${oy + 18}" font-size="12" font-weight="${sel ? "600" : "400"}" text-anchor="middle" fill="${sel ? "#1d4ed8" : "#334155"}">${escXml(truncateText(opt, cellW - 12, 12))}</text>`,
        );
      });
      break;
    }
    case "input":
    case "textarea": {
      const lbl = ctrl.required ? `${ctrl.label} *` : ctrl.label;
      parts.push(
        `<text x="${box.x}" y="${box.y + 14}" font-size="12" fill="#475569">${escXml(lbl)}</text>`,
        `<rect x="${box.x}" y="${box.y + 22}" width="${box.width}" height="${box.height - 22}" rx="6" fill="${disabled ? "#f1f5f9" : "#ffffff"}" stroke="#94a3b8"/>`,
        `<text x="${box.x + 10}" y="${box.y + 44}" font-size="12" fill="#94a3b8">${escXml(ctrl.placeholder ?? `输入${ctrl.label}...`)}</text>`,
      );
      break;
    }
    case "switch":
    case "checkbox": {
      const checked = ctrl.defaultValue === true;
      parts.push(
        `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="6" fill="#ffffff" stroke="#e2e8f0"/>`,
      );
      if (ctrl.type === "switch") {
        parts.push(
          `<rect x="${box.x + 10}" y="${box.y + 10}" width="32" height="18" rx="9" fill="${checked ? "#2563eb" : "#cbd5e1"}"/>`,
          `<circle cx="${box.x + (checked ? 33 : 19)}" cy="${box.y + 19}" r="7" fill="#ffffff"/>`,
          `<text x="${box.x + 52}" y="${box.y + 23}" font-size="13" fill="#1e293b">${escXml(ctrl.label)}</text>`,
        );
      } else {
        parts.push(
          `<rect x="${box.x + 10}" y="${box.y + 10}" width="18" height="18" rx="4" fill="${checked ? "#2563eb" : "#ffffff"}" stroke="${checked ? "#2563eb" : "#94a3b8"}"/>`,
          checked
            ? `<text x="${box.x + 19}" y="${box.y + 23}" font-size="12" text-anchor="middle" fill="#ffffff">✓</text>`
            : "",
          `<text x="${box.x + 38}" y="${box.y + 23}" font-size="13" fill="#1e293b">${escXml(ctrl.label)}</text>`,
        );
      }
      break;
    }
    case "tabs": {
      const opts = ctrl.options ?? [];
      const hasCustomLabel = Boolean(ctrl.label && ctrl.label !== ctrl.id);
      const topOffset = hasCustomLabel ? 20 : 0;
      if (hasCustomLabel) {
        parts.push(
          `<text x="${box.x}" y="${box.y + 14}" font-size="12" fill="#475569">${escXml(ctrl.label)}</text>`,
        );
      }
      const boxY = box.y + topOffset;
      const boxH = box.height - topOffset;
      parts.push(
        `<rect x="${box.x}" y="${boxY}" width="${box.width}" height="${boxH}" rx="8" fill="#f1f5f9" stroke="#cbd5e1"/>`,
      );
      const cols = Math.min(4, Math.max(1, opts.length));
      const tw = (box.width - 8) / cols;
      const cellH = opts.length <= 4 ? boxH - 8 : 28;
      opts.forEach((opt, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const sel = ctrl.defaultValue === opt;
        const tx = box.x + 4 + col * tw;
        const ty = boxY + 4 + row * 32;
        if (sel) {
          parts.push(
            `<rect x="${tx}" y="${ty}" width="${tw}" height="${cellH}" rx="6" fill="#ffffff" stroke="#cbd5e1"/>`,
          );
        }
        const optDisplay = truncateText(opt, tw - 8, 11.5);
        parts.push(
          `<text x="${tx + tw / 2}" y="${ty + cellH / 2 + 4}" font-size="11.5" text-anchor="middle" fill="${sel ? "#0f172a" : "#64748b"}">${escXml(optDisplay)}</text>`,
        );
      });
      break;
    }
    case "card": {
      parts.push(
        `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="8" fill="#f8fafc" stroke="#cbd5e1"/>`,
        `<text x="${box.x + 12}" y="${box.y + 24}" font-size="14" font-weight="500" fill="#0f172a">${escXml(ctrl.label)}</text>`,
      );
      if (ctrl.subtitle) {
        parts.push(
          `<text x="${box.x + 12}" y="${box.y + 44}" font-size="12" fill="#64748b">${escXml(ctrl.subtitle)}</text>`,
        );
      }
      break;
    }
    case "item": {
      const badgeW = ctrl.badge ? Math.min(84, Math.max(36, estimateTextWidth(ctrl.badge, 11) + 14)) : 0;
      const textMaxW = Math.max(40, box.width - 32 - (badgeW ? badgeW + 6 : 0));
      parts.push(
        `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="6" fill="#ffffff" stroke="#e2e8f0"/>`,
        `<text x="${box.x + 12}" y="${box.y + (ctrl.subtitle ? 22 : 25)}" font-size="13" fill="#0f172a">${escXml(truncateText(ctrl.label, textMaxW, 13))}</text>`,
        ctrl.subtitle
          ? `<text x="${box.x + 12}" y="${box.y + 42}" font-size="11.5" fill="#64748b">${escXml(truncateText(ctrl.subtitle, textMaxW, 11.5))}</text>`
          : "",
        ctrl.badge
          ? `<text x="${box.x + box.width - 24}" y="${box.y + Math.round(box.height / 2 + 4)}" font-size="11" text-anchor="end" fill="#64748b">${escXml(ctrl.badge)}</text>`
          : "",
        `<text x="${box.x + box.width - 12}" y="${box.y + Math.round(box.height / 2 + 5)}" font-size="15" text-anchor="end" fill="#94a3b8">›</text>`,
      );
      break;
    }
    case "chips": {
      const opts = ctrl.options ?? [];
      const hasCustomLabel = Boolean(ctrl.label && ctrl.label !== ctrl.id);
      let topY = box.y;
      if (hasCustomLabel) {
        parts.push(`<text x="${box.x}" y="${box.y + 13}" font-size="11.5" fill="#475569">${escXml(ctrl.label)}</text>`);
        topY += 20;
      }
      let cx = box.x;
      let cy = topY;
      opts.forEach((opt, idx) => {
        const cw = Math.min(box.width, Math.ceil(estimateTextWidth(opt, 11.5) + 20));
        if (cx > box.x && cx + cw > box.x + box.width + 1) {
          cx = box.x;
          cy += 34;
        }
        const sel = ctrl.defaultValue === opt || (ctrl.defaultValue === undefined && idx === 0);
        parts.push(
          `<rect x="${cx}" y="${cy}" width="${cw}" height="26" rx="13" fill="${sel ? "#eff6ff" : "#f8fafc"}" stroke="${sel ? "#2563eb" : "#cbd5e1"}" stroke-width="${sel ? "1.5" : "1"}"/>`,
          `<text x="${cx + cw / 2}" y="${cy + 17}" font-size="11.5" font-weight="${sel ? "600" : "400"}" text-anchor="middle" fill="${sel ? "#1d4ed8" : "#334155"}">${escXml(truncateText(opt, cw - 8, 11.5))}</text>`,
        );
        cx += cw + 6;
      });
      break;
    }
    case "progress": {
      const pct = Math.max(0, Math.min(100, ctrl.value ?? 50));
      const fillCol =
        ctrl.tone === "success" ? "#16a34a" : ctrl.tone === "warning" ? "#d97706" : ctrl.tone === "error" ? "#dc2626" : "#2563eb";
      parts.push(
        `<text x="${box.x}" y="${box.y + 13}" font-size="12" fill="#334155">${escXml(truncateText(ctrl.label, box.width - 44, 12))}</text>`,
        `<text x="${box.x + box.width}" y="${box.y + 13}" font-size="11.5" font-weight="600" text-anchor="end" fill="${fillCol}">${pct}%</text>`,
        `<rect x="${box.x}" y="${box.y + 22}" width="${box.width}" height="10" rx="5" fill="#e2e8f0"/>`,
        pct > 0 ? `<rect x="${box.x}" y="${box.y + 22}" width="${Math.max(8, (box.width * pct) / 100)}" height="10" rx="5" fill="${fillCol}"/>` : "",
      );
      break;
    }
    case "chart": {
      const kind = ctrl.chartType ?? "line";
      const gx = box.x + 14;
      const gy = box.y + 32;
      const gw = Math.max(40, box.width - 28);
      const gh = Math.max(32, box.height - 46);
      parts.push(
        `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="8" fill="#f8fafc" stroke="#cbd5e1"/>`,
        `<text x="${box.x + 12}" y="${box.y + 20}" font-size="11.5" font-weight="600" fill="#475569">${escXml(truncateText(ctrl.label, box.width - 24, 11.5))}</text>`,
      );
      if (kind === "bar") {
        const hs = [0.45, 0.72, 0.56, 0.88, 0.65, 0.94];
        const gap = 8;
        const bw = Math.max(8, (gw - gap * (hs.length - 1)) / hs.length);
        hs.forEach((r, idx) => {
          const bh = Math.max(8, Math.round(gh * r));
          parts.push(`<rect x="${gx + idx * (bw + gap)}" y="${gy + gh - bh}" width="${bw}" height="${bh}" rx="3" fill="${idx === hs.length - 1 ? "#2563eb" : "#cbd5e1"}"/>`);
        });
      } else if (kind === "pie") {
        const r = Math.min(gh / 2 - 4, gw * 0.22, 34);
        parts.push(
          `<circle cx="${gx + r + 10}" cy="${gy + gh / 2}" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="10"/>`,
          `<circle cx="${gx + r + 10}" cy="${gy + gh / 2}" r="${r}" fill="none" stroke="#2563eb" stroke-width="10" stroke-dasharray="${Math.round(r * 3.4)} ${Math.round(r * 6.3)}"/>`,
          `<text x="${gx + r * 2 + 28}" y="${gy + gh / 2 - 6}" font-size="11" fill="#334155">● 主项 54%</text>`,
          `<text x="${gx + r * 2 + 28}" y="${gy + gh / 2 + 12}" font-size="11" fill="#64748b">● 其它 46%</text>`,
        );
      } else {
        const rs = [0.72, 0.55, 0.62, 0.34, 0.42, 0.14];
        const pts = rs.map((r, idx) => `${gx + (gw * idx) / (rs.length - 1)},${gy + Math.round(gh * r)}`).join(" ");
        parts.push(
          `<line x1="${gx}" y1="${gy + gh}" x2="${gx + gw}" y2="${gy + gh}" stroke="#cbd5e1"/>`,
          `<polyline points="${pts}" fill="none" stroke="#2563eb" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
        );
      }
      break;
    }
    case "upload": {
      parts.push(
        `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="10" fill="#f8fafc" stroke="#94a3b8" stroke-dasharray="5 4"/>`,
        `<text x="${box.x + box.width / 2}" y="${box.y + Math.round(box.height / 2 - (ctrl.subtitle ? 4 : -4))}" font-size="13" text-anchor="middle" fill="#334155">↑ ${escXml(truncateText(ctrl.label, box.width - 36, 13))}</text>`,
        ctrl.subtitle
          ? `<text x="${box.x + box.width / 2}" y="${box.y + Math.round(box.height / 2 + 16)}" font-size="11" text-anchor="middle" fill="#94a3b8">${escXml(truncateText(ctrl.subtitle, box.width - 24, 11))}</text>`
          : "",
      );
      break;
    }
    case "bubble": {
      const isUser = ctrl.role === "user";
      const bw = Math.min(box.width, Math.max(96, Math.round(box.width * 0.82)));
      const bx = isUser ? box.x + box.width - bw : box.x;
      const m = wrapText(ctrl.label, bw - 22, 13);
      parts.push(
        `<rect x="${bx}" y="${box.y}" width="${bw}" height="${box.height}" rx="12" fill="${isUser ? "#0f172a" : "#f1f5f9"}" stroke="${isUser ? "#0f172a" : "#cbd5e1"}"/>`,
        ...m.lines.map(
          (l, idx) =>
            `<text x="${bx + 11}" y="${box.y + 22 + idx * 18}" font-size="13" fill="${isUser ? "#ffffff" : "#0f172a"}">${escXml(l)}</text>`,
        ),
      );
      break;
    }
    case "avatar": {
      const init = Array.from(ctrl.label.trim())[0] ?? "U";
      parts.push(
        `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="10" fill="#ffffff" stroke="#e2e8f0"/>`,
        `<circle cx="${box.x + 24}" cy="${box.y + 24}" r="16" fill="#eff6ff" stroke="#93c5fd"/>`,
        `<text x="${box.x + 24}" y="${box.y + 29}" font-size="13" font-weight="600" text-anchor="middle" fill="#1d4ed8">${escXml(init)}</text>`,
        `<text x="${box.x + 48}" y="${box.y + (ctrl.subtitle ? 21 : 28)}" font-size="13.5" font-weight="600" fill="#0f172a">${escXml(truncateText(ctrl.label, box.width - 64, 13.5))}</text>`,
        ctrl.subtitle
          ? `<text x="${box.x + 48}" y="${box.y + 38}" font-size="11" fill="#64748b">${escXml(truncateText(ctrl.subtitle, box.width - 64, 11))}</text>`
          : "",
      );
      break;
    }
    case "breadcrumb": {
      const trail = (ctrl.options && ctrl.options.length > 0 ? ctrl.options : [ctrl.label]).join(" / ");
      parts.push(
        `<text x="${box.x}" y="${box.y + 15}" font-size="11.5" fill="#64748b">${escXml(truncateText(trail, box.width, 11.5))}</text>`,
      );
      break;
    }
    case "list": {
      parts.push(
        `<text x="${box.x}" y="${box.y + 14}" font-size="12" fill="#475569">${escXml(ctrl.label)}</text>`,
        `<rect x="${box.x}" y="${box.y + 22}" width="${box.width}" height="${box.height - 22}" rx="8" fill="#ffffff" stroke="#cbd5e1"/>`,
      );
      (ctrl.options ?? []).forEach((it, idx) => {
        parts.push(
          `<text x="${box.x + 12}" y="${box.y + 46 + idx * 34}" font-size="13" fill="#334155">• ${escXml(it)}</text>`,
        );
      });
      break;
    }
    case "image": {
      parts.push(
        `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="8" fill="#f1f5f9" stroke="#cbd5e1" stroke-dasharray="5 4"/>`,
        `<text x="${box.x + box.width / 2}" y="${box.y + box.height / 2 + 4}" font-size="12" text-anchor="middle" fill="#64748b">[图片] ${escXml(ctrl.label)}</text>`,
      );
      break;
    }
    case "table": {
      const hasLbl = Boolean(ctrl.label && ctrl.label !== ctrl.id);
      const topY = hasLbl ? box.y + 20 : box.y;
      const tblH = box.height - (hasLbl ? 20 : 0);
      if (hasLbl) {
        parts.push(`<text x="${box.x}" y="${box.y + 14}" font-size="12" fill="#475569">${escXml(ctrl.label)}</text>`);
      }
      parts.push(
        `<rect x="${box.x}" y="${topY}" width="${box.width}" height="${tblH}" rx="8" fill="#ffffff" stroke="#cbd5e1"/>`,
        `<rect x="${box.x}" y="${topY}" width="${box.width}" height="30" rx="8" fill="#f1f5f9" stroke="#cbd5e1"/>`,
      );
      const cols = ctrl.options && ctrl.options.length > 0 ? ctrl.options : ["名称", "状态"];
      const colW = box.width / cols.length;
      cols.forEach((col, cIdx) => {
        parts.push(
          `<text x="${box.x + cIdx * colW + 8}" y="${topY + 19}" font-size="11.5" font-weight="600" fill="#334155">${escXml(truncateText(col, colW - 14, 11.5))}</text>`,
        );
      });
      const rows = ctrl.rows && ctrl.rows.length > 0 ? ctrl.rows : [cols.map(() => "—")];
      rows.forEach((row, rIdx) => {
        const ry = topY + 30 + rIdx * 32;
        if (rIdx > 0) {
          parts.push(`<line x1="${box.x}" y1="${ry}" x2="${box.x + box.width}" y2="${ry}" stroke="#e2e8f0"/>`);
        }
        cols.forEach((_c, cIdx) => {
          parts.push(
            `<text x="${box.x + cIdx * colW + 8}" y="${ry + 20}" font-size="11.5" fill="#0f172a">${escXml(truncateText(row[cIdx] ?? "", colW - 14, 11.5))}</text>`,
          );
        });
      });
      break;
    }
    case "searchbar": {
      const isTrigger =
        Boolean(ctrl.action) &&
        !(ctrl.action?.branches && ctrl.action.branches.length > 0) &&
        ctrl.action!.steps.some((s) => s.type === "navigate" || s.type === "open");
      const ph = ctrl.placeholder ?? ctrl.label ?? "搜索...";
      parts.push(
        `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="${isTrigger ? 18 : 8}" fill="${isTrigger ? "#f1f5f9" : "#ffffff"}" stroke="${isTrigger ? "#cbd5e1" : "#94a3b8"}"/>`,
        `<text x="${box.x + 12}" y="${box.y + Math.round(box.height / 2 + 4)}" font-size="12.5" fill="#64748b">🔍 ${escXml(truncateText(ph, box.width - (isTrigger ? 36 : 86), 12.5))}</text>`,
      );
      if (!isTrigger) {
        parts.push(
          `<rect x="${box.x + box.width - 54}" y="${box.y + 5}" width="48" height="${box.height - 10}" rx="6" fill="#0f172a"/>`,
          `<text x="${box.x + box.width - 30}" y="${box.y + 25}" font-size="11.5" text-anchor="middle" fill="#ffffff">搜索</text>`,
        );
      }
      break;
    }
    case "tile": {
      const isDone = ctrl.tone === "success";
      const isMuted = ctrl.tone === "muted";
      parts.push(
        `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="8" fill="${isDone ? "#f0fdf4" : isMuted ? "#f8fafc" : "#ffffff"}" stroke="${isDone ? "#86efac" : "#cbd5e1"}"/>`,
        ctrl.subtitle
          ? `<text x="${box.x + box.width / 2}" y="${box.y + 26}" font-size="10" text-anchor="middle" fill="#64748b">${escXml(truncateText(ctrl.subtitle, box.width - 8, 10))}</text>`
          : "",
        `<text x="${box.x + box.width / 2}" y="${box.y + (ctrl.subtitle ? 51 : 42)}" font-size="20" font-weight="700" text-anchor="middle" fill="${isMuted ? "#64748b" : "#0f172a"}">${escXml(truncateText(ctrl.label, box.width - 8, 20))}</text>`,
        ctrl.badge
          ? `<text x="${box.x + box.width - 5}" y="${box.y + 12}" font-size="9" font-weight="600" text-anchor="end" fill="${isDone ? "#15803d" : "#2563eb"}">${escXml(ctrl.badge.slice(0, 2))}</text>`
          : "",
      );
      break;
    }
    case "stepper": {
      const steps = ctrl.options ?? [];
      const activeIdx = Math.max(0, steps.indexOf(String(ctrl.defaultValue ?? steps[0] ?? "")));
      parts.push(
        `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="8" fill="#f8fafc" stroke="#e2e8f0"/>`,
      );
      const sw = steps.length > 0 ? (box.width - 12) / steps.length : box.width - 12;
      steps.forEach((st, idx) => {
        parts.push(
          `<text x="${box.x + 6 + idx * sw + sw / 2}" y="${box.y + 26}" font-size="11.5" font-weight="${idx <= activeIdx ? "600" : "400"}" text-anchor="middle" fill="${idx <= activeIdx ? "#2563eb" : "#94a3b8"}">${escXml(truncateText(`${idx + 1}. ${st}`, sw - 8, 11.5))}</text>`,
        );
      });
      break;
    }
    case "stat": {
      const accent =
        ctrl.tone === "success" ? "#15803d" : ctrl.tone === "error" ? "#dc2626" : ctrl.tone === "warning" ? "#b45309" : "#0f172a";
      parts.push(
        `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="8" fill="#f8fafc" stroke="#cbd5e1"/>`,
        `<text x="${box.x + 12}" y="${box.y + 22}" font-size="11" fill="#64748b">${escXml(truncateText(ctrl.label, box.width - 24, 11))}</text>`,
        `<text x="${box.x + 12}" y="${box.y + 48}" font-size="18" font-weight="700" fill="${accent}">${escXml(truncateText(ctrl.subtitle ?? "—", box.width - 24, 18))}</text>`,
      );
      break;
    }
    case "empty": {
      parts.push(
        `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="10" fill="#f8fafc" stroke="#cbd5e1" stroke-dasharray="5 4"/>`,
        `<text x="${box.x + box.width / 2}" y="${box.y + 38}" font-size="13.5" font-weight="500" text-anchor="middle" fill="#475569">${escXml(ctrl.label)}</text>`,
        ctrl.subtitle
          ? `<text x="${box.x + box.width / 2}" y="${box.y + 60}" font-size="11.5" text-anchor="middle" fill="#94a3b8">${escXml(ctrl.subtitle)}</text>`
          : "",
      );
      break;
    }
    case "note": {
      parts.push(
        `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="6" fill="#fefce8" stroke="#eab308" stroke-dasharray="4 3"/>`,
        `<text x="${box.x + 10}" y="${box.y + 22}" font-size="12" fill="#854d0e">备注：${escXml(ctrl.label)}</text>`,
      );
      break;
    }
  }

  return parts.join("\n");
}

function renderScreenCardSvg(
  screen: ResolvedScreen,
  frame: FrameBox,
  layout: LayoutResult,
): string {
  const parts: string[] = [];
  const bg = screen.stateName === "error" ? "#fffbfb" : screen.stateName === "pending" ? "#f8fafc" : "#ffffff";
  const border =
    screen.stateName === "error"
      ? "#fca5a5"
      : screen.kind === "drawer"
        ? "#a78bfa"
        : screen.kind === "modal"
          ? "#f59e0b"
          : screen.isEntry
            ? "#3b82f6"
            : "#cbd5e1";

  const hdrBg =
    screen.isEntry
      ? "#eff6ff"
      : screen.kind === "drawer"
        ? "#f5f3ff"
        : screen.kind === "modal"
          ? "#fffbeb"
          : "#f8fafc";

  const headerH = screen.kind === "page" ? 54 : 50;

  const tags: string[] = [];
  if (screen.isEntry) tags.push("ENTRY");
  if (screen.kind !== "page") tags.push(screen.kind.toUpperCase());
  if (screen.stateName !== "default") tags.push(screen.stateName);

  const badge = tags.join(" · ");
  const bw = badge
    ? Math.min(Math.floor(frame.width * 0.48), Math.max(58, Math.ceil(estimateTextWidth(badge, 10) + 16)))
    : 0;
  const titleMaxW = badge ? Math.max(84, frame.width - bw - 34) : frame.width - 32;
  const safeTitle = truncateText(interpolateTemplate(screen.title), titleMaxW, 14);

  parts.push(
    `<g data-screen="${escXml(screen.id)}">`,
    `<rect x="${frame.x}" y="${frame.y}" width="${frame.width}" height="${frame.height}" rx="10" fill="${bg}" stroke="${border}" stroke-width="1.5"/>`,
    `<rect x="${frame.x}" y="${frame.y}" width="${frame.width}" height="${headerH}" rx="10" fill="${hdrBg}" stroke="${border}" stroke-width="1"/>`,
    `<text x="${frame.x + 16}" y="${frame.y + 32}" font-size="14" font-weight="600" fill="#0f172a">${escXml(safeTitle)}</text>`,
  );

  if (badge) {
    const safeBadge = truncateText(badge, bw - 10, 10);
    parts.push(
      `<rect x="${frame.x + frame.width - bw - 12}" y="${frame.y + 15}" width="${bw}" height="22" rx="6" fill="#ffffff" stroke="${border}"/>`,
      `<text x="${frame.x + frame.width - bw / 2 - 12}" y="${frame.y + 30}" font-size="10" font-weight="600" text-anchor="middle" fill="#334155">${escXml(safeBadge)}</text>`,
    );
  }

  for (const sec of layout.sections.filter((s) => s.screenId === screen.id)) {
    const isDashed = sec.tone === "dashed";
    const isMuted = sec.tone === "muted";
    parts.push(
      `<rect x="${sec.x}" y="${sec.y}" width="${sec.width}" height="${sec.height}" rx="10" fill="${isMuted || isDashed ? "#f8fafc" : "#ffffff"}" stroke="${isDashed ? "#94a3b8" : "#cbd5e1"}" stroke-width="1.25"${isDashed ? ' stroke-dasharray="5 4"' : ""}/>`,
      sec.title
        ? `<text x="${sec.x + 12}" y="${sec.y + 21}" font-size="12" font-weight="600" fill="#475569">${escXml(interpolateTemplate(sec.title))}</text>`
        : "",
    );
  }

  for (const ctrl of screen.controls) {
    const box = layout.controls.get(`${screen.id}::${ctrl.id}`);
    if (box) parts.push(renderControlSvg(ctrl, box));
  }

  if (screen.backRule) {
    const hasClose = screen.backRule.steps.some((s) => s.type === "close");
    const nav = screen.backRule.steps.find((s) => s.type === "navigate");
    const label = hasClose
      ? "← 返回：关闭"
      : nav && nav.type === "navigate"
        ? `← 返回：${nav.target}`
        : "← 返回";
    parts.push(
      `<text x="${frame.x + 16}" y="${frame.y + frame.height - 12}" font-size="11" fill="#64748b">${escXml(label)}</text>`,
    );
  }

  parts.push(`</g>`);
  return parts.join("\n");
}

/**
 * Renders a single screen/state (or full flow overview) to a clean, self-contained SVG
 * for headless `tapux_shot` and automated visual inspection.
 */
export function renderScreenToSvg(
  graph: ResolvedGraph,
  screenId?: string,
  layoutOverride?: LayoutResult,
): { svg: string; width: number; height: number } {
  const layout = layoutOverride ?? computeFlowLayout(graph);
  const fontStack = `-apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", sans-serif`;

  if (screenId) {
    const screen = graph.screens.get(screenId);
    const frame = layout.frames.get(screenId);
    if (!screen || !frame) {
      return {
        svg: `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="120"><rect width="360" height="120" fill="#fef2f2"/><text x="20" y="64" font-family='${fontStack}' font-size="14" fill="#b91c1c">Screen not found: ${escXml(screenId)}</text></svg>`,
        width: 360,
        height: 120,
      };
    }
    const pad = 24;
    const width = frame.width + pad * 2;
    const height = frame.height + pad * 2;
    const tx = pad - frame.x;
    const ty = pad - frame.y;
    const body = renderScreenCardSvg(screen, frame, layout);
    const svg = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
      `<style>text { font-family: ${fontStack}; }</style>`,
      `<rect width="${width}" height="${height}" fill="#f1f5f9"/>`,
      `<g transform="translate(${tx}, ${ty})">`,
      body,
      `</g>`,
      `</svg>`,
    ].join("\n");
    return { svg, width, height };
  }

  // Full flow overview SVG (with subtle column swimlanes + clean primary edges for multi-screen boards)
  const padTop = 140;
  const pad = 72;
  const width = Math.max(600, Math.ceil(layout.bounds.width + pad * 2));
  const height = Math.max(400, Math.ceil(layout.bounds.height + padTop + pad));
  const tx = pad - layout.bounds.minX;
  const ty = padTop - layout.bounds.minY;

  const lanes: string[] = [];
  for (const baseId of graph.baseScreens) {
    const baseScreen = graph.screens.get(baseId);
    const baseFrame = layout.frames.get(baseId);
    if (!baseScreen || !baseFrame) continue;
    const variantIds = graph.variantsByBase.get(baseId) ?? [];
    let maxY = baseFrame.y + baseFrame.height;
    let maxX = baseFrame.x + baseFrame.width;
    for (const vId of variantIds) {
      const vf = layout.frames.get(vId);
      if (vf) {
        maxY = Math.max(maxY, vf.y + vf.height);
        maxX = Math.max(maxX, vf.x + vf.width);
      }
    }
    const bg =
      baseScreen.kind === "drawer"
        ? "#f5f3ff"
        : baseScreen.kind === "modal"
          ? "#fffbeb"
          : baseScreen.isEntry
            ? "#eff6ff"
            : "#edf2f7";
    const stroke =
      baseScreen.kind === "drawer"
        ? "#c4b5fd"
        : baseScreen.kind === "modal"
          ? "#fcd34d"
          : baseScreen.isEntry
            ? "#93c5fd"
            : "#cbd5e1";
    lanes.push(
      `<rect x="${baseFrame.x - 24}" y="${baseFrame.y - 64}" width="${maxX - baseFrame.x + 48}" height="${maxY - baseFrame.y + 90}" rx="18" fill="${bg}" stroke="${stroke}" stroke-dasharray="6 4"/>`,
      `<text x="${baseFrame.x}" y="${baseFrame.y - 34}" font-size="18" font-weight="700" fill="#0f172a">${escXml(truncateText(interpolateTemplate(baseScreen.title), baseFrame.width - 8, 18))}</text>`,
      `<text x="${baseFrame.x}" y="${baseFrame.y - 14}" font-size="12" fill="#64748b">#${escXml(baseId)}${variantIds.length > 0 ? ` · ${variantIds.length + 1} 态` : ""}</text>`,
    );
  }

  const cards: string[] = [];
  for (const id of graph.screenOrder) {
    const s = graph.screens.get(id);
    const f = layout.frames.get(id);
    if (s && f) cards.push(renderScreenCardSvg(s, f, layout));
  }

  const allRouted = routeFlowEdges(graph, layout);
  const showAll = allRouted.length <= 12;
  const visibleEdges = showAll ? allRouted : allRouted.filter((r) => r.tier === "primary");
  const edgeSvgs: string[] = [];
  for (const r of visibleEdges) {
    const pts = r.points.map(([dx, dy]) => `${Math.round(r.startX + dx)},${Math.round(r.startY + dy)}`).join(" ");
    const dash = r.dashed ? ` stroke-dasharray="5 4"` : "";
    const colorId = r.strokeColor.slice(1);
    edgeSvgs.push(
      `<polyline points="${pts}" fill="none" stroke="${r.strokeColor}" stroke-width="2"${dash} marker-end="url(#arrow-${colorId})"/>`,
      `<rect x="${Math.round(r.labelBox.x)}" y="${Math.round(r.labelBox.y)}" width="${Math.round(r.labelBox.width)}" height="${Math.round(r.labelBox.height)}" rx="10" fill="#ffffff" stroke="${r.strokeColor}"/>`,
      `<text x="${Math.round(r.labelBox.x + r.labelBox.width / 2)}" y="${Math.round(r.labelBox.y + 14.5)}" font-size="10.5" text-anchor="middle" fill="${r.strokeColor}">${escXml(r.labelBox.text)}</text>`,
    );
  }

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<defs>`,
    `<marker id="arrow-2563eb" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#2563eb"/></marker>`,
    `<marker id="arrow-dc2626" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#dc2626"/></marker>`,
    `<marker id="arrow-16a34a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#16a34a"/></marker>`,
    `<marker id="arrow-64748b" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#64748b"/></marker>`,
    `</defs>`,
    `<style>text { font-family: ${fontStack}; }</style>`,
    `<rect width="${width}" height="${height}" fill="#f8fafc"/>`,
    `<g transform="translate(${tx}, ${ty})">`,
    ...lanes,
    ...cards,
    ...edgeSvgs,
    `</g>`,
    `</svg>`,
  ].join("\n");

  return { svg, width, height };
}
