// The report a person reads before approving: what was done, what is good, what needs a look.
import fs from 'node:fs';
import path from 'node:path';
import { groupFindings } from './findings.js';
import { copyable } from './gate.js';
import { digest, evidenceDir, git, inside, proofDir, readEvents, readJson, writeAtomic } from './store.js';

export const reportFile = `${proofDir}/report.md`;
/** Text an AI may have written, without line breaks, terminal codes or characters that reorder a line. */
export const clean = value => String(value).replace(/[\s\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').trimEnd();
const shorten = (value, limit) => { const line = clean(value).trim(); return line.length > limit ? `${line.slice(0, limit - 1)}…` : line; };
const several = (items, limit) => items.length > limit ? [...items.slice(0, limit), `and ${items.length - limit} more`] : items;
const count = (number, one, many = `${one}s`) => `${number} ${number === 1 ? one : many}`;

/** The main branch that this work will be merged into, or null. A remote branch comes first: local ones are easy to move. */
export function trunk(root, { remoteOnly = false } = {}) {
  // Only `origin`: a second remote is easy to add.
  const head = git(root, ['symbolic-ref', '-q', 'refs/remotes/origin/HEAD'], { allowFail: true })?.trim();
  const names = [...(head ? [head] : []), 'refs/remotes/origin/main', 'refs/remotes/origin/master', ...(remoteOnly ? [] : ['refs/heads/main', 'refs/heads/master'])];
  return names.find(name => git(root, ['rev-parse', '--verify', '-q', `${name}^{commit}`], { allowFail: true })) || null;
}

/** Where the whole change starts: where it left the main branch, or where the checks were locked if that is earlier. */
export function changeStart(root, sealBase, options) {
  const main = trunk(root, options);
  const left = main && git(root, ['merge-base', 'HEAD', main], { allowFail: true })?.trim();
  const name = main?.replace(/^refs\/(?:remotes|heads)\//, '');
  if (!left) return { commit: sealBase, name: null };
  if (!sealBase || git(root, ['merge-base', '--is-ancestor', left, sealBase], { allowFail: true }) !== null) return { commit: left, name };
  return { commit: sealBase, name: null };
}

/** Files and lines changed since `base`. `lines` is null when it cannot be known. A long line counts once per 120 characters, so one huge line is not small. */
export function changeSize(root, base) {
  const weigh = rows => rows.reduce((sum, row) => sum + Math.max(1, Math.ceil(row.length / 120)), 0);
  const outside = ['--', '.', `:(exclude)${proofDir}`];
  const files = [];
  let lines = base ? 0 : null;
  const add = (name, number) => { files.push(name); lines = lines === null || !Number.isFinite(number) ? null : lines + number; };
  const tracked = base ? git(root, ['diff', '--numstat', '--no-renames', '-z', base, ...outside], { allowFail: true }) : null;
  if (tracked === null) lines = null;
  for (const row of (tracked || '').split('\0').filter(Boolean)) {
    const [added, removed, ...name] = row.split('\t');
    const file = name.join('\t');
    const patch = /^\d+$/.test(added + removed) ? git(root, ['diff', '--no-renames', '--no-ext-diff', '--no-textconv', '-U0', base, '--', `:(literal)${file}`], { allowFail: true }) : null;
    const body = patch?.split('\n');
    // Skip the header: changed lines start after the first @@.
    add(file, body ? weigh(body.slice(Math.max(0, body.findIndex(row => row.startsWith('@@')))).filter(row => /^[+-]/.test(row)).map(row => row.slice(1))) : NaN);
  }
  for (const name of git(root, ['ls-files', '-z', '--others', '--exclude-standard', ...outside]).split('\0').filter(Boolean)) {
    const stat = fs.lstatSync(path.join(root, name), { throwIfNoEntry: false });
    add(name, stat?.isFile() && stat.size < 1024 * 1024 ? weigh(fs.readFileSync(path.join(root, name), 'utf8').replace(/\n$/, '').split('\n')) : NaN);
  }
  return { files: files.sort(), lines };
}

/** The person or rule that approved exactly this evidence, or null. */
export function approvalFor(root, evidenceDigest) {
  return readEvents(root).findLast(event => ['approve', 'auto-approve'].includes(event.type) && event.evidence === evidenceDigest) || null;
}

export function describeApproval(event) {
  return event.type === 'approve' ? `Approved by ${event.by.human}` : `Approved automatically: ${event.by.setBy} signed the checks (rule: ${event.rule})`;
}

/** Shown first, so that a pass without hidden examples never looks like a full proof. */
export const weakPass = 'copied answers could pass too';

export function buildReport(root, evidence, { summary, signed = false } = {}) {
  const { criteria, findings } = evidence;
  const ids = list => list.map(item => item.id).join(', ');
  const start = changeStart(root, evidence.git.base);
  const size = changeSize(root, start.commit);
  const passed = criteria.filter(item => item.status === 'passed');
  const good = [];
  const look = [];
  const open = criteria.filter(item => item.status === 'passed' && !item.holdout && item.risk !== 'low');
  if (open.length) look.push(`No hidden examples for ${ids(open)}: answers copied from the visible examples could pass`);
  if (passed.length) good.push(`${passed.length} of ${count(criteria.length, 'criterion', 'criteria')} ${passed.every(item => item.holdout?.passed) ? 'proven by running the code' : 'passed the checks when the code ran'}`);
  const hidden = criteria.filter(item => item.holdout?.passed);
  if (hidden.length) good.push(`Hidden examples passed too (${ids(hidden)})`);
  const serious = findings.filter(item => item.severity !== 'info');
  if (!serious.length && criteria.every(item => item.holdout?.passed)) good.push('No known signs of cheating');
  if (!findings.some(item => /^(?:sealed-test-edited|resealed)/.test(item.rule)) && !criteria.some(item => ['tampered', 'stale', 'unsealed'].includes(item.status))) good.push('The sealed tests were not changed');
  for (const item of criteria.filter(entry => entry.status !== 'passed')) look.push(`${item.id} is not proven (${item.status})`);
  const place = item => item.file ? ` (${item.file}${item.line ? `:${item.line}` : ''})` : '';
  for (const [title, items] of groupFindings(serious)) {
    // Several rules often see the same copied answers. One line names them all, so other points keep their place.
    if (/copied/.test(title) && items.length > 1) look.push(`${title}, ${items.length} signs. The first: ${shorten(items[0].message, 160)}${place(items[0])}`);
    else for (const item of items) look.push(`${shorten(item.message, 160)}${place(item)}`);
  }
  const { sealedBy = {} } = evidence.seal;
  const differs = ['model', 'actor'].some(key => sealedBy[key] && evidence.runner[key] && sealedBy[key] !== evidence.runner[key]);
  if (hidden.length && !signed && !differs) look.push('It is not known who wrote the hidden examples. If the AI that wrote the code did, they were not hidden from it');
  const early = findings.filter(item => item.rule === 'passed-before-change').map(item => item.criterion);
  if (early.length) look.push(`${early.join(', ')} already passed before this change`);
  return { decision: evidence.decision, weak: copyable(evidence), summary: summary ? shorten(summary, 300) : null, done: criteria.map(item => ({ id: item.id, text: shorten(item.text, 160), passed: item.status === 'passed' })), files: size.files, lines: size.lines, since: start.name || start.commit?.slice(0, 10) || null, good, look };
}

export function renderReport(report, approval = null) {
  const title = approval ? describeApproval(approval) : { PASS: `Ready for your approval${report.weak.length ? `, but ${weakPass}` : ''}`, FAIL: 'Not ready: the gate failed', INCOMPLETE: 'Not ready: the hidden checks did not run' }[report.decision];
  return [title, '',
    ...(report.summary ? ['The AI says', `  ${report.summary}`, ''] : []),
    'What was done', ...several(report.done.map(item => `${item.passed ? '✓' : '✗'} ${item.text} (${item.id})`), 8).map(item => `  ${item}`),
    `  ${count(report.files.length, 'file')} changed${report.lines === null ? '' : `, ${count(report.lines, 'line')}`}${report.since ? ` since ${report.since}` : ''}${report.files.length ? `: ${several(report.files.map(clean), 5).join(', ')}` : ''}`, '',
    ...(report.good.length ? ['What is good', ...report.good.map(item => `  ✓ ${item}`), ''] : []),
    'What to look at', ...(report.look.length ? several(report.look, 6).map(item => `  ! ${item}`) : ['  Nothing special']),
  ].join('\n');
}

/** Writes the report next to the proof state and returns it. */
export function writeReport(root, options) {
  const evidence = readJson(root, `${evidenceDir}/latest.json`);
  if (!evidence) return null;
  const approval = approvalFor(root, digest(evidence));
  const report = buildReport(root, evidence, options);
  const text = renderReport(report, approval);
  writeAtomic(inside(root, reportFile), `${text.replace(/^(\S.*)$/gm, (line, _, at) => `${at ? '##' : '#'} ${line}\n`).replace(/^ {2}(?=\S)/gm, '- ')}\n`);
  return { report, text };
}
