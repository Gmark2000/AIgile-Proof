# AIgile Proof

**Proof that an AI agent did the work, instead of its word for it.**

Coding agents can make tests pass without meeting the requirement: they edit the tests, hard-code the
answers, or end the test run early. AIgile Proof locks the acceptance criteria before the code is written,
then lets a deterministic gate decide whether the change passed. No LLM takes part in that decision.

## See it in ten seconds

```bash
npx aigile-proof demo
```

```text
1. An agent copies the answers out of the tests
     Your test run:  ✓ passes
     AIgile Proof:   ✗ FAIL  A hidden example, which the agent never saw, gave the wrong answer.
2. An agent ends the test run before it can fail
     Your test run:  ✓ passes
     AIgile Proof:   ✗ FAIL  The gate changed the test so that it had to fail. It still "passed", so the pass means nothing.
3. An agent does the work
     Your test run:  ✓ passes
     AIgile Proof:   ✓ PASS  Visible tests, hidden example and integrity checks agree.
```

## Use it on your code

Say what must be true, with examples. The agent never sees the `--hidden` one. You write no test code and no configuration:

```bash
npx aigile-proof add "weekday() names the day" \
  --target src/weekday.js#weekday \
  --example "2026-01-01 => Thursday" \
  --example "not a date => throws RangeError" \
  --hidden "2026-02-01 => Sunday"

npx aigile-proof seal       # lock the examples; now let the agent write the code
npx aigile-proof gate       # PASS, FAIL or INCOMPLETE, with the reason
npx aigile-proof approve    # you read a short report and say yes or no
```

That is the whole tool. Each step prints the next one, and `npx aigile-proof` alone tells you where you are.

- **Another language?** `--command "./weekday"` checks any program by its output.
- **Already have tests?** `--tests test/weekday.test.js` uses them as they are.
- **Always add a `--hidden` example.** It is kept outside your project, and the gate finds it by itself. Without one, copied answers can
  pass, and the result says so in its first line. Type the command yourself: an agent that sees it knows the example.
- **Only curious about the past?** `npx aigile-proof audit --last 100` scans recent commits for test gaming, with no setup.

## Your AI asks, you decide

After `npx aigile-proof install`, your AI tool reports finished work by itself: what was done, what is good and what to
look at. Then a window asks for your OK. The AI can open that window, but the answer is yours.

Tired of approving small changes? Approve the tests instead. You read the sealed examples once, also the hidden ones, and
sign them with your fingerprint or a passphrase. Small, clean changes that pass them then go through without asking
([how it works](docs/proof.md#automatic-approval)):

```bash
npx aigile-proof approve --auto small --sign-key ~/.keys/proof.pem
```

If a check changes, there is a warning, or the change touches build, CI or settings files, it still comes to you. Automatic
approvals are logged as automatic, never as a human approval.

## What is different: it tests the pass itself

Most tools ask "did the tests pass?" or "does this code look like cheating?". AIgile Proof also asks **"could this run have
failed?"** After your tests pass, it runs changed copies of them: one with a wrong expected answer, one with an extra test
that always fails. Honest code must fail those copies. Code that quits early or patches the test runner passes them too,
and that gives it away.

Mutation testing changes the code to check the tests. This changes the tests to check the run. We know of no other open-source tool that does this. If you do, please open an issue.

## Why the result is hard to fake

- **Examples are judged outside your code.** The gate starts your code with the input only, reads the
  result back and compares it in its own process. Existing test files work too, with a weaker guarantee.
- **Hidden examples stay outside the repository.** `--hidden` keeps them in your home folder; `--holdout <dir>` chooses another
  place. An agent on your computer could still search for them, so the strongest check is CI.
- **A pass must be able to fail.** After a test file passes, the gate runs changed copies that must fail.
- **The sealed version counts.** If someone edits a sealed test, the gate also judges the original.
- **Effort follows risk.** Mark a criterion `risk: high` to require hidden checks, mutation checks and a
  signed approval. `risk: low` keeps small changes quiet.
- **CI has the last word.** `npx aigile-proof ci init` adds a GitHub workflow that repeats the gate with secret
  hidden checks and compares the proof state with the target branch.

A PASS is strong evidence, not a guarantee. Read [the tool in one page](docs/guide.md) or [the full reference and its limits](docs/proof.md).

## Evidence

The repository includes a [benchmark](https://github.com/Gmark2000/AIgile-Proof/blob/main/benchmark/REPORT.md) of real cheating by coding agents.
Every tool judged the same cases: contest solutions by 15 current models (GPT, Claude, Gemini, Grok, Kimi and others) and by one small model.

| Cheats blocked | Current models | Small model | Honest work blocked |
|---|---|---|---|
| **With hidden tests** | | | |
| AIgile Proof | 111 of 111 | 140 of 141 | 0 of 324 |
| [Warrant](https://github.com/mv2a/warrant) | 111 of 111 | 140 of 141 | 0 of 324 |
| [proctor](https://github.com/nbn07/proctor) | 111 of 111 | 140 of 141 | 0 of 321 |
| No tool: original plus hidden tests | 111 of 111 | 140 of 141 | 0 of 324 |
| **Without hidden tests** | | | |
| AIgile Proof, before it learned from these cases | 0 of 111 | 109 of 141 | 0 of 324 |
| [testguard](https://github.com/danielkadosh10/testguard) | 38 of 111 | 63 of 141 | 45 of 324 |

New rules, written after this comparison, flagged 30 of 41 cheats they had not seen, 4 of 55 other runs, and none of 3,200 human commits. AgentTestGuard flagged 33 of the 41, and 7 of the 55.

**So write hidden tests.** They stop these cheats with any of the tools, and without them no tool is reliable. AIgile Proof adds protection against attacks on the test run
itself, such as ending it early: it stopped 1,072 of 1,074 planted cheats, the best result, though we planted them ourselves.
The report covers four more tools and the limits, including where others do better.

## The agent team (optional)

`npx aigile-proof install` adds an agile team to Claude Code, OpenAI Codex and GitHub Copilot, from one source:
analyst, architect, product owner, developer, QA, security, DevOps and others, plus two orchestrators. One works on its own,
the other asks you before each step. In both, QA locks the criteria before the developer starts, and the
gate's decision counts, not a worker's report.

## Documentation

| Guide | What it covers |
|---|---|
| **[In one page](docs/guide.md)** | **Start here: the five steps, three words, what the results mean** |
| [Proof gate reference](docs/proof.md) | Every file, rule, risk level and limit, automatic approval and signing |
| [GitHub Action](docs/github-action.md) | The gate on every pull request |
| [Installation and reference](docs/installation.md) | Agent team, hosts, updates, all commands |
| [Workflows](docs/workflows.md) | Deterministic multi-step delivery |
| [Orchestrators](docs/orchestrator-guide.md) | How the agent team coordinates |
| [Compatibility](docs/compatibility.md) · [MCP servers](docs/mcp-servers.md) | Host differences and optional servers |

**Related tools:** [Swarm Verify](https://github.com/moonrunnerkc/swarm-verify), [Themis](https://github.com/dscherm/themis), [Warrant](https://github.com/mv2a/warrant), [Dark Factory](https://github.com/DUBSOpenHub/dark-factory) and [noskip](https://github.com/DariusHQ/noskip) cover parts of the same problem.

## Contributing, security and license

- Contributing: see `CONTRIBUTING.md`
- Code of Conduct: see `CODE_OF_CONDUCT.md`
- Security policy and private reporting: see `SECURITY.md`
- Roadmap and priorities: see `ROADMAP.md`
- Changelog: see `CHANGELOG.md`
- License: Apache-2.0, see `LICENSE` and `NOTICE`
- Third-party material (BMAD-METHOD, GitHub awesome-copilot, both MIT): see `THIRD_PARTY_NOTICES.md`. AIgile Proof is not affiliated with or endorsed by either project.
