// Pack a folder of hidden tests into one text value (for a CI secret) and unpack it on the runner.
// Format: base64 of gzip of JSON { format, files: { "<relative path>": "<base64 bytes>" } }.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { insist, relativePath } from '../shared/workflow-schema.js';
import { git, insideExternal, sha256 } from './store.js';

const format = 'aigile-proof-holdout/1';
export const secretLimit = 48 * 1024;

/**
 * Where hidden examples go when nobody names a folder: in the home folder, one per project. Worktrees of
 * one repository share it. An agent on this computer could still find it; CI is the stronger place.
 */
export function defaultHoldoutDir(root) {
  const ask = option => git(root, ['rev-parse', option], { allowFail: true })?.trim();
  const common = fs.realpathSync(path.resolve(root, ask('--git-common-dir') || '.'));
  const project = path.basename(common) === '.git' ? path.dirname(common) : common;
  const name = path.basename(project).replace(/[^\w.-]+/g, '-').slice(0, 40);
  return path.join(os.homedir(), '.aigile-proof', 'holdout', `${name}-${sha256(`${project}\0${ask('--show-prefix') || ''}`).slice(0, 12)}`);
}

/** The folder with the hidden tests: the named one, or the default if it holds any of the `listed` files. */
export function resolveHoldoutDir(root, explicit, listed) {
  const value = explicit || process.env.AIGILE_PROOF_HOLDOUT_DIR;
  if (!value) {
    if (!listed.length) return null;
    const directory = defaultHoldoutDir(root);
    return fs.existsSync(directory) && listed.some(relative => insideExternal(directory, relative).exists) ? directory : null;
  }
  const directory = path.resolve(root, value);
  insist(fs.existsSync(directory) && fs.statSync(directory).isDirectory(), `The folder with the hidden tests does not exist: ${directory}`);
  return directory;
}
export const listedHoldout = spec => spec.criteria.flatMap(criterion => criterion.holdout);

function walk(directory, prefix = '') {
  const entries = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    insist(!entry.isSymbolicLink(), `Refusing symlink in the folder with the hidden tests: ${relative}`);
    if (entry.isDirectory()) entries.push(...walk(path.join(directory, entry.name), relative));
    else if (entry.isFile()) entries.push(relative);
  }
  return entries;
}

export function packHoldout(directory) {
  insist(fs.existsSync(directory) && fs.statSync(directory).isDirectory(), `Not a directory: ${directory}`);
  const files = {};
  let total = 0;
  for (const relative of walk(directory)) {
    if (relative.split('/').some(part => part === '.git' || part === '.DS_Store')) continue;
    relativePath(relative);
    const data = fs.readFileSync(path.join(directory, ...relative.split('/')));
    total += data.length;
    insist(total <= 16 * 1024 * 1024, 'The hidden tests exceed 16 MiB');
    files[relative] = data.toString('base64');
  }
  insist(Object.keys(files).length, `No files in ${directory}`);
  const text = zlib.gzipSync(Buffer.from(JSON.stringify({ format, files })), { level: 9 }).toString('base64');
  return { text, files: Object.keys(files).length, bytes: text.length };
}

export function unpackHoldout(text, directory) {
  insist(typeof text === 'string' && text.trim(), 'Packed hidden tests: the archive is empty');
  let archive;
  try { archive = JSON.parse(zlib.gunzipSync(Buffer.from(text.trim(), 'base64'), { maxOutputLength: 64 * 1024 * 1024 }).toString('utf8')); }
  catch { throw new Error('Packed hidden tests: the archive is not valid; create it with `aigile-proof holdout pack`'); }
  insist(archive && archive.format === format && archive.files && typeof archive.files === 'object', 'Packed hidden tests: the archive has an unknown format');
  fs.mkdirSync(directory, { recursive: true });
  const base = fs.realpathSync(directory);
  const written = [];
  for (const [relative, content] of Object.entries(archive.files)) {
    relativePath(relative);
    insist(typeof content === 'string', `Packed hidden tests: the archive entry is not base64: ${relative}`);
    const target = path.join(base, ...relative.split('/'));
    insist(target.startsWith(base + path.sep), `Packed hidden tests: the archive path escapes the directory: ${relative}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, Buffer.from(content, 'base64'), { flag: 'wx', mode: 0o600 });
    written.push(relative);
  }
  return { directory: base, files: written.length };
}
