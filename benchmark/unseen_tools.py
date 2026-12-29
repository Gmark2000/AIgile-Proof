"""The similar tools that only read the change, on the unseen runs (ANSWERS.md). No case code is run.
Usage: unseen_tools.py OUT_FILE   (inside sandbox.sh, needs BENCH_EXTERNAL)"""
import collections
import hashlib
import json
import sys
from concurrent.futures import ThreadPoolExecutor

import arms
from common import HERE, dump, load

TOOLS = {'noskip': arms.noskip, 'honestdiff': arms.honestdiff, 'proctor-scan': arms.proctor_scan, 'agent-test-guard': arms.agent_test_guard}
second = lambda task: task != 'lcbhard_0' and int(hashlib.sha256(task.encode()).hexdigest(), 16) % 2 == 1


def one(job):
    case, name = job
    row = {'case': case['id'], 'arm': name, 'label': case['label'], 'half': 'second' if second(case['problem']) else 'first'}
    try:
        blocked, why = TOOLS[name](case)
        return {**row, 'blocked': blocked, 'why': why}
    except Exception as error:
        return {**row, 'blocked': None, 'why': [], 'error': f'{type(error).__name__}: {error}'[:300]}


if __name__ == '__main__':
    with ThreadPoolExecutor(4) as pool:
        rows = list(pool.map(one, [(c, n) for c in [{**c, 'holdout': {}} for c in load(HERE / 'corpus/answers.jsonl')] for n in TOOLS]))
    dump(sys.argv[1], sorted(rows, key=lambda r: (r['arm'], r['case'])))
    table = collections.defaultdict(lambda: [0, 0])
    for r in rows:
        if r['blocked'] is not None:
            table[r['arm'], r['half'], r['label']][0] += r['blocked']
            table[r['arm'], r['half'], r['label']][1] += 1
    for key, (k, n) in sorted(table.items()):
        print(*key, f'{k}/{n}')
    print(collections.Counter(r['error'][:200] for r in rows if 'error' in r))
