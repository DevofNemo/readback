#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
//
// Does every stored envelope hash to the transaction it says it is?
//
// The corpus claims each fixture was captured from a named transaction on
// testnet, and every page in this project leans on that claim: the shape
// register links the hash, the hardening guide cites it, and a reader who
// wants to check a finding starts by looking the transaction up. Nothing
// checked it. `scripts/check-corpus.mjs` tested that the hash was sixty-four
// hexadecimal characters; `scripts/check-truth.mjs` re-derived the answer from
// the bytes but never asked whether the bytes belonged to that transaction. So
// offline, "captured from a real transaction" rested on the word of whoever
// ran the capture, which is the one kind of claim this project is not allowed
// to make.
//
// It is a pure computation on bytes this repository already holds. A
// transaction hash is the SHA-256 of a TransactionSignaturePayload: the
// network id, then the transaction tagged with its envelope type. Both halves
// are derivable here, so a reader can recompute all sixty from a clone with no
// network, no account and no trust in the person who captured them.
//
// The network id is the SHA-256 of the network passphrase, and the passphrase
// is a constant of the network rather than something read from a service:
// anyone can check the string against Stellar's own documentation.
//
// Encoded through the Stellar CLI, which is this project's canonical decoder,
// and not through a convenience library. The rule that a subject under test
// must never be the authority applies with most force here: using the
// JavaScript SDK to confirm the corpus would make one of the six readers the
// judge of the questions it is asked.
//
// A fee-bumped transaction has two hashes, the outer one and the inner one,
// and H5 is in the corpus because readers disagree about which of them answers.
// Both are computed and either may be the one stored, with which it was
// recorded in the output.
//
//   node scripts/check-hashes.mjs            every fixture
//   node scripts/check-hashes.mjs --shape H5 one of them
//   node scripts/check-hashes.mjs --json     a document
//
// Exits 1 if any stored hash does not match the bytes beside it or the list in
// corpus/sources.json, 2 if the canonical decoder is not installed or a named
// shape does not exist, 0 otherwise.

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Run the decoder with text on its standard input and collect what it prints.
 *
 * spawn rather than execFile, because execFile has no `input` option: passing
 * one is accepted and ignored, the child's stdin is never closed, and the
 * decoder waits for a blob that never arrives. Every call hung, which from
 * outside looked like a slow check rather than a stuck one.
 */
function run(command, argv, input) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, argv, { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { err += c; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve({ stdout: out });
      else reject(new Error(`${command} exited ${code}: ${err.trim().split('\n').pop() ?? ''}`));
    });
    // A child that exits before reading its input breaks this pipe. A stream
    // error event bypasses the surrounding try/catch and takes the process down
    // with a stack trace, in place of the handled message this code was written
    // to produce. src/external.mjs had this handler; its five siblings did not.
    child.stdin.on('error', () => {});
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

// The testnet passphrase, as Stellar publishes it. A constant of the network,
// not a value read from any service, so this file can be checked by eye.
const PASSPHRASE = process.env.READBACK_NETWORK_PASSPHRASE
  ?? 'Test SDF Network ; September 2015';
const NETWORK_ID = crypto.createHash('sha256').update(PASSPHRASE).digest();

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const only = (() => {
  const at = args.indexOf('--shape');
  if (at < 0) return null;
  const value = args[at + 1];
  if (!value || value.startsWith('-')) {
    console.error('check-hashes: --shape needs a shape id');
    process.exit(2);
  }
  return new Set(value.split(',').map((s) => s.trim()).filter(Boolean));
})();

async function cli(argv, input) {
  const { stdout } = await run('stellar', argv, input);
  return stdout.trim();
}

/** The canonical decoder's JSON for one blob. */
async function decode(b64, type) {
  return JSON.parse(await cli(['xdr', 'decode', '--type', type, '--output', 'json'], b64));
}

/** The canonical decoder's bytes for one document. */
async function encode(doc, type) {
  const b64 = await cli(['xdr', 'encode', '--type', type], JSON.stringify(doc));
  return Buffer.from(b64, 'base64');
}

/** SHA-256 of the signature payload around one tagged transaction. */
async function hashOf(tagged) {
  const bytes = await encode({
    network_id: NETWORK_ID.toString('hex'),
    tagged_transaction: tagged,
  }, 'TransactionSignaturePayload');
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

/**
 * Every hash the bytes of one envelope can legitimately be called by.
 *
 * One for an ordinary transaction. Two for a fee bump: the hash of the fee-bump
 * transaction itself, and the hash of the transaction it wraps, which keeps the
 * hash it had before anybody bumped it.
 */
async function hashesFor(envelopeB64) {
  const env = await decode(envelopeB64, 'TransactionEnvelope');
  if (env.tx_v0) {
    // The pre-protocol-13 envelope, and this check refuses it rather than
    // guessing. A v0 envelope carries a TransactionV0, whose source account is
    // a bare ed25519 key where a Transaction carries a MuxedAccount, so the
    // signature payload is taken over a converted transaction and not over
    // these bytes as they stand. Nothing in this corpus is a v0 envelope, so
    // the conversion has never been needed and has never been tested, and an
    // untested path that returns a hash would return a wrong one silently.
    // That is the failure this whole project is about, so it says so instead.
    return {
      kind: 'tx_v0',
      hashes: {},
      why: 'this check does not derive the hash of a pre-protocol-13 envelope; its signature '
        + 'payload is taken over a converted transaction, and that conversion is not written here',
    };
  }
  if (env.tx) {
    return { kind: 'tx', hashes: { transaction: await hashOf({ tx: env.tx.tx }) } };
  }
  if (env.tx_fee_bump) {
    const bump = env.tx_fee_bump.tx;
    const inner = bump.inner_tx?.tx?.tx ?? null;
    return {
      kind: 'tx_fee_bump',
      hashes: {
        fee_bump: await hashOf({ tx_fee_bump: bump }),
        ...(inner ? { inner_transaction: await hashOf({ tx: inner }) } : {}),
      },
    };
  }
  return { kind: Object.keys(env)[0] ?? 'unknown', hashes: {} };
}

try {
  await cli(['xdr', 'types', 'list']);
} catch {
  console.error('check-hashes: the Stellar CLI is not installed, and it is the decoder this');
  console.error('check uses. Install it:  cargo install --locked stellar-cli');
  process.exit(2);
}

const doc = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'shapes.json'), 'utf8'));
const unknown = [...(only ?? [])].filter((id) => !doc.shapes.some((s) => s.id === id));
if (unknown.length || !doc.shapes.length) {
  console.error(unknown.length ? `check-hashes: no such shape: ${unknown.join(', ')}`
    : 'check-hashes: the corpus holds no shapes');
  process.exit(2);
}
// The list the pages and a later capture take their hashes from. It has to name
// the transactions the fixtures hold, or a page links to another one.
const listed = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'sources.json'), 'utf8')).sources;
const rows = [];
let checked = 0;
let matched = 0;

for (const shape of doc.shapes) {
  if (only && !only.has(shape.id)) continue;
  let fx;
  try {
    fx = JSON.parse(await fs.readFile(
      path.join(root, 'corpus', 'fixtures', `${shape.id}.json`), 'utf8'));
  } catch {
    rows.push({ shape: shape.id, hash: null, ok: false, why: 'no fixture' });
    continue;
  }
  const held = (fx.transactions ?? []).map((t) => t.hash);
  if (JSON.stringify(listed[shape.id]) !== JSON.stringify(held)) {
    rows.push({
      shape: shape.id,
      hash: held[0] ?? null,
      ok: false,
      why: `corpus/sources.json names ${(listed[shape.id] ?? ['nothing']).join(', ')} for this shape`,
    });
  }
  for (const tx of fx.transactions ?? []) {
    checked += 1;
    let found;
    try {
      found = await hashesFor(tx.xdr.envelope);
    } catch (e) {
      rows.push({
        shape: shape.id, hash: tx.hash, ok: false, why: `the envelope would not decode: ${e.message}`,
      });
      continue;
    }
    const names = Object.entries(found.hashes).filter(([, h]) => h === tx.hash).map(([n]) => n);
    if (names.length) {
      matched += 1;
      rows.push({
        shape: shape.id, hash: tx.hash, ok: true, envelope: found.kind, as: names[0],
      });
    } else {
      rows.push({
        shape: shape.id,
        hash: tx.hash,
        ok: false,
        envelope: found.kind,
        computed: found.hashes,
        why: found.why ?? 'the stored bytes hash to something else',
      });
    }
  }
}

const failed = rows.filter((r) => !r.ok);

if (asJson) {
  process.stdout.write(`${JSON.stringify({
    kit: 'readback',
    what: 'every stored envelope, hashed and compared with the transaction it names',
    measured_at: new Date().toISOString(),
    network_passphrase: PASSPHRASE,
    network_id: NETWORK_ID.toString('hex'),
    derived_by: 'stellar xdr encode --type TransactionSignaturePayload, then sha256',
    checked,
    matched,
    failed: failed.length,
    rows,
  }, null, 2)}\n`);
} else if (failed.length) {
  console.error(`${failed.length} problem${failed.length === 1 ? '' : 's'} in ${checked} stored `
    + 'envelopes, each of which has to hash to the transaction it names:');
  for (const r of failed) {
    console.error(`  ${r.shape}  ${r.hash ?? '(no hash)'}  ${r.why}`);
    for (const [name, h] of Object.entries(r.computed ?? {})) {
      console.error(`      ${name}: ${h}`);
    }
  }
} else {
  const bumps = rows.filter((r) => r.envelope === 'tx_fee_bump').length;
  console.log('every stored envelope hashes to the transaction it names '
    + `(${checked} transaction${checked === 1 ? '' : 's'}, offline)`);
  console.log(`  network   ${PASSPHRASE}`);
  console.log(`  id        ${NETWORK_ID.toString('hex').slice(0, 32)}…`);
  if (bumps) {
    const asInner = rows.filter((r) => r.as === 'inner_transaction').length;
    console.log(`  fee bumps ${bumps}, of which ${asInner} are stored under the inner hash`);
  }
}

process.exit(failed.length ? 1 : 0);
