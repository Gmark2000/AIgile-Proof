# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-11-27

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
