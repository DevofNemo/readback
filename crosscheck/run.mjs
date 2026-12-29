// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Cross-check: do the findings hold on the public network?
//
// The corpus is testnet, for reasons recorded in cases.json. The obvious
// objection is that a defect observed on testnet might already have been fixed
// on the network people actually use. This script answers that objection the
// only way worth answering it: by measuring.
//
// It does two things. First it reads the build identifier both Horizon
// deployments publish at their root, because if one network is served by a
// newer build than the other then nothing measured on one transfers to the
// other, and the whole question has to be asked differently. Second it takes
// transactions that occurred naturally on the public network, derives the
// ledger's own answer with the canonical decoder, and asks the public Horizon
// the same question.
//
// What this is not: it is not the corpus re-measured on the public network. Most of those shapes exist only because somebody constructed them on
// purpose, and nobody constructs a path payment through a pool to a muxed
// account by accident. This reproduces the mechanism each finding rests on, in
// live traffic, and says plainly where it could not.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { StrKey } from '@stellar/stellar-sdk';
import { sameValue } from '../src/verdict.mjs';
import { CanonicalDecoderMissing, decodeStdin, decoderVersion } from '../src/canonical.mjs';
import { opResults, opResultArm, arm } from '../src/xdrpath.mjs';
import { transactionHash } from '../src/validate.mjs';
import { writeJson } from '../src/write.mjs';
import { getJson } from '../generate/lib/http.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

// The two overrides let the tests put a server of their own here.
const at = (name, fallback) => (process.env[name] || fallback).replace(/\/+$/, '');
const TESTNET = at('READBACK_CROSSCHECK_TESTNET', 'https://horizon-testnet.stellar.org');
const PUBLIC = at('READBACK_CROSSCHECK_PUBLIC', 'https://horizon.stellar.org');
const RESULT = process.env.READBACK_CROSSCHECK_RESULT || path.join(here, 'result.json');
// The public Horizon keeps about a year of history.
const RETENTION_DAYS = 360;

const quiet = process.argv.includes('--quiet');
const log = (...a) => { if (!quiet) console.log(...a); };

/**
 * What each deployment says about itself. horizon_version carries the commit it
 * was built from, which is the only part of this that settles the question: two
 * deployments reporting the same commit are running the same code, whatever
 * else differs between the networks they serve.
 */
async function build(base) {
  const d = await getJson(`${base}/`);
  return {
    base,
    horizon_version: d.horizon_version ?? null,
    core_version: d.core_version ?? null,
    current_protocol_version: d.current_protocol_version ?? null,
    network_passphrase: d.network_passphrase ?? null,
    latest_ledger: d.history_latest_ledger ?? null,
  };
}

// Each reader returns what the ledger itself says, derived from the canonical
// decode of the result XDR and from nothing else.
const LEDGER_ANSWER = {
  H1: (result) => {
    for (const opResult of opResults(result)) {
      const { kind, value } = opResultArm(opResult);
      if (kind === 'account_merge' && value && typeof value === 'object') {
        const { kind: outcome, value: stroops } = arm(value, 'account merge result');
        if (outcome === 'success') return { amount_stroops: String(stroops) };
      }
    }
    throw new Error('no successful account merge in this result');
  },

  H6: (result) => {
    for (const opResult of opResults(result)) {
      const { kind, value } = opResultArm(opResult);
      if (kind === 'create_claimable_balance' && value && typeof value === 'object') {
        const { kind: outcome, value: id } = arm(value, 'create claimable balance result');
        if (outcome === 'success') return { balance_id: String(id) };
      }
    }
    throw new Error('no successful claimable balance creation in this result');
  },

  D5: (result) => {
    const codes = [];
    opResults(result).forEach((opResult, index) => {
      if (typeof opResult === 'string') { codes.push({ index, code: opResult }); return; }
      const { kind, value } = opResultArm(opResult);
      const outcome = typeof value === 'string' ? value : arm(value ?? 'unknown', 'result').kind;
      codes.push({ index, operation: kind, code: outcome });
    });
    if (!codes.length) throw new Error('no operation results in this result');
    const failed = codes.filter((c) => c.code !== 'success');
    if (!failed.length) throw new Error('this transaction did not fail');
    return { operation_results: codes, failed_operations: failed };
  },
};

/** Horizon writes whole units with seven decimals; the ledger counts stroops. */
function toStroops(units) {
  const m = /^(\d+)(?:\.(\d{1,7}))?$/.exec(String(units));
  return m ? (BigInt(m[1]) * 10000000n + BigInt((m[2] ?? '').padEnd(7, '0'))).toString() : String(units);
}

/** One spelling for a code Horizon and the canonical decoder each name their own way. */
const operationCode = (code) => String(code).replace(/^op_/, '').replace('no_source_account', 'no_account');

/** Horizon writes a balance id in hex on some records and as a strkey on others. */
function balanceId(id) {
  const hex = /^00000000([0-9a-f]{64})$/.exec(String(id));
  return hex ? StrKey.encodeClaimableBalance(Buffer.from(`00${hex[1]}`, 'hex')) : String(id);
}

// Each reader asks the public Horizon the same question the way an application
// developer would: by reading the JSON it serves, not by decoding XDR.
const HORIZON_ANSWER = {
  H1: async (hash) => {
    const body = await getJson(`${PUBLIC}/transactions/${hash}/operations?limit=200`);
    const op = (body._embedded?.records ?? []).find((o) => o.type === 'account_merge');
    if (!op) return { absent: 'Horizon serves no account merge record for this transaction' };
    if (op.amount === undefined) {
      return {
        absent: 'the account merge record names an account and a destination and carries '
          + 'no amount field at all',
        record_fields: Object.keys(op).filter((k) => k !== '_links').sort(),
      };
    }
    return { value: { amount_stroops: toStroops(op.amount) }, served: { amount: op.amount } };
  },

  H6: async (hash) => {
    const body = await getJson(`${PUBLIC}/transactions/${hash}/operations?limit=200`);
    const op = (body._embedded?.records ?? []).find((o) => o.type === 'create_claimable_balance');
    if (!op) return { absent: 'Horizon serves no creation record for this transaction' };
    if (op.balance_id === undefined) {
      return {
        absent: 'the create record carries no balance id, which the result assigned',
        record_fields: Object.keys(op).filter((k) => k !== '_links').sort(),
      };
    }
    return { value: { balance_id: balanceId(op.balance_id) } };
  },

  D5: async (hash) => {
    const tx = await getJson(`${PUBLIC}/transactions/${hash}`);
    const codes = tx.result_codes ?? null;
    if (codes === null) {
      return {
        absent: `the stored record serves successful:${tx.successful} and result_codes:null, `
          + 'so a reader of the JSON cannot learn which operation failed or why',
        record_fields: Object.keys(tx).filter((k) => k !== '_links').sort(),
      };
    }
    // The code of each operation, in order. Horizon serves no more than that, so
    // that is what is compared; which operation it was is one record away.
    const operations = (codes.operations ?? []).map(operationCode);
    return {
      value: {
        codes: operations,
        failed: operations.flatMap((code, index) => (code === 'success' ? [] : [index])),
      },
      served: { result_codes: codes },
    };
  },
};

/** The part of the ledger's answer that Horizon could serve, under the names used above. */
const COMPARED = {
  D5: (ledger) => ({
    codes: ledger.operation_results.map((r) => operationCode(r.code)),
    failed: ledger.failed_operations.map((r) => r.index),
  }),
};

const doc = JSON.parse(await fs.readFile(path.join(here, 'cases.json'), 'utf8'));
let decoder;
try { decoder = await decoderVersion(); } catch (e) {
  if (!(e instanceof CanonicalDecoderMissing)) throw e;
  console.error(`crosscheck: ${e.message}`);
  process.exit(2);
}

log('Horizon deployments');
const builds = {};
try {
  builds.testnet = await build(TESTNET);
  builds.public = await build(PUBLIC);
} catch (e) {
  console.error(`crosscheck: a Horizon could not be asked what it runs: ${e.message}`);
  console.error('crosscheck/result.json was not changed.');
  process.exit(1);
}
const sameBuild = builds.testnet.horizon_version === builds.public.horizon_version
  && builds.testnet.horizon_version !== null;
const sameCore = builds.testnet.core_version === builds.public.core_version;
const sameProtocol = builds.testnet.current_protocol_version === builds.public.current_protocol_version;

for (const [name, b] of Object.entries(builds)) {
  log(`  ${name.padEnd(8)} horizon ${b.horizon_version}`);
  log(`  ${''.padEnd(8)} core    ${b.core_version}`);
  log(`  ${''.padEnd(8)} proto   ${b.current_protocol_version}  ledger ${b.latest_ledger}`);
}
log(`  same build: ${sameBuild}   same core: ${sameCore}   same protocol: ${sameProtocol}`);

log('\nCases on the public network');
const results = [];
let errored = 0;
let expired = 0;

for (const kase of doc.cases) {
  const hash = transactionHash(kase.hash);
  try {
    const record = await getJson(`${PUBLIC}/transactions/${hash}`);
    const result = await decodeStdin('TransactionResult', record.result_xdr);
    const ledger = LEDGER_ANSWER[kase.shape](result);
    const served = await HORIZON_ANSWER[kase.shape](hash);
    // A mechanism still occurs unless Horizon serves the ledger's own answer: a
    // wrong value fails a reader just as no value does.
    const wanted = COMPARED[kase.shape]?.(ledger) ?? ledger;
    const disagreements = 'value' in served
      ? Object.keys(wanted).filter((k) => !sameValue(wanted[k], served.value?.[k]))
      : [];
    const reproduced = 'absent' in served || disagreements.length > 0;
    const how = 'absent' in served
      ? 'serves no answer'
      : disagreements.length
        ? `serves a different answer for ${disagreements.join(', ')}`
        : 'serves the ledger answer';

    results.push({
      shape: kase.shape,
      hash,
      ledger: record.ledger,
      created_at: record.created_at,
      successful: record.successful,
      asks: kase.asks,
      mechanism: kase.mechanism,
      ledger_answer: ledger,
      ledger_answer_from: kase.ledger_answer_from,
      horizon_answer: served,
      reproduced,
      how,
      disagreements,
    });

    log(`  ${reproduced ? 'holds    ' : 'FIXED    '}${kase.shape.padEnd(3)} ledger ${record.ledger}  ${kase.asks}`);
    log(`           Horizon ${how}${'value' in served ? `: ${JSON.stringify(served.served ?? served.value)}` : ''}`);
  } catch (e) {
    const age = (Date.now() - Date.parse(kase.created_at)) / 86400000;
    if (e.status === 404 && age > RETENTION_DAYS) {
      expired += 1;
      log(`  EXPIRED  ${kase.shape.padEnd(3)} ${Math.floor(age)} days old, and Horizon keeps about a year.`);
      log('           Put a newer transaction in crosscheck/cases.json.');
      continue;
    }
    errored += 1;
    results.push({ shape: kase.shape, hash, error: e.message });
    log(`  ERROR    ${kase.shape.padEnd(3)} ${e.message}`);
  }
}

// The status each case's finding now has. A case shows that a mechanism occurs
// on the public network, asking Horizon's operations endpoint alone. It says
// nothing about whether the finding still stands: some were withdrawn because
// another endpoint serves the answer.
let findingStatus = {};
try {
  const register = JSON.parse(
    await fs.readFile(path.join(here, '..', 'corpus', 'findings.json'), 'utf8'),
  ).assigned ?? {};
  findingStatus = Object.fromEntries(
    Object.entries(register).map(([key, v]) => [key.split('/')[0], { id: v.id, status: v.status }]),
  );
} catch { /* the register is optional; a missing one leaves status unstated */ }

for (const r of results) {
  const f = findingStatus[r.shape];
  if (f) {
    r.finding = f.id;
    r.finding_status = f.status;
  }
}

const out = {
  measured_at: new Date().toISOString(),
  derived_by: decoder,
  purpose: doc.purpose,
  builds,
  same_build: sameBuild,
  same_core: sameCore,
  same_protocol: sameProtocol,
  cases: results,
  not_reproduced: doc.not_reproduced,
  summary: {
    cases: results.length,
    reproduced: results.filter((r) => r.reproduced).length,
    fixed: results.filter((r) => r.reproduced === false).length,
    // Of the mechanisms that still occur, how many belong to a finding that
    // has since been retracted. Published so the count of cases that "hold"
    // cannot be read as a count of live findings.
    reproduced_but_withdrawn: results.filter(
      (r) => r.reproduced && r.finding_status === 'withdrawn').length,
    reproduced_and_open: results.filter(
      (r) => r.reproduced && r.finding_status === 'open').length,
    errored,
  },
};

// Only a run that measured every case replaces the record, so neither a rate
// limit nor an expired case can put an absence where a measurement was.
if (!errored && !expired) await writeJson(RESULT, out);

log(`\n${out.summary.reproduced} of ${out.summary.cases} mechanisms still occur on the `
  + `public network, ${out.summary.reproduced_and_open} of them under a finding that is still `
  + `open and ${out.summary.reproduced_but_withdrawn} under one since withdrawn`
  + `${out.summary.fixed ? `, ${out.summary.fixed} no longer reproduce` : ''}`
  + `${expired ? `, ${expired} no longer served` : ''}`
  + `${errored ? `, ${errored} could not be measured` : ''}`);
log(errored || expired ? 'crosscheck/result.json was not changed: it keeps the last complete measurement'
  : 'written to crosscheck/result.json');

if (out.summary.fixed) {
  log(`${out.summary.fixed} no longer occurs. crosscheck/cases.json still says it does, so change it there.`);
}
process.exit(errored || out.summary.fixed ? 1 : 0);
