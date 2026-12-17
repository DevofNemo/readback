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
export function ledgerSequence(value, where = 'ledger sequence') {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`${where} must be a positive integer, got ${JSON.stringify(String(value)).slice(0, 40)}`);
  }
  return n;
}

/** An identifier that goes into a URL path segment: digits only. */
export function numericId(value, where = 'id') {
  if (!/^\d+$/.test(String(value))) {
    throw new Error(`${where} must be digits, got ${JSON.stringify(String(value)).slice(0, 40)}`);
  }
  return String(value);
}
