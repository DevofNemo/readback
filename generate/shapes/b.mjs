// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Group B: amount and precision.
//
// Each builder constructs one shape on testnet and hands back the transaction
// hashes that carry it. Nothing here decides whether the shape came out right:
// that is the shape's own check in corpus/checks.mjs, run by capture against
// the bytes the network recorded. A builder that produced the wrong thing
// fails there, loudly, and writes no fixture.

import { Asset, Operation } from '@stellar/stellar-sdk';
import { issuedAsset, newAccount, send, sendExpectingFailure, trust } from '../lib/chain.mjs';

const INT64_MAX = '9223372036854775807';
const stroops = (n) => (BigInt(n) / 10000000n).toString() + '.'
  + (BigInt(n) % 10000000n).toString().padStart(7, '0');

export const B1 = {
  id: 'B1',
  name: 'Maximum amount',
  // Only an issuer can pay the int64 maximum, because the amount has to exist
  // and nobody holds that much of anything else. The trustline limit has to be
  // the maximum too, or the payment is rejected before it is recorded.
  async build() {
    const { issuer, asset } = await issuedAsset({ code: 'MAXAMT' });
    const holder = await newAccount('holder');
    await trust({ holder, asset, limit: stroops(INT64_MAX) });
    const { hash } = await send({
      source: issuer,
      signers: issuer,
      operations: Operation.payment({
        destination: holder.publicKey(),
        asset,
        amount: stroops(INT64_MAX),
      }),
    });
    return [hash];
  },
};

export const B2 = {
  id: 'B2',
  name: 'A single stroop',
  async build() {
    const payer = await newAccount('payer');
    const payee = await newAccount('payee');
    const { hash } = await send({
      source: payer,
      signers: payer,
      operations: Operation.payment({
        destination: payee.publicKey(),
        asset: Asset.native(),
        amount: '0.0000001',
      }),
    });
    return [hash];
  },
};

export const B3 = {
  id: 'B3',
  name: 'Offer price as a large ratio',
  // A price is two int32 fields, not a number. Both sides are chosen near the
  // int32 ceiling so that the ratio is one no binary float represents exactly,
  // which is the whole point of the shape.
  async build() {
    const { issuer, asset } = await issuedAsset({ code: 'RATIO' });
    const seller = await newAccount('seller');
    await trust({ holder: seller, asset, issuer, amount: '1000' });
    const { hash } = await send({
      source: seller,
      signers: seller,
      operations: Operation.manageSellOffer({
        selling: asset,
        buying: Asset.native(),
        amount: '1',
        price: { n: 2147483647, d: 2147483646 },
      }),
    });
    return [hash];
  },
};

export const B4 = {
  id: 'B4',
  name: 'Path payment with a zero destination minimum',
  // The destination minimum is a field in its own right and readers routinely
  // drop it. Sending native to native with an empty path keeps everything else
  // about the transaction ordinary, so the only unusual thing in it is the
  // field being measured.
  async build() {
    const payer = await newAccount('payer');
    const payee = await newAccount('payee');
    const { hash } = await send({
      source: payer,
      signers: payer,
      operations: Operation.pathPaymentStrictSend({
        sendAsset: Asset.native(),
        sendAmount: '1',
        destination: payee.publicKey(),
        destAsset: Asset.native(),
        destMin: '0.0000001',
        path: [],
      }),
    });
    return [hash];
  },
};

export const B5 = {
  id: 'B5',
  name: 'Multi-operation transaction whose total overflows',
  // One hundred payments, each comfortably inside the int64 ceiling, adding up
  // to more than it, and all of them accepted. The ledger is not overflowing:
  // no single balance exceeds what a balance can hold, because the payments
  // are split between two holders who each end up at the ceiling exactly. What
  // overflows is the sum a reader computes when it adds the operations of this
  // transaction together, which nothing in the protocol ever asked it to do
  // and which it will do in a 64-bit accumulator.
  //
  // An earlier version of this shape was built so that the ledger refused it,
  // which was easier and weaker: a reader deriving movements from a failed
  // transaction correctly derives none, so the shape asked nothing of it. The
  // transaction below succeeds, and every reader has to answer.
  async build() {
    const { issuer, asset } = await issuedAsset({ code: 'OVRFLW' });
    const first = await newAccount('first holder');
    const second = await newAccount('second holder');
    await trust({ holder: first, asset, limit: stroops(INT64_MAX) });
    await trust({ holder: second, asset, limit: stroops(INT64_MAX) });

    // Fifty payments to each holder, each one fiftieth of the ceiling, so each
    // trustline lands exactly at its limit and the transaction's declared
    // total is nearly twice what an int64 can hold.
    const each = (BigInt(INT64_MAX) / 50n).toString();
    const operations = [];
    for (let i = 0; i < 100; i += 1) {
      operations.push(Operation.payment({
        destination: (i % 2 === 0 ? first : second).publicKey(),
        asset,
        amount: stroops(each),
      }));
    }
    const { hash } = await send({
      source: issuer,
      signers: issuer,
      operations,
      fee: String(100 * 10000),
    });
    return [hash];
  },
};

export default [B1, B2, B3, B4, B5];
