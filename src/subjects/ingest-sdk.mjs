// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Subject: the ingestion layer the ecosystem's pipelines are built on.
//
// Every other subject in this kit decodes XDR and reports what the bytes say.
// This one reports what github.com/stellar/go-stellar-sdk/ingest derives from
// them: ledger entry changes paired into befores and afters, contract events,
// fees actually charged, and the token transfer events that answer who paid
// whom what. It is the layer wallet-backend, stellar-etl and most of the
// ecosystem's own indexers call, which makes a defect in it a defect in all of
// them at once.
//
// Having it changes what a finding against the REST API means. Before, a
// disagreement was this kit's reading against Horizon's. Now three of the four
// findings can be put a different way: the same organisation ships a library
// that answers the question and an API that does not, and the comparison is
// between two of its own surfaces rather than between ours and theirs.
//
// It is the nearest thing here to replaying the corpus into an indexer, and it
// is not that. A replay harness feeds ledgers to a running indexer and reads
// the rows it wrote; this feeds transactions to the library that indexer calls
// and reads what it returned. Narrower, and it needs no database, no service
// and no credentials, which is also why it runs in CI.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ask, requestFor, binaryExists } from '../external.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BINARY = process.env.READBACK_INGEST_BINARY
  ?? path.join(root, 'readers', 'ingest', 'readback-ingest');

export default {
  id: 'ingest-sdk',
  // Its own class. Grouping it with the decoders would put a derived answer
  // beside a decoded one and let the cross-decoder agreement section claim an
  // agreement between things that are not reading the same thing.
  subject_class: 'pipeline',
  describe: 'github.com/stellar/go-stellar-sdk/ingest, the layer indexers build on',
  version: 'go-stellar-sdk v0.9.0 ingest + token_transfer',

  async available() {
    if (await binaryExists(BINARY)) return true;
    return {
      reason: 'readers/ingest is not built; run `npm run build:readers` or `go build` in '
        + 'readers/ingest',
    };
  },

  async answer(shape, fixture) {
    return ask(BINARY, requestFor(shape, fixture));
  },
};
