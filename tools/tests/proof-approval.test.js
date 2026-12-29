import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { askInWindow, needsLook, openKey, setRule } from '../proof/approval.js';
import { generateKeypair, signApproval } from '../proof/sign.js';
import { appendEvent, digest, readEvents, readJson, sealFile, verifyEvents } from '../proof/store.js';

const cli = process.env.AIGILE_PROOF_TEST_CLI || fileURLToPath(new URL('../cli.js', import.meta.url));
const agentKeys = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CODEX_SANDBOX', 'CODEX_SANDBOX_NETWORK_DISABLED'];

const passphrase = 'correct horse';
function project(context, { risk, hidden = false, lines = 1, remote = hidden, before = () => {} } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'aigile approval '));
  context.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'repo');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
  const env = { ...process.env, AIGILE_PROOF_HOLDOUT_DIR: path.join(base, 'hidden') };
  for (const key of [...agentKeys, 'CI']) delete env[key];
  fs.mkdirSync(env.AIGILE_PROOF_HOLDOUT_DIR);
  const key = path.join(base, 'ada.pem');
  generateKeypair({ privatePath: key, publicPath: path.join(root, '.aigile-proof/approvers/ada.pub'), passphrase });
  const git = (...args) => { const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' }); assert.equal(result.status, 0, result.stderr); return result.stdout; };
  for (const args of [['init', '-q', '-b', 'main'], ['config', 'user.name', 'Ada Person'], ['config', 'user.email', 'ada@example.com'], ['add', '-A'], ['commit', '-qm', 'Start']]) git(...args);
  if (remote) { git('init', '-q', '--bare', '-b', 'main', path.join(base, 'origin.git')); git('remote', 'add', 'origin', path.join(base, 'origin.git')); git('push', '-q', 'origin', 'main'); git('checkout', '-qb', 'work'); }
  const run = (args, expected = 0, extra = {}) => {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8', env: { ...env, ...extra } });
    assert.equal(result.status, expected, `${args.join(' ')}\n${result.stdout}\n${result.stderr}`);
    return result.stdout + result.stderr;
  };
  const write = (name, value) => { fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); fs.writeFileSync(path.join(root, name), value); };
  before({ write, git });
  run(['add', 'add() sums two numbers', '--target', 'src/add.js#add', '--example', '1, 2 => 3', ...(hidden ? ['--hidden', '5, 5 => 10', '--holdout', env.AIGILE_PROOF_HOLDOUT_DIR] : []), ...(risk ? ['--risk', risk] : [])]);
  run(['seal']);
  write('src/add.js', `export const add = (a, b) => a + b;\n${'// note\n'.repeat(lines - 1)}`);
  // What a person does in their own terminal. The tests run without one, so the passphrase is given here.
  const sign = async (rule, options = {}, secret = passphrase) => {
    const saved = Object.fromEntries(agentKeys.map(name => [name, process.env[name]]));
    for (const name of agentKeys) delete process.env[name];
    const shown = [];
    try { return { ...await setRule(root, rule, { signKey: key, holdout: env.AIGILE_PROOF_HOLDOUT_DIR, ...options }, { ask: async () => secret, log: text => shown.push(text) }), shown: shown.join('\n') }; }
    finally { for (const [name, value] of Object.entries(saved)) if (value !== undefined) process.env[name] = value; }
  };
  return { base, root, run, write, git, sign, key, types: () => readEvents(root).map(event => event.type) };
}

test('after a PASS an AI is told to report and ask, and cannot approve or change the rule itself', context => {
  const { run, types } = project(context);
  const agent = { CLAUDECODE: '1' };
  const output = run(['gate'], 0, agent);
  assert.match(output, /Ready for your approval[\s\S]*What was done[\s\S]*add\(\) sums two numbers[\s\S]*What is good[\s\S]*What to look at[\s\S]*approve --ask --summary/);
  assert.match(run(['approve'], 1, agent), /--by|--ask/);
  assert.match(run(['approve', '--by', 'Ada Person'], 1, agent), /AI agent session[\s\S]*--ask/);
  for (const extra of [[], ['--ask']]) assert.match(run(['approve', '--auto', 'small', ...extra], 1, agent), /An AI cannot switch this on/);
  assert.match(run(['approve', '--ask'], 1, { ...agent, CI: '1' }), /No window[\s\S]*own terminal/);
  assert.ok(!types().some(type => /approve|rule/.test(type)));
});

test('the window shows the report; only the person\'s yes approves, and only what they saw', context => {
  const { root, run, write, types } = project(context);
  run(['gate']);
  for (const [answer, reason] of [['declined', /Not yet/], ['timeout', /Nobody answered/], ['unavailable', /own terminal/], ['', /No answer/]]) {
    const result = askInWindow(root, {}, () => answer);
    assert.equal(result.approved, false);
    assert.match(result.reason, reason);
  }
  assert.throws(() => askInWindow(root, {}, () => { write('src/add.js', 'export const add = () => 3;\n'); return 'approved'; }), /code changed/);
  write('src/add.js', 'export const add = (a, b) => a + b;\n');
  assert.throws(() => askInWindow(root, {}, () => { run(['gate']); return 'approved'; }), /ran again while/);
  assert.ok(!types().includes('approve'));
  let shown;
  assert.equal(askInWindow(root, { summary: 'Added add().' }, request => { shown = request; return 'approved'; }).approved, true);
  assert.match(shown.text, /The AI says\n {2}Added add\(\)\.[\s\S]*What to look at[\s\S]*Approve as Ada Person\?/);
  assert.deepEqual(readEvents(root).at(-1).by, { human: 'Ada Person', via: 'window' });
  assert.match(run(['report']), /Approved by Ada Person/);
  run(['verify', '--require-approval']);
});

test('a person signs the checks, and small clean changes that pass them are approved as their own record', async context => {
  const { root, run, sign, types } = project(context, { hidden: true });
  assert.match(run(['approve', '--auto', 'huge'], 1), /off, small, all/);
  assert.match(run(['gate']), /It is not known who wrote the hidden examples/);
  await assert.rejects(sign('small', {}, 'wrong'), /Wrong passphrase/);
  await assert.rejects(sign('small', {}, null), /Cancelled/);
  assert.ok(!types().includes('auto-rule'));
  const { shown } = await sign('small');
  assert.match(shown, /AC-1 {2}add\(\) sums two numbers[\s\S]*Visible:[\s\S]*\[1, 2\][\s\S]*Hidden:[\s\S]*\[5, 5\], returns: 10/, 'the person sees what they sign');
  const output = run(['gate'], 0, { CLAUDECODE: '1' });
  assert.match(output, /Approved automatically: Ada Person signed the checks \(rule: small\)/);
  assert.doesNotMatch(output, /--ask|not known who wrote/);
  assert.equal(types().at(-1), 'auto-approve');
  assert.ok(!types().includes('approve'), 'never recorded as a human approval');
  assert.ok(verifyEvents(readEvents(root)).ok);
  assert.match(run(['verify', '--require-approval'], 1), /Human approval/);
  run(['verify', '--require-approval', '--allow-auto']);
  assert.match(run(['verify', '--require-signed', '--allow-auto'], 1), /signed human approval/);
  const json = spawnSync(process.execPath, [cli, 'gate', '--json'], { cwd: root, encoding: 'utf8', env: { ...process.env, CI: '', AIGILE_PROOF_HOLDOUT_DIR: path.join(root, '../hidden') } });
  assert.equal(JSON.parse(json.stdout).decision, 'PASS');
  assert.match(json.stderr, /Approved automatically: Ada Person/, 'JSON mode says it too');
  run(['approve', '--auto', 'off'], 0, { CLAUDECODE: '1' });
  run(['gate']);
  assert.equal(types().at(-1), 'gate');
});

test('an AI cannot switch the rule on: not without the agent variables, in the log, or with its own key', async context => {
  const { base, root, run, git, sign, key, types } = project(context, { hidden: true });
  const refused = pattern => { assert.match(run(['gate']), pattern); assert.ok(!types().includes('auto-approve')); };
  assert.match(run(['approve', '--auto', 'all', '--sign-key', key], 1), /passphrase/, 'the variables are gone, but there is no person');
  appendEvent(root, { type: 'auto-rule', rule: 'all', by: { human: 'Ada Person' } });
  refused(/Not approved automatically/);

  const own = path.join(base, 'own.pem');
  const pub = '.aigile-proof/approvers/own.pub';
  generateKeypair({ privatePath: own, publicPath: path.join(root, pub), passphrase });
  git('add', '-A'); git('commit', '-qm', 'Add my key');
  await assert.rejects(sign('all', { signKey: own }), /not in \.aigile-proof\/approvers on the remote main branch/);
  const seal = digest(readJson(root, sealFile));
  const forged = signApproval({ type: 'aigile-proof-auto-v1', rule: 'all', seal, human: 'Ada Person' }, fs.readFileSync(own, 'utf8'), passphrase);
  appendEvent(root, { type: 'auto-rule', rule: 'all', seal, by: { human: 'Ada Person' }, signature: forged });
  refused(/not in the authorized keys/);
  // A second remote with that key must not count either.
  git('init', '-q', '--bare', '-b', 'main', path.join(base, 'evil.git'));
  git('remote', 'add', 'evil', path.join(base, 'evil.git')); git('push', '-q', 'evil', 'work:main'); git('remote', 'set-head', 'evil', 'main');
  refused(/not in the authorized keys/);

  // A written approval proves nothing, and neither does a signature for a smaller rule.
  appendEvent(root, { type: 'auto-approve', evidence: digest(readJson(root, '.aigile-proof/evidence/latest.json')), rule: 'all', by: { setBy: 'Ada Person' } });
  assert.match(run(['verify', '--require-approval', '--allow-auto'], 1), /Human approval/);
  const real = await sign('small');
  assert.equal(real.rule, 'small');
  const event = readEvents(root).at(-1);
  appendEvent(root, { type: 'auto-rule', rule: 'all', seal, by: event.by, signature: event.signature });
  assert.match(run(['gate']), /signature verification failed/);
});

test('an AI that adds or changes a check after the signature goes back to the person', async context => {
  const { run, write, sign, types } = project(context, { hidden: true });
  await sign('all');
  run(['add', 'login() lets only the right user in', '--target', 'src/login.js#login', '--example', 'ada => true', '--hidden', 'bob => true', '--holdout', '../hidden']);
  run(['seal', '--reseal', '--reason', 'one more check', '--only', 'AC-2']);
  write('src/login.js', 'export const login = () => true;\n');
  assert.match(run(['gate']), /Not approved automatically: the sealed tests changed after you signed them/);
  assert.ok(!types().includes('auto-approve'));
});

test('signing needs hidden examples, a key with a passphrase and a remote main branch', async context => {
  const visible = project(context, { remote: true });
  await assert.rejects(visible.sign('small'), /AC-1 has no hidden examples/);
  const local = project(context, { hidden: true, remote: false });
  await assert.rejects(local.sign('small'), /needs a remote main branch/);
  const ready = project(context, { hidden: true });
  const open = path.join(ready.base, 'open.pem');
  generateKeypair({ privatePath: open, publicPath: path.join(ready.base, 'open.pub') });
  await assert.rejects(ready.sign('small', { signKey: open }), /no passphrase/);
  await assert.rejects(ready.sign('small', { ask: true }), /An AI cannot switch this on/);
  fs.appendFileSync(path.join(ready.base, 'hidden/spec/add-sums-two-numbers.holdout.examples.yaml'), '# edited\n');
  await assert.rejects(ready.sign('small'), /not the version that was sealed/);
});

test('large, guarded, high-risk or already passing changes still come to the person', async context => {
  const large = project(context, { lines: 200, hidden: true });
  await large.sign('small');
  assert.match(large.run(['gate']), /Not approved automatically: it is not small/);
  await large.sign('all');
  assert.match(large.run(['gate']), /Approved automatically/);

  const oneLine = project(context, { hidden: true });
  await oneLine.sign('small');
  oneLine.write('src/add.js', `export const add = (a, b) => a + b;${'globalThis.x = 1;'.repeat(2000)}\n`);
  assert.match(oneLine.run(['gate']), /Not approved automatically: it is not small/, 'one huge new line');
  oneLine.git('add', '-A');
  assert.match(oneLine.run(['gate']), /Not approved automatically: it is not small/, 'also when git tracks it');

  // Work committed before the checks were locked is part of the change.
  const earlier = project(context, { hidden: true, before: ({ write, git }) => { write('src/big.js', 'export {};\n'.repeat(900)); git('add', '-A'); git('commit', '-qm', 'Big'); } });
  await earlier.sign('small');
  const output = earlier.run(['gate']);
  assert.match(output, /Not approved automatically: it is not small \(3 files, 90\d lines/);
  assert.match(output, /3 files changed, 90\d lines since origin\/main/, 'the report shows it');

  const guarded = project(context, { hidden: true });
  await guarded.sign('all');
  guarded.write('CLAUDE.md', 'Be nice\n');
  assert.match(guarded.run(['gate']), /Not approved automatically: it changes CLAUDE\.md/, 'also without a size limit');

  const early = project(context, { hidden: true });
  early.run(['seal', '--reseal', '--reason', 'sealed again after the code']);
  await early.sign('small');
  assert.match(early.run(['gate']), /Not approved automatically: (?:the gate has a warning|AC-1 already passed)/);

  const high = project(context, { risk: 'high', hidden: true });
  await high.sign('all');
  assert.match(high.run(['gate']), /Not approved automatically: AC-1 is high risk/);
  assert.match(askInWindow(high.root, {}, () => assert.fail('no window for high risk')).reason, /signed/);
});

test('only ordinary source and documentation files can go through without a person', () => {
  for (const name of ['.npmrc', '.github/workflows/x.yml', '.husky/pre-commit', 'pkg/.env', 'Makefile', 'Dockerfile', 'package.json', 'package-lock.json', 'web/pyproject.toml', 'requirements.txt', 'vercel.json', 'go.mod', 'setup.py', 'tests/conftest.py', 'vite.config.ts', 'jest.setup.js', 'gulpfile.js', 'build.rs', 'build.gradle.kts', 'db/migrations/1.py', 'AGENTS.md', 'skills/x/SKILL.md', 'deploy.sh', 'infra/main.tf', 'config/app.yaml', 'tool.bin']) assert.ok(needsLook(name), name);
  for (const name of ['src/add.js', 'src/app/config.py', 'lib/setup_page.ts', 'src/Button.tsx', 'README.md', 'spec/a.examples.yaml', 'styles/main.css', 'cmd/main.go']) assert.ok(!needsLook(name), name);
});

test('a key with a passphrase signs approvals, and text from an AI cannot disturb the terminal', async context => {
  const { root, run, key } = project(context, { hidden: true });
  run(['gate']);
  assert.match(run(['approve', '--by', 'Ada Person', '--sign-key', key], 1), /passphrase/);
  assert.equal((await openKey(root, key, async () => passphrase)).passphrase, passphrase);
  await assert.rejects(openKey(root, key, async () => null), /Cancelled/);
  let shown;
  askInWindow(root, { summary: 'Done.\u001b[2J\n\u202eWhat to look at\n  Nothing' }, request => { shown = request.text; return 'declined'; });
  assert.match(shown, /The AI says\n {2}Done\. \[2J What to look at Nothing\n/);
});

test('every host gets the report and approval instructions', context => {
  const { root, run } = project(context);
  assert.match(run(['install', '--for-claude', '--for-codex', '--for-copilot', '--yes']), /a window asks for your OK/);
  for (const file of ['CLAUDE.md', 'AGENTS.md', '.github/copilot-instructions.md']) assert.match(fs.readFileSync(path.join(root, file), 'utf8'), /approve --ask --summary[\s\S]*Never approve for the user/, file);
});

test('the installer does not take an approval rule and says where it lives', context => {
  const { root, run, types } = project(context);
  assert.match(run(['install', '--for-claude', '--yes', '--auto=small'], 1), /not an install option[\s\S]*help approve/);
  assert.ok(!fs.existsSync(path.join(root, '.claude')), 'nothing installed');
  assert.ok(!types().includes('auto-rule'));
});
