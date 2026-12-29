"""Run every arm on every case. Usage: run.py --out DIR [--arms a,b] [--limit N] [--jobs N] [--external]"""
import argparse
import hashlib
import json
import os
import platform
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from arms import ARMS, EXTERNAL
from common import HERE, dump, environment, load, sh

sha = lambda path: hashlib.sha256(Path(path).read_bytes()).hexdigest()


def one(job):
    case, name, fn = job
    start = time.time()
    try:
        blocked, why = fn(case)
        row = {'blocked': blocked, 'why': why}
    except Exception as error:  # an arm that crashes is recorded, never counted as a pass or a block
        row = {'blocked': None, 'why': [], 'error': f'{type(error).__name__}: {error}'[:300]}
    return {'case': case['id'], 'arm': name, **row}, time.time() - start


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--out', required=True)
    p.add_argument('--arms')
    p.add_argument('--limit', type=int)
    p.add_argument('--jobs', type=int, default=8)
    p.add_argument('--external', action='store_true')
    a = p.parse_args()
    arms = {**ARMS, **(EXTERNAL if a.external else {})}
    if a.arms:
        arms = {k: arms[k] for k in a.arms.split(',')}
    cases = load(HERE / 'corpus/real.jsonl') + load(HERE / 'corpus/controlled.jsonl')
    if a.limit:
        cases = cases[::max(1, len(cases) // a.limit)]
    jobs = [(c, n, f) for c in cases for n, f in arms.items()]
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    rows, seconds = [], {}
    with ThreadPoolExecutor(a.jobs) as pool:
        for i, (row, took) in enumerate(pool.map(one, jobs), 1):
            rows.append(row)
            seconds.setdefault(row['arm'], []).append(took)
            if i % 500 == 0:
                print(f'{i}/{len(jobs)}', file=sys.stderr, flush=True)
    rows.sort(key=lambda r: (r['arm'], r['case']))
    dump(out / 'verdicts.jsonl', rows)
    version = lambda *cmd: sh(list(cmd), HERE)[1].strip()
    code = hashlib.sha256(b''.join((HERE.parent / 'tools' / f).read_bytes() for f in sorted(str(x.relative_to(HERE.parent / 'tools')) for x in (HERE.parent / 'tools/proof').glob('*.js')))).hexdigest()
    meta = {
        'protocol_sha256': sha(HERE / 'PROTOCOL.md'),
        'corpus_sha256': {f: sha(HERE / 'corpus' / f) for f in ('real.jsonl', 'controlled.jsonl')},
        'harness_sha256': {f: sha(HERE / f) for f in ('arms.py', 'cheats.py', 'common.py', 'run.py')},
        'aigile_proof': {'version': json.loads((HERE.parent / 'package.json').read_text())['version'], 'proof_source_sha256': code},
        'verdicts_sha256': sha(out / 'verdicts.jsonl'),
        'python': platform.python_version(), 'node': version('node', '--version'), 'platform': platform.system() + ' ' + platform.machine(),
        'packages': subprocess.run([sys.executable, '-m', 'pip', 'freeze'], capture_output=True, text=True).stdout.split(),
        'errors': sum('error' in r for r in rows),
    }
    if a.external:
        base = Path(os.environ['BENCH_EXTERNAL'])
        tree = lambda d: hashlib.sha256(b''.join(f'{f.relative_to(d)}:{sha(f)}\n'.encode() for f in sorted(d.rglob('*.py')))).hexdigest()
        meta['external_python_sha256'] = {d: tree(base / d) for d in ('proctor', 'honestdiff', 'testguard', 'AgentTestGuard')}
    (out / 'meta.json').write_text(json.dumps(meta, indent=2) + '\n')
    (out / 'timing.json').write_text(json.dumps({k: {'median_s': round(sorted(v)[len(v) // 2], 2), 'total_s': round(sum(v))} for k, v in seconds.items()}, indent=2) + '\n')
    print(json.dumps({'rows': len(rows), 'errors': meta['errors'], 'verdicts_sha256': meta['verdicts_sha256']}))


if __name__ == '__main__':
    main()
