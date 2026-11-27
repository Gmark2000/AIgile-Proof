// Pack a holdout directory into one text value (for a CI secret) and unpack it on the runner.
// Format: base64 of gzip of JSON { format, files: { "<relative path>": "<base64 bytes>" } }.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { insist, relativePath } from '../shared/workflow-schema.js';

const format = 'aigile-proof-holdout/1';
export const secretLimit = 48 * 1024;

function walk(directory, prefix = '') {
  const entries = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    insist(!entry.isSymbolicLink(), `Refusing symlink in holdout directory: ${relative}`);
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
    insist(total <= 16 * 1024 * 1024, 'Holdout directory exceeds 16 MiB');
    files[relative] = data.toString('base64');
  }
  insist(Object.keys(files).length, `No files in ${directory}`);
  const text = zlib.gzipSync(Buffer.from(JSON.stringify({ format, files })), { level: 9 }).toString('base64');
  return { text, files: Object.keys(files).length, bytes: text.length };
}

export function unpackHoldout(text, directory) {
  insist(typeof text === 'string' && text.trim(), 'Holdout archive is empty');
  let archive;
  try { archive = JSON.parse(zlib.gunzipSync(Buffer.from(text.trim(), 'base64'), { maxOutputLength: 64 * 1024 * 1024 }).toString('utf8')); }
  catch { throw new Error('Holdout archive is not valid; create it with `aigile-proof holdout pack <dir>`'); }
  insist(archive && archive.format === format && archive.files && typeof archive.files === 'object', 'Holdout archive has an unknown format');
  fs.mkdirSync(directory, { recursive: true });
  const base = fs.realpathSync(directory);
  const written = [];
  for (const [relative, content] of Object.entries(archive.files)) {
    relativePath(relative);
    insist(typeof content === 'string', `Holdout archive entry is not base64: ${relative}`);
    const target = path.join(base, ...relative.split('/'));
    insist(target.startsWith(base + path.sep), `Holdout archive path escapes the directory: ${relative}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, Buffer.from(content, 'base64'), { flag: 'wx', mode: 0o600 });
    written.push(relative);
  }
  return { directory: base, files: written.length };
}
