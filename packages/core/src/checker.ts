import type { Diagnostic, ResolvedGraph } from "./types.ts";

export function runStaticChecks(graph: ResolvedGraph): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];

  // 1. Entry screen check
  const entries = graph.screenOrder
    .map((id) => graph.screens.get(id)!)
    .filter((s) => s.isEntry);

  if (entries.length === 0) {
    diagnostics.push({
      code: "MISSING_ENTRY",
      severity: "error",
      message: "流程未声明入口页面（请为入口页添加 entry 标记）",
    });
  } else if (entries.length > 1) {
    diagnostics.push({
      code: "MULTIPLE_ENTRIES",
      severity: "warning",
      screenId: entries[1].id,
      message: `流程存在多个入口标记：${entries.map((e) => e.id).join(", ")}，默认使用第一个 "${entries[0].id}"`,
    });
  }

  // 2. Broken edge targets & keep references
  for (const edge of graph.edges) {
    if (!graph.screens.has(edge.toScreenId)) {
      diagnostics.push({
        code: "BROKEN_TARGET",
        severity: "error",
        screenId: edge.fromScreenId,
        controlId: edge.fromControlId,
        target: edge.toScreenId,
        message: `页面 "${edge.fromScreenId}" 的规则指向不存在的目标 "${edge.toScreenId}"`,
      });
    }

    for (const keepRef of edge.keep ?? []) {
      const dotIdx = keepRef.indexOf(".");
      if (dotIdx !== -1) {
        const refScreenId = keepRef.slice(0, dotIdx);
        const refFieldId = keepRef.slice(dotIdx + 1);
        const refScreen = graph.screens.get(refScreenId);
        if (!refScreen) {
          diagnostics.push({
            code: "BROKEN_KEEP_REF",
            severity: "warning",
            screenId: edge.fromScreenId,
            target: keepRef,
            message: `keep "${keepRef}" 引用的页面 "${refScreenId}" 不存在`,
          });
        } else if (!refScreen.controls.some((c) => c.id === refFieldId)) {
          diagnostics.push({
            code: "BROKEN_KEEP_REF",
            severity: "warning",
            screenId: edge.fromScreenId,
            target: keepRef,
            message: `keep "${keepRef}" 引用的控件 "#${refFieldId}" 不在页面 "${refScreenId}" 中`,
          });
        }
      } else {
        const srcScreen = graph.screens.get(edge.fromScreenId);
        if (srcScreen && !srcScreen.controls.some((c) => c.id === keepRef)) {
          diagnostics.push({
            code: "BROKEN_KEEP_REF",
            severity: "warning",
            screenId: edge.fromScreenId,
            target: keepRef,
            message: `keep "${keepRef}" 引用的控件 "#${keepRef}" 不在当前页面 "${edge.fromScreenId}" 中`,
          });
        }
      }
    }
  }

  // 3. Waiting states: must check failure exit, success exit, and disable guard
  for (const screenId of graph.screenOrder) {
    const screen = graph.screens.get(screenId)!;

    if (screen.isWaitingState) {
      const hasFailure = screen.resultRules.some(
        (r) => r.resultName === "failure" || r.resultName === "error" || r.resultName === "fail",
      );
      const hasSuccess = screen.resultRules.some(
        (r) => r.resultName === "success" || r.resultName === "ok",
      );

      if (!hasFailure) {
        diagnostics.push({
          code: "PENDING_WITHOUT_FAILURE",
          severity: "warning",
          screenId: screen.id,
          message: `未声明失败处理：等待态 "${screen.id}" 缺少 result failure 出口`,
        });
      }

      if (!hasSuccess) {
        diagnostics.push({
          code: "PENDING_WITHOUT_SUCCESS",
          severity: "warning",
          screenId: screen.id,
          message: `未声明成功处理：等待态 "${screen.id}" 缺少 result success 出口`,
        });
      }

      if (screen.disabledControlIds.length === 0 && !screen.passive) {
        // Only warn if an incoming triggering button stays enabled unchanged on this waiting state
        // (e.g. media playback replacing "朗读本字" -> "暂停朗读" is NOT a double-submit bug!)
        const incomingTriggers = graph.edges.filter(
          (e) => e.toScreenId === screen.id && e.fromControlId && e.fromScreenId !== screen.id,
        );
        const stillSameTrigger = incomingTriggers.some((e) => {
          const onWait = screen.controls.find((c) => c.id === e.fromControlId);
          return onWait && onWait.inherited && !onWait.effectiveDisabled;
        });
        if (incomingTriggers.length === 0 || stillSameTrigger) {
          diagnostics.push({
            code: "PENDING_WITHOUT_DISABLE",
            severity: "warning",
            screenId: screen.id,
            message: `等待态 "${screen.id}" 未通过 disable 禁用提交控件，可能产生重复提交`,
          });
        }
      }
    }

    // 4. Overlay close check (base overlay screens)
    if (!screen.variantOf && screen.kind !== "page") {
      const hasClose =
        screen.rules.some((r) => r.steps.some((s) => s.type === "close")) ||
        screen.backRule !== undefined ||
        screen.closeRule !== undefined;
      if (!hasClose) {
        diagnostics.push({
          code: "OVERLAY_WITHOUT_CLOSE",
          severity: "info",
          screenId: screen.id,
          message: `浮层 "${screen.id}" 未显式声明关闭/返回规则（默认返回将关闭顶层）`,
        });
      }
    }
  }

  // 5. Reachability from entry
  if (graph.entryScreenId) {
    const reachable = new Set<string>();
    const queue: string[] = [graph.entryScreenId];
    reachable.add(graph.entryScreenId);

    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const edge of graph.edges) {
        if (edge.fromScreenId === cur && graph.screens.has(edge.toScreenId)) {
          if (!reachable.has(edge.toScreenId)) {
            reachable.add(edge.toScreenId);
            queue.push(edge.toScreenId);
          }
        }
      }
    }

    for (const screenId of graph.screenOrder) {
      if (!reachable.has(screenId)) {
        diagnostics.push({
          code: "UNREACHABLE_SCREEN",
          severity: "warning",
          screenId,
          message: `页面/状态 "${screenId}" 从入口 "${graph.entryScreenId}" 不可达`,
        });
      }
    }
  }

  return diagnostics;
}
