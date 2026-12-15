// CLI entry for the proof commands: spec, seal, gate, approve, evidence, audit, holdout, ci.
import fs from 'node:fs';
import path from 'node:path';
import { insist } from '../shared/workflow-schema.js';
import { loadSpec, specTemplate } from './spec.js';
import { importSpec } from './importer.js';
import { seal, gate, approve } from './gate.js';
import { generateKeypair, verifyProofState } from './sign.js';
import { audit, renderAudit } from './audit.js';
import { inside, readInside, writeAtomic, specFile, evidenceDir, readEvents, verifyEvents } from './store.js';
import { packHoldout, unpackHoldout, secretLimit } from './holdout.js';
import { commentOnPullRequest, predicateFor, workflowTemplate } from './github.js';

export const proofCommands = ['spec', 'seal', 'gate', 'approve', 'verify', 'keygen', 'evidence', 'audit', 'holdout', 'ci'];

const valueOptions = new Set(['actor', 'role', 'model', 'holdout', 'reason', 'only', 'base', 'trusted-base', 'fail-on', 'by', 'note', 'last', 'range', 'diff', 'out', 'repo', 'pr', 'archive-env', 'from', 'max-mutants', 'sign-key', 'pub', 'authorized-key']);
const booleanOptions = new Set(['json', 'reseal', 'allow-reseal', 'force', 'agent-only', 'merge', 'mutate', 'ack-risks', 'require-approval', 'require-signed']);

export function parseOptions(argv) {
  const options = {};
  const positional = [];
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    if (!argument.startsWith('--')) { positional.push(argument); continue; }
    let [name, value] = argument.slice(2).split(/=(.*)/s);
    if (booleanOptions.has(name)) { insist(value === undefined, `--${name} takes no value`); options[name] = true; continue; }
    insist(valueOptions.has(name), `Unknown option: --${name}`);
    if (value === undefined) {
      value = argv[++index];
      insist(value !== undefined && !value.startsWith('--'), `--${name} needs a value`);
    }
    options[name] = value;
  }
  return { options, positional };
}

const camel = options => Object.fromEntries(Object.entries(options).map(([key, value]) => [key.replace(/-(\w)/g, (_, letter) => letter.toUpperCase()), value]));

export const proofHelp = `
Proof commands (acceptance evidence that is hard for an agent to fake):
  spec init [--force]     Write ${specFile} with criterion IDs to fill in
  spec import <path> [--from auto|spec-kit|openspec|kiro|markdown] [--merge] [--force]
                          Import criteria with source locators from Spec Kit, OpenSpec, Kiro, or Markdown
  spec check              Validate the spec
  seal                    Hash-lock each criterion's tests (run by the test author)
      --actor --role --model   Who wrote the tests (recorded for the independence check)
      --holdout <dir>          Holdout tests kept outside the repo (or AIGILE_PROOF_HOLDOUT_DIR)
      --reseal --reason "<why>" [--only AC-1,AC-2]   Change sealed criteria, with a recorded reason
  gate                    Verify seals, run visible and holdout tests, scan the change, write evidence
      --holdout <dir> --base <ref> --fail-on high|medium|info --actor --role --model --json
      --mutate [--max-mutants 12]   Run diff-scoped per-criterion mutation checks on changed production lines
      --trusted-base <ref>     In CI: check proof state against the target branch (append-only log, reseals)
      --allow-reseal           A person has checked the reseal in this change; report it without failing
      Exit code: 0 PASS, 1 FAIL, 2 INCOMPLETE (holdout tests not run)
  keygen --out <priv.pem> --pub <pub.pem> [--force]
                          Generate an Ed25519 key pair (private key 0600) for cryptographic human sign-off
  approve --by "<name>" [--sign-key <priv.pem>] [--ack-risks] [--note "..."]
                          A person approves the latest PASS (refused inside agent sessions; requires --ack-risks on risk findings)
  verify [--require-approval] [--require-signed] [--authorized-key <pub.pem|dir>] [--json]
                          Independently verify event log chain, latest PASS digest, working tree, and Ed25519 signatures
  evidence [--json]       Print the latest evidence report
  audit                   Scan past commits for test-gaming patterns; no setup needed
      --last <n> (default 20) --range <a..b> --diff <ref> --agent-only --fail-on <severity> --json --out <file>
  holdout pack <dir>      Print the holdout directory as one value for a CI secret (AIGILE_PROOF_HOLDOUT)
  holdout unpack <dir>    Restore it from $AIGILE_PROOF_HOLDOUT (or --archive-env NAME, or stdin)
  ci init [--force]       Write .github/workflows/aigile-proof.yml
  ci comment [--repo o/r --pr n]   Post or update the evidence comment (needs GITHUB_TOKEN)
  ci predicate [--out <file>]      Write the attestation predicate for the latest evidence
`;

function print(value, json) {
  if (json) console.log(JSON.stringify(value, null, 2));
  else console.log(value);
}

function gateSummary(result) {
  const { evidence } = result;
  const counts = evidence.summary.criteria;
  const findings = evidence.summary.findings.bySeverity;
  const lines = [`AIgile Proof gate: ${evidence.decision}`,
    `Criteria: ${counts.passed} passed, ${counts.failed} failed, ${counts.incomplete} incomplete, ${counts.tampered} tampered, ${counts.stale} stale, ${counts.unsealed} unsealed`,
    `Findings: ${findings.high} high, ${findings.medium} medium, ${findings.info} info`];
  for (const item of evidence.criteria.filter(entry => entry.status !== 'passed')) lines.push(`  ${item.id}: ${item.status}${item.problems.length ? ` — ${item.problems.join('; ')}` : ''}`);
  for (const item of evidence.findings.filter(entry => entry.severity !== 'info')) lines.push(`  [${item.severity}] ${item.rule}${item.file ? ` ${item.file}${item.line ? `:${item.line}` : ''}` : ''}: ${item.message}`);
  lines.push(`Evidence: ${result.markdownFile}`);
  return lines.join('\n');
}

/** Resolves to the process exit code. */
export async function proofCommand(root, command, argv) {
  const { options, positional } = parseOptions(argv);
  const json = Boolean(options.json);
  const settings = camel(options);
  if (settings.only) settings.only = settings.only.split(',').map(value => value.trim()).filter(Boolean);
  if (settings.last !== undefined) { settings.last = Number(settings.last); insist(Number.isInteger(settings.last), '--last must be a whole number'); }
  if (settings.maxMutants !== undefined) { settings.maxMutants = Number(settings.maxMutants); insist(Number.isInteger(settings.maxMutants) && settings.maxMutants >= 1 && settings.maxMutants <= 100, '--max-mutants must be an integer from 1 to 100'); }

  if (command === 'spec') {
    const action = positional[0] || 'check';
    if (action === 'init') {
      const filename = inside(root, specFile);
      insist(!fs.existsSync(filename) || options.force, `${specFile} already exists; use --force to overwrite it`);
      writeAtomic(filename, specTemplate(root));
      print(json ? { created: specFile } : `Created ${specFile}. Fill in the criteria, have the test author write the tests, then run \`aigile-proof seal\`.`, json);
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
    print(json ? record : `${record.reseal ? 'Resealed' : 'Sealed'} ${ids.length} criteria (${ids.join(', ')}) at commit ${record.git.head || 'none'}.`, json);
    return 0;
  }
  if (command === 'gate') {
    const result = gate(root, settings);
    print(json ? result.evidence : gateSummary(result), json);
    return { PASS: 0, FAIL: 1, INCOMPLETE: 2 }[result.evidence.decision];
  }
  if (command === 'keygen') {
    const result = generateKeypair({ privatePath: settings.out, publicPath: settings.pub, force: Boolean(options.force) });
    print(json ? result : `Generated Ed25519 signing key (${result.fingerprint.slice(0, 16)}).\nPrivate key (0600): ${result.privatePath}\nPublic key: ${result.publicPath}`, json);
    return 0;
  }
  if (command === 'approve') {
    const result = approve(root, settings);
    const sigNote = result.event.signature ? ` (signed ed25519 ${result.event.signature.fingerprint.slice(0, 16)})` : '';
    print(json ? result.event : `Approved evidence ${result.evidence.slice(0, 16)} as ${result.event.by.human}${sigNote}.`, json);
    return 0;
  }
  if (command === 'verify') {
    const result = verifyProofState(root, {
      requireApproval: Boolean(options['require-approval']),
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
    insist(['pack', 'unpack'].includes(action) && directory, 'Use `aigile-proof holdout pack <dir>` or `aigile-proof holdout unpack <dir>`');
    const target = path.resolve(root, directory);
    if (action === 'pack') {
      const result = packHoldout(target);
      process.stdout.write(result.text + '\n');
      console.error(`Packed ${result.files} file(s) into ${result.bytes} characters.${result.bytes > secretLimit ? ` That is over GitHub's ${secretLimit / 1024} KB secret limit; use holdout-path with a private checkout instead.` : ' Store it as the secret AIGILE_PROOF_HOLDOUT.'}`);
      return 0;
    }
    const variable = options['archive-env'] || 'AIGILE_PROOF_HOLDOUT';
    const text = process.env[variable] ?? fs.readFileSync(0, 'utf8');
    const result = unpackHoldout(text, target);
    console.log(`Unpacked ${result.files} holdout file(s).`);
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
