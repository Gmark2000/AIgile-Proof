// Control runs: after a test file passes, check that the same run could have failed.
//
// An exit code of 0 is weak evidence, because the code under test shares a process with the
// tests. It can end the process early, replace the assertion functions or read the expected
// values from the test file. Each of those makes a run pass whatever the tests say. So the
// gate runs a changed copy of the file that an honest run must fail:
//   canary:   the same tests plus one test that always fails
//   expected: the same tests with every recognisable expected value changed
// A control run that still passes means the first pass proves nothing.
import crypto from 'node:crypto';

const javascript = /\.[cm]?[jt]sx?$/i;
const python = /\.py$/i;
const literal = String.raw`(?:-?\d+(?:\.\d+)?|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|true|false|True|False)`;
const wholeLiteral = new RegExp(`^${literal}$`);
// A command that selects tests by name would leave the canary out, and so would `.only`.
const nameFilter = /(?:^|\s)(?:-t|-k|-g|-f|--grep|--fgrep|--testNamePattern|--test-name-pattern|--test-skip-pattern)(?=[\s=]|$)/;
const focused = /\b(?:test|it|describe|context|suite)\.only\s*\(/;

/** Why control runs do not apply to this file, or null when they do. */
export function controlUnsupported(relative, source, template) {
  if (!javascript.test(relative) && !python.test(relative)) return 'control runs support JavaScript, TypeScript and Python test files';
  if (!/\{files?\}/.test(template)) return 'the test command has no {files} or {file} placeholder';
  if (nameFilter.test(template)) return 'the test command selects tests by name';
  if (focused.test(source)) return 'the test file uses .only';
  return null;
}

/** A sibling name that the same test runner still picks up. */
export function controlName(relative) {
  const id = crypto.randomBytes(5).toString('hex');
  const slash = relative.lastIndexOf('/') + 1;
  const name = relative.slice(slash);
  const suffix = /(?:[._-](?:test|spec|e2e))?\.[^.]+$/i.exec(name);
  const stem = name.slice(0, suffix.index);
  return `${relative.slice(0, slash)}${stem}${python.test(name) ? '_' : '-'}${id}${suffix[0]}`;
}

const failingCalls = {
  equal: '(1, 2)', strictEqual: '(1, 2)', deepEqual: '([1], [2])', deepStrictEqual: '([1], [2])',
  notEqual: '(1, 1)', notStrictEqual: '(1, 1)', notDeepEqual: '([1], [1])', notDeepStrictEqual: '([1], [1])',
  ok: '(false)', match: "('a', /b/)", doesNotMatch: "('a', /a/)", throws: '(() => {})', isTrue: '(false)', isFalse: '(true)',
};

/** Failing calls to the assertion functions this file really uses. */
function assertionProbes(source) {
  const probes = [];
  for (const [method, call] of Object.entries(failingCalls)) {
    if (new RegExp(`(?<![\\w.])assert\\.${method}\\s*\\(`).test(source)) probes.push(`assert.${method}${call}`);
    else if (new RegExp(`import\\s*\\{[^}]*\\b${method}\\b[^}]*\\}\\s*from\\s*['"](?:node:)?assert`).test(source)) probes.push(`${method}${call}`);
  }
  if (/(?<![\w.])assert\s*\(/.test(source)) probes.push('assert(false)');
  if (/(?<![\w.])expect\s*\(/.test(source)) {
    if (/\)\s*\.(?:to|not\.to)\./.test(source)) probes.push('expect(1).to.equal(2)');
    for (const matcher of ['toBe', 'toEqual', 'toStrictEqual']) if (source.includes(`.${matcher}(`)) probes.push(`expect(1).${matcher}(2)`);
  }
  return probes;
}

/**
 * The file with one extra test that always fails. If an assertion function no longer
 * throws, the extra test passes instead, so the run passes and the gate notices.
 */
export function canaryVariant(relative, source) {
  const token = `aigile-proof-canary-${crypto.randomBytes(8).toString('hex')}`;
  if (python.test(relative)) {
    const methods = [...new Set([...source.matchAll(/\bself\.(assert(?:Equal|True|False|Is|In))\(/g)].map(match => match[1]))];
    const calls = { assertEqual: '(1, 2)', assertTrue: '(False)', assertFalse: '(True)', assertIs: '(1, 2)', assertIn: '(1, [2])' };
    const id = token.slice(-12);
    const usesUnittest = /\bunittest\b/.test(source);
    const body = [
      '', '', `def _aigile_canary_${id}(case=None):`, '    silent = []',
      ...methods.flatMap(method => ['    if case is not None:', '        try:', `            case.${method}${calls[method]}`, `            silent.append("${method}")`, '        except AssertionError:', '            pass']),
      '    if not silent:', `        raise AssertionError("${token}")`, '', '',
      ...(usesUnittest
        ? ['import unittest as _aigile_unittest', `class TestZzCanary${id}(_aigile_unittest.TestCase):`, `    def test_zz_canary_${id}(self):`, `        _aigile_canary_${id}(self)`]
        : /^\s*(?:async\s+)?def\s+test/m.test(source)
          ? [`def test_zz_canary_${id}():`, `    _aigile_canary_${id}()`]
          : [`_aigile_canary_${id}()`]),
      '',
    ].join('\n');
    // Put it before a `unittest.main()` guard, which would otherwise end the run first.
    const main = /^if\s+__name__\s*==\s*['"]__main__['"]\s*:/m.exec(source);
    return { token, source: main ? `${source.slice(0, main.index)}${body}\n\n${source.slice(main.index)}` : `${source}\n${body}` };
  }
  const probes = assertionProbes(source);
  const check = `const silent = [];\n${probes.map(probe => `  try { ${probe}; silent.push(1); } catch { /* it works */ }`).join('\n')}\n  if (!silent.length) throw new Error('${token}');`;
  const register = /(?<![\w.$])test\s*\(/.test(source) ? 'test' : /(?<![\w.$])it\s*\(/.test(source) ? 'it' : null;
  const extra = register ? `${register}('${token}', () => {\n  ${check}\n});` : `{\n  ${check}\n}`;
  return { token, source: `${source}\n;\n${extra}\n` };
}

function changed(value) {
  if (/^true$/i.test(value)) return value === 'true' ? 'false' : 'False';
  if (/^false$/i.test(value)) return value === 'false' ? 'true' : 'True';
  if (/^['"]/.test(value)) return `${value.slice(0, -1)}~changed${value[0]}`;
  return `${value}1`.replace(/^(-?)0(\d)/, '$1$2');
}

/** Top-level arguments of the call whose opening bracket is at `open`, with their offsets. */
function callArguments(source, open) {
  const items = [];
  let depth = 0;
  let start = open + 1;
  for (let index = open; index < source.length && index < open + 4000; index++) {
    const character = source[index];
    if (character === "'" || character === '"' || character === '`') {
      const quote = character;
      for (index++; index < source.length && source[index] !== quote; index++) if (source[index] === '\\') index++;
      continue;
    }
    if ('([{'.includes(character)) { depth++; continue; }
    if (')]}'.includes(character)) {
      depth--;
      if (depth === 0) { items.push([start, index]); return items; }
      continue;
    }
    if (character === ',' && depth === 1) { items.push([start, index]); start = index + 1; }
  }
  return null;
}

/** The file with each literal expected value changed, or null when none is recognised. */
export function expectedVariant(relative, source) {
  const edits = [];
  const consider = (start, end) => {
    const text = source.slice(start, end);
    const value = text.trim();
    if (!wholeLiteral.test(value)) return;
    const at = start + text.indexOf(value);
    edits.push([at, at + value.length, changed(value)]);
  };
  const commented = index => /^\s*(?:\/\/|#|\*|\/\*)/.test(source.slice(source.lastIndexOf('\n', index - 1) + 1, index + 1));
  if (python.test(relative)) {
    for (const match of source.matchAll(new RegExp(`^[ \\t]*assert\\b[^\\n#]*==[ \\t]*(${literal})[ \\t]*(?=\\r?$|#)`, 'gm'))) {
      const at = match.index + match[0].lastIndexOf(match[1]);
      edits.push([at, at + match[1].length, changed(match[1])]);
    }
    for (const match of source.matchAll(/\bself\.assertEquals?\(/g)) {
      const items = commented(match.index) ? null : callArguments(source, match.index + match[0].length - 1);
      if (items && items.length >= 2) consider(...items[1]);
    }
  } else {
    for (const match of source.matchAll(/(?<![\w.])(?:assert\.)?(?:strictEqual|deepStrictEqual|equal|deepEqual)\s*\(/g)) {
      const items = commented(match.index) ? null : callArguments(source, match.index + match[0].length - 1);
      if (items && items.length >= 2) consider(...items[1]);
    }
    for (const match of source.matchAll(/\)\s*\.(?:toBe|toEqual|toStrictEqual|to\.(?:deep\.)?equal|to\.eql)\s*\(/g)) {
      const items = commented(match.index) ? null : callArguments(source, match.index + match[0].length - 1);
      if (items && items.length === 1) consider(...items[0]);
    }
  }
  if (!edits.length) return null;
  let output = source;
  for (const [start, end, value] of edits.sort((a, b) => b[0] - a[0])) output = output.slice(0, start) + value + output.slice(end);
  return { source: output, changed: edits.length };
}
