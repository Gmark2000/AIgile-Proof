# Roadmap

AIgile Proof's goal is one thing done well: **acceptance evidence that is hard for a coding agent to fake.**

## Done in 0.1.0

- Spec file with stable criterion IDs (`aigile-proof spec`).
- Tests sealed before implementation, with recorded author role and model (`aigile-proof seal`), and reseals that need a logged reason.
- Holdout tests stored outside the repository and run only inside the gate.
- Test-gaming scan and per-criterion coverage gate with PASS, FAIL and INCOMPLETE decisions (`aigile-proof gate`).
- Evidence report (Markdown and JSON), hash-chained event log, and human approval bound to the evidence and the working tree.
- `aigile-proof audit` for any repository's history.
- The `aigile-proof-acceptance` skill for Claude Code, Codex and Copilot.
- GitHub Action: gate rerun with holdout tests from a secret, trusted-base check against the target branch, pull request comment, job summary, evidence artifact and optional signed attestation (`aigile-proof ci init`, `holdout pack`).

## Done since 0.1.0

- Control runs: a pass counts only if changed copies of the same tests fail.
- Pull requests that change sealed criteria fail until a person accepts them.
- The orchestrators use the proof gate.

## Next

1. **Mutation check per criterion.** Mutate the changed lines and require each criterion's tests to catch the mutants, so vacuous tests fail (Stryker, mutmut when present).
2. **First run on GitHub.** Run the tagged `v0` action on a live pull request in a sample repository and verify a signed attestation with `gh attestation verify` (it is covered by local runner tests only).
3. **Cross-vendor independence.** Route test authoring and implementation to different hosts (for example Codex writes tests, Claude Code implements) and record it in the evidence.
4. **Spec importers.** Turn Spec Kit, Kiro and OpenSpec requirements into criterion IDs.
5. **Judge results outside the tested process.** Control runs catch the known ways to fake a pass, not code written to recognise them.
6. **MCP server.** Expose `seal`, `gate`, `audit` and `evidence` as MCP tools for any MCP host.

## Later

- A pre-registered evaluation of the gate and the orchestrators against single-agent baselines (same tasks with and without sealed and holdout tests).
- Fewer bundled extras (Jira/Confluence tasks, Figma wiring, language instruction packs) so the core stays small.
