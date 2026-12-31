# TapUX

**A local-first, low-fidelity interactive prototyping workbench built for Coding Agents and developers.**

[![CI](https://github.com/LcpMarvel/tapux/actions/workflows/ci.yml/badge.svg)](https://github.com/LcpMarvel/tapux/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Runtime: Bun >=1.2](https://img.shields.io/badge/Bun-%3E%3D1.2-black.svg)](https://bun.sh)
[![Protocol: MCP](https://img.shields.io/badge/Protocol-MCP-6d28d9.svg)](https://modelcontextprotocol.io)

**English** · [简体中文](./README.zh-CN.md)

---

TapUX closes the specification loop between Coding Agents and humans before production code is written. An agent generates a single-file `.tapux` flow using a compact declarative DSL; you inspect the entire journey in **Flow**, click through states and edge cases in **Play**, preview a single-page high-fidelity visual sheet (`*.design.html`) in **Look**, and ask the agent in your existing conversation to refine logic or styling. TapUX hot-reloads in place while keeping **Play**, **Look**, a **zero-dependency offline HTML prototype**, and an **auto-generated Markdown acceptance checklist** permanently in sync.

```mermaid
flowchart LR
  A["Coding Agent<br/>tapux_write (DSL / Patch / Look)"] --> B[".tapux Flow + .design.html"]
  B --> C["Flow Canvas<br/>Full Map & Diff Rings"]
  B --> D["Play Runtime<br/>Click, Validate & Simulate"]
  B --> G["Look Visual Sheet<br/>1:1 Hero Screens + CSS Tokens"]
  D -->|"“Change this error copy”<br/>tapux_read(context)"| A
  G -->|"Refine look & feel"| A
  B --> E["Offline HTML Prototype<br/>Desktop & 390px Mobile"]
  B --> F["Acceptance Checklist<br/>tapux_read(checks)"]
```

- **License**: [MIT](./LICENSE) — 100% open source, free to run locally and self-distribute.
- **Privacy & Security**: Zero cloud telemetry. MCP `context` reports only your active screen/overlay position and never transmits typed form values. See [SECURITY.md](./SECURITY.md).
- **Live Static Demos**: Generated from real `.tapux` flows via `bun run build:demo` (and deployable to GitHub Pages at `https://lcpmarvel.github.io/tapux/`).

---

## Why TapUX

Most prototype tools force a choice between static diagrams that go stale and heavy UI mockups that agents cannot cheaply author or diff. TapUX is designed from the ground up around **declarative state semantics**:

| Capability | What It Gives You |
| --- | --- |
| **Flow · Full-Map Canvas** | Excalidraw-native frames for pages, modals, drawers, and overlays. Primary flows run horizontally; per-screen states (`variantOf`) stack vertically. Includes per-column collapse, `⌘K` quick jump, click-to-highlight rules/edges, green Agent diff rings, and viewport/selection preservation on hot reload. |
| **Play · Interactive Runtime** | 30 high-frequency wireframe controls and structured layouts (`section`, `bar`, `row`, `grid`, `split`, `footer`), live `enabledWhen` & `required` validation, selected-item `with` params & automatic table-row binding (`{{var \| fallback}}`), record-scoped form isolation across records, and multi-branch `on ... when` & async `result` simulation. |
| **Look · Single-Page Visual Direction** | Bridges low-fi UX and production code via a companion `<name>.design.html` single-page sheet: 1:1 high-fidelity Hero Screens on top plus `:root` CSS design tokens and component states (`pending` / `error`) below, rendered inside an isolated iframe (`sandbox="allow-scripts"` without `allow-same-origin`) with scroll-preserving hot reload. |
| **Rule-Driven Acceptance Checklist** | Every write runs deterministic static checks (missing entry, broken targets, waiting states without failure exits or un-disabled submit controls, mixed `&&`/`\|\|` expressions) and derives semantic-ID checklists covering both rejection and happy paths—ready for agent handoff via `tapux_read(mode="checks")`. |
| **Zero-Dependency Offline HTML** | One-click single-file HTML export with no CDN and no server required. Responsive across desktop and 390px mobile screens, complete with interactive state simulation and a checkable acceptance drawer. |
| **Fail-Closed Local MCP & Bridge** | Disconnected caches never overwrite files across projects; broken DSL or non-TapUX files abort before writing and preserve original bytes; CLI `init` refuses to clobber existing files; desktop mode disables `/ui/*` HTTP routes and web preview enforces same-origin + session token auth. |

---

## Quick Start

### Option 1: Run from Source (Recommended for Beta — macOS / Linux / Windows)

Prerequisites: [Bun](https://bun.sh) `>= 1.2` and Node.js `>= 20`.

```bash
git clone https://github.com/LcpMarvel/tapux.git
cd tapux
bun install

# Start the browser workbench + local MCP live bridge (cross-platform)
bun run build:web
bun run scripts/serve-web.ts

# Or launch the native Electrobun desktop app (macOS)
bun run dev
```

### Option 2: Build & Connect the Standalone MCP Binary

TapUX compiles a self-contained `tapux-mcp` CLI binary with no runtime Bun dependency and supports one-click configuration for **Claude Code**, **Codex**, **Cursor**, and **Antigravity**:

```bash
# Build standalone native binary -> dist/bin/tapux-mcp
bun run build:mcp

# Inspect generated client configuration snippets
dist/bin/tapux-mcp setup

# Write MCP config for a client (preserves existing config and saves a .tapux.bak backup)
dist/bin/tapux-mcp install codex      # claude | codex | cursor | antigravity | all

# Scaffold a sample .tapux file (refuses to overwrite existing files)
dist/bin/tapux-mcp init design/my-flow.tapux

# Run static checks & print the acceptance checklist from the CLI
dist/bin/tapux-mcp check design/my-flow.tapux

# Export a zero-dependency offline HTML prototype
dist/bin/tapux-mcp export design/my-flow.tapux
```

### Option 3: macOS App via Homebrew or GitHub Releases (Once Tagged)

TapUX is distributed as an open-source app without a paid Apple Developer ID certificate. Once a release tag (e.g. `v0.1.0`) is published:

**Homebrew Cask** (see [packaging/homebrew/README.md](./packaging/homebrew/README.md)):

```bash
brew tap LcpMarvel/tapux
brew install --cask tapux
# Unsigned open-source build: remove macOS quarantine flag before first launch
xattr -cr /Applications/TapUX.app
```

**Manual `.dmg` Download**:
1. Download `TapUX-<version>-macos-arm64.dmg` from [GitHub Releases](https://github.com/LcpMarvel/tapux/releases) and drag `TapUX.app` to `Applications`.
2. Clear the browser download quarantine attribute once before opening:
   ```bash
   xattr -cr /Applications/TapUX.app
   ```

---

## MCP Tool Reference

`tapux-mcp` exposes 4 focused tools designed for minimal token overhead (~2,004 avg tokens across 11 benchmark flows):

| Tool | Purpose |
| --- | --- |
| `tapux_guide` | Returns the concise DSL specification, control catalog, `enabledWhen` / `required` rules, parameter-passing examples, and `Look` visual sheet guidelines. |
| `tapux_read` | Reads `overview` (graph summary + Look status), `screens` (targeted screen DSL), `context` (the user's active Flow/Play/Look position for *"change this"* prompts), `checks` (Markdown acceptance checklist), or `look` (companion `<name>.design.html`). |
| `tapux_write` | Creates a full flow (`mode="dsl"`), applies incremental edits (`mode="patch"`), or writes the companion single-page visual design sheet (`mode="look"`). Runs fail-closed validation and notifies the open workbench for live reload. |
| `tapux_shot` | Renders a specific screen/state, full-flow overview, or `view="look"` visual sheet as PNG (with clean SVG fallback when no local rasterizer is installed). |

---

## DSL at a Glance

### Conditional Enable, Required Validation & Async Recovery

```text
flow "Delete Workspace" preset:desktop

# settings (entry) "Workspace Settings"
heading "Danger Zone"
button#delete_btn "Delete Workspace" danger -> modal confirm_delete

# confirm_delete (modal) "Confirm Workspace Deletion"
back -> close
input#confirm_name "Workspace Name" placeholder:"tapux-demo" required
checkbox#ack "I understand this action cannot be undone"
button#confirm "Delete Permanently" danger enabledWhen:confirm_name="tapux-demo" && ack=on -> state pending

# confirm_delete:pending (variantOf: confirm_delete)
disable confirm, confirm_name, ack
text "Cleaning up workspace resources..." tone:muted
result failure -> state error keep confirm_delete.confirm_name
result success -> close + navigate deleted

# confirm_delete:error (variantOf: confirm_delete)
text "Deletion failed: active background jobs still running" tone:error
button#confirm "Retry Delete" danger -> state pending

# deleted "Workspace Removed"
heading "Workspace has been deleted"
back -> settings
```

### Selected-Item Parameters & Table Row Binding

```text
tile#item_a "Frost" "17 strokes" -> navigate detail with word="Frost", note="Winter ice crystals"

# detail "Entry · {{word | Default}}"
heading "{{word | Default}}"
text "{{note | Select an item from the grid}}"
```

Clicking a row in a `table` automatically binds each column header (and `col1`, `col2`, ...) so drawers and detail screens interpolate `{{Order ID | #1042}}` cleanly and reset record-scoped inputs whenever you switch to another row.

---

## Development, Verification & Releases

```bash
# 1. Unit, runtime, security bridge & MCP stdio tests (30 tests, 456 assertions)
bun test

# 2. End-to-end PRD acceptance workflow (generate -> 2 conversational patches -> handoff)
bun run eval:e2e

# 3. 11-flow benchmark suite (0 overlaps, <4 ms max layout render, ~2k avg MCP tokens)
bun run bench

# 4. Build all 5 zero-dependency live HTML showcase demos (dist/pages/)
bun run build:demo

# 5. Build ad-hoc signed macOS DMG + ZIP + SHA256SUMS + Homebrew Cask locally
TAPUX_CREATE_DMG=1 bun run release:macos -- --stable
```

### Automated Workflows (GitHub Actions)

- **CI** ([.github/workflows/ci.yml](./.github/workflows/ci.yml)): Runs `bun test`, `eval:e2e`, `bench`, `build:web`, `build:mcp`, and `build:demo` on `ubuntu-latest` and `macos-15` for every push and PR.
- **Interactive Demo Pages** ([.github/workflows/pages.yml](./.github/workflows/pages.yml)): Publishes the 5 live clickable prototypes to GitHub Pages on push to `main` / `master` (enable under **Settings → Pages → Source: GitHub Actions**).
- **Zero-Cost macOS Release** ([.github/workflows/release.yml](./.github/workflows/release.yml)): Pushing a tag (`git tag v0.1.0 && git push origin v0.1.0`) builds ad-hoc signed `TapUX.app` (`.dmg` + `.zip`), standalone `tapux-mcp`, `SHA256SUMS.txt`, and an updated `tapux.rb` Cask on `macos-15`, smoke-tests both binaries, and publishes a GitHub Release.

---

## Repository Layout

```text
packages/
  core/        # Pure TypeScript engine: DSL, variantOf resolver, static checker, checklist,
               # CJK-aware layout, Excalidraw codec, Play runtime, SVG renderer, HTML exporter
  mcp/         # tapux-mcp stdio server, fail-closed write guards, bridge client & agent installer
src/
  shared/      # Typed Bun <-> WebView RPC definitions
  bun/         # Desktop host: window lifecycle, file watcher, macOS associations, auth bridge
  mainview/    # React + Excalidraw workbench UI (Flow, Play, Checklist, QuickJump, MCP Setup)
packaging/     # Homebrew Cask template and distribution guide
scripts/       # eval-e2e.ts, bench.ts, serve-web.ts, build-demo-pages.ts, release-macos.ts
.github/       # CI, GitHub Pages, and macOS Release workflows
```

---

## Contributing & License

Contributions, bug reports, and benchmark flows are welcome—see [CONTRIBUTING.md](./CONTRIBUTING.md) and [SECURITY.md](./SECURITY.md).

Released under the [MIT License](./LICENSE).
