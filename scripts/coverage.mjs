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
// are the files the network is built from, not against a hand-kept list.
// Arms are matched by the field name the decoder renders them under, which is
// how the canonical decoder names them, so the measure is of what a reader
// would actually meet rather than of the grammar in the abstract.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeStdin } from '../src/canonical.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCHEMA = path.join(root, 'schema-xdr');

/**
 * Every union arm in the XDR, as {union, case, field}.
 *
 * Found by matching braces rather than by regex. The first version of this used
 * a regex that required `union NAME switch`, which silently skipped every
 * anonymous union, including the one that holds every operation type. The
 * denominator of a coverage number has to be right or the number is worse than
 * no number, so this walks the braces.
 */
async function declaredArms() {
  const files = (await fs.readdir(SCHEMA)).filter((f) => f.endsWith('.x'));
  const arms = [];

  for (const file of files) {
    const raw = await fs.readFile(path.join(SCHEMA, file), 'utf8');
    const text = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

    // Each `union ... switch (...)` opens a block; take it to its matching
    // brace, whether or not the union is named, and read the cases inside it.
    const opener = /union\s*([A-Za-z0-9_]*)\s*switch\s*\(([^)]*)\)\s*\{/g;
    for (const match of text.matchAll(opener)) {
      const name = match[1] || `anonymous(${match[2].trim().split(/\s+/)[0]})`;
      let depth = 1;
      let i = match.index + match[0].length;
      const start = i;
      while (i < text.length && depth > 0) {
        if (text[i] === '{') depth += 1;
        else if (text[i] === '}') depth -= 1;
        i += 1;
      }
      const body = text.slice(start, i - 1);

      // Only cases at this union's own depth, not ones inside a nested union.
      let nested = 0;
      for (const line of body.split('\n')) {
        const opens = (line.match(/\{/g) ?? []).length;
        const closes = (line.match(/\}/g) ?? []).length;
        const caseAt = nested === 0 ? line.match(/^\s*case\s+([A-Za-z0-9_]+)\s*:(.*)$/) : null;
        if (caseAt) {
          const decl = caseAt[2].replace(/;.*$/, '').trim();
          const field = !decl || decl === 'void'
            ? null
            : decl.split(/\s+/).pop().replace(/[<>\[\]0-9]+$/, '');
          arms.push({ union: name, case: caseAt[1], field, file });
        }
        nested += opens - closes;
      }
    }
  }
  return arms;
}

/** Every key the canonical decoder used, anywhere in a decoded value. */
function keysIn(node, seen = new Set()) {
  if (Array.isArray(node)) { node.forEach((n) => keysIn(n, seen)); return seen; }
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) { seen.add(k); keysIn(v, seen); }
    return seen;
  }
  // A void arm decodes to a bare string naming the arm.
  if (typeof node === 'string') seen.add(node);
  return seen;
}

/** snake_case, as the canonical decoder renders field names. */
const snake = (s) => String(s).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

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
const arms = await declaredArms();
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
      if (!blob) continue;
      keysIn(await decodeStdin(type, blob), observed);
    }
  }
  if (fx.ledger_header?.xdr) {
    keysIn(await decodeStdin('LedgerHeaderHistoryEntry', fx.ledger_header.xdr), observed);
  }
}

const reachedArms = arms.filter((a) => {
  const field = a.field ? snake(a.field) : null;
  // A void arm is rendered as the arm's own name, lowercased without its prefix.
  const voidName = a.case.replace(/^[A-Z0-9_]*?_(?=[A-Z])/, '').toLowerCase();
  return (field && observed.has(field)) || observed.has(voidName);
});

// Some files describe things no transaction corpus can reach: peer-to-peer
// overlay messages, consensus messages, network configuration, contract spec
// metadata. Counting their arms in the denominator makes the coverage number
// look worse than it is in a way that is not informative, so a second, narrower
// denominator leaves them out and is stated alongside the first.
const UNREACHABLE_FILES = new Set([
  'Stellar-overlay.x',
  'Stellar-SCP.x',
  'Stellar-internal.x',
  'Stellar-exporter.x',
  'Stellar-contract-config-setting.x',
  'Stellar-contract-spec.x',
  'Stellar-contract-meta.x',
]);
const ledgerArms = arms.filter((a) => !UNREACHABLE_FILES.has(a.file));
const ledgerReached = reachedArms.filter((a) => !UNREACHABLE_FILES.has(a.file));

const reachedByUnion = new Map();
for (const arm of reachedArms) reachedByUnion.set(arm.union, (reachedByUnion.get(arm.union) ?? 0) + 1);
const totalByUnion = new Map();
for (const arm of arms) totalByUnion.set(arm.union, (totalByUnion.get(arm.union) ?? 0) + 1);

const report = {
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
    unions_touched: reachedByUnion.size,
    excluded_files: [...UNREACHABLE_FILES],
    note: 'Arms are matched by the field name the canonical decoder renders them under. '
      + 'The ledger figures leave out overlay, consensus, configuration and contract-spec '
      + 'definitions, which no transaction corpus can reach. A corpus of fifty-one '
      + 'transactions cannot reach most of the rest either, and the number is published so '
      + 'that is visible rather than implied.',
  },
};

await fs.mkdir(path.join(root, 'out'), { recursive: true });
await fs.writeFile(path.join(root, 'out', 'coverage.json'), `${JSON.stringify(report, null, 2)}\n`);

const lines = ['# Coverage', '',
  `What this corpus of ${report.shapes} shapes reaches, measured by \`npm run coverage\`.`, '',
  '## Per CAP', '',
  'Which protocol changes the corpus exercises. Every number here can be checked against',
  "Stellar's own protocol repository by hand.", '',
  '| CAP | shapes |', '| --- | --- |'];
for (const [cap, ids] of caps) lines.push(`| ${cap} | ${ids.join(', ')} |`);
lines.push('', '## Other bases', '', '| basis | shapes |', '| --- | --- |');
for (const [basis, ids] of others) lines.push(`| ${basis} | ${ids.length} shapes |`);
lines.push('', '## XDR union arms', '',
  `**${report.union_arms.ledger_reached} of ${report.union_arms.ledger_declared}** arms that a`,
  'transaction corpus could reach are reached by at least one fixture.',
  `Across every XDR definition in the protocol, including the ones no corpus of transactions`,
  `can reach, it is ${report.union_arms.reached} of ${report.union_arms.declared}.`, '',
  'A union arm is a case in an XDR union: a payment operation, a pool-share trustline, a muxed',
  'account. Most readers break on an arm they have never seen, so the arms a corpus never',
  'exercises are an honest statement of what it does not test. Fifty-one transactions cannot',
  'reach most of the protocol, and the number is published so that is visible rather than',
  'implied.', '',
  '> Arms are matched by the field name the canonical decoder renders them under, which is how a',
  '> reader actually meets them. The narrower figure leaves out these definitions, which',
  `> describe things no transaction corpus can reach: ${report.union_arms.excluded_files.join(', ')}.`,
  '',
  '> As a check on the denominator: XDRProof, a separate project answering the same request for',
  '> proposals, publishes 499 union arms reachable from LedgerCloseMeta at v30.0, counted by a',
  `> parser of its own. This one counts ${report.union_arms.ledger_declared}. The two are not`,
  '> measuring quite the same thing, since that count starts at LedgerCloseMeta and this one',
  '> starts by excluding the definitions listed above, so the gap of six is not a disagreement to',
  '> be resolved. What it does say is that two parsers written independently put the reachable',
  '> protocol at roughly five hundred arms rather than three hundred or eight hundred, which is',
  '> the only outside check available on a denominator this project computes itself.',
  '',
  '> The first version of this script used a regular expression that required a union to be',
  '> named, which silently skipped every anonymous union, including the one holding every',
  '> operation type. It reported 292 arms where there are 582. The denominator of a coverage',
  '> number has to be right or the number is worse than no number, so it walks the braces now.',
  '');
await fs.writeFile(path.join(root, 'docs', 'coverage.md'), `${lines.join('\n')}\n`);

console.log(`per-CAP      ${report.per_cap.caps_covered} CAPs across ${report.shapes} shapes`);
console.log(`union arms   ${report.union_arms.ledger_reached} of ${report.union_arms.ledger_declared} reachable arms reached`);
console.log(`all arms     ${report.union_arms.reached} of ${report.union_arms.declared} including unreachable definitions`);
console.log(`unions       ${report.union_arms.unions_touched} of ${report.union_arms.unions_declared} touched`);
console.log('wrote out/coverage.json and docs/coverage.md');
