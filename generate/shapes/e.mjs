// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Group E: sponsorship and set-aside balances.
//
// Two ideas that both put value somewhere other than where a reader expects to
// find it. A sponsored entry is paid for by one account and owned by another,
// and the reserve moves back when the sponsorship ends, with no payment
// anywhere. A claimable balance is money that has left its sender and reached
// nobody, held by the ledger under conditions that may never come true.

import { Asset, Claimant, Keypair, Operation } from '@stellar/stellar-sdk';
import { newAccount, send, server, trust } from '../lib/chain.mjs';

const soon = (seconds) => String(Math.floor(Date.now() / 1000) + seconds);

/** A claimable balance's id, read back from the network after it is made. */
async function balanceIdFor(claimant) {
  const found = await server.claimableBalances().claimant(claimant).limit(1).call();
  const id = found.records[0]?.id;
  if (!id) throw new Error('the claimable balance was not indexed');
  return id;
}

export const E1 = {
  id: 'E1',
  name: 'Sponsored account creation',
  // The new account exists and holds nothing: its reserve belongs to somebody
  // else. A reader that reports reserves as the holder's own assets has given
  // this account money it cannot spend and the sponsor money it no longer has.
  async build() {
    const sponsor = await newAccount('sponsor');
    // Not funded: the point of the shape is that this account is brought into
    // existence by somebody else's reserve, so it must not exist yet.
    const sponsored = Keypair.random();
    const { hash } = await send({
      source: sponsor,
      signers: [sponsor, sponsored],
      operations: [
        Operation.beginSponsoringFutureReserves({ sponsoredId: sponsored.publicKey() }),
        Operation.createAccount({ destination: sponsored.publicKey(), startingBalance: '0' }),
        Operation.endSponsoringFutureReserves({ source: sponsored.publicKey() }),
      ],
    });
    return [hash];
  },
};

export const E2 = {
  id: 'E2',
  name: 'Sponsorship revoked',
  // Ownership of a reserve changes hands with no payment in the transaction at
  // all. A reader building balances from payments sees nothing happen, and two
  // accounts are now worth something different.
  async build() {
    const sponsor = await newAccount('sponsor');
    const sponsored = await newAccount('sponsored');

    // The entry has to be sponsored before it can be unsponsored. A data entry
    // is the cheapest thing to put under a sponsorship.
    await send({
      source: sponsor,
      signers: [sponsor, sponsored],
      operations: [
        Operation.beginSponsoringFutureReserves({ sponsoredId: sponsored.publicKey() }),
        Operation.manageData({
          source: sponsored.publicKey(),
          name: 'readback.sponsored',
          value: 'held by somebody else',
        }),
        Operation.endSponsoringFutureReserves({ source: sponsored.publicKey() }),
      ],
    });

    const { hash } = await send({
      source: sponsor,
      signers: sponsor,
      operations: Operation.revokeDataSponsorship({
        account: sponsored.publicKey(),
        name: 'readback.sponsored',
      }),
    });
    return [hash];
  },
};

export const E3 = {
  id: 'E3',
  name: 'Claimable balance with several claimants and time conditions',
  // The money has left the sender and reached nobody. Who ends up with it
  // depends on conditions the ledger will evaluate later, and a reader that
  // records a transfer to the first claimant has invented a recipient.
  async build() {
    const creator = await newAccount('creator');
    const first = await newAccount('first claimant');
    const second = await newAccount('second claimant');

    const { hash } = await send({
      source: creator,
      signers: creator,
      operations: Operation.createClaimableBalance({
        asset: Asset.native(),
        amount: '25',
        claimants: [
          new Claimant(first.publicKey(), Claimant.predicateBeforeRelativeTime('3600')),
          new Claimant(second.publicKey(), Claimant.predicateNot(
            Claimant.predicateBeforeAbsoluteTime(soon(3600)),
          )),
        ],
      }),
    });
    return [hash];
  },
};

export const E4 = {
  id: 'E4',
  name: 'Claimable balance claimed by the second party',
  // The claim is the moment the money arrives, and it is a separate
  // transaction from the one that sent it, by a different account, possibly
  // days later. A reader that pairs senders with recipients has nothing to
  // pair here.
  async build() {
    const creator = await newAccount('creator');
    const claimant = await newAccount('claimant');

    await send({
      source: creator,
      signers: creator,
      operations: Operation.createClaimableBalance({
        asset: Asset.native(),
        amount: '15',
        claimants: [new Claimant(claimant.publicKey(), Claimant.predicateUnconditional())],
      }),
    });

    const balanceId = await balanceIdFor(claimant.publicKey());
    const { hash } = await send({
      source: claimant,
      signers: claimant,
      operations: Operation.claimClaimableBalance({ balanceId }),
    });
    return [hash];
  },
};

export const E5 = {
  id: 'E5',
  name: 'Claimable balance with a nested predicate',
  // The condition is a tree, not a date. A reader that flattens it to the
  // first timestamp it finds reports a deadline the ledger will not enforce.
  async build() {
    const creator = await newAccount('creator');
    const claimant = await newAccount('claimant');

    const predicate = Claimant.predicateAnd(
      Claimant.predicateNot(Claimant.predicateBeforeRelativeTime('60')),
      Claimant.predicateOr(
        Claimant.predicateBeforeAbsoluteTime(soon(86400)),
        Claimant.predicateBeforeRelativeTime('604800'),
      ),
    );

    const { hash } = await send({
      source: creator,
      signers: creator,
      operations: Operation.createClaimableBalance({
        asset: Asset.native(),
        amount: '5',
        claimants: [new Claimant(claimant.publicKey(), predicate)],
      }),
    });
    return [hash];
  },
};

export const E6 = {
  id: 'E6',
  name: 'Trustline whose sponsor is later removed',
  // The trustline does not change: the same account holds the same asset
  // before and after. What changes is who is paying to keep it on the ledger,
  // and a reader watching balances sees nothing at all.
  async build() {
    const sponsor = await newAccount('sponsor');
    const holder = await newAccount('holder');
    const issuer = await newAccount('issuer');
    const asset = new Asset('SPONS', issuer.publicKey());

    await send({
      source: sponsor,
      signers: [sponsor, holder],
      operations: [
        Operation.beginSponsoringFutureReserves({ sponsoredId: holder.publicKey() }),
        Operation.changeTrust({ source: holder.publicKey(), asset }),
        Operation.endSponsoringFutureReserves({ source: holder.publicKey() }),
      ],
    });

    const { hash } = await send({
      source: sponsor,
      signers: sponsor,
      operations: Operation.revokeTrustlineSponsorship({
        account: holder.publicKey(),
        asset,
      }),
    });
    return [hash];
  },
};

export default [E1, E2, E3, E4, E5, E6];
