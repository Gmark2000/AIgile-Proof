---
name: aigile-proof-copilot-goal
description: "Use when asked to deliver a goal end-to-end: clarify acceptance,
  research, design, implement, and request independent QA with evidence."
---

> **AIgile Proof resources:** paths under `.aigile-proof-core/` name the AIgile Proof resource folder. Use the workspace `.aigile-proof-core/` when it exists; otherwise read the same relative path from the `aigile-proof-core/` folder bundled in the installed `aigile-proof` Copilot plugin.

Resolve all .aigile-proof-core paths from the workspace root. Load only the task or reference needed for the current request. Follow task steps and elicit=true checkpoints exactly; never invent missing requirements. Read the project's applicable instructions first. Preserve user edits and ask before destructive actions. Use only tools actually available in copilot; shared references describe intent, not executable tool registrations. Missing MCP access is a blocker to report, not permission to fabricate results. Delegation and tool limits are instructions, not a sandbox policy. Inherit the user's model, approvals, trust and sandbox settings.

# Goal Delivery

1. Establish the objective, acceptance criteria, constraints, out-of-scope work and evidence required for completion. Reuse approved requirements; ask only for genuinely missing decisions. Tasks with elicit=true always require user interaction.
2. Route research and requirements to the analyst and product owner. Record sources, assumptions and unresolved questions. Research current official documentation when framework or tool behavior is uncertain.
3. Route architecture decisions to the architect and UI/UX specialists when applicable. Obtain required human approval before implementation. Keep changes proportional to the objective.
4. Before any code that changes behavior, have QA write acceptance tests from the criteria and seal them with the aigile-proof-acceptance skill. Keep holdout tests outside the repository.
5. Give the developer an approved, testable work item. Implement in small reversible steps with corresponding tests. Run a focused check after each change; fix local failures before expanding scope. Preserve unrelated user edits.
6. Request an independent QA review against the acceptance criteria, including the proof gate with the holdout tests. A developer's self-tests are evidence, not independent certification. If delegation is unavailable, report QA as pending instead of inventing a review.
7. Report the gate decision, changed artifacts, exact validation results, unmet criteria and blockers. Stop at required approval checkpoints. Never publish, deploy, commit or alter permissions without authorization.

Use available native specialist delegation, not another editor's tool syntax. Maintain a visible checklist for multi-step work. Shared task instructions are in .aigile-proof-core/tasks/, quality checklists in .aigile-proof-core/checklists/, artifact templates in .aigile-proof-core/templates/ and delivery sequences in .aigile-proof-core/workflows/.
Invoke /aigile-proof-copilot-goal in a skill-capable Copilot session. This workflow does not register a native /goal command. Copilot CLI owns /goal [OBJECTIVE], an alias for /autopilot that starts or refocuses autonomous work. Without an objective it infers intent from context. These are not Codex goal controls; do not claim editor-native /goal support or enter autopilot automatically.
