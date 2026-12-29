// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
//
// Which files a process opened. Loaded with `node --import`, by scripts/mutate.mjs.
//
// A stage that never opens a file cannot notice a change in it, so the mutation
// run asks once, on unmodified code, what each stage opens, and skips the ones
// that could not answer. The list errs in one direction: a read this misses
// makes a mutation look unnoticed, never caught.
//
// It is appended to as files are opened rather than written at exit, because a
// test may kill the process it started.

import childProcess from 'node:child_process';
import fs from 'node:fs';
import module from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const into = process.env.READBACK_TOUCHED;
if (into) {
  const seen = new Set();
  const append = fs.appendFileSync;
  const note = (target) => {
    let file = target;
    try {
      if (file instanceof URL || String(file).startsWith('file:')) file = fileURLToPath(file);
    } catch { return; }
    if (typeof file !== 'string' || file.startsWith('node:')) return;
    if (!file.startsWith('started:')) file = path.resolve(file);
    if (seen.has(file)) return;
    seen.add(file);
    try { append(path.join(into, `${process.pid}.txt`), `${file}\n`); } catch { /* going away */ }
  };

  for (const [from, names] of [
    [fs, ['readFile', 'readFileSync', 'open', 'openSync', 'createReadStream',
      'copyFile', 'copyFileSync', 'cp', 'cpSync']],
    [fs.promises, ['readFile', 'open', 'copyFile', 'cp']],
  ]) {
    for (const name of names) {
      const real = from[name];
      from[name] = function touched(target, ...rest) {
        note(target);
        return real.call(this, target, ...rest);
      };
    }
  }
  // A compiler opens files this cannot see, so that it was started is noted.
  for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) {
    const real = childProcess[name];
    const noted = function touched(command, ...rest) {
      note(`started:${path.basename(String(command))}`);
      return real.call(this, command, ...rest);
    };
    const own = Object.getOwnPropertyDescriptors(real);
    // promisify(execFile) uses the function under this key instead.
    const custom = own[promisify.custom]?.value;
    if (custom) {
      own[promisify.custom].value = (command, ...rest) => {
        note(`started:${path.basename(String(command))}`);
        return custom(command, ...rest);
      };
    }
    Object.defineProperties(noted, own);
    childProcess[name] = noted;
  }
  // Named imports are bindings of their own, and keep the old function otherwise.
  module.syncBuiltinESMExports();
  module.registerHooks({
    load(url, context, next) { note(url); return next(url, context); },
  });
  if (process.argv[1]) note(process.argv[1]);
}
