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
  Account,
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


/**
 * Build everything, send nothing.
 *
 * The builders are the largest piece of code in this project that nothing runs
 * between captures, and almost all of what they do happens here rather than on
 * the network: a muxed address, an operation, a precondition, a contract call's
 * arguments are all assembled and signed locally, and only the submission needs
 * a ledger. In this mode the three places that touch the network stand aside, so
 * every builder runs its own code from end to end against nothing.
 *
 * It exists for the rehearsal and for nothing else. The scripts that write to
 * the corpus refuse to run while it is on, because a fixture built from a
 * transaction that was never submitted would be this kit inventing the ledger
 * it claims to read.
 */
export const DRY = process.env.READBACK_CAPTURE_DRY === '1';

// Sequence numbers for the accounts this mode invents, so a builder that sends
// twice from one source builds two different transactions.
const sequences = new Map();
const nextAccount = (address) => {
  const at = (sequences.get(address) ?? 0n) + 1n;
  sequences.set(address, at);
  return new Account(address, String(at));
};

const liveServer = new Horizon.Server(HORIZON);

/**
 * Horizon, or a stand-in that answers locally.
 *
 * The stand-in wraps the client rather than guarding the helpers below, because
 * the shape files reach for it directly: a.mjs submits a fee bump itself, and
 * six other builders do something similar, so guards written only into send()
 * left seven of them talking to a real network in a mode whose whole purpose is
 * that they cannot. Anything the stand-in does not cover says so by name.
 */
export const server = DRY
  ? new Proxy(liveServer, {
    get(target, prop) {
      if (prop === 'loadAccount') return async (address) => nextAccount(address);
      if (prop === 'submitTransaction') {
        return async (tx) => ({
          hash: Buffer.from(tx.hash()).toString('hex'), successful: true, dry: true,
        });
      }
      if (prop === 'claimableBalances') {
        // A balance id is assigned by the ledger that created the balance, so
        // there is nothing real to answer with here. The stand-in answers with
        // one of the right shape, derived from the claimant so that two
        // builders do not collide, which is enough for the transaction that
        // claims it to be built. Every answer this mode gives is invented; that
        // is what the mode is, and the builders that use this one are marked on
        // the rehearsal's report.
        const query = { records: [], _claimant: null };
        const chain_ = {
          claimant(address) { query._claimant = address; return chain_; },
          limit() { return chain_; },
          order() { return chain_; },
          async call() {
            const { createHash } = await import('node:crypto');
            // Eight hex of type prefix and sixty-four of hash, which is what
            // the SDK validates before it will build the claim.
            const id = `00000000${createHash('sha256')
              .update(String(query._claimant ?? 'none')).digest('hex')}`;
            return { records: [{ id, dry: true }] };
          },
        };
        return () => chain_;
      }
      if (prop === 'transactions') {
        return () => ({
          transaction: (hash) => ({ call: async () => ({ hash, ledger: 0, dry: true }) }),
        });
      }
      const value = Reflect.get(target, prop);
      if (typeof value === 'function') {
        return () => {
          throw new Error(`Horizon's ${String(prop)} is not covered by the send-nothing mode`);
        };
      }
      return value;
    },
  })
  : liveServer;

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
  // Nobody funds it, because nobody is going to spend from it.
  if (DRY) return kp;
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
  if (DRY) return nextAccount(address);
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

  // The envelope is built and signed by this point, which is everything the
  // rehearsal is for. The hash is the transaction's own, so it is the hash this
  // envelope would have had; it names no ledger entry, because there is none.
  if (DRY) return { hash, successful: !allowFailure, response: null, dry: true };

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
  if (DRY) return { hash, successful: !allowFailure, response: null, dry: true };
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
  if (DRY) return { hash, ledger: 0, dry: true };
  for (let i = 0; i < tries; i += 1) {
    try {
      const tx = await server.transactions().transaction(hash).call();
      if (tx.ledger) return tx;
    } catch { /* not indexed yet */ }
    await sleep(1000);
  }
  throw new Error(`${hash} never appeared in Horizon`);
}
