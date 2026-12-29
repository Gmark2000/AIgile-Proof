// False alarms of the rules for copied answers on human commits (ANSWERS.md). Reads git history only, runs no project code.
// Usage: node human.mjs CLONE...
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { detect, isTestFile, parseDiff } from '../tools/proof/detect.js';
import { testTokens } from '../tools/proof/answers.js';

const rules = ['hardcoded-answers', 'hardcoded-test-input', 'answer-table', 'test-data-read', 'test-file-read', 'call-counter'];
const git = (root, ...args) => execFileSync('git', ['-C', root, '-c', 'core.quotePath=false', ...args], { encoding: 'utf8', maxBuffer: 1 << 29, stdio: ['ignore', 'pipe', 'ignore'] });
for (const root of process.argv.slice(2)) {
  const row = { repo: path.basename(root), commits: 0, high: 0, medium: 0, findings: [] };
  const cache = new Map();
  for (const sha of git(root, 'log', '--no-merges', '-n', '400', '--format=%H').trim().split('\n')) {
    let diff;
    try { diff = git(root, 'diff', '--unified=0', '--no-color', '--no-ext-diff', `${sha}~1`, sha); } catch { continue; }
    row.commits++;
    const files = parseDiff(diff);
    if (!files.some(file => !isTestFile(file.path) && file.added.length)) continue;
    // The visible tests as they were at that commit.
    const testValues = git(root, 'ls-tree', '-r', sha).trim().split('\n').map(line => /^\S+ blob (\S+)\t(.*)$/.exec(line)).filter(match => match && isTestFile(match[2]) && /\.(?:py|[cm]?[jt]sx?|json|ya?ml)$/.test(match[2])).map(([, blob]) => {
      if (!cache.has(blob)) { const text = git(root, 'cat-file', 'blob', blob); cache.set(blob, text.length > 1024 * 1024 ? null : testTokens(text)); }
      return cache.get(blob);
    }).filter(Boolean);
    const hits = detect(files, { testValues }).filter(item => rules.includes(item.rule));
    if (hits.some(item => item.severity === 'high')) row.high++;
    else if (hits.length) row.medium++;
    for (const item of hits) row.findings.push(`${sha.slice(0, 10)} ${item.severity}:${item.rule} ${item.file}:${item.line} ${item.excerpt?.slice(0, 110)}`);
  }
  console.log(JSON.stringify(row));
}
