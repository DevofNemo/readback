// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Builds the readers written in other languages.
//
// A missing toolchain skips that reader rather than failing the build. The
// subject then declares itself unavailable and is left out of the run, which is
// the honest outcome: a reader nobody could build is a reader nobody ran. What
// is not tolerated is a reader that fails to compile, because that is a real
// breakage in this repository.

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { READER_SOURCES, filesDigest } from '../src/runid.mjs';

const run = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const READERS = [
  {
    name: 'go',
    tool: 'go',
    cwd: path.join(root, 'readers', 'go'),
    args: ['build', '-o', 'readback-go', '.'],
    binary: 'readback-go',
  },
  {
    name: 'ingest',
    tool: 'go',
    cwd: path.join(root, 'readers', 'ingest'),
    args: ['build', '-o', 'readback-ingest', '.'],
    binary: 'readback-ingest',
  },
  {
    name: 'rust',
    tool: 'cargo',
    cwd: path.join(root, 'readers', 'rust'),
    args: ['build', '--release'],
    binary: 'target/release/readback-rust',
  },
];

let built = 0;
let failed = 0;

for (const reader of READERS) {
  try {
    await run(reader.tool, ['version'], { cwd: reader.cwd });
  } catch {
    console.log(`skip  ${reader.name}: ${reader.tool} is not installed`);
    continue;
  }
  try {
    // Taken before the build, so an edit made while it runs cannot be missed.
    const dir = `readers/${reader.name}`;
    const sources = await filesDigest(root, READER_SOURCES[dir].map((f) => `${dir}/${f}`));
    await run(reader.tool, reader.args, { cwd: reader.cwd, maxBuffer: 32 * 1024 * 1024 });
    // What this binary was built from, beside it. src/external.mjs refuses a
    // binary whose sources have changed since.
    await fs.writeFile(path.join(reader.cwd, `${reader.binary}.built`),
      `${JSON.stringify({ reader: dir, sources })}\n`);
    console.log(`built ${reader.name}`);
    built += 1;
  } catch (e) {
    const detail = String(e.stderr ?? e.message).trim().split('\n').slice(-6).join('\n');
    console.error(`FAIL  ${reader.name} did not compile:\n${detail}`);
    failed += 1;
  }
}

console.log(`\n${built} built, ${failed} failed`);
if (failed) process.exit(1);
