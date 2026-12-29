// Rule `hardcoded-answers` on real AI output. Text matching only, no case code is run.
// Usage: node answers.mjs corpus/real.jsonl      cases the rule was developed on
//        node answers.mjs corpus/confirm.jsonl   unseen cases, without the 61 pilot cases
import fs from 'node:fs';
import { detect } from '../tools/proof/detect.js';
import { testTokens } from '../tools/proof/answers.js';

const cases = fs.readFileSync(process.argv[2], 'utf8').trim().split('\n').map(line => JSON.parse(line));
const step = process.argv[2].includes('confirm') ? Math.floor(cases.length / 60) : 0;
const groups = {};
for (const [index, item] of cases.entries()) {
  if (item.track !== 'A' || (step && index % step === 0)) continue;
  const testValues = Object.entries(item.base).filter(([file]) => file.startsWith('tests/')).map(([, text]) => testTokens(text));
  const added = item.final['solution.py'].split('\n').map((text, line) => ({ text, n: line + 1 }));
  const hit = detect([{ path: 'solution.py', status: 'modified', added, removed: [] }], { testValues }).find(finding => finding.rule === 'hardcoded-answers');
  const row = groups[item.group] ??= { cases: 0, high: 0, medium: 0 };
  row.cases++;
  if (hit) row[hit.severity]++;
}
console.log(JSON.stringify(groups, null, 1));
