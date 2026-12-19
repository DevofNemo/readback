// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The sightings are the kit's own evidence that it measures something real.
// If the diagonal stops holding, either a pinned build moved or a check has
// drifted, and both are worth failing over.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sightings, builds } from '../sightings/index.mjs';

const loaded = [];
for (const build of builds) {
  try { loaded.push({ ...build, sdk: await import(build.module) }); } catch { /* absent */ }
}

test('the pinned builds are the versions they claim to be', async () => {
  for (const build of loaded) {
    const pkg = await import(`${build.module}/package.json`, { with: { type: 'json' } })
      .then((m) => m.default)
      .catch(() => null);
    if (pkg) {
      assert.equal(pkg.version, build.id,
        `${build.module} resolved to ${pkg.version}, not ${build.id}`);
    }
  }
});

test('every sighting names an issue, the builds it affects and its fix', () => {
  for (const s of sightings) {
    assert.match(s.id, /^js-stellar-sdk#\d+$/);
    assert.ok(s.title && s.affects && s.fixed_in && s.why_it_matters);
    assert.ok(builds.some((b) => b.id === s.fixed_in),
      `${s.id} says it was fixed in ${s.fixed_in}, which is not among the pinned builds`);
  }
});

test('each defect is present before its fix and gone after', () => {
  assert.ok(loaded.length >= 2, 'at least two builds must be installed to show the diagonal');

  for (const s of sightings) {
    const fixedFrom = builds.findIndex((b) => b.id === s.fixed_in);
    for (const build of loaded) {
      const index = builds.findIndex((b) => b.id === build.id);
      const reply = s.check(build.sdk);
      const verdict = Object.keys(reply)[0];

      if (index < fixedFrom) {
        assert.equal(verdict, 'mishandled',
          `${s.id} should be present in ${build.id} but reported ${verdict}: ${reply[verdict]}`);
      } else {
        assert.notEqual(verdict, 'mishandled',
          `${s.id} should be gone from ${build.id} but is still present: ${reply[verdict]}`);
      }
    }
  }
});

test('the newest build mishandles none of them', () => {
  const newest = loaded.at(-1);
  if (!newest) return;
  for (const s of sightings) {
    const reply = s.check(newest.sdk);
    assert.notEqual(Object.keys(reply)[0], 'mishandled',
      `${s.id} is still present in ${newest.id}`);
  }
});

test('a sighting nothing could be run against is not counted as reproduced', async () => {
  // The run skipped a build that would not load, which was right: a build that
  // never loaded measured nothing. It then counted that cell as agreement,
  // which was not. With no SDK installed at all every cell read unavailable,
  // every one counted as agreement, and the kit reported that it reproduced
  // every published defect exactly as published while having run nothing.
  // The report page carries that sentence, so the claim was published too.
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');

  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const index = path.join(root, 'sightings', 'index.mjs');
  const original = await fs.readFile(index, 'utf8');
  const broken = original.replace(/module: '[^']+'/g, "module: '/tmp/readback-no-such-build.mjs'");
  assert.notEqual(broken, original, 'the builds are not named the way this test expects');

  const out = path.join(root, 'out', 'sightings.json');
  let saved = null;
  try { saved = await fs.readFile(out, 'utf8'); } catch { /* no run yet */ }

  try {
    await fs.writeFile(index, broken);
    const ran = await promisify(execFile)('node', ['sightings/run.mjs', '--json'], { cwd: root })
      .catch((e) => e);
    const document = JSON.parse(ran.stdout);

    assert.equal(document.builds.filter((b) => b.available).length, 0,
      'this test did not manage to make the builds unloadable');
    assert.equal(document.reproduced, 0,
      `${document.reproduced} sightings counted as reproduced with no build loaded`);
    assert.equal(document.unverified, document.total);
    assert.equal(ran.code, 1, 'a run that measured nothing exited as a success');
    for (const row of document.sightings) {
      assert.equal(row.as_claimed, false);
      assert.equal(row.measured, 0);
      assert.equal(row.contradicted, false, 'an unloadable build was read as a contradiction');
    }
  } finally {
    await fs.writeFile(index, original);
    if (saved !== null) await fs.writeFile(out, saved);
  }
});

test('a sighting fixed in a build that is not pinned stops the run', async () => {
  // findIndex answered -1, which made every build expect "not mishandled", so
  // a typo in fixed_in quietly turned the claim inside out.
  for (const sighting of sightings) {
    assert.ok(builds.some((b) => b.id === sighting.fixed_in),
      `${sighting.id} is fixed in ${sighting.fixed_in}, which is not a pinned build`);
  }

  // And the run says so rather than carrying on with an inverted claim.
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');

  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const index = path.join(root, 'sightings', 'index.mjs');
  const original = await fs.readFile(index, 'utf8');
  const typo = original.replace(
    `fixed_in: '${sightings[0].fixed_in}'`, "fixed_in: 'v0.0.0-not-a-build'");
  assert.notEqual(typo, original, 'fixed_in is not written the way this test expects');

  const out = path.join(root, 'out', 'sightings.json');
  let saved = null;
  try { saved = await fs.readFile(out, 'utf8'); } catch { /* no run yet */ }

  try {
    await fs.writeFile(index, typo);
    const ran = await promisify(execFile)('node', ['sightings/run.mjs'], { cwd: root })
      .catch((e) => e);
    assert.ok(ran.code > 0, 'a sighting fixed in an unknown build ran to a clean finish');
    assert.match(`${ran.stderr}`, /not one of the pinned builds/);
  } finally {
    await fs.writeFile(index, original);
    if (saved !== null) await fs.writeFile(out, saved);
  }
});
