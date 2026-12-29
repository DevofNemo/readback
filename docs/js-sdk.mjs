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

import {
  xdr, StrKey, SignerKey, TransactionBuilder, Networks,
} from './stellar-shim.mjs';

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
    envelopeXdr: tx.xdr.envelope,
    hash: tx.hash,
    ledger: tx.ledger,
  };
}

/** The transaction's own hash, and the inner one of a fee bump, computed from the bytes. */
function hashes(tx, fixture) {
  const passphrase = fixture.network === 'public' ? Networks.PUBLIC : Networks.TESTNET;
  const built = TransactionBuilder.fromXDR(tx.envelopeXdr, passphrase);
  return {
    own: hex(built.hash()),
    inner: built.innerTransaction ? hex(built.innerTransaction.hash()) : null,
  };
}

/** A SignerKey as the strkey the ledger names it by. */
const signerStrkey = (key) => SignerKey.encodeSignerKey(key);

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
  // A pool share has no code and no issuer: it names a pool. Falling through to
  // the code-and-issuer line produced ":GBJTM", a colon with the first few
  // characters of nothing in particular on either side of it.
  if (kind === 'assetTypePoolShare') return 'pool_share';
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
      const typed = arm(data);
      // The entry itself travels with its type. The walk reported only the kind
      // of change and the kind of entry, so anything that needed a balance, an
      // address or a sponsorship counter had to decode the meta a second time.
      out.push({
        kind: c.kind,
        entryType: typed.kind ?? null,
        entry: typed.value ?? null,
        sponsor: arm(c.value?.ext).value?.sponsoringId ?? null,
      });
    }
  }
  return out;
}

/**
 * Balance movement per ledger entry, from the meta.
 *
 * `changes` yields change RECORDS, and an entry that is read and then written
 * produces two of them, a `state` and an `updated`. Counting records counts
 * each entry twice, so anything about how many balances moved has to pair them
 * back up first.
 */
function movements(meta, entryType) {
  // Accumulated pair by pair, not from the first `state` to the last
  // `updated`. One entry can be modified more than once in a transaction, and
  // the SDK's walk also takes in txChangesBefore and txChangesAfter, so the
  // account that paid a fee and then deposited appears as two pairs. Reading
  // the outermost two of those gave a delta of zero and dropped the whole of
  // the deposit.
  const totals = new Map();
  const open = new Map();
  for (const c of changes(meta)) {
    if (c.entryType !== entryType || !c.entry) continue;
    const who = c.entry.accountId ? accountId(c.entry.accountId) : '';
    const what = c.entry.asset === undefined ? '' : assetName(c.entry.asset);
    const key = `${who}|${what}`;
    const balance = c.entry.balance ?? null;
    if (balance === null) continue;
    if (!totals.has(key)) totals.set(key, { subject: what || who, delta: 0n });
    if (/state/i.test(c.kind)) {
      open.set(key, BigInt(str(balance)));
      continue;
    }
    if (/created/i.test(c.kind)) {
      totals.get(key).delta += BigInt(str(balance));
      continue;
    }
    if (/removed/i.test(c.kind)) {
      totals.get(key).delta -= BigInt(str(balance));
      continue;
    }
    // updated, which closes whichever state opened it.
    const from = open.get(key);
    if (from === undefined) continue;
    totals.get(key).delta += BigInt(str(balance)) - from;
    open.delete(key);
  }
  const out = [];
  for (const m of totals.values()) {
    if (m.delta === 0n) continue;
    out.push({ subject: m.subject, delta: m.delta.toString() });
  }
  out.sort((a, b) => (a.subject < b.subject ? -1 : a.subject > b.subject ? 1 : 0));
  return out;
}

/**
 * Who stopped sponsoring and who stopped being sponsored.
 *
 * Read from the two account entries' num_sponsoring and num_sponsored. The
 * sponsored entry names its sponsor too, in the ledger entry's own extension.
 */
function sponsorship(meta) {
  const counters = new Map();
  for (const c of changes(meta)) {
    if (c.entryType !== 'account' || !c.entry?.accountId) continue;
    const v2 = c.entry.ext?.v1?.ext?.v2
      ?? (typeof c.entry.ext?.v1 === 'object' ? c.entry.ext.v1?.ext?.v2 : null);
    if (!v2) continue;
    const who = accountId(c.entry.accountId);
    const seen = counters.get(who) ?? { sponsoring: [], sponsored: [] };
    seen.sponsoring.push(Number(v2.numSponsoring ?? 0));
    seen.sponsored.push(Number(v2.numSponsored ?? 0));
    counters.set(who, seen);
  }
  let releasedBy = null;
  let nowHeldBy = null;
  for (const [who, c] of counters) {
    const fell = (xs) => xs.length >= 2 && xs[xs.length - 1] < xs[0];
    if (fell(c.sponsoring)) releasedBy = who;
    if (fell(c.sponsored)) nowHeldBy = who;
  }
  return { released_by: releasedBy, now_held_by: nowHeldBy };
}

/** A contract transfer event as the four things it carries. */
function transferParts(event) {
  const topics = event.topics ?? [];
  const at = (i) => {
    const t = topics[i];
    if (t === undefined || t === null) return null;
    const a = arm(t);
    if (a.kind === 'scvAddress') return scAddressToString(a.value) ?? String(a.value);
    if (a.kind === 'scvSymbol' || a.kind === 'scvString') return String(a.value);
    return String(a.value ?? t);
  };
  // A transfer to a muxed destination carries a map, and the amount is one of
  // its entries.
  const data = arm(event.data ?? {});
  const d = data.kind === 'scvMap'
    ? arm((data.value ?? []).find((e) => String(arm(e.key).value) === 'amount')?.val ?? {})
    : data;
  const amount = d.kind === 'scvI128'
    ? ((BigInt(d.value.hi) << 64n) + BigInt(d.value.lo)).toString()
    : (d.value === undefined ? null : String(d.value));
  return { from: at(1), to: at(2), asset: at(3), amount };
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
    const own = accountId(body(tx.envelope).sourceAccount);
    ops(tx.envelope).forEach((op, index) => {
      const source = op.sourceAccount ? accountId(op.sourceAccount) : own;
      if (source !== own) sources.push({ index, source });
    });
    return value({ operation_sources: sources });
  },

  A4: ([outer], fixture) => value({
    identity_hash: hashes(outer, fixture).inner,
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
    const inner = arm(asset);
    return value({
      asset_code: assetCode(asset),
      // The issuer, which is the field that makes an asset coded XLM not the
      // native asset. The SDK carries it on the same arm as the code.
      issuer: inner.kind === 'assetTypeNative'
        ? null
        : accountId(inner.value.issuer),
      is_native: inner.kind === 'assetTypeNative',
    });
  },

  C3: ([tx]) => {
    const names = ops(tx.envelope)
      .map(opArm).filter((o) => o.kind === 'payment')
      .map((o) => assetName(o.value.asset));
    const distinct = [...new Set(names)];
    return value({ asset_count: distinct.length, distinct_assets: distinct });
  },

  C4: ([tx]) => {
    const line = opArm(ops(tx.envelope)[0]).value.line;
    const map = {
      assetTypePoolShare: 'pool_share',
      assetTypeNative: 'native',
      assetTypeCreditAlphanum4: 'credit_alphanum4',
      assetTypeCreditAlphanum12: 'credit_alphanum12',
    };
    const inner = arm(line);
    const kind = inner.kind;
    // The pair the pool is over, which is what "which asset does this trustline
    // refer to" asks. The SDK nests them under the constant-product arm.
    const params = inner.value?.constantProduct
      ? (typeof inner.value.constantProduct === 'function'
        ? inner.value.constantProduct()
        : inner.value.constantProduct)
      : null;
    return value({
      asset_type: map[kind] ?? kind,
      asset_a: params ? assetName(params.assetA ?? params.asset_a) : null,
      asset_b: params ? assetName(params.assetB ?? params.asset_b) : null,
    });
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
    const map = { clawback: 'clawback', payment: 'payment' };
    return value({
      amount_stroops: str(cb.amount),
      // The reason, which is the first half of the question and which the
      // operation names directly.
      fell_because: map[opArm(ops(tx.envelope)[0]).kind] ?? opArm(ops(tx.envelope)[0]).kind,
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
      // Whether the ledger accepted it, which is the difference between a
      // balance that was destroyed and one that an attempt failed to destroy.
      clawback_succeeded: arm(tx.result.result).kind === 'txSuccess',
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
    const inner = arm(r.value);
    const code = String(r.kind ?? '') + String(inner.kind ?? r.value ?? '');
    const snake = (v) => String(v ?? '').replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
    return value({
      // The transaction's own arm and the operation's, which is what the
      // question asks about and where the truth path points.
      transaction_result: snake(arm(tx.result.result).kind).replace(/^tx_/, 'tx_'),
      operation_result: snake(inner.value ?? inner.kind).replace(/^change_trust_/, ''),
      closable: !code.toLowerCase().includes('cannotdelete'),
    });
  },

  D6: ([tx]) => {
    const map = { changeTrust: 'change_trust', setTrustLineFlags: 'set_trust_line_flags' };
    const order = ops(tx.envelope).map((o) => {
      const k = opArm(o).kind;
      return map[k] ?? k;
    });
    // The states the trustline passed through, read from its flags as the meta
    // records them: created with some, then updated to others.
    if (!tx.meta) return unsupported('no meta in this fixture');
    const lines = changes(tx.meta).filter((c) => c.entryType === 'trustline');
    const at = (kind) => lines.find((c) => c.kind === kind)?.entry?.flags;
    const [first, last] = [at('ledgerEntryCreated'), at('ledgerEntryUpdated')];
    if (first === undefined || last === undefined) {
      return absent('the meta holds no trustline that was created and then updated');
    }
    const name = (flags) => ((Number(flags) & 2) === 2 ? 'maintain_liabilities'
      : (Number(flags) & 1) === 1 ? 'authorized' : 'unauthorized');
    return value({ states: ['absent', name(first), name(last)], operation_order: order });
  },

  D7: ([tx]) => {
    const { signer } = opArm(ops(tx.envelope)[0]).value;
    if (!signer) return absent('the operation adds no signer');
    const kinds = {
      signerKeyTypeEd25519: 'ed25519',
      signerKeyTypePreAuthTx: 'pre_auth_tx',
      signerKeyTypeHashX: 'hash_x',
      signerKeyTypeEd25519SignedPayload: 'ed25519_signed_payload',
    };
    const { kind, value: key } = arm(signer.key);
    return value({
      signer_kind: kinds[kind] ?? kind,
      payload_bytes: key?.payload === undefined ? 0 : B(key.payload).length,
    });
  },

  E1: ([tx]) => {
    const create = ops(tx.envelope).map(opArm).find((o) => o.kind === 'createAccount');
    if (!create) return absent('no account creation in this transaction');
    const owner = StrKey.encodeEd25519PublicKey(B(arm(create.value.destination).value));
    // Whoever began sponsoring this account, which need not be the account
    // that pays the fee.
    const begin = ops(tx.envelope).find((o) => opArm(o).kind === 'beginSponsoringFutureReserves'
      && StrKey.encodeEd25519PublicKey(B(arm(opArm(o).value.sponsoredId).value)) === owner);
    if (!begin) return absent('no operation in this transaction sponsors the created account');
    return value({
      owner,
      reserve_paid_by: accountId(begin.sourceAccount ?? body(tx.envelope).sourceAccount),
    });
  },

  E2: ([tx]) => {
    const target = arm(opArm(ops(tx.envelope)[0]).value);
    const moved = sponsorship(tx.meta);
    return value({
      // What was revoked and who holds the reserve now: the question's two
      // halves. This answered payment_present alone, which the shape's own
      // guard forces to false.
      revoked: target.kind === 'revokeSponsorshipLedgerEntry' ? 'ledger_entry'
        : String(target.kind ?? '').replace(/^revokeSponsorship/, '').toLowerCase() || 'ledger_entry',
      reserve_now_held_by: moved.now_held_by,
      payment_present: ops(tx.envelope).map((o) => opArm(o).kind).includes('payment'),
    });
  },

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
    // The condition each claimant is under, with its threshold, not just the
    // name of the predicate's outermost arm.
    const condition = (node) => {
      const { kind, value: v } = arm(node);
      if (kind === 'claimPredicateBeforeRelativeTime') return `before_relative_time:${str(v)}`;
      if (kind === 'claimPredicateBeforeAbsoluteTime') return `before_absolute_time:${str(v)}`;
      if (kind === 'claimPredicateNot') return `not(${v ? condition(v) : 'unconditional'})`;
      if (kind === 'claimPredicateAnd' || kind === 'claimPredicateOr') {
        return `${names[kind]}(${(v ?? []).map(condition).join(',')})`;
      }
      return names[kind] ?? kind;
    };
    return value({
      claimant_count: claimants.length,
      // Who may claim, and under what condition: the question's two halves,
      // neither of which a count and a list of arm names answers.
      claimants: claimants.map((c) => accountId(arm(c).value.destination)),
      conditions: claimants.map((c) => condition(arm(c).value.predicate)),
      predicates: claimants.map((c) => {
        const k = arm(arm(c).value.predicate).kind;
        return names[k] ?? k;
      }),
    });
  },

  E4: ([tx]) => {
    const op = opArm(ops(tx.envelope)[0]).value;
    // Who claimed it. An operation with no source of its own is performed by
    // the transaction's source.
    const operation = ops(tx.envelope)[0];
    const by = operation.sourceAccount ?? body(tx.envelope).sourceAccount;
    return value({
      balance_id: balanceStrkey(op.balanceId),
      claimed_by: by ? accountId(by) : null,
    });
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
    const names = {
      claimPredicateUnconditional: 'unconditional',
      claimPredicateAnd: 'and',
      claimPredicateOr: 'or',
      claimPredicateNot: 'not',
      claimPredicateBeforeAbsoluteTime: 'before_absolute_time',
      claimPredicateBeforeRelativeTime: 'before_relative_time',
    };
    // The condition, not a measure of it. Depth is a proxy: a reader that
    // returns the right number with the branches confused answers nothing about
    // what governs the balance.
    const shape_ = (p) => {
      const { kind, value: v } = arm(p);
      if (kind === 'claimPredicateAnd' || kind === 'claimPredicateOr') {
        return `${names[kind]}(${(v ?? []).map(shape_).join(',')})`;
      }
      if (kind === 'claimPredicateNot') return `not(${v ? shape_(v) : 'unconditional'})`;
      if (kind === 'claimPredicateBeforeRelativeTime') return `before_relative_time:${str(v)}`;
      if (kind === 'claimPredicateBeforeAbsoluteTime') return `before_absolute_time:${str(v)}`;
      return names[kind] ?? kind;
    };
    const root = arm(op.claimants[0]).value.predicate;
    return value({ predicate_depth: depth(root), predicate: shape_(root) });
  },

  E6: ([tx]) => {
    const op = opArm(ops(tx.envelope)[0]).value;
    const target = arm(op);
    const entry = arm(target.value?.ledgerKey ?? target.value);
    const moved = sponsorship(tx.meta);
    return value({
      // The decoder's own spelling. This reported `trust_line`, which matches
      // neither the decoder nor the shape.
      revoked_entry: String(entry.kind),
      reserve_now_held_by: moved.now_held_by,
    });
  },

  F1: ([tx]) => {
    const outcome = arm(tx.result.result).kind;
    return value({
      succeeded: outcome === 'txSuccess',
      // Which failure, not merely that there was one.
      failure_arm: String(outcome).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase(),
      fee_charged_stroops: str(tx.result.feeCharged),
    });
  },

  F2: ([tx]) => {
    const cond = arm(body(tx.envelope).cond);
    if (cond.kind !== 'precondV2') {
      return absent(`preconditions are reported as ${cond.kind}`);
    }
    return value({
      min_seq_age: str(cond.value.minSeqAge),
      min_seq_ledger_gap: Number(cond.value.minSeqLedgerGap),
      // The signers, not how many: the field is a list of keys and the corpus
      // holds the list. A count answers a question nobody asked.
      //
      // Rendered as strkeys, which is how the ledger names an account, because
      // the SDK hands these over as SignerKey unions. The difference between
      // "G..." and the base64 of the same bytes is this adapter's presentation,
      // not the reader's answer, and grading one against the other would report
      // an encoding choice as a wrong answer.
      extra_signers: (cond.value.extraSigners ?? []).map(signerStrkey),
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

  F6: (_, fixture) => {
    if (!fixture.ledger_header?.xdr) return unsupported('no ledger header in this fixture');
    const { header } = xdr.LedgerHeaderHistoryEntry.fromXDR(fixture.ledger_header.xdr, 'base64');
    const ext = arm(header.scpValue.ext);
    const ms = ext.value?.closeTimeMs;
    return ms === undefined
      ? absent(`the close value extension is ${ext.kind}, which carries no milliseconds`)
      : value({ close_time_ms: str(ms) });
  },

  F7: ([tx]) => {
    if (!tx.meta) return unsupported('no meta in this fixture');
    const transfers = contractEvents(tx.meta).filter((e) => eventName(e) === 'transfer');
    return value({
      // Which transfers, which is what the question asks; the count said how
      // many and left the parties and the amount in the bytes.
      transfers: transfers.map(transferParts).map((d) => `${d.from}->${d.to}:${d.amount}`),
      transfer_events: transfers.length,
    });
  },

  F8: ([tx]) => value({ bytes_hex: hex(opArm(ops(tx.envelope)[0]).value.dataValue) }),

  G1: ([tx]) => {
    if (!tx.meta) return unsupported('no meta in this fixture');
    // A classic payment leaves a transfer event as well, so a movement is taken
    // from the event for a contract call and from the operation for a payment,
    // never from both.
    const kinds = ops(tx.envelope).map(opArm);
    const isCall = kinds.some((o) => o.kind === 'invokeHostFunction');
    const transfers = isCall
      ? contractEvents(tx.meta).filter((e) => eventName(e) === 'transfer') : [];
    const contractTotal = transfers
      .map(transferParts)
      .reduce((n, d) => n + BigInt(d.amount ?? 0), 0n);
    const classicTotal = kinds.filter((o) => o.kind === 'payment')
      .reduce((n, o) => n + BigInt(o.value.amount ?? 0), 0n);
    return value({
      total_movement: (contractTotal + classicTotal).toString(),
      contract_movement: contractTotal.toString(),
      classic_movement: classicTotal.toString(),
      transfer_events: transfers.length,
    });
  },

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
    // The function, because the amount's position depends on it, and because a
    // mint and a transfer are not the same event.
    // The function name is on the invokeContract arm, not on the operation:
    // reading it off `invoke` gave the empty string for every call.
    const called = String(arm(invoke.hostFunction).value?.functionName ?? '');
    const { hi, lo } = found.value;
    const amount = (BigInt(hi) << 64n) + BigInt(lo);
    return value({ amount: amount.toString(), called });
  },

  G4: ([tx]) => {
    if (!tx.meta) return unsupported('no meta in this fixture');
    const created = changes(tx.meta).filter(
      (c) => c.kind === 'ledgerEntryCreated'
        && (c.entryType === 'account' || c.entryType === 'trustline'));
    return value({
      entries_created: created.length,
      // Which entry, and holding what: a count cannot answer a question about
      // where a balance came from.
      created_entries: created.map((c) => {
        const who = c.entry?.accountId ? accountId(c.entry.accountId) : '(unnamed)';
        const what = c.entry?.asset === undefined ? 'native' : assetName(c.entry.asset);
        return `${who}:${what}:${str(c.entry?.balance ?? '0')}`;
      }).sort(),
    });
  },

  G6: ([tx]) => {
    if (!tx.meta) return unsupported('no meta in this fixture');
    const created = changes(tx.meta)
      .filter((c) => c.kind === 'ledgerEntryCreated' && c.entryType === 'trustline');
    return value({ trustlines_created: created.length });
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
    return value({
      inner_fee_charged: str(outer.value.result.feeCharged),
      outer_fee_charged: str(tx.result.feeCharged),
    });
  },

  H3: ([tx]) => {
    const r = opResult(tx.result);
    const success = arm(r.value).value ?? r.value?.success;
    const claimed = success?.offers ?? success?.offersClaimed;
    if (!Array.isArray(claimed)) {
      return absent(`the result arm ${r.kind} exposes no claimed-trade list`);
    }
    return value({
      trade_count: claimed.length,
      // Which trades, which is what the question asks. Each atom names its
      // counterparty differently: a seller and an offer id, or a pool id.
      fills: claimed.map((atom) => {
        const { kind, value: a } = arm(atom);
        // A pool is named by its L-strkey, the way the ledger names it, not by
        // the hex of the same 32 bytes: the difference is this adapter's
        // rendering, not the reader's answer.
        const who = a.sellerId ? accountId(a.sellerId)
          : a.liquidityPoolId ? StrKey.encodeLiquidityPool(B(a.liquidityPoolId)) : '(unnamed)';
        const sold = a.assetSold === undefined ? 'native' : assetName(a.assetSold);
        const snake = kind === 'claimAtomTypeOrderBook' ? 'order_book'
          : kind === 'claimAtomTypeLiquidityPool' ? 'liquidity_pool' : kind;
        return `${snake}:${who}:${sold}:${str(a.amountSold ?? '')}`;
      }),
    });
  },

  H4: ([tx]) => {
    if (!tx.meta) return unsupported('no meta in this fixture');
    // The movements, paired back into entries. Counting change records counted
    // each entry twice, and the native leg of a pool deposit is in the account
    // entry rather than in a trustline, so half the deposit was never read.
    const moved = [
      ...movements(tx.meta, 'trustline'),
      ...movements(tx.meta, 'account').map((m) => ({ ...m, subject: 'native' })),
    ].sort((a, b) => (a.subject < b.subject ? -1 : 1));

    return value({
      balances_moved: moved.map((m) => `${m.subject}:${m.delta}`),
      trustline_entries_changed: new Set(
        changes(tx.meta).filter((c) => c.entryType === 'trustline')
          .map((c) => (c.entry?.asset === undefined ? 'native' : assetName(c.entry.asset))),
      ).size,
    });
  },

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
    // What actually came back, which is what the question asks. The two
    // returned legs are a balance rise each: one a trustline, one the account
    // entry when the leg is native.
    const back = [
      ...movements(tx.meta, 'trustline'),
      ...movements(tx.meta, 'account').map((m) => ({ ...m, subject: 'native' })),
    ].filter((m) => m.subject !== 'pool_share' && BigInt(m.delta) > 0n)
      .sort((a, b) => (a.subject < b.subject ? -1 : 1));
    return value({
      amounts_returned: back.map((m) => `${m.subject}:${m.delta}`),
      shares_burned: String(withdraw.amount),
      amounts_present_on_operation: carriesAmounts,
    });
  },

  H5: ([outer], fixture) => {
    const { own, inner } = hashes(outer, fixture);
    return value({ envelope_hash: own, inner_hash: inner });
  },

  H6: ([tx]) => {
    const r = opResult(tx.result);
    if (r.kind !== 'createClaimableBalance') return absent(`the result arm is ${r.kind}`);
    const success = arm(r.value);
    const id = success.value ?? r.value?.balanceId;
    if (!id) return absent('the result exposes no balance id');
    return value({ balance_id: balanceStrkey(id) });
  },

  X1: ([outer], fixture) => {
    const pay = opArm(ops(outer.envelope)[0]).value;
    const id = muxedId(pay.destination);
    if (id === null) return absent('the inner destination is not reported as a muxed account');
    return value({
      identity_hash: hashes(outer, fixture).inner,
      fee_paid_by: accountId(arm(outer.envelope).value.tx.feeSource),
      subaccount_id: id,
    });
  },

  X2: ([tx]) => {
    if (!tx.meta) return unsupported('no meta in this fixture');
    const moved = sponsorship(tx.meta);
    const line = changes(tx.meta)
      .find((c) => c.entryType === 'trustline' && c.kind === 'ledgerEntryUpdated');
    return value({
      amount_stroops: str(opArm(ops(tx.envelope)[0]).value.amount),
      // Whether the reserve accounting moved at all, which is the other half of
      // this composition. It used to be a sentence asserting a sponsor.
      reserve_accounting_changed: moved.released_by !== null || moved.now_held_by !== null,
      reserve_held_by: line?.sponsor ? accountId(line.sponsor) : null,
    });
  },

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
    // The creating operation's own result, by index. opResult defaults to the
    // first, and this transaction's first operation is the payment: the
    // creation is the second, so the default read the wrong arm entirely.
    const at = ops(created.envelope).findIndex((o) => opArm(o).kind === 'createClaimableBalance');
    let id = null;
    try {
      const made = opResult(created.result, at < 0 ? 0 : at);
      // One more union level: the operation result is itself a union whose
      // success arm carries the balance id.
      const success = arm(made?.value ?? {});
      id = success.value ? balanceStrkey(success.value) : null;
    } catch { id = null; }
    return value({
      created_by: accountId(creating.sourceAccount),
      // The balance itself, so that the two transactions can be shown to be
      // about the same one.
      balance_id: id,
    });
  },
};
