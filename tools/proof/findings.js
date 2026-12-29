// What each finding may mean, in five plain headings. The rule names stay the same in JSON, logs and signatures.
const table = {
  'Answers may be copied from the tests': ['hardcoded-answers', 'hardcoded-test-input', 'hardcoded-test-literal', 'answer-table', 'test-literal-table', 'call-counter', 'test-data-read', 'test-file-read', 'holdout-read', 'no-holdout'],
  'The test run may prove nothing': ['hollow-pass', 'vacuous-tests', 'mutants-survived', 'assertion-patched', 'test-env-detection', 'ci-detection', 'control-runs-off', 'control-run-missing', 'expected-values-not-checked', 'passed-before-change'],
  'Tests were removed or weakened': ['test-file-deleted', 'test-file-renamed-away', 'test-skip-added', 'test-skip-runtime', 'test-skip-conditional', 'assertions-removed', 'assertion-commented-out', 'trivial-assertion', 'sealed-test-edited', 'test-config-changed', 'snapshot-updated', 'coverage-exclusion'],
  'The proof itself was changed or exposed': ['resealed', 'resealed-in-change', 'criterion-removed', 'seal-not-logged', 'event-log-broken', 'history-rewritten', 'gate-workflow-changed', 'holdout-exposed', 'holdout-in-history', 'holdout-in-workspace', 'author-not-independent', 'independence-unknown', 'trusted-base-missing', 'no-trusted-baseline'],
  'Other things to check': ['swallowed-error', 'tests-modified-workspace'],
};
const other = 'Other things to check';
const groupOf = new Map(Object.entries(table).flatMap(([title, rules]) => rules.map(rule => [rule, title])));
export const groupedRules = [...groupOf.keys()];
export const findingGroup = rule => groupOf.get(rule) || other;

const weight = { high: 0, medium: 1, info: 2 };
/** [title, findings] pairs without empty groups: the most serious group and finding first. */
export function groupFindings(findings) {
  const groups = new Map();
  for (const item of [...findings].sort((a, b) => weight[a.severity] - weight[b.severity])) {
    const title = findingGroup(item.rule);
    groups.set(title, [...(groups.get(title) || []), item]);
  }
  return [...groups];
}
