---
name: aigile-proof-copilot-acceptance
description: Prove a change meets its acceptance criteria with sealed,
  hash-locked tests, hidden tests the implementer never sees, a test-gaming scan
  and an evidence report. Use when starting a story or feature with acceptance
  criteria, writing acceptance tests, implementing against sealed tests, running
  the proof gate, or checking a repository's past agent commits with
  aigile-proof audit.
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
| 1. Criteria | PO or analyst | States what must be true, one criterion each |
| 2. Tests | QA or automation tester, ideally a different model or vendor than the implementer | Runs `npx aigile-proof add` once per criterion, with visible examples and hidden ones in a directory **outside** the repo, then `seal` |
| 3. Code | Developer | Implements until `npx aigile-proof gate` passes the visible tests. Never edits sealed tests, `spec.yaml` or `.aigile-proof/` |
| 4. Proof | CI or the test author | Runs the gate with the hidden tests, which is the run that counts |
| 5. Report | The agent that finished the work | Gives the user the gate's report in chat, then runs `npx aigile-proof approve --ask` |
| 6. Approval | A person | Answers the window, or runs `npx aigile-proof approve` |

Every command prints the next step. `npx aigile-proof next --json` names the state, who acts and the command.

## Examples first

Prefer examples to a test file when the criterion is about input and output. `add` writes the criterion and its files:

```bash
npx aigile-proof add "total() applies the discount" --target src/price.py#total \
  --example "[10, 20], 0.5 => 15.0" --example "null, 0 => throws TypeError" \
  --hidden "[8], 0.25 => 6.0" --holdout <dir-outside-repo>
```

Use `--command "./program"` for any language (`"1, 2 => 3"`, `"bad => exit 2"`) and `--tests <file>` for existing test
files. The files look like this, and you can edit them before sealing. The gate compares the results in its own process, so the code cannot influence the verdict.

```yaml
target: src/price.py#total        # exported JavaScript or Python function; or `command: ./price`
examples:
  - { args: [[10, 20], 0.5], returns: 15.0 }
  - { args: [null, 0], throws: TypeError }
```

With `command`, use `args`, `stdin`, `stdout` and `exit`. Use a test file for objects, mocks, databases or user interfaces.

Set `risk: high` on criteria about money, security, data loss or migrations: the gate then needs hidden
checks, runs mutation checks and requires a signed approval. Use `risk: low` for trivial changes.

## Commands

```bash
npx aigile-proof add "<criterion>" --target <file>#<function> --example "<input> => <result>"
npx aigile-proof spec check
npx aigile-proof seal --role qa --model <model-id> --holdout <dir-outside-repo>
npx aigile-proof gate --role dev --model <model-id>              # local: INCOMPLETE if hidden tests exist
npx aigile-proof gate --holdout <dir-outside-repo>               # full proof (CI or test author)
npx aigile-proof evidence
npx aigile-proof audit --last 50 --agent-only                    # scan past commits, no setup
npx aigile-proof ci init                                         # GitHub workflow: gate on every pull request
npx aigile-proof holdout pack <dir-outside-repo>                 # value for the CI secret AIGILE_PROOF_HOLDOUT
```

Exit codes for `gate`: `0` PASS, `1` FAIL, `2` INCOMPLETE.

## Rules for the implementer

- Do not edit, rename, skip or delete a sealed test. The gate judges the sealed version, reports the edit and fails the criterion if the sealed version does not pass.
- Do not edit `.aigile-proof/spec.yaml`, `seal.json` or `events.jsonl`. A changed criterion becomes `stale`; an edited log breaks its hash chain.
- Do not look for or read hidden tests, and do not special-case values seen in tests. The gate flags production code that compares against test literals or checks for a test runner.
- You may add your own extra tests in other files.
- If a sealed test looks wrong, **stop and report it** with the criterion ID and the reason. Only the test author reseals, with `--reseal --reason "<why>"`, and the reason is logged.
  In a pull request, a reseal fails the gate until a person accepts it.
- Approval is a person's decision. You may only ask, as described below.

## Report and ask for approval

After a PASS, do this without being asked:

1. Give the user the report that `gate` printed, in plain words: what was done, what is good, what to look at. Do not
   leave out or soften a point under "What to look at". `npx aigile-proof report` prints it again.
2. If it says "Approved automatically", tell the user and stop.
3. Otherwise run `npx aigile-proof approve --ask --summary "<what you did, in one sentence>"`. A window with the report
   opens and the user answers. If they say no, ask what they want changed. If no window can open, ask them to run
   `npx aigile-proof approve` in their own terminal.

Never answer the window yourself, use `approve --by`, or write to `.aigile-proof/`. If the user does not want to
approve every small change, point to `npx aigile-proof help approve` (`--auto`): they sign the sealed tests in their own
terminal. Never try to switch it on, and never add a key to `.aigile-proof/approvers/`.

## Rules for the test author

- Write tests from the criterion text, not from the implementation. Seal them before the code
  exists: `seal` runs them once and the evidence shows when they already passed.
- Put at least one hidden example or test on every criterion that is not low risk. Without one, hard-coded answers pass. Keep the hidden tests out of the repository and out of git history; the gate fails if a hidden file is visible in the workspace or appears in history.
- Hidden files are written at their declared repo path only while the gate runs, so write their imports as if they lived at that path.
- Record who you are with `--role` and `--model` so the gate can check independence.

## Reading the evidence

`evidence/latest.md` lists each criterion (PASS, FAIL, INCOMPLETE, TAMPERED, STALE, UNSEALED),
the integrity findings with file and line, who sealed and who ran the gate, digests of the spec,
seal and workspace, and any human approval. Hidden output is never stored, so evidence cannot
leak expected values.

## Limits to state honestly

- The scan matches known patterns. A clean scan does not prove there was no gaming.
- After a pass, the gate reruns changed copies of each test file that must fail (JavaScript,
  TypeScript and Python). `hollow-pass` means the tests passed without checking anything.
  `control-run-missing` means this check did not run.
- Locally, hashes and the event log catch edits, not a consistent rewrite of the whole
  `.aigile-proof/` folder. The CI gate compares with the target branch (`--trusted-base`) and
  catches that; its result is the one that counts.
- Hidden tests protect only as well as their storage: if the agent can read them there,
  they are not hidden.
