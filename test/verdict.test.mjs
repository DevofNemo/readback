// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The functions that decide a verdict, tested directly.
//
// These were covered only through the corpus: a run exercises them 324 times
// and the result hash would move if an answer changed, so they looked tested.
// They were not. `node scripts/mutate.mjs src/verdict.mjs` changes one
// operator at a time and re-measures, and it found that inverting the guard in
// sameValue, or either connective in isReply, left the result hash and the
// whole suite unmoved. A run only reaches the paths the corpus happens to
// contain, and the corpus contains well-formed replies about real values, so
// the branches that exist for malformed replies and absent values were never
// entered by anything that could complain.
//
// What follows is those branches, by hand, one case per row. The cases come
// from the mutation survivors rather than from imagination, which is why there
// are several on null and undefined: that is where the measurement showed the
// hole to be.

import assert from 'node:assert/strict';
import test from 'node:test';

import { grade, isReply, sameValue } from '../src/verdict.mjs';

test('sameValue treats a missing value as missing, on either side', () => {
  // The guard reads "if either side is null or undefined, compare them
  // strictly". Turning that || into && makes it fire only when both are
  // missing, so a real value on one side and nothing on the other falls
  // through to the text comparison, where String(null) is "null" and
  // String(undefined) is "undefined": a reader that answered nothing would be
  // graded correct against a ledger answer of the literal string "null".
  assert.equal(sameValue(null, null), true);
  assert.equal(sameValue(undefined, undefined), true);

  // null and undefined are not each other. A key the subject omitted and a key
  // it set to null are different claims about the ledger.
  assert.equal(sameValue(null, undefined), false);
  assert.equal(sameValue(undefined, null), false);

  for (const missing of [null, undefined]) {
    for (const real of ['1', 1, 0, '', 'null', 'undefined', false, true, [], {}]) {
      assert.equal(sameValue(missing, real), false,
        `${JSON.stringify(missing) ?? 'undefined'} should not equal ${JSON.stringify(real)}`);
      assert.equal(sameValue(real, missing), false,
        `${JSON.stringify(real)} should not equal ${JSON.stringify(missing) ?? 'undefined'}`);
    }
  }
});

test('sameValue holds a number and its text spelling to be the same answer', () => {
  // This is the concession the kit is built around: a large integer arrives as
  // a string from one reader and a number from another, and calling that a
  // disagreement would bury the real ones.
  assert.equal(sameValue('1', 1), true);
  assert.equal(sameValue(1, '1'), true);
  assert.equal(sameValue('9223372036854775807', 9223372036854775807n), true);
  assert.equal(sameValue(9223372036854775807n, '9223372036854775807'), true);

  // And it is a concession about spelling, not about value.
  assert.equal(sameValue('1', 2), false);
  assert.equal(sameValue('1.0', 1), false);
  assert.equal(sameValue('01', 1), false);
});

test('sameValue does not accept a boolean written as text', () => {
  // A yes-or-no field returned as a string is the type confusion this kit
  // exists to catch, so it is not covered by the number-and-text concession.
  assert.equal(sameValue(true, 'true'), false);
  assert.equal(sameValue('true', true), false);
  assert.equal(sameValue(false, 'false'), false);
  assert.equal(sameValue(false, 0), false);
  assert.equal(sameValue(true, 1), false);

  assert.equal(sameValue(true, true), true);
  assert.equal(sameValue(false, false), true);
  assert.equal(sameValue(true, false), false);
});

test('sameValue compares structures by content and not by key order', () => {
  assert.equal(sameValue({ a: 1, b: 2 }, { b: 2, a: 1 }), true);
  assert.equal(sameValue({ a: 1 }, { a: '1' }), true);
  assert.equal(sameValue([1, 2], ['1', '2']), true);

  // Order within an array is content.
  assert.equal(sameValue([1, 2], [2, 1]), false);
  assert.equal(sameValue({ a: 1 }, { a: 1, b: 2 }), false);
  assert.equal(sameValue({ a: 1, b: 2 }, { a: 1 }), false);

  // Nested, since a fixture answer can carry one.
  assert.equal(sameValue({ a: { b: [1, '2'] } }, { a: { b: ['1', 2] } }), true);
  assert.equal(sameValue({ a: { b: [1] } }, { a: { b: [2] } }), false);

  // A structure and a scalar are never the same answer.
  assert.equal(sameValue([], ''), false);
  assert.equal(sameValue({}, ''), false);
});

test('isReply accepts exactly the four shapes a subject may reply with', () => {
  // Both connectives here survived mutation: the corpus only ever hands this
  // function a well-formed reply, so nothing noticed when it started saying
  // yes to everything or no to everything.
  for (const good of [
    { value: {} },
    { value: { x: 1 } },
    { absent: 'no record' },
    { unsupported: 'no surface' },
    { unmeasured: 'the proxy refused' },
  ]) {
    assert.equal(isReply(good), true, `${JSON.stringify(good)} is a reply`);
  }

  for (const bad of [
    null, undefined, 0, 1, '', 'value', true, false,
    {},
    { verdict: 'handled' },
    { Value: {} },
  ]) {
    assert.equal(isReply(bad), false, `${JSON.stringify(bad) ?? 'undefined'} is not a reply`);
  }

  // An array is an object, and has none of the four keys.
  assert.equal(isReply([]), false);
  assert.equal(isReply([{ value: {} }]), false);
});

test('grade refuses a reply that names more than one state', () => {
  const shape = { primary: ['x'], severity_if_wrong: 'critical' };
  const truth = { x: 1 };

  const both = grade(shape, truth, { unmeasured: 'proxy down', value: { x: 999 } });
  assert.equal(both.verdict, 'crashed');
  assert.equal(both.adapter_fault, true);
  assert.match(both.detail, /named unmeasured and value|named value and unmeasured/);

  // And a state with no reason, which is the same fault read the other way:
  // an empty string is falsy and used to fall through into grading.
  for (const empty of [{ unmeasured: '' }, { absent: '   ' }, { unsupported: null }]) {
    const r = grade(shape, truth, empty);
    assert.equal(r.verdict, 'crashed', `${JSON.stringify(empty)} should not be graded`);
    assert.equal(r.adapter_fault, true);
  }
});

test('grade will not pass an answer to a question it never asked', () => {
  // An empty primary makes the disagreement filter return nothing, so every
  // answer came back handled, nonsense included.
  const r = grade({ primary: [], severity_if_wrong: 'critical' }, { x: 1 },
    { value: { nonsense: true } });
  assert.equal(r.verdict, 'crashed');
  assert.equal(r.adapter_fault, true);

  // And a key the corpus has no answer for cannot grade anybody either.
  const g = grade({ primary: ['x', 'y'], severity_if_wrong: 'critical' }, { x: 1 },
    { value: { x: 1, y: 2 } });
  assert.equal(g.verdict, 'crashed');
  assert.equal(g.adapter_fault, true);
  assert.match(g.detail, /no answer for y/);
});

test('grade records the four states as the kit counts them', () => {
  const shape = { primary: ['x'], severity_if_wrong: 'critical' };
  const truth = { x: 1 };

  assert.equal(grade(shape, truth, { value: { x: 1 } }).verdict, 'handled');
  assert.equal(grade(shape, truth, { value: { x: '1' } }).verdict, 'handled');
  assert.equal(grade(shape, truth, { value: { x: 2 } }).verdict, 'wrong');

  // absent is graded as wrong on purpose: a reader that serves no answer where
  // the ledger has one has not answered the question.
  assert.equal(grade(shape, truth, { absent: 'no record' }).verdict, 'wrong');

  // unsupported is ungraded: a reader with no surface for the question is not
  // answering it wrongly.
  assert.equal(grade(shape, truth, { unsupported: 'no surface' }).verdict, 'undefined');

  // unmeasured says nothing about the subject at all, and is marked so that
  // nothing downstream can read it as a finding.
  const un = grade(shape, truth, { unmeasured: 'the proxy returned 429' });
  assert.equal(un.verdict, 'unmeasured');
  assert.equal(un.says_nothing_about_subject, true);

  // A reply naming none of the four is this kit's own fault, not an accusation.
  const broken = grade(shape, truth, { verdict: 'handled' });
  assert.equal(broken.verdict, 'crashed');
  assert.equal(broken.adapter_fault, true);
});

test('a wrong answer carries the figure, not only the complaint', () => {
  // The page prints what the subject said, and for a long time the fallback
  // that held it was dead code, so a wrong value was never shown anywhere.
  const r = grade({ primary: ['stroops'], severity_if_wrong: 'critical' },
    { stroops: '9223372036854775807' }, { value: { stroops: '1' } });
  assert.equal(r.verdict, 'wrong');
  assert.deepEqual(r.actual, { stroops: '1' });
  assert.deepEqual(r.expected, { stroops: '9223372036854775807' });
  assert.match(r.detail, /stroops/);
});
