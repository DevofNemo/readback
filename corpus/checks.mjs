// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// One check per shape.
//
// A check does two jobs at once. It proves that the captured transaction
// actually exhibits the shape, so that a fixture can never claim to test
// something the ledger does not contain, and it extracts the canonical answer
// to the shape's question straight out of the canonical decode.
//
// A check throws when the shape is absent. Capture treats that as a hard
// failure and writes no fixture, which is the point: a corpus that silently
// accepts a transaction not exhibiting its shape is worse than no corpus.
//
// Every check receives { txs, ledger } where txs is the decoded transactions
// in the order they appear in sources.json, each as
// { hash, ledger, successful, envelope, result, meta }.

import * as P from '../src/xdrpath.mjs';
import { decodeStrkey, muxedParts, isMuxed } from '../src/strkey.mjs';

const INT64_MAX = 9223372036854775807n;

const need = (cond, message) => {
  if (!cond) throw new Error(message);
};

const only = (txs) => {
  need(txs.length >= 1, 'no transaction captured');
  return txs[0];
};

/** The one operation of a single-operation transaction, as {kind, value}. */
const soleOp = (env) => {
  const ops = P.operations(env);
  need(ops.length === 1, `expected one operation, found ${ops.length}`);
  return P.opArm(ops[0]);
};

const opOfKind = (env, kind) => {
  const ops = P.operations(env);
  const hit = ops.map((o) => P.opArm(o)).find((a) => a.kind === kind);
  need(hit, `no ${kind} operation in this transaction`);
  return hit;
};

/** The body of a claimant, whose union arm the decoder names claimant_type_v0. */
const claimantBody = (claimant) => {
  const { value } = P.arm(claimant, 'claimant');
  return value ?? claimant;
};

const muxedId = (destination, what) => {
  need(isMuxed(destination), `${what} is ${String(destination).slice(0, 8)}..., not a muxed address`);
  return muxedParts(destination);
};

/**
 * What a balance went from and to, per ledger entry, out of the meta.
 *
 * `changesOfType` returns ledger-entry-change RECORDS, and one entry that is
 * read and then written produces two of them: a `state` and an `updated`. So
 * counting records counts each entry twice, and several checks published that
 * count as the answer to "how many balances moved". H4 answered 4 for two
 * trustlines, and a reader that correctly answered 2 was graded wrong at high
 * severity.
 *
 * This pairs the records back into entries and reports the movement, which is
 * what a question about balances is asking for in the first place.
 *
 * Returns [{ subject, from, to, delta }], where `subject` names the asset the
 * entry holds, `from` and `to` are decimal strings as the decoder renders
 * int64, and `delta` is their difference. Entries that did not move are left
 * out, because a balance that did not move is not a balance that moved.
 */
const balanceMovements = (meta, entryType) => {
  const byEntry = new Map();
  for (const { change, entry } of P.changesOfType(meta, entryType)) {
    // The identity of the entry, not of the record: an account by its address,
    // a trustline by its account and asset, a pool by its id.
    const who = entry.account_id ?? entry.liquidity_pool_id ?? '';
    const what = entry.asset === undefined ? '' : P.assetName(entry.asset);
    const key = `${who}|${what}`;
    const seen = byEntry.get(key) ?? { subject: what || String(who), from: null, to: null };
    const balance = entry.balance ?? entry.total_pool_shares ?? null;
    if (balance === null) continue;
    if (change === 'state' || change === 'removed') {
      if (seen.from === null) seen.from = String(balance);
    } else {
      seen.to = String(balance);
    }
    // A created entry came from nothing, which is a movement from zero.
    if (change === 'created' && seen.from === null) seen.from = '0';
    byEntry.set(key, seen);
  }
  const out = [];
  for (const m of byEntry.values()) {
    if (m.from === null || m.to === null) continue;
    const delta = BigInt(m.to) - BigInt(m.from);
    if (delta === 0n) continue;
    out.push({ subject: m.subject, from: m.from, to: m.to, delta: delta.toString() });
  }
  // Sorted, so the answer does not depend on the order the meta happens to
  // list its changes in.
  out.sort((a, b) => (a.subject < b.subject ? -1 : a.subject > b.subject ? 1 : 0));
  return out;
};

/**
 * Who stopped sponsoring and who stopped being sponsored, from the meta.
 *
 * Sponsorship is not recorded on the sponsored entry in every case. For a
 * trustline it is not recorded there at all: the trustline's ext stays v0 and
 * the whole of the accounting sits in the two ACCOUNT entries, as
 * num_sponsoring on the payer and num_sponsored on the owner.
 *
 * E6 answered "who holds this trustline's reserve now" with two string
 * literals, and its truth path pointed at a sponsoring id on the trustline
 * that this capture does not carry. The answer it was looking for is here.
 *
 * Returns { released_by, now_held_by } as addresses, either possibly null.
 */
const sponsorshipMoves = (meta) => {
  const counters = new Map();
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    const account = node.account;
    if (account?.account_id) {
      const v2 = account.ext?.v1?.ext?.v2;
      if (v2) {
        const who = String(account.account_id);
        const seen = counters.get(who) ?? { sponsoring: [], sponsored: [] };
        seen.sponsoring.push(Number(v2.num_sponsoring ?? 0));
        seen.sponsored.push(Number(v2.num_sponsored ?? 0));
        counters.set(who, seen);
      }
    }
    for (const v of Object.values(node)) {
      if (Array.isArray(v)) v.forEach(walk);
      else walk(v);
    }
  };
  walk(meta);

  let releasedBy = null;
  let nowHeldBy = null;
  for (const [who, c] of counters) {
    const fell = (xs) => xs.length >= 2 && xs[xs.length - 1] < xs[0];
    if (fell(c.sponsoring)) releasedBy = who;
    if (fell(c.sponsored)) nowHeldBy = who;
  }
  return { released_by: releasedBy, now_held_by: nowHeldBy };
};

/**
 * A contract transfer event as the four things it actually carries.
 *
 * The SAC transfer event is `transfer(from, to, asset)` with an i128 amount in
 * its data. Several checks counted these events and graded the count, so a
 * reader that counted one transfer but misread the parties or the amount was
 * graded correct at critical severity on a shape about which transfers
 * happened.
 */
const transferDetail = (event) => {
  const topics = event.topics ?? [];
  const addressAt = (i) => {
    const t = topics[i];
    if (t === undefined) return null;
    if (typeof t === 'string') return t;
    return t.address ?? t.symbol ?? t.string ?? JSON.stringify(t);
  };
  const amount = event.data?.i128 ?? event.data?.u128 ?? event.data?.i64 ?? event.data ?? null;
  return {
    from: addressAt(1),
    to: addressAt(2),
    asset: addressAt(3),
    amount: amount === null ? null : String(typeof amount === 'object' ? JSON.stringify(amount) : amount),
  };
};

/**
 * The inner transaction's hash, from the bytes rather than from capture order.
 *
 * A fee-bump result carries the inner transaction's hash in its own arm:
 * TransactionResult -> tx_fee_bump_inner_success/failed -> transaction_hash.
 * A4, X1 and H5 all took it from ctx.txs[1] instead, which is the position a
 * transaction happens to occupy in sources.json. Reversing the two entries of
 * X1, whose envelopes are identical, made the check pass with the fee-bump
 * hash stored as the inner one -- the opposite of the question's answer, as
 * ground truth, on the key the shape grades.
 *
 * The captured list is still checked against this, because a fixture whose
 * transactions do not include the one the result names is a fixture that lost
 * something.
 */
const innerHashOf = (tx, txs) => {
  const arm = tx.result?.result ?? {};
  const inner = arm.tx_fee_bump_inner_success ?? arm.tx_fee_bump_inner_failed;
  const hash = inner?.transaction_hash ? String(inner.transaction_hash) : null;
  need(hash, 'the fee-bump result names no inner transaction hash');
  if (txs && txs.length > 1) {
    need(txs.some((t) => t.hash === hash),
      `the result names inner transaction ${hash.slice(0, 10)}..., which this fixture does not carry`);
  }
  return hash;
};

export const checks = {

  // ---- A. Identity and address ------------------------------------------

  A1(ctx) {
    const { value } = opOfKind(only(ctx.txs).envelope, 'payment');
    const mux = muxedId(value.destination, 'payment destination');
    return {
      answer: { subaccount_id: mux.id, base_account: mux.base_address, destination_strkey: value.destination },
      evidence: 'the destination is a muxed account whose subaccount number only the transaction records',
    };
  },

  A2(ctx) {
    const { value } = opOfKind(only(ctx.txs).envelope, 'invoke_host_function');
    const args = value?.host_function?.invoke_contract?.args ?? [];
    need(args.length >= 2, 'contract call carries fewer than two arguments');
    const dest = args[1]?.address;
    need(typeof dest === 'string', 'second argument is not an address');
    need(dest.startsWith('W'), `destination strkey is ${dest[0]}..., not a muxed contract address`);
    const mux = muxedParts(dest);
    return {
      answer: { multiplexing_id: mux.id, base_contract: mux.base_address, destination_strkey: dest },
      evidence: 'the destination is SC_ADDRESS_TYPE_MUXED_CONTRACT, a contract id carrying a uint64',
    };
  },

  A3(ctx) {
    const tx = only(ctx.txs);
    const txSource = P.txBody(tx.envelope).source_account;
    const ops = P.operations(tx.envelope);
    const differing = ops
      .map((op, i) => ({ i, source: op.source_account }))
      .filter((o) => o.source && o.source !== txSource);
    need(differing.length > 0, 'every operation shares the transaction source');
    return {
      answer: {
        transaction_source: txSource,
        operation_sources: differing.map((o) => ({ index: o.i, source: o.source })),
      },
      evidence: 'at least one operation carries its own source account',
    };
  },

  A4(ctx) {
    const outer = only(ctx.txs);
    need(P.isFeeBump(outer.envelope), 'outer envelope is not a fee bump');
    const feeSource = P.feeBumpSource(outer.envelope);
    const innerSource = P.txBody(outer.envelope).source_account;
    need(feeSource !== innerSource, 'the fee source and the inner source are the same account');
    const innerHash = innerHashOf(outer, ctx.txs);
    return {
      answer: { identity_hash: innerHash, fee_paid_by: feeSource, inner_source: innerSource },
      evidence: 'fee-bump envelope with a fee source distinct from the inner transaction source',
    };
  },

  A5(ctx) {
    const op = soleOp(only(ctx.txs).envelope);
    need(op.kind === 'account_merge', `operation is ${op.kind}, not an account merge`);
    const mux = muxedId(op.value, 'account merge destination');
    return {
      answer: { subaccount_id: mux.id, base_account: mux.base_address },
      evidence: 'account merge destination is a muxed account',
    };
  },

  A6(ctx) {
    const tx = only(ctx.txs);
    const source = P.txBody(tx.envelope).source_account;
    const sigs = tx.envelope?.tx?.signatures ?? [];
    need(sigs.length === 1, `expected one signature, found ${sigs.length}`);

    // The shape is "signed by a non-source signer", and the only thing asserted
    // was that there is exactly one signature. A transaction signed by its own
    // source passed identically, so the corpus could have held a shape that
    // does not exhibit what it is named for.
    //
    // A signature hint is the last four bytes of the signing key. The source
    // account's strkey decodes to its 32-byte key, so the comparison is between
    // that key's last four bytes and the hint.
    const sourceKey = decodeStrkey(String(source));
    const tail = Buffer.from(sourceKey.payload ?? []).subarray(-4).toString('hex');
    const hint = Buffer.from(
      typeof sigs[0].hint === 'string' ? sigs[0].hint : Buffer.from(sigs[0].hint ?? []),
      typeof sigs[0].hint === 'string' ? 'hex' : undefined,
    ).toString('hex');
    need(tail && hint, 'the signature hint or the source key could not be read');
    need(tail !== hint,
      'the signature hint matches the source account key, so this is signed by its own source');

    return {
      answer: {
        action_owner: source,
        signature_count: sigs.length,
        signature_hint: sigs[0].hint,
        hint_matches_source: false,
      },
      evidence: 'one signature, whose hint does not derive from the source account key',
    };
  },

  // ---- B. Amount and precision ------------------------------------------

  B1(ctx) {
    const { value } = opOfKind(only(ctx.txs).envelope, 'payment');
    const amount = BigInt(value.amount);
    need(amount === INT64_MAX, `amount is ${amount}, not the int64 maximum`);
    return {
      answer: { stroops: amount.toString(), units: '922337203685.4775807' },
      evidence: 'payment amount equals the signed 64-bit maximum exactly',
    };
  },

  B2(ctx) {
    const { value } = opOfKind(only(ctx.txs).envelope, 'payment');
    need(BigInt(value.amount) === 1n, `amount is ${value.amount}, not one stroop`);
    return {
      answer: { stroops: '1', units: '0.0000001' },
      evidence: 'payment amount is the smallest representable value',
    };
  },

  B3(ctx) {
    const { value } = opOfKind(only(ctx.txs).envelope, 'manage_sell_offer');
    const { n, d } = value.price ?? {};
    need(n !== undefined && d !== undefined, 'offer carries no price ratio');
    need(Number(n) > 1e9 && Number(d) > 1e9, `price ${n}/${d} is not a large ratio`);
    return {
      answer: { price_n: Number(n), price_d: Number(d) },
      evidence: 'price is held as two large int32 fields whose ratio no float represents exactly',
    };
  },

  B4(ctx) {
    const { value } = opOfKind(only(ctx.txs).envelope, 'path_payment_strict_send');
    need(value.dest_min !== undefined, 'path payment carries no destination minimum');
    // The shape is named "path payment with a zero destination minimum" and
    // this capture carries 1. The guard asserted presence only, so nothing
    // noticed. The question and the graded value still agree with each other,
    // so no reader is accused wrongly; what is wrong is that the shape does not
    // test what its name says, and the distinction it exists to draw -- a
    // minimum of zero against a minimum that is absent -- is not in the corpus.
    const min = BigInt(value.dest_min);
    return {
      answer: { dest_min_stroops: min.toString() },
      evidence: 'the destination minimum is present and is a value in its own right',
      gap: min === 0n ? null
        : `This capture's destination minimum is ${min}, not zero. The shape demonstrates that `
          + 'the field is present and carries a value of its own; the case it is named for, a '
          + 'minimum of exactly zero as distinct from an absent one, is not yet captured.',
    };
  },

  B5(ctx) {
    const ops = P.operations(only(ctx.txs).envelope).map((o) => P.opArm(o));
    need(ops.length === 100, `expected one hundred operations, found ${ops.length}`);
    need(ops.every((o) => o.kind === 'payment'), 'not every operation is a payment');
    const amounts = ops.map((o) => BigInt(o.value.amount));
    const total = amounts.reduce((a, b) => a + b, 0n);
    need(total > INT64_MAX, `total ${total} does not exceed the int64 ceiling`);
    // <=, not <. An amount exactly equal to the ceiling is valid and recorded:
    // B1 is a payment of precisely 9223372036854775807. The message and the
    // stated evidence both mean "individually valid", and the comparison meant
    // "strictly below", so a re-capture with one payment at the ceiling and the
    // rest smaller threw rather than being accepted, capture treated the throw
    // as a hard failure, and B5 -- primary total_stroops, critical -- would
    // have dropped out of the corpus entirely.
    need(amounts.every((a) => a <= INT64_MAX), 'a single amount already exceeds the ceiling');
    return {
      answer: {
        operation_count: ops.length,
        total_stroops: total.toString(),
        int64_max: INT64_MAX.toString(),
        excess_stroops: (total - INT64_MAX).toString(),
      },
      evidence: 'every amount is individually valid and their sum passes the signed 64-bit ceiling',
    };
  },

  // ---- C. Asset identity ------------------------------------------------

  C1(ctx) {
    const { value } = opOfKind(only(ctx.txs).envelope, 'payment');
    const { kind, value: asset } = P.arm(value.asset, 'payment asset');
    need(kind === 'credit_alphanum12', `asset is ${kind}, not the twelve-byte code type`);
    const code = asset.asset_code.replace(/\0+$/, '');
    need(code.length === 5, `code is ${code.length} characters, not five`);
    return {
      answer: { asset_code: code, issuer: asset.issuer, code_type: kind },
      evidence: 'a five-character code sits in the twelve-byte type, one past the four-byte boundary',
    };
  },

  C2(ctx) {
    const { value } = opOfKind(only(ctx.txs).envelope, 'payment');
    const { kind, value: asset } = P.arm(value.asset, 'payment asset');
    need(kind !== 'native', 'the asset is the native asset');
    const code = String(asset.asset_code).replace(/\0+$/, '');
    need(code === 'XLM', `code is ${code}, not XLM`);
    return {
      answer: { asset_code: code, issuer: asset.issuer, is_native: false },
      evidence: 'an issued asset whose code is XLM, which is not the native asset',
    };
  },

  C3(ctx) {
    const ops = P.operations(only(ctx.txs).envelope).map((o) => P.opArm(o));
    const assets = ops.filter((o) => o.kind === 'payment').map((o) => P.assetName(o.value.asset));
    need(assets.length >= 2, 'fewer than two payments in this transaction');
    const codes = new Set(assets.map((a) => a.split(':')[0]));
    need(codes.size === 1, 'the payments do not share one asset code');
    need(new Set(assets).size >= 2, 'the payments are the same asset');
    const distinct = [...new Set(assets)];
    return {
      // Both, because the question asks how many and which. The count was not
      // here at all and `distinct_assets` was graded alone, so a reader that
      // answered the number 2, which is what the question asks for, was graded
      // wrong against a two-element list.
      answer: { asset_count: distinct.length, distinct_assets: distinct, shared_code: [...codes][0] },
      evidence: 'one asset code, two issuers, therefore two distinct assets',
    };
  },

  C4(ctx) {
    const { value } = opOfKind(only(ctx.txs).envelope, 'change_trust');
    const { kind, value: line } = P.arm(value.line, 'trustline asset');
    need(kind === 'pool_share', `trustline asset is ${kind}, not a pool share`);
    // The decoder names this arm liquidity_pool_constant_product. Reading it as
    // `constant_product` never matched, so `params` fell back to the wrapper
    // and both assets were stored as null: the corpus published two false nulls
    // as the canonical answer to "which asset does this trustline refer to",
    // for a pool that is plainly over native and POOLED.
    const params = line?.liquidity_pool_constant_product ?? line?.constant_product ?? line;
    need(params?.asset_a !== undefined && params?.asset_b !== undefined,
      'the pool share names no pair of assets');
    return {
      answer: {
        asset_type: kind,
        issuer: null,
        asset_a: P.assetName(params.asset_a),
        asset_b: P.assetName(params.asset_b),
      },
      evidence: 'a pool share trustline, whose asset has no issuer field at all',
    };
  },

  C5(ctx) {
    const ops = P.operations(only(ctx.txs).envelope).map((o) => P.opArm(o));
    const codes = ops
      .filter((o) => o.kind === 'payment')
      .map((o) => String(P.first(o.value.asset, 'asset_code') ?? '').replace(/\0+$/, ''));
    need(codes.length > 0, 'no payment in this transaction');
    need(codes.every((c) => /^[0-9]+$/.test(c)), `codes ${codes.join(',')} are not all digits`);
    need(codes.some((c) => c.startsWith('0')), 'no code begins with a zero');
    return {
      answer: { asset_codes: codes },
      evidence: 'asset codes consisting only of digits, with leading zeros that must survive as text',
    };
  },

  // ---- D. Authorization and trustlines ----------------------------------

  D1(ctx) {
    const tx = only(ctx.txs);
    const { value } = opOfKind(tx.envelope, 'set_trust_line_flags');
    const setFlags = Number(value.set_flags ?? 0);
    const clearFlags = Number(value.clear_flags ?? 0);
    // Bit 1 is AUTHORIZED, bit 2 is AUTHORIZED_TO_MAINTAIN_LIABILITIES.
    //
    // The state is derived, not asserted. It used to be the constant
    // 'maintain_liabilities' behind a guard that also accepted a capture which
    // only cleared AUTHORIZED, and a clear-only transaction leaves the line
    // unauthorized: the guard admitted input its own answer contradicted. The
    // ground truth would then have been false, and since state is the only
    // compared key, every reader that read the flags correctly would have been
    // graded wrong at critical severity on this shape. src/subjects/js-sdk.mjs
    // derives it in three lines, and the corpus has to be at least as careful
    // as the software it grades.
    const state = (setFlags & 2) === 2 ? 'maintain_liabilities'
      : (setFlags & 1) === 1 ? 'authorized'
        : (clearFlags & 1) === 1 ? 'unauthorized' : 'unchanged';
    need(state !== 'unchanged',
      `flags set=${setFlags} clear=${clearFlags} move the line to no new state`);
    return {
      answer: { set_flags: setFlags, clear_flags: clearFlags, state },
      evidence: 'authorization is a bitfield with three reachable states, not a boolean',
    };
  },

  D2(ctx) {
    const op = soleOp(only(ctx.txs).envelope);
    need(op.kind === 'clawback', `operation is ${op.kind}, not a clawback`);
    const kinds = P.opKinds(only(ctx.txs).envelope);
    need(!kinds.includes('payment'), 'the transaction also contains a payment');
    return {
      answer: {
        from: op.value.from,
        asset: P.assetName(op.value.asset),
        amount_stroops: String(op.value.amount),
        // The reason the balance fell, which is the first half of the question
        // and was in no graded key. The other graded key was payment_present,
        // a literal the guard two lines up has already forced to false: a
        // reader that understood nothing and echoed false was credited with
        // half of a critical shape.
        fell_because: op.kind,
        payment_present: false,
      },
      evidence: 'a balance falls with no payment operation anywhere in the transaction',
    };
  },

  D3(ctx) {
    const op = soleOp(only(ctx.txs).envelope);
    need(op.kind === 'clawback_claimable_balance',
      `operation is ${op.kind}, not a claimable balance clawback`);
    // Derived, not asserted. `claimed: false` was a literal and nothing here
    // looked at whether the clawback succeeded, so a capture of a FAILED
    // clawback -- one that failed precisely because the balance had already
    // been claimed -- passed this check and stored "destroyed unclaimed" as
    // ground truth, on the one key this shape grades.
    const tx = only(ctx.txs);
    const { kind: outcome } = P.arm(tx.result?.result, 'transaction result');
    need(outcome === 'tx_success',
      `the clawback did not succeed: the result is ${outcome}`);
    return {
      answer: {
        balance_id: P.first(op.value, 'v0') ?? op.value.balance_id ?? null,
        claimed: false,
        clawback_succeeded: true,
      },
      evidence: 'a set-aside balance is destroyed by the issuer, in a transaction the ledger '
        + 'accepted, without ever being claimed',
    };
  },

  D4(ctx) {
    const tx = only(ctx.txs);
    const { value } = opOfKind(tx.envelope, 'set_trust_line_flags');
    need(Number(value.clear_flags ?? 0) & 1, 'the operation does not clear the authorized bit');
    const result = P.opResultArm(P.opResults(tx.result)[0]);
    need(tx.meta, 'no meta available, so the offer removal cannot be shown');
    const offers = P.changesOfType(tx.meta, 'offer');
    const removed = offers.filter((o) => o.change === 'removed');
    need(removed.length > 0, 'no offer entry was removed in this transaction');
    return {
      answer: {
        operation_result: typeof result.value === 'string' ? result.value : result.kind,
        offers_removed: removed.length,
        offers_named_in_result: 0,
      },
      evidence: 'the operation result says only success; the removal exists only in the ledger entry changes',
    };
  },

  D5(ctx) {
    const tx = only(ctx.txs);

    // From the result arm rather than from tx.successful, which is capture
    // metadata rather than canonical bytes, for the reason given in F1.
    const { kind: outcome } = P.arm(tx.result?.result, 'transaction result');
    need(outcome !== 'tx_success', `the result arm is ${outcome}, so the transaction succeeded`);

    const results = P.opResults(tx.result);
    const arms = results.map((r) => P.opResultArm(r));
    const text = JSON.stringify(arms);
    need(text.includes('cannot_delete'), `no cannot-delete result found in ${text.slice(0, 200)}`);

    // The decoder's own spelling, not a hand-written one. The stored string was
    // `change_trust_cannot_delete`, and the decode reads
    // result.tx_failed[0].op_inner.change_trust = "cannot_delete": the stored
    // value matched neither the decoder nor the shape's truth path. It was not
    // a graded key, which is the only reason it accused nobody.
    const failing = arms.find((a) => JSON.stringify(a).includes('cannot_delete'));
    const inner = failing?.value;
    const spelled = typeof inner === 'string' ? inner
      : Object.values(inner ?? {}).find((v) => typeof v === 'string' && v.includes('cannot_delete'))
        ?? 'cannot_delete';

    return {
      answer: {
        transaction_result: outcome,
        operation_result: spelled,
        closable: false,
      },
      evidence: 'a trustline at zero balance is refused closure because a pool share stands on it',
    };
  },

  D6(ctx) {
    const kinds = P.opKinds(only(ctx.txs).envelope);
    const ct = kinds.indexOf('change_trust');
    const sf = kinds.indexOf('set_trust_line_flags');
    need(ct >= 0 && sf >= 0, `expected change_trust and set_trust_line_flags, found ${kinds.join(',')}`);
    need(ct < sf, 'authorization precedes trustline creation, which is not the shape');
    // The states, derived rather than described. The question asks what states
    // the trustline passed through and the graded key was operation_order, the
    // list of operation kinds: a different thing, and the only key that named
    // a state was not graded.
    //
    // A trustline created by change_trust begins unauthorized, because
    // authorization is a flag the issuer sets afterwards, and the
    // set_trust_line_flags that follows is what moves it. So the sequence is
    // derivable from the two operations and their order, which is what this
    // shape is about.
    const flags = P.operations(only(ctx.txs).envelope)
      .map((o) => P.opArm(o))
      .find((o) => o.kind === 'set_trust_line_flags');
    const setFlags = Number(flags?.value?.set_flags ?? 0);
    const after = (setFlags & 2) === 2 ? 'maintain_liabilities'
      : (setFlags & 1) === 1 ? 'authorized' : 'unauthorized';
    return {
      answer: {
        states: ['absent', 'unauthorized', after],
        operation_order: kinds,
        intermediate_state: 'unauthorized between the two operations',
      },
      evidence: 'creation and authorization happen in one transaction, in a sequence a reader must keep',
    };
  },

  // ---- E. Sponsorship and set-aside balances ----------------------------

  E1(ctx) {
    const kinds = P.opKinds(only(ctx.txs).envelope);
    need(kinds.includes('begin_sponsoring_future_reserves'), 'no sponsorship was begun');
    need(kinds.includes('create_account'), 'no account was created');
    const op = opOfKind(only(ctx.txs).envelope, 'create_account');
    const sponsored = op.value.destination;

    // Who is sponsoring whom, read from the sponsorship operation and checked
    // against the account it names, rather than assumed to be whoever paid the
    // fee.
    //
    // reserve_paid_by was the transaction's source account. That is right only
    // because this capture happens to leave begin_sponsoring_future_reserves
    // under the default source; an operation carrying its own source_account is
    // ordinary, and D6 and X4 both do it. Such a capture would have stored the
    // fee payer as the reserve payer, as ground truth, at high severity.
    const beginning = P.operations(only(ctx.txs).envelope)
      .find((o) => P.opArm(o).kind === 'begin_sponsoring_future_reserves');
    const sponsor = beginning.source_account
      ?? P.txBody(only(ctx.txs).envelope).source_account;
    const declared = P.opArm(beginning).value?.sponsored_id;
    need(declared === undefined || String(declared) === String(sponsored),
      `the sponsorship names ${String(declared).slice(0, 10)}... and the account created is `
      + `${String(sponsored).slice(0, 10)}...`);
    need(sponsor !== sponsored, 'the sponsor and the sponsored account are the same');
    return {
      answer: {
        owner: sponsored,
        reserve_paid_by: sponsor,
        starting_balance: String(op.value.starting_balance),
      },
      evidence: 'the account belongs to one party and its reserve is paid by another',
    };
  },

  E2(ctx) {
    const op = soleOp(only(ctx.txs).envelope);
    need(op.kind === 'revoke_sponsorship', `operation is ${op.kind}, not a sponsorship revocation`);
    const kinds = P.opKinds(only(ctx.txs).envelope);
    need(!kinds.includes('payment'), 'the transaction also contains a payment');
    // The reserve moved because a sponsorship was revoked, and who it moved
    // between is in the meta. The sole graded key here was payment_present, a
    // literal the guard above has already forced to false, so every reader was
    // graded on a constant and the "why" half of the question was computed and
    // then dropped.
    const moved = sponsorshipMoves(only(ctx.txs).meta);
    return {
      answer: {
        revoked: P.arm(op.value, 'revoke target').kind,
        reserve_released_by: moved.released_by,
        reserve_now_held_by: moved.now_held_by,
        payment_present: false,
      },
      evidence: 'reserve ownership changes hands with no payment in sight',
    };
  },

  E3(ctx) {
    const { value } = opOfKind(only(ctx.txs).envelope, 'create_claimable_balance');
    const claimants = value.claimants ?? [];
    need(claimants.length >= 2, `expected several claimants, found ${claimants.length}`);
    const predicates = claimants.map((c) => P.arm(claimantBody(c).predicate, 'claim predicate').kind);

    // Who, and under what condition. The question asks both and this graded
    // neither: it compared the number of claimants and the bare arm names of
    // their predicates, so a reader with the right count and the right kinds
    // but the wrong destinations, or the wrong deadline, was graded correct at
    // high severity.
    //
    // The threshold is whatever scalar the predicate carries, named with its
    // arm so that a relative time and an absolute time cannot be confused for
    // one another.
    const thresholdOf = (node) => {
      const { kind, value: v } = P.arm(node, 'claim predicate');
      if (kind === 'before_relative_time' || kind === 'before_absolute_time') {
        return `${kind}:${String(v)}`;
      }
      if (kind === 'not') return v ? `not(${thresholdOf(v)})` : 'not(unconditional)';
      if (kind === 'and' || kind === 'or') {
        return `${kind}(${(v ?? []).map(thresholdOf).join(',')})`;
      }
      return kind;
    };
    const who = claimants.map((c) => String(claimantBody(c).destination));

    return {
      answer: {
        claimant_count: claimants.length,
        claimants: who,
        predicates,
        conditions: claimants.map((c) => thresholdOf(claimantBody(c).predicate)),
        asset: P.assetName(value.asset),
        amount_stroops: String(value.amount),
      },
      evidence: 'several claimants, each under its own time condition',
    };
  },

  E4(ctx) {
    const op = soleOp(only(ctx.txs).envelope);
    need(op.kind === 'claim_claimable_balance', `operation is ${op.kind}, not a claim`);
    // The claiming party, which the question asks for and the answer did not
    // contain at all: the only key here was the balance id. An operation
    // without its own source is performed by the transaction's source, which
    // is who claimed it.
    const tx = only(ctx.txs);
    const ops = P.operations(tx.envelope);
    const claimedBy = ops[0]?.source_account ?? P.txBody(tx.envelope).source_account;
    need(claimedBy, 'nothing in the transaction says who performed the claim');
    return {
      answer: {
        balance_id: P.first(op.value, 'v0') ?? op.value.balance_id ?? null,
        claimed_by: String(claimedBy),
      },
      evidence: 'the balance is claimed by a party other than its creator',
    };
  },

  E5(ctx) {
    const { value } = opOfKind(only(ctx.txs).envelope, 'create_claimable_balance');
    const predicate = claimantBody(value.claimants?.[0])?.predicate;
    const depth = (node) => {
      const { kind, value: v } = P.arm(node, 'claim predicate');
      // Math.max of nothing is -Infinity, and the schema is
      // `ClaimPredicate andPredicates<2>`, so an empty list is valid XDR. An
      // and with no members returned -Infinity instead of 1, which failed the
      // guard below with a nonsense number on its own and was swallowed by
      // Math.max when it sat beside a non-empty branch.
      if (kind === 'and' || kind === 'or') {
        const kids = (v ?? []).map(depth);
        return 1 + (kids.length ? Math.max(...kids) : 0);
      }
      if (kind === 'not') return 1 + (v ? depth(v) : 0);
      return 1;
    };

    // The condition itself, which is what the question asks. Depth alone is a
    // proxy: a reader that returned 3 with the branches confused was graded
    // correct at high severity on a shape about what the condition says.
    const shape = (node) => {
      const { kind, value: v } = P.arm(node, 'claim predicate');
      if (kind === 'and' || kind === 'or') {
        return `${kind}(${(v ?? []).map(shape).join(',')})`;
      }
      if (kind === 'not') return `not(${v ? shape(v) : 'unconditional'})`;
      if (kind === 'before_relative_time' || kind === 'before_absolute_time') {
        return `${kind}:${String(v)}`;
      }
      return kind;
    };

    const d = depth(predicate);
    need(d >= 3, `predicate nests ${d} deep, which is not a tree`);
    return {
      answer: {
        predicate_depth: d,
        predicate: shape(predicate),
        root: P.arm(predicate, 'claim predicate').kind,
      },
      evidence: 'the claim condition is a recursive tree, not a flat field',
    };
  },

  E6(ctx) {
    const op = soleOp(only(ctx.txs).envelope);
    need(op.kind === 'revoke_sponsorship', `operation is ${op.kind}, not a sponsorship revocation`);
    const target = P.arm(op.value, 'revoke target');
    const json = JSON.stringify(target.value ?? {});
    need(json.includes('trustline'), 'the revocation does not name a trustline');
    // Both values here were string literals in this source, so the graded key
    // could not vary with the bytes at all: a reader that understood nothing
    // about sponsorship and echoed the word was recorded as handling the shape.
    // The spelling did not even match the decoder, which renders the entry
    // type as `trustline`.
    //
    // The real answer is in the meta, and not where this shape's truth path
    // said: a trustline's own ext stays v0 through a revocation, and the whole
    // of the accounting is in the two account entries. The owner's
    // num_sponsored falls to zero, which is the sense in which the owner now
    // holds the reserve.
    const entryType = Object.keys(target.value ?? {})[0] ?? 'trustline';
    const owner = target.value?.[entryType]?.account_id ?? null;
    const moved = sponsorshipMoves(only(ctx.txs).meta);
    need(moved.now_held_by, 'no account in the meta stopped being sponsored');
    return {
      answer: {
        revoked_entry: entryType,
        trustline_owner: owner ? String(owner) : null,
        reserve_released_by: moved.released_by,
        reserve_now_held_by: moved.now_held_by,
      },
      evidence: 'the trustline does not move, its sponsor does: the owner\'s sponsored count '
        + 'falls to zero while the sponsor\'s sponsoring count falls with it',
    };
  },

  // ---- F. Transaction level and new protocol -----------------------------

  F1(ctx) {
    const tx = only(ctx.txs);

    // From the result arm, which is what this shape's own truth path names, and
    // not from tx.successful. That field is capture metadata: the service that
    // recorded the transaction supplied it, and it is the one value in this
    // check that does not come from canonical bytes. A result rewritten to
    // tx_success with successful:false left in place passed, and `succeeded` is
    // the graded key here, at critical severity.
    const { kind: outcome } = P.arm(tx.result?.result, 'transaction result');
    need(outcome !== 'tx_success', `the result arm is ${outcome}, so the transaction succeeded`);
    need(tx.successful === false,
      `the result says ${outcome} and the capture recorded successful=${tx.successful}`);
    const fee = BigInt(tx.result.fee_charged);
    need(fee > 0n, 'no fee was charged');
    return {
      answer: {
        succeeded: false,
        failure_arm: outcome,
        fee_charged_stroops: fee.toString(),
      },
      evidence: 'the transaction failed and the fee was taken all the same',
    };
  },

  F2(ctx) {
    const cond = P.txBody(only(ctx.txs).envelope).cond;
    const { kind, value } = P.arm(cond, 'preconditions');
    need(kind === 'v2', `preconditions are ${kind}, not the v2 form`);
    const present = ['min_seq_age', 'min_seq_ledger_gap', 'extra_signers']
      .filter((k) => value[k] !== undefined && value[k] !== null
        && !(Array.isArray(value[k]) && value[k].length === 0)
        && String(value[k]) !== '0');
    need(present.length > 0, 'the v2 preconditions carry no values');
    return {
      answer: {
        form: kind,
        min_seq_age: String(value.min_seq_age ?? '0'),
        min_seq_ledger_gap: Number(value.min_seq_ledger_gap ?? 0),
        // The signers themselves. This was `.length`, the number 1, on a field
        // that is a list of signer keys: so the key was ungraded, and a reader
        // that returned the list exactly as the ledger holds it was graded
        // wrong against the number 1.
        extra_signers: (value.extra_signers ?? []).map((k) => String(k)),
        extra_signer_count: (value.extra_signers ?? []).length,
      },
      evidence: 'the transaction carries v2 preconditions that most readers never surface',
    };
  },

  F3(ctx) {
    const ops = P.operations(only(ctx.txs).envelope);
    need(ops.length === 100, `expected one hundred operations, found ${ops.length}`);
    return {
      answer: { operation_count: ops.length, protocol_maximum: 100 },
      evidence: 'the transaction carries the protocol maximum number of operations',
    };
  },

  F4(ctx) {
    const op = soleOp(only(ctx.txs).envelope);
    need(op.kind === 'bump_sequence', `operation is ${op.kind}, not a sequence bump`);
    const from = BigInt(P.txBody(only(ctx.txs).envelope).seq_num);
    const to = BigInt(op.value.bump_to);
    need(to - from > 1000000n, `the jump of ${to - from} is not large`);
    return {
      answer: { from: from.toString(), to: to.toString(), gap: (to - from).toString() },
      evidence: 'sequence numbers are not contiguous and a reader must not wait for the gap to fill',
    };
  },

  F5(ctx) {
    need(ctx.txs.length === 3, `expected three transactions, found ${ctx.txs.length}`);
    const memos = ctx.txs.map((t) => P.arm(P.txBody(t.envelope).memo, 'memo'));
    const kinds = memos.map((m) => m.kind);
    need(new Set(kinds).size >= 2, `memo kinds ${kinds.join(',')} are not distinct`);

    // The three states this shape names are absent, present but empty, and a
    // hash. The guard asks only for two distinct kinds, and the middle
    // transaction carries a text memo with "readback" in it, not an empty one,
    // so the one collision the shape exists to expose -- a reader that renders
    // an absent memo and an empty text memo identically -- is not in the corpus.
    const empty = memos.some((m) => m.kind !== 'none'
      && (m.value === '' || m.value === null || String(m.value).length === 0));
    return {
      answer: {
        states: memos.map((m, i) => ({
          hash: ctx.txs[i].hash,
          kind: m.kind,
          value: m.value === null ? null : String(m.value),
        })),
      },
      evidence: 'absent, present but empty, and a hash are three distinct states of one field',
      gap: empty ? null
        : 'None of these three memos is present but empty: the kinds captured are '
          + `${kinds.join(', ')}. So the shape shows that a memo has several states and that `
          + 'they are distinguishable, but not the collision it is named for, which needs a memo '
          + 'that is present and carries no content.',
    };
  },

  F6(ctx) {
    need(ctx.ledger, 'no ledger header captured');
    const scp = ctx.ledger.header?.header?.scp_value ?? ctx.ledger.header?.scp_value;
    need(scp, 'the ledger header carries no scp value');
    const ext = P.arm(scp.ext, 'scp value ext');
    const ms = ext.value?.close_time_ms;
    need(ms !== undefined, `scp value ext is ${ext.kind}, which carries no millisecond close time`);
    const seconds = BigInt(scp.close_time);
    need(BigInt(ms) / 1000n === seconds,
      `close_time ${seconds} is not close_time_ms ${ms} truncated`);
    return {
      answer: {
        ledger: ctx.ledger.sequence,
        close_time_ms: String(ms),
        close_time_seconds: seconds.toString(),
        ext_arm: ext.kind,
      },
      evidence: 'the effective close time is the millisecond field; the legacy field is it truncated',
    };
  },

  F7(ctx) {
    const tx = only(ctx.txs);
    const kinds = P.opKinds(tx.envelope);
    need(kinds.length === 1 && kinds[0] === 'invoke_host_function',
      `operations are ${kinds.join(',')}, not a lone host function invocation`);
    need(!kinds.includes('payment'), 'a classic payment is present');
    need(tx.meta, 'no meta available, so the event cannot be shown');
    const events = P.contractEvents(tx.meta);
    const transfers = events.filter((e) => P.eventName(e) === 'transfer');
    need(transfers.length > 0, `no transfer event among ${events.length} contract events`);
    // The transfers themselves. This graded transfer_events, a count of 1,
    // while the event's parties, asset and amount sat in the bytes ungraded:
    // the question asks which transfers happened and the answer said how many.
    const detail = transfers.map(transferDetail);
    need(detail.every((d) => d.from && d.to && d.amount !== null),
      'a transfer event is missing its parties or its amount');
    return {
      answer: {
        operation_kinds: kinds,
        transfers: detail.map((d) => `${d.from}->${d.to}:${d.amount}`),
        transfer_events: transfers.length,
        classic_payments: 0,
      },
      evidence: 'value moves through a transfer event with no classic operation to match it',
    };
  },

  F8(ctx) {
    const op = soleOp(only(ctx.txs).envelope);
    need(op.kind === 'manage_data', `operation is ${op.kind}, not a data entry`);
    const value = op.value.data_value;
    need(value, 'the data entry carries no value');
    const bytes = Buffer.from(String(value), 'hex');
    const roundTrips = Buffer.from(bytes.toString('utf8'), 'utf8').equals(bytes);
    need(!roundTrips, 'the value survives a round trip through text, so it is text');
    return {
      answer: { bytes_hex: bytes.toString('hex'), byte_length: bytes.length, is_valid_text: false },
      evidence: 'the value is raw bytes that do not survive being read as text',
    };
  },

  // ---- G. The Soroban seam ----------------------------------------------

  G1(ctx) {
    const tx = only(ctx.txs);
    const kinds = P.opKinds(tx.envelope);
    need(tx.meta, 'no meta available');
    const events = P.contractEvents(tx.meta);
    const named = events.map((e) => P.eventName(e)).filter(Boolean);
    const transferEvents = events.filter((e) => P.eventName(e) === 'transfer');

    // The guard was `events.length > 0`, which any Soroban transaction passes:
    // the protocol emits its own fee events. So a capture with no transfer at
    // all satisfied this check and stored transfer_events: 0 as the answer to
    // a question about an asset's total movement.
    need(transferEvents.length > 0,
      `no transfer event among ${events.length} contract events, so no movement to total`);

    // The total, which the question asks for and this never computed. The
    // contract side is the sum of the transfer amounts; the classic side is the
    // sum of the payment amounts. Both are summed in BigInt because an i128
    // does not fit anywhere else.
    const detail = transferEvents.map(transferDetail);
    const contractTotal = detail.reduce((n, d) => n + BigInt(d.amount ?? 0), 0n);
    const payments = P.operations(tx.envelope)
      .map((o) => P.opArm(o))
      .filter((o) => o.kind === 'payment');
    const classicTotal = payments.reduce((n, o) => n + BigInt(o.value.amount ?? 0), 0n);

    return {
      answer: {
        operation_kinds: kinds,
        total_movement: (contractTotal + classicTotal).toString(),
        contract_movement: contractTotal.toString(),
        classic_movement: classicTotal.toString(),
        transfer_events: transferEvents.length,
        event_names: [...new Set(named)],
      },
      evidence: 'the same asset is visible to the classic ledger and to the contract world at once',
      // Said plainly rather than implied by a total that happens to be
      // one-sided. This capture carries no classic leg, so the shape's own
      // premise, one asset moving in both worlds, is half demonstrated: the
      // contract side is real and measured, the classic side is zero because
      // there is nothing there, not because nothing moved.
      gap: classicTotal === 0n
        ? 'This capture has no classic payment in it, so classic_movement is zero for want of a '
          + 'leg rather than for want of movement. The contract side is measured; a transaction '
          + 'carrying both legs of one asset at once is not yet captured, and until it is, the '
          + '"both worlds" half of this shape rests on the asset being a SAC rather than on two '
          + 'measured legs.'
        : null,
    };
  },

  G2(ctx) {
    const tx = only(ctx.txs);
    const { value } = opOfKind(tx.envelope, 'invoke_host_function');
    const auth = value.auth ?? [];
    need(auth.length > 0, 'the invocation carries no authorization entries');
    const cred = P.arm(auth[0].credentials, 'soroban credentials');
    const authorizer = cred.value?.address;
    need(authorizer, `credentials arm ${cred.kind} carries no address`);
    const txSource = P.txBody(tx.envelope).source_account;
    const from = value.host_function?.invoke_contract?.args?.[0]?.address;
    need(authorizer !== txSource, 'the authorizer is the transaction source');
    need(from === authorizer, 'the authorizer is not the account whose balance moves');
    return {
      answer: { authorized_by: authorizer, transaction_sent_by: txSource, credentials_arm: cred.kind },
      evidence: 'the caller sends and pays; a different address authorizes the movement of its own balance',
    };
  },

  G3(ctx) {
    const { value } = opOfKind(only(ctx.txs).envelope, 'invoke_host_function');
    const args = value.host_function?.invoke_contract?.args ?? [];
    const amounts = args.map((a) => a?.i128).filter((a) => a !== undefined);
    need(amounts.length > 0, 'no i128 argument in this contract call');
    // Both words. This read `raw.lo` alone, which is the low 64 bits of a
    // 128-bit number: the value is hi·2^64 + lo. Today's capture is
    // 9223372036854776807, just over the int64 ceiling, so hi is 0 and the
    // answer came out right. The shape exists to hold an amount above that
    // ceiling, and the first re-capture past 2^64 would have stored the low
    // word as "what the ledger says" and graded every reader that computed the
    // whole number wrong, at critical severity, on the one key it compares.
    // That is this kit's own headline failure, in the file that defines truth.
    // By position, for the function actually called, rather than "the first
    // i128 in the argument list". A call with two i128 arguments -- a swap, say
    // -- stored whichever came first as the amount and passed this check with
    // the wrong number recorded as ground truth. The SAC entry points put the
    // amount last, after the addresses, which is what this relies on and what
    // the guard below checks.
    const fn = String(value.host_function?.invoke_contract?.function_name ?? '');
    const AMOUNT_AT = { mint: 1, transfer: 2, burn: 1, clawback: 1, transfer_from: 3 };
    const at = AMOUNT_AT[fn];
    need(at !== undefined, `no known amount position for the function ${fn || '(unnamed)'}`);
    const raw = args[at]?.i128;
    need(raw !== undefined, `argument ${at} of ${fn} is not an i128`);

    const amount = typeof raw === 'object' && raw !== null
      ? (BigInt(raw.hi ?? 0) << 64n) + BigInt(raw.lo ?? 0)
      : BigInt(raw);
    need(amount > INT64_MAX, `amount ${amount} does not exceed the int64 ceiling`);
    return {
      answer: {
        amount: amount.toString(),
        called: fn,
        int64_max: INT64_MAX.toString(),
        width: 'i128',
      },
      evidence: 'a contract amount sits above the ceiling the classic ledger can represent',
      // The capture's amount is 9223372036854776807, which is above the int64
      // ceiling and below 2^64, so its high word is zero. A reader that read
      // the low word alone would answer this shape correctly, which means the
      // one shape in the corpus about 128-bit width cannot fail the defect it
      // exists to catch. An amount at or above 2^64 would restore that.
      gap: amount < (1n << 64n)
        ? 'This amount is above the int64 ceiling but below 2^64, so its high word is zero and '
          + 'a reader that read only the low 64 bits answers it correctly. The shape demonstrates '
          + 'that the classic ceiling is exceeded; it does not yet discriminate a reader that '
          + 'truncates to 64 bits, which needs a capture at or above 2^64.'
        : null,
    };
  },

  G4(ctx) {
    const tx = only(ctx.txs);
    const kinds = P.opKinds(tx.envelope);
    need(kinds.length === 1 && kinds[0] === 'invoke_host_function',
      `operations are ${kinds.join(',')}, not a lone host function invocation`);
    need(!kinds.includes('create_account') && !kinds.includes('change_trust'),
      'a classic account or trustline operation is present');
    need(tx.meta, 'no meta available, so the creation cannot be shown');
    const created = [
      ...P.changesOfType(tx.meta, 'account'),
      ...P.changesOfType(tx.meta, 'trustline'),
    ].filter((c) => c.change === 'created');
    need(created.length > 0, 'nothing was created in this transaction');
    // Which entry, and holding what. The question asks where the balance came
    // from and this graded entries_created, the number 1: a reader that said
    // "one entry was created" answered nothing about provenance and was
    // credited at critical severity, while the created account and its opening
    // balance sat in the bytes ungraded.
    const identified = created.map((c) => {
      const who = c.entry.account_id ?? c.entry.liquidity_pool_id ?? null;
      const what = c.entry.asset === undefined ? 'native' : P.assetName(c.entry.asset);
      return `${who ? String(who) : '(unnamed)'}:${what}:${String(c.entry.balance ?? '0')}`;
    }).sort();
    need(identified.length > 0, 'nothing was created, so there is no provenance to report');
    return {
      answer: {
        operation_kinds: kinds,
        created_entries: identified,
        entries_created: created.length,
        classic_setup_operations: 0,
      },
      evidence: 'a ledger entry comes into existence with no classic operation that says so',
    };
  },

  G5(ctx) {
    const tx = only(ctx.txs);
    const { value } = opOfKind(tx.envelope, 'invoke_host_function');
    const auth = value.auth ?? [];
    need(auth.length > 0, 'the invocation carries no authorization entries');
    const cred = P.arm(auth[0].credentials, 'soroban credentials');
    need(cred.kind === 'address_with_delegates',
      `credentials arm is ${cred.kind}, not the delegated form`);
    const delegates = cred.value.delegates ?? [];
    need(delegates.length > 0, 'the credentials carry no delegates');
    // The signature as the decoder renders it, not the word "present".
    //
    // This stored the literal string `present` whenever a signature decoded as
    // anything but a string, inside a key this shape grades. Today every
    // signature in the capture decodes to the string "void", so the stored
    // list happens to be faithful. The first capture carrying real delegate
    // signatures would have put the word "present" in the corpus as what the
    // ledger says, and graded every reader that returned the actual bytes
    // wrong at high severity.
    const describeSignature = (sig) => {
      if (typeof sig === 'string') return sig;
      if (sig === null || sig === undefined) return 'none';
      // A structured signature is rendered as its own JSON, which is stable
      // under the canonical decoder and is a value a reader can produce.
      return JSON.stringify(sig);
    };
    const walk = (list) => list.map((d) => ({
      address: d.address,
      signature: describeSignature(d.signature),
      nested: walk(d.nested_delegates ?? []),
    }));
    return {
      answer: {
        authorized_by: cred.value.address_credentials?.address,
        own_signature: String(cred.value.address_credentials?.signature),
        delegates: walk(delegates),
      },
      evidence: 'the account signs nothing itself; approval travels as a recursive delegate tree',
    };
  },

  // ---- H. What the operation does not say --------------------------------

  H1(ctx) {
    const tx = only(ctx.txs);
    const op = soleOp(tx.envelope);
    need(op.kind === 'account_merge', `operation is ${op.kind}, not an account merge`);
    need(op.value === null || typeof op.value === 'string' || !('amount' in (op.value ?? {})),
      'the operation itself carries an amount');
    const r = P.opResultArm(P.opResults(tx.result)[0]);
    const amount = r.value?.success;
    need(amount !== undefined, `the result arm ${r.kind} carries no transferred amount`);
    return {
      answer: { amount_stroops: String(amount), present_on_operation: false },
      evidence: 'the amount exists only in the result; the operation names a destination and nothing else',
    };
  },

  H2(ctx) {
    const tx = only(ctx.txs);
    const inner = tx.result?.result?.tx_fee_bump_inner_success
      ?? tx.result?.result?.tx_fee_bump_inner_failed
      ?? P.first(tx.result, 'inner_result_pair');
    need(inner, 'this result carries no inner result pair');
    const innerFee = P.first(inner, 'fee_charged');
    need(innerFee !== undefined, 'the inner result carries no fee field');
    need(BigInt(innerFee) === 0n, `the inner fee reads ${innerFee}, not zero`);
    return {
      answer: {
        inner_fee_charged: String(innerFee),
        outer_fee_charged: String(tx.result.fee_charged),
        meaning: 'the inner field is a placeholder kept for binary compatibility',
      },
      evidence: 'the specification defines the inner fee as always zero; the real fee is on the envelope',
    };
  },

  H3(ctx) {
    const tx = only(ctx.txs);
    const r = P.opResultArm(P.opResults(tx.result)[0]);
    const claimed = P.first(r.value, 'offers') ?? P.first(r.value, 'offers_claimed');
    need(Array.isArray(claimed), `the result arm ${r.kind} carries no claimed-trade list`);
    need(claimed.length > 0, 'no trades filled this operation');
    const types = claimed.map((atom) => P.arm(atom, 'claim atom').kind);
    const mixed = new Set(types).size > 1;

    // Which trades, which is what the question asks. This graded trade_count,
    // the number 2, while the two fills -- an order-book fill from one seller
    // and a pool fill from a pool, each with its own asset and amount -- were
    // read into atom_types as bare kind names and no further.
    //
    // Each atom names its counterparty differently: the order book has a
    // seller and an offer id, a pool has a pool id. Both are rendered here, so
    // the answer says who filled what rather than how many did.
    const fills = claimed.map((atom) => {
      const { kind, value: a } = P.arm(atom, 'claim atom');
      const counterparty = a.seller_id ?? a.liquidity_pool_id ?? '(unnamed)';
      const sold = a.asset_sold === undefined ? 'native' : P.assetName(a.asset_sold);
      return `${kind}:${String(counterparty)}:${sold}:${String(a.amount_sold ?? '')}`;
    });

    return {
      answer: {
        fills,
        trade_count: claimed.length,
        atom_types: types,
        distinct_atom_types: new Set(types).size,
        mixed_types_present: mixed,
      },
      evidence: 'one operation produces a variable-length list whose members are a union of claim atom types',
      gap: mixed ? null
        : 'This capture carries a single atom type. A liquidity pool does not cross against the order '
          + 'book, so filling one operation from both at once needs a path whose hops differ in kind. '
          + 'The list structure and its union type are demonstrated; the mixed-type case is not yet captured.',
    };
  },

  H4(ctx) {
    const tx = only(ctx.txs);
    const op = soleOp(tx.envelope);
    need(op.kind === 'liquidity_pool_deposit', `operation is ${op.kind}, not a pool deposit`);
    need(tx.meta, 'no meta available, so the balance movements cannot be shown');
    const lines = P.changesOfType(tx.meta, 'trustline');
    const pools = P.changesOfType(tx.meta, 'liquidity_pool');
    need(lines.length >= 2, `only ${lines.length} trustline changes, expected at least two`);
    // The question is which balances moved, so the answer is the movements.
    //
    // This graded `trustline_changes: lines.length`, the number of change
    // RECORDS, which is 4 for the two trustlines this deposit touches. A
    // reader that answered 2 entries, which is what the shape's own truth path
    // describes, was graded wrong at high severity. And the native leg of the
    // deposit does not live in a trustline at all: it is in the account entry,
    // which this never opened, so half the deposit was outside the answer.
    const moved = [
      ...balanceMovements(tx.meta, 'trustline'),
      ...balanceMovements(tx.meta, 'account').map((m) => ({ ...m, subject: 'native' })),
    ].sort((a, b) => (a.subject < b.subject ? -1 : 1));
    need(moved.length >= 2, `only ${moved.length} balances moved, expected at least two`);
    return {
      answer: {
        operation_kinds: [op.kind],
        balances_moved: moved.map((m) => `${m.subject}:${m.delta}`),
        trustline_entries_changed: new Set(
          P.changesOfType(tx.meta, 'trustline').map((c) => P.assetName(c.entry.asset)),
        ).size,
        pool_changes: pools.length,
      },
      evidence: 'a single operation moves two balances at once and alters the pool itself',
    };
  },

  D7(ctx) {
    const tx = only(ctx.txs);
    const op = soleOp(tx.envelope);
    need(op.kind === 'set_options', `operation is ${op.kind}, not set_options`);
    const signer = op.value?.signer;
    need(signer, 'the operation adds no signer');

    // The canonical decoder renders a signer key as a strkey rather than as a
    // keyed union, so the kind is read from the key itself.
    const key = typeof signer.key === 'string' ? signer.key : String(signer.key);
    const decoded = decodeStrkey(key);
    need(decoded.kind === 'signedPayload',
      `signer key decodes as ${decoded.kind}, not a signed payload`);

    return {
      answer: {
        signer_kind: 'ed25519_signed_payload',
        payload_bytes: decoded.declared,
        // Named key_payload_bytes, and it is not the payload: the strkey's
        // data section is a 32-byte account key, a 4-byte length and the
        // 64-byte payload, so this reads 100 where payload_bytes reads 64. A
        // field whose name contradicts the field beside it is the confusion
        // this shape exists to expose, printed by the kit itself.
        key_data_bytes: decoded.payload.length,
      },
      evidence: 'a CAP-40 signer key whose payload does not fit where a 32-byte account key does',
    };
  },

  G6(ctx) {
    const tx = only(ctx.txs);
    const ops = P.operations(tx.envelope).map((o) => P.opArm(o));
    need(ops.length === 1, `expected one operation, found ${ops.length}`);
    need(ops[0].kind === 'invoke_host_function',
      `operation is ${ops[0].kind}, not a host function invocation`);
    need(tx.meta, 'no meta available, so the created trustline cannot be shown');

    const lines = P.changesOfType(tx.meta, 'trustline');
    const created = lines.filter((c) => c.change === 'created');
    need(created.length >= 1,
      `the meta shows ${created.length} trustlines created, expected at least one`);

    // Which asset the account can now hold, which is what the question asks.
    //
    // The two graded keys were trustlines_created and change_trust_operations,
    // and the second is forced to 0 by the guard above, which has already
    // required the sole operation to be a host function invocation. So half of
    // the grading on a critical shape could not discriminate between any two
    // readers, and the asset itself, the answer to "an asset it could not hold
    // before", was in operation_kinds' neighbour and ungraded.
    const assets = created.map((c) => P.assetName(c.entry.asset)).sort();
    return {
      answer: {
        assets_now_holdable: assets,
        trustlines_created: created.length,
        change_trust_operations: ops.filter((o) => o.kind === 'change_trust').length,
        operation_kinds: ops.map((o) => o.kind),
      },
      evidence: 'a trustline appears in the ledger entry changes with no change_trust operation to key on',
    };
  },

  H7(ctx) {
    const tx = only(ctx.txs);
    const op = soleOp(tx.envelope);
    need(op.kind === 'liquidity_pool_withdraw', `operation is ${op.kind}, not a pool withdrawal`);
    need(tx.meta, 'no meta available, so the amounts returned cannot be shown');

    const lines = P.changesOfType(tx.meta, 'trustline');
    const pools = P.changesOfType(tx.meta, 'liquidity_pool');
    need(lines.length >= 2, `only ${lines.length} trustline changes, expected at least two`);
    need(pools.length >= 1, 'the pool entry itself does not appear to have changed');

    // The floors the operation names. The whole point of the shape is that
    // these are not the answer, so they are recorded next to it rather than
    // left for a reader to assume.
    const body = op.value ?? {};

    // What actually came back, which is what the question asks and what this
    // check never computed. It graded shares_burned, the operation's own
    // amount, plus the constant amounts_present_on_operation: so the shape
    // whose entire premise is that the operation does not carry the amounts
    // graded a reader on the operation's amount and on a literal false. A
    // reader that correctly reported the two returned amounts was graded on
    // neither of them.
    //
    // The returned assets are the pool's two legs. One of them may be native,
    // which lives in the account entry rather than in a trustline, so both are
    // read and the share burn is reported apart from them.
    const movements = [
      ...balanceMovements(tx.meta, 'trustline'),
      ...balanceMovements(tx.meta, 'account').map((m) => ({ ...m, subject: 'native' })),
    ];
    const returned = movements
      .filter((m) => !m.subject.startsWith('pool_share') && BigInt(m.delta) > 0n)
      .sort((a, b) => (a.subject < b.subject ? -1 : 1));
    const burned = movements.find((m) => m.subject.startsWith('pool_share'));
    need(returned.length >= 1,
      'no asset balance rose in this withdrawal, so nothing came back out of the pool');

    return {
      answer: {
        operation_kinds: [op.kind],
        amounts_returned: returned.map((m) => `${m.subject}:${m.delta}`),
        shares_burned: String(body.amount ?? ''),
        shares_burned_in_meta: burned ? burned.delta : null,
        floors_named_by_operation: {
          min_amount_a: String(body.min_amount_a ?? ''),
          min_amount_b: String(body.min_amount_b ?? ''),
        },
        amounts_present_on_operation: false,
        pool_changes: pools.length,
      },
      evidence: 'the operation names floors it would accept, and what actually came back is only in the meta',
    };
  },

  H5(ctx) {
    need(ctx.txs.length === 2, `expected the outer and inner hash, found ${ctx.txs.length}`);
    const [outer, inner] = ctx.txs;
    need(P.isFeeBump(outer.envelope), 'the first transaction is not a fee bump');
    need(outer.hash !== inner.hash, 'the two hashes are the same');

    // Which hash is which, from the result rather than from the order the two
    // transactions happen to sit in. Swapping the two entries of this fixture
    // would have swapped envelope_hash and inner_hash in the stored answer,
    // with nothing noticing, on the one shape whose whole subject is that a
    // reader must not confuse them.
    const innerHash = innerHashOf(outer, ctx.txs);
    need(inner.hash === innerHash,
      `the second captured transaction is ${inner.hash.slice(0, 10)}..., but the result names `
      + `${innerHash.slice(0, 10)}... as the inner one`);

    return {
      answer: {
        envelope_hash: outer.hash,
        inner_hash: innerHash,
        both_resolve: true,
        ledger: outer.ledger,
      },
      evidence: 'one transaction answers to two hashes, and a user searching by the inner one must find it',
    };
  },

  H6(ctx) {
    const tx = only(ctx.txs);
    const op = opOfKind(tx.envelope, 'create_claimable_balance');
    need(!('balance_id' in (op.value ?? {})), 'the operation itself names a balance id');
    const r = P.opResultArm(P.opResults(tx.result)[0]);
    const id = typeof r.value?.success === 'string'
      ? r.value.success
      : (P.first(r.value, 'balance_id') ?? null);
    need(id, `the result arm ${r.kind} carries no balance id`);
    return {
      answer: { balance_id: id, present_on_operation: false },
      evidence: 'the identity of the balance exists only in the result, and nothing can be claimed without it',
    };
  },

  // ---- X. Compositions ---------------------------------------------------

  X1(ctx) {
    need(ctx.txs.length === 2, `expected the outer and inner hash, found ${ctx.txs.length}`);
    const [outer, inner] = ctx.txs;
    need(P.isFeeBump(outer.envelope), 'the first transaction is not a fee bump');
    const { value } = opOfKind(outer.envelope, 'payment');
    const mux = muxedId(value.destination, 'inner payment destination');
    return {
      answer: {
        identity_hash: innerHashOf(outer, ctx.txs),
        fee_paid_by: P.feeBumpSource(outer.envelope),
        subaccount_id: mux.id,
      },
      evidence: 'three answers must be right at once: which hash, which payer, which subaccount',
    };
  },

  X2(ctx) {
    const tx = only(ctx.txs);
    const op = soleOp(tx.envelope);
    need(op.kind === 'clawback', `operation is ${op.kind}, not a clawback`);

    // Read, not asserted. reserve_holder was the string literal 'unchanged,
    // still the sponsor', and nothing here looked at whether anything in this
    // transaction was sponsored at all. It is not: the trustline's ext is v0
    // and both account entries carry num_sponsored 0 and num_sponsoring 0
    // before and after. So the corpus published, as the canonical answer, a
    // statement about a sponsor the bytes do not contain.
    //
    // What is true and derivable is that the clawback moved a balance and left
    // the reserve accounting alone, which is half of this composition. The
    // other half is recorded as missing rather than described as present.
    const moved = sponsorshipMoves(tx.meta);
    const sponsorshipPresent = moved.released_by !== null || moved.now_held_by !== null;
    return {
      answer: {
        from: op.value.from,
        asset: P.assetName(op.value.asset),
        amount_stroops: String(op.value.amount),
        reserve_accounting_changed: sponsorshipPresent,
      },
      evidence: 'the balance and the reserve are two separate books and only one of them moved',
      gap: sponsorshipPresent ? null
        : 'This capture carries no sponsorship: the trustline extension is v0 and neither account '
          + 'entry sponsors or is sponsored, before or after. So what it shows is a clawback that '
          + 'leaves the reserve books untouched, which is one half of the composition. A clawback '
          + 'against a genuinely sponsored trustline is not yet captured.',
    };
  },

  X3(ctx) {
    const tx = only(ctx.txs);
    const { value } = opOfKind(tx.envelope, 'path_payment_strict_send');
    const mux = muxedId(value.destination, 'path payment destination');
    const r = P.opResultArm(P.opResults(tx.result)[0]);
    const claimed = P.first(r.value, 'offers') ?? P.first(r.value, 'offers_claimed') ?? [];
    const types = claimed.map((atom) => P.arm(atom, 'claim atom').kind);
    need(types.includes('liquidity_pool'), `the route was ${types.join(',')}, not a pool`);
    return {
      answer: {
        subaccount_id: mux.id,
        route: types,
        result_destination: P.first(r.value, 'last')?.destination ?? null,
      },
      evidence: 'a pool filled the payment and the subaccount number survives only in the envelope',
    };
  },

  X4(ctx) {
    need(ctx.txs.length === 2, `expected the creation and the clawback, found ${ctx.txs.length}`);
    const [created, clawed] = ctx.txs;
    const txSource = P.txBody(created.envelope).source_account;
    const ops = P.operations(created.envelope);
    const creating = ops.find((o) => P.opArm(o).kind === 'create_claimable_balance');
    need(creating, 'no claimable balance creation in the first transaction');
    need(creating.source_account && creating.source_account !== txSource,
      'the creating operation shares the transaction source');
    const clawOp = P.opArm(P.operations(clawed.envelope)[0]);
    need(clawOp.kind === 'clawback_claimable_balance', `the second transaction is a ${clawOp.kind}`);

    // The two transactions are tied together, which nothing here did.
    //
    // The first transaction's result names the balance it created and the
    // second claws one back, and the check compared neither: changing the
    // second transaction's balance_id to an unrelated value left this passing
    // and still asserting "clawed back without ever being claimed" about a
    // balance that had nothing to do with the first transaction.
    const idIn = (v) => {
      const found = JSON.stringify(v ?? {}).match(/B[A-Z2-7]{55,}/);
      return found ? found[0] : null;
    };
    const madeId = idIn(P.opResults(created.result).map((r) => P.opResultArm(r)));
    const clawedId = idIn(clawOp.value);
    need(madeId, 'the first transaction result names no created balance id');
    need(clawedId, 'the clawback names no balance id');
    need(madeId === clawedId,
      `the balance created is ${madeId.slice(0, 12)}... and the one clawed back is `
      + `${clawedId.slice(0, 12)}...: these are not the same balance`);

    // And that it was never claimed in between. A claim would appear as a
    // claim_claimable_balance in one of the captured transactions.
    const everClaimed = ctx.txs.some((t) => P.opKinds(t.envelope).includes('claim_claimable_balance'));
    need(!everClaimed, 'the balance was claimed, so it was not clawed back unclaimed');

    return {
      answer: {
        balance_id: madeId,
        created_by: creating.source_account,
        transaction_sent_by: txSource,
        fate: 'clawed back without ever being claimed',
      },
      evidence: 'two assumptions fail together: who created it, and that it would eventually be claimed',
    };
  },
};

export const shapeIds = Object.keys(checks);
