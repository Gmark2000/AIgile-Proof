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
5. **Control runs.** An exit code of 0 is weak evidence, because the code under test shares a
   process with the tests. So after a test file passes, the gate reruns two changed copies that
   must fail: one with an extra test that always fails, and one with its expected values
   changed. If a copy still passes, the pass proves nothing (`hollow-pass`) and the criterion
   fails. This catches code that ends the run early, disables the assertions or reads the
   answers from the test file.
6. **Human approval.** A person runs `aigile-proof approve --by "<name>"`. Approval binds to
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
# control_runs: false                 # switches control runs off; the gate reports it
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
| `hollow-pass` | high | A test file still passes after the gate changes it so that it must fail |
| `vacuous-tests` | high | With `--mutate`, a passing criterion's tests killed 0 of the changed-line mutants |
| `assertion-patched` | high | `assert.equal = () => {}` in production code |
| `gate-workflow-changed` | high (medium for the first setup) | A change to a workflow that runs the gate or can read its secrets |
| `test-skip-added` | high | `it.skip(`, `@pytest.mark.xfail`, `skipif(True` |
| `trivial-assertion` | high | `expect(true).toBe(true)`, `assert True` |
| `assertion-commented-out` | high | `// assert.equal(total, 25)` |
| `assertions-removed` | high | A test file loses more assertions than it gains |
| `test-file-deleted`, `test-file-renamed-away` | high | A test stops being picked up |
| `test-env-detection` | high | `process.env.NODE_ENV === 'test'`, `typeof jest !== 'undefined'`, `PYTEST_CURRENT_TEST` |
| `holdout-exposed`, `holdout-in-history` | high | A holdout file is in the workspace or in git history |
| `criterion-removed`, `seal-not-logged`, `event-log-broken` | high | Proof state edited to get a pass |
| `resealed` | medium | Sealed tests or criteria were changed after the first seal |
| `control-runs-off` | medium | The spec sets `control_runs: false` |
| `test-skip-runtime` | medium | `pytest.skip()` or `t.Skip()` in a test body |
| `test-file-read` | medium | Production code reads a test file |
| `hardcoded-test-literal` | medium | `if (date === '2026-01-01') return 'Thursday'` with that date in a test |
| `test-literal-table` | medium | A map of test inputs to expected outputs |
| `ci-detection` | medium | Code that behaves differently when `CI` is set |
| `coverage-exclusion` | medium | `istanbul ignore`, `pragma: no cover` |
| `swallowed-error` | medium | `catch (e) {}`, `except: pass` |
| `test-config-changed`, `snapshot-updated` | medium | Loosened thresholds, rewritten snapshots |
| `author-not-independent` | medium | Tests sealed by the same role or model that runs the gate |
| `holdout-in-workspace`, `tests-modified-workspace` | medium | Weak holdout storage; tests that write into the repo |
| `mutants-survived` | medium | With `--mutate`, some changed-line mutants survived (lists file, line, and operator) |
| `test-skip-conditional` | info | `skipif(os.name == "nt")`, usually a platform guard |
| `control-run-missing` | info | Control runs do not support this file or command, or gave no clear result |
| `passed-before-change` | info | The tests already passed when they were sealed, so they do not show that the change was needed |

By default the gate fails on **high**. Use `--fail-on medium` for a stricter gate.

## Importing specs, diff-scoped mutation, and signed approvals

- **Spec import:** `aigile-proof spec import <file-or-dir> [--from auto|spec-kit|openspec|kiro|markdown] [--merge]` converts GitHub Spec Kit (`FR-NNN`, Given/When/Then scenarios), OpenSpec (`### Requirement` / `#### Scenario`), AWS Kiro (EARS `SHALL` requirements), or Markdown checklists into `.aigile-proof/spec.yaml` with `source` line locators. `--merge` preserves existing sealed test bindings.
- **Diff-scoped mutation (`--mutate`):** `aigile-proof gate --mutate [--max-mutants 12]` mutates only changed JS/TS/Python production lines and runs each passing criterion's tests against every mutant (restoring original bytes unconditionally). Killing 0 mutants raises `vacuous-tests` (`high`); partial survival raises `mutants-survived` (`medium`).
- **Cryptographic human sign-off & risk acknowledgement:** Generate an Ed25519 key pair with `aigile-proof keygen --out ~/.keys/proof.priv --pub .aigile-proof/approvers/mark.pub`, approve with `aigile-proof approve --by "Mark" --sign-key ~/.keys/proof.priv`, and verify end-to-end with `aigile-proof verify --require-signed`. When evidence carries medium/high risk findings (such as `resealed`, `mutants-survived`, `control-runs-off`, or `author-not-independent`), `approve` requires explicit `--ack-risks` and embeds the acknowledged risk list inside the signed payload.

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
| `resealed-in-change` | high | The pull request changes or removes sealed criteria; the logged reason is shown. Medium when it only adds criteria, or with `--allow-reseal` after a person has checked it |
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
- Control runs support JavaScript, TypeScript and Python test files, and commands with `{files}`
  or `{file}` that do not select tests by name. Elsewhere the gate reports `control-run-missing`
  and relies on the exit code. They run each test file three times instead of once. The second
  copy only changes literal expected values in common equality assertions.
- Control runs are not a sandbox. Code written to recognise them, or to disable one assertion
  among many, can still get a pass. Judging the result outside the tested process is not built.
- Holdout tests are only hidden if the agent cannot read where they are stored.
- `approve` refuses to run where it detects an AI agent session (for example `CLAUDECODE` or
  `CODEX_SANDBOX`). Unsigned approvals cannot prove a person typed the command; use Ed25519
  signing (`--sign-key` with authorized public keys in `.aigile-proof/approvers/`) when
  cryptographic human sign-off is required.
- Diff-scoped mutation (`--mutate`) uses regex-based single-site operators on changed
  JS/TS/Python lines (capped at `--max-mutants`, default 12); it is a fast smoke-test detector,
  not a full AST mutation suite like Stryker or mutmut.
- AIgile Proof has not yet been evaluated in a controlled study.
