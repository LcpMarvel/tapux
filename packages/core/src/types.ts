export type Preset = "mobile" | "desktop";

export type WorkspaceMode = "flow" | "play" | "look";

export type LookViewport = "responsive" | "desktop" | "mobile";

export type SurfaceKind = "page" | "modal" | "drawer" | "overlay";

export type DrawerPlacement = "right" | "left" | "bottom";

export type ControlType =
  | "heading"
  | "text"
  | "badge"
  | "divider"
  | "image"
  | "card"
  | "tile"
  | "list"
  | "item"
  | "button"
  | "input"
  | "textarea"
  | "select"
  | "radio"
  | "switch"
  | "checkbox"
  | "tabs"
  | "chips"
  | "table"
  | "searchbar"
  | "stepper"
  | "stat"
  | "progress"
  | "chart"
  | "upload"
  | "bubble"
  | "avatar"
  | "breadcrumb"
  | "empty"
  | "note";

export type ControlVariant = "primary" | "secondary" | "danger" | "ghost" | "link";
export type ControlTone = "default" | "muted" | "error" | "success" | "warning";

export interface ControlLayoutGroup {
  id: string;
  kind: "row" | "grid" | "split" | "bar";
  cols?: number;
  slot?: "left" | "right";
}

export interface ControlSectionGroup {
  id: string;
  title?: string;
  tone?: "default" | "muted" | "dashed";
}

export interface VisibleWhenExpr {
  field: string;
  op: "=" | "!=" | "~" | "truthy" | "falsy";
  value: string;
}

export interface ConditionExpr {
  combinator: "and" | "or";
  clauses: VisibleWhenExpr[];
}

export type FieldCondition = VisibleWhenExpr | ConditionExpr;

export type ActionStep =
  | { type: "navigate"; target: string; params?: Record<string, string> }
  | { type: "open"; kind: "modal" | "drawer" | "overlay"; target: string; placement?: DrawerPlacement; params?: Record<string, string> }
  | { type: "close"; all?: boolean }
  | { type: "state"; state: string; params?: Record<string, string> }
  | { type: "back" }
  | { type: "toast"; message: string };

export interface ActionBranch {
  condition: string;
  steps: ActionStep[];
  keep?: string[];
  reset?: string[];
}

export interface ActionSpec {
  steps: ActionStep[];
  branches?: ActionBranch[];
  keep?: string[];
  reset?: string[];
}

export type TriggerType = "click" | "submit" | "back" | "close" | "result" | "change";

export interface TransitionRule {
  id: string;
  trigger: TriggerType;
  controlId?: string;
  resultName?: string;
  condition?: string;
  steps: ActionStep[];
  branches?: ActionBranch[];
  keep?: string[];
  reset?: string[];
  label?: string;
}

export interface ControlSpec {
  id: string;
  explicitId?: boolean;
  type: ControlType;
  label: string;
  subtitle?: string;
  placeholder?: string;
  options?: string[];
  /** Table body rows (each row is pipe-delimited cells or string[]) */
  rows?: string[][];
  defaultValue?: string | boolean;
  variant?: ControlVariant;
  tone?: ControlTone;
  size?: "sm" | "md";
  /** Optional corner tag/badge on tile, card, item, or avatar controls (e.g. badge:"多" or badge:"已开启") */
  badge?: string;
  /** Numeric percentage 0..100 for `progress` controls */
  value?: number;
  /** Multi-select mode for `chips` filter controls */
  multi?: boolean;
  /** Low-fi wireframe chart variant for `chart` controls */
  chartType?: "line" | "bar" | "pie";
  /** Sender role for `bubble` chat message controls */
  role?: "user" | "ai";
  /** Sticky dock region (`top` header bar, `footer` action bar, or `bottom` tabbar) */
  dock?: "top" | "footer" | "bottom";
  required?: boolean;
  disabled?: boolean;
  height?: number;
  /** Optional visual card/panel section grouping multiple controls/rows/grids together */
  section?: ControlSectionGroup;
  /** Optional layout grouping for horizontal row, bar, grid, or desktop split panes */
  group?: ControlLayoutGroup;
  /** Declarative conditional visibility expression evaluated in Play (e.g. plan~"单册") */
  visibleWhen?: FieldCondition;
  /** Declarative conditional enable expression evaluated in Play (e.g. confirm_name="tapux-demo" && ack=on) */
  enabledWhen?: FieldCondition;
  /** Optional inline insertion anchor inside a variantOf (e.g. after:#sense1 or before:#pay) */
  after?: string;
  before?: string;
  action?: ActionSpec;
}

export interface SharedSlotRef {
  sharedId: string;
  beforeControlIndex: number;
}

export interface SharedLayoutSpec {
  id: string;
  dock?: "bottom" | "top";
  controls: ControlSpec[];
  rules: TransitionRule[];
}

export interface ScreenSpec {
  id: string;
  baseScreenId: string;
  stateName: string;
  title: string;
  kind?: SurfaceKind;
  placement?: DrawerPlacement;
  preset?: Preset;
  isEntry?: boolean;
  /** Non-submitting playback/passive state (does not require disable guard on trigger) */
  passive?: boolean;
  variantOf?: string;
  uses?: string[];
  sharedSlots?: SharedSlotRef[];
  controls: ControlSpec[];
  disable?: string[];
  enable?: string[];
  hide?: string[];
  rules: TransitionRule[];
  notes?: string[];
}

export type DiagnosticCode =
  | "MISSING_ENTRY"
  | "MULTIPLE_ENTRIES"
  | "DUPLICATE_SCREEN_ID"
  | "DUPLICATE_CONTROL_ID"
  | "BROKEN_TARGET"
  | "BROKEN_VARIANT_BASE"
  | "BROKEN_SHARED_REF"
  | "BROKEN_KEEP_REF"
  | "BROKEN_DISABLE_REF"
  | "BROKEN_CONDITION_REF"
  | "UNREACHABLE_SCREEN"
  | "PENDING_WITHOUT_FAILURE"
  | "PENDING_WITHOUT_SUCCESS"
  | "PENDING_WITHOUT_DISABLE"
  | "OVERLAY_WITHOUT_CLOSE"
  | "EXTERNAL_EDIT_ISSUE"
  | "PARSE_ERROR";

export type DiagnosticSeverity = "error" | "warning" | "info";

export interface Diagnostic {
  code: DiagnosticCode;
  severity: DiagnosticSeverity;
  message: string;
  screenId?: string;
  controlId?: string;
  target?: string;
}

export interface TapuxDocument {
  version: 1;
  title: string;
  preset: Preset;
  shared: SharedLayoutSpec[];
  screens: ScreenSpec[];
  externalIssues?: Diagnostic[];
}

export interface ResolvedControl extends ControlSpec {
  effectiveDisabled: boolean;
  sourceScreenId: string;
  inherited: boolean;
}

export interface ResolvedScreen {
  id: string;
  baseScreenId: string;
  stateName: string;
  title: string;
  kind: SurfaceKind;
  placement?: DrawerPlacement;
  preset: Preset;
  isEntry: boolean;
  passive?: boolean;
  variantOf?: string;
  uses: string[];
  controls: ResolvedControl[];
  disabledControlIds: string[];
  rules: TransitionRule[];
  resultRules: TransitionRule[];
  backRule?: TransitionRule;
  closeRule?: TransitionRule;
  isWaitingState: boolean;
  notes: string[];
  variants: string[];
}

export interface GraphEdge {
  id: string;
  fromScreenId: string;
  fromControlId?: string;
  toScreenId: string;
  trigger: TriggerType;
  resultName?: string;
  condition?: string;
  steps: ActionStep[];
  keep?: string[];
  reset?: string[];
  label: string;
  isClose?: boolean;
  isBack?: boolean;
}

export interface ResolvedGraph {
  document: TapuxDocument;
  entryScreenId?: string;
  screens: Map<string, ResolvedScreen>;
  screenOrder: string[];
  baseScreens: string[];
  variantsByBase: Map<string, string[]>;
  edges: GraphEdge[];
  diagnostics: Diagnostic[];
}

export interface ChecklistItem {
  id: string;
  category: "flow" | "overlay" | "waiting" | "failure" | "retry" | "success" | "back" | "branch" | "validation";
  text: string;
  screens: string[];
  triggerControlId?: string;
}

export interface AcceptanceChecklist {
  title: string;
  items: ChecklistItem[];
  warnings: Diagnostic[];
  markdown: string;
}

export interface UserContext {
  connected: boolean;
  file?: string;
  designFile?: string;
  hasDesignHtml?: boolean;
  mode: WorkspaceMode;
  lookViewport?: LookViewport;
  path: string;
  currentScreen?: string;
  activeOverlay?: string;
  activeOverlayKind?: SurfaceKind;
  activeState?: string;
  activeSurfaceId?: string;
  selectedScreen?: string;
  selectedControl?: {
    screenId: string;
    controlId: string;
    controlType: ControlType;
    label: string;
  };
  updatedAt: number;
}

export interface FrameBox {
  screenId: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ControlBox {
  screenId: string;
  controlId: string;
  controlType: ControlType;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SectionBox {
  screenId: string;
  sectionId: string;
  title?: string;
  tone?: "default" | "muted" | "dashed";
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutResult {
  frames: Map<string, FrameBox>;
  controls: Map<string, ControlBox>;
  sections: SectionBox[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number };
}

export interface TapuxFrameCustomData {
  version: 1;
  role: "screen";
  flowTitle?: string;
  flowPreset?: Preset;
  sharedLayouts?: SharedLayoutSpec[];
  screenId: string;
  baseScreenId: string;
  stateName: string;
  isEntry: boolean;
  screenSpec: ScreenSpec;
}

export interface TapuxControlCustomData {
  version: 1;
  role: "control";
  screenId: string;
  controlId: string;
  controlType: ControlType;
  label: string;
  subrole?: string;
}

export interface TapuxEdgeCustomData {
  version: 1;
  role: "edge";
  edgeId: string;
  fromScreenId: string;
  fromControlId?: string;
  fromControlIds?: string[];
  toScreenId: string;
  trigger: TriggerType;
  label: string;
  tier?: "primary" | "secondary";
  subrole?: string;
}

export type TapuxElementCustomData =
  | TapuxFrameCustomData
  | TapuxControlCustomData
  | TapuxEdgeCustomData;

export interface TapuxExcalidrawFile {
  type: "excalidraw";
  version: 2;
  source: string;
  elements: Record<string, any>[];
  appState: Record<string, any>;
  files: Record<string, any>;
}

export interface ScreenPatchUpdate {
  id: string;
  title?: string;
  kind?: SurfaceKind;
  placement?: DrawerPlacement | null;
  preset?: Preset;
  isEntry?: boolean;
  variantOf?: string | null;
  uses?: string[];
  disable?: string[];
  enable?: string[];
  hide?: string[];
  notes?: string[];
  controls?: ControlSpec[];
  upsertControls?: ControlSpec[];
  removeControls?: string[];
  rules?: TransitionRule[];
  upsertRules?: TransitionRule[];
  removeRules?: { trigger: TriggerType; controlId?: string; resultName?: string }[];
}

export interface TapuxPatch {
  title?: string;
  preset?: Preset;
  /** Mini-DSL containing only shared layouts and/or screens/variants to add or replace */
  dsl?: string;
  /** Structured partial updates on existing screens (e.g., changing modal -> drawer without rewriting controls) */
  updateScreens?: ScreenPatchUpdate[];
  /** Screen or variant IDs to remove */
  removeScreens?: string[];
  /** Shared layout IDs to remove */
  removeShared?: string[];
}

export interface PatchImpact {
  changed: string[];
  impacted: string[];
  removed: string[];
  untouched: string[];
}
