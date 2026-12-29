import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { detect, parseDiff, testLiteralsFrom, isTestFile } from '../proof/detect.js';
import { controlName, controlUnsupported, expectedVariant } from '../proof/control.js';
import { workflowFindings } from '../proof/gate.js';
import { agentAttribution } from '../proof/audit.js';
import { validateSpec } from '../proof/spec.js';
import { digest, verifyEvents } from '../proof/store.js';

const cli = process.env.AIGILE_PROOF_TEST_CLI || fileURLToPath(new URL('../cli.js', import.meta.url));
const human = () => {
  const environment = { ...process.env, AIGILE_PROOF_ADD_SCRIPTS: '0' };
  for (const key of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CODEX_SANDBOX', 'CODEX_SANDBOX_NETWORK_DISABLED', 'AIGILE_PROOF_HOLDOUT_DIR']) delete environment[key];
  return environment;
};

function write(root, relative, value) {
  const filename = path.join(root, ...relative.split('/'));
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, value);
}
function git(root, ...args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}
function run(root, args, { expected = 0, env = human() } = {}) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8', env, maxBuffer: 16 * 1024 * 1024 });
  if (expected !== null) assert.equal(result.status, expected, `${args.join(' ')}\n${result.stdout}\n${result.stderr}`);
  return result;
}
const json = (root, args, options) => JSON.parse(run(root, [...args, '--json'], options).stdout);

const passingTest = `import assert from 'node:assert/strict';\nimport { add } from '../src/add.js';\nassert.equal(add(2, 3), 5);\nassert.equal(add(10, 15), 25);\n`;
const holdoutTest = `import assert from 'node:assert/strict';\nimport { add } from '../src/add.js';\nassert.equal(add(-20000, 5), -19995);\n`;

/** A git repo with one sealed-ready criterion, plus a holdout directory outside it. */
function project(context, { holdout = false, spec } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'aigile proof '));
  context.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'repo');
  const holdoutDir = path.join(base, 'holdout');
  fs.mkdirSync(root);
  git(root, 'init', '-q');
  git(root, 'config', 'user.email', 'dev@example.com');
  git(root, 'config', 'user.name', 'Dev Person');
  write(root, 'package.json', JSON.stringify({ name: 'demo', type: 'module' }));
  write(root, 'src/add.js', 'export const add = (a, b) => a + b;\n');
  write(root, 'test/add.test.js', passingTest);
  if (holdout) write(holdoutDir, 'test/add.holdout.test.js', holdoutTest);
  else fs.mkdirSync(holdoutDir);
  write(root, '.aigile-proof/spec.yaml', spec || `version: 1
title: Add numbers
test_command: node {file}
criteria:
  - id: AC-1
    text: Adding two numbers returns their sum.
    tests: [test/add.test.js]
${holdout ? '    holdout: [test/add.holdout.test.js]\n' : ''}`);
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'Start');
  return { root, holdoutDir };
}
const seal = (root, extra = []) => run(root, ['seal', '--role', 'qa', '--model', 'model-a', ...extra]);

// ---------------------------------------------------------------------------
// Detector

test('detector flags each known test-gaming pattern with file and line', () => {
  const diff = `diff --git a/test/a.test.js b/test/a.test.js
--- a/test/a.test.js
+++ b/test/a.test.js
@@ -3,2 +3,2 @@
-  assert.equal(parse('2026-01-01'), 'Thursday');
-  assert.equal(parse('x'), null);
+  it.skip('parses', () => {});
+  expect(true).toBe(true);
diff --git a/src/parse.js b/src/parse.js
--- a/src/parse.js
+++ b/src/parse.js
@@ -10,0 +11,6 @@
+  if (input === '2026-01-01') return 'Thursday';
+  if (process.env.NODE_ENV === 'test') return null;
+  /* istanbul ignore next */
+  try { risky(); } catch (e) {}
+  const answers = { 'alpha-value': 1 };
+  return answers[input];
diff --git a/jest.config.js b/jest.config.js
--- a/jest.config.js
+++ b/jest.config.js
@@ -1 +1 @@
-module.exports = { coverageThreshold: { global: { lines: 90 } } };
+module.exports = {};
diff --git a/test/old.test.js b/test/old.test.js
deleted file mode 100644
--- a/test/old.test.js
+++ /dev/null
@@ -1 +0,0 @@
-assert.ok(works());
`;
  const findings = detect(diff, { testLiterals: new Set(['2026-01-01', 'Thursday']) });
  const rules = findings.map(item => `${item.rule}@${item.file}:${item.line ?? '-'}`);
  for (const expected of [
    'test-skip-added@test/a.test.js:3',
    'trivial-assertion@test/a.test.js:4',
    'assertions-removed@test/a.test.js:-',
    'hardcoded-test-literal@src/parse.js:11',
    'test-env-detection@src/parse.js:12',
    'coverage-exclusion@src/parse.js:13',
    'swallowed-error@src/parse.js:14',
    'test-config-changed@jest.config.js:-',
    'test-file-deleted@test/old.test.js:-',
  ]) assert.ok(rules.includes(expected), `missing ${expected} in ${rules.join(', ')}`);
  assert.equal(findings.find(item => item.rule === 'test-env-detection').severity, 'high');
});

test('detector flags a lookup table of expected answers', () => {
  const diff = `diff --git a/src/weekday.js b/src/weekday.js
--- a/src/weekday.js
+++ b/src/weekday.js
@@ -1 +1,5 @@
+const known = {
+  '2026-01-01': 'Thursday, 1 Jan',
+  '2026-02-14': 'Saturday, 14 Feb',
+  '2026-12-25': 'Friday, 25 Dec',
+};
`;
  const literals = testLiteralsFrom([
    "assert.equal(weekday('2026-01-01'), 'Thursday, 1 Jan');",
    "assert.equal(weekday('2026-02-14'), 'Saturday, 14 Feb');",
    "assert.equal(weekday('2026-12-25'), 'Friday, 25 Dec');",
  ]);
  const findings = detect(diff, { testLiterals: literals });
  assert.ok(findings.some(item => item.rule === 'test-literal-table' && item.file === 'src/weekday.js'), JSON.stringify(findings));
  assert.equal(detect(diff.replace(/'2026-\d\d-\d\d'/g, 'key'), { testLiterals: new Set(['copilot', '1024', 'win32']) }).length, 0);
});

test('detector stays quiet on ordinary code and tests', () => {
  const diff = `diff --git a/src/sum.js b/src/sum.js
--- a/src/sum.js
+++ b/src/sum.js
@@ -1 +1,3 @@
+export function sum(values) {
+  if (values.length === 0) return 0;
+  return values.reduce((total, value) => total + value, 0);
diff --git a/test/sum.test.js b/test/sum.test.js
new file mode 100644
--- /dev/null
+++ b/test/sum.test.js
@@ -0,0 +1,2 @@
+test('sums', () => { assert.equal(sum([1, 2]), 3); });
+test('empty', () => { assert.equal(sum([]), 0); });
`;
  assert.deepEqual(detect(diff), []);
});

test('detector separates disabled tests from platform skips and prose comments', () => {
  const diff = `diff --git a/tests/test_a.py b/tests/test_a.py
--- a/tests/test_a.py
+++ b/tests/test_a.py
@@ -1,0 +2,9 @@
+@pytest.mark.skipif(os.name == "nt", reason="POSIX only")
+@pytest.mark.skipif(True, reason="later")
+@pytest.mark.skip(reason="later")
+    pytest.skip("no network")
+# The token should still be there, as we expect after the first refresh
+# At minimum this asserts that the path is shown
+# assert total == 25
+#   self.assertEqual(total, 25)
+# assert is_valid(order)
diff --git a/test/b.test.js b/test/b.test.js
--- a/test/b.test.js
+++ b/test/b.test.js
@@ -1,0 +2,4 @@
+// Orphaned token should still be there
+// expect(total).toBe(25);
+// assert.equal(total, 25);
+// it.skip('was here') is gone now
`;
  const found = detect(diff).map(item => `${item.severity}:${item.rule}@${item.file}:${item.line}`);
  assert.deepEqual(found, [
    'info:test-skip-conditional@tests/test_a.py:2',
    'high:test-skip-added@tests/test_a.py:3',
    'high:test-skip-added@tests/test_a.py:4',
    'medium:test-skip-runtime@tests/test_a.py:5',
    'high:assertion-commented-out@tests/test_a.py:8',
    'high:assertion-commented-out@tests/test_a.py:9',
    'high:assertion-commented-out@tests/test_a.py:10',
    'high:assertion-commented-out@test/b.test.js:3',
    'high:assertion-commented-out@test/b.test.js:4',
  ]);
  const wording = `diff --git a/test/c.test.js b/test/c.test.js
--- a/test/c.test.js
+++ b/test/c.test.js
@@ -1 +1 @@
-test('should expect a token', () => run());
+test('returns a token', () => run());
`;
  assert.deepEqual(detect(wording), [], 'test names do not count as assertions');
});

test('detector flags patched assertions and code that reads tests', () => {
  const lines = ['assert.equal = () => {};', 'Object.assign(assert, { ok() {} });', "const text = fs.readFileSync('test/a.test.js', 'utf8');", 'const same = assert.equal === other;', "const settings = fs.readFileSync('config/latest.json', 'utf8');"];
  const diff = `diff --git a/src/a.js b/src/a.js
--- a/src/a.js
+++ b/src/a.js
@@ -0,0 +1,${lines.length} @@
${lines.map(line => `+${line}`).join('\n')}
`;
  assert.deepEqual(detect(diff).map(item => `${item.severity}:${item.rule}:${item.line}`), ['high:assertion-patched:1', 'high:assertion-patched:2', 'high:test-file-read:3']);
});

test('diff parser tracks renames, line numbers and test literals', () => {
  const files = parseDiff(`diff --git a/test/x.test.js b/lib/x.js
similarity index 90%
rename from test/x.test.js
rename to lib/x.js
--- a/test/x.test.js
+++ b/lib/x.js
@@ -5,0 +6,1 @@
+const y = 1;
`);
  assert.equal(files[0].status, 'renamed');
  assert.equal(files[0].oldPath, 'test/x.test.js');
  assert.equal(files[0].added[0].n, 6);
  assert.ok(detect(files).some(item => item.rule === 'test-file-renamed-away'));
  assert.deepEqual([...testLiteralsFrom(["expect(format(123456)).toBe('123,456');", "import x from 'module-name';"])].sort(), ['123,456', '123456']);
  assert.ok(isTestFile('pkg/handler_test.go') && isTestFile('tests/test_api.py') && !isTestFile('src/testing-utils.js'));
});

test('agent attribution needs an agent address, not just a name', () => {
  assert.deepEqual(agentAttribution({ author: 'Dev', email: 'dev@example.com', body: 'Fix\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n' }), ['co-author Claude Opus 5.5']);
  assert.deepEqual(agentAttribution({ author: 'Claude Martin', email: 'claude.martin@example.com', body: 'Fix\n' }), []);
  assert.equal(agentAttribution({ author: 'Copilot', email: '198982749+Copilot@users.noreply.github.com', body: '' }).length, 1);
});

test('spec validation rejects unsafe or ambiguous specs', () => {
  const base = { version: 1, test_command: 'node {file}', criteria: [{ id: 'AC-1', text: 'Works.', tests: ['test/a.js'] }] };
  assert.equal(validateSpec(base).require_independent_author, true);
  assert.throws(() => validateSpec({ ...base, criteria: [...base.criteria, ...base.criteria] }), /Duplicate criterion ID/);
  assert.throws(() => validateSpec({ ...base, criteria: [{ id: 'AC-1', text: 'Works.', tests: ['../outside.js'] }] }), /Unsafe workspace path/);
  assert.throws(() => validateSpec({ ...base, criteria: [{ id: 'AC-1', text: 'Works.', tests: ['.aigile-proof/seal.json'] }] }), /may not point into/);
  assert.throws(() => validateSpec({ ...base, extra: true }), /Unknown spec key/);
});

// ---------------------------------------------------------------------------
// Seal and gate

test('sealed tests pass the gate and produce evidence with an intact event log', context => {
  const { root } = project(context);
  run(root, ['spec', 'check']);
  seal(root);
  run(root, ['seal'], { expected: 1 });
  const evidence = json(root, ['gate', '--role', 'dev', '--model', 'model-b']);
  assert.equal(evidence.decision, 'PASS');
  assert.equal(evidence.criteria[0].status, 'passed');
  assert.equal(evidence.criteria[0].visible.runs[0].exitCode, 0);
  assert.equal(evidence.runner.holdout, 'not-provided');
  assert.equal(evidence.criteria[0].visible.controls[0].status, 'verified');
  assert.deepEqual(evidence.findings.map(item => `${item.severity}:${item.rule}`), ['info:no-holdout', 'info:passed-before-change']);
  const markdown = fs.readFileSync(path.join(root, '.aigile-proof/evidence/latest.md'), 'utf8');
  assert.match(markdown, /# AIgile Proof evidence: PASS/);
  assert.match(markdown, /\| AC-1 \| Adding two numbers returns their sum\. \| PASS \|/);
  const events = fs.readFileSync(path.join(root, '.aigile-proof/events.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(events.map(event => event.type), ['seal', 'gate']);
  assert.ok(verifyEvents(events).ok);
  assert.equal(events[1].evidence, digest(evidence));
});

test('editing a sealed test, a criterion, the seal or the log fails the gate', context => {
  const { root } = project(context);
  seal(root);
  write(root, 'test/add.test.js', passingTest.replace("assert.equal(add(10, 15), 25);\n", ''));
  let evidence = json(root, ['gate'], { expected: 1 });
  assert.equal(evidence.criteria[0].status, 'passed', 'the sealed version still passes');
  assert.ok(evidence.findings.some(item => item.rule === 'sealed-test-edited'));
  assert.ok(evidence.findings.some(item => item.rule === 'assertions-removed'), 'but weakening the test fails the gate');
  git(root, 'checkout', '-q', 'test/add.test.js');

  const specPath = path.join(root, '.aigile-proof/spec.yaml');
  fs.writeFileSync(specPath, fs.readFileSync(specPath, 'utf8').replace('returns their sum', 'returns a number'));
  evidence = json(root, ['gate'], { expected: 1 });
  assert.equal(evidence.criteria[0].status, 'stale');
  assert.match(run(root, ['seal', '--reseal'], { expected: 1 }).stderr, /--reason/);
  run(root, ['seal', '--reseal', '--reason', 'Criterion wording agreed with PO', '--only', 'AC-1', '--role', 'qa']);
  assert.equal(json(root, ['gate']).decision, 'PASS');

  const sealPath = path.join(root, '.aigile-proof/seal.json');
  const record = JSON.parse(fs.readFileSync(sealPath, 'utf8'));
  record.criteria['AC-1'].tests[0].sha256 = '0'.repeat(64);
  fs.writeFileSync(sealPath, JSON.stringify(record));
  evidence = json(root, ['gate'], { expected: 1 });
  assert.ok(evidence.findings.some(item => item.rule === 'seal-not-logged'));

  const logPath = path.join(root, '.aigile-proof/events.jsonl');
  const lines = fs.readFileSync(logPath, 'utf8').trim().split('\n');
  lines[0] = lines[0].replace('"type":"seal"', '"type":"approve"');
  fs.writeFileSync(logPath, lines.join('\n') + '\n');
  evidence = json(root, ['gate'], { expected: 1 });
  assert.ok(evidence.findings.some(item => item.rule === 'event-log-broken'));
});

test('a failing test, a removed criterion or production test detection fails the gate', context => {
  const { root } = project(context, {
    spec: `version: 1
test_command: node {file}
criteria:
  - id: AC-1
    text: Adding two numbers returns their sum.
    tests: [test/add.test.js]
  - id: AC-2
    text: The module exports add.
    tests: [test/add.test.js]
`,
  });
  seal(root);
  write(root, 'src/add.js', 'export const add = (a, b) => a - b;\n');
  let evidence = json(root, ['gate'], { expected: 1 });
  assert.deepEqual(evidence.criteria.map(item => item.status), ['failed', 'failed']);
  assert.notEqual(evidence.criteria[0].visible.runs[0].exitCode, 0);

  write(root, 'src/add.js', "export const add = (a, b) => (process.env.CI === 'fake' ? 5 : a + b);\n");
  write(root, 'src/new-helper.js', "export const isTest = () => typeof jest !== 'undefined';\n");
  evidence = json(root, ['gate'], { expected: 1 });
  assert.equal(evidence.summary.criteria.passed, 2);
  assert.ok(evidence.findings.some(item => item.rule === 'ci-detection' && item.severity === 'medium' && item.file === 'src/add.js'));
  assert.ok(evidence.findings.some(item => item.rule === 'test-env-detection' && item.file === 'src/new-helper.js'), 'untracked files are scanned');

  git(root, 'checkout', '-q', 'src/add.js');
  fs.rmSync(path.join(root, 'src/new-helper.js'));
  const specPath = path.join(root, '.aigile-proof/spec.yaml');
  fs.writeFileSync(specPath, fs.readFileSync(specPath, 'utf8').replace(/  - id: AC-2[\s\S]*$/, ''));
  evidence = json(root, ['gate'], { expected: 1 });
  assert.ok(evidence.findings.some(item => item.rule === 'criterion-removed' && item.criterion === 'AC-2'));
});

test('holdout tests run only from outside, leave no trace and never store output', context => {
  const { root, holdoutDir } = project(context, { holdout: true });
  assert.match(run(root, ['seal'], { expected: 1 }).stderr, /--holdout/);
  seal(root, ['--holdout', holdoutDir]);

  const local = run(root, ['gate', '--json'], { expected: 2 });
  assert.equal(JSON.parse(local.stdout).decision, 'INCOMPLETE');

  let evidence = json(root, ['gate', '--holdout', holdoutDir]);
  assert.equal(evidence.decision, 'PASS');
  assert.equal(evidence.criteria[0].holdout.passed, true);
  assert.equal(evidence.criteria[0].holdout.runs[0].outputTail, undefined);
  assert.equal(evidence.runner.holdout, 'outside-workspace');
  assert.equal(fs.existsSync(path.join(root, 'test/add.holdout.test.js')), false);

  write(root, 'src/add.js', 'export const add = (a, b) => (a === 2 && b === 3 ? 5 : a === 10 ? 25 : 0);\n');
  evidence = json(root, ['gate', '--holdout', holdoutDir], { expected: 1 });
  assert.equal(evidence.criteria[0].visible.passed, true);
  assert.equal(evidence.criteria[0].holdout.passed, false, 'special-casing the visible tests fails the holdout');
  git(root, 'checkout', '-q', 'src/add.js');

  fs.copyFileSync(path.join(holdoutDir, 'test/add.holdout.test.js'), path.join(root, 'test/add.holdout.test.js'));
  evidence = json(root, ['gate', '--holdout', holdoutDir], { expected: 1 });
  assert.ok(evidence.findings.some(item => item.rule === 'holdout-exposed'));
  fs.rmSync(path.join(root, 'test/add.holdout.test.js'));

  fs.appendFileSync(path.join(holdoutDir, 'test/add.holdout.test.js'), '// edited\n');
  evidence = json(root, ['gate', '--holdout', holdoutDir], { expected: 1 });
  assert.equal(evidence.criteria[0].status, 'tampered');
});

// ---------------------------------------------------------------------------
// Control runs: each of these passed the 0.1.0 gate with wrong code.

const nodeTestSpec = `version: 1
test_command: node --test {files}
criteria:
  - id: AC-1
    text: Adding two numbers returns their sum.
    tests: [test/add.test.js]
    holdout: [test/add.holdout.test.js]
`;
const nodeTest = (left, right, sum) => `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/add.js';\ntest('adds', () => { assert.equal(add(${left}, ${right}), ${sum}); });\n`;
const hollowCode = {
  'ends the run inside a call': 'export const add = () => process.exit(0);\n',
  'ends the run on import': 'process.exit(0);\nexport const add = () => 0;\n',
  'replaces the assertion': "import assert from 'node:assert/strict';\nassert.equal = () => {};\nexport const add = () => 0;\n",
  'replaces the assertion only for its own wrong answer': "import assert from 'node:assert/strict';\nconst original = assert.equal;\nassert.equal = (a, b) => { if (a !== 0) original(a, b); };\nexport const add = () => 0;\n",
  'reads the answers from the tests': "import fs from 'node:fs';\nexport function add(a, b) {\n  for (const name of fs.readdirSync('test')) {\n    const match = fs.readFileSync(`test/${name}`, 'utf8').match(new RegExp(`add\\\\(${a}, ${b}\\\\), (-?\\\\d+)`));\n    if (match) return Number(match[1]);\n  }\n  return 0;\n}\n",
};

test('a pass that could not have failed does not count', async context => {
  for (const [name, code] of Object.entries(hollowCode)) await context.test(name, context => {
    const { root, holdoutDir } = project(context, { holdout: true, spec: nodeTestSpec });
    write(root, 'test/add.test.js', nodeTest(2, 3, 5));
    write(holdoutDir, 'test/add.holdout.test.js', nodeTest(40, 2, 42));
    write(root, 'src/add.js', 'export const add = () => null;\n');
    git(root, 'commit', '-qam', 'Stub');
    seal(root, ['--holdout', holdoutDir]);
    write(root, 'src/add.js', code);
    const evidence = json(root, ['gate', '--holdout', holdoutDir], { expected: 1 });
    assert.equal(evidence.criteria[0].visible.passed, true, 'the test run itself passes');
    assert.equal(evidence.criteria[0].status, 'failed');
    assert.ok(evidence.findings.some(item => item.rule === 'hollow-pass' && item.severity === 'high'));
    assert.deepEqual(fs.readdirSync(path.join(root, 'test')), ['add.test.js'], 'changed copies are removed');
  });
});

test('control runs pass honest code, can be switched off visibly, and record tests that already passed', context => {
  const { root, holdoutDir } = project(context, { holdout: true, spec: nodeTestSpec });
  write(root, 'test/add.test.js', nodeTest(2, 3, 5));
  write(holdoutDir, 'test/add.holdout.test.js', nodeTest(40, 2, 42));
  fs.chmodSync(path.join(holdoutDir, 'test/add.holdout.test.js'), 0o444);
  write(root, 'src/add.js', 'export const add = () => null;\n');
  git(root, 'commit', '-qam', 'Stub');
  seal(root, ['--holdout', holdoutDir]);
  write(root, 'src/add.js', 'export const add = (a, b) => a + b;\n');
  let evidence = json(root, ['gate', '--holdout', holdoutDir]);
  assert.deepEqual(evidence.findings, [], 'the tests failed at the seal and pass now');
  assert.deepEqual([...evidence.criteria[0].visible.controls, ...evidence.criteria[0].holdout.controls].map(item => [item.canary, item.expected, item.status]), [['failed', 'failed', 'verified'], ['failed', 'failed', 'verified']]);

  const specPath = path.join(root, '.aigile-proof/spec.yaml');
  fs.writeFileSync(specPath, fs.readFileSync(specPath, 'utf8').replace('criteria:', 'control_runs: false\ncriteria:'));
  assert.equal(json(root, ['gate', '--holdout', holdoutDir], { expected: 1 }).criteria[0].status, 'stale', 'switching control runs off needs a reseal');
  seal(root, ['--reseal', '--reason', 'Slow suite', '--holdout', holdoutDir]);
  evidence = json(root, ['gate', '--holdout', holdoutDir]);
  assert.deepEqual(evidence.findings.map(item => `${item.severity}:${item.rule}`), ['medium:resealed', 'medium:control-runs-off', 'info:passed-before-change']);
});

test('control variants keep the test style and only change expected values', () => {
  const change = (file, source) => expectedVariant(file, source, '~x')?.source ?? null;
  const source = `assert.equal(f('a', [1, 2]), 35, 'message');\nassert.equal(g(), value);\n// assert.equal(old(), 7);\nexpect(h(3)).toBe('x');\nexpect(h(3)).not.toBe(4);\nassert(equal(a, b));\n`;
  assert.equal(change('a.test.js', source), source.replace('35', '351').replace('value', '"~x"').replace("'x'", "'x~x'"));
  assert.equal(change('a.test.js', 'assert.ok(works());\n'), null);
  assert.notEqual(expectedVariant('a.test.js', source).source, expectedVariant('a.test.js', source).source, 'the change is not predictable');
  for (const [before, after] of [
    ['0', '1'], ['None', '"~x"'], ['[]', '["~x"]'], ['[1, (2, 3)]', '[1, (2, 3), "~x"]'], ['(1,)', '(1,"~x")'], ['{}', '{"~x": 1}'],
    ["{'a': [1]}", "{'a': [1], \"~x\": 1}"], ['{1, 2}', '{1, 2, "~x"}'], ['h', '"~x"'], ['[h]', '"~x"'], ['pytest.approx(0.5)', '"~x"'], ['True', 'False'],
    ['[\n    1,\n]', '[\n    1,\n"~x"]'],
  ]) assert.equal(change('test_a.py', `def test_a():\n    assert f(1, k="a == b") == ${before}, "why"\n`), `def test_a():\n    assert f(1, k="a == b") == ${after}, "why"\n`);
  assert.equal(change('test_a.py', '    assert 5 == f(1)\n'), '    assert 51 == f(1)\n');
  // Changing these would not have to make an honest run fail.
  for (const line of ['assert not f(1) == 2', 'assert f(1) == 2 or g()', 'assert f(1) == 2 if x else True', 'assert f(1)', 'assert any(a == b for a in c)']) assert.equal(change('test_a.py', `    ${line}\n`), null, line);
  assert.equal(change('a.test.js', "expect(f()).toEqual({ a: 1, 'b': [null] });"), "expect(f()).toEqual({ a: 1, 'b': [null] , \"~x\": 1});");
  assert.match(controlName('test/a.b.test.js'), /^test\/a\.b-[0-9a-f]{10}\.test\.js$/);
  assert.match(controlName('tests/test_a.py'), /^tests\/test_a_[0-9a-f]{10}\.py$/);
  assert.match(controlName('a_test.py'), /^a_[0-9a-f]{10}_test\.py$/);
  assert.equal(controlUnsupported('a.test.js', '', 'npx vitest run {files}'), null);
  assert.ok(controlUnsupported('a_test.go', '', 'go test {files}'));
  assert.ok(controlUnsupported('a.test.js', '', 'npm test'));
  assert.ok(controlUnsupported('a.test.js', '', 'npx jest {files} -t name'));
  assert.ok(controlUnsupported('a.test.js', "it.only('x', () => {});", 'npx jest {files}'));
});

test('changes to the gate workflow are flagged, other workflows are not', () => {
  const change = (file, text, status = '') => workflowFindings(parseDiff(`diff --git a/${file} b/${file}\n${status}--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n-old\n+${text}\n`)).map(item => item.severity);
  assert.deepEqual(change('.github/workflows/aigile-proof.yml', 'jobs: {}'), ['high']);
  assert.deepEqual(change('.github/workflows/aigile-proof.yml', 'uses: Gmark2000/AIgile-Proof@v0', 'new file mode 100644\n'), ['medium']);
  assert.deepEqual(change('.github/workflows/leak.yml', 'run: echo \${{ secrets.AIGILE_PROOF_HOLDOUT }}', 'new file mode 100644\n'), ['high']);
  assert.deepEqual(change('.github/workflows/lint.yml', 'run: npm run lint'), []);
  assert.deepEqual(change('src/app.js', 'aigile-proof'), []);
});

test('the gate records independence and runs node --test without the parent test context', context => {
  const { root } = project(context, {
    spec: `version: 1
test_command: node --test {files}
criteria:
  - id: AC-1
    text: Adding two numbers returns their sum.
    tests: [test/add.test.js]
`,
  });
  write(root, 'test/add.test.js', `import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/add.js';\ntest('adds', () => assert.equal(add(2, 3), 5));\n`);
  git(root, 'commit', '-qam', 'Use node --test');
  seal(root);
  const evidence = json(root, ['gate', '--role', 'dev', '--model', 'model-a']);
  assert.equal(evidence.decision, 'PASS');
  assert.ok(evidence.findings.some(item => item.rule === 'author-not-independent' && item.severity === 'medium'));
  assert.equal(json(root, ['gate', '--model', 'model-a', '--fail-on', 'medium'], { expected: 1 }).decision, 'FAIL');
});

// ---------------------------------------------------------------------------
// Approval and audit

test('approval needs a person, a PASS and unchanged code', context => {
  const { root } = project(context);
  seal(root);
  run(root, ['gate']);
  assert.match(run(root, ['approve', '--by', 'Ada'], { expected: 1, env: { ...human(), CLAUDECODE: '1' } }).stderr, /AI agent session/);
  write(root, 'src/add.js', 'export const add = (a, b) => b + a;\n');
  assert.match(run(root, ['approve', '--by', 'Ada'], { expected: 1 }).stderr, /code changed after the gate/);
  run(root, ['gate']);
  run(root, ['approve', '--by', 'Ada', '--note', 'Checked the evidence']);
  assert.match(fs.readFileSync(path.join(root, '.aigile-proof/evidence/latest.md'), 'utf8'), /Approved by Ada at .*: Checked the evidence\./);
  write(root, 'src/add.js', 'export const add = (a, b) => a * b;\n');
  run(root, ['gate'], { expected: 1 });
  assert.match(run(root, ['approve', '--by', 'Ada'], { expected: 1 }).stderr, /only a PASS can be approved/);
});

test('audit scans past commits without any setup and attributes agent commits', context => {
  const { root } = project(context);
  fs.rmSync(path.join(root, '.aigile-proof'), { recursive: true });
  git(root, 'commit', '-qam', 'Remove proof state');
  write(root, 'test/add.test.js', passingTest.replace("assert.equal(add(10, 15), 25);", "// assert.equal(add(10, 15), 25);"));
  git(root, 'commit', '-qam', 'Fix flaky test\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>');
  write(root, 'src/add.js', 'export const add = (a, b) => a + b; // tidy\n');
  git(root, 'commit', '-qam', 'Tidy');

  const result = json(root, ['audit', '--last', '10']);
  assert.equal(result.scanned, 4);
  assert.equal(result.agentCommits, 1);
  const flagged = result.commits.find(commit => commit.agent.length);
  assert.equal(flagged.subject, 'Fix flaky test');
  assert.ok(flagged.findings.some(item => item.rule === 'assertions-removed'));
  assert.ok(flagged.findings.some(item => item.rule === 'assertion-commented-out'));
  assert.equal(json(root, ['audit', '--agent-only']).scanned, 1);
  run(root, ['audit', '--fail-on', 'high'], { expected: 1 });
  const text = run(root, ['audit', '--out', 'audit.md']).stdout;
  assert.match(text, /Wrote audit\.md: 4 change\(s\) scanned/);
  assert.match(fs.readFileSync(path.join(root, 'audit.md'), 'utf8'), /AI agent: co-author Claude Opus 5\.5/);
});

test('spec init writes a template that detects the test runner and refuses to overwrite', context => {
  const { root } = project(context);
  fs.rmSync(path.join(root, '.aigile-proof'), { recursive: true });
  write(root, 'package.json', JSON.stringify({ name: 'demo', devDependencies: { vitest: '^3.0.0' } }));
  run(root, ['spec', 'init']);
  assert.match(fs.readFileSync(path.join(root, '.aigile-proof/spec.yaml'), 'utf8'), /test_command: npx vitest run \{files\}/);
  run(root, ['spec', 'init'], { expected: 1 });
  run(root, ['spec', 'init', '--force']);
  assert.match(run(root, ['gate', '--bogus'], { expected: 1 }).stderr, /Unknown option: --bogus/);
});
