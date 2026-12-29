// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The public-network cross-check is the kit's answer to "but is this still true
// on the network that matters". These tests keep that answer honest offline:
// that every case names a shape the corpus really carries, that a case claims a
// finding only where the corpus found one, and that the recorded measurement
// says what the page reports.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { summarise } from '../src/report.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const read = async (p) => JSON.parse(await fs.readFile(path.join(root, p), 'utf8'));

const cases = await read('crosscheck/cases.json');
const shapesDoc = await read('corpus/shapes.json');
const shapeIds = new Set(shapesDoc.shapes.map((s) => s.id));

test('every cross-check case names a shape in the corpus', () => {
  for (const kase of cases.cases) {
    assert.ok(shapeIds.has(kase.shape), `unknown shape ${kase.shape}`);
  }
  for (const gap of cases.not_reproduced ?? []) {
    assert.ok(shapeIds.has(gap.shape), `unknown shape ${gap.shape}`);
  }
});

test('every cross-check case pins one transaction hash', () => {
  for (const kase of cases.cases) {
    assert.match(kase.hash, /^[0-9a-f]{64}$/, `${kase.shape} has no pinned hash`);
    assert.ok(kase.asks && kase.mechanism, `${kase.shape} states no question or mechanism`);
  }
});

test('no shape is both reproduced and listed as not reproduced', () => {
  const claimed = new Set(cases.cases.map((c) => c.shape));
  for (const gap of cases.not_reproduced ?? []) {
    assert.ok(!claimed.has(gap.shape),
      `${gap.shape} is listed as both measured and not measured`);
  }
});

test('a recorded measurement matches the cases it claims to cover', async () => {
  let recorded;
  try {
    recorded = await read('crosscheck/result.json');
  } catch {
    return; // no measurement in this checkout, which the report handles
  }
  assert.equal(recorded.cases.length, cases.cases.length);
  assert.equal(recorded.summary.errored, 0, 'the record holds a case that was not measured');
  const byShape = new Map(recorded.cases.map((c) => [c.shape, c]));
  for (const kase of cases.cases) {
    const got = byShape.get(kase.shape);
    assert.ok(got, `no measurement recorded for ${kase.shape}`);
    assert.equal(got.hash, kase.hash, `${kase.shape} was measured on a different transaction`);
  }
  // A case that reproduces must say what the ledger held and what was served;
  // a page cannot claim a finding from a measurement that recorded neither.
  for (const got of recorded.cases) {
    if (got.reproduced !== true) continue;
    assert.ok(got.ledger_answer, `${got.shape} claims to hold with no ledger answer`);
    assert.ok(got.horizon_answer?.absent,
      `${got.shape} claims to hold without recording what was served`);
  }
});

test('the ledger answer is put into words without losing the figure', () => {
  const merge = summarise('H1', { amount_stroops: '14989800' });
  assert.match(merge, /1\.4989800 XLM/);
  assert.match(merge, /14989800 stroops/);

  const balance = summarise('H6', { balance_id: 'BAABXG57VOYMCI2SXAD4ZL3GSPZVLZNWVE4H7VH2SVNAKJWDDN3NLNPHUI' });
  assert.match(balance, /BAABXG57VOYMCI2SXAD4ZL3GSPZVLZNWVE4H7VH2SVNAKJWDDN3NLNPHUI/);

  const failure = summarise('D5', {
    operation_results: [{ index: 0, code: 'success' }, { index: 1, code: 'low_reserve' }],
    failed_operations: [{ index: 1, operation: 'create_account', code: 'low_reserve' }],
  });
  assert.match(failure, /operation 1 \(create_account\) failed with low_reserve/);
  assert.match(failure, /out of 2 operations/);
});

test('an answer the summary was never taught is shown rather than invented', () => {
  const out = summarise('Z9', { something: 'unexpected' });
  assert.equal(out, '{"something":"unexpected"}');
});

test('a sub-stroop amount keeps all seven decimal places', () => {
  assert.match(summarise('H1', { amount_stroops: '1' }), /^0\.0000001 XLM/);
});

/** What the canonical decoder prints for each case's result, for a machine without it. */
const DECODED = {
  H1: { fee_charged: '100', ext: 'v0', result: { tx_success: [{ op_inner: { account_merge: { success: '14989800' } } }] } },
  H6: { fee_charged: '1100', ext: 'v0', result: { tx_success: [
    { op_inner: { create_claimable_balance: { success: 'BAABXG57VOYMCI2SXAD4ZL3GSPZVLZNWVE4H7VH2SVNAKJWDDN3NLNPHUI' } } }] } },
  D5: { fee_charged: '400', ext: 'v0', result: { tx_failed: [
    { op_inner: { begin_sponsoring_future_reserves: 'success' } },
    { op_inner: { create_account: 'low_reserve' } }, 'op_no_account', 'op_no_account'] } },
};

/** Run the cross-check against a server here, which answers from `serve`. */
async function crosscheckAgainst(serve, { stellar = true } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'readback-crosscheck-'));
  const server = http.createServer((req, res) => {
    const found = serve(req.url);
    const [status, body] = Array.isArray(found) ? found : [200, found];
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    if (stellar) {
      await fs.writeFile(path.join(dir, 'stellar'), `#!${process.execPath}
if (process.argv.includes('--version')) { console.log('stellar 0 (a stand-in)'); process.exit(0); }
let shape = '';
process.stdin.on('data', (d) => { shape += d; });
process.stdin.on('end', () => console.log(JSON.stringify(${JSON.stringify(DECODED)}[shape.trim()])));
`, { mode: 0o755 });
    }
    const got = await new Promise((resolve) => {
      execFile(process.execPath, [path.join(root, 'crosscheck/run.mjs')], {
        env: {
          PATH: dir,
          READBACK_CROSSCHECK_TESTNET: base,
          READBACK_CROSSCHECK_PUBLIC: base,
          READBACK_CROSSCHECK_RESULT: path.join(dir, 'result.json'),
        },
      }, (e, stdout, stderr) => resolve({ code: e ? e.code : 0, out: stdout + stderr }));
    });
    return { ...got, wrote: (await fs.readdir(dir)).includes('result.json') };
  } finally {
    server.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** The public Horizon, serving each answer or leaving it out. */
const horizon = ({ amount, balance, codes }) => (url) => {
  const kase = cases.cases.find((c) => url.includes(c.hash));
  if (!kase) return { horizon_version: 'x', core_version: 'y', current_protocol_version: 30 };
  if (url.includes('/operations')) {
    return { _embedded: { records: [
      { type: 'account_merge', amount }, { type: 'create_claimable_balance', balance_id: balance }] } };
  }
  return { ledger: 1, created_at: kase.created_at, successful: true, result_xdr: kase.shape, result_codes: codes };
};

const RIGHT = {
  amount: '1.4989800',
  balance: '000000001b9bbfabb0c12352b807ccaf6693f355e5b6a9387fd4fa955a0526c31b76d5b5',
  codes: { operations: ['op_success', 'op_low_reserve', 'op_no_source_account', 'op_no_source_account'] },
};

test('a mechanism Horizon has fixed is reported as fixed, in Horizon\'s own units', async () => {
  const today = await crosscheckAgainst(horizon({ codes: null }));
  assert.equal(today.code, 0, today.out);
  assert.match(today.out, /3 of 3 mechanisms still occur/);
  assert.ok(today.wrote);

  const fixed = await crosscheckAgainst(horizon(RIGHT));
  assert.match(fixed.out, /0 of 3 mechanisms still occur/, fixed.out);
  assert.equal(fixed.code, 1, 'a change on the public network has to be seen');

  const wrong = await crosscheckAgainst(horizon({
    ...RIGHT, amount: '1.4989801', codes: { operations: ['op_success', 'op_underfunded', 'op_no_source_account', 'op_no_source_account'] },
  }));
  assert.match(wrong.out, /2 of 3 mechanisms still occur/, wrong.out);
});

test('a run that could not measure every case leaves the record alone', async () => {
  const [first] = cases.cases;
  const but = (status) => (url) => (url.includes(first.hash) ? [status, {}] : horizon({ codes: null })(url));
  const limited = await crosscheckAgainst(but(429));
  assert.equal(limited.code, 1);
  assert.equal(limited.wrote, false);

  // Missing while Horizon still keeps the ledger is an error, not an expiry.
  const missing = await crosscheckAgainst(but(404));
  assert.equal(missing.code, Date.now() - Date.parse(first.created_at) > 360 * 86400000 ? 0 : 1, missing.out);
  assert.equal(missing.wrote, false);
});

test('without the canonical decoder it says so and stops', async () => {
  const got = await crosscheckAgainst(horizon(RIGHT), { stellar: false });
  assert.equal(got.code, 2);
  assert.doesNotMatch(got.out, /\bat file:/);
});
