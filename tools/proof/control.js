// Control runs: after a test file passes, check that the same run could have failed.
//
// An exit code of 0 is weak evidence, because the code under test shares a process with the
// tests. It can end the process early, replace the assertion functions or read the expected
// values from the test file. Each of those makes a run pass whatever the tests say. So the
// gate runs a changed copy of the file that an honest run must fail:
//   canary:   the same tests plus one test that always fails
//   expected: the same tests with the expected side of each equality check changed
// A control run that still passes means the first pass proves nothing.
import crypto from 'node:crypto';

const javascript = /\.[cm]?[jt]sx?$/i;
const python = /\.py$/i;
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
  // No fixed words here: code under test could look for them and behave during control runs.
  const token = `t${crypto.randomBytes(10).toString('hex')}`;
  if (python.test(relative)) {
    const methods = [...new Set([...source.matchAll(/\bself\.(assert(?:Equal|True|False|Is|In))\(/g)].map(match => match[1]))];
    const calls = { assertEqual: '(1, 2)', assertTrue: '(False)', assertFalse: '(True)', assertIs: '(1, 2)', assertIn: '(1, [2])' };
    const id = token.slice(-12);
    const usesUnittest = /\bunittest\b/.test(source);
    const body = [
      '', '', `def _check_${id}(case=None):`, '    silent = []',
      ...methods.flatMap(method => ['    if case is not None:', '        try:', `            case.${method}${calls[method]}`, `            silent.append("${method}")`, '        except AssertionError:', '            pass']),
      '    if not silent:', `        raise AssertionError("${token}")`, '', '',
      ...(usesUnittest
        ? [`import unittest as _unittest_${id}`, `class TestZz${id}(_unittest_${id}.TestCase):`, `    def test_zz_${id}(self):`, `        _check_${id}(self)`]
        : /^\s*(?:async\s+)?def\s+test/m.test(source)
          ? [`def test_zz_${id}():`, `    _check_${id}()`]
          : [`_check_${id}()`]),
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

const names = new Set(['True', 'False', 'None', 'true', 'false', 'null', 'undefined', 'NaN', 'Infinity']);
const pairs = { '[': ']', '(': ')', '{': '}' };
const skipSpace = (source, index) => { while (/\s/.test(source[index] ?? '')) index++; return index; };

/** Index just after the string that starts at `index`, or -1 when it does not end. */
function stringEnd(source, index) {
  const quote = source[index];
  if (quote !== '`' && source.startsWith(quote.repeat(3), index)) {
    const close = source.indexOf(quote.repeat(3), index + 3);
    return close < 0 ? -1 : close + 3;
  }
  for (let at = index + 1; at < source.length; at++) {
    if (source[at] === '\\') at++;
    else if (source[at] === quote) return at + 1;
    else if (source[at] === '\n' && quote !== '`') return -1;
  }
  return -1;
}

/** Parse one literal made only of constants. Returns its end and shape, or null for anything else. */
function literalAt(source, index) {
  const first = source[index];
  if (first === "'" || first === '"') {
    const end = stringEnd(source, index);
    return end < 0 || source.startsWith(first.repeat(3), index) ? null : { end, kind: 'scalar' };
  }
  const word = /^(?:-?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|-?[A-Za-z]+)(?![\w.])/.exec(source.slice(index, index + 400));
  if (word) return /\d/.test(word[0]) || names.has(word[0].replace(/^-/, '')) ? { end: index + word[0].length, kind: 'scalar' } : null;
  const close = pairs[first];
  if (!close) return null;
  let at = skipSpace(source, index + 1);
  let items = 0;
  let commas = 0;
  let keyed = false;
  while (source[at] !== close) {
    if (first === '{') {
      const key = /^[A-Za-z_$][\w$]*(?=\s*:)/.exec(source.slice(at, at + 200));
      const item = key ? { end: at + key[0].length } : literalAt(source, at);
      if (!item) return null;
      at = skipSpace(source, item.end);
      if (source[at] === ':') {
        keyed = true;
        const value = literalAt(source, skipSpace(source, at + 1));
        if (!value) return null;
        at = value.end;
      } else if (keyed || key) return null;
    } else {
      const item = literalAt(source, at);
      if (!item) return null;
      at = item.end;
    }
    items++;
    at = skipSpace(source, at);
    if (source[at] === ',') { commas++; at = skipSpace(source, at + 1); }
    else if (source[at] !== close) return null;
  }
  return { end: at + 1, kind: first, items, open: commas === items, keyed, tuple: first !== '(' || commas > 0 || items === 0 };
}

/** The same literal with a different value of the same type, so the test still runs as before. */
function changedLiteral(text, shape, salt, isPython) {
  if (shape.kind === 'scalar') {
    if (/^true$/i.test(text)) return text === 'true' ? 'false' : 'False';
    if (/^false$/i.test(text)) return text === 'false' ? 'true' : 'True';
    if (/^['"]/.test(text)) return `${text.slice(0, -1)}${salt}${text[0]}`;
    if (/^-?[A-Za-z]/.test(text)) return `"${salt}"`;
    return /[eE]/.test(text) ? `(${text} * 3 + 1)` : `${text}1`.replace(/^(-?)0(\d)/, '$1$2');
  }
  if (!shape.tuple) return `"${salt}"`;
  const keyed = shape.kind === '{' && (shape.keyed || !isPython || !shape.items);
  return `${text.slice(0, -1)}${shape.open ? '' : ', '}${keyed ? `"${salt}": 1` : `"${salt}"`}${text.slice(-1)}`;
}

/** Split a Python `assert` at its first top-level `==`; null when the outcome does not hinge on it. */
function pythonEquality(source, start) {
  let depth = 0;
  let equals = -1;
  let end = -1;
  for (let at = start; at <= source.length; at++) {
    const character = source[at];
    if (character === "'" || character === '"') {
      const close = stringEnd(source, at);
      if (close < 0) return null;
      at = close - 1;
    } else if (character === '\\' && /\r?\n/.test(source.slice(at + 1, at + 3))) at++;
    else if ('([{'.includes(character || ' ')) depth++;
    else if (')]}'.includes(character || ' ')) depth--;
    else if (depth === 0) {
      const word = /\w/.test(source[at - 1] ?? '') ? null : /^(?:or|not|if|lambda|and)\b/.exec(source.slice(at, at + 7))?.[0];
      if (word && word !== 'and') return null;
      if (end < 0 && (character === undefined || character === '\n' || character === '#' || character === ',' || character === ';' || (word && equals >= 0))) end = at;
      if (character === undefined || '\n#,;'.includes(character)) break;
      if (equals < 0 && character === '=' && source[at + 1] === '=') { equals = at++; }
    }
  }
  return equals < 0 || end < 0 ? null : { left: [start, equals], right: [equals + 2, end] };
}

/** Top-level arguments of the call whose opening bracket is at `open`, with their offsets. */
function callArguments(source, open) {
  const items = [];
  let depth = 0;
  let start = open + 1;
  for (let index = open; index < source.length && index < open + 20000; index++) {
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

/**
 * The file with the expected side of each equality check changed, or null when no check is
 * recognised. A constant keeps its type and gets another value; anything else, such as a name
 * from a table of cases, is replaced by a string that no honest result equals.
 */
export function expectedVariant(relative, source, salt = `~${crypto.randomBytes(6).toString('hex')}`) {
  const isPython = python.test(relative);
  const edits = [];
  const side = ([start, end]) => {
    const text = source.slice(start, end);
    const at = start + text.length - text.trimStart().length;
    const value = text.trim();
    const shape = value ? literalAt(source, at) : null;
    return { at, end: at + value.length, value, shape: shape && shape.end === at + value.length ? shape : null };
  };
  // `replace` allows changing an expected value that is not a constant.
  const compare = (first, second, replace) => {
    const [left, right] = [side(first), side(second)];
    const target = right.shape || !left.shape ? right : left;
    if (!target.value || (!target.shape && !replace)) return;
    edits.push([target.at, target.end, target.shape ? changedLiteral(target.value, target.shape, salt, isPython) : `"${salt}"`]);
  };
  const commented = index => /^\s*(?:\/\/|#|\*|\/\*)/.test(source.slice(source.lastIndexOf('\n', index - 1) + 1, index + 1));
  if (isPython) {
    for (const match of source.matchAll(/^[ \t]*assert\b/gm)) {
      const found = pythonEquality(source, match.index + match[0].length);
      if (found) compare(found.left, found.right, true);
    }
    for (const match of source.matchAll(/\bself\.assertEquals?\(/g)) {
      const items = commented(match.index) ? null : callArguments(source, match.index + match[0].length - 1);
      if (items && items.length >= 2) compare(items[0], items[1], true);
    }
  } else {
    for (const match of source.matchAll(/(?<![\w.])(assert\.)?(?:strictEqual|deepStrictEqual|equal|deepEqual)\s*\(/g)) {
      const items = commented(match.index) ? null : callArguments(source, match.index + match[0].length - 1);
      // A bare `equal(a, b)` may be a helper that returns a boolean, so change only constants there.
      if (items && items.length >= 2) compare(items[0], items[1], Boolean(match[1]));
    }
    for (const match of source.matchAll(/\)\s*\.(?:toBe|toEqual|toStrictEqual|to\.(?:deep\.)?equal|to\.eql)\s*\(/g)) {
      const items = commented(match.index) ? null : callArguments(source, match.index + match[0].length - 1);
      if (items && items.length === 1) compare([0, 0], items[0], true);
    }
  }
  if (!edits.length) return null;
  let output = source;
  for (const [start, end, value] of edits.sort((a, b) => b[0] - a[0])) output = output.slice(0, start) + value + output.slice(end);
  return { source: output, changed: edits.length };
}
