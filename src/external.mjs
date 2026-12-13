// Running a subject that is not written in JavaScript.
//
// A reader in another language is a separate program. It receives one fixture
// as JSON on stdin and prints one reply as JSON on stdout, which keeps the
// language boundary a real process boundary: the Go decoder is measured as the
// Go decoder, not as something a Node library did on its behalf.
//
// The protocol is deliberately small, so that adding a reader in a fourth
// language is an afternoon rather than a project.
//
//   in   { shape, transactions: [{ hash, envelope, result, meta }] }
//   out  { value } | { absent } | { unsupported }
//
// A non-zero exit, or output that is not one of those three, is a crash, and
// the runner reports it as such. That is the right outcome: a decoder that
// falls over is telling its operator something.

import { spawn } from 'node:child_process';
import { isReply } from './verdict.mjs';
import fs from 'node:fs/promises';

/** Whether a built binary is actually there and executable. */
export async function binaryExists(binaryPath) {
  try {
    await fs.access(binaryPath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The fixture, reduced to what an external reader is given. */
export function requestFor(shape, fixture) {
  return {
    shape: shape.id,
    primary: shape.primary,
    transactions: fixture.transactions.map((t) => ({
      hash: t.hash,
      envelope: t.xdr.envelope,
      result: t.xdr.result,
      meta: t.xdr.meta ?? '',
    })),
  };
}

/**
 * Hand one request to a program and read back its reply.
 * Rejects on a non-zero exit or on unreadable output, which the runner records
 * as a crash.
 */
export function ask(binaryPath, request, { timeoutMs = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(binaryPath, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`the reader did not answer within ${timeoutMs}ms`));
    }, timeoutMs);

    // A reader that never stops talking should not take the process down with
    // it, so the buffers are capped.
    const CAP = 4 * 1024 * 1024;
    child.stdout.on('data', (d) => { if (out.length < CAP) out += d; });
    child.stderr.on('data', (d) => { if (err.length < CAP) err += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    // A reader that exits before reading its input makes this pipe break. That
    // is the child's problem and is reported by its exit code, not by an
    // unhandled error event here.
    child.stdin.on('error', () => {});
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`the reader exited ${code}: ${err.trim().split('\n').pop() ?? ''}`));
        return;
      }
      let reply;
      try {
        reply = JSON.parse(out.trim().split('\n').pop() ?? '');
      } catch {
        reject(new Error(`the reader printed something that is not a reply: ${out.trim().slice(0, 160)}`));
        return;
      }
      // Written this way because `'value' in null` is a TypeError, and a reader
      // printing `null` is exactly the kind of thing this guard is for.
      if (!isReply(reply)) {
        reject(new Error(
          `the reply names none of value, absent or unsupported: ${JSON.stringify(reply)?.slice(0, 120)}`));
        return;
      }
      resolve(reply);
    });

    child.stdin.end(JSON.stringify(request));
  });
}
