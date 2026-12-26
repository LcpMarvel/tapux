import type {
  ActionStep,
  ControlSpec,
  Diagnostic,
  GraphEdge,
  ResolvedControl,
  ResolvedGraph,
  ResolvedScreen,
  ScreenSpec,
  SharedLayoutSpec,
  TapuxDocument,
  TransitionRule,
} from "./types.ts";
import { formatActionSpec, interpolateTemplate } from "./dsl.ts";
import { runStaticChecks } from "./checker.ts";

export function resolveStateTarget(
  current: { id: string; baseScreenId: string },
  stateName: string,
  screenMap: Map<string, ScreenSpec>,
): string {
  if (stateName === "default" || stateName === current.baseScreenId) {
    return current.baseScreenId;
  }
  const candidate = `${current.baseScreenId}:${stateName}`;
  if (screenMap.has(candidate)) return candidate;
  if (screenMap.has(stateName)) return stateName;
  return candidate;
}

export function resolvePrimaryTargetFromSteps(
  current: { id: string; baseScreenId: string },
  steps: ActionStep[],
  screenMap: Map<string, ScreenSpec>,
): { targetScreenId?: string; isClose: boolean; isBack: boolean } {
  let targetScreenId: string | undefined;
  let isClose = false;
  let isBack = false;

  for (const step of steps) {
    if (step.type === "close") {
      isClose = true;
    } else if (step.type === "back") {
      isBack = true;
    } else if (step.type === "navigate") {
      targetScreenId = step.target;
    } else if (step.type === "open") {
      targetScreenId = step.target;
    } else if (step.type === "state") {
      targetScreenId = resolveStateTarget(current, step.state, screenMap);
    }
  }

  return { targetScreenId, isClose, isBack };
}

function buildEdgeLabel(
  rule: TransitionRule,
  screen: ResolvedScreen,
  branchCondition?: string,
  stepsOverride?: ActionStep[],
  keepOverride?: string[],
  resetOverride?: string[],
): string {
  const steps = stepsOverride ?? rule.steps;
  const keep = keepOverride ?? rule.keep;
  const reset = resetOverride ?? rule.reset;

  let triggerPart = "";
  if (rule.trigger === "result") {
    if (rule.resultName === "success") triggerPart = "成功";
    else if (rule.resultName === "failure") triggerPart = "失败";
    else triggerPart = `结果:${rule.resultName}`;
  } else if (rule.trigger === "back") {
    triggerPart = "返回";
  } else if (rule.trigger === "close") {
    triggerPart = "关闭";
  } else if (rule.trigger === "submit") {
    const ctrl = rule.controlId ? screen.controls.find((c) => c.id === rule.controlId) : undefined;
    triggerPart = ctrl ? `提交「${interpolateTemplate(ctrl.label)}」` : "提交";
  } else if (rule.trigger === "change") {
    const ctrl = rule.controlId ? screen.controls.find((c) => c.id === rule.controlId) : undefined;
    triggerPart = ctrl ? `切换「${interpolateTemplate(ctrl.label)}」` : "变更";
  } else {
    const ctrl = rule.controlId ? screen.controls.find((c) => c.id === rule.controlId) : undefined;
    triggerPart = ctrl ? `点「${interpolateTemplate(ctrl.label)}」` : "点击";
  }

  const cond = branchCondition ?? rule.condition;
  if (cond) {
    triggerPart += ` [${cond}]`;
  }

  const actionParts = steps.map((st) => {
    switch (st.type) {
      case "close":
        return st.all ? "关闭全部" : "关闭";
      case "back":
        return "返回";
      case "state":
        return `切态 ${st.state}`;
      case "navigate":
        return `跳 ${st.target}`;
      case "open": {
        const kindMap = { modal: "弹窗", drawer: "抽屉", overlay: "浮层" };
        return `${kindMap[st.kind]} ${st.target}`;
      }
      case "toast":
        return `提示「${interpolateTemplate(st.message)}」`;
    }
  });

  let label = `${triggerPart} → ${actionParts.join(" + ")}`;
  const tags: string[] = [];
  if (keep && keep.length > 0) tags.push(`保留 ${keep.join(", ")}`);
  if (reset && reset.length > 0) tags.push(`清空 ${reset.join(", ")}`);
  if (tags.length > 0) {
    label += ` (${tags.join("；")})`;
  }
  return label;
}

export function resolveTapuxGraph(doc: TapuxDocument): ResolvedGraph {
  const diagnostics: Diagnostic[] = [...(doc.externalIssues ?? [])];
  const sharedMap = new Map<string, SharedLayoutSpec>();
  for (const s of doc.shared) {
    sharedMap.set(s.id, s);
  }

  const rawScreenMap = new Map<string, ScreenSpec>();
  const duplicateScreenIds = new Set<string>();
  for (const screen of doc.screens) {
    if (rawScreenMap.has(screen.id)) {
      duplicateScreenIds.add(screen.id);
      diagnostics.push({
        code: "DUPLICATE_SCREEN_ID",
        severity: "error",
        screenId: screen.id,
        message: `存在重复的页面/状态 ID："${screen.id}"`,
      });
    } else {
      rawScreenMap.set(screen.id, screen);
    }
  }

  const resolvedScreens = new Map<string, ResolvedScreen>();
  const screenOrder: string[] = [];
  const baseScreens: string[] = [];
  const variantsByBase = new Map<string, string[]>();

  // Resolve base screens first, then variants (handle chained variantOf safely)
  const visiting = new Set<string>();

  function resolveOne(screen: ScreenSpec): ResolvedScreen {
    const existing = resolvedScreens.get(screen.id);
    if (existing) return existing;

    if (visiting.has(screen.id)) {
      // Break circular variantOf safely
      return {
        id: screen.id,
        baseScreenId: screen.baseScreenId,
        stateName: screen.stateName,
        title: screen.title,
        kind: screen.kind ?? "page",
        placement: screen.placement,
        preset: screen.preset ?? doc.preset,
        isEntry: Boolean(screen.isEntry),
        variantOf: screen.variantOf,
        uses: screen.uses ?? [],
        controls: screen.controls.map((c) => ({
          ...c,
          effectiveDisabled: Boolean(c.disabled),
          sourceScreenId: screen.id,
          inherited: false,
        })),
        disabledControlIds: screen.disable ?? [],
        rules: [...screen.rules],
        resultRules: screen.rules.filter((r) => r.trigger === "result"),
        backRule: screen.rules.find((r) => r.trigger === "back"),
        closeRule: screen.rules.find((r) => r.trigger === "close"),
        isWaitingState: false,
        notes: screen.notes ?? [],
        variants: [],
      };
    }

    visiting.add(screen.id);

    let parent: ResolvedScreen | undefined;
    if (screen.variantOf) {
      const parentRaw = rawScreenMap.get(screen.variantOf);
      if (parentRaw) {
        parent = resolveOne(parentRaw);
      } else {
        diagnostics.push({
          code: "BROKEN_VARIANT_BASE",
          severity: "error",
          screenId: screen.id,
          target: screen.variantOf,
          message: `状态 "${screen.id}" 继承的父页面 "${screen.variantOf}" 不存在`,
        });
      }
    }

    const hideSet = new Set(screen.hide ?? []);
    const controls: ResolvedControl[] = [];

    // Helper to expand a @shared layout with collision-free auto IDs
    const expandSharedControls = (sharedId: string): ResolvedControl[] => {
      const layout = sharedMap.get(sharedId);
      if (!layout) {
        diagnostics.push({
          code: "BROKEN_SHARED_REF",
          severity: "error",
          screenId: screen.id,
          target: sharedId,
          message: `页面 "${screen.id}" 引用的公共布局 "${sharedId}" 不存在`,
        });
        return [];
      }
      const inferredDock: "bottom" | "top" | undefined =
        layout.dock ??
        (/(?:tabbar|tab_bar|bottom_nav|bottom_tabs|footer_nav)/i.test(sharedId)
          ? "bottom"
          : undefined);
      const out: ResolvedControl[] = [];
      for (const sc of layout.controls) {
        const scopedId = sc.explicitId ? sc.id : `${sharedId}__${sc.id}`;
        if (hideSet.has(sc.id) || hideSet.has(scopedId)) continue;
        out.push({
          ...sc,
          id: scopedId,
          effectiveDisabled: Boolean(sc.disabled),
          sourceScreenId: `@shared:${sharedId}`,
          inherited: true,
          ...(inferredDock ? { dock: inferredDock } : {}),
        });
      }
      return out;
    };

    // Build slot map for this screen's own `use` directives (respecting exact declaration order!)
    const slotsByIndex = new Map<number, string[]>();
    if (screen.sharedSlots && screen.sharedSlots.length > 0) {
      for (const slot of screen.sharedSlots) {
        const list = slotsByIndex.get(slot.beforeControlIndex) ?? [];
        list.push(slot.sharedId);
        slotsByIndex.set(slot.beforeControlIndex, list);
      }
    } else if (screen.uses && screen.uses.length > 0) {
      slotsByIndex.set(0, [...screen.uses]);
    }

    // 1. Start from parent controls (if variantOf)
    if (parent) {
      for (const pc of parent.controls) {
        if (hideSet.has(pc.id)) continue;
        controls.push({
          ...pc,
          inherited: true,
        });
      }
    }

    // 2 & 3. Interleave screen's own controls and `@shared` slots in exact declared order!
    // Explicit #id controls override inherited controls in place.
    // Controls with `after:#id` / `before:#id` insert cleanly at that anchor.
    // Non-explicit text/badge additions on a variant without anchor follow smart waiting/error placement.
    const seenOwnExplicitIds = new Set<string>();
    const pendingVariantInsertions: ResolvedControl[] = [];
    const lastAfterTail = new Map<string, string>();
    let firstOverrideIdx = -1;

    const pushSharedAt = (idx: number) => {
      const sIds = slotsByIndex.get(idx);
      if (!sIds) return;
      for (const sharedId of sIds) {
        for (const sc of expandSharedControls(sharedId)) {
          if (!controls.some((c) => c.id === sc.id)) {
            controls.push(sc);
          }
        }
      }
    };

    for (let idx = 0; idx < screen.controls.length; idx++) {
      pushSharedAt(idx);
      const ctrl = screen.controls[idx];
      if (ctrl.explicitId) {
        if (seenOwnExplicitIds.has(ctrl.id)) {
          diagnostics.push({
            code: "DUPLICATE_CONTROL_ID",
            severity: "error",
            screenId: screen.id,
            controlId: ctrl.id,
            message: `页面 "${screen.id}" 中存在重复控件 ID "#${ctrl.id}"`,
          });
        }
        seenOwnExplicitIds.add(ctrl.id);
      }

      const existingIdx = ctrl.explicitId ? controls.findIndex((c) => c.id === ctrl.id) : -1;
      if (existingIdx !== -1) {
        if (firstOverrideIdx === -1) firstOverrideIdx = existingIdx;
        const prevCtrl = controls[existingIdx];
        controls[existingIdx] = {
          ...ctrl,
          // Preserve parent layout group, section, dock, size, badge & visibleWhen unless explicitly overridden
          ...(ctrl.group ? { group: ctrl.group } : prevCtrl.group ? { group: prevCtrl.group } : {}),
          ...(ctrl.section ? { section: ctrl.section } : prevCtrl.section ? { section: prevCtrl.section } : {}),
          ...(ctrl.dock ? { dock: ctrl.dock } : prevCtrl.dock ? { dock: prevCtrl.dock } : {}),
          ...(ctrl.size ? { size: ctrl.size } : prevCtrl.size ? { size: prevCtrl.size } : {}),
          ...(ctrl.badge ? { badge: ctrl.badge } : prevCtrl.badge ? { badge: prevCtrl.badge } : {}),
          ...(ctrl.value !== undefined ? { value: ctrl.value } : prevCtrl.value !== undefined ? { value: prevCtrl.value } : {}),
          ...(ctrl.multi !== undefined ? { multi: ctrl.multi } : prevCtrl.multi !== undefined ? { multi: prevCtrl.multi } : {}),
          ...(ctrl.chartType ? { chartType: ctrl.chartType } : prevCtrl.chartType ? { chartType: prevCtrl.chartType } : {}),
          ...(ctrl.role ? { role: ctrl.role } : prevCtrl.role ? { role: prevCtrl.role } : {}),
          ...(ctrl.visibleWhen
            ? { visibleWhen: ctrl.visibleWhen }
            : prevCtrl.visibleWhen
              ? { visibleWhen: prevCtrl.visibleWhen }
              : {}),
          ...(ctrl.enabledWhen
            ? { enabledWhen: ctrl.enabledWhen }
            : prevCtrl.enabledWhen
              ? { enabledWhen: prevCtrl.enabledWhen }
              : {}),
          effectiveDisabled: Boolean(ctrl.disabled),
          sourceScreenId: screen.id,
          inherited: false,
        };
      } else {
        const scopedId =
          parent && !ctrl.explicitId && controls.some((c) => c.id === ctrl.id)
            ? `${screen.stateName}_${ctrl.id}`
            : ctrl.id;
        const resolvedCtrl: ResolvedControl = {
          ...ctrl,
          id: scopedId,
          effectiveDisabled: Boolean(ctrl.disabled),
          sourceScreenId: screen.id,
          inherited: false,
        };

        // Explicit inline placement anchor (`after:#id` or `before:#id`).
        // CRITICAL: Never split a contiguous `row`/`grid`/`bar` group in half when inserting an ungrouped sibling
        // (splitting a row creates duplicate layout group IDs & broken visual alignment!).
        if (ctrl.before) {
          let anchorIdx = controls.findIndex((c) => c.id === ctrl.before);
          if (anchorIdx !== -1) {
            const anchorGrp = controls[anchorIdx].group;
            if (!ctrl.group && anchorGrp && anchorGrp.kind !== "split") {
              while (anchorIdx > 0 && controls[anchorIdx - 1].group?.id === anchorGrp.id) {
                anchorIdx--;
              }
            }
            if (!resolvedCtrl.section && controls[anchorIdx].section) {
              resolvedCtrl.section = controls[anchorIdx].section;
            }
            controls.splice(anchorIdx, 0, resolvedCtrl);
            continue;
          }
        }
        if (ctrl.after) {
          // Preserve declaration order when multiple sibling controls share the same `after:#anchor`
          const tailId = lastAfterTail.get(ctrl.after) ?? ctrl.after;
          let anchorIdx = controls.findIndex((c) => c.id === tailId);
          if (anchorIdx !== -1) {
            const anchorGrp = controls[anchorIdx].group;
            if (!ctrl.group && anchorGrp && anchorGrp.kind !== "split") {
              while (
                anchorIdx + 1 < controls.length &&
                controls[anchorIdx + 1].group?.id === anchorGrp.id
              ) {
                anchorIdx++;
              }
            }
            if (!resolvedCtrl.section && controls[anchorIdx].section) {
              resolvedCtrl.section = controls[anchorIdx].section;
            }
            controls.splice(anchorIdx + 1, 0, resolvedCtrl);
            lastAfterTail.set(ctrl.after, resolvedCtrl.id);
            continue;
          }
        }

        if (parent && !ctrl.explicitId && (ctrl.type === "text" || ctrl.type === "badge")) {
          pendingVariantInsertions.push(resolvedCtrl);
        } else {
          controls.push(resolvedCtrl);
        }
      }
    }
    pushSharedAt(screen.controls.length);

    // Insert variant status/error texts cleanly:
    // - If variant disables controls without replacing buttons (e.g. pending), append status text AFTER buttons so rapid double-clicks do NOT shift button coordinates!
    // - Otherwise (e.g. error state overriding retry button), insert error/alert callout right above the action button.
    if (pendingVariantInsertions.length > 0) {
      const isPureDisableWaiting =
        firstOverrideIdx === -1 && (screen.disable?.length ?? 0) > 0;
      if (isPureDisableWaiting) {
        controls.push(...pendingVariantInsertions);
      } else {
        let insertAt = firstOverrideIdx;
        if (insertAt === -1) {
          insertAt = controls.findIndex((c) => c.type === "button");
        }
        if (insertAt === -1) {
          controls.push(...pendingVariantInsertions);
        } else {
          // Never split a `row`, `bar`, or `grid` group apart when inserting error/status callout before an overridden button!
          const grpId = controls[insertAt]?.group?.id;
          if (grpId && controls[insertAt].group?.kind !== "split") {
            while (insertAt > 0 && controls[insertAt - 1].group?.id === grpId) {
              insertAt--;
            }
          }
          controls.splice(insertAt, 0, ...pendingVariantInsertions);
        }
      }
    }

    // 4. Apply disable / enable directives
    const disableSet = new Set<string>(parent ? parent.disabledControlIds : []);
    for (const id of screen.disable ?? []) {
      disableSet.add(id);
      if (!controls.some((c) => c.id === id)) {
        diagnostics.push({
          code: "BROKEN_DISABLE_REF",
          severity: "warning",
          screenId: screen.id,
          controlId: id,
          message: `页面 "${screen.id}" 的 disable #${id} 未匹配到任何控件`,
        });
      }
    }
    for (const id of screen.enable ?? []) {
      disableSet.delete(id);
    }
    for (const c of controls) {
      if (disableSet.has(c.id)) {
        c.effectiveDisabled = true;
      } else if (screen.enable?.includes(c.id)) {
        c.effectiveDisabled = false;
      }
    }

    // 5. Merge rules (inherit back, close, and control rules unless overridden; do NOT inherit result rules)
    const rules: TransitionRule[] = [];
    const ownControlRuleKeys = new Set(
      screen.rules
        .filter((r) => r.controlId && !r.condition)
        .map((r) => `${r.trigger}:${r.controlId}`),
    );
    const hasOwnBack = screen.rules.some((r) => r.trigger === "back");
    const hasOwnClose = screen.rules.some((r) => r.trigger === "close");

    if (parent) {
      for (const pr of parent.rules) {
        if (pr.trigger === "result") continue;
        if (pr.trigger === "back" && hasOwnBack) continue;
        if (pr.trigger === "close" && hasOwnClose) continue;
        if (pr.controlId && hideSet.has(pr.controlId)) continue;
        if (pr.controlId && !pr.condition && ownControlRuleKeys.has(`${pr.trigger}:${pr.controlId}`)) {
          continue;
        }
        rules.push(pr);
      }
    }

    for (const sharedId of screen.uses ?? []) {
      const layout = sharedMap.get(sharedId);
      if (!layout) continue;
      for (const sr of layout.rules) {
        if (sr.trigger === "back" && (hasOwnBack || rules.some((r) => r.trigger === "back"))) continue;
        if (sr.trigger === "close" && (hasOwnClose || rules.some((r) => r.trigger === "close"))) continue;
        // Skip self-navigation rules from shared tabbars (e.g. tab_home -> navigate home while on home)
        if (
          sr.steps.length === 1 &&
          sr.steps[0].type === "navigate" &&
          sr.steps[0].target === (parent ? parent.baseScreenId : screen.baseScreenId)
        ) {
          continue;
        }
        rules.push(sr);
      }
    }

    for (const ownRule of screen.rules) {
      rules.push(ownRule);
    }

    const resultRules = rules.filter((r) => r.trigger === "result");
    const backRule = rules.find((r) => r.trigger === "back");
    const closeRule = rules.find((r) => r.trigger === "close");

    const isWaitingState =
      resultRules.length > 0 ||
      screen.stateName === "pending" ||
      screen.stateName === "loading" ||
      screen.stateName === "submitting";

    const kind = screen.kind ?? parent?.kind ?? "page";
    const placement = screen.placement ?? parent?.placement ?? (kind === "drawer" ? "right" : undefined);
    const preset = screen.preset ?? parent?.preset ?? doc.preset;
    const baseScreenId = parent ? parent.baseScreenId : screen.baseScreenId;

    const resolved: ResolvedScreen = {
      id: screen.id,
      baseScreenId,
      stateName: screen.stateName,
      // Do not redundantly append `· stateName` since header badge already shows the state pill cleanly
      title:
        screen.title && screen.title !== `${screen.baseScreenId} · ${screen.stateName}`
          ? screen.title
          : parent
            ? parent.title
            : screen.title || screen.id,
      kind,
      placement,
      preset,
      isEntry: Boolean(screen.isEntry),
      ...(screen.passive ? { passive: true } : {}),
      variantOf: screen.variantOf,
      uses: [...(parent?.uses ?? []), ...(screen.uses ?? [])],
      controls,
      disabledControlIds: Array.from(disableSet),
      rules,
      resultRules,
      backRule,
      closeRule,
      isWaitingState,
      notes: [...(screen.notes ?? [])],
      variants: [],
    };

    visiting.delete(screen.id);
    resolvedScreens.set(screen.id, resolved);
    return resolved;
  }

  for (const screen of doc.screens) {
    if (duplicateScreenIds.has(screen.id) && resolvedScreens.has(screen.id)) continue;
    const resolved = resolveOne(screen);
    screenOrder.push(resolved.id);
    if (!resolved.variantOf) {
      baseScreens.push(resolved.id);
    } else {
      const list = variantsByBase.get(resolved.baseScreenId) ?? [];
      list.push(resolved.id);
      variantsByBase.set(resolved.baseScreenId, list);
    }
  }

  // Attach variant lists to base screens
  for (const [baseId, variantIds] of variantsByBase.entries()) {
    const base = resolvedScreens.get(baseId);
    if (base) {
      base.variants = variantIds;
    }
  }

  // Identify entry screen
  const entries = screenOrder
    .map((id) => resolvedScreens.get(id)!)
    .filter((s) => s.isEntry);
  const entryScreenId = entries[0]?.id;

  // Build resolved graph edges
  const edges: GraphEdge[] = [];
  let edgeSeq = 0;

  for (const screenId of screenOrder) {
    const screen = resolvedScreens.get(screenId)!;
    for (const rule of screen.rules) {
      // Skip edges from controls that are disabled in this state!
      if (rule.controlId && screen.disabledControlIds.includes(rule.controlId)) {
        continue;
      }

      if (rule.branches && rule.branches.length > 0) {
        for (const branch of rule.branches) {
          const { targetScreenId, isClose, isBack } = resolvePrimaryTargetFromSteps(
            screen,
            branch.steps,
            rawScreenMap,
          );
          if (!targetScreenId) continue;
          edgeSeq++;
          edges.push({
            id: `edge_${screen.id}_${rule.id}_b${edgeSeq}`,
            fromScreenId: screen.id,
            fromControlId: rule.controlId,
            toScreenId: targetScreenId,
            trigger: rule.trigger,
            resultName: rule.resultName,
            condition: branch.condition,
            steps: branch.steps,
            keep: branch.keep,
            reset: branch.reset,
            label: buildEdgeLabel(rule, screen, branch.condition, branch.steps, branch.keep, branch.reset),
            isClose,
            isBack,
          });
        }
        continue;
      }

      const { targetScreenId, isClose, isBack } = resolvePrimaryTargetFromSteps(
        screen,
        rule.steps,
        rawScreenMap,
      );
      if (!targetScreenId) continue;
      edgeSeq++;
      edges.push({
        id: `edge_${screen.id}_${rule.id}_${edgeSeq}`,
        fromScreenId: screen.id,
        fromControlId: rule.controlId,
        toScreenId: targetScreenId,
        trigger: rule.trigger,
        resultName: rule.resultName,
        condition: rule.condition,
        steps: rule.steps,
        keep: rule.keep,
        reset: rule.reset,
        label: rule.label ?? buildEdgeLabel(rule, screen),
        isClose,
        isBack,
      });
    }
  }

  const graph: ResolvedGraph = {
    document: doc,
    entryScreenId,
    screens: resolvedScreens,
    screenOrder,
    baseScreens,
    variantsByBase,
    edges,
    diagnostics,
  };

  // Run full static checks and append diagnostics
  const staticDiags = runStaticChecks(graph);
  graph.diagnostics = [...diagnostics, ...staticDiags];

  return graph;
}

export function summarizeRule(rule: TransitionRule): string {
  const lhs =
    rule.trigger === "result"
      ? `result ${rule.resultName ?? ""}`.trim()
      : rule.trigger === "back"
        ? "back"
        : rule.trigger === "close"
          ? "close"
          : rule.controlId
            ? `${rule.trigger}#${rule.controlId}${rule.condition ? ` when "${rule.condition}"` : ""}`
            : rule.trigger;
  return `${lhs} -> ${formatActionSpec(rule)}`;
}

/**
 * Formats a transition rule into concise, user-friendly Chinese for UI inspectors.
 */
export function formatRuleReadable(rule: TransitionRule, screen?: ResolvedScreen): string {
  const triggerText =
    rule.trigger === "back"
      ? "返回"
      : rule.trigger === "close"
        ? "关闭"
        : rule.trigger === "result"
          ? rule.resultName === "success" || rule.resultName === "ok"
            ? "操作成功"
            : rule.resultName === "failure" || rule.resultName === "error"
              ? "操作失败"
              : `结果 ${rule.resultName ?? ""}`
          : rule.controlId
            ? `点「${interpolateTemplate(screen?.controls.find((c) => c.id === rule.controlId)?.label || rule.controlId)}」`
            : rule.trigger;

  const surfaceKindLabel =
    screen?.kind === "drawer"
      ? "抽屉"
      : screen?.kind === "modal"
        ? "弹窗"
        : screen?.kind === "overlay"
          ? "浮层"
          : "当前页";

  const stepTexts = rule.steps.map((s) => {
    switch (s.type) {
      case "close":
        return s.all ? "关闭全部浮层" : `关闭${surfaceKindLabel}`;
      case "back":
        return "返回上一页";
      case "navigate":
        return `跳 ${s.target}`;
      case "open":
        return `${s.kind === "modal" ? "弹窗" : s.kind === "drawer" ? "抽屉" : "浮层"} ${s.target}`;
      case "state":
        return `切状态 ${s.state}`;
      case "toast":
        return `提示「${interpolateTemplate(s.message)}」`;
    }
  });
  const rhs = stepTexts.join(" + ") || "保持当前状态";
  const extras: string[] = [];
  if (rule.keep?.length) extras.push(`保留 ${rule.keep.join("、")}`);
  if (rule.reset?.length) extras.push(`重置 ${rule.reset.join("、")}`);
  return `${triggerText} → ${rhs}${extras.length ? `（${extras.join("；")}）` : ""}`;
}
