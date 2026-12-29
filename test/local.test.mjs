// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// A local report must never stand in for the published page, and never let an
// unreported finding about a published reader through.

import test from 'node:test';
import assert from 'node:assert/strict';
import { isLocal, localReport, undisclosed } from '../src/local.mjs';

const cell = (over) => ({ shape: 'A1', subject: 'mine', verdict: 'wrong', ...over });
const run = (...cells) => ({ cells, tally: { handled: 1, wrong: 2, crashed: 3, undefined: 4, unmeasured: 5 }, result_hash: 'ff' });

test('only a wrong answer of the reader, with nothing disclosed, is open', () => {
  assert.equal(undisclosed(run(cell())).length, 1);
  assert.equal(undisclosed(run(cell({ disclosure: 'none' }))).length, 1);
  for (const over of [{ verdict: 'handled' }, { verdict: 'crashed' }, { adapter_fault: true }, { disclosure: 'filed' }]) {
    assert.equal(undisclosed(run(cell(over))).length, 0, JSON.stringify(over));
  }
});

test('a run is local only when every open answer is of a reader not published here', () => {
  assert.equal(isLocal(run(cell())), true);
  assert.equal(isLocal(run(cell({ verdict: 'handled' }))), false);
  assert.equal(isLocal(run(cell(), cell({ subject: 'horizon' }))), false);
  assert.equal(isLocal(run(cell(), cell({ subject: 'horizon', disclosure: 'filed' }))), true);
});

test('the local page shows both answers where they disagree, and escapes what a reader said', () => {
  const html = localReport(run(
    cell({ expected: { n: '1' }, actual: { n: '<script>' }, detail: 'a & b' }),
    cell({ shape: 'A2', verdict: 'crashed', expected: 'e2', actual: 'a2' }),
    cell({ shape: 'B1', verdict: 'handled', expected: 'same', actual: 'same' }),
    cell({ shape: 'B2', verdict: 'crashed', adapter_fault: true }),
  ), { A1: 'which number?' });
  assert.match(html, /not for publication/);
  assert.match(html, /noindex/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /which number\?<br><small>a &amp; b<\/small>/);
  const row = (id) => html.split('<tr').find((r) => r.includes(`<td>${id}</td>`));
  assert.match(row('A1'), /class="open"/);
  assert.match(row('A2'), /class="open".*e2.*a2/s);
  assert.doesNotMatch(row('B1'), /class="open"|same/);
  assert.match(row('B2'), /adapter fault/);
});
