# AIgile Proof

AIgile Proof runs a role-based agile team of AI agents inside your coding assistant and checks their work against acceptance criteria, with sealed tests, holdout tests, and control runs written by a different agent.

- **Proof gate.** Each acceptance criterion gets a stable ID and tests written before the code by a different role. `aigile-proof seal` hash-locks them; holdout tests live outside the repository and run only inside the gate. After a pass, the gate changes each test so that it must fail and runs it again, so code that ends the run early or disables the assertions does not count. It scans the change for known test-gaming patterns (skipped or weakened tests, test-runner detection, hard-coded expected values) and writes an evidence report that a person approves. See [docs/proof.md](docs/proof.md).
- **Proof in CI.** The GitHub Action (`npx aigile-proof ci init`) reruns the gate on each pull request with holdout tests from a secret, compares the proof state with the target branch, comments the evidence on the pull request and can sign it. Protect the workflow file with a code owner review, because a pull request can edit it. See [docs/github-action.md](docs/github-action.md).
- **Audit in two minutes.** `npx aigile-proof audit --last 100` scans any repository's recent commits for those patterns, with no setup.
- **Agent team.** Analyst, Architect, PM, PO, SM, Dev, React Engineer, DevOps, Security, QA, Automation Tester, UX and UI experts, Code Tour, plus two orchestrators: autonomous, and human-in-the-loop. Both have QA seal the tests before the developer starts, and treat the gate's decision, not a worker's report, as the result.
- **Deterministic gate.** A local scheduler, not an LLM, decides whether a step may advance. It freezes workflow definitions and inputs, and binds reviews, QA results and approvals to SHA-256 hashes of the declared files. If a covered file changes, earlier approvals stop counting. QA and DevOps steps cannot change code that was already reviewed, and publishing is limited to a draft pull request that a human approves.
- **Three hosts from one source.** Claude Code, OpenAI Codex and GitHub Copilot each get native agents, skills and configuration.

**Status: early release.** The proof gate, audit, roles, orchestrators and deterministic workflows work today. The scan matches known patterns, so a clean result is not a guarantee; see the limits in [docs/proof.md](docs/proof.md). AIgile Proof has not yet been evaluated in a controlled study. Next steps are in [ROADMAP.md](ROADMAP.md).

**Related tools.** AIgile Proof is not the only tool in this area. [Swarm Verify](https://github.com/moonrunnerkc/swarm-verify), [Themis](https://github.com/dscherm/themis), [Warrant](https://github.com/mv2a/warrant), [Dark Factory](https://github.com/DUBSOpenHub/dark-factory) and [noskip](https://github.com/DariusHQ/noskip) cover parts of the same problem.

```bash
npx aigile-proof spec init                      # acceptance criteria with stable IDs
npx aigile-proof seal --role qa --model <id> --holdout ../holdout
npx aigile-proof gate --holdout ../holdout      # PASS / FAIL / INCOMPLETE + evidence report
npx aigile-proof approve --by "Your Name"
```

---

## Installation

### Quick Start (npm)

Prereqs: Node.js 18+ (20+ recommended)

Install AIgile Proof into your project:

```bash
npx aigile-proof install
```

The installer detects `.codex/`, `.github/`, `.claude/`, `CLAUDE.md`, and Claude Code session signals. Shared `AGENTS.md` or `.agents/` alone does not select Codex. Explicit target flags win; projects without markers default to Copilot. Unknown `--for-*` flags fail.

The interactive installer offers all three platforms in any combination. You can skip selection with flags:

```bash
npx aigile-proof install --for-codex --yes         # OpenAI Codex only
npx aigile-proof install --for-claude --yes        # Claude Code only
npx aigile-proof install --for-copilot --yes       # GitHub Copilot only
npx aigile-proof install --for-copilot --for-claude --for-codex --yes
```

### Codex and Copilot Workflows

Codex gets native `.codex/agents/aigile-proof-<role>.toml` roles, discoverable `.agents/skills/aigile-proof-codex-*/SKILL.md` skills, and a managed root `AGENTS.md` block pointing to `.aigile-proof-core/`. No configuration file is needed for role discovery. `codex` is an installer alias; `init`, `install`, `update`, and `auth-install` accept `--for-codex`. Integration lifecycle commands are workspace-local and reject `--global`.

In Codex, invoke `$aigile-proof-codex-goal <objective>` to clarify acceptance, research, design, implement an approved work item, and request independent QA. Task elicitation and human approval checkpoints remain mandatory. Tasks, prompts (including nested prompts), workflows, reusable skills and reference libraries are exposed through namespaced skill adapters.

Native Codex **`/goal` is not overridden**. On the documented CLI baseline **0.153.4**, bare `/goal` displays the goal, `/goal <objective>` sets it, and `edit`, `pause`, `resume`, `clear` are controls. `status` and `view` are objective text, not controls. The AIgile Proof skill cannot programmatically set persistent goal state. Older-client support, IDE `/goal` parity, runtime discovery and delegation require separate client QA; the installer does not install or upgrade Codex.

On that CLI baseline, the native `goals` feature is stable and enabled by default. To explicitly enable it for one launch, run `codex --enable goals` (equivalent to `codex -c features.goals=true`), then use `/goal` inside the CLI. This launch override does not write persistent configuration; the installer never enables it automatically. If native goals are unavailable, use `$aigile-proof-codex-goal <objective>` as the portable workflow, without native persistent goal state or a promise of IDE `/goal` support. Verified against official tagged source: [Goals feature](https://github.com/openai/codex/blob/rust-v0.153.4/codex-rs/features/src/lib.rs#L1544), [CLI enable override](https://github.com/openai/codex/blob/rust-v0.153.4/codex-rs/cli/src/main.rs), [goal dispatch](https://github.com/openai/codex/blob/rust-v0.153.4/codex-rs/tui/src/chatwidget/slash_dispatch.rs).

Copilot keeps extension-host prompt files and adds `.github/skills/aigile-proof-copilot-*` adapters, including `/aigile-proof-copilot-goal`, for skill-capable sessions such as Agent Host. Native `.agent.md` definitions take precedence; generated agents grant built-ins through the cross-host aliases (`read`, `edit`, `search`, `execute`, `agent`, `web`, `todo`) that VS Code, Copilot CLI and the cloud agent all resolve, pin no model (the session's model is used), invocation metadata uses `user-invocable`, and prompt metadata uses `agent`. This does not promise full Agent Host feature parity. See the [cross-host compatibility matrix](docs/compatibility.md) for installing Claude Code, Copilot and Codex side by side.

Copilot CLI native `/goal [OBJECTIVE]` is an alias for `/autopilot`: it starts or refocuses autonomous work, inferring intent from context when no objective is supplied. These are not Codex goal controls. AIgile Proof does not register an editor-native `/goal`; use `/aigile-proof-copilot-goal <objective>` for the portable delivery workflow.

Skills retain typed `user-invocable`, `disable-model-invocation`, and `argument-hint` metadata, including explicit `false`. Long skill names and nested resources share one resolved directory. Prompt adapters preserve the source agent, tool boundary, and model preference in their execution instructions. Required agent context or permissions that cannot be honored cause a stop and referral to the native prompt in an extension-host session. Optional model hints may fall back with disclosure. Missing `${...}` inputs and `#file:` context must be requested, while literal examples remain literal. Prompt tool restrictions never become skill `allowed-tools`, which would auto-approve tools in Copilot CLI.

Portable prose conversion protects indented and fenced code after repeated blockquote and list prefixes, including mixed nesting and blank continuations. Literal lines retain their original bytes. This is a conservative prefix recognizer, not a complete CommonMark parser: ambiguous tab padding and four-space indentation are left untranslated, and an unmatched fence protects the remaining text. It does not resolve every container lifetime or lazy paragraph continuation; ordinary unambiguous prose still converts.

For Copilot MCP, `--for-copilot --with-mcp` now defaults to `--copilot-mcp-host=both` on new installs: `.vscode/mcp.json` for VS Code plus a portable `.mcp.json` for Copilot CLI, the cloud agent and Claude Code. Choose `vscode` or `native` to write only one. Existing installs keep their recorded host on updates, and no opt-in means no MCP changes. Native entries get `tools: ["*"]` when the catalog sets no filter; servers that need interactive `${input:...}` values are skipped with diagnostics. When Claude Code and Copilot share `.mcp.json`, both write identical server entries. See [MCP host requirements and lifecycle](docs/mcp-servers.md#copilot-mcp-hosts).

Documentation baseline checked September 9, 2026: [VS Code 1.136](https://code.visualstudio.com/updates/v1_136), released September 2, including the 1.136.2 security update; [Agent Host](https://code.visualstudio.com/docs/agents/concepts/agent-host); [skills](https://code.visualstudio.com/docs/agent-customization/agent-skills); [prompt tool priority](https://code.visualstudio.com/docs/agent-customization/prompt-files); [subagents](https://code.visualstudio.com/docs/agents/run/subagents); [Copilot CLI reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference). Plugin 1.0 GA migration is deferred; existing plugin output remains supported. Preview hooks, forked skill context, user-profile migration, and automatic nested-delegation settings are out of scope.

Installer tests validate generated contracts and temporary-workspace lifecycle, not live agent execution. Before optional discovery, use a temporary `COPILOT_HOME` with `COPILOT_AUTO_UPDATE=false` and check `copilot --version` and `copilot --help`. Use `copilot plugins list --json` only when that version's subcommand help advertises the command and option. Independent QA found CLI 1.0.4 rejects this option as `UNKNOWNOPTION`; the latest documentation is not proof of installed capability. Otherwise review generated files manually. Live-session `/env` is a user-run fallback in an already authorized session, not verified here; custom agents and session hooks are not covered by `plugins list`. Do not start an autonomous session or live MCP server just to validate installation.

### Custom Deterministic Workflows

The local CLI supports `workflow create`, `validate`, `run`, `status`, and `advance`. Start with `aigile-proof workflow create bug-resolve-wf --from bug-resolve`, then `aigile-proof workflow run bug-resolve-wf --issue PROJ-123`. Use `--steps pm,dev,qa,devops` or `--definition FILE` for custom sequences, or ask **Workflow Creator** to author and validate one. See [the complete workflow guide](docs/workflows.md) for checkout commands, strict YAML, structured inputs, result/approval templates, retries and reconciliation.

In VS Code, select **Workflow Creator** from the Chat agent picker; its workspace definition is `.github/agents/workflow-creator.agent.md`. It creates and validates definitions, shows a preview and waits for approval before handing off execution. Coordinators route to this exact agent name.

New definitions live in `.aigile-proof-workflows/custom/`; run state stays in `.aigile-proof-workflows/runs/`, outside installer ownership. Name lookup prefers custom definitions, then legacy `.aigile-proof-workflows/NAME.yaml`, then bundled templates; validation/status show the selected source path. Existing definitions are never silently moved or overwritten. Scheduling is deterministic; agent work is not. The CLI never executes agents or external actions. Hash-backed evidence and approvals are attestations, not proof of test execution or authentic consent. The bug template gates scope before development, independent snapshot-bound QA and an explicitly scoped draft PR action. Deterministic workflows are included in the CLI and do not override native `/goal`.

For a custom two-writer pipeline: `aigile-proof workflow create delivery --steps dev,dev,qa,devops --snapshot-paths lib`, then `aigile-proof workflow validate delivery` and `aigile-proof workflow run delivery --host copilot`. Use existing code paths (`src` is the default), complete each current worker brief, refresh `workflow status RUNID`, fill its `next.resultTemplate` with actual evidence paths/hashes, and submit `workflow advance RUNID --result FILE`. Repeat until completed; no publication is authorized by this scaffold. Retry requires `--retry STEP --expected-revision INTEGER`. The [workflow guide](docs/workflows.md) includes every result, approval and reconciliation command.

Code-writing steps explicitly declare `writesCode: true` (only with code binding and evidence guard), independent of role. Nonwriters and QA bind to the latest contribution; any later writer invalidates publication review eligibility, even for identical bytes. Saved-state consistency is validated on read and write. Windows local NTFS commits preserve exact owner/group/DACL and inheritance via protected staging; unsupported preservation fails closed. POSIX preserves owner/group/mode or refuses. These are single-file guarantees, not a sandbox or proof of external actions.

New workflow release assets are explicitly selected by the synchronizer even before Git staging. Unrelated untracked agents remain excluded. The real-root/staged/extracted package gate also runs workflow CLI tests.

### Safe Updates and Removal

Installation renders into staging, checks conflicts, and records hashes and target owners in a v2 manifest. Reinstall is byte-stable; unchanged owned files can be updated. Modified or unowned conflicting files are preserved and cause a nonzero result, even with `--yes`. Back up and move each reported conflict, or restore its last generated contents, before retrying. Legacy count-only manifests and identical bytes do not establish ownership: matching pre-existing files stay unowned and are never deleted by target removal.

Commit failures roll back created, updated and deleted files together with the manifest. Originals are backed up before commit; if restoration fails, the error lists retained `.bak` files for manual recovery. Preserve those backups and restore before retrying. This is recoverable rollback, not full filesystem atomicity or automatic crash recovery. Concurrent changes detected during rollback are not overwritten.

On POSIX, replacements and rollback/uninstall rewrites preserve existing ordinary permission bits. New managed files (including config, roles and manifests) use `0600`; backups keep only the original owner's read/write bits, never group/other access. Private stage files receive their destination mode before rename, independently of umask. This does not preserve ownership, ACLs or special mode bits. On Windows, writes request restrictive modes and read-only destinations are refused without clearing the attribute, but Node mode bits do not enforce POSIX privacy or preserve Windows ACLs. Use an appropriately restricted destination directory; Windows ACL preservation is not guaranteed or tested. Real POSIX mode tests are conditional and are skipped on Windows.

```bash
npx aigile-proof update --for-codex --for-copilot
npx aigile-proof uninstall --for-codex
```

`update` uses the executing package, without fetching a package or upgrading clients. `uninstall` requires explicit targets and removes only unchanged owned outputs; edited files and resources shared with another target remain. Codex managed blocks preserve surrounding text. Copilot MCP uses structured per-server/input ownership, preserving unrelated JSON keys and servers (not whitespace). Other conflicting shared configurations are conservatively reported rather than overwritten. Automatic legacy pruning is disabled. Installation no longer changes consumer package scripts or VS Code delegation settings automatically.

The v2 target ledger is authoritative for implicit installs and updates, including an empty ledger after uninstall. Leftover client directories do not reactivate removed targets. Legacy installations without a v2 ledger still use client detection; explicitly pass `--for-*` to add a target.

Maintainer checks: `npm test` runs unit and isolated CLI tests. `npm run sync:clients` refreshes canonical metadata, mirrors and release bundles from staged inputs and generates the explicit `package.json` release-file allowlist. Review this list when adding release assets; new canonical agents must be tracked in Git. Untracked source agents and stale generated extras remain on disk but are not packaged. `npm run check:clients` checks drift. Supported release packaging is `npm pack` from a dependency-installed Git checkout: `prepack` synchronizes and runs the package gate. `npm run test:package` compares the staged gate with actual root `npm pack --dry-run --ignore-scripts --json` file paths and source bytes, packs the root with scripts disabled to avoid recursion, and reruns CLI tests from the extracted tarball in a path with spaces. The checked-in allowlist also constrains `--ignore-scripts` packaging, but bypassing scripts skips freshness validation. Git, tar and npm are required; set `AIGILE_PROOF_NPM_CLI` if npm is not next to Node. No publishing or live MCP calls occur.

### Claude Code plugin (no npm install)

Claude Code can install the whole agent team straight from this repository:

```
/plugin marketplace add Gmark2000/AIgile-Proof
/plugin install aigile-proof@aigile-proof
```

That gives you the 18 subagents plus every workflow namespaced under `/aigile-proof:` — `/aigile-proof:method` for routing help, `/aigile-proof:dev-develop-story`, `/aigile-proof:qa-quality-gate`, `/aigile-proof:workflow-greenfield-fullstack`, and so on. The plugin carries its own copy of the task, template, and checklist library, so there is nothing else to install. Use the npm installer instead when you want the framework files checked into your repo as .aigile-proof-core/, or when you want .mcp.json wiring.

### GitHub Copilot CLI plugin (no npm install)

```bash
copilot plugin marketplace add Gmark2000/AIgile-Proof
copilot plugin install aigile-proof@aigile-proof
# or: copilot plugin install Gmark2000/AIgile-Proof:copilot-plugin
```

The [copilot-plugin/](copilot-plugin/) package carries the Copilot agents (`.agent.md`), the `aigile-proof-copilot-*` skills and a bundled `aigile-proof-core/` resource library. Its marketplace lives in `.github/plugin/marketplace.json`, which Copilot reads before `.claude-plugin/`; Claude Code keeps using `.claude-plugin/`. Project-level agents and skills take precedence over plugin copies.

Add MCP config (optional):
```bash
npx aigile-proof install --with-mcp
```

Bundle (optional text bundles to `dist/`):
```bash
npx aigile-proof bundle
```

What this gives you in the project:
- `.aigile-proof-core/` – roles, tasks, templates, checklists, data, workflows
- .github/agents/ – GitHub Copilot custom agents (--for-copilot)
- .github/copilot-instructions.md (managed AIgile Proof block), .github/instructions/aigile-proof-artifacts.instructions.md (`applyTo: docs/**/*.md`) and .github/workflows/copilot-setup-steps.yml for the Copilot cloud agent (--for-copilot; an existing setup-steps workflow is kept)
- `.codex/agents/`, `.agents/skills/aigile-proof-codex-*/`, `AGENTS.md` - Codex roles, skills and managed guidance (`--for-codex`)
- `.claude/agents/`, `.claude/skills/`, `CLAUDE.md`, `.claude/settings.json` – Claude Code subagents, skill workflows, and project context (`--for-claude`)
- `.vscode/mcp.json`, `.mcp.json`, or `.codex/config.toml` – only if you pass `--with-mcp`
- `.aigile-proof-manifest.json` - owned-file hashes, target owners and per-client capabilities

To update later (e.g., after a version bump):
```bash
npx aigile-proof install --yes
```

### Clone-and-Run (No npm Install Needed)

```bash
# 1) Clone the repository once
git clone https://github.com/Gmark2000/AIgile-Proof.git ~/aigile-proof

# 2) In any target project
cd /path/to/your/project
node ~/aigile-proof/tools/cli.js install

# Optional: include MCP config
node ~/aigile-proof/tools/cli.js install --with-mcp

# Bundle (team + agents)
node ~/aigile-proof/tools/cli.js bundle
```

Optional convenience:
- Bash: `export AIGILE_PROOF_HOME="$HOME/aigile-proof"` then `node "$AIGILE_PROOF_HOME/tools/cli.js" install`
- PowerShell: `$env:AIGILE_PROOF_HOME = "$HOME/aigile-proof"` then `node "$env:AIGILE_PROOF_HOME/tools/cli.js" install`

---

### Custom Agents

Every supported platform gets the full AIgile Proof agent team out of the box, generated from the same source definitions in `core/agents/`.

Every agent on every platform writes its explanations, answers and document text in [ASD-STE100 Simplified Technical English](https://www.asd-ste100.org/). This means short sentences, approved words, one instruction per sentence and the active voice. Code, commands, file names and template headings stay unchanged.

**Claude Code** (`.claude/agents/`, `.claude/skills/`, `CLAUDE.md`)
- One [subagent](https://code.claude.com/docs/en/sub-agents) per role, delegated to with the `Agent` tool (`subagent_type: "qa"`) or addressed directly as `@agent-qa`
- Specialists inherit the full session toolset, including whatever MCP servers you have configured — only the two orchestrators are restricted, to `Read, Glob, Grep, Agent, TodoWrite, AskUserQuestion, WebFetch, WebSearch`, so "delegation-only" is enforced by the toolset and not just by the prompt
- Role-relevant AIgile Proof skills are preloaded per agent via the `skills:` frontmatter field
- Copilot/VS Code tool names in the source definitions are translated to their Claude Code equivalents (`runSubagent` → `Agent`, `vscode_askQuestions` → `AskUserQuestion`, `manage_todo_list` → `TodoWrite`)
- `CLAUDE.md` includes AIgile Proof project context; pre-existing or edited conflicting files are preserved and reported for manual resolution
- `.claude/settings.json` supplies read permissions for `.aigile-proof-core/`; user settings are never silently replaced
- `.mcp.json` when combined with `--with-mcp`

**GitHub Copilot** (`.github/agents/*.agent.md`)
- Strong system directives for persona maintenance
- YAML frontmatter with tools and handoffs (no pinned model)
- Subagent delegation through each host's native tool (`agent`/`runSubagent` in VS Code, `task` in Copilot CLI, custom-agent tools in the cloud agent)

Generated agents retain source references or appendices for transparency. Restore an edited output to its last generated content before reinstalling, or back it up and move it aside; reinstall never silently discards edits.

---

### Agent Skills (Claude Code)

`--for-claude` installs six AIgile Proof skills into `.claude/skills/`, following the open [Agent Skills](https://agentskills.io/) standard. They load on demand when a request matches their description, and each generated agent lists the skills relevant to its role.

| Skill | What it covers |
|-------|----------------|
| `aigile-proof-acceptance` | Spec criteria, sealed pre-code tests, holdouts, control runs, proof gate, and human approval |
| `aigile-proof-orchestration` | Routing matrix for the whole team, delegation protocol, sequencing rules, when to escalate |
| `aigile-proof-story-delivery` | Story readiness, task breakdown, implementation loop, definition of done, QA handoff |
| `aigile-proof-quality-gate` | Evidence gathering, risk scoring, and PASS / CONCERNS / FAIL / WAIVED decisions |
| `aigile-proof-spec-bridge` | Mapping spec phases (requirements, design, tasks) onto AIgile Proof artifacts and roles |
| `aigile-proof-workflow-creator` | Authoring and validating custom deterministic workflow definitions |

Two of these describe platform mechanics rather than pure process, so Claude Code gets hand-written versions from `core/skills-claude/`.

#### Workflow skills (Claude Code)

`--for-claude` additionally turns every agent command and every delivery workflow into its own invocable skill, so the whole method is reachable from the `/` menu:

| Skill | What it does |
|-------|--------------|
| `/aigile-proof` | Routing index — which agent, which workflow, and the sequencing rules |
| `/aigile-proof-<agent>-<command>` | One per agent command (33 of them): `/aigile-proof-dev-develop-story`, `/aigile-proof-po-create-story`, `/aigile-proof-qa-quality-gate`, ... |
| `/aigile-proof-workflow-<name>` | One per delivery workflow (6): the greenfield and brownfield sequences, rendered as a step table with the agent, artifact, and preconditions for each step |

Each workflow skill sets `disable-model-invocation: true` — they run when you ask for them, not on Claude's initiative — and accepts free-form context as `$ARGUMENTS`.

---

## Using AIgile Proof in your IDE

**Claude Code**
1) Run `/aigile-proof` for routing help, or ask directly ("use the po subagent to draft stories for FEAT-12")
2) Pin a specific specialist with `@agent-dev`, `@agent-qa`, … when you do not want Claude choosing for you
3) Type `/aigile-proof-` to browse the workflows, e.g. `/aigile-proof-dev-develop-story STORY-142`
4) Hand a whole piece of work to a coordinator by starting the session as one:
   ```bash
   claude --agent aigile-proof-orchestrator          # coordinates autonomously
   claude --agent aigile-proof-manual-orchestrator   # asks before every delegation
   ```
   Or pin it for the project with `"agent": "aigile-proof-orchestrator"` in `.claude/settings.json`. Spawning an orchestrator as a subagent also works — subagents nest up to three layers below the main conversation — but you only see its final summary
5) Run `/agents` to inspect or tweak the installed team

**GitHub Copilot**
1) Pick an agent for a role (e.g., PO, PM, Architect) from the Agents dropdown in Copilot Chat
2) Ask for help with a specific command (e.g., "\*help" or "\*create-epic")

In all cases, when you execute a task the agent loads the exact file from `.aigile-proof-core/tasks/...` and follows it step by step.

Key principles:
- Tasks are executable instructions; follow them exactly.
- Elicitation steps are mandatory; agents will ask for missing inputs.
- Save-to-docs prompts help persist artifacts under `docs/` for traceability.

---

## CLI Commands

After installation you can use:

| Command | Purpose |
|---------|---------|
| `npx aigile-proof install --yes` | Re-install / regenerate agents |
| `npx aigile-proof install --for-claude --yes` | Install the agent team for Claude Code |
| `npx aigile-proof install --for-codex --yes` | Install the agent team for OpenAI Codex |
| `npx aigile-proof install --for-copilot --yes` | Install the agent team for GitHub Copilot |
| `npx aigile-proof install --with-mcp --yes` | Include MCP config (`.vscode/mcp.json`, `.mcp.json`, or `.codex/config.toml`) |
| `npx aigile-proof bundle` | Build text bundles and regenerate the Claude Code plugin in `plugin/` |
| `npx aigile-proof status` | Show installed version, agents, agent count, skills, MCP info |
| `npx aigile-proof doctor` | Check manifest file hashes, installed agents, MCP configs, and workflows |
| `npx aigile-proof list:agents` | List installed agent IDs |
| `npx aigile-proof spec init` / `spec import` / `spec check` | Create, import (Spec Kit, OpenSpec, Kiro, Markdown), or validate `.aigile-proof/spec.yaml` |
| `npx aigile-proof seal` | Hash-lock each criterion's tests (test author; `--holdout <dir>`, `--reseal --reason`) |
| `npx aigile-proof gate` | Run the proof gate (`--holdout`, `--mutate`, `--trusted-base`) and write evidence (exit 0 PASS, 1 FAIL, 2 INCOMPLETE) |
| `npx aigile-proof keygen --out <priv> --pub <pub>` | Generate an Ed25519 key pair (`0600` private key) for cryptographic human sign-off |
| `npx aigile-proof approve --by "<name>"` | A person approves the latest PASS (`--sign-key <priv>`, `--ack-risks` when risk findings exist) |
| `npx aigile-proof verify` | Verify event log chain, latest PASS digest, working tree, and Ed25519 signatures (`--require-signed`) |
| `npx aigile-proof evidence` | Print the latest evidence report |
| `npx aigile-proof holdout pack <dir>` | Pack holdout tests into one value for the CI secret `AIGILE_PROOF_HOLDOUT` |
| `npx aigile-proof ci init` | Write `.github/workflows/aigile-proof.yml` |
| `npx aigile-proof audit` | Scan recent commits for test-gaming patterns (`--last`, `--diff`, `--agent-only`, `--fail-on`) |

The installer does not edit consumer `package.json` scripts automatically. If you want local shortcuts, you can add them manually:
```json
"scripts": {
  "aigile-proof:install": "aigile-proof install --yes",
  "aigile-proof:bundle": "aigile-proof bundle",
  "aigile-proof:status": "aigile-proof status",
  "aigile-proof:list": "aigile-proof list:agents"
}
```

The installer writes an `.aigile-proof-manifest.json` summarizing what was installed (version, targets, and hash-tracked file ownership). Re-running install updates it.

---

## MCP Servers (optional)

AIgile Proof can use local or remote MCP servers set up via `mcp/servers.json`. See the dedicated guide: `docs/mcp-servers.md`.

This repository includes examples for:
- Atlassian (Jira + Confluence): read-only defaults with tokens via prompts
- GitHub.com
- Playwright (browser automation and testing)
- Memory (long-lived notes)
- Sequential Thinking (multi-step orchestration)
- Context7 (external knowledge grounding)

Your IDE may translate these into tool lists automatically. Provide tokens/URLs when prompted.

---

## Where to get API keys and tokens

- Context7: Create or retrieve an API key from your Context7 account dashboard.
- Atlassian Cloud: Create an API token at https://id.atlassian.com/manage-profile/security/api-tokens
- GitHub: Create a PAT at https://github.com/settings/tokens or fine-grained tokens at https://github.com/settings/personal-access-tokens
- SonarQube: Generate tokens in your profile on the SonarQube server.

---

## Core Configuration (core/core-config.yaml)

Important keys used by tasks:
- devStoryLocation: docs/stories
- qa.qaLocation: docs/qa
- prd: prdFile, prdSharded, prdShardedLocation
- architecture: architectureFile, architectureSharded, architectureShardedLocation

Tasks and scaffolding respect these paths for saving outputs and docs.

---

## Output Docs Conventions

- Epics → `docs/epics/epic-{key-or-slug}.md`
- Stories → `docs/stories/story-{key-or-slug}.md`
- Tasks → `docs/tasks/task-{key-or-slug}.md`

Each file includes cross-links:
- Stories link back to their epic and to related stories.
- Tasks link to their parent story and epic (when available).

---

## Task Catalog by Role

Below are representative task files you can run via an agent:

### Analyst
- `core/tasks/facilitate-brainstorming-session.md`
- `core/tasks/market-research-from-context7.md`
- `core/templates/project-brief-tmpl.yaml` (template)
- `core/templates/market-research-tmpl.yaml` (template)

### Architect
- `core/tasks/code-arch-review-with-github.md`
- `core/tasks/document-project.md`
- `core/tasks/create-architecture-doc.md`

### Dev
- `core/tasks/check-story-implemented.md`
- `core/tasks/explain-story-from-jira.md`
- `core/tasks/implement-freeform-work-item.md`
- `core/tasks/implement-story-from-jira.md`
- `core/tasks/implement-unit-tests.md`
- `core/tasks/execute-checklist.md`
- `core/tasks/validate-next-story.md`

### PM
- `core/tasks/sync-jira-backlog.md`
- `core/tasks/create-prd-doc.md`
- `core/tasks/create-next-story.md`

### PO
- `core/tasks/create-jira-epic-from-confluence.md`
- `core/tasks/create-stories-from-epic.md`
- `core/tasks/create-tasks-for-story.md`
- `core/tasks/create-jira-story-from-confluence.md`
- `core/tasks/create-jira-story-from-text.md`
- `core/tasks/groom-jira-story.md`
- `core/tasks/create-prd-doc.md`

### QA
- `core/tasks/gate.md`
- `core/tasks/sonarqube-hotspot-review.md`
- `core/tasks/test-design.md`
- `core/tasks/verify-jira-story-e2e.md`
- `core/tasks/review-story.md`

### SM
- `core/tasks/standup-digest.md`

### UI / UX
- `core/tasks/figma-audit-design-system.md`
- `core/tasks/front-end-spec-from-design.md`

---

## Try it Now

```bash
# 1) Install into your repo
npx aigile-proof install --with-mcp

# 2) Open a PO agent in your IDE and run a flow
# Example: create an Epic from Confluence, then generate stories and tasks
#   *create-epic
#   *create-stories
#   *create-tasks

# 3) Check generated docs
#   docs/epics/*.md
#   docs/stories/*.md
#   docs/tasks/*.md

# 4) Bundle for external use (optional)
npx aigile-proof bundle
```

---

## Contributing, Security, and License

- Contributing: see `CONTRIBUTING.md`
- Code of Conduct: see `CODE_OF_CONDUCT.md`
- Security policy and private reporting: see `SECURITY.md`
- Roadmap and priorities: see `ROADMAP.md`
- Changelog: see `CHANGELOG.md`
- License: Apache-2.0, see `LICENSE` and `NOTICE`
- Third-party material (BMAD-METHOD, GitHub awesome-copilot, both MIT): see `THIRD_PARTY_NOTICES.md`. AIgile Proof is not affiliated with or endorsed by either project.
