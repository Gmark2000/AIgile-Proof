import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { currentRule, openKey, setRule } from '../proof/approval.js';
import { approve } from '../proof/gate.js';
import { publicKeyFingerprint, signApproval, signWith, verifyApprovalSignature } from '../proof/sign.js';
import { readEvents } from '../proof/store.js';
import { isTouchKey, signWithTouch, verifyTouch } from '../proof/touch.js';

const cli = process.env.AIGILE_PROOF_TEST_CLI || fileURLToPath(new URL('../cli.js', import.meta.url));
const agentKeys = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CODEX_SANDBOX', 'CODEX_SANDBOX_NETWORK_DISABLED'];
const sha256 = data => crypto.createHash('sha256').update(data).digest();
const field = value => { const data = Buffer.from(value); const length = Buffer.alloc(4); length.writeUInt32BE(data.length); return Buffer.concat([length, data]); };
const number = bytes => { let at = 0; while (at < bytes.length - 1 && !bytes[at]) at++; const short = bytes.subarray(at); return field(short[0] & 0x80 ? Buffer.concat([Buffer.alloc(1), short]) : short); };

/** A security key in software: the same formats as the hardware, with a flag for "a person was there". */
function device(directory, kind = 'ecdsa') {
  const curve = kind === 'ecdsa';
  const type = curve ? 'sk-ecdsa-sha2-nistp256@openssh.com' : 'sk-ssh-ed25519@openssh.com';
  const { privateKey, publicKey } = curve ? crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }) : crypto.generateKeyPairSync('ed25519');
  const point = publicKey.export({ type: 'spki', format: 'der' }).subarray(curve ? -65 : -32);
  const blob = Buffer.concat([field(type), ...(curve ? [field('nistp256')] : []), field(point), field('ssh:')]);
  const file = path.join(directory, `${kind}-${crypto.randomUUID()}`);
  const one = Buffer.from([0, 0, 0, 1]);
  const body = Buffer.concat([Buffer.from('openssh-key-v1\0'), field('none'), field('none'), field(''), one, field(blob), field('handle')]);
  fs.writeFileSync(file, `-----BEGIN OPENSSH PRIVATE KEY-----\n${body.toString('base64').replace(/.{70}/g, '$&\n')}\n-----END OPENSSH PRIVATE KEY-----\n`);
  const sign = ({ flags = 1, namespace = 'aigile-proof', keyBlob = blob } = {}) => (filename, message) => {
    assert.equal(filename, file);
    const counter = Buffer.from([0, 0, 0, 7]);
    const signed = Buffer.concat([Buffer.from('SSHSIG'), field(namespace), field(''), field('sha512'), field(crypto.createHash('sha512').update(message).digest())]);
    const data = Buffer.concat([sha256('ssh:'), Buffer.from([flags]), counter, sha256(signed)]);
    const raw = curve ? crypto.sign('sha256', data, { key: privateKey, dsaEncoding: 'ieee-p1363' }) : crypto.sign(null, data, privateKey);
    const signature = Buffer.concat([field(type), field(curve ? Buffer.concat([number(raw.subarray(0, 32)), number(raw.subarray(32))]) : raw), Buffer.from([flags]), counter]);
    const whole = Buffer.concat([Buffer.from('SSHSIG'), one, field(keyBlob), field(namespace), field(''), field('sha512'), field(signature)]);
    return `-----BEGIN SSH SIGNATURE-----\n${whole.toString('base64').replace(/.{70}/g, '$&\n')}\n-----END SSH SIGNATURE-----\n`;
  };
  return { file, sign, publicKey: `${type} ${blob.toString('base64')} ada\n` };
}
function temporary(context) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aigile touch '));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}
/** Runs without the variables of an AI session, as a person would. */
async function asPerson(action) {
  const saved = Object.fromEntries(agentKeys.map(name => [name, process.env[name]]));
  for (const name of agentKeys) delete process.env[name];
  try { return await action(); } finally { for (const [name, value] of Object.entries(saved)) if (value !== undefined) process.env[name] = value; }
}

for (const kind of ['ecdsa', 'ed25519']) test(`a ${kind} hardware signature holds only for its message, key, purpose and a present person`, context => {
  const directory = temporary(context);
  const { file, sign, publicKey } = device(directory, kind);
  assert.ok(isTouchKey(fs.readFileSync(file, 'utf8')));
  const message = Buffer.from('payload');
  // Repeat: numbers in ECDSA signatures vary in length.
  for (let count = 0; count < 40; count++) assert.equal(signWithTouch(message, file, sign()).algorithm.startsWith('sk-'), true);
  const record = signWithTouch(message, file, sign());
  assert.equal(record.fingerprint, publicKeyFingerprint(publicKey));
  assert.deepEqual(verifyTouch(message, record), { valid: true, fingerprint: record.fingerprint });
  assert.match(verifyTouch(Buffer.from('other'), record).reason, /verification failed/);
  assert.match(verifyTouch(message, { ...record, publicKey: device(directory, kind).publicKey }).reason, /another key/);
  assert.throws(() => signWithTouch(message, file, sign({ flags: 0 })), /nobody confirmed/);
  assert.throws(() => signWithTouch(message, file, sign({ flags: 4 })), /nobody confirmed/);
  assert.throws(() => signWithTouch(message, file, sign({ namespace: 'git' })), /another purpose/);

  // Every single changed byte must break it, the "person present" flag included.
  const bytes = Buffer.from(record.signature, 'base64');
  for (let at = 0; at < bytes.length; at++) {
    const changed = Buffer.from(bytes); changed[at] ^= 1;
    assert.equal(verifyTouch(message, { ...record, signature: changed.toString('base64') }).valid, false, `byte ${at}`);
  }
  for (const signature of ['', 'AAAA', bytes.subarray(0, 40).toString('base64'), Buffer.concat([bytes, Buffer.alloc(1)]).toString('base64')]) assert.equal(verifyTouch(message, { ...record, signature }).valid, false);
});

test('OpenSSH itself accepts the format these tests use', context => {
  const directory = temporary(context);
  if (!/check-novalidate/.test(spawnSync('ssh-keygen', ['-?'], { encoding: 'utf8' }).stderr || '')) return context.skip('no ssh-keygen with signature support');
  for (const kind of ['ecdsa', 'ed25519']) {
    const { file, sign } = device(directory, kind);
    fs.writeFileSync(path.join(directory, 'sig'), sign()(file, Buffer.from('payload')));
    const check = input => spawnSync('ssh-keygen', ['-Y', 'check-novalidate', '-n', 'aigile-proof', '-s', path.join(directory, 'sig')], { input, encoding: 'utf8' });
    const good = check('payload');
    assert.equal(good.status, 0, good.stderr);
    assert.notEqual(check('other').status, 0);
  }
});

test('an ordinary SSH key is refused, and a key that needs a touch cannot be used without a person', async context => {
  const directory = temporary(context);
  const plain = path.join(directory, 'plain');
  if (spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', plain]).status === 0) {
    assert.equal(isTouchKey(fs.readFileSync(plain, 'utf8')), false);
    assert.throws(() => signApproval({}, fs.readFileSync(plain, 'utf8')), /ordinary SSH key/);
    assert.throws(() => publicKeyFingerprint(fs.readFileSync(`${plain}.pub`, 'utf8')));
  }
  const { file } = device(directory);
  await assert.rejects(openKey(directory, file, undefined, { terminal: false }), /own terminal/);
  const result = spawnSync(process.execPath, [cli, 'keygen', '--touch', '--out', path.join(directory, 'k'), '--pub', path.join(directory, 'k.pub')], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /A person must create/);
});

test('a fingerprint signs the checks and high-risk approvals from start to end', async context => {
  const base = temporary(context);
  const root = path.join(base, 'repo');
  const hidden = path.join(base, 'hidden');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.mkdirSync(path.join(root, '.aigile-proof/approvers'), { recursive: true });
  fs.mkdirSync(hidden);
  const { file, sign, publicKey } = device(base);
  const other = device(base);
  fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
  fs.writeFileSync(path.join(root, '.aigile-proof/approvers/ada.pub'), publicKey);
  const git = (...args) => assert.equal(spawnSync('git', args, { cwd: root }).status, 0, args.join(' '));
  for (const args of [['init', '-q', '-b', 'main'], ['config', 'user.name', 'Ada Person'], ['config', 'user.email', 'ada@example.com'], ['add', '-A'], ['commit', '-qm', 'Start'], ['init', '-q', '--bare', '-b', 'main', path.join(base, 'o.git')], ['remote', 'add', 'origin', path.join(base, 'o.git')], ['push', '-q', 'origin', 'main']]) git(...args);
  const env = { ...process.env, AIGILE_PROOF_HOLDOUT_DIR: hidden };
  for (const name of [...agentKeys, 'CI']) delete env[name];
  const run = (args, expected = 0) => { const result = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8', env }); assert.equal(result.status, expected, result.stdout + result.stderr); return result.stdout + result.stderr; };
  const add = (risk, reseal = []) => { run(['add', `add() sums ${risk}`, '--target', 'src/add.js#add', '--example', '1, 2 => 3', '--hidden', '5, 5 => 10', '--holdout', hidden, '--risk', risk]); run(['seal', ...reseal]); };
  add('normal');
  fs.writeFileSync(path.join(root, 'src/add.js'), 'export const add = (a, b) => a + b;\n');

  const options = { signKey: file, holdout: hidden };
  const person = hardware => asPerson(() => setRule(root, 'small', options, { log: () => {}, terminal: true, hardware }));
  await assert.rejects(person(() => { throw new Error('Nothing was signed'); }), /Nothing was signed/);
  await assert.rejects(person(sign({ flags: 0 })), /nobody confirmed/);
  await assert.rejects(asPerson(() => setRule(root, 'small', { ...options, signKey: other.file }, { log: () => {}, terminal: true, hardware: other.sign() })), /not in \.aigile-proof\/approvers/);
  assert.equal(currentRule(root).rule, 'off');
  assert.equal((await person(sign())).rule, 'small');
  assert.match(run(['gate']), /Approved automatically: Ada Person signed the checks/);
  run(['verify', '--require-approval', '--allow-auto']);

  add('high', ['--reseal', '--reason', 'a high-risk outcome', '--only', 'AC-2']);
  run(['gate']);
  assert.match(run(['approve', '--by', 'Ada Person', '--sign-key', file, '--ack-risks'], 1), /own terminal/);
  await asPerson(async () => approve(root, { by: 'Ada Person', signKey: file, ackRisks: true }, { key: await openKey(root, file, undefined, { terminal: true, hardware: sign() }) }));
  assert.match(readEvents(root).at(-1).signature.algorithm, /^sk-ecdsa/);
  run(['verify', '--require-approval', '--require-signed']);
  assert.match(run(['verify', '--require-signed', '--authorized-key', (fs.writeFileSync(path.join(base, 'other.pub'), other.publicKey), path.join(base, 'other.pub'))], 1), /not in the authorized keys/);
  const payload = { a: 1 };
  const signature = signWith(payload, { pem: fs.readFileSync(file, 'utf8'), file, hardware: sign() });
  assert.equal(verifyApprovalSignature(payload, signature).valid, true);
  assert.equal(verifyApprovalSignature({ a: 2 }, signature).valid, false);
});
