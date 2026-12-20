// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// What the project says it cannot do.
//
// These limits are the part of the page a sceptic reads first, so they are held
// to the same standard as the findings: each one names where the reader can
// check it, and that place has to exist. A limit pointing at a file nobody can
// open is worse than no limit at all, because it looks like evidence.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = async (p) => JSON.parse(await fs.readFile(path.join(root, p), 'utf8'));

const limits = (await read('corpus/limits.json')).limits;

test('every limit is fully stated', () => {
  assert.ok(limits.length > 0, 'the file records no limits at all');
  const seen = new Set();
  for (const l of limits) {
    assert.match(l.id, /^[a-z][a-z0-9-]*$/, `${l.id} is not a readable slug`);
    assert.ok(!seen.has(l.id), `${l.id} appears twice`);
    seen.add(l.id);
    assert.ok(l.heading?.length > 10, `${l.id} has no heading worth reading`);
    assert.ok(l.detail?.length > 80, `${l.id} is asserted rather than explained`);
    assert.ok(l.where, `${l.id} says nowhere to check it`);
  }
});

test('every limit points somewhere a reader can actually go', async () => {
  for (const l of limits) {
    if (l.where.startsWith('#')) continue; // an anchor on the report itself
    if (l.where.endsWith('.html')) {
      // A published page, which the docs build produces from a source document.
      const source = l.where.replace(/\.html$/, '.md');
      const candidates = [
        path.join(root, 'docs', l.where),
        path.join(root, 'docs', source),
        path.join(root, source.replace(/^docs\//, '')),
      ];
      let found = false;
      for (const c of candidates) {
        try { await fs.access(c); found = true; break; } catch { /* next */ }
      }
      assert.ok(found, `${l.id} points at ${l.where}, which the docs build does not produce`);
      continue;
    }
    await assert.doesNotReject(
      fs.access(path.join(root, l.where)),
      `${l.id} points at ${l.where}, which is not in the repository`);
  }
});

test('a limit is not quietly phrased as a promise', () => {
  // A limits section that reads as a roadmap is marketing. These say what is
  // missing, not what is coming.
  const forbidden = /\b(will be|we plan|coming soon|in a future release|roadmap|shortly)\b/i;
  for (const l of limits) {
    assert.doesNotMatch(`${l.heading} ${l.detail}`, forbidden,
      `${l.id} reads as a plan rather than as a limit`);
  }
});

test('the limits the page needs most are present', async () => {
  // These are the ones a reader would otherwise have to discover for
  // themselves, and a refactor that dropped any of them would quietly improve
  // how the project looks.
  const ids = new Set(limits.map((l) => l.id));
  for (const required of ['no-replay-harness', 'nothing-attested', 'no-defect-found']) {
    assert.ok(ids.has(required), `the limit ${required} is no longer recorded`);
  }
});

test('the limit about findings says what the register says', async () => {
  // This test used to require a limit called `undisclosed`, which described one
  // open finding that had not been reported. All five findings this project
  // raised are now withdrawn, so there is nothing undisclosed and nothing that
  // stands: the limit worth recording is the plainer one, that the kit has not
  // found a defect in any reader it measures. The pairing is held here so that
  // neither half can drift from the other.
  const register = (await read('corpus/findings.json')).assigned;
  const standing = Object.values(register).filter((f) => f.status !== 'withdrawn');
  const disclosures = (await read('corpus/disclosures.json')).disclosures ?? {};
  const ids = new Set(limits.map((l) => l.id));

  if (!standing.length) {
    assert.ok(ids.has('no-defect-found'),
      'nothing stands against any reader and no limit says so');
    assert.ok(!ids.has('undisclosed'),
      'nothing stands, so there is nothing undisclosed to record as a limit');
    assert.equal(Object.keys(disclosures).length, 0,
      'a withdrawn finding leaves the disclosure register, and one has not');
    return;
  }

  // Something stands again. Then every standing finding has to be in the
  // disclosure register, and anything still unreported needs its own limit,
  // because the report refuses to publish a wrong cell without one.
  for (const [key, finding] of Object.entries(register)) {
    if (finding.status === 'withdrawn') continue;
    assert.ok(disclosures[key], `${key} stands and is not in the disclosure register`);
  }
  const unreported = Object.entries(disclosures).filter(([, d]) => d.status === 'none');
  if (unreported.length) {
    assert.ok(ids.has('undisclosed'),
      `${unreported.length} finding(s) are published and unreported with no limit saying so`);
  }
});
