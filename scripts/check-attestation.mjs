#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Does the recorded attestation still name this repository's run?
//
// The record names a run id, and the run id is derived from the corpus digest,
// the network, a digest of every adapter in src/subjects/, and each subject's
// version string. That derivation is deliberate: a corrected run has to get a
// new id, because the contract refuses to overwrite a record and an identical
// id would make a correction unrecordable. The cost is that any commit which
// touches an adapter, or moves a pinned revision, retires the record.
//
// Nothing noticed when that happened. A commit changed one adapter and the
// pinned wallet-backend revision, the recorded run id stopped matching, and
// `npm run verify` returned "not attested: the contract holds no record under
// this run id" for every reader who tried the one command the README offers
// for checking the result without an account. The page did not catch it
// either: it compared only the result hash, which had not changed, so it went
// on presenting the record as covering the run.
//
// This computes the id the same way the attester does and compares it to the
// record. Run id, not result hash: the hash can be identical across a change
// that retires the record, which is exactly the case that shipped.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const read = async (p) => JSON.parse(await fs.readFile(path.join(root, p), 'utf8'));

let attestation;
try {
  attestation = await read('corpus/attestation.json');
} catch {
  console.log('no attestation is recorded, so there is nothing to go stale.');
  process.exit(0);
}

// The same result file the attester reads, and in the same order: a built run
// if there is one, the published one otherwise.
let result;
for (const candidate of ['out/result.json', 'docs/result.json']) {
  try { result = await read(candidate); break; } catch { /* next */ }
}
if (!result) {
  console.error('an attestation is recorded but no result file was found to check it against.');
  console.error('run `node src/cli.mjs run --json > out/result.json` first.');
  process.exit(1);
}

const dir = path.join(root, 'src', 'subjects');
const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.mjs')).sort();
const h = createHash('sha256');
for (const file of files) {
  h.update(file);
  h.update(await fs.readFile(path.join(dir, file)));
}
const adapters = h.digest('hex').slice(0, 16);

const runId = createHash('sha256')
  .update([
    `corpus:${result.corpus_version}`,
    `digest:${result.corpus_digest}`,
    `network:${result.network}`,
    `adapters:${adapters}`,
    ...result.subjects.map((s) => `subject:${s.id}@${s.version ?? 'unversioned'}`),
  ].sort().join('\n'))
  .digest('hex');

if (runId === attestation.run_id && adapters === attestation.adapters) {
  console.log(`the recorded attestation names this run (${runId.slice(0, 16)}…)`);
  process.exit(0);
}

console.error('the recorded attestation no longer names this run.');
console.error(`  recorded run id   ${attestation.run_id}`);
console.error(`  this run id       ${runId}`);
if (adapters !== attestation.adapters) {
  console.error(`  recorded adapters ${attestation.adapters}`);
  console.error(`  these adapters    ${adapters}`);
  console.error('  an adapter in src/subjects/, or a subject version such as the pinned');
  console.error('  wallet-backend revision, has changed since the record was written.');
}
console.error('');
console.error('`npm run verify` will report this run as not attested, which is true and is');
console.error('the point. Record the current run with:');
console.error('');
console.error('  READBACK_ATTEST_SOURCE=<key> node generate/attest.mjs');
console.error('');
console.error('Publishing with a stale record would leave the one command the README offers');
console.error('for keyless verification failing for every reader who runs it.');
process.exit(1);
