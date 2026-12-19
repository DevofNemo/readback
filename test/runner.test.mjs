// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The counts the page prints, on cells written out by hand.
//
// The result hash covers the cells: change an answer and it moves. It does not
// cover the counts taken over those cells, and nothing else did either, because
// they were assembled inside run(), which needs subjects, a corpus and in one
// case a live network. `node scripts/mutate.mjs src/runner.mjs` changed each of
// them in turn and twenty-seven of those changes went unnoticed, so a wrong
// total could have sat beside a right table on the published page, which is the
// one place this project cannot afford to be wrong.
//
// The counts are a pure function of the cells now, and these are the cells.

import assert from 'node:assert/strict';
import test from 'node:test';

import { isMeasurement, loadCorpus, measurementSplit, resultHash, run, tallyOf } from '../src/runner.mjs';
import { SEVERITIES, VERDICTS } from '../src/verdict.mjs';

/** One cell, with only the fields the counts look at. */
const cell = (verdict, extra = {}) => ({
  shape: 'A1', subject: 'js-sdk', verdict, source: 'frozen', ...extra,
});

test('a cell is a measurement when the subject actually answered', () => {
  assert.equal(isMeasurement(cell('handled')), true);
  assert.equal(isMeasurement(cell('wrong')), true);
  assert.equal(isMeasurement(cell('crashed')), true);

  // A reader with no surface for the question did not answer it wrongly.
  assert.equal(isMeasurement(cell('undefined')), false);
  // A measurement that could not be taken says nothing about anybody.
  assert.equal(isMeasurement(cell('unmeasured')), false);
  // And a reply this kit could not parse is this kit's failing, not a reading
  // of somebody's software, however the verdict beside it reads.
  assert.equal(isMeasurement(cell('crashed', { adapter_fault: true })), false);
  assert.equal(isMeasurement(cell('handled', { adapter_fault: true })), false);
  assert.equal(isMeasurement(cell('wrong', { adapter_fault: true })), false);
});

test('the five verdicts account for every cell', () => {
  const cells = [
    cell('handled'), cell('handled'), cell('wrong'), cell('crashed'),
    cell('undefined'), cell('undefined'), cell('undefined'), cell('unmeasured'),
  ];
  const t = tallyOf(cells);

  assert.equal(t.handled, 2);
  assert.equal(t.wrong, 1);
  assert.equal(t.crashed, 1);
  assert.equal(t.undefined, 3);
  assert.equal(t.unmeasured, 1);
  assert.equal(t.cells, 8);

  // The invariant the page rests on: a cell is in exactly one of the five, so
  // they sum to the whole matrix. A count that drifts leaves cells unaccounted
  // for, and the page would print a total nobody could reconcile.
  assert.equal(
    t.handled + t.wrong + t.crashed + t.undefined + t.unmeasured,
    t.cells,
    'the verdicts do not account for every cell',
  );
});

test('an adapter fault is counted apart and is not a measurement', () => {
  const cells = [
    cell('handled'), cell('wrong'),
    cell('crashed', { adapter_fault: true }),
    cell('crashed', { adapter_fault: true }),
    cell('crashed'),
  ];
  const t = tallyOf(cells);

  // It stays inside crashed, so the five still sum to the whole.
  assert.equal(t.crashed, 3);
  assert.equal(t.adapter_fault, 2);
  assert.equal(t.cells, 5);
  assert.equal(
    t.handled + t.wrong + t.crashed + t.undefined + t.unmeasured,
    t.cells,
  );

  // And it is excluded from measured, which is the figure that says how much
  // of somebody else's software was actually read.
  assert.equal(t.measured, 3, 'an adapter fault was counted as a measurement');
});

test('measured counts the cells that read something and nothing else', () => {
  const cells = [
    cell('handled'), cell('handled'), cell('wrong'), cell('crashed'),
    cell('undefined'), cell('unmeasured'),
    cell('crashed', { adapter_fault: true }),
  ];
  const t = tallyOf(cells);
  assert.equal(t.measured, 4);
  assert.equal(t.measured, cells.filter(isMeasurement).length);
  assert.ok(t.measured <= t.cells);

  // Nothing is measured in a run of nothing, and nothing is NaN either.
  const empty = tallyOf([]);
  for (const [k, v] of Object.entries(empty)) {
    assert.equal(v, 0, `${k} should be 0 for an empty run, not ${v}`);
  }
});

test('frozen and live split the measurements and only the measurements', () => {
  const cells = [
    cell('handled', { source: 'frozen' }),
    cell('wrong', { source: 'frozen' }),
    cell('handled', { source: 'live' }),
    // Not measurements, so they belong to neither side of the split.
    cell('undefined', { source: 'frozen' }),
    cell('unmeasured', { source: 'live' }),
    cell('crashed', { source: 'live', adapter_fault: true }),
  ];
  const split = measurementSplit(cells);
  assert.equal(split.frozen, 2);
  assert.equal(split.live, 1);

  // The two sides add up to measured, which is what lets the page say how much
  // of its own result depends on a service that could answer differently
  // tomorrow.
  assert.equal(split.frozen + split.live, tallyOf(cells).measured,
    'the frozen and live measurements do not add up to the measured figure');
});

test('a cell with a verdict the vocabulary does not name is refused', () => {
  // Not a case the engine produces, and the point is what happens if it ever
  // does. This used to leave the sum one short of the cell count, which is
  // better than counting it as handled and still wrong: a total that does not
  // add up, published, with nothing saying where the difference went. The
  // counts are derived from VERDICTS now, so a verdict outside it is this kit
  // having broken its own contract and is refused rather than absorbed.
  assert.throws(
    () => tallyOf([cell('handled'), cell('nonsense')]),
    /not in VERDICTS: nonsense/,
  );

  // And the five it does name still add up to every cell.
  const t = tallyOf([cell('handled'), cell('wrong'), cell('undefined')]);
  assert.equal(
    VERDICTS.reduce((n, v) => n + t[v], 0),
    t.cells,
    'the vocabulary does not account for every cell',
  );
});

test('the published run satisfies the same invariants', async () => {
  // The figures above are arithmetic on invented cells. This is the same
  // arithmetic on the run the page publishes, so the two cannot drift: a
  // tally written by an older version of this code would fail here.
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const root = path.dirname(new URL(import.meta.url).pathname);

  let result;
  try {
    result = JSON.parse(
      await fs.readFile(path.join(root, '..', 'out', 'result.json'), 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    if (process.env.READBACK_REQUIRE_BUILD === '1') {
      throw new Error('out/result.json is missing while READBACK_REQUIRE_BUILD=1');
    }
    return;
  }

  assert.deepEqual(tallyOf(result.cells), result.tally,
    'the tally in the result document is not the tally of its own cells');
  assert.deepEqual(
    measurementSplit(result.cells),
    { frozen: result.measurement.frozen, live: result.measurement.live },
    'the frozen and live figures are not the split of its own cells',
  );
  assert.equal(result.shape_count, new Set(result.cells.map((c) => c.shape)).size,
    'the shape count does not match the shapes in the cells');
});

test('the result hash pins what a cell claims, not only how it was graded', async () => {
  // This is the hash written onto the ledger and printed in the README, and
  // the whole attestation rests on it being what somebody checks the page
  // against. It covered the shape, the subject, the verdict and the severity
  // and nothing else, so a run could publish a different wrong figure under a
  // different transaction link, with a different disclosure status, and still
  // match the hash on the ledger.
  const base = {
    corpus_version: '1',
    corpus_digest: 'digest',
    cells: [{
      shape: 'B1',
      subject: 'horizon',
      verdict: 'wrong',
      severity: 'critical',
      expected: { stroops: '9223372036854775807' },
      actual: { stroops: '1' },
      evidence: 'a'.repeat(64),
      disclosure: 'none',
      source: 'live',
    }],
  };
  const vary = (patch) => ({ ...base, cells: [{ ...base.cells[0], ...patch }] });
  const unchanged = await resultHash(base);

  // The same answer twice is the same hash, or nothing can be checked at all.
  assert.equal(await resultHash(base), unchanged);

  for (const [what, patch] of [
    ['the figure the reader got wrong', { actual: { stroops: '2' } }],
    ['the ledger answer it is measured against', { expected: { stroops: '1' } }],
    ['the transaction the finding points at', { evidence: 'b'.repeat(64) }],
    ['whether the finding has been disclosed', { disclosure: 'reported' }],
    ['whether the answer came from stored bytes', { source: 'frozen' }],
    ['whether the crash was this kit own fault', { adapter_fault: true }],
    ['the verdict', { verdict: 'handled' }],
    ['the severity', { severity: 'low' }],
  ]) {
    assert.notEqual(await resultHash(vary(patch)), unchanged,
      `the hash does not pin ${what}`);
  }

  // Two things that are not a different claim must not move it. Key order in
  // an answer is not an answer, and the detail line is prose that quotes
  // whatever a service happened to say.
  assert.equal(
    await resultHash(vary({ actual: { stroops: '1' } })),
    unchanged,
    'the same answer written again changed the hash',
  );
  assert.equal(
    await resultHash(vary({ detail: 'an entirely different sentence' })),
    unchanged,
    'rewording a detail line changed the hash',
  );

  // And the corpus it was measured against is part of the claim.
  assert.notEqual(
    await resultHash({ ...base, corpus_digest: 'another' }),
    unchanged,
    'the hash does not pin which corpus the run was measured against',
  );
});

test('the published run uses only the vocabulary this kit declares', async () => {
  // VERDICTS and SEVERITIES were declared in src/verdict.mjs and read by
  // nothing, not even by the file that declares them: a canonical list of the
  // five verdicts that nothing was canonical about. The engine could have
  // grown a sixth and the counts would quietly not have included it, leaving
  // the five short of the cell count with nothing to say where the difference
  // went. The tally is derived from VERDICTS now, and this holds the other
  // end: what the run actually produced.
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const root = path.dirname(new URL(import.meta.url).pathname);

  let result;
  try {
    result = JSON.parse(
      await fs.readFile(path.join(root, '..', 'out', 'result.json'), 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    if (process.env.READBACK_REQUIRE_BUILD === '1') {
      throw new Error('out/result.json is missing while READBACK_REQUIRE_BUILD=1');
    }
    return;
  }

  const verdicts = [...new Set(result.cells.map((c) => c.verdict))];
  assert.deepEqual(verdicts.filter((v) => !VERDICTS.includes(v)), [],
    `verdicts outside the vocabulary: ${verdicts.join(', ')}`);

  const severities = [...new Set(result.cells.map((c) => c.severity).filter(Boolean))];
  assert.deepEqual(severities.filter((v) => !SEVERITIES.includes(v)), [],
    `severities outside the vocabulary: ${severities.join(', ')}`);

  // Not the other direction. crashed and unmeasured are absent from this run
  // because nothing crashed and nothing failed to be measured, which is the
  // result being good rather than the vocabulary being wrong. Requiring every
  // verdict to appear would fail on exactly the run this kit is trying to
  // produce.
});

test('an adapter that never answers is given up on rather than waited for', async () => {
  // This kit runs other people's code. One that throws is recorded as crashed;
  // one that never returns was recorded as nothing, because await waits
  // forever. The run stopped with no output and nothing to say which of the
  // 324 cells it was stuck on.
  //
  // What it must not do is call the silence a wrong answer: the subject may be
  // perfectly correct and the adapter simply hung, and the whole argument of
  // this kit is that it does not invent defects.
  const corpus = await loadCorpus();
  const shape = corpus.shapes[0];

  const hung = {
    id: 'never-answers',
    subject_class: 'test',
    describe: 'an adapter that does not come back',
    answer: () => new Promise(() => {}),
  };

  // A short limit for the test. The default is two minutes, which is right for
  // a slow adapter and wrong for a test suite.
  const was = process.env.READBACK_ANSWER_TIMEOUT_MS;
  process.env.READBACK_ANSWER_TIMEOUT_MS = '1200';
  const before = Date.now();
  let result;
  try {
    result = await run({ corpus, subjects: [hung], shapeIds: [shape.id] });
  } finally {
    if (was === undefined) delete process.env.READBACK_ANSWER_TIMEOUT_MS;
    else process.env.READBACK_ANSWER_TIMEOUT_MS = was;
  }
  const took = Date.now() - before;

  assert.equal(result.cells.length, 1, 'the run produced no cell for the shape it was stuck on');
  const [cell] = result.cells;
  assert.equal(cell.verdict, 'unmeasured',
    `an adapter that never answered was graded ${cell.verdict}`);
  assert.match(cell.detail ?? '', /did not answer/);
  assert.match(cell.detail ?? '', new RegExp(shape.id),
    'the reason does not say which shape it hung on');
  assert.match(cell.detail ?? '', /never-answers/,
    'the reason does not say which adapter hung');
  assert.ok(took < 15000, `the run waited ${took}ms for an adapter that never answers`);
});

test('a slow adapter that does answer is not cut off', async () => {
  const corpus = await loadCorpus();
  const shape = corpus.shapes[0];
  const truth = corpus.fixtures[shape.id].truth.answer;

  const slow = {
    id: 'slow-but-right',
    subject_class: 'test',
    describe: 'an adapter that takes its time',
    answer: async () => {
      await new Promise((r) => { setTimeout(r, 150); });
      return { value: Object.fromEntries(shape.primary.map((k) => [k, truth[k]])) };
    },
  };

  const result = await run({ corpus, subjects: [slow], shapeIds: [shape.id] });
  assert.equal(result.cells[0].verdict, 'handled',
    'an adapter that answered correctly, slowly, was not graded as answering');
});
