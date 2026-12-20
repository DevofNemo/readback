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
// So this runs every build() with the chain helper in its build-everything,
// send-nothing mode. Almost all of what a builder does is local: a muxed
// address, an operation, a precondition, the arguments to a contract call are
// all assembled and signed here, and only the submission needs a ledger. In
// that mode the three places that touch the network stand aside, the accounts
// are invented, the sequence numbers are counted locally, and each builder runs
// its own code from end to end and hands back the hashes its envelopes would
// have had.
//
// Simulation is the one thing here that genuinely needs a host, and three
// shapes assemble their own authorization out of what it returns. The stand-in
// answers with an empty simulation of the right shape: no authorization
// entries, a void return, no resource footprint. Those three therefore assemble
// an envelope with no authorization in it, which is not the envelope the corpus
// holds, and is every line of the builder that decides what that envelope is.
//
//   node generate/rehearse.mjs          every builder
//   node generate/rehearse.mjs A1 F7    just these
//   node generate/rehearse.mjs --json   a document rather than a report
//
// It submits nothing. If the mode is not switched on it refuses to run, because
// the whole point is that it cannot reach a real network, and the scripts that
// write to the corpus refuse to run while it is on.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const wanted = argv.filter((a) => !a.startsWith('--'));

const DEAD = 'https://127.0.0.1:9';
if (process.env.READBACK_CAPTURE_DRY !== '1'
  || process.env.READBACK_CAPTURE_HORIZON !== DEAD
  || process.env.READBACK_CAPTURE_FRIENDBOT !== DEAD) {
  console.error('rehearse: run this in the send-nothing mode, with the endpoints pointed at');
  console.error('a closed port as well, so that nothing can reach testnet by any route:');
  console.error('');
  console.error('  READBACK_CAPTURE_DRY=1 \\');
  console.error(`    READBACK_CAPTURE_HORIZON=${DEAD} READBACK_CAPTURE_FRIENDBOT=${DEAD} \\`);
  console.error('    node generate/rehearse.mjs');
  process.exit(2);
}

const dir = path.join(root, 'generate', 'shapes');
const builders = [];
for (const file of (await fs.readdir(dir)).filter((f) => f.endsWith('.mjs')).sort()) {
  // As a file URL: an absolute path is not a module specifier on Windows,
  // which src/runner.mjs already says in the comment beside its own import.
  const mod = await import(pathToFileURL(path.join(dir, file)).href);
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

// A builder that still reaches the network in this mode has a call this mode
// does not cover, which is worth knowing as much as a failure is.
const STILL_REACHED_OUT = [
  /friendbot would not fund/i,
  /never appeared in Horizon/i,
  /never settled/i,
  /ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|socket hang up|fetch failed/i,
  /Network ?Error|timeout|certificate|TLS|SSL/i,
];

const results = await Promise.all(builders.map(async (builder) => {
  try {
    const hashes = await builder.build();
    const made = [hashes].flat().filter((h) => typeof h === 'string');
    return {
      id: builder.id,
      file: builder.file,
      reached: made.every((h) => /^[0-9a-f]{64}$/.test(h)) && made.length > 0
        ? 'the end'
        : 'the end, without a usable hash',
      hashes: made.length,
      detail: null,
    };
  } catch (e) {
    const message = String(e?.message ?? e);
    return {
      id: builder.id,
      file: builder.file,
      reached: /needs a host|not covered by the send-nothing mode/.test(message)
        ? 'what this mode cannot reach'
        : STILL_REACHED_OUT.some((p) => p.test(message)) ? 'the network' : 'nothing',
      kind: e?.constructor?.name ?? typeof e,
      detail: message.slice(0, 160),
    };
  }
}));
results.sort((a, b) => a.id.localeCompare(b.id));

const short = results.filter((r) => r.reached === 'nothing');
const submitted = results.filter((r) => r.reached === 'the network');
const incomplete = results.filter((r) => r.reached === 'the end, without a usable hash');
// Three shapes assemble their own authorization and have to simulate the call
// to do it, which needs a contract host. That is a limit of the rehearsal, not
// a fault in the builder, and it is counted and named rather than hidden in
// with the failures.
const needsAHost = results.filter((r) => r.reached === 'what this mode cannot reach');

const whole = results.filter((r) => r.reached === 'the end');

if (asJson) {
  console.log(JSON.stringify({
    rehearsed: results.length,
    ran_to_the_end: whole.length,
    without_a_hash: incomplete.length,
    reached_the_network: submitted.length,
    needs_a_host: needsAHost.length,
    fell_short: short.length,
    results,
  }, null, 2));
} else {
  console.log(`rehearsed ${results.length} builders with nothing to send to`);
  console.log(`  ${whole.length} built every transaction they exist to build`);
  if (incomplete.length) {
    console.log(`  ${incomplete.length} finished without handing back a transaction hash:`);
    for (const r of incomplete) console.log(`    ${r.id.padEnd(4)} ${r.file}`);
  }
  if (submitted.length) {
    console.log(`  ${submitted.length} still reached for the network, which this mode does not cover:`);
    for (const r of submitted) console.log(`    ${r.id.padEnd(4)} ${r.detail}`);
  }
  if (needsAHost.length) {
    console.log(`  ${needsAHost.length} need something this mode has not:`);
    for (const r of needsAHost) console.log(`    ${r.id.padEnd(4)} ${r.detail}`);
  }
  if (short.length) {
    console.log(`  ${short.length} failed on their own code:`);
    for (const r of short) console.log(`    ${r.id.padEnd(4)} ${r.kind}: ${r.detail}`);
  }
  if (whole.length === results.length) {
    console.log('\nevery builder ran from end to end');
  } else if (!short.length && !submitted.length && !incomplete.length) {
    console.log(`\n${whole.length} of ${results.length} ran from end to end; the rest need a host`);
  }
}

// A builder that needs a host has not failed. One that fell over on its own
// code, reached for a network this mode does not cover, or finished without a
// transaction to show for it, has.
process.exit(short.length || submitted.length || incomplete.length ? 1 : 0);
