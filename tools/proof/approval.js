// Who may approve: a person in a terminal, a person in a window that an AI opened, or checks that a person signed.
import childProcess from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { insist } from '../shared/workflow-schema.js';
import { isExamplesFile } from './examples.js';
import { agentSession, approvable, approve } from './gate.js';
import { listedHoldout, resolveHoldoutDir } from './holdout.js';
import { buildReport, changeSize, changeStart, clean, renderReport, trunk } from './report.js';
import { approversDir, isEncryptedKey, isTouchKey, loadAuthorizedFingerprints, publicKeyFingerprint, readPrivateKey, signWith, verifyApprovalSignature } from './sign.js';
import { loadSpec } from './spec.js';
import { appendEvent, digest, evidenceDir, git, insideExternal, readEvents, readInside, readJson, sealFile, sha256, verifyEvents } from './store.js';

export const autoRules = {
  off: 'A person approves every change.',
  small: 'Small, clean changes that pass the checks you signed are approved automatically. A person approves the rest.',
  all: 'Clean changes of any size that pass the checks you signed are approved automatically. A person approves the rest.',
};
const smallFiles = 5;
const smallLines = 100;
// Only ordinary source, style and documentation files can go through without a person. Everything else is
// unknown or can change how the project is built, shipped, configured or guarded.
const ordinary = /\.(?:[cm]?[jt]sx?|vue|svelte|css|scss|less|html|py|rb|go|rs|java|kt|scala|swift|c|h|cc|cpp|hpp|cs|fs|php|dart|lua|ex|hs|ml|clj|r|jl|md|rst|examples\.yaml)$/i;
const guarded = /(?:^|\/)(?:\.|migrations?\/|(?:claude|agents|gemini|skill)\.md$|(?:setup|conftest|noxfile|fabfile|manage|sitecustomize|usercustomize)\.py$|build\.rs$|(?:gulpfile|gruntfile|webpack|rollup|vite|jest|babel|eslint|karma)[^/]*\.[cm]?[jt]s$|[^/]*\.(?:config|conf|setup)\.[cm]?[jt]sx?$)/i;
export const needsLook = name => guarded.test(name) || !ordinary.test(name);

export const gitName = root => git(root, ['config', 'user.name'], { allowFail: true })?.trim() || undefined;

/** Keys on the remote main branch. A key that this change adds does not count, so an AI cannot bring its own. */
function trunkKeys(root) {
  const main = trunk(root, { remoteOnly: true });
  if (!main) return null;
  const names = (git(root, ['ls-tree', '--name-only', '-z', main, `${approversDir}/`], { allowFail: true }) || '').split('\0').filter(name => /\.(?:pub|pem)$/.test(name));
  const keys = new Set();
  for (const name of names) try { keys.add(publicKeyFingerprint(git(root, ['show', `${main}:${name}`]))); } catch { /* not a public key */ }
  return keys;
}

/** What the person signs: the rule and exactly these sealed tests. Changing or adding a check ends it. */
const rulePayload = ({ rule, seal, human }) => ({ type: 'aigile-proof-auto-v1', rule, seal, human });

/** The rule for the checks that are locked now. `ended` says why an earlier choice does not apply. */
export function currentRule(root, { authorizedKey } = {}) {
  const off = ended => ({ rule: 'off', ...(ended ? { ended } : {}) });
  const events = readEvents(root);
  if (!verifyEvents(events).ok) return off();
  const event = events.findLast(item => item.type === 'auto-rule');
  if (!event || event.rule === 'off' || !Object.hasOwn(autoRules, event.rule)) return off();
  const sealed = readJson(root, sealFile);
  if (!sealed || event.seal !== digest(sealed)) return off('the sealed tests changed after you signed them');
  const keys = authorizedKey ? loadAuthorizedFingerprints(root, authorizedKey) : trunkKeys(root);
  if (!keys?.size) return off(`the remote main branch has no key in ${approversDir}`);
  const check = verifyApprovalSignature(rulePayload({ rule: event.rule, seal: event.seal, human: event.by?.human }), event.signature, keys);
  return check.valid ? { rule: event.rule, setBy: event.by.human, at: event.at } : off(`the rule has no valid signature (${check.reason})`);
}

/** Whether a person signed the checks that are locked now, and so has seen the hidden ones. */
export const checksSigned = root => currentRule(root).rule !== 'off';

/** Why a person must look at this evidence, or null when the rule covers it. */
export function needsPerson(root, evidence, rule) {
  if (rule === 'off') return 'automatic approval is off';
  if (evidence.decision !== 'PASS') return 'the gate did not pass';
  if (evidence.seal.digest !== digest(readJson(root, sealFile))) return 'the sealed tests changed after the gate ran';
  const high = evidence.criteria.filter(item => item.risk === 'high').map(item => item.id);
  if (high.length) return `${high.join(', ')} is high risk`;
  const warning = evidence.findings.find(item => item.severity !== 'info');
  if (warning) return `the gate has a warning (${warning.rule})`;
  const early = evidence.findings.find(item => item.rule === 'passed-before-change');
  if (early) return `${early.criterion} already passed before the change, so it proves little`;
  // Without hidden examples, answers copied from the visible ones could pass. The risk level does not matter: an AI may have set it.
  const open = evidence.criteria.filter(item => !item.holdout?.passed).map(item => item.id);
  if (open.length) return `no hidden examples passed for ${open.join(', ')}`;
  // Count from the main branch, so work committed before the checks were locked is not left out.
  if (!trunk(root, { remoteOnly: true })) return 'there is no remote main branch to compare with';
  const { files, lines } = changeSize(root, changeStart(root, evidence.git.base, { remoteOnly: true }).commit);
  const look = files.find(needsLook);
  if (look) return `it changes ${clean(look)}`;
  if (lines === null) return 'its size is not known';
  return rule === 'all' || (files.length <= smallFiles && lines <= smallLines) ? null : `it is not small (${files.length} files, ${lines} lines; the limit is ${smallFiles} and ${smallLines})`;
}

/** Applies the signed rule to a fresh PASS. Recorded as its own event type, never as a human approval. */
export function autoApprove(root) {
  const { rule, setBy, ended } = currentRule(root);
  if (rule === 'off') return { approved: false, reason: ended || null };
  const { evidence, evidenceDigest } = approvable(root);
  const reason = needsPerson(root, evidence, rule);
  if (reason) return { approved: false, reason };
  appendEvent(root, { type: 'auto-approve', evidence: evidenceDigest, rule, by: { setBy } });
  return { approved: true, reason: null, rule, setBy };
}

/** Checks an automatic approval again from the signature up. The log entry alone proves nothing. */
export function autoApprovalHolds(root, options = {}) {
  const evidence = readJson(root, `${evidenceDir}/latest.json`);
  if (!evidence) return false;
  const evidenceDigest = digest(evidence);
  if (!readEvents(root).some(event => event.type === 'auto-approve' && event.evidence === evidenceDigest)) return false;
  const { rule } = currentRule(root, options);
  return rule !== 'off' && needsPerson(root, evidence, rule) === null;
}

function run(command, args, options = {}) {
  const result = childProcess.spawnSync(command, args, { encoding: 'utf8', windowsHide: false, ...options });
  return result.error ? { status: null, stdout: '' } : result;
}

/**
 * A native window. System programs are called by absolute path and the text is passed as data.
 * "Not yet" is the default button. Returns approved, declined, timeout or unavailable.
 */
export function systemWindow({ title, text, yes, seconds }) {
  if (process.env.CI || process.env.SSH_CONNECTION) return 'unavailable';
  if (process.platform === 'darwin') {
    const script = ['on run argv', 'activate', 'set answer to display dialog (item 1 of argv) with title (item 2 of argv) buttons {"Not yet", (item 3 of argv)} default button "Not yet" giving up after (item 4 of argv as integer)', 'if gave up of answer then return "timeout"', 'if button returned of answer is (item 3 of argv) then return "approved"', 'return "declined"', 'end run'];
    const { status, stdout } = run('/usr/bin/osascript', [...script.flatMap(line => ['-e', line]), text, title, yes, String(seconds)]);
    return status === 0 ? stdout.trim() : 'unavailable';
  }
  if (process.platform === 'win32') {
    const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    // 4 yes/no, 48 warning icon, 256 "No" is the default, 4096 stay on top
    const flags = 4 + 48 + 256 + 4096;
    const script = `$i = [Console]::In.ReadToEnd() | ConvertFrom-Json; $r = (New-Object -ComObject WScript.Shell).Popup($i.text, $i.seconds, $i.title, ${flags}); exit ($r + 10)`;
    const { status } = run(shell, ['-NoProfile', '-NonInteractive', '-Command', script], { input: JSON.stringify({ title, text: `${text}\n\nYes = ${yes}, No = Not yet`, seconds }) });
    return { 16: 'approved', 17: 'declined', 9: 'timeout' }[status] || 'unavailable';
  }
  if ((process.env.DISPLAY || process.env.WAYLAND_DISPLAY) && fs.existsSync('/usr/bin/zenity')) {
    const { status } = run('/usr/bin/zenity', ['--question', '--no-markup', '--default-cancel', '--width=560', `--title=${title}`, `--text=${text}`, `--ok-label=${yes}`, '--cancel-label=Not yet', `--timeout=${seconds}`]);
    return { 0: 'approved', 1: 'declined', 5: 'timeout' }[status] || 'unavailable';
  }
  return 'unavailable';
}

/** Asks for a passphrase without showing it. Null when the person cancels. */
export async function askSecret(question) {
  insist(process.stdin.isTTY, 'This key has a passphrase. A person must run this command in their own terminal.');
  process.stdout.write(question);
  const lines = createInterface({ input: process.stdin, output: new Writable({ write: (chunk, encoding, done) => done() }), terminal: true });
  const answer = await answerTo(lines, '');
  process.stdout.write('\n');
  return answer;
}

/** One answer, or null when the person presses Ctrl+C or Ctrl+D. */
async function answerTo(lines, question) {
  const closed = new Promise(resolve => lines.once('close', () => resolve(null)));
  try { return await Promise.race([lines.question(question), closed]); }
  finally { lines.close(); }
}

/** The private key of a person. Its passphrase is asked for, never taken from an option or a variable. A hardware key asks for the finger itself. */
export async function openKey(root, filename, ask = askSecret, { hardware, terminal = Boolean(process.stdin.isTTY) } = {}) {
  const pem = readPrivateKey(root, filename);
  if (isTouchKey(pem)) {
    insist(terminal, 'This key needs your touch. A person must run this command in their own terminal.');
    console.error('Confirm with your fingerprint, or touch your security key. Ctrl+C cancels.');
    return { pem, file: path.resolve(root, filename), hardware };
  }
  if (!isEncryptedKey(pem)) return { pem };
  const passphrase = await ask('Passphrase of your key: ');
  insist(passphrase !== null, 'Cancelled.');
  return { pem, passphrase };
}

const ownTerminal = command => `Ask the person to run this in their own terminal: npx aigile-proof ${command}`;
const unanswered = (answer, command) => ({ approved: false, reason: { declined: 'The person chose "Not yet". Ask what they want changed.', timeout: `Nobody answered. ${ownTerminal(command)}`, unavailable: `No window can be shown here. ${ownTerminal(command)}` }[answer] || 'No answer.' });

/** `approve --ask`: any caller may open the window, only the person in front of it can answer. */
export function askInWindow(root, options = {}, window = systemWindow) {
  const { evidence, evidenceDigest, risks, highRisk } = approvable(root);
  if (highRisk.length) return { approved: false, reason: `${highRisk.join(', ')} is high risk and needs a signed approval. ${ownTerminal('approve --sign-key <key>')}` };
  const name = gitName(root);
  if (!name) return { approved: false, reason: `Git does not know the person's name. ${ownTerminal('approve --by "<name>"')}` };
  const text = `${renderReport(buildReport(root, evidence, { ...options, signed: checksSigned(root) }))}\n\nApprove as ${name}?`;
  const answer = window({ title: 'AIgile Proof', text, yes: risks.length ? 'Approve anyway' : 'Approve', seconds: 100 });
  if (answer !== 'approved') return unanswered(answer, 'approve');
  return { approved: true, ...approve(root, { by: name, ackRisks: true }, { via: 'window', shown: evidenceDigest }) };
}

/** `approve` typed by a person: the report, then one question. */
export async function askInTerminal(root, options = {}) {
  insist(!agentSession().length, 'An AI cannot approve. Run `npx aigile-proof approve --ask` to ask the person in a window.');
  const { evidence, evidenceDigest, risks, highRisk } = approvable(root);
  insist(!highRisk.length || options.signKey, `${highRisk.join(', ')} is high risk and needs a signed approval: npx aigile-proof approve --sign-key <key>. Create a key with \`npx aigile-proof help keygen\`.`);
  const by = options.by || gitName(root);
  insist(by, 'Approval needs a name: add --by "<your name>"');
  console.log(`${renderReport(buildReport(root, evidence, { ...options, signed: checksSigned(root) }))}\n`);
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await answerTo(lines, `Approve${risks.length ? ' despite the points above' : ''} as ${by}? [y/N] `);
  if (!/^y(?:es)?$/i.test(answer?.trim() || '')) return { approved: false, reason: `${answer === null ? '\n' : ''}Not approved.` };
  return { approved: true, ...approve(root, { ...options, by, ackRisks: true }, { shown: evidenceDigest, ...(options.signKey ? { key: await openKey(root, options.signKey) } : {}) }) };
}

/** The checks as the person signs them, hidden ones included. Refuses files that differ from the locked ones. */
function describeChecks(root, spec, sealed, holdoutDir) {
  const lines = [];
  for (const criterion of spec.criteria) {
    lines.push(`${criterion.id}  ${clean(criterion.text)}`);
    const entry = sealed.criteria[criterion.id];
    for (const [kind, tests, read] of [['Visible', entry.tests, name => readInside(root, name)], ['Hidden', entry.holdout, name => fs.readFileSync(insideExternal(holdoutDir, name).filename)]]) for (const test of tests) {
      const data = read(test.path);
      insist(data && sha256(data) === test.sha256, `${test.path} is not the version that was sealed.`);
      lines.push(`  ${kind}: ${clean(test.path)}`);
      const text = data.toString('utf8').split('\n').filter(line => line.trim() && !line.trim().startsWith('#'));
      lines.push(...(isExamplesFile(test.path) ? text : ['(test code: read the file before you sign)']).map(line => `    ${clean(line)}`));
    }
  }
  return lines.join('\n');
}

/**
 * Switches automatic approval. Off needs nobody's permission. On needs a person who reads the sealed tests and
 * signs them with a passphrase or a fingerprint, using a key that is already on the remote main branch.
 */
export async function setRule(root, rule, options = {}, { ask = askSecret, log = console.log, ...touch } = {}) {
  insist(Object.hasOwn(autoRules, rule), `--auto takes ${Object.keys(autoRules).join(', ')}`);
  insist(verifyEvents(readEvents(root)).ok, 'The event log is broken; the rule was not changed.');
  const human = options.by?.trim() || gitName(root);
  if (rule === 'off') {
    appendEvent(root, { type: 'auto-rule', rule, by: { human: human || 'unknown' } });
    return { approved: true, rule };
  }
  const command = `npx aigile-proof approve --auto ${rule} --sign-key <key>`;
  insist(!options.ask && !agentSession().length, `An AI cannot switch this on, not even by asking in a window. A person runs this in their own terminal: ${command}`);
  insist(human, 'This needs a name: add --by "<your name>"');
  const spec = loadSpec(root);
  const sealed = readJson(root, sealFile);
  insist(sealed && sealed.spec.digest === digest(spec), 'Seal first: npx aigile-proof seal. You sign exactly those tests.');
  const open = spec.criteria.filter(item => !item.holdout.length).map(item => item.id);
  insist(!open.length, `${open.join(', ')} has no hidden examples, so answers copied from the visible ones could pass. Add some with --hidden, then seal again.`);
  insist(options.signKey, `Sign the checks with your key: ${command}. See \`npx aigile-proof help keygen\`.`);
  const holdoutDir = resolveHoldoutDir(root, options.holdout, listedHoldout(spec));
  insist(holdoutDir, 'You sign the hidden examples too, so they must be shown, but they were not found on this computer. If they are in your own folder, add --holdout <dir>');
  const secret = readPrivateKey(root, options.signKey);
  insist(isEncryptedKey(secret) || isTouchKey(secret), 'This key has no passphrase and needs no touch, so an AI on this computer could sign with it. Create one that has: `npx aigile-proof help keygen`');
  const keys = trunkKeys(root);
  insist(keys, 'Automatic approval needs a remote main branch (for example origin/main) to compare with.');
  insist(keys.size, `Merge your public key into the remote main branch first (${approversDir}/<you>.pub), so that an AI cannot add its own.`);

  const sealDigest = digest(sealed);
  log(`You sign these checks. A change that passes them is then approved without asking you.\n\n${describeChecks(root, spec, sealed, holdoutDir)}\n\n${autoRules[rule]}\nThis ends when a check changes. High-risk changes, warnings and build, CI or settings files always come to you.\n`);
  const signature = signWith(rulePayload({ rule, seal: sealDigest, human }), await openKey(root, options.signKey, ask, touch));
  insist(keys.has(signature.fingerprint), `This key is not in ${approversDir} on the remote main branch.`);
  insist(digest(readJson(root, sealFile)) === sealDigest, 'The checks changed while you were reading. Nothing was signed; start again.');
  appendEvent(root, { type: 'auto-rule', rule, seal: sealDigest, by: { human }, signature });
  return { approved: true, rule, setBy: human };
}
