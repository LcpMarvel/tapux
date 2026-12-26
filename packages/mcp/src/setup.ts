import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export type AgentClient = "claude" | "codex" | "cursor" | "antigravity";

export interface ClientSetupSnippet {
  client: AgentClient;
  label: string;
  configPath: string;
  format: "json" | "toml" | "cli";
  snippet: string;
  installed?: boolean;
  usingBinary?: boolean;
}

export interface AgentInstallResult {
  ok: boolean;
  client: AgentClient;
  configPath: string;
  backupPath?: string;
  message: string;
}

/**
 * Resolves the best tapux-mcp launch command:
 * Prefers a compiled standalone Mach-O binary (`dist/bin/tapux-mcp` or `~/.tapux/bin/tapux-mcp`)
 * so Coding Agents need zero runtime dependencies; falls back to `bun run packages/mcp/src/cli.ts`.
 */
export function getTapuxMcpCommand(
  repoRoot?: string,
  homeOverride?: string,
): { command: string; args: string[]; isBinary: boolean } {
  const root = repoRoot ?? process.cwd();
  const home = homeOverride ?? homedir();

  const binaryCandidates = [
    resolve(root, "dist/bin/tapux-mcp"),
    resolve(home, ".tapux/bin/tapux-mcp"),
    resolve(dirname(process.execPath), "tapux-mcp"),
  ];

  for (const cand of binaryCandidates) {
    if (existsSync(cand)) {
      return { command: cand, args: [], isBinary: true };
    }
  }

  const cliPath = resolve(root, "packages/mcp/src/cli.ts");
  return {
    command: "bun",
    args: ["run", cliPath],
    isBinary: false,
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
): ClientSetupSnippet[] {
  const { command, args, isBinary } = getTapuxMcpCommand(repoRoot, homeOverride);
  const cmdDisplay = args.length > 0 ? `${command} ${args.map((a) => JSON.stringify(a)).join(" ")}` : JSON.stringify(command);

  const jsonServerEntry = args.length > 0 ? { command, args } : { command };
  const jsonBlock = JSON.stringify({ mcpServers: { tapux: jsonServerEntry } }, null, 2);

  return [
    {
      client: "claude",
      label: "Claude Code",
      configPath: getClientConfigPath("claude", homeOverride),
      format: "cli",
      snippet: `claude mcp add tapux -- ${cmdDisplay}`,
      installed: isAgentClientConfigured("claude", homeOverride),
      usingBinary: isBinary,
    },
    {
      client: "codex",
      label: "Codex CLI",
      configPath: getClientConfigPath("codex", homeOverride),
      format: "toml",
      snippet:
        args.length > 0
          ? `[mcp_servers.tapux]\ncommand = ${JSON.stringify(command)}\nargs = [${args.map((a) => JSON.stringify(a)).join(", ")}]`
          : `[mcp_servers.tapux]\ncommand = ${JSON.stringify(command)}`,
      installed: isAgentClientConfigured("codex", homeOverride),
      usingBinary: isBinary,
    },
    {
      client: "cursor",
      label: "Cursor",
      configPath: getClientConfigPath("cursor", homeOverride),
      format: "json",
      snippet: jsonBlock,
      installed: isAgentClientConfigured("cursor", homeOverride),
      usingBinary: isBinary,
    },
    {
      client: "antigravity",
      label: "Antigravity",
      configPath: getClientConfigPath("antigravity", homeOverride),
      format: "json",
      snippet: jsonBlock,
      installed: isAgentClientConfigured("antigravity", homeOverride),
      usingBinary: isBinary,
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
): AgentInstallResult {
  const configPath = getClientConfigPath(client, homeOverride);
  const { command, args, isBinary } = getTapuxMcpCommand(repoRoot, homeOverride);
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
