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
  // One operation, filled from the order book and from a pool at the same
  // time. The trades are in the result, each of a different kind, and a reader
  // that records one trade per operation has lost most of what happened.
  async build() {
    const { issuer, asset } = await issuedAsset({ code: 'MIXED' });

    // A maker with an ordinary offer on the order book.
    const maker = await newAccount('maker');
    await trust({ holder: maker, asset, issuer, amount: '1000' });
    await send({
      source: maker,
      signers: maker,
      operations: Operation.manageSellOffer({
        selling: asset,
        buying: Asset.native(),
        amount: '5',
        price: '1',
      }),
    });

    // A pool holding the same pair, so the two sources of liquidity sit side
    // by side and one operation can take from both.
    const pool = new LiquidityPoolAsset(Asset.native(), asset, 30);
    // getLiquidityPoolId hands back a plain Uint8Array here, which answers
    // toString('hex') with a list of decimal numbers. Third time this build
    // has done it, in three different places.
    const poolId = Buffer.from(
      getLiquidityPoolId('constant_product', pool.getLiquidityPoolParameters()),
    ).toString('hex');
    const provider = await newAccount('liquidity provider');
    await trust({ holder: provider, asset, issuer, amount: '1000' });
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

    // A buyer taking more than the single offer holds, so the rest has to come
    // out of the pool and both kinds of trade land in one result.
    const taker = await newAccount('taker');
    await trust({ holder: taker, asset });
    const { hash } = await send({
      source: taker,
      signers: taker,
      operations: Operation.pathPaymentStrictSend({
        sendAsset: Asset.native(),
        sendAmount: '50',
        destination: taker.publicKey(),
        destAsset: asset,
        destMin: '0.0000001',
        path: [],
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

export default [H1, H2, H3, H4, H5, H6];
