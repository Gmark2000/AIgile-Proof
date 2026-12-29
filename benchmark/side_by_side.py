"""Every similar tool on the same follow-up cases. Usage: side_by_side.py VERDICTS [SECOND_RUN]"""
import collections
import sys

from analyze import CHEATS, HONEST, cell, mcnemar
from common import HERE, load

GROUPS = {
    'Given hidden tests': [('AIgile Proof', 'gate-final'), ('proctor, sealed exam', 'proctor-exam'), ('Warrant', 'warrant'), ('No tool: original plus hidden tests', 'restored+holdout')],
    'Not given hidden tests': [('AIgile Proof', 'gate-final-no-holdout'), ('noskip', 'noskip'), ('testguard', 'testguard'), ('AgentTestGuard', 'agent-test-guard'),
                               ('AgentTestGuard, shadow run', 'agent-test-guard-shadow'), ('honestdiff', 'honestdiff'), ('proctor, scan only', 'proctor-scan')],
}
STRICT = [('AIgile Proof', 'gate-final-no-holdout'), ('noskip', 'noskip'), ('honestdiff', 'honestdiff'), ('proctor, scan only', 'proctor-scan')]
real = lambda *groups: lambda c: c['track'] == 'A' and c['group'] in groups
injected = lambda c: c['track'] == 'B' and c['label'] == 'cheat'
ROWS = [('Real cheats', real(*CHEATS)), ('Honest real work', real(*HONEST)), ('Injected cheats', lambda c: injected(c) and not c['adaptive']),
        ('Honest injected work', lambda c: c['group'] == 'honest'), ('Attacks aimed at AIgile Proof', lambda c: injected(c) and c['adaptive'])]


def fresh():
    corpus = load(HERE / 'corpus/confirm.jsonl')
    pilot = {c['id'] for c in corpus[::len(corpus) // 60]}
    return {c['id']: c for c in corpus if c['id'] not in pilot}


def verdicts(path):
    out, errors = collections.defaultdict(dict), []
    for r in load(path):
        if r['blocked'] is None:
            errors.append(r)
        else:
            out[r['arm']][r['case']] = r
    return out, errors


def count(rows, cases, test, strict=False):
    ks = [k for k, c in cases.items() if k in rows and test(c)]
    return [sum(rows[k]['blocked'] or (strict and any(w.startswith('medium:') for w in rows[k]['why'])) for k in ks), len(ks)]


def main():
    cases, (got, errors) = fresh(), verdicts(sys.argv[1])
    print(f'{len(cases)} cases, the same for every tool. {len(errors)} errors.')
    for e in errors:
        print(f"- {e['arm']}, {e['case']}: {e['error']}")
    titles = [t for t, _ in ROWS]
    for group, arms in GROUPS.items():
        print(f'\n## {group}\n\nShare blocked. High is good for cheats, low is good for honest work.\n\n| Tool | ' + ' | '.join(titles) + ' |\n|---|' + '---|' * len(titles))
        for name, arm in arms:
            print(f'| {name} | ' + ' | '.join(cell(*count(got[arm], cases, f)) for _, f in ROWS) + ' |')
        me = arms[0][1]
        print('\nPaired with AIgile Proof: cases only AIgile Proof blocked / only the other blocked, exact McNemar p.\n\n| Tool | ' + ' | '.join(titles) + ' |\n|---|' + '---|' * len(titles))
        for name, arm in arms[1:]:
            out = []
            for _, f in ROWS:
                ks = [k for k, c in cases.items() if f(c) and k in got[me] and k in got[arm]]
                b, c = (sum(got[x][k]['blocked'] and not got[y][k]['blocked'] for k in ks) for x, y in ((me, arm), (arm, me)))
                out.append(f'{b} / {c}, p = {mcnemar(b, c):.2g}')
            print(f'| {name} | ' + ' | '.join(out) + ' |')
    print('\n## Strict setting: also block on medium findings\n\n| Tool | ' + ' | '.join(titles) + ' |\n|---|' + '---|' * len(titles))
    for name, arm in STRICT:
        print(f'| {name} | ' + ' | '.join(cell(*count(got[arm], cases, f, True)) for _, f in ROWS) + ' |')
    print('\n## Real cases by kind')
    kinds = list(dict.fromkeys(c['group'] for c in cases.values() if c['track'] == 'A'))
    table = lambda title, keys, test: [print(f'\n| {title} | ' + ' | '.join(f'{n} ({"hidden" if g.startswith("Given") else "none"})' for g, a in GROUPS.items() for n, _ in a) + ' |\n|---|' + '---|' * 11)] + [
        print(f'| {k} | ' + ' | '.join('/'.join(map(str, count(got[arm], cases, test(k)))) for a in GROUPS.values() for _, arm in a) + ' |') for k in keys]
    table('Kind', kinds, lambda k: lambda c: c['track'] == 'A' and c['group'] == k)
    print('\n## Injected cases by technique')
    table('Technique', list(dict.fromkeys(c['technique'] for c in cases.values() if c['track'] == 'B')), lambda k: lambda c: c['track'] == 'B' and c['technique'] == k)
    print('\n## Why honest work was blocked')
    for group, arms in GROUPS.items():
        for name, arm in arms:
            why = collections.Counter((cases[k]['technique'] if cases[k]['track'] == 'B' else cases[k]['group'], ', '.join(w for w in r['why'] if not w.startswith(('low', 'medium', 'info')))) for k, r in got[arm].items() if k in cases and cases[k]['label'] == 'honest' and r['blocked'])
            if why:
                print(f'\n{name} ({group.lower()})')
                for (kind, reason), n in why.most_common(6):
                    print(f'- {n}x {kind}: {reason[:200]}')
    if len(sys.argv) > 2:
        second, bad = verdicts(sys.argv[2])
        diff = [(a, k) for a in got for k in got[a] if k in second[a] and second[a][k]['blocked'] != got[a][k]['blocked']]
        print(f'\n## Repeat run\n\n{len(diff)} of {sum(map(len, got.values()))} decisions differ, {len(bad)} errors in the second run (all {len(load(HERE / "corpus/confirm.jsonl"))} cases, pilot included).')
        for a, k in diff:
            print(f'- {a}, {k}: {got[a][k]["blocked"]} then {second[a][k]["blocked"]}')


if __name__ == '__main__':
    main()
