// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Tests over the frozen corpus itself. These need no network: the fixtures
// carry everything, which is the property being asserted.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCorpus, loadSubjects, run, resultHash, corpusDigest } from '../src/runner.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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

test('a shape with partial coverage says what is missing', () => {
  // A gap is a fixture admitting that it demonstrates less than its shape
  // describes. The rule, rather than the list: if a fixture carries a gap it
  // has to say what the gap is, in a sentence somebody can act on, because a
  // gap recorded as a flag is a gap nobody will ever close.
  //
  // This test used to assert that H3 was the one partial shape, and it failed
  // the moment H3 stopped being partial, which is what it was for. H3 is now
  // built from a path with two hops of different kinds, so the mixed-type case
  // it describes is really in the bytes.
  for (const shape of corpus.shapes) {
    const { gap } = corpus.fixtures[shape.id].truth;
    if (gap === undefined || gap === null) continue;
    assert.equal(typeof gap, 'string', `${shape.id}: the gap is not written down`);
    assert.ok(gap.length > 40, `${shape.id}: the gap says too little to act on`);
  }
});

test('H3 really carries trades of more than one kind', () => {
  // The shape is one operation filled by trades of mixed types, and a pool
  // never crosses against the order book, so a single hop cannot produce it.
  const { answer } = corpus.fixtures.H3.truth;
  assert.ok(answer.trade_count >= 2, `H3 has ${answer.trade_count} trade(s)`);
  assert.equal(answer.mixed_types_present, true, 'H3 is filled by one kind of trade only');
  assert.ok(new Set(answer.atom_types).size >= 2,
    `H3 carries only ${answer.atom_types.join(', ')}`);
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

test('the corpus identity covers every byte a verdict can rest on', async () => {
  // The digest feeds the result hash, the result hash is what the Soroban
  // contract holds, and the page calls that hash evidence that the figures
  // have not been edited. For that to mean anything the digest has to change
  // when the corpus does.
  //
  // It did not. The digest covered the shape id, the transaction hashes and
  // the answer, so replacing a stored XDR blob with unrelated base64 and
  // setting the network to mainnet left the digest, the result hash and the
  // attestation identical. The hash on chain was never bound to the bytes.
  //
  // Every edit below is made to an in-memory copy. The first version of this
  // test wrote each one to corpus/fixtures/A1.json, and because the test
  // files run in parallel processes another check read that fixture mid-edit
  // and failed on ground truth that was true a moment before and after. A
  // test that falsifies the corpus for other readers is worse than the hole
  // it guards.
  const base = await corpusDigest(corpus.shapes, corpus.fixtures);

  const clone = () => JSON.parse(JSON.stringify(corpus.fixtures));
  const edits = {
    'a stored XDR blob': (f) => { f.A1.transactions[0].xdr.result = 'AAAAAAAAAGQAAAAAAAAAAQ=='; },
    'the network it was captured on': (f) => { f.A1.network = 'mainnet'; },
    'how the answer was derived': (f) => { f.A1.derived_by = 'a pencil'; },
    'the recorded gap': (f) => { f.A1.truth.gap = { faked: true }; },
    'the evidence line': (f) => { f.A1.truth.evidence = 'something else'; },
    'the ledger a transaction closed in': (f) => { f.A1.transactions[0].ledger += 1; },
    'the answer itself': (f) => { f.A1.truth.answer = { ...f.A1.truth.answer, base_account: 'G' }; },
  };

  for (const [what, edit] of Object.entries(edits)) {
    const fixtures = clone();
    edit(fixtures);
    const after = await corpusDigest(corpus.shapes, fixtures);
    assert.notEqual(after.digest('hex'), base.copy().digest('hex'),
      `changing ${what} left the corpus identity unchanged`);
  }

  // And the same corpus still hashes the same, so the digest is a function of
  // the corpus rather than of the order anything ran in.
  const again = await corpusDigest(corpus.shapes, clone());
  assert.equal(again.digest('hex'), base.copy().digest('hex'),
    'an unchanged corpus hashed differently the second time');
});

test('the corpus digest moves when what is measured moves', async () => {
  // The digest covered the transactions, the expected answers and the evidence,
  // and nothing from the shape but its id. Narrowing a shape from two compared
  // keys to one asks a different question of every subject and left the digest
  // exactly where it was, so two runs that measured different things could each
  // claim this corpus. The attestation on the ledger binds a result hash to
  // that digest, and the baseline comparison reads it to say whether the corpus
  // moved; both would have been describing a corpus they could not distinguish.
  const { corpusDigest } = await import('../src/runner.mjs');

  const doc = JSON.parse(await fs.readFile(path.join(root, 'corpus/shapes.json'), 'utf8'));
  const fixtures = {};
  for (const shape of doc.shapes) {
    fixtures[shape.id] = JSON.parse(
      await fs.readFile(path.join(root, 'corpus/fixtures', `${shape.id}.json`), 'utf8'));
  }
  const digestOf = async (shapes) => (await corpusDigest(shapes, fixtures)).digest('hex').slice(0, 16);

  const base = await digestOf(doc.shapes);

  const narrowed = doc.shapes.map((s) => (s.id === 'A4' ? { ...s, primary: [s.primary[0]] } : s));
  assert.notEqual(await digestOf(narrowed), base,
    'a shape compared on fewer keys left the digest unchanged');

  const regraded = doc.shapes.map((s) => (
    s.id === 'A4' ? { ...s, severity_if_wrong: s.severity_if_wrong === 'low' ? 'high' : 'low' } : s));
  assert.notEqual(await digestOf(regraded), base,
    'a shape graded at another severity left the digest unchanged');

  const repathed = doc.shapes.map((s) => (
    s.id === 'A4' ? { ...s, truth: 'somewhere else entirely' } : s));
  assert.notEqual(await digestOf(repathed), base,
    'a shape pointed at another field of the bytes left the digest unchanged');

  // And the things that do not change what was measured leave it alone, so a
  // typo fixed in a question does not invalidate an attestation. A question
  // cannot be reworded into a different question without also moving primary,
  // truth or the bytes, each of which is in the digest and asserted above.
  const reworded = doc.shapes.map((s) => (
    s.id === 'A4' ? { ...s, question: `${s.question} (reworded)`, name: 'another name' } : s));
  assert.equal(await digestOf(reworded), base,
    'rewording a question moved the digest, which would force a re-attestation for prose');

  // The shapes themselves are unchanged by all of that.
  assert.equal(await digestOf(doc.shapes), base);
});

test('re-attesting keeps what the record says about the contract', async () => {
  // The code hash, its byte count and the toolchain describe the deployment,
  // not the run, and nothing in the project writes them: they were put in by
  // hand when the contract was first deployed. Rewriting the record for a new
  // run dropped them, and the check that holds the deployed code to this
  // repository then had nothing to hold it to. It said so and the chain
  // stopped, which is the system working, but the fix was manual every time.
  const source = await fs.readFile(path.join(root, 'generate/attest.mjs'), 'utf8');
  for (const key of ['code_hash', 'code_bytes', 'built_with']) {
    assert.ok(source.includes(`'${key}'`),
      `the attester does not carry ${key} forward, so re-attesting drops it`);
  }
  assert.match(source, /was\.contract === CONTRACT/,
    'the attester carries the contract fields forward without checking it is the same contract');

  // And the record holds them now, which is what check-contract reads.
  const record = JSON.parse(
    await fs.readFile(path.join(root, 'corpus/attestation.json'), 'utf8'));
  assert.match(record.code_hash ?? '', /^[0-9a-f]{64}$/, 'the record names no code hash');
  assert.equal(typeof record.code_bytes, 'number');
  assert.equal(typeof record.built_with?.source, 'string');
});

test('the list of sources names the transactions the fixtures hold', async () => {
  // A page takes a shape's links from this list and its answer from the fixture.
  const { sources } = JSON.parse(await fs.readFile(path.join(root, 'corpus/sources.json'), 'utf8'));
  const { shapes } = JSON.parse(await fs.readFile(path.join(root, 'corpus/shapes.json'), 'utf8'));
  for (const { id } of shapes) {
    const fixture = JSON.parse(
      await fs.readFile(path.join(root, 'corpus/fixtures', `${id}.json`), 'utf8'));
    assert.deepEqual(sources[id], fixture.transactions.map((t) => t.hash), id);
  }
  assert.equal(Object.keys(sources).length, shapes.length);
});
