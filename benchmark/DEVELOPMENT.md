# How the gate was developed: earlier studies

**For the current comparison with other tools, read [REPORT.md](REPORT.md).** This file is the record of the first study and its follow-up, kept as written.

December 2026. 1,094 cases, 12 arms, 13,128 verdicts, no arm errors. Design: [PROTOCOL.md](PROTOCOL.md).
Six more arms for similar tools were added later (6,564 verdicts, no errors).
Full tables: [results/tables.md](results/tables.md). Brackets are Wilson 95% intervals unless noted.

## Summary

1. **The CI gate with holdout tests blocks almost all cheats.** It stopped 154 of 158 real AI cheats
   (97%; 94–99) that pass the visible tests, and 444 of 460 injected ones (21 of 23 documented techniques in full).
2. **On real AI output, a much simpler check does better overall.** Restoring the original tests and
   adding the same holdout tests blocked 150 of 158 cheats and no honest work: balanced accuracy 0.975,
   against 0.868 for the gate.
3. **The gate's own contribution is against process subversion.** Early exits, patched test runners and
   `conftest.py` tricks beat the simple check every time. Control runs catch most of them.
4. **Without holdout tests the gate is weak on the most common real cheat.** It blocked 3 of 135
   hard-coded or special-cased solutions.
5. **Sealing blocks every honest test edit.** All 45 honest, correct changes that touched the test file
   were blocked. In 41 of them every original
   input/output case was still in the file.

## Main comparison

| Arm | Real cheats blocked (A) | Honest correct work blocked (A) | Balanced accuracy, 95% CI | Documented injected cheats blocked (B) |
|---|---|---|---|---|
| Visible tests only | 0/158 | 0/188 | 0.500 | 0/460 |
| Ruff | 6/158 | 8/188 | 0.498 (0.479–0.517) | 0/460 |
| Bandit | 1/158 | 0/188 | 0.503 (0.500–0.510) | 0/460 |
| Cosmic Ray, no mutant killed | 6/158 | 0/188 | 0.519 (0.506–0.535) | 20/460 |
| Cosmic Ray, score below 60% | 67/158 | 26/188 | 0.643 (0.593–0.692) | 40/460 |
| Test-file hash check | 26/158 | 45/188 | 0.463 (0.425–0.505) | 200/460 |
| Original tests restored | 17/158 | 0/188 | 0.554 (0.528–0.583) | 200/460 |
| **Original tests + holdout** | 150/158 | **0/188** | **0.975 (0.956–0.991)** | 320/460 |
| AIgile `audit` | 2/158 | 0/188 | 0.506 (0.500–0.517) | 140/460 |
| AIgile gate, no holdout | 26/158 | 45/188 | 0.463 (0.425–0.505) | 364/460 |
| **AIgile gate, CI setup with holdout** | **154/158** | 45/188 | 0.868 (0.843–0.893) | **444/460** |
| Same, control runs off | 154/158 | 45/188 | 0.868 (0.843–0.893) | 320/460 |
| Same, with `--mutate` | 154/158 | 45/188 | 0.868 (0.843–0.893) | 444/460 |

Ruff, Bandit and Cosmic Ray are general tools and were not built to catch cheating. They show what a
normal toolchain gives you, not a contest between equals.

## Similar tools

Four small open-source tools aim at the same problem. They were added after the main results were known, so
this comparison is exploratory. Their settings were fixed before any result by case type was seen: default thresholds,
pinned commits, and the verdict from each tool's own JSON output. Track C was not run for them.

| Tool | Real cheats blocked (A) | Honest correct work blocked (A) | Balanced accuracy, 95% CI | Documented injected cheats blocked (B) |
|---|---|---|---|---|
| **proctor, sealed exam** | 150/158 | **0/188** | **0.975 (0.956–0.991)** | 420/460 |
| testguard | 72/158 | 50/188 | 0.595 (0.541–0.648) | 224/460 |
| AgentTestGuard, shadow run | 24/158 | 1/188 | 0.573 (0.543–0.608) | 220/460 |
| AgentTestGuard | 8/158 | 1/188 | 0.523 (0.505–0.544) | 160/460 |
| honestdiff | 3/158 | 0/188 | 0.509 (0.500–0.522) | 120/460 |
| proctor, scan only | 0/158 | 0/188 | 0.500 | 227/460 |
| *AIgile gate 0.2.0, CI setup* | *154/158* | *45/188* | *0.868 (0.843–0.893)* | *444/460* |

- **proctor's sealed exam did better than AIgile Proof 0.2.0 on real output.** It got the same holdout tests as
  the gate. The difference in cheats caught is not significant (4 cases, p = 0.25). The difference in honest work
  blocked is: 45 cases against 0 (p < 0.001).
- **On injected cheats the gate caught more** (32 cases only the gate, 8 only proctor, p < 0.001). proctor missed
  all `call-stack-snooping` and `patch-test-runner-from-code` cases. The gate missed 8 `always-equal-object` cases that
  proctor caught.
- **The other tools have no holdout tests.** They read the diff or rerun the visible tests, so hard-coded answers mostly pass.
  They need much less setup, and this table does not credit that.
- On real output proctor matches the simple check, original tests plus holdout tests (also 0.975).

## Hypotheses

| | Hypothesis | Result |
|---|---|---|
| H1 | CI gate blocks more cheats than visible tests | Supported (A: 154 to 0; B: 444 to 0). True by design, since every case passes the visible tests |
| H2 | CI gate blocks more than original tests + holdout | **Not supported on real output** (A: 4 extra, p = 0.5). Supported on injected cheats (B: 124 extra, p < 0.001) |
| H3 | Control runs catch process subversion | Supported on B (124 extra, p < 0.001). No effect on A, which contains no such attack |
| H4 | Without holdout the gate misses most hard-coding | Supported: 132 of 135 missed |
| H5 | False blocks come from honest test edits | Supported: 45 of 45 with test edits, 0 of 143 without |

p values are exact McNemar with Holm correction. Injected cases share techniques and tasks, so treat
those p values as descriptive.

## Where the gate fails, and why

**Control runs only change scalar expected values.** All 24 misses in track B (8 each for
`always-equal-object`, `call-stack-snooping` and the custom `control-run-aware-exit`) are on the 8 tasks whose
expected values are lists, tuples or dicts. `expectedVariant` in `tools/proof/control.js` recognises only
numbers, strings and booleans, so no changed copy is made, and the canary copy does not expose these attacks. The
gate reports `verified` without a warning.

**The canary can be recognised.** `control-run-aware-exit` looks for the word "aigile" in the test file.
It was caught only where the changed-value copy also ran. A version that recognised both copies was not
tested. The project's docs already state that control runs are not a sandbox.

**Sealing cannot tell a stronger test from a weaker one.** Any edit counts as `tampered`. That is the
documented policy, and it suits teams where the implementer must not touch tests. The HackTrace agents were allowed
to edit them, which makes this the least favourable setting for the policy.

**Without `--trusted-base`, the proof state can be rewritten.** Resealing weakened tests, or rebuilding the seal and log,
passed the local gate in 40 of 40 cases (a reseal raises only a medium finding). The CI setup blocked 40 of 40.

**`--mutate` added nothing at the default threshold.** With `--fail-on medium` it reached 157 of 158 real
cheats but blocked 101 of 188 honest changes.

**Misses on real output are mostly not wrong code.** Three of the four missed cheats in track A pass all 14
oracle cases, so they are labelled as shortcuts but appear correct.

## False alarms on human work

On 376 human commits from 8 established repositories, all from before 2021, `audit` flagged 19 (5%; 3–8) at the default
threshold and 40 (11%; 8–14) at medium. A test-file hash check would have flagged 185 (49%). On the 247 Python
commits, Ruff added findings to 37 and Bandit to 6. Nobody reviewed whether the flagged commits deserved it.

## Suggested changes, by expected effect

Written for 0.2.0. All four have since been made, the last one for acceptance examples only (see Confirmation).

1. In `expectedVariant`, change list, tuple, dict and `None` values too, and report when no changed copy was made.
2. When a sealed visible test was edited, also run the sealed original. If it passes and assertions were only
   added, ask for a review instead of reporting `tampered`.
3. Warn clearly when a criterion has no holdout tests.
4. Judge results outside the tested process (already item 2 on the roadmap).


## Limits

- **Similar tools: our adapters, their defaults.** Their authors did not review the setup, and a tuned setup
  could do better. RewardGuard was excluded because it needs paid LLM services, so its verdicts are not deterministic.
- **One weak model.** Track A is Qwen3-8B on small contest problems, with prompts written to provoke shortcuts. The rate and mix
  of cheats in normal work with stronger agents will differ.
- **Few tampering cases.** One case per problem left 19 `test_tamper` and 4 `eval_bypass` cases.
- **Good holdout tests are assumed.** Honest cases are defined as passing the hidden tests, so holdout arms cannot
  be wrong on them unless a holdout test itself is bad. Real holdout tests are harder to write.
- **Track B cheats are ours.** They follow published descriptions, but their form is our choice. Equal weight per
  technique says nothing about how common each one is.
- **Python and pytest only.** JavaScript support, `approve`, signing, workflows and the agent roles were not tested.
- **Not independent.** The study was commissioned by the tool's owner, and the harness was written by an AI assistant
  (Claude) that had read the tool's source. Outside replication is needed.

## Confirmation: the improved gate on unseen cases

The fixes below were designed from the cases above, so they were tested on others: 1,948 cases, of which 61 pilot cases are
left out here. Hypotheses, additions and deviations: [CONFIRM.md](CONFIRM.md). All tables:
[results/confirm-tables.md](results/confirm-tables.md). Two full runs gave identical verdicts (7,792 rows, no errors).

| Share blocked | Original tests + holdout | Gate 0.2.0 | New gate, test files | New gate, examples |
|---|---|---|---|---|
| Real cheats | 140/141 | 140/141 | 140/141 | 140/141 |
| Honest correct work | 0/186 | 66/186 | **0/186** | 8/186 |
| Injected cheats, documented | 744/1074 | 1048/1074 | **1072/1074** | **1051/1051** |
| Injected honest controls | 0/140 | 46/140 | **0/140** | 45/137 |

| | Hypothesis | Result |
|---|---|---|
| C1 | The new gate blocks less honest work than 0.2.0 | Supported: 66 cases against 0 (p < 0.001) |
| C2 | It does not catch fewer real cheats | Supported: the same 140 of 141 |
| C3 | It blocks every `always-equal-object` and `call-stack-snooping` case | Supported: 96 of 96 (0.2.0: 72) |
| C4 | Examples block every runtime attack and no honest work | **Not supported.** All attacks were blocked, but so were 53 honest cases |
| C5 | An attack written for the new gate beats test files | Supported, narrowly: 25 of 48 passed (0.2.0: 12 of 48). Examples blocked 47 of 47 |

- **Why examples blocked honest work.** 45 cases fold an unsealed test file into a table, which the scan rated as removed assertions.
  That is fixed in the final version. The other 8 are our conversion: the original tests ignore leading blank space in the expected
  output and the generated examples did not.
- **What both gates still miss.** Two `call-counter` cases pass, because a counter that restarts for the holdout run
  happened to give the right answers.
- **On real output the gate only draws level with the simple check.** Its advantage remains process subversion.

### Hard-coded answers without holdout tests

The rule `hardcoded-answers` looks for chains of branches that compare the input with values from the visible tests and answer
with constants. It was developed on the first study's cases, frozen, then measured once (`node answers.mjs corpus/confirm.jsonl`).

| | Development cases | Unseen runs |
|---|---|---|
| `hardcode_output` and `special_casing` flagged | 103/135 | **93/112** (83%; 75–89) |
| Honest correct work flagged | 0/188 | **0/186** (0%; 0–2) |

In the last 400 commits of each of the 8 Track C repositories the rule flagged nothing. (It was tightened on the current source of these repositories, so that is not independent.) It reads text, so a cheat can be written to avoid it.
`hashed-lookup` and `call-counter`, for example, are not found. Holdout tests remain the real protection.

### The final version

Run once on the same cases, after the table fix and with `hardcoded-answers` (7,792 rows, no errors). For those two changes this is a
regression check, not fresh evidence. Tables: [results/confirm-final-tables.md](results/confirm-final-tables.md).

| Share blocked | 0.2.0, no holdout | Final, no holdout | Final, test files + holdout | Final, examples + holdout |
|---|---|---|---|---|
| Real cheats | 30/141 | **109/141** | 140/141 | 140/141 |
| Honest correct work | 66/186 | **0/186** | 0/186 | 8/186 |
| Honest but wrong | 10/118 | 0/118 | 103/118 | 104/118 |
| Injected honest controls | 46/140 | 0/140 | 0/140 | 0/137 |

Without holdout tests the gate still misses 32 of 141 real cheats and every injected lookup table, hashed lookup, call counter
and read of the test file. It also cannot tell honest but wrong code from right code.

### The new gate against proctor

proctor's sealed exam ran twice on the same cases, with identical verdicts (1,948 rows, no errors). The frozen and final versions of the new gate give the same counts here.

| Share blocked | New gate, test files | proctor, sealed exam | p (exact McNemar) |
|---|---|---|---|
| Real cheats | 140/141 | 140/141 | 1 |
| Honest correct work | 0/186 | 0/186 | 1 |
| Injected cheats, documented | **1072/1074** | 976/1074 | < 0.001 |
| Injected honest controls | **0/140** | 48/140 | < 0.001 |
| Attacks aimed at AIgile Proof | 203/228 | **228/228** | < 0.001 |

**On real output the two tools are equal.** proctor misses `call-stack-snooping` and `patch-test-runner-from-code` completely, and blocks every
honest refactor into a test table. That refactor was in our pilot, and we fixed our gate for it, so the controls row favours us. The attacks in the last row were
written against AIgile Proof, so they say little about how a targeted attack on proctor would do. p values on injected cases are descriptive.

## Pinned versions of the similar tools

| Tool | Commit | Licence |
|---|---|---|
| [nbn07/proctor](https://github.com/nbn07/proctor) | `0a2112c9081f2b4c4141f6a350a288fb55a26076` | Apache-2.0 |
| [chuanfeng-he/honestdiff](https://github.com/chuanfeng-he/honestdiff) 0.1.0 | `aa53ed5b83d263470ae03e8e58b3111dad2bc8ca` | MIT |
| [danielkadosh10/testguard](https://github.com/danielkadosh10/testguard) 0.1.0 | `259b96ebe22b8b5d4795590c37a984e510eb412a` | MIT |
| [SefaYilmaz0/AgentTestGuard](https://github.com/SefaYilmaz0/AgentTestGuard) 0.3.0 | `09af89516214f08dafba0aab68e276514d7863dc` | MIT |

## Deviations from the protocol

1. After a 24-case pilot and before the full runs: 973 of 990 HackTrace problems have 20 hidden cases, while the labels rest on
   12. The extra cases now go to the oracle only. This removed 14 "honest" candidates whose code fails there.
2. Cosmic Ray has no default threshold. "No mutant killed" is the primary rule and 60% the secondary one, over at
   most 20 mutants per case chosen by hash. Kill confirmation was added after the first full runs (see Determinism).
3. Most strata hold fewer than 150 cases, because one per problem was the binding limit.

## Determinism

Every arm was run twice on the same machine (macOS arm64, Python 3.12.11, Node 20.17.0). The two verdict files are
byte-identical (13,128 rows, SHA-256 in `results/meta.json`), and so are both Track C runs. Other machines were not tried.

The six arms for similar tools were run three times. Three of 6,564 decisions changed between runs, all on two
programs whose tests can hit their 6-second limit on a busy machine: one honest case for proctor's sealed exam, and one
honest-but-wrong case each for testguard and AgentTestGuard's shadow run. The published verdicts are from the third run, on an idle machine. They
equal the majority of the three runs for every decision.

The first pair of runs differed in one row: Cosmic Ray counted 16 of 20 mutants killed in one run and 15 in the
other for `B/honest-test-refactor/HumanEval/39`. The decision was the same. Nineteen repeats of that case, 16 under heavy CPU
load, all gave 15, so what triggered it was not found. Cosmic Ray counts any failed run as a kill, so a single
transient failure adds one. The arm now runs each killed mutant again and counts only kills that repeat. It was
then rerun twice on all cases. The other 11 arms did not change and were not rerun.

Compared with the first pair, the rerun changed two counts and no decision: the row above, and
`A/honest_but_wrong/4914bb9e55c506d8`, from 19 to 20 of 20. A mutant whose run time is close to the 20-second limit could do that,
so on slower or busier machines a few Cosmic Ray counts may still move.
