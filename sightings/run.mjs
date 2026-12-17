// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Runs every sighting against every pinned SDK build and prints the matrix.
//
// The thing to look for is the diagonal: each defect mishandled on the builds
// it was in, and handled or refused on the build that fixed it and every build
// after. A kit that cannot show that has not demonstrated it measures anything.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sightings, builds } from './index.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const asJson = process.argv.includes('--json');

const MARK = { mishandled: 'MISHANDLED', ok: 'ok', refused: 'refused', crashed: 'crashed' };

const loaded = [];
for (const build of builds) {
  try {
    loaded.push({ ...build, sdk: await import(build.module) });
  } catch (e) {
    loaded.push({ ...build, error: String(e.message).split('\n')[0] });
  }
}

const rows = [];
for (const sighting of sightings) {
  const results = {};
  for (const build of loaded) {
    if (build.error) {
      results[build.id] = { verdict: 'unavailable', detail: build.error };
      continue;
    }
    try {
      const reply = sighting.check(build.sdk);
      const verdict = Object.keys(reply)[0];
      results[build.id] = { verdict, detail: reply[verdict] };
    } catch (e) {
      results[build.id] = { verdict: 'crashed', detail: String(e.message).slice(0, 160) };
    }
  }

  // The claim being tested: present where the changelog says it was present,
  // gone from the release that fixed it onwards.
  const fixedFrom = builds.findIndex((b) => b.id === sighting.fixed_in);
  const expectations = builds.map((b, i) => ({
    build: b.id,
    expected: i < fixedFrom ? 'mishandled' : 'not mishandled',
    actual: results[b.id]?.verdict ?? 'unavailable',
  }));
  const asClaimed = expectations.every((e) => (
    e.actual === 'unavailable'
      ? true
      : (e.expected === 'mishandled' ? e.actual === 'mishandled' : e.actual !== 'mishandled')));

  rows.push({ ...sighting, check: undefined, results, expectations, as_claimed: asClaimed });
}

const document = {
  kit: 'readback',
  // Reproducing a published defect is a claim with a shelf life: the pinned
  // release stays where it is, but whether this kit still reproduces it is
  // only true as of a run.
  measured_at: new Date().toISOString(),
  what: 'published defects reproduced on the release before their fix',
  builds: loaded.map((b) => ({ id: b.id, available: !b.error, error: b.error ?? null })),
  sightings: rows,
  reproduced: rows.filter((r) => r.as_claimed).length,
  total: rows.length,
};

if (asJson) {
  process.stdout.write(`${JSON.stringify(document, null, 2)}\n`);
} else {
  const width = Math.max(...sightings.map((s) => s.id.length));
  console.log(`\n${'sighting'.padEnd(width)}  ${builds.map((b) => b.id.padStart(11)).join(' ')}`);
  console.log('-'.repeat(width + builds.length * 12 + 2));
  for (const row of rows) {
    const cells = builds.map((b) => (MARK[row.results[b.id].verdict] ?? row.results[b.id].verdict).padStart(11));
    console.log(`${row.id.padEnd(width)}  ${cells.join(' ')}`);
  }
  console.log();
  for (const row of rows) {
    console.log(`${row.id}  fixed in ${row.fixed_in}`);
    console.log(`  ${row.title}`);
    for (const b of builds) {
      const r = row.results[b.id];
      console.log(`    ${b.id.padEnd(8)} ${(MARK[r.verdict] ?? r.verdict).padEnd(11)} ${r.detail ?? ''}`);
    }
    console.log(`  reproduced as published: ${row.as_claimed ? 'yes' : 'NO'}`);
    console.log();
  }
  console.log(`${document.reproduced} of ${document.total} reproduced exactly as published`);
}

await fs.mkdir(path.join(root, 'out'), { recursive: true });
await fs.writeFile(path.join(root, 'out', 'sightings.json'), `${JSON.stringify(document, null, 2)}\n`);

if (document.reproduced !== document.total) process.exitCode = 1;
