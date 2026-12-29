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
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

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
export const HASH_FORMAT = 4;

/**
 * The run id for a result document and an adapter digest.
 *
 * @param {object} result    the result document, for its corpus and subjects
 * @param {string} adapters  the digest of the adapter sources
 */
export function runIdFor(result, adapters) {
  if (!Array.isArray(result?.subjects)) {
    throw new TypeError('this result document names no subjects, so it has no run id');
  }
  // Length-prefixed, for the reason resultHash is: joining these with newlines
  // let a field's own contents imitate the structure around it. A subject
  // whose version read `1\nsubject:b@2` produced the same id as two subjects
  // a@1 and b@2, so two different runs claimed one record on the ledger. The
  // same collision sat between a null version and the literal string
  // "unversioned" (the published run has horizon at version null), and between
  // a missing corpus digest and the literal string "undefined".
  //
  // A length cannot be imitated by the text it counts, so there is exactly one
  // way to read the encoding back. Absence is its own marker rather than a
  // stand-in word, so it can no longer collide with a value that spells that
  // word out.
  const field = (v) => {
    if (v === undefined || v === null) return '-:';
    const t = String(v);
    return `${t.length}:${t}`;
  };
  return createHash('sha256')
    .update([
      `corpus:${field(result.corpus_version)}`,
      `digest:${field(result.corpus_digest)}`,
      `network:${field(result.network)}`,
      `adapters:${field(adapters)}`,
      `hash-format:${field(HASH_FORMAT)}`,
      ...result.subjects.map((s) => `subject:${field(s?.id)}@${field(s?.version)}`),
    ].sort().join('\n'))
    .digest('hex');
}

/** The files each compiled reader is built from, by the folder it lives in. */
export const READER_SOURCES = {
  'readers/go': ['go.mod', 'go.sum', 'main.go'],
  'readers/ingest': ['go.mod', 'go.sum', 'main.go'],
  'readers/rust': ['Cargo.lock', 'Cargo.toml', 'src/main.rs'],
};

/**
 * A digest over named files, each name and each content behind its own length.
 *
 * Without the lengths, moving a file's text to the end of the one before it
 * left the digest where it was.
 */
export async function filesDigest(root, names) {
  const h = createHash('sha256');
  for (const name of [...names].sort()) {
    const bytes = await readFile(path.join(root, ...name.split('/')));
    h.update(`${Buffer.byteLength(name)}:${name}${bytes.length}:`);
    h.update(bytes);
  }
  return h.digest('hex');
}

/**
 * Every source that decides an answer, as one digest: the adapters, the
 * compiled readers with their lock files, and the code that puts the question,
 * reads the reply and grades it.
 *
 * This lived twice, in src/runner.mjs and generate/attest.mjs, which is the
 * thing the note at the top of this file says the project had already learned
 * not to do. Worse than the duplication was what both copies covered: the
 * JavaScript adapters in src/subjects/ and nothing else. Four of the six
 * readers are separate programs, and the answers they give come from their own
 * sources, so teaching readers/go a field it had never extracted changed the
 * measurement and left the digest, and with it the run id, exactly where it
 * was. The contract then held one id over two different results, which is the
 * collision the id exists to prevent -- the same shape as a result document
 * that did not hash to the value written inside it.
 *
 * Sources, not binaries. A binary differs by toolchain and machine; the source
 * is what says which program answered.
 *
 * @param {string} root  the repository root
 */
export async function adapterDigest(root) {
  const subjects = (await readdir(path.join(root, 'src', 'subjects')))
    .filter((f) => f.endsWith('.mjs')).map((f) => `src/subjects/${f}`);
  const readers = Object.entries(READER_SOURCES)
    .flatMap(([dir, files]) => files.map((f) => `${dir}/${f}`));
  return filesDigest(root, [
    ...subjects,
    ...readers,
    'adapters/wallet-backend/harness.go',
    'src/canonical.mjs',
    'src/external.mjs',
    'src/runner.mjs',
    'src/strkey.mjs',
    'src/validate.mjs',
    'src/verdict.mjs',
    'src/xdrpath.mjs',
  ]);
}
