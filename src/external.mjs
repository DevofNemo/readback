// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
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
//   in   { shape, primary, transactions: [{ hash, envelope, result, meta }] }
//   out  { value } | { absent } | { unsupported } | { unmeasured }
//
// A non-zero exit, or output that is not one of those four, is a crash, and
// the runner reports it as such. That is the right outcome: a decoder that
// falls over is telling its operator something.
//
// The reply is read as the whole of stdout when that parses, and otherwise as
// its last line, so a reader may print its reply pretty-printed or may log
// ahead of it. What it may not do is log after it.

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
      // The two below are for a reader that works at the ingestion layer rather
      // than on raw bytes: that layer reads the enclosing ledger for its
      // sequence and close time, and charges fees out of the fee meta. A reader
      // that does not need them ignores them, which is why they are added here
      // rather than given a protocol of their own.
      fee_meta: t.xdr.fee_meta ?? '',
      ledger: t.ledger ?? 0,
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
    // it, so the buffers are capped. Capped by truncating what arrives, not by
    // checking the length before appending: one chunk can be arbitrarily large,
    // and a test on the length beforehand lets the whole of it through.
    const CAP = 4 * 1024 * 1024;
    const append = (current, chunk) => (current.length >= CAP
      ? current
      : (current + chunk).slice(0, CAP));
    child.stdout.on('data', (d) => { out = append(out, d); });
    child.stderr.on('data', (d) => { err = append(err, d); });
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
      const text = out.trim();
      let reply;
      let parsed = false;
      for (const candidate of [text, text.split('\n').pop() ?? '']) {
        try {
          reply = JSON.parse(candidate);
          parsed = true;
          break;
        } catch { /* try the next reading */ }
      }
      if (!parsed) {
        reject(new Error(`the reader printed something that is not a reply: ${text.slice(0, 160)}`));
        return;
      }
      // Written this way because `'value' in null` is a TypeError, and a reader
      // printing `null` is exactly the kind of thing this guard is for.
      if (!isReply(reply)) {
        // Marked as a fault of the bridge rather than of the decoder. A reader
        // whose reply this side cannot read has told us nothing about how it
        // decodes XDR, and recording it as the decoder crashing would put a
        // defect on somebody else's name for a protocol mistake of ours or
        // theirs in the plumbing, not in the thing under test. The commonest
        // way to land here is a struct field that serialises to nothing when
        // empty, which is a bug in the reader's glue and not in its SDK.
        const fault = new Error(
          'the reply names none of value, absent, unsupported or unmeasured: '
          + `${JSON.stringify(reply)?.slice(0, 120)}`);
        fault.adapter_fault = true;
        reject(fault);
        return;
      }
      resolve(reply);
    });

    child.stdin.end(JSON.stringify(request));
  });
}
