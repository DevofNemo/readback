// Fetching raw XDR from the network.
//
// Two sources, for a reason worth stating. Horizon serves the envelope and the
// result but returns null for result_meta_xdr on every transaction this kit has
// tested, while still returning the fee meta. The ledger entry changes, which
// several shapes depend on, are only available from the Soroban RPC
// getTransaction method. A kit that took meta from Horizon alone would conclude
// that half its corpus has no observable effect.

import { transactionHash, ledgerSequence } from './validate.mjs';

const DEFAULTS = {
  testnet: {
    horizon: 'https://horizon-testnet.stellar.org',
    rpc: 'https://soroban-testnet.stellar.org',
  },
  public: {
    horizon: 'https://horizon.stellar.org',
    rpc: 'https://mainnet.sorobanrpc.com',
  },
};

export function endpoints(network = 'testnet', overrides = {}) {
  const base = DEFAULTS[network];
  if (!base) throw new Error(`unknown network: ${network}`);
  return { ...base, ...overrides };
}

async function getJson(url) {
  const res = await fetch(url);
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
  const res = await fetch(url, {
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

  if (!meta && rpc) {
    try {
      const tx = await rpcCall(rpc, 'getTransaction', { hash });
      if (tx?.resultMetaXdr) {
        meta = tx.resultMetaXdr;
        metaSource = 'rpc';
      }
    } catch {
      // The RPC keeps a short retention window. An older transaction simply
      // has no meta available, which the caller records as such.
    }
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

export async function latestLedger({ rpc }) {
  const r = await rpcCall(rpc, 'getLatestLedger');
  return r.sequence;
}
