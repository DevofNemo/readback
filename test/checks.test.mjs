// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The parts of the check scripts that planting a defect does not reach.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { blank, blankRunState } from '../scripts/lib/blank.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** A folder holding one of this project's scripts and nothing else of it. */
async function folderWith(t, script, files) {
  const at = await fs.mkdtemp(path.join(os.tmpdir(), 'readback-checks-'));
  t.after(() => fs.rm(at, { recursive: true, force: true }));
  for (const [rel, text] of Object.entries({
    [script]: await fs.readFile(path.join(root, script), 'utf8'), ...files,
  })) {
    await fs.mkdir(path.dirname(path.join(at, rel)), { recursive: true });
    await fs.writeFile(path.join(at, rel), text);
  }
  // Without the runner's own variables, a nested `node --test` reports to it.
  const { NODE_TEST_CONTEXT, NODE_OPTIONS, ...env } = process.env;
  return {
    at,
    run: (...args) => spawnSync(process.execPath, [path.join(at, script), ...args],
      { cwd: at, encoding: 'utf8', env }),
  };
}

const passing = "import { test } from 'node:test';\ntest('one', () => {});\ntest('two', () => {});\n";

test('the suite records its count, and a selection of it does not', async (t) => {
  const { at, run } = await folderWith(t, 'scripts/run-tests.mjs', { 'test/a.test.mjs': passing });
  const record = path.join(at, 'out', 'tests.json');

  assert.equal(run('--test-name-pattern=one').status, 0);
  await assert.rejects(fs.access(record), 'a selection was recorded as the whole suite');

  assert.equal(run().status, 0);
  const { tests, pass, fail } = JSON.parse(await fs.readFile(record, 'utf8'));
  assert.deepEqual({ tests, pass, fail }, { tests: 2, pass: 2, fail: 0 });
});

test('a failing suite fails the command', async (t) => {
  const { run } = await folderWith(t, 'scripts/run-tests.mjs', {
    'test/a.test.mjs': "import { test } from 'node:test';\ntest('one', () => { throw new Error('no'); });\n",
  });
  assert.notEqual(run().status, 0);
});

test('a page built on a later day differs only in its dates', async () => {
  const { buildReport } = await import('../src/report.mjs');
  const corpus = await (await import('../src/runner.mjs')).loadCorpus();
  const published = JSON.parse(await fs.readFile(path.join(root, 'docs', 'result.json'), 'utf8'));

  // With a finding against the live reader, whose text carries a date of its own.
  const accused = published.cells.find((c) => c.subject === 'horizon' && c.verdict === 'handled');
  const cells = published.cells.map((c) => (c === accused
    ? { ...c, verdict: 'wrong', severity: 'medium', expected: { x: '1' }, actual: { x: '2' } } : c));
  const disclosed = { ...corpus,
    disclosures: { ...corpus.disclosures, [`${accused.shape}/horizon`]: { status: 'reported' } } };

  const real = Date.now;
  const builtAfter = (hours) => {
    const now = Date.parse(published.finished) + hours * 3600_000;
    Date.now = () => now;
    try {
      return buildReport({ ...published, cells, started: new Date(now - 5000).toISOString(),
        finished: new Date(now).toISOString() }, disclosed).split('\n').map(blank);
    } finally { Date.now = real; }
  };

  const first = builtAfter(0);
  assert.ok(first.some((l) => /against a running service (?:on|at) <time>/.test(l)),
    'the finding against the live reader is not on the page, so its date is not tested');
  // Either side of the hour, the two days and the month at which ages reword.
  for (const hours of [3, 72, 24 * 40]) assert.deepEqual(builtAfter(hours), first);
});

test('a claim that moved is not taken for a date or for the run', () => {
  assert.notEqual(blank('submitted on 2026-12-14'), blank('submitted on 2026-12-15'));
  assert.notEqual(blank('54 shapes'), blank('55 shapes'));
  assert.equal(blankRunState('<p>54 shapes</p>'), '<p>54 shapes</p>');
});

test('a mutation figure that does not say how it was caught is not current', async (t) => {
  const digest = createHash('sha256').update('x\n').digest('hex').slice(0, 16);
  const entry = { sites: 1, run: 1, set_aside: 0, unnoticed: 0, of_file: digest };
  const { at, run } = await folderWith(t, 'scripts/check-mutation-record.mjs', {
    'src/a.mjs': 'x\n',
    'corpus/mutation.json': JSON.stringify({ files: { 'src/a.mjs': entry } }),
    'corpus/mutation-groups.json': JSON.stringify({ groups: [{ files: ['src/a.mjs'] }] }),
  });
  assert.equal(run('--require').status, 2);

  await fs.writeFile(path.join(at, 'corpus/mutation.json'),
    JSON.stringify({ files: { 'src/a.mjs': { ...entry, caught_by: { tests: 1 } } } }));
  assert.equal(run('--require').status, 0);
});
