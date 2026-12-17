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
