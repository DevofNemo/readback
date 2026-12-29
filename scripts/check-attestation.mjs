#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Does the recorded attestation still name this repository's run?
//
// The record names a run id, derived from the corpus digest, the network, a
// digest of every reader source and each subject's version. A corrected run has
// to get a new id, because the contract refuses to overwrite a record, so any
// commit that touches a reader retires the record. The run id is compared and
// not only the result hash, which can stay the same across such a change.
//
// It also holds the record to the signed transaction kept beside it, so the
// contract, the transaction, the ledger and the close time are read out of
// bytes rather than taken from the file that states them.
//
// --require fails when there is no record or no kept transaction. A record that
// is there and does not parse fails either way.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runIdFor, adapterDigest } from '../src/runid.mjs';
import { EVIDENCE, evidenceProblems } from '../generate/lib/evidence.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const required = process.argv.includes('--require');

const read = async (p) => JSON.parse(await fs.readFile(path.join(root, p), 'utf8'));

/** A committed document, or null when there is none. Anything else unreadable stops here. */
async function optional(p) {
  try { return await read(p); } catch (e) {
    if (e.code === 'ENOENT') return null;
    console.error(`${p} could not be read: ${e.message}`);
    process.exit(1);
  }
}

const attestation = await optional('corpus/attestation.json');
if (!attestation) {
  console.log('no attestation is recorded, so there is nothing to go stale.');
  process.exit(required ? 1 : 0);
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

const adapters = await adapterDigest(root);

const runId = runIdFor(result, adapters);

const problems = [];
if (attestation.network !== result.network) {
  problems.push(`it names the network ${attestation.network} and the run was on ${result.network}`);
}
const evidence = await optional(EVIDENCE);
if (evidence) problems.push(...evidenceProblems(evidence, attestation));
else if (required) problems.push(`${EVIDENCE} is missing, so the transaction cannot be checked`);

if (runId === attestation.run_id && adapters === attestation.adapters) {
  // A run that could not reach a service hashes differently and says nothing
  // about the record.
  const complete = !(result.cells ?? []).some((c) => c.verdict === 'unmeasured');
  if (complete && attestation.result_hash !== result.result_hash) {
    problems.push(`it holds ${attestation.result_hash} and this run hashes to ${result.result_hash}`);
  }
  if (problems.length) {
    console.error('corpus/attestation.json does not hold up:');
    for (const p of problems) console.error(`  ${p}`);
    console.error('If the transaction beside it is an older one, replace it with');
    console.error('  node generate/attest.mjs --save-evidence');
    process.exit(1);
  }
  console.log(`the recorded attestation names this run (${runId.slice(0, 16)}\u2026)`);
  if (evidence) console.log('and the signed transaction kept beside it says the same');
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
