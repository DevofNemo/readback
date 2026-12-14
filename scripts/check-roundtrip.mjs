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
const BINARY = process.env.READBACK_RUST_BINARY
  ?? path.join(root, 'readers', 'rust', 'target', 'release', 'readback-rust');

/**
 * Hand one request to the reader on stdin and read its one reply off stdout.
 * Written out rather than borrowed from src/external.mjs because that helper
 * runs a subject the way the runner does, and this is not a subject: it asks
 * the same binary a different question, behind its own flag.
 */
function askRoundTrip(request) {
  return new Promise((resolve, reject) => {
    const child = spawn(BINARY, ['--round-trip']);
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`the reader exited ${code}: ${err.trim()}`));
      resolve(out);
    });
    child.stdin.end(JSON.stringify(request));
  });
}

async function main() {
  try {
    await access(BINARY);
  } catch {
    console.log('cannot run: readers/rust is not built.');
    console.log('build it with `npm run build:readers`, or `cargo build --release` in readers/rust.');
    process.exit(2);
  }

  const corpus = await loadCorpus();
  let blobs = 0;
  const failures = [];

  for (const shape of corpus.shapes) {
    const fixture = corpus.fixtures[shape.id];
    if (!fixture) continue;

    const request = requestFor(shape, fixture);
    let reply;
    try {
      reply = JSON.parse(await askRoundTrip(request));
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

  console.log(`shapes: ${corpus.shapes.length}`);
  console.log(`blobs decoded and re-encoded byte for byte: ${blobs}`);

  if (failures.length) {
    console.log('');
    console.log(`${failures.length} did not survive the round trip:`);
    for (const f of failures) console.log(`  ${f.shape}: ${f.why}`);
    process.exit(1);
  }

  // Recorded so that the published page states a result this script actually
  // reached, rather than a claim written by hand beside it. The report reads
  // this file; with no file, the page says the check has not been run.
  await writeFile(
    path.join(root, 'corpus', 'roundtrip.json'),
    `${JSON.stringify({
      checked_at: new Date().toISOString(),
      crate: 'stellar-xdr 30.0.0',
      shapes: corpus.shapes.length,
      blobs,
      corpus_digest: corpus.corpus_digest,
    }, null, 2)}\n`,
  );

  console.log('every stored blob round-trips through stellar-xdr unchanged.');
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
