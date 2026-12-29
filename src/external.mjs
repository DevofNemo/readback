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
//   in   { shape, primary, transactions: [{ hash, envelope, result, meta, fee_meta, ledger }],
//          ledger_header?: { sequence, xdr } }
//   out  { value } | { absent } | { elsewhere } | { unsupported } | { unasked } | { unmeasured }
//
// A non-zero exit is a crash, and the runner reports it as such: a decoder that
// falls over is telling its operator something. Output that is none of those
// six is this kit's own fault, because it says nothing about the decoder. A
// program that could not be started was not measured.
//
// The reply is the whole of stdout when that parses, and otherwise the one line
// of it that is a reply, so a reader may print its reply over several lines or
// may log around it, but not both. Two replies, or a last line that is cut off,
// are refused rather than guessed between.

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { READER_SOURCES, filesDigest } from './runid.mjs';
import { isReply, parseExact } from './verdict.mjs';

// Long enough for a cold start. A reader slower than this is left to the
// per-shape limit.
const PROBE_MS = 10000;

/**
 * Whether a built binary is there, and runs here.
 *
 * The executable bit says neither. A binary for another architecture or a cut
 * file passes that test and then fails on every shape, which would read as the
 * library crashing on all of them. So it is asked one question no corpus holds,
 * and a program that cannot answer it is reported as unavailable: this throws,
 * and the loader records the message as the reason.
 */
export async function binaryExists(binaryPath) {
  try {
    await fs.access(binaryPath, fs.constants.X_OK);
  } catch {
    return false;
  }
  await refuseStaleBuild(binaryPath);
  let reply;
  try {
    reply = await ask(binaryPath, { shape: '__probe__', primary: [], transactions: [] },
      { timeoutMs: PROBE_MS });
  } catch (e) {
    throw new Error(`the program at ${binaryPath} is there and does not run on this machine, so `
      + `it has to be built again here: ${e.message}`);
  }
  if (reply.unmeasured?.startsWith(UNSTARTED)) throw new Error(reply.unmeasured);
  return true;
}

/**
 * Refuse a reader built from other sources than the ones beside it.
 *
 * The run id is taken from the sources and the answers from the binary, so an
 * old binary would be recorded under the id of code that did not answer.
 * scripts/build-readers.mjs writes the note this reads; a binary without one
 * was built by hand and is taken as it is.
 */
async function refuseStaleBuild(binaryPath) {
  let note;
  try {
    note = JSON.parse(await fs.readFile(`${binaryPath}.built`, 'utf8'));
  } catch {
    return;
  }
  const names = READER_SOURCES[note.reader];
  if (!names) return;
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  if (await filesDigest(dir, names.map((f) => `${note.reader}/${f}`)) !== note.sources) {
    throw new Error(`the program at ${binaryPath} was built from other sources than the ones in `
      + `${note.reader}; run \`npm run build:readers\``);
  }
}

/** The program never ran, so nothing was measured. */
const UNSTARTED = 'the reader could not be started';
const unstarted = (why) => ({ unmeasured: `${UNSTARTED}: ${why}` });

/** The fixture, reduced to what an external reader is given. */
export function requestFor(shape, fixture) {
  const header = fixture.ledger_header;
  return {
    shape: shape.id,
    primary: shape.primary,
    // The header of the ledger the first transaction closed in, for the shapes
    // whose answer lives there and nowhere in the transaction.
    ...(header ? { ledger_header: { sequence: header.sequence, xdr: header.xdr } } : {}),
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
 * How long a reader is given to answer one shape, here and in the runner.
 *
 * Read on each call rather than when this file loads, so setting
 * READBACK_ANSWER_TIMEOUT_MS takes effect for the next run instead of the next
 * process. A 0 removes the limit, as documented, and a value that is not a
 * number is the default rather than no limit at all.
 */
export const answerTimeoutMs = () => {
  const raw = process.env.READBACK_ANSWER_TIMEOUT_MS;
  if (raw === undefined || raw.trim() === '') return 120000;
  if (raw.trim() === '0') return 0;
  const n = Number(raw);
  // setTimeout turns a longer delay than this into one millisecond.
  return Number.isFinite(n) && n > 0 ? Math.min(n, 2147483647) : 120000;
};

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

// The readers running now. Each has a process group of its own, so a Ctrl-C
// that stops this process does not reach them.
const live = new Set();
const killLive = () => { for (const child of live) killGroup(child); };
const SIGNALS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };
const onSignal = (name) => { killLive(); process.exit(SIGNALS[name]); };

function track(child) {
  if (!live.size) {
    process.on('exit', killLive);
    for (const name of Object.keys(SIGNALS)) process.on(name, onSignal);
  }
  live.add(child);
}

function untrack(child) {
  if (!live.delete(child) || live.size) return;
  process.off('exit', killLive);
  for (const name of Object.keys(SIGNALS)) process.off(name, onSignal);
}

/**
 * Hand one request to a program and read back its reply.
 *
 * Rejects on a non-zero exit, which the runner records as a crash, and on
 * output it cannot read, which it records as this kit's own fault.
 */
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
    track(child);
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
      untrack(child);
      // A child that moved itself to another session is out of the kill's reach
      // and still holds these pipes, which would keep the run open.
      child.stdout.destroy();
      child.stderr.destroy();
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
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { out = append(out, d); });
    child.stderr.on('data', (d) => { err = append(err, d); });
    child.on('error', (e) => {
      untrack(child);
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(unstarted(e.message));
    });
    // A reader that exits before reading its input makes this pipe break. That
    // is the child's problem and is reported by its exit code, not by an
    // unhandled error event here.
    child.stdin.on('error', () => {});
    child.on('close', (code, signal) => {
      untrack(child);
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        // Rust ends a panic with a note about backtraces; the cause is above it.
        const last = err.trim().split('\n').filter((l) => !/^note: /.test(l)).pop() ?? '';
        // What a shell or env reports for a program it cannot run or find.
        if (code === 126 || code === 127) {
          resolve(unstarted(`exit ${code}, ${last}`));
          return;
        }
        reject(new Error(`the reader ${code === null ? `was killed by ${signal}` : `exited ${code}`}: ${last}`));
        return;
      }
      const text = out.trim();
      let reply;
      let parsed = false;
      // The whole of stdout first, for a reader that prints the reply and
      // nothing else. Then line by line, because readers print log lines around
      // their answer. Exactly one line may be a reply: with two, or with a last
      // line that starts an object and does not finish it, which one was meant
      // is a guess, and a guess graded wrong is an accusation.
      const read = (candidate) => {
        try {
          return parseExact(candidate);
        } catch (e) {
          if (e instanceof RangeError) throw e;
          return undefined;
        }
      };
      const refuse = (message) => {
        const fault = new Error(message);
        fault.adapter_fault = true;
        reject(fault);
      };
      try {
        reply = read(text);
        parsed = isReply(reply);
        if (!parsed) {
          const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
          const replies = lines.filter((l) => l.startsWith('{')).map(read).filter(isReply);
          const last = lines.at(-1) ?? '';
          if (replies.length > 1) {
            refuse(`the reader printed ${replies.length} lines that read as replies; print one`);
            return;
          }
          if (replies.length && last.startsWith('{') && read(last) === undefined) {
            refuse(`the reader's last line is cut off: ${last.slice(0, 120)}`);
            return;
          }
          [reply] = replies;
          parsed = replies.length === 1;
        }
      } catch (e) {
        refuse(e.message);
        return;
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
