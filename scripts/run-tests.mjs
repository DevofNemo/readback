#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
//
// The test suite, and a record of how many tests it ran.
//
// The submission document said the chain runs 112 tests for as long as it took
// the suite to reach 163, because that figure came from somebody reading the
// output once and typing it, and nothing read it again. Every other figure on
// these pages is written by whatever measures it, and this one now is too: the
// suite writes its own count, and the claim check compares the pages against
// it like any other.
//
// It stands in front of `node --test` rather than beside it so that `npm test`
// keeps meaning the same thing. The output is passed through unchanged and the
// exit code is the suite's own.

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = (await fs.readdir(path.join(root, 'test')))
  .filter((f) => f.endsWith('.test.mjs'))
  .sort()
  .map((f) => path.join('test', f));

if (!files.length) {
  console.error('no test files found under test/');
  process.exit(1);
}

// The reporter is named, because the default one differs between Node versions
// and between a terminal and a pipe, and the count is read from its last lines.
const extra = process.argv.slice(2);
const child = spawn(process.execPath, ['--test', '--test-reporter=tap', ...files, ...extra], {
  cwd: root,
  stdio: ['inherit', 'pipe', 'inherit'],
});

let seen = '';
child.stdout.on('data', (chunk) => {
  process.stdout.write(chunk);
  // The summary is a few lines at the very end, so only the tail is kept: a
  // full suite's output is megabytes and none of the rest is read here.
  seen = `${seen}${chunk}`.slice(-4096);
});

// Both, because the exit code alone is not enough. `close` yields a null code
// when the child died by signal, and process.exit(null) is process.exit(0): a
// test run killed by SIGKILL, including by the out-of-memory killer, reported
// success. `npm run release` chains this with &&, so the whole chain carried on
// as though the suite had passed.
const [code, signal] = await new Promise((resolve) => {
  child.on('close', (c, s) => resolve([c, s]));
});

if (signal) {
  console.error(`\nthe test run was killed by ${signal}, so the suite did not finish and`);
  console.error('nothing is known about whether it would have passed.');
  process.exit(1);
}

const figure = (name) => {
  const m = new RegExp(`^# ${name} (\\d+)$`, 'm').exec(seen);
  return m ? Number(m[1]) : null;
};

const summary = {
  tests: figure('tests'),
  pass: figure('pass'),
  fail: figure('fail'),
  files: files.length,
  ran_at: new Date().toISOString(),
};

if (summary.tests === null) {
  // It fails here, where the cause is, and not later as a missing file.
  console.error('the test summary could not be read, so no count was recorded');
  process.exit(code || 1);
}

// Extra arguments select tests, and a selection is not the count of the suite.
if (extra.length) process.exit(code ?? 1);

await fs.mkdir(path.join(root, 'out'), { recursive: true });
await fs.writeFile(path.join(root, 'out', 'tests.json'), `${JSON.stringify(summary, null, 2)}\n`);
// `?? 1` for the same reason: an exit code this never saw is not a pass.
process.exit(code ?? 1);
