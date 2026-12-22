#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
//
// Is any report in sightings/ a report for a finding this project withdrew?
//
// SECURITY.md forbids keeping a finding in the report after it has been shown
// to be wrong. corpus/withdrawn.json records five findings this project
// published and then withdrew, each contradicted by a measurement.
//
// Nothing stopped a withdrawn finding's write-up from staying in sightings/
// looking exactly like one waiting to be sent: a title, a "Where to file" line
// pointing at a real issue tracker, a reproduction, and a request. F-005 sat
// there for two days after its withdrawal in precisely that state, and was
// nearly filed on the strength of it.
//
// A report for a withdrawn finding is not deleted. The withdrawal is part of
// the record, and deleting the claim hides what was claimed. It has to say so
// at the top instead, before anything that reads like a request.
//
//   node scripts/check-sightings.mjs            report
//   node scripts/check-sightings.mjs --require  exit 2 if any report is unmarked

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.stdout.on('error', (e) => {
  if (e.code === 'EPIPE') process.exit(0);
  throw e;
});

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require_ = process.argv.includes('--require');

const withdrawn = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'withdrawn.json'), 'utf8'));
const entries = Array.isArray(withdrawn)
  ? withdrawn
  : withdrawn.findings ?? withdrawn.withdrawn ?? [];
const ids = new Set(entries.map((f) => f.id).filter(Boolean));
if (!ids.size) {
  console.error('corpus/withdrawn.json records no findings, so there is nothing to check against');
  process.exit(2);
}

const dir = path.join(root, 'sightings');
const reports = (await fs.readdir(dir)).filter((f) => f.endsWith('.md')).sort();

// The marking has to come before anything a reader would act on, so the first
// few lines are what count, not a note further down the page.
const HEAD_LINES = 12;

const unmarked = [];
let marked = 0;
let clean = 0;

for (const name of reports) {
  const text = await fs.readFile(path.join(dir, name), 'utf8');
  const head = text.split('\n').slice(0, HEAD_LINES).join('\n');
  // Which finding does this report describe: the id in its file name, or any
  // withdrawn id named in its opening lines.
  const named = [...ids].filter((id) => name.includes(id) || head.includes(id));
  if (!named.length) { clean++; continue; }
  const saysSo = /\bWITHDRAWN\b/.test(head) && /do not file this/i.test(head);
  if (saysSo) { marked++; continue; }
  unmarked.push({ name, named });
}

if (!unmarked.length) {
  console.log(`no report in sightings/ reads as ready to file for a finding this project `
    + `withdrew (${reports.length} reports, ${marked} marked withdrawn, ${clean} standing)`);
  process.exit(0);
}

console.log(`${unmarked.length} report${unmarked.length === 1 ? '' : 's'} in sightings/ `
  + `describe${unmarked.length === 1 ? 's' : ''} a withdrawn finding without saying so:\n`);
for (const { name, named } of unmarked) {
  console.log(`  sightings/${name}`);
  console.log(`    ${named.join(', ')} ${named.length === 1 ? 'is' : 'are'} recorded as withdrawn in corpus/withdrawn.json`);
}
console.log('');
console.log('Open the report with WITHDRAWN in its heading and "Do not file this." above the');
console.log('claim, then the reason it was withdrawn. Keep the text: the withdrawal is part of');
console.log('the record, and deleting the claim hides what was claimed.');
process.exit(require_ ? 2 : 0);
