import { interpolateTemplate } from "./runtime.ts";
import type { ResolvedGraph, ResolvedScreen } from "./types.ts";

/**
 * Computes the companion single-page visual design sheet path (`<name>.design.html`)
 * paired with a `.tapux` flow file.
 */
export function getCompanionDesignHtmlPath(tapuxFilePath: string): string {
  const trimmed = tapuxFilePath.trim();
  if (/\.design\.html$/i.test(trimmed)) {
    return trimmed;
  }
  if (/\.tapux$/i.test(trimmed)) {
    return trimmed.replace(/\.tapux$/i, ".design.html");
  }
  return `${trimmed}.design.html`;
}

/**
 * Maps a companion `<name>.design.html` path back to its paired `<name>.tapux` path.
 */
export function getTapuxPathFromDesignHtml(fileOrDesignPath: string): string {
  const trimmed = fileOrDesignPath.trim();
  if (/\.design\.html$/i.test(trimmed)) {
    return trimmed.replace(/\.design\.html$/i, ".tapux");
  }
  return trimmed;
}

/**
 * Extracts unique `data-tapux-screen="<screenId>"` references declared in a Look HTML sheet.
 */
export function extractDesignScreenRefs(html: string): string[] {
  if (!html) return [];
  const seen = new Set<string>();
  const re = /data-tapux-screen\s*=\s*["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const id = m[1]?.trim();
    if (id) seen.add(id);
  }
  return Array.from(seen);
}

/**
 * Recommends 1–2 representative Hero Screens from a flow graph for the single-page Look sheet:
 * 1. Entry screen (or first base screen)
 * 2. Primary overlay (drawer/modal/overlay) or richest secondary screen
 */
export function recommendHeroScreens(graph: ResolvedGraph): ResolvedScreen[] {
  const picks: ResolvedScreen[] = [];
  const entry =
    (graph.entryScreenId ? graph.screens.get(graph.entryScreenId) : undefined) ??
    (graph.baseScreens[0] ? graph.screens.get(graph.baseScreens[0]) : undefined);
  if (entry) {
    picks.push(entry);
  }

  const candidates = graph.baseScreens
    .map((id) => graph.screens.get(id))
    .filter((s): s is ResolvedScreen => Boolean(s && s.id !== entry?.id));

  if (candidates.length > 0) {
    const scored = [...candidates].sort((a, b) => {
      const aOverlay = a.kind !== "page" ? 1 : 0;
      const bOverlay = b.kind !== "page" ? 1 : 0;
      if (aOverlay !== bOverlay) return bOverlay - aOverlay;
      return b.controls.length - a.controls.length;
    });
    picks.push(scored[0]);
  }

  return picks;
}

/**
 * Builds a ready-to-send prompt asking a Coding Agent to generate the single-page Look sheet
 * (`<name>.design.html`: 1:1 Hero Screens on top + CSS Design Tokens & Component States strip below).
 */
export function buildLookPromptTemplate(filePath: string, graph: ResolvedGraph): string {
  const designPath = getCompanionDesignHtmlPath(filePath);
  const heroes = recommendHeroScreens(graph);
  const heroDesc = heroes
    .map((s) => `#${s.id}「${interpolateTemplate(s.title)}」(${s.kind})`)
    .join("、");
  const hasWaiting = Array.from(graph.screens.values()).some((s) => s.isWaitingState);
  const hasError = Array.from(graph.screens.values()).some((s) => s.stateName === "error");
  const stateNote =
    hasWaiting || hasError
      ? "（含按钮等待禁用态与失败保留/报错提示态）"
      : "（含默认、悬停与禁用状态）";

  return [
    `请基于当前交互流程 ${filePath} 生成单页高保真视觉定调网页 ${designPath}（零外部依赖单文件 HTML + 内联 CSS）：`,
    `1. 上半部「关键屏 1:1 实景」：选取核心代表屏 ${heroDesc || "入口主屏"}，按 ${graph.document.preset === "desktop" ? "桌面端" : "390px 移动端"} 真实界面质感 1:1 渲染，并在对应容器标注 data-tapux-screen="<screenId>"（不要重复画全量分支页面）；`,
    `2. 下半部「设计变量与组件状态条」：提取 :root CSS 变量（配色色板、字体层级、圆角间距）并展示核心按钮、表单/卡片控件切片${stateNote}，方便确认视觉后结合验收清单直接写业务代码。`,
  ].join("\n");
}
