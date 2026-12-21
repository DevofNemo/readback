#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Rewrite each fixture's stored answer from its own stored bytes.
//
// Correcting a check is not the same as changing a corpus. When a check read
// the wrong field, or graded a count where the question asked for a list, the
// bytes it read were always right and the answer written beside them was
// wrong. Re-capturing to fix that would mean new transactions on the network,
// new hashes, and a corpus whose history no longer lines up with the record on
// the ledger, all to correct a derivation rather than an observation.
//
// So this re-runs each shape's own check over the bytes already in the
// repository and writes the answer it produces back into the fixture. It is
// the one tool here that edits ground truth, which makes it the one that most
// needs to be impossible to misuse:
//
//   - It refuses to run unless scripts/check-hashes.mjs passes first, so a
//     fixture whose envelope no longer hashes to the transaction named on it
//     cannot have a fresh answer written over the evidence of that.
//   - It prints every field it changes, and without --write it changes
//     nothing. A run that would rewrite a value is a run a person reads.
//   - It never touches a transaction, a hash, a ledger or a blob. Only
//     truth.answer and truth.evidence, and only from the stored bytes.
//
// What it cannot do is notice that a check is still wrong. It makes the corpus
// agree with the checks; whether the checks agree with the protocol is what
// the checks' own reasoning, and a reader of them, has to settle.
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checks } from '../corpus/checks.mjs';
import { decodeStdin, CanonicalDecoderMissing } from '../src/canonical.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const write = process.argv.includes('--write');
const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(`Usage: node scripts/rederive.mjs [--write] [SHAPE...]

Re-derives each fixture's stored answer from its own stored bytes and reports
what would change. Without --write nothing is written.

  --write     rewrite the fixtures, instead of only reporting
  SHAPE       limit to these shape ids, e.g. C3 C4
`);
  process.exit(0);
}

const read = async (p) => JSON.parse(await fs.readFile(path.join(root, p), 'utf8'));

// The gate. A corpus whose bytes are not the bytes the network produced must
// not have answers rewritten on top of it, because the rewrite would make the
// corpus self-consistent and hide the substitution.
const hashesPass = await new Promise((resolve) => {
  const child = spawn(process.execPath, [path.join(root, 'scripts/check-hashes.mjs')], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  child.on('error', () => resolve({ ok: false, err: 'could not run the hash check' }));
  child.on('close', (code) => resolve({ ok: code === 0, err }));
});
if (!hashesPass.ok) {
  console.error('the stored envelopes do not all hash to the transactions named on them, so no');
  console.error('answer is being rewritten. Run `node scripts/check-hashes.mjs` and fix that first.');
  if (hashesPass.err.trim()) console.error(`\n${hashesPass.err.trim()}`);
  process.exit(1);
}

const shapesDoc = await read('corpus/shapes.json');
const shapes = shapesDoc.shapes.filter((s) => only.length === 0 || only.includes(s.id));
if (only.length) {
  const known = new Set(shapesDoc.shapes.map((s) => s.id));
  const unknown = only.filter((id) => !known.has(id));
  if (unknown.length) {
    console.error(`no such shape: ${unknown.join(', ')}`);
    process.exit(2);
  }
}

/** Every leaf path where two documents differ, as `path: stored -> derived`. */
function differences(stored, derived, at = '') {
  const out = [];
  const keys = [...new Set([...Object.keys(stored ?? {}), ...Object.keys(derived ?? {})])].sort();
  for (const k of keys) {
    const where = at ? `${at}.${k}` : k;
    const a = stored?.[k];
    const b = derived?.[k];
    const bothPlain = a && b && typeof a === 'object' && typeof b === 'object'
      && !Array.isArray(a) && !Array.isArray(b);
    if (bothPlain) { out.push(...differences(a, b, where)); continue; }
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      out.push({ where, stored: JSON.stringify(a) ?? 'absent', derived: JSON.stringify(b) ?? 'absent' });
    }
  }
  return out;
}

const changed = [];
const refused = [];

for (const shape of shapes) {
  const rel = path.join('corpus', 'fixtures', `${shape.id}.json`);
  let fixture;
  try {
    fixture = await read(rel);
  } catch {
    refused.push({ shape: shape.id, why: 'no fixture' });
    continue;
  }
  const check = checks[shape.id];
  if (!check) { refused.push({ shape: shape.id, why: 'no check' }); continue; }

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
      console.error('the canonical decoder (stellar CLI) is not installed, so nothing can be');
      console.error('re-derived. Install it and run this again.');
      process.exit(1);
    }
    refused.push({ shape: shape.id, why: `could not decode its bytes: ${e.message}` });
    continue;
  }

  let derived;
  try {
    derived = check(ctx);
  } catch (e) {
    // The check refusing the bytes is a finding in its own right, not
    // something to write around.
    refused.push({ shape: shape.id, why: `its own check refuses these bytes: ${e.message}` });
    continue;
  }

  const diffs = differences(fixture.truth.answer, derived.answer);
  const evidenceMoved = derived.evidence !== fixture.truth.evidence;
  // The gap counts as a change too. It did not, so a shape whose answer and
  // evidence were unchanged and whose gap had newly appeared was skipped
  // entirely, and check-truth then reported a gap mismatch this tool had
  // declined to write.
  const gapMoved = (derived.gap ?? null) !== (fixture.truth.gap ?? null);
  if (!diffs.length && !evidenceMoved && !gapMoved) continue;

  changed.push({
    shape: shape.id, diffs, evidenceMoved, gapMoved,
  });
  if (write) {
    fixture.truth.answer = derived.answer;
    if (derived.evidence !== undefined) fixture.truth.evidence = derived.evidence;
    // Written whenever the check has an opinion about it, including when that
    // opinion is null: a gap that has been closed has to be able to go away.
    if ('gap' in derived) fixture.truth.gap = derived.gap ?? null;
    await fs.writeFile(path.join(root, rel), `${JSON.stringify(fixture, null, 2)}\n`);
  }
}

for (const { shape, why } of refused) console.log(`  ${shape}: ${why}`);

if (!changed.length) {
  console.log(`every stored answer already matches what its bytes produce (${shapes.length} shapes).`);
  process.exit(refused.length ? 1 : 0);
}

console.log(`${changed.length} ${changed.length === 1 ? 'shape' : 'shapes'} would change:\n`);
for (const { shape, diffs, evidenceMoved, gapMoved } of changed) {
  console.log(`  ${shape}`);
  for (const d of diffs) console.log(`    ${d.where}: ${d.stored} -> ${d.derived}`);
  if (evidenceMoved) console.log('    evidence: reworded');
  if (gapMoved) console.log('    gap: recorded, or closed');
}
console.log(write
  ? '\nwritten. Run `node scripts/check-truth.mjs --require` to confirm, and read the diff.'
  : '\nnothing written. Pass --write to apply, after reading the list above.');
process.exit(refused.length ? 1 : 0);
