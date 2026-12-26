import type {
  ControlBox,
  Diagnostic,
  FrameBox,
  GraphEdge,
  LayoutResult,
  ResolvedControl,
  ResolvedGraph,
  ResolvedScreen,
  ScreenSpec,
  SharedLayoutSpec,
  TapuxControlCustomData,
  TapuxDocument,
  TapuxEdgeCustomData,
  TapuxExcalidrawFile,
  TapuxFrameCustomData,
} from "./types.ts";
import {
  computeFlowLayout,
  computeOptionCols,
  estimateTextWidth,
  routeFlowEdges,
  truncateText,
  wrapText,
  type LayoutOptions,
} from "./layout.ts";
import { formatFieldCondition } from "./dsl.ts";
import { interpolateTemplate } from "./runtime.ts";

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h % 2147483640) + 1;
}

function baseElement(
  id: string,
  type: string,
  x: number,
  y: number,
  width: number,
  height: number,
  extra: Record<string, any> = {},
): Record<string, any> {
  return {
    id,
    type,
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
    angle: 0,
    strokeColor: "#1e293b",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 1.5,
    strokeStyle: "solid",
    roughness: 0,
    opacity: 100,
    groupIds: [],
    frameId: null,
    index: null,
    roundness: null,
    seed: hashSeed(id),
    version: 1,
    versionNonce: hashSeed(`${id}:v1`),
    isDeleted: false,
    boundElements: null,
    updated: 1700000000000,
    link: null,
    locked: false,
    ...extra,
  };
}

function makeTextEl(
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  text: string,
  opts: {
    fontSize?: number;
    color?: string;
    align?: "left" | "center" | "right";
    verticalAlign?: "top" | "middle";
    frameId?: string | null;
    customData?: Record<string, any>;
    containerId?: string | null;
    fontFamily?: number;
  } = {},
): Record<string, any> {
  const fontSize = opts.fontSize ?? 14;
  return baseElement(id, "text", x, y, width, height, {
    strokeColor: opts.color ?? "#0f172a",
    backgroundColor: "transparent",
    text,
    originalText: text,
    fontSize,
    fontFamily: opts.fontFamily ?? 2, // Helvetica / crisp sans for high legibility on CJK & Latin
    textAlign: opts.align ?? "left",
    verticalAlign: opts.verticalAlign ?? "top",
    lineHeight: 1.35,
    containerId: opts.containerId ?? null,
    autoResize: true,
    frameId: opts.frameId ?? null,
    ...(opts.customData ? { customData: opts.customData } : {}),
  });
}

function surfaceBadgeText(screen: ResolvedScreen): string {
  const tags: string[] = [];
  if (screen.isEntry) tags.push("ENTRY");
  if (screen.kind === "modal") tags.push("MODAL");
  else if (screen.kind === "drawer") {
    const shortPlace =
      screen.placement === "right"
        ? "R"
        : screen.placement === "left"
          ? "L"
          : screen.placement === "bottom"
            ? "B"
            : "";
    tags.push(shortPlace ? `DRAWER·${shortPlace}` : "DRAWER");
  } else if (screen.kind === "overlay") tags.push("OVERLAY");
  if (screen.stateName !== "default") tags.push(screen.stateName);
  return tags.join(" · ");
}

function buildScreenElements(
  screen: ResolvedScreen,
  rawSpec: ScreenSpec,
  frame: FrameBox,
  layout: LayoutResult,
  doc: TapuxDocument,
  includeFlowMeta: boolean,
): Record<string, any>[] {
  const elements: Record<string, any>[] = [];
  const frameId = `tapux-frame-${screen.id}`;

  const frameCustomData: TapuxFrameCustomData = {
    version: 1,
    role: "screen",
    ...(includeFlowMeta
      ? {
          flowTitle: doc.title,
          flowPreset: doc.preset,
          sharedLayouts: doc.shared,
        }
      : {}),
    screenId: screen.id,
    baseScreenId: screen.baseScreenId,
    stateName: screen.stateName,
    isEntry: screen.isEntry,
    screenSpec: rawSpec,
  };

  // 1. Standard Excalidraw Frame element
  const frameTitle =
    screen.stateName !== "default"
      ? `${screen.id} (${screen.kind})`
      : `${interpolateTemplate(screen.title)} · #${screen.id}`;

  elements.push(
    baseElement(frameId, "frame", frame.x, frame.y, frame.width, frame.height, {
      name: frameTitle,
      strokeColor: screen.isEntry
        ? "#2563eb"
        : screen.kind === "drawer"
          ? "#7c3aed"
          : screen.kind === "modal"
            ? "#d97706"
            : "#64748b",
      strokeWidth: 1.5,
      customData: { tapux: frameCustomData },
    }),
  );

  // 2. Surface canvas backdrop inside frame
  const bgColor =
    screen.stateName === "error"
      ? "#fffbfb"
      : screen.stateName === "pending"
        ? "#f8fafc"
        : "#ffffff";

  const borderColor =
    screen.stateName === "error"
      ? "#f87171"
      : screen.isEntry
        ? "#3b82f6"
        : screen.kind === "drawer"
          ? "#8b5cf6"
          : screen.kind === "modal"
            ? "#f59e0b"
            : "#94a3b8";

  elements.push(
    baseElement(`${frameId}-bg`, "rectangle", frame.x, frame.y, frame.width, frame.height, {
      frameId,
      strokeColor: borderColor,
      backgroundColor: bgColor,
      strokeWidth: 2,
      roundness: { type: 3, value: screen.kind === "modal" ? 14 : 10 },
      customData: {
        tapux: {
          version: 1,
          role: "screen-bg",
          screenId: screen.id,
        },
      },
    }),
  );

  // 3. Header strip + title + surface badges
  const headerH = screen.kind === "page" ? 54 : 50;
  elements.push(
    baseElement(`${frameId}-hdr`, "rectangle", frame.x, frame.y, frame.width, headerH, {
      frameId,
      strokeColor: borderColor,
      backgroundColor:
        screen.isEntry
          ? "#eff6ff"
          : screen.kind === "drawer"
            ? "#f5f3ff"
            : screen.kind === "modal"
              ? "#fffbeb"
              : "#f8fafc",
      strokeWidth: 1,
      roundness: null,
    }),
  );

  const badge = surfaceBadgeText(screen);
  const bw = badge
    ? Math.min(Math.floor(frame.width * 0.48), Math.max(62, Math.ceil(estimateTextWidth(badge, 10) + 16)))
    : 0;
  const titleMaxW = badge ? Math.max(84, frame.width - bw - 34) : frame.width - 32;
  const displayTitle = truncateText(interpolateTemplate(screen.title), titleMaxW, 14);
  elements.push(
    makeTextEl(
      `${frameId}-title`,
      frame.x + 16,
      frame.y + 16,
      titleMaxW,
      22,
      displayTitle,
      {
        fontSize: 14,
        color: "#0f172a",
        frameId,
      },
    ),
  );

  if (badge) {
    const displayBadge = truncateText(badge, bw - 10, 10);
    elements.push(
      baseElement(
        `${frameId}-badge-bg`,
        "rectangle",
        frame.x + frame.width - bw - 12,
        frame.y + 14,
        bw,
        22,
        {
          frameId,
          strokeColor: screen.isEntry ? "#93c5fd" : "#cbd5e1",
          backgroundColor: screen.isEntry ? "#dbeafe" : "#ffffff",
          strokeWidth: 1,
          roundness: { type: 3, value: 6 },
        },
      ),
    );
    elements.push(
      makeTextEl(
        `${frameId}-badge-txt`,
        frame.x + frame.width - bw - 8,
        frame.y + 18,
        bw - 8,
        15,
        displayBadge,
        {
          fontSize: 10,
          color: screen.isEntry ? "#1d4ed8" : "#475569",
          align: "center",
          frameId,
        },
      ),
    );
  }

  // 3.5 Section container boxes inside frame (drawn behind their child controls!)
  for (const sec of layout.sections.filter((s) => s.screenId === screen.id)) {
    const isMuted = sec.tone === "muted";
    const isDashed = sec.tone === "dashed";
    elements.push(
      baseElement(`${frameId}-sec-${sec.sectionId}`, "rectangle", sec.x, sec.y, sec.width, sec.height, {
        frameId,
        strokeColor: isDashed ? "#94a3b8" : "#cbd5e1",
        backgroundColor: isMuted || isDashed ? "#f8fafc" : "#ffffff",
        strokeWidth: 1.25,
        strokeStyle: isDashed ? "dashed" : "solid",
        roundness: { type: 3, value: 10 },
      }),
    );
    if (sec.title) {
      elements.push(
        makeTextEl(`${frameId}-sec-${sec.sectionId}-t`, sec.x + 12, sec.y + 9, sec.width - 24, 16, interpolateTemplate(sec.title), {
          fontSize: 12,
          color: "#475569",
          frameId,
        }),
      );
    }
  }

  // 4. Controls inside frame
  for (const ctrl of screen.controls) {
    const box = layout.controls.get(`${screen.id}::${ctrl.id}`);
    if (!box) continue;
    elements.push(...buildControlElements(screen, ctrl, box, frameId));
  }

  // 5. Footer rule & note indicators (e.g. `back -> close`)
  const footerNotes: string[] = [];
  if (screen.backRule) {
    const hasClose = screen.backRule.steps.some((s) => s.type === "close");
    const nav = screen.backRule.steps.find((s) => s.type === "navigate");
    footerNotes.push(
      hasClose
        ? "← 返回：关闭当前层"
        : nav && nav.type === "navigate"
          ? `← 返回：回到 ${nav.target}`
          : "← 返回：上一页",
    );
  }
  if (screen.disabledControlIds.length > 0) {
    footerNotes.push(`🔒 等待禁用: ${screen.disabledControlIds.map((id) => `#${id}`).join(", ")}`);
  }

  if (footerNotes.length > 0) {
    const footerText = footerNotes.join("  ·  ");
    elements.push(
      makeTextEl(
        `${frameId}-footer`,
        frame.x + 16,
        frame.y + frame.height - 28,
        frame.width - 32,
        18,
        footerText,
        {
          fontSize: 11,
          color: "#64748b",
          frameId,
        },
      ),
    );
  }

  return elements;
}

function buildControlElements(
  screen: ResolvedScreen,
  rawCtrl: ResolvedControl,
  box: ControlBox,
  frameId: string,
): Record<string, any>[] {
  const ctrl: ResolvedControl = {
    ...rawCtrl,
    label: interpolateTemplate(rawCtrl.label),
    ...(rawCtrl.subtitle ? { subtitle: interpolateTemplate(rawCtrl.subtitle) } : {}),
    ...(rawCtrl.badge ? { badge: interpolateTemplate(rawCtrl.badge) } : {}),
    ...(rawCtrl.options ? { options: rawCtrl.options.map((o) => interpolateTemplate(o)) } : {}),
  };
  const els: Record<string, any>[] = [];
  const baseId = `tapux-ctrl-${screen.id}-${ctrl.id}`;
  const customData: { tapux: TapuxControlCustomData } = {
    tapux: {
      version: 1,
      role: "control",
      screenId: screen.id,
      controlId: ctrl.id,
      controlType: ctrl.type,
      label: ctrl.label,
    },
  };

  const disabled = ctrl.effectiveDisabled;

  // Optional subtle conditional-visibility / conditional-enable indicators on Flow canvas
  let drawBox = box;
  if (ctrl.visibleWhen) {
    const condText = `条件显示: ${formatFieldCondition(ctrl.visibleWhen)}`;
    els.push(
      makeTextEl(`${baseId}-cond`, drawBox.x, drawBox.y, drawBox.width, 14, truncateText(condText, drawBox.width, 10), {
        fontSize: 10,
        color: "#7c3aed",
        frameId,
      }),
    );
    drawBox = { ...drawBox, y: drawBox.y + 16, height: Math.max(24, drawBox.height - 16) };
  }
  if (ctrl.enabledWhen) {
    const condText = `条件启用: ${formatFieldCondition(ctrl.enabledWhen)}`;
    els.push(
      makeTextEl(`${baseId}-encond`, drawBox.x, drawBox.y, drawBox.width, 14, truncateText(condText, drawBox.width, 10), {
        fontSize: 10,
        color: "#b45309",
        frameId,
      }),
    );
    drawBox = { ...drawBox, y: drawBox.y + 16, height: Math.max(24, drawBox.height - 16) };
  }
  box = drawBox;

  switch (ctrl.type) {
    case "heading": {
      const fz = ctrl.size === "sm" || ctrl.group?.kind === "bar" ? 14.5 : 18;
      const m = wrapText(ctrl.label, box.width, fz);
      els.push(
        makeTextEl(baseId, box.x, box.y + 2, box.width, m.height, m.lines.join("\n"), {
          fontSize: fz,
          color: "#0f172a",
          frameId,
          customData,
        }),
      );
      break;
    }

    case "text": {
      const isCallout = ctrl.tone === "error" || ctrl.tone === "warning" || ctrl.tone === "success";
      const m = wrapText(ctrl.label, box.width - (isCallout ? 24 : 4), 14);
      if (isCallout) {
        const colors =
          ctrl.tone === "error"
            ? { bg: "#fef2f2", stroke: "#ef4444", text: "#b91c1c" }
            : ctrl.tone === "warning"
              ? { bg: "#fffbeb", stroke: "#f59e0b", text: "#b45309" }
              : { bg: "#f0fdf4", stroke: "#22c55e", text: "#15803d" };
        els.push(
          baseElement(baseId, "rectangle", box.x, box.y, box.width, box.height, {
            frameId,
            strokeColor: colors.stroke,
            backgroundColor: colors.bg,
            strokeWidth: 1.25,
            roundness: { type: 3, value: 8 },
            customData,
          }),
        );
        els.push(
          makeTextEl(
            `${baseId}-t`,
            box.x + 12,
            box.y + Math.max(8, (box.height - m.height) / 2),
            box.width - 24,
            m.height,
            m.lines.join("\n"),
            { fontSize: 13, color: colors.text, frameId },
          ),
        );
      } else {
        els.push(
          makeTextEl(baseId, box.x, box.y + 2, box.width, m.height, m.lines.join("\n"), {
            fontSize: 13,
            color: ctrl.tone === "muted" ? "#64748b" : "#334155",
            frameId,
            customData,
          }),
        );
      }
      break;
    }

    case "badge": {
      const w = Math.min(box.width, Math.max(72, estimateTextWidth(ctrl.label, 12) + 24));
      els.push(
        baseElement(baseId, "rectangle", box.x, box.y, w, 26, {
          frameId,
          strokeColor: "#94a3b8",
          backgroundColor: "#f1f5f9",
          strokeWidth: 1,
          roundness: { type: 3, value: 12 },
          customData,
        }),
      );
      els.push(
        makeTextEl(`${baseId}-t`, box.x + 8, box.y + 5, w - 16, 16, ctrl.label, {
          fontSize: 12,
          color: "#334155",
          align: "center",
          frameId,
        }),
      );
      break;
    }

    case "divider": {
      els.push(
        baseElement(baseId, "line", box.x, box.y + 6, box.width, 0, {
          frameId,
          strokeColor: "#e2e8f0",
          strokeWidth: 1,
          points: [
            [0, 0],
            [box.width, 0],
          ],
          customData,
        }),
      );
      break;
    }

    case "button": {
      const isCompact = ctrl.size === "sm" || ctrl.group?.kind === "bar";
      const isGhost = ctrl.variant === "ghost" || ctrl.variant === "link";
      const isPrimary = ctrl.variant === "primary" || (!ctrl.variant && !isCompact && Boolean(ctrl.action));
      const isDanger = ctrl.variant === "danger";
      const bg = disabled
        ? "#e2e8f0"
        : isDanger
          ? "#ef4444"
          : isPrimary
            ? "#1e293b"
            : isGhost
              ? "#f1f5f9"
              : "#ffffff";
      const stroke = disabled
        ? "#94a3b8"
        : isDanger
          ? "#dc2626"
          : isGhost
            ? "#cbd5e1"
            : isPrimary
              ? "#1e293b"
              : "#94a3b8";
      const textColor = disabled
        ? "#64748b"
        : isPrimary || isDanger
          ? "#ffffff"
          : isGhost
            ? "#2563eb"
            : "#0f172a";

      els.push(
        baseElement(baseId, "rectangle", box.x, box.y, box.width, box.height, {
          frameId,
          strokeColor: stroke,
          backgroundColor: bg,
          strokeWidth: isGhost ? 1 : 1.5,
          strokeStyle: disabled ? "dashed" : "solid",
          roundness: { type: 3, value: isCompact ? 6 : 8 },
          customData,
        }),
      );
      const baseFontSize = isCompact ? 12 : 14;
      const fullDisabledLabel = `${ctrl.label} (已禁用)`;
      const innerBtnW = Math.max(36, box.width - 14);
      const displayLabel = disabled
        ? estimateTextWidth(fullDisabledLabel, baseFontSize) <= innerBtnW
          ? fullDisabledLabel
          : truncateText(ctrl.label, innerBtnW, baseFontSize)
        : isCompact
          ? truncateText(ctrl.label, innerBtnW, baseFontSize)
          : ctrl.label;
      const btnFontSize = disabled && displayLabel === fullDisabledLabel ? 12.5 : baseFontSize;
      const m = wrapText(displayLabel, innerBtnW, btnFontSize);
      els.push(
        makeTextEl(
          `${baseId}-t`,
          box.x + 7,
          box.y + Math.max(6, (box.height - m.height) / 2),
          innerBtnW,
          m.height,
          m.lines.join("\n"),
          { fontSize: btnFontSize, color: textColor, align: "center", frameId },
        ),
      );
      break;
    }

    case "select":
    case "radio": {
      els.push(
        makeTextEl(`${baseId}-lbl`, box.x, box.y, box.width, 18, ctrl.label, {
          fontSize: 12,
          color: "#475569",
          frameId,
        }),
      );
      const opts = ctrl.options ?? [];
      const rowY = box.y + 22;
      const rowH = box.height - 22;
      els.push(
        baseElement(baseId, "rectangle", box.x, rowY, box.width, rowH, {
          frameId,
          strokeColor: "#cbd5e1",
          backgroundColor: "#f8fafc",
          strokeWidth: 1.25,
          roundness: { type: 3, value: 8 },
          customData,
        }),
      );
      const cols = computeOptionCols(opts, box.width);
      const cellW = (box.width - 12 - (cols - 1) * 6) / cols;
      opts.forEach((opt, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const ox = box.x + 6 + col * (cellW + 6);
        const oy = rowY + 6 + row * 34;
        const selected = ctrl.defaultValue === opt;
        els.push(
          baseElement(`${baseId}-opt-${i}`, "rectangle", ox, oy, cellW, 28, {
            frameId,
            strokeColor: selected ? "#2563eb" : "#cbd5e1",
            backgroundColor: selected ? "#dbeafe" : "#ffffff",
            strokeWidth: selected ? 1.5 : 1,
            roundness: { type: 3, value: 6 },
          }),
        );
        els.push(
          makeTextEl(`${baseId}-opt-${i}-t`, ox + 6, oy + 6, cellW - 12, 16, truncateText(opt, cellW - 12, 12), {
            fontSize: 12,
            color: selected ? "#1d4ed8" : "#334155",
            align: "center",
            frameId,
          }),
        );
      });
      break;
    }

    case "input":
    case "textarea": {
      const lbl = ctrl.required ? `${ctrl.label} *` : ctrl.label;
      els.push(
        makeTextEl(`${baseId}-lbl`, box.x, box.y, box.width, 18, lbl, {
          fontSize: 12,
          color: "#475569",
          frameId,
        }),
      );
      els.push(
        baseElement(baseId, "rectangle", box.x, box.y + 22, box.width, box.height - 22, {
          frameId,
          strokeColor: "#94a3b8",
          backgroundColor: disabled ? "#f1f5f9" : "#ffffff",
          strokeWidth: 1.25,
          roundness: { type: 3, value: 6 },
          customData,
        }),
      );
      const ph = ctrl.placeholder ?? `输入${ctrl.label}...`;
      els.push(
        makeTextEl(`${baseId}-ph`, box.x + 10, box.y + 32, box.width - 20, 18, ph, {
          fontSize: 12,
          color: "#94a3b8",
          frameId,
        }),
      );
      break;
    }

    case "switch":
    case "checkbox": {
      const checked = ctrl.defaultValue === true;
      els.push(
        baseElement(baseId, "rectangle", box.x, box.y, box.width, box.height, {
          frameId,
          strokeColor: "#e2e8f0",
          backgroundColor: "#ffffff",
          strokeWidth: 1,
          roundness: { type: 3, value: 6 },
          customData,
        }),
      );
      const marker =
        ctrl.type === "switch" ? (checked ? "[●  ] " : "[  ○] ") : checked ? "[✓] " : "[  ] ";
      els.push(
        makeTextEl(`${baseId}-t`, box.x + 12, box.y + 10, box.width - 24, 18, `${marker}${ctrl.label}`, {
          fontSize: 13,
          color: "#1e293b",
          frameId,
        }),
      );
      break;
    }

    case "tabs": {
      const opts = ctrl.options ?? [];
      const hasCustomLabel = Boolean(ctrl.label && ctrl.label !== ctrl.id);
      const topOffset = hasCustomLabel ? 20 : 0;
      if (hasCustomLabel) {
        els.push(
          makeTextEl(`${baseId}-lbl`, box.x, box.y, box.width, 16, ctrl.label, {
            fontSize: 12,
            color: "#475569",
            frameId,
          }),
        );
      }
      const boxY = box.y + topOffset;
      const boxH = box.height - topOffset;
      els.push(
        baseElement(baseId, "rectangle", box.x, boxY, box.width, boxH, {
          frameId,
          strokeColor: "#cbd5e1",
          backgroundColor: "#f1f5f9",
          strokeWidth: 1,
          roundness: { type: 3, value: 8 },
          customData,
        }),
      );
      const cols = Math.min(4, Math.max(1, opts.length));
      const tabW = (box.width - 8) / cols;
      const cellH = opts.length <= 4 ? boxH - 8 : 28;
      opts.forEach((opt, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const selected = ctrl.defaultValue === opt;
        const tx = box.x + 4 + col * tabW;
        const ty = boxY + 4 + row * 32;
        if (selected) {
          els.push(
            baseElement(`${baseId}-tab-${i}`, "rectangle", tx, ty, tabW, cellH, {
              frameId,
              strokeColor: "#cbd5e1",
              backgroundColor: "#ffffff",
              strokeWidth: 1,
              roundness: { type: 3, value: 6 },
            }),
          );
        }
        els.push(
          makeTextEl(`${baseId}-tab-${i}-t`, tx + 3, ty + 6, tabW - 6, 16, truncateText(opt, tabW - 8, 11.5), {
            fontSize: 11.5,
            color: selected ? "#0f172a" : "#64748b",
            align: "center",
            frameId,
          }),
        );
      });
      break;
    }

    case "card": {
      els.push(
        baseElement(baseId, "rectangle", box.x, box.y, box.width, box.height, {
          frameId,
          strokeColor: "#cbd5e1",
          backgroundColor: "#f8fafc",
          strokeWidth: 1.25,
          roundness: { type: 3, value: 8 },
          customData,
        }),
      );
      els.push(
        makeTextEl(`${baseId}-t`, box.x + 12, box.y + 10, box.width - 24, 18, ctrl.label, {
          fontSize: 14,
          color: "#0f172a",
          frameId,
        }),
      );
      if (ctrl.subtitle) {
        els.push(
          makeTextEl(`${baseId}-sub`, box.x + 12, box.y + 32, box.width - 24, 18, ctrl.subtitle, {
            fontSize: 12,
            color: "#64748b",
            frameId,
          }),
        );
      }
      break;
    }

    case "tile": {
      const isDone = ctrl.tone === "success";
      const isMuted = ctrl.tone === "muted";
      els.push(
        baseElement(baseId, "rectangle", box.x, box.y, box.width, box.height, {
          frameId,
          strokeColor: isDone ? "#86efac" : "#cbd5e1",
          backgroundColor: isDone ? "#f0fdf4" : isMuted ? "#f8fafc" : "#ffffff",
          strokeWidth: 1.25,
          roundness: { type: 3, value: 8 },
          customData,
        }),
      );
      if (ctrl.subtitle) {
        els.push(
          makeTextEl(
            `${baseId}-sub`,
            box.x + 4,
            box.y + 16,
            box.width - 8,
            14,
            truncateText(ctrl.subtitle, box.width - 8, 10),
            { fontSize: 10, color: "#64748b", align: "center", frameId },
          ),
        );
      }
      els.push(
        makeTextEl(
          `${baseId}-t`,
          box.x + 4,
          box.y + (ctrl.subtitle ? 33 : 22),
          box.width - 8,
          26,
          truncateText(ctrl.label, box.width - 8, 20),
          { fontSize: 20, color: isMuted ? "#64748b" : "#0f172a", align: "center", frameId },
        ),
      );
      if (ctrl.badge) {
        els.push(
          makeTextEl(`${baseId}-bdg`, box.x + box.width - 20, box.y + 3, 16, 12, ctrl.badge.slice(0, 2), {
            fontSize: 9,
            color: isDone ? "#15803d" : "#2563eb",
            align: "right",
            frameId,
          }),
        );
      }
      break;
    }

    case "item": {
      els.push(
        baseElement(baseId, "rectangle", box.x, box.y, box.width, box.height, {
          frameId,
          strokeColor: "#e2e8f0",
          backgroundColor: "#ffffff",
          strokeWidth: 1,
          roundness: { type: 3, value: 6 },
          customData,
        }),
      );
      const badgeW = ctrl.badge ? Math.min(84, Math.max(36, estimateTextWidth(ctrl.badge, 11) + 14)) : 0;
      const textMaxW = Math.max(40, box.width - 32 - (badgeW ? badgeW + 6 : 0));
      els.push(
        makeTextEl(
          `${baseId}-t`,
          box.x + 12,
          box.y + (ctrl.subtitle ? 10 : 12),
          textMaxW,
          17,
          truncateText(ctrl.label, textMaxW, 13),
          { fontSize: 13, color: "#0f172a", frameId },
        ),
      );
      if (ctrl.subtitle) {
        els.push(
          makeTextEl(
            `${baseId}-sub`,
            box.x + 12,
            box.y + 30,
            textMaxW,
            15,
            truncateText(ctrl.subtitle, textMaxW, 11.5),
            { fontSize: 11.5, color: "#64748b", frameId },
          ),
        );
      }
      if (ctrl.badge) {
        els.push(
          makeTextEl(
            `${baseId}-bdg`,
            box.x + box.width - 22 - badgeW,
            box.y + Math.round((box.height - 15) / 2),
            badgeW,
            15,
            truncateText(ctrl.badge, badgeW, 11),
            { fontSize: 11, color: "#64748b", align: "right", frameId },
          ),
        );
      }
      els.push(
        makeTextEl(
          `${baseId}-chev`,
          box.x + box.width - 20,
          box.y + Math.round((box.height - 16) / 2),
          12,
          16,
          "›",
          { fontSize: 14, color: "#94a3b8", align: "right", frameId },
        ),
      );
      break;
    }

    case "chips": {
      const opts = ctrl.options ?? [];
      const hasCustomLabel = Boolean(ctrl.label && ctrl.label !== ctrl.id);
      let topY = box.y;
      if (hasCustomLabel) {
        els.push(
          makeTextEl(`${baseId}-lbl`, box.x, box.y, box.width, 16, ctrl.label, {
            fontSize: 11.5,
            color: "#475569",
            frameId,
          }),
        );
        topY += 20;
      }
      // Transparent container hitbox for Flow control selection
      els.push(
        baseElement(baseId, "rectangle", box.x, topY, box.width, Math.max(26, box.height - (topY - box.y)), {
          frameId,
          strokeColor: "transparent",
          backgroundColor: "transparent",
          strokeWidth: 0,
          opacity: 0,
          customData,
        }),
      );
      let cx = box.x;
      let cy = topY;
      opts.forEach((opt, idx) => {
        const cw = Math.min(box.width, Math.ceil(estimateTextWidth(opt, 11.5) + 20));
        if (cx > box.x && cx + cw > box.x + box.width + 1) {
          cx = box.x;
          cy += 34;
        }
        const selected = ctrl.defaultValue === opt || (ctrl.defaultValue === undefined && idx === 0);
        els.push(
          baseElement(`${baseId}-c-${idx}`, "rectangle", cx, cy, cw, 26, {
            frameId,
            strokeColor: selected ? "#2563eb" : "#cbd5e1",
            backgroundColor: selected ? "#eff6ff" : "#f8fafc",
            strokeWidth: selected ? 1.5 : 1,
            roundness: { type: 3, value: 13 },
          }),
          makeTextEl(`${baseId}-ct-${idx}`, cx + 4, cy + 5, cw - 8, 15, truncateText(opt, cw - 8, 11.5), {
            fontSize: 11.5,
            color: selected ? "#1d4ed8" : "#334155",
            align: "center",
            frameId,
          }),
        );
        cx += cw + 6;
      });
      break;
    }

    case "progress": {
      const pct = Math.max(0, Math.min(100, ctrl.value ?? 50));
      const fillCol =
        ctrl.tone === "success"
          ? "#16a34a"
          : ctrl.tone === "warning"
            ? "#d97706"
            : ctrl.tone === "error"
              ? "#dc2626"
              : "#2563eb";
      els.push(
        makeTextEl(`${baseId}-lbl`, box.x, box.y, box.width - 44, 16, truncateText(ctrl.label, box.width - 44, 12), {
          fontSize: 12,
          color: "#334155",
          frameId,
        }),
        makeTextEl(`${baseId}-pct`, box.x + box.width - 40, box.y, 40, 16, `${pct}%`, {
          fontSize: 11.5,
          color: fillCol,
          align: "right",
          frameId,
        }),
        baseElement(baseId, "rectangle", box.x, box.y + 22, box.width, 10, {
          frameId,
          strokeColor: "#e2e8f0",
          backgroundColor: "#e2e8f0",
          strokeWidth: 1,
          roundness: { type: 3, value: 5 },
          customData,
        }),
      );
      if (pct > 0) {
        els.push(
          baseElement(`${baseId}-fill`, "rectangle", box.x, box.y + 22, Math.max(8, (box.width * pct) / 100), 10, {
            frameId,
            strokeColor: fillCol,
            backgroundColor: fillCol,
            strokeWidth: 1,
            roundness: { type: 3, value: 5 },
          }),
        );
      }
      break;
    }

    case "chart": {
      const kind = ctrl.chartType ?? "line";
      els.push(
        baseElement(baseId, "rectangle", box.x, box.y, box.width, box.height, {
          frameId,
          strokeColor: "#cbd5e1",
          backgroundColor: "#f8fafc",
          strokeWidth: 1.25,
          roundness: { type: 3, value: 8 },
          customData,
        }),
        makeTextEl(
          `${baseId}-lbl`,
          box.x + 12,
          box.y + 8,
          box.width - 24,
          16,
          truncateText(`${ctrl.label} (${kind})`, box.width - 24, 11.5),
          { fontSize: 11.5, color: "#475569", frameId },
        ),
      );
      const gx = box.x + 14;
      const gy = box.y + 32;
      const gw = Math.max(40, box.width - 28);
      const gh = Math.max(32, box.height - 46);
      if (kind === "bar") {
        const heights = [0.45, 0.72, 0.56, 0.88, 0.65, 0.94];
        const gap = 8;
        const bw = Math.max(8, (gw - gap * (heights.length - 1)) / heights.length);
        heights.forEach((r, idx) => {
          const bh = Math.max(8, Math.round(gh * r));
          els.push(
            baseElement(`${baseId}-b-${idx}`, "rectangle", gx + idx * (bw + gap), gy + gh - bh, bw, bh, {
              frameId,
              strokeColor: idx === heights.length - 1 ? "#2563eb" : "#94a3b8",
              backgroundColor: idx === heights.length - 1 ? "#bfdbfe" : "#cbd5e1",
              strokeWidth: 1,
              roundness: { type: 3, value: 3 },
            }),
          );
        });
      } else if (kind === "pie") {
        const dia = Math.min(gh, gw * 0.48, 78);
        els.push(
          baseElement(`${baseId}-pie`, "ellipse", gx + 10, gy + (gh - dia) / 2, dia, dia, {
            frameId,
            strokeColor: "#2563eb",
            backgroundColor: "#dbeafe",
            strokeWidth: 2,
          }),
          makeTextEl(
            `${baseId}-leg`,
            gx + dia + 24,
            gy + Math.max(4, (gh - 42) / 2),
            Math.max(40, gw - dia - 28),
            42,
            "● 主项 54%\n● 次项 31%\n● 其它 15%",
            { fontSize: 11, color: "#64748b", frameId },
          ),
        );
      } else {
        // Line trend polyline
        const ratios = [0.72, 0.55, 0.62, 0.34, 0.42, 0.14];
        const pts: Array<[number, number]> = ratios.map((r, idx) => [
          (gw * idx) / (ratios.length - 1),
          Math.round(gh * r),
        ]);
        els.push(
          baseElement(`${baseId}-axis`, "line", gx, gy + gh, gw, 0, {
            frameId,
            strokeColor: "#cbd5e1",
            strokeWidth: 1,
            points: [
              [0, 0],
              [gw, 0],
            ],
          }),
          baseElement(`${baseId}-line`, "line", gx, gy, gw, gh, {
            frameId,
            strokeColor: "#2563eb",
            strokeWidth: 2,
            points: pts,
          }),
        );
      }
      break;
    }

    case "upload": {
      els.push(
        baseElement(baseId, "rectangle", box.x, box.y, box.width, box.height, {
          frameId,
          strokeColor: "#94a3b8",
          backgroundColor: "#f8fafc",
          strokeWidth: 1.5,
          strokeStyle: "dashed",
          roundness: { type: 3, value: 10 },
          customData,
        }),
        makeTextEl(
          `${baseId}-t`,
          box.x + 12,
          box.y + Math.max(16, box.height / 2 - (ctrl.subtitle ? 18 : 9)),
          box.width - 24,
          18,
          `↑ ${truncateText(ctrl.label, box.width - 40, 13)}`,
          { fontSize: 13, color: "#334155", align: "center", frameId },
        ),
      );
      if (ctrl.subtitle) {
        els.push(
          makeTextEl(
            `${baseId}-sub`,
            box.x + 12,
            box.y + Math.max(38, box.height / 2 + 4),
            box.width - 24,
            16,
            truncateText(ctrl.subtitle, box.width - 24, 11),
            { fontSize: 11, color: "#94a3b8", align: "center", frameId },
          ),
        );
      }
      break;
    }

    case "bubble": {
      const isUser = ctrl.role === "user";
      const bw = Math.min(box.width, Math.max(96, Math.round(box.width * 0.82)));
      const bx = isUser ? box.x + box.width - bw : box.x;
      const m = wrapText(ctrl.label, bw - 22, 13);
      els.push(
        baseElement(baseId, "rectangle", bx, box.y, bw, box.height, {
          frameId,
          strokeColor: isUser ? "#1e293b" : "#cbd5e1",
          backgroundColor: isUser ? "#1e293b" : "#f1f5f9",
          strokeWidth: 1.25,
          roundness: { type: 3, value: 12 },
          customData,
        }),
        makeTextEl(`${baseId}-t`, bx + 11, box.y + 10, bw - 22, m.height, m.lines.join("\n"), {
          fontSize: 13,
          color: isUser ? "#ffffff" : "#0f172a",
          frameId,
        }),
      );
      break;
    }

    case "avatar": {
      const initial = Array.from(ctrl.label.trim())[0] ?? "U";
      const badgeW = ctrl.badge ? Math.min(72, Math.max(36, estimateTextWidth(ctrl.badge, 11) + 14)) : 0;
      const txtW = Math.max(40, box.width - 56 - (badgeW ? badgeW + 8 : 0));
      els.push(
        baseElement(baseId, "rectangle", box.x, box.y, box.width, box.height, {
          frameId,
          strokeColor: "#e2e8f0",
          backgroundColor: "#ffffff",
          strokeWidth: 1,
          roundness: { type: 3, value: 10 },
          customData,
        }),
        baseElement(`${baseId}-circ`, "ellipse", box.x + 8, box.y + 8, 32, 32, {
          frameId,
          strokeColor: "#93c5fd",
          backgroundColor: "#eff6ff",
          strokeWidth: 1.25,
        }),
        makeTextEl(`${baseId}-init`, box.x + 8, box.y + 15, 32, 18, initial, {
          fontSize: 13,
          color: "#1d4ed8",
          align: "center",
          frameId,
        }),
        makeTextEl(`${baseId}-name`, box.x + 48, box.y + (ctrl.subtitle ? 8 : 15), txtW, 17, truncateText(ctrl.label, txtW, 13.5), {
          fontSize: 13.5,
          color: "#0f172a",
          frameId,
        }),
      );
      if (ctrl.subtitle) {
        els.push(
          makeTextEl(`${baseId}-sub`, box.x + 48, box.y + 27, txtW, 14, truncateText(ctrl.subtitle, txtW, 11), {
            fontSize: 11,
            color: "#64748b",
            frameId,
          }),
        );
      }
      if (ctrl.badge) {
        els.push(
          baseElement(`${baseId}-bdg-bg`, "rectangle", box.x + box.width - badgeW - 8, box.y + 13, badgeW, 22, {
            frameId,
            strokeColor: "#cbd5e1",
            backgroundColor: "#f1f5f9",
            strokeWidth: 1,
            roundness: { type: 3, value: 11 },
          }),
          makeTextEl(`${baseId}-bdg`, box.x + box.width - badgeW - 4, box.y + 17, badgeW - 8, 14, truncateText(ctrl.badge, badgeW - 8, 10.5), {
            fontSize: 10.5,
            color: "#334155",
            align: "center",
            frameId,
          }),
        );
      }
      break;
    }

    case "breadcrumb": {
      const trail = (ctrl.options && ctrl.options.length > 0 ? ctrl.options : [ctrl.label]).join("  /  ");
      els.push(
        makeTextEl(baseId, box.x, box.y + 3, box.width, 16, truncateText(trail, box.width, 11.5), {
          fontSize: 11.5,
          color: "#64748b",
          frameId,
          customData,
        }),
      );
      break;
    }

    case "list": {
      els.push(
        makeTextEl(`${baseId}-lbl`, box.x, box.y, box.width, 18, ctrl.label, {
          fontSize: 12,
          color: "#475569",
          frameId,
        }),
      );
      els.push(
        baseElement(baseId, "rectangle", box.x, box.y + 22, box.width, box.height - 22, {
          frameId,
          strokeColor: "#cbd5e1",
          backgroundColor: "#ffffff",
          strokeWidth: 1,
          roundness: { type: 3, value: 8 },
          customData,
        }),
      );
      (ctrl.options ?? []).forEach((item, idx) => {
        els.push(
          makeTextEl(`${baseId}-li-${idx}`, box.x + 12, box.y + 30 + idx * 34, box.width - 24, 18, `• ${item}`, {
            fontSize: 13,
            color: "#334155",
            frameId,
          }),
        );
      });
      break;
    }

    case "image": {
      els.push(
        baseElement(baseId, "rectangle", box.x, box.y, box.width, box.height, {
          frameId,
          strokeColor: "#cbd5e1",
          backgroundColor: "#f1f5f9",
          strokeWidth: 1,
          strokeStyle: "dashed",
          roundness: { type: 3, value: 8 },
          customData,
        }),
      );
      els.push(
        makeTextEl(
          `${baseId}-t`,
          box.x + 12,
          box.y + box.height / 2 - 9,
          box.width - 24,
          18,
          `[图片] ${ctrl.label}`,
          { fontSize: 12, color: "#64748b", align: "center", frameId },
        ),
      );
      break;
    }

    case "table": {
      const hasLbl = Boolean(ctrl.label && ctrl.label !== ctrl.id);
      const topY = hasLbl ? box.y + 20 : box.y;
      const tblH = box.height - (hasLbl ? 20 : 0);
      if (hasLbl) {
        els.push(
          makeTextEl(`${baseId}-lbl`, box.x, box.y, box.width, 16, ctrl.label, {
            fontSize: 12,
            color: "#475569",
            frameId,
          }),
        );
      }
      els.push(
        baseElement(baseId, "rectangle", box.x, topY, box.width, tblH, {
          frameId,
          strokeColor: "#cbd5e1",
          backgroundColor: "#ffffff",
          strokeWidth: 1.25,
          roundness: { type: 3, value: 8 },
          customData,
        }),
      );
      els.push(
        baseElement(`${baseId}-hdr`, "rectangle", box.x, topY, box.width, 30, {
          frameId,
          strokeColor: "#cbd5e1",
          backgroundColor: "#f1f5f9",
          strokeWidth: 1,
        }),
      );
      const cols = ctrl.options && ctrl.options.length > 0 ? ctrl.options : ["名称", "状态"];
      const colW = box.width / cols.length;
      cols.forEach((col, cIdx) => {
        els.push(
          makeTextEl(`${baseId}-h-${cIdx}`, box.x + cIdx * colW + 8, topY + 7, colW - 14, 16, truncateText(col, colW - 14, 11.5), {
            fontSize: 11.5,
            color: "#334155",
            frameId,
          }),
        );
      });
      const rows = ctrl.rows && ctrl.rows.length > 0 ? ctrl.rows : [cols.map(() => "—")];
      rows.forEach((row, rIdx) => {
        const ry = topY + 30 + rIdx * 32;
        if (rIdx > 0) {
          els.push(
            baseElement(`${baseId}-rline-${rIdx}`, "line", box.x, ry, box.width, 0, {
              frameId,
              strokeColor: "#e2e8f0",
              strokeWidth: 1,
              points: [
                [0, 0],
                [box.width, 0],
              ],
            }),
          );
        }
        cols.forEach((_col, cIdx) => {
          const cell = row[cIdx] ?? "";
          els.push(
            makeTextEl(`${baseId}-c-${rIdx}-${cIdx}`, box.x + cIdx * colW + 8, ry + 8, colW - 14, 16, truncateText(cell, colW - 14, 11.5), {
              fontSize: 11.5,
              color: "#0f172a",
              frameId,
            }),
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
      els.push(
        baseElement(baseId, "rectangle", box.x, box.y, box.width, box.height, {
          frameId,
          strokeColor: isTrigger ? "#cbd5e1" : "#94a3b8",
          backgroundColor: isTrigger ? "#f1f5f9" : "#ffffff",
          strokeWidth: 1.25,
          roundness: { type: 3, value: isTrigger ? 18 : 8 },
          customData,
        }),
      );
      const ph = ctrl.placeholder ?? ctrl.label ?? "搜索...";
      const textW = isTrigger ? box.width - 24 : box.width - 74;
      els.push(
        makeTextEl(
          `${baseId}-t`,
          box.x + 12,
          box.y + Math.max(9, (box.height - 18) / 2),
          textW,
          18,
          `🔍 ${truncateText(ph, textW - 14, 12.5)}`,
          {
            fontSize: 12.5,
            color: "#64748b",
            frameId,
          },
        ),
      );
      if (!isTrigger) {
        els.push(
          baseElement(`${baseId}-go`, "rectangle", box.x + box.width - 54, box.y + 5, 48, box.height - 10, {
            frameId,
            strokeColor: "#1e293b",
            backgroundColor: "#1e293b",
            strokeWidth: 1,
            roundness: { type: 3, value: 6 },
          }),
        );
        els.push(
          makeTextEl(`${baseId}-go-t`, box.x + box.width - 52, box.y + 12, 44, 16, "搜索", {
            fontSize: 11.5,
            color: "#ffffff",
            align: "center",
            frameId,
          }),
        );
      }
      break;
    }

    case "stepper": {
      const steps = ctrl.options ?? [];
      const activeIdx = Math.max(0, steps.indexOf(String(ctrl.defaultValue ?? steps[0] ?? "")));
      els.push(
        baseElement(baseId, "rectangle", box.x, box.y, box.width, box.height, {
          frameId,
          strokeColor: "#e2e8f0",
          backgroundColor: "#f8fafc",
          strokeWidth: 1,
          roundness: { type: 3, value: 8 },
          customData,
        }),
      );
      const stepW = steps.length > 0 ? (box.width - 12) / steps.length : box.width - 12;
      steps.forEach((st, idx) => {
        const doneOrActive = idx <= activeIdx;
        const sx = box.x + 6 + idx * stepW;
        els.push(
          makeTextEl(
            `${baseId}-s-${idx}`,
            sx + 2,
            box.y + 13,
            stepW - 4,
            18,
            truncateText(`${idx + 1}. ${st}`, stepW - 6, 11.5),
            {
              fontSize: 11.5,
              color: doneOrActive ? "#2563eb" : "#94a3b8",
              align: "center",
              frameId,
            },
          ),
        );
      });
      break;
    }

    case "stat": {
      const accent =
        ctrl.tone === "success"
          ? "#15803d"
          : ctrl.tone === "error"
            ? "#dc2626"
            : ctrl.tone === "warning"
              ? "#b45309"
              : "#0f172a";
      els.push(
        baseElement(baseId, "rectangle", box.x, box.y, box.width, box.height, {
          frameId,
          strokeColor: "#cbd5e1",
          backgroundColor: "#f8fafc",
          strokeWidth: 1.25,
          roundness: { type: 3, value: 8 },
          customData,
        }),
      );
      els.push(
        makeTextEl(`${baseId}-lbl`, box.x + 12, box.y + 10, box.width - 24, 15, truncateText(ctrl.label, box.width - 24, 11), {
          fontSize: 11,
          color: "#64748b",
          frameId,
        }),
      );
      els.push(
        makeTextEl(`${baseId}-val`, box.x + 12, box.y + 30, box.width - 24, 24, truncateText(ctrl.subtitle ?? "—", box.width - 24, 18), {
          fontSize: 18,
          color: accent,
          frameId,
        }),
      );
      break;
    }

    case "empty": {
      els.push(
        baseElement(baseId, "rectangle", box.x, box.y, box.width, box.height, {
          frameId,
          strokeColor: "#cbd5e1",
          backgroundColor: "#f8fafc",
          strokeWidth: 1.25,
          strokeStyle: "dashed",
          roundness: { type: 3, value: 10 },
          customData,
        }),
      );
      els.push(
        makeTextEl(`${baseId}-t`, box.x + 12, box.y + 22, box.width - 24, 20, ctrl.label, {
          fontSize: 13.5,
          color: "#475569",
          align: "center",
          frameId,
        }),
      );
      if (ctrl.subtitle) {
        els.push(
          makeTextEl(`${baseId}-sub`, box.x + 12, box.y + 46, box.width - 24, 18, ctrl.subtitle, {
            fontSize: 11.5,
            color: "#94a3b8",
            align: "center",
            frameId,
          }),
        );
      }
      break;
    }

    case "note": {
      const m = wrapText(`备注：${ctrl.label}`, box.width - 20, 12);
      els.push(
        baseElement(baseId, "rectangle", box.x, box.y, box.width, box.height, {
          frameId,
          strokeColor: "#eab308",
          backgroundColor: "#fefce8",
          strokeWidth: 1,
          strokeStyle: "dashed",
          roundness: { type: 3, value: 6 },
          customData,
        }),
      );
      els.push(
        makeTextEl(`${baseId}-t`, box.x + 10, box.y + 8, box.width - 20, m.height, m.lines.join("\n"), {
          fontSize: 12,
          color: "#854d0e",
          frameId,
        }),
      );
      break;
    }
  }

  return els;
}

function buildColumnSwimlanes(
  graph: ResolvedGraph,
  layout: LayoutResult,
): Record<string, any>[] {
  const els: Record<string, any>[] = [];

  for (const baseId of graph.baseScreens) {
    const baseScreen = graph.screens.get(baseId);
    const baseFrame = layout.frames.get(baseId);
    if (!baseScreen || !baseFrame) continue;

    const variantIds = graph.variantsByBase.get(baseId) ?? [];
    let minX = baseFrame.x;
    let minY = baseFrame.y;
    let maxX = baseFrame.x + baseFrame.width;
    let maxY = baseFrame.y + baseFrame.height;

    for (const vId of variantIds) {
      const vf = layout.frames.get(vId);
      if (!vf) continue;
      minX = Math.min(minX, vf.x);
      minY = Math.min(minY, vf.y);
      maxX = Math.max(maxX, vf.x + vf.width);
      maxY = Math.max(maxY, vf.y + vf.height);
    }

    const padX = 24;
    const padTop = 64;
    const padBottom = 26;
    const laneBg =
      baseScreen.kind === "drawer"
        ? "#f5f3ff"
        : baseScreen.kind === "modal"
          ? "#fffbeb"
          : baseScreen.isEntry
            ? "#eff6ff"
            : "#edf2f7";
    const laneStroke =
      baseScreen.kind === "drawer"
        ? "#c4b5fd"
        : baseScreen.kind === "modal"
          ? "#fcd34d"
          : baseScreen.isEntry
            ? "#93c5fd"
            : "#cbd5e1";

    // Subtle column swimlane card grouping base screen + all its vertical state variants
    els.push(
      baseElement(
        `tapux-lane-${baseId}`,
        "rectangle",
        minX - padX,
        minY - padTop,
        maxX - minX + padX * 2,
        maxY - minY + padTop + padBottom,
        {
          strokeColor: laneStroke,
          backgroundColor: laneBg,
          strokeWidth: 1.25,
          strokeStyle: "dashed",
          opacity: 72,
          roundness: { type: 3, value: 18 },
        },
      ),
    );

    // Bold world-space column header (scales cleanly with zoom, never overlaps adjacent columns!)
    const kindTag =
      baseScreen.isEntry
        ? "入口"
        : baseScreen.kind === "drawer"
          ? "抽屉"
          : baseScreen.kind === "modal"
            ? "弹窗"
            : baseScreen.kind === "overlay"
              ? "浮层"
              : "页面";
    const colHeader = truncateText(interpolateTemplate(baseScreen.title), maxX - minX - 10, 18);
    els.push(
      makeTextEl(
        `tapux-lane-title-${baseId}`,
        minX,
        minY - 50,
        maxX - minX,
        24,
        colHeader,
        {
          fontSize: 18,
          color: "#0f172a",
        },
      ),
    );
    const subMeta = `#${baseId} · ${kindTag}${variantIds.length > 0 ? ` · ${variantIds.length + 1} 态` : ""}`;
    els.push(
      makeTextEl(
        `tapux-lane-sub-${baseId}`,
        minX,
        minY - 25,
        maxX - minX,
        16,
        subMeta,
        {
          fontSize: 12,
          color: "#64748b",
        },
      ),
    );
  }

  return els;
}

function buildEdgeElements(
  graph: ResolvedGraph,
  layout: LayoutResult,
): Record<string, any>[] {
  const els: Record<string, any>[] = [];
  const routedEdges = routeFlowEdges(graph, layout);

  for (const r of routedEdges) {
    const { edge, fromControlIds, tier, startX, startY, points, strokeColor, dashed, labelBox } = r;
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    const width = Math.max(1, Math.max(...xs) - Math.min(...xs));
    const height = Math.max(1, Math.max(...ys) - Math.min(...ys));

    const edgeCustomData: TapuxEdgeCustomData = {
      version: 1,
      role: "edge",
      edgeId: edge.id,
      fromScreenId: edge.fromScreenId,
      ...(edge.fromControlId ? { fromControlId: edge.fromControlId } : {}),
      ...(fromControlIds.length > 0 ? { fromControlIds } : {}),
      toScreenId: edge.toScreenId,
      trigger: edge.trigger,
      label: edge.label,
      tier,
    };

    const arrowId = `tapux-edge-${edge.id}`;
    els.push(
      baseElement(arrowId, "arrow", startX, startY, width, height, {
        strokeColor,
        strokeWidth: tier === "primary" ? 2 : 1.4,
        strokeStyle: dashed ? "dashed" : "solid",
        opacity: tier === "primary" ? 90 : 55,
        points,
        startBinding: null,
        endBinding: null,
        startArrowhead: null,
        endArrowhead: "arrow",
        roundness: null,
        customData: { tapux: edgeCustomData },
      }),
    );

    els.push(
      baseElement(`${arrowId}-lbl-bg`, "rectangle", labelBox.x, labelBox.y, labelBox.width, labelBox.height, {
        strokeColor,
        backgroundColor: "#ffffff",
        strokeWidth: 1,
        opacity: tier === "primary" ? 96 : 70,
        roundness: { type: 3, value: 10 },
        customData: { tapux: { ...edgeCustomData, subrole: "edge-label" } },
      }),
    );
    els.push(
      makeTextEl(`${arrowId}-lbl-t`, labelBox.x + 6, labelBox.y + 4, labelBox.width - 12, 15, labelBox.text, {
        fontSize: 11,
        color: strokeColor,
        align: "center",
        customData: { tapux: { ...edgeCustomData, subrole: "edge-label" } },
      }),
    );
  }

  return els;
}

export interface SerializeExcalidrawOptions extends LayoutOptions {
  /** Preserve non-TapUX user-drawn elements from an externally edited .tapux file */
  preservedExtraElements?: Record<string, any>[];
}

export function serializeToExcalidraw(
  graph: ResolvedGraph,
  options: SerializeExcalidrawOptions = {},
): { file: TapuxExcalidrawFile; layout: LayoutResult } {
  const layout = computeFlowLayout(graph, options);
  const rawById = new Map(graph.document.screens.map((s) => [s.id, s]));
  const elements: Record<string, any>[] = [];

  // Render subtle swimlane grouping backdrops behind screens
  elements.push(...buildColumnSwimlanes(graph, layout));

  let flowMetaWritten = false;
  for (const screenId of graph.screenOrder) {
    const screen = graph.screens.get(screenId);
    const rawSpec = rawById.get(screenId);
    const frame = layout.frames.get(screenId);
    if (!screen || !rawSpec || !frame) continue;

    // Store flow metadata on the entry frame (or first frame if entry is missing)
    const writeMetaHere = !flowMetaWritten && (screen.isEntry || screenId === graph.screenOrder[0]);
    if (writeMetaHere) flowMetaWritten = true;

    elements.push(
      ...buildScreenElements(screen, rawSpec, frame, layout, graph.document, writeMetaHere),
    );
  }

  elements.push(...buildEdgeElements(graph, layout));

  if (options.preservedExtraElements && options.preservedExtraElements.length > 0) {
    elements.push(...options.preservedExtraElements);
  }

  const file: TapuxExcalidrawFile = {
    type: "excalidraw",
    version: 2,
    source: "https://tapux.dev",
    elements,
    appState: {
      gridSize: null,
      viewBackgroundColor: "#f8fafc",
      frameRendering: {
        enabled: true,
        clip: true,
        name: false,
        outline: false,
      },
    },
    files: {},
  };

  return { file, layout };
}

export interface ReadExcalidrawResult {
  document: TapuxDocument;
  isTapuxFile: boolean;
  previousPositions: Map<string, { x: number; y: number }>;
  extraElements: Record<string, any>[];
  rawFile: TapuxExcalidrawFile;
}

/**
 * Reads a `.tapux` file back into a TapuxDocument.
 * Strictly reads `element.customData.tapux` — never depends solely on custom appState fields,
 * and never invents requirements from arbitrary freehand strokes.
 */
export function readTapuxFromExcalidraw(rawJson: string | TapuxExcalidrawFile): ReadExcalidrawResult {
  const rawFile: TapuxExcalidrawFile =
    typeof rawJson === "string" ? JSON.parse(rawJson) : rawJson;

  const elements = Array.isArray(rawFile.elements) ? rawFile.elements : [];
  const activeElements = elements.filter((el) => el && !el.isDeleted);

  const screens: ScreenSpec[] = [];
  let title = "Untitled Flow";
  let preset: TapuxDocument["preset"] = "mobile";
  let shared: SharedLayoutSpec[] = [];
  const previousPositions = new Map<string, { x: number; y: number }>();
  const extraElements: Record<string, any>[] = [];
  const externalIssues: Diagnostic[] = [];

  const seenScreenIds = new Set<string>();
  let foundAnyTapuxFrame = false;

  for (const el of activeElements) {
    const tapux = el.customData?.tapux;
    if (!tapux) {
      if (typeof el.id === "string" && el.id.startsWith("tapux-")) {
        continue;
      }
      extraElements.push(el);
      continue;
    }

    if (tapux.role === "screen" && tapux.screenSpec) {
      foundAnyTapuxFrame = true;
      const spec: ScreenSpec = structuredClone(tapux.screenSpec);
      // Entry flag follows the Frame element's customData.tapux
      if (typeof tapux.isEntry === "boolean") {
        spec.isEntry = tapux.isEntry;
      }
      if (tapux.flowTitle) title = tapux.flowTitle;
      if (tapux.flowPreset) preset = tapux.flowPreset;
      if (Array.isArray(tapux.sharedLayouts) && tapux.sharedLayouts.length > 0) {
        shared = structuredClone(tapux.sharedLayouts);
      }

      if (seenScreenIds.has(spec.id)) {
        externalIssues.push({
          code: "DUPLICATE_SCREEN_ID",
          severity: "error",
          screenId: spec.id,
          message: `外部编辑导致重复页面 Frame ID："${spec.id}"，无法唯一定位该对象`,
        });
      } else {
        seenScreenIds.add(spec.id);
      }

      screens.push(spec);
      if (typeof el.x === "number" && typeof el.y === "number") {
        previousPositions.set(spec.id, { x: el.x, y: el.y });
      }
    }
  }

  // If frames were deleted externally in Excalidraw leaving orphaned edges, surface a clear warning
  if (foundAnyTapuxFrame) {
    for (const el of activeElements) {
      const tapux = el.customData?.tapux;
      if (tapux?.role === "edge" && !tapux.subrole) {
        if (!seenScreenIds.has(tapux.fromScreenId) || !seenScreenIds.has(tapux.toScreenId)) {
          externalIssues.push({
            code: "EXTERNAL_EDIT_ISSUE",
            severity: "warning",
            screenId: tapux.fromScreenId,
            target: tapux.toScreenId,
            message: `外部编辑导致连线断链：无法定位 "${tapux.fromScreenId}" → "${tapux.toScreenId}"`,
          });
        }
      }
    }
  }

  return {
    document: {
      version: 1,
      title,
      preset,
      shared,
      screens,
      ...(externalIssues.length > 0 ? { externalIssues } : {}),
    },
    isTapuxFile: foundAnyTapuxFrame,
    previousPositions,
    extraElements,
    rawFile,
  };
}
