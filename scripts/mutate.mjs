#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Does the test suite notice when the measurement is wrong?
//
// Every other check in this repository asks whether the kit measures correctly
// today. None of them asks whether the checks themselves would catch it if it
// stopped. A suite can pass on a hundred assertions and still be blind to the
// line that decides a verdict, and the only way to find out is to break that
// line on purpose and see whether anything says so.
//
// So this changes one operator or one literal in the measuring code, re-runs
// the measurement, and records whether the change was caught. A mutation that
// nothing notices is a line nothing is holding. That is the finding, and it is
// reported as a path and a line rather than a score, because a score cannot be
// acted on.
//
// Two stages, because the full suite takes nineteen seconds and there are a
// few hundred mutations. First the result hash over the whole corpus, which is
// fast and catches anything that changes an answer. A mutation the hash does
// not notice goes on to the full suite, which is slower and catches what the
// hash cannot: counts, prose, page structure, the guards. Only a mutation that
// survives both is reported.
//
//   node scripts/mutate.mjs                 the measuring core
//   node scripts/mutate.mjs src/verdict.mjs one file
//   node scripts/mutate.mjs --limit 40      stop after forty mutations
//   node scripts/mutate.mjs --sample 40     forty spread across the file, as a sample

import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { rmSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Only for the one-off copy at startup, which has no timeout to enforce.
const copyTree = promisify(execFile);

const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Everything below runs in a copy, not in the repository.
//
// The first version mutated the working tree in place and restored each file
// afterwards, which is correct until something interrupts it: a run that is
// killed leaves a deliberately broken operator in src/, and nothing else can
// run while it works, because every test in another terminal would be reading
// a mutated file. One of those happened during this script's own development,
// and the test being written at the time reported a function throwing on every
// input, which was the mutation and not the function.
//
// A copy costs a few seconds and makes the repository untouchable.
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'readback-mutate-'));
let restoreOnSignal = null;
const cleanUp = () => {
  // The mutated file first. A signal between writing a mutation and restoring
  // it left the copy carrying the mutation, which is the state the whole
  // measurement exists to be sure it is not in.
  if (restoreOnSignal) {
    try { restoreOnSignal(); } catch { /* best effort, we are leaving */ }
    restoreOnSignal = null;
  }
  // rmSync, not the promise API: an exit handler gets no await.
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

// node_modules is linked rather than copied: it is the largest thing in the
// tree by far, nothing mutates it, and copying it for every run made starting
// up cost more than the first twenty mutations.
await copyTree('bash', ['-c',
  `shopt -s dotglob && for f in "${source}"/*; do `
  + 'case "$(basename "$f")" in node_modules|.git) ;; '
  + `*) cp -a "$f" "${root}/" ;; esac; done; `
  + `ln -s "${source}/node_modules" "${root}/node_modules"`,
], { maxBuffer: 64 * 1024 * 1024 });
console.log(`working in a copy at ${root}`);

const args = process.argv.slice(2);
const limitAt = args.indexOf('--limit');
const limit = limitAt === -1 ? Infinity : Number(args[limitAt + 1]);
const quick = args.includes('--quick');
const verbose = args.includes('--verbose');
// A sample spread across the file, rather than --limit's first N, which only
// ever reaches the top of a file and says nothing about the rest of it. A
// sample is recorded, because a measurement of part of a file is still a
// measurement as long as the record says it was part: the alternative, for a
// file too long to run whole in the time there is, is a row that says nothing.
const sampleAt = args.indexOf('--sample');
const sample = sampleAt === -1 ? null : Number(args[sampleAt + 1]);

const lineAt = args.indexOf('--line');
const onlyLine = lineAt === -1 ? null : Number(args[lineAt + 1]);
const targets = args.filter((a) => !a.startsWith('--')
  && a !== String(limit) && a !== String(onlyLine) && a !== String(sample));

// The code that decides what a run says. Pages and prose are checked by other
// scripts; these four files are where a wrong answer would come from.
const CORE = [
  'src/verdict.mjs',
  'src/runner.mjs',
  'src/arms.mjs',
  'corpus/checks.mjs',
];

/**
 * The mutations, as literal text swaps.
 *
 * Deliberately textual and deliberately small. A parser would let this mutate
 * more precisely, and it would also be a second implementation of the thing
 * being tested, which is how a tool like this starts agreeing with the bug it
 * was meant to find. Each entry must leave the file parsing, which is checked
 * before the mutation is run.
 */
// Go uses == and != where JavaScript uses === and !==, and nil where JS uses
// null. A list written for one language mutates nothing in the other: run
// against linter/checks.go the JS list found 41 sites, all of them in `true`,
// `false` and `.length`, and none in a single comparison the checks make.
const GO_SWAPS = [
  [' == ', ' != '],
  [' != ', ' == '],
  [' >= ', ' > '],
  [' <= ', ' < '],
  [' > ', ' >= '],
  [' < ', ' <= '],
  [' && ', ' || '],
  [' || ', ' && '],
  ['true', 'false'],
  ['false', 'true'],
  ['!', ''],
  [' += ', ' -= '],
  ['break', 'continue'],
];

const SWAPS = [
  ['===', '!=='],
  ['!==', '==='],
  [' >= ', ' > '],
  [' <= ', ' < '],
  [' > ', ' >= '],
  [' < ', ' <= '],
  [' && ', ' || '],
  [' || ', ' && '],
  ['true', 'false'],
  ['false', 'true'],
  ['?.', '.'],
  ['.length', '.length + 1'],
];

// Lines that are comments or licence headers are not behaviour.
const isCode = (line) => {
  const t = line.trim();
  return t && !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*');
};

async function sites(rel) {
  const text = await fs.readFile(path.join(root, rel), 'utf8');
  const lines = text.split('\n');
  const found = [];
  const swaps = rel.endsWith('.go') ? GO_SWAPS : SWAPS;
  for (const [n, line] of lines.entries()) {
    if (!isCode(line)) continue;
    for (const [from, to] of swaps) {
      let at = line.indexOf(from);
      while (at !== -1) {
        found.push({ rel, line: n + 1, col: at, from, to });
        at = line.indexOf(from, at + 1);
      }
    }
  }
  return found;
}

/** Apply one mutation to the file's text, by line and column. */
function mutate(text, site) {
  const lines = text.split('\n');
  const line = lines[site.line - 1];
  if (line.slice(site.col, site.col + site.from.length) !== site.from) return null;
  lines[site.line - 1] = line.slice(0, site.col) + site.to
    + line.slice(site.col + site.from.length);
  return lines.join('\n');
}

// A mutation can make the code hang rather than answer wrongly: invert a
// comparison in the brace walker in src/arms.mjs and it never reaches the end
// of the file. Without a timeout the whole run stops on the first one, which
// is what happened, and a run that stops reports nothing about the mutations
// it never reached. A hang is a behaviour change like any other, so it counts
// as caught, and the limit is generous enough that a slow machine does not
// turn a passing mutation into a caught one.
const TIMEOUT_MS = 120_000;

// Each command runs in its own process group, and a timeout kills the group.
//
// execFile's own timeout kills the process it started and nothing below it. The
// commands here are npm scripts, so the process it starts is npm and the work
// is in a grandchild: a mutation that made a test loop forever had npm killed
// out from under it and left `node --test` running at a full core, where it sat
// for two hours slowing down every later measurement, including the run that
// was trying to find it. The orphan is why this was ever noticed; without it
// the only symptom is that everything gets slower.
/**
 * Run a command, and make sure nothing it started outlives it.
 *
 * This went through execFile with `detached: true`, which does nothing:
 * detached is a spawn option and execFile does not forward it, so the child
 * stayed in this process's own group. Every kill was therefore aimed at a
 * group id that did not exist, threw, and was swallowed by the catch that was
 * there to ignore an already-dead child. A mutation that put coverage.mjs into
 * an endless loop ran for thirty-four minutes at a full core while the
 * measurement sat waiting for it, and the only reason it was noticed is that
 * the run stopped making progress.
 *
 * spawn does honour detached, so the child leads its own group and killing the
 * negative pid reaches npm, the shell it starts and the node under that.
 */
const run = (cmd, cmdArgs, extraEnv = null, opts = {}) => new Promise((resolve) => {
  const child = spawn(cmd, cmdArgs, {
    cwd: root,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...(extraEnv ? { env: { ...process.env, ...extraEnv } } : {}),
    ...opts,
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
    // Negative pid is the group, which detached made the child the leader of.
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
    // And the child itself, in case the group kill was refused.
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  };
  const timer = setTimeout(() => { timedOut = true; stop(); }, TIMEOUT_MS);

  const settle = (code) => {
    clearTimeout(timer);
    stop();
    // `code` is returned as well as `ok`. Four of the quick oracles below read
    // `.code`, which this did not carry: `built.code !== 0` was
    // `undefined !== 0`, which is always true. So three oracles returned a
    // constant string -- "the command-line tests failed", "the drift test
    // failed", "the browser build failed" -- whatever the underlying command
    // did. Baseline and mutant then always agreed, so no mutation in
    // src/cli.mjs, generate/lib/drift.mjs or linter/wasm.go was ever caught by
    // its own oracle, and the page comparison and the browser check the
    // oracles exist to reach were unreachable code behind them.
    //
    // A code of null means the child died by signal, which is not a pass.
    resolve({ ok: code === 0 && !timedOut, code: code ?? -1, out, timedOut });
  };
  child.on('close', settle);
  child.on('error', () => settle(-1));
});

/**
 * What this kit says, in one line, for comparing against itself.
 *
 * The result hash alone was the wrong oracle for half the measuring code. It
 * covers what the readers answered, so a mutation in src/arms.mjs, which reads
 * the XDR definitions and drives the coverage figures rather than the run,
 * could not move it: every one of those mutations reached the slow stage and
 * several were reported as unnoticed when the thing that would have noticed
 * was simply never asked. The fingerprint is the run hash and the coverage
 * counts together, so each file is measured against the output it produces.
 */
/**
 * The cheapest question that can answer for a given file.
 *
 * The full fingerprint runs the whole corpus, re-derives the ground truth and
 * recomputes coverage: thirteen seconds. For corpus/checks.mjs, twelve of
 * those seconds answer nothing, because the run compares readers against the
 * stored answer and the coverage figures do not involve a check at all. Asking
 * the whole question of every file turned a measurement of that file into a
 * two-hour job, which is a measurement nobody runs.
 *
 * So each file gets the output it produces, and anything the quick oracle
 * passes still goes on to the full fingerprint, so nothing is skipped: this
 * changes how long the run takes and not what it concludes.
 */
/**
 * The pages, as one line.
 *
 * src/report.mjs, src/shell.mjs and the build scripts produce HTML, and none
 * of the three things in the fingerprint reads it: the run hash covers the
 * cells, the truth check covers the derivations, the coverage counts cover the
 * arms. A mutation that changed what a page says would reach the slow stage
 * with nothing to compare against but the suite, and anything the suite does
 * not assert about a page would be reported as unnoticed when the real
 * situation is that nothing was asked.
 */
const pagesDigest = async () => {
  const built = await run(process.execPath, ['src/cli.mjs', 'report']);
  if (built.timedOut) return 'the report timed out';
  const docs = await run(process.execPath, ['scripts/build-docs.mjs']);
  if (docs.timedOut) return 'build-docs timed out';
  if (!docs.ok) return 'the pages did not build';
  const { createHash } = await import('node:crypto');
  const h = createHash('sha256');
  const dir = path.join(root, 'docs');
  for (const name of (await fs.readdir(dir)).sort()) {
    if (!name.endsWith('.html')) continue;
    h.update(name);
    h.update(await fs.readFile(path.join(dir, name)));
  }
  return `pages ${h.digest('hex').slice(0, 24)}`;
};

/**
 * The linter, as its own tests plus the findings it makes on real code.
 *
 * None of the three things in the fingerprint reads Go at all, so every
 * mutation in linter/*.go would have reached the slow stage and been compared
 * against a suite that does not run the linter either. Its own Go tests take
 * four tenths of a second and a run against the pinned wallet-backend revision
 * takes one tenth, and between them they are exactly the question: does it
 * still behave, and does it still find the same eleven things in the same
 * places.
 *
 * The findings are compared by file, line and check rather than by count. A
 * mutation that drops one finding and invents another keeps the count and is
 * not the same linter.
 */
const WALLET_BACKEND = '/tmp/wb';
const linterFindings = async () => {
  const built = await run('go', ['build', '-o', '/tmp/rbl-mut', '.'], null,
    { cwd: path.join(root, 'linter') });
  if (!built.ok) return 'the linter does not build';
  const tested = await run('go', ['test', './...'], null, { cwd: path.join(root, 'linter') });
  const ran = await run('/tmp/rbl-mut', ['--json', WALLET_BACKEND]);
  if (ran.timedOut) return 'the linter timed out';
  let shape;
  try {
    const out = JSON.parse(ran.out);
    shape = (out.findings ?? []).map((f) => `${f.file}:${f.line}:${f.check}`).sort().join('|');
  } catch {
    shape = 'the linter did not produce findings';
  }
  const { createHash } = await import('node:crypto');
  return `tests ${tested.ok ? 'pass' : 'fail'} findings `
    + `${createHash('sha256').update(shape).digest('hex').slice(0, 20)}`;
};

/**
 * A check, measured by whether its own guards still fire.
 *
 * This is the question the mutation page says neither instrument answers: a
 * change that weakens a check without stopping it from firing on its canonical
 * defect. It cannot be answered by running the mutated check, which is a
 * question with no fixed point, but it can be answered by running every defect
 * that check is supposed to catch. Each check has two or three now, of
 * different kinds, so a weakening has to leave all of them caught.
 *
 * What remains after this is narrower again: a weakening that leaves every
 * planted defect caught and loses some defect nobody has planted. That is a
 * statement about the defects in the list, not about the instrument, and the
 * only way to narrow it further is more defects.
 */
const guardsFor = (script) => async () => {
  const r = await run(process.execPath,
    ['scripts/check-guards.mjs', '--for', script], { READBACK_GUARDS_NESTED: '1' });
  if (r.timedOut) return `${script}: the guards timed out`;
  return r.ok ? `${script}: every guard fired` : `${script}: a guard did not fire`;
};

const CHECKS = [
  'check-syntax', 'check-corpus', 'check-truth', 'check-roundtrip', 'check-claims',
  'check-preview', 'check-layout', 'check-attestation', 'check-goldens',
  // These two drive a browser, so their guards are slower than the rest. They
  // are here rather than left out, because a check that presses a page is
  // exactly the kind that can quietly stop pressing it.
  'check-browser', 'check-interactions',
];

/**
 * The sightings, as what they report.
 *
 * These are published defects turned into checks, and the catalogue they
 * produce is on the site. Nothing in the fingerprint runs them, so a mutation
 * that changed which of the three reproduce would have reached the slow stage
 * with only the suite to notice. The run takes under a second.
 */
const sightingsReport = async () => {
  const r = await run(process.execPath, ['sightings/run.mjs']);
  if (r.timedOut) return 'the sightings timed out';
  // The verdict lines, not the whole output: timestamps move on their own.
  const lines = r.out.split('\n').filter((l) => /reproduce|hold|fixed|FIXED/i.test(l));
  return `sightings ${r.ok ? 'pass' : 'fail'} ${lines.join(' / ').slice(0, 120)}`;
};

/**
 * The attestation, as whether the chain still agrees with the report.
 *
 * A mutation in the verifying half shows here. The writing half is only
 * exercised by an actual attestation, which costs a ledger write, so this
 * measures what can be measured without spending one and the page says which
 * half that is.
 */
const attestationAgrees = async () => {
  const v = await run(process.execPath, ['generate/attest.mjs', '--verify']);
  if (v.timedOut) return 'the verify timed out';
  const c = await run(process.execPath, ['scripts/check-attestation.mjs']);
  return `verify ${v.ok ? 'agrees' : 'disagrees'} record ${c.ok ? 'names this run' : 'does not'}`;
};

const QUICK = {
  'sightings/index.mjs': sightingsReport,
  'sightings/run.mjs': sightingsReport,
  'generate/attest.mjs': attestationAgrees,
  ...Object.fromEntries(CHECKS.map((c) => [`scripts/${c}.mjs`, guardsFor(`scripts/${c}.mjs`)])),
  // The WebAssembly entry point compiles only under GOOS=js GOARCH=wasm, so
  // `go build` and `go test` never see it and a mutation in it is invisible to
  // the oracle the rest of the linter uses. The only thing that reads it is
  // the browser check, which builds the WebAssembly and makes it agree with
  // the command line over the same files. Slow, and the alternative is a file
  // nothing measures at all.
  'linter/wasm.go': async () => {
    const built = await run(process.execPath, ['scripts/build-try.mjs']);
    if (built.timedOut) return 'the browser build timed out';
    if (built.code !== 0) return 'the browser build failed';
    const agreed = await run(process.execPath, ['scripts/check-browser.mjs']);
    if (agreed.timedOut) return 'the browser check timed out';
    return agreed.code === 0 ? null : 'the browser and the command line disagree';
  },
  'linter/checks.go': linterFindings,
  'linter/main.go': linterFindings,
  'linter/sarif.go': linterFindings,
  // Pure, and its own test file is far quicker than the whole suite.
  'generate/lib/drift.mjs': async () => {
    const t = await run(process.execPath, ['--test', 'test/drift.test.mjs']);
    if (t.timedOut) return 'the drift test timed out';
    return t.code === 0 ? null : 'the drift test failed';
  },
  // The command line had no quick oracle, so every mutation in it was measured
  // by running the whole test suite: hundreds of tests, most of them about
  // something else, for each of a hundred-odd sites. The run took hours and
  // looked stalled. Its own tests plus the pages it builds cover both halves
  // of what this file does, argument handling and the report, and cost
  // seconds rather than minutes.
  'src/cli.mjs': async () => {
    const t = await run(process.execPath, ['--test', 'test/cli.test.mjs', 'test/readme.test.mjs']);
    if (t.timedOut) return 'the command-line tests timed out';
    if (t.code !== 0) return 'the command-line tests failed';
    return pagesDigest();
  },
  'src/report.mjs': pagesDigest,
  'src/shell.mjs': pagesDigest,
  'scripts/build-docs.mjs': pagesDigest,
  'scripts/build-try.mjs': pagesDigest,
  'scripts/markdown.mjs': pagesDigest,
  'corpus/checks.mjs': async () => {
    const t = await run(process.execPath, ['scripts/check-truth.mjs', '--require']);
    if (t.timedOut) return 'the truth check timed out';
    return t.ok ? 'truth re-derives' : 'truth does not re-derive';
  },
};

async function fingerprint() {
  const r = await run(process.execPath, ['src/cli.mjs', 'run', '--json']);
  // A run that never finished did not produce an answer, and must not be read
  // as having produced the baseline one.
  if (r.timedOut) return 'the run timed out';
  // run exits 1 on a disagreement, which is the normal state, so the exit code
  // says nothing here. The hash does.
  const hash = /"result_hash":\s*"([0-9a-f]{64})"/.exec(r.out)?.[1] ?? 'no hash';

  // The ground truth, re-derived from the stored bytes. corpus/checks.mjs is
  // where every fixture's answer comes from, and neither the run nor the
  // coverage figures re-derive it: the run compares readers against the stored
  // answer, so a mutation in a check could change how the answer is derived
  // while the stored answer, and therefore the whole run, stayed as it was.
  // This is the script that asks whether the two still agree, and it takes a
  // second and a half.
  const t = await run(process.execPath, ['scripts/check-truth.mjs', '--require']);
  if (t.timedOut) return 'the truth check timed out';
  const truth = t.ok ? 'truth re-derives' : 'truth does not re-derive';

  const c = await run(process.execPath, ['scripts/coverage.mjs']);
  if (c.timedOut) return 'coverage timed out';
  // The three lines coverage prints, which between them name every figure the
  // arm reader decides: arms reached, arms declared, unions touched.
  const counts = (c.out.match(/\b\d+ of \d+\b/g) ?? []).join(' ');
  return `${hash} ${truth} ${counts || 'no coverage'}`;
}

const baseline = await fingerprint();
if (!baseline || /timed out|no hash|no coverage|does not re-derive/.test(baseline)) {
  console.error(`cannot establish a baseline (${baseline}); fix the run before mutating`);
  process.exit(2);
}
console.log(`baseline ${baseline}`);

const files = targets.length ? targets : CORE;
// Read from the repository before anything is mutated, so the comparison at
// the end is against what was there at the start.
const untouched = new Map();
for (const rel of files) untouched.set(rel, await fs.readFile(path.join(source, rel), 'utf8'));

// src/verdict.mjs -> test/verdict.test.mjs, where that file exists.
const ownTest = new Map();
for (const rel of files) {
  const candidate = path.join('test', `${path.basename(rel, '.mjs')}.test.mjs`);
  try {
    await fs.access(path.join(root, candidate));
    ownTest.set(rel, candidate);
  } catch { /* the module has no test file of its own */ }
}

// What each file's quick oracle says before anything is mutated.
const quickBaseline = new Map();
for (const rel of files) {
  if (QUICK[rel]) quickBaseline.set(rel, await QUICK[rel]());
}

let all = [];
for (const rel of files) all = all.concat(await sites(rel));
// A stable order, so two runs mutate the same things in the same sequence and
// a survivor can be looked at again.
all.sort((a, b) => a.rel.localeCompare(b.rel) || a.line - b.line || a.col - b.col);
const picked = onlyLine === null ? all : all.filter((s) => s.line === onlyLine);
let chosen = picked.slice(0, limit === Infinity ? picked.length : limit);
if (sample !== null && sample > 0) {
  // N from each file, evenly spaced across that file, so every file named gets
  // a measurement of its own and the sample reaches the end of each as well as
  // the beginning. --limit takes the first N of everything, which on a run of
  // several files never reaches past the first of them.
  const spread = [];
  for (const rel of files) {
    const mine = chosen.filter((x) => x.rel === rel);
    if (mine.length <= sample) { spread.push(...mine); continue; }
    const step = mine.length / sample;
    for (let i = 0; i < sample; i += 1) spread.push(mine[Math.floor(i * step)]);
  }
  chosen = spread;
}

console.log(`${all.length} mutation sites in ${files.length} file(s)`
  + `${chosen.length === all.length ? '' : `, running ${chosen.length}`}\n`);

const survived = [];
const unparsed = [];
let killedByHash = 0;
let killedBySuite = 0;

for (const [i, site] of chosen.entries()) {
  const file = path.join(root, site.rel);
  const original = await fs.readFile(file, 'utf8');
  const mutated = mutate(original, site);
  if (mutated === null || mutated === original) continue;

  await fs.writeFile(file, mutated);
  try {
    // A mutation that does not parse tests nothing, so it is set aside rather
    // than counted as caught: counting it would flatter the result.
    // gofmt -e parses and reports syntax errors, which is the Go equivalent of
    // node --check: a mutation that does not parse tests nothing.
    const parses = site.rel.endsWith('.go')
      ? await run('gofmt', ['-e', file])
      : await run(process.execPath, ['--check', file]);
    if (!parses.ok) {
      unparsed.push(site);
      continue;
    }

    // The cheap question first, where there is one for this file.
    const quickOracle = QUICK[site.rel];
    if (quickOracle) {
      const quickNow = await quickOracle();
      if (quickNow !== quickBaseline.get(site.rel)) {
        killedByHash += 1;
        if (verbose) console.log(`  ${site.rel}:${site.line} caught quickly: ${quickNow}`);
        continue;
      }
    }

    const now = await fingerprint();
    if (verbose) {
      console.log(`  ${site.rel}:${site.line} ${site.from.trim()} -> ${site.to.trim()}`);
      console.log(`    ${now === baseline ? 'same' : 'differs'}: ${now}`);
    }
    if (now !== baseline) {
      killedByHash += 1;
      continue;
    }

    if (quick) {
      survived.push({ ...site, stage: 'fingerprint only' });
      continue;
    }

    // A module's own test file first, when it has one. It runs in about a
    // second where the suite takes nineteen, and for a mutation in the module
    // it covers it is the test most likely to be the one that notices. The
    // suite still runs for anything that gets past it, so nothing is skipped;
    // this only changes how long the run takes.
    const own = ownTest.get(site.rel);
    if (own) {
      const unit = await run(process.execPath, ['--test', own]);
      if (!unit.ok) {
        killedBySuite += 1;
        continue;
      }
    }

    const suite = await run('npm', ['test']);
    if (!suite.ok) {
      killedBySuite += 1;
      continue;
    }
    survived.push({ ...site, stage: 'fingerprint and suite' });
  } finally {
    await fs.writeFile(file, original);
    // Inside the finally, because every branch above reaches the next mutation
    // with a continue, and a continue inside a try skips whatever follows the
    // block. So this printed only for a mutation that survived every stage,
    // and a run where nothing survives prints nothing at all: forty-five
    // minutes of silence on a run of 251, with no way to tell it apart from a
    // run that had stopped.
    if ((i + 1) % 10 === 0) {
      console.log(`  ${i + 1} of ${chosen.length}: ${killedByHash + killedBySuite} caught, `
        + `${survived.length} not, ${unparsed.length} set aside`);
    }
  }
}

// The repository itself must be untouched: the whole point of the copy.
for (const rel of new Set(chosen.map((s) => s.rel))) {
  const here = await fs.readFile(path.join(source, rel), 'utf8');
  const kept = untouched.get(rel);
  if (here !== kept) {
    console.error(`\n${rel} in the repository changed during this run, which should be `
      + 'impossible; check it before trusting anything above');
    process.exit(2);
  }
}

const ran = killedByHash + killedBySuite + survived.length;

// What was measured, and when. The page that publishes these numbers carried
// no date at all, while this project promises on its front page that its
// measurements carry the time they were taken so they age visibly. The one
// measurement that is run on demand rather than by the release chain, and so
// is the likeliest of all of them to be stale, was the one with nothing to
// age against.
//
// Written per file and merged, so a run over one file dates that file and
// leaves the rest alone. The record is what the page is checked against.
{
  // Only a run that measured every site in its files says anything about
  // those files. A run narrowed by --line or --limit is a spot check, and
  // writing its totals here would date the file with a number that is not its
  // count.
  const whole = chosen.length === all.length;
  const sampled = !whole && sample !== null && onlyLine === null && limit === Infinity;
  if (!whole && !sampled) {
    console.log('\nnot recorded: this run was narrowed, so it does not date these files');
  } else {
    // Into the repository, not the copy. Everything else this script touches
    // lives in the throwaway tree and goes with it; the record is the one
    // thing that has to outlive the run.
    const at = path.join(source, 'corpus', 'mutation.json');
    let record = {
      note: 'Written by scripts/mutate.mjs. One entry per file, as it stood when that '
        + 'file was last measured, with a digest of the file it measured so a '
        + 'figure cannot outlive the code it describes. The page quotes these by group.',
      files: {},
    };
    // Absence is the first run; damage is not. This record accumulates sixty
    // files' measurements over weeks, and a file that would not parse was
    // silently replaced by a record holding only the file just measured. A run
    // over one file printed "recorded in corpus/mutation.json", exited 0, and
    // left fifty-nine measurements gone with no mention that the previous
    // record could not be read.
    try {
      record = { ...record, ...JSON.parse(await fs.readFile(at, 'utf8')) };
    } catch (e) {
      if (e?.code !== 'ENOENT') {
        console.error(`\ncorpus/mutation.json is present but could not be read: ${e.message}`);
        console.error('');
        console.error('It holds every file measured so far, and writing this run over it would');
        console.error('replace all of them with the one just measured. Nothing was written.');
        console.error('Restore the file (git checkout corpus/mutation.json) and run this again.');
        process.exit(2);
      }
    }
    const when = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    const { createHash } = await import('node:crypto');
    for (const rel of files) {
      const mine = (sampled ? chosen : all).filter((x) => x.rel === rel);
      const out = unparsed.filter((x) => x.rel === rel).length;
      // A digest of the file this figure was taken from. The date alone says
      // when the measurement happened and not what it measured, so a figure
      // taken before a rewrite went on being published beside the rewritten
      // file as though it still described it. With the digest here, anything
      // reading this record can tell whether the file has moved since, which
      // is the difference between a measurement and a souvenir.
      record.files[rel] = {
        sites: all.filter((x) => x.rel === rel).length,
        ...(sampled ? { sampled: mine.length } : {}),
        run: mine.length - out,
        set_aside: out,
        unnoticed: survived.filter((x) => x.rel === rel).length,
        of_file: createHash('sha256')
          .update(await fs.readFile(path.join(source, rel)))
          .digest('hex')
          .slice(0, 16),
        measured_at: when,
      };
    }
    record.measured_at = when;
    await fs.writeFile(at, `${JSON.stringify(record, null, 2)}\n`);
    console.log(`\nrecorded in corpus/mutation.json (${when})`);
  }
}

console.log(`\n${ran} mutations run`);
console.log(`  ${killedByHash} changed the run or the coverage`);
if (!quick) console.log(`  ${killedBySuite} were caught by the suite`);
console.log(`  ${survived.length} were not noticed`);
if (unparsed.length) console.log(`  ${unparsed.length} did not parse and were set aside`);

if (survived.length) {
  console.log('\nLines nothing is holding:');
  for (const s of survived) {
    console.log(`  ${s.rel}:${s.line}  ${s.from.trim()} -> ${s.to.trim()}  (${s.stage})`);
  }
  console.log('\nEach of these is a change to the measuring code that every check in this');
  console.log('repository passed over. Either the line does not matter, in which case it can');
  console.log('go, or nothing is testing it.');
}

// Reporting is the job; a survivor is a finding to read, not a build failure,
// because the honest number here is never zero and a gate at zero would be
// gamed by deleting mutation operators.
process.exit(0);
