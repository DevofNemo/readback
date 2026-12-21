// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Round-trip every stored byte through the canonical Rust implementation.
//
// Everything else in this kit argues about what a transaction MEANS. This
// script argues about something earlier and more basic: that the bytes in the
// corpus are a faithful recording in the first place. Each stored blob is
// decoded by the stellar-xdr crate and encoded again, and the result has to
// match the stored base64 exactly. A blob that comes back different, or that
// does not decode at all, is not evidence of anything, whatever verdict the
// runner later reaches from it.
//
// Decoding is strict in that crate: trailing bytes and unknown union arms are
// refused rather than skipped, so a blob that decodes decoded as the type it
// claimed to be.
//
// This answers the first half of the published acceptance test for a shared
// corpus. The second half, agreement with stellar-core's own golden files,
// needs a core binary this kit does not build, and is recorded as a limit in
// corpus/limits.json rather than claimed here.

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { access, writeFile } from 'node:fs/promises';
import { loadCorpus } from '../src/runner.mjs';
import { requestFor } from '../src/external.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Two implementations, by different people, in different languages. A corpus
// whose bytes survive one decoder shows that decoder to be self-consistent; a
// corpus whose bytes survive two independent ones is evidence about the bytes.
const DECODERS = [
  {
    id: 'stellar-xdr (Rust)',
    binary: process.env.READBACK_RUST_BINARY
      ?? path.join(root, 'readers', 'rust', 'target', 'release', 'readback-rust'),
    build: '`npm run build:readers`, or `cargo build --release` in readers/rust',
  },
  {
    id: 'go-stellar-sdk (Go)',
    binary: process.env.READBACK_GO_BINARY
      ?? path.join(root, 'readers', 'go', 'readback-go'),
    build: '`npm run build:readers`, or `go build -o readback-go .` in readers/go',
  },
];

/**
 * Hand one request to the reader on stdin and read its one reply off stdout.
 * Written out rather than borrowed from src/external.mjs because that helper
 * runs a subject the way the runner does, and this is not a subject: it asks
 * the same binary a different question, behind its own flag.
 */
function askRoundTrip(binary, request) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, ['--round-trip']);
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`the reader exited ${code}: ${err.trim()}`));
      resolve(out);
    });
    // A child that exits before reading its input breaks this pipe. A stream
    // error event bypasses the surrounding try/catch and takes the process down
    // with a stack trace, in place of the handled message this code was written
    // to produce. src/external.mjs had this handler; its five siblings did not.
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(request));
  });
}

async function main() {
  // --require turns a missing decoder into a failure. Without it a missing one
  // is a skip, which is what a clone has before the readers are built: a judge
  // following the README runs the release chain on a fresh clone, and this is
  // its first step. It used to exit 2 there and take the whole chain down
  // before anything had been measured. CI passes --require, so a decoder that
  // is supposed to be there and is not still fails the build.
  const required = process.argv.includes('--require');

  const available = [];
  const missing = [];
  for (const d of DECODERS) {
    try {
      await access(d.binary);
      available.push(d);
    } catch {
      missing.push(d);
    }
  }

  if (missing.length) {
    for (const d of missing) {
      console.log(`${d.id} is not built, so the stored bytes were not checked against it.`);
      console.log(`  build it with ${d.build}`);
    }
    if (required) {
      console.log('');
      console.log('--require was given, so a decoder that is not built is a failure.');
      process.exit(1);
    }
  }

  if (available.length === 0) {
    console.log('no decoder is built, so the stored bytes were not checked at all.');
    console.log('`npm run build:readers` builds them; this step is skipped until then.');
    process.exit(0);
  }

  const corpus = await loadCorpus();
  const results = [];

  for (const decoder of available) {
    let blobs = 0;
    const failures = [];

    for (const shape of corpus.shapes) {
      const fixture = corpus.fixtures[shape.id];
      if (!fixture) continue;

      const request = requestFor(shape, fixture);
      let reply;
      try {
        reply = JSON.parse(await askRoundTrip(decoder.binary, request));
      } catch (e) {
        failures.push({ shape: shape.id, why: `the reader could not be asked: ${e.message}` });
        continue;
      }

      const answer = reply.value;
      if (!answer || answer.round_trips !== true) {
        for (const why of answer?.failures ?? [reply.unsupported ?? 'no answer']) {
          failures.push({ shape: shape.id, why });
        }
        blobs += answer?.blobs_checked ?? 0;
        continue;
      }
      blobs += answer.blobs_checked;
    }

    results.push({ decoder, blobs, failures });
    console.log(`${decoder.id}: ${blobs} blob(s) decoded and re-encoded byte for byte`
      + (failures.length ? `, ${failures.length} failed` : ''));
    for (const f of failures) console.log(`  ${f.shape}: ${f.why}`);
  }

  const broken = results.filter((r) => r.failures.length > 0);
  if (broken.length) {
    console.log('');
    console.log('the stored bytes did not survive every decoder, so they are not a faithful recording.');
    process.exit(1);
  }

  // The two have to agree on how much there was to check, not merely each
  // report success. One decoder quietly skipping a blob the other reads would
  // otherwise look like two confirmations.
  const counts = new Set(results.map((r) => r.blobs));
  if (counts.size > 1) {
    console.log('');
    console.log('the decoders disagree on how many blobs there were to check:');
    for (const r of results) console.log(`  ${r.decoder.id}: ${r.blobs}`);
    console.log('one of them is skipping something the other reads, which has to be understood');
    console.log('before either count means anything.');
    process.exit(1);
  }

  const blobs = results[0].blobs;
  // Only a full run writes the record the published page reads. A partial run
  // is honest output on the terminal, but it must not quietly replace a
  // stronger claim on the page with a weaker one.
  if (missing.length) {
    console.log('');
    console.log(`every stored blob round-trips unchanged through ${results.length} of `
      + `${DECODERS.length} decoders. corpus/roundtrip.json was left alone, because the page `
      + 'should not report fewer authorities than it last had.');
    return;
  }
  await writeFile(
    path.join(root, 'corpus', 'roundtrip.json'),
    `${JSON.stringify({
      checked_at: new Date().toISOString(),
      decoders: results.map((r) => r.decoder.id),
      shapes: corpus.shapes.length,
      blobs,
      corpus_digest: corpus.corpus_digest,
    }, null, 2)}\n`,
  );

  console.log('');
  console.log(`every stored blob round-trips unchanged through ${results.length} independent `
    + 'implementations.');
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
