import type {
  ControlBox,
  FrameBox,
  LayoutResult,
  ResolvedControl,
  ResolvedGraph,
  ResolvedScreen,
  SectionBox,
} from "./types.ts";
import { interpolateTemplate } from "./runtime.ts";

export interface TextMetrics {
  width: number;
  height: number;
  lines: string[];
}

export type TextWidthMeasurer = (text: string, fontSize: number) => number;

/**
 * CJK-aware text width estimator (used headlessly in Core/MCP; WebView may pass Canvas measureText).
 */
export function estimateTextWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      (code >= 0x2e80 && code <= 0x9fff) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe30 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xffef) ||
      (code >= 0x3000 && code <= 0x303f)
    ) {
      width += fontSize * 1.05;
    } else if (code >= 0x41 && code <= 0x5a) {
      width += fontSize * 0.66;
    } else if (code >= 0x30 && code <= 0x39) {
      width += fontSize * 0.62;
    } else if (ch === " ") {
      width += fontSize * 0.34;
    } else {
      width += fontSize * 0.56;
    }
  }
  return width;
}

/**
 * Truncates text cleanly with an ellipsis so header titles never collide with state/kind badges.
 */
export function truncateText(
  text: string,
  maxWidth: number,
  fontSize: number,
  measurer: TextWidthMeasurer = estimateTextWidth,
): string {
  if (measurer(text, fontSize) <= maxWidth) return text;
  const ellW = measurer("…", fontSize);
  const budget = Math.max(fontSize, maxWidth - ellW);
  let out = "";
  let w = 0;
  for (const ch of text) {
    const cw = measurer(ch, fontSize);
    if (w + cw > budget) break;
    out += ch;
    w += cw;
  }
  return `${out}…`;
}

/**
 * Word-boundary aware CJK + Latin text wrapper (never splits short ASCII words mid-token).
 */
export function wrapText(
  text: string,
  maxWidth: number,
  fontSize: number,
  measurer: TextWidthMeasurer = estimateTextWidth,
): TextMetrics {
  const safeMax = Math.max(fontSize * 2, maxWidth);
  const paragraphs = text.split("\n");
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (!para) {
      lines.push("");
      continue;
    }
    // Tokenize into ASCII words/paths, spaces, or single CJK/symbol chars
    const tokens = para.match(/[A-Za-z0-9_./:-]+|\s+|./gu) ?? [];
    let current = "";
    let currentW = 0;

    for (const tok of tokens) {
      const tokW = measurer(tok, fontSize);
      if (current && currentW + tokW > safeMax) {
        if (/^\s+$/.test(tok)) {
          lines.push(current.trimEnd());
          current = "";
          currentW = 0;
          continue;
        }
        if (tokW <= safeMax) {
          lines.push(current.trimEnd());
          current = tok;
          currentW = tokW;
          continue;
        }
        // Single long token exceeds safeMax: fall back to character split
        for (const ch of tok) {
          const cw = measurer(ch, fontSize);
          if (current && currentW + cw > safeMax) {
            lines.push(current);
            current = ch;
            currentW = cw;
          } else {
            current += ch;
            currentW += cw;
          }
        }
      } else {
        if (!current && /^\s+$/.test(tok)) continue;
        current += tok;
        currentW += tokW;
      }
    }
    if (current) lines.push(current.trimEnd());
  }

  const lineHeight = Math.ceil(fontSize * 1.38);
  const widest = lines.reduce((acc, l) => Math.max(acc, measurer(l, fontSize)), 0);
  return {
    width: Math.min(safeMax, Math.ceil(widest)),
    height: Math.max(lineHeight, lines.length * lineHeight),
    lines,
  };
}

export interface FramePresetDims {
  width: number;
  minHeight: number;
  paddingX: number;
  headerHeight: number;
  footerReserve: number;
  controlGap: number;
}

export function getFramePresetDims(screen: ResolvedScreen): FramePresetDims {
  if (screen.kind === "modal") {
    return {
      width: screen.preset === "desktop" ? 420 : 310,
      minHeight: 220,
      paddingX: 20,
      headerHeight: 54,
      footerReserve: 24,
      controlGap: 12,
    };
  }
  if (screen.kind === "drawer") {
    return {
      width: screen.preset === "desktop" ? 380 : 300,
      minHeight: 340,
      paddingX: 20,
      headerHeight: 54,
      footerReserve: 24,
      controlGap: 12,
    };
  }
  if (screen.kind === "overlay") {
    return {
      width: screen.preset === "desktop" ? 400 : 310,
      minHeight: 220,
      paddingX: 20,
      headerHeight: 50,
      footerReserve: 20,
      controlGap: 12,
    };
  }
  if (screen.preset === "desktop") {
    return {
      width: 680,
      minHeight: 400,
      paddingX: 24,
      headerHeight: 56,
      footerReserve: 26,
      controlGap: 14,
    };
  }
  return {
    width: 320,
    minHeight: 420,
    paddingX: 20,
    headerHeight: 56,
    footerReserve: 24,
    controlGap: 12,
  };
}

export function computeOptionCols(
  opts: string[],
  innerWidth: number,
  measurer: TextWidthMeasurer = estimateTextWidth,
): number {
  if (opts.length <= 1) return 1;
  const maxOptW = opts.reduce((acc, opt) => Math.max(acc, measurer(opt, 12) + 18), 0);
  const avail = innerWidth - 12;
  if (opts.length <= 3 && maxOptW * opts.length + (opts.length - 1) * 6 <= avail) {
    return opts.length;
  }
  if (maxOptW * 2 + 6 <= avail) {
    return 2;
  }
  return 1;
}

export function measureControlHeight(
  rawCtrl: ResolvedControl,
  innerWidth: number,
  measurer: TextWidthMeasurer = estimateTextWidth,
): number {
  const ctrl: ResolvedControl = {
    ...rawCtrl,
    label: interpolateTemplate(rawCtrl.label),
    ...(rawCtrl.subtitle ? { subtitle: interpolateTemplate(rawCtrl.subtitle) } : {}),
    ...(rawCtrl.badge ? { badge: interpolateTemplate(rawCtrl.badge) } : {}),
  };
  const condExtra = (ctrl.visibleWhen ? 16 : 0) + (ctrl.enabledWhen ? 16 : 0);
  let base = 40;
  switch (ctrl.type) {
    case "heading": {
      const fz = ctrl.size === "sm" || ctrl.group?.kind === "bar" ? 14.5 : 18;
      const m = wrapText(ctrl.label, innerWidth, fz, measurer);
      base = Math.max(fz <= 15 ? 24 : 28, m.height + 4);
      break;
    }
    case "text": {
      const m = wrapText(ctrl.label, innerWidth - 20, 14, measurer);
      const isCallout = ctrl.tone === "error" || ctrl.tone === "warning" || ctrl.tone === "success";
      base = Math.max(isCallout ? 38 : 22, m.height + (isCallout ? 18 : 6));
      break;
    }
    case "badge":
      base = 24;
      break;
    case "divider":
      base = 12;
      break;
    case "image":
      base = ctrl.height ?? 110;
      break;
    case "button": {
      const compact = ctrl.size === "sm" || ctrl.group?.kind === "bar";
      if (compact) {
        base = 30;
      } else {
        const m = wrapText(ctrl.label, Math.max(48, innerWidth - 20), 13.5, measurer);
        base = Math.max(40, m.height + 20);
      }
      break;
    }
    case "input":
      base = 64;
      break;
    case "textarea":
      base = 92;
      break;
    case "select":
    case "radio": {
      const opts = ctrl.options ?? [];
      if (opts.length === 0) {
        base = 56;
      } else {
        const cols = computeOptionCols(opts, innerWidth, measurer);
        const rows = Math.ceil(opts.length / cols);
        base = 26 + rows * 34 + 6;
      }
      break;
    }
    case "tabs": {
      const opts = ctrl.options ?? [];
      const hasCustomLabel = Boolean(ctrl.label && ctrl.label !== ctrl.id);
      const labelH = hasCustomLabel ? 20 : 0;
      if (opts.length <= 4) {
        base = labelH + 40;
      } else {
        const rows = Math.ceil(opts.length / 4);
        base = labelH + 8 + rows * 32;
      }
      break;
    }
    case "switch":
    case "checkbox":
      base = 38;
      break;
    case "card": {
      const titleM = wrapText(ctrl.label, Math.max(60, innerWidth - 24), 14, measurer);
      const subM = ctrl.subtitle ? wrapText(ctrl.subtitle, Math.max(60, innerWidth - 24), 12, measurer) : null;
      base = Math.max(58, 22 + titleM.height + (subM ? subM.height + 6 : 0));
      break;
    }
    case "tile": {
      base = 68;
      break;
    }
    case "list": {
      const count = Math.max(1, (ctrl.options ?? []).length);
      base = 26 + count * 34;
      break;
    }
    case "item":
      base = ctrl.subtitle ? 56 : 40;
      break;
    case "chips": {
      const opts = ctrl.options ?? [];
      const hasCustomLabel = Boolean(ctrl.label && ctrl.label !== ctrl.id);
      // Estimate wrapped chip rows accurately so Flow frames never clip multi-row chip strips
      let lineW = 0;
      let rows = 1;
      for (const opt of opts) {
        const w = Math.ceil(measurer(opt, 11.5) + 20);
        if (lineW > 0 && lineW + 6 + w > innerWidth) {
          rows++;
          lineW = w;
        } else {
          lineW = lineW > 0 ? lineW + 6 + w : w;
        }
      }
      base = (hasCustomLabel ? 20 : 0) + rows * 28 + Math.max(0, rows - 1) * 6;
      break;
    }
    case "progress":
      base = 34;
      break;
    case "chart":
      base = ctrl.height ?? 136;
      break;
    case "upload":
      base = ctrl.height ?? 86;
      break;
    case "bubble": {
      const bubbleW = Math.max(80, Math.round(innerWidth * 0.82) - 24);
      const m = wrapText(ctrl.label, bubbleW, 13, measurer);
      base = Math.max(38, m.height + 20);
      break;
    }
    case "avatar":
      base = 48;
      break;
    case "breadcrumb":
      base = 22;
      break;
    case "table": {
      const hasLbl = Boolean(ctrl.label && ctrl.label !== ctrl.id);
      const rowCount = Math.max(1, (ctrl.rows ?? []).length);
      base = (hasLbl ? 22 : 0) + 32 + rowCount * 32;
      break;
    }
    case "searchbar": {
      const isTrigger =
        Boolean(ctrl.action) &&
        !(ctrl.action?.branches && ctrl.action.branches.length > 0) &&
        ctrl.action!.steps.some((s) => s.type === "navigate" || s.type === "open");
      base = isTrigger ? 38 : 42;
      break;
    }
    case "stepper":
      base = 44;
      break;
    case "stat":
      base = 64;
      break;
    case "empty":
      base = 88;
      break;
    case "note": {
      const m = wrapText(ctrl.label, Math.max(60, innerWidth - 24), 12, measurer);
      base = Math.max(40, m.height + 18);
      break;
    }
  }
  return base + condExtra;
}

interface PlacedControlOffset {
  ctrl: ResolvedControl;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PlacedSectionOffset {
  sectionId: string;
  title?: string;
  tone?: "default" | "muted" | "dashed";
  x: number;
  y: number;
  w: number;
  h: number;
}

function layoutFlowItems(
  controls: ResolvedControl[],
  paneX: number,
  startY: number,
  paneWidth: number,
  gapY: number,
  measurer: TextWidthMeasurer,
): { offsets: PlacedControlOffset[]; endY: number } {
  const offsets: PlacedControlOffset[] = [];
  let cursorY = startY;
  const gapX = 8;

  let i = 0;
  while (i < controls.length) {
    const ctrl = controls[i];
    const g = ctrl.group;

    if (g && (g.kind === "row" || g.kind === "grid" || g.kind === "bar")) {
      const batch: ResolvedControl[] = [ctrl];
      let j = i + 1;
      while (j < controls.length && controls[j].group?.id === g.id) {
        batch.push(controls[j]);
        j++;
      }

      if (g.kind === "bar") {
        // Asymmetric horizontal bar: compact intrinsic widths for buttons/badges, flex remaining width for text/heading!
        const n = batch.length;
        const totalGap = gapX * Math.max(0, n - 1);
        const fixedWidths: Array<number | null> = batch.map((c) => {
          if (c.type === "badge") {
            return Math.min(paneWidth * 0.42, Math.max(46, Math.ceil(measurer(c.label, 11.5) + 18)));
          }
          if (c.type === "button") {
            return Math.min(paneWidth * 0.45, Math.max(58, Math.ceil(measurer(c.label, 12) + 22)));
          }
          return null;
        });

        let fixedSum = fixedWidths.reduce<number>((acc, w) => acc + (w ?? 0), 0);
        const flexCount = fixedWidths.filter((w) => w === null).length;

        // Guard overflow if fixed items exceed paneWidth
        if (fixedSum + totalGap > paneWidth - (flexCount > 0 ? 52 * flexCount : 0)) {
          const maxFixedTotal = Math.max(40, paneWidth - totalGap - flexCount * 52);
          const scale = fixedSum > 0 ? maxFixedTotal / fixedSum : 1;
          for (let k = 0; k < fixedWidths.length; k++) {
            if (fixedWidths[k] !== null) fixedWidths[k] = Math.max(36, Math.floor(fixedWidths[k]! * scale));
          }
          fixedSum = fixedWidths.reduce<number>((acc, w) => acc + (w ?? 0), 0);
        }

        const flexW =
          flexCount > 0 ? Math.max(44, (paneWidth - totalGap - fixedSum) / flexCount) : 0;
        const widths = fixedWidths.map((w) => (w !== null ? w : flexW));
        const itemHeights = batch.map((c, idx) => measureControlHeight(c, widths[idx], measurer));
        const rowH = Math.max(28, ...itemHeights);

        let curX = paneX;
        batch.forEach((c, idx) => {
          const w = widths[idx];
          const h = itemHeights[idx];
          offsets.push({
            ctrl: c,
            x: curX,
            y: cursorY + Math.round((rowH - h) / 2),
            w,
            h,
          });
          curX += w + gapX;
        });
        cursorY += rowH + gapY;
      } else if (g.kind === "row") {
        const n = batch.length;
        const cellW = Math.max(44, (paneWidth - gapX * (n - 1)) / n);
        const rowH = batch.reduce((m, c) => Math.max(m, measureControlHeight(c, cellW, measurer)), 36);
        batch.forEach((c, idx) => {
          offsets.push({
            ctrl: c,
            x: paneX + idx * (cellW + gapX),
            y: cursorY,
            w: cellW,
            h: rowH,
          });
        });
        cursorY += rowH + gapY;
      } else {
        const cols = Math.min(Math.max(1, g.cols ?? 2), batch.length);
        const cellW = Math.max(40, (paneWidth - gapX * (cols - 1)) / cols);
        for (let r = 0; r < batch.length; r += cols) {
          const rowSlice = batch.slice(r, r + cols);
          const rowH = rowSlice.reduce((m, c) => Math.max(m, measureControlHeight(c, cellW, measurer)), 38);
          rowSlice.forEach((c, cIdx) => {
            offsets.push({
              ctrl: c,
              x: paneX + cIdx * (cellW + gapX),
              y: cursorY,
              w: cellW,
              h: rowH,
            });
          });
          cursorY += rowH + gapX;
        }
        cursorY += Math.max(0, gapY - gapX);
      }

      i = j;
      continue;
    }

    const h = measureControlHeight(ctrl, paneWidth, measurer);
    offsets.push({ ctrl, x: paneX, y: cursorY, w: paneWidth, h });
    cursorY += h + gapY;
    i++;
  }

  return { offsets, endY: cursorY };
}

function layoutLinearPane(
  controls: ResolvedControl[],
  paneX: number,
  startY: number,
  paneWidth: number,
  gapY: number,
  measurer: TextWidthMeasurer,
): { offsets: PlacedControlOffset[]; sections: PlacedSectionOffset[]; endY: number } {
  const offsets: PlacedControlOffset[] = [];
  const sections: PlacedSectionOffset[] = [];
  let cursorY = startY;

  let i = 0;
  while (i < controls.length) {
    const sec = controls[i].section;
    if (sec) {
      const batch: ResolvedControl[] = [controls[i]];
      let j = i + 1;
      while (j < controls.length && controls[j].section?.id === sec.id) {
        batch.push(controls[j]);
        j++;
      }
      const padX = 12;
      const padTop = sec.title ? 32 : 12;
      const padBottom = 12;
      const innerGap = Math.max(8, gapY - 2);
      const innerRes = layoutFlowItems(
        batch,
        paneX + padX,
        cursorY + padTop,
        Math.max(80, paneWidth - padX * 2),
        innerGap,
        measurer,
      );
      const contentBottom = innerRes.endY > cursorY + padTop ? innerRes.endY - innerGap : cursorY + padTop + 20;
      const secH = Math.max(44, contentBottom - cursorY + padBottom);
      sections.push({
        sectionId: sec.id,
        title: sec.title,
        tone: sec.tone,
        x: paneX,
        y: cursorY,
        w: paneWidth,
        h: secH,
      });
      offsets.push(...innerRes.offsets);
      cursorY += secH + gapY;
      i = j;
      continue;
    }

    const run: ResolvedControl[] = [];
    let j = i;
    while (j < controls.length && !controls[j].section) {
      run.push(controls[j]);
      j++;
    }
    const res = layoutFlowItems(run, paneX, cursorY, paneWidth, gapY, measurer);
    offsets.push(...res.offsets);
    cursorY = res.endY;
    i = j;
  }

  return { offsets, sections, endY: cursorY };
}

function layoutScreenControls(
  screen: ResolvedScreen,
  dims: FramePresetDims,
  measurer: TextWidthMeasurer,
): { offsets: PlacedControlOffset[]; sections: PlacedSectionOffset[]; endY: number } {
  const innerWidth = dims.width - dims.paddingX * 2;
  const topControls = screen.controls.filter((c) => c.dock === "top");
  const bodyControls = screen.controls.filter(
    (c) => c.dock !== "bottom" && c.dock !== "top" && c.dock !== "footer",
  );
  const footerControls = screen.controls.filter((c) => c.dock === "footer");
  const bottomControls = screen.controls.filter(
    (c) => c.dock === "bottom" && (c.type === "button" || c.type === "item"),
  );

  const offsets: PlacedControlOffset[] = [];
  const sections: PlacedSectionOffset[] = [];
  let cursorY = dims.headerHeight + 12;
  const isDesktopWide = dims.width >= 500;

  // Render docked top bar (`@shared <id> (top)`) horizontally as a compact header bar
  if (topControls.length > 0) {
    const gapX = 8;
    const totalGap = gapX * Math.max(0, topControls.length - 1);
    const fixedW = topControls.map((c) =>
      c.type === "badge" || c.type === "button" || c.type === "item"
        ? Math.min(innerWidth * 0.35, Math.max(52, Math.ceil(measurer(c.label, 12) + 20)))
        : null,
    );
    let fixedSum = fixedW.reduce<number>((a, b) => a + (b ?? 0), 0);
    const flexN = fixedW.filter((w) => w === null).length;
    if (fixedSum + totalGap > innerWidth - flexN * 50) {
      const sc = Math.max(40, innerWidth - totalGap - flexN * 50) / Math.max(1, fixedSum);
      for (let k = 0; k < fixedW.length; k++) {
        if (fixedW[k] !== null) fixedW[k] = Math.max(36, Math.floor(fixedW[k]! * sc));
      }
      fixedSum = fixedW.reduce<number>((a, b) => a + (b ?? 0), 0);
    }
    const flexW = flexN > 0 ? Math.max(44, (innerWidth - totalGap - fixedSum) / flexN) : 0;
    const topH = 34;
    let cx = dims.paddingX;
    topControls.forEach((c, idx) => {
      const w = fixedW[idx] ?? flexW;
      offsets.push({ ctrl: c, x: cx, y: cursorY, w, h: topH });
      cx += w + gapX;
    });
    cursorY += topH + dims.controlGap;
  }

  let i = 0;
  while (i < bodyControls.length) {
    const ctrl = bodyControls[i];
    const inSplit = Boolean(ctrl.group?.slot || ctrl.group?.kind === "split");

    if (inSplit) {
      const leftCtrls: ResolvedControl[] = [];
      const rightCtrls: ResolvedControl[] = [];
      let j = i;
      while (j < bodyControls.length && (bodyControls[j].group?.slot || bodyControls[j].group?.kind === "split")) {
        const c = bodyControls[j];
        if (c.group?.slot === "left") leftCtrls.push(c);
        else rightCtrls.push(c);
        j++;
      }

      if (isDesktopWide && leftCtrls.length > 0 && rightCtrls.length > 0) {
        const splitGap = 16;
        const leftW = Math.round(innerWidth * 0.27);
        const rightW = innerWidth - leftW - splitGap;
        const leftRes = layoutLinearPane(leftCtrls, dims.paddingX, cursorY, leftW, dims.controlGap, measurer);
        const rightRes = layoutLinearPane(
          rightCtrls,
          dims.paddingX + leftW + splitGap,
          cursorY,
          rightW,
          dims.controlGap,
          measurer,
        );
        offsets.push(...leftRes.offsets, ...rightRes.offsets);
        sections.push(...leftRes.sections, ...rightRes.sections);
        cursorY = Math.max(leftRes.endY, rightRes.endY);
      } else {
        const merged = layoutLinearPane(
          [...leftCtrls, ...rightCtrls],
          dims.paddingX,
          cursorY,
          innerWidth,
          dims.controlGap,
          measurer,
        );
        offsets.push(...merged.offsets);
        sections.push(...merged.sections);
        cursorY = merged.endY;
      }

      i = j;
      continue;
    }

    // Collect contiguous non-split run
    const run: ResolvedControl[] = [];
    let j = i;
    while (j < bodyControls.length && !(bodyControls[j].group?.slot || bodyControls[j].group?.kind === "split")) {
      run.push(bodyControls[j]);
      j++;
    }
    const res = layoutLinearPane(run, dims.paddingX, cursorY, innerWidth, dims.controlGap, measurer);
    offsets.push(...res.offsets);
    sections.push(...res.sections);
    cursorY = res.endY;
    i = j;
  }

  // Render docked sticky footer action bar (`footer`) above any bottom tabbar
  if (footerControls.length > 0) {
    cursorY += 4;
    const fRes = layoutFlowItems(footerControls, dims.paddingX, cursorY, innerWidth, 8, measurer);
    offsets.push(...fRes.offsets);
    cursorY = fRes.endY;
  }

  // Render docked bottom tabbar horizontally in 1 compact row!
  if (bottomControls.length > 0) {
    cursorY += 4;
    const gapX = 6;
    const cellW = (innerWidth - gapX * (bottomControls.length - 1)) / bottomControls.length;
    const tabH = 34;
    bottomControls.forEach((c, idx) => {
      offsets.push({
        ctrl: c,
        x: dims.paddingX + idx * (cellW + gapX),
        y: cursorY,
        w: cellW,
        h: tabH,
      });
    });
    cursorY += tabH + dims.controlGap;
  }

  return { offsets, sections, endY: cursorY };
}

export interface LayoutOptions {
  previousPositions?: Map<string, { x: number; y: number }>;
  measurer?: TextWidthMeasurer;
  colGap?: number;
  variantGapY?: number;
  groupGapY?: number;
}

/**
 * Orders base screens so entry starts first, main flow flows left-to-right,
 * and exclusive overlays/drawers sit right next to their caller (e.g. my -> feedback).
 */
function orderBaseScreensIntoBands(graph: ResolvedGraph): string[][] {
  const baseSet = new Set(graph.baseScreens);
  const incomingBases = new Map<string, Set<string>>();
  const outgoingBases = new Map<string, string[]>();

  for (const b of graph.baseScreens) {
    incomingBases.set(b, new Set());
    outgoingBases.set(b, []);
  }

  for (const edge of graph.edges) {
    if (edge.trigger === "back") continue;
    const fromSc = graph.screens.get(edge.fromScreenId);
    const toSc = graph.screens.get(edge.toScreenId);
    if (!fromSc || !toSc) continue;
    const fb = fromSc.baseScreenId;
    const tb = toSc.baseScreenId;
    if (fb === tb || !baseSet.has(fb) || !baseSet.has(tb)) continue;
    incomingBases.get(tb)!.add(fb);
    const outs = outgoingBases.get(fb)!;
    if (!outs.includes(tb)) outs.push(tb);
  }

  // Exclusive child overlays/drawers (called by exactly 1 base screen and kind !== "page")
  const exclusiveChildren = new Map<string, string[]>();
  const isExclusiveChild = new Set<string>();
  for (const b of graph.baseScreens) {
    const sc = graph.screens.get(b);
    const callers = Array.from(incomingBases.get(b) ?? []);
    if (sc && sc.kind !== "page" && callers.length === 1) {
      const caller = callers[0];
      const list = exclusiveChildren.get(caller) ?? [];
      list.push(b);
      exclusiveChildren.set(caller, list);
      isExclusiveChild.add(b);
    }
  }

  const startBase = graph.entryScreenId
    ? graph.screens.get(graph.entryScreenId)?.baseScreenId
    : graph.baseScreens[0];

  // Build ordered clusters: each cluster is [primaryBase, ...itsExclusiveOverlays]
  const clusters: string[][] = [];
  const visited = new Set<string>();

  const enqueueBase = (bId: string) => {
    if (visited.has(bId) || isExclusiveChild.has(bId)) return;
    visited.add(bId);
    const cluster = [bId];
    for (const child of exclusiveChildren.get(bId) ?? []) {
      if (!visited.has(child)) {
        visited.add(child);
        cluster.push(child);
      }
    }
    clusters.push(cluster);
  };

  if (startBase) {
    // BFS over non-exclusive bases so main flow flows naturally left-to-right
    const q: string[] = [startBase];
    const seenQ = new Set<string>([startBase]);
    while (q.length > 0) {
      const cur = q.shift()!;
      enqueueBase(cur);
      for (const nxt of outgoingBases.get(cur) ?? []) {
        if (!seenQ.has(nxt) && !isExclusiveChild.has(nxt)) {
          seenQ.add(nxt);
          q.push(nxt);
        }
      }
    }
  }

  // Append any remaining unvisited base screens
  for (const b of graph.baseScreens) {
    if (!visited.has(b)) {
      visited.add(b);
      clusters.push([b]);
    }
  }

  // Keep up to 10 base screens on ONE single horizontal main-flow ribbon
  // (strictly honors PRD: "横向看主流程，纵向看同一页面的状态", eliminates vertical gaps & cross-row spaghetti!)
  if (graph.baseScreens.length <= 10) {
    return [clusters.flat()];
  }

  // Only wrap into multiple horizontal bands for giant 11+ base-screen projects
  const targetPerBand = 6;
  const bands: string[][] = [];
  let currentBand: string[] = [];

  for (const cluster of clusters) {
    if (currentBand.length > 0 && currentBand.length + cluster.length > targetPerBand + (cluster.length > 1 ? 1 : 0)) {
      bands.push(currentBand);
      currentBand = [];
    }
    currentBand.push(...cluster);
    if (currentBand.length >= targetPerBand) {
      bands.push(currentBand);
      currentBand = [];
    }
  }
  if (currentBand.length > 0) {
    bands.push(currentBand);
  }

  return bands;
}

export function computeFlowLayout(
  graph: ResolvedGraph,
  options: LayoutOptions = {},
): LayoutResult {
  const measurer = options.measurer ?? estimateTextWidth;
  const colGap = options.colGap ?? 240;
  const variantGapY = options.variantGapY ?? 88;
  const bandGapY = options.groupGapY ?? 220;
  const prevPos = options.previousPositions;

  // 1. Measure every screen's exact width & height (never clips text!)
  const screenSizes = new Map<
    string,
    {
      width: number;
      height: number;
      controlOffsets: PlacedControlOffset[];
      sectionOffsets: PlacedSectionOffset[];
    }
  >();

  for (const screenId of graph.screenOrder) {
    const screen = graph.screens.get(screenId)!;
    const dims = getFramePresetDims(screen);
    const { offsets: controlOffsets, sections: sectionOffsets, endY: cursorY } = layoutScreenControls(
      screen,
      dims,
      measurer,
    );

    const hasFooterBadges = Boolean(screen.backRule || screen.closeRule || screen.disabledControlIds.length > 0);
    const footerExtra = hasFooterBadges ? 34 : 0;
    const height = Math.max(dims.minHeight, cursorY + dims.footerReserve + footerExtra);

    screenSizes.set(screenId, {
      width: dims.width,
      height,
      controlOffsets,
      sectionOffsets,
    });
  }

  // 2. Group base screens into balanced horizontal bands
  const bands = orderBaseScreensIntoBands(graph);

  // 3. Position frames per band (horizontal main flow, vertical variants)
  const frames = new Map<string, FrameBox>();
  const controls = new Map<string, ControlBox>();

  let bandTopY = 160;

  for (const band of bands) {
    let cursorX = 80;
    let bandMaxBottom = bandTopY;

    for (const bId of band) {
      const baseSz = screenSizes.get(bId);
      if (!baseSz) continue;

      // Compute widest screen in this base + variants stack
      let stackW = baseSz.width;
      const variantIds = graph.variantsByBase.get(bId) ?? [];
      for (const vId of variantIds) {
        const vsz = screenSizes.get(vId);
        if (vsz) stackW = Math.max(stackW, vsz.width);
      }

      const prevBase = prevPos?.get(bId);
      let bx = prevBase ? prevBase.x : cursorX;
      let by = prevBase ? prevBase.y : bandTopY;

      if (hasBoxCollision(bx, by, baseSz.width, baseSz.height, frames, 48)) {
        bx = cursorX;
        by = bandTopY;
        while (hasBoxCollision(bx, by, baseSz.width, baseSz.height, frames, 48)) {
          by += 60;
        }
      }

      frames.set(bId, { screenId: bId, x: bx, y: by, width: baseSz.width, height: baseSz.height });
      let variantCursorY = by + baseSz.height + variantGapY;

      for (const vId of variantIds) {
        const vSz = screenSizes.get(vId);
        if (!vSz) continue;
        const prevVar = prevPos?.get(vId);
        let vx = prevVar ? prevVar.x : bx;
        let vy = prevVar ? prevVar.y : variantCursorY;

        if (hasBoxCollision(vx, vy, vSz.width, vSz.height, frames, 40)) {
          vx = bx;
          vy = variantCursorY;
          while (hasBoxCollision(vx, vy, vSz.width, vSz.height, frames, 40)) {
            vy += 60;
          }
        }
        frames.set(vId, { screenId: vId, x: vx, y: vy, width: vSz.width, height: vSz.height });
        variantCursorY = vy + vSz.height + variantGapY;
      }

      const stackBottom = variantCursorY - variantGapY;
      bandMaxBottom = Math.max(bandMaxBottom, stackBottom);
      cursorX += stackW + colGap;
    }

    bandTopY = bandMaxBottom + bandGapY;
  }

  // 4. Compute absolute ControlBox & SectionBox coordinates
  const sections: SectionBox[] = [];
  for (const [screenId, frame] of frames.entries()) {
    const sz = screenSizes.get(screenId);
    if (!sz) continue;
    for (const so of sz.sectionOffsets) {
      sections.push({
        screenId,
        sectionId: so.sectionId,
        ...(so.title ? { title: so.title } : {}),
        ...(so.tone ? { tone: so.tone } : {}),
        x: frame.x + so.x,
        y: frame.y + so.y,
        width: so.w,
        height: so.h,
      });
    }
    for (const co of sz.controlOffsets) {
      controls.set(`${screenId}::${co.ctrl.id}`, {
        screenId,
        controlId: co.ctrl.id,
        controlType: co.ctrl.type,
        label: co.ctrl.label,
        x: frame.x + co.x,
        y: frame.y + co.y,
        width: co.w,
        height: co.h,
      });
    }
  }

  // 5. Compute overall bounding box
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const f of frames.values()) {
    minX = Math.min(minX, f.x);
    minY = Math.min(minY, f.y);
    maxX = Math.max(maxX, f.x + f.width);
    maxY = Math.max(maxY, f.y + f.height);
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 800;
    maxY = 600;
  }

  return {
    frames,
    controls,
    sections,
    bounds: {
      minX,
      minY,
      maxX,
      maxY,
      width: maxX - minX,
      height: maxY - minY,
    },
  };
}

function hasBoxCollision(
  x: number,
  y: number,
  w: number,
  h: number,
  placed: Map<string, FrameBox>,
  pad: number,
): boolean {
  for (const other of placed.values()) {
    const overlapX = x < other.x + other.width + pad && x + w + pad > other.x;
    const overlapY = y < other.y + other.height + pad && y + h + pad > other.y;
    if (overlapX && overlapY) return true;
  }
  return false;
}

export interface LayoutAuditResult {
  ok: boolean;
  frameOverlaps: Array<[string, string]>;
  controlOverlaps: Array<{ screenId: string; a: string; b: string }>;
  controlOutOfBounds: Array<{ screenId: string; controlId: string }>;
}

export function auditLayout(layout: LayoutResult): LayoutAuditResult {
  const frameOverlaps: Array<[string, string]> = [];
  const frameList = Array.from(layout.frames.values());

  for (let i = 0; i < frameList.length; i++) {
    for (let j = i + 1; j < frameList.length; j++) {
      const a = frameList[i];
      const b = frameList[j];
      const ox = a.x < b.x + b.width && a.x + a.width > b.x;
      const oy = a.y < b.y + b.height && a.y + a.height > b.y;
      if (ox && oy) {
        frameOverlaps.push([a.screenId, b.screenId]);
      }
    }
  }

  const controlsByScreen = new Map<string, ControlBox[]>();
  const controlOutOfBounds: Array<{ screenId: string; controlId: string }> = [];

  for (const c of layout.controls.values()) {
    const list = controlsByScreen.get(c.screenId) ?? [];
    list.push(c);
    controlsByScreen.set(c.screenId, list);

    const frame = layout.frames.get(c.screenId);
    if (frame) {
      if (
        c.x < frame.x ||
        c.y < frame.y ||
        c.x + c.width > frame.x + frame.width + 0.5 ||
        c.y + c.height > frame.y + frame.height + 0.5
      ) {
        controlOutOfBounds.push({ screenId: c.screenId, controlId: c.controlId });
      }
    }
  }

  const controlOverlaps: Array<{ screenId: string; a: string; b: string }> = [];
  for (const [screenId, list] of controlsByScreen.entries()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        const ox = a.x < b.x + b.width && a.x + a.width > b.x;
        const oy = a.y < b.y + b.height && a.y + a.height > b.y;
        if (ox && oy) {
          controlOverlaps.push({ screenId, a: a.controlId, b: b.controlId });
        }
      }
    }
  }

  return {
    ok:
      frameOverlaps.length === 0 &&
      controlOverlaps.length === 0 &&
      controlOutOfBounds.length === 0,
    frameOverlaps,
    controlOverlaps,
    controlOutOfBounds,
  };
}

/**
 * Shared clean orthogonal edge routing + parallel edge bundling + tier classification
 * + non-overlapping pill label placement, used identically by Excalidraw and headless SVG!
 */
export interface RoutedEdge {
  edge: import("./types.ts").GraphEdge;
  fromControlIds: string[];
  tier: "primary" | "secondary";
  startX: number;
  startY: number;
  points: Array<[number, number]>;
  strokeColor: string;
  dashed: boolean;
  labelBox: { x: number; y: number; width: number; height: number; text: string };
}

function edgeSemanticBucket(edge: import("./types.ts").GraphEdge): string {
  if (edge.resultName === "failure" || edge.resultName === "error") return "failure";
  if (edge.resultName === "success" || edge.resultName === "ok") return "success";
  if (edge.trigger === "back") return "back";
  return "action";
}

function compactBundledLabel(
  edges: import("./types.ts").GraphEdge[],
  graph: ResolvedGraph,
): string {
  if (edges.length === 1) return edges[0].label;
  const first = edges[0];
  const fromSc = graph.screens.get(first.fromScreenId);
  const toSc = graph.screens.get(first.toScreenId);
  const targetName = toSc
    ? toSc.stateName !== "default"
      ? toSc.stateName
      : toSc.id
    : first.toScreenId;

  const ctrlLabels: string[] = [];
  for (const e of edges) {
    if (!e.fromControlId) continue;
    const c = fromSc?.controls.find((x) => x.id === e.fromControlId);
    const lbl = c?.label ? c.label.slice(0, 8) : e.fromControlId;
    if (!ctrlLabels.includes(lbl)) ctrlLabels.push(lbl);
  }
  if (ctrlLabels.length === 0) return first.label;
  if (ctrlLabels.length <= 2) {
    return `${ctrlLabels.join(" / ")} → ${targetName}`;
  }
  return `${ctrlLabels[0]} 等 ${ctrlLabels.length} 项 → ${targetName}`;
}

export function routeFlowEdges(graph: ResolvedGraph, layout: LayoutResult): RoutedEdge[] {
  const routed: RoutedEdge[] = [];
  const placedLabels: Array<{ x: number; y: number; w: number; h: number }> = [];

  // Map each base screen to its horizontal column index & each screen to its vertical stack index
  const baseColIndex = new Map<string, number>();
  const uniqueColXs = Array.from(
    new Set(
      graph.baseScreens
        .map((b) => layout.frames.get(b)?.x)
        .filter((x): x is number => typeof x === "number"),
    ),
  ).sort((a, b) => a - b);

  for (const b of graph.baseScreens) {
    const f = layout.frames.get(b);
    if (f) baseColIndex.set(b, uniqueColXs.indexOf(f.x));
  }

  const stackRowIndex = new Map<string, number>();
  for (const b of graph.baseScreens) {
    stackRowIndex.set(b, 0);
    (graph.variantsByBase.get(b) ?? []).forEach((vId, idx) => {
      stackRowIndex.set(vId, idx + 1);
    });
  }

  // Pre-seed placedLabels with all frame boxes + world-space headers so labels never collide with cards!
  for (const f of layout.frames.values()) {
    placedLabels.push({ x: f.x - 6, y: f.y - 38, w: f.width + 12, h: f.height + 44 });
  }

  // 1. Filter noise & bundle parallel edges sharing the exact same (fromScreenId, toScreenId, semanticBucket)
  const bundleOrder: string[] = [];
  const bundles = new Map<string, import("./types.ts").GraphEdge[]>();

  for (const edge of graph.edges) {
    if (edge.fromScreenId === edge.toScreenId) continue;

    const fromScreen = graph.screens.get(edge.fromScreenId);
    const toScreen = graph.screens.get(edge.toScreenId);
    if (!fromScreen || !toScreen) continue;

    // Skip unchanged inherited cross-base nav edges on variants (already shown on base screen)
    if (fromScreen.variantOf && edge.fromControlId && fromScreen.baseScreenId !== toScreen.baseScreenId) {
      const ctrl = fromScreen.controls.find((c) => c.id === edge.fromControlId);
      if (ctrl?.inherited) {
        const baseHasSame = graph.edges.some(
          (be) =>
            be.fromScreenId === fromScreen.baseScreenId &&
            be.fromControlId === edge.fromControlId &&
            be.toScreenId === edge.toScreenId,
        );
        if (baseHasSame) continue;
      }
    }

    const bucket = edgeSemanticBucket(edge);
    const key = `${edge.fromScreenId}>>${edge.toScreenId}>>${bucket}`;
    if (!bundles.has(key)) {
      bundles.set(key, []);
      bundleOrder.push(key);
    }
    bundles.get(key)!.push(edge);
  }

  let skywayLane = 0;
  const colRightLane = new Map<string, number>();
  const gapLane = new Map<string, number>();

  for (const key of bundleOrder) {
    const group = bundles.get(key)!;
    const edge = group[0];
    const fromControlIds = Array.from(
      new Set(group.map((e) => e.fromControlId).filter((id): id is string => Boolean(id))),
    );
    const bundledLabel = compactBundledLabel(group, graph);

    const fromScreen = graph.screens.get(edge.fromScreenId)!;
    const toScreen = graph.screens.get(edge.toScreenId)!;
    const fromFrame = layout.frames.get(edge.fromScreenId);
    const toFrame = layout.frames.get(edge.toScreenId);
    if (!fromFrame || !toFrame) continue;

    const fromCol = baseColIndex.get(fromScreen.baseScreenId) ?? 0;
    const toCol = baseColIndex.get(toScreen.baseScreenId) ?? 0;
    const colDelta = toCol - fromCol;
    const fromRow = stackRowIndex.get(edge.fromScreenId) ?? 0;
    const toRow = stackRowIndex.get(edge.toScreenId) ?? 0;
    const rowDelta = toRow - fromRow;

    const isSameCol = Math.abs(fromFrame.x - toFrame.x) < 40;
    const isSameBand = Math.abs(fromFrame.y - toFrame.y) < 1200 || isSameCol;
    const isGoingDown = toFrame.y > fromFrame.y + fromFrame.height - 10;
    const isGoingUp = toFrame.y + toFrame.height < fromFrame.y + 10;
    const isOpenOverlay = edge.steps.some((s) => s.type === "open");
    const isResult = edge.trigger === "result";

    // Classify primary vs secondary for progressive disclosure in large flows
    let tier: "primary" | "secondary" = "primary";
    if (isSameCol) {
      // Adjacent vertical transitions, result edges, and immediate error->pending retries are primary;
      // multi-step skip jumps across 2+ variants in a tall column are secondary.
      if (Math.abs(rowDelta) > 1 && !isResult && fromScreen.stateName !== "error") {
        tier = "secondary";
      }
    } else {
      // Adjacent left-to-right main flow, overlay opens, and result success exits are primary;
      // long-range jumps (|colDelta| >= 2) or leftward nav/back jumps are secondary.
      if (isOpenOverlay || isResult) {
        tier = "primary";
      } else if (colDelta === 1 && !fromScreen.variantOf) {
        tier = "primary";
      } else {
        tier = "secondary";
      }
    }

    const fromCtrl = edge.fromControlId
      ? layout.controls.get(`${edge.fromScreenId}::${edge.fromControlId}`)
      : undefined;

    let points: Array<[number, number]>;
    let startX: number;
    let startY: number;

    if (isSameCol && isGoingDown && rowDelta === 1) {
      // Clean short vertical spine directly connecting adjacent states
      startX = fromFrame.x + fromFrame.width / 2;
      startY = fromFrame.y + fromFrame.height;
      const endX = toFrame.x + toFrame.width / 2;
      const endY = toFrame.y;
      points = [
        [0, 0],
        [endX - startX, endY - startY],
      ];
    } else if (isSameCol && (isGoingUp || rowDelta > 1)) {
      // Neat stepped right-hand rail cleanly OUTSIDE the column swimlane border (padX = 24 -> start at +48)
      const cKey = fromScreen.baseScreenId;
      const lane = colRightLane.get(cKey) ?? 0;
      colRightLane.set(cKey, lane + 1);
      const railOffset = 48 + (lane % 5) * 20;
      startX = fromFrame.x + fromFrame.width;
      startY = fromCtrl
        ? fromCtrl.y + fromCtrl.height / 2
        : fromFrame.y + fromFrame.height * (isGoingUp ? 0.55 : 0.72);
      const endX = toFrame.x + toFrame.width;
      const endY = toFrame.y + toFrame.height * (isGoingUp ? 0.62 : 0.32);
      points = [
        [0, 0],
        [railOffset, 0],
        [railOffset, endY - startY],
        [endX - startX, endY - startY],
      ];
    } else if (colDelta === 1 && isSameBand) {
      // Adjacent left-to-right connector through the dedicated inter-column corridor
      const gKey = `${fromCol}->${toCol}`;
      const lane = gapLane.get(gKey) ?? 0;
      gapLane.set(gKey, lane + 1);
      startX = fromFrame.x + fromFrame.width;
      startY = fromCtrl
        ? fromCtrl.y + fromCtrl.height / 2
        : fromFrame.y + Math.min(fromFrame.height * 0.42, 108) + lane * 28;
      const endX = toFrame.x;
      const endY = toFrame.y + Math.min(toFrame.height * 0.42, 92) + lane * 28;
      const midX = (endX - startX) * (0.44 + (lane % 3) * 0.12);
      points = [
        [0, 0],
        [midX, 0],
        [midX, endY - startY],
        [endX - startX, endY - startY],
      ];
    } else if (colDelta === -1 && isSameBand) {
      // Adjacent right-to-left connector (e.g. unlock:paying -> home, feedback:submitting -> my):
      // Exit directly from LEFT edge straight across the corridor into target's RIGHT edge!
      const gKey = `${toCol}->${fromCol}`;
      const lane = gapLane.get(gKey) ?? 0;
      gapLane.set(gKey, lane + 1);
      startX = fromFrame.x;
      startY = fromCtrl
        ? fromCtrl.y + fromCtrl.height / 2
        : fromFrame.y + Math.min(fromFrame.height * 0.62, 160) + lane * 26;
      const endX = toFrame.x + toFrame.width;
      const endY = toFrame.y + Math.min(toFrame.height * 0.68, 220) + lane * 26;
      const midX = (endX - startX) * (0.56 - (lane % 3) * 0.12);
      points = [
        [0, 0],
        [midX, 0],
        [midX, endY - startY],
        [endX - startX, endY - startY],
      ];
    } else {
      // Long-range cross-column arrow: ALWAYS exit horizontally into the empty inter-column corridor,
      // rise cleanly ABOVE all swimlane borders & headers (padTop=64 -> bus at minY - 86 - lane*22),
      // travel along the top skyway, drop down the target's empty side corridor, and enter horizontally!
      // This guarantees zero arrows ever cross any screen title or subtitle text.
      const lane = skywayLane++;
      const topRefY = Math.min(fromFrame.y, toFrame.y);
      const topBusY = topRefY - 88 - (lane % 6) * 24 - Math.floor(lane / 6) * 14;
      const goingLeft = colDelta < 0;

      startX = goingLeft ? fromFrame.x : fromFrame.x + fromFrame.width;
      startY = fromCtrl
        ? fromCtrl.y + fromCtrl.height / 2
        : fromFrame.y + Math.min(fromFrame.height * 0.35, 96) + (lane % 4) * 22;
      const exitGutterX = goingLeft
        ? startX - 40 - (lane % 3) * 14
        : startX + 40 + (lane % 3) * 14;

      const endX = goingLeft ? toFrame.x + toFrame.width : toFrame.x;
      const endY = toFrame.y + 44 + (lane % 4) * 24;
      const entryGutterX = goingLeft
        ? endX + 40 + (lane % 3) * 14
        : endX - 40 - (lane % 3) * 14;

      points = [
        [0, 0],
        [exitGutterX - startX, 0],
        [exitGutterX - startX, topBusY - startY],
        [entryGutterX - startX, topBusY - startY],
        [entryGutterX - startX, endY - startY],
        [endX - startX, endY - startY],
      ];
    }

    const strokeColor =
      edge.resultName === "failure"
        ? "#dc2626"
        : edge.resultName === "success"
          ? "#16a34a"
          : edge.trigger === "back"
            ? "#64748b"
            : "#2563eb";

    const midPt = polylineMidpoint(points);
    const shortLabel = truncateText(bundledLabel, 200, 11);
    const lw = Math.min(220, Math.max(66, Math.ceil(estimateTextWidth(shortLabel, 11) + 18)));
    const lh = 22;
    const lx = startX + midPt[0] - lw / 2;
    let ly = startY + midPt[1] - lh / 2;

    // Only dodge other label pills with generous 10px clearance so pills never touch
    const labelOnlyPlaced = placedLabels.slice(layout.frames.size);
    for (let attempt = 0; attempt < 12; attempt++) {
      const collides = labelOnlyPlaced.some(
        (b) => lx < b.x + b.w + 10 && lx + lw + 10 > b.x && ly < b.y + b.h + 10 && ly + lh + 10 > b.y,
      );
      if (!collides) break;
      const step = Math.ceil((attempt + 1) / 2) * 30;
      ly = startY + midPt[1] - lh / 2 + (attempt % 2 === 0 ? -step : step);
    }
    placedLabels.push({ x: lx, y: ly, w: lw, h: lh });

    routed.push({
      edge: { ...edge, label: bundledLabel },
      fromControlIds,
      tier,
      startX,
      startY,
      points,
      strokeColor,
      dashed: edge.trigger === "back" || tier === "secondary",
      labelBox: { x: lx, y: ly, width: lw, height: lh, text: shortLabel },
    });
  }

  return routed;
}

function polylineMidpoint(points: Array<[number, number]>): [number, number] {
  if (points.length === 0) return [0, 0];
  if (points.length === 1) return points[0];
  let total = 0;
  const segs: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const dx = points[i][0] - points[i - 1][0];
    const dy = points[i][1] - points[i - 1][1];
    const len = Math.hypot(dx, dy);
    segs.push(len);
    total += len;
  }
  let target = total / 2;
  for (let i = 0; i < segs.length; i++) {
    if (target <= segs[i] || i === segs.length - 1) {
      const ratio = segs[i] > 0 ? target / segs[i] : 0;
      const [x1, y1] = points[i];
      const [x2, y2] = points[i + 1];
      return [x1 + (x2 - x1) * ratio, y1 + (y2 - y1) * ratio];
    }
    target -= segs[i];
  }
  return points[Math.floor(points.length / 2)];
}
