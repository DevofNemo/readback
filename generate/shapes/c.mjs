// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Group C: asset identity.
//
// An asset is a code and an issuer, and neither half identifies it alone. Most
// of the failures here come from a reader that keys on the code: two different
// assets collapse into one, an issued asset called XLM is reported as the
// native one, and a code of digits loses its leading zero on the way through a
// number.

import { Asset, LiquidityPoolAsset, Operation } from '@stellar/stellar-sdk';
import { issuedAsset, newAccount, send, trust } from '../lib/chain.mjs';

export const C1 = {
  id: 'C1',
  name: 'Five-character asset code',
  // Five characters is past the four-byte type and into the twelve-byte one,
  // where the code is padded with trailing zero bytes. A reader that compares
  // the padded bytes, or that trims the wrong end, has two different answers
  // for the same asset.
  async build() {
    const { issuer, asset } = await issuedAsset({ code: 'SHARE' });
    const holder = await newAccount('holder');
    await trust({ holder, asset, issuer, amount: '100' });
    const payee = await newAccount('payee');
    await trust({ holder: payee, asset });
    const { hash } = await send({
      source: holder,
      signers: holder,
      operations: Operation.payment({
        destination: payee.publicKey(),
        asset,
        amount: '5',
      }),
    });
    return [hash];
  },
};

export const C2 = {
  id: 'C2',
  name: 'Issued asset whose code is XLM',
  // Anybody may issue an asset called XLM, and it is not the native asset. A
  // reader that decides nativeness from the code credits an ordinary account's
  // token as the network's own currency.
  async build() {
    const { issuer, asset } = await issuedAsset({ code: 'XLM' });
    const holder = await newAccount('holder');
    await trust({ holder, asset, issuer, amount: '100' });
    const payee = await newAccount('payee');
    await trust({ holder: payee, asset });
    const { hash } = await send({
      source: holder,
      signers: holder,
      operations: Operation.payment({
        destination: payee.publicKey(),
        asset,
        amount: '7',
      }),
    });
    return [hash];
  },
};

export const C3 = {
  id: 'C3',
  name: 'Two assets with the same code in one transaction',
  // The same code from two issuers, moving in one transaction. A reader keyed
  // on the code alone sums two unrelated balances into one number and reports
  // it with a straight face.
  async build() {
    const first = await issuedAsset({ code: 'USD' });
    const second = await issuedAsset({ code: 'USD' });
    const holder = await newAccount('holder');
    await trust({ holder, asset: first.asset, issuer: first.issuer, amount: '100' });
    await trust({ holder, asset: second.asset, issuer: second.issuer, amount: '100' });

    const payee = await newAccount('payee');
    await trust({ holder: payee, asset: first.asset });
    await trust({ holder: payee, asset: second.asset });

    const { hash } = await send({
      source: holder,
      signers: holder,
      operations: [
        Operation.payment({ destination: payee.publicKey(), asset: first.asset, amount: '3' }),
        Operation.payment({ destination: payee.publicKey(), asset: second.asset, amount: '4' }),
      ],
    });
    return [hash];
  },
};

export const C4 = {
  id: 'C4',
  name: 'Pool share with no issuer',
  // A pool share is an asset with no issuer at all: it is identified by the
  // two assets it is made of and the fee between them. A reader whose asset
  // model requires an issuer has nowhere to put this.
  async build() {
    const { issuer, asset } = await issuedAsset({ code: 'POOLED' });
    const holder = await newAccount('holder');
    await trust({ holder, asset, issuer, amount: '100' });

    // The pool's two assets are held in a fixed order, and the native asset
    // sorts first.
    const pool = new LiquidityPoolAsset(Asset.native(), asset, 30);
    const { hash } = await send({
      source: holder,
      signers: holder,
      operations: Operation.changeTrust({ asset: pool }),
    });
    return [hash];
  },
};

export const C5 = {
  id: 'C5',
  name: 'Asset code of digits only',
  // Codes of digits, one of them with a leading zero. A reader that parses a
  // code as a number loses the zero and merges 0042 with 42, and the loss is
  // silent because both still look like codes afterwards.
  async build() {
    const first = await issuedAsset({ code: '0042' });
    const second = await issuedAsset({ code: '42' });
    const holder = await newAccount('holder');
    await trust({ holder, asset: first.asset, issuer: first.issuer, amount: '100' });
    await trust({ holder, asset: second.asset, issuer: second.issuer, amount: '100' });

    const payee = await newAccount('payee');
    await trust({ holder: payee, asset: first.asset });
    await trust({ holder: payee, asset: second.asset });

    const { hash } = await send({
      source: holder,
      signers: holder,
      operations: [
        Operation.payment({ destination: payee.publicKey(), asset: first.asset, amount: '1' }),
        Operation.payment({ destination: payee.publicKey(), asset: second.asset, amount: '2' }),
      ],
    });
    return [hash];
  },
};

export default [C1, C2, C3, C4, C5];
