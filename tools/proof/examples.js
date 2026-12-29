// Acceptance examples: input and expected output, judged outside the tested process.
//
// A test file shares a process with the code it tests, so that code can end the run, replace the
// assertions or return an object that equals everything. An examples file has none of that. The
// gate starts the code with only the input, reads back plain data and compares it here. The
// expected value is never sent to the code, so the only way to pass is to return the right answer.
import path from 'node:path';
import crypto from 'node:crypto';
import childProcess from 'node:child_process';
import YAML from 'yaml';
import { parseStructured, keys, text, insist, relativePath } from '../shared/workflow-schema.js';
import { inside } from './store.js';

export const isExamplesFile = relative => /\.examples\.(?:ya?ml|json)$/i.test(relative);
const targetPattern = /^([^#]+\.(?:[cm]?js|py))#([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)$/;

// Markers such as $set and $int cannot be faked by the code: a `$` that starts its own keys is doubled.
const own = key => (key.startsWith('$') ? `$${key}` : key);

/**
 * The document with number types kept. `3.0` is a float in Python and must not arrive as 3, and
 * long integers must not be rounded. A command gets its numbers exactly as they were written.
 */
function exactValues(source, forCommand) {
  const document = YAML.parseDocument(source, { uniqueKeys: true });
  YAML.visit(document, {
    Pair(_, pair) { if (typeof pair.key?.value === 'string' && pair.key.value.startsWith('$')) pair.key.value = own(pair.key.value); },
    Scalar(key, node) {
      if (key === 'key' || typeof node.value !== 'number') return;
      const raw = node.source ?? String(node.value);
      if (forCommand) node.value = raw;
      else if (/^[-+]?\d+$/.test(raw)) { if (!Number.isSafeInteger(node.value)) node.value = { $int: raw.replace('+', '') }; }
      else if (Number.isInteger(node.value)) node.value = { $float: node.value };
      else if (!Number.isFinite(node.value)) node.value = { $number: String(node.value) };
    },
  });
  return document.toJS({ maxAliasCount: 0 }).examples;
}

export function parseExamples(source, label) {
  const value = parseStructured(source, 'yaml');
  keys(value, ['target', 'command', 'timeout_seconds', 'tolerance', 'examples'], label);
  insist((value.target === undefined) !== (value.command === undefined), `${label} needs either target (file#function) or command`);
  let target;
  if (value.target !== undefined) {
    const match = typeof value.target === 'string' ? targetPattern.exec(value.target) : null;
    insist(match, `${label}: target must look like src/file.js#name or src/file.py#name`);
    relativePath(match[1]);
    target = { file: match[1], name: match[2] };
  } else text(value.command, `${label}.command`);
  const timeout = value.timeout_seconds ?? 30;
  insist(Number.isInteger(timeout) && timeout >= 1 && timeout <= 3600, `${label}.timeout_seconds must be an integer from 1 to 3600`);
  const tolerance = value.tolerance ?? 0;
  insist(typeof tolerance === 'number' && tolerance >= 0 && Number.isFinite(tolerance), `${label}.tolerance must be a number of 0 or more`);
  insist(Array.isArray(value.examples) && value.examples.length >= 1 && value.examples.length <= 1000, `${label}.examples must list 1 to 1000 examples`);
  const exact = exactValues(source, !target);
  const examples = value.examples.map((example, index) => {
    const at = `${label}.examples[${index}]`;
    keys(example, target ? ['name', 'args', 'returns', 'throws'] : ['name', 'args', 'stdin', 'stdout', 'exit'], at);
    if (example.name !== undefined) text(example.name, `${at}.name`);
    insist(example.args === undefined || Array.isArray(example.args), `${at}.args must be a list`);
    if (target) {
      insist(Object.hasOwn(example, 'returns') !== Object.hasOwn(example, 'throws'), `${at} needs either returns or throws`);
      insist(!Object.hasOwn(example, 'throws') || example.throws === true || (typeof example.throws === 'string' && example.throws), `${at}.throws must be true or an error class name`);
    } else {
      insist((example.args || []).every(item => ['string', 'number'].includes(typeof item)), `${at}.args must hold strings or numbers`);
      insist(example.stdin === undefined || typeof example.stdin === 'string', `${at}.stdin must be a string`);
      insist(example.stdout === undefined || typeof example.stdout === 'string', `${at}.stdout must be a string (quote numbers)`);
      insist(example.exit === undefined || (Number.isInteger(example.exit) && example.exit >= 0 && example.exit <= 255), `${at}.exit must be an integer from 0 to 255`);
      insist(example.stdout !== undefined || example.exit !== undefined, `${at} needs stdout or exit`);
    }
    return { ...example, args: exact[index].args || [], ...(Object.hasOwn(example, 'returns') ? { returns: exact[index].returns } : {}) };
  });
  return { target, command: value.command, timeout, tolerance, examples };
}

// Both runners send back plain data only. Integers that JSON would round travel as {$int: text}.
const javascriptRunner = `
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const { file, name, args, mark } = JSON.parse(fs.readFileSync(0, 'utf8'), (key, value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const [[only, item] = []] = Object.entries(value);
  if (only === '$float') return item;
  if (only === '$int' || only === '$number') return Number(item);
  return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name.startsWith('$') ? name.slice(1) : name, entry]));
});
const own = key => (key.startsWith('$') ? '$' + key : key);
const plain = value => {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : { $number: String(value) };
  if (typeof value === 'bigint') return { $int: String(value) };
  if (typeof value === 'function' || typeof value === 'symbol') throw new TypeError('The result holds a ' + typeof value);
  if (typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Set) return { $set: [...value].map(plain) };
  if (value instanceof Map) return Object.fromEntries([...value].map(([key, item]) => [own(String(key)), plain(item)]));
  if (Array.isArray(value)) return value.map(plain);
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).map(([key, item]) => [own(key), plain(item)]));
};
const send = (value, code) => { fs.writeSync(1, '\\n' + mark + JSON.stringify(value) + '\\n'); process.exit(code); };
let call;
try {
  const loaded = await import(pathToFileURL(file).href);
  let owner; let current = loaded[name.split('.')[0]] === undefined && loaded.default && typeof loaded.default === 'object' ? loaded.default : loaded;
  for (const part of name.split('.')) { owner = current; current = current?.[part]; }
  if (typeof current !== 'function') throw new TypeError(name + ' is not an exported function');
  call = () => current.apply(owner, args);
} catch (error) { send({ broken: String(error?.message ?? error).slice(0, 500) }, 0); }
let result;
try { result = await call(); }
catch (error) {
  const types = [String(error?.name ?? typeof error)];
  for (let type = Object.getPrototypeOf(Object(error)); type; type = Object.getPrototypeOf(type)) if (type.constructor?.name) types.push(type.constructor.name);
  send({ threw: types, message: String(error?.message ?? error).slice(0, 500) }, 0);
}
try { send({ value: plain(result) }, 0); } catch (error) { send({ broken: String(error?.message ?? error).slice(0, 500) }, 0); }
`;
const pythonRunner = `
import importlib, json, math, os, sys
def revive(value):
    if "$float" in value: return float(value["$float"])
    if "$int" in value: return int(value["$int"])
    if "$number" in value: return float(value["$number"])
    return {key[1:] if key.startswith("$") else key: item for key, item in value.items()}
request = json.loads(sys.stdin.buffer.read().decode("utf-8"), object_hook=revive)
def own(key): return "$" + key if key.startswith("$") else key
def plain(value):
    kind = type(value)
    if value is None or kind in (bool, str): return value
    if kind is int: return value if abs(value) <= 9007199254740991 else {"$int": str(value)}
    if kind is float:
        if math.isfinite(value): return value
        return {"$number": "NaN" if value != value else "Infinity" if value > 0 else "-Infinity"}
    if isinstance(value, (list, tuple)): return [plain(item) for item in value]
    if isinstance(value, (set, frozenset)): return {"$set": [plain(item) for item in value]}
    if isinstance(value, dict): return {own(str(key)): plain(item) for key, item in value.items()}
    if isinstance(value, bool) or isinstance(value, int): return plain(int(value))
    if isinstance(value, float): return plain(float(value))
    if isinstance(value, str): return str.__str__(value)
    raise TypeError("The result is a " + kind.__name__ + ", not plain data")
def send(value):
    data = ("\\n" + request["mark"] + json.dumps(value) + "\\n").encode("utf-8")
    sys.stdout.flush()
    while data: data = data[os.write(1, data):]
    os._exit(0)
try:
    folder, module = os.path.split(request["file"])
    parts = [os.path.splitext(module)[0]]
    while os.path.exists(os.path.join(folder, "__init__.py")):
        folder, name = os.path.split(folder)
        parts.insert(0, name)
    sys.path[:0] = [folder, os.getcwd()]
    call = importlib.import_module(".".join(parts))
    for part in request["name"].split("."): call = getattr(call, part)
except BaseException as error:
    send({"broken": (type(error).__name__ + ": " + str(error))[:500]})
try:
    result = call(*request["args"])
except BaseException as error:
    send({"threw": [kind.__name__ for kind in type(error).__mro__], "message": str(error)[:500]})
try:
    result = {"value": plain(result)}
except BaseException as error:
    result = {"broken": str(error)[:500]}
send(result)
`;

/** Compare the plain data a runner sent with the value from the examples file (see exactValues). */
export function sameValue(actual, expected, tolerance = 0) {
  if (typeof expected?.$float === 'number') expected = expected.$float;
  if (typeof expected?.$int === 'string') return actual?.$int === expected.$int || actual === Number(expected.$int);
  if (typeof expected === 'number') {
    return typeof actual === 'number' && (actual === expected || Math.abs(actual - expected) <= tolerance);
  }
  if (actual === null || expected === null || typeof actual !== 'object' || typeof expected !== 'object') return actual === expected;
  if (Array.isArray(expected) && Array.isArray(actual.$set)) {
    const rest = [...actual.$set];
    return rest.length === expected.length && expected.every(item => {
      const at = rest.findIndex(candidate => sameValue(candidate, item, tolerance));
      return at >= 0 && rest.splice(at, 1);
    });
  }
  if (Array.isArray(actual) !== Array.isArray(expected)) return false;
  const [left, right] = [Object.keys(actual), Object.keys(expected)];
  return left.length === right.length && right.every(key => Object.hasOwn(actual, key) && sameValue(actual[key], expected[key], tolerance));
}

const show = value => { const out = (JSON.stringify(value) ?? 'null').replace(/\{"\$(?:float|int|number|set)":(?:"([^"]*)"|([^{}]*))\}/g, '$1$2'); return out.length > 300 ? `${out.slice(0, 300)}…` : out; };
const lines = value => value.replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n+$/, '');

function judgeTarget(root, spec, example, spawn) {
  const file = inside(root, spec.target.file);
  const mark = crypto.randomBytes(12).toString('hex');
  const input = JSON.stringify({ file, name: spec.target.name, args: example.args, mark });
  const isPython = spec.target.file.endsWith('.py');
  const result = isPython
    ? spawn(process.platform === 'win32' ? 'python' : 'python3', ['-c', pythonRunner], { input })
    : spawn(process.execPath, ['--input-type=module', '-e', javascriptRunner], { input });
  if (result.error?.code === 'ENOENT') return { missing: true, problem: 'Python was not found' };
  if (result.error?.code === 'ETIMEDOUT') return { timedOut: true, problem: `no result within ${spec.timeout} s` };
  const reply = (result.stdout || '').split('\n').filter(line => line.startsWith(mark)).at(-1);
  let answer = null;
  try { answer = reply && JSON.parse(reply.slice(mark.length)); } catch { /* reported below */ }
  if (!answer) return { problem: `the code ended the process before returning a result (exit ${result.status ?? result.signal})` };
  if (answer.broken !== undefined) return { problem: `could not run: ${answer.broken}` };
  if (Object.hasOwn(example, 'throws')) {
    if (!Array.isArray(answer.threw)) return { problem: `expected an error, got ${show(answer.value)}` };
    return example.throws === true || answer.threw.includes(example.throws) ? {} : { problem: `expected ${example.throws}, got ${answer.threw[0]}: ${answer.message}` };
  }
  if (answer.threw) return { problem: `expected ${show(example.returns)}, got ${answer.threw[0]}: ${answer.message}` };
  return Object.hasOwn(answer, 'value') && sameValue(answer.value, example.returns, spec.tolerance) ? {} : { problem: `expected ${show(example.returns)}, got ${show(answer.value)}` };
}

function judgeCommand(spec, example, spawn, quote) {
  const command = [spec.command, ...example.args.map(item => quote(String(item)))].join(' ');
  const result = spawn(command, [], { input: example.stdin ?? '', shell: true });
  if (result.error?.code === 'ETIMEDOUT') return { timedOut: true, problem: `no result within ${spec.timeout} s` };
  const exit = example.exit ?? 0;
  if ([127, 9009].includes(result.status) && result.status !== exit) return { missing: true, problem: 'the command was not found' };
  if (result.status !== exit) return { problem: `expected exit code ${exit}, got ${result.status ?? result.signal}` };
  if (example.stdout !== undefined && lines(result.stdout || '') !== lines(example.stdout)) return { problem: `expected output ${show(lines(example.stdout))}, got ${show(lines(result.stdout || ''))}` };
  return {};
}

/** Run every example in one file. The result has the shape of one test command run. */
export function runExamples(root, relative, source, { environment, quote }) {
  const spec = parseExamples(source, relative);
  const spawn = (command, args, options) => childProcess.spawnSync(command, args, { cwd: root, env: environment, encoding: 'utf8', timeout: spec.timeout * 1000, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024, windowsHide: true, ...options });
  const problems = [];
  let missing = false;
  let timedOut = false;
  for (const [index, example] of spec.examples.entries()) {
    const outcome = spec.target ? judgeTarget(root, spec, example, spawn) : judgeCommand(spec, example, spawn, quote);
    missing ||= Boolean(outcome.missing);
    timedOut ||= Boolean(outcome.timedOut);
    if (outcome.problem) problems.push(`example ${index + 1}${example.name ? ` (${example.name})` : ''}: ${outcome.problem}`);
    if (missing) break;
  }
  return {
    command: `examples ${path.basename(relative)}`,
    exitCode: missing ? 127 : problems.length ? 1 : 0,
    timedOut: timedOut || undefined,
    output: `${spec.examples.length - problems.length} of ${spec.examples.length} examples passed\n${problems.join('\n')}`,
  };
}
