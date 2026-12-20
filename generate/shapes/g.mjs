// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Group G, and the two shapes elsewhere that need a contract: the Soroban seam.
// Also builds: A2, F7. They belong to their own groups in the corpus and are
// built here because they need the contract machinery below, so anyone looking
// for them in a.mjs or f.mjs is looking in the right place and the wrong file.
//
// The same ledger holds two ways of moving value, and these are the places
// where a reader built for one of them meets the other. An asset that exists
// classically and as a contract at the same time. A transfer with no operation
// to match it. An amount wider than a classic balance can hold, which is legal
// on the contract side. A ledger entry that comes into existence with no
// operation that says so. An authorization given by somebody other than the
// account that sent the transaction.

import {
  Address,
  Asset,
  Keypair,
  StrKey,
  TransactionBuilder,
  authorizeEntry,
  nativeToScVal,
  rpc,
  xdr,
} from '@stellar/stellar-sdk';
import { FEE, NETWORK, issuedAsset, load, newAccount, settled, trust } from '../lib/chain.mjs';
import { call, deployAssetContract, sendContract, soroban } from '../lib/soroban.mjs';

const i128 = (value) => nativeToScVal(String(value), { type: 'i128' });
const INT64_MAX = 9223372036854775807n;

/** A classic asset that also exists as a contract, with a holder who has some. */
async function seamAsset(code, { amount = '1000' } = {}) {
  const issuer = await newAccount('issuer');
  const asset = new Asset(code, issuer.publicKey());
  const contractId = await deployAssetContract({ asset, deployer: issuer });
  const holder = await newAccount('holder');
  await trust({ holder, asset, issuer, amount });
  return { issuer, asset, contractId, holder };
}

export const G1 = {
  id: 'G1',
  name: 'One asset moving in both worlds',
  // The asset is a classic trustline and a contract balance at once. The
  // transfer is a contract call, and the trustlines move in the meta, so a
  // reader watching operations sees a host function and a reader watching
  // events sees a transfer, and only together do they see the money.
  async build() {
    const { contractId, holder, asset, issuer } = await seamAsset('BOTHWD');
    const other = await newAccount('counterparty');
    await trust({ holder: other, asset });

    const { hash } = await sendContract({
      source: holder,
      signers: holder,
      operation: call(contractId, 'transfer', [
        new Address(holder.publicKey()).toScVal(),
        new Address(other.publicKey()).toScVal(),
        i128(250 * 10000000),
      ]),
    });
    return [hash];
  },
};

export const G2 = {
  id: 'G2',
  name: 'Contract transfer made on behalf of another account',
  // The transaction is sent by one account and authorized by another, and the
  // authorization is an entry in the operation rather than a signature on the
  // envelope. A reader that treats the transaction source as the actor has the
  // wrong party in every record of this.
  async build() {
    const { contractId, holder, asset } = await seamAsset('ONBHLF');
    const recipient = await newAccount('recipient');
    await trust({ holder: recipient, asset });
    const submitter = await newAccount('submitter');

    // The holder authorizes the transfer; the submitter sends and pays for the
    // transaction. prepareTransaction fills in the authorization entry for the
    // holder, and signing it is what makes the two accounts distinct here.
    // The authorization is an entry inside the operation, signed by the
    // holder, not a signature on the envelope. Signing the envelope with the
    // holder as well is what the network calls tx_bad_auth_extra: it is one
    // signature too many, because the holder never needed to sign the
    // transaction, only the thing being authorized.
    const account = await soroban.getAccount(submitter.publicKey());
    const operation = call(contractId, 'transfer', [
      new Address(holder.publicKey()).toScVal(),
      new Address(recipient.publicKey()).toScVal(),
      i128(100 * 10000000),
    ]);
    const unprepared = new TransactionBuilder(account, {
      fee: String(Number(FEE) * 10),
      networkPassphrase: NETWORK,
    }).addOperation(operation).setTimeout(120).build();

    const simulated = await soroban.simulateTransaction(unprepared);
    if (rpc.Api.isSimulationError(simulated)) {
      throw new Error(`simulation refused it: ${simulated.error}`);
    }

    const validUntil = (await soroban.getLatestLedger()).sequence + 200;
    const signedAuth = await Promise.all(
      (simulated.result?.auth ?? []).map((entry) => authorizeEntry(
        entry, holder, validUntil, NETWORK,
      )),
    );

    const assembled = rpc.assembleTransaction(unprepared, {
      ...simulated,
      result: { ...simulated.result, auth: signedAuth },
    }).build();
    assembled.sign(submitter);

    const hash = Buffer.from(assembled.hash()).toString('hex');
    const sent = await soroban.sendTransaction(assembled);
    if (sent.status === 'ERROR') {
      throw new Error(`the network refused it: ${JSON.stringify(sent.errorResult ?? sent)}`);
    }
    for (let i = 0; i < 30; i += 1) {
      const got = await soroban.getTransaction(hash);
      if (got.status === 'SUCCESS') break;
      if (got.status === 'FAILED') throw new Error('the call failed');
      await new Promise((r) => setTimeout(r, 1000));
    }
    await settled(hash);
    return [hash];
  },
};

export const G3 = {
  id: 'G3',
  name: 'Contract amount above the classic maximum',
  // A contract balance is a 128-bit number. A classic one is 64 bits. This
  // mints an amount the classic ledger could not represent, to a contract
  // address that can hold it, and a reader storing amounts in an int64 has
  // nowhere to put the result.
  async build() {
    const issuer = await newAccount('issuer');
    const asset = new Asset('WIDE', issuer.publicKey());
    const contractId = await deployAssetContract({ asset, deployer: issuer });

    // The recipient is a contract rather than an account, because only a
    // contract balance is wide enough to hold this.
    const other = await newAccount('other issuer');
    const otherAsset = new Asset('HOLDER', other.publicKey());
    const otherContract = await deployAssetContract({ asset: otherAsset, deployer: other });

    const amount = INT64_MAX + 1000n;
    const { hash } = await sendContract({
      source: issuer,
      signers: issuer,
      operation: call(contractId, 'mint', [
        new Address(otherContract).toScVal(),
        i128(amount),
      ]),
    });
    return [hash];
  },
};

export const G4 = {
  id: 'G4',
  name: 'Balance created with no classic operation',
  // An account comes into existence because a contract moved native assets to
  // it. There is no create_account operation anywhere in the transaction, and
  // a reader that learns about new accounts from that operation never hears
  // about this one.
  async build() {
    const payer = await newAccount('payer');
    const fresh = Keypair.random();
    const nativeContract = Asset.native().contractId(NETWORK);

    const { hash } = await sendContract({
      source: payer,
      signers: payer,
      operation: call(nativeContract, 'transfer', [
        new Address(payer.publicKey()).toScVal(),
        new Address(fresh.publicKey()).toScVal(),
        i128(5 * 10000000),
      ]),
    });
    return [hash];
  },
};

export const G6 = {
  id: 'G6',
  name: 'Trustline created by a contract, with no operation to key on',
  // The defect class behind stellar/wallet-backend#731, built so that it can be
  // measured rather than described.
  //
  // CAP-73 gives a Stellar Asset Contract a trust(address) entry point. Calling
  // it for a classic account creates that account's trustline for the asset,
  // and the transaction holds one host function invocation and nothing else: no
  // change_trust operation, and for a classic account no contract event either.
  // An indexer that learns about trustlines from change_trust, or from contract
  // events, records that something was invoked and not that an account can now
  // hold an asset it could not hold a moment ago.
  //
  // That is not hypothetical. wallet-backend shipped exactly this gap and fixed
  // it in #734 by walking the ledger entry changes for created trustlines.
  async build() {
    const { issuer, asset } = await issuedAsset({ code: 'TRUSTC' });
    const contractId = await deployAssetContract({ asset, deployer: issuer });

    // A funded account with no trustline for this asset. Whatever trustline
    // exists afterwards can only have come from the contract call.
    const holder = await newAccount('trust-target');

    // The account has to authorize this itself: a trustline consumes its own
    // reserve, so the contract cannot create one for somebody who has not
    // agreed to it. Signing only as the issuer traps the invocation, which is
    // what the first version of this shape did.
    const account = await load(issuer.publicKey());
    const operation = call(contractId, 'trust', [
      new Address(holder.publicKey()).toScVal(),
    ]);
    const unprepared = new TransactionBuilder(account, {
      fee: String(Number(FEE) * 10),
      networkPassphrase: NETWORK,
    }).addOperation(operation).setTimeout(120).build();

    const simulated = await soroban.simulateTransaction(unprepared);
    if (rpc.Api.isSimulationError(simulated)) {
      throw new Error(`simulation refused it: ${simulated.error}`);
    }

    const validUntil = (await soroban.getLatestLedger()).sequence + 200;
    const signedAuth = await Promise.all(
      (simulated.result?.auth ?? []).map((entry) => authorizeEntry(
        entry, holder, validUntil, NETWORK,
      )),
    );

    const assembled = rpc.assembleTransaction(unprepared, {
      ...simulated,
      result: { ...simulated.result, auth: signedAuth },
    }).build();
    assembled.sign(issuer);

    const hash = Buffer.from(assembled.hash()).toString('hex');
    const sent = await soroban.sendTransaction(assembled);
    if (sent.status === 'ERROR') {
      throw new Error(`the network refused it: ${JSON.stringify(sent.errorResult ?? sent)}`);
    }
    for (let i = 0; i < 30; i += 1) {
      const got = await soroban.getTransaction(hash);
      if (got.status === 'SUCCESS') return [hash];
      if (got.status === 'FAILED') {
        throw new Error(`the call failed: ${JSON.stringify(got.resultXdr ?? got)}`);
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error('the call did not settle');
  },
};

export const F7 = {
  id: 'F7',
  name: 'Contract event with no matching operation',
  // The transaction holds one host function invocation and nothing else, and
  // the value moves in an event. A reader that builds its ledger out of
  // operations records that something was invoked and not that anybody was
  // paid.
  async build() {
    const { contractId, holder, asset } = await seamAsset('EVENTD');
    const recipient = await newAccount('recipient');
    await trust({ holder: recipient, asset });

    const { hash } = await sendContract({
      source: holder,
      signers: holder,
      operation: call(contractId, 'transfer', [
        new Address(holder.publicKey()).toScVal(),
        new Address(recipient.publicKey()).toScVal(),
        i128(33 * 10000000),
      ]),
    });
    return [hash];
  },
};

export const A2 = {
  id: 'A2',
  name: 'Transfer to a muxed contract address',
  // The classic muxed account has a contract-side counterpart: an address that
  // names a contract and a subaccount inside it. It is a different strkey with
  // a different prefix, and a reader that recognises C addresses and G
  // addresses does not recognise this one at all.
  async build() {
    const { contractId, holder } = await seamAsset('MUXCON');
    const other = await newAccount('other issuer');
    const otherAsset = new Asset('TARGET', other.publicKey());
    const target = await deployAssetContract({ asset: otherAsset, deployer: other });

    // A muxed contract address is the contract's own 32 bytes followed by an
    // eight-byte subaccount number. The helper takes that buffer rather than
    // the two parts, which is easy to get wrong and fails as an offset error
    // a long way from the cause.
    const muxId = Buffer.alloc(8);
    muxId.writeBigUInt64BE(7654321n);
    const destination = Address.muxedContract(
      Buffer.concat([StrKey.decodeContract(target), muxId]),
    );
    const { hash } = await sendContract({
      source: holder,
      signers: holder,
      operation: call(contractId, 'transfer', [
        new Address(holder.publicKey()).toScVal(),
        destination.toScVal(),
        i128(10000000),
      ]),
      allowFailure: true,
    });
    return [hash];
  },
};

export const G5 = {
  id: 'G5',
  name: 'Delegated authentication',
  // Protocol 30 lets an address authorize a call through delegates rather than
  // by signing for itself, and the credentials carry a tree of them. A reader
  // that asks an authorization entry for its address, and expects one, finds a
  // shape it has no branch for.
  async build() {
    const { contractId, holder, asset } = await seamAsset('DELEGA');
    const recipient = await newAccount('recipient');
    await trust({ holder: recipient, asset });
    const delegate = await newAccount('delegate');

    const account = await soroban.getAccount(holder.publicKey());
    const operation = call(contractId, 'transfer', [
      new Address(holder.publicKey()).toScVal(),
      new Address(recipient.publicKey()).toScVal(),
      i128(10000000),
    ]);
    const unprepared = new TransactionBuilder(account, {
      fee: String(Number(FEE) * 10),
      networkPassphrase: NETWORK,
    }).addOperation(operation).setTimeout(120).build();

    const simulated = await soroban.simulateTransaction(unprepared);
    if (rpc.Api.isSimulationError(simulated)) {
      throw new Error(`simulation refused it: ${simulated.error}`);
    }

    const validUntil = (await soroban.getLatestLedger()).sequence + 200;
    // The generated XDR types in this build expose their fields as plain
    // properties rather than as accessor functions, which is the same thing
    // the js-sdk subject has to work around when it reads a decoded value.
    const field = (o, name) => (typeof o?.[name] === 'function' ? o[name]() : o?.[name]);

    const entries = (simulated.result?.auth ?? []).map((entry) => {
      const signed = entry;
      const credentials = field(signed, 'credentials');
      const arm = field(credentials, 'switch');
      const armName = typeof arm === 'object' ? arm?.name : arm;
      // Source-account credentials carry no address to delegate from, so the
      // entry is rebuilt around an address credential for the holder first.
      const addressCredentials = armName === 'sorobanCredentialsAddress'
        ? field(credentials, 'address')
        : new xdr.SorobanAddressCredentials({
          address: new Address(holder.publicKey()).toScAddress(),
          nonce: xdr.Int64.fromString(String(Date.now())),
          signatureExpirationLedger: validUntil,
          signature: xdr.ScVal.scvVoid(),
        });

      const delegated = new xdr.SorobanAddressCredentialsWithDelegates({
        addressCredentials,
        delegates: [
          new xdr.SorobanDelegateSignature({
            address: new Address(delegate.publicKey()).toScAddress(),
            signature: xdr.ScVal.scvVoid(),
            nestedDelegates: [],
          }),
        ],
      });

      return new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsAddressWithDelegates(delegated),
        rootInvocation: field(signed, 'rootInvocation'),
      });
    });

    const assembled = rpc.assembleTransaction(unprepared, {
      ...simulated,
      result: { ...simulated.result, auth: entries },
    }).build();
    assembled.sign(holder);

    const hash = Buffer.from(assembled.hash()).toString('hex');
    const sent = await soroban.sendTransaction(assembled);
    if (sent.status === 'ERROR') {
      throw new Error(`the network refused the envelope: `
        + `${JSON.stringify(sent.errorResult ?? sent).slice(0, 200)}`);
    }
    // The call is expected to fail: nothing here produces a delegate signature
    // the host will accept, and the shape is what the envelope carries rather
    // than whether the transfer went through.
    for (let i = 0; i < 30; i += 1) {
      const got = await soroban.getTransaction(hash);
      if (got.status === 'SUCCESS' || got.status === 'FAILED') break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    await settled(hash);
    return [hash];
  },
};

export default [G1, G2, G3, G4, F7, A2, G5, G6];
