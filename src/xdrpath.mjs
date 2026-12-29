// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Navigating the canonical decoder's JSON.
//
// The decoder renders XDR unions as single-key objects, so reading a value
// means knowing which arm you are in. These helpers exist so that the shape
// checks read as statements about the ledger rather than as object spelunking,
// and so that a wrong assumption about an arm fails loudly instead of yielding
// undefined.

/** The transaction body, whether or not it is wrapped in a fee-bump envelope. */
export function txBody(envelope) {
  if (envelope?.tx?.tx) return envelope.tx.tx;
  if (envelope?.tx_v0?.tx) return envelope.tx_v0.tx;
  const inner = envelope?.tx_fee_bump?.tx?.inner_tx;
  if (inner?.tx?.tx) return inner.tx.tx;
  throw new Error('envelope carries no recognisable transaction body');
}

export function isFeeBump(envelope) {
  return Boolean(envelope?.tx_fee_bump);
}

export function feeBumpSource(envelope) {
  const s = envelope?.tx_fee_bump?.tx?.fee_source;
  if (!s) throw new Error('envelope is not a fee bump');
  return s;
}

export function operations(envelope) {
  return txBody(envelope).operations ?? [];
}

/**
 * The single-key arm of an operation body, as {kind, value}.
 * A void arm decodes to a bare string, which is reported with value null.
 */
export function opArm(op) {
  const body = op?.body;
  if (typeof body === 'string') return { kind: body, value: null };
  const keys = Object.keys(body ?? {});
  if (keys.length !== 1) throw new Error(`operation body has ${keys.length} arms, expected 1`);
  return { kind: keys[0], value: body[keys[0]] };
}

export function opKinds(envelope) {
  return operations(envelope).map((op) => opArm(op).kind);
}


/** The single-key arm of any decoded union, as {kind, value}. */
export function arm(union, what = 'union') {
  if (typeof union === 'string') return { kind: union, value: null };
  const keys = Object.keys(union ?? {});
  if (keys.length !== 1) throw new Error(`${what} has ${keys.length} arms, expected 1`);
  return { kind: keys[0], value: union[keys[0]] };
}

/** Operation results, from a successful or a failed transaction alike. */
export function opResults(result) {
  const r = result?.result;
  if (typeof r === 'string') return [];
  const keys = Object.keys(r ?? {});
  if (!keys.length) return [];
  const value = r[keys[0]];
  return Array.isArray(value) ? value : [];
}

/** The inner arm of one operation result, as {kind, value}. */
export function opResultArm(opResult) {
  const inner = opResult?.op_inner ?? opResult;
  return arm(inner, 'operation result');
}


/** Every ledger entry change in the meta, flattened, with its kind. */
function ledgerChanges(meta) {
  if (!meta) return [];
  const out = [];
  const visit = (node) => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!node || typeof node !== 'object') return;
    for (const [k, v] of Object.entries(node)) {
      if (k === 'changes' && Array.isArray(v)) {
        for (const change of v) {
          const { kind, value } = arm(change, 'ledger entry change');
          out.push({ kind, value });
        }
        continue;
      }
      visit(v);
    }
  };
  visit(meta);
  return out;
}

/** Ledger entry changes narrowed to one entry type, such as trust_line. */
export function changesOfType(meta, entryType) {
  const hits = [];
  for (const change of ledgerChanges(meta)) {
    const data = change.value?.data ?? change.value?.key ?? change.value;
    if (data && typeof data === 'object' && entryType in data) {
      hits.push({
        change: change.kind,
        entry: data[entryType],
        // On the ledger entry around the data, not inside it: a trustline's own
        // ext stays v0 while the entry names who pays its reserve.
        sponsor: change.value?.ext?.v1?.sponsoring_id ?? null,
      });
    }
  }
  return hits;
}

/**
 * Contract events in the meta, as {contract, topics, data}.
 *
 * Diagnostic events are deliberately left out. They are a debugging channel,
 * they are not guaranteed to be present, and counting them inflates the answer
 * to any question about what a transaction actually emitted.
 */
export function contractEvents(meta) {
  if (!meta) return [];
  const inner = arm(meta, 'transaction meta').value ?? meta;
  const raw = [
    ...(inner.events ?? []),
    ...(inner.operations ?? []).flatMap((op) => op.events ?? []),
  ];
  return raw.map((entry) => {
    const event = entry.event ?? entry;
    const bodyArm = arm(event.body ?? {}, 'contract event body');
    const b = bodyArm.value ?? {};
    return {
      contract: event.contract_id ?? null,
      stage: entry.stage ?? null,
      topics: b.topics ?? [],
      data: b.data ?? null,
    };
  });
}

/** The first topic of an event, when it is a symbol, such as transfer or mint. */
export function eventName(event) {
  // The optional chain guarded `topics` and not `event`, so a reader that
  // answered with a list holding a null where an event should be reached the
  // grader as `Cannot read properties of null (reading 'topics')`, recorded
  // against the subject with a message that names no event, no shape and no
  // field. Every other throw in this file is a plain Error that says what
  // arrived, and the events come from the subject's own answer, so this one
  // belongs to it too; it just has to say so.
  if (event === null || typeof event !== 'object') {
    throw new Error(`an event is ${event === null ? 'null' : typeof event}`
      + ' rather than an object with topics');
  }
  const first = event.topics?.[0];
  if (first && typeof first === 'object' && 'symbol' in first) return first.symbol;
  return null;
}

/** Every asset rendered as a canonical code:issuer string, or 'native'. */
export function assetName(asset) {
  if (typeof asset === 'string') return asset;
  const { kind, value } = arm(asset, 'asset');
  if (kind === 'native') return 'native';
  if (value?.asset_code !== undefined) return `${value.asset_code}:${value.issuer}`;
  if (value?.liquidity_pool_id ?? value?.liquidityPoolId) {
    return `pool:${value.liquidity_pool_id ?? value.liquidityPoolId}`;
  }
  return kind;
}

/** Depth-first search for every value under a key name, at any depth. */
function collect(node, key, out = []) {
  if (Array.isArray(node)) { node.forEach((n) => collect(n, key, out)); return out; }
  if (!node || typeof node !== 'object') return out;
  for (const [k, v] of Object.entries(node)) {
    if (k === key) out.push(v);
    collect(v, key, out);
  }
  return out;
}

/** The first value under a key name, or undefined. */
export function first(node, key) {
  return collect(node, key)[0];
}
