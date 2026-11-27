---
name: aigile-proof-copilot-resources
description: Use when choosing an AIgile Proof checklist, template, instruction,
  task, or delivery workflow for an artifact.
---

> **AIgile Proof resources:** paths under `.aigile-proof-core/` name the AIgile Proof resource folder. Use the workspace `.aigile-proof-core/` when it exists; otherwise read the same relative path from the `aigile-proof-core/` folder bundled in the installed `aigile-proof` Copilot plugin.

Resolve all .aigile-proof-core paths from the workspace root. Load only the task or reference needed for the current request. Follow task steps and elicit=true checkpoints exactly; never invent missing requirements. Read the project's applicable instructions first. Preserve user edits and ask before destructive actions. Use only tools actually available in copilot; shared references describe intent, not executable tool registrations. Missing MCP access is a blocker to report, not permission to fabricate results. Delegation and tool limits are instructions, not a sandbox policy. Inherit the user's model, approvals, trust and sandbox settings.

Browse .aigile-proof-core/checklists/, .aigile-proof-core/templates/, .aigile-proof-core/data/, .aigile-proof-core/instructions/ and .aigile-proof-core/workflows/. Select by artifact and role; read only the relevant files. Apply technology instructions only to matching code. Preserve template sections and required user elicitation. Do not treat source agent tool lists as client configuration.
