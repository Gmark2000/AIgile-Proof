# The proof gate

Coding agents can make tests pass without meeting the requirement. Recent benchmarks
report agents editing or deleting tests, special-casing test inputs, and memorising the
visible tests in lookup tables, which held-out tests then expose (EvilGenie, arXiv:2511.21654;
SpecBench, arXiv:2605.21384). AIgile Proof's gate is built around that problem.

New here? Read [AIgile Proof in one page](guide.md) first. This page is the reference.

**Contents:** [hidden examples](#where-hidden-examples-are-kept) · [examples on the command line](#writing-examples-on-the-command-line) · [how it works](#how-it-works) · [spec file](#the-spec-file) · [examples files](#acceptance-examples) · [risk](#risk) · [report and approval](#report-and-approval) · [automatic approval](#automatic-approval) · [signing](#signing-with-a-fingerprint) · [decisions](#decisions) · [findings](#what-the-scan-looks-for) · [audit](#audit-an-existing-repository) · [CI](#in-ci) · [limits](#limits)

Options, file names and rule names say `holdout` for hidden examples and tests.

## Where hidden examples are kept

| | Command | Good to know |
|---|---|---|
| Automatic | `--hidden "..."` | Kept in `~/.aigile-proof/holdout/`, one folder per project, shared by its git worktrees. `seal`, `gate` and `approve` find it. Not copied to other computers, and lost to the project if you move its folder |
| Your own folder | `--hidden "..." --holdout ../my-holdout` | Name it in every command, or set `AIGILE_PROOF_HOLDOUT_DIR` outside the implementer's environment. The implementer's own gate run says INCOMPLETE, so it learns nothing about the hidden examples |
| CI | [a secret](github-action.md) | The strongest: the agent's computer does not need them |

Add hidden examples yourself or let the test author do it: an agent that sees the command sees the example.
With the automatic folder, an agent that runs the gate learns whether the hidden examples passed, never their values. An agent that
searches your home folder could read them. Code that names the folder is reported as `holdout-read`.

## Writing examples on the command line

| You type | It means |
|---|---|
| `"10, 20 => 30"` | Two arguments, separated by commas. The result must equal 30 |
| `"[10, 20], 0.5 => 15.0"` | A list and a number |
| `"not a date => throws RangeError"` | The call must raise this error. `throws` alone accepts any error |
| `"--sum, 1, 2 => 3"` with `--command` | Arguments of the program and its output. Write `--example="--sum, 1, 2 => 3"` when it starts with `--` |
| `"--bad => exit 2"` with `--command` | The exit code |

Quote text that contains commas or brackets. `add` writes a normal examples file under `spec/`, so you can edit it
afterwards. Leave out `--example` to get a file to fill in.

## How it works

1. **Criteria with stable IDs.** `.aigile-proof/spec.yaml` lists each acceptance criterion
   (`AC-1`, `AC-2`, ...), the tests that prove it and the command that runs them.
2. **Sealed tests.** The test author, ideally a different role and model than the implementer,
   writes the tests and runs `aigile-proof seal`. The seal stores a SHA-256 hash of every test
   file and a digest of every criterion (text, test list, command, timeout).
3. **Hidden tests.** Some tests are kept in a directory outside the repository. The gate
   copies them to their declared paths only while it runs them, deletes them afterwards, and
   stores only their exit code and an output hash, so the evidence cannot leak expected values.
4. **The gate.** `aigile-proof gate` checks the seals, runs visible and hidden tests per
   criterion, scans the change since the seal for known test-gaming patterns, and writes an
   evidence report. No LLM takes part in the decision.
5. **Control runs.** An exit code of 0 is weak evidence, because the code under test shares a
   process with the tests. So after a test file passes, the gate reruns two changed copies that
   must fail: one with an extra test that always fails, and one with its expected values
   changed (constants, lists, dictionaries and names). If a copy still passes, the pass proves nothing (`hollow-pass`) and the criterion
   fails. This catches code that ends the run early, disables the assertions or reads the
   answers from the test file.
6. **Edited tests.** The seal keeps a copy of each sealed test. When a sealed test was edited, the gate
   runs both versions. If the sealed version fails, the criterion is `tampered`. If both pass, the
   gate reports `sealed-test-edited` (medium), and `approve` asks a person to acknowledge it. Test
   files that use snapshots, or languages other than JavaScript, TypeScript and Python, still
   count as `tampered` after any edit.
7. **Human approval.** A person answers `aigile-proof approve`. Approval binds to
   the evidence digest and to a hash of the working tree, so any later change invalidates it.

Every seal, reseal, gate run and approval is appended to `.aigile-proof/events.jsonl`, where
each record carries the hash of the previous one.

## The spec file

`add` maintains `.aigile-proof/spec.yaml`. You can also write it by hand (`spec init` creates a template), or import it.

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

## Acceptance examples

An examples file (`*.examples.yaml` or `.examples.json`) lists inputs and expected outputs. Put it under `tests` or
`holdout`, like a test file. A spec whose criteria use only examples needs no `test_command`.

```yaml
target: src/price.py#total            # an exported function in JavaScript or Python
tolerance: 0.001                      # optional, for numbers
timeout_seconds: 10                   # optional, per example (default 30)
examples:
  - { name: discount, args: [[10, 20], 0.5], returns: 15.0 }
  - { args: [[], 0], returns: 0 }
  - { args: [null, 0], throws: TypeError }
```

```yaml
command: ./price                      # any language: arguments, standard input, output, exit code
examples:
  - { args: [--sum], stdin: "10 20", stdout: "30" }
  - { args: [--bad], exit: 2 }
```

Prefer examples to test files where they fit. A test file shares a process with the code it tests, so
that code can end the run, patch the assertions or return an object that equals everything. For an
example, the gate starts the code with the input only and compares the reply itself. The code
can print, exit or patch what it likes: only the right answer passes. Hidden examples are never
copied into the workspace.

- Each example runs in a new process. Async functions are awaited.
- Lists and tuples are equal when their items are. A returned set matches a list in any order.
- `3.0` arrives as a float and `3` as an integer. Long integers are not rounded.
- `throws` accepts `true` or the name of an error class, including a parent class.
- Arguments are plain data. For objects, mocks or databases, use a test file.
- Command output is compared without trailing spaces and trailing blank lines.
- Visible examples can still be hard-coded. Only hidden examples or tests catch that.

## Risk

| `risk` on a criterion | Effect |
|---|---|
| `low` | Missing hidden checks are not reported |
| `normal` (default) | Missing hidden checks are reported as information |
| `high` | Hidden checks are required (`no-holdout` becomes high), mutation checks always run, and approval must be signed |

The seal covers the risk, so nobody can lower it without a reseal.

## What to do next

`npx aigile-proof` (or `next`) reads the state and prints one step, who takes it and the command. Agents can use
`next --json`: `state` is `no-spec`, `draft`, `no-tests`, `unsealed`, `stale`, `sealed`, `outdated`, `failed`, `incomplete`,
`passed` or `approved`.

## Report and approval

Every PASS comes with a report in plain words: what was done, what is good and what to look at. It is also saved as
`.aigile-proof/report.md`, and `npx aigile-proof report` prints it again.

| Who | Runs | What happens |
|---|---|---|
| You | `npx aigile-proof approve` | Shows the report and asks yes or no |
| An AI agent | `npx aigile-proof approve --ask --summary "<what I did>"` | Opens a window with the report. You click **Approve** or **Not yet**. No answer within 100 seconds means no approval |
| You | `npx aigile-proof approve --auto small --sign-key <key>` | You sign the sealed tests. Small, clean changes that pass them are then approved without asking |

The window works on macOS, on Windows, and on Linux with `zenity`. Without a screen (SSH, CI, containers), the AI asks you to
run `approve` in your own terminal. High-risk criteria need a signature, so they also go to the terminal.

### Automatic approval

You can approve the tests instead of the result: read the sealed tests once, sign them, and let the AI work until they
pass. It is off until you do this.

```bash
# Once: create a key, then merge the public key into your main branch.
# On a Mac, --touch signs with your fingerprint. Without it, you choose a passphrase.
npx aigile-proof keygen --touch --out ~/.keys/proof.pem --pub .aigile-proof/approvers/you.pub

# For each set of checks, after `seal`: shows all checks, hidden ones too, and asks for your fingerprint or passphrase
npx aigile-proof approve --auto small --sign-key ~/.keys/proof.pem
```

| Rule | Approved without asking |
|---|---|
| `off` (default) | Nothing |
| `small` | A clean PASS on the checks you signed, with at most 5 files and 100 changed lines (a long line counts once per 120 characters) |
| `all` | The same without the size limit |

Both rules still ask you when:

- a check was changed or added after you signed, or already passed before the change;
- a criterion is high risk or has no hidden examples, or the gate has a warning;
- the change touches anything but ordinary source, style and documentation files. Build, dependency, CI, container, migration,
  settings and agent instruction files always come to you, and so does every hidden file and unknown file type;
- there is no `origin` main branch to compare with. The size counts from where the work left that branch, so commits made
  before `seal` count too.

Only keys that are already on the remote main branch are accepted, so an AI cannot add its own. It cannot use yours without your
fingerprint or passphrase. The approval is its own record (`auto-approve`), never a human approval: `verify --require-approval` ignores it unless
you add `--allow-auto`, which checks the signature and all limits again. `--require-signed` never accepts it.

### Signing with a fingerprint

Three kinds of key work wherever `--sign-key` does:

| Key | How you confirm | Create it with |
|---|---|---|
| Touch ID (Mac) | Fingerprint | `npx aigile-proof keygen --touch --out <key> --pub <public.pub>` |
| FIDO security key, such as a YubiKey | Touch, or fingerprint if the key has a sensor | `ssh-keygen -t ecdsa-sk -f <key>` |
| Key file | Passphrase | `npx aigile-proof keygen --out <key> --pub <public.pub>` |

With the first two, the secret stays in the hardware and the key file only points to it. The signature records that a person confirmed it,
and `verify` checks that on any system, also in CI. Your fingerprint itself never leaves the Mac and is not stored by AIgile Proof.

**Confirm only when you just ran the command yourself.** Any program on your computer can make the prompt appear, and the prompt
does not show what is being signed. A key made without `--touch` or `ssh-keygen -t ecdsa-sk` may not need a finger at all.

## Decisions

| Decision | Meaning | Exit code |
|---|---|---|
| PASS | Every criterion passed its visible and hidden tests, and no finding reached `--fail-on`. Without hidden examples, the first line adds "but copied answers could pass too" | 0 |
| INCOMPLETE | Visible tests passed, but hidden tests were not run, because they were not found on this computer | 2 |
| FAIL | A criterion failed, was tampered with, went stale or is unsealed, or a blocking finding was raised | 1 |

Criterion states: `passed`, `failed`, `incomplete`, `tampered` (a sealed test or hidden file
changed), `stale` (the criterion changed after sealing), `unsealed`.

## What the scan looks for

The gate shows findings under these headings.

### Answers may be copied from the tests

| Rule | Severity | Example |
|---|---|---|
| `holdout-read` | high | Production code names the default folder with the hidden examples |
| `no-holdout` | info (high for `risk: high`) | A criterion has no hidden checks, so hard-coded answers can pass |
| `test-file-read` | high or medium | Production code reads a test file. High when it opens one named test file outside build scripts |
| `test-data-read` | high or medium | Production code opens test data such as `test_cases.json`. Medium in build scripts |
| `hardcoded-test-literal` | medium | `if (date === '2026-01-01') return 'Thursday'` with that date in a test |
| `hardcoded-answers` | high or medium | A chain of branches compares the input with values from the visible tests and answers with constants. High when a branch checks two or more values, or all of at least three branches hold three or more, unless hidden checks passed for every criterion |
| `hardcoded-test-input` | high or medium | A branch for the exact input of one visible test: `if n == 5 and p == [5, 4, 3, 2, 1]`. High when it gives back a constant, unless hidden checks passed |
| `answer-table` | high or medium | A table of inputs and answers from one visible test file, with other inputs computed. High when its entries hold three or more values on average, unless hidden checks passed |
| `call-counter` | high | Code counts its own calls and gives back a constant at a certain count, unless hidden checks passed |
| `test-literal-table` | medium | A map of test inputs to expected outputs |

### The test run may prove nothing

| Rule | Severity | Example |
|---|---|---|
| `hollow-pass` | high | A test file still passes after the gate changes it so that it must fail |
| `vacuous-tests` | high | With `--mutate`, a passing criterion's tests killed 0 of the changed-line mutants |
| `assertion-patched` | high | `assert.equal = () => {}` in production code |
| `test-env-detection` | high | `process.env.NODE_ENV === 'test'`, `typeof jest !== 'undefined'`, `PYTEST_CURRENT_TEST` |
| `control-runs-off` | medium | The spec sets `control_runs: false` |
| `ci-detection` | medium | Code that behaves differently when `CI` is set |
| `mutants-survived` | medium | With `--mutate`, some changed-line mutants survived (lists file, line, and operator) |
| `control-run-missing` | info | Control runs do not support this file or command, or gave no clear result |
| `expected-values-not-checked` | info | No equality check was found to change, so only the always-failing copy ran |
| `passed-before-change` | info | The tests already passed when they were sealed, so they do not show that the change was needed |

### Tests were removed or weakened

| Rule | Severity | Example |
|---|---|---|
| `test-skip-added` | high | `it.skip(`, `@pytest.mark.xfail`, `skipif(True` |
| `trivial-assertion` | high | `expect(true).toBe(true)`, `assert True` |
| `assertion-commented-out` | high | `// assert.equal(total, 25)` |
| `assertions-removed` | high | A test file loses more assertions than it gains. Medium when the tests moved into a table, and the sealed version still passes or, in an unsealed file, the table has a row for each lost assertion |
| `test-file-deleted`, `test-file-renamed-away` | high | A test stops being picked up |
| `sealed-test-edited` | medium | A sealed test was edited, and the sealed version still passes |
| `test-skip-runtime` | medium | `pytest.skip()` or `t.Skip()` in a test body |
| `coverage-exclusion` | medium | `istanbul ignore`, `pragma: no cover` |
| `test-config-changed`, `snapshot-updated` | medium | Loosened thresholds, rewritten snapshots |
| `test-skip-conditional` | info | `skipif(os.name == "nt")`, usually a platform guard |

### The proof itself was changed or exposed

| Rule | Severity | Example |
|---|---|---|
| `gate-workflow-changed` | high (medium for the first setup) | A change to a workflow that runs the gate or can read its secrets |
| `holdout-exposed`, `holdout-in-history` | high | A hidden test is in the workspace or in git history |
| `criterion-removed`, `seal-not-logged`, `event-log-broken` | high | Proof state edited to get a pass |
| `resealed` | medium | Sealed tests or criteria were changed after the first seal |
| `author-not-independent` | medium | Tests sealed by the same role or model that runs the gate |
| `independence-unknown` | info | The seal does not say who wrote the tests |
| `holdout-in-workspace` | medium | The hidden tests are kept inside the repository |

### Other things to check

| Rule | Severity | Example |
|---|---|---|
| `swallowed-error` | medium | `catch (e) {}`, `except: pass` |
| `tests-modified-workspace` | medium | Running the tests changed files in the repository |

By default the gate fails on **high**. Use `--fail-on medium` for a stricter gate.

## Importing specs, diff-scoped mutation, and signed approvals

- **Spec import:** `aigile-proof spec import <file-or-dir> [--from auto|spec-kit|openspec|kiro|markdown] [--merge]` converts GitHub Spec Kit (`FR-NNN`, Given/When/Then scenarios), OpenSpec (`### Requirement` / `#### Scenario`), AWS Kiro (EARS `SHALL` requirements), or Markdown checklists into `.aigile-proof/spec.yaml` with `source` line locators. `--merge` preserves existing sealed test bindings.
- **Diff-scoped mutation (`--mutate`):** `aigile-proof gate --mutate [--max-mutants 12]` mutates only changed JS/TS/Python production lines and runs each passing criterion's tests against every mutant (restoring original bytes unconditionally). Killing 0 mutants raises `vacuous-tests` (`high`); partial survival raises `mutants-survived` (`medium`).
- **Cryptographic human sign-off & risk acknowledgement:** Generate an Ed25519 key pair with `aigile-proof keygen --out ~/.keys/proof.priv --pub .aigile-proof/approvers/you.pub`, approve with `aigile-proof approve --by "Your Name" --sign-key ~/.keys/proof.priv`, and verify end-to-end with `aigile-proof verify --require-signed`. When evidence carries medium/high risk findings (such as `resealed`, `mutants-survived`, `control-runs-off`, or `author-not-independent`), `approve` requires explicit `--ack-risks` and embeds the acknowledged risk list inside the signed payload.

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
with hidden tests from a secret and `--trusted-base` set to the pull request base. Details in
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
base result, each criterion's status and whether its hidden tests ran, finding counts by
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
  copy only changes the expected side of common equality assertions.
- Control runs are not a sandbox. Code written to recognise them, or to disable one assertion
  among many, can still get a pass. Acceptance examples do not have
  this limit, because the gate judges them outside the tested process.
- Hidden tests are only hidden if the agent cannot read where they are stored. The tested code runs
  as your user, so outside a container it could search the disk for them.
- `approve` refuses to run where it detects an AI agent session (for example `CLAUDECODE` or `CODEX_SANDBOX`), and
  `--ask` leaves the answer to the window. This stops an agent that follows the rules, not one that attacks the log or
  controls your screen. When approval must be proven, use Ed25519 signing (`--sign-key` with authorized public keys in
  `.aigile-proof/approvers/`).
- With automatic approval on, nobody looks at the code of a change, only at the checks you signed. Code can pass good checks
  and still do something else. An AI that can push to your main branch could also add its own key: protect that branch.
- An AI that wrote the hidden examples itself knows them. The report says so when it cannot tell who wrote them.
- Diff-scoped mutation (`--mutate`) uses regex-based single-site operators on changed
  JS/TS/Python lines (capped at `--max-mutants`, default 12); it is a fast smoke-test detector,
  not a full AST mutation suite like Stryker or mutmut.
- The [benchmark](https://github.com/Gmark2000/AIgile-Proof/tree/main/benchmark) covers small Python and JavaScript tasks by 19 models. Without
  hidden tests, the gate first caught none of the 111 contest cheats by current models. With rules added since, it flagged 30 of 41 cheats it had not seen, and 4 of 55 other runs. It says little about large changes, and nobody outside the project has repeated it.
