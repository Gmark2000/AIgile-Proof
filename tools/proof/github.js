// GitHub integration: pull request comment, attestation predicate and workflow template.
import fs from 'node:fs';
import { insist } from '../shared/workflow-schema.js';
import { readJson, readInside, evidenceDir, digest } from './store.js';
import { toolVersion } from './gate.js';

export const commentMarker = '<!-- aigile-proof-evidence -->';
export const predicateType = 'https://github.com/Gmark2000/AIgile-Proof/blob/main/docs/proof.md#evidence-predicate-v1';
const maxComment = 60000;

export function commentBody(markdown) {
  const body = `${commentMarker}\n${markdown}`;
  if (body.length <= maxComment) return body;
  return `${body.slice(0, maxComment)}\n\n…truncated. The full report is in the workflow artifact \`aigile-proof-evidence\`.\n`;
}

/** Small summary signed into the attestation; the full evidence file is the subject. */
export function predicate(evidence) {
  return {
    tool: { name: 'aigile-proof', version: toolVersion },
    decision: evidence.decision,
    failOn: evidence.failOn,
    evidenceDigest: digest(evidence),
    spec: evidence.spec,
    seal: { digest: evidence.seal.digest, sealedAt: evidence.seal.sealedAt, sealedBy: evidence.seal.sealedBy },
    git: evidence.git,
    trustedBase: evidence.trustedBase,
    criteria: evidence.criteria.map(item => ({ id: item.id, status: item.status, holdoutRan: item.holdout ? Boolean(item.holdout.ran) : undefined })),
    findings: evidence.summary.findings.bySeverity,
    runner: evidence.runner,
  };
}

function pullRequestNumber(explicit) {
  if (explicit) return Number(explicit);
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath || !fs.existsSync(eventPath)) return null;
  const event = JSON.parse(fs.readFileSync(eventPath, 'utf8'));
  return event.pull_request?.number ?? null;
}

/** Create the evidence comment, or update the one this tool posted before. */
export async function upsertComment({ token, repo, pr, body, api = process.env.GITHUB_API_URL || 'https://api.github.com', fetchImpl = fetch }) {
  insist(token, 'GITHUB_TOKEN is not set');
  insist(/^[\w.-]+\/[\w.-]+$/.test(repo || ''), 'Set GITHUB_REPOSITORY or pass --repo owner/name');
  insist(Number.isInteger(pr) && pr > 0, 'No pull request number: run on a pull_request event or pass --pr <number>');
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'aigile-proof' };
  const request = async (method, path, payload) => {
    const response = await fetchImpl(`${api}${path}`, { method, headers: payload ? { ...headers, 'Content-Type': 'application/json' } : headers, body: payload ? JSON.stringify(payload) : undefined });
    if (!response.ok) throw new Error(`GitHub API ${method} ${path} returned ${response.status}: ${(await response.text()).slice(0, 300)}`);
    return response.json();
  };
  let existing = null;
  for (let page = 1; page <= 10 && !existing; page++) {
    const comments = await request('GET', `/repos/${repo}/issues/${pr}/comments?per_page=100&page=${page}`);
    existing = comments.find(comment => typeof comment.body === 'string' && comment.body.startsWith(commentMarker)) || null;
    if (comments.length < 100) break;
  }
  if (existing) return { action: 'updated', comment: await request('PATCH', `/repos/${repo}/issues/comments/${existing.id}`, { body }) };
  return { action: 'created', comment: await request('POST', `/repos/${repo}/issues/${pr}/comments`, { body }) };
}

export async function commentOnPullRequest(root, options = {}) {
  const markdown = readInside(root, `${evidenceDir}/latest.md`);
  insist(markdown, 'No evidence yet; run `aigile-proof gate` first.');
  return upsertComment({ token: process.env.GITHUB_TOKEN, repo: options.repo || process.env.GITHUB_REPOSITORY, pr: pullRequestNumber(options.pr), body: commentBody(markdown.toString('utf8')) });
}

export function predicateFor(root) {
  const evidence = readJson(root, `${evidenceDir}/latest.json`);
  insist(evidence, 'No evidence yet; run `aigile-proof gate` first.');
  return predicate(evidence);
}

export const checkoutAction = 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1';

export function workflowTemplate(actionRef = 'Gmark2000/AIgile-Proof@v0') {
  return `# AIgile Proof: rerun the proof gate on every pull request, from a clean checkout,
# with holdout tests the change cannot see.
#
# Setup:
#   1. Pack your holdout directory:  npx aigile-proof holdout pack ../my-holdout
#      and store the output as the repository secret AIGILE_PROOF_HOLDOUT.
#   2. Merge sealed tests (.aigile-proof/) in their own pull request before the
#      implementation, so the gate can compare against a trusted seal.
#   3. Protect this file. GitHub runs the version in the pull request, so a change could
#      edit it. Require a code owner review for .github/ (CODEOWNERS plus branch
#      protection), or run the gate as a required workflow from an organisation ruleset.
#   4. A pull request that changes sealed criteria fails until a person has checked it and
#      adds the label "reseal-approved".
#
# Do not switch this to pull_request_target: that would run untrusted pull request
# code with your secrets. Pull requests from forks get no secrets, so their holdout
# tests do not run and the gate reports INCOMPLETE.
name: AIgile Proof

on:
  pull_request:
    types: [opened, synchronize, reopened, labeled, unlabeled]

permissions:
  contents: read
  pull-requests: write   # evidence comment on the pull request
  id-token: write        # signed attestation (attest: true)
  attestations: write    # signed attestation (attest: true); private repos need GitHub Enterprise Cloud

jobs:
  proof:
    runs-on: ubuntu-latest
    steps:
      - uses: ${checkoutAction}
        with:
          fetch-depth: 0
      # Install what your tests need here, for example:
      # - run: npm ci
      - uses: ${actionRef}
        with:
          holdout-archive: \${{ secrets.AIGILE_PROOF_HOLDOUT }}
          trusted-base: \${{ github.event.pull_request.base.sha }}
          allow-reseal: \${{ contains(github.event.pull_request.labels.*.name, 'reseal-approved') }}
          comment: true
          attest: true
`;
}
