// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Subject: the JavaScript SDK.
//
// Published copy, written by scripts/build-try.mjs. The only difference from
// src/subjects/js-sdk.mjs is the import specifier on the line below, which the
// browser cannot resolve and which is pointed at a shim instead. Edit the
// original, never this.
//
// This reads each fixture's stored XDR with @stellar/stellar-sdk and answers
// the shape's question the way a developer would, reaching for the obvious
// field. Where the obvious path yields nothing, that is reported rather than
// worked around: a path a careful developer would not find is not an answer the
// library really offers.
//
// In this version the generated XDR types expose their fields as plain data
// properties in camelCase, and a union is an object carrying a `type` naming
// the arm plus one further key holding that arm's value, named after the XDR
// field rather than after the arm. `arm` below is the whole navigation model.
//
// The library is the subject here, never the authority. Expected answers come
// from the canonical decoder and are already frozen into the fixtures.

import { xdr, StrKey } from './stellar-shim.mjs';

// The generated wrapper types carry their bytes under a property rather than
// being buffers themselves, and they do not agree on which one: AssetCode4,
// Uint256Bytes and Hash use `value`, while XdrString, which is what a symbol
// arrives as, uses `bytes`. Unwrap either before touching them as bytes.
const B = (v) => {
  if (v === null || v === undefined) return Buffer.alloc(0);
  if (Buffer.isBuffer(v) || v instanceof Uint8Array || typeof v === 'string') return Buffer.from(v);
  if (v.bytes !== undefined) return Buffer.from(v.bytes);
  if (v.value !== undefined) return Buffer.from(v.value);
  return Buffer.from(v);
};
const hex = (v) => B(v).toString('hex');

/**
 * A claimable balance strkey covers the one-byte id type followed by the
 * 32-byte hash. Encoding the hash alone yields a valid-looking address that
 * names a different balance, so the type byte goes back on here.
 */
const balanceStrkey = (balanceId) => {
  const { kind, value: hash } = arm(balanceId);
  // The type byte is read, not assumed. It used to be
  // `kind === 'claimableBalanceIdTypeV0' ? 0 : 0`, a ternary whose two arms
  // were the same number: it looked like it tested the discriminant and it
  // ignored it. CLAIMABLE_BALANCE_ID_TYPE_V0 is the only arm the schema has
  // today, so the answer was right; the day the protocol adds a second one,
  // that line would have built a valid-looking address naming a different
  // balance, silently, under the reader's name. Which is the pattern this
  // project's own linter exists to find, in this project's own adapter.
  //
  // So an id type this adapter does not know is refused, and marked as the
  // kit's fault rather than the reader's, because an adapter that has not kept
  // up with the protocol says nothing about the library it is measuring.
  const TYPE_BYTE = { claimableBalanceIdTypeV0: 0 };
  if (!(kind in TYPE_BYTE)) {
    const e = new Error(`this adapter does not know the claimable balance id type ${kind}, `
      + 'so it cannot build the address for it; the schema has gained an arm since it was '
      + 'written');
    e.adapter_fault = true;
    throw e;
  }
  return StrKey.encodeClaimableBalance(
    Buffer.concat([Buffer.from([TYPE_BYTE[kind]]), B(hash)]));
};
const str = (v) => (v === null || v === undefined ? null : v.toString());

/** A decoded union, as {kind, value}. */
function arm(union) {
  if (union === null || union === undefined) return { kind: null, value: null };
  if (typeof union !== 'object') return { kind: String(union), value: null };
  const key = Object.keys(union).find((k) => k !== 'type');
  return { kind: union.type ?? null, value: key ? union[key] : null };
}

function open(tx) {
  return {
    envelope: xdr.TransactionEnvelope.fromXDR(tx.xdr.envelope, 'base64'),
    result: xdr.TransactionResult.fromXDR(tx.xdr.result, 'base64'),
    meta: tx.xdr.meta ? xdr.TransactionMeta.fromXDR(tx.xdr.meta, 'base64') : null,
    hash: tx.hash,
    ledger: tx.ledger,
  };
}

/** The transaction body, whether or not a fee-bump envelope wraps it. */
function body(envelope) {
  const { kind, value } = arm(envelope);
  if (kind === 'envelopeTypeTx' || kind === 'envelopeTypeTxV0') return value.tx;
  if (kind === 'envelopeTypeTxFeeBump') return arm(value.tx.innerTx).value.tx;
  throw new Error(`unexpected envelope arm ${kind}`);
}

const ops = (envelope) => body(envelope).operations ?? [];
const opArm = (op) => arm(op.body);

function accountId(muxed) {
  const { kind, value } = arm(muxed);
  if (kind === 'keyTypeMuxedEd25519') return StrKey.encodeEd25519PublicKey(B(value.ed25519));
  return StrKey.encodeEd25519PublicKey(B(value));
}

/** The subaccount number of a muxed account, or null when it is a plain one. */
function muxedId(muxed) {
  const { kind, value } = arm(muxed);
  return kind === 'keyTypeMuxedEd25519' ? str(value.id) : null;
}

function assetName(asset) {
  const { kind, value } = arm(asset);
  if (kind === 'assetTypeNative') return 'native';
  const code = B(value.assetCode).toString('utf8').replace(/\0+$/, '');
  return `${code}:${StrKey.encodeEd25519PublicKey(B(arm(value.issuer).value))}`;
}

function assetCode(asset) {
  const { kind, value } = arm(asset);
  if (kind === 'assetTypeNative') return 'XLM';
  return B(value.assetCode).toString('utf8').replace(/\0+$/, '');
}

/** The inner arm of operation result n, as {kind, value}. */
function opResult(result, index = 0) {
  const outer = arm(result.result);
  const list = Array.isArray(outer.value) ? outer.value : [];
  if (!list[index]) throw new Error(`no operation result at index ${index}`);
  return arm(arm(list[index]).value);
}

/** Every ledger entry change in the meta, as {kind, entryType}. */
function changes(meta) {
  if (!meta) return [];
  const out = [];
  const inner = arm(meta).value ?? meta;
  const buckets = [
    ...(inner.operations ?? []),
    ...(inner.txChangesBefore ? [{ changes: inner.txChangesBefore }] : []),
    ...(inner.txChangesAfter ? [{ changes: inner.txChangesAfter }] : []),
  ];
  for (const bucket of buckets) {
    for (const change of bucket.changes ?? []) {
      const c = arm(change);
      const data = c.value?.data ?? c.value;
      out.push({ kind: c.kind, entryType: arm(data).kind ?? null });
    }
  }
  return out;
}

/**
 * Contract events, with diagnostic events left out. They are a debugging
 * channel, not a record of what the transaction emitted.
 */
function contractEvents(meta) {
  if (!meta) return [];
  const inner = arm(meta).value ?? meta;
  const raw = [
    ...(inner.events ?? []),
    ...(inner.operations ?? []).flatMap((op) => op.events ?? []),
  ];
  return raw.map((entry) => {
    const event = entry.event ?? entry;
    const b = arm(event.body ?? {}).value ?? {};
    return {
      topics: b.topics ?? [],
      data: b.data ?? null,
      stage: entry.stage?.name ?? null,
      event_type: event.type?.name ?? String(event.type ?? ''),
    };
  }).filter((e) => !String(e.event_type).toLowerCase().includes('diagnostic'));
}

/** The first topic of an event when it is a symbol, such as transfer or mint. */
function eventName(event) {
  const first = event.topics?.[0];
  if (!first) return null;
  const a = arm(first);
  if (a.kind === 'scvSymbol') return B(a.value).toString('utf8');
  return null;
}

function scAddressToString(address) {
  const { kind, value } = arm(address);
  if (kind === 'scAddressTypeAccount') return StrKey.encodeEd25519PublicKey(B(arm(value).value));
  if (kind === 'scAddressTypeContract') return StrKey.encodeContract(B(value));
  return null;
}

const unsupported = (why) => ({ unsupported: why });
// Not unsupported: "no adapter written for this shape" is a sentence about this
// kit, and published under the reader's name it reads as a gap in the reader.
const unasked = (why) => ({ unasked: why });
const absent = (why) => ({ absent: why });
const value = (v) => ({ value: v });

export default {
  id: 'js-sdk',
  subject_class: 'sdk',
  describe: '@stellar/stellar-sdk reading stored XDR',
  version: '17.5.0',

  async answer(shape, fixture) {
    const fn = answers[shape.id];
    if (!fn) return unasked('no adapter written for this shape');
    return fn(fixture.transactions.map(open), fixture);
  },
};

const answers = {

  A1: ([tx]) => {
    const pay = opArm(ops(tx.envelope)[0]).value;
    const id = muxedId(pay.destination);
    return id === null
      ? absent('the destination is not reported as a muxed account')
      : value({ subaccount_id: id });
  },

  A2: ([tx]) => {
    const invoke = opArm(ops(tx.envelope)[0]).value;
    const args = arm(invoke.hostFunction).value.args;
    const address = arm(args[1]).value;
    const a = arm(address);
    if (a.kind !== 'scAddressTypeMuxedContract') {
      return absent(`the destination is reported as ${a.kind}`);
    }
    return value({ multiplexing_id: str(a.value.id) });
  },

  A3: ([tx]) => {
    const sources = [];
    ops(tx.envelope).forEach((op, index) => {
      if (op.sourceAccount) sources.push({ index, source: accountId(op.sourceAccount) });
    });
    return value({ operation_sources: sources });
  },

  A4: ([outer, inner]) => value({
    identity_hash: inner?.hash ?? null,
    fee_paid_by: accountId(arm(outer.envelope).value.tx.feeSource),
  }),

  A5: ([tx]) => {
    const id = muxedId(opArm(ops(tx.envelope)[0]).value);
    return id === null
      ? absent('the merge destination is not reported as a muxed account')
      : value({ subaccount_id: id });
  },

  A6: ([tx]) => value({ action_owner: accountId(body(tx.envelope).sourceAccount) }),

  B1: ([tx]) => value({ stroops: str(opArm(ops(tx.envelope)[0]).value.amount) }),
  B2: ([tx]) => value({ stroops: str(opArm(ops(tx.envelope)[0]).value.amount) }),

  B3: ([tx]) => {
    const { price } = opArm(ops(tx.envelope)[0]).value;
    return value({ price_n: price.n, price_d: price.d });
  },

  B4: ([tx]) => value({ dest_min_stroops: str(opArm(ops(tx.envelope)[0]).value.destMin) }),

  B5: ([tx]) => {
    // The sum is the question. Adding int64 amounts in a JavaScript number
    // loses it silently, so this adds them as the library hands them over.
    let total = 0n;
    for (const op of ops(tx.envelope)) total += BigInt(str(opArm(op).value.amount));
    return value({ total_stroops: total.toString() });
  },

  C1: ([tx]) => {
    const { asset } = opArm(ops(tx.envelope)[0]).value;
    const inner = arm(asset).value;
    return value({
      asset_code: assetCode(asset),
      issuer: StrKey.encodeEd25519PublicKey(B(arm(inner.issuer).value)),
    });
  },

  C2: ([tx]) => {
    const { asset } = opArm(ops(tx.envelope)[0]).value;
    return value({
      asset_code: assetCode(asset),
      is_native: arm(asset).kind === 'assetTypeNative',
    });
  },

  C3: ([tx]) => {
    const names = ops(tx.envelope)
      .map(opArm).filter((o) => o.kind === 'payment')
      .map((o) => assetName(o.value.asset));
    return value({ distinct_assets: [...new Set(names)] });
  },

  C4: ([tx]) => {
    const line = opArm(ops(tx.envelope)[0]).value.line;
    const map = {
      assetTypePoolShare: 'pool_share',
      assetTypeNative: 'native',
      assetTypeCreditAlphanum4: 'credit_alphanum4',
      assetTypeCreditAlphanum12: 'credit_alphanum12',
    };
    const kind = arm(line).kind;
    return value({ asset_type: map[kind] ?? kind });
  },

  C5: ([tx]) => value({
    asset_codes: ops(tx.envelope).map(opArm)
      .filter((o) => o.kind === 'payment')
      .map((o) => assetCode(o.value.asset)),
  }),

  D1: ([tx]) => {
    const flags = opArm(ops(tx.envelope)[0]).value;
    const set = Number(flags.setFlags ?? 0);
    const clear = Number(flags.clearFlags ?? 0);
    const state = (set & 2) === 2 ? 'maintain_liabilities'
      : (set & 1) === 1 ? 'authorized'
        : (clear & 1) === 1 ? 'unauthorized' : 'unchanged';
    return value({ state });
  },

  D2: ([tx]) => {
    const cb = opArm(ops(tx.envelope)[0]).value;
    const kinds = ops(tx.envelope).map((o) => opArm(o).kind);
    return value({
      amount_stroops: str(cb.amount),
      payment_present: kinds.includes('payment'),
    });
  },

  D3: ([tx]) => {
    const op = opArm(ops(tx.envelope)[0]).value;
    // Read from the operation, not written down. Both sides of `claimed` used
    // to be the literal false, so half of what D3 grades could not fail for
    // either reader that answers it. The shape asks what became of a balance
    // the issuer destroyed, and the distinction that matters is clawback
    // against claim: the operation this fixture carries is the first, and a
    // reader that called it the second would now be wrong instead of agreeing
    // with a constant.
    const kind = opArm(ops(tx.envelope)[0]).kind ?? '';
    return value({
      balance_id: balanceStrkey(op.balanceId),
      claimed: /claimClaimableBalance/i.test(String(kind)),
    });
  },

  D4: ([tx]) => {
    // The operation result says only success, so the answer can only come from
    // the ledger entry changes. That is the part most readers never open.
    if (!tx.meta) return unsupported('no meta in this fixture');
    const removed = changes(tx.meta)
      .filter((c) => c.kind === 'ledgerEntryRemoved' && c.entryType === 'offer');
    return value({ offers_removed: removed.length });
  },

  D5: ([tx]) => {
    const r = opResult(tx.result);
    const code = String(r.kind ?? '') + String(arm(r.value).kind ?? r.value ?? '');
    return value({ closable: !code.toLowerCase().includes('cannotdelete') });
  },

  D6: ([tx]) => {
    const map = { changeTrust: 'change_trust', setTrustLineFlags: 'set_trust_line_flags' };
    return value({ operation_order: ops(tx.envelope).map((o) => {
      const k = opArm(o).kind;
      return map[k] ?? k;
    }) });
  },

  E1: ([tx]) => {
    const create = ops(tx.envelope).map(opArm).find((o) => o.kind === 'createAccount');
    if (!create) return absent('no account creation in this transaction');
    return value({
      owner: StrKey.encodeEd25519PublicKey(B(arm(create.value.destination).value)),
      reserve_paid_by: accountId(body(tx.envelope).sourceAccount),
    });
  },

  E2: ([tx]) => value({
    payment_present: ops(tx.envelope).map((o) => opArm(o).kind).includes('payment'),
  }),

  E3: ([tx]) => {
    const op = opArm(ops(tx.envelope)[0]).value;
    const names = {
      claimPredicateUnconditional: 'unconditional',
      claimPredicateAnd: 'and',
      claimPredicateOr: 'or',
      claimPredicateNot: 'not',
      claimPredicateBeforeAbsoluteTime: 'before_absolute_time',
      claimPredicateBeforeRelativeTime: 'before_relative_time',
    };
    const claimants = op.claimants ?? [];
    return value({
      claimant_count: claimants.length,
      predicates: claimants.map((c) => {
        const k = arm(arm(c).value.predicate).kind;
        return names[k] ?? k;
      }),
    });
  },

  E4: ([tx]) => {
    const op = opArm(ops(tx.envelope)[0]).value;
    return value({ balance_id: balanceStrkey(op.balanceId) });
  },

  E5: ([tx]) => {
    const op = opArm(ops(tx.envelope)[0]).value;
    const depth = (p) => {
      const { kind, value: v } = arm(p);
      if (kind === 'claimPredicateAnd' || kind === 'claimPredicateOr') {
        return 1 + Math.max(...v.map(depth));
      }
      if (kind === 'claimPredicateNot') return 1 + (v ? depth(v) : 0);
      return 1;
    };
    return value({ predicate_depth: depth(arm(op.claimants[0]).value.predicate) });
  },

  E6: ([tx]) => {
    const op = opArm(ops(tx.envelope)[0]).value;
    const target = arm(op);
    const entry = arm(target.value?.ledgerKey ?? target.value);
    return value({ revoked_entry: entry.kind === 'trustline' ? 'trust_line' : String(entry.kind) });
  },

  F1: ([tx]) => value({
    succeeded: arm(tx.result.result).kind === 'txSuccess',
    fee_charged_stroops: str(tx.result.feeCharged),
  }),

  F2: ([tx]) => {
    const cond = arm(body(tx.envelope).cond);
    if (cond.kind !== 'precondV2') {
      return absent(`preconditions are reported as ${cond.kind}`);
    }
    return value({
      min_seq_age: str(cond.value.minSeqAge),
      min_seq_ledger_gap: Number(cond.value.minSeqLedgerGap),
      extra_signers: (cond.value.extraSigners ?? []).length,
    });
  },

  F3: ([tx]) => value({ operation_count: ops(tx.envelope).length }),

  F4: ([tx]) => value({ to: str(opArm(ops(tx.envelope)[0]).value.bumpTo) }),

  F5: (txs) => value({
    states: txs.map((tx) => {
      const memo = arm(body(tx.envelope).memo);
      const map = {
        memoNone: 'none', memoText: 'text', memoHash: 'hash',
        memoId: 'id', memoReturn: 'return',
      };
      const kind = map[memo.kind] ?? memo.kind;
      let v = null;
      if (kind === 'text') v = B(memo.value).toString('utf8');
      else if (kind === 'hash' || kind === 'return') v = hex(memo.value);
      else if (kind === 'id') v = str(memo.value);
      return { hash: tx.hash, kind, value: v };
    }),
  }),

  F6: () => unsupported(
    'the millisecond close time lives in the ledger header, which this library '
    + 'does not expose through any transaction-level type'),

  F7: ([tx]) => (tx.meta
    ? value({
      transfer_events: contractEvents(tx.meta).filter((e) => eventName(e) === 'transfer').length,
    })
    : unsupported('no meta in this fixture')),

  F8: ([tx]) => value({ bytes_hex: hex(opArm(ops(tx.envelope)[0]).value.dataValue) }),

  G1: ([tx]) => (tx.meta
    ? value({
      transfer_events: contractEvents(tx.meta).filter((e) => eventName(e) === 'transfer').length,
    })
    : unsupported('no meta in this fixture')),

  G2: ([tx]) => {
    const invoke = opArm(ops(tx.envelope)[0]).value;
    const auth = invoke.auth ?? [];
    if (!auth.length) return absent('the invocation carries no authorization entries');
    const cred = arm(auth[0].credentials);
    const address = cred.value?.address;
    if (!address) return absent(`credentials arm ${cred.kind} exposes no address`);
    const resolved = scAddressToString(address);
    return resolved
      ? value({ authorized_by: resolved })
      : absent(`the authorizing address is a ${arm(address).kind}, which has no string form here`);
  },

  G3: ([tx]) => {
    const invoke = opArm(ops(tx.envelope)[0]).value;
    const args = arm(invoke.hostFunction).value.args ?? [];
    const found = args.map(arm).find((a) => a.kind === 'scvI128');
    if (!found) return absent('no i128 argument in this contract call');
    const { hi, lo } = found.value;
    const amount = (BigInt(hi) << 64n) + BigInt(lo);
    return value({ amount: amount.toString() });
  },

  G4: ([tx]) => {
    if (!tx.meta) return unsupported('no meta in this fixture');
    const created = changes(tx.meta).filter(
      (c) => c.kind === 'ledgerEntryCreated'
        && (c.entryType === 'account' || c.entryType === 'trustline'));
    return value({ entries_created: created.length });
  },

  G5: ([tx]) => {
    const invoke = opArm(ops(tx.envelope)[0]).value;
    const auth = invoke.auth ?? [];
    if (!auth.length) return absent('the invocation carries no authorization entries');
    const cred = arm(auth[0].credentials);
    if (cred.kind !== 'sorobanCredentialsAddressWithDelegates') {
      return absent(`credentials arm is ${cred.kind}, so no delegate chain is exposed`);
    }
    const walk = (list) => (list ?? []).map((d) => ({
      address: scAddressToString(d.address),
      signature: arm(d.signature).kind === 'scvVoid' ? 'void' : 'present',
      nested: walk(d.nestedDelegates),
    }));
    return value({
      authorized_by: scAddressToString(cred.value.addressCredentials.address),
      delegates: walk(cred.value.delegates),
    });
  },

  H1: ([tx]) => {
    const r = opResult(tx.result);
    if (r.kind !== 'accountMerge') return absent(`the result arm is ${r.kind}`);
    const amount = arm(r.value).value ?? r.value?.success;
    if (amount === null || amount === undefined) {
      return absent('the merge result exposes no transferred amount');
    }
    return value({ amount_stroops: str(amount) });
  },

  H2: ([tx]) => {
    const outer = arm(tx.result.result);
    if (outer.kind !== 'txFeeBumpInnerSuccess' && outer.kind !== 'txFeeBumpInnerFailed') {
      return absent(`the result arm is ${outer.kind}, not a fee bump`);
    }
    return value({ inner_fee_charged: str(outer.value.result.feeCharged) });
  },

  H3: ([tx]) => {
    const r = opResult(tx.result);
    const success = arm(r.value).value ?? r.value?.success;
    const claimed = success?.offers ?? success?.offersClaimed;
    if (!Array.isArray(claimed)) {
      return absent(`the result arm ${r.kind} exposes no claimed-trade list`);
    }
    return value({ trade_count: claimed.length });
  },

  H4: ([tx]) => (tx.meta
    ? value({
      trustline_changes: changes(tx.meta).filter((c) => c.entryType === 'trustline').length,
    })
    : unsupported('no meta in this fixture')),

  // The shape asks what actually came back out of the pool, and this reader is
  // answering from the operation and the meta, not from the floors. Reporting
  // min_amount_a here would be the mistake the shape exists to catch, so what
  // is returned is the shares burned, which the operation does carry, together
  // with the plain statement that the amounts are not on the operation at all.
  H7: ([tx]) => {
    const op = ops(tx.envelope)[0];
    const withdraw = op?.body?.liquidityPoolWithdrawOp ?? op?.body?.value;
    if (!withdraw?.amount) return absent('the operation exposes no share amount');
    if (!tx.meta) return unsupported('no meta in this fixture, so what came back cannot be read');
    // Derived, not asserted. Both sides of this key used to be the literal
    // false, so one of the two things H7 grades could not fail for the only
    // reader that answers it. What the shape asks is whether the operation
    // itself carries the amounts that came out of the pool; the operation
    // carries floors, min_amount_a and min_amount_b, which are a request
    // rather than an outcome, and that is the distinction worth measuring.
    const carriesAmounts = ['amount_a', 'amountA', 'amount_b', 'amountB']
      .some((k) => withdraw[k] !== undefined && withdraw[k] !== null);
    return value({
      shares_burned: String(withdraw.amount),
      amounts_present_on_operation: carriesAmounts,
    });
  },

  H5: ([outer, inner]) => value({
    envelope_hash: outer.hash,
    inner_hash: inner?.hash ?? null,
  }),

  H6: ([tx]) => {
    const r = opResult(tx.result);
    if (r.kind !== 'createClaimableBalance') return absent(`the result arm is ${r.kind}`);
    const success = arm(r.value);
    const id = success.value ?? r.value?.balanceId;
    if (!id) return absent('the result exposes no balance id');
    return value({ balance_id: balanceStrkey(id) });
  },

  X1: ([outer, inner]) => {
    const pay = opArm(ops(outer.envelope)[0]).value;
    const id = muxedId(pay.destination);
    if (id === null) return absent('the inner destination is not reported as a muxed account');
    return value({
      identity_hash: inner?.hash ?? null,
      fee_paid_by: accountId(arm(outer.envelope).value.tx.feeSource),
      subaccount_id: id,
    });
  },

  X2: ([tx]) => value({ amount_stroops: str(opArm(ops(tx.envelope)[0]).value.amount) }),

  X3: ([tx]) => {
    const pp = opArm(ops(tx.envelope)[0]).value;
    const id = muxedId(pp.destination);
    if (id === null) return absent('the destination is not reported as a muxed account');
    const r = opResult(tx.result);
    const success = arm(r.value).value ?? r.value?.success;
    const names = {
      claimAtomTypeLiquidityPool: 'liquidity_pool',
      claimAtomTypeOrderBook: 'order_book',
      claimAtomTypeV0: 'v0',
    };
    const route = (success?.offers ?? []).map((a) => names[arm(a).kind] ?? arm(a).kind);
    return value({ subaccount_id: id, route });
  },

  X4: ([created]) => {
    const creating = ops(created.envelope).find((o) => opArm(o).kind === 'createClaimableBalance');
    if (!creating) return absent('no claimable balance creation in this transaction');
    if (!creating.sourceAccount) return absent('the creating operation reports no source of its own');
    return value({ created_by: accountId(creating.sourceAccount) });
  },
};
