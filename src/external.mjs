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
//   out  { value } | { absent } | { elsewhere } | { unsupported } | { unasked } | { unmeasured }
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
 * How long a reader behind this bridge is given to answer one shape.
 *
 * The same limit the runner applies, read from the same place, because this
 * had a hard-coded twenty seconds of its own. Two documents told readers that
 * `READBACK_ANSWER_TIMEOUT_MS` moves the limit and `0` removes it; it moved the
 * runner's and never reached here, so every reader behind the stdin protocol
 * was cut off at twenty seconds whatever the variable said. That is each of the
 * four compiled subjects, and every reader written by following the adapter
 * page, which is the audience the promise was made to.
 *
 * Read on each call rather than when this file loads, so setting it takes
 * effect for the next run instead of the next process. A 0 removes the limit,
 * as documented.
 */
const answerTimeoutMs = () => {
  const raw = process.env.READBACK_ANSWER_TIMEOUT_MS;
  if (raw === undefined || raw.trim() === '') return 120000;
  // Only an explicit 0 removes the limit. A negative number used to pass the
  // >= 0 test and a non-number fell back correctly, which meant the two kinds
  // of typo behaved differently and one of them took the guard off.
  if (raw.trim() === '0') return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 120000;
};

/**
 * Hand one request to a program and read back its reply.
 * Rejects on a non-zero exit or on unreadable output, which the runner records
 * as a crash.
 */
/**
 * Kill a reader and anything it started.
 *
 * The negative pid addresses the process group, which exists because the
 * child was spawned detached. If the group is already gone the kill throws
 * ESRCH, which is the outcome we wanted, and the fallback covers a platform
 * where group signalling is not available.
 */
function killGroup(child) {
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
}

export function ask(binaryPath, request, { timeoutMs = answerTimeoutMs() } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    // detached, so the reader gets a process group of its own and the kill
    // below can reach its children.
    //
    // An adapter is invited to be "a separate program in any language", which
    // in practice means a wrapper script. SIGKILL to the wrapper alone left
    // its child holding the inherited stdout and stderr pipes, so those
    // handles never closed and the whole run hung after printing its result:
    // the cell was graded, the summary and the result hash printed, and the
    // process then sat there until CI killed the job. A timeout that turns a
    // slow reader into a hung run is worse than no timeout, because it is the
    // failure this kit exists to measure, in this kit.
    //
    // scripts/check-guards.mjs and scripts/mutate.mjs had both already hit
    // this and fixed it the same way; this file was never updated.
    const child = spawn(binaryPath, [], { stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    let out = '';
    let err = '';
    // Answered, not crashed: a reader this side cut off has not been measured,
    // and recording a crash would claim its operator saw an error that never
    // happened. The runner's own per-cell limit reaches the same verdict, and
    // the two said different things about the same event until now.
    // A limit of zero removes it, which is what both documents promise and
    // what the runner already does. setTimeout(fn, 0) fires on the next tick,
    // so passing it straight through would have killed the reader at once:
    // exactly backwards from "0 removes the limit".
    const timer = timeoutMs > 0 ? setTimeout(() => {
      if (settled) return;
      // Marked settled here. This branch was the one path that resolved
      // without setting the flag, so the close handler ran afterwards and
      // called reject on an already-resolved promise.
      settled = true;
      killGroup(child);
      resolve({ unmeasured: `the reader did not answer within ${timeoutMs}ms` });
    }, timeoutMs) : null;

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
    child.on('error', (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(e);
    });
    // A reader that exits before reading its input makes this pipe break. That
    // is the child's problem and is reported by its exit code, not by an
    // unhandled error event here.
    child.stdin.on('error', () => {});
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`the reader exited ${code}: ${err.trim().split('\n').pop() ?? ''}`));
        return;
      }
      const text = out.trim();
      let reply;
      let parsed = false;
      // The whole of stdout first, for a reader that prints the reply and
      // nothing else. Then each line, last to first: readers print log lines
      // around their answer, and the answer is as often above the noise as
      // below it. Reading only the last line accepted a prelude and threw away
      // a reply with anything printed after it, which then reached the grader
      // as the subject crashing.
      const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
      for (const candidate of [text, ...lines.reverse()]) {
        try {
          reply = JSON.parse(candidate);
        } catch { continue; }
        if (isReply(reply)) { parsed = true; break; }
      }
      if (!parsed) {
        // Not the decoder's error. It exited cleanly, so nothing it did tells
        // us how it reads XDR, and `crashed` would say its operator saw an
        // error that never happened. Whatever went wrong is between this
        // bridge and the reader's glue, which is this kit's side of the line.
        const fault = new Error(text
          ? `the reader printed no reply this side can read: ${text.slice(0, 160)}`
          : 'the reader exited cleanly without printing anything');
        fault.adapter_fault = true;
        reject(fault);
        return;
      }
      // Unreachable while the scan above stands, and that is the reason to
      // keep it rather than the reason to delete it: `parsed` is only set when
      // isReply held, so nothing reaches here today. The comment used to claim
      // it still caught "the whole of stdout parsing to something that is not
      // a reply", which the loop had already handled, and a guard described as
      // doing work it does not do is worse than no guard at all. What it is
      // for is an edit to that loop: a reply this side cannot read must never
      // leave this file as an accusation against the reader.
      if (!isReply(reply)) {
        // Marked as a fault of the bridge rather than of the decoder. A reader
        // whose reply this side cannot read has told us nothing about how it
        // decodes XDR, and recording it as the decoder crashing would put a
        // defect on somebody else's name for a protocol mistake of ours or
        // theirs in the plumbing, not in the thing under test. The commonest
        // way to land here is a struct field that serialises to nothing when
        // empty, which is a bug in the reader's glue and not in its SDK.
        const fault = new Error(
          'the reply names none of value, absent, elsewhere, unsupported, unasked or unmeasured: '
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
