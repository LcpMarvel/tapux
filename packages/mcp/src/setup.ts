import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

export type AgentClient = "claude" | "codex" | "cursor" | "antigravity";

export interface ClientSetupSnippet {
  client: AgentClient;
  label: string;
  configPath: string;
  format: "json" | "toml" | "cli";
  snippet: string;
  installed?: boolean;
  usingBinary?: boolean;
  available?: boolean;
  error?: string;
}

export interface AgentInstallResult {
  ok: boolean;
  client: AgentClient;
  configPath: string;
  backupPath?: string;
  message: string;
}

export interface ResolvedMcpCommand {
  command: string;
  args: string[];
  isBinary: boolean;
  available: boolean;
  error?: string;
}

function isExistingFile(filePath: string): boolean {
  try {
    return existsSync(filePath) && statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/**
 * Resolves the best tapux-mcp launch command:
 * Prefers packaged Electrobun app binary (`Contents/Resources/app/bin/tapux-mcp`) or standalone binary
 * (`dist/bin/tapux-mcp` / `~/.tapux/bin/tapux-mcp`), falls back to `bun run packages/mcp/src/cli.ts`
 * ONLY when that source file actually exists, and reports `available: false` if neither exists.
 */
export function getTapuxMcpCommand(
  repoRoot?: string,
  homeOverride?: string,
  execPathOverride?: string,
): ResolvedMcpCommand {
  const root = repoRoot ?? process.cwd();
  const home = homeOverride ?? homedir();
  const execPath = execPathOverride ?? process.execPath;
  const execDir = dirname(execPath);
  const execBase = basename(execPath).toLowerCase();
  const isSelfTapuxBinary =
    (execBase === "tapux-mcp" || execBase.startsWith("tapux-mcp-") || execBase.startsWith("tapux-mcp.")) &&
    isExistingFile(execPath);

  const binaryCandidates = [
    // Electrobun macOS .app bundle: Contents/MacOS/bun -> Contents/Resources/app/bin/tapux-mcp
    resolve(execDir, "../Resources/app/bin/tapux-mcp"),
    // Standalone compiled release binary invoked directly (e.g. `tapux-mcp-0.1.0-macos-arm64`)
    ...(isSelfTapuxBinary ? [resolve(execPath)] : []),
    resolve(execDir, "tapux-mcp"),
    resolve(root, "bin/tapux-mcp"),
    resolve(root, "dist/bin/tapux-mcp"),
    resolve(home, ".tapux/bin/tapux-mcp"),
  ];

  for (const cand of binaryCandidates) {
    if (isExistingFile(cand)) {
      return { command: cand, args: [], isBinary: true, available: true };
    }
  }

  const cliPath = resolve(root, "packages/mcp/src/cli.ts");
  if (isExistingFile(cliPath)) {
    return {
      command: "bun",
      args: ["run", cliPath],
      isBinary: false,
      available: true,
    };
  }

  return {
    command: "",
    args: [],
    isBinary: false,
    available: false,
    error: `未找到可用的 tapux-mcp 可执行文件（已检查应用内置 bin/tapux-mcp、~/.tapux/bin/tapux-mcp 与开发源码），未写入无效配置。`,
  };
}

export function getClientConfigPath(client: AgentClient, homeOverride?: string): string {
  const home = homeOverride ?? homedir();
  switch (client) {
    case "claude":
      return join(home, ".claude.json");
    case "codex":
      return join(home, ".codex", "config.toml");
    case "cursor":
      return join(home, ".cursor", "mcp.json");
    case "antigravity":
      return join(home, ".gemini", "config", "mcp_config.json");
  }
}

export function isAgentClientConfigured(client: AgentClient, homeOverride?: string): boolean {
  const cfgPath = getClientConfigPath(client, homeOverride);
  if (!existsSync(cfgPath)) return false;
  try {
    const raw = readFileSync(cfgPath, "utf8");
    if (client === "codex") {
      return /\[mcp_servers\.tapux\]/.test(raw);
    }
    const parsed = JSON.parse(raw);
    return Boolean(parsed?.mcpServers?.tapux);
  } catch {
    return false;
  }
}

export function getAgentSetupSnippets(
  repoRoot?: string,
  homeOverride?: string,
  execPathOverride?: string,
): ClientSetupSnippet[] {
  const { command, args, isBinary, available, error } = getTapuxMcpCommand(
    repoRoot,
    homeOverride,
    execPathOverride,
  );
  const cmdDisplay = available
    ? args.length > 0
      ? `${command} ${args.map((a) => JSON.stringify(a)).join(" ")}`
      : JSON.stringify(command)
    : "<未找到 tapux-mcp 可执行文件>";

  const jsonServerEntry = args.length > 0 ? { command, args } : { command };
  const jsonBlock = available
    ? JSON.stringify({ mcpServers: { tapux: jsonServerEntry } }, null, 2)
    : `// ${error ?? "未找到 tapux-mcp 可执行文件"}`;

  return [
    {
      client: "claude",
      label: "Claude Code",
      configPath: getClientConfigPath("claude", homeOverride),
      format: "cli",
      snippet: available ? `claude mcp add tapux -- ${cmdDisplay}` : `# ${error ?? "未找到 tapux-mcp 可执行文件"}`,
      installed: isAgentClientConfigured("claude", homeOverride),
      usingBinary: isBinary,
      available,
      ...(error ? { error } : {}),
    },
    {
      client: "codex",
      label: "Codex CLI",
      configPath: getClientConfigPath("codex", homeOverride),
      format: "toml",
      snippet: !available
        ? `# ${error ?? "未找到 tapux-mcp 可执行文件"}`
        : args.length > 0
          ? `[mcp_servers.tapux]\ncommand = ${JSON.stringify(command)}\nargs = [${args.map((a) => JSON.stringify(a)).join(", ")}]`
          : `[mcp_servers.tapux]\ncommand = ${JSON.stringify(command)}`,
      installed: isAgentClientConfigured("codex", homeOverride),
      usingBinary: isBinary,
      available,
      ...(error ? { error } : {}),
    },
    {
      client: "cursor",
      label: "Cursor",
      configPath: getClientConfigPath("cursor", homeOverride),
      format: "json",
      snippet: jsonBlock,
      installed: isAgentClientConfigured("cursor", homeOverride),
      usingBinary: isBinary,
      available,
      ...(error ? { error } : {}),
    },
    {
      client: "antigravity",
      label: "Antigravity",
      configPath: getClientConfigPath("antigravity", homeOverride),
      format: "json",
      snippet: jsonBlock,
      installed: isAgentClientConfigured("antigravity", homeOverride),
      usingBinary: isBinary,
      available,
      ...(error ? { error } : {}),
    },
  ];
}

function writeAtomic(filePath: string, content: string): void {
  const dir = dirname(filePath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, content, "utf8");
  renameSync(tmp, filePath);
}

/**
 * Safely installs or updates `tapux` MCP server entry in the specified Coding Agent client config.
 * Preserves all existing servers/settings and creates a `.tapux.bak` backup before mutating existing files.
 */
export function installAgentMcpConfig(
  client: AgentClient,
  repoRoot?: string,
  homeOverride?: string,
  execPathOverride?: string,
): AgentInstallResult {
  const configPath = getClientConfigPath(client, homeOverride);
  const { command, args, isBinary, available, error } = getTapuxMcpCommand(
    repoRoot,
    homeOverride,
    execPathOverride,
  );
  if (!available || !command) {
    return {
      ok: false,
      client,
      configPath,
      message: error ?? "未找到可用的 tapux-mcp 可执行文件，未修改客户端配置。",
    };
  }
  let backupPath: string | undefined;

  try {
    if (existsSync(configPath)) {
      backupPath = `${configPath}.tapux.bak`;
      copyFileSync(configPath, backupPath);
    }

    if (client === "codex") {
      const existing = existsSync(configPath) ? readFileSync(configPath, "utf8") : "";
      const sectionBody =
        args.length > 0
          ? `[mcp_servers.tapux]\ncommand = ${JSON.stringify(command)}\nargs = [${args.map((a) => JSON.stringify(a)).join(", ")}]\n`
          : `[mcp_servers.tapux]\ncommand = ${JSON.stringify(command)}\n`;

      // Replace existing [mcp_servers.tapux] block idempotently, or append cleanly
      const blockRe = /\[mcp_servers\.tapux\][\s\S]*?(?=\n\[|$)/;
      const next = blockRe.test(existing)
        ? existing.replace(blockRe, sectionBody.trimEnd())
        : `${existing.trimEnd()}${existing.trim().length > 0 ? "\n\n" : ""}${sectionBody}`;
      writeAtomic(configPath, next);
    } else {
      let json: Record<string, any> = {};
      if (existsSync(configPath)) {
        const raw = readFileSync(configPath, "utf8").trim();
        if (raw) {
          json = JSON.parse(raw);
        }
      }
      if (!json.mcpServers || typeof json.mcpServers !== "object") {
        json.mcpServers = {};
      }
      json.mcpServers.tapux = args.length > 0 ? { command, args } : { command };
      writeAtomic(configPath, JSON.stringify(json, null, 2) + "\n");
    }

    return {
      ok: true,
      client,
      configPath,
      backupPath,
      message: `已写入 ${configPath}${isBinary ? "（独立二进制，免运行时）" : ""}`,
    };
  } catch (err: any) {
    return {
      ok: false,
      client,
      configPath,
      backupPath,
      message: `写入失败：${String(err?.message ?? err)}`,
    };
  }
}
