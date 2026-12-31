import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { SUBSCRIPTION_UPGRADE_DSL } from "../../core/src/index.ts";
import { createTapuxHandlers } from "../src/server.ts";
import { saveFallbackContext } from "../src/bridge.ts";
import {
  getAgentSetupSnippets,
  getClientConfigPath,
  getTapuxMcpCommand,
  installAgentMcpConfig,
  isAgentClientConfigured,
} from "../src/setup.ts";
import { TapuxDesktopHost } from "../../../src/bun/bridge-server.ts";

describe("TapUX MCP Server & Tools", () => {
  let workDir: string;
  let stateDir: string;
  const origStateDir = process.env.TAPUX_STATE_DIR;

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), "tapux-mcp-work-"));
    stateDir = mkdtempSync(join(tmpdir(), "tapux-mcp-state-"));
    process.env.TAPUX_STATE_DIR = stateDir;
  });

  afterAll(() => {
    if (origStateDir === undefined) delete process.env.TAPUX_STATE_DIR;
    else process.env.TAPUX_STATE_DIR = origStateDir;
    rmSync(workDir, { recursive: true, force: true });
    rmSync(stateDir, { recursive: true, force: true });
  });

  test("4 tools end-to-end: guide -> write(dsl) -> read(overview/screens/context/checks) -> write(patch) -> shot(png)", async () => {
    const handlers = createTapuxHandlers({ cwd: workDir });

    // 1. Guide
    const guide = await handlers.guide();
    expect(guide.text).toContain("variantOf");
    expect(guide.text).toContain("result failure");

    // 2. Write initial modal version from scratch
    const fileRel = "design/sub.tapux";
    const modalDsl = SUBSCRIPTION_UPGRADE_DSL
      .replace("drawer right confirm", "modal confirm")
      .replace("(drawer right)", "(modal)")
      .replace(" keep upgrade.plan", "");

    const w1 = await handlers.write({ file: fileRel, mode: "dsl", dsl: modalDsl, openInApp: false });
    const w1Data = w1.data as any;
    expect(w1Data.ok).toBe(true);
    expect(w1Data.layoutOk).toBe(true);
    expect(w1Data.checksCount).toBe(6);

    // 3. Simulate user opening confirm:error in Play and saying "这里改成右侧抽屉，失败后保留套餐"
    saveFallbackContext({
      connected: false,
      file: w1Data.file,
      mode: "play",
      path: "upgrade → confirm → error",
      currentScreen: "upgrade",
      activeOverlay: "confirm",
      activeOverlayKind: "modal",
      activeState: "error",
      activeSurfaceId: "confirm:error",
      updatedAt: Date.now(),
    });

    const ctxRes = await handlers.read({ mode: "context" });
    const ctxData = ctxRes.data as any;
    expect(ctxData.path).toBe("upgrade → confirm → error");
    expect(ctxData.activeOverlay).toBe("confirm");
    expect(ctxData.activeState).toBe("error");

    // 4. Patch round 1: modal -> right drawer
    const w2 = await handlers.write({
      mode: "patch",
      patch: { updateScreens: [{ id: "confirm", kind: "drawer", placement: "right" }] },
      openInApp: false,
    });
    const w2Data = w2.data as any;
    expect(w2Data.ok).toBe(true);
    expect(w2Data.changed).toEqual(["confirm"]);
    expect(w2Data.impacted).toContain("confirm:pending");
    expect(w2Data.impacted).toContain("confirm:error");
    expect(w2Data.untouched).toEqual(["success"]);

    // 5. Patch round 2: keep upgrade.plan on failure via mini-DSL patch
    const w3 = await handlers.write({
      mode: "patch",
      dsl: `# confirm:pending (variantOf: confirm)
disable pay
text "正在处理支付，请勿重复点击..." tone:muted
result failure -> state error keep upgrade.plan
result success -> close + navigate success`,
      openInApp: false,
    });
    const w3Data = w3.data as any;
    expect(w3Data.ok).toBe(true);
    expect(w3Data.changed).toEqual(["confirm:pending"]);
    expect(w3Data.untouched).toContain("success");
    expect(w3Data.untouched).toContain("upgrade");

    // 6. Read overview, screens, checks
    const ov = await handlers.read({ mode: "overview" });
    expect(ov.text).toContain("drawer right");
    expect(ov.text).toContain("upgrade");

    const sc = await handlers.read({ mode: "screens", screens: ["confirm", "confirm:error"] });
    expect(sc.text).toContain("# confirm (drawer right)");
    expect(sc.text).toContain("# confirm:error");

    const checks = await handlers.read({ mode: "checks" });
    expect(checks.text).toContain("右侧抽屉");
    expect(checks.text).toContain("年付");

    // 7. Screenshot on demand (PNG when rasterizer exists, clean SVG fallback otherwise)
    const shot = await handlers.shot({ screen: "confirm", state: "error", format: "png" });
    expect(["image/png", "image/svg+xml"]).toContain(shot.mimeType ?? "");
    expect(shot.imageBase64 && shot.imageBase64.length > 500).toBe(true);
  });

  test("Real MCP stdio server protocol exposes all 4 tools cleanly", async () => {
    const cliPath = join(import.meta.dir, "../src/cli.ts");
    const transport = new StdioClientTransport({
      command: "bun",
      args: ["run", cliPath],
      cwd: workDir,
      env: { ...process.env, TAPUX_STATE_DIR: stateDir } as Record<string, string>,
    });

    const client = new Client({ name: "tapux-test-client", version: "0.1.0" });
    await client.connect(transport);

    try {
      const tools = await client.listTools();
      const names = tools.tools.map((t) => t.name).sort();
      expect(names).toEqual(["tapux_guide", "tapux_read", "tapux_shot", "tapux_write"]);

      const guideCall = await client.callTool({ name: "tapux_guide", arguments: {} });
      const firstBlock = (guideCall.content as any[])[0];
      expect(firstBlock.type).toBe("text");
      expect(firstBlock.text).toContain("TapUX DSL");

      const checksCall = await client.callTool({
        name: "tapux_read",
        arguments: { mode: "checks", file: "design/sub.tapux" },
      });
      const checkText = (checksCall.content as any[])[0].text;
      expect(checkText).toContain("验收清单");
      expect(checkText).toContain("右侧抽屉");
    } finally {
      await client.close();
    }
  });

  test("P2 Agent MCP 1-click installer preserves existing JSON/TOML configs, creates backups, and prefers standalone binary", () => {
    const fakeHome = mkdtempSync(join(tmpdir(), "tapux-fake-home-"));
    const fakeRepo = mkdtempSync(join(tmpdir(), "tapux-fake-repo-"));
    try {
      // Seed pre-existing configs to verify preservation + backup
      writeFileSync(
        join(fakeHome, ".claude.json"),
        JSON.stringify({ theme: "dark", mcpServers: { other: { command: "echo" } } }, null, 2),
        "utf8",
      );
      mkdirSync(join(fakeHome, ".codex"), { recursive: true });
      writeFileSync(
        join(fakeHome, ".codex", "config.toml"),
        'model = "o3"\n\n[mcp_servers.other]\ncommand = "foo"\n',
        "utf8",
      );

      // Before binary exists: falls back to bun run ONLY if cli.ts exists
      mkdirSync(join(fakeRepo, "packages/mcp/src"), { recursive: true });
      writeFileSync(join(fakeRepo, "packages/mcp/src/cli.ts"), "// dev cli\n", "utf8");
      const devCmd = getTapuxMcpCommand(fakeRepo, fakeHome);
      expect(devCmd.available).toBe(true);
      expect(devCmd.isBinary).toBe(false);
      expect(devCmd.command).toBe("bun");

      // Create simulated standalone binary at dist/bin/tapux-mcp
      mkdirSync(join(fakeRepo, "dist/bin"), { recursive: true });
      const fakeBin = join(fakeRepo, "dist/bin/tapux-mcp");
      writeFileSync(fakeBin, "#!/bin/sh\n", "utf8");
      const binCmd = getTapuxMcpCommand(fakeRepo, fakeHome);
      expect(binCmd.isBinary).toBe(true);
      expect(binCmd.command).toBe(fakeBin);
      expect(binCmd.args).toEqual([]);

      // Install across all 4 clients inside isolated fakeHome
      for (const client of ["claude", "codex", "cursor", "antigravity"] as const) {
        expect(isAgentClientConfigured(client, fakeHome)).toBe(false);
        const res = installAgentMcpConfig(client, fakeRepo, fakeHome);
        expect(res.ok).toBe(true);
        expect(isAgentClientConfigured(client, fakeHome)).toBe(true);
      }

      // Verify Claude preserved existing keys & created backup
      const claudeCfg = JSON.parse(readFileSync(getClientConfigPath("claude", fakeHome), "utf8"));
      expect(claudeCfg.theme).toBe("dark");
      expect(claudeCfg.mcpServers.other.command).toBe("echo");
      expect(claudeCfg.mcpServers.tapux.command).toBe(fakeBin);
      expect(existsSync(`${getClientConfigPath("claude", fakeHome)}.tapux.bak`)).toBe(true);

      // Verify Codex preserved existing TOML keys and idempotent re-install does not duplicate section
      const codexPath = getClientConfigPath("codex", fakeHome);
      const codexBefore = readFileSync(codexPath, "utf8");
      expect(codexBefore).toContain('model = "o3"');
      expect(codexBefore).toContain("[mcp_servers.other]");
      expect(codexBefore).toContain("[mcp_servers.tapux]");
      installAgentMcpConfig("codex", fakeRepo, fakeHome);
      const codexAfter = readFileSync(codexPath, "utf8");
      expect(codexAfter.match(/\[mcp_servers\.tapux\]/g)?.length).toBe(1);

      // Verify snippets reflect installed + usingBinary
      const snippets = getAgentSetupSnippets(fakeRepo, fakeHome);
      expect(snippets.length).toBe(4);
      expect(snippets.every((s) => s.installed && s.usingBinary)).toBe(true);
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
      rmSync(fakeRepo, { recursive: true, force: true });
    }
  });

  test("P0-1: MCP refuses cross-project disconnected overwrite and preserves original files byte-for-byte on broken DSL or non-TapUX target", async () => {
    const projectA = mkdtempSync(join(tmpdir(), "tapux-p0-projA-"));
    const projectB = mkdtempSync(join(tmpdir(), "tapux-p0-projB-"));
    const isoState = mkdtempSync(join(tmpdir(), "tapux-p0-state-"));
    const prev = process.env.TAPUX_STATE_DIR;
    process.env.TAPUX_STATE_DIR = isoState;

    try {
      const handlersA = createTapuxHandlers({ cwd: projectA });
      const handlersB = createTapuxHandlers({ cwd: projectB });

      // Seed project A (5 screens) and project B (5 screens)
      const wA = await handlersA.write({
        file: "design/a.tapux",
        mode: "dsl",
        dsl: SUBSCRIPTION_UPGRADE_DSL,
        openInApp: false,
      });
      expect((wA.data as any).ok).toBe(true);
      const fileA = (wA.data as any).file as string;
      const bytesA = readFileSync(fileA);

      const wB = await handlersB.write({
        file: "design/b.tapux",
        mode: "dsl",
        dsl: SUBSCRIPTION_UPGRADE_DSL,
        openInApp: false,
      });
      expect((wB.data as any).ok).toBe(true);
      const fileB = (wB.data as any).file as string;
      const bytesB = readFileSync(fileB);

      // Simulate closed app whose disconnected fallback cache still points to project A
      saveFallbackContext({
        connected: false,
        file: fileA,
        mode: "flow",
        path: "upgrade",
        currentScreen: "upgrade",
        updatedAt: Date.now(),
      });

      // 0. Context from project B must NOT report contradictory project A file alongside project B screens
      const ctxB = await handlersB.read({ mode: "context" });
      const ctxBData = ctxB.data as any;
      expect(ctxBData.connected).toBe(false);
      expect(ctxBData.file).toBe(fileB);
      expect(ctxBData.staleForeignContext?.file).toBe(fileA);
      expect(ctxBData.path).toBe("");

      // 1. Omitting `file` from project B must NEVER overwrite project A (or project B)
      const badCreate = await handlersB.write({
        mode: "dsl",
        dsl: `flow "B的新流程" preset:mobile\n# home (entry) "首页"\nheading "Hello"`,
        openInApp: false,
      });
      expect((badCreate.data as any).ok).toBe(false);
      expect(readFileSync(fileA).equals(bytesA)).toBe(true);
      expect(readFileSync(fileB).equals(bytesB)).toBe(true);

      // 2. Writing broken DSL (no `# screen` header -> 0 screens + MISSING_ENTRY) to explicit fileB must reject & preserve B byte-for-byte
      const brokenDslRes = await handlersB.write({
        file: "design/b.tapux",
        mode: "dsl",
        dsl: `flow "坏稿件" preset:mobile\nbutton#only "孤立按钮"`,
        openInApp: false,
      });
      expect((brokenDslRes.data as any).ok).toBe(false);
      expect((brokenDslRes.data as any).preservedOriginal).toBe(true);
      expect(readFileSync(fileB).equals(bytesB)).toBe(true);

      // 3. Writing onto a non-TapUX JSON file must reject & preserve original file byte-for-byte
      const nonTapuxPath = join(projectB, "design/other.tapux");
      const rawOther = JSON.stringify({ arbitrary: true }, null, 2);
      writeFileSync(nonTapuxPath, rawOther, "utf8");
      const nonTapuxRes = await handlersB.write({
        file: "design/other.tapux",
        mode: "dsl",
        dsl: SUBSCRIPTION_UPGRADE_DSL,
        openInApp: false,
      });
      expect((nonTapuxRes.data as any).ok).toBe(false);
      expect(readFileSync(nonTapuxPath, "utf8")).toBe(rawOther);

      // 4. Draft with design warning only (missing result failure) is still allowed to save
      const draftNoFailure = SUBSCRIPTION_UPGRADE_DSL.split("\n")
        .filter((l) => !l.includes("result failure"))
        .join("\n");
      const draftRes = await handlersB.write({
        file: "design/b.tapux",
        mode: "dsl",
        dsl: draftNoFailure,
        openInApp: false,
      });
      expect((draftRes.data as any).ok).toBe(true);
      expect((draftRes.data as any).diagnostics.some((d: any) => d.code === "PENDING_WITHOUT_FAILURE")).toBe(true);
    } finally {
      if (prev === undefined) delete process.env.TAPUX_STATE_DIR;
      else process.env.TAPUX_STATE_DIR = prev;
      rmSync(projectA, { recursive: true, force: true });
      rmSync(projectB, { recursive: true, force: true });
      rmSync(isoState, { recursive: true, force: true });
    }
  });

  test("P0-2: Desktop bridge disables /ui/* & wildcard CORS; Web preview enforces UI token, same-origin, file root & blocks /ui/install-mcp", async () => {
    const wsDir = mkdtempSync(join(tmpdir(), "tapux-p0-bridge-ws-"));
    const outsideDir = mkdtempSync(join(tmpdir(), "tapux-p0-bridge-out-"));
    const isoState = mkdtempSync(join(tmpdir(), "tapux-p0-bridge-state-"));
    const prev = process.env.TAPUX_STATE_DIR;
    process.env.TAPUX_STATE_DIR = isoState;

    let desktopHost: TapuxDesktopHost | null = null;
    let webHost: TapuxDesktopHost | null = null;
    try {
      // 1. Desktop mode (enableUiRoutes: false)
      desktopHost = new TapuxDesktopHost(
        wsDir,
        {
          onFlowUpdated: () => {},
          onMcpActivity: () => {},
          onCaptureScreenshot: () => {},
        },
        { enableUiRoutes: false },
      );
      const dPort = desktopHost.start(0);
      desktopHost.loadSample("01-subscription-upgrade");

      const dUiBoot = await fetch(`http://127.0.0.1:${dPort}/ui/bootstrap`);
      expect(dUiBoot.status).toBe(404);
      expect(dUiBoot.headers.get("access-control-allow-origin")).toBeNull();

      const dInstall = await fetch(`http://127.0.0.1:${dPort}/ui/install-mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ client: "codex" }),
      });
      expect(dInstall.status).toBe(404);

      const dOpt = await fetch(`http://127.0.0.1:${dPort}/api/context`, { method: "OPTIONS" });
      expect(dOpt.status).toBe(403);
      expect(dOpt.headers.get("access-control-allow-origin")).toBeNull();

      const dUnauthApi = await fetch(`http://127.0.0.1:${dPort}/api/context`);
      expect(dUnauthApi.status).toBe(401);

      desktopHost.stop();
      desktopHost = null;

      // 2. Web preview mode (enableUiRoutes: true)
      webHost = new TapuxDesktopHost(
        wsDir,
        { onFlowUpdated: () => {}, onMcpActivity: () => {} },
        { enableUiRoutes: true },
      );
      const wPort = webHost.start(0);
      const sampleFlow = webHost.loadSample("01-subscription-upgrade");
      const uiToken = webHost.getUiToken();

      // Missing token -> 401
      const noTok = await fetch(`http://127.0.0.1:${wPort}/ui/bootstrap`);
      expect(noTok.status).toBe(401);
      expect(noTok.headers.get("access-control-allow-origin")).toBeNull();

      // Cross-origin request even with token -> 403
      const evilOrigin = await fetch(`http://127.0.0.1:${wPort}/ui/bootstrap`, {
        headers: {
          "x-tapux-ui-token": uiToken,
          origin: "https://evil.example",
        },
      });
      expect(evilOrigin.status).toBe(403);

      // /ui/install-mcp removed completely -> 404
      const webInstall = await fetch(`http://127.0.0.1:${wPort}/ui/install-mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-tapux-ui-token": uiToken },
        body: JSON.stringify({ client: "codex" }),
      });
      expect(webInstall.status).toBe(404);

      // /ui/open-file outside workspace design/ -> 403
      const outsideTapux = join(outsideDir, "secret.tapux");
      writeFileSync(outsideTapux, readFileSync(sampleFlow.filePath, "utf8"), "utf8");
      const badOpen = await fetch(`http://127.0.0.1:${wPort}/ui/open-file`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-tapux-ui-token": uiToken },
        body: JSON.stringify({ filePath: outsideTapux }),
      });
      expect(badOpen.status).toBe(403);

      // Valid same-origin + token bootstrap & in-workspace open -> 200
      const goodBoot = await fetch(`http://127.0.0.1:${wPort}/ui/bootstrap`, {
        headers: { "x-tapux-ui-token": uiToken },
      });
      expect(goodBoot.status).toBe(200);
      const goodOpen = await fetch(`http://127.0.0.1:${wPort}/ui/open-file`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-tapux-ui-token": uiToken },
        body: JSON.stringify({ filePath: sampleFlow.filePath }),
      });
      expect(goodOpen.status).toBe(200);
    } finally {
      desktopHost?.stop();
      webHost?.stop();
      if (prev === undefined) delete process.env.TAPUX_STATE_DIR;
      else process.env.TAPUX_STATE_DIR = prev;
      rmSync(wsDir, { recursive: true, force: true });
      rmSync(outsideDir, { recursive: true, force: true });
      rmSync(isoState, { recursive: true, force: true });
    }
  });

  test("P0-3: Packaged Electrobun .app resolves Contents/Resources/app/bin/tapux-mcp and refuses to write invalid paths when missing", () => {
    const fakeHome = mkdtempSync(join(tmpdir(), "tapux-p0-app-home-"));
    const fakeBundle = mkdtempSync(join(tmpdir(), "tapux-p0-app-bundle-"));
    try {
      const macosDir = join(fakeBundle, "TapUX.app/Contents/MacOS");
      const resBinDir = join(fakeBundle, "TapUX.app/Contents/Resources/app/bin");
      mkdirSync(macosDir, { recursive: true });
      mkdirSync(resBinDir, { recursive: true });
      const fakeBunExec = join(macosDir, "bun");
      const bundledMcpBin = join(resBinDir, "tapux-mcp");
      writeFileSync(fakeBunExec, "#!/bin/sh\n", "utf8");
      writeFileSync(bundledMcpBin, "#!/bin/sh\n", "utf8");

      // Simulate packaged app running with cwd=Contents/MacOS and NO source packages/mcp/src/cli.ts
      const resolved = getTapuxMcpCommand(macosDir, fakeHome, fakeBunExec);
      expect(resolved.available).toBe(true);
      expect(resolved.isBinary).toBe(true);
      expect(resolved.command).toBe(bundledMcpBin);
      expect(resolved.args).toEqual([]);

      const installOk = installAgentMcpConfig("codex", macosDir, fakeHome, fakeBunExec);
      expect(installOk.ok).toBe(true);
      const codexContent = readFileSync(getClientConfigPath("codex", fakeHome), "utf8");
      expect(codexContent).toContain(bundledMcpBin);
      expect(codexContent).not.toContain("cli.ts");

      // When NEITHER binary NOR cli.ts exists, fail closed and DO NOT write invalid config
      const emptyRoot = mkdtempSync(join(tmpdir(), "tapux-p0-empty-root-"));
      const emptyHome = mkdtempSync(join(tmpdir(), "tapux-p0-empty-home-"));
      try {
        const missing = getTapuxMcpCommand(emptyRoot, emptyHome, join(emptyRoot, "bun"));
        expect(missing.available).toBe(false);
        const failRes = installAgentMcpConfig("codex", emptyRoot, emptyHome, join(emptyRoot, "bun"));
        expect(failRes.ok).toBe(false);
        expect(existsSync(getClientConfigPath("codex", emptyHome))).toBe(false);
      } finally {
        rmSync(emptyRoot, { recursive: true, force: true });
        rmSync(emptyHome, { recursive: true, force: true });
      }
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
      rmSync(fakeBundle, { recursive: true, force: true });
    }
  });

  test("Audit regression: tapux_guide example block writes verbatim with ZERO diagnostics and clean titles", async () => {
    const guideWork = mkdtempSync(join(tmpdir(), "tapux-guide-reg-"));
    try {
      const handlers = createTapuxHandlers({ cwd: guideWork });
      const guide = await handlers.guide();
      const match = guide.text.match(/```text\n([\s\S]*?)\n```/);
      expect(match).toBeTruthy();
      const exampleDsl = match![1];

      const w = await handlers.write({
        file: "design/guide-sample.tapux",
        mode: "dsl",
        dsl: exampleDsl,
        openInApp: false,
      });
      const data = w.data as any;
      expect(data.ok).toBe(true);
      expect(data.diagnostics).toEqual([]);
      expect(data.checksCount).toBe(6);

      const ov = await handlers.read({ mode: "overview", file: "design/guide-sample.tapux" });
      expect(ov.text).toContain('"升级套餐"');
      expect(ov.text).not.toContain("entry marks flow entry");
    } finally {
      rmSync(guideWork, { recursive: true, force: true });
    }
  });

  test("Round 2: CLI init refuses to overwrite existing files, release-named binary self-discovers, and mixed &&/|| DSL is rejected safely", async () => {
    const cliPath = join(import.meta.dir, "../src/cli.ts");
    const initDir = mkdtempSync(join(tmpdir(), "tapux-init-guard-"));
    const fakeHome = mkdtempSync(join(tmpdir(), "tapux-relbin-home-"));
    const fakeReleaseDir = mkdtempSync(join(tmpdir(), "tapux-relbin-dir-"));

    try {
      // 1. First `init` creates design/subscription-upgrade.tapux (exit 0)
      const init1 = Bun.spawnSync(["bun", "run", cliPath, "init"], { cwd: initDir });
      expect(init1.exitCode).toBe(0);
      const defaultPath = join(initDir, "design/subscription-upgrade.tapux");
      expect(existsSync(defaultPath)).toBe(true);

      // Modify file with user edits and verify second `init` refuses to overwrite (exit 1, byte-for-byte intact)
      const userCustom = readFileSync(defaultPath, "utf8").replace("订阅升级流程", "用户自定义流程-不可覆盖");
      writeFileSync(defaultPath, userCustom, "utf8");
      const customBytes = readFileSync(defaultPath);

      const init2 = Bun.spawnSync(["bun", "run", cliPath, "init"], { cwd: initDir });
      expect(init2.exitCode).toBe(1);
      expect(readFileSync(defaultPath).equals(customBytes)).toBe(true);

      const initExplicit = Bun.spawnSync(["bun", "run", cliPath, "init", "design/subscription-upgrade.tapux"], { cwd: initDir });
      expect(initExplicit.exitCode).toBe(1);
      expect(readFileSync(defaultPath).equals(customBytes)).toBe(true);

      // 2. Release-named standalone binary (`tapux-mcp-0.1.0-macos-arm64`) resolves directly to itself
      const releaseBin = join(fakeReleaseDir, "tapux-mcp-0.1.0-macos-arm64");
      writeFileSync(releaseBin, "#!/bin/sh\n", "utf8");
      const resolved = getTapuxMcpCommand(fakeReleaseDir, fakeHome, releaseBin);
      expect(resolved.available).toBe(true);
      expect(resolved.isBinary).toBe(true);
      expect(resolved.command).toBe(releaseBin);
      expect(resolved.args).toEqual([]);

      const installRes = installAgentMcpConfig("codex", fakeReleaseDir, fakeHome, releaseBin);
      expect(installRes.ok).toBe(true);
      expect(readFileSync(getClientConfigPath("codex", fakeHome), "utf8")).toContain(releaseBin);

      // Unknown client fails with non-zero exit code
      const badClient = Bun.spawnSync(["bun", "run", cliPath, "install", "unknown-client"], { cwd: initDir });
      expect(badClient.exitCode).toBe(1);

      // 3. Mixed &&/|| DSL is rejected by tapux_write and preserves original file byte-for-byte
      const handlers = createTapuxHandlers({ cwd: initDir });
      const mixedRes = await handlers.write({
        file: "design/subscription-upgrade.tapux",
        mode: "dsl",
        dsl: `flow "混合条件" preset:mobile\n# a (entry) "A"\ncheckbox#x "X"\ncheckbox#y "Y"\ncheckbox#z "Z"\nbutton#go "Go" enabledWhen:x=on || y=on && z=on -> navigate b\n# b "B"\nheading "B"`,
        openInApp: false,
      });
      expect((mixedRes.data as any).ok).toBe(false);
      expect((mixedRes.data as any).preservedOriginal).toBe(true);
      expect(readFileSync(defaultPath).equals(customBytes)).toBe(true);
    } finally {
      rmSync(initDir, { recursive: true, force: true });
      rmSync(fakeHome, { recursive: true, force: true });
      rmSync(fakeReleaseDir, { recursive: true, force: true });
    }
  });

  test("Look single-page visual design sheet: read/write/context/shot/live-watch & fail-closed guards", async () => {
    const lookDir = mkdtempSync(join(tmpdir(), "tapux-look-e2e-"));
    let latestFlow: any = null;
    const host = new TapuxDesktopHost(lookDir, {
      onFlowUpdated: (payload) => {
        latestFlow = payload;
      },
      onMcpActivity: () => {},
    });
    host.start(0);

    try {
      const handlers = createTapuxHandlers({ cwd: lookDir });

      // 1. Reject orphaned Look write before .tapux exists
      const orphanRes = await handlers.write({
        file: "design/app.tapux",
        mode: "look",
        html: "<!doctype html><html><body><h1>Orphan</h1></body></html>",
        openInApp: false,
      });
      expect((orphanRes.data as any).ok).toBe(false);
      expect(existsSync(join(lookDir, "design/app.design.html"))).toBe(false);

      // 2. Create base .tapux flow and load it into TapuxDesktopHost
      const wFlow = await handlers.write({
        file: "design/app.tapux",
        mode: "dsl",
        dsl: SUBSCRIPTION_UPGRADE_DSL,
      });
      expect((wFlow.data as any).ok).toBe(true);
      const tapuxAbs = (wFlow.data as any).file;
      host.loadFile(tapuxAbs, "open");
      expect(latestFlow?.designHtml).toBeUndefined();

      // 3. Before Look HTML exists, read(mode="look") returns recommended Hero Screens & promptHint
      const lookBefore = await handlers.read({ mode: "look", file: "design/app.tapux" });
      const lookBeforeData = lookBefore.data as any;
      expect(lookBeforeData.exists).toBe(false);
      expect(lookBeforeData.recommendedScreens).toEqual(["upgrade", "confirm"]);
      expect(lookBeforeData.promptHint).toContain("app.design.html");

      // 4. Write high-fi Look visual sheet via tapux_write(mode="look") -> notifies live desktop host!
      const sampleHtml = `<!doctype html><html><head><title>App Visual Sheet</title><style>:root{--bg-page:#f5f3ee;--brand:#1b4332;}</style></head><body><section data-tapux-screen="upgrade">Upgrade Hero</section><section data-tapux-screen="confirm">Confirm Drawer</section><section data-tapux-screen="ghost_screen">Unknown</section></body></html>`;
      const wLook = await handlers.write({
        file: "design/app.tapux",
        mode: "look",
        html: sampleHtml,
      });
      const wLookData = wLook.data as any;
      expect(wLookData.ok).toBe(true);
      expect(wLookData.appNotified).toBe(true);
      expect(wLookData.referencedScreens).toEqual(["upgrade", "confirm", "ghost_screen"]);
      expect(wLookData.unknownScreenRefs).toEqual(["ghost_screen"]);
      expect(latestFlow?.designHtml).toContain("Upgrade Hero");

      // 5. Fail-closed guard: empty or non-HTML write aborts and preserves existing .design.html
      const badLook = await handlers.write({
        file: "design/app.tapux",
        mode: "look",
        html: "   ",
        openInApp: false,
      });
      expect((badLook.data as any).ok).toBe(false);
      expect((badLook.data as any).preservedOriginal).toBe(true);
      expect(readFileSync(join(lookDir, "design/app.design.html"), "utf8")).toBe(sampleHtml);

      // 6. User switches to Look tab (mode="look", viewport="mobile") -> context reports location-only Look metadata
      host.updateContext({
        connected: true,
        file: tapuxAbs,
        mode: "look",
        lookViewport: "mobile",
        path: "look (app.design.html)",
        updatedAt: Date.now(),
      });
      const ctxLook = await handlers.read({ mode: "context" });
      const ctxLookData = ctxLook.data as any;
      expect(ctxLookData.mode).toBe("look");
      expect(ctxLookData.hasDesignHtml).toBe(true);
      expect(ctxLookData.lookViewport).toBe("mobile");
      expect(ctxLookData.designFile).toEndWith("app.design.html");

      // 7. Overview & read(mode="look") reflect ready state, and shot(view="look") returns visual preview
      const ov = await handlers.read({ mode: "overview", file: "design/app.tapux" });
      expect(ov.text).toContain("app.design.html (ready)");

      const readLook = await handlers.read({ mode: "look", file: "design/app.tapux" });
      expect(readLook.text).toContain("Upgrade Hero");

      const shotLook = await handlers.shot({ file: "design/app.tapux", view: "look", format: "svg" });
      expect(shotLook.mimeType).toBe("image/svg+xml");
      expect(shotLook.imageBase64 && shotLook.imageBase64.length > 200).toBe(true);

      // 8. Built-in sample materializes companion subscription-upgrade.design.html automatically
      const samplePayload = host.loadSample("01-subscription-upgrade");
      expect(samplePayload.designHtml).toContain("订阅升级流程");
      expect(existsSync(samplePayload.designHtmlPath)).toBe(true);

      // 9. Reject non-.tapux extension target and symlink .design.html overwrite
      const badExt = await handlers.write({
        file: "design/not-a-tapux.json",
        mode: "look",
        html: "<!doctype html><html><body>Hi</body></html>",
        openInApp: false,
      });
      expect((badExt.data as any).ok).toBe(false);

      const secretTarget = join(lookDir, "secret.txt");
      writeFileSync(secretTarget, "DO_NOT_OVERWRITE", "utf8");
      const symFlow = await handlers.write({
        file: "design/sym.tapux",
        mode: "dsl",
        dsl: SUBSCRIPTION_UPGRADE_DSL,
        openInApp: false,
      });
      expect((symFlow.data as any).ok).toBe(true);
      symlinkSync(secretTarget, join(lookDir, "design/sym.design.html"));

      const symLook = await handlers.write({
        file: "design/sym.tapux",
        mode: "look",
        html: "<!doctype html><html><body>Overwrite attempt</body></html>",
        openInApp: false,
      });
      expect((symLook.data as any).ok).toBe(false);
      expect(readFileSync(secretTarget, "utf8")).toBe("DO_NOT_OVERWRITE");
    } finally {
      host.stop();
      rmSync(lookDir, { recursive: true, force: true });
    }
  });
});
