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
import { compare, failed, nothingMeasured, verdictsOf } from '../src/compare.mjs';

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

test('a cell this kit broke on is not a regression in the subject', async () => {
  // The run records an adapter fault as a crash, because a crash is what
  // happened, and marks whose fault it was. The mark used to stop at the
  // verdict map: compared against a baseline where the subject agreed, the
  // crash read as a regression, and this kit would have published a defect in
  // someone else's library that belonged to the adapter in front of it.
  const faulted = verdictsOf({
    cells: [{ shape: 'A1', subject: 'go-sdk', verdict: 'crashed', adapter_fault: true }],
  });
  const diff = compare({ A1: { 'go-sdk': 'handled' } }, faulted);

  assert.deepEqual(diff.regressions, [], 'the kit blamed the subject for its own adapter');
  assert.deepEqual(diff.kitFaults, [{ shape: 'A1', subject: 'go-sdk', was: 'handled' }]);
  assert.equal(failed(diff), false, "the kit's own fault stopped the build");
  assert.equal(failed(diff, { strict: true }), false);

  // And a crash that is the subject's own is still a regression, which is the
  // half of this that has to keep working.
  const real = verdictsOf({ cells: [{ shape: 'A1', subject: 'go-sdk', verdict: 'crashed' }] });
  const honest = compare({ A1: { 'go-sdk': 'handled' } }, real);
  assert.equal(honest.regressions.length, 1, 'a real crash stopped counting as a regression');
  assert.deepEqual(honest.kitFaults, []);
  assert.equal(failed(honest), true);
});

test('a fault in the baseline is not credited to the subject as a fix', async () => {
  // The other direction: the baseline cell was never a measurement of the
  // subject, so the subject did not repair anything by answering this time.
  const diff = compare(
    verdictsOf({ cells: [{ shape: 'A1', subject: 'go-sdk', verdict: 'crashed', adapter_fault: true }] }),
    verdictsOf({ cells: [{ shape: 'A1', subject: 'go-sdk', verdict: 'handled' }] }),
  );
  assert.deepEqual(diff.fixed, [], 'the subject was credited with fixing this kit');
  assert.equal(diff.changed.length, 1);
});

test('a run with no measurement at all is told apart from one with nothing to report', () => {
  const before = { H1: { x: 'handled' }, H2: { x: 'handled' } };
  assert.equal(nothingMeasured(before, { H1: { x: 'kit-fault' }, H2: { x: 'unmeasured' } }), true);
  assert.equal(nothingMeasured(before, { H1: { x: 'kit-fault' }, H2: { x: 'handled' } }), false);
  assert.equal(nothingMeasured(before, { H1: { x: 'crashed' } }), false);
  // A reader the baseline never saw agreeing has nothing to lose.
  assert.equal(nothingMeasured({ H1: { y: 'handled' } }, { H1: { x: 'undefined' } }), false);
});

test('a shape named __proto__ is a key like any other', () => {
  const v = verdictsOf(cells([['__proto__', 'x', 'handled']]));
  assert.deepEqual(Object.keys(v), ['__proto__']);
  assert.equal({}.x, undefined);
});
