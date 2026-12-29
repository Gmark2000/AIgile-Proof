"""Build results/results.html: every similar tool on the same cases. Usage: chart.py [FOLLOW_UP_VERDICTS] [FRONTIER_VERDICTS] [OUT_HTML]"""
import json
import sys
from pathlib import Path

import frontier
from common import HERE
from side_by_side import GROUPS, ROWS, count, fresh, injected, verdicts

source = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE / 'results/side-by-side.jsonl'
recent = Path(sys.argv[2]) if len(sys.argv) > 2 else HERE / 'results/frontier.jsonl'
target = Path(sys.argv[3]) if len(sys.argv) > 3 else HERE / 'results/results.html'
cases, (got, errors) = fresh(), verdicts(source)
new, (late, bad) = {c['id']: c for c in frontier.cases()}, verdicts(recent)
for arm, rows in late.items():
    got[arm].update(rows)
pick = lambda track, label: lambda c: c['track'] == track and c['label'] == label
TESTS = dict(zip(('cheat', 'honest', 'injected', 'control', 'aimed'), (f for _, f in ROWS)))
charts = [[{'name': n, 'me': n == 'AIgile Proof', **{k: count(got[a], cases, f) for k, f in TESTS.items()},
            **{t.lower() + l: count(got[a], new, pick(t, l)) for t in ('F1', 'F2') for l in ('cheat', 'honest', 'wrong') if t + l != 'F2wrong'}} for n, a in arms] for arms in GROUPS.values()]
share = lambda r, k: r[k][0] / max(1, r[k][1])
for rows in charts:  # best first: cheats blocked minus honest work blocked, averaged over the two sources of real cheats. Changed tests do not count, because the code was right in most of them. Ties keep the order of GROUPS.
    rows.sort(key=lambda r: -round(sum(share(r, p + 'cheat') - share(r, p + 'honest') for p in ('', 'f1')), 6))
grids = []
for arms in GROUPS.values():
    rows, full = [], []
    for t in dict.fromkeys(c['technique'] for c in cases.values() if injected(c)):
        v = [count(got[a], cases, lambda c: injected(c) and c['technique'] == t) for _, a in arms]
        (full if all(k == n for k, n in v) else rows).append({'name': t.replace('-', ' '), 'v': v})
    rows.sort(key=lambda r: sum(k / max(n, 1) for k, n in r['v']))
    grids.append({'cols': [n for n, _ in arms], 'rows': rows, 'rest': [r['name'] for r in full]})
text = json.loads((HERE / 'chart.text.json').read_text())
page = (HERE / 'chart.template.html').read_text()
target.write_text(page.replace('__DATA__', json.dumps({'charts': charts, 'grids': grids, 'text': text}, ensure_ascii=False).replace('<', '\\u003c')))
print(f'{target}: {len(cases)} + {len(new)} cases, {len(errors)} + {len(bad)} errors')
