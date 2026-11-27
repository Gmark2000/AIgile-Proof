# Cross-host compatibility: Claude Code, GitHub Copilot, OpenAI Codex

AIgile Proof generates native assets for each host from the single source in `core/`. You can
install all three into one workspace:

```bash
npx aigile-proof install --for-claude --for-copilot --for-codex
npx aigile-proof doctor --strict
```

`doctor` validates the generated agents and skills against each host's format and lists
cross-host side effects under `compatibility.warnings`.

Formats checked on 2026-11-09 against the VS Code and GitHub Copilot docs, the Claude Code
docs, and the `openai/codex` source (rust-v0.167.0).

## What each host reads

| Artifact | Claude Code | GitHub Copilot (VS Code, CLI, cloud agent) | OpenAI Codex |
|---|---|---|---|
| Agents | `.claude/agents/<id>.md` | `.github/agents/<id>.agent.md`, and also `.claude/agents/` (Claude format, tool names mapped) | `.codex/agents/aigile-proof-<id>.toml` (`name`, `description`, `developer_instructions`) |
| Skills | `.claude/skills/` | `.github/skills/`, `.agents/skills/` and `.claude/skills/`, deduplicated by name | `.agents/skills/` |
| Always-on instructions | `CLAUDE.md` (AGENTS.md only when there is no CLAUDE.md) | `AGENTS.md`, `.github/copilot-instructions.md` (AIgile Proof managed block), and `CLAUDE.md` in the CLI. Code review reads only `.github/copilot-instructions.md` and `.github/instructions/*.instructions.md` | `AGENTS.md` (32 KiB cap) |
| Path-specific instructions | Not applicable | `.github/instructions/aigile-proof-artifacts.instructions.md` (`applyTo: docs/**/*.md`) | Not applicable |
| Cloud environment | Not applicable | `.github/workflows/copilot-setup-steps.yml` (single `copilot-setup-steps` job; an existing file is kept) | Not applicable |
| Prompts | Skills | `.github/prompts/*.prompt.md` (VS Code local harness only), and skill adapters everywhere else | Skill adapters (custom prompts were removed in Codex 0.118) |
| MCP | `.mcp.json` (`mcpServers`, `${VAR}`) | VS Code: `.vscode/mcp.json` (`servers`). CLI and cloud agent: `.mcp.json` or `.github/mcp.json`. Default `--copilot-mcp-host=both` writes both | `.codex/config.toml` `[mcp_servers.*]` (trusted projects only) |
| Plugin | `.claude-plugin/marketplace.json` → `plugin/` | `.github/plugin/marketplace.json` → `copilot-plugin/` (checked before `.claude-plugin/`) | Reads `.claude-plugin/` (plugin agents are not supported) |

## Portability rules the generators follow

- **Tool grants.** Generated Copilot agents use the aliases `read`, `edit`, `search`,
  `execute`, `agent`, `web` and `todo`. VS Code resolves them as tool sets, and Copilot CLI and
  the cloud agent resolve them as aliases. Granular names such as `read/readFile` exist only in
  VS Code and are silently dropped elsewhere. `vscode/*` grants apply only where the host
  provides those tools. `browser` is VS Code's Local tool set, so the Automation Tester also
  grants `playwright/*`, the browser route in the Copilot harness, Copilot CLI and the cloud
  agent (which ships Playwright MCP built in).
- **Writing style.** Every generated agent ends with the same `Writing style (ASD-STE100)`
  section: Copilot and Claude Code agents, both plugins and the web bundles.
  Codex roles carry it in `developer_instructions`. So every host explains in Simplified
  Technical English. The rules come from one list, `steWritingRules`, in
  `tools/shared/client-assets.js`.
- **Models.** No agent pins a `model`. Model display names go stale and differ per harness,
  so every host uses the model the user picked. Codex roles also inherit the model, sandbox
  and approvals.
- **Descriptions.** Every host routes delegation on `description`. All three targets share one
  resolver: `whenToUse`, then a curated description, then the persona focus. The generic
  "Use for X tasks" is only a last resort.
- **Claude agents in Copilot.** The Claude subagent body describes capabilities by role (ask the
  user, delegate, track progress). Copilot can then load `.claude/agents/` without the agent
  claiming that Copilot tools are unavailable.
- **Delegation wording.** No source definition makes delegation depend on one host's tool
  name: stop conditions say "if no subagent tool is available". Each generator writes the
  native tool: `Agent` in Claude Code, native agent delegation in Codex, and in Copilot the
  `agent` tool set (`runSubagent` in VS Code, `task` in Copilot CLI, and the specialist's
  custom-agent tool in the cloud agent). Native Copilot agents, including both orchestrators,
  start with a one-line **Host tools** note that gives this mapping. Where `vscode/askQuestions`
  is the only question tool, the note says to ask in the reply instead.
- **Copilot Local-only fields.** `handoffs`, `agents` and `argument-hint` are kept because the
  VS Code Local harness uses them for handoff buttons, the subagent allowlist and input hints.
  The Copilot harness, Copilot CLI and the cloud agent ignore them, and the VS Code editor
  flags them as unsupported when the Copilot harness is selected. The agents work without them,
  and the orchestrators' instructions still limit routing to the same specialists.
- **Codex role files** are parsed strictly (`deny_unknown_fields`). Generated roles therefore
  contain only `name`, `description` and `developer_instructions`, and never Copilot or
  Claude keys such as `tools` or `model`.
- **Skills.** Every generated `SKILL.md` follows the [Agent Skills](https://agentskills.io/specification)
  rules: `name` equals the folder name, uses `[a-z0-9-]`, and is at most 64 characters, and
  `description` is 1–1024 characters. Prompt tool restrictions never become `allowed-tools`,
  because in Copilot CLI that would auto-approve the tools.
- **Copilot agent bodies** stay under the 30,000-character cloud agent limit. `doctor` reports
  any agent that exceeds it.

## Known side effects when several hosts share a workspace

- **Copilot lists every host's skills.** It scans `.github/skills`, `.agents/skills` and
  `.claude/skills`, so a three-host install shows the `aigile-proof-copilot-*`, `aigile-proof-codex-*`
  and Claude `aigile-proof-*` skill sets together. Claude Code and Codex each see only their own.
- **Copilot in VS Code lists each role twice:** once from `.github/agents/` and once from
  `.claude/agents/`.
- **Copilot CLI and the cloud agent do not read `.vscode/mcp.json`.** The default
  `--copilot-mcp-host=both` also writes a portable `.mcp.json`, which Claude Code reads too.
  Shared servers are written with one canonical key order and `tools: ["*"]`, so Claude Code
  and Copilot own the same bytes. Claude Code's acceptance of the extra `tools` key is not verified live.
- **Each host only follows its own instructions file.** Claude Code ignores `AGENTS.md` when
  `CLAUDE.md` exists, and both files carry their own AIgile Proof section.
