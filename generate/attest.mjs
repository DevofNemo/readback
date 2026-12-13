// Recording a run on the ledger.
//
// A conformance claim that lives only on a web page can be edited after the
// fact. This writes the run's result hash into a contract, keyed by a run id,
// and the contract refuses to overwrite a run id it already holds. So a
// published result either matches what the ledger recorded at the time or it
// does not, and anyone can check which.
//
// What is stored is a hash, not the findings. The report stays off-chain, and
// the ledger only answers the question of whether it has been changed since.
//
// This step is deliberately separate from running the kit, and needs a key.
// Nothing here runs unless asked.

import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

const CONTRACT = process.env.READBACK_ATTEST_CONTRACT
  ?? 'CD2JEREWXPUMFY47U6A5RJ3PW7GZCNSKW222BHB7ZCFDF4TL3FZSC5GN';
const NETWORK = process.env.READBACK_NETWORK ?? 'testnet';
const SOURCE = process.env.READBACK_ATTEST_SOURCE ?? null;

const args = process.argv.slice(2);
const resultPath = args.find((a) => !a.startsWith('-')) ?? path.join(root, 'out', 'result.json');
const verifyOnly = args.includes('--verify');

const result = JSON.parse(await fs.readFile(resultPath, 'utf8'));
if (!result.result_hash) {
  console.error('this result carries no result_hash; run `readback report` first');
  process.exit(1);
}

/**
 * The run id names which corpus ran against which software, and nothing about
 * when. Two runs of the same corpus against the same versions share an id, so
 * a second attempt to record a different hash for them is a contradiction the
 * contract rejects rather than a new entry.
 */
const runId = createHash('sha256')
  .update([
    `corpus:${result.corpus_version}`,
    `digest:${result.corpus_digest}`,
    `network:${result.network}`,
    ...result.subjects.map((s) => `subject:${s.id}@${s.version ?? 'unversioned'}`),
  ].sort().join('\n'))
  .digest('hex');

console.log(`run id       ${runId}`);
console.log(`result hash  ${result.result_hash}`);
console.log(`contract     ${CONTRACT}`);
console.log(`network      ${NETWORK}`);

async function stellar(argv) {
  const { stdout, stderr } = await run('stellar', argv, { maxBuffer: 16 * 1024 * 1024 });
  return (stdout || stderr).trim();
}

async function read() {
  try {
    const out = await stellar([
      'contract', 'invoke', '--id', CONTRACT, '--network', NETWORK,
      '--source-account', SOURCE ?? 'default', '--send', 'no',
      '--', 'get', '--run_id', runId,
    ]);
    const match = out.match(/\{[\s\S]*\}/);
    return match ? JSON.parse(match[0]) : null;
  } catch {
    return null;
  }
}

if (verifyOnly) {
  const stored = await read();
  if (!stored) {
    console.log('\nnot attested: the contract holds no record under this run id');
    process.exitCode = 1;
  } else {
    const matches = String(stored.result_hash) === result.result_hash;
    console.log(`\nstored hash  ${stored.result_hash}`);
    console.log(`recorded at  ${stored.recorded_at}`);
    console.log(matches
      ? 'the report matches what the ledger recorded'
      : 'MISMATCH: the report does not match what the ledger recorded');
    if (!matches) process.exitCode = 1;
  }
  process.exit();
}

if (!SOURCE) {
  console.error('\nset READBACK_ATTEST_SOURCE to the key that should sign this record.');
  console.error('nothing was written.');
  process.exit(1);
}

const existing = await read();
if (existing) {
  console.log(`\nthis run id is already recorded, as ${existing.result_hash}`);
  console.log(String(existing.result_hash) === result.result_hash
    ? 'it matches this report, so there is nothing to write'
    : 'it does NOT match this report, and the contract will refuse to overwrite it');
  process.exit(String(existing.result_hash) === result.result_hash ? 0 : 1);
}

const out = await stellar([
  'contract', 'invoke', '--id', CONTRACT, '--network', NETWORK,
  '--source-account', SOURCE,
  '--', 'record', '--run_id', runId, '--result_hash', result.result_hash,
]);
console.log(`\n${out}`);

const stored = await read();
console.log(stored && String(stored.result_hash) === result.result_hash
  ? 'read back from the ledger and it matches'
  : 'recorded, but the read back did not match; check the contract');
