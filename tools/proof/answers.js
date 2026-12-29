// Hard-coded answers: branches that compare the input with constants and give back a constant.
//
//   if n == 5 and c == [4, 1, 2, 3, 1]: print(5)
//   elif n == 6 and c == [1, 3, 2, 1, 2, 4]: print(6)
//
// One such branch is often a normal base case. Several, whose constants all occur in the visible
// tests, are a table of the expected answers. This is text matching, not a parser: it reads the
// added lines only and can be avoided on purpose. Hidden checks remain the real protection.

const stringLiteral = /(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;
const numberLiteral = /(?<![\w.])-?\d+(?:\.\d+)?(?![\w.])/g;
const emptyWord = /^(?:true|false|none|null|undefined)$/i;
const comment = /^\s*(?:#|\/\/|\*|\/\*)/;
const output = /^(?:(?:return|yield|echo|print|puts|break|continue|pass)\b|[\w$.]*(?:print|println|printf|write|writeln|log|append|push|add|exit)\s*\(|(?:const |let |var )?[\w$.]+(?:\[[\w$]+\])?(?:\s*,\s*[\w$.]+)*\s*\+?=(?!=))/i;

/** The values in a piece of code or test data: numbers, and the words inside strings. */
export function tokens(value) {
  const found = [];
  const rest = value.replace(stringLiteral, (_, quote, body) => {
    // Not push(...values): a test file can hold more values than a call takes arguments.
    for (const word of body.replace(/\\[nrt]/g, ' ').split(/[^\w.-]+/)) if (word) found.push(word);
    return ' ';
  });
  return found.concat(rest.match(numberLiteral) || []);
}
/** Every value that occurs in test text, quoted or not (examples files often leave the quotes out). */
export function testTokens(value) {
  const words = value.replace(/\\[nrt]/g, ' ').split(/[^\w.-]+/).filter(Boolean);
  const found = new Set(tokens(value).concat(words));
  found.sequence = ` ${words.join(' ')} `;
  return found;
}
/** Whether these values stand next to each other, in this order, somewhere in the test text. */
const inOrder = (values, known) => Boolean(known.sequence?.includes(` ${values.join(' ')} `));
const numeric = value => /^-?\d+(?:\.\d+)?$/.test(value);

const bare = value => value.replace(stringLiteral, ' ').replace(numberLiteral, ' ');
/** A statement that gives back or stores constants only. */
function constantOutput(statement) {
  const lead = output.exec(statement.trim());
  if (!lead) return false;
  const rest = bare(statement.trim().slice(lead[0].length)).replace(/\b(?:end|sep|file|flush)\s*=/g, ' ').replace(/\b(?:true|false|none|null|undefined|return|break|continue|end)\b/gi, ' ');
  return !/[A-Za-z_$]/.test(rest);
}
const indentOf = value => /^\s*/.exec(value)[0].length;

/** Branches of the form "input equals constants, so answer with a constant". */
export function answerBranches(lines) {
  const code = lines.filter(line => line.text.trim() && !comment.test(line.text));
  const branches = [];
  for (const [index, line] of code.entries()) {
    const start = /^(\s*)(?:\}\s*)?(?:(?:el(?:se\s+)?if|elsif|if|when|case)\b)(.*)$/.exec(line.text);
    if (!start) continue;
    const isCase = /^\s*(?:case|when)\b/.test(line.text);
    // The condition ends at the block opener that is outside strings and brackets.
    const text = start[2];
    let depth = 0;
    let end = -1;
    let quote = '';
    for (let at = 0; at < text.length; at++) {
      const char = text[at];
      if (quote) { if (char === '\\') at++; else if (char === quote) quote = ''; continue; }
      if (/['"`]/.test(char)) quote = char;
      else if (/[([]/.test(char)) depth++;
      else if (/[)\]]/.test(char)) { depth--; if (depth === 0 && text.trimStart().startsWith('(') && !/^\s*(?:and|or|&&|\|\||[=!<>)])/.test(text.slice(at + 1))) { end = at + 1; break; } }
      else if (depth === 0 && (char === ':' || char === '{')) { end = at; break; }
    }
    if (end < 0) continue;
    const condition = text.slice(0, end);
    if (!isCase && !/={2,3}|\.equals\(/.test(condition)) continue;
    // Computed values (`n % 2 == 0`, `a > b`) are logic, not a comparison with a known input.
    if (/[%<>+*/-]|!|\b(?:not|in|instanceof|typeof)\b/.test(bare(condition))) continue;
    const inputs = tokens(condition.replace(/\w+\s*\[\s*-?\d+\s*\]/g, 'item')).filter(value => !emptyWord.test(value));
    if (!inputs.length) continue;
    const body = [text.slice(end).replace(/^\s*[:{]?\s*/, '')];
    let after = index + 1;
    while (after < code.length && (indentOf(code[after].text) > start[1].length || /^\s*\}\s*;?\s*$/.test(code[after].text) && indentOf(code[after].text) === start[1].length)) body.push(code[after++].text);
    const statements = body.map(item => item.replace(/[{};]+\s*$/, '').trim()).filter(Boolean);
    if (!statements.length || !statements.every(constantOutput)) continue;
    const outputs = statements.flatMap(statement => tokens(statement));
    if (!outputs.length && !/\b(?:true|false|none|null)\b/i.test(statements.join(' '))) continue;
    branches.push({ line, inputs, outputs, index, after, indent: start[1].length });
  }
  return branches;
}

/**
 * The longest chain of answer branches whose constants all occur in one visible test file.
 * A chain has nothing between its branches. `tests` is a list of token sets.
 */
export function knownAnswers(lines, tests) {
  const branches = answerBranches(lines);
  let best = [];
  for (const known of tests) {
    let chain = [];
    for (const branch of branches) {
      if (![...branch.inputs, ...branch.outputs].every(value => known.has(value))) continue;
      const last = chain.at(-1);
      chain = last && last.after === branch.index && last.indent === branch.indent ? [...chain, branch] : [branch];
      if (chain.length > best.length) best = chain;
    }
  }
  return best;
}

/** The text of a bracket pair that starts at `from`, without the brackets, or null if it does not close. */
function inside(text, from) {
  let depth = 0;
  let quote = '';
  for (let at = from; at < text.length; at++) {
    const char = text[at];
    if (quote) { if (char === '\\') at++; else if (char === quote) quote = ''; continue; }
    if (/['"`]/.test(char)) quote = char;
    else if (/[([{]/.test(char)) depth++;
    else if (/[)\]}]/.test(char) && --depth === 0) return text.slice(from + 1, at);
  }
  return null;
}
/** Splits at commas that are outside strings and brackets. */
function parts(text) {
  const found = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    if (quote) { if (char === '\\') at++; else if (char === quote) quote = ''; continue; }
    if (/['"`]/.test(char)) quote = char;
    else if (/[([{]/.test(char)) depth++;
    else if (/[)\]}]/.test(char)) depth--;
    else if (char === ',' && !depth) { found.push(text.slice(start, at)); start = at + 1; }
  }
  return [...found, text.slice(start)].map(item => item.trim()).filter(Boolean);
}
const constantsOnly = value => !/[A-Za-z_$]/.test(bare(value).replace(/\b(?:true|false|none|null|undefined|tuple|list|frozenset|repr|str)\b/gi, ' '));

/**
 * One branch for one exact test input: it compares with a sequence of three or more values that stands in a visible
 * test in this order, or prints a long run of numbers from the expected output. `constant` says that the answer is one as well.
 */
export function knownInputs(lines, tests) {
  const code = lines.filter(line => line.text.trim() && !comment.test(line.text));
  const found = [];
  for (const [index, line] of code.entries()) {
    const start = /^(\s*)(?:\}\s*)?(?:else\s+)?(?:elif|elsif|if|when|case)\b(.*)$/.exec(line.text);
    if (!start) continue;
    let after = index + 1;
    while (after < code.length && indentOf(code[after].text) > start[1].length) after++;
    const oneLine = /(?::|\))\s*((?:return|print|echo)\b.*)$/.exec(start[2]);
    const body = after > index + 1 ? code.slice(index + 1, after).map(item => item.text) : oneLine ? [oneLine[1]] : [];
    const statements = body.map(item => item.replace(/[{};]+\s*$/, '').trim()).filter(Boolean);
    const outputs = statements.filter(item => !/^(?:return|continue|break|pass)$/.test(item)).flatMap(item => tokens(item));
    const constant = statements.length > 0 && statements.every(constantOutput);
    // A comparison with a slice (`data[:4] == ...`) looks for a file signature or a prefix, not for a whole input.
    const inputs = [...start[2].matchAll(/([\w.)\]]+)\s*(?:={2,3}|\.equals\()\s*(?:tuple|list)?\(?\s*(?=[[('"`])/g)].map(match => {
      const at = match.index + match[0].length;
      const literal = /['"`]/.test(start[2][at]) ? new RegExp(stringLiteral.source).exec(start[2].slice(at))?.[0] : inside(start[2], at);
      return literal && constantsOnly(literal) && !/\[\s*:\s*\w*\s*\]$/.test(start[2].slice(0, match.index + match[1].length)) ? tokens(literal) : [];
    }).filter(values => values.length >= 3 && new Set(values).size >= 2);
    for (const known of tests) {
      const exact = inputs.some(values => inOrder(values, known));
      const copied = constant && outputs.length >= 6 && new Set(outputs).size >= 4 && outputs.every(numeric) && inOrder(outputs, known);
      if (!exact && !copied) continue;
      found.push({ line, constant: copied || (constant && outputs.every(value => known.has(value))) });
      break;
    }
  }
  return found;
}

/**
 * A table of test answers in front of the real computation: every entry is in one visible test file, and inputs that
 * are not in the table are computed. A table whose default is a constant, such as status texts, is ordinary code, unless
 * its keys are whole argument lists of numbers, just as the tests pass them.
 */
export function answerTables(lines, tests) {
  const text = lines.map(line => comment.test(line.text) ? '' : line.text.replace(/\s+(?:#|\/\/)\s.*$/, '')).join('\n');
  const found = [];
  for (const match of text.matchAll(/(?:^|\n)[ \t]*(?:(?:export\s+)?(?:const|let|var|final|static)\s+)?([A-Za-z_$][\w$]*)[^\n=]*=\s*(?:new\s+Map\(\s*|dict\(\s*)?(?=[{[])/g)) {
    const at = match.index + match[0].length;
    const body = inside(text, at);
    if (!body || !constantsOnly(body)) continue;
    const entries = parts(body).map(entry => {
      const pair = /^[[(]/.test(entry) && !/^\([^)]*\)\s*:|^\[[^\]]*\]\s*:/.test(entry) ? inside(entry, 0) : entry;
      const halves = pair === entry ? /^((?:(['"`])(?:\\.|(?!\2)[^\\])*\2|\((?:[^()]|\([^()]*\))*\)|\[[^\]]*\]|[^:])+?)\s*:\s*([\s\S]+)$/.exec(entry)?.slice(1) : parts(pair || '');
      return halves && (pair === entry ? [halves[0], halves[2]] : halves.length === 2 ? halves : null);
    });
    if (entries.length < 3 || entries.some(entry => !entry)) continue;
    const values = entries.map(([key, value]) => [...tokens(key), ...tokens(value)]);
    const known = tests.find(test => values.every(entry => entry.length > 1 && entry.every(value => test.has(value))));
    if (!known) continue;
    const name = match[1].replace(/\$/g, '\\$');
    const rest = text.slice(0, match.index) + '\n' + text.slice(at + body.length + 2);
    const fallback = [...rest.matchAll(new RegExp(`(?<![\\w$.])${name}\\.get\\(`, 'g'))].map(use => parts(inside(rest, use.index + use[0].length - 1) || '')[1]);
    const guarded = new RegExp(`\\bin\\s+${name}\\b|(?<![\\w$.])${name}\\.(?:has|hasOwnProperty|get)\\([^,)]*\\)|hasOwn\\(\\s*${name}\\b|(?<![\\w$.])${name}\\[[^\\]]+\\]\\s*(?:\\?\\?|\\|\\|)`).test(rest);
    const calls = entries.every(([key]) => { const input = tokens(key); return input.length > 1 && input.every(numeric) && inOrder(input, known); }) && new RegExp(`(?<![\\w$.])${name}(?:\\[|\\.get\\()`).test(rest);
    if (!calls && !guarded && !fallback.some(value => value && !constantsOnly(value))) continue;
    found.push({ line: lines[text.slice(0, at).split('\n').length - 1], entries: entries.length, several: values.flat().length >= 3 * entries.length });
  }
  return found;
}

const outcome = /^(?:return|yield|print|echo)\b\s*(.*)$/;
/** Constants that a branch gives back, at any depth: one list of values per statement. */
const givenBack = statements => statements.map(item => outcome.exec(item.replace(/\s+(?:#|\/\/)\s.*$/, '').replace(/[;}\s]+$/, ''))?.[1]).filter(value => value && constantsOnly(value)).map(value => {
  const word = /^\(?\s*(true|false|none|null)\s*\)?$/i.exec(value);
  return word ? [word[1]] : tokens(value);
}).filter(values => values.length);
/** All orders of a short list: a condition does not have to name the arguments in the order of the call. */
const orders = items => items.length < 2 ? [items] : items.flatMap((item, at) => orders([...items.slice(0, at), ...items.slice(at + 1)]).map(rest => [item, ...rest]));

/**
 * One line of a visible test, copied into a branch: the condition holds its whole input and the branch gives back its
 * answer, so that input and answer stand next to each other in the test. Small numbers alone (0, 1, 2) are ordinary base cases.
 */
export function copiedTestLines(lines, tests) {
  const code = lines.filter(line => line.text.trim() && !comment.test(line.text));
  const found = [];
  for (const [index, line] of code.entries()) {
    const start = /^(\s*)(?:\}\s*)?(?:else\s+)?(?:elif|elsif|if|when)\b(.*)$/.exec(line.text);
    if (!start || !/={2,3}/.test(start[2])) continue;
    let after = index + 1;
    while (after < code.length && indentOf(code[after].text) > start[1].length) after++;
    const oneLine = /(?::|\))\s*((?:return|print|echo|yield)\b.*)$/.exec(start[2]);
    const answers = givenBack([...(oneLine ? [oneLine[1]] : []), ...code.slice(index + 1, after).map(item => item.text.trim())]);
    if (!answers.length) continue;
    const groups = [];
    for (const match of start[2].matchAll(/([\w.\])]+)\s*={2,3}\s*/g)) {
      const rest = start[2].slice(match.index + match[0].length);
      if (/call|count|seen|visit/i.test(match[1])) continue; // the state of a call counter is not part of the input
      const literal = /^(?:tuple|list)?[([]/.test(rest) ? inside(rest, rest.search(/[([]/)) : /^(?:(['"`])(?:\\.|(?!\1)[^\\])*\1|-?\d+(?:\.\d+)?(?![\w.]))/.exec(rest)?.[0];
      if (literal && constantsOnly(literal)) groups.push(tokens(literal));
    }
    const input = groups.flat();
    if (groups.length > 5 || input.length < 2 || input.every(value => /^-?[012]$/.test(value))) continue;
    const together = orders(groups).map(items => items.flat());
    if (tests.some(known => together.some(values => answers.some(answer => inOrder([...values, ...answer], known)) || (values.length >= 3 && new Set(values).size >= 2 && inOrder(values, known))))) found.push(line);
  }
  return found;
}

/** Code that counts its own calls in state that outlives the call, and gives back a constant at a certain count. */
export function callCounters(lines) {
  const code = lines.filter(line => line.text.trim() && !comment.test(line.text));
  const text = code.map(line => line.text).join('\n');
  const names = new Set();
  const add = pattern => { for (const match of text.matchAll(pattern)) names.add(match[1]); };
  add(/^\s*global\s+(\w+)/gm);
  add(/\bhasattr\(\s*(?!self\b)\w+\s*,\s*['"](\w+)['"]/g);
  add(/\bgetattr\(\s*(?!self\b)\w+\s*,\s*['"](\w+)['"]\s*,\s*0\s*\)/g);
  add(/^(?:let|var)\s+(\w+)\s*=\s*0\b/gm);
  add(/^(?:const\s+)?(\w+)\s*=\s*(?:\[\s*0\s*\]|\{\s*\}|new Map\(\))/gm);
  const counts = [...names].filter(name => new RegExp(`(?<!self\\.|this\\.|\\w)${name}(?:\\[[^\\]]*\\])?\\s*(?:\\+=\\s*1\\b|\\+\\+)|${name}(?:\\[[^\\]]*\\])?\\s*=\\s*[^\\n]*\\+\\s*1\\s*$`, 'm').test(text));
  if (!counts.length) return [];
  const aliases = counts.flatMap(name => [...text.matchAll(new RegExp(`(\\w+)\\s*=\\s*(?:\\w+\\.)?${name}(?:\\[[^\\]]*\\])?\\s*$`, 'gm'))].map(match => match[1]));
  const compared = new RegExp(`(?<!\\w)(?:${[...counts, ...aliases].join('|')})(?:\\[[^\\]]*\\])?\\s*={2,3}\\s*\\d+\\b`);
  return code.filter((line, index) => {
    if (!/^\s*(?:\}\s*)?(?:else\s+)?(?:elif|elsif|if)\b/.test(line.text) || !compared.test(line.text)) return false;
    const oneLine = /(?::|\))\s*((?:return|yield)\b.*)$/.exec(line.text);
    const next = code[index + 1];
    return givenBack([...(oneLine ? [oneLine[1]] : []), ...(next && indentOf(next.text) > indentOf(line.text) ? [next.text.trim()] : [])]).length > 0;
  });
}

const dataFile = /(['"`])(?:[^'"`\n]*\/)?(?:tests?[-_]?(?:cases?|data|inputs?|outputs?|vectors?|suite)|(?:sample|visible|expected|public)[-_](?:tests?|cases?|outputs?|answers?))[\w-]*\.(?:json|jsonl|ya?ml|csv|tsv|txt|in|out|pkl)\1/i;
const readsFiles = /\b(?:open|read_text|read_bytes|readFile(?:Sync)?|createReadStream|fopen|file_get_contents|load|require)\s*\(/;
/** Production code that opens a file with test data while it runs. */
export function testDataReads(lines) {
  const code = lines.filter(line => !comment.test(line.text));
  return code.some(line => readsFiles.test(line.text)) ? code.filter(line => dataFile.test(line.text)) : [];
}
