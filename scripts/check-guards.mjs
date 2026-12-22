#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Does each check in the release chain actually fire?
//
// Twenty-one checks run before anything is published, and until now the only
// evidence that any of them works was that it had once said no to something.
// A check that has quietly stopped checking looks exactly like a check that
// has nothing to complain about: both print a reassuring line and exit 0. Two
// of them had in fact stopped. The em-dash guard read the top level of six
// directories and none of the files below them, and it tested for the literal
// character and not the HTML entity, so five em dashes sat on the published
// pages while it reported them clean. check-syntax had two identical branches
// where it meant to parse browser modules under module rules, so it was
// parsing the browser module as a script. Neither was found by reading the
// check. Both were found by breaking what the check guards and noticing that
// nothing happened.
//
// So that is what this does, for every check, on every release. It plants the
// defect a check exists to catch, asserts the check fails, restores, and
// asserts it passes again. A guard that does not fail on its own defect is
// reported by name, and the release stops.
//
// It works in a copy of the repository. The checks write to out/ and read the
// whole tree, and a planted defect must never be able to outlive the process
// that planted it.
//
//   node scripts/check-guards.mjs             every guard
//   node scripts/check-guards.mjs claims      guards whose name contains this
//   node scripts/check-guards.mjs --list      what would run, without running

import { execFile, spawn } from 'node:child_process';
import { rmSync, statSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const exec = promisify(execFile);
const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// The close time this run is attested at, read rather than written down. A
// guard that hardcodes a value the project republishes stops being able to
// plant its own defect the next time that value moves, and reports itself as
// untestable, which is how this one spent its first re-attestation.
const ATTESTED_AT = JSON.parse(
  await fs.readFile(path.join(source, 'corpus', 'attestation.json'), 'utf8'),
).closed_at;

const args = process.argv.slice(2);
const listOnly = args.includes('--list');
const filter = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--for');

/**
 * The guards, each as a defect and the check that must catch it.
 *
 * `plant` describes the smallest change that makes the thing the check cares
 * about untrue. `catches` is the command that has to notice. Each defect is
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
  },
  {
    name: 'style: an em dash written as an HTML entity',
    // Real: the guard tested the character and not the entity, and five of
    // these were published.
    plant: { file: 'src/report.mjs', replace: ['conformance run &middot;', 'conformance run &mdash;'] },
    catches: ['npm', 'test'],
  },
  {
    name: 'style: an em dash in a file below the top level',
    // Real: the walk read the top level of six directories and nothing under
    // them, so the six adapters and every shape builder went unchecked.
    plant: { file: 'src/subjects/js-sdk.mjs', append: '\n// a line \u2014 with an em dash in it\n' },
    catches: ['npm', 'test'],
  },
  {
    name: 'truth: a ground-truth derivation that stops agreeing with the bytes',
    // One operator, which is what a real mistake in a derivation looks like.
    // The mutation measure covers this file exhaustively, 249 of them with
    // none unnoticed; this holds the one check that makes that possible.
    // A derivation, not a filter: the first `=== 0` in the file sits in a
    // helper that drops empty arrays from an answer, and inverting it changes
    // no answer the corpus holds. This one decides what B1 reports.
    plant: { file: 'corpus/checks.mjs', replace: ['const soleOp = (env) =>', 'const soleOpXX = (env) =>'] },
    catches: ['node', 'scripts/check-truth.mjs', '--require'],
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
  },
  {
    name: 'corpus: a shape in the register with no fixture',
    plant: { rename: ['corpus/fixtures/A1.json', 'corpus/fixtures/A1.json.hidden'] },
    catches: ['node', 'scripts/check-corpus.mjs'],
  },
  {
    name: 'roundtrip: a stored blob that is not what it says it is',
    plant: { json: ['corpus/fixtures/B1.json', (f) => {
      const tx = f.transactions[0];
      tx.xdr.envelope = `${tx.xdr.envelope.slice(0, -8)}AAAAAAA=`;
      return f;
    }] },
    catches: ['node', 'scripts/check-roundtrip.mjs'],
  },
  {
    // The chain asked whether the record in the repository names this run and
    // never whether the ledger holds what the record says. That half was left
    // to a reader running `npm run verify`, so the project was checking the
    // easier of the two questions about its own strongest claim.
    name: 'attestation: a result hash the ledger does not hold',
    plant: { json: ['out/result.json', (r) => ({ ...r, result_hash: '0'.repeat(64) })] },
    catches: ['node', 'generate/attest.mjs', '--verify'],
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
    catches: ['node', 'scripts/check-mutation-record.mjs', '--require'],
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
  },
  {
    // Real, and all three in one day: the submission said horizon 37 and
    // wallet-backend 7 while the run said 35 and 4, and the README said
    // wallet-backend answers seven shapes. The totals and the hashes were all
    // checked and agreed; the per-reader figures were covered by nothing, in
    // the two documents a reader opens first.
    name: 'claims: a per-reader figure that disagrees with the run',
    plant: {
      file: 'submission.md',
      replace: ['horizon 35, go-sdk', 'horizon 37, go-sdk'],
    },
    catches: ['node', 'scripts/check-claims.mjs', '--require'],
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
  },
  {
    // Real, and pushed: a debug line printing a word in the author's own
    // language sat in a release-chain script across several commits. It was
    // the only non-English string in the tree, and nothing was looking for it.
    name: 'language: a string in a language the project does not ship in',
    plant: { file: 'src/verdict.mjs', append: '\n// olculen \u015fey: gozden kacti\n' },
    catches: ['node', 'scripts/check-language.mjs', '--require'],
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
  },
  {
    // Real: the attestation rested on a promise about a contract whose source
    // was not published, so neither the promise nor the identity of the code
    // making it could be checked from the repository.
    name: 'contract: a published source that is not what is on the ledger',
    plant: { json: ['corpus/attestation.json', (r) => ({ ...r, code_hash: '0'.repeat(64) })] },
    catches: ['node', 'scripts/check-contract.mjs', '--require'],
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
    env: { READBACK_REQUIRE_BUILT: '1' },
    commitFirst: true,
  },
  {
    name: 'claims: a published figure that disagrees with what measures it',
    plant: { file: 'README.md', replace: ['54 shapes', '55 shapes'] },
    catches: ['node', 'scripts/check-claims.mjs', '--require'],
  },
  {
    // Real: submission.md, the document that goes to a judge, spent several
    // revisions naming a result hash from two attestations earlier beside a
    // ledger it never belonged to, and nothing was reading it.
    name: 'claims: a stale attested hash on a published surface',
    plant: { file: 'README.md',
      replace: ['result hash `', 'result hash `0000000000000000000000000000000000000000000000000000000000000000` `'] },
    catches: ['node', 'scripts/check-claims.mjs', '--require'],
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
  },
  {
    name: 'corpus: a fixture whose shape the register does not name',
    plant: { json: ['corpus/shapes.json', (c) => ({
      ...c, shapes: c.shapes.map((s) => (s.id === 'A1' ? { ...s, id: 'A99' } : s)),
    })] },
    catches: ['node', 'scripts/check-corpus.mjs'],
  },
  {
    name: 'roundtrip: a blob that is not valid base64',
    plant: { json: ['corpus/fixtures/A1.json', (f) => {
      const tx = f.transactions[0];
      tx.xdr.envelope = `${tx.xdr.envelope.slice(0, -4)}!!!!`;
      return f;
    }] },
    catches: ['node', 'scripts/check-roundtrip.mjs'],
  },
  {
    // A different surface from the first claims guard and a different fact,
    // so a weakening that still catches a wrong shape count in the README has
    // to also catch a wrong one in a generated page.
    name: 'claims: a figure that disagrees on a generated page',
    plant: { file: 'docs/adapters.md', replace: ['54 shapes', '55 shapes'] },
    catches: ['node', 'scripts/check-claims.mjs', '--require'],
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
  },
  {
    name: 'truth: a stored answer edited away from its own bytes',
    plant: { json: ['corpus/fixtures/B1.json', (f) => ({
      ...f, truth: { ...f.truth, answer: { ...f.truth.answer, stroops: '1' } },
    })] },
    catches: ['node', 'scripts/check-truth.mjs', '--require'],
  },
  {
    name: 'layout: an id used twice on one page',
    plant: { file: 'docs/manifest.html',
      replace: ['</html>', '<p id="content">twice</p></html>'] },
    catches: ['node', 'scripts/check-layout.mjs'],
  },
  {
    name: 'preview: a card that is not the size the page advertises',
    plant: { file: 'src/shell.mjs',
      replace: ['<meta property="og:image:width" content="1200">',
        '<meta property="og:image:width" content="1201">'] },
    catches: ['node', 'scripts/check-preview.mjs'],
    rebuild: true,
  },
  {
    name: 'hardening: a shape in the corpus that the guide cites nowhere',
    plant: { file: 'docs/hardening.md', replace: ['`A1`', '`A1x`'] },
    catches: ['node', 'scripts/hardening-check.mjs'],
  },
  {
    name: 'attestation: a record whose adapters no longer match',
    plant: { json: ['corpus/attestation.json', (a) => ({ ...a, adapters: '0123456789abcdef' })] },
    catches: ['node', 'scripts/check-attestation.mjs'],
  },
  {
    name: 'style: a licence header missing from a source file',
    plant: { file: 'src/runid.mjs',
      replace: ['// SPDX-License-Identifier: Apache-2.0\n', ''] },
    catches: ['npm', 'test'],
  },
  {
    name: 'hardening: a citation to a shape that does not exist',
    plant: { file: 'docs/hardening.md', append: '\nSee `Z9` for the rest.\n' },
    catches: ['node', 'scripts/hardening-check.mjs'],
  },
  {
    name: 'layout: a dead link on a published page',
    // Planted in the built page, not the markdown: build-docs writes
    // docs/corpus.md itself, so an append there is overwritten by the rebuild
    // and the check was being asked about a link that no longer existed.
    plant: { file: 'docs/manifest.html',
      replace: ['</html>', '<p><a href="no-such-page.html">nowhere</a></p></html>'] },
    catches: ['node', 'scripts/check-layout.mjs'],
  },
  {
    name: 'preview: a link preview that names the wrong image',
    // The literal path appears in a comment as well, and planting there proved
    // nothing: the page builds its URL from a template. This is the template.
    plant: { file: 'src/shell.mjs',
      replace: ['content="${SITE}/social.png"', 'content="${SITE}/no-such-card.png"'] },
    catches: ['node', 'scripts/check-preview.mjs'],
    rebuild: true,
  },
  {
    name: 'attestation: a record that no longer names this run',
    plant: { json: ['corpus/attestation.json', (a) => ({ ...a, run_id: 'f'.repeat(64) })] },
    catches: ['node', 'scripts/check-attestation.mjs'],
  },
  {
    name: 'goldens: a comparison replaced with nothing',
    plant: { remove: 'out/coverage.json' },
    catches: ['node', 'scripts/check-goldens.mjs', '--require'],
  },
  {
    name: 'protocol: a schema that changed under the recorded diff',
    plant: { file: 'schema-xdr/Stellar-ledger-entries.x', replace: ['case ACCOUNT:', 'case ACCOUNT_XX:'] },
    catches: ['node', 'scripts/protocol-diff.mjs', '--from', 'v28.0', '--to', 'v30.0', '--verify'],
  },
  {
    name: 'docs: a page that stops building',
    plant: { file: 'scripts/markdown.mjs', replace: ['export function renderMarkdown', 'export function renderMarkdownXX'] },
    catches: ['node', 'scripts/build-docs.mjs'],
  },
  {
    name: 'interactions: the keyboard route to the navigation',
    // Real: on a phone the second tab stop was 43,322px down the document.
    plant: { file: 'src/shell.mjs', replace: ['\n<a class="skip" href="#sitenav">Skip to the navigation</a>', ''] },
    catches: ['node', 'scripts/check-interactions.mjs'],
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
    env: { READBACK_GUARDS_NESTED: '1' },
  },
  {
    name: 'browser: a linter in the browser that disagrees with the command line',
    plant: { file: 'linter/checks.go', replace: ['func isDiscriminant', 'func isDiscriminantXX'] },
    catches: ['node', 'scripts/check-browser.mjs'],
    needsBrowser: true,
    // The committed wasm is served when Go cannot rebuild, so this proves the
    // check compares the two rather than trusting either.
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

// Already inside a disposable copy, so do not make another.
//
// The self-test guard below runs this file inside the copy this file made, and
// the inner run was copying the whole tree again, .git included, before doing
// anything. One nesting level, no recursion, and several minutes of it. When
// the environment says the tree is already disposable, the inner run works in
// place: the outer run restores whatever it plants, and the whole copy is
// deleted afterwards either way.
const nested = process.env.READBACK_GUARDS_NESTED === '1';
const root = nested ? source : await fs.mkdtemp(path.join(os.tmpdir(), 'readback-guards-'));
// Named, so that the signal handlers below can run exactly the same cleanup.
// `restoreOnSignal` is filled in by the guard loop while a defect is planted,
// and cleared when it has been put back.
let restoreOnSignal = null;
const cleanUp = () => {
  // The planted defect first: in a nested run it is in the tree itself, and
  // leaving it behind is worse than leaving a temporary directory behind.
  if (restoreOnSignal) {
    try { restoreOnSignal(); } catch { /* best effort, we are leaving */ }
    restoreOnSignal = null;
  }
  if (nested) return;
  try { rmSync(root, { recursive: true, force: true }); } catch { /* going anyway */ }
};
process.on('exit', cleanUp);

// SIGINT and SIGTERM too, because an `exit` handler does not run for either.
// Ctrl-C left the whole copy on disk, and in the nested, in-place case it left
// a planted defect in the tree itself: a fixture rewritten to name a hash the
// transaction does not have, or a source file still carrying the planted line,
// with every other check passing over it. The window between planting and
// restoring is where this matters, and a signal is exactly when a person is
// most likely to be in it.
//
// Re-raising after cleanup, rather than exiting 0, so a caller still sees that
// the run was interrupted.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    cleanUp();
    process.exit(130);
  });
}

// .git comes along, and only node_modules is linked.
//
// Leaving .git out broke two things at once. The licence-header check asks git
// which files are tracked, so it died on a raw "not a git repository" rather
// than reporting anything about licences, and that took npm test down with it,
// which is why both em-dash guards reported their check as already failing
// before any defect was planted. And the integrity check at the end of this
// file runs git status in the copy, so with no repository there it quietly
// returned nothing and the assurance that no planted defect was left behind
// was never actually made.
if (!nested) await exec('bash', ['-c',
  `shopt -s dotglob && for f in "${source}"/*; do `
  + 'case "$(basename "$f")" in node_modules) ;; '
  + `*) cp -a "$f" "${root}/" ;; esac; done; `
  + `ln -s "${source}/node_modules" "${root}/node_modules"`,
], { maxBuffer: 256 * 1024 * 1024 });
console.log(nested ? 'working in place, inside a copy made by the run above\n'
  : `working in a copy at ${root}\n`);

const TIMEOUT_MS = 300_000;

/**
 * Run a command, and make sure nothing it started outlives it.
 *
 * Through execFile with `detached: true`, which execFile does not forward:
 * detached is a spawn option, so the child stayed in this process's own group
 * and every kill was aimed at a group id that did not exist. The same flaw in
 * the mutation script let a looping child run for thirty-four minutes at a
 * full core. Here it would mean a planted defect's process surviving the guard
 * that planted it, which is the one thing this file must never leave behind.
 */
function run(cmd, cmdArgs, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, cmdArgs, {
      cwd: root,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
    });

    let out = '';
    let size = 0;
    const take = (chunk) => {
      size += chunk.length;
      if (size < 64 * 1024 * 1024) out += chunk;
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);

    let timedOut = false;
    const stop = () => {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
    };
    const timer = setTimeout(() => { timedOut = true; stop(); }, TIMEOUT_MS);

    const settle = (code) => {
      clearTimeout(timer);
      stop();
      resolve({ ok: code === 0 && !timedOut, out, timedOut });
    };
    child.on('close', settle);
    child.on('error', () => settle(-1));
  });
}

/**
 * A restore that can say afterwards whether it worked.
 *
 * Writing the original back and assuming it took is the same shape of mistake
 * this whole script exists to find, one level up: an action with no check on
 * it. If a restore silently failed, every guard after it would be measured
 * against a tree with a deliberate defect still in it.
 */
function withVerify(rel, file, original) {
  const restore = async () => { await fs.writeFile(file, original); };
  restore.file = rel;
  restore.verify = async () => {
    const now = await fs.readFile(file, 'utf8').catch(() => null);
    return now === original;
  };
  return restore;
}

/** Plant a defect and return what restores it. */
async function plant(spec) {
  if (spec.file) {
    const file = path.join(root, spec.file);
    const original = await fs.readFile(file, 'utf8');
    let next;
    if (spec.append) next = original + spec.append;
    else {
      const [from, to] = spec.replace;
      if (!original.includes(from)) {
        throw new Error(`${spec.file} does not contain ${JSON.stringify(from)}`);
      }
      // One occurrence by default, every one with `all`. Weakening a check
      // means weakening all of its exits: check-preview has four, and
      // replacing the first left three intact, so the check still failed and
      // the guard that was meant to prove this file notices a sleeping check
      // reported that it does not.
      next = spec.all ? original.split(from).join(to) : original.replace(from, to);
    }
    await fs.writeFile(file, next);
    return withVerify(spec.file, file, original);
  }
  if (spec.json) {
    const [rel, edit] = spec.json;
    const file = path.join(root, rel);
    const original = await fs.readFile(file, 'utf8');
    await fs.writeFile(file, `${JSON.stringify(edit(JSON.parse(original)), null, 2)}\n`);
    return withVerify(rel, file, original);
  }
  if (spec.rename) {
    const [from, to] = spec.rename.map((p) => path.join(root, p));
    await fs.rename(from, to);
    const back = async () => { await fs.rename(to, from); };
    back.file = spec.rename[0];
    back.verify = async () => fs.access(from).then(() => true, () => false);
    return back;
  }
  if (spec.remove) {
    const file = path.join(root, spec.remove);
    const original = await fs.readFile(file);
    await fs.rm(file);
    const back = async () => { await fs.writeFile(file, original); };
    back.file = spec.remove;
    back.verify = async () => fs.access(file).then(() => true, () => false);
    return back;
  }
  throw new Error('a guard with nothing to plant');
}

const browserEnv = { READBACK_REQUIRE_BROWSER: '1', READBACK_REQUIRE_BUILD: '1' };

// stellar-core's goldens are a clone outside this repository, so a copy cannot
// reach them by a relative path and check-goldens --require reported them
// missing before any defect was planted. Pointing it at wherever this run found
// them keeps the guard about the check rather than about the copy.
const goldensAt = process.env.READBACK_CORE_GOLDENS
  ?? ['/tmp/verify/stellar-core/test-lcm-current', path.join(source, '..', 'stellar-core',
    'test-lcm-current')].find((p) => {
    try { return statSync(p).isDirectory(); } catch { return false; }
  });

// Build once, so the page checks have pages to read.
//
// Skipped when nested: the run that made this copy has already built them, and
// the report is a full measurement against a live service. Building it twice
// took the self-test guard from seconds to six and a half minutes, all of it
// spent producing pages that were already there.
if (!nested) {
  const built = await run('node', ['src/cli.mjs', 'report']);
  if (!built.ok) {
    console.error('the copy cannot build a report, so nothing below would mean anything');
    console.error(built.out.split('\n').slice(-6).join('\n'));
    process.exit(2);
  }
  await run('node', ['scripts/build-docs.mjs']);
  await run('node', ['scripts/coverage.mjs']);
}

const asleep = [];
const failures = [];
// Any restore that did not put the file back, named with its guard.
const unrestored = [];

for (const guard of chosen) {
  const env = {
    ...(guard.needsBrowser ? browserEnv : { READBACK_REQUIRE_BUILD: '1' }),
    ...(goldensAt ? { READBACK_CORE_GOLDENS: goldensAt } : {}),
    ...(guard.env ?? {}),
  };

  // Some checks ask what has changed since the last commit, and a maintainer
  // part way through a change has plenty changed on purpose, so the check
  // fails here before any defect is planted and the guard cannot be tested at
  // all. That is most of the time, which makes the guard useless exactly when
  // the suite is being run. The copy is a throwaway, so it is given a commit
  // of its own current state first: the question the guard asks is then about
  // the defect it plants and nothing else.
  if (guard.commitFirst) {
    await run('git', ['add', '-A'], env);
    await run('git', [
      '-c', 'user.email=guards@readback.invalid',
      '-c', 'user.name=readback guards',
      'commit', '-q', '-m', 'guard suite: the tree as it stood',
      '--no-verify', '--allow-empty',
    ], env);
  }

  // Clean first: a check that fails before anything is planted proves nothing
  // about the defect, and would otherwise read as the guard working.
  const before = await run(guard.catches[0], guard.catches.slice(1), env);
  if (!before.ok) {
    failures.push(`${guard.name}: the check already fails before the defect is planted`);
    console.log(`  ?  ${guard.name}`);
    continue;
  }

  let restore;
  let caught;
  try {
    restore = await plant(guard.plant);
    // Handed to the signal handler, so that Ctrl-C between here and the finally
    // below puts the defect back instead of leaving it in the tree.
    restoreOnSignal = () => { restore?.(); };
    // Checked, not fired and forgotten. If the rebuild fails in the copy, the
    // page guards below are measured against the pages the repository shipped
    // rather than the ones this copy built from the planted defect, and the
    // suite used to say nothing at all about that.
    if (guard.rebuild) {
      const steps = nested
        // Nested, so only the pages, from the report the outer run already made.
        ? [['node', ['scripts/build-docs.mjs']]]
        : [['node', ['src/cli.mjs', 'report']], ['node', ['scripts/build-docs.mjs']]];
      for (const [cmd, argv] of steps) {
        const built = await run(cmd, argv, env);
        if (!built.ok) {
          throw new Error(`${argv.join(' ')} failed in the copy, so this guard would have been `
            + `measured against pages it did not build: ${String(built.out).trim().split('\n').pop()}`);
        }
      }
    }
    const after = await run(guard.catches[0], guard.catches.slice(1), env);

    // A check killed at the command timeout never answered, so it cannot be
    // counted as one that caught the defect. This read `!after.ok` alone, and a
    // timed-out check is not ok, so a check that stalled and was killed was
    // reported as "ok <guard name>" and counted among the guards that fired.
    // The suite then printed "every check fails on the defect it exists to
    // catch" on the strength of a check that had said nothing. mutate.mjs is
    // careful about exactly this; this line was not.
    if (after.timedOut) {
      throw new Error('the check did not finish within the time limit, so it never answered: '
        + 'nothing is established about whether it catches this defect');
    }
    caught = !after.ok;
  } catch (e) {
    failures.push(`${guard.name}: could not plant the defect: ${e.message}`);
    console.log(`  ?  ${guard.name}`);
    continue;
  } finally {
    if (restore) {
      // Wrapped, because this sits in a finally with no try of its own: a
      // restore that threw replaced the guard's outcome with an unhandled
      // rejection, skipped the verification two lines down, and never reached
      // the unrestored report it exists to populate.
      try {
        await restore();
      } catch (e) {
        failures.push(`${guard.name}: the planted defect could not be put back: ${e.message}`);
      }
      restoreOnSignal = null;
      // Checked here and not at the end of the run. Some defects are planted
      // in built pages, and a later guard that rebuilds the pages rewrites
      // them, so a comparison made at the end reports a file as unrestored
      // when what actually happened is that it was restored and then
      // regenerated. The moment after the restore is the only moment at which
      // the question has one answer.
      const back = await restore.verify?.();
      if (back === false) unrestored.push(`${guard.name}: ${restore.file}`);
    }
    if (guard.rebuild && !nested) {
      await run('node', ['src/cli.mjs', 'report'], env);
      await run('node', ['scripts/build-docs.mjs'], env);
    } else if (guard.rebuild) {
      await run('node', ['scripts/build-docs.mjs'], env);
    }
  }

  if (caught) {
    console.log(`  ok ${guard.name}`);
  } else {
    asleep.push(guard.name);
    console.log(`  NO ${guard.name}`);
  }
}

// Every file a defect was planted in must hold exactly what it held before.
//
// Asking git whether the whole copy is clean was the wrong question: the checks
// write their own outputs, so goldens.json, roundtrip.json and thirteen built
// pages come back modified on a run where every defect was restored perfectly.
// What matters is narrower and can be stated exactly: the files that were
// planted into, byte for byte.
if (unrestored.length) {
  console.error('\na restore did not put the file back, so a planted defect may have');
  console.error('outlived the guard that planted it:');
  for (const rel of unrestored) console.error(`  ${rel}`);
  process.exit(2);
}

console.log(`\n${chosen.length} guards, ${chosen.length - asleep.length - failures.length} fired`);

if (failures.length) {
  console.error('\nGuards that could not be tested:');
  for (const f of failures) console.error(`  ${f}`);
}

if (asleep.length) {
  console.error('\nGuards that did not notice their own defect:');
  for (const a of asleep) console.error(`  ${a}`);
  console.error('\nEach of these is a check that passes whether or not the thing it checks is');
  console.error('true, which is worse than not having it: it reports the opposite of what it');
  console.error('knows. Fix the check, not this list.');
  process.exit(1);
}

if (failures.length) process.exit(1);

console.log('every check fails on the defect it exists to catch');
