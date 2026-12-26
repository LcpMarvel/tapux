import type {
  ActionBranch,
  ActionSpec,
  ActionStep,
  ControlLayoutGroup,
  ControlSectionGroup,
  ControlSpec,
  ControlTone,
  ControlType,
  ControlVariant,
  Diagnostic,
  DrawerPlacement,
  Preset,
  ScreenSpec,
  SharedLayoutSpec,
  SurfaceKind,
  TapuxDocument,
  TransitionRule,
  VisibleWhenExpr,
} from "./types.ts";

export interface ParseResult {
  document: TapuxDocument;
  errors: Diagnostic[];
}

const CONTROL_TYPES = new Set<ControlType>([
  "heading",
  "text",
  "badge",
  "divider",
  "image",
  "card",
  "tile",
  "list",
  "item",
  "button",
  "input",
  "textarea",
  "select",
  "radio",
  "switch",
  "checkbox",
  "tabs",
  "chips",
  "table",
  "searchbar",
  "stepper",
  "stat",
  "progress",
  "chart",
  "upload",
  "bubble",
  "avatar",
  "breadcrumb",
  "empty",
  "note",
]);

const SURFACE_KINDS = new Set<SurfaceKind>(["page", "modal", "drawer", "overlay"]);
const PLACEMENTS = new Set<DrawerPlacement>(["right", "left", "bottom"]);
const VARIANTS = new Set<ControlVariant>(["primary", "secondary", "danger", "ghost", "link"]);
const TONES = new Set<ControlTone>(["default", "muted", "error", "success", "warning"]);

function unquote(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\'/g, "'");
  }
  return trimmed;
}

function splitScreenId(rawId: string): { baseScreenId: string; stateName: string } {
  const idx = rawId.indexOf(":");
  if (idx === -1) {
    return { baseScreenId: rawId, stateName: "default" };
  }
  return {
    baseScreenId: rawId.slice(0, idx),
    stateName: rawId.slice(idx + 1) || "default",
  };
}

/**
 * Parse an action string such as:
 *   "drawer confirm"
 *   "drawer right confirm"
 *   "close + navigate success"
 *   "state error keep upgrade.plan"
 *   "branch \"已登录\": navigate home | \"未登录\": modal login"
 */
export function parseActionSpec(raw: string): ActionSpec {
  const trimmed = raw.trim();

  if (trimmed.startsWith("branch ")) {
    const branchBody = trimmed.slice("branch ".length).trim();
    const parts = splitOutsideQuotes(branchBody, "|");
    const branches: ActionBranch[] = [];
    for (const part of parts) {
      const colonIdx = indexOfOutsideQuotes(part, ":");
      if (colonIdx === -1) continue;
      const cond = unquote(part.slice(0, colonIdx).trim());
      const rhs = parseSimpleAction(part.slice(colonIdx + 1).trim());
      branches.push({
        condition: cond,
        steps: rhs.steps,
        keep: rhs.keep,
        reset: rhs.reset,
      });
    }
    return {
      steps: branches[0]?.steps ?? [],
      branches,
    };
  }

  return parseSimpleAction(trimmed);
}

function parseSimpleAction(raw: string): ActionSpec {
  let expr = raw.trim();
  const keepList: string[] = [];
  const resetList: string[] = [];

  // Extract trailing `keep ...` and/or `reset ...` modifiers (only when not followed by `+`)
  const keepMatch = expr.match(/\s+keep\s+([a-zA-Z0-9_.,:\s-]+?)(?=\s+reset\s+|\s*\+|$)/);
  if (keepMatch) {
    keepList.push(
      ...keepMatch[1]
        .split(/[,\s]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    );
    expr = (expr.slice(0, keepMatch.index) + expr.slice((keepMatch.index ?? 0) + keepMatch[0].length)).trim();
  }

  const resetMatch = expr.match(/\s+reset\s+([a-zA-Z0-9_.,:\s-]+?)(?=\s*\+|$)/);
  if (resetMatch) {
    resetList.push(
      ...resetMatch[1]
        .split(/[,\s]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    );
    expr = (expr.slice(0, resetMatch.index) + expr.slice((resetMatch.index ?? 0) + resetMatch[0].length)).trim();
  }

  const stepStrings = splitOutsideQuotes(expr, "+")
    .map((s) => s.trim())
    .filter(Boolean);

  const steps: ActionStep[] = [];
  for (const s of stepStrings) {
    const tokens = tokenizeControlArgs(s);
    if (tokens.length === 0) continue;
    const head = tokens[0].toLowerCase();

    if (head === "toast") {
      const msg = tokens.slice(1).map(unquote).join(" ").trim();
      if (msg) steps.push({ type: "toast", message: msg });
      continue;
    }

    if (head === "reset") {
      // Allow `reset query + state default` as well as `state default reset query`
      resetList.push(
        ...tokens
          .slice(1)
          .join(" ")
          .split(/[,\s]+/)
          .map((t) => t.trim().replace(/^#/, ""))
          .filter(Boolean),
      );
      continue;
    }
    if (head === "keep") {
      keepList.push(
        ...tokens
          .slice(1)
          .join(" ")
          .split(/[,\s]+/)
          .map((t) => t.trim().replace(/^#/, ""))
          .filter(Boolean),
      );
      continue;
    }

    if (head === "close") {
      steps.push({ type: "close", all: tokens[1]?.toLowerCase() === "all" });
    } else if (head === "back") {
      steps.push({ type: "back" });
    } else if (head === "state" && tokens[1]) {
      steps.push({ type: "state", state: tokens[1] });
    } else if ((head === "modal" || head === "drawer" || head === "overlay" || head === "sheet") && tokens[1]) {
      const kind = head === "sheet" ? "overlay" : (head as "modal" | "drawer" | "overlay");
      if (tokens.length >= 3 && PLACEMENTS.has(tokens[1] as DrawerPlacement)) {
        steps.push({
          type: "open",
          kind,
          placement: tokens[1] as DrawerPlacement,
          target: tokens[2],
        });
      } else {
        steps.push({
          type: "open",
          kind,
          target: tokens[1],
        });
      }
    } else if ((head === "navigate" || head === "goto" || head === "page") && tokens[1]) {
      steps.push({ type: "navigate", target: tokens[1] });
    } else {
      // Shorthand: `back -> upgrade` means navigate to `upgrade`
      steps.push({ type: "navigate", target: tokens[0] });
    }
  }

  return {
    steps,
    ...(keepList.length > 0 ? { keep: Array.from(new Set(keepList)) } : {}),
    ...(resetList.length > 0 ? { reset: Array.from(new Set(resetList)) } : {}),
  };
}

function splitOutsideQuotes(input: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      current += ch;
      if (ch === quote && input[i - 1] !== "\\") quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (input.startsWith(delimiter, i)) {
      result.push(current.trim());
      current = "";
      i += delimiter.length - 1;
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0) result.push(current.trim());
  return result;
}

function indexOfOutsideQuotes(input: string, needle: string): number {
  let quote: string | null = null;
  let bracketDepth = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote && input[i - 1] !== "\\") quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "[") {
      bracketDepth++;
    } else if (ch === "]") {
      bracketDepth = Math.max(0, bracketDepth - 1);
    } else if (bracketDepth === 0 && input.startsWith(needle, i)) {
      return i;
    }
  }
  return -1;
}

/**
 * Tokenize a control line preserving quoted strings and `[a, b, c]` option arrays.
 */
function tokenizeControlArgs(input: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < input.length) {
    while (i < input.length && /\s/.test(input[i])) i++;
    if (i >= input.length) break;

    const ch = input[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let buf = ch;
      i++;
      while (i < input.length) {
        buf += input[i];
        if (input[i] === quote && input[i - 1] !== "\\") {
          i++;
          break;
        }
        i++;
      }
      tokens.push(buf);
    } else if (ch === "[") {
      let buf = ch;
      let depth = 1;
      let inQuote: string | null = null;
      i++;
      while (i < input.length && depth > 0) {
        const c = input[i];
        buf += c;
        if (inQuote) {
          if (c === inQuote && input[i - 1] !== "\\") inQuote = null;
        } else if (c === '"' || c === "'") {
          inQuote = c;
        } else if (c === "[") {
          depth++;
        } else if (c === "]") {
          depth--;
        }
        i++;
      }
      tokens.push(buf);
    } else {
      let buf = "";
      while (i < input.length && !/\s/.test(input[i])) {
        if (input[i] === '"' || input[i] === "'") {
          // Handle key:"value with spaces"
          const quote = input[i];
          buf += quote;
          i++;
          while (i < input.length) {
            buf += input[i];
            if (input[i] === quote && input[i - 1] !== "\\") {
              i++;
              break;
            }
            i++;
          }
        } else if (input[i] === "[") {
          // Handle key:["a | b", "c | d"] preserving spaces inside brackets
          let depth = 1;
          let inQuote: string | null = null;
          buf += input[i];
          i++;
          while (i < input.length && depth > 0) {
            const c = input[i];
            buf += c;
            if (inQuote) {
              if (c === inQuote && input[i - 1] !== "\\") inQuote = null;
            } else if (c === '"' || c === "'") {
              inQuote = c;
            } else if (c === "[") {
              depth++;
            } else if (c === "]") {
              depth--;
            }
            i++;
          }
        } else {
          buf += input[i];
          i++;
        }
      }
      tokens.push(buf);
    }
  }
  return tokens;
}

function parseVisibleWhen(raw: string): VisibleWhenExpr | undefined {
  const m = raw.match(/^([a-zA-Z0-9_.-]+)\s*(!=|=|~)\s*(.+)$/);
  if (!m) return undefined;
  return {
    field: m[1].trim(),
    op: m[2] as "=" | "!=" | "~",
    value: unquote(m[3].trim()),
  };
}

function parseControlLine(
  line: string,
  autoCounter: Map<string, number>,
  activeGroup?: ControlLayoutGroup,
  activeSection?: ControlSectionGroup,
  activeDock?: "top" | "footer" | "bottom",
): { control: ControlSpec; rule?: TransitionRule } | null {
  const arrowIdx = indexOfOutsideQuotes(line, "->");
  const left = (arrowIdx === -1 ? line : line.slice(0, arrowIdx)).trim();
  const right = arrowIdx === -1 ? undefined : line.slice(arrowIdx + 2).trim();

  const tokens = tokenizeControlArgs(left);
  if (tokens.length === 0) return null;

  const head = tokens[0];
  let rawType = head;
  let explicitId: string | undefined;
  const hashIdx = head.indexOf("#");
  if (hashIdx !== -1) {
    rawType = head.slice(0, hashIdx);
    explicitId = head.slice(hashIdx + 1);
  }

  const normalizedType = rawType.toLowerCase() as ControlType;
  if (!CONTROL_TYPES.has(normalizedType)) {
    return null;
  }

  const nextIdx = (autoCounter.get(normalizedType) ?? 0) + 1;
  autoCounter.set(normalizedType, nextIdx);
  const id = explicitId || `${normalizedType}_${nextIdx}`;

  let label = "";
  let subtitle: string | undefined;
  let placeholder: string | undefined;
  let options: string[] | undefined;
  let rows: string[][] | undefined;
  let defaultValue: string | boolean | undefined;
  let variant: ControlVariant | undefined;
  let tone: ControlTone | undefined;
  let size: "sm" | "md" | undefined;
  let badge: string | undefined;
  let value: number | undefined;
  let multi: boolean | undefined;
  let chartType: "line" | "bar" | "pie" | undefined;
  let role: "user" | "ai" | undefined;
  let required: boolean | undefined;
  let disabled: boolean | undefined;
  let height: number | undefined;
  let after: string | undefined;
  let before: string | undefined;
  let visibleWhen: VisibleWhenExpr | undefined;

  const positionalStrings: string[] = [];

  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.startsWith("rows:[") && tok.endsWith("]")) {
      const inner = tok.slice("rows:[".length, -1).trim();
      const rawRows = inner
        ? splitOutsideQuotes(inner, ",").map((item) => unquote(item.trim())).filter(Boolean)
        : [];
      rows = rawRows.map((r) => r.split("|").map((c) => c.trim()));
    } else if (tok.startsWith("[") && tok.endsWith("]")) {
      const inner = tok.slice(1, -1).trim();
      options = inner
        ? splitOutsideQuotes(inner, ",").map((item) => unquote(item.trim())).filter(Boolean)
        : [];
    } else if ((tok.startsWith('"') && tok.endsWith('"')) || (tok.startsWith("'") && tok.endsWith("'"))) {
      positionalStrings.push(unquote(tok));
    } else if (tok.startsWith("default:")) {
      const val = unquote(tok.slice("default:".length));
      if (val === "true" || val === "on") defaultValue = true;
      else if (val === "false" || val === "off") defaultValue = false;
      else defaultValue = val;
    } else if (tok.startsWith("placeholder:")) {
      placeholder = unquote(tok.slice("placeholder:".length));
    } else if (tok.startsWith("visibleWhen:") || tok.startsWith("showWhen:")) {
      const exprRaw = tok.slice(tok.indexOf(":") + 1);
      visibleWhen = parseVisibleWhen(exprRaw);
    } else if (tok.startsWith("after:")) {
      after = tok.slice("after:".length).replace(/^#/, "").trim();
    } else if (tok.startsWith("before:")) {
      before = tok.slice("before:".length).replace(/^#/, "").trim();
    } else if (tok.startsWith("tone:")) {
      const t = tok.slice("tone:".length).toLowerCase() as ControlTone;
      if (TONES.has(t)) tone = t;
    } else if (tok.startsWith("variant:")) {
      const v = tok.slice("variant:".length).toLowerCase() as ControlVariant;
      if (VARIANTS.has(v)) variant = v;
    } else if (tok.startsWith("size:")) {
      const sz = tok.slice("size:".length).toLowerCase();
      if (sz === "sm" || sz === "md") size = sz;
    } else if (tok.toLowerCase() === "sm") {
      size = "sm";
    } else if (tok.startsWith("badge:")) {
      badge = unquote(tok.slice("badge:".length));
    } else if (tok.startsWith("value:")) {
      const num = Number(tok.slice("value:".length).replace(/%$/, ""));
      if (Number.isFinite(num)) value = Math.max(0, Math.min(100, Math.round(num)));
    } else if (/^\d{1,3}%$/.test(tok)) {
      value = Math.max(0, Math.min(100, Number(tok.slice(0, -1))));
    } else if (tok.toLowerCase() === "multi") {
      multi = true;
    } else if (
      normalizedType === "chart" &&
      (tok.toLowerCase() === "line" || tok.toLowerCase() === "bar" || tok.toLowerCase() === "pie")
    ) {
      chartType = tok.toLowerCase() as "line" | "bar" | "pie";
    } else if (
      normalizedType === "bubble" &&
      (tok.toLowerCase() === "user" || tok.toLowerCase() === "ai" || tok.toLowerCase() === "assistant")
    ) {
      role = tok.toLowerCase() === "user" ? "user" : "ai";
    } else if (tok.startsWith("h:") || tok.startsWith("height:")) {
      const num = Number(tok.split(":")[1]);
      if (Number.isFinite(num) && num > 0) height = num;
    } else if (VARIANTS.has(tok.toLowerCase() as ControlVariant)) {
      variant = tok.toLowerCase() as ControlVariant;
    } else if (tok.toLowerCase() === "disabled") {
      disabled = true;
    } else if (tok.toLowerCase() === "required") {
      required = true;
    } else if (tok.toLowerCase() === "on" || tok.toLowerCase() === "checked") {
      defaultValue = true;
    } else if (tok.toLowerCase() === "off" || tok.toLowerCase() === "unchecked") {
      defaultValue = false;
    } else if (!label && positionalStrings.length === 0) {
      positionalStrings.push(tok);
    }
  }

  label = positionalStrings[0] ?? (normalizedType === "divider" ? "" : id);
  if (positionalStrings[1]) {
    subtitle = positionalStrings[1];
  }

  if (defaultValue === undefined && options && options.length > 0) {
    defaultValue = options[0];
  }
  if (defaultValue === undefined && (normalizedType === "switch" || normalizedType === "checkbox")) {
    defaultValue = false;
  }

  const action = right ? parseActionSpec(right) : undefined;
  const control: ControlSpec = {
    id,
    ...(explicitId ? { explicitId: true } : {}),
    type: normalizedType,
    label,
    ...(subtitle ? { subtitle } : {}),
    ...(placeholder ? { placeholder } : {}),
    ...(options ? { options } : {}),
    ...(rows ? { rows } : {}),
    ...(defaultValue !== undefined ? { defaultValue } : {}),
    ...(variant ? { variant } : {}),
    ...(tone ? { tone } : {}),
    ...(size ? { size } : {}),
    ...(badge ? { badge } : {}),
    ...(value !== undefined ? { value } : {}),
    ...(multi ? { multi } : {}),
    ...(chartType ? { chartType } : {}),
    ...(role ? { role } : {}),
    ...(activeDock ? { dock: activeDock } : {}),
    ...(required ? { required } : {}),
    ...(disabled ? { disabled } : {}),
    ...(height ? { height } : {}),
    ...(activeSection ? { section: { ...activeSection } } : {}),
    ...(activeGroup ? { group: { ...activeGroup } } : {}),
    ...(visibleWhen ? { visibleWhen } : {}),
    ...(after ? { after } : {}),
    ...(before ? { before } : {}),
    ...(action ? { action } : {}),
  };

  let rule: TransitionRule | undefined;
  if (action) {
    const trigger =
      normalizedType === "select" ||
      normalizedType === "radio" ||
      normalizedType === "switch" ||
      normalizedType === "checkbox" ||
      normalizedType === "tabs" ||
      normalizedType === "chips"
        ? "change"
        : normalizedType === "input" || normalizedType === "textarea" || normalizedType === "searchbar"
          ? "submit"
          : "click";
    rule = {
      id: `${trigger}:${id}`,
      trigger,
      controlId: id,
      steps: action.steps,
      ...(action.branches ? { branches: action.branches } : {}),
      ...(action.keep ? { keep: action.keep } : {}),
      ...(action.reset ? { reset: action.reset } : {}),
    };
  }

  return { control, rule };
}

function parseScreenHeader(line: string): ScreenSpec | null {
  // Format: # <id> (mod1, mod2, variantOf: confirm) "Optional Title"
  const withoutHash = line.slice(1).trim();
  if (!withoutHash) return null;

  let rest = withoutHash;
  const idMatch = rest.match(/^([a-zA-Z0-9_.:-]+)/);
  if (!idMatch) return null;
  const id = idMatch[1];
  rest = rest.slice(id.length).trim();

  let modifiersRaw = "";
  if (rest.startsWith("(")) {
    const closeIdx = rest.indexOf(")");
    if (closeIdx !== -1) {
      modifiersRaw = rest.slice(1, closeIdx).trim();
      rest = rest.slice(closeIdx + 1).trim();
    }
  }

  const title = rest ? unquote(rest) : "";
  const { baseScreenId, stateName } = splitScreenId(id);

  let isEntry: boolean | undefined;
  let passive: boolean | undefined;
  let kind: SurfaceKind | undefined;
  let placement: DrawerPlacement | undefined;
  let preset: Preset | undefined;
  let variantOf: string | undefined;

  if (modifiersRaw) {
    const parts = modifiersRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    for (const part of parts) {
      if (part.startsWith("variantOf:")) {
        variantOf = part.slice("variantOf:".length).trim();
      } else if (part.startsWith("preset:")) {
        const p = part.slice("preset:".length).trim().toLowerCase();
        if (p === "mobile" || p === "desktop") preset = p;
      } else if (part.startsWith("placement:")) {
        const pl = part.slice("placement:".length).trim().toLowerCase() as DrawerPlacement;
        if (PLACEMENTS.has(pl)) placement = pl;
      } else {
        const words = part.split(/\s+/).filter(Boolean);
        for (const w of words) {
          const low = w.toLowerCase();
          if (low === "entry") {
            isEntry = true;
          } else if (low === "passive" || low === "playback") {
            passive = true;
          } else if (low === "sheet") {
            kind = "overlay";
          } else if (SURFACE_KINDS.has(low as SurfaceKind)) {
            kind = low as SurfaceKind;
          } else if (PLACEMENTS.has(low as DrawerPlacement)) {
            placement = low as DrawerPlacement;
          } else if (low === "mobile" || low === "desktop") {
            preset = low;
          }
        }
      }
    }
  }

  // Auto-infer variantOf when ID uses `base:state` syntax
  if (!variantOf && stateName !== "default") {
    variantOf = baseScreenId;
  }

  return {
    id,
    baseScreenId: variantOf ?? baseScreenId,
    stateName,
    title: title || (stateName === "default" ? id : `${baseScreenId} · ${stateName}`),
    ...(kind ? { kind } : {}),
    ...(placement ? { placement } : {}),
    ...(preset ? { preset } : {}),
    ...(isEntry ? { isEntry: true } : {}),
    ...(passive ? { passive: true } : {}),
    ...(variantOf ? { variantOf } : {}),
    controls: [],
    rules: [],
  };
}

export function parseTapuxDsl(source: string): ParseResult {
  const errors: Diagnostic[] = [];
  let title = "Untitled Flow";
  let preset: Preset = "mobile";
  const shared: SharedLayoutSpec[] = [];
  const screens: ScreenSpec[] = [];

  let activeTarget:
    | { mode: "screen"; screen: ScreenSpec; counter: Map<string, number> }
    | { mode: "shared"; layout: SharedLayoutSpec; counter: Map<string, number> }
    | null = null;

  // Indentation-scoped container blocks (`footer`, `section`, `bar`, `row`, `grid cols:N`, `split` -> `left` / `right`)
  let activeBlock: { indent: number; group: ControlLayoutGroup } | null = null;
  let activeSection: { indent: number; section: ControlSectionGroup } | null = null;
  let activeFooter: { indent: number } | null = null;
  let activeSplit: { indent: number; id: string; slotIndent: number; slot?: "left" | "right" } | null = null;
  let blockSeq = 0;

  const lines = source.split(/\r?\n/);

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const rawLine = lines[lineIdx];
    const line = rawLine.trim();
    if (!line || line.startsWith("//") || line.startsWith("---")) continue;

    const indent = rawLine.length - rawLine.trimStart().length;

    // Close indentation-based layout blocks when dedented
    if (activeBlock && indent <= activeBlock.indent) {
      activeBlock = null;
    }
    if (activeSection && indent <= activeSection.indent) {
      activeSection = null;
    }
    if (activeFooter && indent <= activeFooter.indent) {
      activeFooter = null;
    }
    if (activeSplit && indent <= activeSplit.indent) {
      activeSplit = null;
    }

    // Flow header
    if (line.startsWith("flow ")) {
      activeBlock = null;
      activeSection = null;
      activeFooter = null;
      activeSplit = null;
      const tokens = tokenizeControlArgs(line.slice("flow ".length));
      for (const tok of tokens) {
        if (tok.startsWith("preset:")) {
          const p = tok.slice("preset:".length).toLowerCase();
          if (p === "mobile" || p === "desktop") preset = p;
        } else if (tok === "mobile" || tok === "desktop") {
          preset = tok;
        } else if ((tok.startsWith('"') && tok.endsWith('"')) || (tok.startsWith("'") && tok.endsWith("'"))) {
          title = unquote(tok);
        }
      }
      continue;
    }

    // Shared layout block: @shared <id> [(bottom|top)] or @layout <id>
    if (line.startsWith("@shared ") || line.startsWith("@layout ")) {
      const rest = line.replace(/^@(?:shared|layout)\s+/, "").trim();
      const idMatch = rest.match(/^([a-zA-Z0-9_-]+)/);
      const layoutId = idMatch?.[1];
      if (!layoutId) {
        errors.push({
          code: "PARSE_ERROR",
          severity: "error",
          message: `第 ${lineIdx + 1} 行：@shared 缺少标识`,
        });
        continue;
      }
      const modRest = rest.slice(layoutId.length).toLowerCase();
      const dock: "bottom" | "top" | undefined = modRest.includes("bottom")
        ? "bottom"
        : modRest.includes("top")
          ? "top"
          : undefined;
      const layout: SharedLayoutSpec = {
        id: layoutId,
        ...(dock ? { dock } : {}),
        controls: [],
        rules: [],
      };
      shared.push(layout);
      activeTarget = { mode: "shared", layout, counter: new Map() };
      continue;
    }

    // Screen / Variant block: # <id> (...) "..."
    if (line.startsWith("#")) {
      const screen = parseScreenHeader(line);
      if (!screen) {
        errors.push({
          code: "PARSE_ERROR",
          severity: "error",
          message: `第 ${lineIdx + 1} 行：无法解析页面标题 "${line}"`,
        });
        continue;
      }
      screens.push(screen);
      activeTarget = { mode: "screen", screen, counter: new Map() };
      activeBlock = null;
      activeSection = null;
      activeFooter = null;
      activeSplit = null;
      continue;
    }

    if (!activeTarget) {
      errors.push({
        code: "PARSE_ERROR",
        severity: "warning",
        message: `第 ${lineIdx + 1} 行：指令不在任何页面或 @shared 块内，已忽略："${line}"`,
      });
      continue;
    }

    // Sticky bottom action footer block (`footer`): pins bar/row/buttons to bottom of screen or drawer
    if (line === "footer") {
      activeBlock = null;
      activeSection = null;
      activeFooter = { indent };
      continue;
    }

    // Container layout blocks inside screen/shared: `section`, `bar`, `row`, `grid cols:2|3|4`, `split` -> `left` / `right`
    if (line === "section" || line.startsWith("section ") || line === "panel" || line.startsWith("panel ")) {
      blockSeq++;
      const rest = line.replace(/^(?:section|panel)\s*/, "").trim();
      const tokens = rest ? tokenizeControlArgs(rest) : [];
      let secTitle: string | undefined;
      let secTone: "default" | "muted" | "dashed" | undefined;
      for (const tok of tokens) {
        if ((tok.startsWith('"') && tok.endsWith('"')) || (tok.startsWith("'") && tok.endsWith("'"))) {
          secTitle = unquote(tok);
        } else if (tok === "muted" || tok === "tone:muted") {
          secTone = "muted";
        } else if (tok === "dashed" || tok === "tone:dashed") {
          secTone = "dashed";
        }
      }
      activeBlock = null;
      activeSection = {
        indent,
        section: {
          id: `sec_${blockSeq}`,
          ...(secTitle ? { title: secTitle } : {}),
          ...(secTone ? { tone: secTone } : {}),
        },
      };
      continue;
    }

    if (line === "bar" || line.startsWith("bar ")) {
      blockSeq++;
      activeBlock = {
        indent,
        group: {
          id: `bar_${blockSeq}`,
          kind: "bar",
          ...(activeSplit?.slot ? { slot: activeSplit.slot } : {}),
        },
      };
      continue;
    }

    if (line === "row" || line.startsWith("row ")) {
      blockSeq++;
      activeBlock = {
        indent,
        group: {
          id: `row_${blockSeq}`,
          kind: "row",
          ...(activeSplit?.slot ? { slot: activeSplit.slot } : {}),
        },
      };
      continue;
    }

    if (line === "grid" || line.startsWith("grid ")) {
      blockSeq++;
      const colsMatch = line.match(/cols:(\d+)/);
      const cols = colsMatch ? Math.min(6, Math.max(1, Number(colsMatch[1]))) : 2;
      activeBlock = {
        indent,
        group: {
          id: `grid_${blockSeq}`,
          kind: "grid",
          cols,
          ...(activeSplit?.slot ? { slot: activeSplit.slot } : {}),
        },
      };
      continue;
    }

    if (line === "split") {
      blockSeq++;
      activeBlock = null;
      activeSection = null;
      activeSplit = { indent, id: `split_${blockSeq}`, slotIndent: -1 };
      continue;
    }

    if (activeSplit && (line === "left" || line === "right")) {
      activeBlock = null;
      activeSection = null;
      activeSplit = { ...activeSplit, slotIndent: indent, slot: line };
      continue;
    }

    // Screen-level directives
    if (activeTarget.mode === "screen") {
      const screen = activeTarget.screen;

      if (line.startsWith("use ")) {
        const ids = line
          .slice("use ".length)
          .split(/[,\s]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        screen.uses = [...(screen.uses ?? []), ...ids];
        screen.sharedSlots = [
          ...(screen.sharedSlots ?? []),
          ...ids.map((sharedId) => ({
            sharedId,
            beforeControlIndex: screen.controls.length,
          })),
        ];
        continue;
      }

      if (line.startsWith("disable ")) {
        const ids = line
          .slice("disable ".length)
          .split(/[,\s]+/)
          .map((s) => s.trim().replace(/^#/, ""))
          .filter(Boolean);
        screen.disable = [...(screen.disable ?? []), ...ids];
        continue;
      }

      if (line.startsWith("enable ")) {
        const ids = line
          .slice("enable ".length)
          .split(/[,\s]+/)
          .map((s) => s.trim().replace(/^#/, ""))
          .filter(Boolean);
        screen.enable = [...(screen.enable ?? []), ...ids];
        continue;
      }

      if (line.startsWith("hide ")) {
        const ids = line
          .slice("hide ".length)
          .split(/[,\s]+/)
          .map((s) => s.trim().replace(/^#/, ""))
          .filter(Boolean);
        screen.hide = [...(screen.hide ?? []), ...ids];
        continue;
      }

      if (line.startsWith("note ")) {
        const noteText = unquote(line.slice("note ".length).trim());
        screen.notes = [...(screen.notes ?? []), noteText];
        continue;
      }
    }

    // Rule lines: back -> ..., close -> ..., result <name> -> ..., submit -> ..., on <trigger>#<id> [when <cond>] -> ...
    const arrowIdx = indexOfOutsideQuotes(line, "->");
    if (arrowIdx !== -1) {
      const lhs = line.slice(0, arrowIdx).trim();
      const rhs = line.slice(arrowIdx + 2).trim();
      const lhsLower = lhs.toLowerCase();

      if (lhsLower === "back") {
        const act = parseActionSpec(rhs);
        const rule: TransitionRule = {
          id: "back",
          trigger: "back",
          steps: act.steps,
          ...(act.branches ? { branches: act.branches } : {}),
          ...(act.keep ? { keep: act.keep } : {}),
          ...(act.reset ? { reset: act.reset } : {}),
        };
        (activeTarget.mode === "screen" ? activeTarget.screen.rules : activeTarget.layout.rules).push(rule);
        continue;
      }

      if (lhsLower === "close") {
        const act = parseActionSpec(rhs);
        const rule: TransitionRule = {
          id: "close",
          trigger: "close",
          steps: act.steps,
          ...(act.branches ? { branches: act.branches } : {}),
          ...(act.keep ? { keep: act.keep } : {}),
          ...(act.reset ? { reset: act.reset } : {}),
        };
        (activeTarget.mode === "screen" ? activeTarget.screen.rules : activeTarget.layout.rules).push(rule);
        continue;
      }

      if (lhsLower === "submit") {
        const act = parseActionSpec(rhs);
        const rule: TransitionRule = {
          id: "submit",
          trigger: "submit",
          steps: act.steps,
          ...(act.branches ? { branches: act.branches } : {}),
          ...(act.keep ? { keep: act.keep } : {}),
          ...(act.reset ? { reset: act.reset } : {}),
        };
        (activeTarget.mode === "screen" ? activeTarget.screen.rules : activeTarget.layout.rules).push(rule);
        continue;
      }

      if (lhsLower.startsWith("result ")) {
        const resultName = lhs.slice("result ".length).trim();
        const act = parseActionSpec(rhs);
        const rule: TransitionRule = {
          id: `result:${resultName}`,
          trigger: "result",
          resultName,
          steps: act.steps,
          ...(act.branches ? { branches: act.branches } : {}),
          ...(act.keep ? { keep: act.keep } : {}),
          ...(act.reset ? { reset: act.reset } : {}),
        };
        (activeTarget.mode === "screen" ? activeTarget.screen.rules : activeTarget.layout.rules).push(rule);
        continue;
      }

      if (lhsLower.startsWith("on ")) {
        const body = lhs.slice("on ".length).trim();
        const whenMatch = body.match(/^([a-zA-Z]+)(?:#([a-zA-Z0-9_-]+))?(?:\s+when\s+(.+))?$/);
        if (whenMatch) {
          const trig = whenMatch[1].toLowerCase() as TransitionRule["trigger"];
          const ctrlId = whenMatch[2];
          const cond = whenMatch[3] ? unquote(whenMatch[3].trim()) : undefined;
          const act = parseActionSpec(rhs);
          const rule: TransitionRule = {
            id: `${trig}:${ctrlId ?? "screen"}${cond ? `:${cond}` : ""}`,
            trigger: trig,
            ...(ctrlId ? { controlId: ctrlId } : {}),
            ...(cond ? { condition: cond } : {}),
            steps: act.steps,
            ...(act.branches ? { branches: act.branches } : {}),
            ...(act.keep ? { keep: act.keep } : {}),
            ...(act.reset ? { reset: act.reset } : {}),
          };
          (activeTarget.mode === "screen" ? activeTarget.screen.rules : activeTarget.layout.rules).push(rule);
          continue;
        }
      }
    }

    // Otherwise parse as control line (attaching active row/grid/split group if indented inside one)
    const effectiveGroup: ControlLayoutGroup | undefined = activeBlock
      ? activeBlock.group
      : activeSplit?.slot
        ? { id: activeSplit.id, kind: "split", slot: activeSplit.slot }
        : undefined;
    const parsedCtrl = parseControlLine(
      line,
      activeTarget.counter,
      effectiveGroup,
      activeSection?.section,
      activeFooter ? "footer" : undefined,
    );
    if (parsedCtrl) {
      if (activeTarget.mode === "screen") {
        activeTarget.screen.controls.push(parsedCtrl.control);
        if (parsedCtrl.rule) {
          activeTarget.screen.rules.push(parsedCtrl.rule);
        }
      } else {
        activeTarget.layout.controls.push(parsedCtrl.control);
        if (parsedCtrl.rule) {
          activeTarget.layout.rules.push(parsedCtrl.rule);
        }
      }
      continue;
    }

    errors.push({
      code: "PARSE_ERROR",
      severity: "warning",
      screenId: activeTarget.mode === "screen" ? activeTarget.screen.id : undefined,
      message: `第 ${lineIdx + 1} 行：无法识别的语法 "${line}"`,
    });
  }

  return {
    document: {
      version: 1,
      title,
      preset,
      shared,
      screens,
    },
    errors,
  };
}

export function formatActionStep(step: ActionStep): string {
  switch (step.type) {
    case "close":
      return step.all ? "close all" : "close";
    case "back":
      return "back";
    case "state":
      return `state ${step.state}`;
    case "navigate":
      return `navigate ${step.target}`;
    case "open":
      return step.placement ? `${step.kind} ${step.placement} ${step.target}` : `${step.kind} ${step.target}`;
    case "toast":
      return `toast "${step.message.replace(/"/g, '\\"')}"`;
  }
}

export function formatActionSpec(spec: {
  steps: ActionStep[];
  branches?: ActionBranch[];
  keep?: string[];
  reset?: string[];
}): string {
  if (spec.branches && spec.branches.length > 0) {
    const parts = spec.branches.map((b) => {
      const rhs = formatActionSpec({ steps: b.steps, keep: b.keep, reset: b.reset });
      return `"${b.condition}": ${rhs}`;
    });
    return `branch ${parts.join(" | ")}`;
  }
  const base = spec.steps.map(formatActionStep).join(" + ");
  const extras: string[] = [];
  if (spec.keep && spec.keep.length > 0) extras.push(`keep ${spec.keep.join(", ")}`);
  if (spec.reset && spec.reset.length > 0) extras.push(`reset ${spec.reset.join(", ")}`);
  return extras.length > 0 ? `${base} ${extras.join(" ")}` : base;
}

export function serializeControl(ctrl: ControlSpec): string {
  const head = ctrl.explicitId || !ctrl.id.startsWith(`${ctrl.type}_`) ? `${ctrl.type}#${ctrl.id}` : ctrl.type;
  const parts: string[] = [head];
  if (ctrl.type === "bubble" && ctrl.role) {
    parts.push(ctrl.role);
  }
  if (ctrl.type !== "divider" && ctrl.type !== "breadcrumb" && ctrl.label) {
    parts.push(`"${ctrl.label.replace(/"/g, '\\"')}"`);
  }
  if (ctrl.subtitle) {
    parts.push(`"${ctrl.subtitle.replace(/"/g, '\\"')}"`);
  }
  if (ctrl.type === "progress" && ctrl.value !== undefined) {
    parts.push(`${ctrl.value}%`);
  }
  if (ctrl.type === "chart" && ctrl.chartType) {
    parts.push(ctrl.chartType);
  }
  if (ctrl.options && ctrl.options.length > 0) {
    parts.push(`[${ctrl.options.join(", ")}]`);
  }
  if (ctrl.rows && ctrl.rows.length > 0) {
    parts.push(`rows:[${ctrl.rows.map((r) => `"${r.join(" | ").replace(/"/g, '\\"')}"`).join(", ")}]`);
  }
  if (ctrl.placeholder) {
    parts.push(`placeholder:"${ctrl.placeholder.replace(/"/g, '\\"')}"`);
  }
  if (ctrl.visibleWhen) {
    parts.push(
      `visibleWhen:${ctrl.visibleWhen.field}${ctrl.visibleWhen.op}"${ctrl.visibleWhen.value.replace(/"/g, '\\"')}"`,
    );
  }
  if (ctrl.defaultValue !== undefined) {
    if (typeof ctrl.defaultValue === "boolean") {
      if (ctrl.defaultValue) parts.push("on");
    } else if (!ctrl.options || ctrl.defaultValue !== ctrl.options[0]) {
      parts.push(`default:${ctrl.defaultValue}`);
    }
  }
  if (ctrl.variant) parts.push(ctrl.variant);
  if (ctrl.tone && ctrl.tone !== "default") parts.push(`tone:${ctrl.tone}`);
  if (ctrl.size === "sm") parts.push("sm");
  if (ctrl.badge) parts.push(`badge:"${ctrl.badge.replace(/"/g, '\\"')}"`);
  if (ctrl.multi) parts.push("multi");
  if (ctrl.required) parts.push("required");
  if (ctrl.disabled) parts.push("disabled");
  if (ctrl.height) parts.push(`h:${ctrl.height}`);
  if (ctrl.after) parts.push(`after:#${ctrl.after}`);
  if (ctrl.before) parts.push(`before:#${ctrl.before}`);
  if (ctrl.action) {
    parts.push(`-> ${formatActionSpec(ctrl.action)}`);
  }
  return parts.join(" ");
}

export function serializeScreenDsl(screen: ScreenSpec): string {
  const mods: string[] = [];
  if (screen.isEntry) mods.push("entry");
  if (screen.kind && screen.kind !== "page") {
    mods.push(screen.placement ? `${screen.kind} ${screen.placement}` : screen.kind);
  }
  if (screen.variantOf) mods.push(`variantOf: ${screen.variantOf}`);
  if (screen.passive) mods.push("playback");
  if (screen.preset) mods.push(`preset:${screen.preset}`);

  const modStr = mods.length > 0 ? ` (${mods.join(", ")})` : "";
  const titleStr =
    screen.title && screen.title !== screen.id && screen.title !== `${screen.baseScreenId} · ${screen.stateName}`
      ? ` "${screen.title.replace(/"/g, '\\"')}"`
      : "";

  const lines: string[] = [`# ${screen.id}${modStr}${titleStr}`];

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

  if (screen.disable && screen.disable.length > 0) {
    lines.push(`disable ${screen.disable.join(", ")}`);
  }
  if (screen.enable && screen.enable.length > 0) {
    lines.push(`enable ${screen.enable.join(", ")}`);
  }
  if (screen.hide && screen.hide.length > 0) {
    lines.push(`hide ${screen.hide.join(", ")}`);
  }

  let openGroupId: string | null = null;
  let openSectionId: string | null = null;
  let openFooter = false;
  let openSplitId: string | null = null;
  let openSplitSlot: "left" | "right" | null = null;

  for (let i = 0; i < screen.controls.length; i++) {
    const slotIds = slotsByIndex.get(i);
    if (slotIds && slotIds.length > 0) {
      openGroupId = null;
      openSectionId = null;
      openFooter = false;
      openSplitId = null;
      openSplitSlot = null;
      lines.push(`use ${slotIds.join(", ")}`);
    }
    const ctrl = screen.controls[i];
    const g = ctrl.group;
    const sec = ctrl.section;
    const isFooter = ctrl.dock === "footer";

    if (isFooter) {
      openSplitId = null;
      openSplitSlot = null;
      openSectionId = null;
      if (!openFooter) {
        lines.push("footer");
        openFooter = true;
        openGroupId = null;
      }
      if (g && g.kind !== "split") {
        if (openGroupId !== g.id) {
          const gHeader =
            g.kind === "grid"
              ? `grid cols:${g.cols ?? 2}`
              : g.kind === "bar"
                ? "bar"
                : "row";
          lines.push(`  ${gHeader}`);
          openGroupId = g.id;
        }
        lines.push(`    ${serializeControl(ctrl)}`);
      } else {
        openGroupId = null;
        lines.push(`  ${serializeControl(ctrl)}`);
      }
      continue;
    } else if (openFooter) {
      openFooter = false;
      openGroupId = null;
    }

    // Handle split slot header if needed
    const inSlot = g?.slot ?? null;
    if (inSlot) {
      if (!openSplitId) {
        lines.push("split");
        openSplitId = g?.kind === "split" ? g.id : "split_auto";
        openSplitSlot = null;
        openSectionId = null;
        openGroupId = null;
      }
      if (openSplitSlot !== inSlot) {
        lines.push(`  ${inSlot}`);
        openSplitSlot = inSlot;
        openSectionId = null;
        openGroupId = null;
      }
    } else if (openSplitId) {
      openSplitId = null;
      openSplitSlot = null;
      openSectionId = null;
      openGroupId = null;
    }

    const splitPad = inSlot ? "    " : "";

    // Handle section wrapper header if needed
    if (sec) {
      if (openSectionId !== sec.id) {
        const secParts = ["section"];
        if (sec.title) secParts.push(`"${sec.title.replace(/"/g, '\\"')}"`);
        if (sec.tone && sec.tone !== "default") secParts.push(sec.tone);
        lines.push(`${splitPad}${secParts.join(" ")}`);
        openSectionId = sec.id;
        openGroupId = null;
      }
    } else if (openSectionId) {
      openSectionId = null;
      openGroupId = null;
    }

    const secPad = sec ? `${splitPad}  ` : splitPad;

    // Handle bar / row / grid inside current context
    if (g && g.kind !== "split") {
      if (openGroupId !== g.id) {
        const gHeader =
          g.kind === "grid"
            ? `grid cols:${g.cols ?? 2}`
            : g.kind === "bar"
              ? "bar"
              : "row";
        lines.push(`${secPad}${gHeader}`);
        openGroupId = g.id;
      }
      lines.push(`${secPad}  ${serializeControl(ctrl)}`);
    } else {
      openGroupId = null;
      lines.push(`${secPad}${serializeControl(ctrl)}`);
    }
  }
  const trailingSlots = slotsByIndex.get(screen.controls.length);
  if (trailingSlots && trailingSlots.length > 0) {
    lines.push(`use ${trailingSlots.join(", ")}`);
  }

  // Emit screen-level rules not already inline on controls
  const inlineControlRuleIds = new Set(
    screen.controls.filter((c) => c.action).map((c) => c.id),
  );
  for (const rule of screen.rules) {
    if (
      rule.controlId &&
      inlineControlRuleIds.has(rule.controlId) &&
      !rule.condition &&
      (rule.trigger === "click" || rule.trigger === "change" || rule.trigger === "submit")
    ) {
      continue;
    }
    if (rule.trigger === "back") {
      lines.push(`back -> ${formatActionSpec(rule)}`);
    } else if (rule.trigger === "close") {
      lines.push(`close -> ${formatActionSpec(rule)}`);
    } else if (rule.trigger === "result" && rule.resultName) {
      lines.push(`result ${rule.resultName} -> ${formatActionSpec(rule)}`);
    } else if (rule.trigger === "submit" && !rule.controlId) {
      lines.push(`submit -> ${formatActionSpec(rule)}`);
    } else {
      const condPart = rule.condition ? ` when "${rule.condition}"` : "";
      const ctrlPart = rule.controlId ? `#${rule.controlId}` : "";
      lines.push(`on ${rule.trigger}${ctrlPart}${condPart} -> ${formatActionSpec(rule)}`);
    }
  }

  if (screen.notes && screen.notes.length > 0) {
    for (const note of screen.notes) {
      lines.push(`note "${note.replace(/"/g, '\\"')}"`);
    }
  }

  return lines.join("\n");
}

export function serializeTapuxDsl(doc: TapuxDocument): string {
  const sections: string[] = [];
  sections.push(`flow "${doc.title.replace(/"/g, '\\"')}" preset:${doc.preset}`);

  for (const layout of doc.shared) {
    const dockSuffix = layout.dock ? ` (${layout.dock})` : "";
    const lines = [`@shared ${layout.id}${dockSuffix}`];
    for (const ctrl of layout.controls) {
      lines.push(`  ${serializeControl(ctrl)}`);
    }
    for (const rule of layout.rules) {
      if (rule.trigger === "back") lines.push(`  back -> ${formatActionSpec(rule)}`);
      else if (rule.trigger === "close") lines.push(`  close -> ${formatActionSpec(rule)}`);
    }
    sections.push(lines.join("\n"));
  }

  for (const screen of doc.screens) {
    sections.push(serializeScreenDsl(screen));
  }

  return sections.join("\n\n");
}
