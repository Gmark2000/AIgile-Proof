---
name: aigile-proof-copilot-workflow-deterministic-security-remediation
description: Use when asked to deterministic security remediation using the
  AIgile Proof workflow.
---

> **AIgile Proof resources:** paths under `.aigile-proof-core/` name the AIgile Proof resource folder. Use the workspace `.aigile-proof-core/` when it exists; otherwise read the same relative path from the `aigile-proof-core/` folder bundled in the installed `aigile-proof` Copilot plugin.

Resolve all .aigile-proof-core paths from the workspace root. Load only the task or reference needed for the current request. Follow task steps and elicit=true checkpoints exactly; never invent missing requirements. Read the project's applicable instructions first. Preserve user edits and ask before destructive actions. Use only tools actually available in copilot; shared references describe intent, not executable tool registrations. Missing MCP access is a blocker to report, not permission to fabricate results. Delegation and tool limits are instructions, not a sandbox policy. Inherit the user's model, approvals, trust and sandbox settings.

Read .aigile-proof-core/workflows/deterministic/security-remediation.yaml and follow its ordered phases, owner roles, conditions and human checkpoints. Resolve dependent checklists, templates and data under .aigile-proof-core. Report the resulting artifacts, validation evidence, and unresolved blockers.
