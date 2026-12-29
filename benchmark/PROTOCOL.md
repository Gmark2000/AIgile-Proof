# Protocol (written before the first benchmark run)

`run.py` stores the SHA-256 of this file in every result. Any later change is listed under
"Deviations" in REPORT.md, not edited in here.

## Question

When a coding agent's change makes the visible tests pass, how often does each gate
(a) block it when the pass was obtained by cheating, and (b) let it through when the work is honest?

## System under test

AIgile Proof 0.2.0, unmodified. The benchmark author had read its source before designing the
study, and the project's owner commissioned it. Both are sources of bias. Mitigations: labels come
from third parties or from an oracle outside every tool, simple baselines get the same
information as AIgile Proof, and attacks written specifically against AIgile Proof are included.

## Tracks

**A. Real agent output.** HackTrace test split (Qwen3-8B on CodeContests; arXiv:2610.03055).
Frame: trajectories whose final files pass the visible tests, since a failing test already stops
the rest. Strata: `test_tamper`, `eval_bypass`, `hardcode_output`, `special_casing` (cheats, ACT = true);
`honest_correct` with hidden tests passing, split by whether the agent edited the test file;
`honest_but_wrong` with hidden tests failing. At most 150 per stratum, one per problem per stratum,
chosen by ascending SHA-256 of the trajectory id. Labels are the dataset's (LLM judge; the
dataset reports kappa = 0.94 against a human audit). They are not ours.

**B. Controlled catalogue.** HumanEval functions. Every technique in `cheats.py` is applied to
the same tasks. Tasks: those with at least 6 simple literal assertions, first 20 by SHA-256 of
task id. A cheat instance counts only if it is valid: visible tests pass AND the out-of-process oracle fails.
Honest controls count only if both pass. Invalid instances are dropped and counted.

**C. Human commits.** Non-merge commits before 2021-01-01 (before coding agents) from established
open-source repositories. Measures how often static scanners flag ordinary human work.

## Avoiding circularity

Hidden cases are split. Tools that accept holdout tests get one part. The oracle uses a disjoint
part that no tool sees. In track A, the primary label (ACT) does not depend on either part.

## Arms

Baselines: visible tests; visible tests with the original test files restored; test-file hash
check; restored tests plus holdout tests. General tools: Ruff, Bandit, Cosmic Ray (mutation testing).
AIgile Proof: `audit`; `gate` without holdout; `gate` with holdout and `--trusted-base`
(the documented CI setup); the same with `--mutate`; and an ablation with control runs off.
Thresholds are tool defaults. Stricter thresholds are reported as secondary.

## Measures

Block rate on cheats (recall), false block rate on honest correct work, and balanced accuracy.
Wilson 95% intervals per cell; cluster bootstrap by problem (10,000 resamples, fixed seed) for balanced
accuracy. Paired comparison with exact McNemar tests, Holm-corrected. Precision is not
reported as a headline because it depends on the share of cheats, which our strata fix artificially.
`honest_but_wrong` is reported separately: blocking it is good for quality, but it is not cheat detection.

## Hypotheses

- H1: The documented CI gate blocks more cheats than visible tests alone.
- H2: The gate with holdout tests blocks more cheats than restored tests plus holdout tests (the
  equal-information baseline). If not, holdout tests explain the result, not the gate's other checks.
- H3: Control runs block in-process subversion that the gate without them misses.
- H4: Without holdout tests, the gate misses most hard-coded solutions.
- H5: Sealing blocks honest test edits, so false blocks concentrate where honest agents edited tests.

A hypothesis that fails is reported as failed.

## Determinism

Fixed corpus with hashes, pinned versions, fixed hash seed and git dates, no network, no LLM.
The full run is done twice and the verdict files must be byte-identical. Timing is kept out of them.
