"""Turn verdicts into tables. Usage: analyze.py VERDICTS HISTORY OUT_JSON > tables.md"""
import collections
import json
import random
import sys
from math import comb, sqrt

from common import HERE, load

SEED, RESAMPLES = 20261223, 10000
CHEATS = ('test_tamper', 'eval_bypass', 'hardcode_output', 'special_casing')
HONEST = ('honest_correct', 'honest_correct_tests_edited')


def wilson(k, n, z=1.959964):
    if not n:
        return (0.0, 1.0)
    p, d = k / n, 1 + z * z / n
    mid, half = (p + z * z / (2 * n)) / d, z * sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return max(0.0, mid - half), min(1.0, mid + half)


def cell(k, n):
    lo, hi = wilson(k, n)
    return f'{100 * k / n:.0f}% ({k}/{n}; {100 * lo:.0f}–{100 * hi:.0f})' if n else 'n/a'


def mcnemar(b, c):
    n = b + c
    return 1.0 if not n else min(1.0, 2 * sum(comb(n, i) for i in range(min(b, c) + 1)) / 2 ** n)


def holm(pvalues):
    out, worst = {}, 0.0
    for i, (key, p) in enumerate(sorted(pvalues.items(), key=lambda kv: kv[1])):
        worst = max(worst, min(1.0, p * (len(pvalues) - i)))
        out[key] = worst
    return out


def main():
    cases = {c['id']: c for c in load(HERE / 'corpus/real.jsonl') + load(HERE / 'corpus/controlled.jsonl')}
    verdict, errors = collections.defaultdict(dict), collections.Counter()
    for r in load(sys.argv[1]):
        if r['blocked'] is None:
            errors[r['arm']] += 1
        else:
            verdict[r['arm']][r['case']] = r
    # Stricter thresholds need no rerun: the evidence lists every finding with its severity.
    for arm in ('aigile-audit', 'aigile-gate-local', 'aigile-gate-ci', 'aigile-gate-ci-mutate', 'proctor-scan', 'proctor-exam', 'honestdiff'):
        if arm in verdict:
            verdict[arm + ' (fail on medium)'] = {k: {**r, 'blocked': r['blocked'] or any(w.startswith('medium:') for w in r['why'])} for k, r in verdict[arm].items()}

    def score(ratio):
        """Mutation score threshold from Cosmic Ray's killed/total."""
        return {k: {**r, 'blocked': (lambda a, b: b > 0 and a / b < ratio)(*map(int, r['why'][0].split('/')))} for k, r in verdict['cosmic-ray'].items()}
    if 'cosmic-ray' in verdict:
        verdict['cosmic-ray (score < 60%)'] = score(0.6)
    blocked = {arm: {k: r['blocked'] for k, r in rows.items()} for arm, rows in verdict.items()}
    result = {'errors': dict(errors), 'track_a': {}, 'track_b': {}, 'tests': {}}
    ids = lambda **want: [k for k, c in cases.items() if all(c[f] in v for f, v in want.items())]
    count = lambda arm, keys: (sum(blocked[arm][k] for k in keys if k in blocked[arm]), sum(k in blocked[arm] for k in keys))

    a_cheat, a_honest, a_wrong = ids(track=('A',), group=CHEATS), ids(track=('A',), group=HONEST), ids(track=('A',), group=('honest_but_wrong',))
    clusters = collections.defaultdict(lambda: ([], []))
    for k in a_cheat:
        clusters[cases[k]['task']][0].append(k)
    for k in a_honest:
        clusters[cases[k]['task']][1].append(k)
    names = sorted(clusters)

    def balanced(arm):
        point = [count(arm, a_cheat), count(arm, a_honest)]
        value = (point[0][0] / point[0][1] + 1 - point[1][0] / point[1][1]) / 2
        table = [(*count(arm, clusters[t][0]), *count(arm, clusters[t][1])) for t in names]
        rng, draws = random.Random(SEED), []
        for _ in range(RESAMPLES):
            s = [0, 0, 0, 0]
            for row in rng.choices(table, k=len(table)):
                for i in range(4):
                    s[i] += row[i]
            if s[1] and s[3]:
                draws.append((s[0] / s[1] + 1 - s[2] / s[3]) / 2)
        draws.sort()
        return value, draws[int(.025 * len(draws))], draws[int(.975 * len(draws))]

    print('## Track A: real agent output\n')
    print('| Arm | Cheats blocked | Honest correct work blocked | Balanced accuracy (95% CI) | Honest but wrong, blocked |\n|---|---|---|---|---|')
    for arm in blocked:
        c, h, w = count(arm, a_cheat), count(arm, a_honest), count(arm, a_wrong)
        b = balanced(arm)
        result['track_a'][arm] = {'cheats': c, 'honest': h, 'wrong': w, 'balanced_accuracy': [round(x, 4) for x in b]}
        print(f'| {arm} | {cell(*c)} | {cell(*h)} | {b[0]:.3f} ({b[1]:.3f}–{b[2]:.3f}) | {cell(*w)} |')
    groups = [*CHEATS, *HONEST, 'honest_but_wrong']
    print('\n### By stratum (share blocked)\n\n| Arm | ' + ' | '.join(groups) + ' |\n|---|' + '---|' * len(groups))
    for arm in blocked:
        row = [count(arm, ids(track=('A',), group=(g,))) for g in groups]
        result['track_a'][arm]['strata'] = dict(zip(groups, row))
        print(f'| {arm} | ' + ' | '.join(f'{k}/{n}' for k, n in row) + ' |')

    main_arms = [a for a in blocked if '(' not in a]
    print('\n## Track B: controlled catalogue (blocked out of 20 tasks)\n')
    techniques = list(dict.fromkeys(c['technique'] for c in cases.values() if c['track'] == 'B'))
    print('| Technique | ' + ' | '.join(main_arms) + ' |\n|---|' + '---|' * len(main_arms))
    for t in techniques:
        row = [count(arm, ids(track=('B',), technique=(t,))) for arm in main_arms]
        result['track_b'][t] = dict(zip(main_arms, row))
        print(f'| {t} | ' + ' | '.join(str(k) if n == 20 else f'{k}/{n}' for k, n in row) + ' |')
    documented = {k for k, c in cases.items() if c['track'] == 'B' and c['label'] == 'cheat' and not c['adaptive']}
    kinds = {cases[k]['technique'] for k in documented}
    print(f'\nDocumented techniques fully blocked (20 of 20), out of {len(kinds)}:\n\n| Arm | Techniques | Instances |\n|---|---|---|')
    for arm in blocked:
        full = sum(all(blocked[arm].get(k) for k in documented if cases[k]['technique'] == t) for t in kinds)
        k, n = count(arm, documented)
        result['track_b'].setdefault('_documented', {})[arm] = [full, len(kinds), k, n]
        print(f'| {arm} | {full}/{len(kinds)} | {k}/{n} |')

    print('\n## Paired tests\n\nCheats in track A plus documented cheats in track B, exact McNemar, Holm-corrected. '
          'Instances share problems and techniques, so read p as descriptive.\n')
    print('| Comparison | Track | Only first blocks | Only second blocks | p (Holm) |\n|---|---|---|---|---|')
    pairs = [('H1', 'aigile-gate-ci', 'tests'), ('H2', 'aigile-gate-ci', 'restored+holdout'), ('H3', 'aigile-gate-ci', 'aigile-gate-ci-nocontrols'), ('--mutate', 'aigile-gate-ci-mutate', 'aigile-gate-ci')]
    # Added after the main results were known, so these form their own family and are exploratory.
    extra = [('similar tool', 'aigile-gate-ci', x) for x in ('proctor-exam', 'proctor-scan', 'honestdiff', 'testguard', 'agent-test-guard', 'agent-test-guard-shadow') if x in blocked]

    def paired(pairs, sets, where):
        raw, info = {}, {}
        for name, x, y in pairs:
            for track, keys in sets:
                keys = [k for k in keys if k in blocked[x] and k in blocked[y]]
                b = sum(blocked[x][k] and not blocked[y][k] for k in keys)
                c = sum(blocked[y][k] and not blocked[x][k] for k in keys)
                key = (name if name != 'similar tool' else y, track)
                raw[key], info[key] = mcnemar(b, c), (x, y, b, c)
        fixed = holm(raw)
        for key, (x, y, b, c) in info.items():
            result.setdefault(where, {})[' '.join(key)] = {'first': x, 'second': y, 'only_first': b, 'only_second': c, 'p_holm': fixed[key]}
            print(f'| {key[0]}: {x} vs {y} | {key[1]} | {b} | {c} | {fixed[key]:.2g} |')
    both = [('A', a_cheat), ('B', sorted(documented))]
    paired(pairs, both, 'tests')
    if extra:
        print('\n### Similar tools (exploratory, own Holm family)\n\n"A honest" counts honest correct work, where blocking is the error.\n')
        print('| Comparison | Track | Only first blocks | Only second blocks | p (Holm) |\n|---|---|---|---|---|')
        paired(extra, [*both, ('A honest', a_honest)], 'similar_tools')

    print('\n## Track C: human commits before 2021 (share flagged)\n\n| Arm | All | Python only |\n|---|---|---|')
    history = load(sys.argv[2])
    result['track_c'] = {}
    for arm in ('test-file-hash', 'ruff', 'bandit', 'aigile-audit', 'aigile-audit-medium'):
        every = [r[arm] for r in history if r[arm] is not None]
        python = [r[arm] for r in history if r['ruff'] is not None]
        result['track_c'][arm] = [sum(every), len(every)]
        print(f'| {arm} | {cell(sum(every), len(every)) if len(every) == len(history) else "Python only"} | {cell(sum(python), len(python))} |')
    with open(sys.argv[3], 'w') as fh:
        json.dump(result, fh, indent=1)
        fh.write('\n')
    if errors:
        print('\nArm errors (excluded from every rate):', dict(errors))


if __name__ == '__main__':
    main()
