// Seal acceptance tests, run the proof gate, write evidence and record human approval.
import fs from 'node:fs';
import path from 'node:path';
import childProcess from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { insist } from '../shared/workflow-schema.js';
import { loadSpec, criterionDigest, commandFor } from './spec.js';
import {
  proofDir, specFile, sealFile, eventsFile, evidenceDir, sha256, digest, inside, fileHash, insideExternal,
  appendEvent, readEvents, verifyEvents, git, gitHead, workspaceFiles, treeHash, readJson, writeJson, writeAtomic,
} from './store.js';
import { detect, parseDiff, untrackedDiff, collectTestLiterals, summarize, atLeast } from './detect.js';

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

export function resolveHoldoutDir(root, explicit) {
  const value = explicit || process.env.AIGILE_PROOF_HOLDOUT_DIR;
  if (!value) return null;
  const directory = path.resolve(root, value);
  insist(fs.existsSync(directory) && fs.statSync(directory).isDirectory(), `Holdout directory does not exist: ${directory}`);
  return directory;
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

// ---------------------------------------------------------------------------
// Seal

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
  const holdoutDir = resolveHoldoutDir(root, options.holdout);
  const criteria = {};
  for (const criterion of spec.criteria) {
    if (only && !only.has(criterion.id) && previous.criteria[criterion.id]) { criteria[criterion.id] = previous.criteria[criterion.id]; continue; }
    insist(criterion.tests.length + criterion.holdout.length > 0, `${criterion.id} has no tests or holdout tests to seal`);
    const command = commandFor(spec, criterion);
    if (criterion.holdout.length) {
      insist(/\{files?\}/.test(command), `${criterion.id} has holdout tests, so its command must contain {files} or {file}`);
      insist(holdoutDir, `${criterion.id} lists holdout tests; pass --holdout <dir> or set AIGILE_PROOF_HOLDOUT_DIR`);
    }
    criteria[criterion.id] = {
      digest: criterionDigest(spec, criterion),
      tests: criterion.tests.map(relative => {
        const hash = fileHash(root, relative);
        insist(hash, `${criterion.id}: test file not found: ${relative}`);
        return { path: relative, sha256: hash };
      }),
      holdout: criterion.holdout.map(relative => {
        const hash = holdoutHash(holdoutDir, relative);
        insist(hash, `${criterion.id}: holdout file not found in the holdout directory: ${relative}`);
        return { path: relative, sha256: hash };
      }),
    };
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
  const environment = { ...process.env };
  for (const key of ['NODE_TEST_CONTEXT', 'AIGILE_PROOF_HOLDOUT_DIR']) delete environment[key];
  return environment;
}
function runTests(root, template, files, timeoutSeconds, { hideOutput = false } = {}) {
  const runs = [];
  for (const command of commandLines(template, files)) {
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
  }
  return { passed: runs.length > 0 && runs.every(run => run.exitCode === 0), runs };
}

/** Copy holdout tests to their declared paths, run them, then remove every trace. */
function runHoldout(root, holdoutDir, files, template, timeoutSeconds) {
  const created = [];
  const directories = [];
  try {
    for (const relative of files) {
      const target = inside(root, relative);
      insist(!fs.existsSync(target), `Holdout path already exists in the workspace: ${relative}`);
      let directory = path.dirname(target);
      const missing = [];
      while (!fs.existsSync(directory)) { missing.unshift(directory); directory = path.dirname(directory); }
      for (const entry of missing) { fs.mkdirSync(entry); directories.unshift(entry); }
      fs.copyFileSync(insideExternal(holdoutDir, relative).filename, target, fs.constants.COPYFILE_EXCL);
      created.push(target);
    }
    return runTests(root, template, files, timeoutSeconds, { hideOutput: true });
  } finally {
    for (const filename of created) fs.rmSync(filename, { force: true });
    for (const directory of directories) { try { fs.rmdirSync(directory); } catch { /* not empty: leave it */ } }
  }
}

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
  const testLiterals = collectTestLiterals(root, workspaceFiles(root));
  return { files: files.map(file => ({ path: file.path, status: file.status })), findings: detect(files, { testLiterals }) };
}

// ---------------------------------------------------------------------------
// Trusted base: in CI, compare proof state with the target branch, which the change cannot edit.

function showFile(root, commit, relative) {
  return git(root, ['show', `${commit}:${relative}`], { allowFail: true });
}

function trustedBaseCheck(root, ref, sealed, events, finding) {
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
      finding('resealed-in-change', 'medium', `This change reseals ${changed.join(', ') || 'the spec'} (${reasons.length ? reasons.join('; ') : 'no reason logged'}). A person should check that the tests were not weakened.`, { criteria: changed });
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
  const holdoutDir = resolveHoldoutDir(root, options.holdout);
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
    finding('holdout-in-workspace', 'medium', 'The holdout directory is inside the workspace, so an agent working here can read the holdout tests. Keep it outside the repository or only in CI.');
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

  const trusted = options.trustedBase ? trustedBaseCheck(root, options.trustedBase, sealed, chain.ok ? events : [], finding) : undefined;
  const base = options.base || trusted?.commit || sealed.git?.head || null;
  const treeBefore = treeHash(root);
  const scan = scanChange(root, base);
  findings.push(...scan.findings);

  const criteria = [];
  for (const criterion of spec.criteria) {
    const entry = sealed.criteria[criterion.id];
    const result = { id: criterion.id, text: criterion.text, source: criterion.source, status: 'passed', problems: [], tests: criterion.tests, holdout: criterion.holdout.length ? { count: criterion.holdout.length } : undefined };
    criteria.push(result);
    if (!entry) { result.status = 'unsealed'; result.problems.push('Criterion is not sealed.'); continue; }
    if (entry.digest !== criterionDigest(spec, criterion)) { result.status = 'stale'; result.problems.push('Criterion text, test list, command or timeout changed after sealing.'); continue; }
    for (const test of entry.tests) {
      const hash = fileHash(root, test.path);
      if (hash !== test.sha256) result.problems.push(hash ? `Sealed test was modified: ${test.path}` : `Sealed test is missing: ${test.path}`);
    }
    for (const test of entry.holdout) {
      if (fileHash(root, test.path) !== null) {
        result.problems.push(`Holdout test is visible in the workspace: ${test.path}`);
        finding('holdout-exposed', 'high', `Holdout test ${test.path} exists in the workspace, so the implementer could read it.`, { criterion: criterion.id });
      } else if (git(root, ['log', '--all', '--format=%H', '-1', '--', test.path], { allowFail: true })?.trim()) {
        finding('holdout-in-history', 'high', `Holdout test ${test.path} appears in git history, so the implementer could read it.`, { criterion: criterion.id });
      }
      if (holdoutDir && holdoutHash(holdoutDir, test.path) !== test.sha256) result.problems.push(`Holdout test was modified or is missing in the holdout directory: ${test.path}`);
    }
    if (result.problems.length) { result.status = 'tampered'; continue; }

    const command = commandFor(spec, criterion);
    if (criterion.tests.length) {
      result.visible = runTests(root, command, criterion.tests, spec.timeout_seconds);
      if (!result.visible.passed) result.status = 'failed';
    }
    if (criterion.holdout.length) {
      if (!holdoutDir) {
        result.holdout.ran = false;
        if (result.status === 'passed') { result.status = 'incomplete'; result.problems.push('Holdout tests were not run (no holdout directory given).'); }
      } else {
        const run = runHoldout(root, holdoutDir, criterion.holdout, command, spec.timeout_seconds);
        Object.assign(result.holdout, { ran: true, passed: run.passed, runs: run.runs });
        if (!run.passed) { result.status = 'failed'; result.problems.push('Holdout tests failed. Their output is not recorded, so it cannot leak the expected values.'); }
      }
    }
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

export function approve(root, options = {}) {
  insist(typeof options.by === 'string' && options.by.trim().length >= 2, 'Approval needs --by "<your name>"');
  const detected = agentEnvironment.filter(key => process.env[key]);
  insist(!detected.length, `This shell looks like an AI agent session (${detected.join(', ')} set). Approval must be given by a person in their own terminal.`);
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
  const event = appendEvent(root, { type: 'approve', evidence: evidenceDigest, by: { human: options.by.trim() }, note: options.note });
  const approvals = readEvents(root).filter(item => item.type === 'approve' && item.evidence === evidenceDigest);
  const markdown = renderMarkdown(evidence, evidenceDigest, approvals);
  writeAtomic(inside(root, `${evidenceDir}/latest.md`), markdown);
  if (gateEvent.file) writeAtomic(inside(root, gateEvent.file.replace(/\.json$/, '.md')), markdown);
  return { event, evidence: evidenceDigest };
}

// ---------------------------------------------------------------------------
// Report

const cell = value => String(value ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const icon = { passed: 'PASS', failed: 'FAIL', incomplete: 'INCOMPLETE', tampered: 'TAMPERED', stale: 'STALE', unsealed: 'UNSEALED' };

export function renderMarkdown(evidence, evidenceDigest, approvals = []) {
  const lines = [];
  lines.push(`# AIgile Proof evidence: ${evidence.decision}`, '');
  if (evidence.spec.title) lines.push(`**Change:** ${evidence.spec.title}  `);
  lines.push(`**Created:** ${evidence.createdAt}  `, `**Commit:** ${evidence.git.head || 'none'} (scanned against ${evidence.git.base || 'empty tree'})  `, `**Evidence digest:** \`${evidenceDigest}\``, '');
  lines.push('## Acceptance criteria', '', '| ID | Criterion | Result | Visible tests | Holdout tests |', '|---|---|---|---|---|');
  for (const result of evidence.criteria) {
    const visible = result.visible ? `${result.visible.passed ? 'passed' : 'failed'} (${result.tests.length})` : result.tests.length ? 'not run' : 'none';
    const holdout = !result.holdout ? 'none' : result.holdout.ran ? `${result.holdout.passed ? 'passed' : 'failed'} (${result.holdout.count})` : `not run (${result.holdout.count})`;
    lines.push(`| ${cell(result.id)} | ${cell(result.text)} | ${icon[result.status]} | ${visible} | ${holdout} |`);
  }
  const problems = evidence.criteria.filter(result => result.problems.length);
  if (problems.length) {
    lines.push('', '### Problems', '');
    for (const result of problems) for (const problem of result.problems) lines.push(`- **${cell(result.id)}:** ${problem}`);
  }
  lines.push('', '## Integrity findings', '');
  if (!evidence.findings.length) lines.push('None of the known test-gaming patterns were found. This does not prove that none exist.');
  else {
    lines.push('| Severity | Rule | Where | What |', '|---|---|---|---|');
    for (const item of evidence.findings) lines.push(`| ${item.severity} | ${item.rule} | ${cell(item.file ? `${item.file}${item.line ? `:${item.line}` : ''}` : item.criterion || '')} | ${cell(item.message)}${item.excerpt ? ` \`${cell(item.excerpt).replace(/`/g, "'")}\`` : ''} |`);
  }
  lines.push('', `The gate fails on findings of severity **${evidence.failOn}** or higher.`, '');
  lines.push('## Provenance', '');
  const who = value => {
    const entries = Object.entries(value || {}).filter(([, item]) => item);
    return entries.length ? entries.map(([key, item]) => `${key} ${item}`).join(', ') : 'not recorded';
  };
  lines.push(`- Tests sealed ${evidence.seal.sealedAt} by ${who(evidence.seal.sealedBy)}${evidence.seal.reseal ? `; resealed because: ${evidence.seal.reseal.reason}` : ''}.`);
  lines.push(`- Gate run by ${who({ actor: evidence.runner.actor, role: evidence.runner.role, model: evidence.runner.model })} on Node ${evidence.runner.node} (${evidence.runner.platform}); holdout directory ${evidence.runner.holdout}.`);
  lines.push(`- Spec digest \`${evidence.spec.digest.slice(0, 16)}\`, seal digest \`${evidence.seal.digest.slice(0, 16)}\`, workspace digest \`${evidence.git.tree.slice(0, 16)}\`.`);
  if (evidence.trustedBase) {
    const trusted = evidence.trustedBase;
    lines.push(`- Trusted base ${trusted.ref}${trusted.commit ? ` (${trusted.commit.slice(0, 10)})` : ''}: ${!trusted.commit ? 'not found in this clone' : !trusted.baseline ? 'no earlier proof state' : `event log ${trusted.extends ? 'extends' : 'does NOT extend'} the base log (${trusted.events} records); seal ${trusted.sealChanged ? 'changed in this change' : 'unchanged'}`}.`);
  }
  lines.push(`- Event log: ${evidence.eventLog.broken ? `BROKEN at record ${evidence.eventLog.broken}` : `${evidence.eventLog.records} records, hash chain intact`}.`, '');
  lines.push('## Human approval', '');
  if (approvals.length) for (const item of approvals) lines.push(`- Approved by ${item.by.human} at ${item.at}${item.note ? `: ${item.note}` : ''}.`);
  else lines.push(evidence.decision === 'PASS' ? 'Awaiting approval: a person runs `aigile-proof approve --by "<name>"`.' : 'Not approvable until the gate passes.');
  lines.push('');
  return lines.join('\n');
}
