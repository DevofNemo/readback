// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Group X: compositions.
//
// Each of these puts two shapes that a reader survives separately into one
// transaction. That is not a trick: it is what production traffic looks like,
// and it is where readers that handle each case with its own special path
// discover the paths do not compose. A fee bump is fine and a muxed
// destination is fine, and a fee-bumped payment to a muxed destination asks
// which hash and which account in the same breath.

import {
  Asset,
  AuthClawbackEnabledFlag,
  AuthRevocableFlag,
  Claimant,
  LiquidityPoolAsset,
  MuxedAccount,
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

function muxed(keypair, id) {
  const address = keypair.publicKey();
  return new MuxedAccount(
    { accountId: () => address, sequenceNumber: () => '0', incrementSequenceNumber: () => {} },
    String(id),
  ).accountId();
}

const poolIdFor = (pool) => Buffer.from(
  getLiquidityPoolId('constant_product', pool.getLiquidityPoolParameters()),
).toString('hex');

/** An issuer that can claw its asset back, and a holder that has some. */
async function clawbackPair(code) {
  const issuer = await newAccount('issuer');
  await send({
    source: issuer,
    signers: issuer,
    operations: Operation.setOptions({
      setFlags: AuthRevocableFlag | AuthClawbackEnabledFlag,
    }),
  });
  const asset = new Asset(code, issuer.publicKey());
  return { issuer, asset };
}

export const X1 = {
  id: 'X1',
  name: 'Fee-bumped payment to a muxed account',
  // Two hashes and two identities in one envelope. A reader has to pick a
  // hash to record the payment under and an account to credit, and the easy
  // answer is wrong on both counts.
  async build() {
    const payer = await newAccount('inner source');
    const custodian = await newAccount('custodian');
    const sponsor = await newAccount('fee source');

    const account = await load(payer.publicKey());
    const inner = new TransactionBuilder(account, { fee: FEE, networkPassphrase: NETWORK })
      .addOperation(Operation.payment({
        destination: muxed(custodian, '555000111222'),
        asset: Asset.native(),
        amount: '4.5',
        withMuxing: true,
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

export const X2 = {
  id: 'X2',
  name: 'Clawback through a sponsored trustline',
  // The balance is taken back by the issuer and the reserve keeping the
  // trustline on the ledger still belongs to the sponsor. Two books, and only
  // one of them moved.
  async build() {
    const { issuer, asset } = await clawbackPair('SPCLAW');
    const sponsor = await newAccount('sponsor');
    const holder = await newAccount('holder');

    await send({
      source: sponsor,
      signers: [sponsor, holder],
      operations: [
        Operation.beginSponsoringFutureReserves({ sponsoredId: holder.publicKey() }),
        Operation.changeTrust({ source: holder.publicKey(), asset }),
        Operation.endSponsoringFutureReserves({ source: holder.publicKey() }),
      ],
    });
    await send({
      source: issuer,
      signers: issuer,
      operations: Operation.payment({
        destination: holder.publicKey(),
        asset,
        amount: '40',
      }),
    });

    const { hash } = await send({
      source: issuer,
      signers: issuer,
      operations: Operation.clawback({
        from: holder.publicKey(),
        asset,
        amount: '15',
      }),
    });
    return [hash];
  },
};

export const X3 = {
  id: 'X3',
  name: 'Path payment through a pool to a muxed account',
  // The route is in the result and the recipient is in the destination, and
  // neither is where a reader looks first. The money came out of a pool rather
  // than from a counterparty, and it arrived at a subaccount rather than at
  // the account that holds it.
  async build() {
    const { issuer, asset } = await issuedAsset({ code: 'ROUTED' });

    const pool = new LiquidityPoolAsset(Asset.native(), asset, 30);
    const poolId = poolIdFor(pool);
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
        maxAmountA: '400',
        maxAmountB: '400',
        minPrice: '0.1',
        maxPrice: '10',
      }),
    });

    // The recipient trusts the asset under its own account; the payment names
    // a subaccount of it, which only the transaction records.
    const custodian = await newAccount('custodian');
    await trust({ holder: custodian, asset });
    const payer = await newAccount('payer');

    const { hash } = await send({
      source: payer,
      signers: payer,
      operations: Operation.pathPaymentStrictSend({
        sendAsset: Asset.native(),
        sendAmount: '20',
        destination: muxed(custodian, '42424242'),
        destAsset: asset,
        destMin: '0.0000001',
        path: [],
        withMuxing: true,
      }),
    });
    return [hash];
  },
};

export const X4 = {
  id: 'X4',
  name: 'Claimable balance created by a differing source, then clawed back',
  // The balance is created by an operation whose source is not the
  // transaction's, and destroyed later by its issuer. A reader that attributes
  // operations to the transaction source has the wrong creator, and one that
  // records only claims never learns it ended.
  async build() {
    const { issuer, asset } = await clawbackPair('XCBCLW');
    const payer = await newAccount('transaction source');
    const creator = await newAccount('operation source');
    const claimant = await newAccount('claimant');

    await trust({ holder: creator, asset, issuer, amount: '60' });

    const created = await send({
      source: payer,
      signers: [payer, creator],
      operations: [
        Operation.payment({
          destination: creator.publicKey(),
          asset: Asset.native(),
          amount: '1',
        }),
        Operation.createClaimableBalance({
          source: creator.publicKey(),
          asset,
          amount: '20',
          claimants: [new Claimant(claimant.publicKey(), Claimant.predicateUnconditional())],
        }),
      ],
    });

    const found = await server.claimableBalances()
      .claimant(claimant.publicKey()).limit(1).call();
    const balanceId = found.records[0]?.id;
    if (!balanceId) throw new Error('the claimable balance was not indexed');

    const clawed = await send({
      source: issuer,
      signers: issuer,
      operations: Operation.clawbackClaimableBalance({ balanceId }),
    });
    return [created.hash, clawed.hash];
  },
};

export default [X1, X2, X3, X4];
