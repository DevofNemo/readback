// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Coverage: which of the protocol's shapes this corpus actually reaches.
//
// Two measures, kept apart because they answer different questions.
//
// Per-CAP coverage says which protocol changes the corpus exercises. It is the
// measure the RFP's title is about, and it is the one a reader can check
// against the protocol repository by hand.
//
// Union-arm coverage says how much of the XDR shape space the corpus touches.
// A union arm is a case in an XDR union: a payment operation, a pool-share
// trustline, a muxed account. Most readers break on an arm they have never
// seen, so the count of arms a corpus never exercises is an honest statement of
// what it does not test.
//
// The arm count is measured against the XDR definitions in schema-xdr/, which
// are the files the network is built from, not against a hand-kept list. An arm
// counts when a stored value holds it, by type: see typed-arms.mjs.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { declaredArms, armId, UNREACHABLE_FILES } from '../src/arms.mjs';
import { writeJson, writeWhole } from '../src/write.mjs';
import { armReader } from './typed-arms.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCHEMA = path.join(root, 'schema-xdr');

const shapes = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'shapes.json'), 'utf8'));

// ---- per-CAP coverage ------------------------------------------------------
const byBasis = new Map();
for (const shape of shapes.shapes) {
  for (const part of shape.basis.split(' + ')) {
    if (!byBasis.has(part)) byBasis.set(part, []);
    byBasis.get(part).push(shape.id);
  }
}
const caps = [...byBasis.entries()]
  .filter(([k]) => k.startsWith('CAP-'))
  .sort((a, b) => Number(a[0].slice(4)) - Number(b[0].slice(4)));
const others = [...byBasis.entries()].filter(([k]) => !k.startsWith('CAP-')).sort();

// ---- union-arm coverage ----------------------------------------------------
const arms = await declaredArms(SCHEMA);
const read = armReader(arms);
const observed = new Set();
for (const shape of shapes.shapes) {
  const fx = JSON.parse(await fs.readFile(
    path.join(root, 'corpus', 'fixtures', `${shape.id}.json`), 'utf8'));
  for (const tx of fx.transactions) {
    for (const [type, blob] of [
      ['TransactionEnvelope', tx.xdr.envelope],
      ['TransactionResult', tx.xdr.result],
      ['TransactionMeta', tx.xdr.meta],
    ]) {
      if (blob) read(type, Buffer.from(blob, 'base64'), observed);
    }
  }
  if (fx.ledger_header?.xdr) {
    read('LedgerHeaderHistoryEntry', Buffer.from(fx.ledger_header.xdr, 'base64'), observed);
  }
}

const reachedArms = arms.filter((a) => observed.has(armId(a)));

const ledgerArms = arms.filter((a) => !UNREACHABLE_FILES.has(a.file));
const ledgerReached = reachedArms.filter((a) => !UNREACHABLE_FILES.has(a.file));

const reachedByUnion = new Map();
for (const arm of reachedArms) reachedByUnion.set(arm.union, (reachedByUnion.get(arm.union) ?? 0) + 1);
const totalByUnion = new Map();
for (const arm of arms) totalByUnion.set(arm.union, (totalByUnion.get(arm.union) ?? 0) + 1);

const report = {
  // When this was measured, because coverage is a statement about a schema
  // and a corpus at a moment, and both move. Every other generated file here
  // carries one; this was the last that did not, so a reader could not tell a
  // figure taken today from one taken a month ago.
  measured_at: new Date().toISOString(),
  corpus_version: shapes.version,
  shapes: shapes.shapes.length,
  per_cap: {
    caps_covered: caps.length,
    caps: Object.fromEntries(caps),
    other_bases: Object.fromEntries(others),
  },
  union_arms: {
    declared: arms.length,
    reached: reachedArms.length,
    ledger_declared: ledgerArms.length,
    ledger_reached: ledgerReached.length,
    unions_declared: totalByUnion.size,
    // How many .x files the denominators were read from, because a
    // denominator read off a directory shrinks when a file goes missing and
    // a ratio whose denominator shrinks improves.
    schema_files: arms.files?.length ?? 0,
    unions_touched: reachedByUnion.size,
    excluded_files: [...UNREACHABLE_FILES],
    // The arms themselves, not only how many. The protocol diff reads this to
    // answer the question that matters when a new protocol lands: of what it
    // added, what does this corpus already reach.
    reached_arms: reachedArms.map(armId).sort(),
    // The same list with the files no transaction corpus can reach removed:
    // overlay, SCP, internal, exporter, contract spec and the meta envelopes.
    // Anything comparing this corpus against another body of test data has to
    // use this one, because that other body is filtered the same way. The
    // goldens comparison used the unfiltered list against a filtered goldens
    // side, and reported nineteen arms as reached here and not there which had
    // been removed from the other side before the comparison ran, two of them
    // an overlay authentication message and persisted SCP state that a
    // transaction corpus cannot reach at all.
    ledger_reached_arms: ledgerReached.map(armId).sort(),
    note: 'An arm is reached when a stored envelope, result, meta or ledger header holds a value '
      + 'of that union with that arm taken. The types come from the values @stellar/stellar-sdk '
      + 'decodes, because the JSON of the canonical decoder does not carry them, and every value is '
      + 'matched to one declared arm or the count stops. '
      + 'The ledger figures leave out overlay, consensus, configuration and contract-spec '
      + 'definitions, which no transaction corpus can reach. A corpus of fifty-four '
      + 'transactions cannot reach most of the rest either, and the number is published so '
      + 'that is visible rather than implied.',
  },
};

await fs.mkdir(path.join(root, 'out'), { recursive: true });
await writeJson(path.join(root, 'out', 'coverage.json'), report);

const lines = ['# Coverage', '',
  `What this corpus of ${report.shapes} shapes reaches, measured by \`npm run coverage\`.`, '',
  '## Per CAP', '',
  'Which protocol changes the corpus exercises. Every number here can be checked against',
  "Stellar's own protocol repository by hand.", '',
  '| CAP | shapes |', '| --- | --- |'];
for (const [cap, ids] of caps) lines.push(`| ${cap} | ${ids.join(', ')} |`);
lines.push('', '## Other bases', '', '| basis | shapes |', '| --- | --- |');
// Two of these bases have one shape, and the table printed "1 shapes" twice,
// in a document whose whole subject is counting carefully.
for (const [basis, ids] of others) {
  lines.push(`| ${basis} | ${ids.length} ${ids.length === 1 ? 'shape' : 'shapes'} |`);
}
lines.push('', '## XDR union arms', '',
  `**${report.union_arms.ledger_reached} of ${report.union_arms.ledger_declared}** arms that a`,
  'transaction corpus could reach are reached by at least one fixture.',
  `Across every XDR definition in the protocol, including the ones no corpus of transactions`,
  `can reach, it is ${report.union_arms.reached} of ${report.union_arms.declared}.`, '',
  'A union arm is a case in an XDR union: a payment operation, a pool-share trustline, a muxed',
  'account. Most readers break on an arm they have never seen, so the arms a corpus never',
  'exercises are an honest statement of what it does not test. Fifty-four transactions cannot',
  'reach most of the protocol, and the number is published so that is visible rather than',
  'implied.', '',
  '> An arm counts when a stored value holds it, by type and not by name: many results have an',
  '> arm called success, and only the one that is there counts. The types come from the values',
  '> `@stellar/stellar-sdk` decodes, since the JSON of the canonical decoder does not carry them,',
  '> and a value that matches no declared arm stops the count. The narrower figure leaves out these',
  '> definitions, which describe things no transaction corpus can reach:',
  `> ${report.union_arms.excluded_files.join(', ')}.`,
  '',
  '> As a check on the denominator: [XDRProof](https://xdrproof.dev), a separate project answering the same request for',
  '> proposals, publishes 499 union arms reachable from LedgerCloseMeta at v30.0, counted by a',
  `> parser of its own. This one counts ${report.union_arms.ledger_declared}. The two are not`,
  '> measuring quite the same thing, since that count starts at LedgerCloseMeta and this one',
  '> starts by excluding the definitions listed above, so the gap of six is not a disagreement to',
  '> be resolved. What it does say is that two parsers written independently put the reachable',
  '> protocol at roughly five hundred arms rather than three hundred or eight hundred, which is',
  '> an outside check on a denominator this project computes itself. Other projects count',
  '> differently: [shapecov](https://github.com/ABS-gmbh/shapecov) publishes 538 reachable cells and',
  '> [istravex](https://github.com/hackcat29/istravex) 603, and neither has been reconciled with this',
  '> figure.',
  '',
  `> Where the denominator comes from: the ${report.union_arms.schema_files} \`.x\` files vendored in \`schema-xdr/\`, which`,
  '> `node scripts/protocol-diff.mjs --to v30.0 --verify` compares with the tagged release,',
  '> file by file. That check found two differences the first time it was run. One file,',
  '> Stellar-contract-env-meta.x, was missing here entirely, and Stellar-types.x was short a',
  '> test-only struct. Neither changed the reachable figure, and the wider one moved from 582',
  '> to 583. A denominator taken from a directory nobody checked is a number with a story',
  '> rather than a source, so the check is now part of the release.',
  '',
  '> A union with no name of its own is named for the field it is declared as under the definition',
  '> that holds it, as in `Operation.body`, so every arm has an id of its own and a protocol',
  '> revision does not renumber them.',
  '');
await writeWhole(path.join(root, 'docs', 'coverage.md'), `${lines.join('\n')}\n`);

console.log(`per-CAP      ${report.per_cap.caps_covered} CAPs across ${report.shapes} shapes`);
console.log(`union arms   ${report.union_arms.ledger_reached} of ${report.union_arms.ledger_declared} reachable arms reached`);
console.log(`all arms     ${report.union_arms.reached} of ${report.union_arms.declared} including unreachable definitions`);
console.log(`unions       ${report.union_arms.unions_touched} of ${report.union_arms.unions_declared} touched`);
console.log(`schema       ${report.union_arms.schema_files} .x files in schema-xdr/`);
console.log('wrote out/coverage.json and docs/coverage.md');
