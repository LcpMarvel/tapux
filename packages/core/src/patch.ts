import type {
  PatchImpact,
  ScreenPatchUpdate,
  ScreenSpec,
  TapuxDocument,
  TapuxPatch,
} from "./types.ts";
import { parseTapuxDsl } from "./dsl.ts";

function cloneDocument(doc: TapuxDocument): TapuxDocument {
  return structuredClone(doc);
}

/**
 * Applies a surgical patch to a TapuxDocument while preserving untouched screens,
 * computing exact changed / impacted / removed / untouched scopes for the write receipt.
 */
export function applyTapuxPatch(
  existing: TapuxDocument,
  patch: TapuxPatch,
): { document: TapuxDocument; impact: PatchImpact; parseErrors: string[] } {
  const doc = cloneDocument(existing);
  const parseErrors: string[] = [];

  const changedSet = new Set<string>();
  const removedSet = new Set<string>();
  const modifiedSharedIds = new Set<string>();

  if (patch.title !== undefined) {
    doc.title = patch.title;
  }
  if (patch.preset !== undefined) {
    doc.preset = patch.preset;
  }

  // 1. Remove shared layouts if requested
  if (patch.removeShared && patch.removeShared.length > 0) {
    const rmSet = new Set(patch.removeShared);
    doc.shared = doc.shared.filter((s) => !rmSet.has(s.id));
    for (const id of rmSet) modifiedSharedIds.add(id);
  }

  // 2. Remove screens if requested
  if (patch.removeScreens && patch.removeScreens.length > 0) {
    const rmSet = new Set(patch.removeScreens);
    for (const s of doc.screens) {
      if (rmSet.has(s.id)) removedSet.add(s.id);
    }
    doc.screens = doc.screens.filter((s) => !rmSet.has(s.id));
  }

  // 3. Apply mini-DSL upsert (adds or replaces ONLY the shared blocks / screens present in patch.dsl)
  if (patch.dsl && patch.dsl.trim().length > 0) {
    const parsed = parseTapuxDsl(patch.dsl);
    for (const err of parsed.errors) {
      parseErrors.push(err.message);
    }

    if (parsed.document.title !== "Untitled Flow") {
      doc.title = parsed.document.title;
    }
    // Only override doc preset if patch.dsl explicitly included a `flow ...` header
    if (/^\s*flow\s+/m.test(patch.dsl)) {
      doc.preset = parsed.document.preset;
    }

    for (const sh of parsed.document.shared) {
      const idx = doc.shared.findIndex((x) => x.id === sh.id);
      if (idx === -1) doc.shared.push(sh);
      else doc.shared[idx] = sh;
      modifiedSharedIds.add(sh.id);
    }

    for (const sc of parsed.document.screens) {
      const idx = doc.screens.findIndex((x) => x.id === sc.id);
      if (idx === -1) {
        doc.screens.push(sc);
      } else {
        doc.screens[idx] = sc;
      }
      changedSet.add(sc.id);
      removedSet.delete(sc.id);
    }
  }

  // 4. Apply structured screen partial updates (e.g., modal -> drawer without re-specifying controls!)
  if (patch.updateScreens && patch.updateScreens.length > 0) {
    for (const upd of patch.updateScreens) {
      applyScreenUpdate(doc, upd, changedSet);
    }
  }

  // 5. Compute impact propagation:
  //    - Any variantOf pointing to a changed/removed base screen is impacted.
  //    - Any screen using a modified @shared layout is impacted.
  //    - Any screen that has an incoming `open` action targeting a screen whose kind/placement changed is updated cleanly & marked impacted.
  const screenById = new Map(doc.screens.map((s) => [s.id, s]));
  const impactedSet = new Set<string>();

  for (const s of doc.screens) {
    if (s.variantOf && (changedSet.has(s.variantOf) || removedSet.has(s.variantOf))) {
      if (!changedSet.has(s.id)) impactedSet.add(s.id);
    }
    if (s.uses?.some((u) => modifiedSharedIds.has(u))) {
      if (!changedSet.has(s.id)) impactedSet.add(s.id);
    }
    // Keep `open` action kind/placement in sync when target surface kind changes (e.g., modal -> drawer)
    let ruleSynced = false;
    for (const rule of s.rules) {
      for (const step of rule.steps) {
        if (step.type === "open" && changedSet.has(step.target)) {
          const targetScreen = screenById.get(step.target);
          if (targetScreen?.kind && targetScreen.kind !== "page") {
            if (step.kind !== targetScreen.kind || step.placement !== targetScreen.placement) {
              step.kind = targetScreen.kind;
              step.placement = targetScreen.placement;
              ruleSynced = true;
            }
          }
        }
      }
    }
    for (const ctrl of s.controls) {
      if (!ctrl.action) continue;
      for (const step of ctrl.action.steps) {
        if (step.type === "open" && changedSet.has(step.target)) {
          const targetScreen = screenById.get(step.target);
          if (targetScreen?.kind && targetScreen.kind !== "page") {
            if (step.kind !== targetScreen.kind || step.placement !== targetScreen.placement) {
              step.kind = targetScreen.kind;
              step.placement = targetScreen.placement;
              ruleSynced = true;
            }
          }
        }
      }
    }
    if (ruleSynced && !changedSet.has(s.id)) {
      impactedSet.add(s.id);
    }
  }

  const untouched = doc.screens
    .map((s) => s.id)
    .filter((id) => !changedSet.has(id) && !impactedSet.has(id));

  return {
    document: doc,
    impact: {
      changed: Array.from(changedSet),
      impacted: Array.from(impactedSet),
      removed: Array.from(removedSet),
      untouched,
    },
    parseErrors,
  };
}

function applyScreenUpdate(
  doc: TapuxDocument,
  upd: ScreenPatchUpdate,
  changedSet: Set<string>,
): void {
  let screen: ScreenSpec | undefined = doc.screens.find((s) => s.id === upd.id);
  if (!screen) {
    const colonIdx = upd.id.indexOf(":");
    const baseScreenId = colonIdx === -1 ? upd.id : upd.id.slice(0, colonIdx);
    const stateName = colonIdx === -1 ? "default" : upd.id.slice(colonIdx + 1);
    screen = {
      id: upd.id,
      baseScreenId: upd.variantOf ?? baseScreenId,
      stateName,
      title: upd.title ?? upd.id,
      controls: [],
      rules: [],
      ...(upd.variantOf ? { variantOf: upd.variantOf } : {}),
    };
    doc.screens.push(screen);
  }

  if (upd.title !== undefined) screen.title = upd.title;
  if (upd.kind !== undefined) {
    screen.kind = upd.kind;
    if (upd.kind === "drawer" && !upd.placement && !screen.placement) {
      screen.placement = "right";
    } else if (upd.kind !== "drawer" && upd.placement === undefined) {
      delete screen.placement;
    }
  }
  if (upd.placement !== undefined) {
    if (upd.placement === null) delete screen.placement;
    else screen.placement = upd.placement;
  }
  if (upd.preset !== undefined) screen.preset = upd.preset;
  if (upd.isEntry !== undefined) screen.isEntry = upd.isEntry;
  if (upd.variantOf !== undefined) {
    if (upd.variantOf === null) delete screen.variantOf;
    else {
      screen.variantOf = upd.variantOf;
      screen.baseScreenId = upd.variantOf;
    }
  }
  if (upd.uses !== undefined) screen.uses = upd.uses;
  if (upd.disable !== undefined) screen.disable = upd.disable;
  if (upd.enable !== undefined) screen.enable = upd.enable;
  if (upd.hide !== undefined) screen.hide = upd.hide;
  if (upd.notes !== undefined) screen.notes = upd.notes;

  if (upd.controls !== undefined) {
    screen.controls = upd.controls;
  }
  if (upd.removeControls && upd.removeControls.length > 0) {
    const rm = new Set(upd.removeControls);
    screen.controls = screen.controls.filter((c) => !rm.has(c.id));
    screen.rules = screen.rules.filter((r) => !r.controlId || !rm.has(r.controlId));
  }
  if (upd.upsertControls && upd.upsertControls.length > 0) {
    for (const ctrl of upd.upsertControls) {
      const idx = screen.controls.findIndex((c) => c.id === ctrl.id);
      if (idx === -1) screen.controls.push(ctrl);
      else screen.controls[idx] = ctrl;
      if (ctrl.action) {
        const trigger =
          ctrl.type === "select" || ctrl.type === "radio" || ctrl.type === "switch" || ctrl.type === "checkbox" || ctrl.type === "tabs"
            ? "change"
            : ctrl.type === "input" || ctrl.type === "textarea"
              ? "submit"
              : "click";
        const rIdx = screen.rules.findIndex((r) => r.controlId === ctrl.id && r.trigger === trigger);
        const nextRule = {
          id: `${trigger}:${ctrl.id}`,
          trigger,
          controlId: ctrl.id,
          steps: ctrl.action.steps,
          ...(ctrl.action.branches ? { branches: ctrl.action.branches } : {}),
          ...(ctrl.action.keep ? { keep: ctrl.action.keep } : {}),
          ...(ctrl.action.reset ? { reset: ctrl.action.reset } : {}),
        } as const;
        if (rIdx === -1) screen.rules.push({ ...nextRule });
        else screen.rules[rIdx] = { ...nextRule };
      }
    }
  }

  if (upd.rules !== undefined) {
    screen.rules = upd.rules;
  }
  if (upd.removeRules && upd.removeRules.length > 0) {
    screen.rules = screen.rules.filter(
      (r) =>
        !upd.removeRules!.some(
          (rm) =>
            rm.trigger === r.trigger &&
            (rm.controlId === undefined || rm.controlId === r.controlId) &&
            (rm.resultName === undefined || rm.resultName === r.resultName),
        ),
    );
  }
  if (upd.upsertRules && upd.upsertRules.length > 0) {
    for (const rule of upd.upsertRules) {
      const idx = screen.rules.findIndex(
        (r) =>
          r.trigger === rule.trigger &&
          r.controlId === rule.controlId &&
          r.resultName === rule.resultName &&
          r.condition === rule.condition,
      );
      if (idx === -1) screen.rules.push(rule);
      else screen.rules[idx] = rule;
    }
  }

  changedSet.add(screen.id);
}
