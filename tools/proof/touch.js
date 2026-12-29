// Signing with a key that never leaves the hardware and needs a person: Touch ID on a Mac, or a FIDO security key.
// OpenSSH does the signing (`ssh-keygen -Y sign`). The signature itself records that a person was present, so it can be checked anywhere.
import childProcess from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { insist } from '../shared/workflow-schema.js';

export const namespace = 'aigile-proof';
const appleProvider = '/usr/lib/ssh-keychain.dylib';
const ecdsa = 'sk-ecdsa-sha2-nistp256@openssh.com';
const ed25519 = 'sk-ssh-ed25519@openssh.com';
const personPresent = 0x01;
const sha256 = data => crypto.createHash('sha256').update(data).digest();

/** Reads the length-prefixed fields of the SSH formats and refuses anything cut off or left over. */
function reader(data) {
  let at = 0;
  const take = length => { insist(at + length <= data.length, 'cut off'); at += length; return data.subarray(at - length, at); };
  const string = () => take(take(4).readUInt32BE());
  return { take, string, text: () => string().toString('utf8'), end: () => insist(at === data.length, 'unexpected data') };
}
const field = value => { const data = Buffer.from(value); const length = Buffer.alloc(4); length.writeUInt32BE(data.length); return Buffer.concat([length, data]); };

function parseBlob(blob) {
  const input = reader(blob);
  const type = input.text();
  insist([ecdsa, ed25519].includes(type), `Not a hardware key: ${type.slice(0, 60)}`);
  if (type === ecdsa) insist(input.text() === 'nistp256', 'unknown curve');
  const point = input.string();
  insist(type === ecdsa ? point.length === 65 && point[0] === 4 : point.length === 32, 'malformed key');
  const application = input.string();
  input.end();
  const prefix = Buffer.from(type === ecdsa ? '3059301306072a8648ce3d020106082a8648ce3d030107034200' : '302a300506032b6570032100', 'hex');
  return { type, application, key: crypto.createPublicKey({ key: Buffer.concat([prefix, point]), format: 'der', type: 'spki' }) };
}

const line = /^(sk-[\w.@-]+) ([A-Za-z0-9+/]+=*)(?:\s|$)/;
/** Whether this is the public half of a hardware key in the usual one-line SSH format. */
export const isTouchPublicKey = text => line.test(text);
function publicBlob(text) {
  const match = line.exec(text);
  insist(match, 'Not a hardware key in SSH format');
  const blob = Buffer.from(match[2], 'base64');
  insist(parseBlob(blob).type === match[1], 'The key type does not match the key');
  return blob;
}
export const touchFingerprint = text => sha256(publicBlob(text)).toString('hex');

/** The public half inside an OpenSSH private key file, or null when the file is something else. */
function publicFromPrivate(text) {
  const body = /-----BEGIN OPENSSH PRIVATE KEY-----([\s\S]+?)-----END/.exec(text)?.[1];
  if (!body) return null;
  const input = reader(Buffer.from(body, 'base64'));
  insist(input.take(15).toString('latin1') === 'openssh-key-v1\0', 'not an OpenSSH key');
  for (let skipped = 0; skipped < 3; skipped++) input.string(); // cipher, kdf, kdf options
  insist(input.take(4).readUInt32BE() === 1, 'expected one key');
  return input.string();
}
export function isTouchKey(text) {
  try { const blob = publicFromPrivate(text); return Boolean(blob && parseBlob(blob)); } catch { return false; }
}

/** OpenSSH, by absolute path where the system has one, with Apple's Touch ID support on a Mac. */
function openssh(args, options) {
  const system = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32\\OpenSSH\\ssh-keygen.exe') : '/usr/bin/ssh-keygen';
  const provider = process.env.SSH_SK_PROVIDER || (process.platform === 'darwin' ? appleProvider : undefined);
  return childProcess.spawnSync(fs.existsSync(system) ? system : 'ssh-keygen', args, { ...options, env: { ...process.env, ...(provider ? { SSH_SK_PROVIDER: provider } : {}) } });
}

function askHardware(filename, message) {
  const result = openssh(['-Y', 'sign', '-n', namespace, '-f', filename], { input: message, stdio: ['pipe', 'pipe', 'inherit'], timeout: 100000 });
  insist(!result.error && result.status === 0, 'Nothing was signed: the fingerprint or touch was not confirmed.');
  return result.stdout.toString('utf8');
}

/** Signs a message. The person confirms on the sensor or the key; there is no way to do it for them in software. */
export function signWithTouch(message, filename, hardware = askHardware) {
  const blob = publicFromPrivate(fs.readFileSync(filename, 'utf8'));
  const { type } = parseBlob(blob);
  const publicKey = `${type} ${blob.toString('base64')}`;
  const record = { algorithm: type, fingerprint: touchFingerprint(publicKey), publicKey, signature: hardware(filename, message).replace(/-----[^-]+-----|\s/g, '') };
  const check = verifyTouch(message, record);
  insist(check.valid, `The hardware returned a signature that does not hold: ${check.reason}`);
  return record;
}

/** Checks an OpenSSH signature by a hardware key, including that a person was present when it was made. */
export function verifyTouch(message, record) {
  try {
    const blob = publicBlob(record.publicKey);
    const { type, application, key } = parseBlob(blob);
    insist(record.algorithm === type, 'the algorithm does not match the key');
    const outer = reader(Buffer.from(record.signature, 'base64'));
    insist(outer.take(6).toString('latin1') === 'SSHSIG' && outer.take(4).readUInt32BE() === 1, 'not an OpenSSH signature');
    insist(outer.string().equals(blob), 'it was made with another key');
    insist(outer.text() === namespace, 'it was made for another purpose');
    const reserved = outer.string();
    const hash = outer.text();
    insist(['sha256', 'sha512'].includes(hash), 'unknown hash');
    const inner = reader(outer.string());
    outer.end();
    insist(inner.text() === type, 'the signature type does not match the key');
    let signature = inner.string();
    const flags = inner.take(1);
    const counter = inner.take(4);
    inner.end();
    insist(flags[0] & personPresent, 'nobody confirmed it on the hardware');
    if (type === ecdsa) {
      const numbers = reader(signature);
      const fixed = () => { const number = numbers.string(); const short = number[0] === 0 ? number.subarray(1) : number; insist(short.length <= 32, 'malformed number'); return Buffer.concat([Buffer.alloc(32 - short.length), short]); };
      signature = Buffer.concat([fixed(), fixed()]);
      numbers.end();
    }
    const signed = Buffer.concat([Buffer.from('SSHSIG'), field(namespace), field(reserved), field(hash), field(crypto.createHash(hash).update(message).digest())]);
    const data = Buffer.concat([sha256(application), flags, counter, sha256(signed)]);
    insist(crypto.verify(type === ecdsa ? 'sha256' : null, data, type === ecdsa ? { key, dsaEncoding: 'ieee-p1363' } : key, signature), 'signature verification failed');
    return { valid: true, fingerprint: touchFingerprint(record.publicKey) };
  } catch (error) { return { valid: false, reason: error.message }; }
}

/**
 * Creates a Touch ID key in the Secure Enclave of this Mac. The private file only points to it: it is useless on another
 * computer and without the finger. Existing keys stay as they are.
 */
export function createTouchKey({ privatePath, publicPath, force = false } = {}) {
  insist(process.platform === 'darwin' && fs.existsSync(appleProvider) && fs.existsSync('/usr/sbin/sc_auth'), '--touch creates a Touch ID key and needs a Mac. With a FIDO security key, run `ssh-keygen -t ecdsa-sk -f <key>` yourself and use that key file.');
  insist(privatePath && publicPath, 'keygen requires --out <private key> and --pub <public.pub>');
  const targets = [path.resolve(privatePath), path.resolve(publicPath)];
  for (const target of targets) insist(!fs.existsSync(target) || force, `Key already exists: ${target} (use --force to overwrite)`);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aigile-proof-touch-'));
  const load = name => {
    const into = path.join(directory, name);
    fs.mkdirSync(into, { mode: 0o700 });
    const result = openssh(['-w', appleProvider, '-K', '-N', ''], { cwd: into, stdio: 'inherit' });
    const files = fs.readdirSync(into).filter(file => !file.endsWith('.pub')).map(file => path.join(into, file));
    return { ok: !result.error && result.status === 0, keys: new Map(files.filter(file => isTouchKey(fs.readFileSync(file, 'utf8'))).map(file => [publicFromPrivate(fs.readFileSync(file, 'utf8')).toString('base64'), file])) };
  };
  try {
    // The Mac hands out all its keys at once, so the new one is the one that was not there before.
    const known = childProcess.spawnSync('/usr/sbin/sc_auth', ['list-ctk-identities'], { encoding: 'utf8' });
    const some = known.status !== 0 || known.stdout.trim().split('\n').length > 1;
    console.error(`macOS now creates the key${some ? ' and reads your keys before and after' : ' and reads it back'}. When it asks for a PIN, press Enter: there is none.`);
    const earlier = some ? load('before').keys : new Map();
    const made = childProcess.spawnSync('/usr/sbin/sc_auth', ['create-ctk-identity', '-l', 'aigile-proof', '-k', 'p-256-ne', '-t', 'bio'], { stdio: 'inherit' });
    insist(!made.error && made.status === 0, 'macOS did not create the key. Is Touch ID set up on this Mac?');
    const later = load('after');
    const fresh = [...later.keys].filter(([blob]) => !earlier.has(blob));
    insist(later.ok && fresh.length === 1, 'The key was created but could not be read back, so nothing was saved. `sc_auth list-ctk-identities` shows it, and `sc_auth delete-ctk-identity -h <hash>` removes it.');
    const publicKey = `${ecdsa} ${fresh[0][0]} aigile-proof`;
    for (const target of targets) fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.rmSync(targets[0], { force: true });
    fs.writeFileSync(targets[0], fs.readFileSync(fresh[0][1]), { flag: 'wx', mode: 0o600 });
    fs.writeFileSync(targets[1], `${publicKey}\n`);
    return { algorithm: ecdsa, fingerprint: touchFingerprint(publicKey), privatePath: targets[0], publicPath: targets[1], encrypted: false, touch: true };
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
}
