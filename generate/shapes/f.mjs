// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Group F: the transaction level, and what a new protocol added to it.
//
// These shapes are about the envelope rather than the operations inside it: a
// transaction that failed and was charged anyway, conditions that have to hold
// before it may run, a hundred operations at once, a sequence number that
// jumps, a memo in each of its forms, a close time with milliseconds in it,
// and a data entry that is not text however much it looks like it.

import {
  Asset,
  Keypair,
  Memo,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import {
  FEE,
  NETWORK,
  load,
  newAccount,
  send,
  sendExpectingFailure,
  submitBuilt,
} from '../lib/chain.mjs';

export const F1 = {
  id: 'F1',
  name: 'Failed transaction that still consumed a fee',
  // A reader that only indexes successful transactions loses the fee, and a
  // reader that indexes this one as successful loses more than that. The
  // destination does not exist, so the operation cannot run, and the ledger
  // records the transaction and takes the fee regardless.
  async build() {
    const payer = await newAccount('payer');
    const nobody = Keypair.random();
    const { hash, successful } = await sendExpectingFailure({
      source: payer,
      signers: payer,
      operations: Operation.payment({
        destination: nobody.publicKey(),
        asset: Asset.native(),
        amount: '1',
      }),
    });
    if (successful) throw new Error('F1 was expected to fail and did not');
    return [hash];
  },
};

export const F2 = {
  id: 'F2',
  name: 'Transaction with preconditions',
  // The v2 preconditions are conditions the ledger checked before running
  // anything, and they are part of what happened. A reader that keeps only the
  // time bounds has dropped the rest of the contract.
  async build() {
    const payer = await newAccount('payer');
    const payee = await newAccount('payee');
    const extra = await newAccount('extra signer');

    const account = await load(payer.publicKey());
    const tx = new TransactionBuilder(account, { fee: FEE, networkPassphrase: NETWORK })
      .addOperation(Operation.payment({
        destination: payee.publicKey(),
        asset: Asset.native(),
        amount: '1',
      }))
      .setMinAccountSequenceLedgerGap(1)
      .setExtraSigners([extra.publicKey()])
      .setTimeout(300)
      .build();
    tx.sign(payer);
    tx.sign(extra);

    const { hash } = await submitBuilt(tx);
    return [hash];
  },
};

export const F3 = {
  id: 'F3',
  name: 'Transaction with one hundred operations',
  // The protocol maximum in one envelope. Readers that hold a transaction in
  // memory while they walk it, or that assume a handful of operations, meet
  // their limit here rather than in production.
  async build() {
    const payer = await newAccount('payer');
    const payee = await newAccount('payee');
    const operations = [];
    for (let i = 0; i < 100; i += 1) {
      operations.push(Operation.payment({
        destination: payee.publicKey(),
        asset: Asset.native(),
        amount: '0.0000001',
      }));
    }
    const { hash } = await send({
      source: payer,
      signers: payer,
      operations,
      fee: String(100 * 1000),
    });
    return [hash];
  },
};

export const F4 = {
  id: 'F4',
  name: 'Sequence number with a large jump',
  // Sequence numbers are int64 and need not be consecutive. A reader that
  // treats them as a dense counter, or that stores them in anything narrower,
  // has a gap it cannot explain.
  async build() {
    const account = await newAccount('account');
    const current = BigInt((await load(account.publicKey())).sequenceNumber());
    const { hash } = await send({
      source: account,
      signers: account,
      operations: Operation.bumpSequence({
        bumpTo: (current + 4000000000n).toString(),
      }),
    });
    return [hash];
  },
};

export const F5 = {
  id: 'F5',
  name: 'Three distinct states of a memo',
  // None, text, and a hash. The same field in three shapes, and a reader that
  // renders all three as a string reports the third as mojibake and the first
  // as an empty message somebody never sent.
  async build() {
    const payer = await newAccount('payer');
    const payee = await newAccount('payee');
    const pay = (memo) => send({
      source: payer,
      signers: payer,
      memo,
      operations: Operation.payment({
        destination: payee.publicKey(),
        asset: Asset.native(),
        amount: '1',
      }),
    });

    const none = await pay(null);
    const text = await pay(Memo.text('readback'));
    const hashMemo = await pay(Memo.hash(Buffer.alloc(32, 0xab).toString('hex')));
    return [none.hash, text.hash, hashMemo.hash];
  },
};

export const F6 = {
  id: 'F6',
  name: 'Millisecond ledger close time',
  // The shape is in the ledger header rather than in the transaction, so the
  // transaction itself is deliberately ordinary. Capture reads the header of
  // the ledger this closed in, and the check looks there.
  async build() {
    const payer = await newAccount('payer');
    const payee = await newAccount('payee');
    const { hash } = await send({
      source: payer,
      signers: payer,
      operations: Operation.payment({
        destination: payee.publicKey(),
        asset: Asset.native(),
        amount: '1',
      }),
    });
    return [hash];
  },
};

export const F8 = {
  id: 'F8',
  name: 'Data entry that is not text',
  // A data value is sixty-four bytes of anything. These bytes are not valid
  // UTF-8, so a reader that decodes them as text and stores the result cannot
  // get the original back, and will not be told it lost anything.
  async build() {
    const account = await newAccount('account');
    const value = Buffer.from([0xff, 0xfe, 0x00, 0x80, 0xc0, 0xaf, 0xed, 0xa0, 0x80]);
    const { hash } = await send({
      source: account,
      signers: account,
      operations: Operation.manageData({ name: 'readback.binary', value }),
    });
    return [hash];
  },
};

export default [F1, F2, F3, F4, F5, F6, F8];
