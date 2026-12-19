// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// What a re-capture reports, tested directly.
//
// Re-capturing is the one thing in this kit that cannot be run in a test: it
// fetches 60 transactions from a live network. So the part of it that decides
// what to say about a difference is a function of two fixtures and nothing
// else, and it is tested here on fixtures written by hand.
//
// The function exists because re-capture is not byte-identical: some fixtures
// come back with different meta, and not the same ones each time. What it must
// get right is the line between a difference that leaves every answer where it
// was and one that does not.

import test from 'node:test';
import assert from 'node:assert/strict';
import { describeDrift } from '../generate/lib/drift.mjs';

const fixture = (over = {}) => ({
  id: 'A2',
  captured_at: '2026-12-01T00:00:00.000Z',
  truth: { answer: 'two signers', evidence: 'signers[1]', gap: null },
  transactions: [{ hash: 'abc', ledger: 6252290, xdr: { envelope: 'AAA', result: 'BBB', meta: 'CCC' } }],
  ...over,
});

test('a new timestamp alone is the expected difference', () => {
  const was = fixture();
  const now = fixture({ captured_at: '2026-12-19T09:00:00.000Z' });
  assert.equal(describeDrift(was, now), 'the capture timestamp');
});

test('identical fixtures report the timestamp rather than nothing', () => {
  // Capture only asks when the files already differ, so no-difference is not a
  // case it reaches; the answer still has to be the quiet one.
  assert.equal(describeDrift(fixture(), fixture()), 'the capture timestamp');
});

test('a difference confined to meta is named as the meta bytes', () => {
  const now = fixture({ captured_at: '2026-12-19T09:00:00.000Z' });
  now.transactions[0].xdr.meta = 'CCD';
  assert.equal(describeDrift(fixture(), now), 'the meta bytes');
});

test('meta on any transaction counts, not just the first', () => {
  const two = () => fixture({
    transactions: [
      { hash: 'a', ledger: 1, xdr: { envelope: 'A', result: 'B', meta: 'C' } },
      { hash: 'b', ledger: 2, xdr: { envelope: 'D', result: 'E', meta: 'F' } },
    ],
  });
  const now = two();
  now.transactions[1].xdr.meta = 'FF';
  assert.equal(describeDrift(two(), now), 'the meta bytes');
});

test('a changed answer is not reported as a meta difference', () => {
  // The case the report exists to make loud: the bytes came back different and
  // the canonical decoder read them differently. Reporting that as benign
  // would hide a moved answer behind an expected one.
  const now = fixture();
  now.truth.answer = 'three signers';
  assert.equal(describeDrift(fixture(), now), 'truth.answer');
});

test('a changed answer alongside changed meta is still reported', () => {
  const now = fixture({ captured_at: '2026-12-19T09:00:00.000Z' });
  now.transactions[0].xdr.meta = 'CCD';
  now.truth.answer = 'three signers';
  const said = describeDrift(fixture(), now);
  assert.notEqual(said, 'the meta bytes');
  assert.match(said, /truth\.answer/);
});

test('a changed envelope is not a meta difference', () => {
  const now = fixture();
  now.transactions[0].xdr.envelope = 'AAB';
  assert.match(describeDrift(fixture(), now), /envelope/);
});

test('a changed result is not a meta difference', () => {
  const now = fixture();
  now.transactions[0].xdr.result = 'BBC';
  assert.match(describeDrift(fixture(), now), /result/);
});

test('a different transaction hash is reported', () => {
  const now = fixture();
  now.transactions[0].hash = 'def';
  assert.match(describeDrift(fixture(), now), /hash/);
});

test('a field that appeared is reported', () => {
  const now = fixture();
  now.truth.gap = 'only the first two of three';
  assert.match(describeDrift(fixture(), now), /gap/);
});

test('a field that vanished is reported', () => {
  const was = fixture();
  was.truth.gap = 'only the first two of three';
  assert.match(describeDrift(was, fixture()), /gap/);
});

test('the report is bounded rather than a list of every path', () => {
  // A fixture that came back wholly different would otherwise print its entire
  // shape, which tells a reader nothing they can act on.
  const now = fixture({
    captured_at: '2026-12-19T09:00:00.000Z',
    truth: { answer: 'x', evidence: 'y', gap: 'z' },
    transactions: [{ hash: 'z', ledger: 1, xdr: { envelope: 'Z', result: 'Z', meta: 'Z' } }],
  });
  const said = describeDrift(fixture(), now);
  assert.ok(said.split(', ').length <= 5, said);
});
