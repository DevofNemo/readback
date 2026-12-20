// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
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
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { hexDigest } from '../src/validate.mjs';
import { runIdFor } from '../src/runid.mjs';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

const CONTRACT = process.env.READBACK_ATTEST_CONTRACT
  ?? 'CD2JEREWXPUMFY47U6A5RJ3PW7GZCNSKW222BHB7ZCFDF4TL3FZSC5GN';
const NETWORK = process.env.READBACK_NETWORK ?? 'testnet';
// Writing needs a key that can sign. Reading needs neither a key nor permission,
// only an account that exists, because the read is simulated and never
// submitted. Keeping the two apart matters: a verifier who is told they need a
// signing key to check somebody else's claim will reasonably decline, and the
// claim then goes unchecked, which defeats the point of recording it.
const SOURCE = process.env.READBACK_ATTEST_SOURCE ?? null;
// Any account that exists on the network will do, because the read is
// simulated rather than submitted: no key, no signature, nothing spent. But
// "any" still means the reader has to have one, and a judge following the
// README from a fresh clone has none, so `npm run verify` , the one command
// offered for checking the record without an account, answered with an error
// and exit 2 while the page said the check needs no account. The address the
// record was written from is published in corpus/attestation.json for exactly
// this: it is a public address, already visible on chain in the transaction
// beside it, and it is guaranteed to exist because it paid for the write.
const RECORDED_READER = await (async () => {
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const a = JSON.parse(await fs.readFile(path.join(here, '..', 'corpus', 'attestation.json'), 'utf8'));
    return a.read_with ?? null;
  } catch { return null; }
})();
const READER = process.env.READBACK_ATTEST_READER ?? SOURCE ?? RECORDED_READER ?? null;

const args = process.argv.slice(2);

// What this tool takes, and nothing else. An unknown flag used to be accepted
// and dropped, so `--verify --dry-run` read as a plain verify and said nothing
// about the flag it ignored: the same silence that makes a wrong answer read
// like the right one.
const USAGE = `generate/attest.mjs - record a run's result hash on the ledger, or read it back

  node generate/attest.mjs                 record this run (needs READBACK_ATTEST_SOURCE)
  node generate/attest.mjs --verify        read the record back and compare, no key needed
  node generate/attest.mjs --holdings      what the contract holds, with no account at all
  node generate/attest.mjs <file>          work from a result file rather than this run

  --help                                   this text

READBACK_ATTEST_READER sets the address a read is simulated from; the one the
record was written with is used when it is unset.
`;

const KNOWN = ['--verify', '--holdings', '--help', '-h'];
const unknown = args.filter((a) => a.startsWith('-') && !KNOWN.includes(a));
if (unknown.length) {
  console.error(`attest: unknown option ${unknown.join(', ')}\n`);
  process.stderr.write(USAGE);
  process.exit(2);
}
if (args.includes('--help') || args.includes('-h')) {
  process.stdout.write(USAGE);
  process.exit(0);
}

const given = args.find((a) => !a.startsWith('-')) ?? null;
const verifyOnly = args.includes('--verify');

/**
 * The run to attest or to check.
 *
 * out/result.json is a run you performed and is not in the repository, so a
 * fresh clone has none. docs/result.json is the run whose figures were
 * published, which is the one a sceptic actually wants to check, and it is
 * labelled as somebody else's claim rather than silently treated as your own
 * measurement. Reading neither used to end in a bare ENOENT stack trace, which
 * told a first-time user nothing about what to run.
 */
async function loadResult() {
  const candidates = given
    ? [{ path: given, origin: 'the file you named' }]
    : [
      { path: path.join(root, 'out', 'result.json'), origin: 'your own latest run' },
      { path: path.join(root, 'docs', 'result.json'), origin: "this repository's published run" },
    ];
  for (const candidate of candidates) {
    try {
      return { ...candidate, doc: JSON.parse(await fs.readFile(candidate.path, 'utf8')) };
    } catch (e) {
      if (e.code !== 'ENOENT') {
        console.error(`${candidate.path} could not be read: ${e.message}`);
        process.exit(1);
      }
    }
  }
  console.error('no result to work from.');
  console.error('  node src/cli.mjs run && node src/cli.mjs report   measure, then write out/result.json');
  console.error('  node generate/attest.mjs <file>                   or name a result file');
  process.exit(1);
}

const loaded = await loadResult();
const resultPath = loaded.path;
const result = loaded.doc;
if (loaded.origin !== 'your own latest run') {
  console.log(`reading ${loaded.origin}: ${path.relative(root, resultPath)}`);
  if (loaded.origin !== 'the file you named') {
    console.log('this is a published figure, not a measurement you took. To check it against your');
    console.log('own run instead: node src/cli.mjs run && node src/cli.mjs report');
  }
}
if (!result.result_hash) {
  console.error('this result carries no result_hash; run `readback report` first');
  process.exit(1);
}
try {
  // These two become command-line arguments. A hand-edited result file whose
  // hash reads --help should stop here rather than reach the CLI.
  hexDigest(result.result_hash, 'result_hash');
} catch (e) {
  console.error(e.message);
  process.exit(1);
}

/**
 * The run id names which corpus ran against which software, and nothing about
 * when. Two runs of the same corpus against the same versions share an id, so
 * a second attempt to record a different hash for them is a contradiction the
 * contract rejects rather than a new entry.
 */
/**
 * A digest of the adapters themselves.
 *
 * The run id used to cover the corpus, the network and each subject's version,
 * which reads as a complete description of a measurement and is not one. The
 * adapter is part of the instrument: the same corpus against the same Horizon
 * build gives different answers depending on which endpoints the adapter reads.
 *
 * That is not hypothetical. On 15 December three findings against Horizon were
 * withdrawn because the adapter had read the operations endpoint and not the
 * effects endpoint. The corpus had not changed and no subject version had
 * changed, so the corrected run produced a different result hash under an
 * identical run id, and the contract refused to overwrite the record, which is
 * exactly what it should do. The gap was in the id, not in the contract.
 */
async function adapterDigest() {
  const dir = path.join(root, 'src', 'subjects');
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.mjs')).sort();
  const h = createHash('sha256');
  for (const file of files) {
    h.update(file);
    h.update(await fs.readFile(path.join(dir, file)));
  }
  return h.digest('hex').slice(0, 16);
}

const adapters = await adapterDigest();

const runId = runIdFor(result, adapters);

hexDigest(runId, 'run id');
console.log(`run id       ${runId}`);
console.log(`adapters     ${adapters}`);
console.log(`result hash  ${result.result_hash}`);
console.log(`contract     ${CONTRACT}`);
console.log(`network      ${NETWORK}`);

async function stellar(argv, input) {
  // execFile has no `input` option: passing one is accepted and ignored, and
  // the child then waits on a stdin nobody closes. Anything that feeds the
  // decoder goes through spawn.
  if (input !== undefined) {
    return new Promise((resolve, reject) => {
      const child = spawn('stellar', argv, { stdio: ['pipe', 'pipe', 'pipe'] });
      let out = ''; let err = '';
      child.stdout.on('data', (c) => { out += c; });
      child.stderr.on('data', (c) => { err += c; });
      child.on('error', reject);
      child.on('close', (code) => (code === 0
        ? resolve((out || err).trim())
        : reject(new Error(`stellar exited ${code}: ${err.trim().split('\n').pop() ?? ''}`))));
      child.stdin.end(input);
    });
  }
  const { stdout, stderr } = await run('stellar', argv, { maxBuffer: 16 * 1024 * 1024 });
  return (stdout || stderr).trim();
}

/**
 * Read the record for this run id.
 *
 * Returns { found, record } or { error }. Conflating "the contract holds no
 * record" with "the question could not be asked" would let a failed lookup
 * print a confident absence, which is the exact failure mode this whole project
 * is about.
 */
/**
 * Find the transaction that carried a record, so the page can link to it.
 *
 * The CLI prints the contract's return value rather than the transaction hash,
 * so this asks the network instead: the newest transaction by the signing
 * account that invoked this contract is the one just sent. It is a lookup, not
 * a proof. The proof is that the contract refuses to overwrite a run id, and
 * reading the record back needs no key at all.
 */
/**
 * Write what the ledger holds to corpus/attestation.json, which the published
 * page reads.
 *
 * Until this existed, nothing wrote that file: it had been written by hand, so
 * a later run could change the result hash and leave the page quoting a record
 * for a report that no longer existed, with every check still passing. A
 * project whose argument is that a page should not be able to drift from its
 * repository has no business leaving that gap in its own attestation.
 */
async function writeRecordFile(runId, resultHash, { keepTransaction = false } = {}) {
  // On the already-recorded path there is no new transaction to find, because
  // this run wrote nothing to the ledger. Looking one up there put the
  // account's newest activity into the record: a capture, a friendbot funding,
  // a second contract, any of them dated after the write that actually carries
  // this run. The transaction that recorded a run is a fact about that write,
  // so it is carried forward with the rest of the deployment, not re-derived.
  const located = keepTransaction ? await previousTransaction() : await locate();
  // What the previous record said about the contract itself, as opposed to the
  // run. The code hash, its byte count and the toolchain that produced it
  // describe the deployment, which a new run does not change, and nothing in
  // the project writes them: they were put in by hand when the contract was
  // first deployed. Rewriting this file dropped them, and the check that holds
  // the deployed code to this repository then had nothing to hold it to. They
  // are carried forward while the contract is the same one, and dropped when
  // it is not, which is when that check should be demanding them again.
  let carried = {};
  try {
    const was = JSON.parse(
      await fs.readFile(path.join(root, 'corpus', 'attestation.json'), 'utf8'));
    if (was.contract === CONTRACT) {
      for (const key of ['code_hash', 'code_bytes', 'built_with']) {
        if (was[key] !== undefined) carried[key] = was[key];
      }
    }
  } catch { /* no record yet, so there is nothing to carry */ }
  // The public address the write was signed from, if this run did the writing.
  let readWith = null;
  try {
    if (SOURCE) readWith = (await stellar(['keys', 'address', SOURCE])).trim();
  } catch { /* an address we cannot ask for is simply not published */ }
  await fs.writeFile(
    path.join(root, 'corpus', 'attestation.json'),
    `${JSON.stringify({
      contract: CONTRACT,
      network: NETWORK,
      run_id: runId,
      result_hash: resultHash,
      adapters: adapters,
      transaction: located.transaction ?? null,
      ledger: located.ledger ?? null,
      closed_at: located.closed_at ?? null,
      // The address this was written from, published so that --verify has
      // one to read with on a clone that has no account of its own. It is
      // public, it is already on chain in the transaction above, and it is
      // certain to exist because it paid for that transaction. No key is
      // involved: the read is simulated, never submitted.
      read_with: readWith,
      ...carried,
    }, null, 2)}\n`,
  );
  console.log(located.transaction
    ? `wrote corpus/attestation.json, naming transaction ${located.transaction}`
    : 'wrote corpus/attestation.json, but without a transaction hash: '
      + `${located.why}. The page will show the record without a link to it.`);
}

async function locate() {
  const base = NETWORK === 'testnet'
    ? 'https://horizon-testnet.stellar.org'
    : 'https://horizon.stellar.org';
  try {
    const who = (await stellar(['keys', 'address', SOURCE])).trim();
    const res = await fetch(`${base}/accounts/${who}/transactions?order=desc&limit=10`);
    if (!res.ok) return { why: `Horizon answered ${res.status}` };
    const body = await res.json();
    for (const tx of body._embedded?.records ?? []) {
      if (!tx.successful) continue;
      // This used to return here, on the newest successful transaction of the
      // signing account and nothing else, while the comment above it said it
      // found the newest one "that invoked this contract". The same account
      // funds captures and deploys contracts, so any other activity by it
      // between a run and a re-attest put an unrelated transaction into
      // corpus/attestation.json, and the page publishes that hash with a
      // Horizon link beside the words "that is what tells an original from a
      // copy". A link to the wrong transaction is worse than no link: it
      // invites a reader to check, and what they find will not be the record.
      if (!(await invokesContract(base, tx.hash))) continue;
      return {
        transaction: tx.hash,
        ledger: tx.ledger,
        closed_at: tx.created_at,
      };
    }
    return {
      why: `no recent transaction by the signing account invoked ${CONTRACT.slice(0, 12)}…`,
    };
  } catch (e) {
    return { why: `the lookup failed: ${e.message}` };
  }
}

/**
 * The transaction the existing record already names, for a rewrite that is not
 * recording anything new. Absent when there is no record to carry it from,
 * which the page renders as a record without a link rather than a wrong link.
 */
async function previousTransaction() {
  try {
    const was = JSON.parse(
      await fs.readFile(path.join(root, 'corpus', 'attestation.json'), 'utf8'));
    if (was.contract === CONTRACT && was.transaction) {
      return {
        transaction: was.transaction,
        ledger: was.ledger ?? null,
        closed_at: was.closed_at ?? null,
      };
    }
  } catch { /* no record yet */ }
  return { why: 'this run recorded nothing, and no earlier record names a transaction' };
}

/**
 * Whether one transaction invoked the attestation contract.
 *
 * Horizon's invoke_host_function record leaves its `address` field empty, so
 * the contract is read out of the first parameter, which is the contract
 * address as an ScVal. Decoded by the Stellar CLI rather than unpacked here,
 * for the same reason as everywhere else in this project.
 */
async function invokesContract(base, hash) {
  const res = await fetch(`${base}/transactions/${hash}/operations?limit=200`);
  if (!res.ok) return false;
  const ops = (await res.json())._embedded?.records ?? [];
  for (const op of ops) {
    if (op.type !== 'invoke_host_function') continue;
    for (const p of op.parameters ?? []) {
      if (p.type !== 'Address') continue;
      try {
        const decoded = JSON.parse(await stellar(
          ['xdr', 'decode', '--type', 'ScVal', '--output', 'json'], p.value));
        if (decoded?.address === CONTRACT) return true;
      } catch { /* a parameter this cannot read is not a match */ }
    }
  }
  return false;
}

async function read() {
  if (!READER) {
    return {
      error: 'no account to read with. A read is simulated, not submitted, so any account '
        + 'that exists on the network will do and no key is needed: export '
        + 'READBACK_ATTEST_READER to a public address (G...). Use --holdings to ask what the '
        + 'contract holds without an account at all.',
    };
  }
  let out;
  try {
    out = await stellar([
      'contract', 'invoke', '--id', CONTRACT, '--network', NETWORK,
      '--source-account', READER, '--send', 'no',
      '--', 'get', '--run_id', runId,
    ]);
  } catch (e) {
    const detail = String(e.stderr ?? e.message ?? e).trim().split('\n').pop() ?? '';
    // The contract answers NotFound with its own error code, which is an
    // answer. Anything else is a failure to ask.
    if (/#2\b|NotFound/i.test(detail)) return { found: false };
    return { error: detail.slice(0, 240) };
  }
  const match = out.match(/\{[\s\S]*\}/);
  // Not `found: false`. The catch above is careful that a failure to ask is
  // never reported as an absence, and this line undid it: output with no braces
  // in it, from a changed format or a plain success line, printed "the contract
  // holds no record under this run id" and exited 1. That is a confident
  // absence from a lookup that did not fail, which is the failure this whole
  // project is about, in the command that checks the project's own claim.
  if (!match) {
    return {
      error: 'the contract answered something this could not read as a record: '
        + `${out.slice(0, 160) || '(nothing)'}`,
    };
  }
  try {
    return { found: true, record: JSON.parse(match[0]) };
  } catch {
    return { error: `the contract answered something unreadable: ${out.slice(0, 160)}` };
  }
}

/**
 * What the contract holds, read straight out of its persistent storage.
 *
 * This needs no account and no key at all, which makes it the one check a
 * sceptic can run with nothing but the Stellar CLI. It is weaker than the keyed
 * lookup on purpose: it can say that the contract holds an entry carrying this
 * result hash, and it cannot say that the entry sits under this run id. Both
 * facts are reported as what they are rather than merged into one claim.
 */
/**
 * What can be read from the contract with no account at all.
 *
 * Less than this command used to claim. It reported how many records the
 * contract holds and whether one carried a given result hash, by listing the
 * contract's persistent entries. That listing returns the contract instance and
 * nothing else: the records sit under keys this read cannot name, and the
 * Stellar CLI cannot enumerate a contract's storage without them. So the old
 * command reported zero records every time and exited non-zero, which reads as
 * "nothing is attested" while the record is there and --verify finds it.
 *
 * What is true, and what this reports now: the contract is deployed, with the
 * code hash and ledger anyone can check. Whether a particular run is recorded
 * is a question the contract answers itself, through --verify, which needs a
 * public address and no key.
 */
async function holdings() {
  try {
    const out = await stellar([
      'contract', 'read', '--id', CONTRACT, '--network', NETWORK,
      '--durability', 'persistent',
    ]);
    const lines = out.split('\n').map((l) => l.trim()).filter(Boolean);
    const instance = lines.find((l) => l.startsWith('LedgerKeyContractInstance'));
    return { exists: Boolean(instance), instance: instance ?? null };
  } catch (e) {
    return { error: String(e.stderr ?? e.message ?? e).trim().split('\n').pop()?.slice(0, 240) };
  }
}

if (args.includes('--holdings')) {
  const h = await holdings();
  if (h.error) {
    console.log(`\ncould not read the contract: ${h.error}`);
    console.log('this says nothing about whether the run is attested.');
    process.exit(2);
  }
  if (!h.exists) {
    console.log(`\nno contract instance at ${CONTRACT} on ${NETWORK}.`);
    process.exit(1);
  }
  console.log(`\ncontract instance  ${h.instance}`);
  console.log('');
  console.log('That is the whole of what can be read here without an account: the contract is');
  console.log('deployed, with that code hash, at that ledger. Its records sit under keys this');
  console.log('read cannot name, and the CLI cannot list a contract\'s storage without them.');
  console.log('');
  console.log('To ask whether this run is recorded, use --verify with any public address:');
  console.log('  READBACK_ATTEST_READER=G... node generate/attest.mjs --verify');
  console.log('The read is simulated, not submitted, so no key and no signature are involved.');
  process.exit(0);
}

if (verifyOnly) {
  const answer = await read();
  if (answer.error) {
    console.log(`\ncould not ask the contract: ${answer.error}`);
    console.log('this says nothing about whether the run is attested.');
    process.exitCode = 2;
  } else if (!answer.found) {
    console.log('\nnot attested: the contract holds no record under this run id');
    process.exitCode = 1;
  } else {
    const stored = answer.record;
    const matches = String(stored.result_hash) === result.result_hash;
    console.log(`\nstored hash  ${stored.result_hash}`);
    // The contract stores a Unix timestamp, which is what the ledger gave it.
    // Printed on its own it tells a reader checking this nothing they can act
    // on, so the date it stands for is printed beside it.
    const when = new Date(Number(stored.recorded_at) * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
    console.log(`recorded at  ${stored.recorded_at}  (${when})`);
    console.log(matches
      ? 'the report matches what the ledger recorded'
      : 'MISMATCH: the report does not match what the ledger recorded');
    if (!matches) process.exitCode = 1;
  }
  process.exit();
}

if (!SOURCE) {
  console.error('\nset READBACK_ATTEST_SOURCE to the key that should sign this record.');
  console.error('nothing was written. To check an existing record instead, which needs no key,');
  console.error('run with --verify and a reader address, or --holdings with nothing at all.');
  process.exit(1);
}

const existing = await read();
if (existing.error) {
  console.error(`\ncould not ask the contract before writing: ${existing.error}`);
  console.error('nothing was written, because overwriting is refused and a blind write would fail.');
  process.exit(2);
}
if (existing.found) {
  const stored = existing.record;
  console.log(`\nthis run id is already recorded, as ${stored.result_hash}`);
  const matches = String(stored.result_hash) === result.result_hash;
  console.log(matches
    ? 'it matches this report, so there is nothing to write to the ledger'
    : 'it does NOT match this report, and the contract will refuse to overwrite it');
  // Nothing goes to the ledger, but the page's copy of the record may still be
  // out of date with a run that was recorded earlier in the same session.
  if (matches) await writeRecordFile(runId, result.result_hash, { keepTransaction: true });
  process.exit(matches ? 0 : 1);
}

const out = await stellar([
  'contract', 'invoke', '--id', CONTRACT, '--network', NETWORK,
  '--source-account', SOURCE,
  '--', 'record', '--run_id', runId, '--result_hash', result.result_hash,
]);
console.log(`\n${out}`);

const check = await read();
const confirmed = check.found && String(check.record.result_hash) === result.result_hash;
console.log(confirmed
  ? 'read back from the ledger and it matches'
  : `recorded, but the read back did not confirm it: ${check.error ?? 'no record found'}`);

if (!confirmed) process.exit(1);

await writeRecordFile(runId, result.result_hash);


