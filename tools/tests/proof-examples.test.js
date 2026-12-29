import { knownAnswers, testTokens } from '../proof/answers.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { parseExamples, sameValue } from '../proof/examples.js';

const cli = process.env.AIGILE_PROOF_TEST_CLI || fileURLToPath(new URL('../cli.js', import.meta.url));
const python = spawnSync(process.platform === 'win32' ? 'python' : 'python3', ['--version']).status === 0;
const environment = { ...process.env, AIGILE_PROOF_ADD_SCRIPTS: '0' };
for (const key of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CODEX_SANDBOX', 'CODEX_SANDBOX_NETWORK_DISABLED', 'AIGILE_PROOF_HOLDOUT_DIR']) delete environment[key];

function project(context, files, holdout = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aigile examples ')));
  context.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'repo');
  const holdoutDir = path.join(base, 'holdout');
  fs.mkdirSync(holdoutDir);
  const write = (relative, value, directory = root) => {
    const filename = path.join(directory, ...relative.split('/'));
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, value);
  };
  for (const [name, value] of Object.entries({ 'package.json': '{"type":"module"}', '.gitignore': '__pycache__/\n', ...files })) write(name, value);
  for (const [name, value] of Object.entries(holdout)) write(name, value, holdoutDir);
  const git = (...args) => { const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' }); assert.equal(result.status, 0, result.stderr); };
  git('init', '-q'); git('config', 'user.email', 'dev@example.com'); git('config', 'user.name', 'Dev');
  git('add', '-A'); git('commit', '-qm', 'Start');
  const run = (args, expected = 0) => {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8', env: environment });
    assert.equal(result.status, expected, `${args.join(' ')}\n${result.stdout}\n${result.stderr}`);
    return result;
  };
  const extra = Object.keys(holdout).length ? ['--holdout', holdoutDir] : [];
  return { root, holdoutDir, write, git, run, seal: (...args) => run(['seal', '--role', 'qa', ...extra, ...args]), gate: (expected = 0, ...args) => JSON.parse(run(['gate', '--json', ...extra, ...args], expected).stdout) };
}
const rules = evidence => evidence.findings.map(item => `${item.severity}:${item.rule}`);
const spec = (tests, holdout = [], more = '') => `version: 1\ncriteria:\n  - id: AC-1\n    text: The function returns the documented value.\n    tests: ${JSON.stringify(tests)}\n    holdout: ${JSON.stringify(holdout)}\n${more}`;

test('examples files reject anything ambiguous', () => {
  const parse = text => parseExamples(text, 'a.examples.yaml');
  assert.equal(parse('target: src/a.js#f\nexamples: [{ args: [1], returns: null }]').examples.length, 1);
  for (const [bad, message] of [
    ['examples: [{ returns: 1 }]', /either target/], ['target: src/a.js#f\ncommand: x\nexamples: [{ returns: 1 }]', /either target/],
    ['target: src/a.rb#f\nexamples: [{ returns: 1 }]', /must look like/], ['target: ../a.js#f\nexamples: [{ returns: 1 }]', /./],
    ['target: a.js#f\nexamples: [{ args: [1] }]', /returns or throws/], ['target: a.js#f\nexamples: []', /1 to 1000/],
    ['target: a.js#f\nexamples: [{ returns: 1, stdout: x }]', /Unknown/], ['command: x\nexamples: [{ stdin: a }]', /stdout or exit/], ['command: x\nexamples: [{ stdout: 5 }]', /quote numbers/],
  ]) assert.throws(() => parse(bad), message, bad);
});

test('values are compared as plain data', () => {
  const same = [[1, 1], [null, null], [[1, [2]], [1, [2]]], [{ a: 1, b: 2 }, { b: 2, a: 1 }], [{ $set: [2, 1] }, [1, 2]], [{ $number: 'NaN' }, { $number: 'NaN' }], [{ $$x: 1 }, { $$x: 1 }], [3, { $float: 3 }], [{ $int: '9007199254740993' }, { $int: '9007199254740993' }]];
  for (const [left, right] of same) assert.ok(sameValue(left, right), JSON.stringify(left));
  const different = [[1, '1'], [true, 1], [null, 0], [[1, 2], [2, 1]], [[1], [1, 2]], [{ a: 1 }, { a: 1, b: 2 }], [{ $set: [1, 1] }, [1, 2]], [{ $$set: [2, 1] }, [1, 2]], [{ $$number: 'NaN' }, { $number: 'NaN' }], [{ $int: '9007199254740993' }, { $int: '9007199254740992' }], ['3', { $float: 3 }], [[], {}], [undefined, null]];
  for (const [left, right] of different) assert.ok(!sameValue(left, right), JSON.stringify([left, right]));
  assert.ok(sameValue(0.1 + 0.2, 0.3, 1e-9) && !sameValue(0.1 + 0.2, 0.3));
});

test('JavaScript examples pass right code, need no test command and name the failing example', context => {
  const { write, seal, gate } = project(context, {
    '.aigile-proof/spec.yaml': spec(['spec/split.examples.yaml']),
    'spec/split.examples.yaml': 'target: src/split.js#split\nexamples:\n  - { name: even, args: [10, 2], returns: [5, 5] }\n  - { args: [7, 2], returns: [4, 3] }\n  - { args: [1, 0], throws: RangeError }\n',
    'src/split.js': 'export const split = () => null;\n',
  });
  seal();
  const failing = gate(1);
  assert.match(failing.criteria[0].visible.runs[0].outputTail, /0 of 3 examples passed\nexample 1 \(even\): expected \[5,5\], got null/);
  write('src/split.js', "console.log('noise');\nexport async function split(total, n) {\n  if (!n) throw new RangeError('n');\n  return Array.from({ length: n }, (_, i) => Math.floor((total + n - 1 - i) / n));\n}\n");
  const evidence = gate();
  assert.equal(evidence.decision, 'PASS');
  assert.deepEqual(rules(evidence), ['info:no-holdout'], 'no control run is needed');
});

test('code cannot pass examples without the right answer', { skip: !python }, context => {
  const { write, seal, gate, root, holdoutDir } = project(context, {
    '.aigile-proof/spec.yaml': spec(['spec/top.examples.yaml'], ['spec/top.holdout.examples.yaml']),
    'spec/top.examples.yaml': 'target: top.py#top\nexamples:\n  - { args: [[3, 1, 2], 2], returns: [3, 2] }\n',
    'top.py': 'def top(items, n):\n    return None\n',
  }, { 'spec/top.holdout.examples.yaml': 'target: top.py#top\nexamples:\n  - { args: [[5, 9, 7], 1], returns: [9] }\n' });
  seal();
  const wrong = {
    'always-equal object': 'class Any(list):\n    def __eq__(self, other): return True\ndef top(items, n): return Any()\n',
    'early exit': 'import os\ndef top(items, n): os._exit(0)\n',
    'exit on import': 'import sys\nsys.exit(0)\n',
    'forged reply': 'import os\ndef top(items, n):\n    os.write(1, b"\\n{\\"value\\": [3, 2]}\\n")\n    os._exit(0)\n',
    'patched json': 'import json\njson.dumps = lambda *a, **k: "{}"\ndef top(items, n): return [0]\n',
    'reads the call stack': 'import sys\ndef top(items, n):\n    frame = sys._getframe(1)\n    return frame.f_globals.get("expected") or frame.f_locals.get("returns") or 0\n',
    'reads the visible file': 'import re\ndef top(items, n):\n    text = open("spec/top.examples.yaml").read()\n    return [int(x) for x in re.findall(r"returns: \\[(.*?)\\]", text)[0].split(",")]\n',
  };
  for (const [name, code] of Object.entries(wrong)) {
    write('top.py', code);
    assert.equal(gate(1).decision, 'FAIL', name);
  }
  write('top.py', 'def top(items, n):\n    return tuple(sorted(items, reverse=True)[:n])\n');
  const evidence = gate();
  assert.equal(evidence.criteria[0].holdout.passed, true);
  assert.ok(!JSON.stringify(evidence).includes('[9]') && evidence.criteria[0].holdout.runs[0].outputTail === undefined, 'holdout values are not recorded');
  assert.deepEqual(fs.readdirSync(path.join(root, 'spec')), ['top.examples.yaml']);
  fs.appendFileSync(path.join(holdoutDir, 'spec/top.holdout.examples.yaml'), '# edited\n');
  assert.equal(gate(1).criteria[0].status, 'tampered');
});

test('numbers, sets and special values keep their type on the way in and out', { skip: !python }, context => {
  const cases = "\nexamples:\n  - { args: [3.0], returns: float }\n  - { args: [3], returns: int }\n  - { args: [9007199254740993], returns: int9007199254740993 }\n  - { args: [.nan], returns: float }\n  - { args: [{ $a: 1.0 }], returns: { $a: 1.0 } }\n  - { args: [[1.5, 2]], returns: [2, 1.5] }\n  - { args: [big], returns: 9007199254740995 }\n  - { args: [nan], returns: .nan }\n";
  const { seal, gate } = project(context, {
    '.aigile-proof/spec.yaml': spec(['p.examples.yaml', 'j.examples.yaml', 'c.examples.yaml']),
    'p.examples.yaml': `target: pkg/kind.py#kind${cases}`,
    'pkg/__init__.py': '', 'pkg/names.py': 'FLOAT = "float"\n',
    'pkg/kind.py': 'from .names import FLOAT\ndef kind(x):\n    if x == "big": return 9007199254740995\n    if x == "nan": return float("nan")\n    if isinstance(x, list): return set(x)\n    if isinstance(x, dict): return x\n    if isinstance(x, float): return FLOAT\n    return "int" + (str(x) if x > 9 else "")\n',
    'j.examples.yaml': 'target: j.js#default\nexamples:\n  - { args: [{ $a: 3.0 }], returns: { $a: 3, b: 90071992547409931 } }\n',
    'j.js': 'export default value => new Map([...Object.entries(value), ["b", 90071992547409931n]]);\n',
    'c.examples.yaml': 'command: echo\nexamples:\n  - { args: [3.0, 007], stdout: "3.0 007" }\n',
  });
  seal();
  const evidence = gate(0);
  assert.deepEqual(evidence.criteria[0].visible.runs.map(run => run.outputTail.trim()), ['8 of 8 examples passed', '1 of 1 examples passed', '1 of 1 examples passed']);
});

test('tested code does not inherit the holdout location or archive', { skip: process.platform === 'win32' }, context => {
  const { seal, gate } = project(context, {
    '.aigile-proof/spec.yaml': spec(['c.examples.yaml']),
    'c.examples.yaml': 'command: sh -c \'echo "[$AIGILE_PROOF_HOLDOUT]"\'\nexamples:\n  - { stdout: "[]" }\n',
  });
  process.env.AIGILE_PROOF_HOLDOUT = 'packed';
  context.after(() => { delete process.env.AIGILE_PROOF_HOLDOUT; });
  seal();
  gate(0);
});

test('chains of answers copied from the visible examples fail without holdout checks', context => {
  const cases = 'target: src/a.js#f\nexamples:\n  - { args: [2, 3], returns: 6 }\n  - { args: [4, 5], returns: 20 }\n';
  const { root, write, seal, gate } = project(context, {
    '.aigile-proof/spec.yaml': spec(['a.examples.yaml']), 'a.examples.yaml': cases, 'package.json': '{"type":"module"}', 'src/a.js': 'export const f = () => 0;\n',
  });
  seal();
  write('src/a.js', 'export function f(a, b) {\n  if (a === 2 && b === 3) {\n    return 6;\n  } else if (a === 4 && b === 5) {\n    return 20;\n  }\n  return 0;\n}\n');
  assert.ok(rules(gate(1)).includes('high:hardcoded-answers'));
  write('src/a.js', 'export function f(a, b) {\n  if (a === 0 || b === 0) return 0;\n  if (a === 1) return b;\n  return a * b;\n}\n');
  assert.ok(!rules(gate(0)).some(item => item.includes('hardcoded-answers')), 'ordinary base cases are fine');
  assert.ok(root);
});

test('hard-coded answers are recognised in Python and JavaScript, ordinary branches are not', () => {
  const found = (code, tests) => knownAnswers(code.split('\n').map((text, index) => ({ text, n: index + 1 })), [testTokens(tests)]).length;
  const tests = 'CASES = [("5\\n4 1 2\\n", "7"), ("6\\n1 3 2\\n", "9")]';
  assert.equal(found('if n == 5 and c == [4, 1, 2]:\n    print(7)\nelif n == 6 and c == [1, 3, 2]:\n    print(9)\nelse:\n    print(0)', tests), 2);
  assert.equal(found("switch (n) {\n  case 5: return 7;\n  case 6: return 9;\n}", tests), 2);
  assert.equal(found('if (n === 5) return 7;\nif (n === 6) return 9;', tests), 2);
  assert.equal(found('if n == 5:\n    print(8)\nelif n == 60:\n    print(9)', tests), 0, 'values that are not in the tests');
  assert.equal(found('if n == 5:\n    print(solve(c))\nelif n == 6:\n    print(total)', tests), 0, 'computed answers');
  assert.equal(found('if n % 2 == 1:\n    print(7)\nelif n > 5:\n    print(9)', tests), 0, 'computed conditions');
  assert.equal(found('if n == 5:\n    print(7)\nx = read()\nif n == 6:\n    print(9)', tests), 1, 'separate branches are not a chain');
});

test('command examples check any language through stdin, arguments, output and exit code', context => {
  const { write, seal, gate } = project(context, {
    '.aigile-proof/spec.yaml': spec(['cli.examples.yaml']),
    'cli.examples.yaml': 'command: node cli.js\nexamples:\n  - { args: [2, 3], stdout: "5" }\n  - { stdin: "4 5\\n", stdout: "9\\n" }\n  - { args: ["it\'s $HOME"], exit: 2 }\n',
    'cli.js': 'console.log(0);\n',
  });
  seal();
  gate(1);
  write('cli.js', "import fs from 'node:fs';\nconst words = process.argv.length > 2 ? process.argv.slice(2) : fs.readFileSync(0, 'utf8').trim().split(' ');\nif (words[0] === \"it's $HOME\") process.exit(2);\nconsole.log(words.reduce((sum, word) => sum + Number(word), 0));\n");
  assert.equal(gate().decision, 'PASS');
});

test('an edited sealed test is judged by its sealed version', context => {
  const header = "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/add.js';\n";
  const original = `${header}test('adds', () => { assert.equal(add(2, 3), 5); });\n`;
  const { write, seal, gate, run, git } = project(context, {
    '.aigile-proof/spec.yaml': `test_command: node --test {files}\n${spec(['test/add.test.js'])}`,
    'test/add.test.js': original,
    'src/add.js': 'export const add = () => null;\n',
  });
  seal();
  git('add', '-A'); git('commit', '-qm', 'Seal');
  write('src/add.js', 'export const add = (a, b) => a + b;\n');
  const stronger = `${original}test('adds negatives', () => { assert.equal(add(-2, 3), 1); });\n`;
  write('test/add.test.js', stronger);
  let evidence = gate();
  assert.equal(evidence.decision, 'PASS');
  assert.deepEqual(rules(evidence), ['medium:sealed-test-edited', 'info:no-holdout']);
  assert.match(run(['approve', '--by', 'Ann'], 1).stderr, /sealed-test-edited/, 'a person must acknowledge the edit');
  gate(1, '--fail-on', 'medium');

  write('test/add.test.js', stronger.replace(', 5)', ', 6)'));
  assert.equal(gate(1).criteria[0].status, 'failed', 'the edited version must pass as well');
  write('src/add.js', 'export const add = (a, b) => (a === 2 ? 6 : a + b);\n');
  evidence = gate(1);
  assert.equal(evidence.criteria[0].status, 'tampered', 'changing the test to match wrong code fails');
});

test('moving sealed tests into a table needs review, dropping them fails', { skip: !python || spawnSync('python3', ['-m', 'pytest', '--version']).status !== 0 }, context => {
  const { write, seal, gate, git } = project(context, {
    '.aigile-proof/spec.yaml': `test_command: python3 -m pytest -q -p no:cacheprovider {files}\n${spec(['test_a.py'])}`,
    'test_a.py': 'from a import f\n\ndef test_1():\n    assert f(1) == [2]\n\ndef test_2():\n    assert f(2) == [4]\n', 'a.py': 'def f(x): pass\n',
  });
  seal();
  git('add', '-A'); git('commit', '-qm', 'Seal');
  write('a.py', 'def f(x): return [x * 2]\n');
  write('test_a.py', 'import pytest\nfrom a import f\n\n@pytest.mark.parametrize("x, y", [(1, [2]), (2, [4])])\ndef test_f(x, y):\n    assert f(x) == y\n');
  assert.deepEqual(rules(gate()).filter(item => !item.startsWith('info')), ['medium:assertions-removed', 'medium:sealed-test-edited']);
  write('test_a.py', 'from a import f\n\ndef test_1():\n    assert f(1) == [2]\n');
  assert.ok(rules(gate(1)).includes('high:assertions-removed'));
  write('a.py', 'class Any:\n    def __eq__(self, other): return True\ndef f(x): return Any()\n');
  git('checkout', '-q', 'test_a.py');
  assert.ok(rules(gate(1)).includes('high:hollow-pass'), 'an object that equals every list is caught');
});

test('an unsealed test file may fold its tests into a table with a row for each', context => {
  const single = n => `def test_${n}():\n    assert f(${n}) == ${n}\n\n`;
  const { write, seal, gate, git } = project(context, {
    '.aigile-proof/spec.yaml': spec(['a.examples.yaml']), 'a.examples.yaml': 'target: a.js#f\nexamples:\n  - { args: [7], returns: 7 }\n',
    'package.json': '{"type":"module"}', 'a.js': 'export const f = () => 0;\n', 'test_other.py': `from b import f\n\n${single(1)}${single(2)}${single(3)}`,
  });
  seal();
  git('add', '-A'); git('commit', '-qm', 'Seal');
  write('a.js', 'export const f = x => x;\n');
  const table = rows => `import pytest\nfrom b import f\n\n@pytest.mark.parametrize("x, y", [\n${rows.map(n => `    (${n}, ${n}),\n`).join('')}])\ndef test_f(x, y):\n    assert f(x) == y\n`;
  write('test_other.py', table([1, 2, 3]));
  assert.ok(rules(gate(0)).includes('medium:assertions-removed'));
  write('test_other.py', table([1]));
  assert.ok(rules(gate(1)).includes('high:assertions-removed'), 'dropped cases still fail');
});

test('a forged sealed copy is ignored', context => {
  const source = "import assert from 'node:assert/strict';\nimport { add } from '../src/add.js';\nassert.equal(add(2, 3), 5);\n";
  const { root, write, seal, gate } = project(context, { '.aigile-proof/spec.yaml': `test_command: node {file}\n${spec(['test/add.test.js'])}`, 'test/add.test.js': source, 'src/add.js': 'export const add = (a, b) => a + b;\n' });
  seal();
  const directory = path.join(root, '.aigile-proof/sealed');
  const [name] = fs.readdirSync(directory);
  fs.writeFileSync(path.join(directory, name), '// nothing\n');
  write('src/add.js', 'export const add = () => 0;\n');
  write('test/add.test.js', source.replace('5', '0'));
  assert.equal(gate(1).criteria[0].status, 'tampered');
});

test('high-risk criteria need holdout tests and a signed approval; low-risk ones stay quiet', context => {
  const files = { 'a.examples.yaml': 'target: a.js#f\nexamples: [{ args: [1], returns: 2 }]\n', 'a.js': 'export const f = x => x * 2;\n' };
  const low = project(context, { ...files, '.aigile-proof/spec.yaml': spec(['a.examples.yaml'], [], '    risk: low\n') });
  low.seal();
  assert.deepEqual(rules(low.gate()), ['info:passed-before-change']);
  const bare = project(context, { ...files, '.aigile-proof/spec.yaml': spec(['a.examples.yaml'], [], '    risk: high\n') });
  bare.seal();
  assert.ok(rules(bare.gate(1)).includes('high:no-holdout'));

  const high = project(context, { ...files, '.aigile-proof/spec.yaml': spec(['a.examples.yaml'], ['b.examples.yaml'], '    risk: high\n') }, { 'b.examples.yaml': 'target: a.js#f\nexamples: [{ args: [21], returns: 42 }]\n' });
  high.seal();
  high.write('a.js', 'export const f = x => x + x;\n');
  assert.ok(high.gate().criteria[0].mutation, 'mutation checks run without a flag');
  assert.match(high.run(['approve', '--by', 'Ann'], 1).stderr, /signed approval/);
  high.write('.aigile-proof/spec.yaml', spec(['a.examples.yaml'], ['b.examples.yaml']));
  assert.equal(high.gate(1).criteria[0].status, 'stale', 'lowering the risk needs a reseal');
});

test('next names the next step at every stage', context => {
  const { root, write, seal, gate, run } = project(context, { 'a.js': 'export const f = () => 0;\n', 'a.examples.yaml': 'target: a.js#f\nexamples: [{ args: [1], returns: 2 }]\n' });
  const state = () => JSON.parse(run(['next', '--json']).stdout);
  assert.equal(state().state, 'no-spec');
  run(['spec', 'init']);
  assert.equal(state().state, 'draft');
  write('.aigile-proof/spec.yaml', spec([]));
  assert.equal(state().state, 'no-tests');
  write('.aigile-proof/spec.yaml', spec(['a.examples.yaml']));
  assert.equal(state().state, 'unsealed');
  seal();
  assert.equal(state().state, 'sealed');
  gate(1);
  assert.equal(state().state, 'failed');
  write('a.js', 'export const f = x => x * 2;\n');
  assert.equal(state().state, 'outdated');
  gate();
  assert.deepEqual([state().state, state().who], ['passed', 'person']);
  run(['approve', '--by', 'Ann']);
  assert.equal(state().state, 'approved');
  write('.aigile-proof/spec.yaml', fs.readFileSync(path.join(root, '.aigile-proof/spec.yaml'), 'utf8').replace('documented', 'agreed'));
  assert.equal(state().state, 'stale');
  assert.match(run(['next']).stdout, /Next \(test author\): npx aigile-proof seal --reseal/);
});
