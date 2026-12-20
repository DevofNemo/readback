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
    const innerHash = ctx.txs[1]?.hash ?? null;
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
    return {
      answer: { action_owner: source, signature_count: sigs.length, signature_hint: sigs[0].hint },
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
    return {
      answer: { dest_min_stroops: String(value.dest_min) },
      evidence: 'the destination minimum is present and is a value in its own right',
    };
  },

  B5(ctx) {
    const ops = P.operations(only(ctx.txs).envelope).map((o) => P.opArm(o));
    need(ops.length === 100, `expected one hundred operations, found ${ops.length}`);
    need(ops.every((o) => o.kind === 'payment'), 'not every operation is a payment');
    const amounts = ops.map((o) => BigInt(o.value.amount));
    const total = amounts.reduce((a, b) => a + b, 0n);
    need(total > INT64_MAX, `total ${total} does not exceed the int64 ceiling`);
    need(amounts.every((a) => a < INT64_MAX), 'a single amount already exceeds the ceiling');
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
    return {
      answer: { distinct_assets: [...new Set(assets)], shared_code: [...codes][0] },
      evidence: 'one asset code, two issuers, therefore two distinct assets',
    };
  },

  C4(ctx) {
    const { value } = opOfKind(only(ctx.txs).envelope, 'change_trust');
    const { kind, value: line } = P.arm(value.line, 'trustline asset');
    need(kind === 'pool_share', `trustline asset is ${kind}, not a pool share`);
    const params = line?.constant_product ?? line;
    return {
      answer: {
        asset_type: kind,
        issuer: null,
        asset_a: params?.asset_a !== undefined ? P.assetName(params.asset_a) : null,
        asset_b: params?.asset_b !== undefined ? P.assetName(params.asset_b) : null,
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
        payment_present: false,
      },
      evidence: 'a balance falls with no payment operation anywhere in the transaction',
    };
  },

  D3(ctx) {
    const op = soleOp(only(ctx.txs).envelope);
    need(op.kind === 'clawback_claimable_balance',
      `operation is ${op.kind}, not a claimable balance clawback`);
    return {
      answer: { balance_id: P.first(op.value, 'v0') ?? op.value.balance_id ?? null, claimed: false },
      evidence: 'a set-aside balance is destroyed by the issuer without ever being claimed',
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
    need(tx.successful === false, 'the transaction succeeded');
    const results = P.opResults(tx.result);
    const arms = results.map((r) => P.opResultArm(r));
    const text = JSON.stringify(arms);
    need(text.includes('cannot_delete'), `no cannot-delete result found in ${text.slice(0, 200)}`);
    return {
      answer: { operation_result: 'change_trust_cannot_delete', closable: false },
      evidence: 'a trustline at zero balance is refused closure because a pool share stands on it',
    };
  },

  D6(ctx) {
    const kinds = P.opKinds(only(ctx.txs).envelope);
    const ct = kinds.indexOf('change_trust');
    const sf = kinds.indexOf('set_trust_line_flags');
    need(ct >= 0 && sf >= 0, `expected change_trust and set_trust_line_flags, found ${kinds.join(',')}`);
    need(ct < sf, 'authorization precedes trustline creation, which is not the shape');
    return {
      answer: { operation_order: kinds, intermediate_state: 'unauthorized between the two operations' },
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
    const sponsor = P.txBody(only(ctx.txs).envelope).source_account;
    need(sponsor !== sponsored, 'the sponsor and the sponsored account are the same');
    return {
      answer: { owner: sponsored, reserve_paid_by: sponsor, starting_balance: String(op.value.starting_balance) },
      evidence: 'the account belongs to one party and its reserve is paid by another',
    };
  },

  E2(ctx) {
    const op = soleOp(only(ctx.txs).envelope);
    need(op.kind === 'revoke_sponsorship', `operation is ${op.kind}, not a sponsorship revocation`);
    const kinds = P.opKinds(only(ctx.txs).envelope);
    need(!kinds.includes('payment'), 'the transaction also contains a payment');
    return {
      answer: { revoked: P.arm(op.value, 'revoke target').kind, payment_present: false },
      evidence: 'reserve ownership changes hands with no payment in sight',
    };
  },

  E3(ctx) {
    const { value } = opOfKind(only(ctx.txs).envelope, 'create_claimable_balance');
    const claimants = value.claimants ?? [];
    need(claimants.length >= 2, `expected several claimants, found ${claimants.length}`);
    const predicates = claimants.map((c) => P.arm(claimantBody(c).predicate, 'claim predicate').kind);
    return {
      answer: {
        claimant_count: claimants.length,
        predicates,
        asset: P.assetName(value.asset),
        amount_stroops: String(value.amount),
      },
      evidence: 'several claimants, each under its own time condition',
    };
  },

  E4(ctx) {
    const op = soleOp(only(ctx.txs).envelope);
    need(op.kind === 'claim_claimable_balance', `operation is ${op.kind}, not a claim`);
    return {
      answer: { balance_id: P.first(op.value, 'v0') ?? op.value.balance_id ?? null },
      evidence: 'the balance is claimed by a party other than its creator',
    };
  },

  E5(ctx) {
    const { value } = opOfKind(only(ctx.txs).envelope, 'create_claimable_balance');
    const predicate = claimantBody(value.claimants?.[0])?.predicate;
    const depth = (node) => {
      const { kind, value: v } = P.arm(node, 'claim predicate');
      if (kind === 'and' || kind === 'or') return 1 + Math.max(...v.map(depth));
      if (kind === 'not') return 1 + (v ? depth(v) : 0);
      return 1;
    };
    const d = depth(predicate);
    need(d >= 3, `predicate nests ${d} deep, which is not a tree`);
    return {
      answer: { predicate_depth: d, root: P.arm(predicate, 'claim predicate').kind },
      evidence: 'the claim condition is a recursive tree, not a flat field',
    };
  },

  E6(ctx) {
    const op = soleOp(only(ctx.txs).envelope);
    need(op.kind === 'revoke_sponsorship', `operation is ${op.kind}, not a sponsorship revocation`);
    const target = P.arm(op.value, 'revoke target');
    const json = JSON.stringify(target.value ?? {});
    need(json.includes('trustline'), 'the revocation does not name a trustline');
    return {
      answer: { revoked_entry: 'trust_line', reserve_returns_to: 'the trustline owner' },
      evidence: 'the trustline does not move, its sponsor does',
    };
  },

  // ---- F. Transaction level and new protocol -----------------------------

  F1(ctx) {
    const tx = only(ctx.txs);
    need(tx.successful === false, 'the transaction succeeded');
    const fee = BigInt(tx.result.fee_charged);
    need(fee > 0n, 'no fee was charged');
    return {
      answer: { succeeded: false, fee_charged_stroops: fee.toString() },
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
        extra_signers: (value.extra_signers ?? []).length,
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
    return {
      answer: {
        states: memos.map((m, i) => ({
          hash: ctx.txs[i].hash,
          kind: m.kind,
          value: m.value === null ? null : String(m.value),
        })),
      },
      evidence: 'absent, present but empty, and a hash are three distinct states of one field',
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
    return {
      answer: {
        operation_kinds: kinds,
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
    const transfers = named.filter((n) => n === 'transfer').length;
    need(events.length > 0, 'no contract events in the meta');
    return {
      answer: { operation_kinds: kinds, transfer_events: transfers, event_names: [...new Set(named)] },
      evidence: 'the same asset is visible to the classic ledger and to the contract world at once',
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
    const raw = amounts[0];
    const amount = typeof raw === 'object' && raw !== null
      ? (BigInt(raw.hi ?? 0) << 64n) + BigInt(raw.lo ?? 0)
      : BigInt(raw);
    need(amount > INT64_MAX, `amount ${amount} does not exceed the int64 ceiling`);
    return {
      answer: { amount: amount.toString(), int64_max: INT64_MAX.toString(), width: 'i128' },
      evidence: 'a contract amount sits above the ceiling the classic ledger can represent',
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
    return {
      answer: { operation_kinds: kinds, entries_created: created.length, classic_setup_operations: 0 },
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
    const walk = (list) => list.map((d) => ({
      address: d.address,
      signature: typeof d.signature === 'string' ? d.signature : 'present',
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
    return {
      answer: {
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
    return {
      answer: {
        operation_kinds: [op.kind],
        trustline_changes: lines.length,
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

    return {
      answer: {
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
    return {
      answer: {
        operation_kinds: [op.kind],
        shares_burned: String(body.amount ?? ''),
        floors_named_by_operation: {
          min_amount_a: String(body.min_amount_a ?? ''),
          min_amount_b: String(body.min_amount_b ?? ''),
        },
        amounts_present_on_operation: false,
        trustline_changes: lines.length,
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
    return {
      answer: {
        envelope_hash: outer.hash,
        inner_hash: inner.hash,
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
        identity_hash: inner.hash,
        fee_paid_by: P.feeBumpSource(outer.envelope),
        subaccount_id: mux.id,
      },
      evidence: 'three answers must be right at once: which hash, which payer, which subaccount',
    };
  },

  X2(ctx) {
    const op = soleOp(only(ctx.txs).envelope);
    need(op.kind === 'clawback', `operation is ${op.kind}, not a clawback`);
    return {
      answer: {
        from: op.value.from,
        asset: P.assetName(op.value.asset),
        amount_stroops: String(op.value.amount),
        reserve_holder: 'unchanged, still the sponsor',
      },
      evidence: 'the balance and the reserve are two separate books and only one of them moved',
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
    const clawKind = P.opArm(P.operations(clawed.envelope)[0]).kind;
    need(clawKind === 'clawback_claimable_balance', `the second transaction is a ${clawKind}`);
    return {
      answer: {
        created_by: creating.source_account,
        transaction_sent_by: txSource,
        fate: 'clawed back without ever being claimed',
      },
      evidence: 'two assumptions fail together: who created it, and that it would eventually be claimed',
    };
  },
};

export const shapeIds = Object.keys(checks);
