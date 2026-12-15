# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/).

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
