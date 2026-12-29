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
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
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
  // Through fail(), like every other exit in this file. This one went straight
  // to exit 0, so under READBACK_REQUIRE_BUILT=1 the single check that compares
  // the published pages with their sources announced success on a tree it could
  // not read. scripts/mutate.mjs copies the tree without .git, so every check
  // it runs in its copy takes exactly this path.
  fail(['not a git checkout, so the published pages were not compared with the commit',
    'and nothing here establishes that docs/ is what its sources produce.']);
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
// The same timestamps again, rendered as how long ago they were. The report
// prints "within the hour", "N hours ago" and "N days ago" beside each
// measurement, and those move with the clock exactly as the timestamps do: a
// page rebuilt at 22:11 said "within the hour" where the commit from 22:10
// said "2 hours ago", so this check could not pass twice in a row even with
// nothing changed. Blanking the absolute form and not the relative one left
// the check failing on its own clock, which is how a check ends up switched
// off.
const SINCE = /(?:within the hour|\d+ hours? ago|\d+ days? ago|not measured in this checkout)/g;
// The two forms together. Past 48 hours the report drops the clock and prints
// the bare day, "2026-12-22, 6 days ago", which TIMES does not match. Every
// push rebuilds within that window, so this only ever failed on the weekly
// scheduled run, against pages nobody had touched. A bare date is blanked only
// when an age follows it: one standing alone in the prose is a claim, and a
// claim that moved is what this check is for.
const DATED = /\d{4}-\d\d-\d\d(?:[ T]\d\d:\d\dZ?)?, (?:within the hour|\d+ hours? ago|\d+ days? ago)/g;
// Which Go built the WebAssembly is recorded as provenance and is a property
// of the machine that built it. A different runner has a different toolchain,
// and that is not a page nobody rebuilt.
const TOOLCHAIN = /go version go\d+(?:\.\d+)+ \w+\/\w+/g;
const blank = (line) => line.slice(1)
  .replace(DATED, '<time>, <since>')
  .replace(TIMES, '<time>')
  .replace(SINCE, '<since>')
  .replace(ELAPSED, '<elapsed>')
  .replace(TOOLCHAIN, '<toolchain>');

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
  // A changed binary makes git print `Binary files ... differ` and no +/- lines
  // at all, so this filter yielded nothing and the file was reported as
  // unchanged. docs/readback-lint.wasm is 4 MB and runs in every visitor's
  // browser; docs/social.png and docs/logo.png are served from the same place.
  // All three could be swapped while this printed "every published page is what
  // its sources produce".
  if (/^Binary files .* differ$/m.test(diff) || /^GIT binary patch$/m.test(diff)) {
    stale.push(`${file} (a binary file, changed)`);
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
      + `\n      ${substantive.slice(0, 4).map((l) => l.slice(0, 120)).join('\n      ')}`);
  }
}

// One subject is asked live rather than read from frozen bytes, so its answers
// can move between the commit and this build for reasons that have nothing to
// do with a stale page: a rate limit, a timeout, a service that answered
// differently this afternoon. Reporting that as a page nobody rebuilt would be
// this check inventing a defect, which is the one thing it must not do. So
// when the live subject's verdicts have moved, that is said and the comparison
// is not treated as evidence either way.
//
// The cost of that is one case: a page committed stale on an afternoon when
// the live subject also moved goes unreported, because this check cannot tell
// the two apart from here and a wrong accusation is worse than a missed one.
// The next build on a quiet afternoon catches it.
async function liveMoved() {
  const read = async (p) => JSON.parse(await fs.readFile(path.join(root, p), 'utf8'));
  let was;
  let now;
  try { was = await read('docs/result.json'); now = await read('out/result.json'); } catch { return null; }
  const live = new Set(now.measurement?.live_subjects ?? []);
  if (!live.size) return null;
  const key = (r) => (r.cells ?? [])
    .filter((c) => live.has(c.subject))
    .map((c) => `${c.shape}/${c.subject}=${c.verdict}`)
    .sort()
    .join('\n');
  const before = key(was);
  const after = key(now);
  if (before === after) return null;
  const moved = after.split('\n').filter((l, i) => l !== before.split('\n')[i]).length;
  return { subjects: [...live].join(', '), moved };
}

if (stale.length) {
  const live = await liveMoved();
  if (live) {
    console.log(`the live subject answered differently this time (${live.subjects}, `
      + `${live.moved} verdicts moved), so the pages differ for a reason that is not`);
    console.log('a page nobody rebuilt. Nothing is concluded from this comparison.');
    process.exit(0);
  }
}

if (!stale.length) {
  console.log(`every published page is what its sources produce `
    + `(${changed.length} rebuilt, differing only in when the run happened)`);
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
