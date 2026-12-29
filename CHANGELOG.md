# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.3.0] - 2026-12-29

### Security
- Control runs now change lists, tuples, dictionaries, `None` and named expected values. Before, an
  object that equals everything passed when the expected value was not a number, string or boolean.
- Tested code no longer inherits `AIGILE_PROOF_HOLDOUT`, the packed holdout tests.
- The changed copies no longer contain fixed words that code under test can look for.

### Added
- `aigile-proof add "<outcome>"`: writes a criterion and its examples from the command line, visible or hidden, so no
  YAML is needed. It also accepts existing test files with `--tests`.
- `--hidden` no longer needs a folder: hidden examples are kept in `~/.aigile-proof/holdout/`, and `seal`, `gate`, `approve` and
  `holdout pack` find them. `--holdout <dir>` still chooses your own folder.
- `holdout-read`: production code names that folder.
- [AIgile Proof in one page](docs/guide.md): the five steps, three words and what the results mean. `docs/proof.md` is now the reference.
- A PASS without hidden examples says "but copied answers could pass too" in its first line, in the report title and in the evidence,
  and no longer says "No known signs of cheating". Decisions and exit codes are unchanged.
- A plain report after every PASS (`report`, `.aigile-proof/report.md`): what was done, what is good, what to look at.
- `approve --ask`: an AI agent opens a window with the report, and the person answers. The installed instructions for Claude
  Code, Codex and Copilot tell the AI to report and ask by itself.
- `approve --auto small|all --sign-key <key>`: a person signs the locked checks, hidden ones included, and clean
  changes that pass them are approved without asking. The key needs a passphrase or a fingerprint and must already be on the remote main branch, so an
  AI cannot switch this on. Changes to build, CI, dependency or settings files always go to a person. Logged as `auto-approve`;
  `verify --require-approval` ignores it unless `--allow-auto` is given, which checks the signature and limits again.
- Signing with a fingerprint: `keygen --touch` creates a Touch ID key on a Mac, and `--sign-key` accepts FIDO security keys. `verify` checks that a
  person confirmed the signature.
- `keygen` asks for a passphrase in a terminal, and `approve --sign-key` accepts such keys.
- The report counts the change from the main branch, and says when it is not known who wrote the hidden examples.
- Ctrl+C in the questions of `install` now cancels; before, it installed.
- `aigile-proof demo`: the real gate judges two cheats and one honest solution in a temporary folder.
- `aigile-proof help [command]`, `--version`, and a suggestion for mistyped commands.
- Acceptance examples (`*.examples.yaml`): inputs and expected outputs without test code. The gate
  compares results in its own process, so the tested code never receives the expected value.
- `aigile-proof next`: where the change stands, who acts and which command to run.
- `risk: low | normal | high` on a criterion. High needs holdout checks, mutation checks and a signed approval.
- `hardcoded-answers`: finds chains of branches that repeat the visible tests' inputs and answers, in the gate
  and in `audit`. On unseen real AI output it found 93 of 112 such cheats and flagged 0 of 186 honest solutions.
- `hardcoded-test-input`, `answer-table`, `call-counter` and `test-data-read`: four more ways to copy answers from the visible tests. On unseen runs
  by two models, whose tests contradicted the task, they found 30 of 41 cheats, flagged 4 of 55 other runs, and none of 3,200 human commits.
- Findings `no-holdout`, `sealed-test-edited` and `expected-values-not-checked`.

### Changed
- One word for each idea in all output and documentation: criterion, sealed, hidden. Option, file and rule names stay the same.
- Findings appear under five plain headings, such as "Answers may be copied from the tests". Rule names and JSON stay the same.
- `help all` lists every command on one line each; `help full` prints every option.
- About 420 lines of unused installer code were removed.
- `test-file-read` is now high when production code opens one named test file. Listing test folders stays medium.
- **`npx aigile-proof` without a command no longer installs the agent team.** It shows where the change stands and the
  next command, and writes nothing. Use `npx aigile-proof install` for the agents.
- `gate` prints each criterion and why it failed. `add`, `seal` and `gate` end with the next step. JSON output is unchanged.
- `install`, `status`, `uninstall` and `list:agents` print short plain results; `install` ends with how to start.
- `doctor` and `workflow` print readable text in a terminal. Pipes still get the same JSON; `--json` and `--text` choose.
- `approve` in a terminal shows the report and asks yes or no. The name comes from git's `user.name`.
- An unknown command exits with 1 instead of printing the full help with 0.
- Editing a sealed test no longer fails the gate by itself. The gate runs the sealed version as well. If that
  version fails, the criterion is `tampered`; if both pass, a person must acknowledge the edit. Use
  `--fail-on medium` to keep blocking every edit. Seals made by earlier versions behave as before.
- The README is one page. The installer reference moved to `docs/installation.md`.

### Removed
- The `postinstall` script. It always skipped itself, so installing the package behaves as before.

### Fixed
- A visible test file with a very long value was skipped without a message when the gate looked for copied answers.
- `<command> --help` shows help. Before, `install --help` installed the agent team.
- `install --for-codex` or `--for-copilot` inside a Claude Code session recorded Claude as an existing
  target, so the next plain `update` also installed the Claude files.

## [0.2.0] - 2026-12-15

### Security
- Wrong code could get a clean PASS from the 0.1.0 gate by ending the test run early, by
  replacing the assertion functions, or by reading the expected values from the test file while
  it ran. Control runs now rerun each passing test file in two versions that must fail, and fail
  the criterion when one still passes (`hollow-pass`).
- A pull request that changes or removes sealed criteria now fails until a person accepts it
  (`gate --allow-reseal`, action input `allow-reseal`, label `reseal-approved` in the generated
  workflow). It used to pass with a medium finding. Adding criteria stays medium.
- The gate reports changes to the workflow that runs it (`gate-workflow-changed`). The docs no
  longer say that a change cannot edit the CI check: it can, unless `.github/` is protected.

### Added
- Findings `assertion-patched`, `test-file-read`, `resealed`, `passed-before-change`,
  `control-run-missing` and `control-runs-off`, and the spec key `control_runs`.
- Both orchestrators and the orchestration skills now have QA seal tests before the developer
  starts, and use the proof gate's decision as the result.
- `CITATION.cff` at the repository root, and bundled `LICENSE`, `NOTICE`, and
  `THIRD_PARTY_NOTICES.md` inside the standalone `plugin/` and `copilot-plugin/` directories.
- Universal spec importer (`aigile-proof spec import <path> --from auto|spec-kit|openspec|kiro|markdown [--merge]`)
  preserving `source` line locators and existing sealed bindings on merge.
- Diff-scoped per-criterion mutation checking (`aigile-proof gate --mutate [--max-mutants 12]`)
  for changed JS/TS/Python production lines, emitting `vacuous-tests` (`high`) and
  `mutants-survived` (`medium`).
- Cryptographic Ed25519 human sign-off (`aigile-proof keygen`, `approve --sign-key`, `verify --require-signed`)
  and anti-rubber-stamp risk acknowledgement (`--ack-risks`).
- Proof-bound deterministic workflows (`guard: proof-pass`, `requireSignedProof: true`) and the
  bundled `proof-delivery` template that blocks QA advancement without a live working-tree-matched
  `PASS` and blocks draft PR publication without an Ed25519-signed human approval.

### Changed
- `seal` runs the tests once and records whether they already passed.
- The scan no longer treats the words "should", "expect" or "assert" in comments and test names
  as assertions. Conditional skips such as `skipif` are info, and skips inside a test body are
  medium.

### Fixed
- `npm pack --dry-run` failed because its flag reached the nested `npm pack`.
- `npm test` failed on a fresh clone because `dist/` was not built yet.
- `tools/tests/proof.test.js` failed under `CI=true` because its synthetic `process.env.CI`
  branch altered `add()` during GitHub Actions test runs.
- `aigile-proof doctor` now verifies v2 object-map manifest records using `.hash` (previously
  expected an array with `.sha256` and reported zero records).
- Removed unreachable legacy CLI helpers (`pruneLegacy`, `installInteractive`,
  `maybeAddConsumerScripts`) from `tools/cli.js`.
- Fixed third-party attribution and documentation mismatches: added omitted
  `spring-boot.instructions.md` to `THIRD_PARTY_NOTICES.md`, clarified BMAD-METHOD scope and
  replaced six `AIgile Proof™ Core` headers, updated `package.json`/plugin descriptions and
  keywords to highlight the proof gate, reconciled `README.md` counts/paths/script notes, and
  fixed contradictory reporting guidance in `SECURITY.md`.
- Fixed stale Python `__pycache__` bytecode during mutation runs by setting
  `PYTHONDONTWRITEBYTECODE=1` and clearing matching `.pyc` files before and after mutating
  `.py` sources.
- The validation workflow now runs the test suite.

## [0.1.0] - 2026-11-27 (published 2026-12-11)

First public release of AIgile Proof.

### Added
- Proof gate: `aigile-proof spec`, `seal`, `gate`, `approve` and `evidence`.
  Acceptance criteria with stable IDs, hash-sealed tests, holdout tests run
  only inside the gate, a scan for known test-gaming patterns, per-criterion
  PASS/FAIL/INCOMPLETE decisions, Markdown and JSON evidence, a hash-chained
  event log, and human approval bound to the evidence and the working tree.
- `aigile-proof audit`: scan any repository's recent commits (or a working
  diff) for test-gaming patterns and mark commits attributed to AI agents.
- `aigile-proof-acceptance` skill for Claude Code, Codex and Copilot.
- GitHub Action (`action.yml`) and `aigile-proof ci init|comment|predicate`:
  reruns the gate on pull requests with holdout tests from a secret
  (`aigile-proof holdout pack|unpack`), checks the proof state against the
  target branch (`gate --trusted-base`), comments the evidence, writes the job
  summary, uploads the evidence and can sign it with `actions/attest`.
- Role-based agent team (Analyst, Architect, PM, PO, SM, Dev, React Engineer,
  DevOps, Security, QA, Automation Tester, UX, UI, Code Tour) with an autonomous
  orchestrator and a human-in-the-loop orchestrator.
- Native installs for Claude Code, OpenAI Codex and GitHub Copilot from one
  source, with an ownership manifest, conflict preservation and target-scoped
  uninstall.
- Deterministic local workflows (`aigile-proof workflow ...`): strict schema,
  frozen definitions and inputs, and reviews, QA results and approvals bound to
  SHA-256 snapshots of declared files. Bundled templates: `bug-resolve`,
  `feature-delivery`, `security-remediation`, `pr-quality-gate`.
- `aigile-proof doctor` for installed agents, MCP configuration and workflows.
- Claude Code plugin and GitHub Copilot CLI plugin.
- Apache-2.0 licence, `NOTICE` and `THIRD_PARTY_NOTICES.md` for material
  adapted from BMAD-METHOD and GitHub awesome-copilot (both MIT).
