// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The coverage figure, held to what the fixtures really hold.

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { declaredArms, armId, UNREACHABLE_FILES } from '../src/arms.mjs';
import { armReader, framedRecords } from '../scripts/typed-arms.mjs';
import { isReleaseTag } from '../scripts/release-tag.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFile(path.join(root, p), 'utf8');

const arms = await declaredArms(path.join(root, 'schema-xdr'));

async function reachedByCorpus() {
  const decode = armReader(arms);
  const into = new Set();
  for (const file of await fs.readdir(path.join(root, 'corpus/fixtures'))) {
    const fixture = JSON.parse(await read(`corpus/fixtures/${file}`));
    const take = (type, blob) => { if (blob) decode(type, Buffer.from(blob, 'base64'), into); };
    for (const { xdr } of fixture.transactions) {
      take('TransactionEnvelope', xdr.envelope);
      take('TransactionResult', xdr.result);
      take('TransactionMeta', xdr.meta);
    }
    take('LedgerHeaderHistoryEntry', fixture.ledger_header?.xdr);
  }
  return into;
}

test('an arm is reached by the type that holds it and not by its name', async () => {
  const reached = await reachedByCorpus();
  const T = 'Stellar-transaction.x:';
  assert.ok(reached.has(`${T}PaymentResult::PAYMENT_SUCCESS`));
  // Arms a name match cannot see, because the decoder prints them as addresses.
  assert.ok(reached.has(`${T}MuxedAccount::KEY_TYPE_MUXED_ED25519`));
  // Nothing in the corpus has these, though plenty in it is called success.
  assert.ok(!reached.has(`${T}InflationResult::INFLATION_SUCCESS`));
  assert.ok(![...reached].some((id) => id.includes(':LedgerCloseMeta::')));

  // No operation has a result here unless the operation is here too.
  const of = (union) => new Set([...reached].filter((id) => id.startsWith(`${T}${union}::`))
    .map((id) => id.split('::')[1]));
  assert.deepEqual([...of('OperationResult.tr')].filter((op) => !of('Operation.body').has(op)), []);
});

test('the coverage page prints the count the fixtures give', async () => {
  const reached = await reachedByCorpus();
  const ledger = arms.filter((a) => !UNREACHABLE_FILES.has(a.file));
  const count = ledger.filter((a) => reached.has(armId(a))).length;
  assert.ok((await read('docs/coverage.md')).includes(`**${count} of ${ledger.length}** arms`));
  assert.equal(JSON.parse(await read('corpus/goldens.json')).arms.corpus_names, count,
    'the goldens were compared with another corpus; run `npm run coverage && npm run check:goldens`');
});

test('a schema that does not declare what a value holds stops the count', () => {
  const some = arms.filter((a) => a.case !== 'MEMO_NONE');
  const memo = Buffer.alloc(4);
  armReader(arms)('Memo', memo, new Set());
  assert.throws(() => armReader(some)('Memo', memo, new Set()), /no arm for Memo\/memoNone/);
});

test('framed records are split at their marks, and a cut file is refused', () => {
  const framed = Buffer.from('8000000401020304800000020506', 'hex');
  assert.deepEqual(framedRecords(framed).map((r) => r.toString('hex')), ['01020304', '0506']);
  assert.throws(() => framedRecords(framed.subarray(0, -1)), /cut short/);
});

test('the build reads the goldens at the commit the record names', async () => {
  const { revision } = JSON.parse(await read('corpus/goldens.json'));
  assert.match(revision, /^[0-9a-f]{40}$/);
  assert.ok((await read('.github/workflows/check.yml')).includes(revision));
});

test('only a release tag can name a folder of the schema cache', () => {
  for (const tag of ['v30.0', 'v28.0', 'v31.0-rc.1']) assert.ok(isReleaseTag(tag), tag);
  for (const tag of ['..', '../..', '.', 'v30.0/../..', 'v1..2', 'v30.0-..', 'v30.0\nx', '/tmp', '']) {
    assert.ok(!isReleaseTag(tag), JSON.stringify(tag));
  }
});

test('the recorded regressions are of this adapter and this corpus', async () => {
  // Offline: it compares digests and stored answers and builds nothing.
  const { stdout } = await promisify(execFile)(process.execPath,
    [path.join(root, 'scripts/regression.mjs'), '--check']);
  assert.match(stdout, /describes this adapter/);
});
