import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import YAML from 'yaml';
import { exampleLine } from '../proof/add.js';
import { proofCommands } from '../proof/command.js';
import { findingGroup, groupedRules, groupFindings } from '../proof/findings.js';

const cli = process.env.AIGILE_PROOF_TEST_CLI || fileURLToPath(new URL('../cli.js', import.meta.url));

function project(context) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'aigile first run '));
  context.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'repo');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
  // Hidden examples go to the home folder, so every test gets its own.
  const home = path.join(base, 'home');
  fs.mkdirSync(home);
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  for (const key of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CODEX_SANDBOX', 'CODEX_SANDBOX_NETWORK_DISABLED', 'AIGILE_PROOF_HOLDOUT_DIR']) delete env[key];
  for (const args of [['init', '-q'], ['config', 'user.name', 'Ada Person'], ['config', 'user.email', 'ada@example.com'], ['add', '-A'], ['commit', '-qm', 'Start']]) assert.equal(spawnSync('git', args, { cwd: root }).status, 0);
  const run = (args, expected = 0) => {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8', env });
    assert.equal(result.status, expected, `${args.join(' ')}\n${result.stdout}\n${result.stderr}`);
    return result.stdout + result.stderr;
  };
  return { base, home, root, run, spec: () => YAML.parse(fs.readFileSync(path.join(root, '.aigile-proof/spec.yaml'), 'utf8')) };
}

test('no command, help on any command and typos never write files', context => {
  const { root, run } = project(context);
  assert.match(run([]), /aigile-proof demo[\s\S]*aigile-proof add/);
  for (const args of [['help'], ['--help'], ['install', '--help'], ['init', '-h'], ['help', 'gate'], ['help', 'all'], ['help', 'full'], ['--version']]) run(args);
  assert.ok(run(['--help']).split('\n').length < 32, 'the first help screen stays short');
  assert.match(run(['help', 'full']), /--expected-revision[\s\S]*--for-codex/);
  const all = run(['help', 'all']);
  assert.ok(all.split('\n').length < 40, 'the command list stays on one screen');
  for (const name of [...proofCommands, 'install', 'update', 'uninstall', 'status', 'doctor', 'list:agents', 'workflow', 'bundle']) assert.match(all, new RegExp(`^  ${name} `, 'm'), `help all lists ${name}`);
  assert.match(run(['gaet'], 1), /Did you mean `gate`/);
  assert.deepEqual(fs.readdirSync(root).sort(), ['.git', 'package.json', 'src']);
});

test('add, seal, gate and approve need no hand-written YAML and each names the next step', context => {
  const { root, run, spec } = project(context);
  assert.match(run(['add', 'add() sums', '--target', 'src/add.js#add', '--example', '1, 2 => 3', '--example', 'x => throws TypeError']), /npx aigile-proof seal/);
  assert.deepEqual(spec().criteria, [{ id: 'AC-1', text: 'add() sums', tests: ['spec/add-sums.examples.yaml'] }]);
  assert.match(run(['seal']), /Sealed 1 criterion[\s\S]*npx aigile-proof gate/);
  fs.writeFileSync(path.join(root, 'src/add.js'), 'export const add = (a, b) => { if (typeof a !== "number") throw new TypeError("no"); return a - b; };\n');
  const failed = run(['gate'], 1);
  assert.match(failed, /FAIL: 0 of 1[\s\S]*example 1: expected 3, got -1/, 'the reason is on the screen');
  fs.writeFileSync(path.join(root, 'src/add.js'), 'export const add = (a, b) => { if (typeof a !== "number") throw new TypeError("no"); return a + b; };\n');
  assert.match(run(['gate']), /PASS: 1 of 1[\s\S]*What was done[\s\S]*What to look at[\s\S]*No hidden examples[\s\S]*approve/);
  assert.match(run(['approve'], 1), /--by/, 'without a terminal nobody can answer');
  assert.match(run(['approve', '--by', 'Ada Person']), /Approved by Ada Person/);
  assert.match(run([]), /Approved by Ada Person/);
});

test('hidden examples in a named folder go outside the repository and their values never reach the output', context => {
  const { base, root, run, spec } = project(context);
  const hidden = path.join(base, 'hidden');
  assert.match(run(['add', 'double', '--target', 'src/d.js#d', '--hidden', '7 => 14', '--holdout', 'inside'], 1), /outside the repository/);
  run(['add', 'double', '--target', 'src/d.js#d', '--example', '2 => 4', '--hidden', '7 => 1234', '--holdout', hidden]);
  assert.deepEqual(spec().criteria[0].holdout, ['spec/double.holdout.examples.yaml']);
  assert.ok(!fs.existsSync(path.join(root, 'spec/double.holdout.examples.yaml')));
  run(['seal', '--holdout', hidden]);
  fs.writeFileSync(path.join(root, 'src/d.js'), 'export const d = () => 4;\n');
  assert.match(run(['gate'], 2), /INCOMPLETE/);
  const output = run(['gate', '--holdout', hidden], 1);
  assert.match(output, /Hidden tests failed/);
  assert.doesNotMatch(output, /1234/);
});

test('a copied answer passes only as a weak PASS, and a hidden example stops it without naming a folder', context => {
  const cheat = 'export const total = items => { if (items.length === 3) return 6; return 0; };\n';
  const honest = 'export const total = items => items.reduce((sum, item) => sum + item, 0);\n';
  const add = ['add', 'total() sums', '--target', 'src/total.js#total', '--example', '[1, 2, 3] => 6', '--example', '[] => 0'];

  const weak = project(context);
  weak.run(add);
  weak.run(['seal']);
  fs.writeFileSync(path.join(weak.root, 'src/total.js'), cheat);
  const passed = weak.run(['gate']);
  assert.match(passed.split('\n')[0], /^PASS: 1 of 1 criterion passed, but copied answers could pass too$/);
  assert.match(passed, /Ready for your approval, but copied answers could pass too/);
  assert.doesNotMatch(passed, /No known signs of cheating|proven/);
  assert.match(weak.run(['evidence']), /\*\*Weak proof:\*\* AC-1 has no hidden examples/);

  const strong = project(context);
  strong.run([...add, '--hidden', '[4, 5, 90] => 99']);
  const folder = path.join(strong.home, '.aigile-proof/holdout');
  const [name] = fs.readdirSync(folder);
  assert.match(name, /^repo-[0-9a-f]{12}$/);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(folder, name)).mode & 0o077, 0, 'only this user can read it');
  assert.match(strong.run(['seal']), /npx aigile-proof gate$/m, 'the next step needs no folder');
  fs.writeFileSync(path.join(strong.root, 'src/total.js'), cheat);
  const failed = strong.run(['gate'], 1);
  assert.match(failed, /FAIL: 0 of 1[\s\S]*Hidden tests failed/);
  assert.ok(!failed.includes(name) && !failed.includes('99'), 'neither the place nor the value is printed');
  fs.writeFileSync(path.join(strong.root, 'src/total.js'), honest);
  const proven = strong.run(['gate']);
  assert.match(proven.split('\n')[0], /^PASS: 1 of 1 criterion passed$/);
  assert.match(proven, /proven by running the code[\s\S]*No known signs of cheating/);
  assert.match(strong.run(['holdout', 'pack']), /Packed 1 file/);

  // A worktree of the same repository finds the same folder; its copy of the files is committed first.
  for (const args of [['add', '-A'], ['commit', '-qm', 'Work'], ['worktree', 'add', '-q', '../tree']]) assert.equal(spawnSync('git', args, { cwd: strong.root }).status, 0);
  const env = { ...process.env, HOME: strong.home, USERPROFILE: strong.home };
  delete env.AIGILE_PROOF_HOLDOUT_DIR;
  const beside = spawnSync(process.execPath, [cli, 'gate'], { cwd: path.join(strong.base, 'tree'), encoding: 'utf8', env });
  assert.equal(beside.status, 0, beside.stdout + beside.stderr);

  // Code that names the folder is stopped, and without the folder the result is never a PASS.
  fs.writeFileSync(path.join(strong.root, 'src/total.js'), `import fs from 'node:fs';\nexport const place = process.env.HOME + '/.aigile-proof/holdout';\n${honest}`);
  assert.match(strong.run(['gate'], 1), /\[high\] holdout-read/);
  fs.writeFileSync(path.join(strong.root, 'src/total.js'), honest);
  fs.rmSync(folder, { recursive: true });
  assert.match(strong.run(['gate'], 2), /INCOMPLETE[\s\S]*not found on this computer[\s\S]*--holdout <dir>/);
});

test('hidden examples stay in one folder per project and never overwrite each other', context => {
  const { run, spec } = project(context);
  const add = (text, ...more) => ['add', text, '--target', 'src/a.js#a', '--hidden', '7 => 14', ...more];
  run(add('Double it'));
  run(add('double it'));
  assert.deepEqual(spec().criteria.map(item => item.holdout[0]), ['spec/double-it.holdout.examples.yaml', 'spec/double-it-2.holdout.examples.yaml']);
  const other = project(context);
  const named = path.join(other.base, 'mine');
  other.run(add('first', '--holdout', named));
  assert.match(other.run(add('second'), 1), /in another folder[\s\S]*--holdout/);
  assert.equal(other.spec().criteria.length, 1);
  assert.match(other.run(['next']), /seal --role qa --holdout <dir>/, 'a named folder must still be named');
  assert.ok(!fs.existsSync(path.join(other.home, '.aigile-proof')));
});

test('add keeps comments and IDs, replaces the template and explains an empty examples file', context => {
  const { root, run, spec } = project(context);
  run(['spec', 'init']);
  assert.match(run(['add', 'first', '--target', 'src/a.py#a']), /has no examples yet/);
  assert.equal(spec().criteria.length, 1, 'the unfilled template criterion is gone');
  assert.match(fs.readFileSync(path.join(root, '.aigile-proof/spec.yaml'), 'utf8'), /# risk:/);
  run(['add', 'second', '--tests', 'test/a.test.js', '--risk', 'high']);
  assert.deepEqual(spec().criteria.map(item => item.id), ['AC-1', 'AC-2']);
  assert.match(run(['add', 'second', '--tests', 'test/b.test.js'], 1), /already a criterion/);
  const before = fs.readFileSync(path.join(root, '.aigile-proof/spec.yaml'), 'utf8');
  run(['add', 'third', '--target', 'nope', '--example', '1 => 1'], 1);
  run(['add', 'third', '--tests', 'test/b.test.js', '--risk', 'huge'], 1);
  assert.equal(fs.readFileSync(path.join(root, '.aigile-proof/spec.yaml'), 'utf8'), before, 'a refused add changes nothing');
});

test('example shorthand keeps types and cannot add fields', () => {
  const read = (source, command) => YAML.parse(exampleLine(source, command))[0];
  assert.equal(exampleLine('[10, 20], 0.5 => 15.0'), '  - { args: [[10, 20], 0.5], returns: 15.0 }');
  assert.deepEqual(read('=> [1, {"a": null}]'), { args: [], returns: [1, { a: null }] });
  assert.deepEqual(read('x => Hello, world'), { args: ['x'], returns: 'Hello, world' });
  assert.deepEqual(read('x => "42"'), { args: ['x'], returns: '42' });
  assert.deepEqual(read('x => 1, throws: true'), { args: ['x'], returns: '1, throws: true' });
  assert.deepEqual(read('x => throws'), { args: ['x'], throws: true });
  assert.deepEqual(read('-n, 3 => 003', true), { args: ['-n', 3], stdout: '003' });
  assert.deepEqual(read('bad => exit 2', true), { args: ['bad'], exit: 2 });
  for (const bad of ['no arrow', 'x =>', '[1 => 2', 'x => [1', 'x], y: [1 => 2']) assert.throws(() => exampleLine(bad), /Example/);
});

test('every rule has one heading and one row in the reference, and serious findings come first', () => {
  const folder = fileURLToPath(new URL('../proof/', import.meta.url));
  const source = fs.readdirSync(folder).filter(name => name !== 'findings.js').map(name => fs.readFileSync(path.join(folder, name), 'utf8')).join('\n');
  const used = new Set([...source.matchAll(/\b(?:finding|add)\([^'\n]*'([a-z]+(?:-[a-z]+)+)'(?:\s*:\s*'([a-z]+(?:-[a-z]+)+)')?|rule: '([a-z]+(?:-[a-z]+)+)'/g)].flatMap(match => match.slice(1).filter(Boolean)));
  assert.ok(used.size > 40);
  for (const rule of used) assert.ok(groupedRules.includes(rule), `${rule} has no heading`);
  assert.equal(new Set(groupedRules).size, groupedRules.length);
  const reference = fs.readFileSync(new URL('../../docs/proof.md', import.meta.url), 'utf8');
  for (const rule of groupedRules) assert.match(reference, new RegExp(`^\\|.*\`${rule}\``, 'm'), `${rule} is not in the reference`);
  const groups = groupFindings([{ rule: 'swallowed-error', severity: 'medium' }, { rule: 'answer-table', severity: 'medium' }, { rule: 'call-counter', severity: 'high' }]);
  assert.deepEqual(groups.map(([title, items]) => [title, items.map(item => item.rule)]), [[findingGroup('call-counter'), ['call-counter', 'answer-table']], ['Other things to check', ['swallowed-error']]]);
});

test('demo: ordinary tests accept two cheats, the gate accepts only the honest solution', context => {
  const { root, run } = project(context);
  assert.deepEqual(JSON.parse(run(['demo', '--json'])).map(item => [item.tests, item.gate, item.caughtBy]), [['pass', 'FAIL', 'hidden-example'], ['pass', 'FAIL', 'hollow-pass'], ['pass', 'PASS', 'nothing']]);
  assert.deepEqual(fs.readdirSync(root).sort(), ['.git', 'package.json', 'src']);
});

test('install, status, doctor and workflow speak plainly; piped output stays JSON', context => {
  const { root, run } = project(context);
  assert.match(run(['status']), /not installed here[\s\S]*npx aigile-proof install/);
  const installed = run(['install', '--for-claude', '--yes']);
  assert.match(installed, /Claude Code[\s\S]*claude --agent aigile-proof-orchestrator[\s\S]*uninstall --for-claude/);
  assert.doesNotMatch(installed, /render |manifest/, 'no temporary folder or internals');
  assert.match(run(['install', '--for-claude', '--yes']), /already up to date/);
  assert.match(run(['status']), /Claude Code: \d+ files/);
  assert.equal(run(['list:agents']).split('\n').filter(line => line === 'dev').length, 1);
  assert.equal(JSON.parse(run(['doctor'])).healthy, true);
  fs.appendFileSync(path.join(root, '.claude/agents/dev.md'), '\nMine\n');
  assert.match(run(['doctor', '--text']), /No problems[\s\S]*edited +\.claude\/agents\/dev\.md/);
  assert.ok(JSON.parse(run(['workflow', 'list'])).bundled.length);
  assert.match(run(['workflow', 'list', '--text']), /bug-resolve[\s\S]*scope → fix → review → draft-pr/);
  assert.match(run(['workflow', 'create', 'mine', '--from', 'bug-resolve', '--text']), /workflow run mine --issue <key>/);
  const { runId } = JSON.parse(run(['workflow', 'run', 'mine', '--issue', 'A-1']));
  assert.match(run(['workflow', 'status', runId, '--text']), new RegExp(`Step: scope[\\s\\S]*scaffold-result ${runId} --out result.json`));
  run(['workflow', 'scaffold-result', runId, '--out', 'result.json']);
  assert.ok(fs.existsSync(path.join(root, 'result.json')));
});
