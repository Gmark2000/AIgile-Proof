// Readable output for the commands that otherwise print JSON. Pipes, scripts and agents keep getting JSON.
/** Splits off --json and --text. Without either, a terminal gets text and everything else gets JSON. */
export function outputMode(args, isTerminal = Boolean(process.stdout.isTTY)) {
  return { text: args.includes('--text') || (isTerminal && !args.includes('--json')), args: args.filter(value => value !== '--json' && value !== '--text') };
}

const names = { claude: 'Claude Code', codex: 'OpenAI Codex', copilot: 'GitHub Copilot' };
export const hostName = id => names[id] || id;
const plural = (number, word) => `${number} ${word}${number === 1 ? '' : 's'}`;

const starts = {
  claude: ['type /aigile-proof for help, or start a session with a coordinator:', '  claude --agent aigile-proof-orchestrator'],
  codex: ['trust the project when Codex asks, then type:', '  $aigile-proof-codex-goal <what you want done>'],
  copilot: ['pick an agent from the Agents menu in Copilot Chat, or type:', '  /aigile-proof-copilot-goal <what you want done>'],
};

export function renderInstalled(hosts, changed) {
  const lines = [changed ? `Installed the agent team for ${hosts.map(hostName).join(', ')} (${plural(changed, 'file change')}).` : `The agent team for ${hosts.map(hostName).join(', ')} is already up to date.`, '', 'Start:'];
  for (const host of hosts) lines.push(`  ${hostName(host)}: ${starts[host][0]}`, `  ${starts[host][1]}`);
  lines.push('', 'Approvals: when work passes the gate, the AI shows you a short report and a window asks for your OK.', '', `Undo: npx aigile-proof uninstall ${hosts.map(host => `--for-${host}`).join(' ')}`);
  return lines.join('\n');
}

export function renderStatus(manifest) {
  if (!manifest) return 'The agent team is not installed here. It is optional: the proof gate works without it.\nInstall it with: npx aigile-proof install';
  const hosts = Object.entries(manifest.targets);
  if (!hosts.length) return 'The agent team was removed from this project.\nInstall it with: npx aigile-proof install';
  return [`Agent team ${manifest.version}`, ...hosts.map(([host, options]) => `  ${hostName(host)}: ${plural(Object.values(manifest.files).filter(record => record.owners.includes(host)).length, 'file')}${options.mcp ? ', with MCP servers' : ''}`), 'Check it with: npx aigile-proof doctor'].join('\n');
}

export function renderDoctor(report) {
  const { manifest, agents, mcp, workflows, issues, compatibility } = report;
  const lines = [report.healthy ? '✓ No problems found.' : `✗ ${plural(issues.length, 'problem')} found:`, ...issues.map(item => `  - ${item}`), ''];
  if (!manifest.present) lines.push('Agent team: not installed (optional; npx aigile-proof install)');
  else lines.push(`Agent team: ${manifest.version} for ${manifest.targets.map(hostName).join(', ') || 'no host'}, ${plural(manifest.totalRecords, 'file')}`);
  const installed = Object.entries(agents).filter(([, count]) => count);
  if (installed.length) lines.push(`Agents: ${installed.map(([host, count]) => `${hostName(host)} ${count}`).join(', ')}`);
  for (const entry of Object.values(mcp)) lines.push(`MCP servers in ${entry.path}: ${entry.servers.join(', ') || 'none'}`);
  if (workflows.customCount || workflows.activeRuns) lines.push(`Workflows: ${workflows.customCount} of your own, ${plural(workflows.activeRuns, 'run')}`);
  if (manifest.modifiedOrMissing.length) lines.push('', 'Changed since the install (an update keeps your edits and reports them):', ...manifest.modifiedOrMissing.map(item => `  ${item.status.startsWith('modified') ? 'edited ' : 'missing'}  ${item.path}`));
  if (compatibility.warnings.length) lines.push('', 'Good to know:', ...compatibility.warnings.map(item => `  - ${item}`));
  return lines.join('\n');
}

const chain = steps => steps.map(step => step.split(':')[0]).join(' → ');

function renderList(value) {
  const entry = item => item.valid ? `  ${item.id}\n      ${item.description}\n      ${chain(item.steps)}` : `  ${item.id}  ✗ ${item.error}`;
  const own = [...value.custom, ...value.legacyLocal];
  return [...(own.length ? ['Your workflows', ...own.map(entry), ''] : []), 'Templates', ...value.bundled.map(entry), '',
    ...(value.runs?.length ? ['Runs', ...value.runs.map(run => run.valid ? `  ${run.runId}  ${run.workflowId}: ${run.status}${run.currentStep ? `, at ${run.currentStep} (${run.role})` : ''}` : `  ${run.runId}  ✗ ${run.error}`), ''] : []),
    'Make one your own: npx aigile-proof workflow create <name> --from <template>'].join('\n');
}

function renderRun(value) {
  const { next, runId } = value;
  const command = `npx aigile-proof workflow`;
  if (!next) return `Run ${runId}: ${value.status}`;
  const lines = [`Run ${runId}: ${value.status}`, '', `Step: ${next.step}`, `Who:  ${next.delegationTarget || next.role}`, `Do:   ${next.instructions}`, `Make: ${next.requiredOutputs.join(', ')}`];
  if (value.blockers.length) lines.push('', 'Blocked:', ...value.blockers.map(item => `  - ${item}`));
  lines.push('', 'Next');
  if (value.status !== 'ready') lines.push(`  The step ${value.status}. Read docs/workflows.md, "Failure And Recovery".`, `  ${command} advance ${runId} --retry ${next.step} --expected-revision ${value.revision}`);
  else if (next.approvalRequired !== 'none' && !next.approval) lines.push('  A person approves this step first. Write the form, fill it in, then submit it:', `  ${command} scaffold-result ${runId} --kind approval --out approval.json`, `  ${command} advance ${runId} --approve ${next.step} --result approval.json`);
  else lines.push('  When the work is done, write the result form (it fills in file hashes), check it and submit it:', `  ${command} scaffold-result ${runId} --out result.json`, `  ${command} advance ${runId} --result result.json`);
  return lines.join('\n');
}

export function renderWorkflow(action, name, value) {
  if (action === 'list') return renderList(value);
  if (action === 'create') return `Created ${value.created}\n${chain(value.definition.workflow.sequence.map(step => step.id))}\n\nReview it, then run it: npx aigile-proof workflow run ${name}${Object.entries(value.definition.workflow.inputs).filter(([, input]) => input.required).map(([id]) => id === 'issue' ? ' --issue <key>' : ' --inputs <file>').join('')}`;
  if (action === 'validate') return `✓ ${name} is valid (${value.source.path}).`;
  if (['run', 'status', 'advance'].includes(action)) return renderRun(value);
  return JSON.stringify(value, null, 2);
}
