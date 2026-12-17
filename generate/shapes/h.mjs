// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Group H: what the operation does not say.
//
// The shapes here all have the same structure. The transaction records what
// somebody asked for, and the thing a reader actually needs is somewhere else:
// in the result, in the meta, or in the second of two hashes. A reader built
// on operations alone can be complete, consistent, and missing the number.

import {
  Asset,
  LiquidityPoolAsset,
  Operation,
  TransactionBuilder,
  getLiquidityPoolId,
} from '@stellar/stellar-sdk';
import {
  FEE,
  NETWORK,
  issuedAsset,
  load,
  newAccount,
  send,
  server,
  settled,
  trust,
} from '../lib/chain.mjs';

/** A fee bump over an ordinary payment, returning both hashes. */
async function feeBumped() {
  const payer = await newAccount('inner source');
  const payee = await newAccount('payee');
  const sponsor = await newAccount('fee source');

  const account = await load(payer.publicKey());
  const inner = new TransactionBuilder(account, { fee: FEE, networkPassphrase: NETWORK })
    .addOperation(Operation.payment({
      destination: payee.publicKey(),
      asset: Asset.native(),
      amount: '2',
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
  return { outerHash, innerHash };
}

export const H1 = {
  id: 'H1',
  name: 'Merge amount lives only in the result',
  // The operation says where the balance went and not how much it was. The
  // amount exists once, in the result, and a reader that indexes operations
  // reports an account emptied of nothing.
  async build() {
    const leaving = await newAccount('account being merged');
    const destination = await newAccount('destination');
    const { hash } = await send({
      source: leaving,
      signers: leaving,
      operations: Operation.accountMerge({ destination: destination.publicKey() }),
    });
    return [hash];
  },
};

export const H2 = {
  id: 'H2',
  name: 'Inner result fee is always zero',
  // A fee bump carries two results, and the inner one says the fee was zero,
  // because the outer envelope paid it. A reader that sums fees from inner
  // results reports a network that runs for free.
  async build() {
    const { outerHash } = await feeBumped();
    return [outerHash];
  },
};

export const H3 = {
  id: 'H3',
  name: 'One offer operation, many trades of mixed types',
  // One operation filled by two trades of different kinds. A pool never
  // crosses against the order book, so a single hop can only be filled by one
  // of them; the payment below has two hops, the first crossing an ordinary
  // offer and the second coming out of a pool, and the result carries a claim
  // atom of each kind. A reader that records one trade per operation, or that
  // assumes every atom in the list is the same shape, loses most of what
  // happened here.
  async build() {
    const first = await issuedAsset({ code: 'HOPONE' });
    const second = await issuedAsset({ code: 'HOPTWO' });

    // Hop one: an ordinary offer selling the first asset for native.
    const maker = await newAccount('maker');
    await trust({ holder: maker, asset: first.asset, issuer: first.issuer, amount: '1000' });
    await send({
      source: maker,
      signers: maker,
      operations: Operation.manageSellOffer({
        selling: first.asset,
        buying: Asset.native(),
        amount: '500',
        price: '1',
      }),
    });

    // Hop two: a pool holding the first asset against the second.
    const [a, b] = [first.asset, second.asset]
      .sort((x, y) => (x.getCode() < y.getCode() ? -1 : 1));
    const pool = new LiquidityPoolAsset(a, b, 30);
    const poolId = Buffer.from(
      getLiquidityPoolId('constant_product', pool.getLiquidityPoolParameters()),
    ).toString('hex');

    const provider = await newAccount('liquidity provider');
    await trust({ holder: provider, asset: first.asset, issuer: first.issuer, amount: '1000' });
    await trust({ holder: provider, asset: second.asset, issuer: second.issuer, amount: '1000' });
    await send({
      source: provider,
      signers: provider,
      operations: Operation.changeTrust({ asset: pool }),
    });
    await send({
      source: provider,
      signers: provider,
      operations: Operation.liquidityPoolDeposit({
        liquidityPoolId: poolId,
        maxAmountA: '500',
        maxAmountB: '500',
        minPrice: '0.1',
        maxPrice: '10',
      }),
    });

    // Native in, through the offer, through the pool, out as the second asset.
    const taker = await newAccount('taker');
    await trust({ holder: taker, asset: second.asset });
    const { hash } = await send({
      source: taker,
      signers: taker,
      operations: Operation.pathPaymentStrictSend({
        sendAsset: Asset.native(),
        sendAmount: '20',
        destination: taker.publicKey(),
        destAsset: second.asset,
        destMin: '0.0000001',
        path: [first.asset],
      }),
    });
    return [hash];
  },
};

export const H4 = {
  id: 'H4',
  name: 'Pool deposit that moves two balances at once',
  // One operation, two assets leaving the depositor and a pool share arriving.
  // None of the three movements is a payment, and all of them are in the meta.
  async build() {
    const { issuer, asset } = await issuedAsset({ code: 'DEPOST' });
    const provider = await newAccount('provider');
    await trust({ holder: provider, asset, issuer, amount: '1000' });

    const pool = new LiquidityPoolAsset(Asset.native(), asset, 30);
    // getLiquidityPoolId hands back a plain Uint8Array here, which answers
    // toString('hex') with a list of decimal numbers. Third time this build
    // has done it, in three different places.
    const poolId = Buffer.from(
      getLiquidityPoolId('constant_product', pool.getLiquidityPoolParameters()),
    ).toString('hex');
    await send({
      source: provider,
      signers: provider,
      operations: Operation.changeTrust({ asset: pool }),
    });

    const { hash } = await send({
      source: provider,
      signers: provider,
      operations: Operation.liquidityPoolDeposit({
        liquidityPoolId: poolId,
        maxAmountA: '100',
        maxAmountB: '100',
        minPrice: '0.1',
        maxPrice: '10',
      }),
    });
    return [hash];
  },
};

export const H5 = {
  id: 'H5',
  name: 'One transaction under two identities',
  // The same payment answers to two different hashes, and which one a reader
  // reports decides whether anybody searching for it finds it.
  async build() {
    const { outerHash, innerHash } = await feeBumped();
    return [outerHash, innerHash];
  },
};

export const H6 = {
  id: 'H6',
  name: 'Set-aside balance whose identity is only in the result',
  // The operation creates the balance and does not name it. The identity
  // anyone will need in order to claim it, or to find it again, exists once,
  // in the result.
  async build() {
    const creator = await newAccount('creator');
    const claimant = await newAccount('claimant');
    const { Claimant } = await import('@stellar/stellar-sdk');
    const { hash } = await send({
      source: creator,
      signers: creator,
      operations: Operation.createClaimableBalance({
        asset: Asset.native(),
        amount: '9',
        claimants: [new Claimant(claimant.publicKey(), Claimant.predicateUnconditional())],
      }),
    });
    return [hash];
  },
};

export const H7 = {
  id: 'H7',
  name: 'Pool withdrawal whose amounts are only in the meta',
  // The mirror of H4, and a sharper trap. A withdrawal operation carries
  // min_amount_a and min_amount_b, which are floors the submitter would accept,
  // not the amounts that came back. The amounts that came back are in the meta
  // and nowhere else. A reader that shows the operation's own numbers shows a
  // user two figures that are almost always wrong and never flagged as wrong.
  async build() {
    const { issuer, asset } = await issuedAsset({ code: 'WTHDRW' });
    const provider = await newAccount('withdrawer');
    await trust({ holder: provider, asset, issuer, amount: '1000' });

    const pool = new LiquidityPoolAsset(Asset.native(), asset, 30);
    const poolId = Buffer.from(
      getLiquidityPoolId('constant_product', pool.getLiquidityPoolParameters()),
    ).toString('hex');
    await send({
      source: provider,
      signers: provider,
      operations: Operation.changeTrust({ asset: pool }),
    });

    await send({
      source: provider,
      signers: provider,
      operations: Operation.liquidityPoolDeposit({
        liquidityPoolId: poolId,
        maxAmountA: '100',
        maxAmountB: '100',
        minPrice: '0.1',
        maxPrice: '10',
      }),
    });

    // Floors well under what will actually come back, so that the operation's
    // own numbers and the real ones cannot be confused for each other.
    const { hash } = await send({
      source: provider,
      signers: provider,
      operations: Operation.liquidityPoolWithdraw({
        liquidityPoolId: poolId,
        amount: '50',
        minAmountA: '1',
        minAmountB: '1',
      }),
    });
    return [hash];
  },
};

export default [H1, H2, H3, H4, H5, H6, H7];
