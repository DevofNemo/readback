#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Re-derive every fixture's canonical answer from its own stored bytes.
//
// The corpus stores, per shape, the XDR a transaction produced and the answer
// a check derived from it. Everything downstream treats that answer as ground
// truth: a subject is graded wrong when its answer differs. So if a stored
// answer were edited, the kit would report a correct reader as wrong, which
// docs/adapters.md calls the most serious defect this project can have.
//
// Nothing checked it. scripts/check-corpus.mjs, the step advertised as "the
// corpus is complete and self-consistent", imports corpus/checks.mjs only to
// assert that a check exists per shape; it never runs one. The checks ran only
// inside generate/capture.mjs, which needs the network and a testnet account,
// so no release step re-derived anything. Replacing every compared value in a
// fixture with the string TAMPERED left check-corpus, the test suite, the
// round trip and the claim check all passing.
//
// This decodes the stored blobs with the canonical decoder, rebuilds the same
// context capture passes, runs the shape's own check, and compares the result
// to what the fixture records. The network is not touched: every byte comes
// from the repository.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checks } from '../corpus/checks.mjs';
import { decodeStdin, CanonicalDecoderMissing } from '../src/canonical.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const required = process.argv.includes('--require');
const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));

const read = async (p) => JSON.parse(await fs.readFile(path.join(root, p), 'utf8'));
const shapesDoc = await read('corpus/shapes.json');

/** Deep comparison that reports the first path where two values differ. */
function firstDifference(a, b, at = '') {
  if (a === b) return null;
  if (typeof a !== typeof b || a === null || b === null) return at || '(root)';
  if (Array.isArray(a) !== Array.isArray(b)) return at || '(root)';
  if (typeof a !== 'object') return at || '(root)';
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  for (const k of keys) {
    const where = at ? `${at}.${k}` : k;
    if (!(k in a) || !(k in b)) return where;
    const d = firstDifference(a[k], b[k], where);
    if (d) return d;
  }
  return null;
}

const shapes = shapesDoc.shapes.filter((s) => only.length === 0 || only.includes(s.id));
const mismatches = [];
let checked = 0;

// A handful at a time. Each decode spawns the canonical decoder, and the
// corpus holds 240 blobs, so one at a time took twenty minutes and would have
// been dropped from the release chain for being slow, which is how a check
// stops protecting anything.
const WIDTH = 6;

async function checkShape(shape) {
  let fixture;
  try {
    fixture = await read(path.join('corpus', 'fixtures', `${shape.id}.json`));
  } catch {
    mismatches.push({ shape: shape.id, problem: 'no fixture to re-derive' });
    return;
  }
  const check = checks[shape.id];
  if (!check) {
    mismatches.push({ shape: shape.id, problem: 'no check, so its answer rests on nothing' });
    return;
  }

  let ctx;
  try {
    const txs = [];
    for (const t of fixture.transactions) {
      txs.push({
        hash: t.hash,
        ledger: t.ledger,
        successful: t.successful,
        created_at: t.created_at,
        raw: { ...t.xdr, meta_source: t.meta_source },
        envelope: await decodeStdin('TransactionEnvelope', t.xdr.envelope),
        result: await decodeStdin('TransactionResult', t.xdr.result),
        meta: t.xdr.meta ? await decodeStdin('TransactionMeta', t.xdr.meta) : null,
      });
    }
    let ledger = null;
    if (fixture.ledger_header) {
      ledger = {
        sequence: fixture.ledger_header.sequence,
        raw: fixture.ledger_header.xdr,
        header: await decodeStdin('LedgerHeaderHistoryEntry', fixture.ledger_header.xdr),
      };
    }
    ctx = { txs, ledger };
  } catch (e) {
    if (e instanceof CanonicalDecoderMissing) {
      const message = 'the canonical decoder (stellar CLI) is not installed, so stored answers '
        + 'cannot be re-derived from their bytes';
      if (required) { console.error(message); process.exit(1); }
      console.log(`${message}, skipping.`);
      process.exit(0);
    }
    mismatches.push({ shape: shape.id, problem: `could not decode its stored bytes: ${e.message}` });
    return;
  }

  let derived;
  try {
    derived = check(ctx);
  } catch (e) {
    // The check refusing on bytes it once accepted is itself the finding: it
    // means the stored blobs no longer carry what the answer was derived from.
    mismatches.push({ shape: shape.id, problem: `its own check refuses the stored bytes: ${e.message}` });
    return;
  }

  checked += 1;
  const where = firstDifference(derived.answer, fixture.truth.answer);
  if (where) {
    mismatches.push({
      shape: shape.id,
      problem: `the stored answer differs from the one its bytes produce, first at ${where}`,
      derived: JSON.stringify(derived.answer?.[where.split('.')[0]] ?? derived.answer),
      stored: JSON.stringify(fixture.truth.answer?.[where.split('.')[0]] ?? fixture.truth.answer),
    });
  }
  const storedGap = fixture.truth.gap ?? null;
  const derivedGap = derived.gap ?? null;
  if (JSON.stringify(storedGap) !== JSON.stringify(derivedGap)) {
    mismatches.push({
      shape: shape.id,
      problem: 'the stored gap differs from the one its bytes produce',
      derived: JSON.stringify(derivedGap),
      stored: JSON.stringify(storedGap),
    });
  }
}

for (let i = 0; i < shapes.length; i += WIDTH) {
  await Promise.all(shapes.slice(i, i + WIDTH).map(checkShape));
}

// Sorted into corpus order. The shapes are measured WIDTH at a time, and each
// one pushes as its own decoder returns, so the list came out in completion
// order: a different order on every run, which made two CI logs of the same
// failure impossible to diff.
const shapeOrder = new Map(shapesDoc.shapes.map((s, i) => [s.id, i]));
mismatches.sort((a, b) => (shapeOrder.get(a.shape) ?? 1e9) - (shapeOrder.get(b.shape) ?? 1e9));

if (mismatches.length) {
  console.error('stored answers that do not follow from their stored bytes:\n');
  for (const m of mismatches) {
    console.error(`  ${m.shape}: ${m.problem}`);
    if (m.stored !== undefined) {
      console.error(`    stored  ${m.stored}`);
      console.error(`    derived ${m.derived}`);
    }
  }
  console.error('\nEvery subject is graded against these answers, so a wrong one reports a');
  console.error('correct reader as wrong. Re-capture the shape, or restore the fixture.');
  process.exit(1);
}

console.log(`every stored answer re-derives from its own bytes (${checked} shapes, offline)`);
