# Roadmap

AIgile Proof's goal is one thing done well: **acceptance evidence that is hard for a coding agent to fake.**

## Done in 0.1.0

- Spec file with stable criterion IDs (`aigile-proof spec`).
- Tests sealed before implementation, with recorded author role and model (`aigile-proof seal`), and reseals that need a logged reason.
- Hidden tests stored outside the repository and run only inside the gate.
- Test-gaming scan and per-criterion coverage gate with PASS, FAIL and INCOMPLETE decisions (`aigile-proof gate`).
- Evidence report (Markdown and JSON), hash-chained event log, and human approval bound to the evidence and the working tree.
- `aigile-proof audit` for any repository's history.
- The `aigile-proof-acceptance` skill for Claude Code, Codex and Copilot.
- GitHub Action: gate rerun with hidden tests from a secret, trusted-base check against the target branch, pull request comment, job summary, evidence artifact and optional signed attestation (`aigile-proof ci init`, `holdout pack`).

## Done in 0.2.0

- Control runs: a pass counts only if changed copies of the same tests fail (`hollow-pass`).
- Pull requests that change or remove sealed criteria fail until a person accepts them (`--allow-reseal` / `reseal-approved`), and changes to the gate workflow are flagged (`gate-workflow-changed`).
- Diff-scoped per-criterion mutation checking (`aigile-proof gate --mutate`) for changed JS/TS/Python lines, catching vacuous smoke tests (`vacuous-tests`).
- Universal spec importer (`aigile-proof spec import`) for GitHub Spec Kit, OpenSpec, AWS Kiro, and Markdown with `--merge` support.
- Cryptographic Ed25519 human sign-off (`aigile-proof keygen`, `approve --sign-key --ack-risks`, `verify --require-signed`).
- Proof-bound deterministic workflows (`guard: proof-pass`, `requireSignedProof: true`) and the bundled `proof-delivery` template.
- Both orchestrators seal tests before implementation and use the proof gate decision.

## Done in 0.3.0

- A first run without YAML or test code: `add`, `next`, `report` and `demo`, with examples judged outside the tested code.
- Hidden examples without choosing a folder, and a PASS that says when copied answers could pass too.
- More rules for copied answers, tested on cheats they had not seen.
- Approval in a window, signed automatic approval, and signing with Touch ID or a security key.
- A [benchmark](https://github.com/Gmark2000/AIgile-Proof/blob/main/benchmark/REPORT.md) of real cheats, compared with other tools.
- One word for each idea, five headings for findings and a [one-page guide](docs/guide.md).

## Next

1. **First run on GitHub.** Run the tagged `v0` / `v0.3.0` action on a live pull request in a sample repository and verify a signed attestation with `gh attestation verify` (it is covered by local runner tests only).
2. **Isolate the tested code.** Acceptance examples are already judged outside the tested process. Next, run the code in a network-closed container, so it cannot search the disk for hidden checks, and do the same for test files.
3. **Full AST mutation adapters.** Optional integration with Stryker / mutmut alongside the built-in fast diff-scoped mutator.
4. **Cross-vendor independence.** Route test authoring and implementation to different hosts (for example Codex writes tests, Claude Code implements) and record it in the evidence.
5. **MCP server.** Expose `seal`, `gate`, `audit`, `verify`, and `evidence` as MCP tools for any MCP host.

## Later

- A pre-registered evaluation of the gate and the orchestrators against single-agent baselines (same tasks with and without sealed and hidden tests).
- Fewer bundled extras (Jira/Confluence tasks, Figma wiring, language instruction packs) so the core stays small.
