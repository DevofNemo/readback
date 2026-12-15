// The published text may not claim a shape count the register contradicts.
//
// Adding the fifty-second shape left nine files saying fifty-one, in prose, in
// a page heading and in a navigation label, and every other check passed. A
// project whose argument is that a page cannot be allowed to drift from its
// repository had its own shape count drift in nine places at once, so the drift
// is now a test failure rather than something to notice later.
//
// Prose is not generated from the register on purpose: a sentence reading
// naturally matters more than one fewer literal. What this asserts is only that
// the literals agree with the register, in digits and in words.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Only the counts a sentence would plausibly use. A number appearing for some
// other reason, a port or a byte length, is not a shape count.
const WORDS = {
  50: 'fifty', 51: 'fifty-one', 52: 'fifty-two', 53: 'fifty-three',
  54: 'fifty-four', 55: 'fifty-five', 56: 'fifty-six',
};

const FILES = [
  'README.md',
  // The published limits carry figures too, and one of them sat on the live
  // page saying 228 blobs across 51 shapes after the fifty-second shape added
  // four more. Every other check passed, because nothing compared a sentence
  // to a measurement.
  'corpus/limits.json',
  'docs/adapters.md',
  'docs/hardening.md',
  'docs/sightings-catalogue.md',
  'src/arms.mjs',
  'src/report.mjs',
  'src/serve.mjs',
  'src/shell.mjs',
  'scripts/coverage.mjs',
  'test/serve.test.mjs',
];

test('no published text claims a shape count the register contradicts', async () => {
  const register = JSON.parse(
    await fs.readFile(path.join(root, 'corpus', 'shapes.json'), 'utf8'),
  );
  const count = register.shapes.length;
  assert.equal(
    register.shape_count,
    count,
    `the register's own shape_count says ${register.shape_count} and it lists ${count}`,
  );

  const wrongWords = Object.entries(WORDS)
    .filter(([n]) => Number(n) !== count)
    .map(([, w]) => w);

  const offences = [];
  for (const file of FILES) {
    let text;
    try {
      text = await fs.readFile(path.join(root, file), 'utf8');
    } catch {
      continue; // a generated page may not be built yet
    }
    for (const word of wrongWords) {
      // Not followed by a hyphen, or "fifty" matches inside "fifty-two" and
      // the test reports the very count it was asked to accept.
      if (new RegExp(`\\b${word}(?!-)\\b`, 'i').test(text)) {
        offences.push(`${file} says "${word}" where the register says ${count}`);
      }
    }
    // The digit form, where a shape count is what is being counted. The window
    // is deliberately loose: the README's opening sentence read "51 rare but
    // entirely valid transaction shapes", and a pattern that wanted the number
    // directly beside the word walked straight past the first sentence a
    // reader sees.
    for (const m of text.matchAll(/\b(5[0-6])\b(?:\s+[\w-]+){0,6}?\s+(?:transaction\s+)?shapes?\b/gi)) {
      if (Number(m[1]) !== count) {
        offences.push(`${file} says "${m[0].trim()}" where the register says ${count}`);
      }
    }
  }

  assert.deepEqual(offences, [], `stale shape counts:\n  ${offences.join('\n  ')}`);
});

test('the published limits quote the byte check correctly', async () => {
  // corpus/roundtrip.json is written by the check itself, so it is the figure
  // of record. A sentence that disagrees with it is a sentence nobody measured.
  let record;
  try {
    record = JSON.parse(
      await fs.readFile(path.join(root, 'corpus', 'roundtrip.json'), 'utf8'),
    );
  } catch {
    return; // the byte check has not been run in this checkout
  }

  const limits = JSON.parse(
    await fs.readFile(path.join(root, 'corpus', 'limits.json'), 'utf8'),
  );

  const offences = [];
  for (const limit of limits.limits) {
    for (const m of String(limit.detail).matchAll(/(\d+) stored blobs across (\d+) shapes/g)) {
      if (Number(m[1]) !== record.blobs || Number(m[2]) !== record.shapes) {
        offences.push(`${limit.id} says "${m[0]}" where the check recorded `
          + `${record.blobs} blobs across ${record.shapes} shapes`);
      }
    }
  }

  assert.deepEqual(offences, [], `stale figures in the published limits:\n  ${offences.join('\n  ')}`);
});
