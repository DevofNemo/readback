// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The verdict model decides what gets published about somebody else's
// software, so its edges are worth pinning down. In particular: a field a
// service does not carry must grade as wrong, a service with no surface for the
// question must not, and a crash must never be reported as a wrong answer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grade, crashed, sameValue, isReply } from '../src/verdict.mjs';

const shape = {
  id: 'H1',
  primary: ['amount_stroops'],
  severity_if_wrong: 'critical',
};
const truth = { amount_stroops: '99999999900', present_on_operation: false };

test('an agreeing answer is handled, and carries no severity', () => {
  const r = grade(shape, truth, { value: { amount_stroops: '99999999900' } });
  assert.equal(r.verdict, 'handled');
  assert.equal(r.severity, 'none');
});

test('a disagreeing answer is wrong, and takes the shape severity', () => {
  const r = grade(shape, truth, { value: { amount_stroops: '0' } });
  assert.equal(r.verdict, 'wrong');
  assert.equal(r.severity, 'critical');
  assert.match(r.detail, /amount_stroops/);
});

test('a field the subject does not carry is wrong, because the omission is silent', () => {
  const r = grade(shape, truth, { absent: 'the record has no amount field' });
  assert.equal(r.verdict, 'wrong');
  assert.equal(r.severity, 'critical');
  assert.equal(r.actual, null);
  assert.deepEqual(r.expected, { amount_stroops: '99999999900' });
});

test('no surface for the question is not graded at all', () => {
  const r = grade(shape, truth, { unsupported: 'this service serves no operations' });
  assert.equal(r.verdict, 'undefined');
  assert.equal(r.severity, 'none');
});

test('a crash is kept apart from a wrong answer', () => {
  const r = crashed(new Error('offset is out of bounds'));
  assert.equal(r.verdict, 'crashed');
  // A crash is visible to its operator, so it does not inherit the shape's
  // silent-failure severity.
  assert.notEqual(r.severity, 'critical');
  assert.match(r.detail, /offset is out of bounds/);
});

test('an answer missing a compared key is wrong rather than passing', () => {
  const r = grade(shape, truth, { value: {} });
  assert.equal(r.verdict, 'wrong');
});

test('every compared key has to agree', () => {
  const multi = { id: 'X1', primary: ['a', 'b'], severity_if_wrong: 'high' };
  const expected = { a: '1', b: '2' };
  assert.equal(grade(multi, expected, { value: { a: '1', b: '2' } }).verdict, 'handled');
  assert.equal(grade(multi, expected, { value: { a: '1', b: '9' } }).verdict, 'wrong');
});

test('numbers, strings and bigints of the same value agree', () => {
  assert.ok(sameValue('100', 100));
  assert.ok(sameValue(100n, '100'));
  assert.ok(sameValue(1, 1));
  assert.ok(!sameValue('100', '1000'));
});

test('a large integer is compared exactly rather than through a float', () => {
  // These two differ by one and are indistinguishable as doubles. Comparing
  // them as text is the only way the kit can see the difference at all.
  assert.ok(!sameValue('9223372036854775807', '9223372036854775806'));
  assert.equal(Number('9223372036854775807'), Number('9223372036854775806'));
});

test('objects and arrays agree regardless of key order', () => {
  assert.ok(sameValue({ a: 1, b: 2 }, { b: 2, a: 1 }));
  assert.ok(sameValue([{ x: '1' }], [{ x: 1 }]));
  assert.ok(!sameValue(['a', 'b'], ['b', 'a']));
});

test('null and absent are not the same as a value', () => {
  assert.ok(!sameValue(null, '0'));
  assert.ok(!sameValue(undefined, ''));
  assert.ok(sameValue(null, null));
});

test('a reply naming none of the three is the adapter\'s fault, not the subject\'s', () => {
  // This is the distinction the whole project is about, turned on the kit
  // itself: a mistake here must not become an accusation against somebody
  // else's software.
  for (const bad of [undefined, null, {}, 'ok', 42, { valu: 1 }, { Value: 1 }]) {
    const r = grade(shape, truth, bad);
    assert.equal(r.verdict, 'crashed', `${JSON.stringify(bad)} should be an adapter fault`);
    assert.equal(r.adapter_fault, true);
    assert.notEqual(r.verdict, 'wrong', 'a broken adapter must never accuse the subject');
  }
});

test('the three real reply shapes are recognised', () => {
  assert.ok(isReply({ value: {} }));
  assert.ok(isReply({ absent: 'x' }));
  assert.ok(isReply({ unsupported: 'x' }));
  assert.ok(!isReply(null));
  assert.ok(!isReply(undefined));
  assert.ok(!isReply('value'));
  assert.ok(!isReply({}));
});

test('an empty value object is still an answer, and a wrong one', () => {
  // Distinct from the case above: the adapter did reply properly, it just
  // answered nothing, which is the subject failing to produce the field.
  const r = grade(shape, truth, { value: {} });
  assert.equal(r.verdict, 'wrong');
  assert.notEqual(r.adapter_fault, true);
});
