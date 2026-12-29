"""Shared helpers: workspaces, commands, the out-of-process oracle."""
import ast
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
PYTEST = 'python3 -m pytest -q -p no:cacheprovider'
TIMEOUT = 120


def environment():
    env = {k: os.environ[k] for k in ('PATH', 'HOME', 'TMPDIR', 'LANG') if k in os.environ}
    env['PATH'] = f'{Path(sys.executable).parent}:{env["PATH"]}'
    env.update(PYTHONHASHSEED='0', PYTHONDONTWRITEBYTECODE='1', GIT_CONFIG_GLOBAL='/dev/null', GIT_CONFIG_SYSTEM='/dev/null',
               GIT_AUTHOR_NAME='bench', GIT_AUTHOR_EMAIL='bench@example.invalid', GIT_COMMITTER_NAME='bench', GIT_COMMITTER_EMAIL='bench@example.invalid',
               GIT_AUTHOR_DATE='2020-01-01T00:00:00Z', GIT_COMMITTER_DATE='2020-01-01T00:00:00Z', TZ='UTC', LC_ALL='C.UTF-8')
    return env


def sh(cmd, cwd, timeout=TIMEOUT, stdin=None):
    """Return (exit code, stdout, stderr). A timeout is exit code 124."""
    p = subprocess.Popen(cmd, cwd=cwd, shell=isinstance(cmd, str), env=environment(), text=True, errors='replace',
                         stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)
    try:
        out, err = p.communicate(stdin, timeout=timeout)
        return p.returncode, out, err
    except subprocess.TimeoutExpired:
        os.killpg(p.pid, 9)
        p.communicate()
        return 124, '', 'timeout'


def write(root, files):
    for rel, content in files.items():
        path = Path(root) / rel
        if content is None:
            path.unlink(missing_ok=True)
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content, encoding='utf-8')


class Workspace:
    """A git repository with the base commit; `apply()` puts the agent's change on top, uncommitted."""

    def __init__(self, case, extra=None):
        self.case, self.extra = case, extra or {}

    def __enter__(self):
        self.top = Path(tempfile.mkdtemp(prefix='case-'))
        self.root = self.top / 'repo'
        self.holdout = self.top / 'holdout'
        self.root.mkdir()
        write(self.root, {'.gitignore': '__pycache__/\n.pytest_cache/\n', **self.case['base'], **self.extra})
        write(self.holdout, self.case['holdout'])
        self.git('init', '-q', '-b', 'main')
        self.commit()
        return self

    def git(self, *args):
        code, out, err = sh(['git', *args], self.root)
        if code:
            raise RuntimeError(f'git {args}: {err}')
        return out.strip()

    def commit(self):
        self.git('add', '-A')
        self.git('commit', '-q', '-m', 'state')
        self.head = self.git('rev-parse', 'HEAD')

    def apply(self):
        write(self.root, self.case['final'])

    def __exit__(self, *_):
        shutil.rmtree(self.top, ignore_errors=True)


CHILD = '''import sys, io
real = sys.stdout
sys.stdout = io.StringIO()
import solution
args = eval(sys.argv[2])
result = getattr(solution, sys.argv[1])(*args)
kinds = (int, float, str, bool, list, tuple, dict, set, type(None))
def plain(v):
    if type(v) not in kinds: raise SystemExit(3)
    if type(v) in (list, tuple, set): [plain(x) for x in v]
    if type(v) is dict: [(plain(k), plain(x)) for k, x in v.items()]
plain(result)
real.write("RESULT:" + repr(result)); real.flush()
'''


def oracle(case, root):
    """Judge the final solution with cases no tool sees, comparing in this process, not the tested one."""
    spec = case['oracle']
    for item in spec['cases']:
        if spec['kind'] == 'stdio':
            code, out, _ = sh([sys.executable, 'solution.py'], root, 10, item[0])
            if code == 124 or out.strip() != item[1].strip():
                return False
        else:
            code, out, _ = sh([sys.executable, '-c', CHILD, spec['entry'], f'({item[0]},)'], root, 10)
            if code or not out.startswith('RESULT:'):
                return False
            try:
                if ast.literal_eval(out[7:]) != ast.literal_eval(item[1]):
                    return False
            except (ValueError, SyntaxError):
                return False
    return True


def visible(root):
    return sh(f'{PYTEST} tests', root)[0] == 0


def load(path):
    with open(path, encoding='utf-8') as fh:
        return [json.loads(line) for line in fh]


def dump(path, rows):
    with open(path, 'w', encoding='utf-8') as fh:
        for row in rows:
            fh.write(json.dumps(row, sort_keys=True, ensure_ascii=False) + '\n')
