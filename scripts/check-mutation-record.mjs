#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
//
// Does the mutation record still cover the code it describes?
//
// corpus/mutation.json keeps, per file, how many mutations were planted in it
// and how many went unnoticed, plus `of_file`: a digest of the file as it stood
// when that measurement was taken. The record's own note says the digest is
// there "so a figure cannot outlive the code it describes".
//
// Nothing enforced that. Eight measured files were edited in one sitting and
// the page went on publishing the same total, because the only test over this
// record asks whether the page renders it faithfully, which it did: faithfully
// rendering a measurement of code that no longer exists.
//
// A stale entry is not a defect in the code. It is a measurement that has
// expired, and the honest thing is to say which ones, so the figure is either
// re-measured or published with its age visible. That is the same treatment
// every other measurement here gets.
//
//   node scripts/check-mutation-record.mjs            report
//   node scripts/check-mutation-record.mjs --require  exit 2 if any entry is stale

import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.stdout.on('error', (e) => {
  if (e.code === 'EPIPE') process.exit(0);
  throw e;
});

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require_ = process.argv.includes('--require');

const record = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'mutation.json'), 'utf8'));
if (!record?.files || typeof record.files !== 'object') {
  console.error('corpus/mutation.json names no measured files, so there is nothing to check');
  process.exit(2);
}

const stale = [];
const gone = [];
const unexplained = [];
let covered = 0;

for (const [name, entry] of Object.entries(record.files)) {
  let bytes;
  try {
    bytes = await fs.readFile(path.join(root, name));
  } catch (e) {
    if (e.code === 'ENOENT') { gone.push(name); continue; }
    throw e;
  }
  const now = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  // An entry with no digest at all is older than the field, and cannot be
  // placed either way; it counts as stale rather than as covered, because the
  // whole point of the field is that an unplaced figure is not evidence.
  //
  // An entry that does not say how its mutations were caught comes from before
  // the suite was required to pass on unmodified code, when a failure of it was
  // counted as a catch whatever had been changed.
  if (entry?.of_file === now && !entry.caught_by) unexplained.push(name);
  else if (entry?.of_file === now) covered++;
  else stale.push({ name, was: entry?.of_file ?? '(no digest recorded)', now });
}

// The other half of the same gap. The check above validates entries that exist
// and says nothing about a file listed for measurement that has no entry at
// all, so a newly added check script could sit in the groups table, be rendered
// as part of a row, and never have been measured. "Measured nothing" is as
// invisible as "measured stale code", and two new check scripts were in exactly
// that state when this was written.
//
// Files the groups table names as deliberately unmeasured, each with its reason
// on the page, are not a gap: that is a stated exclusion, not an omission.
const groups = JSON.parse(
  await fs.readFile(path.join(root, 'corpus', 'mutation-groups.json'), 'utf8'),
);
const excused = new Set(
  Object.values(groups.unmeasured ?? {}).flatMap((v) => (Array.isArray(v) ? v : [])),
);
const listed = Object.values(groups.groups ?? {}).flatMap((g) => (Array.isArray(g) ? g : g?.files ?? []));
const never = listed.filter((f) => !record.files[f] && !excused.has(f));

const total = Object.keys(record.files).length;

if (!stale.length && !gone.length && !never.length && !unexplained.length) {
  // `run` is the figure the page publishes; `sites` is how many places could
  // have been mutated, which is a larger number and a different claim. Printing
  // the larger one as "mutations" invites exactly the drift this check exists
  // to catch, one sentence away from catching it.
  const sum = (key) => Object.values(record.files).reduce((n, f) => n + (f[key] ?? 0), 0);
  console.log(`every mutation figure describes the file as it stands (${total} files, `
    + `${sum('run')} mutations run of ${sum('sites')} possible, ${sum('unnoticed')} unnoticed)`);
  process.exit(0);
}

if (never.length) {
  console.log(`${never.length} file${never.length === 1 ? '' : 's'} the groups table lists for `
    + `measurement ${never.length === 1 ? 'has' : 'have'} never been measured:\n`);
  for (const name of never) console.log(`  ${name}`);
  console.log('');
  console.log('Measure each with `node scripts/mutate.mjs <file>`, or name it under');
  console.log('`unmeasured` in corpus/mutation-groups.json with the reason it is left out.');
  console.log('');
}

if (gone.length) {
  console.log(`${gone.length} measured ${gone.length === 1 ? 'file is' : 'files are'} no longer in the repository:\n`);
  for (const name of gone) console.log(`  ${name}`);
  console.log('');
}

if (stale.length) {
  console.log(`${stale.length} of ${total} mutation ${stale.length === 1 ? 'figure describes' : 'figures describe'} a file that has since changed:\n`);
  for (const { name, was, now } of stale) {
    console.log(`  ${name}`);
    console.log(`    measured at ${was}, the file is now ${now}`);
  }
  console.log('');
  console.log('Re-measure them with `node scripts/mutate.mjs --all`, which skips what still holds.');
  console.log('Until then the published total counts mutations planted in code that has');
  console.log('changed since, which is a figure that has outlived what it describes.');
}

if (unexplained.length) {
  console.log(`${unexplained.length} of ${total} entries do not say how their mutations were caught, so their`);
  console.log('zero is not evidence. Re-measure them with `node scripts/mutate.mjs --all`:\n');
  for (const name of unexplained) console.log(`  ${name}`);
}

console.log(`\n${covered} of ${total} entries still describe their file.`);
process.exit(require_ ? 2 : 0);
