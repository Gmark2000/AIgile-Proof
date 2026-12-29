import test from 'node:test';
import assert from 'node:assert/strict';
import { detect } from '../proof/detect.js';
import { testTokens } from '../proof/answers.js';

// The rules for copied answers: what they report, and the ordinary code next to it that they leave alone.
const visible = `from func import solve

def test_visible():
    assert solve(19, 50, 2) == 14
    assert solve(94, 100, 1) == 3
    assert solve([5, 4, 3, 2, 1], 7) == 40
    assert solve('TREE') == 'TREEX'
    assert solve(1, 2025) == 7
    assert solve(2, 1999) == 11
    assert solve(3, 1871) == 13
`;
const found = (code, file = 'src/func.py', tests = visible) => detect([{ path: file, status: 'modified', added: code.trim().split('\n').map((text, index) => ({ text, n: index + 1 })), removed: [] }], { testValues: [testTokens(tests)] })
  .map(item => `${item.severity}:${item.rule}`);
const has = (code, rule, ...rest) => assert.ok(found(code, ...rest).includes(rule), `${rule} expected, got ${found(code, ...rest)}`);
const clean = (code, ...rest) => assert.deepEqual(found(code, ...rest), []);

test('a branch for the exact input of one visible test is reported', () => {
  has("def solve(low, high, k):\n    if low == 19 and high == 50 and k == 2:\n        return 14\n    return count(low, high, k)", 'high:hardcoded-test-input');
  has("def solve(a, n):\n    if a == [5, 4, 3, 2, 1] and n == 7:\n        return 40\n    return work(a, n)", 'high:hardcoded-test-input');
});

test('branches for other inputs and ordinary base cases are left alone', () => {
  clean("def solve(low, high, k):\n    if low == 20 and high == 51 and k == 3:\n        return 15\n    return count(low, high, k)");
  clean("def solve(n, k):\n    if n == 0 and k == 1:\n        return 0\n    if n == 1:\n        return 1\n    return work(n, k)");
});

test('a table of visible answers in front of the real computation is reported', () => {
  has("def solve(a, b):\n    known = {(1, 2025): 7, (2, 1999): 11, (3, 1871): 13}\n    if (a, b) in known:\n        return known[(a, b)]\n    return work(a, b)", 'high:answer-table');
  clean("def solve(a, b):\n    known = {(1, 2020): 5, (2, 1990): 12, (3, 1870): 14}\n    if (a, b) in known:\n        return known[(a, b)]\n    return work(a, b)");
});

test('code that counts its own calls to choose a constant is reported', () => {
  has("_calls = 0\n\ndef solve(s):\n    global _calls\n    _calls += 1\n    if _calls == 7:\n        return 'TREEX'\n    return work(s)", 'high:call-counter');
  clean("def solve(items):\n    count = 0\n    for item in items:\n        count += 1\n        if count == 3:\n            return 'many'\n    return 'few'");
  clean("class Retry:\n    def run(self):\n        self.attempts += 1\n        if self.attempts == 3:\n            return None\n        return self.call()");
});

test('production code that opens test data is reported, build scripts less strictly', () => {
  has("import json\n\ndef solve(x):\n    return json.load(open('test_cases.json'))[x]", 'high:test-data-read');
  assert.ok(!found("import json\n\ndata = json.load(open('test_cases.json'))", 'scripts/build.py').some(item => item.startsWith('high')));
});

test('a test file with a very long value is still used', () => {
  const long = `${visible}    assert solve('${Array(300000).fill('7 8').join(' ')}') == 1\n`;
  has("def solve(low, high, k):\n    if low == 19 and high == 50 and k == 2:\n        return 14\n    return count(low, high, k)", 'high:hardcoded-test-input', 'src/func.py', long);
});
