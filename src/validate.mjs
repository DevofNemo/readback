// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Validation at the boundaries.
//
// Three values in this kit travel from a file into something that interprets
// them: a transaction hash into a URL, and a run id and a result hash into a
// subprocess argument. None of them is attacker-controlled in normal use, and
// that is exactly why they were unchecked. A contributor's pull request that
// adds a source with a path traversal in it, or a hand-edited result file whose
// hash reads --help, should fail here rather than reach the network or the CLI.
//
// A project whose subject is software that trusts its input too readily can
// afford this much care about its own.

const HEX64 = /^[0-9a-f]{64}$/;

/** A transaction hash, before it is put into a URL. */
export function transactionHash(value, where = 'transaction hash') {
  if (typeof value !== 'string' || !HEX64.test(value)) {
    throw new Error(
      `${where} must be 64 lowercase hex characters, got ${JSON.stringify(String(value)).slice(0, 60)}`);
  }
  return value;
}

/** A sha256 digest, before it is passed as a command-line argument. */
export function hexDigest(value, where = 'digest') {
  if (typeof value !== 'string' || !HEX64.test(value)) {
    throw new Error(
      `${where} must be 64 lowercase hex characters, got ${JSON.stringify(String(value)).slice(0, 60)}`);
  }
  return value;
}

/** A ledger sequence, before it is put into a request. */
/**
 * The text of a value, where the value is plain enough to have one.
 *
 * String(value) makes text out of anything: String([7]) is "7", and so is
 * String({ toString: () => '7' }). Both passed a digits-only pattern and were
 * read as the number seven. A value arriving from JSON, a URL or a reply is a
 * string or a number or it is not an identifier at all.
 */
function plainText(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

export function ledgerSequence(value, where = 'ledger sequence') {
  // Number() coerces rather than checks, and this used it alone: true became
  // ledger 1, "1e3" became 1000, and " 7 " became 7. A validator that coerces
  // cannot refuse anything, which is the only job it has.
  //
  // What a ledger sequence may arrive as: a number, or the digits of one, as
  // JSON carries it. Nothing else.
  // Digits with no leading zero. "06251757" is digits, and Number() reads it as
  // the same ledger as "6251757", so the served route answered 200 to a
  // sequence no Stellar service ever emits: two spellings of one record is the
  // start of two answers to one question. A number arriving as a number cannot
  // carry a leading zero, so nothing legitimate is refused here.
  const text = plainText(value);
  const n = text !== null && /^(?:0|[1-9]\d*)$/.test(text) ? Number(text) : NaN;
  const ok = Number.isInteger(n) && n > 0 && Number.isSafeInteger(n);
  if (!ok) {
    throw new Error(`${where} must be a positive integer, got ${JSON.stringify(String(value)).slice(0, 40)}`);
  }
  return n;
}

/** An identifier that goes into a URL path segment: digits only. */
export function numericId(value, where = 'id') {
  const text = plainText(value);
  if (text === null || !/^\d+$/.test(text)) {
    throw new Error(`${where} must be digits, got ${JSON.stringify(String(value)).slice(0, 40)}`);
  }
  return String(value);
}
