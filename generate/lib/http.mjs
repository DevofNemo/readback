// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// One GET of a JSON document, bounded in time and in size.

const LIMIT_MS = Number(process.env.READBACK_TIMEOUT_MS) || 30000;
const MAX_BODY = 16 * 1024 * 1024;

/** The parsed body. A refusal carries the HTTP status it came with, if any. */
export async function getJson(url) {
  // A redirect is refused: what comes back is written into a published record,
  // and it has to have come from the host that record names.
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(LIMIT_MS) });
  if (!res.ok) {
    await res.body?.cancel();
    throw Object.assign(new Error(`GET ${url} -> ${res.status}`), { status: res.status });
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error(`GET ${url}: the reply is over ${MAX_BODY} bytes`);
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
