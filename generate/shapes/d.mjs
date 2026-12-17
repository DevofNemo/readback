// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Group D: authorization and trustlines.
//
// A trustline is not a boolean. It can be authorized, half-authorized so that
// existing obligations survive while new ones cannot be made, or not
// authorized at all; it can be clawed back by its issuer; and it can refuse to
// close because something else on the ledger still points at it. Readers that
// model it as held or not held lose every one of those states.

import {
  Asset,
  AuthClawbackEnabledFlag,
  AuthRequiredFlag,
  AuthRevocableFlag,
  Claimant,
  LiquidityPoolAsset,
  Operation,
  StrKey,
  xdr,
} from '@stellar/stellar-sdk';
import {
  newAccount,
  send,
  sendExpectingFailure,
  server,
  trust,
} from '../lib/chain.mjs';

const AUTHORIZED = 1;
const MAINTAIN_LIABILITIES = 2;

/** An issuer whose asset can be authorized, revoked and clawed back. */
async function controllingIssuer(code, { clawback = false } = {}) {
  const issuer = await newAccount('issuer');
  await send({
    source: issuer,
    signers: issuer,
    operations: Operation.setOptions({
      setFlags: AuthRequiredFlag | AuthRevocableFlag
        | (clawback ? AuthClawbackEnabledFlag : 0),
    }),
  });
  return { issuer, asset: new Asset(code, issuer.publicKey()) };
}

/** A holder with a trustline the issuer has authorized, and some of the asset. */
async function authorizedHolder({ issuer, asset, amount = '100' }) {
  const holder = await newAccount('holder');
  await send({
    source: holder,
    signers: holder,
    operations: Operation.changeTrust({ asset }),
  });
  await send({
    source: issuer,
    signers: issuer,
    operations: Operation.setTrustLineFlags({
      trustor: holder.publicKey(),
      asset,
      flags: { authorized: true },
    }),
  });
  await send({
    source: issuer,
    signers: issuer,
    operations: Operation.payment({ destination: holder.publicKey(), asset, amount }),
  });
  return holder;
}

export const D1 = {
  id: 'D1',
  name: 'Half-authorized trustline',
  // The state between authorized and not: existing obligations may be settled
  // and no new ones may be made. A reader with a boolean has to choose one of
  // the two neighbouring answers, and both are wrong.
  async build() {
    const { issuer, asset } = await controllingIssuer('HALFAU');
    const holder = await authorizedHolder({ issuer, asset });
    const { hash } = await send({
      source: issuer,
      signers: issuer,
      operations: Operation.setTrustLineFlags({
        trustor: holder.publicKey(),
        asset,
        flags: { authorized: false, authorizedToMaintainLiabilities: true },
      }),
    });
    return [hash];
  },
};

export const D2 = {
  id: 'D2',
  name: 'Clawback',
  // Value leaves an account with no payment anywhere in the transaction. A
  // reader that builds balances from payments alone will carry the clawed-back
  // amount for ever.
  async build() {
    const { issuer, asset } = await controllingIssuer('CLAWED', { clawback: true });
    const holder = await authorizedHolder({ issuer, asset, amount: '50' });
    const { hash } = await send({
      source: issuer,
      signers: issuer,
      operations: Operation.clawback({
        from: holder.publicKey(),
        asset,
        amount: '20',
      }),
    });
    return [hash];
  },
};

export const D3 = {
  id: 'D3',
  name: 'Clawback of a claimable balance',
  // A balance set aside for somebody is destroyed by its issuer before anybody
  // claims it. Nobody received anything, and a reader that only records claims
  // never learns it is gone.
  async build() {
    const { issuer, asset } = await controllingIssuer('CBCLAW', { clawback: true });
    const holder = await authorizedHolder({ issuer, asset, amount: '50' });
    const claimant = await newAccount('claimant');

    await send({
      source: holder,
      signers: holder,
      operations: Operation.createClaimableBalance({
        asset,
        amount: '10',
        claimants: [new Claimant(claimant.publicKey(), Claimant.predicateUnconditional())],
      }),
    });

    const balances = await server.claimableBalances()
      .claimant(claimant.publicKey()).limit(1).call();
    const balanceId = balances.records[0]?.id;
    if (!balanceId) throw new Error('the claimable balance was not indexed');

    const { hash } = await send({
      source: issuer,
      signers: issuer,
      operations: Operation.clawbackClaimableBalance({ balanceId }),
    });
    return [hash];
  },
};

export const D4 = {
  id: 'D4',
  name: 'Authorization revoked while offers are open',
  // Revoking authorization removes the holder's open offers, and the removal
  // is in the meta rather than in any operation. A reader that walks
  // operations sees an authorization change and nothing else, and goes on
  // showing offers that no longer exist.
  async build() {
    const { issuer, asset } = await controllingIssuer('REVOKE');
    const holder = await authorizedHolder({ issuer, asset, amount: '100' });

    await send({
      source: holder,
      signers: holder,
      operations: Operation.manageSellOffer({
        selling: asset,
        buying: Asset.native(),
        amount: '10',
        price: '1',
      }),
    });

    const { hash } = await send({
      source: issuer,
      signers: issuer,
      operations: Operation.setTrustLineFlags({
        trustor: holder.publicKey(),
        asset,
        flags: { authorized: false },
      }),
    });
    return [hash];
  },
};

export const D5 = {
  id: 'D5',
  name: 'Trustline that cannot be closed because a pool references it',
  // The holder asks to close a trustline and the ledger refuses, because a
  // pool share they also hold is made of it. The transaction is recorded with
  // the refusal in its result, and a reader that reports only successes has an
  // account that quietly still holds something.
  async build() {
    const { issuer, asset } = await controllingIssuer('POOLED');
    const holder = await authorizedHolder({ issuer, asset, amount: '100' });

    const pool = new LiquidityPoolAsset(Asset.native(), asset, 30);
    await send({
      source: holder,
      signers: holder,
      operations: Operation.changeTrust({ asset: pool }),
    });

    // The balance has to go back first. A trustline with something in it is
    // refused for holding a balance, which is a different refusal and a
    // different shape: the one being built here is a trustline that is empty,
    // that its holder is entitled to close, and that the ledger still will not
    // let go of because a pool share is made of it.
    await send({
      source: holder,
      signers: holder,
      operations: Operation.payment({
        destination: issuer.publicKey(),
        asset,
        amount: '100',
      }),
    });

    const { hash, successful } = await sendExpectingFailure({
      source: holder,
      signers: holder,
      operations: Operation.changeTrust({ asset, limit: '0' }),
    });
    if (successful) {
      throw new Error('D5 expected the ledger to refuse the close, and it did not');
    }
    return [hash];
  },
};

export const D6 = {
  id: 'D6',
  name: 'Trustline created and authorized in one transaction',
  // Two accounts act in one transaction: the holder opens the trustline and
  // the issuer authorizes it. The unauthorized state existed, for the width of
  // one operation, and a reader that records the end state alone cannot say
  // that it ever did.
  async build() {
    const { issuer, asset } = await controllingIssuer('SAMETX');
    const holder = await newAccount('holder');
    const { hash } = await send({
      source: holder,
      signers: [holder, issuer],
      operations: [
        Operation.changeTrust({ asset }),
        Operation.setTrustLineFlags({
          source: issuer.publicKey(),
          trustor: holder.publicKey(),
          asset,
          flags: { authorized: true },
        }),
      ],
    });
    return [hash];
  },
};

export const D7 = {
  id: 'D7',
  name: 'Signed-payload signer on an account',
  // CAP-40 adds a fourth kind of signer. A P-strkey carries a 32-byte account
  // key followed by a payload of one to sixty-four bytes, so it does not fit
  // where the other three do: an ed25519 signer, a pre-auth transaction and a
  // hash-x key are all 32 bytes.
  //
  // This is the defect class behind stellar/wallet-backend#716 and #729. A
  // column sized for 32-byte keys cannot hold a signed-payload signer, and the
  // fix for #729 records what happens when one arrives: "the row can never be
  // encoded and the whole ledger fails to persist". One account adding one
  // signer stops an indexer, and nothing about the transaction is unusual.
  async build() {
    const owner = await newAccount('signed-payload-owner');
    const partner = await newAccount('payload-partner');

    // The payload is arbitrary bytes the signer must present. Sixty-four is
    // the maximum CAP-40 allows, which is the size a 32-byte column is
    // furthest from holding.
    const key = new xdr.SignerKeyEd25519SignedPayload({
      ed25519: StrKey.decodeEd25519PublicKey(partner.publicKey()),
      payload: Buffer.alloc(64, 0xab),
    });
    const signer = StrKey.encodeSignedPayload(key.toXDR());

    const { hash } = await send({
      source: owner,
      signers: owner,
      operations: Operation.setOptions({
        signer: { ed25519SignedPayload: signer, weight: 1 },
      }),
    });
    return [hash];
  },
};

export default [D7, D1, D2, D3, D4, D5, D6];
