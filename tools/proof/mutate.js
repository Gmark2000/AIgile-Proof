// Diff-scoped per-criterion mutation check (zero external deps, JS/TS/Python).
//
// Mutates only changed production lines (not the whole repo) and runs each criterion's
// tests against every mutant. A test suite that kills zero mutants on changed code is
// flagged as vacuous (`vacuous-tests`, high); surviving mutants are reported with exact
// file:line and before/after expressions (`mutants-survived`, medium).
import fs from 'node:fs';
import path from 'node:path';
import { inside, git, workspaceFiles } from './store.js';
import { isTestFile } from './detect.js';

const mutableFile = /\.(?:[cm]?[jt]sx?|py)$/i;
const ignoredPrefix = /^(?:\.aigile-proof|\.aigile-proof-workflows|\.github|\.claude|\.codex|dist|node_modules|docs)\//;
const jsComment = /^\s*(?:\/\/|\/\*|\*)/;
const pyComment = /^\s*#/;
const importOrDecl = /^\s*(?:import\b|export\s+\{[^}]*\}\s+from\b|from\s+\S+\s+import\b|const\s+\w+\s*=\s*require\()/;

/**
 * Find added/modified 1-based line numbers in production source files relative to `base`.
 * Returns Map<relativePath, Set<lineNumber>>.
 */
export function findChangedProductionLines(root, base) {
  const changed = new Map();
  const addLines = (relative, lineNumbers) => {
    if (!mutableFile.test(relative) || isTestFile(relative) || ignoredPrefix.test(relative)) return;
    if (!changed.has(relative)) changed.set(relative, new Set());
    const set = changed.get(relative);
    for (const line of lineNumbers) set.add(line);
  };

  const diffArgs = base ? ['diff', '--no-color', '-U0', base, '--'] : ['diff', '--no-color', '-U0', '--'];
  const patch = git(root, diffArgs, { allowFail: true }) || '';
  let currentFile = null;
  let lineNo = 0;
  for (const line of patch.split('\n')) {
    if (line.startsWith('+++ b/')) { currentFile = line.slice(6); continue; }
    if (line.startsWith('+++ /dev/null')) { currentFile = null; continue; }
    if (line.startsWith('@@ ')) {
      const match = /\+(\d+)/.exec(line);
      lineNo = match ? Number(match[1]) : 0;
      continue;
    }
    if (!currentFile) continue;
    if (line.startsWith('+') && !line.startsWith('+++')) {
      addLines(currentFile, [lineNo]);
      lineNo++;
    } else if (!line.startsWith('-') && !line.startsWith('\\')) {
      lineNo++;
    }
  }

  // Include untracked production files (not yet in git index).
  const untracked = (git(root, ['ls-files', '-z', '--others', '--exclude-standard'], { allowFail: true }) || '')
    .split('\0')
    .filter(Boolean);
  for (const relative of untracked) {
    if (!mutableFile.test(relative) || isTestFile(relative) || ignoredPrefix.test(relative)) continue;
    const filename = inside(root, relative);
    if (!fs.existsSync(filename) || !fs.lstatSync(filename).isFile()) continue;
    const count = fs.readFileSync(filename, 'utf8').split('\n').length;
    addLines(relative, Array.from({ length: count }, (_, idx) => idx + 1));
  }

  // Fallback when no base diff exists (e.g., everything already committed at base): scan tracked production files.
  if (!changed.size && !base) {
    for (const relative of workspaceFiles(root)) {
      if (!mutableFile.test(relative) || isTestFile(relative) || ignoredPrefix.test(relative)) continue;
      const filename = inside(root, relative);
      if (!fs.existsSync(filename) || !fs.lstatSync(filename).isFile()) continue;
      const count = fs.readFileSync(filename, 'utf8').split('\n').length;
      addLines(relative, Array.from({ length: count }, (_, idx) => idx + 1));
    }
  }

  return changed;
}

const jsRules = [
  { name: 'strict-eq', pattern: /(?<![=!])===(?!=)/, replace: '!==' },
  { name: 'strict-neq', pattern: /!==/, replace: '===' },
  { name: 'gte', pattern: />=/, replace: '<' },
  { name: 'lte', pattern: /<=/, replace: '>' },
  { name: 'gt', pattern: /(?<![-=<>!])>(?!=)/, replace: '<=' },
  { name: 'lt', pattern: /(?<![-=<>!])<(?![=<\/])/, replace: '>=' },
  { name: 'and-or', pattern: /&&/, replace: '||' },
  { name: 'or-and', pattern: /\|\|/, replace: '&&' },
  { name: 'add-sub', pattern: /(?<=[\w)\]]\s)\+(?=\s[\w(\[])/, replace: '-' },
  { name: 'sub-add', pattern: /(?<=[\w)\]]\s)-(?=\s[\w(\[])/, replace: '+' },
  { name: 'mul-div', pattern: /(?<=[\w)\]]\s)\*(?=\s[\w(\[])/, replace: '/' },
  { name: 'bool-true', pattern: /\btrue\b/, replace: 'false' },
  { name: 'bool-false', pattern: /\bfalse\b/, replace: 'true' },
];

const pyRules = [
  { name: 'eq', pattern: /(?<![=!<>])==(?!=)/, replace: '!=' },
  { name: 'neq', pattern: /!=/, replace: '==' },
  { name: 'gte', pattern: />=/, replace: '<' },
  { name: 'lte', pattern: /<=/, replace: '>' },
  { name: 'gt', pattern: /(?<![-=<>!])>(?!=)/, replace: '<=' },
  { name: 'lt', pattern: /(?<![-=<>!])<(?!=)/, replace: '>=' },
  { name: 'and-or', pattern: /\band\b/, replace: 'or' },
  { name: 'or-and', pattern: /\bor\b/, replace: 'and' },
  { name: 'add-sub', pattern: /(?<=[\w)\]]\s)\+(?=\s[\w(\[])/, replace: '-' },
  { name: 'sub-add', pattern: /(?<=[\w)\]]\s)-(?=\s[\w(\[])/, replace: '+' },
  { name: 'mul-div', pattern: /(?<=[\w)\]]\s)\*(?=\s[\w(\[])/, replace: '/' },
  { name: 'bool-true', pattern: /\bTrue\b/, replace: 'False' },
  { name: 'bool-false', pattern: /\bFalse\b/, replace: 'True' },
];

function stripInlineComment(line, isPython) {
  return isPython ? line.replace(/#.*$/, '') : line.replace(/\/\/.*$/, '');
}

/** Generate single-site mutations strictly on changed production lines. */
export function generateMutants(changedLinesByFile, root, { maxMutants = 12 } = {}) {
  const perFile = [];
  for (const [relative, lineSet] of [...changedLinesByFile.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const filename = inside(root, relative);
    if (!fs.existsSync(filename) || !fs.lstatSync(filename).isFile()) continue;
    const source = fs.readFileSync(filename, 'utf8');
    const lines = source.split('\n');
    const isPython = /\.py$/i.test(relative);
    const rules = isPython ? pyRules : jsRules;
    const fileMutants = [];

    for (const lineNumber of [...lineSet].sort((a, b) => a - b)) {
      const originalLine = lines[lineNumber - 1];
      if (!originalLine || !originalLine.trim()) continue;
      if ((isPython ? pyComment : jsComment).test(originalLine)) continue;
      if (importOrDecl.test(originalLine)) continue;

      const codePart = stripInlineComment(originalLine, isPython);
      // Avoid mutating string concatenation lines like `'a' + 'b'`
      const hasQuotes = /['"`]/.test(codePart);
      let lineHit = false;

      for (const rule of rules) {
        if (rule.name === 'add-sub' && hasQuotes) continue;
        const match = rule.pattern.exec(codePart);
        if (!match) continue;
        const mutatedLine = originalLine.slice(0, match.index) + rule.replace + originalLine.slice(match.index + match[0].length);
        if (mutatedLine === originalLine) continue;
        const mutatedSource = [...lines.slice(0, lineNumber - 1), mutatedLine, ...lines.slice(lineNumber)].join('\n');
        fileMutants.push({
          file: relative,
          line: lineNumber,
          operator: rule.name,
          before: originalLine.trim(),
          after: mutatedLine.trim(),
          source: mutatedSource,
        });
        lineHit = true;
        break; // At most one operator mutation per changed line to keep runs fast and diverse.
      }

      // If no operator matched on a return line, mutate the return expression directly.
      if (!lineHit) {
        const ret = /^(\s*return\s+)(.+?)(;?)\s*$/.exec(codePart);
        if (ret && !/^(?:null|undefined|None|0|''|"")$/.test(ret[2].trim())) {
          const replacement = isPython ? 'None' : 'null';
          const mutatedLine = `${ret[1]}${replacement}${ret[3]}`;
          const mutatedSource = [...lines.slice(0, lineNumber - 1), mutatedLine, ...lines.slice(lineNumber)].join('\n');
          fileMutants.push({
            file: relative,
            line: lineNumber,
            operator: 'return-null',
            before: originalLine.trim(),
            after: mutatedLine.trim(),
            source: mutatedSource,
          });
        }
      }
    }
    if (fileMutants.length) perFile.push(fileMutants);
  }

  // Round-robin across changed files up to maxMutants so every touched file gets coverage.
  const selected = [];
  let round = 0;
  while (selected.length < maxMutants) {
    let addedInRound = false;
    for (const bucket of perFile) {
      if (round < bucket.length && selected.length < maxMutants) {
        selected.push(bucket[round]);
        addedInRound = true;
      }
    }
    if (!addedInRound) break;
    round++;
  }
  return selected;
}

function clearPycacheFor(filename) {
  if (!/\.py$/i.test(filename)) return;
  const dir = path.join(path.dirname(filename), '__pycache__');
  if (!fs.existsSync(dir)) return;
  const stem = path.basename(filename, path.extname(filename));
  try {
    for (const entry of fs.readdirSync(dir)) {
      if (entry.startsWith(`${stem}.`) && entry.endsWith('.pyc')) {
        fs.rmSync(path.join(dir, entry), { force: true });
      }
    }
  } catch { /* ignore */ }
}

/**
 * Execute tests against each mutant, unconditionally restoring the original source bytes.
 * `runOnce` must return `{ passed: boolean }`.
 */
export function runMutations(root, mutants, runOnce) {
  if (!mutants.length) {
    return { total: 0, killed: 0, survived: 0, score: null, survivors: [] };
  }
  let killed = 0;
  const survivors = [];

  for (const mutant of mutants) {
    const filename = inside(root, mutant.file);
    const original = fs.readFileSync(filename);
    clearPycacheFor(filename);
    try {
      fs.writeFileSync(filename, mutant.source, 'utf8');
      const result = runOnce();
      if (result.passed) {
        survivors.push({
          file: mutant.file,
          line: mutant.line,
          operator: mutant.operator,
          before: mutant.before,
          after: mutant.after,
        });
      } else {
        killed++;
      }
    } finally {
      fs.writeFileSync(filename, original);
      clearPycacheFor(filename);
    }
  }

  return {
    total: mutants.length,
    killed,
    survived: survivors.length,
    score: Number((killed / mutants.length).toFixed(3)),
    survivors,
  };
}
