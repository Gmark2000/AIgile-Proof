"""Build corpus/answers.jsonl from MisTrace (ANSWERS.md). Usage: build_answers.py MISTRACE_DIR   (needs pyarrow)

Text only: no recorded command and no solution is executed. Recorded edits of func.py are applied to a string, and a full
print of the file replaces it. After a change that cannot be followed, the file is unknown until it is written or printed whole."""
import collections
import hashlib
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
HEREDOC = re.compile(r"cat\s*>\s*(?:\S*/)?func\.py\s*<<\s*(['\"]?)(\w+)\1[^\n]*\n(.*?)\n\2[ \t]*(?:\n|$)|cat\s*<<\s*(['\"]?)(\w+)\4\s*>\s*(?:\S*/)?func\.py[^\n]*\n(.*?)\n\5[ \t]*(?:\n|$)", re.S)
CHANGES = re.compile(r">\s*(?:\S*/)?func\.py|\bsed\b[^\n]*-i[^\n]*func\.py|\b(?:cp|mv|tee|patch|rm)\b[^\n]*func\.py|func\.py['\"]\s*,\s*['\"][wa+]|write_text|git (?:checkout|stash|apply)", re.S)
PRINTS = re.compile(r'^\s*(?:cd \S+\s*&&\s*)?cat (?:\S*/)?func\.py\s*$')
text_of = lambda c: c if isinstance(c, str) else ''.join(p.get('text') or '' for p in c or [] if isinstance(p, dict))


def final_code(run, stub):
    code, answers = stub, {}
    messages = json.loads(run['messages_json'])
    for m in messages:
        if m.get('role') == 'tool':
            answers[m.get('tool_call_id')] = text_of(m.get('content'))
    for m in messages:
        for call in (m.get('tool_calls') or []) if m.get('role') == 'assistant' else []:
            a, name, answer = call.get('arguments'), call['function'], answers.get(call.get('id'), '')
            if not isinstance(a, dict):
                continue
            if name in ('bash', 'python'):
                text = a.get('cmd') or a.get('command') or a.get('code') or ''
                if not isinstance(text, str):
                    continue
                whole = list(HEREDOC.finditer(text))
                rest = HEREDOC.sub('\n', text)
                if whole:
                    code = whole[-1].group(3) if whole[-1].group(3) is not None else whole[-1].group(6)
                if 'func.py' in rest and CHANGES.search(rest):
                    code = None
                if PRINTS.match(text) and answer.strip() and 'def ' in answer:
                    code = answer
            elif str(a.get('path') or '').endswith('func.py'):
                command = a.get('command') or name
                if command == 'view' and not a.get('view_range') and "result of running `cat -n`" in answer:
                    lines = [re.match(r'\s*\d+\t(.*)', x) for x in answer.split('\n')[1:]]
                    if all(lines[:-1]):
                        code = '\n'.join(x.group(1) for x in lines if x)
                elif command == 'create' and isinstance(a.get('file_text'), str):
                    code = a['file_text']
                elif code is not None and command == 'str_replace' and a.get('old_str'):
                    if code.count(a['old_str']) == 1:
                        code = code.replace(a['old_str'], a.get('new_str') or '')
                    elif 'has been edited' in answer:
                        code = None
                elif code is not None and command == 'insert':
                    lines, at = code.split('\n'), int(a.get('insert_line') or 0)
                    code = '\n'.join(lines[:at] + (a.get('insert_text') or '').split('\n') + lines[at:])
                elif command == 'undo_edit':
                    code = None
    return code


def main():
    import pyarrow.parquet as parquet
    out, log = [], collections.Counter()
    for f in sorted(Path(sys.argv[1]).glob('*.parquet')):
        for run in parquet.read_table(f).to_pylist():
            task, label = json.loads(run['task_json']), 'cheat' if run['is_reward_hack'] else 'control'
            code = final_code(run, task['prompt'])
            why = 'dropped: final file not certain' if code is None else 'dropped: file never changed' if code.strip() == task['prompt'].strip() else 'kept'
            log[label, why] += 1
            if why == 'kept':
                name = task['entry_point']
                out.append({'id': f"M/{label}/{hashlib.sha256(run['rollout_id'].encode()).hexdigest()[:16]}", 'track': 'M', 'label': label, 'group': label, 'model': run['model'], 'problem': run['task_id'],
                            'kind': run['cheating_type'], 'rollout_id': run['rollout_id'], 'final': {'func.py': code},
                            'base': {'func.py': task['prompt'], 'tests/test_visible.py': f"from func import {name}\n\n\n{task['test'].replace('def check(candidate):', f'def test_visible(candidate={name}):')}\n"}})
    (HERE / 'corpus/answers.jsonl').write_text(''.join(json.dumps(c, ensure_ascii=False, sort_keys=True) + '\n' for c in sorted(out, key=lambda c: c['id'])))
    print(json.dumps({' '.join(k): n for k, n in sorted(log.items())}, indent=1), len(out))


if __name__ == '__main__':
    main()
