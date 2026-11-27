---
name: aigile-proof-copilot-spec-bridge
description: Use when mapping requirements, design and task specifications to
  AIgile Proof stories, ownership and quality gates before implementing a
  feature.
---

> **AIgile Proof resources:** paths under `.aigile-proof-core/` name the AIgile Proof resource folder. Use the workspace `.aigile-proof-core/` when it exists; otherwise read the same relative path from the `aigile-proof-core/` folder bundled in the installed `aigile-proof` Copilot plugin.

Resolve all .aigile-proof-core paths from the workspace root. Load only the task or reference needed for the current request. Follow task steps and elicit=true checkpoints exactly; never invent missing requirements. Read the project's applicable instructions first. Preserve user edits and ask before destructive actions. Use only tools actually available in copilot; shared references describe intent, not executable tool registrations. Missing MCP access is a blocker to report, not permission to fabricate results. Delegation and tool limits are instructions, not a sandbox policy. Inherit the user's model, approvals, trust and sandbox settings.


# Spec Bridge

1. Keep requirements, design and task documents under the project's existing documentation convention, commonly docs/specs/<feature>/. Do not require another editor's spec mode or directories.
2. Analyst and product owner establish value, constraints and independently testable acceptance criteria. Elicit missing requirements; do not invent them.
3. Architect connects design decisions to requirement IDs, alternatives, external contracts and migration risks. Request security review for authorization, permissions or retention changes.
4. Product owner and developer split approved work into independently verifiable tasks with requirement references and tests. Do not start implementation on an unready story.
5. Developer implements and tests; QA independently checks evidence against acceptance criteria. Use available native delegation. Report unavailable review as pending.
6. Update the specification and corresponding story together when scope changes. Keep tasks and validation evidence synchronized without changing protected story sections.

Resources: .aigile-proof-core/templates/story-tmpl.yaml, .aigile-proof-core/templates/architecture-tmpl.yaml, .aigile-proof-core/tasks/ and .aigile-proof-core/checklists/.
