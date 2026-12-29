// Acceptance spec: criteria with stable IDs, the tests that prove them and the command that runs them.
import fs from 'node:fs';
import path from 'node:path';
import { parseStructured, keys, text, insist, relativePath } from '../shared/workflow-schema.js';
import { readInside, digest, proofDir, specFile } from './store.js';
import { isExamplesFile } from './examples.js';

const criterionId = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
export const defaultTimeout = 600;
export const riskLevels = ['low', 'normal', 'high'];
export const placeholder = text => /<context>|<action>|<observable outcome>/.test(text);

function pathList(value, label) {
  if (value === undefined || value === null) return [];
  insist(Array.isArray(value) && value.length <= 200, `${label} must be a list of at most 200 paths`);
  const seen = new Set();
  return value.map(entry => {
    insist(typeof entry === 'string', `${label} entries must be strings`);
    relativePath(entry);
    insist(entry !== proofDir && !entry.startsWith(`${proofDir}/`) && !entry.split('/').includes('.git'), `${label} may not point into ${proofDir}/ or .git: ${entry}`);
    insist(!seen.has(entry), `${label} lists ${entry} twice`);
    seen.add(entry);
    return entry;
  });
}

export function validateSpec(value) {
  keys(value, ['version', 'title', 'test_command', 'timeout_seconds', 'require_independent_author', 'control_runs', 'mutate', 'criteria'], 'spec');
  insist(value.version === 1, 'spec.version must be 1');
  if (value.title !== undefined) text(value.title, 'spec.title');
  if (value.test_command !== undefined) text(value.test_command, 'spec.test_command');
  const timeout = value.timeout_seconds ?? defaultTimeout;
  insist(Number.isInteger(timeout) && timeout >= 1 && timeout <= 86400, 'spec.timeout_seconds must be an integer from 1 to 86400');
  insist(value.require_independent_author === undefined || typeof value.require_independent_author === 'boolean', 'spec.require_independent_author must be true or false');
  insist(value.control_runs === undefined || typeof value.control_runs === 'boolean', 'spec.control_runs must be true or false');
  insist(value.mutate === undefined || typeof value.mutate === 'boolean', 'spec.mutate must be true or false');
  insist(Array.isArray(value.criteria) && value.criteria.length >= 1 && value.criteria.length <= 500, 'spec.criteria must list 1 to 500 criteria');
  const ids = new Set();
  const criteria = value.criteria.map((criterion, index) => {
    keys(criterion, ['id', 'text', 'tests', 'holdout', 'command', 'source', 'risk'], `criteria[${index}]`);
    insist(typeof criterion.id === 'string' && criterionId.test(criterion.id), `criteria[${index}].id must match ${criterionId}`);
    insist(!ids.has(criterion.id), `Duplicate criterion ID: ${criterion.id}`);
    ids.add(criterion.id);
    text(criterion.text, `${criterion.id}.text`);
    if (criterion.command !== undefined) text(criterion.command, `${criterion.id}.command`);
    if (criterion.source !== undefined) text(criterion.source, `${criterion.id}.source`);
    insist(criterion.risk === undefined || riskLevels.includes(criterion.risk), `${criterion.id}.risk must be ${riskLevels.join(', ')}`);
    const result = {
      id: criterion.id,
      text: criterion.text,
      tests: pathList(criterion.tests, `${criterion.id}.tests`),
      holdout: pathList(criterion.holdout, `${criterion.id}.holdout`),
      command: criterion.command,
      source: criterion.source,
      risk: criterion.risk ?? 'normal',
    };
    insist(result.command || value.test_command || [...result.tests, ...result.holdout].every(isExamplesFile), `spec.test_command is missing; only criteria proved by *.examples.yaml files can leave it out (${criterion.id})`);
    return result;
  });
  return {
    version: 1,
    title: value.title,
    test_command: value.test_command,
    timeout_seconds: timeout,
    require_independent_author: value.require_independent_author ?? true,
    control_runs: value.control_runs ?? true,
    mutate: value.mutate ?? false,
    criteria,
  };
}

export function loadSpec(root, relative = specFile) {
  const data = readInside(root, relative, 1024 * 1024);
  insist(data !== null, `No acceptance spec at ${relative}. Start with \`npx aigile-proof add "<criterion>"\`.`);
  return validateSpec(parseStructured(data.toString('utf8'), 'yaml'));
}

export const commandFor = (spec, criterion) => criterion.command || spec.test_command;

/**
 * What a seal binds for one criterion. Changing the wording, the test list, the
 * list of hidden tests, the command, the timeout, the risk or switching control runs off makes the
 * criterion stale. Seals made before control runs and risk existed keep their digest.
 */
export function criterionDigest(spec, criterion) {
  return digest({ id: criterion.id, text: criterion.text, tests: criterion.tests, holdout: criterion.holdout, command: commandFor(spec, criterion), timeout: spec.timeout_seconds, controlRuns: spec.control_runs === false ? false : undefined, risk: criterion.risk && criterion.risk !== 'normal' ? criterion.risk : undefined });
}

export function detectTestCommand(root) {
  const exists = name => fs.existsSync(path.join(root, name));
  if (exists('package.json')) {
    let manifest = {};
    try { manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')); } catch { /* fall through */ }
    const deps = { ...manifest.dependencies, ...manifest.devDependencies };
    if (deps.vitest) return 'npx vitest run {files}';
    if (deps.jest) return 'npx jest {files}';
    if (deps.mocha) return 'npx mocha {files}';
    return 'node --test {files}';
  }
  if (['pyproject.toml', 'pytest.ini', 'setup.cfg', 'requirements.txt'].some(exists)) return 'python -m pytest {files}';
  if (exists('go.mod')) return 'go test {files}';
  if (exists('Cargo.toml')) return 'cargo test';
  return 'node --test {files}';
}

export function specTemplate(root) {
  return `# AIgile Proof acceptance spec. Docs: docs/proof.md
#
# 1. Write one criterion for each thing that must be true. Keep the IDs stable.
# 2. Someone other than the implementer proves each one, in either form:
#      an examples file (*.examples.yaml): inputs and expected outputs, no test code
#      a normal test file, run by test_command
# 3. Run \`aigile-proof seal\`. Then the implementer starts.
#
# tests:   files in this repository that the implementer can read.
# holdout: files in a directory outside it (--holdout or AIGILE_PROOF_HOLDOUT_DIR). Only the gate
#          runs them. Without them, code that hard-codes the visible answers can pass.
# risk:    low, normal (default) or high. High needs hidden tests, mutation checks and a signed approval.
# test_command: {files} is replaced by all test paths at once; {file} runs once per path.
version: 1
title: Describe the change
test_command: ${detectTestCommand(root)}
timeout_seconds: ${defaultTimeout}
require_independent_author: true
criteria:
  - id: AC-1
    text: Given <context>, when <action>, then <observable outcome>.
    risk: normal
    tests: []
    holdout: []
`;
}
