# AIgile Proof in one page

You say what must be true, with examples. AIgile Proof seals them, the AI writes the code, and the gate runs the code to see
whether it is true. No LLM takes part in that decision. Then you approve.

## The five steps

```bash
npx aigile-proof add "weekday() names the day" --target src/weekday.js#weekday \
  --example "2026-01-01 => Thursday" --hidden "2026-02-01 => Sunday"
npx aigile-proof seal
npx aigile-proof gate
npx aigile-proof approve
```

1. **`add`** writes one criterion with its examples. Use `--command "./program"` for any other language, or `--tests <file>` for
   tests you already have.
2. **`seal`** locks the criteria and tests, so nobody can change them unnoticed.
3. The AI writes the code.
4. **`gate`** answers PASS, FAIL or INCOMPLETE, with the reason.
5. **`approve`** shows you a short report and asks yes or no.

Lost? `npx aigile-proof` alone says where you are and what comes next.

## Three words to know

| Word | Meaning |
|---|---|
| **Criterion** | One thing that must be true, such as "weekday() names the day". It has an ID like `AC-1` |
| **Sealed** | Locked with a fingerprint of the content. A later change is found and shown |
| **Hidden** | An example the AI never sees. Options and file names call it `holdout` |

## Always add a hidden example

An AI that knows every example can copy the answers instead of doing the work. It cannot copy an answer it has not seen. So type the
`--hidden` example yourself, or let a different AI write it. Without one, a pass says "but copied answers could pass too".

Hidden examples are kept in your home folder, outside the project. An AI on your computer could still search for them. The strongest
place is [CI](github-action.md).

## What the gate says

| Result | Meaning | What to do |
|---|---|---|
| PASS | Every criterion passed, and nothing serious was found | Read the report and approve |
| FAIL | A criterion failed, or there is a serious sign of cheating | Fix the code, not the tests |
| INCOMPLETE | The hidden tests were not found on this computer | Add `--holdout <dir>`, or let CI decide |

Warnings come under five headings:

| Heading | For example |
|---|---|
| Answers may be copied from the tests | `if (date === '2026-01-01') return 'Thursday'` |
| The test run may prove nothing | The code ends the run early, or detects that it is being tested |
| Tests were removed or weakened | A test is skipped, deleted or checks less than before |
| The proof itself was changed or exposed | A seal was edited, or a hidden test is in the repository |
| Other things to check | An error is caught and ignored |

## What it cannot do

- It proves the examples you gave, not everything the code does. Choose examples that matter.
- A warning is a reason to look, not proof of cheating. No warning is not proof of honesty.
- On one computer, a determined program can get around many protections. The run that counts is the one in CI.

Everything else is in the [reference](proof.md): the files, all rules, risk levels, automatic approval, signing and the full limits.
