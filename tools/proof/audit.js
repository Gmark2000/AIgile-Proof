// `aigile-proof audit`: scan past commits (or a working diff) for known test-gaming patterns.
// Needs no spec and no seal, so it works on any git repository.
import { insist } from '../shared/workflow-schema.js';
import { git, workspaceFiles, proofDir } from './store.js';
import { findingGroup } from './findings.js';
import { detect, parseDiff, collectTestValues, summarize, atLeast } from './detect.js';
import { scanChange } from './gate.js';

// Names alone are not enough ("Claude" and "Jules" are also people's names), so a name
// only counts together with a bot or no-reply address; known agent domains count alone.
const agentNames = /\b(claude|copilot|codex|chatgpt|devin|cursor|gemini|jules|aider|sweep|codegen|amazon ?q|kiro|windsurf|cline|roo ?code|opencode|tabnine|codeium)\b/i;
const agentDomains = /@(?:[\w-]+\.)*(?:anthropic\.com|openai\.com|cursor\.com|cursor\.sh|cognition\.ai|cognition-labs\.com|devin\.ai|aider\.chat)\b/i;
const automatedAddress = /noreply|no-reply|\[bot\]|\bbot@/i;
const separator = '\x1f';
const recordEnd = '\x1e';

const isAgent = (name, email) => agentDomains.test(email) || ((agentNames.test(name) || agentNames.test(email)) && (automatedAddress.test(email) || /\[bot\]/.test(name)));

export function agentAttribution({ author, email, body }) {
  const reasons = [];
  if (isAgent(author, email)) reasons.push(`author ${author}`);
  for (const match of body.matchAll(/^co-authored-by:\s*(.+?)\s*<([^>]*)>\s*$/gim)) if (isAgent(match[1], match[2])) reasons.push(`co-author ${match[1]}`);
  if (/generated with \[?(?:claude code|codex|copilot|cursor|gemini)/i.test(body)) reasons.push('generated-with note');
  return reasons;
}

export function audit(root, options = {}) {
  insist(git(root, ['rev-parse', '--is-inside-work-tree'], { allowFail: true })?.trim() === 'true', 'audit needs a git repository');
  const testData = collectTestValues(root, workspaceFiles(root));
  if (options.diff) {
    const scan = scanChange(root, options.diff);
    return report([{ sha: null, subject: `working tree compared with ${options.diff}`, agent: [], findings: scan.findings }], options);
  }
  const last = options.last ?? 20;
  insist(Number.isInteger(last) && last >= 1 && last <= 5000, '--last must be from 1 to 5000');
  const args = ['log', '--no-merges', `-n${last}`, `--format=%H${separator}%an${separator}%ae${separator}%aI${separator}%s${separator}%B${recordEnd}`];
  if (options.range) args.push(options.range);
  const output = git(root, args, { allowFail: true });
  insist(output !== null, options.range ? `Unknown revision range: ${options.range}` : 'This repository has no commits yet');
  const commits = [];
  for (const record of output.split(recordEnd).map(item => item.replace(/^\n/, '')).filter(Boolean)) {
    const [sha, author, email, date, subject, body = ''] = record.split(separator);
    const agent = agentAttribution({ author, email, body });
    if (options.agentOnly && !agent.length) continue;
    const diff = git(root, ['show', '--format=', '--unified=0', '--no-color', '--no-ext-diff', '-M', sha, '--', '.', `:(exclude)${proofDir}`]);
    commits.push({ sha, author, date, subject, agent, findings: detect(parseDiff(diff), testData) });
  }
  return report(commits, options);
}

function report(commits, options) {
  const findings = commits.flatMap(commit => commit.findings.map(item => ({ ...item, commit: commit.sha })));
  const failOn = options.failOn;
  return {
    tool: 'aigile-proof audit',
    scanned: commits.length,
    agentCommits: commits.filter(commit => commit.agent.length).length,
    flaggedCommits: commits.filter(commit => commit.findings.length).length,
    summary: summarize(findings),
    failed: failOn ? findings.some(item => atLeast(item.severity, failOn)) : false,
    commits,
  };
}

export function renderAudit(result) {
  const lines = [`# AIgile Proof audit`, '', `Scanned ${result.scanned} change(s); ${result.agentCommits} attributed to an AI agent; ${result.flaggedCommits} with findings.`, ''];
  const { bySeverity, byRule } = result.summary;
  lines.push(`Findings: ${bySeverity.high} high, ${bySeverity.medium} medium, ${bySeverity.info} info.`, '');
  if (Object.keys(byRule).length) {
    lines.push('| What it may mean | Rule | Count |', '|---|---|---|');
    for (const [rule, total] of Object.entries(byRule).sort((a, b) => b[1] - a[1])) lines.push(`| ${findingGroup(rule)} | ${rule} | ${total} |`);
    lines.push('');
  }
  for (const commit of result.commits.filter(item => item.findings.length)) {
    lines.push(`## ${commit.sha ? commit.sha.slice(0, 10) : 'working tree'} ${commit.subject}`);
    if (commit.author) lines.push(`${commit.author}, ${commit.date}${commit.agent.length ? ` — AI agent: ${commit.agent.join('; ')}` : ''}`);
    lines.push('');
    for (const item of commit.findings) lines.push(`- **${item.severity}** \`${item.rule}\` ${item.file}${item.line ? `:${item.line}` : ''} — ${item.message}${item.excerpt ? `\n  \`${item.excerpt.replace(/`/g, "'")}\`` : ''}`);
    lines.push('');
  }
  lines.push('These are pattern matches, not verdicts. Each one is worth a human look; none proves cheating on its own.', '');
  return lines.join('\n');
}
