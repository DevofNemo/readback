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
import { fileURLToPath } from 'node:url';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { hexDigest } from '../src/validate.mjs';
import { runIdFor, adapterDigest } from '../src/runid.mjs';
import { xdr, StrKey } from '@stellar/stellar-sdk';
import { resultHash, tallyOf, measurementSplit } from '../src/runner.mjs';
import { VERDICTS } from '../src/verdict.mjs';
import { writeJson } from '../src/write.mjs';
import { getJson } from './lib/http.mjs';
import {
  EVIDENCE, HORIZON as HORIZONS, evidenceProblems, fetchEvidence, networkState, readAttestation,
} from './lib/evidence.mjs';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

const PUBLISHED_CONTRACT = 'CD2JEREWXPUMFY47U6A5RJ3PW7GZCNSKW222BHB7ZCFDF4TL3FZSC5GN';
const CONTRACT = process.env.READBACK_ATTEST_CONTRACT ?? PUBLISHED_CONTRACT;
const NETWORK = process.env.READBACK_NETWORK ?? 'testnet';
const HORIZON = process.env.READBACK_HORIZON?.replace(/\/+$/, '') || HORIZONS[NETWORK];
// Writing needs a key that can sign. Reading needs neither a key nor permission,
// only an account that exists, because the read is simulated and never
// submitted. Keeping the two apart matters: a verifier who is told they need a
// signing key to check somebody else's claim will reasonably decline, and the
// claim then goes unchecked, which defeats the point of recording it.
const SOURCE = process.env.READBACK_ATTEST_SOURCE ?? null;

// This value is handed to the Stellar CLI as a command-line argument, and
// argv is world-readable on every platform this runs on (/proc/<pid>/cmdline,
// `ps -eo args`). That is fine for an identity name, which is what README
// documents and what the CLI resolves against its own key store. It is not
// fine for a raw seed, which the CLI also accepts in the same position, so the
// documented safe path and the unsafe one looked identical to anyone setting
// the variable.
//
// A seed is refused rather than used, because by the time it has been passed
// once it has already been exposed.
if (SOURCE && /^S[A-Z2-7]{55}$/.test(SOURCE.trim())) {
  console.error('READBACK_ATTEST_SOURCE holds a raw secret seed.');
  console.error('');
  console.error('This value is passed to the Stellar CLI on its command line, where any other');
  console.error('process on this machine can read it, and it can reach a release log. Nothing');
  console.error('has been done with it.');
  console.error('');
  console.error('Add the key to the CLI\'s own store and name it here instead:');
  console.error('  stellar keys add <name>');
  console.error('  READBACK_ATTEST_SOURCE=<name> node generate/attest.mjs out/result.json');
  process.exit(1);
}
// Any account that exists on the network will do, because the read is simulated
// and nothing is signed or spent. A fresh clone has none, so the address the
// record was written from is published in corpus/attestation.json: it is public,
// and it exists, because it paid for the write.
const readCorpus = async (file) => {
  try { return JSON.parse(await fs.readFile(path.join(root, file), 'utf8')); } catch { return null; }
};
const RECORDED = await readCorpus('corpus/attestation.json');
const READER = process.env.READBACK_ATTEST_READER ?? SOURCE ?? RECORDED?.read_with ?? null;

const args = process.argv.slice(2);

// What this tool takes, and nothing else. An unknown flag used to be accepted
// and dropped, so `--verify --dry-run` read as a plain verify and said nothing
// about the flag it ignored: the same silence that makes a wrong answer read
// like the right one.
const USAGE = `generate/attest.mjs - record a run's result hash on the ledger, or read it back

  node generate/attest.mjs                 record this run (needs READBACK_ATTEST_SOURCE)
  node generate/attest.mjs --verify        read the record back and compare, no key needed
  node generate/attest.mjs --verify --offline
                                           compare with the signed transaction kept in corpus/
  node generate/attest.mjs --save-evidence keep that transaction, no key needed
  node generate/attest.mjs --holdings      what the contract holds, with no account at all
  node generate/attest.mjs --extend [N]    pay rent on the record for N ledgers, so it does not expire
  node generate/attest.mjs <file>          work from a result file rather than this run

  --help                                   this text

READBACK_ATTEST_READER sets the address a read is simulated from; the one the
record was written with is used when it is unset.
`;

const KNOWN = ['--verify', '--offline', '--holdings', '--extend', '--save-evidence', '--help', '-h'];
const extendAt = args.indexOf('--extend');
// The ledger count after --extend is its argument, not a file to read.
const positionalSkip = extendAt >= 0 ? extendAt + 1 : -1;
const unknown = args.filter((a, i) => a.startsWith('-') && !KNOWN.includes(a) && i !== positionalSkip);
if (unknown.length) {
  console.error(`attest: unknown option ${unknown.join(', ')}\n`);
  process.stderr.write(USAGE);
  process.exit(2);
}
if (args.includes('--help') || args.includes('-h')) {
  process.stdout.write(USAGE);
  process.exit(0);
}

if (args.includes('--offline') && !args.includes('--verify')) {
  console.error('attest: --offline goes with --verify');
  process.exit(2);
}
// The published contract is on testnet and nowhere else.
if (NETWORK !== 'testnet' && CONTRACT === PUBLISHED_CONTRACT) {
  console.error(`attest: the published contract is on testnet, not on ${NETWORK}. To use another network,`);
  console.error('name one your Stellar CLI is configured for and set READBACK_ATTEST_CONTRACT too.');
  process.exit(2);
}

/** Keep the transaction the record names. Returns why it could not, or null. */
async function saveEvidence(record) {
  if (!record?.transaction) return 'corpus/attestation.json names no transaction';
  let evidence;
  try {
    evidence = await fetchEvidence(record.transaction, record.network, HORIZON);
  } catch (e) { return e.message; }
  const problems = evidenceProblems(evidence, record);
  if (problems.length) return problems.join('; ');
  await writeJson(path.join(root, EVIDENCE), evidence);
  return null;
}

if (args.includes('--save-evidence')) {
  const why = await saveEvidence(RECORDED);
  if (why) {
    console.error(`nothing was kept: ${why}`);
    process.exit(1);
  }
  console.log(`wrote ${EVIDENCE}, holding transaction ${RECORDED.transaction}`);
  process.exit(0);
}

const given = args.find((a, i) => !a.startsWith('-')
  && !(i === positionalSkip && /^\d+$/.test(a))) ?? null;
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
      const text = await fs.readFile(candidate.path, 'utf8');
      return { ...candidate, text, doc: JSON.parse(text) };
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
// A result measured over an incomplete corpus is not a result to record. The
// digest is null when a fixture is missing or unreadable, the run narrows the
// matrix without saying so, and the document still reports shape_count 54. A
// record on the ledger is supposed to bind figures to the corpus that produced
// them, and there is no such corpus here.
if (result.corpus_digest === null || result.corpus_digest === undefined) {
  console.error('this result was measured over an incomplete corpus, so it has no corpus digest');
  console.error('and nothing to bind a ledger record to. Rebuild the corpus and measure again:');
  console.error('  node generate/build.mjs --all');
  process.exit(1);
}

// The document's declared hash, recomputed from the figures the document
// actually holds.
//
// This was the hole the whole attestation sat over. Verification compared the
// string written in result.result_hash against the string on the ledger, and
// nothing anywhere recomputed the hash from result.cells. So a cell could be
// edited in a published result, the declared hash left alone, and `npm run
// verify` would print "the report matches what the ledger recorded" and exit 0.
// The record on the ledger established that a string existed at a close. It
// established nothing whatever about the figures beside it, which is the one
// thing README offers it for.
//
// Recomputing here is cheap and it closes that: a document whose declared hash
// does not follow from its own contents is refused before it is compared with
// anything, in both directions, recording and verifying.
async function refuseIfDocumentDisagreesWithItself() {
  refuseIfMalformed();
  let recomputed;
  try {
    recomputed = await resultHash(result);
  } catch (e) {
    console.error(`\nthis result document cannot be hashed: ${e.message}`);
    console.error('so there is nothing to compare with the ledger. Re-run `readback report`.');
    process.exit(1);
  }
  if (recomputed === result.result_hash) {
    refuseIfTotalsDoNotFollow();
    return;
  }
  console.error('\nthis result document does not hash to the value written inside it.');
  console.error(`  it declares   ${result.result_hash}`);
  console.error(`  it hashes to  ${recomputed}`);
  console.error('');
  console.error('Either the figures were edited after the hash was written, or the hash was.');
  console.error('Nothing is compared with the ledger and nothing is written, because a record');
  console.error('that matched this document would be vouching for a figure nobody measured.');
  console.error('Re-run `readback report` over the corpus to produce a document and a hash that');
  console.error('agree.');
  process.exit(1);
}

/**
 * The hash reads every field as text, so an array holding one verdict hashes as
 * the verdict does while the page does not count it. Types are held here.
 */
function refuseIfMalformed() {
  const text = (v) => v === undefined || v === null || typeof v === 'string';
  const mark = (v) => v === undefined || v === null || typeof v === 'boolean';
  const wrong = [];
  if (!Array.isArray(result.subjects)
    || !result.subjects.every((s) => typeof s?.id === 'string' && text(s.version))) wrong.push('subjects');
  if (!Array.isArray(result.cells)) wrong.push('cells');
  else {
    const seen = new Set();
    for (const c of result.cells) {
      const key = `${c?.shape}/${c?.subject}`;
      if (!c || typeof c.shape !== 'string' || typeof c.subject !== 'string'
        || !VERDICTS.includes(c.verdict)
        || ![c.severity, c.source, c.evidence, c.disclosure].every(text)
        || ![c.adapter_fault, c.adapter_scope, c.served_elsewhere,
          c.says_nothing_about_subject].every(mark)
        || seen.has(key)) wrong.push(`cell ${key}`);
      seen.add(key);
    }
  }
  if (wrong.length) {
    console.error(`\nthis is not a result document this kit writes: ${wrong.slice(0, 5).join(', ')}.`);
    console.error('Nothing is compared with the ledger. Re-run `readback report`.');
    process.exit(1);
  }
  // A repeated key is read one way here and may be read another way by a person.
  if (loaded.text.trimEnd() !== JSON.stringify(result, null, 2)) {
    console.log('\nnote: this file is not laid out as `readback report` writes it, so its text may show');
    console.log('something other than what was read from it, a repeated key for example.');
  }
}

/**
 * The totals at the top of the document, recounted from its cells.
 *
 * The hash covers the cells and not the counts over them, so a document could
 * say 324 agreed above a table that says otherwise and still match the ledger.
 */
function refuseIfTotalsDoNotFollow() {
  const { frozen, live } = measurementSplit(result.cells);
  const recounted = {
    tally: tallyOf(result.cells),
    'measurement.frozen': frozen,
    'measurement.live': live,
    shape_count: new Set(result.cells.map((c) => c.shape)).size,
  };
  const stated = {
    tally: result.tally,
    'measurement.frozen': result.measurement?.frozen,
    'measurement.live': result.measurement?.live,
    shape_count: result.shape_count,
  };
  const flat = (o) => JSON.stringify(o, o && typeof o === 'object' ? Object.keys(o).sort() : undefined);
  const wrong = Object.keys(recounted).filter((k) => flat(recounted[k]) !== flat(stated[k]));
  if (!wrong.length) return;
  console.error(`\nthe totals in this document do not follow from its own cells: ${wrong.join(', ')}.`);
  for (const k of wrong) console.error(`  ${k}: it says ${flat(stated[k])}, its cells give ${flat(recounted[k])}`);
  console.error('Nothing is compared with the ledger. Re-run `readback report`.');
  process.exit(1);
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
const adapters = await adapterDigest(root);

let runId;
try { runId = runIdFor(result, adapters); } catch (e) {
  console.error(e.message);
  process.exit(1);
}

hexDigest(runId, 'run id');
console.log(`run id       ${runId}`);
console.log(`adapters     ${adapters}`);
console.log(`result hash  ${result.result_hash}`);
console.log(`contract     ${CONTRACT}`);
console.log(`network      ${NETWORK}`);

/**
 * An error's text, with the signing identity taken out of it.
 *
 * Several paths fall back to e.message when the CLI wrote nothing to stderr,
 * and Node builds that message out of the whole argv, which carries
 * --source-account. Rather than audit each path for whether its fallback can
 * be reached, every one of them goes through here.
 */
function said(e, limit = 240) {
  let text = String(e?.stderr ?? '').trim() || String(e?.message ?? e ?? '').trim();
  for (const secret of [SOURCE, process.env.READBACK_ATTEST_READER]) {
    if (secret && secret.length >= 4) text = text.split(secret).join('<identity>');
  }
  return text.split('\n').pop()?.slice(0, limit) ?? '';
}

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
      // A child that exits before reading its input breaks this pipe. A stream
      // error event bypasses the surrounding try/catch and takes the process down
      // with a stack trace, in place of the handled message this code was written
      // to produce. src/external.mjs had this handler; its five siblings did not.
      child.stdin.on('error', () => {});
      child.stdin.end(input);
    });
  }
  const { stdout, stderr } = await run('stellar', argv, { maxBuffer: 16 * 1024 * 1024 });
  return (stdout || stderr).trim();
}

/**
 * Write what the ledger holds to corpus/attestation.json, which the published
 * page reads, and keep the transaction that carried it.
 */
async function writeRecordFile(runId, resultHash, { keepTransaction = false } = {}) {
  // On the already-recorded path this run wrote nothing, so the transaction is
  // the one the record already names, when that record is this run's.
  let located = keepTransaction ? previousTransaction(runId) : null;
  if (!located?.transaction) located = await locate(runId, resultHash);
  // The code hash, its size and the toolchain describe the deployment and not
  // the run, so they are carried forward while the contract is the same one.
  const carried = {};
  const was = RECORDED;
  if (was && was.contract === CONTRACT) {
    for (const key of ['code_hash', 'code_bytes', 'built_with']) {
      if (was[key] !== undefined) carried[key] = was[key];
    }
  }
  const record = {
    contract: CONTRACT,
    network: NETWORK,
    run_id: runId,
    result_hash: resultHash,
    adapters,
    transaction: located.transaction ?? null,
    ledger: located.ledger ?? null,
    closed_at: located.closed_at ?? null,
    // The address the write was signed from, published so that --verify has one
    // to read with on a clone that has no account of its own. It is public and
    // it exists, because it paid for the transaction above.
    read_with: located.source ?? await signingAddress(),
    ...carried,
  };
  await writeJson(path.join(root, 'corpus', 'attestation.json'), record);
  console.log(located.transaction
    ? `wrote corpus/attestation.json, naming transaction ${located.transaction}`
    : 'wrote corpus/attestation.json, but without a transaction hash: '
      + `${located.why}. The page will show the record without a link to it.`);
  const why = await saveEvidence(record);
  console.log(why
    ? `the transaction was not kept: ${why}. Try again with --save-evidence.`
    : `wrote ${EVIDENCE}`);
}

/** The signing identity's public address, or null when the CLI will not say. */
async function signingAddress() {
  try { return SOURCE ? (await stellar(['keys', 'address', SOURCE])).trim() : null; } catch { return null; }
}

/**
 * The transaction that recorded this run, so the page can link to it.
 *
 * The CLI prints the contract's return value and not the transaction hash. The
 * match is on what the signed envelope says, so another call by the same
 * account, to this contract or any other, is never taken for the record.
 */
async function locate(runId, resultHash) {
  try {
    const who = await signingAddress();
    if (!who) return { why: 'the signing address is not known' };
    const body = await getJson(`${HORIZON}/accounts/${who}/transactions?order=desc&limit=50`);
    for (const tx of body._embedded?.records ?? []) {
      if (!tx.successful) continue;
      let said = null;
      try { said = readAttestation(tx.envelope_xdr, NETWORK); } catch { /* not one of ours */ }
      if (said?.contract !== CONTRACT || said.run_id !== runId
        || said.result_hash !== resultHash) continue;
      return {
        transaction: tx.hash, ledger: tx.ledger, closed_at: tx.created_at, source: said.source,
      };
    }
    return { why: 'no recent transaction by the signing account recorded this run' };
  } catch (e) {
    return { why: `the lookup failed: ${said(e, 200) || 'nothing was said'}` };
  }
}

/** The transaction the existing record names, when that record is this run's. */
function previousTransaction(runId) {
  const was = RECORDED;
  if (was?.contract !== CONTRACT || was.run_id !== runId || !was.transaction) return null;
  return {
    transaction: was.transaction,
    ledger: was.ledger ?? null,
    closed_at: was.closed_at ?? null,
    source: was.read_with ?? undefined,
  };
}

/**
 * Read the record for this run id.
 *
 * Returns { found, record } or { error }. "The contract holds no record" and
 * "the question could not be asked" are kept apart, so a failed lookup never
 * prints a confident absence.
 */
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
    // Without the CLI the same record is read from the network's RPC.
    if (e?.code === 'ENOENT') return readFromRpc();
    const detail = said(e, 1024);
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

const RPC = { testnet: 'https://soroban-testnet.stellar.org' };

/**
 * One ledger entry, asked of the RPC by its key. No account is needed, and an
 * archived entry is returned as well. Null when the network holds none.
 */
async function ledgerEntry(key) {
  const url = process.env.STELLAR_RPC_URL ?? RPC[NETWORK];
  if (!url) throw new Error(`no RPC is known for ${NETWORK}`);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(30000),
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'getLedgerEntries', params: { keys: [key.toString('base64')] },
    }),
  });
  const body = await res.json();
  if (!Array.isArray(body.result?.entries)) {
    throw new Error(`the RPC answered ${body.error?.message ?? res.status}`);
  }
  const [entry] = body.result.entries;
  return entry ? { ...entry, latest: body.result.latestLedger } : null;
}

const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };

/** The record, for a machine with no Stellar CLI. An expired one is still found. */
async function readFromRpc() {
  try {
    // LedgerKey: CONTRACT_DATA, a contract address, ScVal::Bytes(run id), PERSISTENT.
    const entry = await ledgerEntry(Buffer.concat([
      u32(6), u32(1), Buffer.from(StrKey.decodeContract(CONTRACT)),
      u32(13), u32(32), Buffer.from(runId, 'hex'), u32(1),
    ]));
    if (!entry) return { found: false };
    const { val } = xdr.LedgerEntryData.fromXDR(entry.xdr, 'base64').contractData;
    const field = (name) => val.map.find((e) => String(e.key.sym) === name)?.val;
    return {
      found: true,
      record: {
        result_hash: Buffer.from(field('result_hash').bytes.value ?? field('result_hash').bytes).toString('hex'),
        recorded_at: String(field('recorded_at').u64),
      },
    };
  } catch (e) {
    return { error: `the Stellar CLI is not installed, and the RPC could not be read: ${e.message}` };
  }
}

/** How long the contract's own code lives. It is one entry, shared by every copy of it. */
async function codeLife(codeHash) {
  // LedgerKey: CONTRACT_CODE, then the hash of the code.
  const entry = await ledgerEntry(Buffer.concat([u32(7), Buffer.from(codeHash, 'hex')]));
  return { until: entry?.liveUntilLedgerSeq ?? 0, latest: entry?.latest ?? 0 };
}

/**
 * The ledger key the record sits under, as base64 XDR.
 *
 * The contract keys records by the bare 32-byte run id, so the key is
 * ScVal::Bytes(run_id) wrapped in LedgerKey::ContractData. The CLI's own
 * encoder builds it, rather than this assembling XDR by hand.
 */
async function recordKeyXdr() {
  const scval = await stellar(
    ['xdr', 'encode', '--type', 'ScVal', '--output', 'single-base64'],
    JSON.stringify({ bytes: runId }));
  return scval.trim();
}

/**
 * The ledger an entry lives until, read back from the network.
 *
 * A keyless read prints one CSV row per entry whose last field is the TTL; the
 * contract instance's row is what `--holdings` already shows. Anything that is
 * not a row of that shape is reported as unknown rather than guessed at: the
 * point of reading back is to stop printing a number nobody checked.
 *
 * @param {string[]} keyArgs  how the entry is named, as `contract read` takes it
 */
async function liveUntil(keyArgs) {
  try {
    // The record's own args already name its durability; adding it again makes
    // the CLI reject the read, which is what first came back here as an entry
    // whose expiry could not be read.
    const durability = keyArgs.includes('--durability') ? [] : ['--durability', 'persistent'];
    const said = await stellar([
      'contract', 'read', '--id', CONTRACT, '--network', NETWORK,
      ...durability, ...keyArgs,
    ]);
    const ttl = said.trim().split('\n').pop()?.split(',').pop()?.trim();
    return /^\d{6,}$/.test(ttl ?? '') ? ttl : 'an unreported ledger';
  } catch {
    return 'a ledger this command could not read back';
  }
}

/**
 * Renew the record, the contract instance and the contract's code.
 *
 * Three entries, each with its own expiry. A record that outlives the code
 * still reads, but the next write has to pay to restore the code first. Any
 * account may pay rent on any entry, so this does not need the key that wrote
 * the record.
 */
async function extendRecord(ledgers) {
  const key = await recordKeyXdr();
  const codeHash = RECORDED?.contract === CONTRACT ? RECORDED.code_hash : null;
  const owned = ['--id', CONTRACT];
  const targets = [
    { what: 'the record', args: [...owned, '--key-xdr', key, '--durability', 'persistent'] },
    { what: 'the contract instance', args: owned },
    ...(codeHash ? [{ what: 'the contract code', args: ['--wasm-hash', codeHash], code: true }] : []),
  ];
  const out = [];
  for (const { what, args: named, code } of targets) {
    try {
      await stellar([
        'contract', 'extend', '--network', NETWORK,
        '--source-account', SOURCE, '--ledgers-to-extend', String(ledgers), ...named,
      ]);
      if (!code) {
        out.push({ what, ok: true, until: await liveUntil(named.slice(owned.length)) });
        continue;
      }
      const { until, latest } = await codeLife(codeHash);
      if (until <= latest) {
        throw new Error('it is archived, and an archived entry has to be restored before it can be '
          + `extended: stellar contract restore --wasm-hash ${codeHash} --network ${NETWORK}`);
      }
      out.push({ what, ok: true, until });
    } catch (e) {
      out.push({ what, ok: false, why: said(e, 400) });
    }
  }
  if (!codeHash) {
    out.push({
      what: 'the contract code', ok: false, why: 'corpus/attestation.json names no code hash for this contract',
    });
  }
  return out;
}

if (args.includes('--extend')) {
  if (!SOURCE) {
    console.error('\nset READBACK_ATTEST_SOURCE to an account that can pay the rent.');
    console.error('Extending an entry needs a signature and a fee; it does not need the key');
    console.error('that wrote the record, because anyone may pay rent on anyone\'s entry.');
    process.exit(1);
  }
  // The network refuses anything past its cap, and the cap counts the current
  // ledger, so testnet takes at most one less than its max_entry_ttl of 3110400.
  const MOST = 3110399;
  const asked = args[extendAt + 1];
  const want = /^\d+$/.test(asked ?? '') ? Number(asked) : 3000000;
  if (want < 1 || (NETWORK === 'testnet' && want > MOST)) {
    console.error(`\n--extend takes a number of ledgers from 1 to ${MOST}`);
    process.exit(2);
  }
  console.log(`\nextending by up to ${want} ledgers (about ${Math.round(want / 17280)} days)`);
  const results = await extendRecord(want);
  for (const r of results) {
    console.log(r.ok ? `  ${r.what}: now lives until ledger ${r.until}` : `  ${r.what}: ${r.why}`);
  }
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}

/**
 * The contract instance, read with no account. The CLI cannot list a contract's
 * storage, so this says the contract is deployed and not which runs it holds.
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
    return { error: said(e) };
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
  console.log('That is what a keyless read lists: the contract is deployed, with that code');
  console.log('hash, at that ledger. The CLI cannot enumerate a contract\'s storage, so the');
  console.log('records are not in that list.');
  console.log('');
  console.log('They are still readable without an account, because the key is published. The run');
  console.log('id in corpus/attestation.json is the key:');
  console.log(`  stellar contract read --network ${NETWORK} --id ${CONTRACT} \\`);
  console.log('    --durability persistent --key-xdr "$(stellar xdr encode --type ScVal \\');
  console.log(`      --output single-base64 <<< '{"bytes":"${RECORDED?.run_id ?? runId}"}')"`);
  console.log('');
  console.log('Or, for the same answer with the run id computed from a result document rather');
  console.log('than read from the repository, use --verify with any public address:');
  console.log('  READBACK_ATTEST_READER=G... node generate/attest.mjs --verify');
  console.log('The read is simulated, not submitted, so no key and no signature are involved.');
  process.exit(0);
}

/**
 * What this repository publishes about the record, held to the network: the
 * close time against the contract's own, and the transaction against Horizon.
 */
async function checkPublished(when) {
  const was = RECORDED;
  if (was?.run_id !== runId || was.contract !== CONTRACT) return;
  if (was.closed_at && was.closed_at !== when) {
    console.log(`MISMATCH: corpus/attestation.json dates the record ${was.closed_at} and the contract`);
    console.log(`dates it ${when}. If the network was reset, this is a later recording of the run.`);
    process.exitCode = 1;
    return;
  }
  let served;
  try { served = await fetchEvidence(was.transaction, NETWORK, HORIZON); } catch (e) {
    console.log(`the transaction was not checked: ${said(e, 160)}`);
    return;
  }
  const problems = evidenceProblems(served, was);
  if (!problems.length) {
    console.log(`transaction ${was.transaction.slice(0, 16)}... carries this run id and this hash`);
    return;
  }
  console.log('MISMATCH: the transaction corpus/attestation.json names does not support it');
  for (const p of problems) console.log(`  ${p}`);
  process.exitCode = 1;
}

/**
 * The same comparison against the signed transaction kept in corpus/.
 * Returns 0 when it holds, 1 when it does not, 2 when there is nothing to say.
 */
function checkKept(evidence) {
  if (!evidence) {
    console.log(`\nno signed transaction is kept in ${EVIDENCE}, so nothing was compared.`);
    return 2;
  }
  let kept = null;
  try { kept = readAttestation(evidence.envelope_xdr, evidence.network); } catch { /* said below */ }
  if (kept && kept.run_id !== runId) {
    console.log(`\nthe signed transaction in ${EVIDENCE} is for another run, ${kept.run_id.slice(0, 16)}...`);
    return 2;
  }
  const published = RECORDED?.run_id === runId ? RECORDED : {};
  const problems = evidenceProblems(evidence, {
    ...published, contract: CONTRACT, run_id: runId, result_hash: result.result_hash,
  });
  if (problems.length) {
    console.log(`\nMISMATCH: the signed transaction in ${EVIDENCE} does not support this run`);
    for (const p of problems) console.log(`  ${p}`);
    return 1;
  }
  console.log(`\nthe signed transaction kept in ${EVIDENCE} names this run id and this hash.`);
  console.log(`  transaction  ${kept.transaction}`);
  console.log(`  signed by    ${kept.source}`);
  console.log(`  in ledger    ${evidence.ledger}, ${evidence.closed_at}, as its kept header says`);
  console.log('That shows who signed it. It does not prove that the network accepted it, or when.');
  return 0;
}

if (verifyOnly) {
  await refuseIfDocumentDisagreesWithItself();
  const evidence = await readCorpus(EVIDENCE);
  if (args.includes('--offline')) process.exit(checkKept(evidence));
  const unmeasured = result.cells.filter((c) => c.verdict === 'unmeasured').length;
  const answer = await read();
  if (process.env.STELLAR_RPC_URL || CONTRACT !== PUBLISHED_CONTRACT) {
    console.log('\nnote: this did not ask the published contract through the default RPC: '
      + `${[process.env.STELLAR_RPC_URL && 'STELLAR_RPC_URL is set',
        CONTRACT !== PUBLISHED_CONTRACT && 'READBACK_ATTEST_CONTRACT names another contract',
      ].filter(Boolean).join(', ')}`);
  }
  if (answer.error) {
    console.log(`\ncould not ask the contract: ${answer.error}`);
    console.log('this says nothing about whether the run is attested.');
  } else if (!answer.found) {
    console.log('\nnot attested: the contract holds no record under this run id');
    process.exitCode = 1;
  }
  if (answer.error || !answer.found) {
    const reset = await networkState(evidence, HORIZON) === 'reset';
    if (reset) {
      console.log(`\n${NETWORK} has been reset since ledger ${evidence.ledger}, so no record written before`);
      console.log('that can still be on it.');
    }
    // The kept transaction is a weaker answer than the ledger's, so it never
    // turns "could not ask" into a pass.
    if (answer.error || reset) process.exitCode = checkKept(evidence) === 1 ? 1 : 2;
  } else {
    const stored = answer.record;
    const matches = String(stored.result_hash) === result.result_hash;
    console.log(`\nstored hash  ${stored.result_hash}`);
    // The contract stores a Unix timestamp, which is what the ledger gave it.
    // Printed on its own it tells a reader checking this nothing they can act
    // on, so the date it stands for is printed beside it.
    // A contract at READBACK_ATTEST_CONTRACT that answers with a timestamp
    // Date cannot represent threw a RangeError here, out of the middle of the
    // verification path and before the match was ever reported.
    let when = 'not a representable time';
    try {
      const d = new Date(Number(stored.recorded_at) * 1000);
      if (!Number.isNaN(d.getTime())) when = d.toISOString().replace(/\.\d+Z$/, 'Z');
    } catch { /* keep the fallback */ }
    console.log(`recorded at  ${stored.recorded_at}  (${when})`);
    if (matches) {
      console.log('the report matches what the ledger recorded');
      console.log('not covered by the record: run times, decoder name, explanatory text');
      await checkPublished(when);
    } else if (unmeasured) {
      console.log(`\n${unmeasured} cells of this run could not be measured, so it cannot be compared`);
      console.log('with the record. To check the published run:');
      console.log('  node generate/attest.mjs --verify docs/result.json');
      process.exitCode = 2;
    } else {
      console.log('MISMATCH: the report does not match what the ledger recorded');
      process.exitCode = 1;
    }
  }
  process.exit();
}

if (!SOURCE) {
  console.error('\nset READBACK_ATTEST_SOURCE to the key that should sign this record.');
  console.error('nothing was written. To check an existing record instead, which needs no key,');
  console.error('run with --verify and a reader address, or --holdings with nothing at all.');
  process.exit(1);
}

await refuseIfDocumentDisagreesWithItself();
if (result.adapters !== adapters) {
  console.error('\nthis run was made with other adapter sources than the ones here, so its run id would');
  console.error('name something that was not measured. Run the report again, then record it.');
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

// The one call that signs. It had no catch, so a refusal printed Node's own
// message, which is "Command failed: " plus the whole argv, which carries
// --source-account and therefore the signing identity. The one failure most
// likely to be pasted into an issue was the one that published it.
let out;
try {
  out = await stellar([
    'contract', 'invoke', '--id', CONTRACT, '--network', NETWORK,
    '--source-account', SOURCE,
    '--', 'record', '--run_id', runId, '--result_hash', result.result_hash,
  ]);
} catch (e) {
  console.error(`\nthe write was refused: ${said(e, 400)}`);
  console.error('');
  console.error('Nothing was recorded. A refusal here is usually one of three things: the');
  console.error('account is not funded on this network, the contract already holds this run id,');
  console.error('or the identity named in READBACK_ATTEST_SOURCE is not in the CLI\'s key store.');
  process.exit(1);
}
console.log(`\n${out}`);

const check = await read();
const confirmed = check.found && String(check.record.result_hash) === result.result_hash;
console.log(confirmed
  ? 'read back from the ledger and it matches'
  : `recorded, but the read back did not confirm it: ${check.error ?? 'no record found'}`);

if (!confirmed) process.exit(1);

await writeRecordFile(runId, result.result_hash);


