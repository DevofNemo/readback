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

import { crashed, grade, isReply, sameValue } from '../src/verdict.mjs';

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

test('grade survives a reply that is not a reply at all', () => {
  // Every branch in grade that guards against a malformed reply was
  // unexercised: `node scripts/mutate.mjs src/verdict.mjs` removed each
  // optional chain in turn and nothing noticed, because the corpus only ever
  // hands grade a well-formed object. An adapter that returns null, or a bare
  // string, is a bug in this kit, and the engine has to report it as one
  // rather than throw inside the measurement and take the run down with it.
  const shape = { primary: ['x'], severity_if_wrong: 'critical' };
  const truth = { x: 1 };

  for (const junk of [null, undefined, '', 'handled', 0, 1, true, false, [], [1, 2], NaN]) {
    let r;
    assert.doesNotThrow(() => { r = grade(shape, truth, junk); },
      `grade threw on ${JSON.stringify(junk) ?? 'undefined'}`);
    assert.equal(r.verdict, 'crashed', `${JSON.stringify(junk) ?? 'undefined'} is not an answer`);
    assert.equal(r.adapter_fault, true,
      `${JSON.stringify(junk) ?? 'undefined'} is this kit's fault, not the subject's`);
    assert.equal(typeof r.detail, 'string');
    assert.ok(r.detail.length > 0, 'a fault with no detail cannot be acted on');
  }
});

test('grade survives a shape that is missing the fields it grades by', () => {
  // shape.primary?.length guarded a shape with no primary at all, and nothing
  // ever passed one.
  for (const shape of [{}, { severity_if_wrong: 'critical' }, { primary: null }]) {
    let r;
    assert.doesNotThrow(() => { r = grade(shape, { x: 1 }, { value: { x: 1 } }) ; },
      `grade threw on ${JSON.stringify(shape)}`);
    assert.equal(r.verdict, 'crashed');
    assert.equal(r.adapter_fault, true);
  }
});

test('crashed describes an error however little of one it is given', () => {
  // error?.message and error?.adapter_fault both guarded a thrown value that
  // is not an Error, which is anything a `throw` can carry.
  for (const thrown of [null, undefined, 'went wrong', 0, { message: 'bad' },
    new Error('real'), new TypeError('typed')]) {
    let r;
    assert.doesNotThrow(() => { r = crashed(thrown); },
      `crashed threw on ${JSON.stringify(thrown) ?? 'undefined'}`);
    assert.equal(r.verdict, 'crashed');
    assert.equal(typeof r.detail, 'string');
  }

  // An adapter fault carried on the error is kept, because it decides whether
  // the crash is counted against the subject or against this kit.
  const mine = Object.assign(new Error('the adapter asked wrongly'), { adapter_fault: true });
  assert.equal(crashed(mine).adapter_fault, true);
  assert.equal(crashed(new Error('the decoder fell over')).adapter_fault, undefined);
});

test('sameValue does not mistake a stringified object for the object', () => {
  // The structure branch sends either side to JSON when either is an object.
  // Mutating one of its two terms leaves the other carrying the condition in
  // every case the corpus contains, so this is where the two paths differ: a
  // reader that stringifies an object badly answers the literal text
  // "[object Object]", and the text comparison would call that correct.
  assert.equal(sameValue({}, '[object Object]'), false);
  assert.equal(sameValue('[object Object]', {}), false);
  assert.equal(sameValue({ a: 1 }, '[object Object]'), false);
  assert.equal(sameValue([1, 2], '1,2'), false);
  assert.equal(sameValue('1,2', [1, 2]), false);
});

test('sameValue normalises a BigInt inside a structure, not only on its own', () => {
  // normalise turns a BigInt into its text so that JSON.stringify can take it;
  // without that it throws. Scalars never reach normalise, so a BigInt nested
  // in an answer is the only thing that exercises it, and nothing did.
  assert.equal(sameValue({ x: 9223372036854775807n }, { x: '9223372036854775807' }), true);
  assert.equal(sameValue({ x: '9223372036854775807' }, { x: 9223372036854775807n }), true);
  assert.equal(sameValue([1n, 2n], ['1', '2']), true);
  assert.equal(sameValue({ a: { b: 7n } }, { a: { b: 7 } }), true);
  assert.equal(sameValue({ x: 1n }, { x: 2n }), false);
});

test('an answer that is not a document is the adapter\'s fault, not the subject\'s', () => {
  // An answer is a document keyed by the names in the shape's primary list.
  // A value that cannot carry keys is not a wrong answer, it is an adapter
  // handing the grader the wrong kind of thing. It used to be graded: every
  // key read off a number or a null came back missing, the subject was marked
  // wrong on all of them, and a reader that answers perfectly well appeared on
  // the report as a defect with a severity beside it.
  //
  // This kit's whole claim is that it is wrong about other people's software
  // less often than they are, so a false finding it produces itself is worse
  // than a finding it misses.
  const shape = { primary: ['x', 'y'], severity_if_wrong: 'critical' };
  const truth = { x: 1, y: 2 };

  for (const [what, value] of [
    ['null', null],
    ['a list', [1, 2]],
    ['an empty list', []],
    ['a number', 42],
    ['zero', 0],
    ['a string', 'hello'],
    ['an empty string', ''],
    ['a boolean', true],
  ]) {
    const r = grade(shape, truth, { value });
    assert.equal(r.verdict, 'crashed', `${what} was graded against the subject`);
    assert.equal(r.adapter_fault, true, `${what} was not counted as an adapter fault`);
    assert.equal(r.severity, 'none', `${what} carried a severity`);
    // The message has to name both what arrived and what was wanted, or
    // whoever wrote the adapter has nothing to go on.
    assert.match(r.detail, /x, y/, `${what} does not say which keys were expected`);
  }

  // An object that is missing the keys used to be graded wrong, on the
  // reasoning that a reader which serves a record and leaves a field out is
  // answering, and answering wrongly. Measurement showed that reasoning puts
  // the blame in the wrong place.
  //
  // The adapter is this kit's own code. It decides which fields to pull out of
  // the reader and put in the reply, so a graded key absent from the reply says
  // that the adapter never extracted it, and says nothing about whether the
  // reader could have answered. When the questions in corpus/shapes.json were
  // widened to ask what they claimed to ask, 48 cells turned wrong overnight,
  // every one of them because an adapter here had not been taught the new
  // field. Publishing those would have been 48 false accusations.
  //
  // So the contract is explicit: a reader's own silence is reported by the
  // adapter as `absent`, which is graded wrong below, and a value document that
  // simply lacks a graded key is adapter_scope.
  const empty = grade(shape, truth, { value: {} });
  assert.equal(empty.verdict, 'undefined');
  assert.equal(empty.adapter_scope, true);
  assert.equal(empty.severity, 'none');
  assert.ok(!empty.adapter_fault, 'a field this kit never asked for is not a crash');
  assert.match(empty.detail, /does not extract x, y/);

  // And a reader that WAS asked and had nothing to say is still graded wrong,
  // which is the distinction the two carry between them.
  const silent = grade(shape, truth, { absent: 'the record carries no such field' });
  assert.equal(silent.verdict, 'wrong');
  assert.equal(silent.severity, 'critical');

  // And an object that carries them is still graded as before.
  assert.equal(grade(shape, truth, { value: { x: 1, y: 2 } }).verdict, 'handled');
});

test('the order of a list counts only where it is part of the answer', () => {
  const assets = { id: 'C3', primary: ['distinct_assets'], severity_if_wrong: 'critical' };
  const truth = { distinct_assets: ['USD:A', 'USD:B'] };
  const says = (list) => grade(assets, truth, { value: { distinct_assets: list } }).verdict;
  assert.equal(says(['USD:B', 'USD:A']), 'handled');
  assert.equal(says(['USD:B']), 'wrong');
  assert.equal(says(['USD:B', 'USD:B']), 'wrong');
  assert.equal(says(['USD:A', 'USD:A', 'USD:B']), 'wrong');

  // E3 holds two lists read side by side, so there the order is the answer.
  const claims = { id: 'E3', primary: ['claimants'], severity_if_wrong: 'high' };
  assert.equal(grade(claims, { claimants: ['a', 'b'] }, { value: { claimants: ['b', 'a'] } }).verdict,
    'wrong');
});

test('a value that cannot be compared is the adapter\'s fault, not a wrong answer', () => {
  const shape = { id: 'B1', primary: ['x'], severity_if_wrong: 'critical' };
  class Long {}
  for (const v of [Promise.resolve('1'), new Set(['1']), Object('1'), new Long()]) {
    const r = grade(shape, { x: '1' }, { value: { x: v } });
    assert.equal(r.adapter_fault, true, `${v?.constructor?.name} was graded`);
  }
  // What a separate program would send as JSON is still an answer.
  assert.equal(grade(shape, { x: '1' }, { value: { x: { low: 1, high: 0 } } }).verdict, 'wrong');
});

test('keys nobody compares do not reach the result', () => {
  const shape = { id: 'B1', primary: ['x', 'y'], severity_if_wrong: 'critical' };
  const truth = { x: '1', y: '2' };
  assert.deepEqual(grade(shape, truth, { value: { x: '1', y: '2', took: 9 } }).actual, truth);
  assert.deepEqual(grade(shape, truth, { value: { x: '1', took: 9 } }).actual, { x: '1' });
});
