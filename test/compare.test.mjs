// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// What counts as a regression, and what does not.
//
// The comparison decides whether somebody's build goes red, so each rule it
// makes is written down here as a case. A check that fails for the wrong
// reason is worse than no check: it gets switched off, and then the real
// regression goes through.

import test from 'node:test';
import assert from 'node:assert/strict';
import { compare, failed, verdictsOf } from '../src/compare.mjs';

const cells = (rows) => ({ cells: rows.map(([shape, subject, verdict]) => ({ shape, subject, verdict })) });

test('verdictsOf turns a run into shape then subject', () => {
  const v = verdictsOf(cells([['H1', 'go-sdk', 'handled'], ['H1', 'horizon', 'wrong']]));
  assert.deepEqual(v, { H1: { 'go-sdk': 'handled', horizon: 'wrong' } });
});

test('agreeing and then disagreeing is a regression', () => {
  const diff = compare({ H1: { x: 'handled' } }, { H1: { x: 'wrong' } });
  assert.equal(diff.regressions.length, 1);
  assert.deepEqual(diff.regressions[0], { shape: 'H1', subject: 'x', was: 'handled', now: 'wrong' });
  assert.equal(failed(diff), true);
});

test('agreeing and then crashing is a regression', () => {
  const diff = compare({ H1: { x: 'handled' } }, { H1: { x: 'crashed' } });
  assert.equal(diff.regressions.length, 1);
  assert.equal(failed(diff), true);
});

test('a disagreement that is gone is reported as fixed and fails nothing', () => {
  const diff = compare({ H1: { x: 'wrong' } }, { H1: { x: 'handled' } });
  assert.deepEqual(diff.fixed, [{ shape: 'H1', subject: 'x', was: 'wrong' }]);
  assert.equal(diff.regressions.length, 0);
  assert.equal(failed(diff), false);
});

// The one that would otherwise be a false accusation. A service that has gone
// away, or a network that was not there, must never read as somebody's
// software getting worse.
test('a cell that could not be measured is not a regression', () => {
  const diff = compare({ H1: { x: 'handled' } }, { H1: { x: 'unmeasured' } });
  assert.equal(diff.regressions.length, 0);
  assert.deepEqual(diff.unmeasurable, [{ shape: 'H1', subject: 'x', was: 'handled' }]);
  assert.equal(failed(diff), false);
  assert.equal(failed(diff, { strict: true }), false);
});

test('losing coverage fails only under strict', () => {
  const diff = compare({ H1: { x: 'handled' } }, { H1: { x: 'undefined' } });
  assert.equal(diff.regressions.length, 0);
  assert.deepEqual(diff.coverageLost, [{ shape: 'H1', subject: 'x' }]);
  assert.equal(failed(diff), false);
  assert.equal(failed(diff, { strict: true }), true);
});

test('answering a shape it did not answer before is coverage gained', () => {
  const diff = compare({ H1: { x: 'undefined' } }, { H1: { x: 'handled' } });
  assert.deepEqual(diff.coverageGained, [{ shape: 'H1', subject: 'x', now: 'handled' }]);
  assert.equal(failed(diff), false);
});

test('a new cell is added, and a cell nobody covers is not news', () => {
  const diff = compare({}, { H1: { x: 'handled' }, H2: { x: 'undefined' } });
  assert.deepEqual(diff.added, [{ shape: 'H1', subject: 'x', now: 'handled' }]);
});

test('a cell in the baseline and not in the run is reported as missing', () => {
  const diff = compare({ H1: { x: 'handled' } }, {});
  assert.deepEqual(diff.missing, [{ shape: 'H1', subject: 'x' }]);
  // Not a regression: a run with a filter on it is not evidence that something
  // broke, and failing here would make every partial run red.
  assert.equal(failed(diff, { strict: true }), false);
});

test('a change that is neither better nor worse is reported as itself', () => {
  const diff = compare({ H1: { x: 'wrong' } }, { H1: { x: 'crashed' } });
  assert.deepEqual(diff.changed, [{ shape: 'H1', subject: 'x', was: 'wrong', now: 'crashed' }]);
  assert.equal(diff.regressions.length, 0);
});

test('nothing changing produces nothing at all', () => {
  const same = { H1: { x: 'handled' }, H2: { x: 'wrong' } };
  const diff = compare(same, same);
  for (const key of Object.keys(diff)) assert.deepEqual(diff[key], [], `${key} should be empty`);
  assert.equal(failed(diff, { strict: true }), false);
});

test('one subject regressing while another improves still fails', () => {
  const diff = compare(
    { H1: { a: 'handled', b: 'wrong' } },
    { H1: { a: 'wrong', b: 'handled' } },
  );
  assert.equal(diff.regressions.length, 1);
  assert.equal(diff.fixed.length, 1);
  assert.equal(failed(diff), true);
});
