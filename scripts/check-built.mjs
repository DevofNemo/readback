#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
//
// Whether the published pages are what the sources produce.
//
// The pages under docs/ are generated and also committed, because that is what
// GitHub Pages serves. A source edited and committed without a rebuild leaves
// the site saying the old thing while every other check passes.
//
// This runs after the chain's build step, so anything still different from the
// commit is a page that was committed stale. That is only meaningful where the
// tree started clean, so it reports and passes unless READBACK_REQUIRE_BUILT is
// set, which the chain and CI do.
//
// One reader is asked live, so its answers can move between the commit and this
// build with no page being stale. Then the two files that carry its answers are
// named as not compared, and every other page still is.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { blank, blankRunState } from './lib/blank.mjs';

const exec = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = async (...argv) => (await exec('git', argv,
  { cwd: root, maxBuffer: 64 * 1024 * 1024 })).stdout;
const REQUIRED = process.env.READBACK_REQUIRE_BUILT === '1';
const CARRY_LIVE_ANSWERS = ['docs/index.html', 'docs/result.json', 'docs/evidence.html', 'docs/limits.html'];

const fail = (lines) => {
  for (const line of lines) console.log(line);
  process.exit(REQUIRED ? 1 : 0);
};

let changed;
try {
  changed = (await git('status', '--porcelain', '--', 'docs/'))
    .split('\n').map((l) => l.slice(3).trim()).filter(Boolean);
} catch {
  fail(['not a git checkout, so the published pages were not compared with the commit',
    'and nothing here establishes that docs/ is what its sources produce.']);
}

/** How many of the live reader's verdicts differ between the commit and this run. */
async function liveMoved() {
  let was;
  let now;
  try {
    // From the commit. docs/result.json on disk is a copy of this run already.
    was = JSON.parse(await git('show', 'HEAD:docs/result.json'));
    now = JSON.parse(await fs.readFile(path.join(root, 'out', 'result.json'), 'utf8'));
  } catch { return null; }
  const live = now.measurement?.live_subjects ?? [];
  const verdicts = (run) => new Map((run.cells ?? [])
    .filter((c) => live.includes(c.subject))
    .map((c) => [`${c.shape}/${c.subject}`, c.verdict]));
  const before = verdicts(was);
  const after = verdicts(now);
  const moved = [...new Set([...before.keys(), ...after.keys()])]
    .filter((k) => before.get(k) !== after.get(k)).length;
  const unmeasured = [...after.values()].filter((v) => v === 'unmeasured').length;
  return moved ? { subjects: live.join(', '), moved, unmeasured } : null;
}

const live = changed.length ? await liveMoved() : null;
// Every page repeats the run's totals in its frame, and those move with it.
const plain = live ? (line) => blankRunState(blank(line)) : blank;

const stale = [];
for (const file of changed) {
  if (live && CARRY_LIVE_ANSWERS.includes(file)) continue;
  let diff = '';
  try {
    diff = await git('diff', 'HEAD', '--', file);
  } catch {
    stale.push(`${file}: could not be compared`);
    continue;
  }
  if (!diff) {
    stale.push(`${file}: not in the commit, or changed in a way git will not print`);
    continue;
  }
  // git prints no lines for a binary, so without this a swapped linter build or
  // preview card would read as unchanged.
  if (/^Binary files .* differ$/m.test(diff) || /^GIT binary patch$/m.test(diff)) {
    stale.push(`${file} (a binary file, changed)`);
    continue;
  }
  const lines = diff.split('\n').filter((l) => /^[-+]/.test(l) && !/^(\+\+\+|---)/.test(l));
  const side = (sign) => lines.filter((l) => l.startsWith(sign)).map((l) => plain(l.slice(1)));
  // Each line that has no partner on the other side.
  const left = side('+');
  const substantive = [];
  for (const line of side('-')) {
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

if (live) {
  console.log(`the live reader (${live.subjects}) answered differently from the committed run: `
    + `${live.moved} verdicts moved, ${live.unmeasured} of them because it could not be asked.`);
  console.log(`${CARRY_LIVE_ANSWERS.join(' and ')} carry its answers and were not compared.`);
}

if (stale.length) {
  fail([
    'these published pages are not what their sources produce:',
    ...stale.map((s) => `  ${s}`),
    '',
    'The build has just written what the sources say, so the difference is what was',
    'committed. Run `npm run release` and commit the pages it writes. Until then the',
    'site serves one thing and this repository says another.',
    ...(REQUIRED ? [] : ['', 'Reported rather than failed: set READBACK_REQUIRE_BUILT=1 to make this fail.']),
  ]);
}

console.log(`every published page ${live ? 'that was compared ' : ''}is what its sources produce`
  + `${changed.length ? ` (${changed.length} rebuilt, differing only in when the run happened)` : ''}`);
