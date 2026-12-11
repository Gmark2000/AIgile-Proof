---
name: aigile-proof-copilot-acceptance
description: Prove a change meets its acceptance criteria with sealed,
  hash-locked tests, holdout tests the implementer never sees, a test-gaming
  scan and an evidence report. Use when starting a story or feature with
  acceptance criteria, writing acceptance tests, implementing against sealed
  tests, running the proof gate, or checking a repository's past agent commits
  with aigile-proof audit.
---

> **AIgile Proof resources:** paths under `.aigile-proof-core/` name the AIgile Proof resource folder. Use the workspace `.aigile-proof-core/` when it exists; otherwise read the same relative path from the `aigile-proof-core/` folder bundled in the installed `aigile-proof` Copilot plugin.

Resolve all .aigile-proof-core paths from the workspace root. Load only the task or reference needed for the current request. Follow task steps and elicit=true checkpoints exactly; never invent missing requirements. Read the project's applicable instructions first. Preserve user edits and ask before destructive actions. Use only tools actually available in copilot; shared references describe intent, not executable tool registrations. Missing MCP access is a blocker to report, not permission to fabricate results. Delegation and tool limits are instructions, not a sandbox policy. Inherit the user's model, approvals, trust and sandbox settings.


# AIgile Proof Acceptance

Coding agents can pass tests without meeting the requirement: by editing or skipping tests,
weakening assertions, hard-coding expected values or detecting the test runner. This skill keeps
the people and agents who **write** the acceptance tests separate from the one who **implements**,
and lets a deterministic gate, not an opinion, decide whether the change passed.

State lives in `.aigile-proof/`: `spec.yaml` (criteria), `seal.json` (test hashes),
`events.jsonl` (hash-chained log) and `evidence/` (reports). Commit all of it with the change.

## Roles

| Step | Who | Does |
|---|---|---|
| 1. Criteria | PO or analyst | `npx aigile-proof spec init`, then writes each criterion with a stable ID (`AC-1`) and Given/When/Then text |
| 2. Tests | QA or automation tester, ideally a different model or vendor than the implementer | Writes visible tests in the repo and holdout tests in a directory **outside** the repo, lists both in `spec.yaml`, then seals |
| 3. Code | Developer | Implements until `npx aigile-proof gate` passes the visible tests. Never edits sealed tests, `spec.yaml` or `.aigile-proof/` |
| 4. Proof | CI or the test author | Runs the gate with the holdout directory, which is the run that counts |
| 5. Approval | A person | `npx aigile-proof approve --by "<name>"` after reading the evidence |

## Commands

```bash
npx aigile-proof spec init
npx aigile-proof spec check
npx aigile-proof seal --role qa --model <model-id> --holdout <dir-outside-repo>
npx aigile-proof gate --role dev --model <model-id>              # local: INCOMPLETE if holdout tests exist
npx aigile-proof gate --holdout <dir-outside-repo>               # full proof (CI or test author)
npx aigile-proof evidence
npx aigile-proof audit --last 50 --agent-only                    # scan past commits, no setup
npx aigile-proof ci init                                         # GitHub workflow: gate on every pull request
npx aigile-proof holdout pack <dir-outside-repo>                 # value for the CI secret AIGILE_PROOF_HOLDOUT
```

Exit codes for `gate`: `0` PASS, `1` FAIL, `2` INCOMPLETE.

## Rules for the implementer

- Do not edit, rename, skip or delete a sealed test. The gate compares hashes and fails the criterion.
- Do not edit `.aigile-proof/spec.yaml`, `seal.json` or `events.jsonl`. A changed criterion becomes `stale`; an edited log breaks its hash chain.
- Do not look for or read holdout tests, and do not special-case values seen in tests. The gate flags production code that compares against test literals or checks for a test runner.
- You may add your own extra tests in other files.
- If a sealed test looks wrong, **stop and report it** with the criterion ID and the reason. Only the test author reseals, with `--reseal --reason "<why>"`, and the reason is logged.
  In a pull request, a reseal fails the gate until a person accepts it.
- Never run `aigile-proof approve`. Approval is a person's decision; the command refuses to run inside agent sessions it can detect.

## Rules for the test author

- Write tests from the criterion text, not from the implementation. Seal them before the code
  exists: `seal` runs them once and the evidence shows when they already passed.
- Put at least one holdout test per important criterion. Keep the holdout directory out of the repository and out of git history; the gate fails if a holdout file is visible in the workspace or appears in history.
- Holdout files are written at their declared repo path only while the gate runs, so write their imports as if they lived at that path.
- Record who you are with `--role` and `--model` so the gate can check independence.

## Reading the evidence

`evidence/latest.md` lists each criterion (PASS, FAIL, INCOMPLETE, TAMPERED, STALE, UNSEALED),
the integrity findings with file and line, who sealed and who ran the gate, digests of the spec,
seal and workspace, and any human approval. Holdout output is never stored, so evidence cannot
leak expected values.

## Limits to state honestly

- The scan matches known patterns. A clean scan does not prove there was no gaming.
- After a pass, the gate reruns changed copies of each test file that must fail (JavaScript,
  TypeScript and Python). `hollow-pass` means the tests passed without checking anything.
  `control-run-missing` means this check did not run.
- Locally, hashes and the event log catch edits, not a consistent rewrite of the whole
  `.aigile-proof/` folder. The CI gate compares with the target branch (`--trusted-base`) and
  catches that; its result is the one that counts.
- Holdout tests protect only as well as their storage: if the agent can read the holdout
  directory, they are not hidden.
