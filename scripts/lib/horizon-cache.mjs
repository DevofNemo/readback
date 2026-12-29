// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
//
// A local Horizon that asks the real one once per address and then repeats it.
//
// The mutation run and the guard suite put the corpus to every reader hundreds
// of times. Asked live each time, an answer that failed for a moment would read
// as a change this kit had caught, and the public service would be asked the
// same question all afternoon. Only a served record, or a plain "not found", is
// kept, so a failure upstream is asked again rather than remembered.

import http from 'node:http';

export const UPSTREAM = 'https://horizon-testnet.stellar.org';

/** Start it. Returns the address to hand to READBACK_HORIZON, and `close`. */
export async function startHorizonCache(upstream = process.env.READBACK_HORIZON || UPSTREAM) {
  const base = upstream.replace(/\/+$/, '');
  const kept = new Map();

  const ask = async (url) => {
    const res = await fetch(`${base}${url}`, {
      headers: { accept: 'application/json' }, signal: AbortSignal.timeout(30_000),
    });
    return {
      status: res.status,
      type: res.headers.get('content-type') ?? 'application/json',
      body: Buffer.from(await res.arrayBuffer()),
    };
  };

  const server = http.createServer(async (req, res) => {
    try {
      const reply = kept.get(req.url) ?? await ask(req.url);
      if (reply.status === 200 || reply.status === 404) kept.set(req.url, reply);
      res.writeHead(reply.status, { 'content-type': reply.type }).end(reply.body);
    } catch {
      // Closed rather than answered: to the reader this is a service that is down.
      res.destroy();
    }
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  // It must never be the thing that keeps a finished run alive.
  server.unref();
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    held: () => kept.size,
    close: () => { server.closeAllConnections(); server.close(); },
  };
}
