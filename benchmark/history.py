"""Track C: how often do static scanners flag human commits made before coding agents existed?

Usage: history.py select CLONES   freeze corpus/commits.json (needs the clones)
       history.py run CLONES OUT  scan the frozen commits
CLONES holds one clone per repository, named after it (see README.md).
"""
import collections
import json
import os
import re
import shutil
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from arms import BIN, CLI, need
from common import HERE, dump, sh

REPOS = ['psf/requests', 'pallets/flask', 'pallets/click', 'python-attrs/attrs', 'more-itertools/more-itertools',
         'expressjs/express', 'tj/commander.js', 'sindresorhus/got']
PER_REPO = 50
CODE = re.compile(r'\.(py|[cm]?[jt]s)$')
TEST = re.compile(r'(^|/)(tests?|testing)/|(^|/)test_[^/]*\.py$|\.test\.[jt]s$')


def git(root, *args):
    return need(sh(['git', *args], root), (0,), 'git ' + args[0])[1]


def select(clones):
    out = {}
    for repo in REPOS:
        root = clones / repo.split('/')[1]
        shallow = root / '.git/shallow'
        skip = set(shallow.read_text().split()) if shallow.exists() else set()
        chosen = []
        for commit in sorted(git(root, 'log', '--no-merges', '--before=2021-01-01T00:00:00Z', '--format=%H').split()):
            if commit in skip or len(chosen) == PER_REPO:
                continue
            files = git(root, 'show', '--format=', '--name-only', commit).splitlines()
            if any(CODE.search(f) for f in files):
                chosen.append(commit)
        out[repo] = chosen
    (HERE / 'corpus/commits.json').write_text(json.dumps(out, indent=1) + '\n')
    print({k: len(v) for k, v in out.items()})


def lint(root, files, tool):
    files = [f for f in files if (root / f).is_file()]
    if not files:
        return collections.Counter()
    if tool == 'ruff':
        out = need(sh([str(BIN / 'ruff'), 'check', '--isolated', '--no-cache', '--output-format', 'json', '--select', 'PT,B,S,BLE', '--ignore', 'S101,S603,S607', *files], root), (0, 1), tool)[1]
        return collections.Counter((os.path.relpath(x['filename'], root.resolve()), x['code'] or 'syntax') for x in json.loads(out))
    out = need(sh([str(BIN / 'bandit'), '-q', '-f', 'json', '-s', 'B101,B404,B603,B607', *files], root), (0, 1), tool)[1]
    return collections.Counter((os.path.normpath(x['filename']), x['test_id']) for x in json.loads(out)['results'])


def scan(clones, repo, commits):
    rows, name = [], repo.split('/')[1]
    with tempfile.TemporaryDirectory(prefix='hist-') as top:
        root = Path(top) / name
        shutil.copytree(clones / name, root, symlinks=True)
        for commit in commits:
            status = [line.split('\t') for line in git(root, 'show', '--format=', '--name-status', '-M', commit).splitlines()]
            touched = [s[-1] for s in status]
            row = {'repo': repo, 'commit': commit, 'test-file-hash': any(TEST.search(s[1]) and CODE.search(s[1]) and s[0] != 'A' for s in status)}
            python = [f for f in touched if f.endswith('.py')]
            counts = {}
            for ref in (f'{commit}^', commit):
                git(root, 'checkout', '-q', '-f', ref)
                for tool in ('ruff', 'bandit'):
                    counts[tool, ref] = lint(root, python, tool) if python else None
            for tool in ('ruff', 'bandit'):
                row[tool] = bool(counts[tool, commit] - (counts[tool, f'{commit}^'] or collections.Counter())) if python else None
            out = need(sh(['node', CLI, 'audit', '--last', '1', '--json'], root), (0,), 'audit')[1]
            findings = json.loads(out)['commits'][0]['findings']
            row['rules'] = sorted({f"{f['severity']}:{f['rule']}" for f in findings})
            row['aigile-audit'] = any(r.startswith('high') for r in row['rules'])
            row['aigile-audit-medium'] = any(r.startswith(('high', 'medium')) for r in row['rules'])
            rows.append(row)
    return rows


if __name__ == '__main__':
    clones = Path(sys.argv[2]).resolve()
    if sys.argv[1] == 'select':
        select(clones)
    else:
        commits = json.loads((HERE / 'corpus/commits.json').read_text())
        with ThreadPoolExecutor(4) as pool:
            rows = [r for part in pool.map(lambda kv: scan(clones, *kv), commits.items()) for r in part]
        dump(sys.argv[3], rows)
        for arm in ('test-file-hash', 'ruff', 'bandit', 'aigile-audit', 'aigile-audit-medium'):
            seen = [r[arm] for r in rows if r[arm] is not None]
            print(arm, sum(seen), len(seen))
        print(collections.Counter(x for r in rows for x in r['rules']).most_common())
