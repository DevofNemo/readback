// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The published text may not claim a shape count the register contradicts.
//
// Adding the fifty-second shape left nine files saying fifty-one, in prose, in
// a page heading and in a navigation label, and every other check passed. A
// project whose argument is that a page cannot be allowed to drift from its
// repository had its own shape count drift in nine places at once, so the drift
// is now a test failure rather than something to notice later.
//
// Prose is not generated from the register on purpose: a sentence reading
// naturally matters more than one fewer literal. What this asserts is only that
// the literals agree with the register, in digits and in words.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

/**
 * Read a file from out/, which is a build directory and is not committed.
 *
 * A clean checkout has no run to compare against, so these reads returned null
 * and the assertions below them quietly did nothing. That is right for a clean
 * checkout and wrong for the release chain, which builds the pages before it
 * tests them: there, a missing build output means the assertion was skipped at
 * the one moment it was supposed to run, and the chain passes saying nothing.
 * One of them swallowed every error rather than only ENOENT, so a malformed
 * result would have been skipped too.
 *
 * READBACK_REQUIRE_BUILD=1, which `npm run release` sets, turns a missing file
 * into a failure. Anything other than a missing file always fails.
 */
async function readBuildOutput(...parts) {
  try {
    return JSON.parse(await fs.readFile(path.join(root, 'out', ...parts), 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    if (process.env.READBACK_REQUIRE_BUILD === '1') {
      throw new Error(
        `out/${parts.join('/')} is missing while READBACK_REQUIRE_BUILD=1, so this check would `
        + 'have been skipped; run `node src/cli.mjs report` before the tests',
      );
    }
    return null;
  }
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The local run, when it measured the readers the published one did.
 *
 * A clone without the four compiled readers measures two of six, and its
 * figures are right and are not the ones this repository publishes. The
 * release chain builds all six and sets READBACK_REQUIRE_BUILD, and there the
 * local run is always the one that counts.
 */
async function comparableRun() {
  const local = await readBuildOutput('result.json');
  if (!local || process.env.READBACK_REQUIRE_BUILD === '1') return local;
  const published = JSON.parse(
    await fs.readFile(path.join(root, 'docs', 'result.json'), 'utf8'));
  const ids = (r) => r.subjects.map((s) => s.id).sort().join();
  return ids(local) === ids(published) ? local : null;
}

// Only the counts a sentence would plausibly use. A number appearing for some
// other reason, a port or a byte length, is not a shape count.
const WORDS = {
  50: 'fifty', 51: 'fifty-one', 52: 'fifty-two', 53: 'fifty-three',
  54: 'fifty-four', 55: 'fifty-five', 56: 'fifty-six',
};

const FILES = [
  'README.md',
  // The published limits carry figures too, and one of them sat on the live
  // page saying 228 blobs across 51 shapes after the fifty-second shape added
  // four more. Every other check passed, because nothing compared a sentence
  // to a measurement.
  'corpus/limits.json',
  'docs/adapters.md',
  'docs/hardening.md',
  'docs/sightings-catalogue.md',
  'src/arms.mjs',
  'src/report.mjs',
  'src/serve.mjs',
  'src/shell.mjs',
  'scripts/coverage.mjs',
  'test/serve.test.mjs',
];

test('no published text claims a shape count the register contradicts', async () => {
  const register = JSON.parse(
    await fs.readFile(path.join(root, 'corpus', 'shapes.json'), 'utf8'),
  );
  const count = register.shapes.length;
  assert.equal(
    register.shape_count,
    count,
    `the register's own shape_count says ${register.shape_count} and it lists ${count}`,
  );

  const wrongWords = Object.entries(WORDS)
    .filter(([n]) => Number(n) !== count)
    .map(([, w]) => w);

  const offences = [];
  for (const file of FILES) {
    let text;
    try {
      text = await fs.readFile(path.join(root, file), 'utf8');
    } catch {
      continue; // a generated page may not be built yet
    }
    for (const word of wrongWords) {
      // Not followed by a hyphen, or "fifty" matches inside "fifty-two" and
      // the test reports the very count it was asked to accept.
      if (new RegExp(`\\b${word}(?!-)\\b`, 'i').test(text)) {
        offences.push(`${file} says "${word}" where the register says ${count}`);
      }
    }
    // The digit form, where a shape count is what is being counted. The window
    // is deliberately loose: the README's opening sentence read "51 rare but
    // entirely valid transaction shapes", and a pattern that wanted the number
    // directly beside the word walked straight past the first sentence a
    // reader sees.
    for (const m of text.matchAll(/\b(5[0-6])\b(?:\s+[\w-]+){0,6}?\s+(?:transaction\s+)?shapes?\b/gi)) {
      if (Number(m[1]) !== count) {
        offences.push(`${file} says "${m[0].trim()}" where the register says ${count}`);
      }
    }
  }

  assert.deepEqual(offences, [], `stale shape counts:\n  ${offences.join('\n  ')}`);
});

test('the linter documents the number of findings it actually reports', async () => {
  // Two documents carry a table of what each run of the linter found, and both
  // sat at 27 after the check twice got sharper. They are prose, written as a
  // history rather than generated, so what is asserted here is only that the
  // newest row agrees with what the check reports now, and that the two
  // documents agree with each other.
  let recorded;
  try {
    recorded = JSON.parse(
      await fs.readFile(path.join(root, 'linter', 'measured.json'), 'utf8'),
    );
  } catch {
    return; // the linter has not been run against a subject in this checkout
  }

  const offences = [];
  for (const file of ['docs/linter.md', 'linter/MEASURED.md']) {
    const text = await fs.readFile(path.join(root, file), 'utf8');
    const rows = [...text.matchAll(/^\|\s*\w+\s*\|\s*(\d+)\s*\|/gm)].map((m) => Number(m[1]));
    if (!rows.length) {
      offences.push(`${file} records no run at all`);
      continue;
    }
    const newest = rows[rows.length - 1];
    if (newest !== recorded.findings) {
      offences.push(`${file}'s newest run says ${newest} findings where the check reports `
        + `${recorded.findings}`);
    }
    if (!new RegExp(`What the ${recorded.findings} are`).test(text)) {
      offences.push(`${file} does not describe the ${recorded.findings} findings it reports`);
    }
    // How much was read is as much a measurement as what was found, and it
    // drifted by one without anything noticing: the documents said 219 Go
    // files while the check reported 220. A figure that close to right is the
    // hardest kind to catch by eye, which is the argument for not using eyes.
    const scanned = /(\d+) Go files scanned/.exec(text);
    if (!scanned) {
      offences.push(`${file} does not say how many files were scanned`);
    } else if (Number(scanned[1]) !== recorded.files_scanned) {
      offences.push(`${file} says ${scanned[1]} Go files scanned where the check reports `
        + `${recorded.files_scanned}`);
    }
  }

  assert.deepEqual(offences, [], `the linter's documents are stale:\n  ${offences.join('\n  ')}`);
});

test('the published limits quote the byte check correctly', async () => {
  // corpus/roundtrip.json is written by the check itself, so it is the figure
  // of record. A sentence that disagrees with it is a sentence nobody measured.
  let record;
  try {
    record = JSON.parse(
      await fs.readFile(path.join(root, 'corpus', 'roundtrip.json'), 'utf8'),
    );
  } catch {
    return; // the byte check has not been run in this checkout
  }

  const limits = JSON.parse(
    await fs.readFile(path.join(root, 'corpus', 'limits.json'), 'utf8'),
  );

  let matched = 0;
  const offences = [];
  for (const limit of limits.limits) {
    // Third spelling. It said "stored blobs", then "blobs"; the limits say
    // "all 240 of them across 54 shapes". Each time the pattern matched
    // nothing, the loop never ran, and the test passed over a figure it was
    // the only guard on: the published limit could claim 999 blobs across 12
    // shapes with the whole chain green. Rewriting the needle was the wrong
    // fix twice, so the assertion below now fails when it matches nothing,
    // which is the only way a check like this stays honest.
    for (const m of String(limit.detail).matchAll(/(\d+) of them across (\d+) shapes/g)) {
      matched += 1;
      if (Number(m[1]) !== record.blobs || Number(m[2]) !== record.shapes) {
        offences.push(`${limit.id} says "${m[0]}" where the check recorded `
          + `${record.blobs} blobs across ${record.shapes} shapes`);
      }
    }
  }

  // The figure has to be found, not merely not-contradicted. Twice this
  // assertion passed because the sentence had been reworded out from under
  // the pattern, and silence read as agreement.
  assert.ok(matched > 0,
    'the published limits no longer state the blob count in a form this test can read, '
    + 'so the only guard on that figure checked nothing');
  assert.deepEqual(offences, [], `stale figures in the published limits:\n  ${offences.join('\n  ')}`);
});

/**
 * No em dash in anything published.
 *
 * One had reached the report generator and from there the published page. It is
 * a small thing, but the page argues that its figures were measured rather than
 * written, and a reader who finds the prose carelessly punctuated has one more
 * reason to doubt that. Checked in the generators as well as the output, so a
 * rebuild cannot reintroduce it.
 */
test('published text carries no em dash', async () => {
  // This read the top level of each directory and nothing below it, so the six
  // subject adapters, the shape builders, the corpus checks and the linter's
  // own documents were never looked at. An em dash did reach generate/ and was
  // caught only because it landed in a file that happened to sit at the top.
  // Walking down costs nothing and is the difference between a guard and the
  // appearance of one.
  const roots = ['src', 'scripts', 'docs', 'sightings', 'crosscheck', 'generate',
    'corpus', 'linter', 'test', 'adapters'];
  const files = ['README.md', 'NOTICE', 'submission.md', 'CONTRIBUTING.md', 'SECURITY.md'];
  const walk = async (dir) => {
    let entries = [];
    try {
      entries = await fs.readdir(path.join(root, dir), { withFileTypes: true });
    } catch { return; }
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const rel = path.join(dir, e.name);
      if (e.isDirectory()) await walk(rel);
      else if (/\.(mjs|md|html|go)$/.test(e.name)) files.push(rel);
    }
  };
  for (const dir of roots) await walk(dir);
  const guilty = [];
  for (const f of files) {
    const text = await fs.readFile(path.join(root, f), 'utf8').catch(() => '');
    // The guard tested the literal character only, so &mdash; sailed through
    // it and five em dashes were published on the live pages, three of them in
    // the status bar on the front page. An entity renders as the character it
    // names, so a check on the character has to know its spellings.
    const spellings = [/\u2014/, /&mdash;/i, /&#8212;/, /&#x2014;/i];
    // This file has to name the spellings in order to look for them, and
    // check-guards.mjs has to name the defect it plants, which is one of them.
    // The linter's vendored document is somebody else's prose. Each is exempt
    // by name rather than by a pattern, so another exemption has to be argued
    // for rather than acquired.
    const EXEMPT = new Set(['test/counts.test.mjs', 'scripts/check-guards.mjs',
      'docs/readback-lint.VENDORED.md', 'docs/stellar-sdk.VENDORED.md']);
    if (!EXEMPT.has(f) && spellings.some((re) => re.test(text))) guilty.push(f);
  }
  // The floor guards the walk itself: a change that stops it descending drops
  // the count sharply, and a test that then passes over fifty files is worse
  // than no test. The old top-level-only walk reached 73 of the 132 below.
  assert.ok(files.length > 110, `the walk found only ${files.length} files to check`);
  assert.deepEqual(guilty, [], `em dash in: ${guilty.join(', ')}`);
});

/**
 * The ledger evidence the README prints must match the record on disk.
 *
 * The README names the contract, the result hash, the ledger and two fixture
 * transactions, so that somebody can check the claim without running anything.
 * Hard-coded facts go stale: a later run that re-attests would leave the
 * README pointing a reader at a hash the ledger no longer holds, which is
 * worse than printing nothing, because it invites a check that fails.
 */
test('the README ledger evidence matches the attestation and the fixtures', async () => {
  const readme = await fs.readFile(path.join(root, 'README.md'), 'utf8');
  const attestation = JSON.parse(
    await fs.readFile(path.join(root, 'corpus', 'attestation.json'), 'utf8'),
  );

  assert.ok(readme.includes(attestation.contract), 'the README names another contract');
  assert.ok(readme.includes(attestation.result_hash), 'the README prints a stale result hash');
  assert.ok(
    readme.includes(String(attestation.ledger)),
    `the README does not name ledger ${attestation.ledger}`,
  );

  for (const shape of ['D7', 'G6']) {
    const fixture = JSON.parse(
      await fs.readFile(path.join(root, 'corpus', 'fixtures', `${shape}.json`), 'utf8'),
    );
    const hashes = (fixture.transactions ?? []).map((t) => t.hash).filter(Boolean);
    assert.ok(hashes.length, `${shape} carries no transaction hash`);
    assert.ok(
      hashes.some((h) => readme.includes(h)),
      `the README cites a transaction ${shape} was not captured from`,
    );
  }

  // out/ is a build directory and is not committed, so a clean clone has no
  // run to compare against. The README's figures are checked against the
  // attestation above either way; this last step only adds the case where a
  // run exists locally and has moved on from what was attested.
  const latest = await comparableRun();
  if (latest) {
    assert.equal(
      latest.result_hash,
      attestation.result_hash,
      'the attested hash and the latest run disagree; re-attest or stop citing it',
    );
  }
});

/**
 * A withdrawn finding may not linger in the disclosure record.
 *
 * Three did. Each carried a note describing Horizon behaviour that the
 * withdrawal had already disproved, filed under a status meaning "not yet
 * reported", which reads as three unreported defects rather than three
 * mistakes this kit made and corrected. The withdrawal record is an asset
 * here; a stale disclosure note beside it is the opposite.
 */
test('the disclosure record holds no withdrawn finding', async () => {
  const assigned = JSON.parse(
    await fs.readFile(path.join(root, 'corpus', 'findings.json'), 'utf8'),
  ).assigned;
  const disclosures = JSON.parse(
    await fs.readFile(path.join(root, 'corpus', 'disclosures.json'), 'utf8'),
  ).disclosures;

  const withdrawn = Object.entries(assigned)
    .filter(([, v]) => v.status === 'withdrawn')
    .map(([k]) => k);
  const lingering = withdrawn.filter((k) => k in disclosures);
  assert.deepEqual(lingering, [], `withdrawn but still disclosed: ${lingering.join(', ')}`);

  // And the reverse: anything still open must have a disclosure line, because
  // SECURITY.md promises one and the page counts the ones that say "none".
  const open = Object.entries(assigned)
    .filter(([, v]) => v.status === 'open')
    .map(([k]) => k);
  const undisclosed = open.filter((k) => !(k in disclosures));
  assert.deepEqual(undisclosed, [], `open with no disclosure line: ${undisclosed.join(', ')}`);
});

/**
 * A value may not be the evidence that a union arm was taken.
 *
 * Arms are matched by the name the canonical decoder renders them under, and
 * an anonymous union switching on int names its cases with the number itself,
 * so the candidate names came out as the bare strings "0", "1", "2". The
 * observed set holds decoded values as well as keys, because a void arm
 * decodes to a bare string naming itself, and an account with a zero liability
 * balance decodes to "0". Every extension point in the schema therefore
 * counted as reached on the strength of somebody's empty balance.
 *
 * The published figure did not move when this was fixed: those arms really are
 * reached, under the names v0 and v1 the decoder actually uses. The number was
 * right for the wrong reason, which is the kind of correctness that stops
 * being correct without warning.
 */
test('a bare number never establishes that an arm was reached', async () => {
  const { declaredArms, armReached, armId } = await import('../src/arms.mjs');
  const arms = await declaredArms(path.join(root, 'schema-xdr'));

  // The subject is an arm whose case is a bare number, which is what the
  // extension points use. Selecting them by the union's name tied this test to
  // how anonymous unions happen to be named, and it failed the day they were
  // named properly, over a naming change that left its subject untouched.
  const numberedCase = arms.filter((a) => /^[0-9]+$/.test(a.case));
  assert.ok(numberedCase.length > 30, 'the schema should still declare numbered extension arms');

  const digitsOnly = new Set(['0', '1', '2', '3', '4', '5']);
  const matched = numberedCase.filter((a) => armReached(a, digitsOnly));
  assert.deepEqual(
    matched.map(armId),
    [],
    'a decoded number was taken as proof that an extension arm was present',
  );

  // And the names the decoder does use must still match, or the fix would have
  // traded a false reach for a false miss.
  const realNames = new Set(['v0', 'v1', 'v2']);
  assert.ok(
    numberedCase.filter((a) => armReached(a, realNames)).length > 30,
    'the decoder renders these arms v0, v1, v2 and they must still be matched',
  );
});

/**
 * The goldens report may not present a missing half as a measured zero.
 *
 * Its first CI run did. The comparison against stellar-core's goldens needs
 * what this corpus reaches, which lives in out/coverage.json, a build output.
 * The job that ran the check had never produced it, so the corpus side read as
 * an empty list and the step announced that stellar-core's goldens reach 213
 * arms this corpus does not. Every one was false, and the figure was printed
 * in the same shape as a measured one.
 *
 * That is the failure this kit is built to catch, in the kit itself, which is
 * why it is held by a test rather than only fixed.
 */
test('the goldens report distinguishes an unmeasured half from a zero', async () => {
  const report = JSON.parse(
    await fs.readFile(path.join(root, 'corpus', 'goldens.json'), 'utf8'),
  );
  assert.equal(typeof report.arms.compared_with_corpus, 'boolean');

  if (!report.arms.compared_with_corpus) {
    for (const key of ['corpus_names', 'both_names', 'only_goldens', 'only_corpus']) {
      assert.equal(
        report.arms[key], null,
        `${key} must be null when no comparison was made, never 0 or an empty list`,
      );
    }
    return;
  }

  assert.ok(report.arms.corpus_names > 0, 'a comparison was claimed against nothing');
  // The published figures have to be one description of one pair of sets. They
  // were not: golden records were compared against corpus names and the result
  // was published as the overlap, which reconciled with neither side.
  assert.equal(report.arms.both_names + report.arms.only_goldens.length,
    report.arms.goldens_names, 'both + only-goldens does not equal the goldens total');
  assert.equal(report.arms.both_names + report.arms.only_corpus.length,
    report.arms.corpus_names, 'both + only-corpus does not equal the corpus total');
  assert.ok(Array.isArray(report.arms.only_goldens));
  assert.ok(Array.isArray(report.arms.only_corpus));
  assert.equal(report.failed, 0, 'a golden that did not decode must fail the check');
  assert.ok(report.files > 0 && report.records >= report.files);
});

/**
 * No published document may say the goldens check is not done.
 *
 * Three places said so, written when it was true, and two of them were found
 * hours apart: the limits entry on the report page, and the sightings
 * catalogue's note on stellar-core#5435. Each was correct when written and
 * false the moment the check landed, which is the ordinary way a repository
 * and its published pages come apart.
 *
 * Past tense is allowed, because the candidate queue keeps the record of what
 * the gap was and why it closed, and that record is worth having.
 */
test('no published page claims the goldens check is still undone', async () => {
  let ran = false;
  try {
    const goldens = JSON.parse(
      await fs.readFile(path.join(root, 'corpus', 'goldens.json'), 'utf8'),
    );
    ran = goldens.files > 0 && goldens.failed === 0;
  } catch { /* the check has not run; the claims below would then be true */ }
  if (!ran) return;

  const present = [
    /this kit does not use `?--check-lcm`?/i,
    /does not run\b[^.]{0,80}golden/i,
    /golden[^.]{0,60}\bit does not run\b/i,
    /needs a core binary/i,
  ];

  const offences = [];
  for (const file of ['README.md', 'docs/sightings-catalogue.md', 'docs/candidates.md',
    'docs/hardening.md', 'corpus/limits.json']) {
    let text;
    try { text = await fs.readFile(path.join(root, file), 'utf8'); } catch { continue; }
    for (const re of present) {
      const hit = re.exec(text);
      if (hit) offences.push(`${file}: "${hit[0].slice(0, 70)}"`);
    }
  }
  assert.deepEqual(offences, [], `the goldens check runs, but:\n  ${offences.join('\n  ')}`);
});

/**
 * The goldens figures in prose must match the file the check wrote.
 *
 * They were typed into the README and the sightings catalogue by hand, which
 * is how every other stale figure in this repository got there. Commas count:
 * the record total is written 15,306 in prose and 15306 in JSON, and a guard
 * that only looked for the bare digits would have passed over a drift in the
 * form the reader actually sees.
 */
test('the goldens figures in prose match corpus/goldens.json', async () => {
  let goldens;
  try {
    goldens = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'goldens.json'), 'utf8'));
  } catch { return; }

  const commas = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const forms = (n) => [String(n), commas(n)];

  const offences = [];
  for (const file of ['README.md', 'docs/sightings-catalogue.md', 'corpus/limits.json']) {
    let text;
    try { text = await fs.readFile(path.join(root, file), 'utf8'); } catch { continue; }
    if (!/golden/i.test(text)) continue;

    // Each figure is tied to its own unit. An earlier version asked for both
    // whenever either appeared, and flagged the catalogue for not quoting a
    // record count it never claimed to quote: a guard demanding something the
    // page was never asserting, which is its own kind of false finding.
    for (const [label, value, unit] of [
      ['files', goldens.files, /\b(\d{1,3}(?:,\d{3})*|\d+)\s+(?:golden\s+)?files\b/i],
      ['records', goldens.records, /\b(\d{1,3}(?:,\d{3})*|\d+)\s+(?:LedgerCloseMeta\s+)?records\b/i],
    ]) {
      const quoted = unit.exec(text);
      if (!quoted) continue;
      if (!forms(value).includes(quoted[1])) {
        offences.push(`${file} says ${quoted[1]} ${label} where the check reports ${value}`);
      }
    }
  }
  assert.deepEqual(offences, [], `stale goldens figures:\n  ${offences.join('\n  ')}`);
});

/**
 * The catalogue's own arithmetic.
 *
 * Its "Not established" table held nine rows while the sentence above it said
 * seven, and that disagreement was published for days on a page whose entire
 * argument is that a figure should match what it counts. Two of the nine were
 * then established from the repositories' pull requests, which brought the
 * table to seven and made the sentence true, but a number that becomes correct
 * by accident is not a number anybody should trust.
 *
 * Also checks the eighteen the RFP names are all still present, since the
 * count appears in the page title and in the submission.
 */
test('the sightings catalogue agrees with its own tables', async () => {
  const text = await fs.readFile(path.join(root, 'docs', 'sightings-catalogue.md'), 'utf8');

  const words = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
    eight: 8, nine: 9, ten: 10,
  };

  const section = (heading) => {
    const from = text.indexOf(`## ${heading}`);
    assert.ok(from !== -1, `the catalogue no longer has a "${heading}" section`);
    const rest = text.slice(from + 3);
    const to = rest.indexOf('\n## ');
    return rest.slice(0, to === -1 ? undefined : to);
  };

  const notEstablished = section('Not established');
  const rows = (notEstablished.match(/^\| `[a-z-]+#\d+`/gm) ?? []).length;

  const claim = /(\w+) sightings could not be verified first-hand/.exec(notEstablished);
  assert.ok(claim, 'the catalogue no longer states how many are unestablished');
  const stated = words[claim[1].toLowerCase()];
  assert.ok(stated, `unreadable number word: ${claim[1]}`);
  assert.equal(
    rows, stated,
    `the catalogue says ${claim[1]} sightings are unestablished and lists ${rows}`,
  );

  // Every identifier the catalogue carries, across all its sections.
  const ids = new Set((text.match(/`[a-z-]+#\d{3,5}`/g) ?? []));
  assert.equal(ids.size, 18, `the catalogue carries ${ids.size} sightings, not the eighteen named`);
});

/**
 * The link previews must carry the figures the run actually produced.
 *
 * The index page's description said "51 rare but valid transactions, measured
 * against five independent readers" while the corpus held 54 and the matrix
 * held 6. That sentence is what a link preview shows on a submission page or
 * in a chat, so it was the first thing most people read about this project,
 * and it was wrong in the two numbers that matter most.
 */
test('page descriptions carry no stale shape or subject count', async () => {
  const { ALL_PAGES } = await import('../src/shell.mjs');
  // out/ is a build directory and is not committed, so this has to tolerate
  // its absence or it fails on every clean checkout. That was the second time
  // today a test here read it without a guard, which is why the next test in
  // this file checks that none of them do.
  const result = (await comparableRun())?.cells ?? [];
  if (!result.length) return;
  const shapes = new Set(result.map((c) => c.shape)).size;
  const subjects = new Set(result.map((c) => c.subject)).size;

  const words = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
  const wrongSubject = new RegExp(
    `\\b(${words.filter((w, i) => i + 1 !== subjects).join('|')})\\s+independent\\s+readers\\b`, 'i',
  );

  const offences = [];
  for (const page of ALL_PAGES) {
    const d = page.description ?? '';
    for (const n of (d.match(/\b\d{1,3}\b/g) ?? [])) {
      if (/shapes?|transactions?/i.test(d) && Number(n) !== shapes && Number(n) > 20) {
        offences.push(`${page.href}: says ${n} where the run has ${shapes} shapes`);
      }
    }
    if (wrongSubject.test(d)) {
      offences.push(`${page.href}: names a reader count that is not ${subjects}`);
    }
  }
  assert.deepEqual(offences, [], `stale figures in link previews:\n  ${offences.join('\n  ')}`);
});

/**
 * What the limits say a subject reaches must be what it reaches.
 *
 * One of them said wallet-backend "holds on all five shapes it reaches". It
 * reached five when that was written and seven after D7 and G6 were added,
 * and the sentence stayed as it was. A limit that undercounts its own evidence
 * is a strange way to be wrong, but it is still a published figure that the
 * data contradicts.
 */
test('the limits agree with each subject reach', async () => {
  const limitsFile = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'limits.json'), 'utf8'));
  const limits = limitsFile.limits ?? limitsFile;
  // The published run where there is no local one of the same readers, so that
  // a clone checks the sentence too.
  const result = ((await comparableRun())
    ?? JSON.parse(await fs.readFile(path.join(root, 'docs', 'result.json'), 'utf8'))).cells;

  const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight',
    'nine', 'ten', 'eleven', 'twelve'];

  const offences = [];
  let read = 0;
  for (const limit of limits) {
    const text = String(limit.detail ?? '');
    const m = /(?:holds|agrees) on all (\w+) shapes it (?:reaches|answers)/.exec(text);
    if (!m) continue;
    read += 1;
    const subject = /adapters\/([a-z-]+)/.exec(text)?.[1];
    assert.ok(subject, 'the claim no longer names the adapter it is about');
    const reached = result.filter(
      (c) => c.subject === subject && c.verdict !== 'undefined' && c.verdict !== 'unmeasured',
    );
    const stated = words.indexOf(m[1].toLowerCase());
    if (stated !== reached.length) {
      offences.push(`${subject}: the limits say ${m[1]} shapes, the run says ${reached.length}`);
    }
    const held = reached.filter((c) => c.verdict === 'handled').length;
    if (held !== reached.length) {
      offences.push(`${subject}: "on all" is false, ${held} of ${reached.length} handled`);
    }
  }
  assert.ok(read > 0, 'no limit states how many shapes a reader answers in a form this can read');
  assert.deepEqual(offences, [], offences.join('\n  '));
});

/**
 * The report's prose about the linter, and the limits' count of unestablished
 * sightings, must match the files that hold those figures.
 *
 * Both had drifted. The report said the linter had been corrected three times
 * and reported "136 findings, then 27" after it had been corrected five times
 * and come down to ten. The limits said eight sightings were unestablished
 * while the catalogue listed seven.
 */
test('the report and the limits match the linter table and the catalogue', async () => {
  const measured = await fs.readFile(path.join(root, 'linter', 'MEASURED.md'), 'utf8');
  const runs = [...measured.matchAll(/^\| (?:\w+) \| (\d+) \|/gm)].map((m) => Number(m[1]));
  assert.ok(runs.length >= 2, 'the linter table no longer records its runs');

  // Whitespace is normalised before matching: the template wraps these
  // sentences, so a phrase that reads as one line in the browser is split by
  // a newline in the file, and an exact match on the raw HTML misses it. The
  // first version of this test failed for that reason and not for the one it
  // was written to catch, which is the worst way for a test to fail.
  const page = (await fs.readFile(path.join(root, 'docs', 'index.html'), 'utf8'))
    .replace(/\s+/g, ' ');
  const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight',
    'nine', 'ten', 'eleven', 'twelve'];
  const corrections = words[runs.length - 1] ?? String(runs.length - 1);
  // "rounds of being proved wrong by real code", not "times a real indexer
  // proved them wrong": the eighth correction came from stellar-rpc rather than
  // from the indexer, so the old sentence named the wrong source. The figure is
  // still the table's, which is what this test is for.
  assert.ok(
    page.includes(`the ${corrections} rounds of being proved`),
    `the page does not say the linter was proved wrong ${corrections} times`,
  );
  assert.ok(page.includes(`reported ${runs[0]} findings`), 'the page misstates the first run');
  assert.ok(
    page.includes(`reports ${runs[runs.length - 1]}`),
    'the page misstates what the linter reports now',
  );

  const catalogue = await fs.readFile(path.join(root, 'docs', 'sightings-catalogue.md'), 'utf8');
  const notEstablished = catalogue.slice(catalogue.indexOf('## Not established'));
  const rows = (notEstablished.match(/^\| `[a-z-]+#\d+`/gm) ?? []).length;
  const limitsFile = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'limits.json'), 'utf8'));
  const limits = limitsFile.limits ?? limitsFile;
  const entry = limits.find((l) => /listed sightings were not verified/.test(l.heading ?? ''));
  assert.ok(entry, 'the limits no longer carry the unestablished-sightings entry');
  const stated = words.indexOf(entry.heading.split(' ')[0].toLowerCase());
  assert.equal(
    stated, rows,
    `the limits say ${entry.heading.split(' ')[0]} unestablished, the catalogue lists ${rows}`,
  );
});

/**
 * No test may read a build output without tolerating its absence.
 *
 * Twice in one day a check here read out/result.json directly, passed locally
 * where a run had already written it, and failed on the first clean checkout
 * in CI. The fix each time was one try/catch; the problem was that nothing
 * stopped the third.
 *
 * Reads this file's own source, because the rule is about how these tests are
 * written rather than about what they measure.
 */
test('no test reads out/ without tolerating a clean checkout', async () => {
  const dir = path.join(root, 'test');
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.mjs'));

  const offences = [];
  for (const file of files) {
    const source = await fs.readFile(path.join(dir, file), 'utf8');
    const re = /fs\.readFile\(\s*path\.join\(root, 'out'/g;
    for (const m of source.matchAll(re)) {
      // The read is guarded when a try opens before it and no catch has closed
      // in between. Crude, and that is deliberate: a cleverer check here would
      // be another thing to get wrong.
      const before = source.slice(0, m.index);
      const lastTry = before.lastIndexOf('try {');
      const lastCatch = before.lastIndexOf('} catch');
      // readBuildOutput is the guard, and the only read inside it is its own,
      // so a read in that function is the one this rule is satisfied by.
      const inHelper = /async function readBuildOutput\([^)]*\)\s*\{(?![\s\S]*?\n\})/
        .test(before.slice(before.lastIndexOf('async function')));
      if (!inHelper && (lastTry === -1 || lastCatch > lastTry)) {
        const line = before.split('\n').length;
        offences.push(`${file}:${line} reads out/ outside a try`);
      }
    }
  }
  assert.deepEqual(offences, [], offences.join('\n  '));
});

test('the attribution the licence makes a condition is actually in NOTICE', async () => {
  // Apache-2.0 section 4(d) requires a redistributor to carry the attribution
  // notices from NOTICE, and section 6 grants no trademark rights. Those two
  // clauses are the only hold this project has on a copy of itself, and both
  // work through text that is easy to delete in a tidy-up without anyone
  // noticing, because nothing breaks when it goes.
  //
  // Everything below is compared with runs of whitespace flattened. The first
  // version of this guard looked for exact strings and failed on two phrases
  // that were present but wrapped across a line, which is the other way a
  // check stops being useful: it fails on something that is fine, gets edited
  // until it passes, and nobody trusts it after that.
  const flat = (t) => t.replace(/\s+/g, ' ');
  const has = (haystack, needle) => flat(haystack).includes(flat(needle));

  const notice = await fs.readFile(path.join(root, 'NOTICE'), 'utf8');
  for (const [what, needle] of [
    ['the origin', 'github.com/DevofNemo/readback'],
    ['the copyright line', 'Copyright 2026 Readback'],
    ['the 4(d) attribution requirement', 'Section 4(d) of the License requires'],
    ['the trademark reservation', 'are not licensed by the Apache License'],
  ]) {
    assert.ok(has(notice, needle), `NOTICE no longer states ${what}`);
  }

  // And the published page has to say the same thing, because that is where
  // somebody deciding whether to copy this actually reads.
  const index = await fs.readFile(path.join(root, 'docs', 'index.html'), 'utf8');
  for (const [what, needle] of [
    ['the licence', 'Apache License 2.0'],
    ['the reservation of the name', 'no rights to the name Readback'],
    ['where the work was written', 'github.com/DevofNemo/readback'],
  ]) {
    assert.ok(has(index, needle), `the page no longer names ${what}`);
  }

  // The ledger record is the part a copy cannot reproduce, so the page has to
  // keep pointing at it, and the README has to carry every identifier a reader
  // needs to check it without trusting this repository.
  const attestation = JSON.parse(
    await fs.readFile(path.join(root, 'corpus', 'attestation.json'), 'utf8'));
  assert.ok(has(index, String(attestation.ledger)),
    'the page no longer names the ledger its run was recorded at');

  const readme = await fs.readFile(path.join(root, 'README.md'), 'utf8');
  for (const value of [attestation.contract, attestation.transaction,
    String(attestation.ledger), attestation.result_hash]) {
    assert.ok(has(readme, value), `the README provenance no longer names ${value}`);
  }
});

test('every source file says what it is and under what terms', async () => {
  // Apache-2.0's own appendix asks for a notice in each file, and the reason
  // is practical rather than ceremonial: a file copied out of this repository
  // carries nothing else. The LICENSE and NOTICE sit at the root, and a single
  // adapter or check lifted into somebody's project arrives with no statement
  // of what it is or what the terms are. Nothing breaks when a header is
  // dropped, which is why this is a test and not a convention.
  const { execFileSync } = await import('node:child_process');
  const tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' })
    .split('\n').filter(Boolean);
  // Third-party code, vendored to be served. Stamping this project's copyright
  // on somebody else's work would be a false claim, and the stronger kind:
  // wasm_exec.js carries the Go Authors' BSD notice three lines in, and the
  // SDK bundle is published under its own terms. They keep their own headers
  // and this list names them so the exemption is a decision on the record
  // rather than a gap in a pattern.
  const VENDORED = new Set(['docs/stellar-sdk.min.js', 'docs/wasm_exec.js']);
  const sources = tracked
    .filter((f) => /\.(mjs|js|go|py|rs)$/.test(f))
    .filter((f) => !VENDORED.has(f));
  for (const f of VENDORED) {
    assert.ok(tracked.includes(f), `${f} is exempted here but is no longer in the repository`);
  }
  assert.ok(sources.length > 100, `expected the source tree, found ${sources.length} files`);

  const missing = [];
  for (const file of sources) {
    const head = (await fs.readFile(path.join(root, file), 'utf8')).slice(0, 400);
    if (!head.includes('SPDX-License-Identifier: Apache-2.0')) missing.push(`${file}: no licence line`);
    else if (!head.includes('Copyright 2026 Readback')) missing.push(`${file}: no copyright line`);
    // A shebang has to stay on line one or the file stops being executable,
    // so the header goes under it, never above.
    const first = head.split('\n')[0];
    if (first.startsWith('// SPDX') && head.split('\n')[2]?.startsWith('#!')) {
      missing.push(`${file}: header pushed the shebang off line one`);
    }
  }
  assert.deepEqual(missing, [], `source files without a licence header:\n  ${missing.join('\n  ')}`);
});

// A total spelled out in prose under a table of the numbers it adds up.
//
// The mutation page states its total in words, which reads better than a digit
// and drifts just as quietly: the table gained a row and the sentence under it
// kept the old figure, and nothing anywhere disagreed, because the figure that
// measures it is the table on the same page. Spelling it out is also what
// hides it from the claim check, which reads digits.
const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen',
  'eighteen', 'nineteen'];
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

/** The number a written-out English figure up to 9,999 names. */
function fromWords(text) {
  let total = 0;
  let part = 0;
  for (const word of text.toLowerCase().replace(/-/g, ' ').split(/[\s,]+/)) {
    if (word === 'and' || word === '') continue;
    const one = ONES.indexOf(word);
    if (one >= 0) { part += one; continue; }
    if (word in TENS) { part += TENS[word]; continue; }
    if (word === 'hundred') { part *= 100; continue; }
    if (word === 'thousand') { total += part * 1000; part = 0; continue; }
    throw new Error(`not a number word: ${word}`);
  }
  return total + part;
}

test('the mutation page is a rendering of what the instrument measured', () => {
  // The table used to be typed into the page by hand, which is how a row came
  // to say nine check scripts while there were fourteen. It is generated now
  // from corpus/mutation.json against the groups in corpus/mutation-groups.json,
  // so this holds the page to the record rather than to itself.
  return (async () => {
    const page = await fs.readFile(path.join(root, 'docs/mutation.md'), 'utf8');
    assert.ok(page.includes('<!--mutation-table-->'),
      'the page no longer has a place for the measured table');
    assert.ok(page.includes('<!--mutation-total-->'),
      'the page no longer has a place for the measured total');

    const groups = JSON.parse(await fs.readFile(
      path.join(root, 'corpus/mutation-groups.json'), 'utf8'));
    const record = JSON.parse(await fs.readFile(
      path.join(root, 'corpus/mutation.json'), 'utf8'));

    // Every source file belongs to exactly one group, measured or named as
    // deliberately not measured. A file in neither is a file nobody decided
    // about.
    const placed = [...groups.groups.flatMap((g) => g.files), ...groups.unmeasured.files];
    assert.equal(new Set(placed).size, placed.length,
      'a file is named in more than one mutation group');

    const walk = async (dir) => {
      const out = [];
      for (const e of await fs.readdir(dir, { withFileTypes: true })) {
        // Anything beginning with a dot is not this project's code: the
        // pinned wallet-backend clone lives in .wallet-backend, and the
        // linter is measured against it rather than measuring it.
        if (e.name.startsWith('.')) continue;
        if (/^(node_modules|target|frames|out|docs|test|contract|readers|adapters|schema-xdr|film|testdata)$/.test(e.name)) continue;
        const f = path.join(dir, e.name);
        if (e.isDirectory()) out.push(...await walk(f));
        else if (/\.(mjs|go)$/.test(f) && !/\.test\.mjs$|_test\.go$/.test(f)) out.push(path.relative(root, f));
      }
      return out;
    };
    const sources = await walk(root);
    const unplaced = sources.filter((f) => !placed.includes(f));
    assert.deepEqual(unplaced, [],
      `these source files are in no mutation group:\n  ${unplaced.join('\n  ')}`);

    // And the rendered page agrees with the record, group by group.
    const html = await fs.readFile(path.join(root, 'docs/mutation.html'), 'utf8');
    for (const group of groups.groups) {
      const taken = group.files.map((f) => record.files?.[f]).filter(Boolean);
      if (taken.length !== group.files.length) continue;
      const ran = taken.reduce((a, f) => a + f.run, 0);

      // A figure whose file has changed since it was measured no longer
      // describes that file, and the record carries a digest so this can be
      // told. The page has to say so on the row rather than print the number
      // as though it still held.
      const moved = [];
      for (const rel of group.files) {
        const was = record.files[rel].of_file;
        if (!was) continue;
        const now = createHash('sha256')
          .update(await fs.readFile(path.join(root, rel))).digest('hex').slice(0, 16);
        if (now !== was) moved.push(rel);
      }

      // Set by scripts/mutate.mjs, which edits one file after the page was built.
      // Whether a row is out of date is then its own doing; the figure is not.
      if (process.env.READBACK_MUTATING === '1') {
        assert.ok(html.includes(`${ran}, before`) || html.includes(`${ran} sampled, of`)
          || html.includes(`<td>${ran}</td>`), `the page does not show ${ran} for ${group.label}`);
        continue;
      }

      if (moved.length) {
        assert.ok(html.includes(`${ran}, before`),
          `${group.label} was measured before ${moved.join(', ')} changed`
          + ', and the page prints its figure as though it still applied');
        for (const rel of moved) {
          assert.ok(html.includes(rel),
            `the page does not name ${rel} as the file that changed under its figure`);
        }
      } else if (taken.some((f) => f.sampled !== undefined)) {
        // A sampled row prints what was run and what there was, because a
        // sample is a measurement only while the page says it was one.
        const of = taken.reduce((a, f) => a + f.sites, 0);
        assert.ok(html.includes(`${ran} sampled, of ${of}`),
          `${group.label} was sampled and the page does not say so`);
      } else {
        assert.ok(html.includes(`<td>${ran}</td>`),
          `the page does not show ${ran} for ${group.label}`);
      }
    }
  })();
});

test('the words-to-number reading is right where it has to be', () => {
  // The assertion above is only as good as this, and a parser that read every
  // figure as zero would have agreed with an empty table.
  assert.equal(fromWords('One thousand eight hundred and fifty-three'), 1853);
  assert.equal(fromWords('one thousand eight hundred and forty-one'), 1841);
  assert.equal(fromWords('Two hundred and twenty-five'), 225);
  assert.equal(fromWords('nineteen'), 19);
  assert.equal(fromWords('Twenty'), 20);
  assert.equal(fromWords('one thousand'), 1000);
  assert.throws(() => fromWords('one million'), /not a number word/);
});

test('a page with controls says what happens when scripts are off', async () => {
  // Everything the published pages do runs in the browser. On the report that
  // is an effect and the page reads fine without it; on the try page it is the
  // page's whole purpose, and with scripts off a visitor got three panels of
  // controls that silently did nothing and no word about why.
  const dir = path.join(root, 'docs');
  const pages = (await fs.readdir(dir)).filter((f) => f.endsWith('.html'));
  assert.ok(pages.length > 10, `expected the published pages, found ${pages.length}`);

  const silent = [];
  for (const page of pages) {
    const html = await fs.readFile(path.join(dir, page), 'utf8');
    // Controls that do nothing without script. A link is not one of them, and
    // neither is a button inside the noscript block itself.
    const outside = html.replace(/<noscript>[\s\S]*?<\/noscript>/g, '');
    const controls = (outside.match(/<(?:button|select|textarea)\b/g) ?? []).length;
    if (!controls) continue;
    // Two honest answers. Say what is inert, or do not draw a control that
    // cannot act. A page that does neither leaves a dead button on screen.
    const explains = html.includes('<noscript');
    const hides = /html:not\(\.js\)[^{]*\{[^}]*display:\s*none/.test(html);
    if (!explains && !hides) silent.push(`${page}: ${controls} controls`);
  }
  assert.deepEqual(silent, [],
    `pages with controls and nothing to say when scripts are off:\n  ${silent.join('\n  ')}`);
});

test('the ceiling sentence on the candidates page still does its own arithmetic', async () => {
  // "Current ceiling: 57 shapes, which from 54 leaves room for three." Three
  // numbers, one of them the measured size of the corpus and one of them the
  // difference. A fifty-fifth shape makes two of the three wrong at once, and
  // the figure in the middle is written in front of a verb rather than its
  // noun, which is where the claim check cannot see it.
  const page = await fs.readFile(path.join(root, 'docs/candidates.md'), 'utf8');
  const said = page.match(
    /ceiling:\s*(\d+)\s+shapes?,\s*which from\s+(\d+)\s+leaves room for\s+([a-z]+|\d+)\b/i);
  assert.ok(said, 'the candidates page no longer states its ceiling in this shape');

  const [, ceilingText, nowText, roomText] = said;
  const ceiling = Number(ceilingText);
  const now = Number(nowText);
  const room = /^\d+$/.test(roomText) ? Number(roomText) : fromWords(roomText);

  const corpus = JSON.parse(await fs.readFile(path.join(root, 'corpus/shapes.json'), 'utf8'));
  const shapes = (corpus.shapes ?? corpus).length;

  assert.equal(now, shapes,
    `the page says the corpus holds ${now} shapes and it holds ${shapes}`);
  assert.equal(ceiling - now, room,
    `the page says ${ceiling} minus ${now} leaves room for ${room}`);
  assert.ok(ceiling >= now,
    `the corpus holds ${now} shapes and the stated ceiling is ${ceiling}`);
});

test('the mutation page says when its figures were measured, and is right', async () => {
  // Every other measurement here records its own time. This one is run on
  // demand rather than by the release chain, which makes it the likeliest of
  // all of them to be stale, and it was the only one with no date on it.
  //
  // The date is checked against what the instrument wrote rather than taken on
  // trust, or it becomes one more hand-typed figure of the kind this page
  // exists to be suspicious of.
  // The built page, not its source: the date is rendered from the record now
  // rather than typed, because a date typed here had to be edited by hand after
  // every run and this test is what failed when it was not.
  const page = await fs.readFile(path.join(root, 'docs/mutation.html'), 'utf8');
  const said = page.match(/most recent run was on\s+(\d{4}-\d\d-\d\d)/);
  assert.ok(said, 'the mutation page no longer says when its figures were measured');

  const record = JSON.parse(await fs.readFile(path.join(root, 'corpus/mutation.json'), 'utf8'));
  assert.ok(record.measured_at, 'corpus/mutation.json records no time');
  assert.ok(Object.keys(record.files ?? {}).length, 'corpus/mutation.json records no file');

  // Against the newest of the per-file stamps, not against the top-level one
  // the page is rendered from: comparing the page with the field it was built
  // from is a test that cannot fail. What it can catch is a run that wrote some
  // files and left the headline behind, which is the way this record goes wrong.
  const newest = Object.values(record.files)
    .map((f) => f.measured_at)
    .sort()
    .at(-1);
  assert.equal(said[1], newest.slice(0, 10),
    `the page says ${said[1]} and the newest figure in the record was taken ${newest}`);
  assert.equal(record.measured_at.slice(0, 10), newest.slice(0, 10),
    `the record is stamped ${record.measured_at} and its newest figure is ${newest}`);

  // A mutation nothing noticed is a result, not a failure. What must not happen
  // is the record counting one while the page says there were none.
  const unnoticed = Object.values(record.files).reduce((n, f) => n + (f.unnoticed ?? 0), 0);
  if (unnoticed > 0) {
    assert.ok(!page.includes('none of them unnoticed'),
      `the page says none went unnoticed and the record counts ${unnoticed}`);
  }
});

test('the linter page agrees with its own table about how often it was corrected', async () => {
  // The page said "corrected six times" in its opening and "after seven
  // corrections" at the end, which cannot both be true and were not. The
  // table is the measurement: its first row is the tool as first written and
  // every row after it is one correction.
  const page = await fs.readFile(path.join(root, 'linter/MEASURED.md'), 'utf8');
  const rows = [...page.matchAll(/^\|\s*(First|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth|Ninth|Tenth)\s*\|\s*(\d+)\s*\|/gm)];
  assert.ok(rows.length >= 2, `read ${rows.length} rounds out of the linter table`);
  const rounds = rows.length - 1;

  // Rounds and corrections are not the same number here, and reading one off
  // the other is how this sentence came to contradict a heading four screens
  // above it: the second and third corrections were made in the same round,
  // so the prose numbers seven where the table has six rows after the first.
  // Each count is held to its own source, and the document states the pair.
  const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh',
    'eighth', 'ninth', 'tenth'];
  const corrections = new Set([...page.matchAll(/The (\w+) correction/g)]
    .map((m) => m[1].toLowerCase())
    .filter((w) => ORDINALS.includes(w))).size;
  assert.ok(corrections >= rounds,
    `${corrections} corrections are described and the table shows ${rounds} rounds after the first`);

  const timesSaid = page.match(/corrected ([a-z]+) times/);
  assert.ok(timesSaid, 'the linter page no longer says how often it was corrected');
  assert.equal(fromWords(timesSaid[1]), corrections,
    `the page says corrected ${timesSaid[1]} times and describes ${corrections}`);

  const roundsSaid = page.match(/in ([a-z]+) rounds/);
  assert.ok(roundsSaid, 'the linter page no longer says how many rounds the corrections took');
  assert.equal(fromWords(roundsSaid[1]), rounds,
    `the page says ${roundsSaid[1]} rounds and the table shows ${rounds}`);

  const afterSaid = page.match(/after ([a-z]+) corrections/);
  assert.ok(afterSaid, 'the linter page no longer says what the remaining findings are left after');
  assert.equal(fromWords(afterSaid[1]), corrections,
    `the page says after ${afterSaid[1]} corrections and describes ${corrections}`);

  // And the count of what is left matches the table's last row.
  const last = Number(rows[rows.length - 1][2]);
  const leftSaid = page.match(/These ([a-z]+) are what is left/);
  assert.ok(leftSaid, 'the linter page no longer says how many findings are left');
  assert.equal(fromWords(leftSaid[1]), last,
    `the page says ${leftSaid[1]} are left and its table ends at ${last}`);
});

test('every check the release chain runs has a guard', async () => {
  // The README says the chain ends by planting the defect each check exists to
  // catch. A step added to the chain without one would make that untrue.
  const guarded = await new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(root, 'scripts/check-guards.mjs'), '--scripts'],
      { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    p.stdout.on('data', (c) => { out += c; });
    p.on('error', reject);
    p.on('exit', () => resolve(out.split('\n').filter(Boolean)));
  });
  assert.ok(guarded.length > 20, `the guard suite names ${guarded.length} checks`);

  const chain = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).scripts.release;
  const steps = [...chain.matchAll(/node ((?:scripts|generate|sightings|crosscheck)\/[a-z-]+\.mjs)/g)]
    .map((m) => m[1]);
  assert.deepEqual([...new Set(steps)].filter((x) => !guarded.includes(x)), [],
    'these steps have no guard');
});

test('the README describes every verdict the kit can reach, and the groups it has', async () => {
  // The verdict table listed four of the five. The one it left out is the one
  // a reader meets first if they run offline, where the live reader reports
  // every shape as not measured: a verdict they would have found on screen
  // and not in the document that explains the verdicts.
  const readme = await fs.readFile(path.join(root, 'README.md'), 'utf8');
  const { VERDICTS } = await import('../src/verdict.mjs');
  // The table, not the page: the prose under it names the verdicts too, so a
  // row deleted from the table would still have been found in the sentence
  // explaining it.
  const table = readme.slice(readme.indexOf('| verdict | meaning |'));
  const listed = [...table.matchAll(/^\| `([a-z ]+)` \| /gm)].map((m) => m[1]);
  assert.ok(listed.length >= 4, `read ${listed.length} rows out of the verdict table`);

  const spelled = { undefined: 'not covered' };
  for (const verdict of VERDICTS) {
    const shown = spelled[verdict] ?? verdict;
    assert.ok(listed.includes(shown),
      `the README's verdict table has no row for ${shown}; it lists ${listed.join(', ')}`);
  }

  // And the group table, which is nine hand-typed counts of something the
  // corpus knows exactly.
  const corpus = JSON.parse(await fs.readFile(path.join(root, 'corpus/shapes.json'), 'utf8'));
  const sizes = {};
  for (const shape of corpus.shapes) sizes[shape.group] = (sizes[shape.group] ?? 0) + 1;

  const rows = [...readme.matchAll(/^\| ([A-Z]) \| ([^|]+?) \| (\d+) \|$/gm)];
  assert.equal(rows.length, Object.keys(sizes).length,
    `the README lists ${rows.length} groups and the corpus has ${Object.keys(sizes).length}`);
  for (const [, group, , said] of rows) {
    assert.equal(Number(said), sizes[group],
      `the README says group ${group} holds ${said} shapes and it holds ${sizes[group]}`);
  }
  assert.equal(rows.reduce((a, r) => a + Number(r[3]), 0), corpus.shapes.length,
    'the group table does not add up to the corpus');
});

test('the linter page counts its corrections the way it numbers them', () => {
  // The document numbers its corrections first through seventh in prose and
  // lists seven runs in a table whose first row is the check as first written,
  // so six of the corrections produced a run of their own and two shared one.
  // Counting the table's rows instead of the prose's sections gave six, which
  // is how this sentence came to disagree with the heading four screens above
  // it that calls the last one the seventh.
  return (async () => {
    const measured = await fs.readFile(path.join(root, 'linter/MEASURED.md'), 'utf8');

    const named = [...measured.matchAll(/The (\w+) correction/g)].map((m) => m[1]);
    const words = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh',
      'eighth', 'ninth', 'tenth'];
    const cardinals = ['one', 'two', 'three', 'four', 'five', 'six', 'seven',
      'eight', 'nine', 'ten'];
    const numbered = named.filter((w) => words.includes(w.toLowerCase()));
    assert.ok(numbered.length >= 5, `found ${numbered.length} numbered corrections`);

    // They run in order with none missing, which is the fault the document
    // records fixing once already: the prose ran first, second, third, fifth.
    const seen = [...new Set(numbered.map((w) => words.indexOf(w.toLowerCase())))].sort((a, b) => a - b);
    assert.deepEqual(seen, seen.map((_, i) => i),
      `the corrections are numbered ${numbered.join(', ')}, which skips one`);

    const corrections = seen.length;
    const spelled = cardinals[corrections - 1];
    assert.ok(measured.includes(`after ${spelled} corrections`),
      `the document numbers ${corrections} corrections and says "after ${
        measured.match(/after (\w+) corrections/)?.[1]} corrections"`);

    // And the page built from it carries the same sentence, because it is a
    // copy and a stale copy is how the two came to disagree before.
    const page = await fs.readFile(path.join(root, 'docs/linter.md'), 'utf8');
    assert.ok(page.includes(`after ${spelled} corrections`),
      'the published linter page and linter/MEASURED.md disagree on the count');
  })();
});

test('the cold-code page is a rendering of what that measurement found', async () => {
  // The same rule the mutation page follows: a figure on a page is either read
  // out of the record beside it or it is a number somebody typed. This one
  // matters more than most, because the whole point of the measurement is to
  // say what nothing runs, and a stale figure there says the opposite of what
  // it means.
  const record = JSON.parse(await fs.readFile(path.join(root, 'corpus/cold.json'), 'utf8'));
  const html = await fs.readFile(path.join(root, 'docs/cold.html'), 'utf8');

  assert.ok(html.includes(`${record.total} lines of this project were never run`),
    `the page does not carry the recorded total of ${record.total}`);
  assert.ok(html.includes(`${record.processes} processes`),
    'the page does not say how many processes the measurement merged');
  assert.ok(html.includes(record.measured_at.slice(0, 10)),
    'the page does not say when the measurement was taken');

  for (const [area, counts] of Object.entries(record.areas)) {
    assert.ok(html.includes(`<td>${counts.cold}</td>`),
      `the page does not show ${counts.cold} cold lines for ${area}`);
  }
  assert.equal(
    Object.values(record.areas).reduce((a, c) => a + c.cold, 0), record.total,
    'the areas in the record do not add up to its total');

  // And the rule the check enforces is worth stating here too: nothing in src/
  // is exported, unentered and unnamed, because that is what --require fails
  // on and what it found when it was written.
  const unreachable = record.files
    .filter((f) => f.area === 'src/' && (f.unreachable_exports ?? []).length);
  assert.deepEqual(unreachable.map((f) => `${f.file}: ${f.unreachable_exports.join(', ')}`), [],
    'an export in src/ is entered by nothing and named by nothing');
});

test('every published page is reachable from another one', async () => {
  // cold.html was built, published and served for a day with nothing linking to
  // it. The page list that decides what gets built and the page list that
  // builds the navigation are different lists in different files, so adding a
  // page to the first one publishes it and adding it to the second one is a
  // separate thing to remember. A page nobody can reach is a page nobody has
  // published, however many bytes it serves.
  const docs = path.join(root, 'docs');
  const pages = (await fs.readdir(docs)).filter((f) => f.endsWith('.html'));
  assert.ok(pages.length >= 10, `found ${pages.length} published pages`);

  // Links from other pages. A page's own navigation names the page you are on,
  // so counting a self-link makes every page reachable from itself and the
  // check vacuous: taking cold.html out of the navigation left it orphaned and
  // this test still passed, which is how the first version of it read.
  const linked = new Set();
  for (const file of pages) {
    const html = await fs.readFile(path.join(docs, file), 'utf8');
    for (const m of html.matchAll(/href="([^"]+\.html)"/g)) {
      const target = m[1].split('/').pop();
      if (target !== file) linked.add(target);
    }
  }

  // 404.html is what a wrong address is answered with, so no link leads to it.
  const orphans = pages.filter((p) => !['index.html', '404.html'].includes(p) && !linked.has(p)).sort();
  assert.deepEqual(orphans, [], 'these pages are published and nothing links to them');

  // And the other direction, which is the same mistake read backwards: the
  // navigation must not offer a page that was never built.
  const { ALL_PAGES } = await import('../src/shell.mjs');
  const missing = ALL_PAGES
    .map((p) => p.href)
    .filter((href) => href.endsWith('.html') && !pages.includes(href))
    .sort();
  assert.deepEqual(missing, [], 'the navigation names pages that are not published');
});
