#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Every file this project ships is in English.
//
// Not a style rule. A reader of this repository cannot be assumed to read
// anything but English, so a message in another language is one they cannot
// act on.
//
// What is tested is characters: nothing outside ASCII in any tracked text file,
// except the few listed below. A word of another language that needs no other
// letter is not seen, and the message on success does not claim that it is.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const required = process.argv.includes('--require');

// Upstream's files, held byte for byte to stellar-xdr by scripts/protocol-diff.mjs.
const VENDORED = /^schema-xdr\//;

// Characters a technical English document legitimately needs. Typographic
// quotes and dashes are not here on purpose: the house rule is plain ASCII
// punctuation.
const ALLOWED = new Set([
  '\u00a0', // a non-breaking space, in places a line must not break
  '\u2713', '\u2717', // check and cross, in tables that report pass and fail
  '\u2192', // a right arrow, in "stored -> derived" style output
  '\u00b7', // a middle dot, as a separator
  '\u2026', // an ellipsis, in truncated hashes
  '\u25b8', // a small right triangle, the disclosure marker in the page's CSS
]);

let files;
try {
  // What git tracks, and what it would track if it were added now.
  const { stdout } = await promisify(execFile)('git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: root, maxBuffer: 64 * 1024 * 1024 });
  files = [...new Set(stdout.split('\0').filter(Boolean))].filter((f) => !VENDORED.test(f));
} catch {
  console.log('not a git checkout, so there is no list of shipped files and nothing was read');
  process.exit(required ? 1 : 0);
}

const offenders = [];
let scanned = 0;
for (const file of files.sort()) {
  // A tracked file that has just been deleted ships nothing.
  const bytes = await fs.readFile(path.join(root, file)).catch(() => null);
  if (!bytes || bytes.includes(0)) continue;
  scanned += 1;
  for (const [n, line] of bytes.toString('utf8').split('\n').entries()) {
    // One report per line is enough to find it.
    const ch = [...line].find((c) => c.codePointAt(0) >= 0x80 && !ALLOWED.has(c));
    if (!ch) continue;
    offenders.push({
      file,
      line: n + 1,
      char: ch,
      code: `U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`,
      text: line.trim().slice(0, 90),
    });
  }
}

if (!scanned) {
  console.error('no text file was read, so nothing is established');
  process.exit(1);
}

if (!offenders.length) {
  console.log(`no tracked text file has a character outside the allowed set (${scanned} files)`);
  process.exit(0);
}

console.log(`${offenders.length} ${offenders.length === 1 ? 'line carries' : 'lines carry'} `
  + 'a character outside the project\'s language:\n');
for (const o of offenders.slice(0, 40)) {
  console.log(`  ${o.file}:${o.line}  ${o.code} (${o.char})`);
  console.log(`    ${o.text}`);
}
if (offenders.length > 40) console.log(`  ... and ${offenders.length - 40} more`);
console.log('\nEverything this project publishes is read in English. Rewrite the line, or add the');
console.log('character to ALLOWED in this file if a technical document genuinely needs it.');
process.exit(required ? 1 : 0);
