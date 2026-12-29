// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The CI workflow has to be valid YAML with no duplicate keys.
//
// A duplicate key is the specific failure this exists for. The workflow gained
// a second `workflow_dispatch:` and GitHub refused the whole file: the run
// produced zero jobs and was titled with the file's path instead of its name,
// because the parser never reached `name:`. Nothing locally caught it, because
// the parser used to check it allowed duplicates and quietly kept the last
// one, which is exactly the leniency that let the file be pushed.
//
// So this is deliberately stricter than a parse. It walks the structure itself
// rather than handing the file to a library, refuses a repeated key at any
// level, and asserts the few things a run needs in order to exist at all.
//
// It is not a schema check. It will not catch a misspelled action input or a
// step that fails at runtime. It catches the class of mistake that makes a
// workflow silently do nothing, which is worse than failing, because a run
// that produces no jobs looks like a run that had nothing to do.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKFLOWS = path.join(root, '.github', 'workflows');

/** A workflow without its comments. A command named in one is not a command run. */
const readWorkflow = async (file) => (await fs.readFile(path.join(WORKFLOWS, file), 'utf8'))
  .split('\n').map((l) => l.replace(/(^|\s)#.*$/, '')).join('\n');

/**
 * Duplicate keys, by indentation.
 *
 * Written out rather than taken from a YAML library on purpose: every parser
 * available here allows duplicates and keeps the last, which is the behaviour
 * that hid the fault. Comments, blank lines, list items and block scalars are
 * skipped, and anything inside a block scalar is text rather than structure.
 */
function duplicateKeys(text) {
  const seen = new Map(); // indent -> Set of keys at that indent
  const found = [];
  let blockIndent = null;

  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) continue;

    const indent = line.length - line.trimStart().length;

    // Inside a block scalar (run: |), everything is content until the
    // indentation returns to the level that opened it.
    if (blockIndent !== null) {
      if (indent > blockIndent) continue;
      blockIndent = null;
    }

    const body = line.trim();
    if (body.startsWith('- ')) {
      // A list item starts a fresh scope for anything nested under it.
      for (const key of [...seen.keys()]) if (key > indent) seen.delete(key);
      continue;
    }

    const match = /^([A-Za-z_][\w.-]*)\s*:(.*)$/.exec(body);
    if (!match) continue;
    const [, key, rest] = match;

    if (/^\s*[|>]/.test(rest)) blockIndent = indent;

    // A key at this indent closes every deeper scope.
    for (const level of [...seen.keys()]) if (level > indent) seen.delete(level);

    if (!seen.has(indent)) seen.set(indent, new Set());
    const atLevel = seen.get(indent);
    if (atLevel.has(key)) found.push(`"${key}" repeats at line ${i + 1}`);
    atLevel.add(key);
  }
  return found;
}

test('every workflow parses and repeats no key', async () => {
  const files = (await fs.readdir(WORKFLOWS)).filter((f) => /\.ya?ml$/.test(f));
  assert.ok(files.length > 0, 'there are no workflow files');

  for (const file of files) {
    const text = await fs.readFile(path.join(WORKFLOWS, file), 'utf8');

    const dupes = duplicateKeys(text);
    assert.deepEqual(dupes, [], `${file} repeats a key, which GitHub refuses:\n  ${dupes.join('\n  ')}`);

    // The three things without which a run cannot exist. GitHub reports a file
    // that lacks them by path rather than by name, with no jobs, which reads
    // like success at a glance.
    assert.match(text, /^name:\s*\S+/m, `${file} has no name`);
    assert.match(text, /^on:/m, `${file} has no triggers`);
    assert.match(text, /^jobs:/m, `${file} defines no jobs`);
  }
});

test('the composite action repeats no key and pins what it uses', async () => {
  const text = await fs.readFile(path.join(root, 'action.yml'), 'utf8');
  assert.deepEqual(duplicateKeys(text), []);
  assert.match(text, /^runs:\n {2}using: composite/m);

  // A tag can be moved to other code after it was read; a commit cannot.
  const ci = await fs.readFile(path.join(WORKFLOWS, 'check.yml'), 'utf8');
  for (const [name, file] of [['action.yml', text], ['check.yml', ci]]) {
    const used = [...file.matchAll(/^\s*(?:- )?uses: (\S+)/gm)].map((m) => m[1]);
    assert.ok(used.length > 0, `${name} uses nothing`);
    const loose = used.filter((u) => u !== './' && !/@[0-9a-f]{40}$/.test(u));
    assert.deepEqual(loose, [], `${name} follows a tag or a branch`);
  }
});

test('no step in the workflow is switched off', async () => {
  const text = await readWorkflow('check.yml');
  assert.doesNotMatch(text, /continue-on-error/, 'a step that may fail checks nothing');

  // Two reasons not to run something: the decoder came from the cache, and the
  // public network is asked on a schedule.
  const allowed = new Set([
    "steps.decoder-cache.outputs.cache-hit != 'true'",
    "github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'",
  ]);
  const conditions = [...text.matchAll(/^\s*(?:- )?if:\s*(.+?)\s*$/gm)].map((m) => m[1]);
  assert.deepEqual(conditions.filter((c) => !allowed.has(c)), []);
});

test('one workflow runs on push, and it names the jobs the README relies on', async () => {
  const files = (await fs.readdir(WORKFLOWS)).filter((f) => /\.ya?ml$/.test(f));

  // Two workflows ran on every push for two days, written a day apart, each
  // re-running the other's tests and neither a superset of the other. One is
  // enough, and a second one appearing should be a decision rather than an
  // accident.
  const onPush = [];
  for (const file of files) {
    const text = await fs.readFile(path.join(WORKFLOWS, file), 'utf8');
    if (/^on:[\s\S]*?^\s{2}push:/m.test(text)) onPush.push(file);
  }
  assert.equal(
    onPush.length,
    1,
    `${onPush.length} workflows run on every push (${onPush.join(', ')}); `
    + 'two of them duplicated each other\'s work once already',
  );
});

/**
 * A job that needs the canonical decoder must install it.
 *
 * The goldens step was added to the decoders job, which builds the Rust and Go
 * readers and had never needed the stellar CLI, so it did not install it. The
 * step failed on the first run with "the canonical decoder is not installed",
 * which is the script reporting a missing tool correctly and CI going red for
 * a reason that had nothing to do with the goldens.
 *
 * Checked here rather than discovered there: the scripts that shell out to the
 * decoder are known, and so is the step that installs it.
 */
test('every job that runs a decoder-dependent script installs the decoder', async () => {
  const text = await readWorkflow('check.yml');

  // Scripts that cannot run without the stellar CLI on PATH. The list was
  // wrong in both directions when first written, from grepping for the word
  // "canonical" rather than for the call: check-roundtrip.mjs only mentions
  // the canonical decoder in a comment and actually spawns the Rust and Go
  // reader binaries, while generate/attest.mjs invokes the CLI through a
  // helper and did not match. Each entry below was confirmed at its call site.
  const needsDecoder = [
    'check-goldens.mjs',   // decodeFramedFile, spawns stellar
    'crosscheck/run.mjs',  // decodeStdin, spawns stellar
    'generate/attest.mjs', // run('stellar', ...)
    'check-truth.mjs',     // decodeStdin, spawns stellar once per stored blob
  ];

  // Split into jobs by indentation rather than by a regex over the whole file.
  // The first attempt at this used `$` without the multiline flag, so it
  // matched end-of-string, split nothing, and passed by looking at the file as
  // one blob in which some job installs the decoder. A test that passes while
  // the thing it guards is broken is worse than no test, so this walks lines.
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l === 'jobs:');
  assert.ok(start !== -1, 'the workflow declares no jobs');

  const jobs = new Map();
  let current = null;
  for (const line of lines.slice(start + 1)) {
    const header = /^ {2}([a-z][a-z0-9_-]*):\s*$/.exec(line);
    if (header) { current = header[1]; jobs.set(current, []); continue; }
    if (current) jobs.get(current).push(line);
  }
  assert.ok(jobs.size >= 2, `expected several jobs, found ${jobs.size}`);

  let checked = 0;
  for (const [name, body] of jobs) {
    const part = body.join('\n');
    const uses = needsDecoder.filter((s) => part.includes(s));
    if (!uses.length) continue;
    checked += 1;
    assert.ok(
      part.includes('stellar-cli'),
      `job "${name}" runs ${uses.join(', ')} but never installs the canonical decoder`,
    );
  }
  assert.ok(checked > 0, 'no job was found running a decoder-dependent script');
});

test('CI runs every check the release chain runs', async () => {
  // Five of them were missing, including the claim check, which reads every
  // number on every page and compares it against the file that measures it. So
  // this workflow could pass while the published figures disagreed with the
  // measurement, which is the one failure this project cannot have. The gap
  // was invisible because both lists are long and neither referred to the
  // other. Now one refers to the other.
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const chain = [...pkg.scripts.release.matchAll(/(?:scripts|sightings|crosscheck)\/[a-z-]+\.mjs/g)]
    .map((m) => m[0]);
  assert.ok(chain.length > 15, `only ${chain.length} scripts found in the release chain`);

  let ci = '';
  for (const file of (await fs.readdir(WORKFLOWS)).filter((f) => /\.ya?ml$/.test(f))) {
    ci += await readWorkflow(file);
  }

  const missing = [...new Set(chain)].filter((script) => !ci.includes(script));
  assert.deepEqual(missing, [],
    `the release chain runs these and CI does not: ${missing.join(', ')}`);

  // Run by node, and as strictly as the chain runs it. Without --require most
  // of these report what they could not check and pass.
  const steps = [...pkg.scripts.release.matchAll(/node ((?:scripts|sightings|crosscheck)\/[a-z-]+\.mjs)([^&)|]*)/g)];
  const lax = steps.filter(([, script, rest]) => {
    const runs = ci.split('\n').filter((l) => new RegExp(`(?:^|run:|&&|\\|)\\s*node ${script}\\b`).test(l));
    return !runs.length || (rest.includes('--require') && !runs.every((l) => l.includes('--require')));
  }).map(([step]) => step.trim());
  assert.deepEqual(lax, [], 'CI does not run these, or runs them without --require');

  // And in a job that runs on push. The first attempt at closing the gap above
  // put all five steps in the crosscheck job, which is gated on schedule and
  // workflow_dispatch, so they were present in the file, named in the diff,
  // and never ran once. Naming a check is not running it.
  const text = await readWorkflow('check.yml');
  const lines = text.split('\n');
  const jobs = new Map();
  let current = null;
  for (const [i, line] of lines.entries()) {
    const head = /^  ([a-z][a-z0-9-]*):\s*$/.exec(line);
    if (head && !/^\s+-/.test(lines[i - 1] ?? '')) {
      current = head[1];
      jobs.set(current, []);
    } else if (current) {
      jobs.get(current).push(line);
    }
  }
  const gated = (body) => body.some((l) => /^\s+if:.*(schedule|workflow_dispatch)/.test(l));
  const onPush = [...jobs].filter(([, body]) => !gated(body)).map(([, body]) => body.join('\n'));
  assert.ok(onPush.length >= 3, `only ${onPush.length} jobs appear to run on push`);

  // crosscheck/run.mjs asks the public network whether the published findings
  // still reproduce, which is a question about somebody else's live service
  // rather than about this commit. It runs on a schedule on purpose, and the
  // release chain runs it locally. Named here with its reason, so that another
  // step cannot acquire the same exemption by looking similar.
  const BY_SCHEDULE = new Set(['crosscheck/run.mjs']);
  const parked = [...new Set(chain)]
    .filter((script) => !BY_SCHEDULE.has(script))
    .filter((script) => !onPush.some((body) => body.includes(script)));
  assert.deepEqual(parked, [],
    `CI names these but only in a job that does not run on push: ${parked.join(', ')}`);
});

test('every gate in the release chain is set for the step it gates', async () => {
  // A variable written at the head of the chain reaches the first command and
  // nothing after it. READBACK_REQUIRE_BROWSER sat there, so the three steps
  // that read it ran ungated for the length of the project: with playwright
  // absent they printed that the browser run was skipped and passed. Two of
  // those files carry a comment saying the gate exists because CI had one and
  // the chain did not, which is the intent the wiring defeated.
  // READBACK_REQUIRE_BUILT was never set at all, so the check that the
  // published pages match their sources reported instead of failing in every
  // run of the chain.
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const chain = pkg.scripts.release;

  // Which files read which gate, read from the files rather than listed here.
  const readers = {};
  for (const dir of ['scripts', 'test']) {
    for (const name of await fs.readdir(path.join(root, dir))) {
      if (!name.endsWith('.mjs')) continue;
      const text = await fs.readFile(path.join(root, dir, name), 'utf8');
      for (const [, gate] of text.matchAll(/process\.env\.(READBACK_REQUIRE_[A-Z_]+)/g)) {
        (readers[gate] ??= new Set()).add(`${dir}/${name}`);
      }
      // The browser gate is read in the module the three page checks share.
      if (/import \{[^}]*BROWSER_REQUIRED/.test(text)) {
        (readers.READBACK_REQUIRE_BROWSER ??= new Set()).add(`${dir}/${name}`);
      }
    }
  }
  assert.ok(Object.keys(readers).length >= 3, 'found no gates to check');

  for (const [gate, files] of Object.entries(readers)) {
    for (const file of files) {
      // check-guards plants each gate deliberately; it is not a step they gate.
      if (file === 'scripts/check-guards.mjs') continue;

      const step = file.startsWith('test/') ? 'npm test' : `node ${file}`;
      if (!chain.includes(step)) continue;

      const at = chain.indexOf(step);
      const before = chain.slice(0, at);
      const set = before.slice(before.lastIndexOf('&&') + 2).trim();
      assert.ok(set.startsWith(`${gate}=1`),
        `the chain runs ${step}, which reads ${gate}, without setting it`
        + ` (the step is preceded by "${set}")`);
    }
  }
});

test('every check that can be required is required by the release chain', async () => {
  // The same shape as the gate above, in a different spelling. check-roundtrip
  // takes --require, which turns a decoder that was never built from a skip
  // into a failure. CI passed it and the chain did not, and the chain is the
  // run a maintainer makes before publishing. So the strictest run of the
  // project was the lenient one, and a clone with no readers built could reach
  // a green chain with the round-trip never measured.
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const chain = pkg.scripts.release;

  const takesRequire = [];
  for (const name of await fs.readdir(path.join(root, 'scripts'))) {
    if (!name.endsWith('.mjs')) continue;
    const text = await fs.readFile(path.join(root, 'scripts', name), 'utf8');
    // Two spellings in the tree: process.argv directly, and a parsed args
    // list. The first version of this test looked for one of them and missed
    // check-goldens, which happened to be required already.
    if (/\b(?:process\.argv|argv|args)\.includes\('--require'\)/.test(text)) {
      takesRequire.push(`scripts/${name}`);
    }
  }
  assert.ok(takesRequire.length >= 5, `found ${takesRequire.length} scripts taking --require`);

  for (const file of takesRequire) {
    if (!chain.includes(`node ${file}`)) continue;
    assert.ok(chain.includes(`node ${file} --require`),
      `the chain runs ${file} without --require, so what it checks is optional there`);
  }
});
