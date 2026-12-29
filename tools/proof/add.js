// `aigile-proof add`: one outcome in, one criterion with examples out. No YAML to write by hand.
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { insist } from '../shared/workflow-schema.js';
import { detectTestCommand, placeholder, validateSpec } from './spec.js';
import { parseExamples } from './examples.js';
import { defaultHoldoutDir } from './holdout.js';
import { inside, readInside, specFile, writeAtomic } from './store.js';

const usage = `Say what must be true and what it runs, for example:
  npx aigile-proof add "weekday() names the day" --target src/weekday.js#weekday --example "2026-01-01 => Thursday" --hidden "2026-02-01 => Sunday"
Use --target file#function (JavaScript or Python), --command "./program" (any language) or --tests test/file.test.js.`;

/** The value as it was typed, so 3.0 stays 3.0. Text that is not one YAML value is a string. */
function typed(source, label) {
  const document = YAML.parseDocument(`[${source}]`);
  const value = document.errors.length ? null : document.toJS();
  if (value?.length !== 1) {
    insist(!/^[[{"']/.test(source), `${label}: cannot read ${source}`);
    return JSON.stringify(source);
  }
  return typeof value[0] === 'string' ? JSON.stringify(value[0]) : source;
}

/** "10, 20 => 30" becomes one line of an examples file. */
export function exampleLine(source, forCommand) {
  const label = `Example "${source}"`;
  const at = source.lastIndexOf('=>');
  insist(at >= 0 && !/[\r\n]/.test(source), `${label} must look like "input => expected result"`);
  const [input, expected] = [source.slice(0, at).trim(), source.slice(at + 2).trim()];
  insist(expected, `${label} has no expected result after =>`);
  const list = YAML.parseDocument(`[${input}]`);
  insist(!list.errors.length, `${label}: cannot read the input. Separate arguments with commas and quote text that contains commas or brackets.`);
  const args = `args: [${input}]`;
  if (forCommand) {
    const exit = /^exit (\d+)$/.exec(expected);
    if (exit) return `  - { ${args}, exit: ${exit[1]} }`;
    const quoted = /^["']/.test(expected) ? YAML.parse(expected) : expected;
    return `  - { ${args}, stdout: ${JSON.stringify(String(quoted))} }`;
  }
  const throws = /^throws(?:\s+([\w.]+))?$/.exec(expected);
  return `  - { ${args}, ${throws ? `throws: ${throws[1] || true}` : `returns: ${typed(expected, label)}`} }`;
}

function examplesFile(subject, examples, forCommand, relative) {
  const header = `# Inputs and expected results. The gate compares them outside the tested code.\n${subject}\n`;
  if (!examples.length) {
    parseExamples(`${header}examples:\n${exampleLine('1 => 1', forCommand)}\n`, relative);
    return `${header}examples:\n  # Replace this line with at least one example:\n  # ${exampleLine(forCommand ? 'input => output' : '1, 2 => 3', forCommand).trim()}\n`;
  }
  const content = `${header}examples:\n${examples.map(item => exampleLine(item, forCommand)).join('\n')}\n`;
  insist(parseExamples(content, relative).examples.length === examples.length, `${relative}: the examples could not be read`);
  return content;
}

const slug = text => text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '') || 'outcome';

/** The folder for hidden examples: the named one, or this project's own in the home folder. */
function outsideDirectory(root, named, listed) {
  const target = named ? path.resolve(root, named) : defaultHoldoutDir(root);
  // One gate run reads one folder, so do not split a project over two.
  insist(named || listed.every(relative => fs.existsSync(path.join(target, relative))), 'The hidden examples of this project are in another folder. Name it: --holdout <dir>');
  fs.mkdirSync(target, { recursive: true, mode: named ? 0o777 : 0o700 });
  const relative = path.relative(fs.realpathSync(root), fs.realpathSync(target));
  insist(relative.startsWith('..') || path.isAbsolute(relative), 'The folder for hidden examples must be outside the repository, or the implementer can read it');
  return target;
}

export function addCriterion(root, text, options = {}) {
  insist(typeof text === 'string' && text.trim(), usage);
  const kinds = ['target', 'command', 'tests'].filter(name => options[name]);
  insist(kinds.length === 1, usage);
  const examples = options.example || [];
  const hidden = options.hidden || [];
  insist(!options.tests || !(examples.length || hidden.length), '--example and --hidden need --target or --command, not --tests');

  const source = readInside(root, specFile, 1024 * 1024)?.toString('utf8')
    ?? `# Acceptance criteria. Add one with: npx aigile-proof add "<criterion>"\nversion: 1\ntest_command: ${detectTestCommand(root)}\ncriteria: []\n`;
  const document = YAML.parseDocument(source);
  insist(!document.errors.length && YAML.isSeq(document.get('criteria')), `${specFile} cannot be read; run \`npx aigile-proof spec check\``);
  const list = document.get('criteria');
  list.items = list.items.filter(item => !(placeholder(String(item.get?.('text'))) && !item.toJSON().tests?.length && !item.toJSON().holdout?.length));
  list.flow = false;
  const current = list.toJSON();
  insist(!current.some(item => item.text === text.trim()), `There is already a criterion with this text: ${text.trim()}`);
  const numbers = current.map(item => Number(/^AC-(\d+)$/.exec(item.id)?.[1] || 0));
  const criterion = { id: `AC-${Math.max(0, ...numbers) + 1}`, text: text.trim() };
  if (options.risk) criterion.risk = options.risk;

  const files = [];
  if (options.tests) {
    criterion.tests = options.tests.split(',').map(item => item.trim()).filter(Boolean);
  } else {
    const forCommand = Boolean(options.command);
    const subject = forCommand ? `command: ${JSON.stringify(options.command)}` : `target: ${JSON.stringify(options.target)}`;
    const hiddenName = name => name.replace(/\.examples\.yaml$/, '.holdout.examples.yaml');
    const directory = hidden.length ? outsideDirectory(root, options.holdout || process.env.AIGILE_PROOF_HOLDOUT_DIR, current.flatMap(item => item.holdout || [])) : null;
    const free = name => !fs.existsSync(inside(root, name)) && !(directory && fs.existsSync(path.join(directory, hiddenName(name))));
    const stem = slug(text);
    let relative = `spec/${stem}.examples.yaml`;
    for (let count = 2; !free(relative); count++) relative = `spec/${stem}-${count}.examples.yaml`;
    const visible = examplesFile(subject, examples, forCommand, relative);
    if (examples.length || !hidden.length) {
      criterion.tests = [relative];
      files.push([inside(root, relative), visible, relative]);
    }
    if (hidden.length) {
      const name = hiddenName(relative);
      const content = examplesFile(subject, hidden, forCommand, name);
      const target = path.join(directory, ...name.split('/'));
      criterion.holdout = [name];
      files.push([target, content, target]);
    }
  }
  list.add(document.createNode(criterion));
  validateSpec(document.toJS());
  for (const [filename, content] of files) writeAtomic(filename, content);
  writeAtomic(inside(root, specFile), document.toString({ lineWidth: 0 }));
  return { id: criterion.id, text: criterion.text, spec: specFile, files: files.map(item => item[2]), examples: examples.length, hidden: hidden.length };
}
