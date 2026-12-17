// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The public-network cross-check is the kit's answer to "but is this still true
// on the network that matters". These tests keep that answer honest offline:
// that every case names a shape the corpus really carries, that a case claims a
// finding only where the corpus found one, and that the recorded measurement
// says what the page reports.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { summarise } from '../src/report.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const read = async (p) => JSON.parse(await fs.readFile(path.join(root, p), 'utf8'));

const cases = await read('crosscheck/cases.json');
const shapesDoc = await read('corpus/shapes.json');
const shapeIds = new Set(shapesDoc.shapes.map((s) => s.id));

test('every cross-check case names a shape in the corpus', () => {
  for (const kase of cases.cases) {
    assert.ok(shapeIds.has(kase.shape), `unknown shape ${kase.shape}`);
  }
  for (const gap of cases.not_reproduced ?? []) {
    assert.ok(shapeIds.has(gap.shape), `unknown shape ${gap.shape}`);
  }
});

test('every cross-check case pins one transaction hash', () => {
  for (const kase of cases.cases) {
    assert.match(kase.hash, /^[0-9a-f]{64}$/, `${kase.shape} has no pinned hash`);
    assert.ok(kase.asks && kase.mechanism, `${kase.shape} states no question or mechanism`);
  }
});

test('no shape is both reproduced and listed as not reproduced', () => {
  const claimed = new Set(cases.cases.map((c) => c.shape));
  for (const gap of cases.not_reproduced ?? []) {
    assert.ok(!claimed.has(gap.shape),
      `${gap.shape} is listed as both measured and not measured`);
  }
});

test('a recorded measurement matches the cases it claims to cover', async () => {
  let recorded;
  try {
    recorded = await read('crosscheck/result.json');
  } catch {
    return; // no measurement in this checkout, which the report handles
  }
  assert.equal(recorded.cases.length, cases.cases.length);
  const byShape = new Map(recorded.cases.map((c) => [c.shape, c]));
  for (const kase of cases.cases) {
    const got = byShape.get(kase.shape);
    assert.ok(got, `no measurement recorded for ${kase.shape}`);
    assert.equal(got.hash, kase.hash, `${kase.shape} was measured on a different transaction`);
  }
  // A case that reproduces must say what the ledger held and what was served;
  // a page cannot claim a finding from a measurement that recorded neither.
  for (const got of recorded.cases) {
    if (got.reproduced !== true) continue;
    assert.ok(got.ledger_answer, `${got.shape} claims to hold with no ledger answer`);
    assert.ok(got.horizon_answer?.absent,
      `${got.shape} claims to hold without recording what was served`);
  }
});

test('the ledger answer is put into words without losing the figure', () => {
  const merge = summarise('H1', { amount_stroops: '14989800' });
  assert.match(merge, /1\.4989800 XLM/);
  assert.match(merge, /14989800 stroops/);

  const balance = summarise('H6', { balance_id: 'BAABXG57VOYMCI2SXAD4ZL3GSPZVLZNWVE4H7VH2SVNAKJWDDN3NLNPHUI' });
  assert.match(balance, /BAABXG57VOYMCI2SXAD4ZL3GSPZVLZNWVE4H7VH2SVNAKJWDDN3NLNPHUI/);

  const failure = summarise('D5', {
    operation_results: [{ index: 0, code: 'success' }, { index: 1, code: 'low_reserve' }],
    failed_operations: [{ index: 1, operation: 'create_account', code: 'low_reserve' }],
  });
  assert.match(failure, /operation 1 \(create_account\) failed with low_reserve/);
  assert.match(failure, /out of 2 operations/);
});

test('an answer the summary was never taught is shown rather than invented', () => {
  const out = summarise('Z9', { something: 'unexpected' });
  assert.equal(out, '{"something":"unexpected"}');
});

test('a sub-stroop amount keeps all seven decimal places', () => {
  assert.match(summarise('H1', { amount_stroops: '1' }), /^0\.0000001 XLM/);
});
