// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The transaction that carried the attestation, kept so it can be checked
// after the network has forgotten it.
//
// Testnet is cleared from time to time, and the contract's record goes with it.
// The signed envelope does not need the network: its hash, its signature and
// the run id and result hash inside it can all be recomputed from the bytes.
//
// What that proves is limited. It shows who signed what. The close time rests
// on a ledger header kept beside it, and nothing here shows that validators
// agreed on that header or that this transaction was in that ledger.

import { createHash } from 'node:crypto';
import path from 'node:path';
import { Address, Keypair, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { getJson } from './http.mjs';

export const EVIDENCE = path.join('corpus', 'attestation-evidence.json');

export const HORIZON = { testnet: 'https://horizon-testnet.stellar.org' };
const PASSPHRASE = { testnet: 'Test SDF Network ; September 2015' };

const hex = (bytes) => Buffer.from(bytes).toString('hex');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const seconds = (n) => new Date(Number(n) * 1000).toISOString().replace(/\.\d+Z$/, 'Z');

/**
 * What a signed envelope says it records, or null when it is not one call to a
 * contract's `record`.
 */
export function readAttestation(envelope, network) {
  const passphrase = PASSPHRASE[network];
  if (!passphrase) throw new Error(`no passphrase is known for ${network}`);
  const tx = TransactionBuilder.fromXDR(envelope, passphrase);
  const op = tx.operations?.length === 1 ? tx.operations[0] : null;
  const call = op?.type === 'invokeHostFunction' ? op.func.invokeContract : null;
  if (!call || String(call.functionName) !== 'record' || call.args.length !== 2
    || call.args.some((a) => a.type !== 'scvBytes')) return null;
  const hash = tx.hash();
  const signer = Keypair.fromPublicKey(tx.source);
  return {
    transaction: hex(hash),
    source: tx.source,
    contract: Address.fromScAddress(call.contractAddress).toString(),
    run_id: hex(call.args[0].bytes.value),
    result_hash: hex(call.args[1].bytes.value),
    signed: tx.signatures.some((s) => signer.verify(hash, s.signature.value ?? s.signature)),
  };
}

/** The hash a successful `record` leaves in the result: its return value, and no events. */
function recordedAtHash(closedAt) {
  const returned = Buffer.alloc(16);
  returned.writeUInt32BE(5, 0); // ScVal::U64, then the time, then an empty event list
  returned.writeBigUInt64BE(BigInt(Math.floor(Date.parse(closedAt) / 1000)), 4);
  return sha256(returned);
}

/**
 * Every way the kept transaction fails to support a record.
 *
 * @param {object} evidence  the document at EVIDENCE, or the same shape from Horizon
 * @param {object} record    corpus/attestation.json, or the part of it to hold it to
 */
export function evidenceProblems(evidence, record) {
  const problems = [];
  const same = (what, found, wanted) => {
    if (wanted !== undefined && wanted !== null && found !== wanted) {
      problems.push(`${what}: the record says ${wanted}, the bytes say ${found}`);
    }
  };

  let said;
  try { said = readAttestation(evidence.envelope_xdr, evidence.network); } catch (e) {
    return [`the envelope does not decode: ${e.message}`];
  }
  if (!said) return ['the envelope is not one call to record a run'];
  same('transaction', said.transaction, evidence.transaction);
  for (const key of ['transaction', 'contract', 'run_id', 'result_hash']) {
    same(key, said[key], record[key]);
  }
  same('signer', said.source, record.read_with);
  if (!said.signed) problems.push(`no signature on it is from ${said.source}`);

  try {
    const { result } = xdr.TransactionResult.fromXDR(evidence.result_xdr, 'base64');
    const outcome = result.type === 'txSuccess' ? result.results[0].tr.invokeHostFunctionResult : null;
    if (outcome?.type !== 'invokeHostFunctionSuccess') {
      problems.push('the kept result is not a success');
    } else if (hex(outcome.success.value) !== recordedAtHash(evidence.closed_at)) {
      problems.push(`the kept result did not return ${evidence.closed_at}`);
    }
  } catch (e) { problems.push(`the result does not decode: ${e.message}`); }

  try {
    const bytes = Buffer.from(evidence.ledger_header_xdr, 'base64');
    const header = xdr.LedgerHeader.fromXDR(bytes);
    same('ledger hash', sha256(bytes), evidence.ledger_hash);
    for (const doc of [evidence, record]) {
      same('ledger', header.ledgerSeq, doc.ledger);
      same('closed_at', seconds(header.scpValue.closeTime), doc.closed_at);
    }
  } catch (e) { problems.push(`the ledger header does not decode: ${e.message}`); }
  return problems;
}

/** The evidence for one transaction, read from Horizon. Throws when it cannot be. */
export async function fetchEvidence(hash, network, horizon = HORIZON[network]) {
  if (!horizon) throw new Error(`no Horizon is known for ${network}`);
  const tx = await getJson(`${horizon}/transactions/${hash}`);
  const ledger = await getJson(`${horizon}/ledgers/${tx.ledger}`);
  return {
    note: 'The signed transaction that recorded the run in attestation.json, kept so that it can '
      + 'be checked offline with `node generate/attest.mjs --verify --offline`. It shows who '
      + 'signed which hash. It does not prove that the network accepted it or when.',
    network,
    transaction: tx.hash,
    ledger: tx.ledger,
    closed_at: tx.created_at,
    envelope_xdr: tx.envelope_xdr,
    result_xdr: tx.result_xdr,
    ledger_hash: ledger.hash,
    ledger_header_xdr: ledger.header_xdr,
  };
}

/**
 * Whether the network is still the one the record was written on.
 *
 * 'same', 'reset', or 'unknown' when nothing answered or the answer settles
 * nothing. A missing ledger alone is not a reset: Horizon also trims history.
 */
export async function networkState(evidence, horizon = HORIZON[evidence?.network]) {
  if (!evidence?.ledger_hash || !horizon) return 'unknown';
  try {
    const { hash } = await getJson(`${horizon}/ledgers/${evidence.ledger}`);
    return hash === evidence.ledger_hash ? 'same' : 'reset';
  } catch (e) {
    if (e.status !== 404) return 'unknown';
  }
  try {
    const { history_latest_ledger: latest } = await getJson(`${horizon}/`);
    return Number.isInteger(latest) && latest < evidence.ledger ? 'reset' : 'unknown';
  } catch { return 'unknown'; }
}
