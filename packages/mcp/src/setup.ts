import { resolve } from "node:path";

export type AgentClient = "claude" | "codex" | "cursor" | "antigravity";

export interface ClientSetupSnippet {
  client: AgentClient;
  label: string;
  configPath: string;
  format: "json" | "toml" | "cli";
  snippet: string;
}

export function getTapuxMcpCommand(repoRoot?: string): { command: string; args: string[] } {
  const cliPath = resolve(repoRoot ?? process.cwd(), "packages/mcp/src/cli.ts");
  return {
    command: "bun",
    args: ["run", cliPath],
  };
}

export function getAgentSetupSnippets(repoRoot?: string): ClientSetupSnippet[] {
  const { command, args } = getTapuxMcpCommand(repoRoot);

  return [
    {
      client: "claude",
      label: "Claude Code",
      configPath: ".mcp.json / claude mcp add",
      format: "cli",
      snippet: `claude mcp add tapux -- ${command} ${args.map((a) => JSON.stringify(a)).join(" ")}`,
    },
    {
      client: "codex",
      label: "Codex CLI",
      configPath: "~/.codex/config.toml",
      format: "toml",
      snippet: `[mcp_servers.tapux]\ncommand = ${JSON.stringify(command)}\nargs = [${args.map((a) => JSON.stringify(a)).join(", ")}]`,
    },
    {
      client: "cursor",
      label: "Cursor",
      configPath: ".cursor/mcp.json",
      format: "json",
      snippet: JSON.stringify(
        {
          mcpServers: {
            tapux: { command, args },
          },
        },
        null,
        2,
      ),
    },
    {
      client: "antigravity",
      label: "Antigravity",
      configPath: "~/.gemini/config/mcp_config.json",
      format: "json",
      snippet: JSON.stringify(
        {
          mcpServers: {
            tapux: { command, args },
          },
        },
        null,
        2,
      ),
    },
  ];
}
