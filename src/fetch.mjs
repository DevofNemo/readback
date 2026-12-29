// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Fetching raw XDR from the network.
//
// Two sources, for a reason worth stating. Horizon serves the envelope and the
// result but returns null for result_meta_xdr on every transaction this kit has
// tested, while still returning the fee meta. The ledger entry changes, which
// several shapes depend on, are only available from the Soroban RPC
// getTransaction method. A kit that took meta from Horizon alone would conclude
// that half its corpus has no observable effect.

import { transactionHash, ledgerSequence } from './validate.mjs';

// A request that never returns hangs capture, and in CI hangs the job until the
// runner kills it, which reads as a mysterious failure rather than a timeout.
const TIMEOUT_MS = Number(process.env.READBACK_TIMEOUT_MS ?? 30000);

// The public network has no default RPC here on purpose. Horizon's own address
// is a matter of record; a public Soroban RPC is somebody's service, and this
// project has never reached one from the environment it was built in. Shipping
// an endpoint nobody has tested, in a kit about software that trusts what it
// has not checked, would be the joke writing itself. Supply one if you need it.
const DEFAULTS = {
  testnet: {
    horizon: 'https://horizon-testnet.stellar.org',
    rpc: 'https://soroban-testnet.stellar.org',
  },
  public: {
    horizon: 'https://horizon.stellar.org',
    rpc: null,
  },
};

export function endpoints(network = 'testnet', overrides = {}) {
  const base = DEFAULTS[network];
  if (!base) {
    throw new Error(`unknown network: ${network}. Known: ${Object.keys(DEFAULTS).join(', ')}`);
  }
  return { ...base, ...overrides };
}

async function request(url, init = {}) {
  const abort = AbortSignal.timeout(TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: abort });
  } catch (e) {
    if (e?.name === 'TimeoutError' || abort.aborted) {
      throw new Error(`${url} did not answer within ${TIMEOUT_MS}ms`);
    }
    // fetch says only "fetch failed"; the reason is on the cause.
    const why = e?.cause?.code ?? e?.cause?.message;
    if (why) throw new Error(`${url} could not be reached: ${why}`, { cause: e });
    throw e;
  }
}

async function getJson(url) {
  const res = await request(url);
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`GET ${url} -> ${res.status}`);
    err.status = res.status;
    err.body = body.slice(0, 400);
    throw err;
  }
  return res.json();
}

async function rpcCall(url, method, params) {
  const res = await request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`${method} -> HTTP ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(`${method} -> ${body.error.message ?? JSON.stringify(body.error)}`);
  return body.result;
}

/**
 * Everything the kit needs about one transaction, in raw base64 XDR.
 * meta is null when neither source serves it, which is recorded rather than
 * worked around.
 */
export async function transactionXdr(hash, { horizon, rpc }) {
  transactionHash(hash);
  const record = await getJson(`${horizon}/transactions/${hash}`);

  let meta = record.result_meta_xdr ?? null;
  let metaSource = meta ? 'horizon' : null;
  // Why the meta is missing, when it is. Swallowing this would repeat the
  // mistake the kit is about: "the network does not serve meta for this" and
  // "we could not ask" are different facts, and a fixture recording the first
  // when the second happened is a quiet lie about the ledger.
  let metaGap = meta ? null : 'horizon served result_meta_xdr as null';

  if (!meta && rpc) {
    try {
      const tx = await rpcCall(rpc, 'getTransaction', { hash });
      if (tx?.resultMetaXdr) {
        meta = tx.resultMetaXdr;
        metaSource = 'rpc';
        metaGap = null;
      } else {
        metaGap = `${metaGap}; the rpc answered with no resultMetaXdr`
          + `${tx?.status ? ` (status ${tx.status})` : ''}`;
      }
    } catch (e) {
      // The RPC keeps a short retention window, so an older transaction
      // genuinely has none. A refused or unreachable RPC looks identical from
      // here, so the reason travels with the record instead of being guessed at.
      metaGap = `${metaGap}; asking the rpc failed: ${String(e.message ?? e).slice(0, 160)}`;
    }
  } else if (!meta && !rpc) {
    metaGap = `${metaGap}; no rpc endpoint is configured for this network`;
  }

  return {
    hash,
    ledger: record.ledger,
    successful: record.successful,
    created_at: record.created_at,
    envelope: record.envelope_xdr,
    result: record.result_xdr,
    fee_meta: record.fee_meta_xdr ?? null,
    meta,
    meta_source: metaSource,
    meta_gap: metaGap,
  };
}

/** The header of one ledger, which is where the millisecond close time lives. */
export async function ledgerHeaderXdr(sequence, { rpc }) {
  const result = await rpcCall(rpc, 'getLedgers', {
    startLedger: ledgerSequence(sequence),
    pagination: { limit: 1 },
  });
  const first = result?.ledgers?.[0];
  if (!first?.headerXdr) throw new Error(`no header served for ledger ${sequence}`);
  return { sequence: first.sequence, header: first.headerXdr };
}

