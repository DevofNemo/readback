// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Call every builder without a network, and see how far each one gets.
//
// The builders are the largest piece of code in this project that nothing runs
// between captures: 1306 lines that ran when the corpus was built and have not
// run since, because capturing needs a funded testnet and rewrites the
// fixtures. A rehearsal that submitted transactions to prove they still work
// would be a worse cure than the disease.
//
// So this points the chain helper at a closed port and calls every build().
// Each one fails, which is the point: what matters is where. A builder that
// reaches its first call to friendbot or Horizon and fails there has run its
// own code, resolved its imports and constructed whatever it builds before the
// first request. A builder that fails with a ReferenceError or a TypeError
// failed before that, on something this rehearsal can see and nobody else
// would until the next capture.
//
//   node generate/rehearse.mjs          every builder
//   node generate/rehearse.mjs A1 F7    just these
//   node generate/rehearse.mjs --json   a document rather than a report
//
// It submits nothing. If the endpoints are not overridden it refuses to run,
// because the whole point is that it cannot reach a real network.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const wanted = argv.filter((a) => !a.startsWith('--'));

const DEAD = 'https://127.0.0.1:9';
if (process.env.READBACK_CAPTURE_HORIZON !== DEAD
  || process.env.READBACK_CAPTURE_FRIENDBOT !== DEAD) {
  console.error('rehearse: run this with the endpoints pointed at a closed port, so that');
  console.error('nothing can reach testnet:');
  console.error('');
  console.error(`  READBACK_CAPTURE_HORIZON=${DEAD} READBACK_CAPTURE_FRIENDBOT=${DEAD} \\`);
  console.error('    node generate/rehearse.mjs');
  process.exit(2);
}

const dir = path.join(root, 'generate', 'shapes');
const builders = [];
for (const file of (await fs.readdir(dir)).filter((f) => f.endsWith('.mjs')).sort()) {
  const mod = await import(path.join(dir, file));
  for (const builder of mod.default) {
    if (wanted.length === 0 || wanted.includes(builder.id)) {
      builders.push({ ...builder, file: `generate/shapes/${file}` });
    }
  }
}

if (builders.length === 0) {
  console.error(`rehearse: no builder named ${wanted.join(', ')}.`);
  process.exit(2);
}

// A failure that happened at the first request, rather than before it. The
// chain helper's own messages are plain Errors it writes itself; anything from
// the SDK about a connection is the same thing one layer down.
const REACHED_THE_NETWORK = [
  /friendbot would not fund/i,
  /never appeared in Horizon/i,
  /did not settle/i,
  /ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|socket hang up|fetch failed/i,
  /Network ?Error|timeout|certificate|TLS|SSL/i,
  /Horizon|horizon-testnet|127\.0\.0\.1/,
];

// Run them together: each one spends its retry budget waiting on a closed
// port, and fifty-four of those in sequence is eight minutes of waiting for
// nothing.
const results = await Promise.all(builders.map(async (builder) => {
  try {
    await builder.build();
    return { id: builder.id, file: builder.file, reached: 'submitted', detail: null };
  } catch (e) {
    const message = String(e?.message ?? e);
    const kind = e?.constructor?.name ?? typeof e;
    const network = REACHED_THE_NETWORK.some((p) => p.test(message));
    return {
      id: builder.id,
      file: builder.file,
      reached: network ? 'the network' : 'nothing',
      kind,
      detail: message.slice(0, 160),
    };
  }
}));
results.sort((a, b) => a.id.localeCompare(b.id));

const short = results.filter((r) => r.reached === 'nothing');
const submitted = results.filter((r) => r.reached === 'submitted');

if (asJson) {
  console.log(JSON.stringify({
    rehearsed: results.length,
    reached_the_network: results.length - short.length - submitted.length,
    fell_short: short.length,
    results,
  }, null, 2));
} else {
  console.log(`rehearsed ${results.length} builders against a closed port`);
  console.log(`  ${results.length - short.length - submitted.length} reached their first request`);
  if (submitted.length) {
    console.log(`  ${submitted.length} claim to have submitted something, which cannot be true here`);
    for (const r of submitted) console.log(`    ${r.id}  ${r.file}`);
  }
  if (short.length) {
    console.log(`  ${short.length} failed before reaching the network:`);
    for (const r of short) console.log(`    ${r.id.padEnd(4)} ${r.kind}: ${r.detail}`);
  }
  if (!short.length && !submitted.length) {
    console.log('\nevery builder ran its own code as far as its first request');
  }
}

process.exit(short.length || submitted.length ? 1 : 0);
