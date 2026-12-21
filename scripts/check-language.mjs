#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Every file this project ships is in English.
//
// Not a style rule. A debug line printing a word in the author's own language sat
// in scripts/check-cold.mjs across several commits and was pushed: the only
// non-English string in the entire tree, printed from a check that runs in the
// release chain. Nothing noticed, because nothing was looking. Reviewers read
// the files a change touches, and that line was in a file nobody had reason to
// reopen.
//
// Two reasons it matters more than tidiness. A reader of this repository
// cannot be assumed to read anything but the code's own language, so a message
// in another one is a message they cannot act on. And a project published
// without a personal name on it should not carry a stray fingerprint of who
// wrote it in a stack trace.
//
// So: no character outside Latin-1 in any source, document or data file, with
// the exceptions listed below, each of which is a character the text needs
// rather than a language leaking in.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const required = process.argv.includes('--require');

// Directories that hold other people's code, build output, or bytes that are
// not text at all.
const SKIP_DIR = new Set([
  '.git', 'node_modules', 'target', 'out', 'film', '.cold', '.wallet-backend',
  '.schema-cache', 'frames', 'adapters',
  // Vendored upstream, and checked byte for byte against stellar/stellar-xdr by
  // scripts/protocol-diff.mjs. Editing a character in one to satisfy this check
  // would break the check that matters more.
  'schema-xdr',
]);

const TEXT = new Set([
  '.mjs', '.js', '.json', '.md', '.yml', '.yaml', '.html', '.css', '.go',
  '.rs', '.toml', '.x', '.txt', '.example',
]);

// Characters a technical English document legitimately needs. Typographic
// quotes and dashes are not here on purpose: the house rule for this project
// is plain ASCII punctuation, and an em dash in prose is the other thing a
// reader notices.
const ALLOWED = new Set([
  '\u00a0', // a non-breaking space, in places a line must not break
  '\u2713', '\u2717', // check and cross, in tables that report pass and fail
  '\u2192', // a right arrow, in "stored -> derived" style output
  '\u00b7', // a middle dot, as a separator
  '\u2026', // an ellipsis, in truncated hashes
  '\u25b8', // a small right triangle, the disclosure marker in the page's CSS
]);

const offenders = [];
let scanned = 0;

async function walk(dir) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIR.has(entry.name)) continue;
      await walk(path.join(dir, entry.name));
      continue;
    }
    if (!entry.isFile()) continue;
    const full = path.join(dir, entry.name);
    const ext = path.extname(entry.name);
    if (!TEXT.has(ext) && entry.name !== 'REVISION' && entry.name !== 'NOTICE') continue;

    const text = await fs.readFile(full, 'utf8');
    scanned += 1;
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      for (const ch of lines[i]) {
        const code = ch.codePointAt(0);
        if (code < 0x80 || ALLOWED.has(ch)) continue;
        offenders.push({
          file: path.relative(root, full),
          line: i + 1,
          char: ch,
          code: `U+${code.toString(16).toUpperCase().padStart(4, '0')}`,
          text: lines[i].trim().slice(0, 90),
        });
        break; // one report per line is enough to find it
      }
    }
  }
}

await walk(root);

if (!offenders.length) {
  console.log(`every shipped file is in English (${scanned} files, no character outside ASCII `
    + 'except the few a technical document needs)');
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
