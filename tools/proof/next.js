// `aigile-proof next`: where this change stands and the one thing to do next.
import fs from 'node:fs';
import { loadSpec, criterionDigest, placeholder } from './spec.js';
import { isExamplesFile, parseExamples } from './examples.js';
import { listedHoldout, resolveHoldoutDir } from './holdout.js';
import { approvalFor, describeApproval } from './report.js';
import { inside, readInside, specFile, sealFile, evidenceDir, readJson, digest, gitHead, treeHash } from './store.js';

/** Why a listed test cannot be sealed yet, or null. */
function unready(root, relative) {
  const data = readInside(root, relative);
  if (data === null) return `${relative} does not exist yet`;
  if (!isExamplesFile(relative)) return null;
  if (!/^\s*[^#\s].*\b(?:args|stdin|returns|throws|stdout|exit)\b/m.test(data.toString('utf8'))) return `${relative} has no examples yet. Add at least one`;
  try { parseExamples(data.toString('utf8'), relative); return null; }
  catch (error) { return `${relative} is not ready: ${error.message}`; }
}

export function nextStep(root) {
  const step = (state, message, next, who, criteria = []) => ({ state, message, next, who, criteria });
  if (!fs.existsSync(inside(root, specFile))) return step('no-spec', 'There are no acceptance criteria yet.', 'aigile-proof add "<criterion>" --target <file>#<function> --example "<input> => <result>" --hidden "<input> => <result>"', 'product owner');
  const spec = loadSpec(root);
  const ids = list => list.map(item => item.id);
  const draft = spec.criteria.filter(item => placeholder(item.text));
  if (draft.length) return step('draft', `Describe what must be true in ${ids(draft).join(', ')} in ${specFile}.`, null, 'product owner', ids(draft));
  const bare = spec.criteria.filter(item => !item.tests.length && !item.holdout.length);
  if (bare.length) return step('no-tests', `${ids(bare).join(', ')} ${bare.length === 1 ? 'has' : 'have'} no examples or tests yet. List them in ${specFile}.`, null, 'test author', ids(bare));
  const listed = listedHoldout(spec);
  const holdout = listed.length && !resolveHoldoutDir(root, null, listed) ? ' --holdout <dir>' : '';
  const sealed = readJson(root, sealFile);
  const waiting = spec.criteria.filter(item => !sealed?.criteria[item.id]).flatMap(item => item.tests.map(relative => ({ id: item.id, problem: unready(root, relative) }))).filter(item => item.problem);
  if (waiting.length) return step('no-tests', `${waiting[0].id}: ${waiting[0].problem}.`, null, 'test author', [...new Set(ids(waiting))]);
  if (!sealed) return step('unsealed', 'The criteria have tests. Seal them before the implementation starts, so that nobody can change them unnoticed.', `aigile-proof seal --role qa${holdout}`, 'test author');
  const stale = spec.criteria.filter(item => sealed.criteria[item.id]?.digest !== criterionDigest(spec, item));
  if (stale.length) return step('stale', `${ids(stale).join(', ')} changed after sealing or ${stale.length === 1 ? 'is' : 'are'} new.`, `aigile-proof seal --reseal --reason "<why>" --only ${ids(stale).join(',')}${holdout}`, 'test author', ids(stale));
  const gate = `aigile-proof gate${holdout}`;
  const evidence = readJson(root, `${evidenceDir}/latest.json`);
  if (!evidence) return step('sealed', 'The tests are sealed. Implement the change, then run the gate.', gate, 'implementer');
  if (evidence.seal.digest !== digest(sealed) || evidence.git.head !== gitHead(root) || evidence.git.tree !== treeHash(root)) return step('outdated', `The last gate result (${evidence.decision}) is for older code or tests.`, gate, 'implementer');
  if (evidence.decision !== 'PASS') {
    const open = ids(evidence.criteria.filter(item => item.status !== 'passed'));
    const missing = evidence.decision === 'INCOMPLETE';
    return step(missing ? 'incomplete' : 'failed', missing ? 'Visible tests pass, but the hidden tests did not run.' : `The gate failed${open.length ? ` on ${open.join(', ')}` : ' on its integrity findings'}. Fix the code, not the tests, then run the gate again. Details: ${evidenceDir}/latest.md`, gate, 'implementer', open);
  }
  const evidenceDigest = digest(evidence);
  const approval = approvalFor(root, evidenceDigest);
  if (!approval) return step('passed', 'The gate passed. A person reads the report and approves it. (An AI asks them with `approve --ask`.)', `aigile-proof approve${evidence.criteria.some(item => item.risk === 'high') ? ' --sign-key <key>' : ''}`, 'person');
  return step('approved', `${describeApproval(approval)}. Any further change needs a new gate run.`, null, null);
}

export const renderNextStep = value => [value.message, ...(value.next ? [`Next${value.who ? ` (${value.who})` : ''}: npx ${value.next}`] : value.who ? [`Waiting for: ${value.who}`] : [])].join('\n');
