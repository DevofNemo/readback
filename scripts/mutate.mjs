#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Does anything here notice when the measurement is wrong?
//
// This changes one operator or one literal in a source file, asks the checks
// and the tests whether anything is different, and records how the change was
// caught. A mutation nothing notices is a line nothing is holding, so survivors
// are reported as a path and a line rather than as a score.
//
// Each mutation goes through three stages and stops at the first that notices:
//
//   oracle    the cheapest question for that file: its own guards, the pages it
//             builds, the linter's findings
//   measures  the run's result hash, the re-derived ground truth, the coverage
//   tests     the test suite, one file at a time, nearest to the change first
//
// Every stage has to pass on unmodified code first, and give the same answer
// twice where its answer is a digest, or a failure of it would say nothing. A
// stage that never opens the mutated file is skipped, because it cannot notice.
//
//   node scripts/mutate.mjs                    the measuring core
//   node scripts/mutate.mjs src/verdict.mjs    one file
//   node scripts/mutate.mjs --all --sample 8   every measured file, 8 sites each
//   node scripts/mutate.mjs --all --jobs 2     two files at a time
//   node scripts/mutate.mjs --all --again      measure finished files again too
//   --limit N, --line N, --quick               spot checks, never recorded
//
// Each file is recorded in corpus/mutation.json as it finishes. Started again,
// --all skips the files whose record still describes the file, the tests and
// the sample asked for, so an interrupted run carries on where it stopped.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import { blank } from './lib/blank.mjs';
import { copyTree } from './lib/copy-tree.mjs';
import { startHorizonCache } from './lib/horizon-cache.mjs';
import { runGroup, stopEverything } from './lib/run-group.mjs';

const exec = promisify(execFile);
const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RECORD = path.join(source, 'corpus', 'mutation.json');

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log(`Usage: node scripts/mutate.mjs [--all | FILE...] [options]

Changes one operator at a time in a copy of the repository and reports what
nothing noticed. With no file it measures the core.

  --all         every file the record covers
  --sample N    at most N mutations of each file, spread over it
  --jobs N      how many copies to work in at once
  --again       measure files that already have a current entry
  --line N      only the mutations on one line
  --limit N     stop after N mutations
  --quick       leave the test suite out
  --verbose     say how each mutation was caught
`);
  process.exit(0);
}
const VALUED = ['--limit', '--line', '--sample', '--jobs'];
const valueOf = (name) => {
  const at = args.indexOf(name);
  if (at === -1) return null;
  const n = Number(args[at + 1]);
  if (!Number.isInteger(n) || n < 1) {
    console.error(`${name} needs a whole number above zero`);
    process.exit(2);
  }
  return n;
};
const limit = valueOf('--limit');
const onlyLine = valueOf('--line');
// Spread evenly over the file. A sample is recorded, and recorded as a sample.
const sample = valueOf('--sample');
const jobs = valueOf('--jobs') ?? 1;
const everyFile = args.includes('--all');
const again = args.includes('--again');
const quick = args.includes('--quick');
const verbose = args.includes('--verbose');
const targets = args.filter((a, i) => !a.startsWith('--') && !VALUED.includes(args[i - 1]));

// Where a wrong answer would come from, and what is measured when no file is named.
const CORE = ['src/verdict.mjs', 'src/runner.mjs', 'src/arms.mjs', 'corpus/checks.mjs'];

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

async function sites(rel, text) {
  const found = [];
  const swaps = rel.endsWith('.go') ? GO_SWAPS : SWAPS;
  for (const [n, line] of text.split('\n').entries()) {
    if (!isCode(line)) continue;
    for (const [from, to] of swaps) {
      let at = line.indexOf(from);
      while (at !== -1) {
        found.push({ rel, line: n + 1, col: at, from, to });
        at = line.indexOf(from, at + 1);
      }
    }
  }
  // A stable order, so two runs mutate the same things and a survivor can be
  // looked at again.
  return found.sort((a, b) => a.line - b.line || a.col - b.col);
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

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex').slice(0, 16);

// ---- the copies -------------------------------------------------------------

// Everything runs in copies, never in the repository: a run that is killed must
// not leave a broken operator in src/.
const copies = [];
const cleanUp = () => {
  // rmSync, not the promise API: an exit handler gets no await.
  for (const at of copies) {
    try { rmSync(at, { recursive: true, force: true }); } catch { /* going anyway */ }
  }
};
process.on('exit', cleanUp);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => { stopEverything(); cleanUp(); process.exit(130); });
}

const horizon = await startHorizonCache();

const goldens = process.env.READBACK_CORE_GOLDENS
  ?? path.join(source, '..', 'stellar-core', 'test-lcm-current');

const BASE_ENV = {
  // Named from here, because a copy has no neighbours.
  ...(existsSync(goldens) ? { READBACK_CORE_GOLDENS: goldens } : {}),
  READBACK_HORIZON: horizon.url,
  // The test that compares each measured file with its recorded digest stands
  // aside: it fails on any edit, a comment included.
  READBACK_MUTATING: '1',
  READBACK_REQUIRE_BUILD: '1',
  READBACK_REQUIRE_BROWSER: '1',
};

/** Run a command in a copy. */
const run = (root, cmd, argv, { env = {}, ...opts } = {}) => runGroup(cmd, argv,
  { cwd: root, ...opts, env: { ...BASE_ENV, TMPDIR: `${root}-tmp`, ...env } });

const node = (root, argv, opts) => run(root, process.execPath, argv, opts);

/**
 * Put a copy back to the state it was measured in.
 *
 * A mutated report writes other pages and a killed test can leave a file it was
 * rewriting, and either would be read by the next mutation as its own doing.
 */
async function reset(copy) {
  await exec('git', ['reset', '-q', '--hard', copy.clean], { cwd: copy.root });
  await exec('git', ['clean', '-fdq'], { cwd: copy.root });
}

async function makeCopy(from) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'readback-mutate-'));
  // A test that is stopped at its first failure never clears its own folders, so
  // each copy has a temporary folder that goes with it.
  copies.push(root, `${root}-tmp`);
  await fs.mkdir(`${root}-tmp`);
  await copyTree(from, root, { modules: path.join(source, 'node_modules') });
  return { root };
}

/** Commit the copy as it stands, out/ included, so `reset` has a state to return to. */
async function settleCopy(copy) {
  const git = (...argv) => exec('git', argv, { cwd: copy.root, maxBuffer: 64 * 1024 * 1024 });
  await git('add', '-A');
  await git('add', '-f', 'out');
  await git('-c', 'user.name=readback', '-c', 'user.email=mutate@readback.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '--allow-empty',
    '-m', 'the tree as it is measured');
  copy.clean = (await git('rev-parse', 'HEAD')).stdout.trim();
}

// ---- what can be asked ------------------------------------------------------
//
// An oracle returns one line. It starts with "ok" when the thing it asks about
// is in order, and unmodified code has to give such a line.

/** The published pages, as a digest without the parts that move on their own. */
const pages = async (root, timeout) => {
  for (const argv of [['src/cli.mjs', 'report'], ['scripts/build-docs.mjs']]) {
    const built = await node(root, argv, { timeout });
    if (built.timedOut) return `${argv[0]} timed out`;
    if (!built.ok) return `${argv[0]} failed`;
  }
  const h = createHash('sha256');
  const dir = path.join(root, 'docs');
  for (const name of (await fs.readdir(dir)).filter((f) => f.endsWith('.html')).sort()) {
    h.update(name).update(blank(await fs.readFile(path.join(dir, name), 'utf8')));
  }
  return `ok pages ${h.digest('hex').slice(0, 20)}`;
};

/**
 * The linter: its own tests, and what it reports on real code.
 *
 * Findings are compared by file, line and check. A mutation that loses one and
 * invents another keeps the count and is not the same linter.
 */
const linter = async (root, timeout) => {
  const cwd = path.join(root, 'linter');
  const bin = path.join(root, 'out', 'readback-lint-mutated');
  if (!(await run(root, 'go', ['build', '-o', bin, '.'], { cwd, timeout })).ok) {
    return 'the linter does not build';
  }
  if (!(await run(root, 'go', ['test', './...'], { cwd, timeout })).ok) return 'its tests fail';
  const ran = await run(root, bin, ['--json', '.wallet-backend'], { timeout });
  if (ran.timedOut) return 'the linter timed out';
  try {
    const found = (JSON.parse(ran.out).findings ?? [])
      .map((f) => `${f.file}:${f.line}:${f.check}`).sort();
    return `ok ${found.length} findings ${digest(found.join('|'))}`;
  } catch {
    return 'the linter did not report';
  }
};

/** A check, asked whether every defect planted for it is still caught. */
const guards = (script) => {
  const ask = async (root, timeout) => {
    const r = await node(root, ['scripts/check-guards.mjs', '--for', script],
      { timeout, env: { READBACK_GUARDS_NESTED: '1' } });
    if (r.timedOut) return 'the guards timed out';
    return r.ok ? 'ok every guard fired' : 'a guard did not fire';
  };
  // A yes or a no, so there is no digest to ask for twice.
  ask.once = true;
  return ask;
};

const sightings = async (root, timeout) => {
  const r = await node(root, ['sightings/run.mjs'], { timeout });
  if (!r.ok) return 'the sightings do not hold';
  return `ok ${digest(r.out.split('\n').filter((l) => /reproduce|hold|fixed/i.test(l)).join('\n'))}`;
};

/** The reading half of the attestation. The writing half would spend a transaction. */
const attestation = async (root, timeout) => {
  const read = await node(root, ['generate/attest.mjs', '--verify'], { timeout });
  const names = await node(root, ['scripts/check-attestation.mjs', '--require'], { timeout });
  return read.ok && names.ok ? 'ok the ledger holds this run' : 'the ledger and this run disagree';
};
attestation.once = true;

/** `go build` never compiles wasm.go, so it is asked through the browser. */
const browserLinter = async (root, timeout) => {
  const built = await node(root, ['scripts/build-try.mjs'], { timeout });
  if (!built.ok) return 'the browser build failed';
  const agreed = await node(root, ['scripts/check-browser.mjs'], { timeout });
  return agreed.ok ? 'ok the browser and the command line agree' : 'they disagree';
};
browserLinter.once = true;

const guarded = (await exec(process.execPath, ['scripts/check-guards.mjs', '--scripts'],
  { cwd: source })).stdout.split('\n').filter((f) => f.endsWith('.mjs'));

const ORACLES = {
  ...Object.fromEntries(guarded.map((script) => [script, guards(script)])),
  'scripts/lib/blank.mjs': guards('scripts/check-built.mjs'),
  'scripts/lib/browser.mjs': guards('scripts/check-interactions.mjs'),
  'sightings/index.mjs': sightings,
  'sightings/run.mjs': sightings,
  'generate/attest.mjs': attestation,
  'linter/wasm.go': browserLinter,
  'linter/checks.go': linter,
  'linter/main.go': linter,
  'linter/sarif.go': linter,
  'src/cli.mjs': pages,
  'src/report.mjs': pages,
  'src/shell.mjs': pages,
  'scripts/build-docs.mjs': pages,
  'scripts/build-try.mjs': pages,
  'scripts/markdown.mjs': pages,
};

const MEASURES = {
  // `run` exits 1 on a disagreement, so the hash is the answer and not the code.
  'the run': async (root, timeout) => {
    const r = await node(root, ['src/cli.mjs', 'run', '--json'], { timeout });
    if (r.timedOut) return 'the run timed out';
    const hash = /"result_hash":\s*"([0-9a-f]{64})"/.exec(r.out)?.[1];
    return hash ? `ok ${hash}` : 'the run printed no hash';
  },
  // The run compares readers with the stored answers and never re-derives one.
  'the ground truth': async (root, timeout) => {
    const r = await node(root, ['scripts/check-truth.mjs', '--require'], { timeout });
    return r.ok ? 'ok it re-derives' : 'it does not re-derive';
  },
  'the coverage': async (root, timeout) => {
    const r = await node(root, ['scripts/coverage.mjs'], { timeout });
    const counts = (r.out.match(/\b\d+ of \d+\b/g) ?? []).join(' ');
    return r.ok && counts ? `ok ${counts}` : 'no coverage was counted';
  },
};

const TEST_FAILED = /^not ok \d+ - .*$/m;
const runTests = (root, file, timeout) => node(root,
  ['--test', '--test-reporter=tap', file], { timeout, failsOn: TEST_FAILED });

// ---- the baseline -----------------------------------------------------------

/** Run one stage on unmodified code and keep which files it opened. */
async function observe(root, stage) {
  const into = await fs.mkdtemp(path.join(`${root}-tmp`, 'seen-'));
  const before = { ...BASE_ENV };
  BASE_ENV.READBACK_TOUCHED = into;
  BASE_ENV.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} --import `
    + pathToFileURL(path.join(source, 'scripts', 'lib', 'touched.mjs')).href;
  try {
    const answer = await stage();
    const opened = new Set();
    for (const f of await fs.readdir(into)) {
      for (const at of (await fs.readFile(path.join(into, f), 'utf8')).split('\n')) {
        // By suffix, so a test that works in a copy of its own is counted too.
        if (at) opened.add(at.startsWith(`${root}/`) ? at.slice(root.length + 1) : at);
      }
    }
    return { answer, opened: [...opened] };
  } finally {
    for (const k of Object.keys(BASE_ENV)) if (!(k in before)) delete BASE_ENV[k];
    await fs.rm(into, { recursive: true, force: true });
  }
}

// What Go itself reads is not seen, so a stage that starts it counts as opening
// every Go file.
const opens = (stage, rel) => stage.opened.some((at) => at === rel || at.endsWith(`/${rel}`)
  || (rel.endsWith('.go') && at === 'started:go'));

// Time enough that a loaded machine does not turn an unnoticed mutation into a
// caught one. A hang is still a change, and is counted apart from the others.
const patience = (ms) => Math.max(60_000, ms * 6);

const stop = (...lines) => { for (const l of lines) console.error(l); process.exit(2); };

async function baseline(root) {
  for (const argv of [['sightings/run.mjs'], ['src/cli.mjs', 'report'],
    ['scripts/coverage.mjs'], ['scripts/build-docs.mjs']]) {
    const r = await node(root, argv);
    if (!r.ok) stop(`${argv.join(' ')} fails on unmodified code, so nothing was measured`, r.out.slice(-600));
  }
  await exec('git', ['config', 'gc.auto', '0'], { cwd: root });

  const measures = [];
  for (const [name, ask] of Object.entries(MEASURES)) {
    const began = Date.now();
    const answer = await ask(root);
    const ms = Date.now() - began;
    const seen = await observe(root, () => ask(root));
    if (!answer.startsWith('ok') || seen.answer !== answer) {
      stop(`${name} is not steady on unmodified code: "${answer}", then "${seen.answer}"`,
        'Nothing was measured.');
    }
    measures.push({ name, ask, answer, ms, opened: seen.opened });
  }
  measures.sort((a, b) => a.ms - b.ms);

  const tests = [];
  if (!quick) {
    const files = (await fs.readdir(path.join(root, 'test'))).filter((f) => f.endsWith('.test.mjs'));
    const failing = [];
    for (const f of files.sort()) {
      const file = path.join('test', f);
      const { answer, opened } = await observe(root, () => runTests(root, file, 600_000));
      if (!answer.ok) failing.push(`  ${file}: ${answer.failed ?? (answer.timedOut ? 'timed out' : 'failed')}`);
      tests.push({ file, ms: answer.ms, opened });
    }
    if (failing.length) {
      stop('the test suite does not pass on unmodified code in the copy, so a failure of it',
        'would say nothing about a mutation. Nothing was measured.', ...failing);
    }
  }
  return { measures, tests };
}

// ---- one file ---------------------------------------------------------------

async function measure(copy, rel, plain, log) {
  const file = path.join(copy.root, rel);
  const original = await fs.readFile(file, 'utf8');
  const all = await sites(rel, original);
  let chosen = onlyLine === null ? all : all.filter((s) => s.line === onlyLine);
  if (limit !== null) chosen = chosen.slice(0, limit);
  if (sample !== null && chosen.length > sample) {
    const step = chosen.length / sample;
    chosen = Array.from({ length: sample }, (_, i) => chosen[Math.floor(i * step)]);
  }

  let oracle = null;
  if (ORACLES[rel] && chosen.length) {
    const ask = ORACLES[rel];
    const began = Date.now();
    const answer = await ask(copy.root);
    const ms = Date.now() - began;
    await reset(copy);
    const twice = ask.once ? answer : await ask(copy.root);
    await reset(copy);
    if (!answer.startsWith('ok') || twice !== answer) {
      throw new Error(`its oracle is not steady on unmodified code: "${answer}", then "${twice}"`);
    }
    oracle = { ask, answer, ms };
  }

  const measures = plain.measures.filter((m) => opens(m, rel));
  // Its own test file, then the ones that open it, each group quickest first.
  const own = path.join('test', `${path.basename(rel).replace(/\.\w+$/, '')}.test.mjs`);
  const tests = plain.tests.filter((t) => opens(t, rel))
    .sort((a, b) => (b.file === own) - (a.file === own) || a.ms - b.ms);

  const caught = { oracle: 0, measures: 0, tests: 0, timeout: 0 };
  const survivors = [];
  let setAside = 0;

  const notices = async () => {
    if (oracle) {
      const now = await oracle.ask(copy.root, patience(oracle.ms));
      if (now !== oracle.answer) return [/timed out/.test(now) ? 'timeout' : 'oracle', now];
    }
    for (const m of measures) {
      const now = await m.ask(copy.root, patience(m.ms));
      if (now !== m.answer) return [/timed out/.test(now) ? 'timeout' : 'measures', `${m.name}: ${now}`];
    }
    for (const t of tests) {
      const first = await runTests(copy.root, t.file, patience(t.ms));
      if (first.ok) continue;
      if (first.timedOut) return ['timeout', t.file];
      // Twice, because a test that failed under load once has caught nothing.
      const second = await runTests(copy.root, t.file, patience(t.ms));
      if (!second.ok) return [second.timedOut ? 'timeout' : 'tests', `${t.file}: ${second.failed ?? 'failed'}`];
    }
    return null;
  };

  for (const [i, site] of chosen.entries()) {
    const mutated = mutate(original, site);
    await fs.writeFile(file, mutated);
    // One that does not parse tests nothing, so it is set aside, not caught.
    const parses = rel.endsWith('.go')
      ? await run(copy.root, 'gofmt', ['-e', file])
      : await node(copy.root, ['--check', file]);
    if (!parses.ok) {
      setAside += 1;
    } else {
      const by = await notices();
      if (by) caught[by[0]] += 1;
      else survivors.push(site);
      if (verbose) {
        log(`  ${rel}:${site.line} ${site.from.trim()} -> ${site.to.trim()}  `
          + (by ? `${by[0]}: ${by[1]}` : 'NOT NOTICED'));
      }
    }
    await reset(copy);
    if ((i + 1) % 10 === 0) {
      log(`  ${rel}: ${i + 1} of ${chosen.length}, ${survivors.length} not noticed`);
    }
  }

  return {
    entry: {
      sites: all.length,
      ...(chosen.length < all.length ? { sampled: chosen.length } : {}),
      run: chosen.length - setAside,
      set_aside: setAside,
      caught_by: caught,
      unnoticed: survivors.length,
      ...(survivors.length ? {
        survivors: survivors.map((s) => `${s.line}:${s.col + 1} ${s.from.trim()} -> ${s.to.trim()}`),
      } : {}),
      of_file: digest(original),
      measured_with: instrument,
      measured_at: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
    },
  };
}

// ---- the record -------------------------------------------------------------

/**
 * What asked the questions: this script, the guards and the tests.
 *
 * A figure taken with other tests answers another question, so a run started
 * again repeats a file whose record was taken with a different set.
 */
async function instrumentDigest() {
  const parts = ['scripts/mutate.mjs', 'scripts/check-guards.mjs'];
  for (const dir of ['scripts/lib', 'test']) {
    const names = (await fs.readdir(path.join(source, dir))).filter((f) => f.endsWith('.mjs'));
    parts.push(...names.sort().map((f) => `${dir}/${f}`));
  }
  const h = createHash('sha256');
  for (const rel of parts) h.update(rel).update(await fs.readFile(path.join(source, rel)));
  return h.digest('hex').slice(0, 16);
}
const instrument = await instrumentDigest();

async function readRecord() {
  let text;
  try {
    text = await fs.readFile(RECORD, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    return { files: {} };
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    return stop(`corpus/mutation.json is present but could not be read: ${e.message}`,
      'It holds every file measured so far and writing over it would lose them.',
      'Restore it (git checkout corpus/mutation.json) and run this again.');
  }
}

// One write at a time, and through a rename, so a run that is killed leaves
// either the old record or the new one.
let writing = Promise.resolve();
const recordFile = (rel, entry) => {
  writing = writing.then(async () => {
    const record = await readRecord();
    record.note = 'Written by scripts/mutate.mjs. One entry per file, as it stood when it was last '
      + 'measured: how many mutations ran, which stage caught them, which were not noticed, and a '
      + 'digest of the file so a figure cannot outlive the code it describes.';
    record.files[rel] = entry;
    record.measured_at = entry.measured_at;
    await fs.writeFile(`${RECORD}.tmp`, `${JSON.stringify(record, null, 2)}\n`);
    await fs.rename(`${RECORD}.tmp`, RECORD);
  });
  return writing;
};

// ---- the run ----------------------------------------------------------------

let files = targets.length ? targets : CORE;
if (everyFile) {
  const { groups } = JSON.parse(
    await fs.readFile(path.join(source, 'corpus', 'mutation-groups.json'), 'utf8'));
  files = groups.flatMap((g) => g.files);
}

const original = new Map();
for (const rel of files) {
  try {
    original.set(rel, digest(await fs.readFile(path.join(source, rel))));
  } catch {
    stop(`there is no ${rel} here to measure`);
  }
}

if (everyFile && !again) {
  const { files: done } = await readRecord();
  const finished = files.filter((rel) => {
    const was = done[rel];
    return was?.of_file === original.get(rel) && was.measured_with === instrument
      && (was.sampled === undefined || was.sampled === sample);
  });
  files = files.filter((rel) => !finished.includes(rel));
  if (finished.length) console.log(`${finished.length} files are already measured as they stand`);
  if (!files.length) { console.log('nothing is left to measure'); process.exit(0); }
}

const first = await makeCopy(source);
console.log(`${files.length} file(s), ${jobs} at a time, in copies under ${os.tmpdir()}`);
console.log('asking every stage about unmodified code first');
const plain = await baseline(first.root);
await settleCopy(first);
const workers = [first];
while (workers.length < Math.min(jobs, files.length)) {
  // From the settled copy, so every worker starts from the same tree.
  const next = await makeCopy(first.root);
  next.clean = first.clean;
  workers.push(next);
}
console.log(`every stage passes (${plain.measures.length} measures, ${plain.tests.length} test files)\n`);

const spot = onlyLine !== null || limit !== null || quick;
const queue = [...files];
const results = new Map();
const refused = [];

await Promise.all(workers.map(async (copy) => {
  while (queue.length) {
    const rel = queue.shift();
    const began = Date.now();
    try {
      const { entry } = await measure(copy, rel, plain, (line) => console.log(line));
      const here = digest(await fs.readFile(path.join(source, rel)));
      if (here !== entry.of_file) throw new Error('it changed in the repository while it was measured');
      results.set(rel, entry);
      if (!spot) await recordFile(rel, entry);
      const by = Object.entries(entry.caught_by).filter(([, n]) => n).map(([k, n]) => `${n} by ${k}`);
      console.log(`${rel}: ${entry.run} of ${entry.sites} run, ${by.join(', ') || 'none caught'}, `
        + `${entry.unnoticed} not noticed (${Math.round((Date.now() - began) / 1000)} s, `
        + `${queue.length} files waiting)`);
    } catch (e) {
      refused.push(`${rel}: ${e.message}`);
      console.error(`${rel} was not measured: ${e.message}`);
      await reset(copy);
    }
  }
}));

const total = (key) => [...results.values()].reduce((n, e) => n + e[key], 0);
console.log(`\n${total('run')} mutations run in ${results.size} file(s), ${total('unnoticed')} not noticed, `
  + `${total('set_aside')} did not parse and were set aside`);
console.log(spot ? 'not recorded: a narrowed run does not date these files'
  : 'recorded in corpus/mutation.json');
for (const [rel, e] of results) for (const s of e.survivors ?? []) console.log(`  ${rel}:${s}`);

if (refused.length) {
  console.error(`\n${refused.length} file(s) could not be measured:`);
  for (const r of refused) console.error(`  ${r}`);
  process.exit(2);
}
// A survivor is a finding to read, not a build failure: a gate at zero would be
// passed by deleting mutation operators.
process.exit(0);
