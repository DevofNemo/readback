// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Capture: turn live transactions into frozen fixtures.
//
// For each shape this fetches the raw XDR, decodes it with the canonical
// decoder, runs the shape's own check, and only then writes a fixture. A check
// that fails stops that shape dead and writes nothing. The result is a corpus
// in which every fixture carries, alongside the raw bytes, the proof that the
// shape it claims to hold is really there.
//
// Once captured, the corpus needs no network at all. That is the point: a team
// wanting to test its indexer should not have to fund testnet accounts first.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeStdin, decoderVersion } from '../src/canonical.mjs';
import { transactionXdr, ledgerHeaderXdr, endpoints } from '../src/fetch.mjs';
import { checks } from '../corpus/checks.mjs';
import { describeDrift } from './lib/drift.mjs';
import { writeWhole } from '../src/write.mjs';

// Nothing written from a transaction that was never submitted. The chain
// helper's send-nothing mode invents accounts, sequence numbers and answers,
// and a fixture built from any of that would be this kit inventing the ledger
// it claims to read. The rehearsal is the only thing that mode is for.
if (process.env.READBACK_CAPTURE_DRY === '1') {
  console.error('capture: READBACK_CAPTURE_DRY is set, and nothing may be written'
    + ' from a transaction that was never submitted.');
  process.exit(2);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const FIXTURES = path.join(root, 'corpus', 'fixtures');

const only = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const quiet = process.argv.includes('--quiet');

const shapesDoc = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'shapes.json'), 'utf8'));
const sourcesDoc = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'sources.json'), 'utf8'));
const ep = endpoints(sourcesDoc.network);
const version = await decoderVersion();

await fs.mkdir(FIXTURES, { recursive: true });

const shapes = shapesDoc.shapes.filter((s) => only.length === 0 || only.includes(s.id));
const captured = [];
// Fixtures whose bytes came back different, with what differed.
const drifted = [];

const failed = [];

for (const shape of shapes) {
  const hashes = sourcesDoc.sources[shape.id] ?? [];
  try {
    const txs = [];
    for (const hash of hashes) {
      const raw = await transactionXdr(hash, ep);
      txs.push({
        hash,
        ledger: raw.ledger,
        successful: raw.successful,
        created_at: raw.created_at,
        raw,
        envelope: await decodeStdin('TransactionEnvelope', raw.envelope),
        result: await decodeStdin('TransactionResult', raw.result),
        meta: raw.meta ? await decodeStdin('TransactionMeta', raw.meta) : null,
      });
    }

    // Shapes that live in the ledger header rather than in a transaction get
    // the header of the ledger that closed their reference transaction.
    let ledger = null;
    if (shape.id === 'F6') {
      // This read F5's transaction, not F6's. F6 asks when the ledger holding
      // this transaction closed, and it was answered from the header of a
      // ledger five apart from the one its own stored transaction is in, so
      // the evidence link under the published answer pointed at a transaction
      // the answer is not about. The shape's own source is the only one that
      // can answer its own question.
      const ref = sourcesDoc.sources[shape.id]?.[0];
      const refTx = await transactionXdr(ref, ep);
      const head = await ledgerHeaderXdr(refTx.ledger, ep);
      ledger = {
        sequence: head.sequence,
        raw: head.header,
        header: await decodeStdin('LedgerHeaderHistoryEntry', head.header),
      };
    }

    const check = checks[shape.id];
    if (!check) throw new Error('no check defined for this shape');
    const verdict = check({ txs, ledger });

    const fixture = {
      shape: shape.id,
      name: shape.name,
      group: shape.group,
      basis: shape.basis,
      question: shape.question,
      network: sourcesDoc.network,
      captured_at: new Date().toISOString(),
      derived_by: version,
      truth: {
        answer: verdict.answer,
        evidence: verdict.evidence,
        located_at: shape.truth,
        // Set when the capture demonstrates part of a shape but not all of it.
        // Recorded rather than hidden, so the matrix can show it as partial.
        gap: verdict.gap ?? null,
      },
      transactions: txs.map((t) => ({
        hash: t.hash,
        ledger: t.ledger,
        successful: t.successful,
        created_at: t.created_at,
        meta_source: t.raw.meta_source,
        xdr: {
          envelope: t.raw.envelope,
          result: t.raw.result,
          meta: t.raw.meta,
          fee_meta: t.raw.fee_meta,
        },
      })),
      ledger_header: ledger ? { sequence: ledger.sequence, xdr: ledger.raw } : null,
    };

    // What changed, before overwriting it.
    //
    // A closed transaction's bytes do not change, so re-capturing should be a
    // no-op, and it is not: a handful of fixtures come back with different
    // meta, and not the same handful each time. What is known about it is
    // exactly this: the difference is inside the meta, the answer the
    // canonical decoder derives from those bytes in this same pass is
    // unchanged, and the corpus digest therefore moves while no graded answer
    // does. Reading further into the meta here would mean decoding it with a
    // subject's decoder, which is the one thing a corpus builder must not do.
    //
    // It was happening silently. A maintainer who re-captured got a corpus the
    // ledger record no longer names, and nothing said why. So the difference
    // is reported, and a difference anywhere outside the meta is reported
    // loudly, because that one would mean an answer had moved.
    const written = `${JSON.stringify(fixture, null, 2)}\n`;
    const at = path.join(FIXTURES, `${shape.id}.json`);
    const before = await fs.readFile(at, 'utf8').catch(() => null);
    if (before && before !== written) {
      const was = JSON.parse(before);
      // Meta comes from the RPC, which keeps about seven days. After that a
      // capture gets none, and writing that over the stored bytes would throw
      // away something no network can return.
      for (const t of was.transactions ?? []) {
        const now = fixture.transactions.find((x) => x.hash === t.hash);
        if (t.xdr?.meta && now && !now.xdr.meta) {
          throw new Error(`the network no longer serves meta for ${t.hash}; the stored bytes are kept`);
        }
      }
      const only = describeDrift(was, fixture);
      // Every capture writes a new timestamp, so that difference is the
      // expected one and saying so on 54 fixtures would bury the five that
      // matter.
      if (only !== 'the capture timestamp') drifted.push({ id: shape.id, only });
    }

    await writeWhole(at, written);
    captured.push(shape.id);
    if (!quiet) console.log(`  ok    ${shape.id.padEnd(3)} ${shape.name}`);
  } catch (e) {
    failed.push({ id: shape.id, reason: e.message });
    console.log(`  FAIL  ${shape.id.padEnd(3)} ${e.message}`);
  }
}

console.log(`\ncaptured ${captured.length} of ${shapes.length}`);

if (drifted.length) {
  const inMeta = drifted.filter((d) => d.only === 'the meta bytes');
  const elsewhere = drifted.filter((d) => d.only !== 'the meta bytes');
  if (inMeta.length) {
    console.log(`\n${inMeta.length} fixture${inMeta.length === 1 ? '' : 's'} came back with `
      + `different meta bytes: ${inMeta.map((d) => d.id).join(', ')}.`);
    console.log('The answer the canonical decoder derived from those bytes in this same pass is');
    console.log('unchanged, so nothing this kit grades has moved. The corpus digest has, and');
    console.log('with it the result hash, so the attestation no longer names this corpus until');
    console.log('you run `npm run attest` again. Which bytes moved is not read here: that would');
    console.log('take a decoder, and the corpus does not get its readings from a subject.');
  }
  if (elsewhere.length) {
    console.log(`\n${elsewhere.length} fixture${elsewhere.length === 1 ? '' : 's'} changed `
      + 'outside the meta:');
    for (const d of elsewhere) console.log(`  ${d.id}: ${d.only}`);
    console.log('A closed transaction does not change and an answer does not re-derive');
    console.log('differently, so this is either a different transaction or a different');
    console.log('question. Read the diff before committing it.');
  }
}
if (failed.length) {
  console.log(`failed ${failed.length}:`);
  for (const f of failed) console.log(`  ${f.id}: ${f.reason}`);
  process.exitCode = 1;
}
