// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Talking to testnet while building the corpus.
//
// The corpus is transactions that each carry one rare but entirely valid
// shape, and until now the scripts that built them were not in the
// repository: the recorded limit said the corpus could be verified and not
// rebuilt. This is the first half of removing that limit. It is the plumbing,
// deliberately small, and everything shape-specific lives in a builder of its
// own.
//
// Two rules hold throughout. Nothing here retries blindly, because a payment
// submitted twice is two payments, and nothing here reports success it has not
// read back from the network. A generator that lies about what it built would
// poison every fixture downstream of it, which is the one failure this project
// cannot absorb.

import {
  Asset,
  BASE_FEE,
  Horizon,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';

export const NETWORK = Networks.TESTNET;
// Testnet, unless something points this somewhere else. The override exists so
// that the builders can be called without reaching a real network: they are the
// largest piece of code in this project that nothing runs between captures, and
// a rehearsal that submitted transactions to testnet to prove they still load
// would be a worse cure than the disease. A rehearsal points both of these at a
// closed port, every builder fails at its first call, and a builder that fails
// before that fails for a reason worth knowing about.
export const HORIZON = process.env.READBACK_CAPTURE_HORIZON
  ?? 'https://horizon-testnet.stellar.org';
export const FRIENDBOT = process.env.READBACK_CAPTURE_FRIENDBOT
  ?? 'https://friendbot.stellar.org';

export const server = new Horizon.Server(HORIZON);

/** A fee high enough that a busy ledger does not quietly drop a build step. */
export const FEE = String(Number(BASE_FEE) * 100);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * A new account, funded by friendbot.
 *
 * Friendbot occasionally answers 503 or times out. That is a failure to ask
 * rather than a failure to create, so this checks whether the account exists
 * before trying again: funding the same account twice is harmless, but
 * treating a timeout as a definite failure and giving up is not.
 */
export async function newAccount(label = 'account') {
  const kp = Keypair.random();
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const res = await fetch(`${FRIENDBOT}?addr=${kp.publicKey()}`);
      if (res.ok) {
        await server.loadAccount(kp.publicKey());
        return kp;
      }
    } catch { /* fall through to the existence check */ }
    try {
      await server.loadAccount(kp.publicKey());
      return kp;
    } catch { /* not there yet */ }
    if (attempt < 4) await sleep(1500 * attempt);
  }
  throw new Error(`friendbot would not fund the ${label}`);
}

/** The account as the network has it now, for its sequence number. */
export async function load(address) {
  return server.loadAccount(address);
}

/**
 * Build, sign and submit one transaction, and return what the network recorded.
 *
 * `operations` may be a single operation or a list. `signers` are applied in
 * order. The returned hash is the one Horizon gives back, never one computed
 * here, so a hash that goes into the corpus is a hash the network has seen.
 */
export async function send({
  source,
  signers,
  operations,
  memo = null,
  fee = FEE,
  timebounds = 180,
  cond = null,
  allowFailure = false,
}) {
  const account = await load(source.publicKey ? source.publicKey() : source);
  let builder = new TransactionBuilder(account, { fee, networkPassphrase: NETWORK });
  for (const op of [operations].flat()) builder = builder.addOperation(op);
  if (memo) builder = builder.addMemo(memo);
  if (cond) {
    builder = builder.setTimeout(0);
    // Preconditions beyond a timeout are set on the built envelope by the
    // caller, because the builder's own API covers only some of them.
    builder = cond(builder);
  } else {
    builder = builder.setTimeout(timebounds);
  }
  const tx = builder.build();
  for (const signer of [signers].flat().filter(Boolean)) tx.sign(signer);

  // The hash of a signed envelope is fixed before it is sent, which matters
  // for the shapes that are meant to fail: Horizon's error body does not
  // reliably carry it, and a transaction the ledger refused still has to be
  // found again afterwards. Computing it is not trusting it; it is confirmed
  // by reading the transaction back from the network below.
  // tx.hash() hands back a plain Uint8Array in this build, and a plain
  // Uint8Array answers toString('hex') with a list of decimal numbers.
  const hash = Buffer.from(tx.hash()).toString('hex');

  try {
    const res = await server.submitTransaction(tx);
    return { hash: res.hash, successful: true, response: res };
  } catch (e) {
    const codes = e?.response?.data?.extras?.result_codes;
    // A transaction that failed on purpose is a shape in its own right: F1 is
    // a failed transaction that still consumed a fee, and it exists only
    // because the network recorded it after charging for it. tx_failed means
    // the ledger holds it. Anything else means it never got that far.
    if (allowFailure && codes?.transaction === 'tx_failed') {
      await settled(hash);
      return { hash, successful: false, codes };
    }
    const detail = codes ? JSON.stringify(codes) : (e?.message ?? String(e));
    throw new Error(`submit failed: ${detail}`);
  }
}

/**
 * Submit a transaction the caller built and signed itself.
 *
 * send() covers the ordinary case. Some shapes are about the envelope rather
 * than the operations in it, and those have to be assembled by hand.
 */
export async function submitBuilt(tx, { allowFailure = false } = {}) {
  const hash = Buffer.from(tx.hash()).toString('hex');
  try {
    const res = await server.submitTransaction(tx);
    return { hash: res.hash, successful: true, response: res };
  } catch (e) {
    const codes = e?.response?.data?.extras?.result_codes;
    if (allowFailure && codes?.transaction === 'tx_failed') {
      await settled(hash);
      return { hash, successful: false, codes };
    }
    throw new Error(`submit failed: ${codes ? JSON.stringify(codes) : (e?.message ?? e)}`);
  }
}

/** A transaction that is meant to fail, with its hash kept. */
export const sendExpectingFailure = (args) => send({ ...args, allowFailure: true });

/** An issued asset from a fresh issuer, and a holder already trusting it. */
export async function issuedAsset({ code, limit = '922337203685.4775807' } = {}) {
  const issuer = await newAccount('issuer');
  const asset = new Asset(code, issuer.publicKey());
  return { issuer, asset, limit };
}

/** Give an account a trustline to an asset, and optionally fund it. */
export async function trust({ holder, asset, issuer = null, amount = null, limit = null }) {
  await send({
    source: holder,
    signers: holder,
    operations: Operation.changeTrust({ asset, ...(limit ? { limit } : {}) }),
  });
  if (amount && issuer) {
    await send({
      source: issuer,
      signers: issuer,
      operations: Operation.payment({ destination: holder.publicKey(), asset, amount }),
    });
  }
}

/** Wait until Horizon can serve the transaction, so capture can read it. */
export async function settled(hash, tries = 12) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const tx = await server.transactions().transaction(hash).call();
      if (tx.ledger) return tx;
    } catch { /* not indexed yet */ }
    await sleep(1000);
  }
  throw new Error(`${hash} never appeared in Horizon`);
}
