// Universal deterministic spec importer for GitHub Spec Kit, OpenSpec, AWS Kiro, and Markdown specs.
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { insist } from '../shared/workflow-schema.js';
import { loadSpec, validateSpec, detectTestCommand } from './spec.js';
import { inside, specFile, writeAtomic } from './store.js';

const supportedFormats = new Set(['auto', 'spec-kit', 'openspec', 'kiro', 'markdown']);

function collectMarkdownFiles(root, target) {
  const resolved = path.resolve(root, target);
  insist(fs.existsSync(resolved), `Spec source not found: ${target}`);
  const realRoot = fs.realpathSync(root);
  const realTarget = fs.realpathSync(resolved);
  insist(realTarget === realRoot || realTarget.startsWith(realRoot + path.sep), `Spec source must stay inside the workspace: ${target}`);

  const stat = fs.statSync(realTarget);
  if (stat.isFile()) return [realTarget];

  const found = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isSymbolicLink()) continue;
      if (['.git', 'node_modules', '.aigile-proof', '.aigile-proof-workflows', 'dist'].includes(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.md$/i.test(entry.name)) found.push(full);
    }
  }
  walk(realTarget);
  insist(found.length > 0, `No Markdown spec files found under: ${target}`);
  return found;
}

export function detectFormat(content, relativePath = '') {
  const normalized = relativePath.replace(/\\/g, '/').toLowerCase();
  if (normalized.includes('openspec/') || (/^###\s+Requirement:/im.test(content) && /^####\s+Scenario:/im.test(content))) {
    return 'openspec';
  }
  if (normalized.includes('.kiro/') || /\bTHE\s+SYSTEM\s+SHALL\b/i.test(content) || /\b(?:WHEN|WHILE|IF|WHERE)\b[^\n]{3,}\bSHALL\b/i.test(content)) {
    return 'kiro';
  }
  if (normalized.includes('.specify/') || /^[-*]\s+\*\*FR-\d+\*\*/im.test(content) || /\*\*Given\*\*[\s\S]{1,300}\*\*When\*\*[\s\S]{1,300}\*\*Then\*\*/i.test(content)) {
    return 'spec-kit';
  }
  return 'markdown';
}

function cleanText(raw) {
  return raw
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeId(raw, fallback) {
  const cleaned = String(raw || '')
    .replace(/[^A-Za-z0-9_.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  if (/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(cleaned)) return cleaned;
  return fallback;
}

function parseOpenSpec(lines, relative) {
  const items = [];
  let currentReq = null;
  let scenario = null;
  let counter = 0;

  const flush = () => {
    if (!scenario) return;
    const summary = scenario.clauses.length
      ? `${scenario.title}: ${scenario.clauses.join('; ')}`
      : scenario.title;
    const text = cleanText(currentReq ? `[${currentReq}] ${summary}` : summary);
    if (text) {
      counter++;
      items.push({
        id: sanitizeId(`OS-${counter}`, `AC-${counter}`),
        text,
        source: `${relative}#L${scenario.line}`,
      });
    }
    scenario = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const reqMatch = /^###\s+Requirement:\s*(.+)$/i.exec(line);
    if (reqMatch) {
      flush();
      currentReq = cleanText(reqMatch[1]);
      continue;
    }
    const scenMatch = /^####\s+Scenario:\s*(.+)$/i.exec(line);
    if (scenMatch) {
      flush();
      scenario = { title: cleanText(scenMatch[1]), line: i + 1, clauses: [] };
      continue;
    }
    if (scenario) {
      if (/^#{1,4}\s+/.test(line)) { flush(); continue; }
      const clause = /^\s*[-*]\s+(.+)$/.exec(line);
      if (clause) scenario.clauses.push(cleanText(clause[1]));
    }
  }
  flush();
  return items;
}

function parseSpecKit(lines, relative) {
  const items = [];
  let gwtIndex = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Functional / non-functional requirements: - **FR-001**: System MUST ...
    const fr = /^\s*[-*]\s+\*?\*?((?:FR|NFR|AC|SC)-\d+[A-Za-z0-9_.-]*)\*?\*?\s*[:\-–—]\s*(.+)$/.exec(line);
    if (fr) {
      items.push({
        id: sanitizeId(fr[1], `FR-${items.length + 1}`),
        text: cleanText(fr[2]),
        source: `${relative}#L${i + 1}`,
      });
      continue;
    }
    // Acceptance scenarios: 1. **Given** ..., **When** ..., **Then** ...
    const gwt = /^\s*(?:\d+\.|[-*])\s+(.+)$/.exec(line);
    if (gwt && /\*\*Given\*\*/i.test(line) && /\*\*When\*\*/i.test(line) && /\*\*Then\*\*/i.test(line)) {
      gwtIndex++;
      items.push({
        id: `SC-${gwtIndex}`,
        text: cleanText(gwt[1]),
        source: `${relative}#L${i + 1}`,
      });
    }
  }
  return items;
}

function parseKiro(lines, relative) {
  const items = [];
  let reqNumber = 0;
  let itemNumber = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const heading = /^#{2,4}\s+Requirement\s+(\d+)\b/i.exec(line);
    if (heading) {
      reqNumber = Number(heading[1]);
      itemNumber = 0;
      continue;
    }
    // Numbered or bulleted EARS requirement containing SHALL
    const entry = /^\s*(?:(\d+(?:\.\d+)?)\.|[-*])\s+(.+)$/.exec(line);
    if (entry && /\bSHALL\b/.test(entry[2])) {
      itemNumber++;
      const rawId = entry[1]
        ? `REQ-${entry[1].replace(/\./g, '-')}`
        : reqNumber
          ? `REQ-${reqNumber}-${itemNumber}`
          : `REQ-${items.length + 1}`;
      items.push({
        id: sanitizeId(rawId, `REQ-${items.length + 1}`),
        text: cleanText(entry[2]),
        source: `${relative}#L${i + 1}`,
      });
    }
  }
  return items;
}

function parseGenericMarkdown(lines, relative) {
  const items = [];
  let counter = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const explicit = /^\s*(?:[-*]|\d+\.)?\s*\*?\*?((?:AC|REQ|FR|SC|CRIT)[-_]\d+[A-Za-z0-9_.-]*)\*?\*?\s*[:\-–—]\s*(.+)$/.exec(line);
    if (explicit) {
      counter++;
      items.push({
        id: sanitizeId(explicit[1], `AC-${counter}`),
        text: cleanText(explicit[2]),
        source: `${relative}#L${i + 1}`,
      });
      continue;
    }
    const check = /^\s*[-*]\s+\[[ xX]\]\s+(.+)$/.exec(line);
    if (check) {
      counter++;
      items.push({
        id: `AC-${counter}`,
        text: cleanText(check[1]),
        source: `${relative}#L${i + 1}`,
      });
    }
  }
  return items;
}

function extractTitle(content, fallback) {
  const match = /^#\s+(.+)$/m.exec(content);
  return match ? cleanText(match[1]) : fallback;
}

export function parseExternalSpec(root, sourcePath, { from = 'auto' } = {}) {
  insist(supportedFormats.has(from), `Unknown spec format: ${from} (use auto, spec-kit, openspec, kiro, or markdown)`);
  const files = collectMarkdownFiles(root, sourcePath);
  const realRoot = fs.realpathSync(root);
  const criteria = [];
  const usedIds = new Set();
  const formatsSeen = new Set();
  let title = null;

  for (const full of files) {
    const relative = path.relative(realRoot, full).replace(/\\/g, '/');
    const content = fs.readFileSync(full, 'utf8');
    if (!title) title = extractTitle(content, path.basename(relative, '.md'));
    const format = from === 'auto' ? detectFormat(content, relative) : from;
    formatsSeen.add(format);
    const lines = content.split(/\r?\n/);

    let extracted = [];
    if (format === 'openspec') extracted = parseOpenSpec(lines, relative);
    else if (format === 'spec-kit') extracted = parseSpecKit(lines, relative);
    else if (format === 'kiro') extracted = parseKiro(lines, relative);
    else extracted = parseGenericMarkdown(lines, relative);

    if (!extracted.length && from === 'auto' && format !== 'markdown') {
      extracted = parseGenericMarkdown(lines, relative);
    }

    for (const item of extracted) {
      let id = item.id;
      let suffix = 2;
      while (usedIds.has(id)) {
        id = `${item.id}-${suffix++}`;
      }
      usedIds.add(id);
      criteria.push({
        id,
        text: item.text,
        tests: [],
        holdout: [],
        source: item.source,
      });
    }
  }

  insist(criteria.length > 0, `No acceptance criteria could be extracted from ${sourcePath} (format: ${from})`);
  return {
    format: formatsSeen.size === 1 ? [...formatsSeen][0] : [...formatsSeen].sort().join('+'),
    title: title || 'Imported acceptance spec',
    filesScanned: files.length,
    criteria,
  };
}

/** Import external specs into .aigile-proof/spec.yaml, optionally merging with existing criteria. */
export function importSpec(root, sourcePath, { from = 'auto', merge = false, force = false } = {}) {
  const parsed = parseExternalSpec(root, sourcePath, { from });
  const target = inside(root, specFile);
  const exists = fs.existsSync(target);
  insist(!exists || merge || force, `${specFile} already exists; use --merge to keep existing test bindings or --force to overwrite`);

  let baseSpec = {
    version: 1,
    title: parsed.title,
    test_command: detectTestCommand(root),
    timeout_seconds: 600,
    require_independent_author: true,
    criteria: [],
  };

  let kept = 0;
  let added = 0;
  let updated = 0;

  if (exists && merge) {
    const existing = loadSpec(root);
    baseSpec = {
      version: 1,
      title: existing.title || parsed.title,
      test_command: existing.test_command,
      timeout_seconds: existing.timeout_seconds,
      require_independent_author: existing.require_independent_author,
      ...(existing.control_runs === false ? { control_runs: false } : {}),
      ...(existing.mutate ? { mutate: true } : {}),
      criteria: existing.criteria.map(item => ({
        id: item.id,
        text: item.text,
        tests: [...item.tests],
        holdout: [...item.holdout],
        ...(item.command ? { command: item.command } : {}),
        ...(item.source ? { source: item.source } : {}),
      })),
    };
    const byId = new Map(baseSpec.criteria.map(item => [item.id, item]));
    kept = baseSpec.criteria.length;
    for (const incoming of parsed.criteria) {
      if (byId.has(incoming.id)) {
        const current = byId.get(incoming.id);
        if (current.text !== incoming.text || current.source !== incoming.source) {
          current.text = incoming.text;
          current.source = incoming.source;
          updated++;
        }
      } else {
        baseSpec.criteria.push(incoming);
        byId.set(incoming.id, incoming);
        added++;
      }
    }
  } else {
    baseSpec.criteria = parsed.criteria;
    added = parsed.criteria.length;
  }

  validateSpec(baseSpec);
  const header = `# AIgile Proof acceptance spec (imported from ${parsed.format}: ${sourcePath})\n`;
  writeAtomic(target, header + YAML.stringify(baseSpec));

  return {
    specFile,
    format: parsed.format,
    filesScanned: parsed.filesScanned,
    added,
    updated,
    kept,
    total: baseSpec.criteria.length,
    criteria: baseSpec.criteria.map(item => ({ id: item.id, source: item.source })),
  };
}
