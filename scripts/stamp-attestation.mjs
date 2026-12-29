#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Writing the attested run's figures into the README.
//
// These were updated by hand after each attestation, and the summary table at
// the top of the README was updated with a pattern that matched the ledger and
// the time but not the hash beside them. So it spent several revisions naming
// a result hash from two attestations earlier next to the current ledger: a
// pair that never existed, in the one document that tells a reader how to
// check the kit's own claim. The release chain caught it, which is how it was
// found, but catching it is not the same as not writing it.
//
// Every figure now comes from corpus/attestation.json, in one place, and the
// script reports what it changed so the stamp is visible in the diff rather
// than inferred from it.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeWhole } from '../src/write.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const att = JSON.parse(
  await fs.readFile(path.join(root, 'corpus', 'attestation.json'), 'utf8'));

for (const field of ['ledger', 'closed_at', 'transaction', 'result_hash']) {
  if (att[field] === undefined) {
    console.error(`corpus/attestation.json names no ${field}; re-run generate/attest.mjs`);
    process.exit(1);
  }
}

// submission.md as well as the README. It is the document that goes to a
// reader, it carries the same two figures, and it was stamped by hand: it spent
// several revisions naming a result hash from two attestations earlier beside
// a ledger it never belonged to. Nothing was reading it until check-claims
// grew a check for the attested figures, and nothing was writing it either.
const targets = [
  { file: 'README.md', required: true },
  { file: 'submission.md', required: false },
];

const readme = path.join(root, 'README.md');
const before = await fs.readFile(readme, 'utf8');

// Each entry is a pattern that must match exactly once, and what it becomes.
// Requiring exactly one match is the point: a pattern that silently matches
// nothing is how the stale hash survived, and one that matches twice would
// mean the README grew a second copy nobody is maintaining.
const stamps = [
  {
    what: 'the summary row',
    find: /\| The run it holds \| result hash `[0-9a-f]{64}`, written at ledger \d+, [0-9T:\-Z]+ \|/,
    to: `| The run it holds | result hash \`${att.result_hash}\`, written at ledger `
      + `${att.ledger}, ${att.closed_at} |`,
  },
  {
    what: 'the evidence transaction',
    find: /\| Transaction \| `[0-9a-f]{64}` \|/,
    to: `| Transaction | \`${att.transaction}\` |`,
  },
  {
    what: 'the evidence ledger',
    find: /\| Ledger \| \d+, closed [0-9T:\-Z]+ \|/,
    to: `| Ledger | ${att.ledger}, closed ${att.closed_at} |`,
  },
  {
    what: 'the evidence result hash',
    find: /\| Result hash \| `[0-9a-f]{64}` \|/,
    to: `| Result hash | \`${att.result_hash}\` |`,
  },
];

let text = before;
let failed = false;
const changed = [];

for (const stamp of stamps) {
  const hits = text.match(new RegExp(stamp.find.source, 'g')) ?? [];
  if (hits.length !== 1) {
    console.error(`${stamp.what}: matched ${hits.length} lines in README.md, expected exactly 1`);
    failed = true;
    continue;
  }
  if (hits[0] !== stamp.to) changed.push(stamp.what);
  text = text.replace(stamp.find, stamp.to);
}

if (failed) process.exit(1);

if (text !== before) {
  await writeWhole(readme, text);
  console.log(`stamped ${changed.join(', ')} from corpus/attestation.json`);
} else {
  console.log('README already names the attested run');
}

// submission.md is untracked on purpose, so it is stamped when it is there and
// passed over without complaint when it is not.
for (const { file, required } of targets.filter((t) => t.file !== 'README.md')) {
  const at = path.join(root, file);
  let was;
  try {
    was = await fs.readFile(at, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT' && !required) continue;
    throw e;
  }
  const now = was
    .replace(/result hash `[0-9a-f]{64}`/g, `result hash \`${att.result_hash}\``)
    .replace(/(?<=`, )ledger \d{5,}/g, `ledger ${att.ledger}`);
  if (now !== was) {
    await writeWhole(at, now);
    console.log(`stamped the attested run into ${file}`);
  } else {
    console.log(`${file} already names the attested run`);
  }
}
