import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
    const fileRel = "design/sub.tapux.excalidraw";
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

    // 7. Screenshot on demand (PNG)
    const shot = await handlers.shot({ screen: "confirm", state: "error", format: "png" });
    expect(shot.mimeType).toBe("image/png");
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
        arguments: { mode: "checks", file: "design/sub.tapux.excalidraw" },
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

      // Before binary exists: falls back to bun run
      const devCmd = getTapuxMcpCommand(fakeRepo, fakeHome);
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
});
