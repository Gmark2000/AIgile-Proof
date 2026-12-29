// CLI entry for the proof commands: spec, seal, gate, approve, evidence, audit, holdout, ci.
import fs from 'node:fs';
import path from 'node:path';
import { insist } from '../shared/workflow-schema.js';
import { loadSpec, specTemplate } from './spec.js';
import { importSpec } from './importer.js';
import { agentSession, copyable, seal, gate, approve } from './gate.js';
import { askInTerminal, askInWindow, askSecret, autoApprovalHolds, autoApprove, autoRules, checksSigned, currentRule, openKey, setRule } from './approval.js';
import { approvalFor, weakPass, writeReport } from './report.js';
import { groupFindings } from './findings.js';
import { generateKeypair, verifyProofState } from './sign.js';
import { createTouchKey } from './touch.js';
import { nextStep, renderNextStep } from './next.js';
import { addCriterion } from './add.js';
import { runDemo } from './demo.js';
import { audit, renderAudit } from './audit.js';
import { inside, readInside, writeAtomic, specFile, evidenceDir, digest, readEvents, readJson, verifyEvents } from './store.js';
import { defaultHoldoutDir, packHoldout, unpackHoldout, secretLimit } from './holdout.js';
import { commentOnPullRequest, predicateFor, workflowTemplate } from './github.js';

export const proofCommands = ['add', 'demo', 'next', 'spec', 'seal', 'gate', 'report', 'approve', 'verify', 'keygen', 'evidence', 'audit', 'holdout', 'ci'];

const valueOptions = new Set(['actor', 'role', 'model', 'holdout', 'reason', 'only', 'base', 'trusted-base', 'fail-on', 'by', 'note', 'last', 'range', 'diff', 'out', 'repo', 'pr', 'archive-env', 'from', 'max-mutants', 'sign-key', 'pub', 'authorized-key', 'target', 'command', 'tests', 'risk', 'auto', 'summary']);
const repeatedOptions = new Set(['example', 'hidden']);
const booleanOptions = new Set(['json', 'reseal', 'allow-reseal', 'force', 'agent-only', 'merge', 'mutate', 'ack-risks', 'require-approval', 'require-signed', 'touch', 'ask', 'allow-auto']);

export function parseOptions(argv) {
  const options = {};
  const positional = [];
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    if (!argument.startsWith('--')) { positional.push(argument); continue; }
    let [name, value] = argument.slice(2).split(/=(.*)/s);
    if (booleanOptions.has(name)) { insist(value === undefined, `--${name} takes no value`); options[name] = true; continue; }
    insist(valueOptions.has(name) || repeatedOptions.has(name), `Unknown option: --${name}`);
    if (value === undefined) {
      value = argv[++index];
      insist(value !== undefined && !value.startsWith('--'), `--${name} needs a value`);
    }
    if (repeatedOptions.has(name)) (options[name] ||= []).push(value);
    else options[name] = value;
  }
  return { options, positional };
}

const camel = options => Object.fromEntries(Object.entries(options).map(([key, value]) => [key.replace(/-(\w)/g, (_, letter) => letter.toUpperCase()), value]));

export const proofHelp = `
Proof commands (acceptance evidence that is hard for an agent to fake):
  add "<criterion>"         Add one criterion, with its examples
      --target <file>#<function>   The JavaScript or Python function to check, or
      --command "<program>"        any program: arguments in, output or \`exit N\` out, or
      --tests <file,file>          test files you already have
      --example "<input> => <result>"   Repeat for each example. Separate arguments with commas;
                                   \`throws RangeError\` expects an error. Leave out to fill in the file yourself
      --hidden "<input> => <result>"    Never shown to the agent: kept outside the repository, in your home folder
      --holdout <dir>              Keep the hidden examples in a folder you choose; then name it in every command
      --risk low|normal|high   High needs hidden examples, mutation checks and a signed approval
  demo                    Watch the gate judge two cheats and one honest solution. Changes nothing
  next [--json]           Where this change stands and the next step
  spec init [--force]     Write ${specFile} with criterion IDs to fill in
  spec import <path> [--from auto|spec-kit|openspec|kiro|markdown] [--merge] [--force]
                          Import criteria with source locators from Spec Kit, OpenSpec, Kiro, or Markdown
  spec check              Validate the spec
  seal                    Lock each criterion's tests and examples (run by the test author)
      --actor --role --model   Who wrote the tests (recorded for the independence check)
      --holdout <dir>          Your own folder for hidden examples and tests (or AIGILE_PROOF_HOLDOUT_DIR)
      --reseal --reason "<why>" [--only AC-1,AC-2]   Change sealed criteria, with a recorded reason
  gate                    Verify seals, run visible and hidden tests, scan the change, write evidence
      --holdout <dir> --base <ref> --fail-on high|medium|info --actor --role --model --json
      --mutate [--max-mutants 12]   Run diff-scoped per-criterion mutation checks on changed production lines
      --trusted-base <ref>     In CI: check proof state against the target branch (append-only log, reseals)
      --allow-reseal           A person has checked the reseal in this change; report it without failing
      Exit code: 0 PASS, 1 FAIL, 2 INCOMPLETE (hidden tests not run)
  keygen --out <priv.pem> --pub <pub.pem> [--touch] [--force]
                          Create your signing key. In a terminal it asks for a passphrase. For example:
                          keygen --out ~/.keys/proof.pem --pub .aigile-proof/approvers/you.pub
      --touch                  On a Mac: a key that signs with your fingerprint (Touch ID) and cannot leave the Mac
                               A FIDO key from \`ssh-keygen -t ecdsa-sk\` works too, on any system
  report [--json]         What was done, what is good and what to look at, in plain words
  approve                 A person reads the report and answers yes or no
      --ask [--summary "<what I did>"]   For AI agents: opens a window where the person answers
      --auto small|all --sign-key <priv.pem>   You sign the sealed tests, hidden ones included. Changes
                               that pass them are then approved without asking. small: at most 5 files and 100 lines
                               Needs a key with a passphrase or fingerprint, and its public key on the remote main branch
                               High risk, warnings and build, CI or settings files always need a person
      --auto off               Ask every time again
      --by "<name>" [--ack-risks] [--note "..."] [--sign-key <priv.pem>]   Approve without the question, or sign
  verify [--require-approval [--allow-auto]] [--require-signed] [--authorized-key <pub.pem|dir>] [--json]
                          Independently verify event log chain, latest PASS digest, working tree, and Ed25519 signatures
  evidence [--json]       Print the latest evidence report
  audit                   Scan past commits for test-gaming patterns; no setup needed
      --last <n> (default 20) --range <a..b> --diff <ref> --agent-only --fail-on <severity> --json --out <file>
  holdout pack [<dir>]    Print the hidden examples as one value for a CI secret (AIGILE_PROOF_HOLDOUT)
  holdout unpack <dir>    Restore it from $AIGILE_PROOF_HOLDOUT (or --archive-env NAME, or stdin)
  ci init [--force]       Write .github/workflows/aigile-proof.yml
  ci comment [--repo o/r --pr n]   Post or update the evidence comment (needs GITHUB_TOKEN)
  ci predicate [--out <file>]      Write the attestation predicate for the latest evidence
`;

function print(value, json) {
  if (json) console.log(JSON.stringify(value, null, 2));
  else console.log(value);
}

const marks = { passed: '✓', incomplete: '…' };

/** Why the visible checks failed, from output the report already holds. Hidden output is never recorded. */
function failureLines(criterion, root) {
  const short = text => [root, fs.realpathSync(root)].reduce((value, folder) => value.replaceAll(folder + path.sep, ''), text).replace(/ imported from \S*\[eval\d*\]$/, '');
  const runs = [...(criterion.visible?.runs || []), ...(criterion.visible?.sealed || []).filter(item => !item.passed).flatMap(item => item.runs)];
  return runs.filter(run => run.exitCode !== 0).flatMap(run => {
    const lines = (run.outputTail || '').split('\n').map(line => short(line.trimEnd())).filter(line => line.trim());
    return run.command.startsWith('examples ') ? lines.slice(1, 6) : [`${run.command} (exit ${run.exitCode})`, ...lines.slice(-12)];
  });
}

export function gateSummary({ evidence }, root) {
  const { criteria } = evidence;
  const passed = criteria.filter(item => item.status === 'passed').length;
  const lines = [`${evidence.decision}: ${passed} of ${criteria.length} ${criteria.length === 1 ? 'criterion' : 'criteria'} passed${copyable(evidence).length ? `, but ${weakPass}` : ''}`, ''];
  for (const item of criteria) {
    lines.push(`  ${marks[item.status] || '✗'} ${item.id}  ${item.text}${['passed', 'failed'].includes(item.status) ? '' : `  [${item.status}]`}`);
    if (item.status !== 'passed') lines.push(...[...item.problems, ...failureLines(item, root)].map(line => `      ${line}`));
  }
  const findings = evidence.findings.filter(entry => entry.severity !== 'info');
  for (const [title, items] of groupFindings(findings)) lines.push('', title, ...items.map(item => `  [${item.severity}] ${item.rule}${item.file ? ` ${item.file}${item.line ? `:${item.line}` : ''}` : ''}: ${item.message}`));
  const open = evidence.findings.filter(entry => entry.rule === 'no-holdout' && entry.severity === 'info').map(entry => entry.criterion);
  if (open.length) lines.push('', `Weak spot: ${open.join(', ')} ${open.length === 1 ? 'has' : 'have'} no hidden examples, so hard-coded answers could pass. See \`npx aigile-proof help add\`.`);
  return lines.join('\n');
}

/** What `aigile-proof` prints without a command. It only reads. */
export function renderHome(root) {
  const value = nextStep(root);
  if (value.state !== 'no-spec') return `${renderNextStep(value)}\n\nAll commands: npx aigile-proof help`;
  return `AIgile Proof: proof that the work was done, instead of an agent's word for it.

This project has no acceptance criteria yet. Pick one:

  npx aigile-proof demo     Watch the gate catch two cheats (a few seconds, changes nothing)
  npx aigile-proof audit    Scan past commits for test gaming (no setup)
  npx aigile-proof add "weekday() names the day" --target src/weekday.js#weekday --example "2026-01-01 => Thursday" --hidden "2026-02-01 => Sunday"
                            Start for real: describe your first criterion

All commands: npx aigile-proof help`;
}

const readEvidenceDigest = root => { const evidence = readJson(root, `${evidenceDir}/latest.json`); return evidence && digest(evidence); };
const counted = (number, one, many = `${one}s`) => `${number} ${number === 1 ? one : many}`;

/** Resolves to the process exit code. */
export async function proofCommand(root, command, argv) {
  const { options, positional } = parseOptions(argv);
  const json = Boolean(options.json);
  const settings = camel(options);
  if (settings.only) settings.only = settings.only.split(',').map(value => value.trim()).filter(Boolean);
  if (settings.last !== undefined) { settings.last = Number(settings.last); insist(Number.isInteger(settings.last), '--last must be a whole number'); }
  if (settings.maxMutants !== undefined) { settings.maxMutants = Number(settings.maxMutants); insist(Number.isInteger(settings.maxMutants) && settings.maxMutants >= 1 && settings.maxMutants <= 100, '--max-mutants must be an integer from 1 to 100'); }

  /** Text for people ends with the next step; JSON stays as it is. */
  const printStep = (value, message) => print(json ? value : `${message}\n\n${renderNextStep(nextStep(root))}`, json);

  if (command === 'add') {
    insist(positional.length <= 1, `Put the criterion in quotes: npx aigile-proof add "${positional.join(' ')}"`);
    const result = addCriterion(root, positional[0], settings);
    printStep(result, `Added ${result.id}: ${result.text}${result.files.map(file => `\n  ${file}`).join('')}`);
    return 0;
  }
  if (command === 'demo') {
    const results = runDemo(json ? () => {} : undefined);
    const expected = results.every((item, index) => item.tests === 'pass' && item.gate === (index === 2 ? 'PASS' : 'FAIL'));
    print(json ? results : expected
      ? 'Ordinary tests accepted all three. The gate accepted only the real work, and no LLM took part.\nStart in your own project: npx aigile-proof'
      : 'These are not the expected results. Please report them: https://github.com/Gmark2000/AIgile-Proof/issues', json);
    return expected ? 0 : 1;
  }
  if (command === 'next') {
    const value = nextStep(root);
    print(json ? value : renderNextStep(value), json);
    return 0;
  }
  if (command === 'spec') {
    const action = positional[0] || 'check';
    if (action === 'init') {
      const filename = inside(root, specFile);
      insist(!fs.existsSync(filename) || options.force, `${specFile} already exists; use --force to overwrite it`);
      writeAtomic(filename, specTemplate(root));
      print(json ? { created: specFile } : `Created ${specFile}. Fill in the criteria, then run \`npx aigile-proof next\`.`, json);
      return 0;
    }
    if (action === 'import') {
      const sourcePath = positional[1];
      insist(sourcePath, 'Use `aigile-proof spec import <file-or-dir> [--from auto|spec-kit|openspec|kiro|markdown] [--merge] [--force]`');
      const result = importSpec(root, sourcePath, { from: settings.from || 'auto', merge: Boolean(options.merge), force: Boolean(options.force) });
      print(json ? result : `Imported ${result.total} criteria (${result.added} added, ${result.updated} updated, ${result.kept} kept) from ${result.format} into ${result.specFile}.`, json);
      return 0;
    }
    insist(action === 'check', `Unknown spec action: ${action} (use init, import, or check)`);
    const spec = loadSpec(root);
    const missing = spec.criteria.filter(criterion => !criterion.tests.length && !criterion.holdout.length).map(criterion => criterion.id);
    print(json ? { valid: true, criteria: spec.criteria.length, withoutTests: missing } : `${specFile} is valid: ${spec.criteria.length} criteria${missing.length ? `; without tests yet: ${missing.join(', ')}` : ''}.`, json);
    return 0;
  }
  if (command === 'seal') {
    const { seal: record } = seal(root, settings);
    const ids = Object.keys(record.criteria);
    printStep(record, `${record.reseal ? 'Resealed' : 'Sealed'} ${counted(ids.length, 'criterion', 'criteria')} (${ids.join(', ')}).`);
    return 0;
  }
  if (command === 'gate') {
    const result = gate(root, settings);
    let automatic = { approved: false };
    // A problem here must not change the gate's own result; it only means that a person decides.
    if (result.evidence.decision === 'PASS' && !process.env.CI) try { automatic = autoApprove(root); } catch (error) { automatic = { approved: false, reason: error.message }; }
    const report = json ? null : writeReport(root, { signed: checksSigned(root) });
    // The JSON on stdout stays the evidence itself, so this goes to stderr.
    if (json && automatic.approved) console.error(`Approved automatically: ${automatic.setBy} signed the checks (rule: ${automatic.rule}).`);
    else if (json && automatic.reason) console.error(`Not approved automatically: ${automatic.reason}.`);
    if (json || result.evidence.decision !== 'PASS') printStep(result.evidence, gateSummary(result, root));
    else {
      const asks = agentSession().length && !automatic.approved;
      console.log([gateSummary(result, root).split('\n\nWeak spot')[0], '', report.text, '',
        ...(automatic.reason ? [`Not approved automatically: ${automatic.reason}.`, ''] : []),
        ...(asks ? ['For the AI: give the user this report in chat, in plain words. Then run:', '  npx aigile-proof approve --ask --summary "<what you did, in one sentence>"', 'The user answers in a window. Never answer it yourself.'] : [renderNextStep(nextStep(root))])].join('\n'));
    }
    return { PASS: 0, FAIL: 1, INCOMPLETE: 2 }[result.evidence.decision];
  }
  if (command === 'keygen') {
    let passphrase;
    if (options.touch) insist(process.stdin.isTTY && !agentSession().length, 'A person must create a Touch ID key in their own terminal.');
    else if (!json && process.stdin.isTTY) {
      insist(settings.out && settings.pub, 'keygen requires --out <private.pem> and --pub <public.pem>');
      passphrase = await askSecret('Choose a passphrase (Enter for none): ');
      insist(passphrase !== null && (!passphrase || await askSecret('Type it again: ') === passphrase), 'Cancelled, or the two passphrases differ. No key was written.');
    }
    const result = (options.touch ? createTouchKey : generateKeypair)({ privatePath: settings.out, publicPath: settings.pub, force: Boolean(options.force), passphrase });
    print(json ? result : `Generated ${result.touch ? 'Touch ID' : 'Ed25519'} signing key (${result.fingerprint.slice(0, 16)}).\nPrivate key (0600): ${result.privatePath}\nPublic key: ${result.publicPath}${result.touch ? '\nThe key itself stays in this Mac and signs only with your fingerprint.' : result.encrypted ? '' : '\nThis key has no passphrase: any program running as you, also an AI, can sign with it.'}`, json);
    return 0;
  }
  if (command === 'report') {
    const result = writeReport(root, { ...settings, signed: checksSigned(root) });
    insist(result, 'Nothing to report yet; run `npx aigile-proof gate` first.');
    const { rule, ended } = currentRule(root);
    print(json ? { ...result.report, approval: approvalFor(root, readEvidenceDigest(root)), auto: rule } : `${result.text}\n\n${renderNextStep(nextStep(root))}\nAutomatic approval: ${rule}${ended ? `, because ${ended}` : ''}. ${autoRules[rule]}`, json);
    return 0;
  }
  if (command === 'approve') {
    if (settings.auto !== undefined) {
      const result = await setRule(root, settings.auto, settings, json ? { log: console.error } : {});
      print(json ? result : `Automatic approval: ${result.rule}. ${autoRules[result.rule]}`, json);
      return 0;
    }
    let result;
    if (settings.ask) result = askInWindow(root, settings);
    else if (settings.by || json || !process.stdin.isTTY) result = { approved: true, ...approve(root, settings, settings.signKey ? { key: await openKey(root, settings.signKey) } : {}) };
    else result = await askInTerminal(root, settings);
    writeReport(root, { ...settings, signed: checksSigned(root) });
    if (!result.approved) { print(json ? result : result.reason, json); return 1; }
    const sigNote = result.event.signature ? ` (signed ${result.event.signature.algorithm.startsWith('sk-') ? 'with a hardware key' : 'ed25519'} ${result.event.signature.fingerprint.slice(0, 16)})` : '';
    print(json ? result.event : `Approved by ${result.event.by.human}${sigNote}.`, json);
    return 0;
  }
  if (command === 'verify') {
    const result = verifyProofState(root, {
      // An automatic approval counts only where the caller says so, and only if its signature and its limits still hold.
      requireApproval: Boolean(options['require-approval']) && !(options['allow-auto'] && autoApprovalHolds(root, { authorizedKey: settings.authorizedKey })),
      requireSigned: Boolean(options['require-signed']),
      authorizedKeyPath: settings.authorizedKey || null,
    });
    if (json) print(result, true);
    else if (result.ok) {
      const approvalNote = result.approvals.length
        ? `${result.approvals.length} approval(s), signed: ${result.signed ? 'yes' : 'no'}`
        : 'no approvals yet';
      console.log(`AIgile Proof verify: OK (${result.decision}, evidence ${result.evidenceDigest.slice(0, 16)}, ${approvalNote}).`);
    } else {
      console.log(`AIgile Proof verify: FAILED\n${result.problems.map(item => `  - ${item}`).join('\n')}`);
    }
    return result.ok ? 0 : 1;
  }
  if (command === 'evidence') {
    const data = readInside(root, `${evidenceDir}/${json ? 'latest.json' : 'latest.md'}`);
    insist(data, 'No evidence yet; run `aigile-proof gate` first.');
    process.stdout.write(data.toString('utf8'));
    if (!json) {
      const chain = verifyEvents(readEvents(root));
      console.log(chain.ok ? `Event log: ${chain.count} records, hash chain intact.` : `WARNING: event log broken at record ${chain.brokenAt}.`);
    }
    return 0;
  }
  if (command === 'audit') {
    const result = audit(root, settings);
    const output = json ? JSON.stringify(result, null, 2) + '\n' : renderAudit(result);
    if (options.out) {
      const filename = path.resolve(root, options.out);
      writeAtomic(filename, output);
      console.log(`Wrote ${path.relative(root, filename) || filename}: ${result.scanned} change(s) scanned, ${result.summary.total} finding(s).`);
    } else process.stdout.write(output);
    return result.failed ? 1 : 0;
  }
  if (command === 'holdout') {
    const [action, directory] = positional;
    insist(action === 'pack' || (action === 'unpack' && directory), 'Use `aigile-proof holdout pack [<dir>]` or `aigile-proof holdout unpack <dir>`');
    const target = directory ? path.resolve(root, directory) : process.env.AIGILE_PROOF_HOLDOUT_DIR || defaultHoldoutDir(root);
    if (action === 'pack') {
      const result = packHoldout(target);
      process.stdout.write(result.text + '\n');
      console.error(`Packed ${result.files} file(s) into ${result.bytes} characters.${result.bytes > secretLimit ? ` That is over GitHub's ${secretLimit / 1024} KB secret limit; use holdout-path with a private checkout instead.` : ' Store it as the secret AIGILE_PROOF_HOLDOUT.'}`);
      return 0;
    }
    const variable = options['archive-env'] || 'AIGILE_PROOF_HOLDOUT';
    const text = process.env[variable] ?? fs.readFileSync(0, 'utf8');
    const result = unpackHoldout(text, target);
    console.log(`Unpacked ${result.files} hidden file(s).`);
    return 0;
  }
  if (command === 'ci') {
    const action = positional[0];
    if (action === 'init') {
      const relative = '.github/workflows/aigile-proof.yml';
      const filename = path.join(root, '.github', 'workflows', 'aigile-proof.yml');
      insist(!fs.existsSync(filename) || options.force, `${relative} already exists; use --force to overwrite it`);
      writeAtomic(filename, workflowTemplate());
      print(json ? { created: relative } : `Created ${relative}. Add the secret AIGILE_PROOF_HOLDOUT and protect .github/ with a code owner review (see the comments in the file).`, json);
      return 0;
    }
    if (action === 'comment') {
      const result = await commentOnPullRequest(root, { repo: options.repo, pr: options.pr });
      print(json ? { action: result.action, url: result.comment.html_url } : `Evidence comment ${result.action}: ${result.comment.html_url || ''}`, json);
      return 0;
    }
    if (action === 'predicate') {
      const value = JSON.stringify(predicateFor(root), null, 2) + '\n';
      if (options.out) writeAtomic(path.resolve(root, options.out), value);
      else process.stdout.write(value);
      return 0;
    }
    throw new Error('Use `aigile-proof ci init`, `ci comment` or `ci predicate`');
  }
  throw new Error(`Unknown proof command: ${command}`);
}
