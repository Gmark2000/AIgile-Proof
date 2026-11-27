---
name: aigile-proof-copilot-prompt-architecture-technical-proj-e702d7dd
description: Analyze the project structure, architecture, and design patterns.
---

> **AIgile Proof resources:** paths under `.aigile-proof-core/` name the AIgile Proof resource folder. Use the workspace `.aigile-proof-core/` when it exists; otherwise read the same relative path from the `aigile-proof-core/` folder bundled in the installed `aigile-proof` Copilot plugin.

Resolve all .aigile-proof-core paths from the workspace root. Load only the task or reference needed for the current request. Follow task steps and elicit=true checkpoints exactly; never invent missing requirements. Read the project's applicable instructions first. Preserve user edits and ask before destructive actions. Use only tools actually available in copilot; shared references describe intent, not executable tool registrations. Missing MCP access is a blocker to report, not permission to fabricate results. Delegation and tool limits are instructions, not a sandbox policy. Inherit the user's model, approvals, trust and sandbox settings.

## Adapted Prompt Execution Context

Native prompt: .github/prompts/architecture/technical-project-analyze.prompt.md. This skill does not select an agent, model, or permission policy.

Source agent: "agent". Use the current host agent only within its existing permissions.

Resolve required VS Code context tokens such as ${selection}, ${file}, ${workspaceFolder}, ${input:name} and #file: references from supplied context or permitted file access. Ask for missing inputs before proceeding; never invent editor state or blindly expand strings. Preserve literal examples (including code containing ${...} or #file:) unchanged. When running as a worker, return missing inputs, consent requests, and unavailable capabilities to the parent.

Use the user's request as arguments only after the execution context checks above. Source: .aigile-proof-core/prompts/architecture/technical-project-analyze.prompt.md


Your goal is to produce a comprehensive, actionable analysis of the codebase structure, architecture, and dependencies.


# Primary objectives:

Repository scanning — produce a navigable map of the codebase (file tree, module/package boundaries, important files).
Architecture visualization — produce diagrams showing components, services, key modules, data flows, and integration points.
Dependency analysis — enumerate external (third-party) and internal dependencies, versions where available, license risks, and high-level vulnerability pointers.

# Deliverables (formats required):
`docs/architecture.md` human-readable explanation of components, responsibilities, and integration points.
`docs/file-tree.md` — machine-readable tree (paths, sizes, lines).
`docs/internal-dependencies.mmd`. — Mermaid diagram of internal dependencies (packages/modules).
`docs/external-dependencies.mmd`. — Mermaid diagram of external dependencies (third-party services).

# Required output constraints:
JSON must be valid and include confidence scores (0.0–1.0) for inferred relationships.
Diagrams must be Mermaid syntax

# Permissions & safety:

Only read the code (no changes unless explicitly authorized).
Do not attempt to access external private services unless credentials are provided.
If execution environment differs from CI (e.g., Windows vs Linux), note differences and adapt commands.

# TODO checklist (actionable items) (agent must follow these steps):

- [ ] Run `.github/prompts/file-tree-generator.prompt.md` with VISUALIZATION_STYLE = Markdown List; produce `docs/file-tree.md` as output
- [ ] Run `.github/prompts/architecture-blueprint-generator.prompt.md` with appropriate parameters; produce `docs/architecture.md` as output
- [ ] Generate an internal dependency graph (internal packages/modules) and export as Mermaid to `docs/internal-dependencies.mmd`.
- [ ] Generate an external dependency graph (third-party services) and export as Mermaid to `docs/external-dependencies.mmd`.


# Behavior rules:
- MUST follow the TODO checklist step-by-step.
- NEVER modify existing files.
- NEVER hallucinate missing sections—if absent, report them.
- KEEP findings deterministic: if rerun without changes, produce consistent IDs and counts.
