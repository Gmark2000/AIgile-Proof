import fs from 'node:fs';
import path from 'node:path';

// npm passes its own CLI to lifecycle scripts as npm_execpath. Windows installs npm next to
// node.exe, while POSIX installs (including GitHub runners) put it under ../lib/node_modules.
export function npmCliPath() {
  if (process.env.AIGILE_PROOF_NPM_CLI) return process.env.AIGILE_PROOF_NPM_CLI;
  const nodeDirectory = path.dirname(process.execPath);
  const candidates = [
    /npm-cli\.js$/.test(process.env.npm_execpath || '') ? process.env.npm_execpath : undefined,
    path.join(nodeDirectory, 'node_modules/npm/bin/npm-cli.js'),
    path.join(nodeDirectory, '../lib/node_modules/npm/bin/npm-cli.js'),
  ].filter(Boolean);
  return candidates.find(candidate => fs.existsSync(candidate)) || candidates[candidates.length - 1];
}
