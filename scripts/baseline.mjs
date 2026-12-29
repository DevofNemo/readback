// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Record what a reader does today, so that a change in it is noticed tomorrow.
//
//   node scripts/baseline.mjs write [--subject my-indexer] [--file baseline.json]
//   node scripts/baseline.mjs check [--subject my-indexer] [--file baseline.json] [--strict]
//
// A report is read once. A baseline is the same measurement turned into
// something that keeps working: the verdicts of a run, written down, and every
// later run compared against them. A cell that agreed with the ledger and has
// stopped agreeing is a regression, and it fails the check, which is what puts
// this in front of the person who caused it on the pull request that caused
// it, rather than in a report nobody re-reads.
//
// What counts as a regression is deliberately narrow. A cell that was handled
// and is now wrong or crashed is one, because something that worked does not
// any more. Losing coverage, where a subject used to answer and now says it
// has no surface for the question, is reported but does not fail unless
// --strict is given: an adapter being honest about a shape it never really
// supported is an improvement that looks like a loss. A cell that could not be
// measured at all never fails anything, because it says nothing about the
// subject. A run in which no cell was measured is not a comparison, and exits 2.
//
// Going the other way is printed too. A kit that only ever reports bad news
// gets read as a complaint rather than as a measurement.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { guardProcess, loadCorpus, loadSubjects, run, resultHash } from '../src/runner.mjs';
import { compare, failed, nothingMeasured, verdictsOf } from '../src/compare.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parse(argv) {
  const args = { command: argv[0] ?? 'help', file: 'baseline.json', subjects: null, strict: false, json: false };
  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--strict') { args.strict = true; continue; }
    if (a === '--json') { args.json = true; continue; }
    if (a === '--file' || a === '--subject') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) {
        console.error(`baseline: ${a} needs a value`);
        process.exit(2);
      }
      if (a === '--file') args.file = value;
      else args.subjects = value.split(',').map((s) => s.trim()).filter(Boolean);
      i += 1;
      continue;
    }
    console.error(`baseline: unknown argument ${a}`);
    process.exit(2);
  }
  return args;
}

const HELP = `readback baseline - notice when a reader stops agreeing with the ledger

  node scripts/baseline.mjs write   record this run as the baseline
  node scripts/baseline.mjs check   run again and compare against it

  --subject a,b     only these subjects
  --file PATH       where the baseline lives (default: baseline.json)
  --strict          also fail when a subject stops covering a shape
  --json            machine-readable comparison

check exits 1 when something that agreed with the ledger has stopped agreeing,
2 when it could not run or measured nothing, and 0 otherwise.
`;

const args = parse(process.argv.slice(2));
if (args.command === 'help' || args.command === '--help' || args.command === '-h') {
  process.stdout.write(HELP);
  process.exit(0);
}
if (args.command !== 'write' && args.command !== 'check') {
  console.error(`baseline: unknown command ${args.command}\n`);
  process.stdout.write(HELP);
  process.exit(2);
}

const corpus = await loadCorpus();
if (corpus.missing.length) {
  console.error(`corpus incomplete, no fixture for: ${corpus.missing.join(', ')}`);
  process.exit(2);
}

const runIsOver = guardProcess('baseline');
const { subjects, skipped } = await loadSubjects(args.subjects);
if (!subjects.length) {
  console.error('baseline: no subjects to run');
  for (const s of skipped) console.error(`  ${s.id}: ${s.reason}`);
  process.exit(2);
}

const result = await run({ subjects, corpus, skipped });
runIsOver();
result.result_hash = await resultHash(result);

const given = args.file;
const file = path.resolve(process.cwd(), args.file);

if (args.command === 'write') {
  const doc = {
    kit: 'readback',
    note: 'The verdicts of one run, kept so that later runs can be compared against them. '
      + 'Re-record it deliberately, with the change explained, rather than when a check fails: '
      + 'a baseline rewritten to make a failure go away is a baseline that measures nothing.',
    recorded: new Date().toISOString(),
    corpus_version: result.corpus_version,
    corpus_digest: result.corpus_digest,
    tool_version: result.tool_version,
    subjects: Object.fromEntries(result.subjects.map((s) => [s.id, s.version ?? null])),
    tally: result.tally,
    result_hash: result.result_hash,
    verdicts: verdictsOf(result),
  };
  // `check` says this carefully for a file it cannot read and `write` said
  // nothing at all for one it cannot write: a directory passed as --file, or a
  // path through a directory that is not there, arrived as a raw EISDIR or
  // ENOENT out of fs/promises.
  try {
    // Staged and renamed, not written in place. The baseline is the record a
    // later run compares against to say whether anything moved, and a write
    // interrupted partway replaced it with half a document: `check` then
    // reports "cannot read ... Unexpected end of JSON input" followed by
    // "record one first", which reads as an absence rather than as damage.
    // A rename is atomic, so the previous baseline survives a failed write.
    const staged = `${file}.${process.pid}.tmp`;
    await fs.writeFile(staged, `${JSON.stringify(doc, null, 2)}\n`);
    await fs.rename(staged, file);
  } catch (e) {
    const why = e?.code === 'EISDIR' ? 'it is a directory, not a file'
      : e?.code === 'ENOENT' ? 'the directory it is in does not exist'
        : e?.code === 'ENOTDIR' ? 'part of that path is a file, not a directory'
          : e?.code === 'EACCES' || e?.code === 'EPERM' ? 'it cannot be written to'
            : (e?.message ?? String(e));
    console.error(`baseline: cannot write ${given ?? file}: ${why}`);
    process.exit(2);
  }
  const cells = Object.values(doc.verdicts).reduce((n, row) => n + Object.keys(row).length, 0);
  console.log(`wrote ${path.relative(process.cwd(), file)}`);
  console.log(`${cells} cells, ${result.tally.handled} agreeing with the ledger, `
    + `result ${result.result_hash.slice(0, 16)}`);
  process.exit(0);
}

let baseline;
try {
  baseline = JSON.parse(await fs.readFile(file, 'utf8'));
} catch (e) {
  // As it was given, not as a path relative to here: somebody who typed
  // --file /tmp/x.json was told about ../../../tmp/x.json and had to work out
  // that the two were the same place.
  console.error(`baseline: cannot read ${given ?? file}: ${e.message}`);
  console.error('record one first:  node scripts/baseline.mjs write');
  process.exit(2);
}

// A file that parses is not a baseline. `baseline.verdicts ?? {}` laundered
// every wrong document into an empty one: `null`, `{}`, `[]`, `123`, a quoted
// string, and most realistically a result document, which carries cells rather
// than verdicts. Each of those compared nothing at all, reported "nothing that
// agreed with the ledger has stopped agreeing", and exited 0 with every cell
// filed under added, beside a real-looking result_hash lifted from the wrong
// file. src/compare.mjs refuses the mirror image of this mistake; this is the
// side that let it through, and it is the side that passes a gate.
if (!baseline || typeof baseline !== 'object' || Array.isArray(baseline)
  || !baseline.verdicts || typeof baseline.verdicts !== 'object'
  || Array.isArray(baseline.verdicts)) {
  const was = baseline === null ? 'is null, not a baseline'
    : Array.isArray(baseline) ? 'is a list, not a baseline'
      : typeof baseline !== 'object' ? `is a ${typeof baseline}, not a baseline`
        : baseline.cells ? 'is a result document: it carries cells, where a baseline carries verdicts'
          : 'is not a baseline: it carries no verdicts';
  console.error(`baseline: ${given ?? file} ${was}`);
  console.error('record one first:  node scripts/baseline.mjs write');
  process.exit(2);
}
if (baseline.recorded !== undefined && typeof baseline.recorded !== 'string') {
  console.error(`baseline: ${given ?? file} records its date as a `
    + `${typeof baseline.recorded}, not a string`);
  process.exit(2);
}

const now = verdictsOf(result);
const then = baseline.verdicts;
// compare() throws with a careful sentence when the baseline is shaped wrongly
// inside, and nothing turned that sentence into a message: it arrived as a
// stack trace with `Error:` in front of it and exit 1, which is the code for a
// reader being wrong.
let diff;
try {
  diff = compare(then, now);
} catch (e) {
  console.error(`baseline: ${given ?? file} cannot be compared: ${e?.message ?? e}`);
  process.exit(2);
}
const {
  regressions, coverageLost, coverageGained, fixed, changed, added, missing, unmeasurable,
  kitFaults,
} = diff;

const differentCorpus = baseline.corpus_digest && baseline.corpus_digest !== result.corpus_digest;

if (args.json) {
  process.stdout.write(`${JSON.stringify({
    baseline: { recorded: baseline.recorded, corpus_digest: baseline.corpus_digest, result_hash: baseline.result_hash },
    now: { corpus_digest: result.corpus_digest, result_hash: result.result_hash },
    different_corpus: differentCorpus,
    regressions,
    coverage_lost: coverageLost,
    fixed,
    coverage_gained: coverageGained,
    changed,
    added,
    missing,
    unmeasurable,
    kit_faults: kitFaults,
  }, null, 2)}\n`);
} else {
  const when = baseline.recorded ? baseline.recorded.replace('T', ' ').replace(/\..*/, 'Z') : 'an earlier run';
  console.log(`\nbaseline recorded ${when}`);
  if (differentCorpus) {
    console.log(`\nthe corpus has changed since the baseline was recorded`);
    console.log(`  baseline  ${baseline.corpus_digest}`);
    console.log(`  this run  ${result.corpus_digest}`);
    console.log('  cells present in both are still compared; the rest are listed as added.');
  }
  const list = (title, rows, line) => {
    if (!rows.length) return;
    console.log(`\n${title}`);
    for (const r of rows) console.log(`  ${line(r)}`);
  };
  list('REGRESSIONS, something that agreed with the ledger no longer does',
    regressions, (r) => `${r.shape.padEnd(5)} ${r.subject.padEnd(12)} ${r.was} -> ${r.now}`);
  list('coverage lost, a subject that answered now reports no surface',
    coverageLost, (r) => `${r.shape.padEnd(5)} ${r.subject}`);
  list('fixed, a disagreement that is gone',
    fixed, (r) => `${r.shape.padEnd(5)} ${r.subject.padEnd(12)} ${r.was} -> handled`);
  list('coverage gained, a shape this subject did not answer before',
    coverageGained, (r) => `${r.shape.padEnd(5)} ${r.subject.padEnd(12)} now ${r.now}`);
  list('not measured this time, which says nothing about the subject',
    unmeasurable, (r) => `${r.shape.padEnd(5)} ${r.subject.padEnd(12)} was ${r.was}`);
  list("this kit's own fault this time, which says nothing about the subject",
    kitFaults, (r) => `${r.shape.padEnd(5)} ${r.subject.padEnd(12)} was ${r.was}`);
  list('changed, neither better nor worse on its own terms', changed,
    (r) => `${r.shape.padEnd(5)} ${r.subject.padEnd(12)} ${r.was} -> ${r.now}`);
  list('new since the baseline', added,
    (r) => `${r.shape.padEnd(5)} ${r.subject.padEnd(12)} ${r.now}`);
  list('in the baseline and not in this run', missing,
    (r) => `${r.shape.padEnd(5)} ${r.subject}`);

  console.log('');
  if (regressions.length) {
    console.log(`${regressions.length} regression${regressions.length === 1 ? '' : 's'}.`);
  } else if (coverageLost.length && args.strict) {
    console.log(`no regressions, but ${coverageLost.length} cell${coverageLost.length === 1 ? "" : "s"} lost coverage and --strict is on.`);
  } else if (!nothingMeasured(then, now)) {
    console.log('nothing that agreed with the ledger has stopped agreeing.');
  }
}

if (nothingMeasured(then, now)) {
  console.error('baseline: nothing was measured in this run, so there is nothing to compare. '
    + 'The first reason given:');
  console.error(`  ${String(result.cells.find((c) => c.detail)?.detail ?? 'none').slice(0, 300)}`);
  process.exit(2);
}
process.exit(failed(diff, { strict: args.strict }) ? 1 : 0);
