---
name: aigile-proof-copilot-quality-gate
description: Run the AIgile Proof quality gate on a story or change and issue a
  PASS, CONCERNS, FAIL, or WAIVED decision with evidence. Use when reviewing a
  story for release, assessing risk of a change, deciding if work meets quality
  standards, or asked for a quality gate or go/no-go.
---

> **AIgile Proof resources:** paths under `.aigile-proof-core/` name the AIgile Proof resource folder. Use the workspace `.aigile-proof-core/` when it exists; otherwise read the same relative path from the `aigile-proof-core/` folder bundled in the installed `aigile-proof` Copilot plugin.

Resolve all .aigile-proof-core paths from the workspace root. Load only the task or reference needed for the current request. Follow task steps and elicit=true checkpoints exactly; never invent missing requirements. Read the project's applicable instructions first. Preserve user edits and ask before destructive actions. Use only tools actually available in copilot; shared references describe intent, not executable tool registrations. Missing MCP access is a blocker to report, not permission to fabricate results. Delegation and tool limits are instructions, not a sandbox policy. Inherit the user's model, approvals, trust and sandbox settings.


# AIgile Proof Quality Gate

A gate is a documented, evidence-backed decision — not an opinion. Gather evidence first,
decide second, and always state what you could not verify.

## Evidence to gather

| Area | What to check |
|------|---------------|
| Requirements | Every acceptance criterion traced to a test or a verification note |
| Tests | Build passes; unit/integration/E2E run; new behavior covered; no skipped tests hiding failures |
| Risk | Blast radius of the change, reversibility, data migrations, auth/permission surface |
| Security | Input validation, secret handling, dependency changes, authorization paths |
| Non-functional | Performance-sensitive paths, accessibility, observability of new failure modes |
| Regression | Existing suites still green; adjacent features spot-checked |
| Debt | New shortcuts recorded, not hidden |

## Risk scoring

Score probability (low/medium/high) against impact (low/medium/high) for each finding. Anything
high impact plus medium-or-higher probability is a blocker regardless of test results.

## Decisions

- **PASS** — all criteria met, evidence present, no unresolved high or medium finding.
- **CONCERNS** — ships, but with named residual risk, an owner, and a follow-up item. Use when
  findings are real but neither high impact nor likely.
- **FAIL** — an acceptance criterion is unmet, the build or tests fail, or a high-impact finding
  is unresolved. State exactly what must change to reach PASS.
- **WAIVED** — a known failure is accepted by an explicit human decision. Record who waived it,
  why, the expiry or follow-up, and the compensating control. Never self-waive.

## Output format

```
Gate: <PASS|CONCERNS|FAIL|WAIVED>
Scope: <story/change id and what was reviewed>

Evidence
- <check> → <result>

Findings
- [<severity>] <finding> → <required action / owner>

Not verified
- <what you could not check and why>
```

## Rules

- Never issue PASS on unverified claims. If you did not run it, say so.
- Quote the failing output rather than paraphrasing it.
- Separate "must fix to ship" from "should improve later"; do not inflate style nits to blockers.
- The gate is advisory to a human decision maker on release; be direct about the recommendation.

## Resources

- Gate template: `.aigile-proof-core/templates/qa-gate-tmpl.yaml`
- Test level guidance: `.aigile-proof-core/data/test-levels-framework.md`
- Test priorities: `.aigile-proof-core/data/test-priorities-matrix.md`
