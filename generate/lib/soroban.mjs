// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The contract side of the ledger, for the shapes that live on the seam.
//
// The contract shapes are about what happens when the same value
// moves under contract rules rather than classic ones: an asset that exists in
// both worlds at once, a transfer with no operation to match it, an amount
// wider than a classic one can hold, a balance that comes into being with no
// account operation anywhere. None of them can be built without a contract on
// the network first, which is why this file exists.
//
// A contract call is three steps rather than one. The transaction is built
// without knowing what it will touch, simulated so the network can say what it
// will touch and what it will cost, and only then signed and sent. Skipping
// the middle step is the usual reason a Soroban transaction fails for reasons
// that look like nothing to do with the call.

import { Contract, TransactionBuilder, rpc } from '@stellar/stellar-sdk';
import { FEE, NETWORK, settled } from './chain.mjs';

export const RPC = 'https://soroban-testnet.stellar.org';
// The same build-everything-send-nothing mode as the chain helper. Simulation
// is the one thing here that genuinely needs a host, so it is skipped: what the
// rehearsal reaches is the operation, its arguments and their encoding, which is
// where the mistakes in a contract shape live.
const { DRY } = await import('./chain.mjs');

const live = new rpc.Server(RPC);

/**
 * The RPC client, or a stand-in that answers locally.
 *
 * The stand-in wraps the client rather than guarding each call, because the
 * shape files reach for it directly: g.mjs calls getAccount and
 * prepareTransaction itself for the shapes that have to assemble their own
 * authorization, and guards written into the helpers below left those three
 * builders talking to a real network in a mode whose whole purpose is that they
 * cannot. Anything the stand-in does not cover says so by name rather than
 * failing as a connection error several frames away.
 */
export const soroban = DRY
  ? new Proxy(live, {
    get(target, prop) {
      if (prop === 'getAccount') {
        return async (address) => {
          const { Account } = await import('@stellar/stellar-sdk');
          return new Account(address, '1');
        };
      }
      if (prop === 'prepareTransaction') return async (tx) => tx;
      if (prop === 'simulateTransaction') {
        // A simulation answers with what the host would charge and what it would
        // authorize. There is no host here, so the answer is an empty one of the
        // right shape: no authorization entries, a void return, and a resource
        // footprint of nothing. Three shapes assemble their own authorization
        // from this, and with an empty entry list they assemble an envelope with
        // none, which is not the envelope the corpus holds but is every line of
        // the builder that decides what that envelope is.
        return async (tx) => {
          const sdk = await import('@stellar/stellar-sdk');
          const { Address, SorobanDataBuilder, xdr } = sdk;

          // One authorization entry rather than none. With an empty list the
          // three shapes that sign their own entries never reach the signing,
          // so a defect planted in that code passed the rehearsal; with an
          // entry of the right shape it runs. The address is whoever sent the
          // transaction, so the entry is one they could plausibly be asked to
          // sign.
          const source = tx?.source ?? Address.contract(Buffer.alloc(32)).toString();
          // The contract the transaction actually invokes, when it can be read
          // off the operation; a placeholder otherwise, since the entry only has
          // to be of the right shape.
          let invoked = null;
          try {
            invoked = tx.operations[0].func.invokeContract().contractAddress();
          } catch { /* not an invokeHostFunction, or a different arm */ }
          const entry = new xdr.SorobanAuthorizationEntry({
            credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
              new xdr.SorobanAddressCredentials({
                address: new Address(source).toScAddress(),
                nonce: xdr.Int64.fromString('1'),
                signatureExpirationLedger: 0,
                signature: xdr.ScVal.scvVoid(),
              }),
            ),
            rootInvocation: new xdr.SorobanAuthorizedInvocation({
              function: xdr.SorobanAuthorizedFunction
                .sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({
                  contractAddress: invoked
                    ?? Address.contract(Buffer.alloc(32)).toScAddress(),
                  functionName: 'transfer',
                  args: [],
                })),
              subInvocations: [],
            }),
          });

          return {
            // The SDK treats a response without this as a raw one and parses it
            // again, which reads a different shape and loses the result.
            _parsed: true,
            transactionData: new SorobanDataBuilder(),
            minResourceFee: '100000',
            result: { auth: [entry], retval: xdr.ScVal.scvVoid() },
            latestLedger: 1,
            events: [],
          };
        };
      }
      if (prop === 'getLatestLedger') return async () => ({ sequence: 1, dry: true });
      if (prop === 'sendTransaction') {
        return async (tx) => ({ status: 'PENDING', hash: Buffer.from(tx.hash()).toString('hex') });
      }
      if (prop === 'getTransaction') {
        return async (hash) => ({ status: 'SUCCESS', hash, dry: true });
      }
      const value = Reflect.get(target, prop);
      if (typeof value === 'function') {
        return () => {
          throw new Error(`soroban.${String(prop)} is not covered by the send-nothing mode`);
        };
      }
      return value;
    },
  })
  : live;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Simulate, assemble, sign and send, and wait for the ledger to hold it.
 *
 * `allowFailure` keeps the hash of a call the network refused, because some of
 * these shapes are about what an envelope carries rather than about the call
 * succeeding: an amount too wide for a classic balance is still in the
 * arguments after the transfer has been rejected.
 */
export async function sendContract({
  source,
  signers,
  operation,
  fee = String(Number(FEE) * 10),
  allowFailure = false,
  prepare = true,
}) {
  const { Account } = await import('@stellar/stellar-sdk');
  const account = DRY
    ? new Account(source.publicKey(), '1')
    : await soroban.getAccount(source.publicKey());
  let tx = new TransactionBuilder(account, { fee, networkPassphrase: NETWORK })
    .addOperation(operation)
    .setTimeout(120)
    .build();

  if (prepare && !DRY) {
    try {
      tx = await soroban.prepareTransaction(tx);
    } catch (e) {
      if (!allowFailure) throw new Error(`simulation refused it: ${e.message}`);
      // A call the host rejects outright cannot be prepared, and the shape
      // that wanted it needs the envelope on the ledger all the same. Sending
      // it unprepared gets it recorded as a failure, which is the shape.
    }
  }

  for (const signer of [signers].flat().filter(Boolean)) tx.sign(signer);
  return submit(tx, { allowFailure });
}

/**
 * The same for a call that somebody other than its source has to authorize.
 *
 * Simulation says which authorization entries the call needs. `authorize` is
 * given each one and the ledger it may be valid until, and returns it signed.
 * The source signs the envelope and nothing else: a holder who has signed an
 * entry must not sign the envelope too, which the network calls
 * tx_bad_auth_extra.
 */
export async function sendAuthorized({ source, operation, authorize, allowFailure = false }) {
  const account = await soroban.getAccount(source.publicKey());
  const unprepared = new TransactionBuilder(account, {
    fee: String(Number(FEE) * 10),
    networkPassphrase: NETWORK,
  }).addOperation(operation).setTimeout(120).build();

  const simulated = await soroban.simulateTransaction(unprepared);
  if (rpc.Api.isSimulationError(simulated)) {
    throw new Error(`simulation refused it: ${simulated.error}`);
  }
  const validUntil = (await soroban.getLatestLedger()).sequence + 200;
  const auth = await Promise.all(
    (simulated.result?.auth ?? []).map((entry) => authorize(entry, validUntil)));

  const tx = rpc.assembleTransaction(unprepared, {
    ...simulated,
    result: { ...simulated.result, auth },
  }).build();
  tx.sign(source);
  return submit(tx, { allowFailure });
}

/** Send a signed transaction and wait for the ledger to hold it. */
async function submit(tx, { allowFailure }) {
  const hash = Buffer.from(tx.hash()).toString('hex');

  // Built and signed, which is as far as this goes without a host.
  if (DRY) return { hash, successful: !allowFailure, result: null, dry: true };

  const sent = await soroban.sendTransaction(tx);
  // Refused before it reached a ledger, so there is no failure on it to keep.
  if (sent.status === 'ERROR') {
    throw new Error(`the network refused it: ${JSON.stringify(sent.errorResult ?? sent)}`);
  }

  for (let i = 0; i < 30; i += 1) {
    const got = await soroban.getTransaction(hash);
    if (got.status === 'SUCCESS') {
      await settled(hash);
      return { hash, successful: true, result: got };
    }
    if (got.status === 'FAILED') {
      if (!allowFailure) {
        throw new Error(`the call failed: ${JSON.stringify(got.resultXdr ?? '')}`.slice(0, 200));
      }
      await settled(hash);
      return { hash, successful: false, result: got };
    }
    await sleep(1000);
  }
  throw new Error(`${hash} never settled`);
}

/**
 * The contract that stands for a classic asset, deployed so the asset exists
 * in both worlds at once.
 *
 * Deployment is idempotent only in the sense that it fails loudly the second
 * time; the id is derived from the asset and the network, so it is the same id
 * either way and can be computed without asking.
 */
export async function deployAssetContract({ asset, deployer }) {
  const { Operation } = await import('@stellar/stellar-sdk');
  const id = asset.contractId(NETWORK);
  try {
    await sendContract({
      source: deployer,
      signers: deployer,
      operation: Operation.createStellarAssetContract({ asset }),
    });
  } catch (e) {
    // Already deployed is not a failure: the id is a function of the asset.
    if (!/already|exists/i.test(e.message)) throw e;
  }
  return id;
}

/** A call to a contract method, with its arguments already as ScVals. */
export function call(contractId, method, args) {
  return new Contract(contractId).call(method, ...args);
}
