import type {
  AcceptanceChecklist,
  ChecklistItem,
  ControlSpec,
  Diagnostic,
  FieldCondition,
  GraphEdge,
  ResolvedGraph,
  ResolvedScreen,
  VisibleWhenExpr,
} from "./types.ts";
import { isTriggerProtectedOnWaitingState } from "./checker.ts";
import { interpolateTemplate, isFormSubmissionAction } from "./runtime.ts";

function surfaceKindZh(kind: ResolvedScreen["kind"], placement?: string): string {
  switch (kind) {
    case "modal":
      return "弹窗";
    case "drawer":
      if (placement === "right") return "右侧抽屉";
      if (placement === "left") return "左侧抽屉";
      if (placement === "bottom") return "底部抽屉";
      return "抽屉";
    case "overlay":
      return "浮层";
    default:
      return "页面";
  }
}

function screenDisplayName(
  screen: ResolvedScreen,
  includeState = false,
  params?: Record<string, string>,
): string {
  const rawBase = screen.title && screen.title !== screen.id ? screen.title : screen.id;
  const base = interpolateTemplate(rawBase, params);
  if (includeState && screen.stateName !== "default") {
    return `${base}（${screen.stateName}）`;
  }
  return base;
}

function controlReadableLabel(ctrl: ControlSpec): string {
  const lbl = interpolateTemplate(ctrl.label);
  if (lbl && lbl !== ctrl.id) return lbl;
  if (ctrl.type === "tabs" && ctrl.options && ctrl.options.length > 0) {
    const preview = ctrl.options.slice(0, 2).join("/");
    return ctrl.options.length > 2 ? `${preview}等标签` : `${preview}标签`;
  }
  return lbl || ctrl.id;
}

function semanticChecklistId(
  category: ChecklistItem["category"],
  screens: string[],
  triggerControlId: string | undefined,
  text: string,
  dupIdx: number,
): string {
  const raw = `${category}|${screens.join(",")}|${triggerControlId ?? ""}|${text}`;
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const hex = (h >>> 0).toString(16).padStart(8, "0");
  return dupIdx > 0 ? `chk_${hex}_${dupIdx}` : `chk_${hex}`;
}

function describeConditionClauseZh(
  clause: VisibleWhenExpr,
  screen: ResolvedScreen,
  graph: ResolvedGraph,
): string {
  const dotIdx = clause.field.indexOf(".");
  const refScreen = dotIdx !== -1 ? graph.screens.get(clause.field.slice(0, dotIdx)) : screen;
  const fieldId = dotIdx !== -1 ? clause.field.slice(dotIdx + 1) : clause.field;
  const ctrl = refScreen?.controls.find((c) => c.id === fieldId);
  const label = ctrl ? `「${controlReadableLabel(ctrl)}」` : `#${clause.field}`;

  if (clause.op === "truthy") {
    return ctrl && (ctrl.type === "checkbox" || ctrl.type === "switch") ? `勾选${label}` : `${label}非空`;
  }
  if (clause.op === "falsy") {
    return ctrl && (ctrl.type === "checkbox" || ctrl.type === "switch") ? `取消勾选${label}` : `${label}为空`;
  }
  const isBoolTrue = clause.value === "on" || clause.value === "checked" || clause.value === "true";
  const isBoolFalse = clause.value === "off" || clause.value === "unchecked" || clause.value === "false";
  if (clause.op === "=") {
    if (isBoolTrue && ctrl && (ctrl.type === "checkbox" || ctrl.type === "switch")) return `勾选${label}`;
    if (isBoolFalse && ctrl && (ctrl.type === "checkbox" || ctrl.type === "switch")) return `未勾选${label}`;
    return `${label}为「${clause.value}」`;
  }
  if (clause.op === "!=") {
    if (clause.value === "") return `${label}非空`;
    return `${label}不为「${clause.value}」`;
  }
  return `${label}包含「${clause.value}」`;
}

function getFieldsGuaranteedByCondition(expr: FieldCondition): Set<string> {
  const out = new Set<string>();
  if ("clauses" in expr && expr.combinator === "or") {
    return out; // OR cannot guarantee every referenced field is filled
  }
  const clauses = "clauses" in expr ? expr.clauses : [expr];
  for (const c of clauses) {
    const bareId = c.field.includes(".") ? c.field.slice(c.field.indexOf(".") + 1) : c.field;
    const isFalsyVal = c.value === "" || c.value === "off" || c.value === "false" || c.value === "unchecked";
    if (
      c.op === "truthy" ||
      (c.op === "=" && !isFalsyVal) ||
      (c.op === "!=" && isFalsyVal) ||
      (c.op === "~" && c.value !== "")
    ) {
      out.add(bareId);
    }
  }
  return out;
}

function describeConditionZh(
  expr: FieldCondition,
  screen: ResolvedScreen,
  graph: ResolvedGraph,
): string {
  if ("clauses" in expr) {
    const sep = expr.combinator === "or" ? "或" : "且";
    return expr.clauses.map((c) => describeConditionClauseZh(c, screen, graph)).join(sep);
  }
  return describeConditionClauseZh(expr, screen, graph);
}

interface SampleFieldChoice {
  screenId: string;
  control: ControlSpec;
  chosenValue: string;
  phrase: string;
  verifyPhrase: string;
  usedInPriorStep: boolean;
}

function pickSampleInputOnScreen(screen: ResolvedScreen): SampleFieldChoice | undefined {
  for (const ctrl of screen.controls) {
    const label = controlReadableLabel(ctrl);
    if (ctrl.type === "select" || ctrl.type === "radio") {
      const opts = ctrl.options ?? [];
      if (opts.length === 0) continue;
      const nonDefault = opts.find((o) => o !== ctrl.defaultValue) ?? opts[0];
      return {
        screenId: screen.id,
        control: ctrl,
        chosenValue: nonDefault,
        phrase: `选择「${nonDefault}」（${label}）`,
        verifyPhrase: `「${label}」仍选中「${nonDefault}」`,
        usedInPriorStep: false,
      };
    }
    if (ctrl.type === "input" || ctrl.type === "textarea" || ctrl.type === "searchbar") {
      return {
        screenId: screen.id,
        control: ctrl,
        chosenValue: "测试内容",
        phrase: `在「${label}」输入内容`,
        verifyPhrase: `「${label}」保留刚才输入的内容`,
        usedInPriorStep: false,
      };
    }
    if (ctrl.type === "switch" || ctrl.type === "checkbox") {
      return {
        screenId: screen.id,
        control: ctrl,
        chosenValue: "当前状态",
        phrase: `调整「${label}」开关`,
        verifyPhrase: `「${label}」保持当前勾选状态`,
        usedInPriorStep: false,
      };
    }
  }
  return undefined;
}

function describeKeepRefs(
  keep: string[] | undefined,
  graph: ResolvedGraph,
  chosenByField: Map<string, SampleFieldChoice>,
  currentSurface: ResolvedScreen,
  hostPage?: ResolvedScreen,
): string | undefined {
  if (!keep || keep.length === 0) return undefined;

  const isOverlaySurface = currentSurface.kind !== "page";
  const parts: string[] = [];

  for (const ref of keep) {
    const dotIdx = ref.indexOf(".");
    const refScreenId = dotIdx !== -1 ? ref.slice(0, dotIdx) : currentSurface.baseScreenId;
    const refFieldId = dotIdx !== -1 ? ref.slice(dotIdx + 1) : ref;
    const refScreen = graph.screens.get(refScreenId);
    const refCtrl = refScreen?.controls.find((x) => x.id === refFieldId);
    const chosen = chosenByField.get(`${refScreenId}.${refFieldId}`) ?? chosenByField.get(ref);

    let scopePrefix = "";
    if (isOverlaySurface && hostPage && refScreenId === hostPage.baseScreenId) {
      scopePrefix = "底页";
    } else if (refScreenId === currentSurface.baseScreenId) {
      scopePrefix = `当前${surfaceKindZh(currentSurface.kind, currentSurface.placement)}`;
    } else if (refScreen) {
      scopePrefix = `「${screenDisplayName(refScreen)}」`;
    }

    if (chosen && chosen.usedInPriorStep) {
      parts.push(`${scopePrefix}${chosen.verifyPhrase}`);
    } else if (refCtrl) {
      const lbl = controlReadableLabel(refCtrl);
      if (refCtrl.type === "checkbox" || refCtrl.type === "switch") {
        parts.push(`${scopePrefix}「${lbl}」保持已选状态`);
      } else if (refCtrl.type === "select" || refCtrl.type === "radio") {
        const opts = refCtrl.options ?? [];
        const sampleVal = opts.find((o) => o !== refCtrl.defaultValue) ?? opts[0];
        if (chosen && refScreenId === hostPage?.baseScreenId && isOverlaySurface) {
          parts.push(`${scopePrefix}${chosen.verifyPhrase}`);
        } else if (sampleVal) {
          parts.push(`${scopePrefix}保留已选「${lbl}」`);
        } else {
          parts.push(`${scopePrefix}保留「${lbl}」的当前值`);
        }
      } else if (refCtrl.type === "input" || refCtrl.type === "textarea") {
        parts.push(`${scopePrefix}保留已输入的「${lbl}」`);
      } else {
        parts.push(`${scopePrefix}保留「${lbl}」的当前值`);
      }
    } else {
      parts.push(`${scopePrefix}保留 ${ref}`);
    }
  }

  return parts.join("、");
}

function describeResetRefs(
  reset: string[] | undefined,
  graph: ResolvedGraph,
  currentSurface: ResolvedScreen,
): string | undefined {
  if (!reset || reset.length === 0) return undefined;
  const labels: string[] = [];
  for (const ref of reset) {
    const dotIdx = ref.indexOf(".");
    const refScreenId = dotIdx !== -1 ? ref.slice(0, dotIdx) : currentSurface.baseScreenId;
    const refFieldId = dotIdx !== -1 ? ref.slice(dotIdx + 1) : ref;
    const refScreen = graph.screens.get(refScreenId);
    const refCtrl = refScreen?.controls.find((x) => x.id === refFieldId);
    labels.push(refCtrl ? `「${controlReadableLabel(refCtrl)}」` : `#${refFieldId}`);
  }
  return `并清空${labels.join("、")}`;
}

function getVisibleTextsAddedInVariant(
  variant: ResolvedScreen,
  graph: ResolvedGraph,
): string[] {
  const base = variant.variantOf ? graph.screens.get(variant.variantOf) : undefined;
  const baseTexts = new Set(
    (base?.controls ?? [])
      .filter((c) => c.type === "text" || c.type === "heading" || c.type === "badge")
      .map((c) => c.label),
  );
  return variant.controls
    .filter(
      (c) =>
        (c.type === "text" || c.type === "heading" || c.type === "badge") &&
        c.label.trim().length > 0 &&
        !baseTexts.has(c.label),
    )
    .map((c) => c.label);
}

/**
 * Picks the true retry edge on an error variant -> waiting state:
 * strongly prefers controls declared/overridden directly on `errScreen` (not inherited siblings!).
 */
function pickRetryEdge(
  graph: ResolvedGraph,
  errScreen: ResolvedScreen,
  waitingTargetId: string,
  originalTriggerControlId?: string,
): GraphEdge | undefined {
  const candidates = graph.edges.filter(
    (e) => e.fromScreenId === errScreen.id && e.toScreenId === waitingTargetId && e.fromControlId,
  );
  if (candidates.length === 0) return undefined;

  const isOwnControl = (controlId?: string) => {
    if (!controlId) return false;
    const c = errScreen.controls.find((x) => x.id === controlId);
    return Boolean(c && !c.inherited && !c.effectiveDisabled);
  };

  // 1. Owned/overridden on errScreen AND same controlId as original trigger
  const exactOwn = candidates.find(
    (e) => e.fromControlId === originalTriggerControlId && isOwnControl(e.fromControlId),
  );
  if (exactOwn) return exactOwn;

  // 2. Any owned/overridden enabled control on errScreen (e.g. button#export_pdf "重新导出")
  const anyOwn = candidates.find((e) => isOwnControl(e.fromControlId));
  if (anyOwn) return anyOwn;

  // 3. Same controlId as original trigger
  const sameId = candidates.find((e) => e.fromControlId === originalTriggerControlId);
  if (sameId) return sameId;

  return candidates[0];
}

/**
 * Checks whether an edge on a variant is merely an unchanged inherited control navigation
 * that already exists on its base screen (prevents repetitive bottom-tab checks on every state).
 */
function isRedundantInheritedVariantEdge(
  graph: ResolvedGraph,
  screen: ResolvedScreen,
  edge: GraphEdge,
): boolean {
  if (!screen.variantOf || !edge.fromControlId) return false;
  const ctrl = screen.controls.find((c) => c.id === edge.fromControlId);
  if (!ctrl || !ctrl.inherited) return false;

  const base = graph.screens.get(screen.baseScreenId);
  if (!base) return false;
  // If base screen already has an edge from the same controlId to the same target, skip duplicate on variant
  return graph.edges.some(
    (be) =>
      be.fromScreenId === base.id &&
      be.fromControlId === edge.fromControlId &&
      be.toScreenId === edge.toScreenId &&
      be.condition === edge.condition,
  );
}

/**
 * Generates a factual, zero-hallucination Acceptance Checklist strictly derived
 * from the declared interaction graph and static checks.
 */
export function generateAcceptanceChecklist(graph: ResolvedGraph): AcceptanceChecklist {
  const items: ChecklistItem[] = [];
  const warnings: Diagnostic[] = graph.diagnostics.filter(
    (d) => d.severity === "error" || d.severity === "warning",
  );

  const entry = graph.entryScreenId ? graph.screens.get(graph.entryScreenId) : undefined;
  if (!entry) {
    const md = buildChecklistMarkdown(graph.document.title, items, warnings);
    return { title: graph.document.title, items, warnings, markdown: md };
  }

  // Compute reachability from entry
  const reachable = new Set<string>([entry.id]);
  const bfsQueue = [entry.id];

  while (bfsQueue.length > 0) {
    const cur = bfsQueue.shift()!;
    for (const edge of graph.edges) {
      if (edge.fromScreenId !== cur) continue;
      if (!graph.screens.has(edge.toScreenId)) continue;
      if (!reachable.has(edge.toScreenId)) {
        reachable.add(edge.toScreenId);
        bfsQueue.push(edge.toScreenId);
      }
    }
  }

  // Identify which fields are referenced by any `keep` rule across the graph
  const keptFieldRefs = new Set<string>();
  for (const e of graph.edges) {
    for (const k of e.keep ?? []) keptFieldRefs.add(k);
  }

  // Pick concrete sample inputs for reachable base screens
  const chosenByScreen = new Map<string, SampleFieldChoice>();
  const chosenByField = new Map<string, SampleFieldChoice>();
  for (const sId of reachable) {
    const screen = graph.screens.get(sId);
    if (!screen || screen.variantOf) continue;
    const choice = pickSampleInputOnScreen(screen);
    if (choice) {
      chosenByScreen.set(screen.id, choice);
      chosenByField.set(`${screen.id}.${choice.control.id}`, choice);
      chosenByField.set(choice.control.id, choice);
    }
  }

  const idCounts = new Map<string, number>();
  const pushItem = (
    category: ChecklistItem["category"],
    text: string,
    screens: string[],
    triggerControlId?: string,
  ) => {
    const baseKey = `${category}|${screens.join(",")}|${triggerControlId ?? ""}|${text}`;
    const dupIdx = idCounts.get(baseKey) ?? 0;
    idCounts.set(baseKey, dupIdx + 1);
    items.push({
      id: semanticChecklistId(category, screens, triggerControlId, text, dupIdx),
      category,
      text,
      screens,
      ...(triggerControlId ? { triggerControlId } : {}),
    });
  };

  const visitedEdges = new Set<string>();
  const coveredOverlays = new Set<string>();
  const coveredWaitingStates = new Set<string>();
  const coveredBackScreens = new Set<string>();
  const coveredValidationControls = new Set<string>();
  const overlayHost = new Map<string, ResolvedScreen>();

  const emitPreconditionRejectIfNeeded = (
    screen: ResolvedScreen,
    edge: GraphEdge,
    isSubmitAction: boolean,
    locationPrefix?: string,
  ): { clause: string; usedReopen: boolean } => {
    if (!edge.fromControlId) return { clause: "", usedReopen: false };
    const triggerCtrl = screen.controls.find((c) => c.id === edge.fromControlId);
    if (!triggerCtrl) return { clause: "", usedReopen: false };
    const ctrlText = triggerControlLabel(screen, edge.fromControlId);
    const guardKey = `${screen.id}::${edge.fromControlId}`;
    const loc = locationPrefix ?? `在「${screenDisplayName(screen)}」`;

    const guaranteedByEnabled = triggerCtrl.enabledWhen
      ? getFieldsGuaranteedByCondition(triggerCtrl.enabledWhen)
      : new Set<string>();

    const uncoveredReqCtrls =
      isSubmitAction && !edge.condition
        ? screen.controls.filter(
            (c) =>
              c.required &&
              !c.effectiveDisabled &&
              !c.visibleWhen &&
              !guaranteedByEnabled.has(c.id) &&
              (c.type === "input" ||
                c.type === "textarea" ||
                c.type === "checkbox" ||
                c.type === "switch" ||
                c.type === "upload"),
          )
        : [];

    const formatReqPhrase = (ctrls: typeof uncoveredReqCtrls) => {
      const allBool = ctrls.every((c) => c.type === "checkbox" || c.type === "switch");
      const allText = ctrls.every((c) => c.type !== "checkbox" && c.type !== "switch");
      const verb = allBool ? "勾选" : allText ? "填写" : "完成";
      const labels = ctrls.map((c) => `「${controlReadableLabel(c)}」`).join("、");
      return { verb, labels };
    };

    if (triggerCtrl.enabledWhen && uncoveredReqCtrls.length > 0) {
      const condZh = describeConditionZh(triggerCtrl.enabledWhen, screen, graph);
      const { verb, labels } = formatReqPhrase(uncoveredReqCtrls);
      let usedReopen = false;
      if (!coveredValidationControls.has(guardKey)) {
        coveredValidationControls.add(guardKey);
        usedReopen = Boolean(locationPrefix);
        pushItem(
          "validation",
          `${loc}未满足（${condZh}）时，${ctrlText}保持禁用且无法提交，不产生提交事件。`,
          [screen.id],
          edge.fromControlId,
        );
        pushItem(
          "validation",
          `在「${screenDisplayName(screen)}」满足（${condZh}）后${ctrlText}启用，但未${verb}必填项${labels}时点击${ctrlText}，拦截提交并提示必填校验，不产生提交事件。`,
          [screen.id],
          edge.fromControlId,
        );
      }
      return { clause: `满足（${condZh}）且${verb}${labels}后`, usedReopen };
    }

    if (triggerCtrl.enabledWhen) {
      const condZh = describeConditionZh(triggerCtrl.enabledWhen, screen, graph);
      let usedReopen = false;
      if (!coveredValidationControls.has(guardKey)) {
        coveredValidationControls.add(guardKey);
        usedReopen = Boolean(locationPrefix);
        pushItem(
          "validation",
          `${loc}未满足（${condZh}）时，${ctrlText}保持禁用且无法提交，不产生提交事件。`,
          [screen.id],
          edge.fromControlId,
        );
      }
      return { clause: `满足（${condZh}）后${ctrlText}启用，`, usedReopen };
    }

    if (uncoveredReqCtrls.length > 0) {
      const { verb, labels } = formatReqPhrase(uncoveredReqCtrls);
      let usedReopen = false;
      if (!coveredValidationControls.has(guardKey)) {
        coveredValidationControls.add(guardKey);
        usedReopen = Boolean(locationPrefix);
        pushItem(
          "validation",
          `${loc}未${verb}必填项${labels}时点击${ctrlText}，拦截提交并提示必填校验，不产生提交事件。`,
          [screen.id],
          edge.fromControlId,
        );
      }
      return { clause: `${verb}${labels}后`, usedReopen };
    }

    return { clause: "", usedReopen: false };
  };

  const triggerControlLabel = (from: ResolvedScreen, controlId?: string, trigger?: GraphEdge["trigger"]): string => {
    if (!controlId) return trigger === "close" ? "关闭按钮" : "主操作";
    const ctrl = from.controls.find((c) => c.id === controlId);
    return ctrl ? `「${controlReadableLabel(ctrl)}」` : `#${controlId}`;
  };

  const orderedReachable = Array.from(reachable)
    .map((id) => graph.screens.get(id)!)
    .filter(Boolean);

  for (const screen of orderedReachable) {
    const outgoing = graph.edges.filter(
      (e) => e.fromScreenId === screen.id && graph.screens.has(e.toScreenId),
    );

    for (const edge of outgoing) {
      if (visitedEdges.has(edge.id)) continue;
      if (edge.trigger === "result" || edge.trigger === "back") continue;

      // Deduplicate unchanged inherited navigation edges on state variants
      if (isRedundantInheritedVariantEdge(graph, screen, edge)) {
        visitedEdges.add(edge.id);
        continue;
      }

      // Skip pure self-loops unless carrying explicit reset or conditional branch
      if (edge.fromScreenId === edge.toScreenId && !edge.reset?.length && !edge.condition) {
        visitedEdges.add(edge.id);
        continue;
      }

      const target = graph.screens.get(edge.toScreenId)!;
      const openStep = edge.steps.find((s) => s.type === "open");
      const navStep = edge.steps.find((s) => s.type === "navigate");
      const stateStep = edge.steps.find((s) => s.type === "state");

      // 1. Opening an overlay (modal / drawer / overlay)
      if (openStep && openStep.type === "open") {
        visitedEdges.add(edge.id);
        overlayHost.set(target.baseScreenId, screen);

        const sample = !screen.variantOf ? chosenByScreen.get(screen.id) : undefined;
        const shouldPrepSample =
          sample &&
          (keptFieldRefs.has(`${screen.baseScreenId}.${sample.control.id}`) ||
            target.backRule?.steps.some((s) => s.type === "close") ||
            target.rules.some((r) => r.steps.some((s) => s.type === "close")));
        if (sample && shouldPrepSample) sample.usedInPriorStep = true;
        const inputStep = sample && shouldPrepSample ? `${sample.phrase}，` : "";
        const kindLabel = surfaceKindZh(target.kind, target.placement);
        const condPrefix = edge.condition ? `当满足「${edge.condition}」时，` : "";
        const ctrlText = triggerControlLabel(screen, edge.fromControlId, edge.trigger);
        const targetLabel = screenDisplayName(target, false, openStep.params);

        pushItem(
          edge.condition ? "branch" : "flow",
          `${condPrefix}在「${screenDisplayName(screen)}」${inputStep}点${ctrlText}，「${targetLabel}」${kindLabel}叠加在「${screenDisplayName(screen)}」之上。`,
          [screen.id, target.id],
          edge.fromControlId,
        );

        // Immediately check overlay back / close retention if declared
        if (!coveredOverlays.has(target.id)) {
          const backCloses = target.backRule?.steps.some((s) => s.type === "close");
          const closeBtnRule = target.rules.find(
            (r) => r.trigger === "click" && r.steps.some((s) => s.type === "close"),
          );
          if (backCloses || closeBtnRule) {
            coveredOverlays.add(target.id);
            const dismissAction = backCloses
              ? `在「${screenDisplayName(target)}」${kindLabel}触发返回`
              : `在「${screenDisplayName(target)}」${kindLabel}点${triggerControlLabel(target, closeBtnRule?.controlId)}`;
            const keepPart =
              sample && shouldPrepSample
                ? `底页「${screenDisplayName(screen)}」${sample.verifyPhrase}且滚动位置保留。`
                : `底页「${screenDisplayName(screen)}」内容与滚动位置保持不变。`;
            pushItem(
              "overlay",
              `${dismissAction}，仅关闭${kindLabel}。${keepPart}`,
              [target.id, screen.id],
              closeBtnRule?.controlId,
            );
          }
        }
        continue;
      }

      // 2. Entering a waiting state from a base screen/overlay
      if (stateStep && target.isWaitingState && !screen.variantOf) {
        visitedEdges.add(edge.id);
        if (coveredWaitingStates.has(target.id)) continue;
        coveredWaitingStates.add(target.id);

        const ctrlText = triggerControlLabel(screen, edge.fromControlId, edge.trigger);
        const host = overlayHost.get(screen.baseScreenId);
        const kindLabel = surfaceKindZh(screen.kind, screen.placement);
        const needsReopen = Boolean(coveredOverlays.has(screen.id) && host);
        const reopenLoc = needsReopen
          ? `再次打开「${screenDisplayName(screen)}」${kindLabel}，`
          : `在「${screenDisplayName(screen)}」`;

        const precond = emitPreconditionRejectIfNeeded(
          screen,
          edge,
          !target.passive,
          needsReopen ? reopenLoc : undefined,
        );
        const precondClause = precond.clause;
        const reopenPrefix = precond.usedReopen
          ? `在「${screenDisplayName(screen)}」`
          : reopenLoc;

        const triggerCtrlOnTarget = edge.fromControlId
          ? target.controls.find((c) => c.id === edge.fromControlId)
          : undefined;
        const triggerDisabledOnTarget = Boolean(
          edge.fromControlId &&
            (target.disabledControlIds.includes(edge.fromControlId) || triggerCtrlOnTarget?.effectiveDisabled),
        );
        const triggerHiddenOnTarget = Boolean(edge.fromControlId && !triggerCtrlOnTarget);
        const triggerReplacedOnTarget = Boolean(
          triggerCtrlOnTarget &&
            !triggerCtrlOnTarget.inherited &&
            !triggerCtrlOnTarget.effectiveDisabled &&
            isTriggerProtectedOnWaitingState(graph, target, edge.fromControlId),
        );

        if (triggerDisabledOnTarget) {
          // Put triggering control first if multiple controls are disabled
          const orderedDisabled = [
            edge.fromControlId!,
            ...target.disabledControlIds.filter((id) => id !== edge.fromControlId),
          ];
          const disabledLabels = orderedDisabled
            .map((cid) => {
              const c = target.controls.find((x) => x.id === cid);
              return c ? `「${controlReadableLabel(c)}」` : `#${cid}`;
            })
            .join("、");
          pushItem(
            "waiting",
            `${reopenPrefix}${precondClause}连续点两次${ctrlText}。首次点击后${disabledLabels}立即禁用，等待期间仅产生 1 次提交事件。`,
            [screen.id, target.id],
            edge.fromControlId,
          );
        } else if (triggerHiddenOnTarget) {
          pushItem(
            "waiting",
            `${reopenPrefix}${precondClause}点击${ctrlText}，进入等待态「${target.stateName}」（${ctrlText}在等待期间隐藏，避免重复提交）。`,
            [screen.id, target.id],
            edge.fromControlId,
          );
        } else if (target.passive || triggerReplacedOnTarget) {
          const swapNote = triggerReplacedOnTarget && triggerCtrlOnTarget
            ? `，操作切换为「${controlReadableLabel(triggerCtrlOnTarget)}」`
            : "";
          pushItem(
            "flow",
            `${reopenPrefix}${precondClause}点击${ctrlText}，进入「${target.stateName}」状态${swapNote}。`,
            [screen.id, target.id],
            edge.fromControlId,
          );
        } else if (target.disabledControlIds.length > 0) {
          // Other controls were disabled, NOT the actual submit trigger — NEVER claim single-submit!
          const otherDisabledLabels = target.disabledControlIds
            .map((cid) => {
              const c = target.controls.find((x) => x.id === cid);
              return c ? `「${controlReadableLabel(c)}」` : `#${cid}`;
            })
            .join("、");
          pushItem(
            "waiting",
            `${reopenPrefix}${precondClause}点击${ctrlText}，进入等待态「${target.stateName}」（注意：未禁用提交控件${ctrlText}，仅禁用了${otherDisabledLabels}，等待期间仍可能产生重复提交）。`,
            [screen.id, target.id],
            edge.fromControlId,
          );
        } else {
          pushItem(
            "waiting",
            `${reopenPrefix}${precondClause}点击${ctrlText}，进入等待态「${target.stateName}」（注意：未声明禁用提交控件，需人工确认防重复提交策略）。`,
            [screen.id, target.id],
            edge.fromControlId,
          );
        }

        // Inspect result rules on this waiting state (failure, retry cycle, success — including ALL branches!)
        const failureEdges = graph.edges.filter(
          (e) =>
            e.fromScreenId === target.id &&
            e.trigger === "result" &&
            (e.resultName === "failure" || e.resultName === "error" || e.resultName === "fail") &&
            graph.screens.has(e.toScreenId),
        );
        const successEdges = graph.edges.filter(
          (e) =>
            e.fromScreenId === target.id &&
            e.trigger === "result" &&
            (e.resultName === "success" || e.resultName === "ok") &&
            graph.screens.has(e.toScreenId),
        );
        const otherResultEdges = graph.edges.filter(
          (e) =>
            e.fromScreenId === target.id &&
            e.trigger === "result" &&
            !failureEdges.includes(e) &&
            !successEdges.includes(e) &&
            graph.screens.has(e.toScreenId),
        );

        const consumedSuccessEdgeIds = new Set<string>();

        for (const fEdge of failureEdges) {
          visitedEdges.add(fEdge.id);
          const errScreen = graph.screens.get(fEdge.toScreenId)!;
          const addedTexts = getVisibleTextsAddedInVariant(errScreen, graph);
          const retryEdge = pickRetryEdge(graph, errScreen, target.id, edge.fromControlId);

          const displayParts: string[] = [];
          if (addedTexts.length > 0) {
            displayParts.push(`显示${addedTexts.map((t) => `「${t}」`).join("、")}`);
          } else {
            displayParts.push(`切换到状态「${errScreen.stateName}」`);
          }

          if (retryEdge && retryEdge.fromControlId) {
            const retryCtrl = errScreen.controls.find((c) => c.id === retryEdge.fromControlId);
            if (retryCtrl && !retryCtrl.effectiveDisabled) {
              displayParts.push(`和可用的「${controlReadableLabel(retryCtrl)}」`);
            }
          }

          const keepDesc = describeKeepRefs(fEdge.keep, graph, chosenByField, errScreen, host);
          const keepClause = keepDesc ? `，${keepDesc}` : "";
          const surfaceDesc =
            errScreen.kind !== "page"
              ? `${surfaceKindZh(errScreen.kind, errScreen.placement)}不关闭并`
              : "";
          const fCondTag = fEdge.condition ? `（${fEdge.condition}）` : "";

          pushItem(
            "failure",
            `模拟操作失败${fCondTag}，${surfaceDesc}${displayParts.join("")}${keepClause}。`,
            [target.id, errScreen.id],
          );

          // Bounded single retry cycle -> first success branch (remaining success branches are still emitted below!)
          if (retryEdge) {
            visitedEdges.add(retryEdge.id);
            const retryBtnLabel = triggerControlLabel(errScreen, retryEdge.fromControlId, retryEdge.trigger);

            if (successEdges.length > 0) {
              const sEdge = successEdges[0];
              visitedEdges.add(sEdge.id);
              consumedSuccessEdgeIds.add(sEdge.id);
              const succScreen = graph.screens.get(sEdge.toScreenId)!;
              const closesOverlay = sEdge.steps.some((st) => st.type === "close");
              const sCondTag = sEdge.condition ? `（${sEdge.condition}）` : "";
              const succOutcome = closesOverlay
                ? `${surfaceKindZh(target.kind, target.placement)}关闭并进入「${screenDisplayName(succScreen, true)}」`
                : `进入「${screenDisplayName(succScreen, true)}」`;
              pushItem(
                "retry",
                `点击${retryBtnLabel}，重新进入「${target.stateName}」；模拟成功${sCondTag}后${succOutcome}。`,
                [errScreen.id, target.id, succScreen.id],
                retryEdge.fromControlId,
              );
            } else {
              pushItem(
                "retry",
                `点击${retryBtnLabel}，重新进入「${target.stateName}」。`,
                [errScreen.id, target.id],
                retryEdge.fromControlId,
              );
            }
          }
        }

        for (const sEdge of successEdges) {
          if (consumedSuccessEdgeIds.has(sEdge.id)) continue;
          visitedEdges.add(sEdge.id);
          const succScreen = graph.screens.get(sEdge.toScreenId)!;
          const closesOverlay = sEdge.steps.some((st) => st.type === "close");
          const sCondTag = sEdge.condition ? `（${sEdge.condition}）` : "";
          const outcome = closesOverlay
            ? `${surfaceKindZh(target.kind, target.placement)}关闭并进入「${screenDisplayName(succScreen, true)}」`
            : `进入「${screenDisplayName(succScreen, true)}」`;
          const keepDesc = describeKeepRefs(sEdge.keep, graph, chosenByField, target, host);
          const keepClause = keepDesc ? `（${keepDesc}）` : "";
          pushItem(
            sEdge.condition ? "branch" : "success",
            `在「${target.stateName}」模拟成功${sCondTag}，${outcome}${keepClause}。`,
            [target.id, succScreen.id],
          );
        }

        for (const oEdge of otherResultEdges) {
          visitedEdges.add(oEdge.id);
          const destScreen = graph.screens.get(oEdge.toScreenId)!;
          pushItem(
            "branch",
            `在「${target.stateName}」模拟结果「${oEdge.resultName}」，进入「${screenDisplayName(destScreen)}」。`,
            [target.id, destScreen.id],
          );
        }

        continue;
      }

      // 3. Standard page navigation, state switch, or standalone toast action
      const toastStep = edge.steps.find((s) => s.type === "toast");
      if (navStep || stateStep || toastStep) {
        visitedEdges.add(edge.id);
        const ctrlText = triggerControlLabel(screen, edge.fromControlId, edge.trigger);
        const triggerCtrl = edge.fromControlId
          ? screen.controls.find((c) => c.id === edge.fromControlId)
          : undefined;
        const isPrimaryFormSubmit = triggerCtrl
          ? isFormSubmissionAction(
              triggerCtrl,
              edge.trigger,
              edge.steps,
              false,
              Boolean(edge.condition),
            )
          : false;
        const precondClause = emitPreconditionRejectIfNeeded(screen, edge, isPrimaryFormSubmit).clause;
        const condPrefix = edge.condition ? `当满足「${edge.condition}」时，` : "";
        const closesOverlay = edge.steps.some((st) => st.type === "close");
        const stepParams =
          (navStep && navStep.type === "navigate" ? navStep.params : undefined) ??
          (stateStep && stateStep.type === "state" ? stateStep.params : undefined);
        const targetLabel = screenDisplayName(target, true, stepParams);
        const destText = closesOverlay
          ? `关闭当前${surfaceKindZh(screen.kind, screen.placement)}并进入「${targetLabel}」`
          : stateStep
            ? `切换到「${target.stateName}」状态`
            : navStep
              ? `跳转到「${targetLabel}」`
              : "";
        const toastClause =
          toastStep && toastStep.type === "toast"
            ? `${destText ? "，" : ""}弹出提示「${interpolateTemplate(toastStep.message, stepParams)}」`
            : "";
        const host = overlayHost.get(screen.baseScreenId);
        const keepDesc = describeKeepRefs(edge.keep, graph, chosenByField, screen, host);
        const keepClause = keepDesc ? `，${keepDesc}` : "";
        const resetDesc = describeResetRefs(edge.reset, graph, screen);
        const resetClause = resetDesc ? `，${resetDesc}` : "";
        const srcName =
          screen.stateName !== "default"
            ? `${screenDisplayName(screen)}（${screen.stateName}）`
            : screenDisplayName(screen);

        pushItem(
          edge.condition ? "branch" : "flow",
          `${condPrefix}在「${srcName}」${precondClause}点${ctrlText}，${destText}${toastClause}${resetClause}${keepClause}。`,
          [screen.id, target.id],
          edge.fromControlId,
        );
      }
    }

    // 4. Explicit back rules on non-overlay base pages
    if (!screen.variantOf && screen.kind === "page" && screen.backRule && !coveredBackScreens.has(screen.id)) {
      coveredBackScreens.add(screen.id);
      const backNav = screen.backRule.steps.find((s) => s.type === "navigate");
      if (backNav && backNav.type === "navigate") {
        const dest = graph.screens.get(backNav.target);
        const destName = dest ? screenDisplayName(dest) : backNav.target;
        const cameFromWaiting = Array.from(graph.edges).some(
          (e) => e.toScreenId === screen.id && e.trigger === "result",
        );
        const noResubmit = cameFromWaiting ? "，不重新触发提交" : "";
        pushItem(
          "back",
          `从「${screenDisplayName(screen)}」返回，回到「${destName}」${noResubmit}。`,
          [screen.id, backNav.target],
        );
      } else if (screen.backRule.steps.some((s) => s.type === "back")) {
        pushItem(
          "back",
          `从「${screenDisplayName(screen)}」返回，按返回栈回到上一页。`,
          [screen.id],
        );
      }
    }
  }

  const markdown = buildChecklistMarkdown(graph.document.title, items, warnings);
  return {
    title: graph.document.title,
    items,
    warnings,
    markdown,
  };
}

export function buildChecklistMarkdown(
  title: string,
  items: ChecklistItem[],
  warnings: Diagnostic[],
): string {
  const lines: string[] = [`# 验收清单 · ${title}`, ""];

  if (items.length === 0) {
    lines.push("_暂无可生成的交互路径验收项。_");
  } else {
    for (const item of items) {
      lines.push(`- [ ] ${item.text}`);
    }
  }

  if (warnings.length > 0) {
    lines.push("", "## 规则检查提示", "");
    for (const w of warnings) {
      const icon = w.severity === "error" ? "❌" : "⚠️";
      lines.push(`- ${icon} [${w.code}] ${w.message}`);
    }
  }

  return lines.join("\n");
}
