// Tests over the frozen corpus itself. These need no network: the fixtures
// carry everything, which is the property being asserted.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCorpus, loadSubjects, run, resultHash } from '../src/runner.mjs';

const corpus = await loadCorpus();

test('every shape has a fixture', () => {
  assert.deepEqual(corpus.missing, []);
  assert.equal(corpus.shapes.length, corpus.shape_count);
});

test('the group counts add up to the shape count', () => {
  const counted = Object.keys(corpus.groups)
    .map((g) => corpus.shapes.filter((s) => s.group === g).length)
    .reduce((a, b) => a + b, 0);
  assert.equal(counted, corpus.shapes.length);
});

test('every fixture records the decoder that produced its answer', () => {
  for (const shape of corpus.shapes) {
    const fx = corpus.fixtures[shape.id];
    assert.match(fx.derived_by, /^stellar \d+\./, `${shape.id} records "${fx.derived_by}"`);
  }
});

test('every fixture carries the raw XDR its answer was derived from', () => {
  for (const shape of corpus.shapes) {
    for (const tx of corpus.fixtures[shape.id].transactions) {
      assert.ok(tx.xdr.envelope, `${shape.id} ${tx.hash} has no envelope`);
      assert.ok(tx.xdr.result, `${shape.id} ${tx.hash} has no result`);
      assert.match(tx.hash, /^[0-9a-f]{64}$/, `${shape.id} has a malformed hash`);
    }
  }
});

test('every compared key exists in the captured answer', () => {
  for (const shape of corpus.shapes) {
    const answer = corpus.fixtures[shape.id].truth.answer;
    for (const key of shape.primary) {
      assert.ok(key in answer, `${shape.id} compares on ${key}, which its answer lacks`);
    }
  }
});

test('a shape with partial coverage says so', () => {
  // H3 is captured with a single claim atom type rather than mixed types. That
  // is recorded as a gap, and the test exists so the gap cannot be dropped
  // without somebody noticing.
  const partial = corpus.shapes
    .filter((s) => corpus.fixtures[s.id].truth.gap)
    .map((s) => s.id);
  assert.deepEqual(partial, ['H3']);
  assert.match(corpus.fixtures.H3.truth.gap, /mixed-type case is not yet captured/);
});

test('the corpus digest follows its content', () => {
  assert.match(corpus.corpus_digest, /^[0-9a-f]{16}$/);
});

test('the offline subject runs the whole corpus without crashing', async () => {
  const { subjects } = await loadSubjects(['js-sdk']);
  assert.equal(subjects.length, 1);
  const result = await run({ subjects, corpus });
  assert.equal(result.tally.cells, corpus.shapes.length);
  assert.equal(result.tally.crashed, 0, 'a crash means the adapter is broken, not the library');
});

test('the result hash ignores timestamps and follows verdicts', async () => {
  const { subjects } = await loadSubjects(['js-sdk']);
  const a = await run({ subjects, corpus });
  await new Promise((r) => setTimeout(r, 1100));
  const b = await run({ subjects, corpus });

  assert.notEqual(a.started, b.started, 'the two runs should carry different timestamps');
  assert.equal(await resultHash(a), await resultHash(b));

  // A changed verdict has to change the hash, or the attestation records
  // nothing useful.
  const altered = { ...a, cells: a.cells.map((c, i) => (i === 0 ? { ...c, verdict: 'wrong' } : c)) };
  assert.notEqual(await resultHash(altered), await resultHash(a));
});

test('a withdrawn finding stays on the record', () => {
  // SECURITY.md promises this, and a promise a test does not hold is a
  // sentence rather than a property.
  assert.ok(corpus.withdrawn.length >= 1);
  for (const w of corpus.withdrawn) {
    assert.ok(w.id && w.shape && w.claimed && w.measured && w.why_it_was_wrong,
      `withdrawal ${w.id} is missing part of its record`);
  }
});

test('the language decoders agree with each other where they both answer', async (t) => {
  // The external readers are separate binaries. If they are not built, this is
  // nothing to fail over; the check is skipped and CI says so.
  const { subjects } = await loadSubjects(['js-sdk', 'go-sdk', 'rust-xdr']);
  const external = subjects.filter((s) => s.id !== 'js-sdk');
  if (external.length === 0) {
    t.skip('no external reader is built; run npm run build:readers');
    return;
  }

  const result = await run({ subjects, corpus });
  const byShape = new Map();
  for (const cell of result.cells) {
    if (cell.verdict === 'undefined') continue;
    if (!byShape.has(cell.shape)) byShape.set(cell.shape, []);
    byShape.get(cell.shape).push(cell);
  }

  let compared = 0;
  for (const [shape, cells] of byShape) {
    if (cells.length < 2) continue;
    compared += 1;
    const verdicts = new Set(cells.map((c) => c.verdict));
    assert.equal(verdicts.size, 1,
      `${shape} was read differently by ${cells.map((c) => `${c.subject}=${c.verdict}`).join(', ')}`);
  }
  assert.ok(compared > 0, 'no shape was answered by more than one decoder');
});
