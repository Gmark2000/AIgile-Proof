import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import YAML from 'yaml';
import { packHoldout, unpackHoldout } from '../proof/holdout.js';
import { upsertComment, commentMarker, commentBody, workflowTemplate } from '../proof/github.js';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const cli = process.env.AIGILE_PROOF_TEST_CLI || path.join(repoRoot, 'tools/cli.js');
const clean = () => {
  const environment = { ...process.env, AIGILE_PROOF_ADD_SCRIPTS: '0' };
  for (const key of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CODEX_SANDBOX', 'CODEX_SANDBOX_NETWORK_DISABLED', 'AIGILE_PROOF_HOLDOUT_DIR', 'AIGILE_PROOF_HOLDOUT', 'GITHUB_OUTPUT', 'GITHUB_STEP_SUMMARY']) delete environment[key];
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
  return result.stdout.trim();
}
function run(root, args, { expected = 0, env = clean(), input } = {}) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8', env, input, maxBuffer: 16 * 1024 * 1024 });
  if (expected !== null) assert.equal(result.status, expected, `${args.join(' ')}\n${result.stdout}\n${result.stderr}`);
  return result;
}

/** Repo where sealed tests were merged on main first, then a feature branch implements. */
function project(context) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'aigile proof ci '));
  context.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'repo');
  const holdoutDir = path.join(base, 'holdout');
  fs.mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 'dev@example.com');
  git(root, 'config', 'user.name', 'Dev Person');
  write(root, 'package.json', JSON.stringify({ name: 'demo', type: 'module' }));
  write(root, 'src/add.js', 'export const add = () => 0;\n');
  write(root, 'test/add.test.js', "import assert from 'node:assert/strict';\nimport { add } from '../src/add.js';\nassert.equal(add(2, 3), 5);\n");
  write(holdoutDir, 'test/add.holdout.test.js', "import assert from 'node:assert/strict';\nimport { add } from '../src/add.js';\nassert.equal(add(-20000, 5), -19995);\n");
  write(root, '.aigile-proof/spec.yaml', 'version: 1\ntest_command: node {file}\ncriteria:\n  - id: AC-1\n    text: Adding two numbers returns their sum.\n    tests: [test/add.test.js]\n    holdout: [test/add.holdout.test.js]\n');
  run(root, ['seal', '--role', 'qa', '--model', 'model-a', '--holdout', holdoutDir]);
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'Seal AC-1');
  const trusted = git(root, 'rev-parse', 'HEAD');
  git(root, 'checkout', '-qb', 'feature');
  write(root, 'src/add.js', 'export const add = (a, b) => a + b;\n');
  git(root, 'commit', '-qam', 'Implement add');
  return { root, holdoutDir, trusted };
}

test('holdout archives round-trip and refuse unsafe paths', context => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'holdout pack '));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  write(directory, 'src/a.holdout.test.js', 'one');
  write(directory, 'deep/b c.txt', Buffer.from([0, 1, 2, 255]));
  const packed = packHoldout(directory);
  assert.equal(packed.files, 2);
  const target = path.join(directory, '..', `${path.basename(directory)}-out`);
  context.after(() => fs.rmSync(target, { recursive: true, force: true }));
  assert.equal(unpackHoldout(packed.text, target).files, 2);
  assert.equal(fs.readFileSync(path.join(target, 'src/a.holdout.test.js'), 'utf8'), 'one');
  assert.deepEqual([...fs.readFileSync(path.join(target, 'deep/b c.txt'))], [0, 1, 2, 255]);
  assert.throws(() => unpackHoldout(packed.text, target), /EEXIST/);
  const zlib = { gzip: value => Buffer.from(spawnSync(process.execPath, ['-e', 'process.stdout.write(require("zlib").gzipSync(Buffer.from(process.argv[1])))', value]).stdout).toString('base64') };
  assert.throws(() => unpackHoldout(zlib.gzip(JSON.stringify({ format: 'aigile-proof-holdout/1', files: { '../escape.js': 'eA==' } })), target), /Unsafe workspace path/);
  assert.throws(() => unpackHoldout('not an archive', target), /not valid/);
});

test('trusted base accepts an appended log and flags rewrites and reseals', context => {
  const { root, holdoutDir, trusted } = project(context);
  let evidence = JSON.parse(run(root, ['gate', '--json', '--holdout', holdoutDir, '--trusted-base', trusted]).stdout);
  assert.equal(evidence.decision, 'PASS');
  assert.equal(evidence.trustedBase.extends, true);
  assert.equal(evidence.trustedBase.sealChanged, false);
  assert.equal(evidence.git.base, trusted, 'the change is scanned against the trusted base');

  const specPath = path.join(root, '.aigile-proof/spec.yaml');
  fs.writeFileSync(specPath, fs.readFileSync(specPath, 'utf8').replace('returns their sum', 'returns a number'));
  run(root, ['seal', '--reseal', '--reason', 'Looser wording', '--holdout', holdoutDir]);
  evidence = JSON.parse(run(root, ['gate', '--json', '--holdout', holdoutDir, '--trusted-base', trusted], { expected: 1 }).stdout);
  const reseal = evidence.findings.find(item => item.rule === 'resealed-in-change');
  assert.ok(reseal && reseal.severity === 'high' && /Looser wording/.test(reseal.message));
  evidence = JSON.parse(run(root, ['gate', '--json', '--holdout', holdoutDir, '--trusted-base', trusted, '--allow-reseal']).stdout);
  assert.equal(evidence.findings.find(item => item.rule === 'resealed-in-change').severity, 'medium', 'a person can accept a reseal, and it stays visible');
  const archive = packHoldout(holdoutDir).text;
  assert.equal(runAction(root, { 'holdout-archive': archive, 'trusted-base': trusted }, context).steps.gate.decision, 'FAIL');
  assert.equal(runAction(root, { 'holdout-archive': archive, 'trusted-base': trusted, 'allow-reseal': 'true' }, context).steps.gate.decision, 'PASS');

  // A consistent local rewrite of the whole log still passes the local chain check, but not the trusted base.
  const logPath = path.join(root, '.aigile-proof/events.jsonl');
  fs.rmSync(logPath);
  fs.rmSync(path.join(root, '.aigile-proof/seal.json'));
  run(root, ['seal', '--role', 'qa', '--holdout', holdoutDir]);
  evidence = JSON.parse(run(root, ['gate', '--json', '--holdout', holdoutDir]).stdout);
  assert.ok(!evidence.findings.some(item => item.severity === 'high'), 'locally the rewrite is invisible');
  evidence = JSON.parse(run(root, ['gate', '--json', '--holdout', holdoutDir, '--trusted-base', trusted], { expected: 1 }).stdout);
  assert.ok(evidence.findings.some(item => item.rule === 'history-rewritten' && item.severity === 'high'));

  evidence = JSON.parse(run(root, ['gate', '--json', '--holdout', holdoutDir, '--trusted-base', 'no-such-ref'], { expected: 1 }).stdout);
  assert.ok(evidence.findings.some(item => item.rule === 'trusted-base-missing'));
});

test('adding a criterion in a pull request is reported but does not fail', context => {
  const { root, holdoutDir, trusted } = project(context);
  const specPath = path.join(root, '.aigile-proof/spec.yaml');
  fs.writeFileSync(specPath, `${fs.readFileSync(specPath, 'utf8').trimEnd()}\n  - id: AC-NEW\n    text: Adding zero changes nothing.\n    tests: [test/zero.test.js]\n`);
  write(root, 'test/zero.test.js', "import assert from 'node:assert/strict';\nimport { add } from '../src/add.js';\nassert.equal(add(4, 0), 4);\n");
  run(root, ['seal', '--reseal', '--only', 'AC-NEW', '--reason', 'New criterion', '--holdout', holdoutDir]);
  const evidence = JSON.parse(run(root, ['gate', '--json', '--holdout', holdoutDir, '--trusted-base', trusted]).stdout);
  assert.equal(evidence.decision, 'PASS');
  assert.equal(evidence.findings.find(item => item.rule === 'resealed-in-change').severity, 'medium');
});

test('pull request comment is created once and then updated in place', async () => {
  const calls = [];
  const stored = [{ id: 7, body: 'unrelated' }];
  const fetchImpl = async (url, init) => {
    calls.push(`${init.method} ${url.replace('https://api.test', '')}`);
    assert.equal(init.headers.Authorization, 'Bearer token-1');
    let value;
    if (init.method === 'GET') value = stored;
    else if (init.method === 'POST') { value = { id: 8, body: JSON.parse(init.body).body, html_url: 'https://example.test/c/8' }; stored.push(value); }
    else { value = { ...stored.find(item => item.id === 8), body: JSON.parse(init.body).body }; }
    return { ok: true, status: 200, json: async () => value, text: async () => '' };
  };
  const options = { token: 'token-1', repo: 'owner/name', pr: 12, api: 'https://api.test', fetchImpl };
  assert.equal((await upsertComment({ ...options, body: commentBody('# First') })).action, 'created');
  assert.equal((await upsertComment({ ...options, body: commentBody('# Second') })).action, 'updated');
  assert.deepEqual(calls, ['GET /repos/owner/name/issues/12/comments?per_page=100&page=1', 'POST /repos/owner/name/issues/12/comments', 'GET /repos/owner/name/issues/12/comments?per_page=100&page=1', 'PATCH /repos/owner/name/issues/comments/8']);
  assert.ok(commentBody('x'.repeat(70000)).length < 61000);
  await assert.rejects(upsertComment({ ...options, pr: null, body: 'x' }), /pull request number/);
});

test('ci init writes a pinned workflow and ci predicate summarises the evidence', context => {
  const { root, holdoutDir } = project(context);
  run(root, ['ci', 'init']);
  const workflow = YAML.parse(fs.readFileSync(path.join(root, '.github/workflows/aigile-proof.yml'), 'utf8'));
  assert.deepEqual(Object.keys(workflow.on), ['pull_request']);
  assert.equal(workflow.permissions['pull-requests'], 'write');
  const steps = workflow.jobs.proof.steps;
  assert.match(steps[0].uses, /^actions\/checkout@[0-9a-f]{40}$/);
  assert.equal(steps[0].with['fetch-depth'], 0);
  assert.equal(steps[1].with['trusted-base'], '${{ github.event.pull_request.base.sha }}');
  assert.doesNotMatch(workflowTemplate(), /^\s*pull_request_target:/m);
  run(root, ['ci', 'init'], { expected: 1 });

  run(root, ['gate', '--holdout', holdoutDir]);
  const predicate = JSON.parse(run(root, ['ci', 'predicate']).stdout);
  assert.equal(predicate.decision, 'PASS');
  assert.deepEqual(predicate.criteria, [{ id: 'AC-1', status: 'passed', holdoutRan: true }]);
  assert.match(predicate.evidenceDigest, /^[0-9a-f]{64}$/);
});

// ---------------------------------------------------------------------------
// The composite action, run locally: each `run:` step of action.yml with its env,
// GITHUB_OUTPUT and GITHUB_STEP_SUMMARY, as the runner would (minus `uses:` steps).

function runAction(root, inputs, context) {
  const action = YAML.parse(fs.readFileSync(path.join(repoRoot, 'action.yml'), 'utf8'));
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'runner temp '));
  context.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const values = Object.fromEntries(Object.entries(action.inputs).map(([name, spec]) => [name, String(spec.default ?? '')]));
  Object.assign(values, inputs);
  const steps = {};
  const summary = path.join(temp, 'summary.md');
  const lookup = name => {
    if (name.startsWith('inputs.')) return values[name.slice(7)] ?? '';
    const match = /^steps\.([\w-]+)\.outputs\.([\w-]+)$/.exec(name);
    if (match) return steps[match[1]]?.[match[2]] ?? '';
    if (name === 'github.event_name') return 'push';
    throw new Error(`Unsupported expression in test runner: ${name}`);
  };
  const expression = text => text.replace(/\$\{\{\s*([^}]+?)\s*\}\}/g, (_, name) => lookup(name));
  const log = [];
  let failed = null;
  for (const step of action.runs.steps) {
    if (!step.run || step.name === 'Install AIgile Proof') continue;
    if (step.if) {
      const condition = step.if.replace(/always\(\)\s*&&\s*/, '').replace(/\b(?:inputs|steps|github)\.[\w.-]+/g, name => `'${lookup(name)}'`);
      const truthy = condition.split('&&').every(part => {
        const [left, operator, right] = part.trim().split(/\s+(==|!=)\s+/);
        const clean = value => value.trim().replace(/^'|'$/g, '');
        return operator === '==' ? clean(left) === clean(right) : clean(left) !== clean(right);
      });
      if (!truthy) continue;
    }
    const output = path.join(temp, `output-${Object.keys(steps).length}-${step.id || 'step'}`);
    fs.writeFileSync(output, '');
    const env = { ...clean(), ...Object.fromEntries(Object.entries(step.env || {}).map(([key, value]) => [key, expression(String(value))])), GITHUB_ACTION_PATH: repoRoot, RUNNER_TEMP: temp, GITHUB_RUN_ID: '1', GITHUB_RUN_ATTEMPT: '1', GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary };
    const cwd = step['working-directory'] ? path.resolve(root, expression(step['working-directory'])) : root;
    const result = spawnSync('bash', ['-e', '-c', expression(step.run)], { cwd, env, encoding: 'utf8' });
    log.push(`${step.name}: ${result.status}\n${result.stdout}${result.stderr}`);
    if (step.id) steps[step.id] = Object.fromEntries(fs.readFileSync(output, 'utf8').split('\n').filter(Boolean).map(line => line.split(/=(.*)/s).slice(0, 2)));
    if (result.status !== 0) { failed = step.name; break; }
  }
  return { steps, failed, log: log.join('\n'), summary: fs.existsSync(summary) ? fs.readFileSync(summary, 'utf8') : '', temp };
}

test('the action unpacks holdout tests from a secret, passes, writes a summary and cleans up', context => {
  const { root, holdoutDir, trusted } = project(context);
  const archive = packHoldout(holdoutDir).text;
  const result = runAction(root, { 'holdout-archive': archive, 'trusted-base': trusted }, context);
  assert.equal(result.failed, null, result.log);
  assert.equal(result.steps.gate.decision, 'PASS', result.log);
  assert.equal(result.steps.gate.evidence, '.aigile-proof/evidence/latest.json');
  assert.match(result.summary, /# AIgile Proof evidence: PASS/);
  assert.match(result.summary, /Trusted base .*event log extends the base log/);
  assert.ok(!fs.readdirSync(result.temp).some(name => name.startsWith('aigile-proof-holdout-')), 'holdout tests are removed after the gate');
  assert.equal(fs.existsSync(path.join(root, 'test/add.holdout.test.js')), false);
});

test('the action fails on INCOMPLETE unless allowed, and on FAIL', context => {
  const { root, trusted } = project(context);
  let result = runAction(root, { 'trusted-base': trusted }, context);
  assert.equal(result.steps.gate.decision, 'INCOMPLETE', result.log);
  assert.equal(result.failed, 'Decide');
  result = runAction(root, { 'trusted-base': trusted, 'allow-incomplete': 'true' }, context);
  assert.equal(result.failed, null, result.log);

  write(root, 'test/add.test.js', "import assert from 'node:assert/strict';\n");
  result = runAction(root, { 'trusted-base': trusted, 'allow-incomplete': 'true' }, context);
  assert.equal(result.steps.gate.decision, 'FAIL', result.log);
  assert.equal(result.failed, 'Decide');

  fs.rmSync(path.join(root, '.aigile-proof/seal.json'));
  result = runAction(root, {}, context);
  assert.equal(result.steps.gate.decision, 'ERROR', result.log);
  assert.match(result.summary, /AIgile Proof gate: ERROR/);
  assert.equal(result.failed, 'Decide');
});

test('action.yml pins every third-party action to a full commit SHA', () => {
  const action = YAML.parse(fs.readFileSync(path.join(repoRoot, 'action.yml'), 'utf8'));
  const uses = action.runs.steps.filter(step => step.uses).map(step => step.uses);
  assert.ok(uses.length >= 3);
  for (const reference of uses) assert.match(reference, /^[\w-]+\/[\w-]+@[0-9a-f]{40}$/, reference);
  for (const step of action.runs.steps.filter(step => step.run)) assert.doesNotMatch(step.run, /\$\{\{/, `${step.name} must pass inputs through env, not inline expressions`);
});
