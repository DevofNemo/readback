// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The attester, against a stand-in network.
//
// Nothing here reaches testnet. The Stellar CLI is a script on PATH that writes
// down what it was asked, Horizon and the RPC are a server on this machine, and
// everything runs in a copy of the files it needs, because the attester writes
// to corpus/. The one envelope built here is signed with a key made on the spot.

import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  Account, Contract, Keypair, TransactionBuilder, nativeToScVal,
} from '@stellar/stellar-sdk';
import { evidenceProblems, networkState } from '../generate/lib/evidence.mjs';
import { READER_SOURCES, adapterDigest, runIdFor } from '../src/runid.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const json = async (file) => JSON.parse(await fs.readFile(file, 'utf8'));
const kept = await json(path.join(root, 'corpus/attestation-evidence.json'));
const recorded = await json(path.join(root, 'corpus/attestation.json'));
const signer = Keypair.random();

let tree;
let server;
let base;
// What the stand-in network answers, set by each test.
let horizon = {};
let rpc = { entries: [], latestLedger: 100 };

const reply = (hash, at) => JSON.stringify({ result_hash: hash, recorded_at: String(at) });

/** Run the attester in the copy, with the stand-in CLI answering from `cli`. */
async function attest(args, { cli = {}, env = {}, script = 'generate/attest.mjs' } = {}) {
  await fs.writeFile(path.join(tree, 'cli.json'), JSON.stringify(cli));
  await fs.rm(path.join(tree, 'asked.txt'), { force: true });
  return new Promise((resolve) => {
    execFile(process.execPath, [path.join(tree, script), ...args], {
      env: {
        PATH: `${path.join(tree, 'bin')}${path.delimiter}${process.env.PATH}`,
        HOME: tree,
        READBACK_HORIZON: base,
        STELLAR_RPC_URL: `${base}/rpc`,
        ...env,
      },
    }, async (e, stdout, stderr) => resolve({
      code: e ? e.code : 0,
      out: stdout + stderr,
      asked: await fs.readFile(path.join(tree, 'asked.txt'), 'utf8').catch(() => ''),
    }));
  });
}

let run;       // the published document's run id
let result;    // and the document
let record;    // corpus/attestation.json in the copy
let evidence;  // and the transaction kept beside it
let otherRun;  // a transaction that recorded some other run

const write = (name, doc) => fs.writeFile(
  path.join(tree, name), typeof doc === 'string' ? doc : `${JSON.stringify(doc, null, 2)}\n`);

before(async () => {
  tree = await fs.mkdtemp(path.join(os.tmpdir(), 'readback-attest-'));
  for (const name of ['src', 'generate', 'scripts/check-attestation.mjs', 'scripts/check-contract.mjs', 'docs/result.json', 'package.json',
    ...Object.entries(READER_SOURCES).flatMap(([dir, files]) => files.map((f) => `${dir}/${f}`)),
    'adapters/wallet-backend/harness.go']) {
    await fs.cp(path.join(root, name), path.join(tree, name), { recursive: true });
  }
  await fs.symlink(path.join(root, 'node_modules'), path.join(tree, 'node_modules'));
  await fs.mkdir(path.join(tree, 'corpus'));
  await fs.mkdir(path.join(tree, 'bin'));
  await fs.writeFile(path.join(tree, 'bin/stellar'), `#!${process.execPath}
import fs from 'node:fs';
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(path.join(tree, 'asked.txt'))}, args.join(' ') + '\\n');
const cli = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(tree, 'cli.json'))}, 'utf8'));
const said = cli[args.slice(0, 2).join(' ')] ?? 'KEY';
if (said.fail) { console.error(said.fail); process.exit(1); }
console.log(said);
`, { mode: 0o755 });

  result = await json(path.join(tree, 'docs/result.json'));
  const adapters = await adapterDigest(tree);
  run = runIdFor(result, adapters);
  const bytes = (hex) => nativeToScVal(Buffer.from(hex, 'hex'));
  const recording = (id) => {
    const built = new TransactionBuilder(new Account(signer.publicKey(), '1'), {
      fee: '100', networkPassphrase: 'Test SDF Network ; September 2015',
    }).addOperation(new Contract(recorded.contract)
      .call('record', bytes(id), bytes(result.result_hash))).setTimeout(0).build();
    built.sign(signer);
    return built;
  };
  const tx = recording(run);
  otherRun = recording('e'.repeat(64)).toXDR();
  // The ledger header and the result are real ones: only the envelope differs.
  evidence = { ...kept, transaction: Buffer.from(tx.hash()).toString('hex'), envelope_xdr: tx.toXDR() };
  record = {
    ...recorded, adapters, run_id: run, result_hash: result.result_hash,
    transaction: evidence.transaction, read_with: signer.publicKey(),
    ledger: kept.ledger, closed_at: kept.closed_at,
  };

  server = http.createServer((req, res) => {
    const body = req.url === '/rpc' ? { result: rpc } : horizon[req.url];
    res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body ?? {}));
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server.close();
  await fs.rm(tree, { recursive: true, force: true });
});

const at = Date.parse(kept.closed_at) / 1000;
/** The network as it stands while the record is on it. */
async function settle() {
  await write('corpus/attestation.json', record);
  await write('corpus/attestation-evidence.json', evidence);
  horizon = {
    [`/transactions/${evidence.transaction}`]: {
      hash: evidence.transaction, ledger: kept.ledger, created_at: kept.closed_at,
      envelope_xdr: evidence.envelope_xdr, result_xdr: kept.result_xdr,
    },
    [`/ledgers/${kept.ledger}`]: { hash: kept.ledger_hash, header_xdr: kept.ledger_header_xdr },
  };
  rpc = { entries: [{ liveUntilLedgerSeq: 900 }], latestLedger: 100 };
  return { 'contract invoke': reply(result.result_hash, at) };
}

test('the kept transaction supports the record in this repository', () => {
  assert.deepEqual(evidenceProblems(kept, recorded), []);
});

test('a kept transaction that was altered in any part is refused', () => {
  const flipped = (b64, i) => {
    const b = Buffer.from(b64, 'base64');
    b[b.length - i] ^= 1;
    return b.toString('base64');
  };
  const cases = {
    'a signature byte': [{ envelope_xdr: flipped(kept.envelope_xdr, 1) }, /no signature on it/],
    'another transaction': [{ transaction: 'a'.repeat(64) }, /transaction: the record says/],
    'the ledger header': [{ ledger_header_xdr: flipped(kept.ledger_header_xdr, 9) }, /ledger hash/],
    'the close time': [{ closed_at: '2026-01-01T00:00:00Z' }, /did not return 2026-01-01/],
  };
  for (const [what, [edit, expected]] of Object.entries(cases)) {
    assert.match(evidenceProblems({ ...kept, ...edit }, recorded).join('\n'), expected, what);
  }
  for (const key of ['run_id', 'result_hash', 'contract', 'ledger', 'closed_at', 'read_with']) {
    assert.notDeepEqual(evidenceProblems(kept, { ...recorded, [key]: 'x' }), [], key);
  }
});

test('a reset is told apart from trimmed history and from no answer', async () => {
  const ledger = `/ledgers/${kept.ledger}`;
  horizon = { [ledger]: { hash: kept.ledger_hash } };
  assert.equal(await networkState(kept, base), 'same');
  horizon = { [ledger]: { hash: 'f'.repeat(64) } };
  assert.equal(await networkState(kept, base), 'reset');
  horizon = { '/': { history_latest_ledger: kept.ledger - 1 } };
  assert.equal(await networkState(kept, base), 'reset');
  horizon = { '/': { history_latest_ledger: kept.ledger + 1 } };
  assert.equal(await networkState(kept, base), 'unknown');
  assert.equal(await networkState(kept, 'http://127.0.0.1:9'), 'unknown');
});

test('verify holds the published date and transaction to the network', async () => {
  const cli = await settle();
  const good = await attest(['--verify'], { cli });
  assert.equal(good.code, 0, good.out);
  assert.match(good.out, /carries this run id and this hash/);

  const later = await attest(['--verify'], { cli: { 'contract invoke': reply(result.result_hash, at + 86400) } });
  assert.equal(later.code, 1);
  assert.match(later.out, /a later recording of the run/);

  await write('corpus/attestation.json', { ...record, ledger: record.ledger + 1 });
  const wrong = await attest(['--verify'], { cli });
  assert.equal(wrong.code, 1);
  assert.match(wrong.out, /MISMATCH: the transaction/);
});

test('verify falls back on the kept transaction and never calls that a pass', async () => {
  await settle();
  horizon = { '/': { history_latest_ledger: 5 } };
  const cli = { 'contract invoke': { fail: 'Contract not found' } };
  const reset = await attest(['--verify'], { cli });
  assert.equal(reset.code, 2, reset.out);
  assert.match(reset.out, /has been reset since ledger/);
  assert.match(reset.out, /names this run id and this hash/);
  assert.equal((await attest(['--verify', '--offline'], { cli })).code, 0);

  await write('corpus/attestation-evidence.json', { ...evidence, envelope_xdr: otherRun });
  assert.equal((await attest(['--verify', '--offline'], { cli })).code, 2, 'another run');
  await write('corpus/attestation-evidence.json', { ...evidence, ledger: 5 });
  assert.equal((await attest(['--verify', '--offline'], { cli })).code, 1);
  assert.equal((await attest(['--verify'], { cli })).code, 1);
});

test('verify refuses a document whose fields are not the types the page counts', async () => {
  const cli = await settle();
  const edited = (edit) => {
    const doc = structuredClone(result);
    edit(doc);
    return doc;
  };
  const handled = result.cells.findIndex((c) => c.verdict === 'handled');
  for (const edit of [
    (d) => { d.cells[handled].verdict = ['handled']; },
    (d) => { d.cells[handled].adapter_scope = 'no'; },
    (d) => { d.cells.push(d.cells[0]); },
    (d) => { delete d.subjects; },
  ]) {
    await write('edited.json', edited(edit));
    const got = await attest(['--verify', path.join(tree, 'edited.json')], { cli });
    assert.equal(got.code, 1, got.out);
    assert.doesNotMatch(got.out, /matches what the ledger|\bat file:/);
  }
  await write('edited.json', JSON.stringify(result, null, 2)
    .replace('"verdict": "handled"', '"verdict": "wrong",\n      "verdict": "handled"'));
  assert.match((await attest(['--verify', path.join(tree, 'edited.json')], { cli })).out,
    /not laid out as/);
});

test('extend renews the record, the instance and the code, and fails when one does', async () => {
  await settle();
  const env = { READBACK_ATTEST_SOURCE: 'somebody' };
  const cli = { 'contract read': 'KEY,VALUE,1,8373563' };
  const good = await attest(['--extend'], { cli, env });
  assert.equal(good.code, 0, good.out);
  const sent = good.asked.split('\n').filter((l) => l.startsWith('contract extend'));
  assert.equal(sent.length, 3);
  assert.ok(sent.some((l) => l.endsWith(`--wasm-hash ${record.code_hash}`)));
  const ledgers = Number(sent[0].match(/--ledgers-to-extend (\d+)/)[1]);
  assert.ok(ledgers > 2000000 && ledgers < 3110400, `the default asks for ${ledgers}`);
  assert.match(good.out, /the contract code: now lives until ledger 900/);

  assert.match((await attest(['--extend', '1000'], { cli, env })).asked, /--ledgers-to-extend 1000/);
  assert.equal((await attest(['--extend', '3110400'], { cli, env })).code, 2);
  assert.equal((await attest(['--extend'], {
    cli: { ...cli, 'contract extend': { fail: 'TxFailed' } }, env,
  })).code, 1);

  rpc = { entries: [{ liveUntilLedgerSeq: 0 }], latestLedger: 100 };
  const archived = await attest(['--extend'], { cli, env });
  assert.equal(archived.code, 1);
  assert.match(archived.out, /contract restore --wasm-hash/);
});

test('attesting a run the ledger already holds never borrows another run\'s transaction', async () => {
  const cli = { ...await settle(), 'keys address': signer.publicKey() };
  const env = { READBACK_ATTEST_SOURCE: 'somebody' };
  await write('corpus/attestation.json', { ...record, run_id: 'a'.repeat(64), transaction: 'b'.repeat(64) });
  await fs.rm(path.join(tree, 'corpus/attestation-evidence.json'));
  const page = `/accounts/${signer.publicKey()}/transactions?order=desc&limit=50`;
  const other = { successful: true, hash: 'c'.repeat(64), envelope_xdr: otherRun };

  horizon[page] = { _embedded: { records: [other] } };
  assert.equal((await attest([], { cli, env })).code, 0);
  assert.equal((await json(path.join(tree, 'corpus/attestation.json'))).transaction, null);

  horizon[page] = { _embedded: { records: [
    other, { ...horizon[`/transactions/${evidence.transaction}`], successful: true }] } };
  assert.equal((await attest([], { cli, env })).code, 0);
  assert.equal((await json(path.join(tree, 'corpus/attestation.json'))).transaction, evidence.transaction);
  // And what carried it is kept in the same step.
  const saved = await json(path.join(tree, 'corpus/attestation-evidence.json'));
  assert.equal(saved.envelope_xdr, evidence.envelope_xdr);
  assert.equal(saved.ledger_hash, kept.ledger_hash);
});

test('holdings names the recorded run, whatever this machine measured last', async () => {
  await settle();
  await write('corpus/attestation.json', { ...record, run_id: 'd'.repeat(64) });
  const got = await attest(['--holdings'], {
    cli: { 'contract read': 'LedgerKeyContractInstance,x,1,2' },
  });
  assert.equal(got.code, 0, got.out);
  assert.match(got.out, new RegExp(`"bytes":"${'d'.repeat(64)}"`));
});

test('the published contract is not looked for on another network', async () => {
  const got = await attest(['--verify'], { env: { READBACK_NETWORK: 'public' } });
  assert.equal(got.code, 2);
  assert.match(got.out, /published contract is on testnet, not on public/);
});

test('the offline check refuses a record that is damaged, missing or not what was signed', async () => {
  const check = (args = []) => attest(args, { script: 'scripts/check-attestation.mjs' });
  await settle();
  const good = await check(['--require']);
  assert.equal(good.code, 0, good.out);

  for (const edit of [
    { ledger: 1 }, { closed_at: '2026-12-14T08:00:00Z' }, { transaction: 'a'.repeat(64) },
    { contract: `C${'A'.repeat(55)}` }, { network: 'public' }, { result_hash: '0'.repeat(64) },
  ]) {
    await write('corpus/attestation.json', { ...record, ...edit });
    assert.equal((await check()).code, 1, JSON.stringify(edit));
  }
  await write('corpus/attestation.json', '{ "run_id": "ffff", ');
  assert.equal((await check()).code, 1, 'a damaged record');
  await fs.rm(path.join(tree, 'corpus/attestation.json'));
  assert.equal((await check()).code, 0);
  assert.equal((await check(['--require'])).code, 1, 'a missing record');
});

test('the contract check says whether the network was reset or could not be asked', async () => {
  await settle();
  const check = (cli) => attest(['--require'], { script: 'scripts/check-contract.mjs', cli });
  const gone = { 'contract fetch': { fail: 'error: Contract not found' } };
  assert.match((await check(gone)).out, /Contract not found[^]*does not serve it now/);
  horizon = { '/': { history_latest_ledger: 5 } };
  const reset = await check(gone);
  assert.equal(reset.code, 1);
  assert.match(reset.out, /has been reset since ledger[^]*contract\/README\.md/);
  horizon = {};
  assert.match((await check(gone)).out, /Nothing is concluded/);
});
