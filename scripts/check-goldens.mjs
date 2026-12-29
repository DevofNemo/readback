// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The corpus against stellar-core's own captured LedgerCloseMeta goldens.
//
// The RFP's first acceptance check asks for two things: that the corpus
// round-trips through rs-stellar-xdr, and that it matches stellar-core's
// goldens. The first has been done since the beginning, by two independent
// decoders over every stored blob. The second was recorded as a gap in
// docs/candidates.md, with the honest note that another project answering the
// same request does use `--check-lcm` and this one does not.
//
// It turned out not to need `--check-lcm`, or a stellar-core binary at all.
// The goldens that mode verifies are committed in the stellar-core repository,
// under test-lcm-current: 866 files of framed LedgerCloseMeta across ten test
// suites, with an index naming the scenario each one captures. They can be
// read with an anonymous clone and decoded with the same canonical decoder this
// kit already treats as its authority.
//
// What that buys is two separate things, and they are worth keeping apart.
//
// The first is agreement. Every golden stellar-core captured must decode
// cleanly under the decoder whose answers this kit calls canonical. If one did
// not, either the decoder or the goldens would be wrong, and every expected
// answer in this corpus rests on that decoder being right. This is the check
// that can fail.
//
// The second is coverage, and it is the more useful of the two. stellar-core's
// goldens are written by the people who wrote the protocol, to exercise their
// own implementation. The arms they reach and this corpus does not are a list
// of what a reader could meet that nothing here tests, produced by somebody
// with no interest in making this kit look complete. That list is written out
// rather than counted, because the point of it is to be read.
//
// Absence of the goldens is not a failure. They are a 77 MB checkout of
// somebody else's repository, so this skips cleanly when they are not there,
// the same way the decoder checks skip a decoder that was not built. `--require`
// turns a skip into a failure, which is what CI passes.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { decodeFramedFile, CanonicalDecoderMissing } from '../src/canonical.mjs';
import { declaredArms, armId, UNREACHABLE_FILES } from '../src/arms.mjs';
import { writeJson } from '../src/write.mjs';
import { armReader, framedRecords } from './typed-arms.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCHEMA = path.join(root, 'schema-xdr');

const args = process.argv.slice(2);
const required = args.includes('--require');
const flagged = args.indexOf('--goldens');

/**
 * Where the goldens are.
 *
 * Named on the command line, in the environment, or in one of the places a
 * sibling clone lands. Nothing is downloaded here: a check that fetches
 * somebody else's repository behind the caller's back is a check that behaves
 * differently depending on the network, which is the opposite of what this
 * file is for.
 */
async function isDir(p) {
  try { return (await fs.stat(p)).isDirectory(); } catch { return false; }
}

async function locate() {
  // A path the caller named is used or refused. Falling through from a named
  // path to a guessed one would answer a different question than the one
  // asked, and report somebody else's directory as though it were the one
  // pointed at. Only the guesses are allowed to miss quietly.
  const named = flagged !== -1 ? args[flagged + 1] : (process.env.READBACK_CORE_GOLDENS ?? null);
  if (named) {
    if (await isDir(named)) return named;
    console.error(`no directory at ${named}`);
    console.error('this path was given explicitly, so it is not guessed around.');
    process.exit(1);
  }
  for (const guess of [
    path.join(root, '..', 'stellar-core', 'test-lcm-current'),
    path.join(root, '..', 'stellar', 'stellar-core', 'test-lcm-current'),
  ]) {
    if (await isDir(guess)) return guess;
  }
  return null;
}

const dir = await locate();
if (!dir) {
  const where = 'clone stellar/stellar-core and point --goldens or READBACK_CORE_GOLDENS '
    + 'at its test-lcm-current directory';
  if (required) {
    console.error(`no stellar-core goldens found. ${where}`);
    process.exit(1);
  }
  console.log(`no stellar-core goldens found, skipping. To run this check, ${where}.`);
  process.exit(0);
}

// The commit, read from a checkout of stellar-core and from no other repository
// the directory might happen to sit in.
let revision = null;
try {
  const git = (...argv) => execFileSync('git', ['-C', dir, ...argv], { encoding: 'utf8', stdio: 'pipe' }).trim();
  if (/\bstellar\/stellar-core(?:\.git)?$/.test(git('remote', 'get-url', 'origin'))) {
    revision = git('rev-parse', 'HEAD');
  }
} catch { /* not a checkout, which --require refuses below */ }
if (required && !revision) {
  console.error(`${dir} is not in a checkout of stellar/stellar-core, so the figures could not name`);
  console.error('the commit they are for.');
  process.exit(1);
}

const suites = (await fs.readdir(dir, { withFileTypes: true }))
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();

// What each golden is for, as stellar-core itself names it. Read so that a
// failure can say which scenario broke rather than only which hash.
const names = new Map();
for (const suite of suites) {
  try {
    const index = JSON.parse(await fs.readFile(path.join(dir, suite, 'index.json'), 'utf8'));
    for (const [k, v] of Object.entries(index)) {
      if (!k.startsWith('!')) names.set(`${suite}/${k}`, v);
    }
  } catch { /* a suite without an index still has its files checked */ }
}

const arms = await declaredArms(SCHEMA);
const read = armReader(arms);
const observed = new Set();
const bySuite = {};
let files = 0;
let records = 0;
const failures = [];

for (const suite of suites) {
  const entries = (await fs.readdir(path.join(dir, suite)))
    .filter((f) => f.endsWith('.xdr'))
    .sort();
  const armsHere = new Set();
  for (const entry of entries) {
    const file = path.join(dir, suite, entry);
    const key = `${suite}/${entry.replace(/\.xdr$/, '')}`;
    const bytes = await fs.readFile(file);
    let decoded;
    try {
      decoded = await decodeFramedFile('LedgerCloseMeta', bytes);
    } catch (e) {
      if (e instanceof CanonicalDecoderMissing) {
        const message = 'the canonical decoder (stellar CLI) is not installed, so the goldens '
          + 'cannot be checked';
        if (required) { console.error(message); process.exit(1); }
        console.log(`${message}, skipping.`);
        process.exit(0);
      }
      failures.push({ golden: key, scenario: names.get(key) ?? null, error: String(e.message) });
      continue;
    }
    files += 1;
    records += decoded.length;
    const framed = framedRecords(bytes);
    if (framed.length !== decoded.length) {
      failures.push({ golden: key, scenario: names.get(key) ?? null, error: 'the two decoders count its records differently' });
    }
    for (const record of framed) read('LedgerCloseMeta', record, armsHere);
  }
  for (const id of armsHere) observed.add(id);
  bySuite[suite] = { files: entries.length, arms: armsHere.size };
}

if (failures.length) {
  console.error(`\n${failures.length} of stellar-core's goldens did not decode:\n`);
  for (const f of failures.slice(0, 10)) {
    console.error(`  ${f.golden}${f.scenario ? `  (${f.scenario})` : ''}`);
    console.error(`    ${f.error}`);
  }
  console.error('\nEvery expected answer in this corpus rests on that decoder, so this is not a');
  console.error('problem with the goldens to be worked around.');
  process.exit(1);
}

// An empty directory decodes without a failure and proves nothing.
if (!files || !records) {
  console.error(`${dir} holds no goldens, so nothing was checked and nothing was written.`);
  process.exit(1);
}

// ---- what the goldens reach that the corpus does not ------------------------

const goldenNames = new Set(arms
  .filter((a) => !UNREACHABLE_FILES.has(a.file) && observed.has(armId(a))).map(armId));

// The corpus side comes from out/coverage.json, a build output, counted the same
// way: by the type of the value that holds the arm, with the files no
// transaction corpus reaches left out. Without it there is no comparison, and
// that is reported as such and never as a zero.
let reachedByCorpus = null;
try {
  reachedByCorpus = JSON.parse(
    await fs.readFile(path.join(root, 'out', 'coverage.json'), 'utf8'),
  ).union_arms.ledger_reached_arms ?? null;
} catch { /* reported as unavailable below, never as zero */ }

const compared = reachedByCorpus !== null;
const corpusNames = new Set(reachedByCorpus ?? []);
const onlyGoldens = compared
  ? [...goldenNames].filter((id) => !corpusNames.has(id)).sort()
  : null;
const onlyCorpus = compared
  ? [...corpusNames].filter((id) => !goldenNames.has(id)).sort()
  : null;
const bothNames = compared
  ? [...goldenNames].filter((id) => corpusNames.has(id)).length
  : null;

// The three figures have to add up in both directions, or they do not describe
// one pair of sets.
if (compared) {
  const g = bothNames + onlyGoldens.length;
  const c = bothNames + onlyCorpus.length;
  if (g !== goldenNames.size || c !== corpusNames.size) {
    console.error('the arm comparison does not reconcile:');
    console.error(`  goldens ${goldenNames.size} names, both ${bothNames} + only-goldens ${onlyGoldens.length} = ${g}`);
    console.error(`  corpus  ${corpusNames.size} names, both ${bothNames} + only-corpus  ${onlyCorpus.length} = ${c}`);
    process.exit(1);
  }
}

const report = {
  note: "stellar-core's own captured LedgerCloseMeta goldens, decoded with the decoder this "
    + 'kit calls canonical. Every golden decoding is the agreement check the RFP asks for. The '
    + 'arms they reach and this corpus does not are the useful part: a list of what a reader '
    + 'could meet that nothing here tests, written by the people who wrote the protocol.',
  measured_at: new Date().toISOString(),
  source: 'stellar/stellar-core/test-lcm-current',
  // The commit these figures are for. Upstream regenerates its goldens, so
  // without it nobody could repeat them.
  revision,
  suites: bySuite,
  files,
  records,
  decoded: files,
  failed: failures.length,
  arms: {
    compared_with_corpus: compared,
    goldens_names: goldenNames.size,
    corpus_names: compared ? corpusNames.size : null,
    both_names: bothNames,
    only_goldens: onlyGoldens,
    only_corpus: onlyCorpus,
    note: 'An arm is reached when a decoded record holds a value of that union with that arm '
      + 'taken, by type and not by name, and both sides are counted that way. '
      + 'both_names + only_goldens equals goldens_names, and '
      + 'both_names + only_corpus equals corpus_names; the script refuses to '
      + 'write this file if either sum is wrong.',
  },
};

// Never replace a comparison with the absence of one.
const previous = await (async () => {
  try {
    return JSON.parse(await fs.readFile(path.join(root, 'corpus', 'goldens.json'), 'utf8'));
  } catch { return null; }
})();
if (!report.arms.compared_with_corpus && previous?.arms?.compared_with_corpus) {
  if (required) {
    console.error('this run could not compare the goldens against the corpus, and the record');
    console.error('already holds a comparison. Refusing to replace it with nulls.');
    console.error('run `node scripts/coverage.mjs` first.');
    process.exit(1);
  }
  console.log('keeping the comparison already recorded: this run had no corpus side to compare');
  report.arms = previous.arms;
}

await writeJson(path.join(root, 'corpus', 'goldens.json'), report);

console.log(`\nstellar-core goldens: ${files} files, ${records} records, all decoded`);
console.log(`  revision ${revision ?? 'unknown'}`);
console.log(`  suites: ${suites.join(', ')}`);
console.log(`\narms reached by the goldens  ${goldenNames.size}`);
if (!compared) {
  console.log('\nout/coverage.json is not present, so what this corpus reaches is unknown here');
  console.log('and no comparison is reported. Run `npm run coverage` first for that half.');
} else {
  console.log(`arms reached by this corpus  ${reachedByCorpus.length}`);
  console.log(`reached by both             ${report.arms.both_names}`);
  console.log(`\n${onlyGoldens.length} arm name${onlyGoldens.length === 1 ? '' : 's'} stellar-core's own tests reach and this corpus does not:`);
  for (const id of onlyGoldens) console.log(`  ${id}`);
  console.log(`\n${onlyCorpus.length} this corpus reaches and stellar-core's goldens do not.`);
}
console.log('\nwrote corpus/goldens.json');
