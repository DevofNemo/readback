// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// What identifies a run, in one place.
//
// The run id is the key an attestation is stored under, and the contract
// refuses to overwrite a key it already holds. So two things have to agree
// about how it is derived: the script that writes an attestation and the check
// that asks whether the recorded one still names this run. They each had their
// own copy of the formula, and the day one of them gained a term the other did
// not, the check reported the recorded attestation as stale for a run that was
// in fact the same one, and the advice it printed was to re-attest, which the
// contract would have refused.
//
// A thing written twice is a thing that drifts, and this repository has now
// learned that about its page heads, its arm parser and its run id. One copy.

import { createHash } from 'node:crypto';

/**
 * The version of the result-hash format this id belongs to.
 *
 * The id says what was measured and the hash says what came out, so the id has
 * to carry the hash's own format as well. Widening the hash to cover the figure
 * a reader got wrong, the transaction a finding points at and whether it has
 * been disclosed changed what the hash means without changing anything the id
 * was derived from, and the contract was then asked to hold a hash of the new
 * meaning under the id of the old run. It refused, correctly. Anyone comparing
 * the two would have been comparing two different claims.
 */
export const HASH_FORMAT = 2;

/**
 * The run id for a result document and an adapter digest.
 *
 * @param {object} result    the result document, for its corpus and subjects
 * @param {string} adapters  the digest of the adapter sources
 */
export function runIdFor(result, adapters) {
  return createHash('sha256')
    .update([
      `corpus:${result.corpus_version}`,
      `digest:${result.corpus_digest}`,
      `network:${result.network}`,
      `adapters:${adapters}`,
      `hash-format:${HASH_FORMAT}`,
      ...result.subjects.map((s) => `subject:${s.id}@${s.version ?? 'unversioned'}`),
    ].sort().join('\n'))
    .digest('hex');
}
