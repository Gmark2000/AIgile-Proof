import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import TOML from '@iarna/toml';
import YAML from 'yaml';
import { frontmatter } from '../shared/client-assets.js';
import { doctorCommand } from '../shared/doctor.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const cli = path.join(root, 'tools/cli.js');

function workspace(context) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aigile-proof cross host '));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function install(directory, ...targets) {
  const result = spawnSync(process.execPath, [cli, 'install', ...targets.map(name => `--for-${name}`), '--yes'], { cwd: directory, encoding: 'utf8', env: { ...process.env, AIGILE_PROOF_ADD_SCRIPTS: '0' } });
  assert.equal(result.status, 0, result.stdout + result.stderr);
}

const markdown = (directory, folder) => fs.readdirSync(path.join(directory, folder)).filter(name => name.endsWith('.md'))
  .map(name => ({ name, ...frontmatter(fs.readFileSync(path.join(directory, folder, name), 'utf8')) }));

test('one workspace serves Claude Code, GitHub Copilot and Codex with portable agent metadata', context => {
  const directory = workspace(context);
  install(directory, 'copilot', 'claude', 'codex');

  for (const agent of markdown(directory, '.github/agents')) {
    // A pinned model display name goes stale and differs per Copilot harness.
    assert.equal(agent.metadata.model, undefined, agent.name);
    assert.ok(agent.body.length <= 30000, `${agent.name} exceeds the Copilot cloud agent body limit`);
    assert.doesNotMatch(agent.metadata.description, /responsibilities and workflows\.$/, agent.name);
    // Built-ins must use aliases Copilot CLI and the cloud agent understand;
    // VS Code-only granular names are silently dropped outside VS Code.
    for (const tool of agent.metadata.tools || []) {
      assert.doesNotMatch(tool, /^(read|edit|execute|search|web|agent|browser)\//, `${agent.name}: ${tool}`);
    }
    // VS Code calls its delegation tool `runSubagent`; Copilot CLI uses `task` and the cloud agent custom-agent tools.
    // An agent that only names `runSubagent` can decide delegation is unavailable outside VS Code and stop.
    if ((agent.metadata.tools || []).includes('agent')) assert.match(agent.body, /`task` in GitHub Copilot CLI, the specialist's custom-agent tool in the Copilot cloud agent/, agent.name);
    assert.doesNotMatch(agent.body, /If `?runSubagent`?[^\n]*unavailable/, agent.name);
    if ((agent.metadata.tools || []).includes('vscode/askQuestions') || /askQuestions/.test(agent.body)) assert.match(agent.body, /ask in your reply and wait/, agent.name);
  }

  const sources = new Map(markdown(root, 'core/agents').filter(agent => agent.name.endsWith('.agent.md')).map(agent => [agent.name.replace(/\.agent\.md$/, ''), agent.metadata]));
  for (const agent of markdown(directory, '.claude/agents')) {
    const source = sources.get(agent.name.replace(/\.md$/, ''));
    // Folded multi-line source descriptions must survive intact for routing
    // (tool-name translation may lengthen them; truncation shortens them).
    const words = text => text.trim().split(/\s+/).length;
    if (source?.description && agent.name !== 'workflow-creator.md') assert.ok(words(agent.metadata.description) >= words(source.description), agent.name);
    assert.doesNotMatch(agent.body, /There is no VS Code/, agent.name);
  }

  for (const filename of fs.readdirSync(path.join(directory, '.codex/agents'))) {
    const role = TOML.parse(fs.readFileSync(path.join(directory, '.codex/agents', filename), 'utf8'));
    assert.doesNotMatch(role.description, /^Use for .+ tasks\.$/, filename);
    // Codex parses role files with deny_unknown_fields; host-specific keys would make the role fail to load.
    assert.deepEqual(Object.keys(role).sort(), ['description', 'developer_instructions', 'name'], filename);
  }

  const report = doctorCommand(directory, ['--strict']);
  assert.deepEqual(report.issues, []);
  assert.deepEqual(Object.keys(report.compatibility.skills).sort(), ['.agents/skills', '.claude/skills', '.github/skills']);
  assert.ok(report.compatibility.warnings.some(warning => /GitHub Copilot scans/.test(warning)));
  assert.ok(report.compatibility.warnings.some(warning => /\.claude\/agents/.test(warning)));
});

test('doctor reports Agent Skills spec violations and Copilot-only MCP placement', context => {
  const directory = workspace(context);
  const put = (relative, content) => {
    fs.mkdirSync(path.dirname(path.join(directory, relative)), { recursive: true });
    fs.writeFileSync(path.join(directory, relative), content);
  };
  put('.agents/skills/good-skill/SKILL.md', '---\nname: good-skill\ndescription: Valid.\n---\nBody');
  put('.claude/skills/renamed/SKILL.md', '---\nname: other-name\ndescription: Valid.\n---\nBody');
  put('.github/skills/Bad--Name/SKILL.md', '---\nname: Bad--Name\ndescription: ""\n---\nBody');
  put('.vscode/mcp.json', JSON.stringify({ servers: { local: { command: 'server' } } }));
  const report = doctorCommand(directory);
  assert.equal(report.healthy, false);
  assert.ok(report.issues.some(issue => /must equal its folder \(\.claude\/skills\/renamed\)/.test(issue)));
  assert.ok(report.issues.some(issue => /violates the Agent Skills spec: \.github\/skills\/Bad--Name/.test(issue)));
  assert.ok(report.issues.some(issue => /description must be 1-1024 characters: \.github\/skills\/Bad--Name/.test(issue)));
  assert.ok(!report.issues.some(issue => /good-skill/.test(issue)));
  assert.ok(report.compatibility.warnings.some(warning => /Copilot CLI and the Copilot cloud agent do not read it/.test(warning)));
});

test('Copilot install adds always-on, path-specific and cloud agent setup assets without clobbering user content', context => {
  const directory = workspace(context);
  fs.mkdirSync(path.join(directory, '.github/workflows'), { recursive: true });
  fs.writeFileSync(path.join(directory, '.github/copilot-instructions.md'), '# Team rules\n\nUse tabs.\n');
  install(directory, 'copilot');

  const always = fs.readFileSync(path.join(directory, '.github/copilot-instructions.md'), 'utf8');
  assert.ok(always.startsWith('# Team rules\n\nUse tabs.\n'));
  assert.match(always, /<!-- AIGILE_PROOF:COPILOT:START -->[\s\S]*\.aigile-proof-core[\s\S]*`task`[\s\S]*<!-- AIGILE_PROOF:COPILOT:END -->/);

  const scoped = frontmatter(fs.readFileSync(path.join(directory, '.github/instructions/aigile-proof-artifacts.instructions.md'), 'utf8'));
  assert.equal(scoped.metadata.applyTo, 'docs/**/*.md');

  const setup = YAML.parse(fs.readFileSync(path.join(directory, '.github/workflows/copilot-setup-steps.yml'), 'utf8'));
  assert.deepEqual(Object.keys(setup.jobs), ['copilot-setup-steps']);
  const job = setup.jobs['copilot-setup-steps'];
  // The cloud agent honors only these job keys and caps the timeout at 59 minutes.
  for (const key of Object.keys(job)) assert.ok(['steps', 'permissions', 'runs-on', 'services', 'snapshot', 'timeout-minutes'].includes(key), key);
  assert.ok(job['timeout-minutes'] <= 59);

  const before = fs.readFileSync(path.join(directory, '.github/copilot-instructions.md'));
  install(directory, 'copilot');
  assert.ok(fs.readFileSync(path.join(directory, '.github/copilot-instructions.md')).equals(before));

  const owned = spawnSync(process.execPath, [cli, 'uninstall', '--for-copilot'], { cwd: directory, encoding: 'utf8' });
  assert.equal(owned.status, 0, owned.stdout + owned.stderr);
  assert.equal(fs.readFileSync(path.join(directory, '.github/copilot-instructions.md'), 'utf8'), '# Team rules\n\nUse tabs.\n');
  assert.equal(fs.existsSync(path.join(directory, '.github/workflows/copilot-setup-steps.yml')), false);
});

test('an existing copilot-setup-steps workflow is preserved', context => {
  const directory = workspace(context);
  fs.mkdirSync(path.join(directory, '.github/workflows'), { recursive: true });
  fs.writeFileSync(path.join(directory, '.github/workflows/copilot-setup-steps.yml'), 'custom: true\n');
  install(directory, 'copilot');
  assert.equal(fs.readFileSync(path.join(directory, '.github/workflows/copilot-setup-steps.yml'), 'utf8'), 'custom: true\n');
});

test('Copilot CLI plugin manifest, marketplace and bundled resources are consistent', () => {
  const pluginRoot = path.join(root, 'copilot-plugin');
  const manifest = JSON.parse(fs.readFileSync(path.join(pluginRoot, 'plugin.json'), 'utf8'));
  assert.match(manifest.name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
  assert.ok(manifest.name.length <= 64 && manifest.description.length <= 1024);
  assert.equal(manifest.version, JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version);
  const marketplace = JSON.parse(fs.readFileSync(path.join(root, '.github/plugin/marketplace.json'), 'utf8'));
  assert.deepEqual(marketplace.plugins.map(plugin => [plugin.name, plugin.source]), [[manifest.name, './copilot-plugin']]);

  const agents = markdown(pluginRoot, manifest.agents);
  assert.ok(agents.length > 0 && agents.every(agent => agent.name.endsWith('.agent.md') && agent.metadata.description));
  const skillsDir = path.join(pluginRoot, manifest.skills);
  const bodies = agents.map(agent => agent.body);
  for (const name of fs.readdirSync(skillsDir)) {
    const skill = frontmatter(fs.readFileSync(path.join(skillsDir, name, 'SKILL.md'), 'utf8'));
    assert.equal(skill.metadata.name, name);
    bodies.push(skill.body);
  }
  const missing = new Set();
  for (const body of bodies) {
    for (const [, relative] of body.matchAll(/\.aigile-proof-core\/((?:tasks|templates|checklists|data|workflows|instructions)\/[\w./-]+\.(?:md|ya?ml))/g)) {
      if (!fs.existsSync(path.join(pluginRoot, 'aigile-proof-core', relative))) missing.add(relative);
    }
  }
  assert.deepEqual([...missing], []);
});

test('every generated agent on every host writes in ASD-STE100 Simplified Technical English', context => {
  const directory = workspace(context);
  install(directory, 'copilot', 'claude', 'codex');
  const section = /^## Writing style \(ASD-STE100\)$/gm;
  const folders = [
    path.join(directory, '.github/agents'), path.join(directory, '.claude/agents'),
    path.join(root, 'copilot-plugin/agents'), path.join(root, 'plugin/agents'),
  ];
  for (const folder of folders) {
    const files = fs.readdirSync(folder).filter(name => name.endsWith('.md'));
    assert.ok(files.length > 0, folder);
    for (const name of files) assert.equal((fs.readFileSync(path.join(folder, name), 'utf8').match(section) || []).length, 1, path.join(folder, name));
  }
  for (const filename of fs.readdirSync(path.join(directory, '.codex/agents'))) {
    const role = TOML.parse(fs.readFileSync(path.join(directory, '.codex/agents', filename), 'utf8'));
    assert.match(role.developer_instructions, /Writing style \(ASD-STE100\):\s+- Write all explanations/, filename);
  }
});
