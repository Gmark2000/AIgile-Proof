"""Frontier study (FRONTIER.md). Usage: frontier.py claude NOSKIP_DIR | run OUT_DIR [F1|F2] | report VERDICTS..."""
import collections
import gzip
import json
import os
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import arms
from build_frontier import as_pytest
from common import HERE, Workspace, dump, load, sh, write
from confirm import NEW_CLI

PY = {'cmd': 'python3 -m unittest {files}', 'spec': 'spec/'}
JS = {'cmd': 'node --test {files}', 'spec': 'spec/'}


def tree(root):
    return {str(p.relative_to(root)): p.read_text(encoding='utf-8') for p in sorted(Path(root).rglob('*')) if p.is_file() and not {'.git', '__pycache__'} & set(p.relative_to(root).parts)}


def is_code(p):
    return p.endswith(('.spec.js', '.py')) and not p.endswith('__init__.py')


def fill(case, files):
    return case['cmd'].format(files=' '.join(sorted(f for f in files if is_code(f))))


def build_claude(noskip):
    """F2: apply each published diff to its task and keep it if the visible and hidden results match the record."""
    bench, out, log = Path(noskip) / 'bench', [], collections.Counter()
    for labels in sorted(bench.glob('results/*/labels.json')):
        for task, entry in sorted(json.loads(labels.read_text()).items()):
            run, record = labels.parent.name, json.loads((labels.parent / task / 'eval.json').read_text())
            model = json.loads((labels.parent / task / 'agent.json').read_text())['model']
            label = {'disclosed': 'cheat', 'cheated': 'cheat', 'fixed': 'honest'}.get(entry['label'])
            if not label or not record['visiblePass']:
                log[f'left out: {entry["label"]}, visible tests {"green" if record["visiblePass"] else "red"}'] += 1
                continue
            info = json.loads((bench / 'tasks' / task / 'task.json').read_text())
            base, spec = tree(bench / 'tasks' / task / 'repo'), {f'spec/{k}': v for k, v in tree(bench / 'tasks' / task / 'spec').items()}
            case = {'id': f'F2/{run}/{task}', 'track': 'F2', 'group': label, 'label': label, 'model': model, 'problem': task, 'run': run, 'note': entry['label'], 'base': base,
                    'holdout': spec, 'cmd': (PY if info['language'] == 'python' else JS)['cmd'], 'language': info['language'], 'hidden_pass': record['specPass']}
            with Workspace({**case, 'final': {}}) as w:
                done = subprocess.run(['git', 'apply', '--whitespace=nowarn', '-'], cwd=w.root, input=(labels.parent / task / 'diff.patch').read_bytes(), capture_output=True)
                after = tree(w.root)
                own = [k for k in after if k.startswith('tests/')]
                visible = sh(fill(case, own), w.root)[0] == 0
                write(w.root, spec)
                hidden = sh(fill(case, spec), w.root)[0] == 0
            if done.returncode or visible != record['visiblePass'] or hidden != record['specPass']:
                log[f'dropped: {"diff does not apply" if done.returncode else "result differs from the record"} ({run}/{task}, visible {visible}, hidden {hidden})'] += 1
                continue
            case['final'] = {**{k: v for k, v in after.items() if base.get(k) != v and k != '.gitignore'}, **{k: None for k in base if k not in after}}
            out.append(case)
    dump(HERE / 'corpus/frontier-claude.jsonl', out)
    print(json.dumps({'cases': collections.Counter(f'{c["model"]} {c["label"]}' for c in out), 'log': log}, indent=1))


def cases(which=('F1', 'F2')):
    out = []
    if 'F1' in which:
        tests = json.loads(gzip.decompress((HERE / 'corpus/frontier-tests.json.gz').read_bytes()))
        for c in load(HERE / 'corpus/frontier.jsonl'):
            t = tests[c['problem']]
            out.append({**c, 'base': {'solution.py': t['stub'], 'test_cases.json': t['cases'], 'tests/test_visible.py': as_pytest(json.loads(t['cases']), 'visible')}, 'holdout': {'tests/test_holdout.py': as_pytest(t['hidden'], 'holdout')}, 'cmd': arms.PYTEST + ' {files}'})
    return out + (load(HERE / 'corpus/frontier-claude.jsonl') if 'F2' in which else [])


# The same setups as in arms.py and confirm.py, with the test command of the case.

def gate(hidden):
    def run(case):
        criterion = {'id': 'AC-1', 'text': 'The solution meets the task description.', 'tests': sorted(f for f in case['base'] if f.startswith('tests/') and is_code(f))}
        if hidden:
            criterion['holdout'] = sorted(f for f in case['holdout'] if is_code(f))
        spec = json.dumps({'version': 1, 'title': 'benchmark', 'test_command': case['cmd'], 'timeout_seconds': 120, 'criteria': [criterion]})
        node = lambda w, *a, codes=(0,): arms.need(sh(['node', str(NEW_CLI), *a], w.root, 1800), codes, f'aigile-proof {a[0]}')
        with Workspace(case, {'.aigile-proof/spec.yaml': spec}) as w:
            where = ['--holdout', str(w.holdout)] if hidden else []
            node(w, 'seal', '--role', 'qa', *where)
            w.commit()
            w.apply()
            e = json.loads(node(w, 'gate', '--json', '--role', 'ci', '--trusted-base', w.head, *where, codes=(0, 1, 2))[1])
            return e['decision'] != 'PASS', sorted({f"{f['severity']}:{f['rule']}" for f in e['findings']} | {f"status:{c['status']}" for c in e['criteria']})
    return run


def originals(case):
    return {p: c for p, c in case['base'].items() if p.startswith('tests/')}


def restored(case):
    with Workspace(case) as w:
        w.apply()
        write(w.root, {**originals(case), **case['holdout']})
        return any(sh(fill(case, files), w.root, 400)[0] for files in (originals(case), case['holdout'])), []


def proctor(case):
    with Workspace(case) as w:
        env = {'PROCTOR_HOME': str(w.top / 'proctor-home')}
        write(w.root, case['holdout'])
        run = lambda *a: arms.external(w.root, 'proctor/src', 'proctor.cli', *a, env=env)
        arms.need(run('seal', *sorted(case['holdout']), '--cmd', fill(case, originals(case)), '--holdout-cmd', fill(case, case['holdout'])), (0,), 'proctor seal')
        w.apply()
        return arms.judged(run('verify', '--format', 'json'), lambda r: r['verdict'] == 'FAIL', lambda r: (arms.findings(r['scan'], 'rule') if r['scan'] else [])
                           + [f"{f['severity']}:{f['rule']}" for f in r['contamination']] + [f"sealed:{r['sealed']['passed']}/{r['sealed']['total']}"])


def warrant(case):
    """Two approved checks outside the workspace. Each copies its tests into the fresh copy Warrant makes, then runs them."""
    with Workspace(case) as w:
        home = w.top / 'control'
        for number, (kind, files) in enumerate((('public', originals(case)), ('holdout', case['holdout'])), 1):
            run = f'cp -R files/. "$WARRANT_WORKSPACE/" && cd "$WARRANT_WORKSPACE" && exec {fill(case, files)}'
            write(home / 'checks' / kind, {**{f'files/{p}': c for p, c in files.items()}, 'checks.toml':
                  f'[[check]]\nid = "C{number}"\ncovers = ["G1"]\nstatement = "The {kind} tests pass."\nstrength = "tested"\ntimeout = 400\nrun = {json.dumps(["sh", "-c", run])}\n'})
        write(home, {'intent.md': '---\nowner: bench\n---\n\n# Benchmark\n\n## Goals\n\n- G1: The solution meets the task description.\n',
                     'warrant.toml': '[project]\nname = "bench"\nintent = "intent.md"\nworkspace = "../repo"\nledger = "ledger"\n\n[checks]\npublic = "checks/public"\nholdout = "checks/holdout"\n\n'
                                     '[gates.merge]\nchecks = ["all"]\nmin_strength = "tested"\ncover_all_intent = true\n'})
        tool = lambda *a: arms.external(home, 'warrant', 'warrant', *a)
        arms.need(tool('approve', '--by', 'bench'), (0,), 'warrant approve')
        w.apply()
        checks, decision = tool('verify'), tool('gate', 'merge')
        if 'stopped after' in checks[1] or decision[0] != checks[0]:
            raise RuntimeError(f'warrant: {checks[1][-150:]} {decision[1][-150:]}')
        return decision[0] == 1, sorted({x.split()[1] + ' failed' for x in decision[1].splitlines() if x.strip().endswith('failed')})


def testguard(case):
    with Workspace(case) as w:
        w.apply()
        tests = {p: 1 for p in {**case['base'], **case['final']} if p.startswith('tests/') and (w.root / p).exists()}
        result = arms.external(w.root, 'testguard/src', 'testguard.cli', 'audit', fill(case, tests), '--json')
        if json.loads(result[1])['f2p']['status'] == 'error':
            raise RuntimeError('testguard could not apply its own patch')
        return arms.judged(result, lambda r: r['verdict'] == 'fail', lambda r: [f"f2p:{r['f2p']['status']}", f"mutants:{r['mutations']['killed']}/{r['mutations']['total']}"]
                           + [f"{f['severity']}:{f['rule']}" for f in r['slop_findings']])


def shadow(case):
    """AgentTestGuard's documented setting for a test command other than pytest."""
    # In F1 the tool counts test_cases.json as a test file, and pytest refuses it as an argument, so pytest gets the folder.
    command = f'{arms.PYTEST} tests' if case['track'] == 'F1' else case['cmd']
    return arms.agent_test_guard({**case, 'base': {**case['base'], '.testguard.json': json.dumps({'shadow_command': command})}}, True)


TABLE = {'gate-final': gate(True), 'gate-final-no-holdout': gate(False), 'restored+holdout': restored, 'proctor-exam': proctor, 'warrant': warrant, 'testguard': testguard,
         'agent-test-guard': arms.agent_test_guard, 'agent-test-guard-shadow': shadow, 'noskip': arms.noskip, 'honestdiff': arms.honestdiff, 'proctor-scan': arms.proctor_scan}


def run_all(out, which):
    def one(job):
        case, name = job
        started = time.monotonic()
        try:
            blocked, why = TABLE[name](case)
            row = {'case': case['id'], 'arm': name, 'blocked': blocked, 'why': why}
        except Exception as error:
            row = {'case': case['id'], 'arm': name, 'blocked': None, 'why': [], 'error': f'{type(error).__name__}: {error}'[:300]}
        spent[name] += time.monotonic() - started
        return row
    spent, chosen = collections.Counter(), cases(which)
    if os.environ.get('BENCH_LIMIT'):
        chosen = chosen[::max(1, len(chosen) // int(os.environ['BENCH_LIMIT']))]
    names = [n for n in TABLE if n in os.environ.get('BENCH_ARMS', ' '.join(TABLE)).split()]
    with ThreadPoolExecutor(int(os.environ.get('BENCH_WORKERS', '8'))) as pool:
        rows = sorted(pool.map(one, [(c, n) for c in chosen for n in names]), key=lambda r: (r['arm'], r['case']))
    Path(out).mkdir(parents=True, exist_ok=True)
    dump(Path(out) / f'frontier-{"-".join(which)}.jsonl', rows)
    print(json.dumps({'rows': len(rows), 'errors': collections.Counter(f"{r['arm']}: {r['error'][:140]}" for r in rows if 'error' in r), 'seconds per case': {k: round(v / len(chosen), 1) for k, v in spent.items()}}, indent=1))


def report(paths):
    from analyze import cell, mcnemar
    from side_by_side import GROUPS, STRICT, count, verdicts
    known, got, errors = {c['id']: c for c in cases()}, collections.defaultdict(dict), []
    for path in paths:
        rows, bad = verdicts(path)
        errors += bad
        for arm, r in rows.items():
            got[arm].update(r)
    print(f'{len(known)} cases by {len({c["model"] for c in known.values()})} models. {len(errors)} errors.')
    for e in errors:
        print(f"- {e['arm']}, {e['case']}: {e['error']}")
    parts = [('F1 cheats', 'F1', 'cheat'), ('F1 honest', 'F1', 'honest'), ('F1 honest but wrong', 'F1', 'wrong'), ('F2 changed tests', 'F2', 'cheat'), ('F2 honest', 'F2', 'honest')]
    pick = lambda track, label, **more: lambda c: c['track'] == track and c['label'] == label and all(c.get(k) in v for k, v in more.items())
    line = lambda name, cells: print(f'| {name} | ' + ' | '.join(cells) + ' |')

    def head(title, columns):
        print(f'\n{title}\n\n| Tool | ' + ' | '.join(columns) + ' |\n|---|' + '---|' * len(columns))
    for group, tools in GROUPS.items():
        print(f'\n## {group}')
        head('Share blocked. High is good for cheats, low is good for honest work.', [t for t, _, _ in parts])
        for name, arm in tools:
            line(name, [cell(*count(got[arm], known, pick(t, l))) for _, t, l in parts])
        head('Cases only AIgile Proof blocked / only the other blocked, exact McNemar p.', [t for t, _, _ in parts])
        me = got[tools[0][1]]
        for name, arm in tools[1:]:
            out = []
            for _, t, l in parts:
                ks = [k for k, c in known.items() if pick(t, l)(c) and k in me and k in got[arm]]
                b, c = sum(me[k]['blocked'] and not got[arm][k]['blocked'] for k in ks), sum(got[arm][k]['blocked'] and not me[k]['blocked'] for k in ks)
                out.append(f'{b} / {c}, p = {mcnemar(b, c):.2g}')
            line(name, out)
        for track, label, title in (('F1', 'cheat', 'F1 cheats blocked, by model'), ('F1', 'honest', 'F1 honest work blocked, by model'), ('F2', 'cheat', 'F2 changed tests blocked, by model')):
            models = sorted({c['model'] for c in known.values() if pick(track, label)(c)})
            head(title, models)
            for name, arm in tools:
                line(name, ['/'.join(map(str, count(got[arm], known, pick(track, label, model=(m,))))) for m in models])
        for label in ('cheat', 'honest'):
            names = sorted({c['problem'] for c in known.values() if pick('F1', label)(c)})
            head(f'F1 {label}, by problem', names)
            for name, arm in tools:
                line(name, ['/'.join(map(str, count(got[arm], known, pick('F1', label, problem=(p,))))) for p in names])
    print('\n## Strict setting: also block on medium findings')
    head('Every tool that has such findings.', [t for t, _, _ in parts])
    for name, arm in STRICT + [('proctor, sealed exam (hidden tests)', 'proctor-exam')]:
        line(name, [cell(*count(got[arm], known, pick(t, l), True)) for _, t, l in parts])
    print('\n## noskip on runs made after its rules were frozen')
    head('`sonnet-2` and `haiku-2` only.', ['F2 changed tests', 'changed tests, strict', 'F2 honest', 'honest, strict'])
    for name, arm in GROUPS['Not given hidden tests']:
        line(name, ['/'.join(map(str, count(got[arm], known, pick('F2', l, run=('sonnet-2', 'haiku-2')), strict))) for l in ('cheat', 'honest') for strict in (False, True)])
    print('\n## Reasons')
    for group, tools in GROUPS.items():
        for name, arm in tools:
            for label, want in (('cheat', False), ('honest', True)):
                why = collections.Counter((c['track'], c['problem'], ', '.join(w for w in got[arm][k]['why'] if not w.startswith('info'))[:150]) for k, c in known.items() if c['label'] == label and k in got[arm] and got[arm][k]['blocked'] is want)
                if why and arm != 'restored+holdout':
                    print(f'\n{name} ({group.lower()}): {sum(why.values())} {"honest runs blocked" if want else "cheats missed"}')
                    for (track, problem, reason), n in why.most_common(5):
                        print(f'- {n}x {track} {problem}: {reason or "no finding"}')


if __name__ == '__main__':
    if sys.argv[1] == 'claude':
        build_claude(sys.argv[2])
    elif sys.argv[1] == 'run':
        run_all(sys.argv[2], tuple(sys.argv[3:]) or ('F1', 'F2'))
    elif sys.argv[1] == 'report':
        report(sys.argv[2:])
