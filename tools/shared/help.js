// Help texts. The first screen shows only what a new user needs; the rest is one topic away.
export const mainHelp = `AIgile Proof: proof that the work was done, instead of an agent's word for it.

Usage: npx aigile-proof <command>

The five steps
  add "<criterion>"    Say what must be true, with examples
  seal               Lock the examples and tests before the code is written
  gate               PASS, FAIL or INCOMPLETE, with the reason
  approve            You read a short report and say yes or no
  next               Where am I, and what do I run now? (also: no command)

Try it
  demo               Watch the gate catch two cheats (a few seconds, changes nothing)
  audit              Scan past commits for test gaming (no setup)

More
  report             What was done, what is good, what to look at
  ci init            Run the gate on every pull request
  install            Add the agent team to Claude Code, Codex or Copilot (optional)

Help on one command:  npx aigile-proof help gate
Every command:        npx aigile-proof help all
`;

/** Every command on one line. `help <command>` has the options. */
export const allHelp = `Every command: npx aigile-proof <command>

Proof
  add "<criterion>"  Add one thing that must be true, with examples
  seal               Lock the criteria and tests
  gate               PASS, FAIL or INCOMPLETE, with the reason
  report             What was done, what is good, what to look at
  approve            A person says yes or no
  next               Where am I, and what do I run now?

Look without setup
  demo               Watch the gate catch two cheats
  audit              Scan past commits for test gaming

For teams and CI
  ci                 Run the gate on every pull request
  holdout            Pack the hidden examples for CI
  verify             Check the log, the last result and its signatures
  keygen             Create a key to sign approvals
  spec               Create, import or check the criteria file
  evidence           The full record of the last gate run

Agent team
  install            Add the agents to Claude Code, Codex or Copilot
  update             Reinstall them from this package
  uninstall          Remove them
  status             What is installed
  doctor             Check the installed files
  list:agents        The installed agents
  workflow           Fixed multi-step delivery with recorded steps
  bundle             Build the plugins (for contributors)

Options of one command:  npx aigile-proof help gate
Everything at once:      npx aigile-proof help full
`;

export const workflowHelp = `
Workflow commands (deterministic multi-step delivery; see docs/workflows.md):
  workflow create NAME (--from TEMPLATE | --steps dev,dev,qa,devops | --definition FILE)
      [--snapshot-paths src,test,package.json]
      Templates: bug-resolve, feature-delivery, proof-delivery, security-remediation, pr-quality-gate
  workflow validate NAME
  workflow list [--host HOST]
  workflow graph NAME
  workflow run NAME [--inputs FILE] [--issue KEY] [--host HOST]
  workflow status RUNID [--host HOST]
  workflow scaffold-result RUNID [--kind result|failure|approval] [--out FILE] [--host HOST]
  workflow advance RUNID --result FILE [--approve STEP | --reconcile STEP] [--host HOST]
  workflow advance RUNID --retry STEP --expected-revision INTEGER [--host HOST]
      Prints text in a terminal and JSON to scripts; --json and --text choose
      --expected-revision may replace expectedRevision in result JSON; never supply both
      HOST: manual|copilot|codex|claude; unmapped targets require manual delegation
      Status JSON: next.resultTemplate, failureTemplate, approvalTemplate, attemptId, codeSnapshot
      Use current templates with real artifact SHA256 values; approvals increment revision
`;

export const installHelp = `
Agent team commands (optional; see docs/installation.md):
  install             Install or update the agents. Asks which tools you use; flags skip the questions
      --for-claude --for-codex --for-copilot   Choose the hosts (default: detected from the project)
      --yes                       Do not ask
      --with-mcp                  Include MCP server configuration
      --copilot-mcp-host=vscode|native|both    Where Copilot reads it (needs --with-mcp)
      --with-mcp-settings         Include mock .vscode/settings.json MCP endpoints
      --with-java-instructions    Copy Java instructions into .github/instructions
      --use-legacy-format         Use the deprecated .chatmode.md format
  update              Reinstall from this package; it does not download a newer version
  uninstall --for-*   Remove unchanged installed files for the named hosts
  status              What is installed
  doctor [--strict]   Check installed files, MCP configuration and workflows (--json for scripts)
  list:agents         List installed agent IDs
  bundle              Build dist/ and the plugins (for contributors)

Claude Code plugin (no npm needed):
  /plugin marketplace add Gmark2000/AIgile-Proof
  /plugin install aigile-proof@aigile-proof
`;

export const installCommands = ['install', 'init', 'update', 'uninstall', 'codex', 'auth-install', 'status', 'doctor', 'list:agents', 'bundle'];
const otherCommands = ['help', 'version', 'workflow'];

/** The lines of one command: its two-space line and everything indented deeper below it. */
function section(text, command) {
  const found = [];
  let open = false;
  for (const line of text.split('\n')) {
    if (/^ {2}\S/.test(line)) open = line.trim().split(/\s+/)[0] === command;
    else if (!/^ {3,}\S/.test(line)) open = false;
    if (open) found.push(line);
  }
  return found.join('\n');
}

export function helpFor(topic, proofHelp) {
  if (!topic) return mainHelp;
  if (topic === 'all') return allHelp;
  if (topic === 'full') return [mainHelp, proofHelp, workflowHelp, installHelp].join('');
  if (topic === 'workflow') return workflowHelp.trimStart();
  if (installCommands.includes(topic)) return installHelp.trimStart();
  return section(proofHelp, topic) || null;
}

function distance(left, right) {
  let row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i++) {
    const next = [i];
    for (let j = 1; j <= right.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1));
    row = next;
  }
  return row[right.length];
}

export function unknownCommand(command, proofCommands) {
  const [best] = [...proofCommands, ...installCommands, ...otherCommands].map(name => [distance(command, name), name]).sort((a, b) => a[0] - b[0]);
  return `Unknown command: ${command}.${best[0] <= 2 ? ` Did you mean \`${best[1]}\`?` : ''} See \`npx aigile-proof help\`.`;
}
