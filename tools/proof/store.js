// Storage, hashing, locking, event log and git helpers for AIgile Proof.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import childProcess from 'node:child_process';
import { workspacePath } from '../shared/workflow.js';
import { relativePath, insist } from '../shared/workflow-schema.js';

export const proofDir = '.aigile-proof';
export const specFile = `${proofDir}/spec.yaml`;
export const sealFile = `${proofDir}/seal.json`;
export const eventsFile = `${proofDir}/events.jsonl`;
export const evidenceDir = `${proofDir}/evidence`;
export const sealedDir = `${proofDir}/sealed`;
const maxFile = 16 * 1024 * 1024;

export const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');

/** Stable JSON: sorted keys, undefined dropped. Used for every digest. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(item => canonical(item === undefined ? null : item)).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
export const digest = value => sha256(canonical(value));

/** Resolve a workspace-relative path, refusing traversal and symlinks. */
export function inside(root, relative) {
  relativePath(relative);
  return workspacePath(root, relative);
}

export function readInside(root, relative, limit = maxFile) {
  const filename = inside(root, relative);
  let stat;
  try { stat = fs.lstatSync(filename); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  insist(stat.isFile() && stat.size <= limit, `Expected a regular file of at most ${limit} bytes: ${relative}`);
  return fs.readFileSync(filename);
}

export function fileHash(root, relative) {
  const data = readInside(root, relative);
  return data === null ? null : sha256(data);
}

/** Resolve a path inside an external directory (the hidden tests) without leaving it. */
export function insideExternal(directory, relative) {
  relativePath(relative);
  const base = fs.realpathSync(directory);
  const filename = path.join(base, ...relative.split('/'));
  let real;
  try { real = fs.realpathSync(filename); } catch (error) { if (error.code === 'ENOENT') return { filename, exists: false }; throw error; }
  insist(real === base || real.startsWith(base + path.sep), `Hidden test path leaves its folder: ${relative}`);
  insist(fs.statSync(real).isFile(), `Hidden test is not a file: ${relative}`);
  return { filename: real, exists: true };
}

export function writeAtomic(filename, content) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  const temporary = `${filename}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, content, { flag: 'wx', mode: 0o644 });
    fs.renameSync(temporary, filename);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}

export function withLock(filename, action) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  const lock = `${filename}.lock`;
  let descriptor;
  try { descriptor = fs.openSync(lock, 'wx', 0o600); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error(`Another AIgile Proof process holds ${path.basename(lock)}. If none is running, delete ${lock}.`);
    throw error;
  }
  try { return action(); }
  finally { fs.closeSync(descriptor); fs.unlinkSync(lock); }
}

export function readEvents(root) {
  const data = readInside(root, eventsFile, 64 * 1024 * 1024);
  if (data === null) return [];
  return data.toString('utf8').split('\n').filter(Boolean).map((line, index) => {
    try { return JSON.parse(line); }
    catch { throw new Error(`${eventsFile} line ${index + 1} is not valid JSON`); }
  });
}

/** Every record must hash to its own `hash` and point at the previous record's hash. */
export function verifyEvents(events) {
  let previous = null;
  for (let index = 0; index < events.length; index++) {
    const { hash, ...body } = events[index];
    if (body.prev !== previous || body.seq !== index + 1 || digest(body) !== hash) return { ok: false, brokenAt: index + 1 };
    previous = hash;
  }
  return { ok: true, count: events.length, head: previous };
}

export function appendEvent(root, event) {
  const filename = inside(root, eventsFile);
  return withLock(filename, () => {
    const events = readEvents(root);
    const body = { ...event, at: new Date().toISOString(), seq: events.length + 1, prev: events.length ? events[events.length - 1].hash : null };
    const record = { ...body, hash: digest(body) };
    fs.appendFileSync(filename, JSON.stringify(record) + '\n');
    return record;
  });
}

export function git(root, args, { allowFail = false } = {}) {
  const result = childProcess.spawnSync('git', ['-c', 'core.quotePath=false', ...args], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    if (allowFail) return null;
    throw new Error(`git ${args.join(' ')} failed: ${result.stderr.trim()}`);
  }
  return result.stdout;
}

export function gitHead(root) {
  const head = git(root, ['rev-parse', '--verify', '-q', 'HEAD'], { allowFail: true });
  return head ? head.trim() : null;
}

/** Files the gate considers part of the change (tracked plus untracked, minus proof state). */
export function workspaceFiles(root) {
  const output = git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  return [...new Set(output.split('\0').filter(Boolean))]
    .filter(relative => relative !== proofDir && !relative.startsWith(`${proofDir}/`))
    .sort();
}

/** Content hash of the working tree, so an approval can be bound to exactly what was gated. */
export function treeHash(root) {
  const files = workspaceFiles(root);
  insist(files.length <= 100000, 'Workspace has more than 100000 files');
  const entries = [];
  for (const relative of files) {
    const filename = path.join(root, ...relative.split('/'));
    let stat;
    try { stat = fs.lstatSync(filename); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    if (stat.isSymbolicLink()) entries.push([relative, 'link', fs.readlinkSync(filename)]);
    else if (stat.isFile()) entries.push([relative, sha256(fs.readFileSync(filename))]);
  }
  return digest(entries);
}

export function readJson(root, relative) {
  const data = readInside(root, relative, 64 * 1024 * 1024);
  if (data === null) return null;
  try { return JSON.parse(data.toString('utf8')); }
  catch { throw new Error(`${relative} is not valid JSON`); }
}

export function writeJson(root, relative, value) {
  writeAtomic(inside(root, relative), JSON.stringify(value, null, 2) + '\n');
}
