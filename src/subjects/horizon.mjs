// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Subject: the Horizon REST API.
//
// This asks each shape's question the way an application developer would: by
// reading the JSON that Horizon serves for the transaction and its operations,
// not by decoding XDR. That is the whole point. A team that reads the
// specification and a team that reads the JSON are supposed to be looking at
// the same ledger, and the shapes in this corpus are where they are not.
//
// Three outcomes are kept apart deliberately:
//
//   value        the field is there and this is what it says
//   absent       Horizon serves a record for this and the field is not in it,
//                which is the silent case the kit exists to surface
//   unsupported  Horizon has no surface for this at all, so there is nothing
//                to grade, such as anything living only in the ledger entry
//                changes
//
// Unlike the other subjects, this one needs the network, because it is the
// network service under test. The corpus itself stays static.

import { encodeStrkey, decodeStrkey } from '../strkey.mjs';
import { transactionHash } from '../validate.mjs';

const DEFAULT_HORIZON = (process.env.READBACK_HORIZON || 'https://horizon-testnet.stellar.org')
  .replace(/\/+$/, '');

// How long one request may take, and how large a reply may be. Without a limit
// a service that accepts a connection and never answers holds the whole run.
const REQUEST_MS = Math.min(Number(process.env.READBACK_TIMEOUT_MS) || 30000, 2 ** 31 - 1);
const MAX_BODY = 16 * 1024 * 1024;
// After this many requests in a row that never completed, the rest are not
// sent: 54 shapes waiting out the limit one at a time is a run that looks hung.
const GIVE_UP_AFTER = 3;
let unanswered = 0;

/**
 * The host, for messages. Hosted providers put an API key in the path or the
 * user part of the URL, and these messages are published.
 */
const hostOf = (url) => { try { return new URL(url).host; } catch { return 'the configured address'; } };

/** Why the configured address cannot be used, or null when it can. */
function badBase(base) {
  let url;
  try { url = new URL(base); } catch { return 'READBACK_HORIZON is not a URL'; }
  if (!/^https?:$/.test(url.protocol)) return 'READBACK_HORIZON must be an http or https URL';
  if (url.username || url.password) return 'READBACK_HORIZON must not carry a user name or password';
  return null;
}

/**
 * Horizon renders a claimable balance id as the 72-character XDR form: a
 * four-byte union discriminant followed by the 32-byte hash. The canonical
 * decoder renders the same identity as a strkey, which is one type byte and the
 * same hash. Same balance, two encodings, and an application that stores one
 * and queries with the other finds nothing. Converting here keeps a difference
 * of encoding from being reported as a difference of fact.
 */
function balanceIdToStrkey(hexForm) {
  const hex = String(hexForm);
  if (/^[0-9a-f]{72}$/i.test(hex)) {
    const hash = Buffer.from(hex.slice(8), 'hex');
    return encodeStrkey('claimableBalance', Buffer.concat([Buffer.from([0]), hash]));
  }
  return hex;
}

const SHARED_CACHE = new Map();

// The shapes that can be measured when Horizon still serves some of a
// fixture's transactions and not others. Everything else is reported as
// unmeasured in that case, because a record Horizon has trimmed is not an
// answer the subject gave.
const READS_PARTIAL_HISTORY = new Set(['H5']);

const unsupported = (why) => ({ unsupported: why });
// Not unsupported: "no adapter written for this shape" is a sentence about this
// kit, and published under the reader's name it reads as a gap in the reader.
const unasked = (why) => ({ unasked: why });
const absent = (why) => ({ absent: why });
const elsewhere = (why) => ({ elsewhere: why });
const value = (v) => ({ value: v });
/**
 * Belt and braces for a record the pre-check should already have caught.
 *
 * These branches are unreachable while the pre-check stands, and that is the
 * reason to keep them rather than delete them: a missing record must not be
 * reportable as a finding from anywhere in this file. Returning `absent` here
 * would mean a later edit to the pre-check silently restores the false
 * accusations it was written to prevent.
 */
const vanished = () => ({
  unmeasured: 'the service serves no record under this hash, which is a fact about the '
    + 'network rather than about the software under test',
});

/**
 * Who released a reserve and who holds it now, from Horizon's effects.
 *
 * Horizon does not serve the sponsorship counters, but it does serve an effect
 * for the change: `*_sponsorship_removed` names the account whose entry it was
 * and the sponsor it used to have. That is the same fact the ledger records as
 * num_sponsored falling to zero.
 */
function sponsorshipFromEffects(effects) {
  const removed = (effects ?? []).find((e) => /sponsorship_removed$/.test(String(e.type)));
  if (!removed) return { released_by: null, now_held_by: null };
  return {
    released_by: removed.former_sponsor ?? removed.sponsor ?? null,
    now_held_by: removed.account ?? null,
  };
}

/**
 * Horizon's claim predicate, rendered the way the ledger names it.
 *
 * Horizon uses its own spelling -- rel_before, abs_before, and an
 * abs_before_epoch beside it -- so a predicate read from Horizon and one read
 * from the ledger describe the same condition in different words. The
 * difference is presentation, and grading one against the other would report a
 * naming choice as a wrong answer.
 */
function predicateShape(p) {
  const key = Object.keys(p ?? {})[0];
  if (key === undefined) return 'unconditional';
  if (key === 'and' || key === 'or') {
    return `${key}(${(p[key] ?? []).map(predicateShape).join(',')})`;
  }
  if (key === 'not') return `not(${predicateShape(p[key])})`;
  if (key === 'rel_before') return `before_relative_time:${String(p[key])}`;
  if (key === 'abs_before') {
    // The epoch form, because that is the integer the ledger holds; the ISO
    // string beside it is Horizon rendering the same number.
    const epoch = p.abs_before_epoch ?? Math.floor(Date.parse(p[key]) / 1000);
    return `before_absolute_time:${String(epoch)}`;
  }
  if (key === 'unconditional') return 'unconditional';
  return String(key);
}

/** Horizon reports amounts in whole units; the ledger counts stroops. */
function toStroops(units) {
  if (units === null || units === undefined) return null;
  const text = String(units).trim();
  // The sign is taken off first and put back at the end.
  //
  // The fraction used to be added to the whole part unconditionally, so for a
  // negative amount the two halves pulled in opposite directions: "-1.5000000"
  // came out as -5000000 instead of -15000000, and "-0.0000001" came out as +1.
  // Horizon's amounts are non-negative today, so no cell reached it, but the
  // function is wrong by construction for half the number line and it feeds the
  // amount for seven shapes.
  const negative = text.startsWith('-');
  const digits = negative || text.startsWith('+') ? text.slice(1) : text;
  const [whole = '0', frac = ''] = digits.split('.');
  const stroops = BigInt(whole || '0') * 10000000n
    + BigInt(`${frac}0000000`.slice(0, 7) || '0');
  return (negative ? -stroops : stroops).toString();
}

/**
 * A fault of ours, raised so that nothing grades the subject for it.
 *
 * Thrown when the question could not be put: the network did not answer, or it
 * answered that it no longer holds the transaction. Neither is a statement
 * about Horizon, so neither may reach the grader as one.
 */
class Unmeasurable extends Error {
  constructor(why) { super(why); this.unmeasurable = why; }
}

/**
 * Who a failed request belongs to.
 *
 * Horizon answering badly is Horizon's business and is graded. The request
 * never arriving, or arriving too fast, is ours and is not. Getting this split
 * wrong in either direction is a real cost: blame the subject for our network
 * and the kit publishes false findings; blame ourselves for a 500 and the kit
 * hides a real one.
 */
function classify(status) {
  if (status === 429) return 'ours';                      // we asked too fast
  // A proxy, a firewall or a missing API key. Public Horizon needs no login, so
  // none of these is an answer it gave about a transaction.
  if (status === 401 || status === 403 || status === 407) return 'ours';
  // 502 is a gateway saying it could not reach the service, exactly like 503
  // and 504, and it was the one of the three left out, so a bad gateway was
  // recorded as a crash in somebody else's software. 408 and Cloudflare's
  // 52x are the same kind of answer from the same kind of middlebox.
  if (status === 408) return 'ours';
  if (status === 502 || status === 503 || status === 504) return 'ours';
  if (status >= 520 && status <= 527) return 'ours';
  return 'subject';
}

/** The body as text, refused past MAX_BODY so a reply cannot exhaust memory. */
async function readBody(res) {
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('the reply is larger than this kit will read');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function getJson(url) {
  if (unanswered >= GIVE_UP_AFTER) {
    throw new Unmeasurable(`not asked: ${GIVE_UP_AFTER} requests in a row to ${hostOf(url)} never completed`);
  }
  let res;
  let body;
  try {
    // A redirect is refused rather than followed: the reply is quoted in the
    // report, and a redirect could point it at an address inside a network.
    res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(REQUEST_MS) });
    body = await readBody(res);
    unanswered = 0;
  } catch (e) {
    // DNS, TLS, connection reset, timeout. The service may be perfectly well.
    unanswered += 1;
    throw new Unmeasurable(`the request never completed: ${String(e.message ?? e).slice(0, 120)}`);
  }
  if (res.status === 404) return { notFound: true, status: 404 };
  if (!res.ok) {
    if (classify(res.status) === 'ours') {
      throw new Unmeasurable(`the service returned ${res.status}, which is about this run `
        + 'rather than about the software under test');
    }
    throw new Error(`GET ${new URL(url).pathname.split('/').slice(-3).join('/')} from ${hostOf(url)} -> ${res.status}`);
  }
  // A 200 whose body will not parse is the same kind of answer as a 502: a
  // middlebox between here and the service, an error page served with the
  // wrong status, a truncated response. It tells us nothing about how the
  // software under test reads XDR, and it reached the grader as that software
  // crashing, which is a finding against somebody else for a failure on the
  // wire. The status and the first of the body travel with it, so a real
  // service serving real nonsense is still visible on the page.
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    const seen = body.slice(0, 80).replace(/\s+/g, ' ').trim();
    throw new Unmeasurable(
      `the service answered ${res.status} with a body this kit could not read as JSON`
      + `${res.headers.get('content-type') ? ` (${res.headers.get('content-type')})` : ''}`
      + `: ${seen || 'an empty body'}`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Unmeasurable('the service answered 200 with JSON that is not a Horizon record');
  }
  return parsed;
}

/**
 * The transaction asked for, or a refusal.
 *
 * A gateway can answer 200 with an error object, and a shape function reading
 * that finds every field missing and reports Horizon as having dropped them. A
 * record counts only when it names the hash that was asked for, directly or as
 * one of the two hashes of a fee bump.
 */
function isTransaction(record, hash) {
  if (record.notFound) return record;
  const names = [record.hash, record.id, record.inner_transaction?.hash, record.fee_bump_transaction?.hash];
  if (names.includes(hash)) return record;
  throw new Unmeasurable('the service answered 200 with something other than the transaction asked for');
}

/** The records of a collection, or a refusal when the reply is not one. */
function recordsOf(body, what) {
  if (body.notFound) throw missingCollection(what);
  if (!Array.isArray(body._embedded?.records)) {
    throw new Unmeasurable(`the service answered 200 for this transaction's ${what} without a list of records`);
  }
  return body._embedded.records;
}

function cacheKey(hash, kind) { return `${kind}:${hash}`; }

/**
 * A collection Horizon answered 404 for, after serving the transaction itself.
 *
 * It answers 200 with an empty list when there is nothing, so a 404 here is
 * history trimmed or a service failing between two requests, and says nothing
 * about how Horizon reads the transaction.
 */
const missingCollection = (what) => new Unmeasurable(
  `the service holds this transaction and answered 404 for its ${what}`);

export default {
  id: 'horizon',
  subject_class: 'api',
  describe: 'Horizon REST API, read as an application developer reads it',
  version: null,
  needs_network: true,
  // The host only: a private address can carry a key in its path or query.
  endpoint: hostOf(DEFAULT_HORIZON),

  async answer(shape, fixture) {
    const fn = answers[shape.id];
    if (!fn) return unasked('no adapter written for this shape');

    const base = DEFAULT_HORIZON;
    const refused = badBase(base);
    if (refused) return { unmeasured: refused };
    // One cache for the whole process, not one per shape. Several shapes share
    // a transaction, and refetching it is both slower and ruder to a public
    // service this project does not pay for.
    const cache = SHARED_CACHE;
    const api = {
      base,
      async transaction(hash) {
        const key = cacheKey(hash, 'tx');
        if (!cache.has(key)) {
          const asked = transactionHash(hash);
          cache.set(key, isTransaction(await getJson(`${base}/transactions/${asked}`), asked));
        }
        return cache.get(key);
      },
      async account(id) {
        const key = cacheKey(id, 'account');
        if (!cache.has(key)) cache.set(key, await getJson(`${base}/accounts/${id}`));
        return cache.get(key);
      },
      async operations(hash) {
        const key = cacheKey(hash, 'ops');
        if (!cache.has(key)) {
          const body = await getJson(
            `${base}/transactions/${transactionHash(hash)}/operations?limit=200`);
          cache.set(key, recordsOf(body, 'operations'));
        }
        return cache.get(key);
      },
      // Effects are where Horizon's own model puts value movements, and not
      // reading them was this kit's worst mistake.
      //
      // Three of its four findings against Horizon said a value was lost when
      // Horizon serves it here: the amount of an account merge, the id of a
      // claimable balance. A kit that blames a service for an omission in an
      // endpoint it chose not to read is making the same mistake it exists to
      // catch, and it would have made it in writing, to the people who
      // maintain that service.
      //
      // So a finding against Horizon now has to survive both: the value has to
      // be absent from the operation AND from the effects before anything is
      // called missing.
      async effects(hash) {
        const key = cacheKey(hash, 'effects');
        if (!cache.has(key)) {
          const body = await getJson(
            `${base}/transactions/${transactionHash(hash)}/effects?limit=200`);
          cache.set(key, recordsOf(body, 'effects'));
        }
        return cache.get(key);
      },
    };

    // Checked once, centrally, before any shape function runs.
    //
    // Every shape in this corpus names a transaction that was recorded on
    // testnet, and testnet history is cleared to the genesis ledger a few times
    // a year. The morning after such a reset, all of them are gone. Left to the
    // individual shape functions, that morning produces a mess: the ones that
    // test for a missing record report `absent`, which the grader reads as a
    // silent omission by Horizon, and the ones that expect a list crash on an
    // object that is not iterable. Either way the kit publishes findings against
    // software that did nothing, for a network event it does not control.
    //
    // So the question is asked here instead. If the ledger no longer holds the
    // transaction, there is no measurement to take and the kit says exactly
    // that. A shape function never sees a vanished transaction at all.
    //
    // The rule used to be that every one of the fixture's transactions had to
    // have vanished, not merely one of them, on the grounds that a reset clears
    // the whole history and all-gone is its signature. That left some-gone to
    // the shape, and two shapes were not ready for it. F5 reads three
    // transactions from three ledgers and X4 reads two; Horizon trims history
    // by ledger, so one of several going first is the ordinary case, not the
    // exception. F5 then read memo_type off the 404 object and answered
    // kind:'none' for a transaction there is no record of, and X4 found no
    // creation among an empty collection and called it absent. Both graded
    // wrong, at high severity, with a transaction link and a reproduce line,
    // for a network event the subject does not control.
    //
    // So the default is now the safe one: any transaction missing and there is
    // no measurement to take, unless the shape has said it can read a partial
    // history. H5 is the one that has, because it asks whether a fee-bumped
    // transaction answers under both of its hashes, and calling one missing
    // hash unmeasurable there would hide the very thing it measures.
    try {
      const present = [];
      for (const tx of fixture.transactions ?? []) {
        const record = await api.transaction(tx.hash);
        present.push(!record?.notFound);
      }
      const gone = (fixture.transactions ?? [])
        .filter((_, i) => !present[i])
        .map((t) => t.hash);
      const all = gone.length === present.length;
      if (gone.length && (all || !READS_PARTIAL_HISTORY.has(shape.id))) {
        return {
          unmeasured: `${hostOf(base)} no longer holds ${gone.length === 1 ? 'transaction' : 'transactions'} `
            + `${gone.join(', ')}${all || present.length === 1 ? '' : ` (${present.filter(Boolean).length} of ${present.length} still served)`}. `
            + 'Testnet history is cleared to the genesis ledger a few times a year and Horizon '
            + 'trims it by ledger in between, so this is almost certainly the network rather than '
            + 'anything about the software under test. The frozen fixture in this repository is '
            + 'unaffected, and the subjects that read bytes rather than a service still answer.',
        };
      }
    } catch (e) {
      if (e.unmeasurable) return { unmeasured: e.unmeasurable };
      throw e;
    }

    try {
      return await fn(api, fixture.transactions, fixture);
    } catch (e) {
      // A fault of ours raised deeper in a shape function, for a request that
      // this pre-check did not make.
      if (e.unmeasurable) return { unmeasured: e.unmeasurable };
      throw e;
    }
  },
};

/** The Stellar Asset Contract movements of one kind, across every operation record. */
const balanceChanges = (ops, type) => ops
  .flatMap((op) => op.asset_balance_changes ?? []).filter((c) => c.type === type);

/** The trade effects of one account. Horizon emits one per side of a fill. */
const tradesOf = (effects, account) => effects
  .filter((e) => /^(liquidity_pool_)?trade$/.test(e.type) && e.account === account);

const assetOf = (r, prefix = '') => (r[`${prefix}asset_type`] === 'native'
  ? 'native' : `${r[`${prefix}asset_code`]}:${r[`${prefix}asset_issuer`]}`);

/** What a signer key is, by the first letter of its strkey. */
const SIGNER_KIND = {
  G: 'ed25519', T: 'pre_auth_tx', X: 'hash_x', P: 'ed25519_signed_payload',
};

const answers = {

  A1: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    if (!op) return absent('Horizon serves no operation record for this transaction');
    if (op.to_muxed_id === undefined) {
      return absent('the payment record carries no to_muxed_id field');
    }
    return value({ subaccount_id: String(op.to_muxed_id) });
  },

  A2: async (api, txs) => {
    const [move] = balanceChanges(await api.operations(txs[0].hash), 'transfer');
    if (!move) return absent('the operation record carries no transfer among its asset_balance_changes');
    if (move.destination_muxed_id === undefined) {
      return absent('the balance change carries no destination_muxed_id');
    }
    return value({ multiplexing_id: String(move.destination_muxed_id) });
  },

  A3: async (api, txs) => {
    const ops = await api.operations(txs[0].hash);
    const tx = await api.transaction(txs[0].hash);
    const sources = [];
    ops.forEach((op, index) => {
      if (op.source_account && op.source_account !== tx.source_account) {
        sources.push({ index, source: op.source_account });
      }
    });
    return value({ operation_sources: sources });
  },

  A4: async (api, txs) => {
    const tx = await api.transaction(txs[0].hash);
    if (tx.notFound) return vanished();
    const payer = tx.fee_account ?? tx.fee_bump_transaction?.fee_account ?? null;
    if (!payer) return absent('the transaction record names no separate fee account');
    // Horizon reports the inner transaction's hash on the fee-bump record.
    const identity = tx.inner_transaction?.hash
      ?? tx.inner_transaction_hash
      ?? null;
    if (!identity) return absent('the record does not name the inner transaction hash');
    return value({ identity_hash: identity, fee_paid_by: payer });
  },

  A5: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    if (!op) return absent('Horizon serves no operation record for this transaction');
    if (op.into_muxed_id === undefined) {
      return absent('the account merge record carries no into_muxed_id field');
    }
    return value({ subaccount_id: String(op.into_muxed_id) });
  },

  A6: async (api, txs) => {
    const tx = await api.transaction(txs[0].hash);
    return value({ action_owner: tx.source_account });
  },

  B1: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    if (op?.amount === undefined) return absent('the payment record carries no amount');
    return value({ stroops: toStroops(op.amount) });
  },

  B2: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    if (op?.amount === undefined) return absent('the payment record carries no amount');
    return value({ stroops: toStroops(op.amount) });
  },

  B3: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    if (!op) return absent('Horizon serves no operation record for this transaction');
    const ratio = op.price_r;
    if (!ratio) return absent('the offer record carries no price ratio');
    return value({ price_n: ratio.n, price_d: ratio.d });
  },

  B4: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    if (!op) return absent('Horizon serves no operation record for this transaction');
    const min = op.destination_min ?? op.destination_minimum;
    if (min === undefined) return absent('the path payment record carries no destination minimum');
    return value({ dest_min_stroops: toStroops(min) });
  },

  B5: async (api, txs) => {
    const ops = await api.operations(txs[0].hash);
    if (!ops.length) return absent('Horizon serves no operation records for this transaction');
    let total = 0n;
    for (const op of ops) {
      if (op.amount === undefined) return absent('an operation record carries no amount');
      total += BigInt(toStroops(op.amount));
    }
    return value({ total_stroops: total.toString() });
  },

  C1: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    if (!op) return absent('Horizon serves no operation record for this transaction');
    if (op.asset_code === undefined) return absent('the payment record carries no asset code');
    return value({ asset_code: op.asset_code, issuer: op.asset_issuer ?? null });
  },

  C2: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    if (!op) return absent('Horizon serves no operation record for this transaction');
    const code = op.asset_code ?? (op.asset_type === 'native' ? 'XLM' : null);
    if (code === null) return absent('the payment record names no asset');
    return value({
      asset_code: code,
      // The issuer, which is what distinguishes an asset coded XLM from the
      // native asset. Horizon names it on the same record as the code.
      issuer: op.asset_type === 'native' ? null : (op.asset_issuer ?? null),
      is_native: op.asset_type === 'native',
    });
  },

  C3: async (api, txs) => {
    const ops = await api.operations(txs[0].hash);
    const names = ops
      .filter((op) => op.type === 'payment')
      .map((op) => (op.asset_type === 'native' ? 'native' : `${op.asset_code}:${op.asset_issuer}`));
    const distinct = [...new Set(names)];
    return value({ asset_count: distinct.length, distinct_assets: distinct });
  },

  C4: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    if (!op) return absent('Horizon serves no operation record for this transaction');
    const type = op.asset_type ?? null;
    if (type === null) return absent('the trustline record names no asset type');
    // The pair is on the effect Horizon emits when the trustline creates its
    // pool. A trustline on a pool that already existed has no such effect, and
    // this adapter does not follow the pool id from there.
    const made = (await api.effects(txs[0].hash)).find((e) => e.type === 'liquidity_pool_created');
    const pair = made?.liquidity_pool?.reserves?.map((r) => r.asset);
    if (pair?.length !== 2) return unasked('this adapter reads the pair only from liquidity_pool_created');
    return value({
      asset_type: type === 'liquidity_pool_shares' ? 'pool_share' : type,
      asset_a: pair[0],
      asset_b: pair[1],
    });
  },

  C5: async (api, txs) => {
    const ops = await api.operations(txs[0].hash);
    const codes = ops.filter((op) => op.type === 'payment').map((op) => op.asset_code);
    if (codes.some((c) => c === undefined)) return absent('a payment record carries no asset code');
    return value({ asset_codes: codes });
  },

  D1: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    if (op?.type !== 'set_trust_line_flags') return absent('no set_trust_line_flags record');
    // The operation's own flags, which is where the corpus derives it from too.
    const set = op.set_flags ?? [];
    const clear = op.clear_flags ?? [];
    return value({
      state: set.includes(2) ? 'maintain_liabilities'
        : set.includes(1) ? 'authorized'
          : clear.includes(1) ? 'unauthorized' : 'unchanged',
    });
  },

  D2: async (api, txs) => {
    const ops = await api.operations(txs[0].hash);
    const clawback = ops.find((op) => op.type === 'clawback');
    if (!clawback) return absent('no clawback record among the operations');
    if (clawback.amount === undefined) return absent('the clawback record carries no amount');
    return value({
      // The reason, which the record names directly as its own type.
      fell_because: clawback.type,
      amount_stroops: toStroops(clawback.amount),
      payment_present: ops.some((op) => op.type === 'payment'),
    });
  },

  D3: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    if (!op) return absent('Horizon serves no operation record for this transaction');
    if (op.balance_id === undefined) return absent('the clawback record carries no balance id');
    // Read from the record, not written down. This was the literal false on
    // both sides, so half of what D3 grades could not fail for either reader
    // that answers it. Horizon names the operation type, and claim against
    // clawback is the distinction the shape exists to measure.
    return value({
      // Whether the ledger accepted it: the difference between a balance
      // destroyed and an attempt that failed to destroy one.
      clawback_succeeded: Boolean(op.transaction_successful),
      balance_id: balanceIdToStrkey(op.balance_id),
      claimed: op.type === 'claim_claimable_balance',
    });
  },

  D4: () => unsupported(
    'the removal of the open offers appears only in the ledger entry changes, '
    + 'which Horizon does not serve'),

  D5: async (api, txs) => {
    const tx = await api.transaction(txs[0].hash);
    if (tx.notFound) return vanished();
    const codes = tx.result_codes?.operations ?? [];
    if (codes.length) {
      return value({ closable: !codes.some((c) => String(c).includes('cannot_delete')) });
    }

    // This was the one open finding of the first run, and the fifth to be
    // withdrawn. Three of its siblings went on 15 December for being answered
    // on an endpoint this adapter had not read, so the endpoints were checked
    // again here: the operations endpoint serves one record for this
    // transaction, with transaction_successful false and no field naming a
    // result code; the effects endpoint serves none at all, which is correct,
    // since a transaction that failed moved nothing. There is no third
    // endpoint to try.
    //
    // What withdrew it was the claim itself, not the endpoints. result_xdr is
    // served. Nothing is missing from Horizon; what is missing is a decoded
    // reason, and a consumer of the JSON has to decode XDR to get one. That is
    // what reading this record costs, and this kit's whole argument is that a
    // reader which does not claim to answer is not a reader answering wrongly.
    // Graded as absent it was published as a defect at medium severity, under
    // Horizon's name, in the only wrong cell the run had. It is graded
    // elsewhere now, which is what it always said.
    const ops = await api.operations(txs[0].hash);
    if (!ops.notFound && ops.some((op) => op.result_codes || op.result_code)) {
      return value({
        closable: !ops.some((op) => String(op.result_codes ?? op.result_code ?? '')
          .includes('cannot_delete')),
      });
    }
    return elsewhere(
      'the stored record serves successful:false and no result_codes, and neither the '
      + 'operations endpoint nor the effects endpoint names a reason either, so the answer '
      + 'is in result_xdr and a reader of the JSON reaches it by decoding that itself');
  },

  D6: () => unsupported(
    'Horizon serves the flags an operation set and not the flags the trustline was created '
    + 'with, so it does not say which state came between the two operations'),

  D7: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    if (op?.signer_key === undefined) return absent('the operation record carries no signer_key');
    const kind = SIGNER_KIND[op.signer_key[0]] ?? 'unknown';
    return value({
      signer_kind: kind,
      payload_bytes: kind === 'ed25519_signed_payload' ? decodeStrkey(op.signer_key).declared : 0,
    });
  },

  E1: async (api, txs) => {
    const ops = await api.operations(txs[0].hash);
    const create = ops.find((op) => op.type === 'create_account');
    if (!create) return absent('no account creation among the operation records');
    const sponsor = create.sponsor ?? null;
    if (!sponsor) {
      return absent('the account creation record names no sponsor, so the payer of the reserve is not stated');
    }
    return value({ owner: create.account, reserve_paid_by: sponsor });
  },

  E2: async (api, txs) => {
    const ops = await api.operations(txs[0].hash);
    const moved = sponsorshipFromEffects(await api.effects(txs[0].hash));
    const [op] = ops;
    return value({
      // What was revoked and who holds the reserve now: the question's two
      // halves. This answered payment_present alone, which the shape's guard
      // forces to false for every reader.
      // A signer revocation carries signer_key; every other field on this record
      // names a ledger entry.
      revoked: op?.type !== 'revoke_sponsorship' ? String(op?.type ?? 'unknown')
        : (op.signer_key === undefined ? 'ledger_entry' : 'signer'),
      reserve_now_held_by: moved.now_held_by,
      payment_present: ops.some((o) => o.type === 'payment'),
    });
  },

  E3: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    if (!op) return absent('Horizon serves no operation record for this transaction');
    const claimants = op.claimants;
    if (!Array.isArray(claimants)) return absent('the record carries no claimants');
    const names = claimants.map((c) => Object.keys(c.predicate ?? {})[0] ?? 'unconditional');
    const map = { abs_before: 'before_absolute_time', rel_before: 'before_relative_time', not: 'not', and: 'and', or: 'or', unconditional: 'unconditional' };
    return value({
      claimant_count: claimants.length,
      predicates: names.map((n) => map[n] ?? n),
      // Who may claim, and under what condition: the question's two halves.
      claimants: claimants.map((c) => c.destination),
      conditions: claimants.map((c) => predicateShape(c.predicate)),
    });
  },

  E4: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    if (!op) return absent('Horizon serves no operation record for this transaction');
    if (op.balance_id === undefined) return absent('the claim record carries no balance id');
    return value({
      balance_id: balanceIdToStrkey(op.balance_id),
      // Who claimed it: the operation's own source account.
      claimed_by: op.source_account ?? null,
    });
  },

  E5: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    if (!op?.claimants?.length) return absent('the record carries no claimants');
    const depth = (p) => {
      const key = Object.keys(p ?? {})[0];
      if (key === 'and' || key === 'or') return 1 + Math.max(...p[key].map(depth));
      if (key === 'not') return 1 + depth(p[key]);
      return 1;
    };
    return value({
      predicate_depth: depth(op.claimants[0].predicate),
      // The condition itself. Depth is a proxy: a reader that returns the right
      // number with the branches confused answers nothing about what governs
      // the balance.
      predicate: predicateShape(op.claimants[0].predicate),
    });
  },

  E6: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    if (!op) return absent('Horizon serves no operation record for this transaction');
    const type = op.type;
    if (type === 'revoke_sponsorship') {
      const moved = sponsorshipFromEffects(await api.effects(txs[0].hash));
      return value({
        // The decoder's own spelling, which is `trustline`. This said
        // `trust_line`, matching neither the ledger nor the shape.
        revoked_entry: (op.trustline_account_id || op.trustline_asset) ? 'trustline' : 'unknown',
        reserve_now_held_by: moved.now_held_by,
      });
    }
    return absent(`the operation is served as ${type}`);
  },

  F1: async (api, txs) => {
    const tx = await api.transaction(txs[0].hash);
    if (tx.notFound) return vanished();
    // The record says that a transaction failed and not how: there is no
    // result_codes field on it, and decoding result_xdr here would be this kit
    // answering and then crediting Horizon.
    if (!tx.result_codes?.transaction) {
      return elsewhere(`the record serves successful:${tx.successful} and fee_charged:${tx.fee_charged}; `
        + 'which failure it was is in result_xdr, which a reader of the JSON has to decode');
    }
    return value({
      succeeded: Boolean(tx.successful),
      failure_arm: String(tx.result_codes.transaction),
      fee_charged_stroops: String(tx.fee_charged),
    });
  },

  F2: async (api, txs) => {
    const tx = await api.transaction(txs[0].hash);
    const p = tx.preconditions;
    if (!p) return absent('the transaction record carries no preconditions');
    if (p.min_account_sequence_age === undefined
      && p.min_account_sequence_ledger_gap === undefined) {
      return absent('the preconditions object omits the sequence-age and ledger-gap fields');
    }
    return value({
      min_seq_age: String(p.min_account_sequence_age ?? '0'),
      min_seq_ledger_gap: Number(p.min_account_sequence_ledger_gap ?? 0),
      // The signers, not how many: the field is a list of keys and the corpus holds
      // the list. A count answers a question nobody asked.
      extra_signers: (p.extra_signers ?? []).map((k) => String(k)),
    });
  },

  F3: async (api, txs) => {
    const tx = await api.transaction(txs[0].hash);
    if (tx.operation_count === undefined) {
      return absent('the transaction record carries no operation count');
    }
    return value({ operation_count: tx.operation_count });
  },

  F4: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    if (!op) return absent('Horizon serves no operation record for this transaction');
    if (op.bump_to === undefined) return absent('the record carries no bump target');
    return value({ to: String(op.bump_to) });
  },

  F5: async (api, txs) => {
    const states = [];
    for (const tx of txs) {
      const record = await api.transaction(tx.hash);
      // Horizon does draw the distinction, and it draws it in memo_type: an
      // absent memo omits the memo key entirely, an empty text memo is present
      // and empty. Hash and return memos arrive base64 where the canonical form
      // is hex, so they are converted rather than reported as a disagreement.
      const kind = record.memo_type ?? 'none';
      let v = null;
      if (kind === 'text') v = record.memo ?? '';
      else if (kind === 'hash' || kind === 'return') {
        v = Buffer.from(record.memo ?? '', 'base64').toString('hex');
      } else if (kind === 'id') v = String(record.memo ?? '');
      states.push({ hash: tx.hash, kind, value: v });
    }
    return value({ states });
  },

  F6: () => elsewhere(
    'created_at and closed_at are given to the second; the millisecond close time is in the '
    + 'header_xdr of the ledger record, which a reader of the JSON has to decode'),

  // asset_balance_changes covers Stellar Asset Contracts only. A transfer of
  // any other token leaves nothing here, which is a limit of the field and not
  // one this corpus exercises.
  F7: async (api, txs) => {
    const moves = balanceChanges(await api.operations(txs[0].hash), 'transfer');
    if (!moves.length) return absent('no transfer among the asset_balance_changes');
    return value({ transfers: moves.map((m) => `${m.from}->${m.to}:${toStroops(m.amount)}`) });
  },

  G1: async (api, txs) => {
    const ops = await api.operations(txs[0].hash);
    const sum = (xs) => xs.reduce((n, x) => n + BigInt(toStroops(x.amount)), 0n);
    const contract = sum(balanceChanges(ops, 'transfer'));
    const classic = sum(ops.filter((op) => op.type === 'payment'));
    return value({
      total_movement: (contract + classic).toString(),
      contract_movement: contract.toString(),
      classic_movement: classic.toString(),
    });
  },

  G2: () => elsewhere(
    'the authorization entries are in envelope_xdr and in no decoded field of the record'),

  G3: async (api, txs) => {
    const ops = await api.operations(txs[0].hash);
    const [move] = balanceChanges(ops, 'mint');
    if (!move) return absent('no mint among the asset_balance_changes');
    return value({ amount: toStroops(move.amount), called: move.type });
  },

  G4: async (api, txs) => {
    const effects = await api.effects(txs[0].hash);
    const made = effects.filter((e) => e.type === 'account_created');
    if (!made.length) return absent('no account_created effect');
    return value({
      created_entries: made.map((e) => `${e.account}:native:${toStroops(e.starting_balance)}`).sort(),
    });
  },

  G5: () => elsewhere(
    'the authorization entries are in envelope_xdr and in no decoded field of the record'),

  G6: async (api, txs) => {
    const effects = await api.effects(txs[0].hash);
    const made = effects.filter((e) => e.type === 'trustline_created');
    if (!made.length) return absent('no trustline_created effect');
    return value({ trustlines_created: made.length });
  },

  F8: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    if (!op) return absent('Horizon serves no operation record for this transaction');
    if (op.value === undefined) return absent('the data entry record carries no value');
    return value({ bytes_hex: Buffer.from(op.value, 'base64').toString('hex') });
  },

  H1: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    if (!op) return absent('Horizon serves no operation record for this transaction');
    if (op.amount !== undefined) return value({ amount_stroops: toStroops(op.amount) });

    // The operation record carries no amount for an account merge, which is
    // worth knowing and is in the hardening guide. It is not the same as the
    // value being unavailable: Horizon's own model puts value movements in
    // effects, so that is where to look before claiming anything is lost.
    const effects = await api.effects(txs[0].hash);
    if (effects.notFound) return vanished();
    const debit = effects.find((e) => e.type === 'account_debited' && e.amount !== undefined);
    if (!debit) {
      return absent(
        'the account merge operation record carries no amount field, and no '
        + 'account_debited effect carries one either, so the transferred balance '
        + 'is not served anywhere');
    }
    return value({ amount_stroops: toStroops(debit.amount) });
  },

  H2: async (api, txs) => {
    const tx = await api.transaction(txs[0].hash);
    const inner = tx.inner_transaction;
    if (!inner) return absent('the record names no inner transaction');
    if (inner.fee_charged === undefined) {
      // Not a defect: Horizon serves the fee that was charged and leaves out
      // the inner field, which holds a placeholder since protocol 25.
      return elsewhere(
        'the inner transaction object omits fee_charged; the field is in result_xdr, and the '
        + `fee that was charged is served as ${tx.fee_charged}`);
    }
    return value({
      inner_fee_charged: String(inner.fee_charged),
      outer_fee_charged: String(tx.fee_charged),
    });
  },

  H3: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    const fills = tradesOf(await api.effects(txs[0].hash), op?.source_account);
    if (!fills.length) return absent('no trade effect names what filled this operation');
    return value({
      fills: fills.map((e) => (e.type === 'trade'
        ? `order_book:${e.seller}:${assetOf(e, 'bought_')}:${toStroops(e.bought_amount)}`
        : `liquidity_pool:${encodeStrkey('liquidityPool', Buffer.from(e.liquidity_pool.id, 'hex'))}`
          + `:${e.sold.asset}:${toStroops(e.sold.amount)}`)),
      trade_count: fills.length,
    });
  },

  H4: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    if (!op?.reserves_deposited) return absent('the deposit record carries no reserves_deposited');
    return value({
      balances_moved: [
        ...op.reserves_deposited.map((r) => `${r.asset}:-${toStroops(r.amount)}`),
        `pool_share:${toStroops(op.shares_received)}`,
      ].sort(),
    });
  },

  H7: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    if (!op?.reserves_received) return absent('the withdrawal record carries no reserves_received');
    return value({
      amounts_returned: op.reserves_received.map((r) => `${r.asset}:${toStroops(r.amount)}`).sort(),
    });
  },

  H5: async (api, txs) => {
    const [outer, inner] = txs;
    const byOuter = await api.transaction(outer.hash);
    const byInner = await api.transaction(inner.hash);
    return value({
      envelope_hash: byOuter.notFound ? null : byOuter.hash,
      inner_hash: byInner.notFound ? null : (byInner.hash ?? null),
    });
  },

  H6: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    if (!op) return absent('Horizon serves no operation record for this transaction');
    if (op.balance_id !== undefined) {
      return value({ balance_id: balanceIdToStrkey(op.balance_id) });
    }

    // The create operation record does not carry the id the result assigned,
    // which is a real trap for anyone indexing from operations alone. The id
    // itself is served: the claimable_balance_created effect carries it.
    const effects = await api.effects(txs[0].hash);
    if (effects.notFound) return vanished();
    const created = effects.find((e) => e.type === 'claimable_balance_created' && e.balance_id);
    if (!created) {
      return absent(
        'the create operation record carries no balance id and no '
        + 'claimable_balance_created effect carries one either, so the identity the '
        + 'result assigned is not served anywhere');
    }
    return value({ balance_id: balanceIdToStrkey(created.balance_id) });
  },

  X1: async (api, txs) => {
    const [outer, inner] = txs;
    const tx = await api.transaction(outer.hash);
    if (tx.notFound) return vanished();
    const ops = await api.operations(outer.hash);
    const payment = ops.find((op) => op.type === 'payment');
    if (!payment) return absent('no payment among the operation records');
    if (payment.to_muxed_id === undefined) {
      return absent('the payment record carries no to_muxed_id field');
    }
    const payer = tx.fee_account ?? null;
    const identity = tx.inner_transaction?.hash ?? null;
    if (!payer || !identity) {
      return absent('the record does not name both the fee account and the inner hash');
    }
    return value({
      identity_hash: identity,
      fee_paid_by: payer,
      subaccount_id: String(payment.to_muxed_id),
    });
  },

  X2: async (api, txs) => {
    const ops = await api.operations(txs[0].hash);
    const clawback = ops.find((op) => op.type === 'clawback');
    if (!clawback) return absent('no clawback record among the operations');
    if (clawback.amount === undefined) return absent('the clawback record carries no amount');
    // Whether the reserve accounting moved. Horizon serves an effect when a
    // sponsorship changes, so no such effect among this transaction's effects
    // is Horizon saying it did not: an absence that is an answer rather than a
    // silence.
    const effects = await api.effects(txs[0].hash);
    // Who holds the reserve is on the account's balance line, which is the
    // state now. It stands for this transaction only while the line has not
    // been touched since.
    const line = (await api.account(clawback.from)).balances?.find((b) => (
      b.asset_code === clawback.asset_code && b.asset_issuer === clawback.asset_issuer));
    if (line?.last_modified_ledger !== txs[0].ledger) {
      return unasked('the balance line has changed since this transaction, so Horizon no longer '
        + 'serves who held its reserve then');
    }
    const sponsorshipEffects = effects.filter((e) => /sponsorship/.test(String(e.type)));
    return value({
      amount_stroops: toStroops(clawback.amount),
      reserve_accounting_changed: sponsorshipEffects.length > 0,
      reserve_held_by: line.sponsor ?? clawback.from,
    });
  },

  X3: async (api, txs) => {
    const [op] = await api.operations(txs[0].hash);
    if (!op) return absent('Horizon serves no operation record for this transaction');
    if (op.to_muxed_id === undefined) {
      return absent('the path payment record carries no to_muxed_id field');
    }
    // The operation reports path [] for a payment that crossed one pool. What
    // filled it is in the effects.
    const fills = tradesOf(await api.effects(txs[0].hash), op.source_account);
    if (!fills.length) {
      return absent('the operation record reports path [] and no trade effect names what filled '
        + 'this payment');
    }
    const route = fills.map((e) => (e.type === 'liquidity_pool_trade' ? 'liquidity_pool' : 'order_book'));
    return value({ subaccount_id: String(op.to_muxed_id), route });
  },

  X4: async (api, txs) => {
    const ops = await api.operations(txs[0].hash);
    const create = ops.find((op) => op.type === 'create_claimable_balance');
    if (!create) return absent('no claimable balance creation among the operation records');
    if (create.source_account === undefined) {
      return absent('the record carries no operation source account');
    }
    // The balance itself, from the effect that names it, so that the two
    // transactions can be shown to be about the same one. Horizon renders the
    // id as hex and the ledger names it by strkey.
    const effects = await api.effects(txs[0].hash);
    const made = (effects ?? []).find((e) => e.type === 'claimable_balance_created');
    return value({
      created_by: create.source_account,
      balance_id: made?.balance_id ? balanceIdToStrkey(made.balance_id) : null,
    });
  },
};
