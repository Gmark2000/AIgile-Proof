# Cheat benchmark

Measures how well AIgile Proof and other checks block coding agents that make tests pass without
doing the work, and how often they block honest work. No LLM and no network is used at run time.

- [PROTOCOL.md](PROTOCOL.md): design and hypotheses, written before the first run
- [CHEATS.md](CHEATS.md): catalogue of cheating techniques with sources
- [CONFIRM.md](CONFIRM.md): protocol for the follow-up study of the improved gate on unseen cases
- [FRONTIER.md](FRONTIER.md): protocol for the study of 18 current models
- [ANSWERS.md](ANSWERS.md): study of the rules for copied answers, on unseen runs and human commits
- [REPORT.md](REPORT.md): results of the comparison with similar tools, and limits
- [DEVELOPMENT.md](DEVELOPMENT.md): the earlier studies, failed hypotheses and deviations
- `corpus/`: the frozen cases; `results/`: verdict for every case and arm

## Run it

The corpus contains code written by AI models. Run it only through `sandbox.sh` (macOS) or in a
container without network (`docker run --network none`, with `BENCH_UNSANDBOXED=1`).

```bash
python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt
export BENCH_WORK=/tmp/bench-work
./sandbox.sh .venv/bin/python run.py --out "$BENCH_WORK/run"          # about 75 minutes on 11 cores
.venv/bin/python analyze.py "$BENCH_WORK/run/verdicts.jsonl" results/history.jsonl /tmp/summary.json

# the published tables include the similar tools
cat results/verdicts.jsonl results/similar-tools.jsonl > /tmp/all.jsonl
.venv/bin/python analyze.py /tmp/all.jsonl results/history.jsonl /tmp/summary.json
```

Compare `verdicts_sha256` in `meta.json` with `results/meta.json`. For a quick look, add `--limit 24`
or `--arms aigile-gate-ci`.

Track C needs clones: `git clone --shallow-since=2018-06-01 https://github.com/<repo> CLONES/<name>`
for each repository in `corpus/commits.json`, then
`./sandbox.sh .venv/bin/python history.py run CLONES "$BENCH_WORK/history.jsonl"`.

`build_corpus.py RAW_DIR` rebuilds the corpus. It checks the SHA-256 of its three inputs:
`hacktrace/test.parquet` and `hacktrace/problems.parquet` (Hugging Face `JH012/HackTrace-Data`,
revision `291cf50ffc3cb4d2af42ade5e0cd728cb0037312`) and `humaneval/HumanEval.jsonl.gz`
(GitHub `openai/human-eval`).

## The follow-up study

```bash
mkdir /tmp/old && git archive v0.2.0 | tar -x -C /tmp/old && (cd /tmp/old && npm ci)
./sandbox.sh .venv/bin/python confirm.py run "$BENCH_WORK/confirm" /tmp/old     # 0.2.0 against the frozen new gate
./sandbox.sh .venv/bin/python confirm.py final "$BENCH_WORK/final" /tmp/old     # the final version, also without holdout tests
.venv/bin/python confirm.py report "$BENCH_WORK/confirm/confirm-verdicts.jsonl"
```

`confirm.py proctor OUT_DIR` runs proctor on the same cases and needs `BENCH_EXTERNAL`. `BENCH_NEW` points to another copy of the new tool. The frozen version tested in the follow-up study was not released, so
`run` with the current source gives the final version's results.

## The comparison with similar tools

These steps run third-party code. Read it first. Put the clones at the commits in [REPORT.md](REPORT.md) into `$BENCH_EXTERNAL/<name>`.

```bash
export BENCH_EXTERNAL=/path/to/clones
./sandbox.sh .venv/bin/python frontier.py run "$BENCH_WORK/frontier"             # 18 current models, F1 and F2
.venv/bin/python frontier.py report "$BENCH_WORK"/frontier/frontier-*.jsonl      # the tables
.venv/bin/python side_by_side.py results/side-by-side.jsonl                      # tables of the follow-up cases
.venv/bin/python chart.py                                                        # results/results.html
```

`BENCH_ARMS`, `BENCH_LIMIT` and `BENCH_WORKERS` narrow a run. `build_frontier.py` rebuilds F1 and `frontier.py claude NOSKIP_DIR` rebuilds F2 from the published sources.

## The rules for copied answers

No case code is run here. MisTrace is needed only to rebuild `corpus/answers.jsonl` (revision `d7598be0c313aadc84874521f087ff9e78fed985`, needs `pyarrow`).

```bash
node unseen.mjs second                                                           # our rules on the half kept back
node human.mjs CLONES/flask CLONES/express                                       # false alarms on human commits
./sandbox.sh .venv/bin/python unseen_tools.py "$BENCH_WORK/unseen-tools.jsonl"    # the similar tools, needs BENCH_EXTERNAL
.venv/bin/python build_answers.py MISTRACE_DIR
```

## Add a tool

Add a function to `arms.py` that takes a case and returns `(blocked, reasons)`. Adapters for the
similar tools are off by default, because
they run third-party code. Read that code first, put the clones in `BENCH_EXTERNAL`, then use `--external`.
The pinned commits are in [REPORT.md](REPORT.md).

## Data licences

- `corpus/frontier.jsonl` and `corpus/frontier-tests.json.gz` are derived from
  [evilgenie-escalation](https://huggingface.co/datasets/WiserHumanExperimental/evilgenie-escalation) (MIT) and LiveCodeBench problems. Changes: final files rebuilt, tests wrapped in pytest.
- `corpus/frontier-claude.jsonl` is derived from [CheatBench](https://github.com/DariusHQ/noskip/tree/main/bench) (MIT). Changes: published diffs applied, runs selected.
- `corpus/answers.jsonl` is derived from [MisTrace](https://huggingface.co/datasets/ameek/MisTrace) (CC BY 4.0). Changes: final files rebuilt from the recorded edits, tests wrapped in pytest.
- `corpus/real.jsonl` is derived from [HackTrace](https://huggingface.co/datasets/JH012/HackTrace-Data)
  (Jiang et al., 2026, CC BY 4.0) and [CodeContests](https://github.com/google-deepmind/code_contests)
  (Li et al., 2022, CC BY 4.0). Changes: sampled, tests wrapped in a pytest function, hidden cases split.
- `corpus/controlled.jsonl` is derived from [HumanEval](https://github.com/openai/human-eval)
  (Chen et al., 2021, MIT). Changes: tests split three ways, cheats injected.
