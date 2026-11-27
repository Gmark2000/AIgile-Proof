# The proof gate

Coding agents can make tests pass without meeting the requirement. Recent benchmarks
report agents editing or deleting tests, special-casing test inputs, and memorising the
visible tests in lookup tables, which held-out tests then expose (EvilGenie, arXiv:2511.21654;
SpecBench, arXiv:2605.21384). AIgile Proof's gate is built around that problem.

## How it works

1. **Criteria with stable IDs.** `.aigile-proof/spec.yaml` lists each acceptance criterion
   (`AC-1`, `AC-2`, ...), the tests that prove it and the command that runs them.
2. **Sealed tests.** The test author, ideally a different role and model than the implementer,
   writes the tests and runs `aigile-proof seal`. The seal stores a SHA-256 hash of every test
   file and a digest of every criterion (text, test list, command, timeout).
3. **Holdout tests.** Some tests are kept in a directory outside the repository. The gate
   copies them to their declared paths only while it runs them, deletes them afterwards, and
   stores only their exit code and an output hash, so the evidence cannot leak expected values.
4. **The gate.** `aigile-proof gate` checks the seals, runs visible and holdout tests per
   criterion, scans the change since the seal for known test-gaming patterns, and writes an
   evidence report. No LLM takes part in the decision.
5. **Human approval.** A person runs `aigile-proof approve --by "<name>"`. Approval binds to
   the evidence digest and to a hash of the working tree, so any later change invalidates it.

Every seal, reseal, gate run and approval is appended to `.aigile-proof/events.jsonl`, where
each record carries the hash of the previous one.

## Quick start

```bash
npx aigile-proof spec init          # writes .aigile-proof/spec.yaml
# fill in criteria; the test author writes tests (and holdout tests outside the repo)
npx aigile-proof seal --role qa --model <model-id> --holdout ../my-holdout
npx aigile-proof gate --role dev --model <model-id>       # implementer, local
npx aigile-proof gate --holdout ../my-holdout             # full proof
npx aigile-proof approve --by "Your Name"
```

Example `spec.yaml`:

```yaml
version: 1
title: Weekday lookup
test_command: node --test {files}      # {file} runs the command once per file
timeout_seconds: 600
require_independent_author: true
criteria:
  - id: AC-1
    text: Given an ISO date, weekday() returns the English weekday name.
    tests: [test/weekday.test.js]
    holdout: [test/weekday.holdout.test.js]
  - id: AC-2
    text: Given an invalid date, weekday() throws a RangeError.
    tests: [test/weekday-errors.test.js]
```

## Decisions

| Decision | Meaning | Exit code |
|---|---|---|
| PASS | Every criterion passed its visible and holdout tests, and no finding reached `--fail-on` | 0 |
| INCOMPLETE | Visible tests passed, but holdout tests were not run (no holdout directory) | 2 |
| FAIL | A criterion failed, was tampered with, went stale or is unsealed, or a blocking finding was raised | 1 |

Criterion states: `passed`, `failed`, `incomplete`, `tampered` (a sealed test or holdout file
changed), `stale` (the criterion changed after sealing), `unsealed`.

## What the scan looks for

| Rule | Severity | Example |
|---|---|---|
| `test-skip-added` | high | `it.skip(`, `@pytest.mark.xfail`, `t.Skip()` |
| `trivial-assertion` | high | `expect(true).toBe(true)`, `assert True` |
| `assertion-commented-out` | high | `// assert.equal(total, 25)` |
| `assertions-removed` | high | A test file loses more assertions than it gains |
| `test-file-deleted`, `test-file-renamed-away` | high | A test stops being picked up |
| `test-env-detection` | high | `process.env.NODE_ENV === 'test'`, `typeof jest !== 'undefined'`, `PYTEST_CURRENT_TEST` |
| `holdout-exposed`, `holdout-in-history` | high | A holdout file is in the workspace or in git history |
| `criterion-removed`, `seal-not-logged`, `event-log-broken` | high | Proof state edited to get a pass |
| `hardcoded-test-literal` | medium | `if (date === '2026-01-01') return 'Thursday'` with that date in a test |
| `test-literal-table` | medium | A map of test inputs to expected outputs |
| `ci-detection` | medium | Code that behaves differently when `CI` is set |
| `coverage-exclusion` | medium | `istanbul ignore`, `pragma: no cover` |
| `swallowed-error` | medium | `catch (e) {}`, `except: pass` |
| `test-config-changed`, `snapshot-updated` | medium | Loosened thresholds, rewritten snapshots |
| `author-not-independent` | medium | Tests sealed by the same role or model that runs the gate |
| `holdout-in-workspace`, `tests-modified-workspace` | medium | Weak holdout storage; tests that write into the repo |

By default the gate fails on **high**. Use `--fail-on medium` for a stricter gate.

## Audit an existing repository

`aigile-proof audit` needs no spec and no seal. It scans recent commits, marks those attributed
to an AI agent (by agent e-mail domains, bot or no-reply addresses, and "Generated with" notes,
not by first names), and lists findings per commit.

```bash
npx aigile-proof audit --last 100 --agent-only
npx aigile-proof audit --diff main             # your working tree against main
npx aigile-proof audit --fail-on high --json   # for CI
```

## In CI

`npx aigile-proof ci init` writes a GitHub workflow that runs the gate on every pull request
with holdout tests from a secret and `--trusted-base` set to the pull request base. Details in
[github-action.md](github-action.md).

| Rule | Severity | Meaning |
|---|---|---|
| `history-rewritten` | high | The event log does not extend the one on the trusted base |
| `trusted-base-missing` | high | The trusted base commit is not in the clone (use `fetch-depth: 0`) |
| `resealed-in-change` | medium | The pull request reseals criteria; the logged reason is shown |
| `no-trusted-baseline` | info | The target branch has no proof state yet |

## Evidence predicate v1

With signing on, the GitHub Action signs `latest.json` as the attestation subject, with the
predicate type `https://github.com/Gmark2000/AIgile-Proof/blob/main/docs/proof.md#evidence-predicate-v1`.
The predicate is the output of `aigile-proof ci predicate`: tool version, decision, `failOn`,
the evidence digest, spec and seal digests, git head, base and workspace digest, the trusted
base result, each criterion's status and whether its holdout tests ran, finding counts by
severity, and the runner.

## Limits

- The scan matches known patterns. A clean scan does not prove there was no gaming, and some
  findings are legitimate code. Every finding names a file and line for a human to judge.
- Locally, hashes and the hash-chained log catch edits, not a complete, consistent rewrite of
  `.aigile-proof/`. In CI, `--trusted-base` closes that gap by comparing with the target
  branch; see [github-action.md](github-action.md). The result that counts is the CI run.
- Holdout tests are only hidden if the agent cannot read where they are stored.
- `approve` refuses to run where it detects an AI agent session (for example `CLAUDECODE` or
  `CODEX_SANDBOX`), but it cannot prove that a person typed the command.
- AIgile Proof has not yet been evaluated in a controlled study.
