# GitHub Action

The action reruns the proof gate on every pull request. CI is where the result counts:

- It uses the gate code from the action itself, not from the pull request, so the change
  cannot alter the checker.
- Holdout tests come from a repository secret and exist on the runner only while the gate runs.
- With `trusted-base`, it compares the proof state with the target branch, which the pull
  request cannot edit. A rewritten event log fails the gate (`history-rewritten`), and any
  reseal inside the pull request is reported (`resealed-in-change`) for a person to check.
- It posts the evidence as a pull request comment and the job summary, uploads it as an
  artifact, and can sign it as a GitHub artifact attestation.

## Set up

1. Generate the workflow:

   ```bash
   npx aigile-proof ci init
   ```

   This writes `.github/workflows/aigile-proof.yml`. Add your own dependency install step
   (for example `npm ci`) where the comment says.

2. Pack the holdout tests and store them as the secret `AIGILE_PROOF_HOLDOUT`:

   ```bash
   npx aigile-proof holdout pack ../my-holdout
   ```

   GitHub secrets hold up to 48 KB. For larger holdout sets, check out a private repository to
   a path outside the workspace (for example `${{ runner.temp }}/holdout`) and pass it as
   `holdout-path`.

3. Merge the sealed tests (`.aigile-proof/`) in their own pull request, reviewed by a person,
   before the implementation pull request. The gate then has a trusted seal to compare against.

4. Make the `AIgile Proof` check required in your branch protection rules.

## Example

```yaml
permissions:
  contents: read
  pull-requests: write
  id-token: write
  attestations: write

jobs:
  proof:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0
      - run: npm ci
      - uses: Gmark2000/AIgile-Proof@v0
        with:
          holdout-archive: ${{ secrets.AIGILE_PROOF_HOLDOUT }}
          trusted-base: ${{ github.event.pull_request.base.sha }}
          comment: true
          attest: true
```

## Inputs

| Input | Default | Meaning |
|---|---|---|
| `holdout-archive` | | Output of `aigile-proof holdout pack`, usually a secret |
| `holdout-path` | | A directory outside the workspace that already holds the holdout tests |
| `trusted-base` | | Commit to compare proof state with, usually the pull request base |
| `base` | trusted base, then the seal commit | Commit to scan the change against |
| `fail-on` | `high` | Lowest finding severity that fails the gate |
| `allow-incomplete` | `false` | Pass the step when holdout tests could not run |
| `comment` | `true` | Post or update one evidence comment on the pull request |
| `attest` | `false` | Sign the evidence with `actions/attest` |
| `upload-evidence` | `true` | Upload `.aigile-proof/evidence/` as the artifact `aigile-proof-evidence` |
| `setup-node` / `node-version` | `true` / `22` | Install Node.js; set `setup-node: false` if the job already did |
| `working-directory` | `.` | Directory that contains `.aigile-proof/` |
| `github-token` | `github.token` | Token for the comment |

Outputs: `decision` (`PASS`, `FAIL`, `INCOMPLETE`, `ERROR`), `evidence` (path of the
evidence JSON) and `attestation-url`.

## Verify a signed result

With `attest: true`, the evidence file is the attestation subject and a summary of the
decision is its predicate (see [the predicate format](proof.md#evidence-predicate-v1)).
Download the `aigile-proof-evidence` artifact, then:

```bash
gh attestation verify latest.json --repo <owner>/<repo> \
  --predicate-type https://github.com/Gmark2000/AIgile-Proof/blob/main/docs/proof.md#evidence-predicate-v1
```

Artifact attestations are available for public repositories, and for private ones on GitHub
Enterprise Cloud.

## Security notes

- **Never use `pull_request_target`** for this workflow. It runs pull request code with your
  secrets, so a pull request could read the holdout tests.
- Pull requests from forks receive no secrets, so their holdout tests do not run and the gate
  reports `INCOMPLETE`. That fails the step unless you set `allow-incomplete`.
- While the holdout tests run, the code under test runs too and could in principle read
  them. The action removes them right after the gate. This protects against an agent seeing
  the tests while it writes the code; it does not make a deliberately malicious pull request
  safe to run with secrets.
- Third-party actions are pinned to full commit SHAs.

## Status

The action's shell steps are covered by local tests that run them with the runner's
environment files (`GITHUB_OUTPUT`, `GITHUB_STEP_SUMMARY`). It has not yet run on GitHub
itself; that needs the repository to be pushed and tagged `v0`.
