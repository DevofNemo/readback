#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
//
// Whether the published pages are what the sources produce.
//
// The pages under docs/ are generated and also committed, because that is what
// GitHub Pages serves. Nothing was checking that the two agree. Editing a
// source page and committing without rebuilding left the site saying the old
// thing while the repository said the new one, and every other check passed:
// the figures still agreed with the files that measure them, every link still
// resolved, every page still built. The stale page was the one people read.
//
// This runs after the chain's build step, so the build has already written
// whatever the sources produce. Anything still different from the commit means
// the committed page was not what the sources produce.
//
// It compares against the commit, so it is only meaningful where the tree
// started clean: a maintainer halfway through a change has modified pages on
// purpose. So it reports and passes unless READBACK_REQUIRE_BUILT is set,
// which CI sets, where the tree did start clean.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const REQUIRED = process.env.READBACK_REQUIRE_BUILT === '1';

const fail = (lines) => {
  for (const line of lines) console.log(line);
  process.exit(REQUIRED ? 1 : 0);
};

let changed;
try {
  const { stdout } = await run('git', ['status', '--porcelain', '--', 'docs/']);
  changed = stdout.split('\n').map((l) => l.slice(3).trim()).filter(Boolean);
} catch {
  console.log('not a git checkout, so the published pages were not compared with the commit');
  process.exit(0);
}

if (!changed.length) {
  console.log('every published page is what its sources produce');
  process.exit(0);
}

// A rebuild always moves the run's own timestamp, which appears on every page
// in several spellings: the sidebar, the replayed console line, the elapsed
// stamp, the goldens line. Rather than keep a list of the spellings, which
// would quietly stop covering a page the moment a sixth was added, every
// timestamp is blanked out of the removed and the added lines and what is left
// is compared. A difference that survives that is not a new run.
const TIMES = /\d{4}-\d\d-\d\d[ T]\d\d:\d\d(?::\d\d(?:\.\d+)?)?Z?/g;
// How long the run took is the same kind of thing as when it ran: a property
// of this machine on this afternoon, not of the sources. Every figure these
// pages state as a measurement is a count, written as a whole number, so a
// decimal with a unit of seconds is always an elapsed time.
const ELAPSED = /\b\d+\.\d+\s?s\b/g;
const blank = (line) => line.slice(1).replace(TIMES, '<time>').replace(ELAPSED, '<elapsed>');

const stale = [];
for (const file of changed) {
  let diff = '';
  try {
    ({ stdout: diff } = await run('git', ['diff', '--', file], { maxBuffer: 64 * 1024 * 1024 }));
  } catch {
    stale.push(`${file}: could not be compared`);
    continue;
  }
  if (!diff) {
    // Untracked, or a binary the diff does not print. A page that is new here
    // is a page the commit did not have.
    stale.push(`${file}: not in the commit, or changed in a way git will not print`);
    continue;
  }
  const lines = diff.split('\n').filter((l) => /^[-+]/.test(l) && !/^(\+\+\+|---)/.test(l));
  const was = lines.filter((l) => l.startsWith('-')).map(blank).sort();
  const now = lines.filter((l) => l.startsWith('+')).map(blank).sort();
  // Each line that has no partner on the other side, once the timestamps are
  // gone. A page rebuilt with no source change has none.
  const left = [...now];
  const substantive = [];
  for (const line of was) {
    const at = left.indexOf(line);
    if (at >= 0) left.splice(at, 1);
    else substantive.push(`- ${line.trim()}`);
  }
  substantive.push(...left.map((l) => `+ ${l.trim()}`));
  if (substantive.length) {
    stale.push(`${file}: ${substantive.length} lines differ from the commit`
      + `\n      ${substantive.slice(0, 2).map((l) => l.slice(0, 90)).join('\n      ')}`);
  }
}

if (!stale.length) {
  console.log(`every published page is what its sources produce `
    + `(${changed.length} rebuilt, differing only in the run's timestamp)`);
  process.exit(0);
}

fail([
  'these published pages are not what their sources produce:',
  ...stale.map((s) => `  ${s}`),
  '',
  'The build has just written what the sources say, so the difference is what was',
  'committed. Run `npm run release` and commit the pages it writes. Until then the',
  'site serves one thing and this repository says another.',
  ...(REQUIRED ? [] : ['', 'Reported rather than failed: set READBACK_REQUIRE_BUILT=1 to make this fail.']),
]);
