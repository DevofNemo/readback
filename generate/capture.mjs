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

    await fs.writeFile(
      path.join(FIXTURES, `${shape.id}.json`),
      `${JSON.stringify(fixture, null, 2)}\n`);
    captured.push(shape.id);
    if (!quiet) console.log(`  ok    ${shape.id.padEnd(3)} ${shape.name}`);
  } catch (e) {
    failed.push({ id: shape.id, reason: e.message });
    console.log(`  FAIL  ${shape.id.padEnd(3)} ${e.message}`);
  }
}

console.log(`\ncaptured ${captured.length} of ${shapes.length}`);
if (failed.length) {
  console.log(`failed ${failed.length}:`);
  for (const f of failed) console.log(`  ${f.id}: ${f.reason}`);
  process.exitCode = 1;
}
