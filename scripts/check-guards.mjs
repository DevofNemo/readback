#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Does each check in the release chain actually fire?
//
// A check that has quietly stopped checking looks exactly like a check with
// nothing to complain about: both print a reassuring line and exit 0. So for
// every check in the chain this plants the defect it exists to catch, asserts
// that it fails, and that it fails saying so, restores the file, and names any
// check that did not.
//
// Failing is not enough on its own. A check that crashes on the planted defect
// also exits non-zero, and would go on doing so with its comparison removed, so
// each guard states the message it expects in `expect`.
//
// It works in a copy of the repository. The checks write to out/ and read the
// whole tree, and a planted defect must never outlive the process that planted it.
//
//   node scripts/check-guards.mjs             every guard
//   node scripts/check-guards.mjs claims      guards whose name contains this
//   node scripts/check-guards.mjs --for FILE  guards that run this check
//   node scripts/check-guards.mjs --list      what would run, without running
//   node scripts/check-guards.mjs --scripts   the checks that have a guard

import { createHash } from 'node:crypto';
import { rmSync, statSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { copyTree } from './lib/copy-tree.mjs';
import { startHorizonCache } from './lib/horizon-cache.mjs';
import { runGroup, stopEverything } from './lib/run-group.mjs';

const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// The close time this run is attested at, read rather than written down. A
// guard that hardcodes a value the project republishes stops being able to
// plant its own defect the next time that value moves, and reports itself as
// untestable, which is how this one spent its first re-attestation.
const ATTESTED_AT = JSON.parse(
  await fs.readFile(path.join(source, 'corpus', 'attestation.json'), 'utf8'),
).closed_at;

const args = process.argv.slice(2);

const nested = process.env.READBACK_GUARDS_NESTED === '1';
// Made here rather than where it is filled, because the guards name paths in it.
const root = nested || args.some((a) => ['--list', '--scripts'].includes(a)) ? source
  : await fs.mkdtemp(path.join(os.tmpdir(), 'readback-guards-'));
const listOnly = args.includes('--list');
const filter = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--for');

// One test by name, rather than the whole suite: a guard about one assertion
// should not depend on every other one passing.
const oneTest = (name, file) => ['node', '--test', `--test-name-pattern=^${name}$`, file];

const GOLDEN_SUITE = 'BumpSequenceTests';
const GOLDENS_COPY = 'out/stellar-core';

// Signed by nobody and run through no hook, whatever this machine is set to.
const COMMIT = ['-c', 'user.name=readback', '-c', 'user.email=guards@readback.invalid',
  '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '--allow-empty', '-m'];

/** Every entry of the mutation record, dated to the files as they stand. */
const freshRecord = { json: ['corpus/mutation.json', async (record) => {
  const { groups } = JSON.parse(
    await fs.readFile(path.join(root, 'corpus/mutation-groups.json'), 'utf8'));
  const files = {};
  for (const rel of groups.flatMap((g) => g.files)) {
    const bytes = await fs.readFile(path.join(root, rel));
    files[rel] = { sites: 1, run: 1, set_aside: 0, unnoticed: 0, caught_by: {}, ...record.files[rel],
      of_file: createHash('sha256').update(bytes).digest('hex').slice(0, 16) };
  }
  return { ...record, files };
}] };

/**
 * The guards, each as a defect and the check that must catch it.
 *
 * `plant` describes the smallest change that makes the thing the check cares
 * about untrue. `catches` is the command that has to notice, and `expect` is
 * what it has to say. `setup` is a change the clean run needs too. Each defect is
 * one this repository has actually had, or one its own documentation says is
 * impossible, so none of them is a contrivance written to make a number.
 */
const GUARDS = [
  {
    name: 'syntax: a browser module parsed under script rules',
    // Real: check-syntax had two identical branches here and docs/try.js was
    // parsed as a script, where `with` is legal and a module rejects it.
    plant: { file: 'docs/try.js', append: '\nvar _p = { a: 1 };\nwith (_p) { void a; }\n' },
    catches: ['node', 'scripts/check-syntax.mjs'],
    expect: /do not parse:[\s\S]*docs\/try\.js/,
  },
  {
    name: 'style: an em dash written as an HTML entity',
    // Real: the guard tested the character and not the entity, and five of
    // these were published.
    plant: { file: 'src/report.mjs', replace: ['conformance run &middot;', 'conformance run &mdash;'] },
    catches: oneTest('published text carries no em dash', 'test/counts.test.mjs'),
    expect: /em dash in: src\/report\.mjs/,
  },
  {
    name: 'style: an em dash in a file below the top level',
    // Real: the walk read the top level of six directories and nothing under
    // them, so the six adapters and every shape builder went unchecked.
    plant: { file: 'src/subjects/js-sdk.mjs', append: '\n// a line \u2014 with an em dash in it\n' },
    catches: oneTest('published text carries no em dash', 'test/counts.test.mjs'),
    expect: /em dash in: src\/subjects\/js-sdk\.mjs/,
  },
  {
    name: 'truth: a ground-truth derivation that stops agreeing with the bytes',
    // One literal in what B1 derives, so the comparison is what has to notice.
    plant: { file: 'corpus/checks.mjs', replace: ["units: '922337203685.4775807'", "units: '922337203685.4775808'"] },
    catches: ['node', 'scripts/check-truth.mjs', '--require'],
    expect: /B1: the stored answer differs from the one its bytes produce/,
  },
  {
    // The builders are the largest piece of code here that nothing runs between
    // captures, and the rehearsal is what reaches them. A guard for it has to
    // break a builder rather than the rehearsal, because the rehearsal passing
    // on a broken builder is the failure worth catching.
    name: 'rehearse: a capture builder that stops before its first request',
    plant: {
      file: 'generate/shapes/a.mjs',
      replace: ["const payer = await newAccount('payer');",
        "const payer = await newAccountt('payer');"],
    },
    catches: ['node', 'generate/rehearse.mjs'],
    expect: /newAccountt is not defined/,
    env: {
      READBACK_CAPTURE_DRY: '1',
      READBACK_CAPTURE_HORIZON: 'https://127.0.0.1:9',
      READBACK_CAPTURE_FRIENDBOT: 'https://127.0.0.1:9',
    },
  },
  {
    // The sightings are this kit reproducing three published defects, and the
    // claim rests on each one being pinned to the release that fixed it. A
    // fixed_in that names no pinned build made findIndex answer -1, which
    // turned every expectation inside out, and the run went on.
    name: 'sightings: a defect pinned to a build that is not there',
    plant: {
      file: 'sightings/index.mjs',
      replace: ["fixed_in: '17.2.1'", "fixed_in: '0.0.0-not-a-build'"],
    },
    catches: ['node', 'sightings/run.mjs'],
    expect: /0\.0\.0-not-a-build/,
  },
  {
    name: 'corpus: a shape in the register with no fixture',
    plant: { rename: ['corpus/fixtures/A1.json', 'corpus/fixtures/A1.json.hidden'] },
    catches: ['node', 'scripts/check-corpus.mjs'],
    expect: /A1 has no fixture/,
  },
  {
    name: 'roundtrip: a stored blob that is not what it says it is',
    plant: { json: ['corpus/fixtures/B1.json', (f) => {
      const tx = f.transactions[0];
      tx.xdr.envelope = `${tx.xdr.envelope.slice(0, -8)}AAAAAAA=`;
      return f;
    }] },
    catches: ['node', 'scripts/check-roundtrip.mjs'],
    expect: /B1/,
  },
  {
    // One verdict changed and the totals and the hash worked out again, so the
    // document agrees with itself and only the ledger can tell.
    name: 'attestation: a result hash the ledger does not hold',
    plant: { json: ['out/result.json', async (r) => {
      const { resultHash, tallyOf, measurementSplit } = await import(pathToFileURL(path.join(root, 'src/runner.mjs')).href);
      const at = r.cells.findIndex((c) => c.verdict === 'handled');
      const cells = r.cells.map((c, i) => (i === at ? { ...c, verdict: 'undefined' } : c));
      const changed = {
        ...r, cells, tally: tallyOf(cells), measurement: { ...r.measurement, ...measurementSplit(cells) },
      };
      return { ...changed, result_hash: await resultHash(changed) };
    }] },
    catches: ['node', 'generate/attest.mjs', '--verify'],
    expect: /MISMATCH/,
  },
  {
    // Real, and nearly acted on: F-005 was withdrawn on 20 December because its
    // claim was about what a decode costs rather than about a wrong answer, and
    // its write-up stayed in sightings/ for two days looking exactly like a
    // report waiting to be sent, down to a "Where to file" line pointing at a
    // live issue tracker. SECURITY.md forbids keeping a finding in the report
    // after it has been shown wrong, and nothing enforced that for the text.
    name: 'sightings: a withdrawn finding that still reads as ready to file',
    plant: {
      file: 'sightings/F-005-report.md',
      replace: ['# WITHDRAWN: Operation result', '# Operation result'],
    },
    catches: ['node', 'scripts/check-sightings.mjs', '--require'],
    expect: /sightings\/F-005-report\.md/,
  },
  {
    // Real, and found by the check above it: eight measured files were edited
    // in one sitting and the mutation page went on publishing the same total.
    // The record carries a digest of each file as it stood when it was last
    // measured, and its own note says that is there so a figure cannot outlive
    // the code it describes; nothing compared them. The only test over this
    // record asks whether the page renders it faithfully, and it did -- it
    // faithfully rendered a measurement of code that no longer existed.
    name: 'mutation: a figure that outlived the code it describes',
    plant: {
      file: 'corpus/mutation.json',
      replace: ['"of_file": "', '"of_file": "0'],
    },
    setup: freshRecord,
    catches: ['node', 'scripts/check-mutation-record.mjs', '--require'],
    expect: /a file that has since changed/,
  },
  {
    // Real: the adapter digest covered src/subjects/ and nothing else, so the
    // four readers that are separate programs could be changed without moving
    // the run id. Teaching readers/go a field it had never extracted changed
    // eight cells and left the id identical, and the contract was then asked
    // to hold one id over two different results. A reader's source is part of
    // what was measured, so it is part of what identifies the run.
    name: 'attestation: a reader changed without moving the run id',
    plant: {
      file: 'readers/go/main.go',
      replace: ['"called": called,', '"called": called, // planted'],
    },
    catches: ['node', 'scripts/check-attestation.mjs', '--require'],
    expect: /adapters/i,
  },
  {
    // Real, and all three in one day: the submission said horizon 37 and
    // wallet-backend 7 while the run said 35 and 4, and the README said
    // wallet-backend answers seven shapes. The totals and the hashes were all
    // checked and agreed; the per-reader figures were covered by nothing, in
    // the two documents a reader opens first.
    name: 'claims: a per-reader figure that disagrees with the run',
    // Edited by pattern: the figure itself moves whenever a reader does.
    plant: {
      file: 'submission.md',
      edit: (text) => text.replace(/\bhorizon (\d+)\b/, (_, n) => `horizon ${Number(n) + 2}`),
    },
    catches: ['node', 'scripts/check-claims.mjs', '--require'],
    expect: /horizon answers, measured \d+/,
  },
  {
    // Real: re-attesting moved the result hash and the ledger, both of which
    // were checked, and left the close time beside them standing at the run
    // before it, in two places in the README.
    name: 'claims: an attestation close time left at the previous run',
    plant: {
      file: 'README.md',
      replace: [ATTESTED_AT, '2026-12-20T20:52:51Z'],
    },
    catches: ['node', 'scripts/check-claims.mjs', '--require'],
    expect: /attestation close time, measured/,
  },
  {
    // In the Go harness, which is this project's own although it sits in a
    // directory named after somebody else's.
    name: 'language: a string in a language the project does not ship in',
    plant: { file: 'adapters/wallet-backend/harness.go', append: '\n// donn\u00e9e mesur\u00e9e\n' },
    catches: ['node', 'scripts/check-language.mjs', '--require'],
    expect: /adapters\/wallet-backend\/harness\.go:\d+/,
  },
  {
    // The inverse of the guard above, and the one that mattered: that one
    // changes the hash and leaves the figures, which verification caught. This
    // one changes a figure and leaves the hash, which it did not. Verification
    // compared the declared string against the ledger and never recomputed the
    // hash from the cells, so an edited result verified, printed "the report
    // matches what the ledger recorded", and exited 0. The record established
    // that a string existed at a close, which is not what it is published for.
    name: 'attestation: a figure edited under a hash the ledger does hold',
    plant: {
      json: ['out/result.json', (r) => {
        const cells = r.cells.map((c) => c);
        const i = cells.findIndex((c) => c.verdict === 'handled');
        if (i < 0) throw new Error('no handled cell to flip');
        cells[i] = { ...cells[i], verdict: 'undefined' };
        return { ...r, cells };
      }],
    },
    catches: ['node', 'generate/attest.mjs', '--verify'],
    expect: /does not hash to the value written inside it/,
  },
  {
    // Real: the attestation rested on a promise about a contract whose source
    // was not published, so neither the promise nor the identity of the code
    // making it could be checked from the repository.
    name: 'contract: a published source that is not what is on the ledger',
    plant: { json: ['corpus/attestation.json', (r) => ({ ...r, code_hash: '0'.repeat(64) })] },
    catches: ['node', 'scripts/check-contract.mjs', '--require'],
    expect: /the deployed code hashes to/,
  },
  {
    // Real: a source page edited and committed without rebuilding left the
    // site serving the old text while the repository held the new, and every
    // other check passed, because each of them reads one surface and both
    // surfaces were internally consistent.
    name: 'built: a published page that is not what its sources produce',
    plant: { file: 'docs/mutation.html',
      replace: ['<h1>', '<h1>Not what the source says, '] },
    catches: ['node', 'scripts/check-built.mjs'],
    expect: /docs\/mutation\.html: \d+ lines differ/,
    env: { READBACK_REQUIRE_BUILT: '1' },
  },
  {
    name: 'claims: a published figure that disagrees with what measures it',
    plant: { file: 'README.md', replace: ['54 shapes', '55 shapes'] },
    catches: ['node', 'scripts/check-claims.mjs', '--require'],
    expect: /README\.md\n\s+says 55 shapes, measured 54/,
  },
  {
    // Real: submission.md, the document that goes to a judge, spent several
    // revisions naming a result hash from two attestations earlier beside a
    // ledger it never belonged to, and nothing was reading it.
    name: 'claims: a stale attested hash on a published surface',
    plant: { file: 'README.md',
      replace: ['result hash `', 'result hash `0000000000000000000000000000000000000000000000000000000000000000` `'] },
    catches: ['node', 'scripts/check-claims.mjs', '--require'],
    expect: /result hash, measured/,
  },
  {
    // A second defect for the syntax check, of a different shape. One defect
    // per check leaves a weakening that still catches that one defect
    // invisible to this file, which is the gap the mutation page names. Each
    // check now has defects that differ in kind, so a weakening has to survive
    // all of them rather than one.
    name: 'syntax: a file that does not parse at all',
    plant: { file: 'src/verdict.mjs', append: '\nfunction broken( {\n' },
    catches: ['node', 'scripts/check-syntax.mjs'],
    expect: /do not parse:[\s\S]*src\/verdict\.mjs/,
  },
  {
    name: 'corpus: a fixture whose shape the register does not name',
    plant: { json: ['corpus/shapes.json', (c) => ({
      ...c, shapes: c.shapes.map((s) => (s.id === 'A1' ? { ...s, id: 'A99' } : s)),
    })] },
    catches: ['node', 'scripts/check-corpus.mjs'],
    expect: /A99 has no fixture/,
  },
  {
    name: 'roundtrip: a blob that is not valid base64',
    plant: { json: ['corpus/fixtures/A1.json', (f) => {
      const tx = f.transactions[0];
      tx.xdr.envelope = `${tx.xdr.envelope.slice(0, -4)}!!!!`;
      return f;
    }] },
    catches: ['node', 'scripts/check-roundtrip.mjs'],
    expect: /A1/,
  },
  {
    // A different surface from the first claims guard and a different fact,
    // so a weakening that still catches a wrong shape count in the README has
    // to also catch a wrong one in a generated page.
    name: 'claims: a figure that disagrees on a generated page',
    plant: { file: 'docs/adapters.md', replace: ['54 shapes', '55 shapes'] },
    catches: ['node', 'scripts/check-claims.mjs', '--require'],
    expect: /docs\/adapters\.md\n\s+says 55 shapes, measured 54/,
  },
  {
    // The rule that makes SECURITY.md's promise real: a cell graded wrong has
    // to name a finding the maintainers have been told about. Weakening it is
    // the one way a false accusation reaches the page, and that has happened
    // here five times, so the check that stops it is shown to work rather than
    // read.
    name: 'report: the rule that a wrong cell must be disclosed, weakened into passing',
    plant: { file: 'src/report.mjs', replace: ['if (undisclosed.length) {', 'if (false) {'] },
    catches: ['node', '--test', 'test/findings.test.mjs'],
    expect: /^not ok \d+ - /m,
  },
  {
    // The bytes and the name on them, which nothing compared until this check
    // existed. Swapping one fixture's envelope for another's leaves two files
    // that each parse, each decode, and each re-derive their stored answer:
    // check-truth passes, check-roundtrip passes, and the corpus quietly says
    // a transaction on testnet contains something it does not.
    name: 'hashes: an envelope stored under a transaction that is not its own',
    // One hex digit, and still sixty-four of them, so the corpus check's
    // format test is satisfied and nothing else in the chain can notice: the
    // bytes still decode, still re-encode, and still re-derive their stored
    // answer. Only hashing them and reading the name beside them catches it.
    plant: { json: ['corpus/fixtures/A1.json', (f) => ({
      ...f,
      transactions: f.transactions.map((t, i) => (i ? t : {
        ...t,
        hash: (t.hash[0] === 'a' ? 'b' : 'a') + t.hash.slice(1),
      })),
    })] },
    catches: ['node', 'scripts/check-hashes.mjs'],
    expect: /A1/,
  },
  {
    name: 'truth: a stored answer edited away from its own bytes',
    plant: { json: ['corpus/fixtures/B1.json', (f) => ({
      ...f, truth: { ...f.truth, answer: { ...f.truth.answer, stroops: '1' } },
    })] },
    catches: ['node', 'scripts/check-truth.mjs', '--require'],
    expect: /B1: the stored answer differs from the one its bytes produce/,
  },
  {
    name: 'layout: an id used twice on one page',
    plant: { file: 'docs/manifest.html',
      replace: ['</html>', '<p id="content">twice</p></html>'] },
    catches: ['node', 'scripts/check-layout.mjs'],
    expect: /manifest\.html -> id=\"content\" is used more than once/,
  },
  {
    name: 'preview: a card that is not the size the page advertises',
    plant: { file: 'src/shell.mjs',
      replace: ['<meta property="og:image:width" content="1200">',
        '<meta property="og:image:width" content="1201">'] },
    catches: ['node', 'scripts/check-preview.mjs'],
    expect: /advertises a width that is not the file's/,
    rebuild: true,
  },
  {
    name: 'hardening: a shape in the corpus that the guide cites nowhere',
    plant: { file: 'docs/hardening.md', replace: ['`D3`', '`D3x`'] },
    catches: ['node', 'scripts/hardening-check.mjs'],
    expect: /D3/,
  },
  {
    name: 'attestation: a record whose adapters no longer match',
    plant: { json: ['corpus/attestation.json', (a) => ({ ...a, adapters: '0123456789abcdef' })] },
    catches: ['node', 'scripts/check-attestation.mjs'],
    expect: /adapters/i,
  },
  {
    name: 'style: a licence header missing from a source file',
    plant: { file: 'src/runid.mjs',
      replace: ['// SPDX-License-Identifier: Apache-2.0\n', ''] },
    catches: oneTest('every source file says what it is and under what terms', 'test/counts.test.mjs'),
    expect: /src\/runid\.mjs: no licence line/,
  },
  {
    name: 'hardening: a citation to a shape that does not exist',
    plant: { file: 'docs/hardening.md', append: '\nSee `Z9` for the rest.\n' },
    catches: ['node', 'scripts/hardening-check.mjs'],
    expect: /Z9/,
  },
  {
    name: 'layout: a dead link on a published page',
    // Planted in the built page, not the markdown: build-docs writes
    // docs/corpus.md itself, so an append there is overwritten by the rebuild
    // and the check was being asked about a link that no longer existed.
    plant: { file: 'docs/manifest.html',
      replace: ['</html>', '<p><a href="no-such-page.html">nowhere</a></p></html>'] },
    catches: ['node', 'scripts/check-layout.mjs'],
    expect: /manifest\.html -> no-such-page\.html \(not published\)/,
  },
  {
    name: 'preview: a link preview that names the wrong image',
    // The literal path appears in a comment as well, and planting there proved
    // nothing: the page builds its URL from a template. This is the template.
    plant: { file: 'src/shell.mjs',
      replace: ['content="${SITE}/social.png"', 'content="${SITE}/no-such-card.png"'] },
    catches: ['node', 'scripts/check-preview.mjs'],
    expect: /no-such-card\.png, not the card/,
    rebuild: true,
  },
  {
    name: 'attestation: a record that no longer names this run',
    plant: { json: ['corpus/attestation.json', (a) => ({ ...a, run_id: 'f'.repeat(64) })] },
    catches: ['node', 'scripts/check-attestation.mjs'],
    expect: /run/i,
  },
  {
    // One suite of the real goldens, with a file cut short. The whole set would
    // only be slower.
    name: 'goldens: a golden that does not decode',
    needsGoldens: true,
    // A repository of its own with stellar-core's address on it, because the
    // check records which commit the goldens came from.
    setup: { run: async () => {
      const into = path.join(root, GOLDENS_COPY);
      await fs.rm(into, { recursive: true, force: true });
      await fs.cp(path.join(goldensAt, GOLDEN_SUITE), path.join(into, 'test-lcm-current', GOLDEN_SUITE),
        { recursive: true });
      await run('git', ['init', '-q', into]);
      await run('git', ['-C', into, 'remote', 'add', 'origin', 'https://github.com/stellar/stellar-core']);
      await run('git', ['-C', into, ...COMMIT, 'the goldens this guard reads']);
    } },
    plant: { run: async () => {
      const suite = path.join(root, GOLDENS_COPY, 'test-lcm-current', GOLDEN_SUITE);
      const file = path.join(suite, (await fs.readdir(suite)).filter((f) => f.endsWith('.xdr')).sort()[0]);
      await fs.truncate(file, (await fs.stat(file)).size - 7);
    } },
    catches: ['node', 'scripts/check-goldens.mjs', '--require', '--goldens',
      `${GOLDENS_COPY}/test-lcm-current`],
    expect: /1 of stellar-core's goldens did not decode/,
  },
  {
    name: 'goldens: a comparison with nothing on this side',
    needsGoldens: true,
    plant: { remove: 'out/coverage.json' },
    catches: ['node', 'scripts/check-goldens.mjs', '--require'],
    expect: /coverage/,
  },
  {
    name: 'protocol: a schema that changed under the recorded diff',
    plant: { file: 'schema-xdr/Stellar-ledger-entries.x', replace: ['case ACCOUNT:', 'case ACCOUNT_XX:'] },
    catches: ['node', 'scripts/protocol-diff.mjs', '--from', 'v28.0', '--to', 'v30.0', '--verify'],
    expect: /Stellar-ledger-entries\.x/,
  },
  {
    name: 'docs: a page that stops building',
    plant: { file: 'scripts/markdown.mjs', replace: ['export function renderMarkdown', 'export function renderMarkdownXX'] },
    catches: ['node', 'scripts/build-docs.mjs'],
    expect: /does not provide an export named 'renderMarkdown'/,
  },
  {
    name: 'interactions: the keyboard route to the navigation',
    // Real: on a phone the second tab stop was 43,322px down the document.
    plant: { file: 'src/shell.mjs', replace: ['\n<a class="skip" href="#sitenav">Skip to the navigation</a>', ''] },
    catches: ['node', 'scripts/check-interactions.mjs'],
    expect: /the second thing a keyboard reaches is not the navigation skip link/,
    rebuild: true,
    needsBrowser: true,
  },
  {
    // This file's own guard, as far as one can exist.
    //
    // Everything above asks whether a check notices its defect. Nothing can
    // ask that of this file by running this file: mutating a check and then
    // running that check is a question with no fixed point. What can be asked
    // is the next thing out. Weaken a check until it passes whatever it is
    // given, and this file has to report it as asleep. If it reports it as
    // fired, every line it prints is worthless.
    //
    // The check weakened here is the preview check, because it is small, its
    // guards are cheap, and it is not used by any other guard's plumbing.
    name: 'guards: a check that has been weakened into passing anything',
    plant: { file: 'scripts/check-preview.mjs',
      replace: ['process.exit(1)', 'process.exit(0)'], all: true },
    catches: ['node', 'scripts/check-guards.mjs', '--for', 'scripts/check-preview.mjs'],
    expect: /Guards that did not notice their own defect/,
    env: { READBACK_GUARDS_NESTED: '1' },
  },
  {
    name: 'browser: a linter in the browser that disagrees with the command line',
    // A check id, so both builds run and only the comparison can tell. The page
    // serves the committed WebAssembly, which still says the old name.
    plant: { file: 'linter/checks.go', replace: ['"unvalidated-field"', '"unvalidated-fieldXX"'], all: true },
    catches: ['node', 'scripts/check-browser.mjs'],
    expect: /command line: .*unvalidated-fieldXX/,
    needsBrowser: true,
  },
  {
    name: 'layout: text cut off by the window around it',
    // A clipped ancestor hides the overflow, so the document itself never scrolls.
    plant: { file: 'docs/manifest.html', replace: ['<h1>', `<p style="white-space:nowrap;overflow-wrap:normal">${'cutoff'.repeat(60)}</p><h1>`] },
    catches: ['node', 'scripts/check-layout.mjs'],
    expect: /manifest at 320px: \d+px of text is cut off/,
    needsBrowser: true,
  },
  {
    name: 'layout: an anchor on another page that is not there',
    plant: { file: 'docs/manifest.html',
      replace: ['</html>', '<p><a href="corpus.html#no-such-shape">nowhere</a></p></html>'] },
    catches: ['node', 'scripts/check-layout.mjs'],
    expect: /manifest\.html -> corpus\.html#no-such-shape \(no such id\)/,
  },
  {
    name: 'layout: an image that is not published',
    plant: { file: 'docs/manifest.html', replace: ['</html>', '<img src="gone.png" alt=""></html>'] },
    catches: ['node', 'scripts/check-layout.mjs'],
    expect: /manifest\.html -> gone\.png \(not published\)/,
  },
  {
    name: 'claims: a transaction link that is no fixture of this corpus',
    plant: { file: 'submission.md',
      edit: (text) => text.replace(/(\/transactions\/)[0-9a-f]{8}/, '$100000000') },
    catches: ['node', 'scripts/check-claims.mjs', '--require'],
    expect: /submission\.md\n\s+says .*transaction link/,
  },
  {
    name: 'claims: a contract address that is not the attested one',
    plant: { file: 'submission.md', edit: (text) => text.replace(/`C[A-Z2-7]{55}`/, `\`C${'A'.repeat(55)}\``) },
    catches: ['node', 'scripts/check-claims.mjs', '--require'],
    expect: /submission\.md\n\s+says .*contract address/,
  },
  {
    // The page comparison must not be excused by a live reader that moved: only
    // the pages carrying its answers may differ for that reason.
    name: 'built: a stale page on a day the live reader answered differently',
    plant: { run: async () => {
      const at = path.join(root, 'out', 'result.json');
      const run = JSON.parse(await fs.readFile(at, 'utf8'));
      const cell = run.cells.find((c) => c.subject === 'horizon' && c.verdict === 'handled');
      cell.verdict = 'unmeasured';
      await fs.writeFile(at, JSON.stringify(run));
      const page = path.join(root, 'docs', 'mutation.html');
      await fs.writeFile(page, (await fs.readFile(page, 'utf8')).replace('<h1>', '<h1>Stale, '));
    } },
    catches: ['node', 'scripts/check-built.mjs'],
    expect: /docs\/mutation\.html: \d+ lines differ/,
    env: { READBACK_REQUIRE_BUILT: '1' },
  },
  {
    name: 'linter: a check that reports under another name',
    plant: { file: 'linter/checks.go', replace: ['"unvalidated-field"', '"unvalidated-fieldXX"'], all: true },
    catches: ['npm', 'run', 'test:lint'],
    expect: /--- FAIL: TestEachCheckFiresOnItsMistake/,
  },
  {
    // The one promise the attestation rests on.
    name: 'contract: a second record under one run id accepted',
    plant: { file: 'contract/src/lib.rs',
      replace: ['if e.storage().persistent().has(&run_id) {', 'if false {'] },
    catches: ['npm', 'run', 'test:contract'],
    expect: /test result: FAILED/,
  },
  {
    // Two real public transactions, swapped.
    name: 'crosscheck: a case whose transaction does not show its mechanism',
    network: true,
    plant: { json: ['crosscheck/cases.json', (d) => ({
      ...d, cases: d.cases.map((c, i) => (i ? c : { ...c, hash: d.cases[1].hash })),
    })] },
    catches: ['node', 'crosscheck/run.mjs'],
    expect: /no successful account merge in this result/,
  },
  {
    name: 'coverage: a stored blob the coverage cannot decode',
    plant: { json: ['corpus/fixtures/A1.json', (f) => {
      f.transactions[0].xdr.meta = f.transactions[0].xdr.meta.slice(0, 40);
      return f;
    }] },
    catches: ['node', 'scripts/coverage.mjs'],
    expect: /TransactionMeta/,
  },
  {
    name: 'attestation: a ledger number the kept transaction contradicts',
    plant: { json: ['corpus/attestation.json', (r) => ({ ...r, ledger: r.ledger + 1 })] },
    catches: ['node', 'scripts/check-attestation.mjs', '--require'],
    expect: /ledger: the record says/,
  },
  {
    name: 'regressions: a record measured with another adapter',
    plant: { json: ['corpus/regressions.json', (d) => ({
      ...d, results: d.results.map((x) => ({ ...x, harness: '0123456789abcdef' })),
    })] },
    catches: ['node', 'scripts/regression.mjs', '--check'],
    expect: /D7: the adapter is recorded as/,
  },
  {
    name: 'manifest: a shape resting on a change nothing describes',
    plant: { json: ['corpus/shapes.json', (d) => ({
      ...d, shapes: d.shapes.map((x) => (x.id === 'A1' ? { ...x, basis: 'CAP-9999' } : x)),
    })] },
    catches: ['node', 'scripts/manifest.mjs'],
    expect: /shape A1 rests on CAP-9999/,
  },
  {
    name: 'corpus: a fixture that asks another question than the register',
    plant: { json: ['corpus/fixtures/A1.json', (f) => ({ ...f, question: 'Something else?' })] },
    catches: ['node', 'scripts/check-corpus.mjs'],
    expect: /A1 asks one question in the register and another in its fixture/,
  },
];

// --for <script> selects by the check a guard runs rather than by its name, so
// that something measuring one check can ask for exactly its guards. The
// mutation measure uses it: a check script's oracle is whether all of its own
// guards still fire, which is the only question that can be asked of a check
// without asking it about itself.
const forAt = args.indexOf('--for');
const forScript = forAt === -1 ? null : args[forAt + 1];

const chosen = GUARDS.filter((g) => {
  // The script being run, which is the second word, and not any argument that
  // happens to name it. Matching anywhere in the list made --for
  // scripts/check-preview.mjs select the self-test guard below as well, whose
  // own arguments name that script, so the guard ran this file with the same
  // filter, which selected it again. It recursed until the machine filled with
  // copies of this process.
  if (forScript) return g.catches[1] === forScript;
  return !filter || g.name.includes(filter);
});

if (forScript && !chosen.length) {
  console.error(`no guard runs ${forScript}; a check with no defect of its own is `
    + 'a check nothing is holding');
  process.exit(2);
}

if (listOnly) {
  for (const g of chosen) console.log(`  ${g.name}`);
  console.log(`\n${chosen.length} guard${chosen.length === 1 ? '' : 's'}`);
  process.exit(0);
}

if (args.includes('--scripts')) {
  for (const f of [...new Set(GUARDS.map((g) => g.catches[1]))].sort()) {
    if (f.endsWith('.mjs')) console.log(f);
  }
  process.exit(0);
}

// Run by scripts/mutate.mjs or by the self-test guard below, this file is
// already inside a copy and works in place. Everything after a guard is undone
// with `git reset --hard`, so anywhere else that would destroy real work.
if (nested && !path.basename(root).startsWith('readback-')) {
  console.error('READBACK_GUARDS_NESTED is for a throwaway copy, and this is not one');
  process.exit(2);
}
const cleanUp = () => {
  if (nested) return;
  try { rmSync(root, { recursive: true, force: true }); } catch { /* going anyway */ }
};
process.on('exit', cleanUp);
// An exit handler does not run on a signal, and 130 tells a caller it was cut short.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => { stopEverything(); cleanUp(); process.exit(130); });
}

if (!nested) await copyTree(source, root);
console.log(nested ? 'working in place, inside a copy made by the run above\n'
  : `working in a copy at ${root}\n`);

const TIMEOUT_MS = 600_000;
const horizon = nested ? null : await startHorizonCache();

const run = (cmd, argv, env = {}) => runGroup(cmd, argv, {
  cwd: root, timeout: TIMEOUT_MS,
  env: { ...(horizon ? { READBACK_HORIZON: horizon.url } : {}), ...env },
});

/** Make the change a guard describes. */
async function plant(spec) {
  if (spec.run) { await spec.run(); return; }
  if (spec.rename) {
    const [from, to] = spec.rename.map((p) => path.join(root, p));
    await fs.rename(from, to);
    return;
  }
  if (spec.remove) { await fs.rm(path.join(root, spec.remove)); return; }

  const rel = spec.file ?? spec.json?.[0];
  if (!rel) throw new Error('a guard with nothing to plant');
  const file = path.join(root, rel);
  const original = await fs.readFile(file, 'utf8');
  let next;
  if (spec.json) next = `${JSON.stringify(await spec.json[1](JSON.parse(original)), null, 2)}\n`;
  else if (spec.append) next = original + spec.append;
  else if (spec.edit) next = spec.edit(original);
  else {
    // One occurrence by default, every one with `all`: weakening a check means
    // weakening each of its exits.
    const [from, to] = spec.replace;
    next = spec.all ? original.split(from).join(to) : original.replace(from, () => to);
  }
  if (next === original) throw new Error(`the defect changes nothing in ${rel}`);
  await fs.writeFile(file, next);
}

// No housekeeping in the background: it holds locks the next command needs.
const git = (...argv) => run('git', ['-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...argv]);

/** Commit the copy as it stands, out/ included. */
async function settle() {
  await git('add', '-A');
  await git('add', '-f', 'out');
  const made = await git(...COMMIT, 'the tree as the guards found it');
  const at = await git('rev-parse', 'HEAD');
  if (!made.ok || !at.ok) {
    console.error(`the copy could not be committed, so nothing could be put back:\n${made.out}`);
    process.exit(2);
  }
  return at.out.trim();
}

/**
 * Put everything back: the defect, and whatever a check wrote while it was there.
 * Returns what stands in the way, or an empty string.
 */
async function restore(to) {
  // A repository of its own, which git clean leaves alone.
  await fs.rm(path.join(root, GOLDENS_COPY), { recursive: true, force: true });
  for (const argv of [['reset', '-q', '--hard', to], ['clean', '-fdq']]) {
    const done = await git(...argv);
    if (!done.ok) return `git ${argv[0]}: ${done.timedOut ? 'timed out' : done.out.trim()}`;
  }
  const left = await git('status', '--porcelain');
  return left.ok ? left.out.trim() : `git status: ${left.out.trim()}`;
}

const browserEnv = { READBACK_REQUIRE_BROWSER: '1' };

// stellar-core's goldens are a clone beside this repository, and a copy has no
// neighbours, so the place is worked out from here.
const goldensAt = process.env.READBACK_CORE_GOLDENS
  ?? [path.join(source, '..', 'stellar-core', 'test-lcm-current')].find((p) => {
    try { return statSync(p).isDirectory(); } catch { return false; }
  });

// Build once, so the page checks have pages to read. A nested run reads the
// ones the run around it built.
if (!nested) {
  for (const argv of [['sightings/run.mjs'], ['src/cli.mjs', 'report'],
    ['scripts/coverage.mjs'], ['scripts/build-docs.mjs']]) {
    const built = await run('node', argv);
    if (!built.ok) {
      console.error(`${argv.join(' ')} fails in the copy, so nothing below would mean anything`);
      console.error(built.out.split('\n').slice(-6).join('\n'));
      process.exit(2);
    }
  }
}
const settled = await settle();

const asleep = [];
const failures = [];
const unasked = [];
// Two guards on one command share its clean run: the tree is the same each time.
const cleanRuns = new Map();
const UNREACHABLE = /fetch failed|could not be measured|-> (?:429|5\d\d)|ETIMEDOUT|ECONNRESET/;

for (const guard of chosen) {
  const env = {
    READBACK_REQUIRE_BUILD: '1',
    ...(guard.needsBrowser ? browserEnv : {}),
    ...(goldensAt ? { READBACK_CORE_GOLDENS: goldensAt } : {}),
    ...(guard.env ?? {}),
  };
  const ask = () => run(guard.catches[0], guard.catches.slice(1), env);

  try {
    if (guard.needsGoldens && !goldensAt) {
      throw new Error('stellar-core\'s goldens are not here; set READBACK_CORE_GOLDENS');
    }
    // Clean first: a check that fails before anything is planted proves nothing
    // about the defect.
    if (guard.setup) await plant(guard.setup);
    const key = JSON.stringify([guard.catches, env]);
    const before = guard.setup ? await ask() : cleanRuns.get(key) ?? await ask();
    if (!guard.setup) cleanRuns.set(key, before);
    if (!before.ok) {
      if (guard.network && UNREACHABLE.test(before.out)) {
        unasked.push(guard.name);
        console.log(`  -- ${guard.name}`);
        continue;
      }
      throw new Error('the check already fails before the defect is planted: '
        + before.out.trim().split('\n').slice(-3).join(' / ').slice(0, 300));
    }

    // Whatever the clean run wrote is part of neither question.
    if (!guard.setup) await restore(settled);
    await plant(guard.plant);
    if (guard.rebuild) {
      const built = await run('node', ['src/cli.mjs', 'report'], env);
      const pages = built.ok ? await run('node', ['scripts/build-docs.mjs'], env) : built;
      if (!pages.ok) {
        throw new Error('the pages did not build with the defect in place: '
          + pages.out.trim().split('\n').pop());
      }
    }
    const after = await ask();

    if (after.timedOut) {
      throw new Error('the check did not finish within the time limit, so it never answered');
    }
    if (after.ok) {
      asleep.push(guard.name);
      console.log(`  NO ${guard.name}`);
    } else if (!guard.expect.test(after.out)) {
      // It failed, but over something else, and would do so with its
      // comparison removed.
      asleep.push(`${guard.name}\n    it failed without saying ${guard.expect}: `
        + after.out.trim().split('\n').slice(-3).join(' / ').slice(0, 300));
      console.log(`  NO ${guard.name} (failed for another reason)`);
    } else {
      console.log(`  ok ${guard.name}`);
    }
  } catch (e) {
    failures.push(`${guard.name}: ${e.message}`);
    console.log(`  ?  ${guard.name}`);
  } finally {
    const left = await restore(settled);
    if (left) {
      console.error(`\n${left}\nthe copy could not be put back after "${guard.name}", so every guard`);
      console.error('after it would be measured with a defect still in place.');
      process.exit(2);
    }
  }
}

console.log(`\n${chosen.length} guards, `
  + `${chosen.length - asleep.length - failures.length - unasked.length} fired`);

if (unasked.length) {
  console.log('\nNot asked, because the public network did not answer:');
  for (const u of unasked) console.log(`  ${u}`);
}

if (failures.length) {
  console.error('\nGuards that could not be tested:');
  for (const f of failures) console.error(`  ${f}`);
}

if (asleep.length) {
  console.error('\nGuards that did not notice their own defect:');
  for (const a of asleep) console.error(`  ${a}`);
  console.error('\nEach of these is a check that passes whether or not the thing it checks is');
  console.error('true. Fix the check, not this list.');
}

if (asleep.length || failures.length) process.exit(1);

console.log('every check fails on the defect it exists to catch');
