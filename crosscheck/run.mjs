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
// What this is not: it is not the fifty-one shapes re-measured on the public
// network. Most of those shapes exist only because somebody constructed them on
// purpose, and nobody constructs a path payment through a pool to a muxed
// account by accident. This reproduces the mechanism each finding rests on, in
// live traffic, and says plainly where it could not.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sameValue } from '../src/verdict.mjs';
import { decodeStdin, decoderVersion } from '../src/canonical.mjs';
import { opResults, opResultArm, arm } from '../src/xdrpath.mjs';
import { transactionHash } from '../src/validate.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

const TESTNET = 'https://horizon-testnet.stellar.org';
const PUBLIC = 'https://horizon.stellar.org';

const quiet = process.argv.includes('--quiet');
const log = (...a) => { if (!quiet) console.log(...a); };

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  return res.json();
}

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
    return { value: { amount: op.amount } };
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
    return { value: { balance_id: op.balance_id } };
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
    return { value: { result_codes: codes } };
  },
};

const doc = JSON.parse(await fs.readFile(path.join(here, 'cases.json'), 'utf8'));
const decoder = await decoderVersion();

log('Horizon deployments');
const builds = {
  testnet: await build(TESTNET),
  public: await build(PUBLIC),
};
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

for (const kase of doc.cases) {
  const hash = transactionHash(kase.hash);
  try {
    const record = await getJson(`${PUBLIC}/transactions/${hash}`);
    const result = await decodeStdin('TransactionResult', record.result_xdr);
    const ledger = LEDGER_ANSWER[kase.shape](result);
    const served = await HORIZON_ANSWER[kase.shape](hash);
    // Reproduced used to mean "Horizon said absent", which asks about the
    // shape of the reply and not about the answer. A finding is that the
    // ledger's answer cannot be got from Horizon, and serving a wrong number
    // fails that just as serving nothing does; recorded the old way it came
    // out as FIXED, which is the one verdict this file must never give
    // wrongly. Horizon now has to serve the ledger's own answer to clear it.
    const disagreements = 'value' in served
      ? Object.keys(ledger).filter((k) => !sameValue(ledger[k], served.value?.[k]))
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
    log(`           Horizon ${how}${'value' in served ? `: ${JSON.stringify(served.value)}` : ''}`);
  } catch (e) {
    errored += 1;
    results.push({ shape: kase.shape, hash, error: e.message });
    log(`  ERROR    ${kase.shape.padEnd(3)} ${e.message}`);
  }
}

// The status each case's finding now has. A case here demonstrates that a
// mechanism occurs on the public network; it says nothing about whether the
// finding built on that mechanism still stands. Three of these findings were
// withdrawn on 15 December, because the adapter had read Horizon's operations
// endpoint and not its effects endpoint, and this check still asks the
// operations endpoint alone, so it goes on recording `reproduced: true` for
// them. That is correct about the mechanism and was published beside the word
// "finding" with nothing saying the finding had been retracted. The status is
// carried here so neither the file nor the page can present a withdrawn
// finding as one that holds.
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

await fs.writeFile(
  path.join(here, 'result.json'),
  `${JSON.stringify(out, null, 2)}\n`);

log(`\n${out.summary.reproduced} of ${out.summary.cases} mechanisms still occur on the `
  + `public network, ${out.summary.reproduced_and_open} of them under a finding that is still `
  + `open and ${out.summary.reproduced_but_withdrawn} under one since withdrawn`
  + `${out.summary.fixed ? `, ${out.summary.fixed} no longer reproduce` : ''}`
  + `${errored ? `, ${errored} could not be measured` : ''}`);
log(`written to crosscheck/result.json`);

process.exit(errored ? 1 : 0);
