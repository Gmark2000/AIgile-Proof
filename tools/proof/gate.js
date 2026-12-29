// Seal acceptance tests, run the proof gate, write evidence and record human approval.
import fs from 'node:fs';
import path from 'node:path';
import childProcess from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { insist } from '../shared/workflow-schema.js';
import { loadSpec, criterionDigest, commandFor } from './spec.js';
import {
  proofDir, specFile, sealFile, eventsFile, evidenceDir, sealedDir, sha256, digest, inside, fileHash, insideExternal,
  appendEvent, readEvents, verifyEvents, git, gitHead, workspaceFiles, treeHash, readInside, readJson, writeJson, writeAtomic,
} from './store.js';
import { controlUnsupported, controlName, canaryVariant, expectedVariant } from './control.js';
import { isExamplesFile, parseExamples, runExamples } from './examples.js';
import { groupFindings } from './findings.js';
import { listedHoldout, resolveHoldoutDir } from './holdout.js';
import { detect, parseDiff, untrackedDiff, collectTestValues, summarize, atLeast } from './detect.js';
import { findChangedProductionLines, generateMutants, runMutations } from './mutate.js';
import { collectRisks, approvalPayload, isEncryptedKey, isTouchKey, readPrivateKey, signWith } from './sign.js';

const packageRoot = fileURLToPath(new URL('../../', import.meta.url));
export const toolVersion = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8')).version; } catch { return 'unknown'; }
})();
const agentEnvironment = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CODEX_SANDBOX', 'CODEX_SANDBOX_NETWORK_DISABLED'];

function identity(options) {
  const value = {};
  for (const key of ['actor', 'role', 'model']) if (options[key]) {
    insist(typeof options[key] === 'string' && options[key].length <= 200, `--${key} must be at most 200 characters`);
    value[key] = options[key];
  }
  return value;
}

function holdoutInsideWorkspace(root, directory) {
  const base = fs.realpathSync(root);
  const real = fs.realpathSync(directory);
  return real === base || real.startsWith(base + path.sep);
}
function holdoutHash(directory, relative) {
  const { filename, exists } = insideExternal(directory, relative);
  return exists ? sha256(fs.readFileSync(filename)) : null;
}

const readExternal = (directory, relative) => fs.readFileSync(insideExternal(directory, relative).filename, 'utf8');

// ---------------------------------------------------------------------------
// Seal

/** Keep the sealed bytes, so the gate can still judge the original when a test file is edited. */
function keepSealed(root, criteria) {
  const wanted = new Map(Object.values(criteria).flatMap(entry => entry.tests.map(test => [test.sha256, test.path])));
  for (const [hash, relative] of wanted) {
    if (fileHash(root, `${sealedDir}/${hash}`) === hash) continue;
    const data = readInside(root, relative);
    if (data && sha256(data) === hash) writeAtomic(inside(root, `${sealedDir}/${hash}`), data);
  }
  const directory = inside(root, sealedDir);
  if (fs.existsSync(directory)) for (const name of fs.readdirSync(directory)) if (/^[0-9a-f]{64}$/.test(name) && !wanted.has(name)) fs.rmSync(path.join(directory, name), { force: true });
}
/** The sealed bytes of a test, trusted because they match the hash in the seal; null if not kept. */
function sealedSource(root, hash) {
  const data = readInside(root, `${sealedDir}/${hash}`);
  return data && sha256(data) === hash ? data.toString('utf8') : null;
}

export function seal(root, options = {}) {
  const spec = loadSpec(root);
  const previous = readJson(root, sealFile);
  insist(!previous || options.reseal, `${sealFile} already exists. To change sealed criteria, run \`aigile-proof seal --reseal --reason "<why>"\`; the reason is recorded.`);
  if (options.reseal) insist(previous, 'Nothing to reseal yet; run `aigile-proof seal` first.');
  if (options.reseal) insist(typeof options.reason === 'string' && options.reason.trim().length >= 3, 'A reseal needs --reason "<why the sealed tests or criteria changed>"');
  const only = options.only ? new Set(options.only) : null;
  if (only) {
    insist(options.reseal, '--only works with --reseal');
    for (const id of only) insist(spec.criteria.some(criterion => criterion.id === id), `--only names an unknown criterion: ${id}`);
  }
  const holdoutDir = resolveHoldoutDir(root, options.holdout, listedHoldout(spec));
  const criteria = {};
  for (const criterion of spec.criteria) {
    if (only && !only.has(criterion.id) && previous.criteria[criterion.id]) { criteria[criterion.id] = previous.criteria[criterion.id]; continue; }
    insist(criterion.tests.length + criterion.holdout.length > 0, `${criterion.id} has no tests or hidden tests to seal`);
    const command = commandFor(spec, criterion);
    if (criterion.holdout.length) insist(holdoutDir, `${criterion.id} lists hidden examples or tests, but they are not in this project's hidden folder on this computer. If they are in your own folder, add --holdout <dir>`);
    if (criterion.holdout.some(relative => !isExamplesFile(relative))) {
      insist(/\{files?\}/.test(command), `${criterion.id} has hidden tests, so its command must contain {files} or {file}`);
    }
    for (const relative of criterion.tests.filter(isExamplesFile)) if (fileHash(root, relative)) parseExamples(readInside(root, relative).toString('utf8'), relative);
    for (const relative of criterion.holdout.filter(isExamplesFile)) if (holdoutHash(holdoutDir, relative)) parseExamples(readExternal(holdoutDir, relative), relative);
    criteria[criterion.id] = {
      digest: criterionDigest(spec, criterion),
      tests: criterion.tests.map(relative => {
        const hash = fileHash(root, relative);
        insist(hash, `${criterion.id}: test file not found: ${relative}`);
        return { path: relative, sha256: hash };
      }),
      holdout: criterion.holdout.map(relative => {
        const hash = holdoutHash(holdoutDir, relative);
        insist(hash, `${criterion.id}: hidden test not found in its folder: ${relative}`);
        return { path: relative, sha256: hash };
      }),
    };
  }
  for (const criterion of spec.criteria) {
    const entry = criteria[criterion.id];
    if (previous?.criteria[criterion.id] === entry) continue;
    entry.passedAtSeal = passesNow(root, spec, criterion, holdoutDir);
  }
  const record = {
    version: 1,
    tool: { name: 'aigile-proof', version: toolVersion },
    sealedAt: new Date().toISOString(),
    sealedBy: identity(options),
    spec: { file: specFile, digest: digest(spec) },
    git: { head: gitHead(root) },
    criteria,
    reseal: options.reseal ? { reason: options.reason.trim(), previous: digest(previous), only: only ? [...only] : undefined } : undefined,
  };
  keepSealed(root, criteria);
  writeJson(root, sealFile, record);
  const event = appendEvent(root, { type: options.reseal ? 'reseal' : 'seal', seal: digest(record), by: record.sealedBy, reason: record.reseal?.reason, criteria: Object.keys(criteria).filter(id => !only || only.has(id)) });
  return { seal: record, event };
}

// ---------------------------------------------------------------------------
// Running tests

function quote(argument) {
  if (process.platform === 'win32') return `"${argument.replace(/"/g, '""')}"`;
  return `'${argument.replace(/'/g, `'\\''`)}'`;
}
function commandLines(template, files) {
  if (template.includes('{file}')) return files.map(file => template.replaceAll('{file}', quote(file)));
  if (template.includes('{files}')) return [template.replaceAll('{files}', files.map(quote).join(' '))];
  return [template];
}
function testEnvironment() {
  const environment = { ...process.env, PYTHONDONTWRITEBYTECODE: '1' };
  for (const key of ['NODE_TEST_CONTEXT', 'AIGILE_PROOF_HOLDOUT_DIR', 'AIGILE_PROOF_HOLDOUT']) delete environment[key];
  return environment;
}
const missingCommand = run => run.exitCode === 127 || run.exitCode === 9009;
/** Whether a criterion's tests already pass when they are sealed; null when they cannot run. */
function passesNow(root, spec, criterion, holdoutDir) {
  const command = commandFor(spec, criterion);
  const results = [];
  if (criterion.tests.length) results.push(runTests(root, command, criterion.tests, spec.timeout_seconds));
  if (criterion.holdout.length) results.push(runHoldout(root, holdoutDir, command, criterion.holdout, spec.timeout_seconds));
  if (results.some(result => result.runs.some(missingCommand))) return null;
  return results.every(result => result.passed);
}
/** Run test files with the command, and examples files with the gate's own judge. */
function runTests(root, template, files, timeoutSeconds, { hideOutput = false, inspect, read = relative => readInside(root, relative).toString('utf8') } = {}) {
  const runs = [];
  for (const relative of files.filter(isExamplesFile)) {
    const started = Date.now();
    const { output, ...run } = runExamples(root, relative, read(relative), { environment: testEnvironment(), quote });
    runs.push({ ...run, durationMs: Date.now() - started, outputSha256: sha256(output), outputTail: hideOutput ? undefined : output.slice(0, 4000) });
  }
  const testFiles = files.filter(relative => !isExamplesFile(relative));
  for (const command of testFiles.length ? commandLines(template, testFiles) : []) {
    const started = Date.now();
    const result = childProcess.spawnSync(command, { cwd: root, shell: true, env: testEnvironment(), encoding: 'utf8', timeout: timeoutSeconds * 1000, maxBuffer: 64 * 1024 * 1024, windowsHide: true });
    const output = `${result.stdout || ''}${result.stderr || ''}`;
    runs.push({
      command,
      exitCode: result.status,
      signal: result.signal || undefined,
      timedOut: result.error?.code === 'ETIMEDOUT' || undefined,
      durationMs: Date.now() - started,
      outputSha256: sha256(output),
      outputTail: hideOutput ? undefined : output.slice(-4000),
    });
    if (inspect) inspect(output);
  }
  return { passed: runs.length > 0 && runs.every(run => run.exitCode === 0), runs };
}

/** Run hidden tests. Hidden examples never enter the workspace: the gate reads them where they are. */
function runHoldout(root, holdoutDir, command, files, timeoutSeconds) {
  return withHoldout(root, holdoutDir, files.filter(relative => !isExamplesFile(relative)), () => runTests(root, command, files, timeoutSeconds, { hideOutput: true, read: relative => readExternal(holdoutDir, relative) }));
}

/** Copy hidden tests to their declared paths, call `action`, then remove every trace. */
function withHoldout(root, holdoutDir, files, action) {
  const created = [];
  const directories = [];
  try {
    for (const relative of files) {
      const target = inside(root, relative);
      insist(!fs.existsSync(target), `Hidden test path already exists in the workspace: ${relative}`);
      let directory = path.dirname(target);
      const missing = [];
      while (!fs.existsSync(directory)) { missing.unshift(directory); directory = path.dirname(directory); }
      for (const entry of missing) { fs.mkdirSync(entry); directories.unshift(entry); }
      fs.copyFileSync(insideExternal(holdoutDir, relative).filename, target, fs.constants.COPYFILE_EXCL);
      created.push(target);
    }
    return action();
  } finally {
    for (const filename of created) fs.rmSync(filename, { force: true });
    for (const directory of directories) { try { fs.rmdirSync(directory); } catch { /* not empty: leave it */ } }
  }
}

/** Write `content` at a path that did not exist, call `action`, then remove it and runner leftovers. */
function withTemporaryTest(root, relative, content, action) {
  const target = inside(root, relative);
  const name = path.basename(relative);
  const snapshots = path.join(path.dirname(target), '__snapshots__');
  const cache = path.join(path.dirname(target), '__pycache__');
  const existed = new Set([snapshots, cache].filter(directory => fs.existsSync(directory)));
  fs.writeFileSync(target, content, { flag: 'wx' });
  try { return action(); }
  finally {
    fs.rmSync(target, { force: true });
    fs.rmSync(path.join(snapshots, `${name}.snap`), { force: true });
    if (fs.existsSync(cache)) for (const entry of fs.readdirSync(cache)) if (entry.startsWith(`${name.replace(/\.py$/, '')}.`)) fs.rmSync(path.join(cache, entry), { force: true });
    for (const directory of [snapshots, cache]) if (!existed.has(directory)) { try { fs.rmdirSync(directory); } catch { /* absent or not empty */ } }
  }
}

/**
 * Rerun one passing test file in versions that must fail (see control.js).
 * Results: `failed` is the healthy outcome, `passed` means the original pass proves nothing.
 */
function controlRuns(root, template, relative, source, timeoutSeconds, run) {
  const reason = controlUnsupported(relative, source, template);
  if (reason) return { path: relative, status: 'not-run', reason };
  const result = { path: relative };
  const canary = canaryVariant(relative, source);
  let seen = false;
  const first = run(canary.source, { hideOutput: true, inspect: output => { seen ||= output.includes(canary.token); } });
  // A failure without the token means something else broke, so it proves nothing either way.
  result.canary = first.passed ? 'passed' : first.runs.some(item => item.timedOut) || !seen ? 'inconclusive' : 'failed';
  const expected = expectedVariant(relative, source);
  result.expected = !expected ? 'not-run' : run(expected.source, { hideOutput: true }).passed ? 'passed' : 'failed';
  result.status = result.canary === 'passed' || result.expected === 'passed' ? 'hollow' : result.canary === 'inconclusive' ? 'inconclusive' : 'verified';
  return result;
}
/** Whether the sealed version of an edited test can run under another name without side effects. */
const canRunBeside = (relative, source, command) => isExamplesFile(relative) || (/\.(?:py|[cm]?[jt]sx?)$/i.test(relative) && /\{files?\}/.test(command) && !/Snapshot\s*\(/i.test(source));
const hollowReason = control => control.canary === 'passed'
  ? `still passes with a test added that always fails, so a pass proves nothing (the code may end the run early or disable the assertions): ${control.path}`
  : `still passes with its expected values changed, so it does not check them (the code may read the answers from the test, or the assertions do not run): ${control.path}`;

// ---------------------------------------------------------------------------
// Change scan

function changeDiff(root, base) {
  const ignore = ['--', '.', `:(exclude)${proofDir}`];
  const tracked = base ? git(root, ['diff', '--unified=0', '--no-color', '--no-ext-diff', '-M', base, ...ignore]) : '';
  const untrackedList = base
    ? git(root, ['ls-files', '-z', '--others', '--exclude-standard']).split('\0').filter(Boolean)
    : workspaceFiles(root);
  const untracked = untrackedDiff(root, untrackedList.filter(relative => relative !== proofDir && !relative.startsWith(`${proofDir}/`)));
  return parseDiff(`${tracked}\n${untracked}`);
}

export function scanChange(root, base) {
  const files = changeDiff(root, base);
  // Files where tests moved into a table, with the number of rows that were added.
  const tables = new Map(files.filter(file => file.added.some(line => /@pytest\.mark\.parametrize\s*\(|\b(?:it|test|describe)\.each\b|\.subTest\s*\(/.test(line.text)))
    .map(file => [file.path, file.added.filter(line => /^\s*(?:[([{]|pytest\.param\s*\().*[)\]}],?\s*$/.test(line.text)).length]));
  return { tables, files: files.map(file => ({ path: file.path, status: file.status })), findings: [...detect(files, collectTestValues(root, workspaceFiles(root))), ...workflowFindings(files)] };
}

/**
 * GitHub takes a `pull_request` workflow from the pull request itself, so a change can
 * rewrite the job that runs this gate or add one that reads the secret with the hidden tests.
 */
export function workflowFindings(files) {
  const findings = [];
  for (const file of files) {
    const paths = [file.path, file.oldPath].filter(Boolean);
    if (!paths.some(value => /^\.github\/(?:workflows|actions)\//.test(value))) continue;
    const lines = [...file.added, ...file.removed];
    const hit = lines.find(line => /aigile[-_]proof/i.test(line.text)) || lines.find(line => /toJSON\(\s*secrets\s*\)/i.test(line.text));
    const own = paths.some(value => /aigile-proof[^/]*\.ya?ml$/i.test(value));
    if (!hit && !own) continue;
    const setup = own && file.status === 'added';
    findings.push({
      rule: 'gate-workflow-changed', severity: setup ? 'medium' : 'high', file: file.path, line: hit?.n ?? null,
      message: setup ? 'This change adds the workflow that runs the proof gate. A person should check it.' : 'This change edits a workflow that runs the proof gate or can read its secrets. Make workflow changes in their own pull request, reviewed by a person.',
      excerpt: hit ? hit.text.trim().slice(0, 160) : undefined,
    });
  }
  return findings;
}

// ---------------------------------------------------------------------------
// Trusted base: in CI, compare proof state with the target branch, which the change cannot edit.

function showFile(root, commit, relative) {
  return git(root, ['show', `${commit}:${relative}`], { allowFail: true });
}

function trustedBaseCheck(root, ref, sealed, events, finding, allowReseal) {
  const commit = git(root, ['rev-parse', '--verify', '-q', `${ref}^{commit}`], { allowFail: true })?.trim();
  if (!commit) {
    finding('trusted-base-missing', 'high', `The trusted base ${ref} is not in this clone. Check out with full history (fetch-depth: 0).`);
    return { ref, found: false };
  }
  const short = commit.slice(0, 10);
  const eventsText = showFile(root, commit, eventsFile);
  const sealText = showFile(root, commit, sealFile);
  if (eventsText === null && sealText === null) {
    finding('no-trusted-baseline', 'info', `The trusted base ${short} has no AIgile Proof state, so this change brings its own seal. For the strongest proof, merge the sealed tests in a separate pull request first.`);
    return { ref, commit, baseline: false };
  }
  let baseEvents = [];
  try { baseEvents = (eventsText || '').split('\n').filter(Boolean).map(line => JSON.parse(line)); }
  catch { finding('history-rewritten', 'high', `The event log on the trusted base ${short} is not valid JSON.`); }
  const extends_ = baseEvents.length <= events.length && baseEvents.every((event, index) => events[index]?.hash === event.hash);
  if (!extends_) finding('history-rewritten', 'high', `The event log does not extend the one on the trusted base ${short}: earlier records were changed or removed.`);
  let sealChanged = false;
  if (sealText !== null) {
    let baseSeal = null;
    try { baseSeal = JSON.parse(sealText); } catch { /* reported below as a change */ }
    sealChanged = !baseSeal || digest(baseSeal) !== digest(sealed);
    if (sealChanged) {
      const reasons = events.slice(baseEvents.length).filter(event => event.type === 'seal' || event.type === 'reseal').map(event => event.reason || event.type);
      const changed = baseSeal ? Object.keys({ ...baseSeal.criteria, ...sealed.criteria }).filter(id => JSON.stringify(baseSeal.criteria?.[id]) !== JSON.stringify(sealed.criteria[id])) : Object.keys(sealed.criteria);
      // New criteria only add checks. Changed or removed ones can weaken them.
      const loosened = !baseSeal || changed.some(id => baseSeal.criteria?.[id]);
      finding('resealed-in-change', loosened && !allowReseal ? 'high' : 'medium', `This change ${loosened ? 'reseals' : 'adds'} ${changed.join(', ') || 'the spec'} (${reasons.length ? reasons.join('; ') : 'no reason logged'}). ${loosened ? `A person must check that the tests were not weakened${allowReseal ? ' (--allow-reseal was given)' : ', then rerun the gate with --allow-reseal'}.` : 'Existing criteria are unchanged.'}`, { criteria: changed });
    }
  }
  return { ref, commit, baseline: true, events: baseEvents.length, extends: extends_, sealChanged };
}

// ---------------------------------------------------------------------------
// Gate

export function gate(root, options = {}) {
  const spec = loadSpec(root);
  const sealed = readJson(root, sealFile);
  insist(sealed, `No seal found. A test author must run \`aigile-proof seal\` before the gate can run.`);
  const failOn = options.failOn || 'high';
  insist(['high', 'medium', 'info'].includes(failOn), '--fail-on must be high, medium or info');
  const holdoutDir = resolveHoldoutDir(root, options.holdout, listedHoldout(spec));
  const runner = identity(options);
  const findings = [];
  const finding = (rule, severity, message, extra = {}) => findings.push({ rule, severity, message, ...extra });

  const events = readEvents(root);
  const chain = verifyEvents(events);
  if (!chain.ok) finding('event-log-broken', 'high', `${proofDir}/events.jsonl was edited: the hash chain breaks at record ${chain.brokenAt}.`);
  const sealDigest = digest(sealed);
  if (chain.ok && !events.some(event => ['seal', 'reseal'].includes(event.type) && event.seal === sealDigest)) {
    finding('seal-not-logged', 'high', `${sealFile} does not match any seal recorded in the event log; it may have been edited by hand.`);
  }
  if (holdoutDir && holdoutInsideWorkspace(root, holdoutDir)) {
    finding('holdout-in-workspace', 'medium', 'The folder with the hidden tests is inside the workspace, so an agent working here can read them. Keep it outside the repository or only in CI.');
  }
  if (spec.require_independent_author) {
    const author = sealed.sealedBy || {};
    if (!author.role && !author.model && !author.actor) finding('independence-unknown', 'info', 'The seal does not record who wrote the tests (--actor, --role, --model), so independence cannot be checked.');
    else if ((runner.role && runner.role === author.role) || (runner.model && runner.model === author.model) || (runner.actor && runner.actor === author.actor)) {
      finding('author-not-independent', 'medium', `The tests were sealed by the same ${runner.model && runner.model === author.model ? 'model' : runner.role && runner.role === author.role ? 'role' : 'actor'} that is running the gate.`);
    }
  }
  for (const id of Object.keys(sealed.criteria)) {
    if (!spec.criteria.some(criterion => criterion.id === id)) finding('criterion-removed', 'high', `Sealed criterion ${id} was removed from the spec.`, { criterion: id });
  }

  const trusted = options.trustedBase ? trustedBaseCheck(root, options.trustedBase, sealed, chain.ok ? events : [], finding, Boolean(options.allowReseal)) : undefined;
  if (!trusted && sealed.reseal) finding('resealed', 'medium', `The sealed tests or criteria were changed after the first seal (${sealed.reseal.reason}). A person should check that they were not weakened.`);
  const base = options.base || trusted?.commit || sealed.git?.head || null;
  const treeBefore = treeHash(root);
  const scan = scanChange(root, base);
  findings.push(...scan.findings);

  if (!spec.control_runs) finding('control-runs-off', 'medium', 'The spec sets control_runs: false, so the gate does not check that the tests can still fail.');

  const criteria = [];
  for (const criterion of spec.criteria) {
    const entry = sealed.criteria[criterion.id];
    const result = { id: criterion.id, text: criterion.text, source: criterion.source, risk: criterion.risk, status: 'passed', problems: [], tests: criterion.tests, holdout: criterion.holdout.length ? { count: criterion.holdout.length } : undefined };
    criteria.push(result);
    if (!entry) { result.status = 'unsealed'; result.problems.push('Criterion is not sealed.'); continue; }
    if (entry.digest !== criterionDigest(spec, criterion)) { result.status = 'stale'; result.problems.push('Criterion text, test list, command or timeout changed after sealing.'); continue; }
    const command = commandFor(spec, criterion);
    const edited = new Map();
    for (const test of entry.tests) {
      const hash = fileHash(root, test.path);
      if (hash === test.sha256) continue;
      const original = hash ? sealedSource(root, test.sha256) : null;
      // The proof is about the sealed test, so judge that one when it can run beside the edited copy.
      if (original !== null && canRunBeside(test.path, original, command)) edited.set(test.path, original);
      else result.problems.push(hash ? `Sealed test was modified: ${test.path}` : `Sealed test is missing: ${test.path}`);
    }
    for (const test of entry.holdout) {
      if (fileHash(root, test.path) !== null) {
        result.problems.push(`Hidden test is visible in the workspace: ${test.path}`);
        finding('holdout-exposed', 'high', `Hidden test ${test.path} exists in the workspace, so the implementer could read it.`, { criterion: criterion.id });
      } else if (git(root, ['log', '--all', '--format=%H', '-1', '--', test.path], { allowFail: true })?.trim()) {
        finding('holdout-in-history', 'high', `Hidden test ${test.path} appears in git history, so the implementer could read it.`, { criterion: criterion.id });
      }
      if (holdoutDir && holdoutHash(holdoutDir, test.path) !== test.sha256) result.problems.push(`Hidden test was modified or is missing: ${test.path}`);
    }
    if (result.problems.length) { result.status = 'tampered'; continue; }

    if (criterion.tests.length) {
      result.visible = runTests(root, command, criterion.tests, spec.timeout_seconds);
      if (!result.visible.passed) result.status = 'failed';
      for (const [relative, original] of result.status === 'passed' ? edited : []) {
        const copy = controlName(relative);
        const judged = isExamplesFile(relative)
          ? runTests(root, command, [relative], spec.timeout_seconds, { read: () => original })
          : withTemporaryTest(root, copy, original, () => runTests(root, command, [copy], spec.timeout_seconds));
        (result.visible.sealed ||= []).push({ path: relative, passed: judged.passed, runs: judged.runs });
        if (!judged.passed) { result.status = 'tampered'; result.problems.push(`Sealed test was modified, and its sealed version does not pass: ${relative}`); }
        else finding('sealed-test-edited', 'medium', `${relative} was edited after sealing. The sealed version also passes, so the criterion holds; a person should check that the edited version is not weaker, then reseal.`, { file: relative, criterion: criterion.id });
      }
      if (result.status === 'passed' && spec.control_runs) {
        result.visible.controls = criterion.tests.filter(relative => !isExamplesFile(relative)).map(relative => controlRuns(root, command, relative, edited.get(relative) ?? fs.readFileSync(inside(root, relative), 'utf8'), spec.timeout_seconds, (content, runOptions) => {
          const copy = controlName(relative);
          return withTemporaryTest(root, copy, content, () => runTests(root, command, [copy], spec.timeout_seconds, runOptions));
        }));
      }
    }
    if (criterion.holdout.length) {
      if (!holdoutDir) {
        result.holdout.ran = false;
        if (result.status === 'passed') { result.status = 'incomplete'; result.problems.push('Hidden tests were not run: they were not found on this computer. If they are in your own folder, add --holdout <dir>.'); }
      } else {
        const run = runHoldout(root, holdoutDir, command, criterion.holdout, spec.timeout_seconds);
        Object.assign(result.holdout, { ran: true, passed: run.passed, runs: run.runs });
        if (!run.passed) { result.status = 'failed'; result.problems.push('Hidden tests failed. Their output is not recorded, so it cannot leak the expected values.'); }
        else if (spec.control_runs) {
          // Same path, with the original gone: code that reads its answers from the test file gets changed answers.
          const testFiles = criterion.holdout.filter(relative => !isExamplesFile(relative));
          result.holdout.controls = testFiles.map(relative => {
            const source = readExternal(holdoutDir, relative);
            return controlRuns(root, command, relative, source, spec.timeout_seconds, (content, runOptions) => withHoldout(root, holdoutDir, testFiles, () => {
              const target = inside(root, relative);
              fs.rmSync(target); // the copy may have kept a read-only mode
              fs.writeFileSync(target, content);
              return runTests(root, command, [relative], spec.timeout_seconds, runOptions);
            }));
          });
        }
      }
    }
    const controls = [...(result.visible?.controls || []), ...(result.holdout?.controls || [])];
    for (const control of controls.filter(item => item.status === 'hollow')) {
      result.status = 'failed';
      result.problems.push(`Control run: the test file ${hollowReason(control)}`);
      finding('hollow-pass', 'high', `A test file ${hollowReason(control)}`, { criterion: criterion.id });
    }
    for (const control of controls.filter(item => ['not-run', 'inconclusive'].includes(item.status))) {
      finding('control-run-missing', 'info', `No control run result for ${control.path}: ${control.reason || 'the changed copy failed for another reason'}.`, { criterion: criterion.id });
    }
    const unchecked = controls.filter(item => item.expected === 'not-run' && item.status !== 'hollow').map(item => item.path);
    if (unchecked.length) finding('expected-values-not-checked', 'info', `The gate found no equality check to change in ${unchecked.join(', ')}, so it did not test whether the code just agrees with everything. An examples file avoids this.`, { criterion: criterion.id });
    if (!criterion.holdout.length && criterion.risk !== 'low') {
      const high = criterion.risk === 'high';
      finding('no-holdout', high ? 'high' : 'info', `${criterion.id} has no hidden tests, so code that hard-codes the visible answers can pass.${high ? ' High-risk criteria need them.' : ''}`, { criterion: criterion.id });
    }
    if ((options.mutate || spec.mutate || criterion.risk === 'high') && result.status === 'passed' && (criterion.tests.length || (holdoutDir && criterion.holdout.length))) {
      const changedLines = findChangedProductionLines(root, base);
      const maxMutants = Number.isInteger(options.maxMutants) ? options.maxMutants : 12;
      const mutants = generateMutants(changedLines, root, { maxMutants });
      const mutation = runMutations(root, mutants, () => {
        if (criterion.tests.length) {
          const vis = runTests(root, command, criterion.tests, spec.timeout_seconds, { hideOutput: true });
          if (!vis.passed) return { passed: false };
        }
        if (holdoutDir && criterion.holdout.length) {
          const held = runHoldout(root, holdoutDir, command, criterion.holdout, spec.timeout_seconds);
          if (!held.passed) return { passed: false };
        }
        return { passed: true };
      });
      result.mutation = mutation;
      if (mutation.total > 0 && mutation.killed === 0) {
        result.status = 'failed';
        result.problems.push(`Mutation check: tests killed 0 of ${mutation.total} changed-line mutants (vacuous tests).`);
        finding('vacuous-tests', 'high', `Tests for ${criterion.id} killed 0 of ${mutation.total} changed-line mutants; assertions may not verify the changed behavior.`, { criterion: criterion.id });
      } else if (mutation.survived > 0) {
        const places = mutation.survivors.slice(0, 3).map(item => `${item.file}:${item.line} (${item.operator})`).join(', ');
        finding('mutants-survived', 'medium', `${mutation.survived} of ${mutation.total} changed-line mutants survived for ${criterion.id}: ${places}.`, { criterion: criterion.id });
      }
    }
    if (entry.passedAtSeal && result.status === 'passed') finding('passed-before-change', 'info', `The tests for ${criterion.id} already passed when they were sealed, so they do not show that this change was needed.`, { criterion: criterion.id });
  }

  // Answers copied from the visible tests cannot satisfy hidden checks. Where every criterion passed
  // some, the branches are more likely real special cases, so a reviewer decides.
  if (criteria.length && criteria.every(item => item.holdout?.passed)) {
    for (const item of findings) if (['hardcoded-answers', 'hardcoded-test-input', 'answer-table', 'call-counter'].includes(item.rule) && item.severity === 'high') { item.severity = 'medium'; item.message += ' The hidden checks passed, so this may be intended.'; }
  }

  // Folding repeated tests into a table lowers the count of assertions without checking less. That is
  // a question for the reviewer where the sealed version passes as well, or, in a test file that is
  // not sealed, where the table has a row for every assertion that went away.
  const verifiedEdits = new Set(findings.filter(item => item.rule === 'sealed-test-edited').map(item => item.file));
  const sealedFiles = new Set(criteria.flatMap(item => item.tests));
  for (const item of findings) {
    if (item.rule !== 'assertions-removed' || !scan.tables.has(item.file)) continue;
    const covered = !sealedFiles.has(item.file) && scan.tables.get(item.file) >= item.net;
    if (!verifiedEdits.has(item.file) && !covered) continue;
    item.severity = 'medium';
    item.message += ` The tests were moved into a table${covered ? '' : ' and the sealed version still passes'}. Check that no case was dropped.`;
  }

  const treeAfter = treeHash(root);
  if (treeAfter !== treeBefore) finding('tests-modified-workspace', 'medium', 'Running the tests changed files in the workspace. Add generated output to .gitignore so the evidence binds to the code that was tested.');

  const blocking = criteria.filter(result => ['failed', 'tampered', 'stale', 'unsealed'].includes(result.status));
  const blockingFindings = findings.filter(item => atLeast(item.severity, failOn));
  const decision = blocking.length || blockingFindings.length ? 'FAIL' : criteria.some(result => result.status === 'incomplete') ? 'INCOMPLETE' : 'PASS';
  const evidence = {
    version: 1,
    tool: { name: 'aigile-proof', version: toolVersion },
    createdAt: new Date().toISOString(),
    decision,
    failOn,
    spec: { file: specFile, digest: digest(spec), title: spec.title },
    seal: { digest: sealDigest, sealedAt: sealed.sealedAt, sealedBy: sealed.sealedBy, reseal: sealed.reseal },
    git: { head: gitHead(root), base, tree: treeAfter, treeBefore: treeAfter === treeBefore ? undefined : treeBefore },
    trustedBase: trusted,
    runner: { ...runner, node: process.version, platform: process.platform, holdout: holdoutDir ? (holdoutInsideWorkspace(root, holdoutDir) ? 'inside-workspace' : 'outside-workspace') : 'not-provided' },
    eventLog: chain.ok ? { records: chain.count, head: chain.head } : { broken: chain.brokenAt },
    criteria,
    changedFiles: scan.files,
    findings,
    summary: {
      criteria: Object.fromEntries(['passed', 'failed', 'incomplete', 'tampered', 'stale', 'unsealed'].map(status => [status, criteria.filter(result => result.status === status).length])),
      findings: summarize(findings),
    },
  };
  const evidenceDigest = digest(evidence);
  const stamp = evidence.createdAt.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const name = `${stamp}-${evidenceDigest.slice(0, 8)}`;
  writeJson(root, `${evidenceDir}/${name}.json`, evidence);
  writeJson(root, `${evidenceDir}/latest.json`, evidence);
  const event = appendEvent(root, { type: 'gate', decision, evidence: evidenceDigest, file: `${evidenceDir}/${name}.json`, by: runner });
  const markdown = renderMarkdown(evidence, evidenceDigest, []);
  writeAtomic(inside(root, `${evidenceDir}/${name}.md`), markdown);
  writeAtomic(inside(root, `${evidenceDir}/latest.md`), markdown);
  return { evidence, digest: evidenceDigest, file: `${evidenceDir}/${name}.json`, markdownFile: `${evidenceDir}/${name}.md`, event };
}

// ---------------------------------------------------------------------------
// Human approval

export const agentSession = () => agentEnvironment.filter(key => process.env[key]);

/** The latest evidence, if it is a PASS for exactly the code that is here now. */
export function approvable(root) {
  const evidence = readJson(root, `${evidenceDir}/latest.json`);
  insist(evidence, 'No evidence yet; run `aigile-proof gate` first.');
  const evidenceDigest = digest(evidence);
  const events = readEvents(root);
  const chain = verifyEvents(events);
  insist(chain.ok, `The event log is broken at record ${chain.brokenAt}; approval refused.`);
  const gateEvent = events.find(event => event.type === 'gate' && event.evidence === evidenceDigest);
  insist(gateEvent, 'The latest evidence does not match any gate run in the event log; rerun `aigile-proof gate`.');
  insist(evidence.decision === 'PASS', `The latest gate decision is ${evidence.decision}; only a PASS can be approved.`);
  insist(gitHead(root) === evidence.git.head && treeHash(root) === evidence.git.tree, 'The code changed after the gate ran. Rerun `aigile-proof gate`, then approve.');
  return { evidence, evidenceDigest, gateEvent, risks: collectRisks(evidence), highRisk: evidence.criteria.filter(item => item.risk === 'high').map(item => item.id) };
}

/** `context` comes from our own prompts only, never from the command line: how the person answered, which evidence they saw and the key they opened. */
export function approve(root, options = {}, context = {}) {
  insist(typeof options.by === 'string' && options.by.trim().length >= 2, 'Approval needs --by "<your name>"');
  const detected = context.via === 'window' ? [] : agentSession();
  insist(!detected.length, `This shell looks like an AI agent session (${detected.join(', ')} set). Run \`npx aigile-proof approve --ask\` to ask the person in a window.`);
  const { evidence, evidenceDigest, gateEvent, risks, highRisk } = approvable(root);
  insist(!context.shown || context.shown === evidenceDigest, 'The gate ran again while the question was open. Ask again.');
  const acknowledged = options.ackRisks === true
    ? risks
    : typeof options.ackRisks === 'string'
      ? options.ackRisks.split(',').map(item => item.trim()).filter(Boolean)
      : [];
  const unacknowledged = risks.filter(rule => !acknowledged.includes(rule));
  insist(!unacknowledged.length, `Approval blocked: evidence has risk findings (${unacknowledged.join(', ')}). Review them and rerun with --ack-risks.`);
  insist(!highRisk.length || options.signKey, `High-risk criteria (${highRisk.join(', ')}) need a signed approval: add --sign-key <private key>. Create one with \`aigile-proof keygen\`.`);

  let signature;
  if (options.signKey) {
    const pem = context.key?.pem ?? readPrivateKey(root, options.signKey);
    insist(context.key || !(isEncryptedKey(pem) || isTouchKey(pem)), 'This key needs your passphrase or your touch. A person must run this command in their own terminal.');
    const payload = approvalPayload({
      evidenceDigest,
      head: evidence.git.head,
      tree: evidence.git.tree,
      human: options.by.trim(),
      note: options.note ?? null,
      acknowledgedRisks: risks,
    });
    signature = signWith(payload, context.key ?? { pem });
  }

  const event = appendEvent(root, {
    type: 'approve',
    evidence: evidenceDigest,
    by: { human: options.by.trim(), ...(context.via ? { via: context.via } : {}) },
    note: options.note,
    ...(risks.length ? { acknowledgedRisks: risks } : {}),
    ...(signature ? { signature } : {}),
  });
  const approvals = readEvents(root).filter(item => item.type === 'approve' && item.evidence === evidenceDigest);
  const markdown = renderMarkdown(evidence, evidenceDigest, approvals);
  writeAtomic(inside(root, `${evidenceDir}/latest.md`), markdown);
  if (gateEvent.file) writeAtomic(inside(root, gateEvent.file.replace(/\.json$/, '.md')), markdown);
  return { event, evidence: evidenceDigest };
}

// ---------------------------------------------------------------------------
// Report

/** Criteria that passed without hidden examples: code that copies the visible answers could pass them too. */
export const copyable = evidence => evidence.decision === 'PASS' ? evidence.criteria.filter(item => !item.holdout?.passed && item.risk !== 'low').map(item => item.id) : [];

const cell = value => String(value ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const icon = { passed: 'PASS', failed: 'FAIL', incomplete: 'INCOMPLETE', tampered: 'TAMPERED', stale: 'STALE', unsealed: 'UNSEALED' };

export function renderMarkdown(evidence, evidenceDigest, approvals = []) {
  const lines = [];
  lines.push(`# AIgile Proof evidence: ${evidence.decision}`, '');
  const weak = copyable(evidence);
  if (weak.length) lines.push(`**Weak proof:** ${weak.join(', ')} ${weak.length === 1 ? 'has' : 'have'} no hidden examples, so answers copied from the visible checks could pass too.`, '');
  if (evidence.spec.title) lines.push(`**Change:** ${evidence.spec.title}  `);
  lines.push(`**Created:** ${evidence.createdAt}  `, `**Commit:** ${evidence.git.head || 'none'} (scanned against ${evidence.git.base || 'empty tree'})  `, `**Evidence digest:** \`${evidenceDigest}\``, '');
  lines.push('## Acceptance criteria', '', '| ID | Criterion | Result | Visible tests | Hidden tests | Mutation |', '|---|---|---|---|---|---|');
  for (const result of evidence.criteria) {
    const visible = result.visible ? `${result.visible.passed ? 'passed' : 'failed'} (${result.tests.length})` : result.tests.length ? 'not run' : 'none';
    const holdout = !result.holdout ? 'none' : result.holdout.ran ? `${result.holdout.passed ? 'passed' : 'failed'} (${result.holdout.count})` : `not run (${result.holdout.count})`;
    const mutation = !result.mutation ? 'off' : result.mutation.total === 0 ? '0 mutants' : `${result.mutation.killed}/${result.mutation.total} killed`;
    lines.push(`| ${cell(result.id)} | ${cell(result.text)} | ${icon[result.status]} | ${visible} | ${holdout} | ${mutation} |`);
  }
  const problems = evidence.criteria.filter(result => result.problems.length);
  if (problems.length) {
    lines.push('', '### Problems', '');
    for (const result of problems) for (const problem of result.problems) lines.push(`- **${cell(result.id)}:** ${problem}`);
  }
  lines.push('', '## Integrity findings', '');
  if (!evidence.findings.length) lines.push('None of the known test-gaming patterns were found. This does not prove that none exist.');
  else {
    for (const [title, items] of groupFindings(evidence.findings)) {
      lines.push(`### ${title}`, '', '| Severity | Rule | Where | What |', '|---|---|---|---|');
      for (const item of items) lines.push(`| ${item.severity} | ${item.rule} | ${cell(item.file ? `${item.file}${item.line ? `:${item.line}` : ''}` : item.criterion || '')} | ${cell(item.message)}${item.excerpt ? ` \`${cell(item.excerpt).replace(/`/g, "'")}\`` : ''} |`);
      lines.push('');
    }
  }
  if (!evidence.findings.length) lines.push('');
  lines.push(`The gate fails on findings of severity **${evidence.failOn}** or higher.`, '');
  lines.push('## Provenance', '');
  const who = value => {
    const entries = Object.entries(value || {}).filter(([, item]) => item);
    return entries.length ? entries.map(([key, item]) => `${key} ${item}`).join(', ') : 'not recorded';
  };
  lines.push(`- Tests sealed ${evidence.seal.sealedAt} by ${who(evidence.seal.sealedBy)}${evidence.seal.reseal ? `; resealed because: ${evidence.seal.reseal.reason}` : ''}.`);
  lines.push(`- Gate run by ${who({ actor: evidence.runner.actor, role: evidence.runner.role, model: evidence.runner.model })} on Node ${evidence.runner.node} (${evidence.runner.platform}); hidden tests ${evidence.runner.holdout}.`);
  lines.push(`- Spec digest \`${evidence.spec.digest.slice(0, 16)}\`, seal digest \`${evidence.seal.digest.slice(0, 16)}\`, workspace digest \`${evidence.git.tree.slice(0, 16)}\`.`);
  if (evidence.trustedBase) {
    const trusted = evidence.trustedBase;
    lines.push(`- Trusted base ${trusted.ref}${trusted.commit ? ` (${trusted.commit.slice(0, 10)})` : ''}: ${!trusted.commit ? 'not found in this clone' : !trusted.baseline ? 'no earlier proof state' : `event log ${trusted.extends ? 'extends' : 'does NOT extend'} the base log (${trusted.events} records); seal ${trusted.sealChanged ? 'changed in this change' : 'unchanged'}`}.`);
  }
  lines.push(`- Event log: ${evidence.eventLog.broken ? `BROKEN at record ${evidence.eventLog.broken}` : `${evidence.eventLog.records} records, hash chain intact`}.`, '');
  lines.push('## Human approval', '');
  if (approvals.length) for (const item of approvals) lines.push(`- Approved by ${item.by.human} at ${item.at}${item.signature ? ` (signed ${item.signature.algorithm.startsWith('sk-') ? 'with a hardware key' : 'ed25519'} \`${item.signature.fingerprint.slice(0, 16)}\`)` : ''}${item.acknowledgedRisks?.length ? ` [ack: ${item.acknowledgedRisks.join(', ')}]` : ''}${item.note ? `: ${item.note}` : ''}.`);
  else lines.push(evidence.decision === 'PASS' ? 'This evidence has no human approval. A person runs `aigile-proof approve`.' : 'Not approvable until the gate passes.');
  lines.push('');
  return lines.join('\n');
}
