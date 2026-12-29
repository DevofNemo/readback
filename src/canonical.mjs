// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Ground truth comes from the canonical decoder and from nowhere else.
//
// Every expected answer in this kit is derived by handing base64 XDR to the
// Stellar CLI, which wraps Stellar's own Rust implementation of the
// XDR schema. The kit never derives an expected answer from a convenience library,
// because a library cannot be both the subject under test and the authority
// that decides whether it is right.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

export class CanonicalDecoderMissing extends Error {
  constructor() {
    super(
      'The Stellar CLI was not found on PATH. The kit derives ground truth from it '
      + 'and will not guess. Install stellar-cli 30 or newer, or run against '
      + 'fixtures that already carry their canonical decode.');
    this.name = 'CanonicalDecoderMissing';
  }
}

let cachedVersion = null;

/** The decoder's own version string, recorded in every fixture it produces. */
export async function decoderVersion() {
  if (cachedVersion) return cachedVersion;
  try {
    const { stdout } = await run('stellar', ['--version']);
    cachedVersion = stdout.trim().split('\n')[0];
    return cachedVersion;
  } catch (e) {
    if (e.code === 'ENOENT') throw new CanonicalDecoderMissing();
    throw e;
  }
}

// The CLI reads the blob from stdin, which execFile only supplies through its
// input option on some platforms. Writing it explicitly keeps behaviour the
// same everywhere.
export async function decodeStdin(type, base64) {
  const { spawn } = await import('node:child_process');
  return new Promise((resolve, reject) => {
    const child = spawn('stellar', [
      'xdr', 'decode', '--type', type,
      '--input', 'single-base64', '--output', 'json',
    ]);
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => {
      reject(e.code === 'ENOENT' ? new CanonicalDecoderMissing() : e);
    });
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`canonical decode of ${type} failed: ${err.trim().split('\n')[0]}`));
        return;
      }
      try { resolve(JSON.parse(out)); } catch (e) { reject(e); }
    });
    // A child that exits before reading its input breaks this pipe. A stream
    // error event bypasses the surrounding try/catch and takes the process down
    // with a stack trace, in place of the handled message this code was written
    // to produce. src/external.mjs had this handler; its five siblings did not.
    child.stdin.on('error', () => {});
    child.stdin.end(base64);
  });
}

/**
 * Decode a file of framed XDR records, as stellar-core writes its goldens.
 *
 * stellar-core's captured LedgerCloseMeta files are not single blobs and not
 * base64: each record is preceded by an RFC 1831 record mark, and one file
 * holds several. Passing one to the decoder as a single value fails with
 * "xdr value invalid", which reads like a corrupt golden rather than the wrong
 * framing, so this exists to keep that mistake from being made again.
 *
 * Returns one decoded record per frame, in file order.
 */
export async function decodeFramedFile(type, bytes) {
  const { spawn } = await import('node:child_process');
  return new Promise((resolve, reject) => {
    const child = spawn('stellar', [
      'xdr', 'decode', '--type', type,
      '--input', 'stream-framed', '--output', 'json',
    ]);
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => {
      reject(e.code === 'ENOENT' ? new CanonicalDecoderMissing() : e);
    });
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`canonical decode of framed ${type} failed: ${err.trim().split('\n')[0]}`));
        return;
      }
      try {
        resolve(out.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)));
      } catch (e) { reject(e); }
    });
    // A child that exits before reading its input breaks this pipe. A stream
    // error event bypasses the surrounding try/catch and takes the process down
    // with a stack trace, in place of the handled message this code was written
    // to produce. src/external.mjs had this handler; its five siblings did not.
    child.stdin.on('error', () => {});
    child.stdin.end(bytes);
  });
}
