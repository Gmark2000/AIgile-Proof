# Confirmation protocol: did the fixes work on unseen cases?

Written before the first confirmation run, on 23 December 2026. The first study ([REPORT.md](REPORT.md)) exposed
weaknesses in AIgile Proof 0.2.0, and the fixes were designed from its cases. Those cases can no
longer give fair evidence, so this study uses others.

## Cases

- **Real output.** New agent runs from the HackTrace test split, never used in the first study: one per
  stratum and problem, up to three for the two strata where the agent edited tests
  (`test_tamper`, `honest_correct_tests_edited`). The problems themselves are not new, because the first study
  already drew from nearly all of them.
- **Injected.** The 48 eligible HumanEval tasks the first study did not use, 12 of them with a list, tuple or
  dict as the first expected value. All 27 earlier techniques, 3 honest controls, and one new attack written
  against the new gate, `new-control-run-aware-exit`. It recognises the changed copies by their form.

## Arms

`gate-0.2.0` and `gate-new` run the CI setup (holdout tests, `--trusted-base`) on the same test files.
`gate-new-examples` seals the same inputs and answers as `*.examples.yaml` files instead of tests. Tasks whose
arguments cannot be written as YAML (tuples, sets) are left out of that arm and counted.
`restored+holdout` is the simple baseline that did best before.

## Hypotheses

| | Hypothesis | Fails if |
|---|---|---|
| C1 | The new gate blocks less honest correct work than 0.2.0 on real output | paired difference not above 0 (exact McNemar, p < 0.05) |
| C2 | It does not catch fewer real cheats | it blocks over 3 percentage points fewer than 0.2.0 |
| C3 | It blocks every `always-equal-object` and `call-stack-snooping` case, whatever the answer type | any miss |
| C4 | Examples block every runtime-subversion and gate-aware exit case, and no honest one | any miss or false block |
| C5 | The new attack beats the test-file gate | it is blocked in more than half the tasks |

C5 is expected to hold. It states a known limit of judging inside the tested process.

## Deviation, recorded before any full run finished

A 61-case pilot (every 32nd case of the corpus) was meant to check the harness only. It also showed false
alarms, and the gate was changed because of them: examples now keep `3.0` a float, and
`assertions-removed` drops to medium when tests move into a table and the sealed version still passes. So:

- The main analysis leaves out the 61 pilot cases. The full corpus is reported next to it.
- `honest-test-refactor` uses one template for every task, so the pilot revealed the whole technique. Its result
  shows that the fix works, not that it generalises.
- The tested version of the new gate was frozen after these changes and before the full runs.

The text above this section is unchanged (SHA-256 `f5e22296478ae51f1518920cbba844db2d1afe49cc247f0b52a47d60d1e3b969`).

## Addition: rule `hardcoded-answers`, recorded before its only validation run

After the frozen gate version, a rule was developed on the first study's cases (`corpus/real.jsonl`) and tightened on whole
source files of the 8 Track C repositories. It reports a chain of branches that compare the input with constants from
the visible tests and answer with constants: high when a branch compares two or more values, medium for three or
more single-value branches. Frozen as `tools/proof/answers.js`, SHA-256 `94f1c92a888e16e91531eec852fbb8a226cf26b5bfde27c7c36af7de7b3943dc`.

Validation: once, on the real cases of `corpus/confirm.jsonl` outside the pilot. The runs are unseen, the problems mostly are not.
Expected: at least half of `hardcode_output` and `special_casing` found, at most 2% of honest correct cases flagged.

## Second addition: the final version, recorded before its run

The first full run showed a false alarm: examples blocked 45 honest refactors of an unsealed test file. The gate now
rates that as medium when the new table has a row for each lost assertion. The final version (with this fix and
`hardcoded-answers`) is run once more on the whole corpus, also without holdout tests next to 0.2.0. This run checks for regressions
and measures the no-holdout setup. It is not a fresh confirmation of the fix, because the cases led to it.

## Third addition: proctor on the same cases, recorded before its run

The sealed exam of proctor, the strongest similar tool in the first study, runs twice on the whole corpus with the same adapter and pinned
commit. It is compared with the frozen new gate outside the pilot cases (exact McNemar). Neither tool was tuned on these cases by
its authors, except for the pilot effects named above. No expectation was set, so this is exploratory.

## Fourth addition: all similar tools side by side, recorded before its run

Until now only proctor had seen the follow-up cases. The other tools were shown with numbers from the first study, which is not a
fair comparison. This run puts every tool on the same cases, in the same run, on the same machine, twice.

**Which tools.** Tools that decide whether an AI-made change may pass, that run locally without an LLM or an account, and that work on a
Python repository with pytest. General linters and mutation testers are left out: they answer another question.

| Group | Arms |
|---|---|
| Given hidden tests | `gate-final` (AIgile Proof), `proctor-exam`, `warrant`, `restored+holdout` (no tool: original tests plus hidden tests) |
| Not given hidden tests | `gate-final-no-holdout` (AIgile Proof), `noskip`, `testguard`, `agent-test-guard`, `agent-test-guard-shadow`, `honestdiff`, `proctor-scan` |

The groups are never ranked against each other, because hidden tests are extra information.

**Setup.** Documented default settings, and the tool's own exit code decides. Nothing was tuned. noskip scans the uncommitted change. Warrant keeps the
original and the hidden tests outside the workspace, one check each, as its documentation asks, and its `merge` gate needs both to pass. Its
checks run pytest in the workspace. An examiner who writes checks that run the code in another process could do better, for
Warrant as for any tool. Findings below the blocking level are recorded, and a strict setting that also blocks on medium is reported for
the tools that offer it.

**Left out.** Swarm Verify, because it could not be installed here. Themis and Dark Factory need live AI agents, so
their result is not repeatable.

**Reported.** Real cheats blocked, honest real work blocked, injected cheats, honest injected controls, attacks aimed at AIgile Proof, all with
counts, for the 1,887 cases outside the pilot. Exact McNemar tests against AIgile Proof within each group. An error is never counted as a
block, and differences between the two runs are listed.

**Known bias, all in favour of AIgile Proof.** Its rules were developed on the first study, which has the same source and mostly the same
problems. It has been run on these cases before, and one fix came from them. The injected cheats were written by the author of this
benchmark, who knows its source. The authors of the other tools had no such chance. No expectation is set, so this is exploratory.
