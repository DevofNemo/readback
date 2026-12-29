// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback

import { decodeStdin } from '../../src/canonical.mjs';

/**
 * What a shape's own check is given: every stored blob of a fixture, decoded by
 * the canonical decoder, in the form capture hands it over.
 */
export async function contextOf(fixture) {
  const txs = [];
  for (const t of fixture.transactions) {
    txs.push({
      hash: t.hash,
      ledger: t.ledger,
      successful: t.successful,
      created_at: t.created_at,
      raw: { ...t.xdr, meta_source: t.meta_source },
      envelope: await decodeStdin('TransactionEnvelope', t.xdr.envelope),
      result: await decodeStdin('TransactionResult', t.xdr.result),
      meta: t.xdr.meta ? await decodeStdin('TransactionMeta', t.xdr.meta) : null,
    });
  }
  const head = fixture.ledger_header;
  const ledger = head ? {
    sequence: head.sequence,
    raw: head.xdr,
    header: await decodeStdin('LedgerHeaderHistoryEntry', head.xdr),
  } : null;
  return { txs, ledger };
}
