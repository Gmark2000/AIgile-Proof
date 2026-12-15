import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import childProcess from 'node:child_process';
import { fileURLToPath } from 'node:url';

const packageRoot = fileURLToPath(new URL('../../', import.meta.url));
const cli = path.join(packageRoot, 'tools/cli.js');

function run(root, args, { expected = 0, env = {} } = {}) {
  const environment = { ...process.env, AIGILE_PROOF_ADD_SCRIPTS: '0', ...env };
  for (const key of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CODEX_SANDBOX', 'CODEX_SANDBOX_NETWORK_DISABLED']) {
    if (!(key in env)) delete environment[key];
  }
  const result = childProcess.spawnSync(process.execPath, [cli, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: environment,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (expected !== null && result.status !== expected) {
    assert.fail(`aigile-proof ${args.join(' ')} exited ${result.status} (expected ${expected})\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
  }
  return result;
}

const json = (root, args, options) => JSON.parse(run(root, [...args, '--json'], options).stdout);

function git(root, ...args) {
  const result = childProcess.spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')} failed: ${result.stderr}`);
  return result.stdout.trim();
}

function write(root, relative, content) {
  const full = path.join(root, ...relative.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
  return full;
}

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function initRepo(context) {
  const outer = fs.mkdtempSync(path.join(os.tmpdir(), 'aigile-proof-innov-'));
  context.after(() => fs.rmSync(outer, { recursive: true, force: true }));
  const root = path.join(outer, 'repo');
  fs.mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 'Test Author');
  git(root, 'config', 'user.email', 'test@example.com');
  write(root, 'package.json', JSON.stringify({ name: 'sandbox-app', type: 'module' }, null, 2) + '\n');
  write(root, '.gitignore', 'evidence/\n');
  write(root, 'src/discount.js', 'export function applyDiscount(price, isVip) {\n  return price;\n}\n');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'Initial commit');
  return { outer, root };
}

test('spec import parses GitHub Spec Kit, OpenSpec, AWS Kiro, Markdown and preserves sealed bindings on --merge', context => {
  const { root } = initRepo(context);

  // 1. GitHub Spec Kit
  write(root, '.specify/specs/001-checkout/spec.md', `# Checkout Pricing
- **FR-001**: System MUST apply a 10% discount when cart total is at least 100.
- **FR-002**: System MUST reject negative cart totals with RangeError.
1. **Given** a VIP user with cart 200, **When** checkout runs, **Then** total is 160.
`);
  const specKit = json(root, ['spec', 'import', '.specify/specs/001-checkout/spec.md']);
  assert.equal(specKit.format, 'spec-kit');
  assert.equal(specKit.total, 3);
  assert.deepEqual(specKit.criteria.map(c => c.id), ['FR-001', 'FR-002', 'SC-1']);
  assert.match(specKit.criteria[0].source, /\.specify\/specs\/001-checkout\/spec\.md#L2/);

  // Attach test to FR-001, then merge an OpenSpec file and verify FR-001 binding stays intact.
  const specPath = path.join(root, '.aigile-proof/spec.yaml');
  fs.writeFileSync(specPath, fs.readFileSync(specPath, 'utf8').replace('tests: []', 'tests:\n      - test/discount.test.js'));

  write(root, 'openspec/specs/refunds/spec.md', `# Refunds
### Requirement: Idempotent Refund
#### Scenario: Duplicate refund request
- **WHEN** the same refund key is submitted twice
- **THEN** the second call returns the original refund record without double-charging
`);
  const merged = json(root, ['spec', 'import', 'openspec/specs/refunds/spec.md', '--merge']);
  assert.equal(merged.format, 'openspec');
  assert.equal(merged.kept, 3);
  assert.equal(merged.added, 1);
  assert.equal(merged.total, 4);
  assert.match(fs.readFileSync(specPath, 'utf8'), /test\/discount\.test\.js/);
  assert.match(fs.readFileSync(specPath, 'utf8'), /OS-1/);

  // 3. AWS Kiro EARS format
  write(root, '.kiro/specs/auth/requirements.md', `# Auth Requirements
## Requirement 1
1.1. WHEN a user enters an expired token, THE SYSTEM SHALL return HTTP 401.
1.2. IF login fails 5 times consecutively, THE SYSTEM SHALL lock the account for 15 minutes.
`);
  const kiro = json(root, ['spec', 'import', '.kiro/specs/auth/requirements.md', '--force']);
  assert.equal(kiro.format, 'kiro');
  assert.deepEqual(kiro.criteria.map(c => c.id), ['REQ-1-1', 'REQ-1-2']);
});

test('diff-scoped per-criterion mutation catches vacuous tests, reports surviving mutants, and passes strong suites', context => {
  const { root } = initRepo(context);

  // Seal a vacuous test that only checks return type/truthiness (passes control runs? no, let's include an equality check that doesn't exercise the changed logic).
  write(root, 'test/vacuous.test.js', `import assert from 'node:assert/strict';
import { applyDiscount } from '../src/discount.js';
assert.equal(typeof applyDiscount(100, true), 'number');
`);
  write(root, '.aigile-proof/spec.yaml', `version: 1
title: VIP discount
test_command: node {file}
criteria:
  - id: AC-1
    text: VIP customers get 20% off prices >= 100.
    tests: [test/vacuous.test.js]
`);
  run(root, ['seal', '--role', 'qa', '--model', 'model-a']);
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'Seal vacuous test');

  // Implement logic with arithmetic & threshold operators
  write(root, 'src/discount.js', `export function applyDiscount(price, isVip) {
  if (isVip && price >= 100) {
    return price - 20;
  }
  return price;
}
`);
  const beforeBytes = fs.readFileSync(path.join(root, 'src/discount.js'));
  const vacuousEvidence = json(root, ['gate', '--mutate', '--role', 'dev', '--model', 'model-b'], { expected: 1 });
  assert.equal(vacuousEvidence.decision, 'FAIL');
  assert.equal(vacuousEvidence.criteria[0].mutation.killed, 0);
  assert.ok(vacuousEvidence.criteria[0].mutation.total >= 2);
  assert.ok(vacuousEvidence.findings.some(f => f.rule === 'vacuous-tests' && f.severity === 'high'));
  // Original file must be restored byte-for-byte
  assert.deepEqual(fs.readFileSync(path.join(root, 'src/discount.js')), beforeBytes);

  // Now replace with a thorough test that kills every changed-line mutant
  write(root, 'test/vacuous.test.js', `import assert from 'node:assert/strict';
import { applyDiscount } from '../src/discount.js';
assert.equal(applyDiscount(100, true), 80);
assert.equal(applyDiscount(99, true), 99);
assert.equal(applyDiscount(100, false), 100);
`);
  run(root, ['seal', '--reseal', '--reason', 'Strengthen assertions to verify threshold and discount math', '--role', 'qa', '--model', 'model-a']);
  const strongEvidence = json(root, ['gate', '--mutate', '--role', 'dev', '--model', 'model-b'], { expected: 0 });
  assert.equal(strongEvidence.decision, 'PASS');
  assert.equal(strongEvidence.criteria[0].mutation.survived, 0);
  assert.equal(strongEvidence.criteria[0].mutation.score, 1);
  assert.deepEqual(fs.readFileSync(path.join(root, 'src/discount.js')), beforeBytes);
});

test('Ed25519 keygen, risk-ack approval, cryptographic verify, and tamper/rogue-key rejection', context => {
  const { outer, root } = initRepo(context);

  const privKey = path.join(outer, 'mark.priv.pem');
  const pubKey = path.join(root, '.aigile-proof/approvers/mark.pub');
  const roguePriv = path.join(outer, 'rogue.priv.pem');
  const roguePub = path.join(outer, 'rogue.pub');

  const generated = json(root, ['keygen', '--out', privKey, '--pub', pubKey]);
  assert.equal(generated.algorithm, 'ed25519');
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(privKey).mode & 0o777, 0o600, 'private key must be owner-only 0600');
  }
  run(root, ['keygen', '--out', roguePriv, '--pub', roguePub]);

  write(root, 'test/discount.test.js', `import assert from 'node:assert/strict';
import { applyDiscount } from '../src/discount.js';
assert.equal(applyDiscount(100, true), 80);
`);
  write(root, '.aigile-proof/spec.yaml', `version: 1
title: VIP discount
test_command: node {file}
criteria:
  - id: AC-1
    text: VIP customers get 20% off.
    tests: [test/discount.test.js]
`);
  run(root, ['seal', '--role', 'qa', '--model', 'model-a']);
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'Seal criteria and authorized approver key');

  // Reseal creates a risk finding (`resealed`) that requires explicit --ack-risks on approval
  run(root, ['seal', '--reseal', '--reason', 'Clarify spec wording', '--role', 'qa', '--model', 'model-a']);
  write(root, 'src/discount.js', 'export const applyDiscount = (price, isVip) => (isVip ? price - 20 : price);\n');

  const gateEvidence = json(root, ['gate', '--role', 'dev', '--model', 'model-b']);
  assert.equal(gateEvidence.decision, 'PASS');
  assert.ok(gateEvidence.findings.some(f => f.rule === 'resealed'));

  // 1. Approval without --ack-risks must be blocked
  const blocked = run(root, ['approve', '--by', 'Mark Gozner', '--sign-key', privKey], { expected: 1 });
  assert.match(blocked.stderr, /--ack-risks/);

  // 2. Rogue key approval fails verification against .aigile-proof/approvers/mark.pub
  run(root, ['approve', '--by', 'Rogue Agent', '--sign-key', roguePriv, '--ack-risks']);
  const rogueVerify = json(root, ['verify', '--require-signed'], { expected: 1 });
  assert.equal(rogueVerify.ok, false);
  assert.ok(rogueVerify.problems.some(p => /not in the authorized keys set/.test(p)));

  // 3. Re-run gate cleanly and sign with authorized key -> verify succeeds
  run(root, ['gate', '--role', 'dev', '--model', 'model-b']);
  const approved = json(root, ['approve', '--by', 'Mark Gozner', '--sign-key', privKey, '--ack-risks', '--note', 'Reviewed reseal and diff']);
  assert.equal(approved.signature.algorithm, 'ed25519');
  assert.equal(approved.signature.fingerprint, generated.fingerprint);
  assert.deepEqual(approved.acknowledgedRisks, ['resealed']);

  const verified = json(root, ['verify', '--require-signed'], { expected: 0 });
  assert.equal(verified.ok, true);
  assert.equal(verified.signed, true);
  assert.equal(verified.approvals[0].fingerprint, generated.fingerprint);

  // 4. Editing code after signed approval immediately invalidates verification
  write(root, 'src/discount.js', 'export const applyDiscount = (price, isVip) => (isVip ? price - 20 : price + 1);\n');
  const staleVerify = json(root, ['verify', '--require-signed'], { expected: 1 });
  assert.equal(staleVerify.ok, false);
  assert.ok(staleVerify.problems.some(p => /Working tree changed/.test(p)));
});

test('proof-delivery deterministic workflow blocks advancement without live PASS and blocks publish without Ed25519-signed approval', context => {
  const { outer, root } = initRepo(context);
  const holdoutDir = path.join(outer, 'holdout');
  fs.mkdirSync(holdoutDir, { recursive: true });
  const privKey = path.join(outer, 'mark.priv.pem');
  const pubKey = path.join(root, '.aigile-proof/approvers/mark.pub');
  run(root, ['keygen', '--out', privKey, '--pub', pubKey]);

  // Start proof-delivery deterministic workflow
  write(root, 'evidence/inputs.json', JSON.stringify({ feature: 'VIP-101' }));
  const started = JSON.parse(run(root, ['workflow', 'run', 'proof-delivery', '--inputs', 'evidence/inputs.json']).stdout);
  const runId = started.runId;
  assert.equal(started.next.step, 'spec-seal');

  // Step 1 (qa): write spec, visible + holdout tests, seal
  write(root, 'test/discount.test.js', `import assert from 'node:assert/strict';
import { applyDiscount } from '../src/discount.js';
assert.equal(applyDiscount(100, true), 80);
assert.equal(applyDiscount(50, false), 50);
`);
  write(holdoutDir, 'test/discount.holdout.test.js', `import assert from 'node:assert/strict';
import { applyDiscount } from '../src/discount.js';
assert.equal(applyDiscount(250, true), 230);
assert.equal(applyDiscount(99, true), 99);
`);
  write(root, '.aigile-proof/spec.yaml', `version: 1
title: VIP discount
test_command: node {file}
criteria:
  - id: AC-1
    text: VIP customers get 20 off prices >= 100.
    tests: [test/discount.test.js]
    holdout: [test/discount.holdout.test.js]
`);
  run(root, ['seal', '--role', 'qa', '--model', 'model-a', '--holdout', holdoutDir]);
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'Seal tests for VIP-101');

  const sealEv = write(root, 'evidence/seal-record.txt', 'sealed AC-1\n');
  write(root, 'evidence/r1.json', JSON.stringify({
    expectedRevision: 0,
    attemptId: 'spec-seal:1',
    step: 'spec-seal',
    status: 'succeeded',
    outputs: { 'seal-record': { path: 'evidence/seal-record.txt', sha256: sha256(sealEv) } },
  }));
  let status = JSON.parse(run(root, ['workflow', 'advance', runId, '--result', 'evidence/r1.json']).stdout);
  assert.equal(status.next.step, 'implement');

  // Step 2 (dev): approve scope, implement feature, advance
  write(root, 'evidence/a2.json', JSON.stringify({
    expectedRevision: status.revision,
    attemptId: 'implement:1',
    step: 'implement',
    codeSnapshot: status.next.codeSnapshot,
    scope: { repository: 'Gmark2000/sandbox', base: 'main', head: 'feat/vip-101', proposedChanges: 'Implement VIP discount', pushScope: 'none' },
  }));
  status = JSON.parse(run(root, ['workflow', 'advance', runId, '--approve', 'implement', '--result', 'evidence/a2.json']).stdout);

  write(root, 'src/discount.js', `export function applyDiscount(price, isVip) {
  if (isVip && price >= 100) {
    return price - 20;
  }
  return price;
}
`);
  status = JSON.parse(run(root, ['workflow', 'status', runId]).stdout);
  const devEv = write(root, 'evidence/change-summary.txt', 'implemented VIP discount\n');
  write(root, 'evidence/r2.json', JSON.stringify({
    expectedRevision: status.revision,
    attemptId: 'implement:1',
    step: 'implement',
    status: 'succeeded',
    codeSnapshot: status.next.codeSnapshot,
    outputs: { 'change-summary': { path: 'evidence/change-summary.txt', sha256: sha256(devEv) } },
  }));
  status = JSON.parse(run(root, ['workflow', 'advance', runId, '--result', 'evidence/r2.json']).stdout);
  assert.equal(status.next.step, 'proof-gate');
  assert.ok(status.blockers.some(b => /Proof gate blocked proof-gate/.test(b)), 'Step 3 must be blocked before proof gate runs');

  // Adversarial check 1: QA cannot lie and advance Step 3 with a fake proofDigest before gate PASS
  const fakeReport = write(root, 'evidence/proof-report.txt', 'fake pass\n');
  write(root, 'evidence/r3-fake.json', JSON.stringify({
    expectedRevision: status.revision,
    attemptId: 'proof-gate:1',
    step: 'proof-gate',
    status: 'succeeded',
    codeSnapshot: status.next.codeSnapshot,
    verdict: 'pass',
    proofDigest: '0'.repeat(64),
    outputs: { 'proof-report': { path: 'evidence/proof-report.txt', sha256: sha256(fakeReport) } },
  }));
  const blockedR3 = run(root, ['workflow', 'advance', runId, '--result', 'evidence/r3-fake.json'], { expected: 1 });
  assert.match(blockedR3.stderr, /Proof gate blocked proof-gate/);

  // Run the real proof gate with holdouts + control runs + diff-scoped mutation
  const gateRes = json(root, ['gate', '--holdout', holdoutDir, '--mutate', '--role', 'dev', '--model', 'model-b']);
  assert.equal(gateRes.decision, 'PASS');
  assert.equal(gateRes.criteria[0].mutation.score, 1);

  // Step 3 now unblocks and carries the verified proofDigest!
  status = JSON.parse(run(root, ['workflow', 'status', runId]).stdout);
  assert.deepEqual(status.blockers, []);
  assert.equal(status.next.proofState.ok, true);
  const verifiedDigest = status.next.proofState.evidenceDigest;

  write(root, 'evidence/r3.json', JSON.stringify({
    expectedRevision: status.revision,
    attemptId: 'proof-gate:1',
    step: 'proof-gate',
    status: 'succeeded',
    codeSnapshot: status.next.codeSnapshot,
    verdict: 'pass',
    proofDigest: verifiedDigest,
    outputs: { 'proof-report': { path: '.aigile-proof/evidence/latest.json', sha256: sha256(path.join(root, '.aigile-proof/evidence/latest.json')) } },
  }));
  status = JSON.parse(run(root, ['workflow', 'advance', runId, '--result', 'evidence/r3.json']).stdout);
  assert.equal(status.next.step, 'publish');
  assert.ok(status.blockers.some(b => /Ed25519-signed human approval/.test(b)), 'Step 4 publish must require Ed25519-signed human approval');

  // Adversarial check 2: Unsigned human approval is NOT enough for requireSignedProof: true
  run(root, ['approve', '--by', 'Mark Gozner']);
  status = JSON.parse(run(root, ['workflow', 'status', runId]).stdout);
  assert.ok(status.blockers.some(b => /Ed25519-signed human approval/.test(b)));

  // Real Ed25519-signed human approval unblocks Step 4!
  run(root, ['approve', '--by', 'Mark Gozner', '--sign-key', privKey, '--note', 'LGTM']);
  status = JSON.parse(run(root, ['workflow', 'status', runId]).stdout);
  assert.deepEqual(status.blockers, []);
  assert.equal(status.next.proofState.signed, true);

  write(root, 'evidence/a4.json', JSON.stringify({
    expectedRevision: status.revision,
    attemptId: 'publish:1',
    step: 'publish',
    codeSnapshot: status.next.codeSnapshot,
    scope: { repository: 'Gmark2000/sandbox', base: 'main', head: 'feat/vip-101', proposedChanges: 'Open draft PR for VIP-101', pushScope: 'branch:feat/vip-101' },
  }));
  status = JSON.parse(run(root, ['workflow', 'advance', runId, '--approve', 'publish', '--result', 'evidence/a4.json']).stdout);

  const prEv = write(root, 'evidence/pr-record.txt', 'https://github.com/Gmark2000/sandbox/pull/42\n');
  write(root, 'evidence/r4.json', JSON.stringify({
    expectedRevision: status.revision,
    attemptId: 'publish:1',
    step: 'publish',
    status: 'succeeded',
    codeSnapshot: status.next.codeSnapshot,
    verdict: 'pass',
    proofDigest: verifiedDigest,
    outputs: { 'pr-record': { path: 'evidence/pr-record.txt', sha256: sha256(prEv) } },
    publication: { url: 'https://github.com/Gmark2000/sandbox/pull/42', repository: 'Gmark2000/sandbox', base: 'main', head: 'feat/vip-101', draft: true },
  }));
  status = JSON.parse(run(root, ['workflow', 'advance', runId, '--result', 'evidence/r4.json']).stdout);
  assert.equal(status.status, 'completed');
});

test('Python diff-scoped mutation clears __pycache__ so restored source never loads stale mutant bytecode', context => {
  const py = childProcess.spawnSync('python3', ['--version'], { encoding: 'utf8' });
  if (py.status !== 0) { context.skip('python3 not available'); return; }
  const { root } = initRepo(context);
  write(root, 'src/fee.py', 'def calc_fee(amount, vip):\n    return amount\n');
  write(root, 'tests/test_fee.py', 'import unittest\nfrom src.fee import calc_fee\nclass TestFee(unittest.TestCase):\n    def test_type(self):\n        self.assertEqual(type(calc_fee(100, True)), int)\nif __name__ == "__main__":\n    unittest.main()\n');
  write(root, '.aigile-proof/spec.yaml', 'version: 1\ntitle: Py Fee\ntest_command: python3 -m unittest {files}\ncriteria:\n  - id: PY-1\n    text: Python VIP fee\n    tests: [tests/test_fee.py]\n');
  git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'base py');
  run(root, ['seal', '--role', 'qa', '--model', 'qa-py']);
  git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'seal py');

  const impl = 'def calc_fee(amount, vip):\n    if vip and amount >= 100:\n        return amount - 10\n    return amount\n';
  write(root, 'src/fee.py', impl);
  const vac = json(root, ['gate', '--mutate', '--role', 'dev', '--model', 'dev-py'], { expected: 1 });
  assert.equal(vac.decision, 'FAIL');
  assert.ok(vac.findings.some(f => f.rule === 'vacuous-tests'));

  write(root, 'tests/test_fee.py', 'import unittest\nfrom src.fee import calc_fee\nclass TestFee(unittest.TestCase):\n    def test_vip(self):\n        self.assertEqual(calc_fee(100, True), 90)\n        self.assertEqual(calc_fee(99, True), 99)\n        self.assertEqual(calc_fee(100, False), 100)\nif __name__ == "__main__":\n    unittest.main()\n');
  run(root, ['seal', '--reseal', '--reason', 'Strengthen Python assertions', '--role', 'qa', '--model', 'qa-py']);
  const strong = json(root, ['gate', '--mutate', '--role', 'dev', '--model', 'dev-py'], { expected: 0 });
  assert.equal(strong.decision, 'PASS');
  assert.equal(strong.criteria[0].mutation.score, 1);
  assert.equal(fs.readFileSync(path.join(root, 'src/fee.py'), 'utf8'), impl);
});
