import type {
  ActionStep,
  DrawerPlacement,
  FieldCondition,
  ResolvedControl,
  ResolvedGraph,
  ResolvedScreen,
  SurfaceKind,
  TransitionRule,
  UserContext,
  VisibleWhenExpr,
} from "./types.ts";
import { resolveStateTarget } from "./resolver.ts";
import { interpolateTemplate } from "./dsl.ts";
export { interpolateTemplate } from "./dsl.ts";

export interface PageStackEntry {
  baseScreenId: string;
  activeScreenId: string;
  scrollTop: number;
  params?: Record<string, string>;
}

export interface OverlayStackEntry {
  baseScreenId: string;
  activeScreenId: string;
  kind: SurfaceKind;
  placement?: DrawerPlacement;
  scrollTop: number;
  params?: Record<string, string>;
}

export interface SubmitEventRecord {
  timestamp: number;
  screenId: string;
  controlId?: string;
  ignored: boolean;
  reason?: string;
}

export interface PlayState {
  pageStack: PageStackEntry[];
  overlays: OverlayStackEntry[];
  values: Record<string, string | boolean>;
  recordKeyByScreen: Record<string, string>;
  validationErrors: Record<string, string>;
  submitCount: number;
  submitEvents: SubmitEventRecord[];
  directStateJump: boolean;
  notice?: string;
  toast?: { message: string; id: number };
  lastAction?: string;
}

function computeParamsKey(params?: Record<string, string>): string | undefined {
  if (!params) return undefined;
  const keys = Object.keys(params).sort();
  if (keys.length === 0) return undefined;
  return JSON.stringify(keys.map((k) => [k, params[k]]));
}

/**
 * Shared predicate determining whether triggering a control counts as a form submission
 * that should enforce `required` field validation.
 * Opening picker/helper overlays, dismissing, or secondary navigation never blocks on form `required`.
 */
export function isFormSubmissionAction(
  ctrl: Pick<ResolvedControl, "type" | "variant">,
  trigger: TransitionRule["trigger"],
  steps: ActionStep[],
  entersWaiting: boolean,
  hasBranches: boolean,
): boolean {
  if (steps.length === 0) return false;
  if (steps.every((s) => s.type === "close" || s.type === "back")) return false;
  if (entersWaiting) return true;
  if (hasBranches) return false;
  if (steps.some((s) => s.type === "open")) return false;
  if (trigger === "submit" && ctrl.type !== "searchbar") return true;
  if (
    ctrl.type === "button" &&
    (ctrl.variant === "primary" || ctrl.variant === "danger") &&
    steps.some((s) => s.type === "navigate" || s.type === "toast")
  ) {
    return true;
  }
  return false;
}

function evalSingleClause(
  clause: VisibleWhenExpr,
  values: Record<string, string | boolean>,
  baseScreenId: string,
): boolean {
  const fullKey = clause.field.includes(".") ? clause.field : `${baseScreenId}.${clause.field}`;
  const rawVal = values[fullKey] ?? values[clause.field];
  const valStr = rawVal === undefined ? "" : String(rawVal);

  if (clause.op === "truthy") {
    if (typeof rawVal === "boolean") return rawVal;
    return valStr.trim().length > 0 && valStr !== "false" && valStr !== "off";
  }
  if (clause.op === "falsy") {
    if (typeof rawVal === "boolean") return !rawVal;
    return valStr.trim().length === 0 || valStr === "false" || valStr === "off";
  }
  const wantTrue = clause.value === "on" || clause.value === "checked" || clause.value === "true";
  const wantFalse = clause.value === "off" || clause.value === "unchecked" || clause.value === "false";
  const isTrue = rawVal === true || valStr === "true" || valStr === "on";
  const isFalse = rawVal === false || valStr === "false" || valStr === "off" || rawVal === undefined;

  if (clause.op === "=") {
    if (wantTrue) return isTrue;
    if (wantFalse) return isFalse;
    return valStr === clause.value;
  }
  if (clause.op === "!=") {
    if (wantTrue) return !isTrue;
    if (wantFalse) return !isFalse;
    return valStr !== clause.value;
  }
  // Substring match (`~`)
  return valStr.includes(clause.value);
}

/**
 * Evaluates a declarative `visibleWhen` or `enabledWhen` condition against current ephemeral Play values.
 */
export function evalFieldCondition(
  expr: FieldCondition | undefined,
  values: Record<string, string | boolean>,
  baseScreenId: string,
): boolean {
  if (!expr) return true;
  if ("clauses" in expr) {
    return expr.combinator === "or"
      ? expr.clauses.some((c) => evalSingleClause(c, values, baseScreenId))
      : expr.clauses.every((c) => evalSingleClause(c, values, baseScreenId));
  }
  return evalSingleClause(expr, values, baseScreenId);
}

export function evalVisibleWhen(
  expr: FieldCondition | undefined,
  values: Record<string, string | boolean>,
  baseScreenId: string,
): boolean {
  return evalFieldCondition(expr, values, baseScreenId);
}

export function evalEnabledWhen(
  expr: FieldCondition | undefined,
  values: Record<string, string | boolean>,
  baseScreenId: string,
): boolean {
  return evalFieldCondition(expr, values, baseScreenId);
}

/**
 * Builds item params for a clicked table row using both header column names and 1-based `colN` keys.
 */
export function buildTableRowParams(
  cols: string[],
  row: string[],
  rowIndex: number,
): Record<string, string> {
  const params: Record<string, string> = {
    rowIndex: String(rowIndex + 1),
    row: row.join(" | "),
  };
  for (let i = 0; i < Math.max(cols.length, row.length); i++) {
    const val = row[i] ?? "";
    params[`col${i + 1}`] = val;
    if (cols[i]) {
      params[cols[i].trim()] = val;
    }
  }
  return params;
}

export function getActiveParams(state: PlayState): Record<string, string> {
  const topPage = state.pageStack[state.pageStack.length - 1];
  const merged: Record<string, string> = { ...(topPage?.params ?? {}) };
  for (const ov of state.overlays) {
    if (ov.params) Object.assign(merged, ov.params);
  }
  return merged;
}

function initDefaultValues(graph: ResolvedGraph): Record<string, string | boolean> {
  const values: Record<string, string | boolean> = {};
  for (const screenId of graph.screenOrder) {
    const screen = graph.screens.get(screenId)!;
    if (screen.variantOf) continue;
    for (const ctrl of screen.controls) {
      const key = `${screen.baseScreenId}.${ctrl.id}`;
      if (ctrl.defaultValue !== undefined) {
        values[key] = ctrl.defaultValue;
      } else if (ctrl.options && ctrl.options.length > 0) {
        values[key] = ctrl.options[0];
      } else if (ctrl.type === "switch" || ctrl.type === "checkbox") {
        values[key] = false;
      } else if (ctrl.type === "input" || ctrl.type === "textarea" || ctrl.type === "searchbar") {
        values[key] = "";
      }
    }
  }
  return values;
}

export function createPlayState(graph: ResolvedGraph, startScreenId?: string): PlayState {
  const values = initDefaultValues(graph);
  const entryId = graph.entryScreenId ?? graph.baseScreens[0] ?? graph.screenOrder[0];

  if (!entryId) {
    return {
      pageStack: [],
      overlays: [],
      values,
      recordKeyByScreen: {},
      validationErrors: {},
      submitCount: 0,
      submitEvents: [],
      directStateJump: false,
    };
  }

  const entryScreen = graph.screens.get(entryId)!;
  const basePage: PageStackEntry = {
    baseScreenId: entryScreen.baseScreenId,
    activeScreenId: entryScreen.id,
    scrollTop: 0,
  };

  if (!startScreenId || startScreenId === entryId) {
    return {
      pageStack: [basePage],
      overlays: [],
      values,
      recordKeyByScreen: {},
      validationErrors: {},
      submitCount: 0,
      submitEvents: [],
      directStateJump: false,
    };
  }

  const target = graph.screens.get(startScreenId);
  if (!target) {
    return {
      pageStack: [basePage],
      overlays: [],
      values,
      recordKeyByScreen: {},
      validationErrors: {},
      submitCount: 0,
      submitEvents: [],
      directStateJump: false,
    };
  }

  if (target.kind !== "page") {
    return {
      pageStack: [basePage],
      overlays: [
        {
          baseScreenId: target.baseScreenId,
          activeScreenId: target.id,
          kind: target.kind,
          placement: target.placement,
          scrollTop: 0,
        },
      ],
      values,
      recordKeyByScreen: {},
      validationErrors: {},
      submitCount: 0,
      submitEvents: [],
      directStateJump: Boolean(target.variantOf),
    };
  }

  return {
    pageStack: [
      {
        baseScreenId: target.baseScreenId,
        activeScreenId: target.id,
        scrollTop: 0,
      },
    ],
    overlays: [],
    values,
    recordKeyByScreen: {},
    validationErrors: {},
    submitCount: 0,
    submitEvents: [],
    directStateJump: Boolean(target.variantOf),
  };
}

export function getActiveSurface(
  graph: ResolvedGraph,
  state: PlayState,
): {
  surface: ResolvedScreen | undefined;
  isOverlay: boolean;
  hostPage: ResolvedScreen | undefined;
} {
  const topPageEntry = state.pageStack[state.pageStack.length - 1];
  const hostPage = topPageEntry ? graph.screens.get(topPageEntry.activeScreenId) : undefined;
  const topOverlayEntry = state.overlays[state.overlays.length - 1];
  if (topOverlayEntry) {
    return {
      surface: graph.screens.get(topOverlayEntry.activeScreenId),
      isOverlay: true,
      hostPage,
    };
  }
  return {
    surface: hostPage,
    isOverlay: false,
    hostPage,
  };
}

export function setFieldValue(
  state: PlayState,
  baseScreenId: string,
  controlId: string,
  value: string | boolean,
): PlayState {
  const key = `${baseScreenId}.${controlId}`;
  const nextErrors = { ...state.validationErrors };
  delete nextErrors[key];
  return {
    ...state,
    values: {
      ...state.values,
      [key]: value,
    },
    validationErrors: nextErrors,
    notice: undefined,
  };
}

export function setSurfaceScroll(
  state: PlayState,
  isOverlay: boolean,
  index: number,
  scrollTop: number,
): PlayState {
  if (isOverlay) {
    const overlays = state.overlays.map((o, i) => (i === index ? { ...o, scrollTop } : o));
    return { ...state, overlays };
  }
  const pageStack = state.pageStack.map((p, i) => (i === index ? { ...p, scrollTop } : p));
  return { ...state, pageStack };
}

function rawScreenMapFromGraph(graph: ResolvedGraph) {
  return new Map(graph.document.screens.map((s) => [s.id, s]));
}

function resetScreenValuesToDefault(
  graph: ResolvedGraph,
  values: Record<string, string | boolean>,
  baseScreenId: string,
): void {
  const defaults = initDefaultValues(graph);
  const prefix = `${baseScreenId}.`;
  for (const k of Object.keys(values)) {
    if (k.startsWith(prefix)) {
      values[k] = defaults[k] ?? "";
    }
  }
  for (const k of Object.keys(defaults)) {
    if (k.startsWith(prefix)) {
      values[k] = defaults[k];
    }
  }
}

function executeSteps(
  graph: ResolvedGraph,
  state: PlayState,
  steps: ActionStep[],
  keep?: string[],
  reset?: string[],
  actionDesc?: string,
  runtimeParams?: Record<string, string>,
): PlayState {
  let pageStack = state.pageStack.map((p) => ({
    ...p,
    ...(p.params ? { params: { ...p.params } } : {}),
  }));
  let overlays = state.overlays.map((o) => ({
    ...o,
    ...(o.params ? { params: { ...o.params } } : {}),
  }));
  const values = { ...state.values };
  const recordKeyByScreen = { ...(state.recordKeyByScreen ?? {}) };
  const rawMap = rawScreenMapFromGraph(graph);

  const syncRecordScope = (targetBaseId: string, mergedParams?: Record<string, string>) => {
    const nextKey = computeParamsKey(mergedParams);
    if (!nextKey) return;
    const prevKey = recordKeyByScreen[targetBaseId];
    if (prevKey !== undefined && prevKey !== nextKey) {
      resetScreenValuesToDefault(graph, values, targetBaseId);
    }
    recordKeyByScreen[targetBaseId] = nextKey;
  };

  // Honor explicit `reset` fields unless protected by `keep`
  const keepSet = new Set(keep ?? []);
  if (reset && reset.length > 0) {
    const defaults = initDefaultValues(graph);
    const active = getActiveSurface(graph, state).surface;
    for (const ref of reset) {
      const fullKey = ref.includes(".") ? ref : active ? `${active.baseScreenId}.${ref}` : ref;
      if (!keepSet.has(ref) && !keepSet.has(fullKey)) {
        values[fullKey] = defaults[fullKey] ?? "";
      }
    }
  }

  let toast: PlayState["toast"] = undefined;
  const activeParamsBefore = getActiveParams(state);

  for (const step of steps) {
    if (step.type === "toast") {
      const mergedForToast = { ...activeParamsBefore, ...(runtimeParams ?? {}) };
      toast = {
        message: interpolateTemplate(step.message, mergedForToast),
        id: Date.now() + Math.floor(Math.random() * 1000),
      };
      continue;
    }
    if (step.type === "close") {
      if (step.all) {
        overlays = [];
      } else if (overlays.length > 0) {
        overlays.pop();
      }
    } else if (step.type === "back") {
      if (overlays.length > 0) {
        overlays.pop();
      } else if (pageStack.length > 1) {
        pageStack.pop();
      }
    } else if (step.type === "open") {
      const target = graph.screens.get(step.target);
      if (target) {
        const mergedParams =
          runtimeParams || step.params
            ? { ...(runtimeParams ?? {}), ...(step.params ?? {}) }
            : undefined;
        syncRecordScope(target.baseScreenId, mergedParams);
        overlays.push({
          baseScreenId: target.baseScreenId,
          activeScreenId: target.id,
          kind: target.kind !== "page" ? target.kind : step.kind,
          placement: target.placement ?? step.placement,
          scrollTop: 0,
          ...(mergedParams ? { params: mergedParams } : {}),
        });
      }
    } else if (step.type === "navigate") {
      const target = graph.screens.get(step.target);
      if (target) {
        const mergedParams =
          runtimeParams || step.params
            ? { ...(runtimeParams ?? {}), ...(step.params ?? {}) }
            : undefined;
        syncRecordScope(target.baseScreenId, mergedParams);
        if (target.kind !== "page") {
          overlays.push({
            baseScreenId: target.baseScreenId,
            activeScreenId: target.id,
            kind: target.kind,
            placement: target.placement,
            scrollTop: 0,
            ...(mergedParams ? { params: mergedParams } : {}),
          });
        } else {
          // If navigating back to a page already in the stack (e.g., success -> upgrade), pop to it so scroll & form values stay preserved!
          const existingIdx = pageStack.findIndex((p) => p.baseScreenId === target.baseScreenId);
          if (existingIdx !== -1) {
            pageStack = pageStack.slice(0, existingIdx + 1);
            pageStack[existingIdx] = {
              ...pageStack[existingIdx],
              activeScreenId: target.id,
              ...(mergedParams ? { params: mergedParams } : {}),
            };
          } else {
            pageStack.push({
              baseScreenId: target.baseScreenId,
              activeScreenId: target.id,
              scrollTop: 0,
              ...(mergedParams ? { params: mergedParams } : {}),
            });
          }
        }
      }
    } else if (step.type === "state") {
      // Normal in-screen state switch does NOT push a new back-stack entry and preserves surface params!
      if (overlays.length > 0) {
        const top = overlays[overlays.length - 1];
        const nextId = resolveStateTarget(
          { id: top.activeScreenId, baseScreenId: top.baseScreenId },
          step.state,
          rawMap,
        );
        const nextScreen = graph.screens.get(nextId);
        if (nextScreen) {
          top.activeScreenId = nextScreen.id;
          top.kind = nextScreen.kind !== "page" ? nextScreen.kind : top.kind;
          top.placement = nextScreen.placement ?? top.placement;
          if (step.params) {
            top.params = { ...(top.params ?? {}), ...step.params };
          }
        }
      } else if (pageStack.length > 0) {
        const top = pageStack[pageStack.length - 1];
        const nextId = resolveStateTarget(
          { id: top.activeScreenId, baseScreenId: top.baseScreenId },
          step.state,
          rawMap,
        );
        if (graph.screens.has(nextId)) {
          top.activeScreenId = nextId;
          if (step.params) {
            top.params = { ...(top.params ?? {}), ...step.params };
          }
        }
      }
    }
  }

  return {
    ...state,
    pageStack,
    overlays,
    values,
    recordKeyByScreen,
    validationErrors: {},
    directStateJump: false,
    notice: undefined,
    toast,
    lastAction: actionDesc,
  };
}

function getMissingRequiredControls(
  surface: ResolvedScreen,
  values: Record<string, string | boolean>,
): ResolvedControl[] {
  const missing: ResolvedControl[] = [];
  for (const ctrl of surface.controls) {
    if (!ctrl.required || ctrl.effectiveDisabled) continue;
    if (!evalVisibleWhen(ctrl.visibleWhen, values, surface.baseScreenId)) continue;
    const key = `${surface.baseScreenId}.${ctrl.id}`;
    const val = values[key];
    if (ctrl.type === "checkbox" || ctrl.type === "switch") {
      if (val !== true) missing.push(ctrl);
    } else if (
      ctrl.type === "input" ||
      ctrl.type === "textarea" ||
      ctrl.type === "select" ||
      ctrl.type === "radio" ||
      ctrl.type === "chips" ||
      ctrl.type === "upload"
    ) {
      if (typeof val !== "string" || val.trim().length === 0) {
        missing.push(ctrl);
      }
    }
  }
  return missing;
}

export function triggerControl(
  graph: ResolvedGraph,
  state: PlayState,
  controlId: string,
  branchCondition?: string,
  runtimeParams?: Record<string, string>,
): PlayState {
  const { surface } = getActiveSurface(graph, state);
  if (!surface) return state;

  const ctrl = surface.controls.find((c) => c.id === controlId);
  if (!ctrl) return state;

  // Disabled control guard (anti-double-submit!)
  if (ctrl.effectiveDisabled) {
    return {
      ...state,
      submitEvents: [
        ...state.submitEvents,
        {
          timestamp: Date.now(),
          screenId: surface.id,
          controlId,
          ignored: true,
          reason: "control disabled",
        },
      ],
      lastAction: `忽略已禁用控件「${ctrl.label}」`,
    };
  }

  // Conditional enable guard (`enabledWhen`)
  if (ctrl.enabledWhen && !evalEnabledWhen(ctrl.enabledWhen, state.values, surface.baseScreenId)) {
    return {
      ...state,
      submitEvents: [
        ...state.submitEvents,
        {
          timestamp: Date.now(),
          screenId: surface.id,
          controlId,
          ignored: true,
          reason: "enabledWhen not satisfied",
        },
      ],
      lastAction: `条件未满足，「${ctrl.label}」暂不可用`,
    };
  }

  // Find matching rule for this control
  const matchingRules = surface.rules.filter(
    (r) =>
      r.controlId === controlId &&
      (r.trigger === "click" || r.trigger === "submit" || r.trigger === "change"),
  );
  if (matchingRules.length === 0) return state;

  let chosenRule: TransitionRule | undefined;
  let steps: ActionStep[] = [];
  let keep: string[] | undefined;
  let reset: string[] | undefined;

  if (branchCondition) {
    // Check explicit `on ... when "..."` rules first
    chosenRule = matchingRules.find((r) => r.condition === branchCondition);
    if (chosenRule) {
      steps = chosenRule.steps;
      keep = chosenRule.keep;
      reset = chosenRule.reset;
    } else {
      for (const r of matchingRules) {
        const b = r.branches?.find((br) => br.condition === branchCondition);
        if (b) {
          chosenRule = r;
          steps = b.steps;
          keep = b.keep;
          reset = b.reset;
          break;
        }
      }
    }
  }

  if (!chosenRule) {
    chosenRule = matchingRules[0];
    if (chosenRule.branches && chosenRule.branches.length > 0) {
      steps = chosenRule.branches[0].steps;
      keep = chosenRule.branches[0].keep;
      reset = chosenRule.branches[0].reset;
    } else {
      steps = chosenRule.steps;
      keep = chosenRule.keep;
      reset = chosenRule.reset;
    }
  }

  // Detect whether this trigger performs a submission (enters a waiting state or is trigger==="submit")
  const rawMap = rawScreenMapFromGraph(graph);
  const entersWaiting = steps.some((st) => {
    if (st.type === "state") {
      const targetId = resolveStateTarget(surface, st.state, rawMap);
      const t = graph.screens.get(targetId);
      return Boolean(t?.isWaitingState && !t.passive);
    }
    if (st.type === "navigate" || st.type === "open") {
      const t = graph.screens.get(st.target);
      return Boolean(t?.isWaitingState && !t.passive);
    }
    return false;
  });

  // Enforce `required` validation ONLY on genuine form submissions (never on picker/helper overlays or secondary nav)
  const isFormSubmitAction = isFormSubmissionAction(
    ctrl,
    chosenRule.trigger,
    steps,
    entersWaiting,
    Boolean(chosenRule.branches && chosenRule.branches.length > 0),
  );

  if (isFormSubmitAction) {
    const missing = getMissingRequiredControls(surface, state.values);
    if (missing.length > 0) {
      const validationErrors: Record<string, string> = {};
      for (const mc of missing) {
        validationErrors[`${surface.baseScreenId}.${mc.id}`] =
          mc.type === "checkbox" || mc.type === "switch"
            ? `请先勾选「${mc.label}」`
            : `请填写「${mc.label}」`;
      }
      return {
        ...state,
        validationErrors,
        submitEvents: [
          ...state.submitEvents,
          {
            timestamp: Date.now(),
            screenId: surface.id,
            controlId,
            ignored: true,
            reason: `missing required: ${missing.map((m) => m.id).join(", ")}`,
          },
        ],
        notice: `请先完成必填项：${missing.map((m) => `「${m.label}」`).join("、")}`,
        lastAction: `提交被拦截：缺少必填项 ${missing.map((m) => `「${m.label}」`).join("、")}`,
      };
    }
  }

  let nextState = state;
  if (entersWaiting || (chosenRule.trigger === "submit" && ctrl.type !== "searchbar")) {
    nextState = {
      ...state,
      submitCount: state.submitCount + 1,
      submitEvents: [
        ...state.submitEvents,
        {
          timestamp: Date.now(),
          screenId: surface.id,
          controlId,
          ignored: false,
        },
      ],
    };
  }

  // Merge implicit item fields (for tile/card/item) + runtimeParams (e.g. clicked table row)
  const implicitParams: Record<string, string> | undefined =
    ctrl.type === "tile" || ctrl.type === "card" || ctrl.type === "item" || ctrl.type === "avatar"
      ? {
          id: ctrl.id,
          label: ctrl.label,
          ...(ctrl.subtitle ? { subtitle: ctrl.subtitle } : {}),
          ...(ctrl.badge ? { badge: ctrl.badge } : {}),
        }
      : undefined;
  const mergedRuntimeParams =
    implicitParams || runtimeParams
      ? { ...(implicitParams ?? {}), ...(runtimeParams ?? {}) }
      : undefined;

  return executeSteps(
    graph,
    nextState,
    steps,
    keep,
    reset,
    `点击「${ctrl.label}」${branchCondition ? ` [${branchCondition}]` : ""}`,
    mergedRuntimeParams,
  );
}

export function simulateResult(
  graph: ResolvedGraph,
  state: PlayState,
  resultName: string,
  branchCondition?: string,
): PlayState {
  const { surface } = getActiveSurface(graph, state);
  if (!surface) return state;

  const rule = surface.resultRules.find((r) => r.resultName === resultName);
  if (!rule) return state;

  if (rule.branches && rule.branches.length > 0) {
    const chosen =
      (branchCondition ? rule.branches.find((b) => b.condition === branchCondition) : undefined) ??
      rule.branches[0];
    return executeSteps(
      graph,
      state,
      chosen.steps,
      chosen.keep,
      chosen.reset,
      `模拟结果：${resultName} [${chosen.condition}]`,
    );
  }

  return executeSteps(
    graph,
    state,
    rule.steps,
    rule.keep,
    rule.reset,
    `模拟结果：${resultName}`,
  );
}

export function triggerClose(graph: ResolvedGraph, state: PlayState): PlayState {
  const { surface } = getActiveSurface(graph, state);
  if (surface?.closeRule) {
    return executeSteps(
      graph,
      state,
      surface.closeRule.steps,
      surface.closeRule.keep,
      surface.closeRule.reset,
      `关闭（${surface.id}）`,
    );
  }
  return triggerBack(graph, state);
}

export function triggerBack(graph: ResolvedGraph, state: PlayState): PlayState {
  const { surface } = getActiveSurface(graph, state);
  if (surface?.backRule) {
    return executeSteps(
      graph,
      state,
      surface.backRule.steps,
      surface.backRule.keep,
      surface.backRule.reset,
      `返回（${surface.id}）`,
    );
  }
  // Default: close topmost overlay first, otherwise pop page stack
  if (state.overlays.length > 0) {
    return {
      ...state,
      overlays: state.overlays.slice(0, -1),
      validationErrors: {},
      notice: undefined,
      lastAction: "返回：关闭顶层浮层",
    };
  }
  if (state.pageStack.length > 1) {
    return {
      ...state,
      pageStack: state.pageStack.slice(0, -1),
      validationErrors: {},
      notice: undefined,
      lastAction: "返回：上一页",
    };
  }
  return state;
}

export function jumpToScreenOrState(
  graph: ResolvedGraph,
  state: PlayState,
  screenId: string,
): PlayState {
  const target = graph.screens.get(screenId);
  if (!target) return state;

  if (target.kind !== "page") {
    const overlays = [...state.overlays];
    const existingIdx = overlays.findIndex((o) => o.baseScreenId === target.baseScreenId);
    const nextEntry: OverlayStackEntry = {
      baseScreenId: target.baseScreenId,
      activeScreenId: target.id,
      kind: target.kind,
      placement: target.placement,
      scrollTop: existingIdx !== -1 ? overlays[existingIdx].scrollTop : 0,
      ...(existingIdx !== -1 && overlays[existingIdx].params ? { params: overlays[existingIdx].params } : {}),
    };
    if (existingIdx !== -1) {
      overlays[existingIdx] = nextEntry;
    } else {
      overlays.push(nextEntry);
    }
    return {
      ...state,
      overlays,
      validationErrors: {},
      directStateJump: Boolean(target.variantOf),
      notice: target.variantOf
        ? `已直接切换到状态「${target.id}」（仅用于预览呈现，不证明主路径可达）`
        : undefined,
      lastAction: `直接查看 ${target.id}`,
    };
  }

  // Page or page variant
  const topPage = state.pageStack[state.pageStack.length - 1];
  if (topPage && topPage.baseScreenId === target.baseScreenId) {
    const pageStack = state.pageStack.slice();
    pageStack[pageStack.length - 1] = {
      ...topPage,
      activeScreenId: target.id,
    };
    return {
      ...state,
      pageStack,
      overlays: [],
      validationErrors: {},
      directStateJump: Boolean(target.variantOf),
      notice: target.variantOf
        ? `已直接切换到状态「${target.id}」（仅用于预览呈现，不证明主路径可达）`
        : undefined,
      lastAction: `直接查看 ${target.id}`,
    };
  }

  return {
    ...state,
    pageStack: [
      {
        baseScreenId: target.baseScreenId,
        activeScreenId: target.id,
        scrollTop: 0,
      },
    ],
    overlays: [],
    validationErrors: {},
    directStateJump: Boolean(target.variantOf),
    notice: target.variantOf
      ? `已直接切换到状态「${target.id}」（仅用于预览呈现，不证明主路径可达）`
      : undefined,
    lastAction: `从「${target.id}」开始演练`,
  };
}

/**
 * Reconciles an active Play walkthrough session when the Agent updates the TapUX document.
 * Preserves position, overlays, states, form values, and scroll whenever still valid;
 * falls back cleanly to default state or entry with a clear notice when removed.
 */
export function reconcilePlayState(newGraph: ResolvedGraph, prev: PlayState): PlayState {
  const notices: string[] = [];

  // Merge any new default values without overwriting existing user inputs
  const freshDefaults = initDefaultValues(newGraph);
  const values: Record<string, string | boolean> = {
    ...freshDefaults,
    ...prev.values,
  };

  // 1. Reconcile pageStack
  const nextPages: PageStackEntry[] = [];
  for (const entry of prev.pageStack) {
    if (newGraph.screens.has(entry.activeScreenId)) {
      const sc = newGraph.screens.get(entry.activeScreenId)!;
      nextPages.push({
        baseScreenId: sc.baseScreenId,
        activeScreenId: sc.id,
        scrollTop: entry.scrollTop,
        ...(entry.params ? { params: { ...entry.params } } : {}),
      });
    } else if (newGraph.screens.has(entry.baseScreenId)) {
      notices.push(`当前状态 "${entry.activeScreenId}" 已被移除，已退回「${entry.baseScreenId}」默认态`);
      nextPages.push({
        baseScreenId: entry.baseScreenId,
        activeScreenId: entry.baseScreenId,
        scrollTop: entry.scrollTop,
        ...(entry.params ? { params: { ...entry.params } } : {}),
      });
    } else {
      notices.push(`页面 "${entry.baseScreenId}" 已被移除`);
    }
  }

  if (nextPages.length === 0) {
    const entryId = newGraph.entryScreenId ?? newGraph.baseScreens[0] ?? newGraph.screenOrder[0];
    if (entryId) {
      const entryScreen = newGraph.screens.get(entryId)!;
      nextPages.push({
        baseScreenId: entryScreen.baseScreenId,
        activeScreenId: entryScreen.id,
        scrollTop: 0,
      });
      if (prev.pageStack.length > 0) {
        notices.push(`已返回入口页「${entryScreen.id}」`);
      }
    }
  }

  // 2. Reconcile overlays (updating modal -> drawer kind/placement in place!)
  const nextOverlays: OverlayStackEntry[] = [];
  for (const ov of prev.overlays) {
    if (newGraph.screens.has(ov.activeScreenId)) {
      const sc = newGraph.screens.get(ov.activeScreenId)!;
      nextOverlays.push({
        baseScreenId: sc.baseScreenId,
        activeScreenId: sc.id,
        kind: sc.kind !== "page" ? sc.kind : ov.kind,
        placement: sc.placement,
        scrollTop: ov.scrollTop,
        ...(ov.params ? { params: { ...ov.params } } : {}),
      });
    } else if (newGraph.screens.has(ov.baseScreenId)) {
      const sc = newGraph.screens.get(ov.baseScreenId)!;
      notices.push(`浮层状态 "${ov.activeScreenId}" 已被移除，已退回「${sc.id}」默认态`);
      nextOverlays.push({
        baseScreenId: sc.baseScreenId,
        activeScreenId: sc.id,
        kind: sc.kind !== "page" ? sc.kind : ov.kind,
        placement: sc.placement,
        scrollTop: ov.scrollTop,
        ...(ov.params ? { params: { ...ov.params } } : {}),
      });
    } else {
      notices.push(`浮层 "${ov.baseScreenId}" 已被移除`);
    }
  }

  return {
    ...prev,
    pageStack: nextPages,
    overlays: nextOverlays,
    values,
    notice: notices.length > 0 ? notices.join("；") : prev.notice,
  };
}

/**
 * Produces strictly location-only UserContext for MCP `tapux_read(mode="context")`.
 * NEVER includes user-typed Play values or screenshots.
 */
export function buildPlayUserContext(
  graph: ResolvedGraph,
  state: PlayState,
  file?: string,
): UserContext {
  const { surface, isOverlay, hostPage } = getActiveSurface(graph, state);
  const segments: string[] = [];

  if (hostPage) {
    segments.push(hostPage.baseScreenId);
    if (!isOverlay && hostPage.stateName !== "default") {
      segments.push(hostPage.stateName);
    }
  }

  for (const ov of state.overlays) {
    const ovScreen = graph.screens.get(ov.activeScreenId);
    if (!ovScreen) continue;
    segments.push(ovScreen.baseScreenId);
    if (ovScreen.stateName !== "default") {
      segments.push(ovScreen.stateName);
    }
  }

  return {
    connected: true,
    ...(file ? { file } : {}),
    mode: "play",
    path: segments.join(" → "),
    currentScreen: hostPage?.baseScreenId,
    activeOverlay: isOverlay ? surface?.baseScreenId : undefined,
    activeOverlayKind: isOverlay ? surface?.kind : undefined,
    activeState: surface?.stateName ?? "default",
    activeSurfaceId: surface?.id,
    updatedAt: Date.now(),
  };
}
