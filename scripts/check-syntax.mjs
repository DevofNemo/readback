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

const SKIP = new Set(['node_modules', '.git', '.schema-cache', 'out', 'target']);
// Published copies of files that are checked at their source, plus a vendored
// library that is somebody else's to lint.
const VENDORED = new Set(['docs/stellar-sdk.min.js', 'docs/wasm_exec.js']);

async function* walk(dir) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (/\.(mjs|js)$/.test(entry.name)) yield full;
  }
}

const bad = [];
let checked = 0;
for await (const file of walk(root)) {
  const relative = path.relative(root, file);
  if (VENDORED.has(relative)) continue;
  try {
    // Modules and scripts are parsed under different rules, and this
    // repository has both: .mjs is always a module, and docs/try.js is one
    // because the page loads it as one.
    // Both branches of this were the same command, so the distinction the
    // comment above describes was never made: node --check decides by
    // extension, and docs/try.js was parsed as a script while the page loads
    // it as a module. The two differ, and not only in what they allow: `with`
    // is legal in a script and rejected under module rules, so a construct
    // that would throw in the browser passed this check.
    //
    // A file the page loads as a module is parsed under module rules by going
    // through stdin, which is where --input-type applies.
    // path.relative gives backslashes on Windows, so this test never matched
    // there and every docs script was parsed under script rules instead of
    // module rules.
    const asModule = file.endsWith('.mjs')
      || relative.split(path.sep).join('/').startsWith('docs/');
    if (asModule && !file.endsWith('.mjs')) {
      // node --check takes a path and decides by extension, and execFile has
      // no stdin to pipe to, so the content is checked through a temporary
      // file whose extension says module. Errors still name the real path.
      const tmp = path.join(os.tmpdir(), `readback-syntax-${process.pid}-${checked}.mjs`);
      try {
        await fs.writeFile(tmp, await fs.readFile(file, 'utf8'));
        await exec(process.execPath, ['--check', tmp]);
      } finally {
        await fs.rm(tmp, { force: true });
      }
    } else {
      await exec(process.execPath, ['--check', file]);
    }
    checked += 1;
  } catch (e) {
    bad.push(`${relative}\n    ${String(e.stderr ?? e.message).trim().split('\n')[1] ?? ''}`);
  }
}

if (bad.length) {
  console.error(`${bad.length} file(s) do not parse:\n`);
  for (const b of bad) console.error(`  ${b}`);
  process.exit(1);
}
console.log(`all ${checked} JavaScript files parse`);
