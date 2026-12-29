// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Every JavaScript file in the repository has to parse.
//
// The tests cover what the tests import, and this repository ships more than
// that: shape builders that only build.mjs loads, scripts that only a release
// runs, a page script that only a browser sees. A syntax error in any of them
// is invisible until somebody runs the one thing that touches it, which is
// usually the worst moment.
//
// This is not a style checker and does not want to become one. It answers one
// question, which is whether the file is JavaScript.

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SKIP = new Set(['node_modules', '.git', '.schema-cache', '.wallet-backend', 'out', 'target']);
// Published copies of files that are checked at their source, plus a vendored
// library that is somebody else's to lint.
const VENDORED = new Set(['docs/stellar-sdk.min.js', 'docs/wasm_exec.js']);

async function* walk(dir) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (/\.(mjs|js|mjs\.example)$/.test(entry.name)) yield full;
  }
}

// `node --check` decides by extension, and two kinds of file here are modules
// without one that says so: the page scripts, which a page loads as modules, and
// the adapter template, which people start their own from. Those are checked
// through a copy named .mjs, because a script and a module allow different things.
const bad = [];
let checked = 0;
for await (const file of walk(root)) {
  const relative = path.relative(root, file).split(path.sep).join('/');
  if (VENDORED.has(relative)) continue;
  const module = file.endsWith('.example') || relative.startsWith('docs/');
  const at = module && !file.endsWith('.mjs')
    ? path.join(os.tmpdir(), `readback-syntax-${process.pid}-${checked}.mjs`) : file;
  try {
    if (at !== file) await fs.copyFile(file, at);
    await exec(process.execPath, ['--check', at]);
    checked += 1;
  } catch (e) {
    const said = String(e.stderr ?? e.message).trim().split('\n');
    bad.push(`${relative}\n    ${said[1] ?? ''}\n    ${said.find((l) => /Error:/.test(l)) ?? ''}`);
  } finally {
    if (at !== file) await fs.rm(at, { force: true });
  }
}

if (!checked && !bad.length) {
  console.error('no JavaScript file was found, so nothing was checked');
  process.exit(1);
}
if (bad.length) {
  console.error(`${bad.length} file(s) do not parse:\n`);
  for (const b of bad) console.error(`  ${b}`);
  process.exit(1);
}
console.log(`all ${checked} JavaScript files parse`);
