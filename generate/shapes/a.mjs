// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Group A: identity and address.
//
// Every shape here is about who a transaction says is involved, and every one
// of them is a place where the answer a reader gives is shorter than the truth
// the ledger holds. A muxed destination carries a subaccount number that only
// the transaction records. An operation can name a source of its own. A fee
// can be paid by somebody who appears nowhere else. A signature need not
// belong to the account acting.

import {
  Asset,
  MuxedAccount,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { FEE, NETWORK, load, newAccount, send, server, settled } from '../lib/chain.mjs';

/** An M-address over a G-address, carrying a subaccount number. */
function muxed(keypairOrAddress, id) {
  const address = typeof keypairOrAddress === 'string'
    ? keypairOrAddress
    : keypairOrAddress.publicKey();
  return new MuxedAccount(
    { accountId: () => address, sequenceNumber: () => '0', incrementSequenceNumber: () => {} },
    String(id),
  ).accountId();
}

export const A1 = {
  id: 'A1',
  name: 'Payment to a muxed account',
  // The subaccount number is the whole shape. A reader that stores the base
  // G-address has credited the right custodian and lost the customer.
  async build() {
    const payer = await newAccount('payer');
    const custodian = await newAccount('custodian');
    const destination = muxed(custodian, '1234567890123456789');
    const { hash } = await send({
      source: payer,
      signers: payer,
      operations: Operation.payment({
        destination,
        asset: Asset.native(),
        amount: '12.5',
        withMuxing: true,
      }),
    });
    return [hash];
  },
};

export const A3 = {
  id: 'A3',
  name: 'Operation source differs from transaction source',
  // Two accounts in one transaction, each paying from its own balance. A
  // reader that attributes every operation to the transaction source has the
  // money leaving the wrong account.
  async build() {
    const payer = await newAccount('transaction source');
    const other = await newAccount('operation source');
    const payee = await newAccount('payee');
    const { hash } = await send({
      source: payer,
      signers: [payer, other],
      operations: [
        Operation.payment({
          destination: payee.publicKey(),
          asset: Asset.native(),
          amount: '1',
        }),
        Operation.payment({
          source: other.publicKey(),
          destination: payee.publicKey(),
          asset: Asset.native(),
          amount: '2',
        }),
      ],
    });
    return [hash];
  },
};

export const A4 = {
  id: 'A4',
  name: 'Fee paid by a different account',
  // A fee bump is two transactions in one envelope, with two hashes and two
  // identities. The corpus keeps both, because the question the shape asks is
  // which of them a reader reports.
  async build() {
    const payer = await newAccount('inner source');
    const payee = await newAccount('payee');
    const sponsor = await newAccount('fee source');

    const account = await load(payer.publicKey());
    const inner = new TransactionBuilder(account, { fee: FEE, networkPassphrase: NETWORK })
      .addOperation(Operation.payment({
        destination: payee.publicKey(),
        asset: Asset.native(),
        amount: '3',
      }))
      .setTimeout(180)
      .build();
    inner.sign(payer);

    const bump = TransactionBuilder.buildFeeBumpTransaction(
      sponsor, String(Number(FEE) * 2), inner, NETWORK,
    );
    bump.sign(sponsor);

    const outerHash = Buffer.from(bump.hash()).toString('hex');
    const innerHash = Buffer.from(inner.hash()).toString('hex');
    await server.submitTransaction(bump);
    await settled(outerHash);
    await settled(innerHash);
    return [outerHash, innerHash];
  },
};

export const A5 = {
  id: 'A5',
  name: 'Account merge into a muxed account',
  // The merged balance is in the result rather than the operation, and the
  // destination is muxed, so a reader can lose the amount and the customer in
  // the same record. H1 asks about the amount; this asks about the identity.
  async build() {
    const leaving = await newAccount('account being merged');
    const custodian = await newAccount('custodian');
    const destination = muxed(custodian, '987654321');
    const { hash } = await send({
      source: leaving,
      signers: leaving,
      operations: Operation.accountMerge({ destination, withMuxing: true }),
    });
    return [hash];
  },
};

export const A6 = {
  id: 'A6',
  name: 'Transaction signed by a non-source signer',
  // The account acts, and somebody else authorises it. A reader that derives
  // who authorised a transaction from the signature hint, or that assumes the
  // source signed it, gets this wrong in a way nothing downstream can detect.
  async build() {
    const owner = await newAccount('account that acts');
    const signer = await newAccount('the signer');
    const payee = await newAccount('payee');

    // Give the signer full weight on the owner's account, and take the
    // owner's own key down to nothing, so the transaction below can carry one
    // signature and it cannot be the source's.
    await send({
      source: owner,
      signers: owner,
      operations: Operation.setOptions({
        signer: { ed25519PublicKey: signer.publicKey(), weight: 2 },
        masterWeight: 0,
        lowThreshold: 1,
        medThreshold: 1,
        highThreshold: 1,
      }),
    });

    const { hash } = await send({
      source: owner,
      signers: signer,
      operations: Operation.payment({
        destination: payee.publicKey(),
        asset: Asset.native(),
        amount: '1',
      }),
    });
    return [hash];
  },
};

export default [A1, A3, A4, A5, A6];
