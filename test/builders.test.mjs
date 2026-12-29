// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The capture builders, as far as they can be checked without a network.
//
// These nine modules are the largest cold spot in the project: 1306 lines that
// ran when the corpus was captured and have not run since, because capturing
// needs a funded network and rewrites the fixtures. Nothing here can exercise
// what they do. What it can do is import them, which is enough to catch a
// module that no longer loads, an export that was renamed, a shape that left
// the corpus without its builder, and a builder whose id no longer matches the
// group it lives in. Before this file, the first person to find any of those
// would have been the next person to add a shape.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Every builder module in the repository, by its group letter. */
async function builderModules() {
  const dir = path.join(root, 'generate', 'shapes');
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.mjs')).sort();
  const loaded = [];
  for (const file of files) {
    const group = path.basename(file, '.mjs');
    // Imported for real rather than read as text: a module that throws on load
    // is exactly the failure this is here for, and reading it would not notice.
    const mod = await import(pathToFileURL(path.join(dir, file)).href);
    loaded.push({ group, file: `generate/shapes/${file}`, mod });
  }
  return loaded;
}

test('every builder module loads and exports the array the capture expects', async () => {
  const loaded = await builderModules();
  assert.ok(loaded.length >= 9, `found ${loaded.length} builder modules`);

  for (const { file, mod } of loaded) {
    assert.ok(Array.isArray(mod.default),
      `${file} has no default export, and the capture reads mod.default`);
    assert.ok(mod.default.length > 0, `${file} exports no builders`);

    for (const builder of mod.default) {
      assert.match(builder.id ?? '', /^[A-Z]\d+$/, `a builder in ${file} has no usable id`);
      assert.equal(typeof builder.name, 'string', `${builder.id} has no name`);
      assert.ok(builder.name.length > 0, `${builder.id} has an empty name`);
      assert.equal(typeof builder.build, 'function', `${builder.id} has no build()`);
    }
  }
});

test('the builders and the corpus name the same shapes', async () => {
  // The corpus is what the kit measures and the builders are what produced it.
  // They are two lists of the same thing kept in different files, and nothing
  // compared them: a shape could leave the corpus with its builder still here,
  // or arrive in the corpus with no builder to reproduce it, and the capture
  // skips a module it cannot find without a word.
  const loaded = await builderModules();
  const built = new Map();
  for (const { file, mod } of loaded) {
    for (const builder of mod.default) {
      assert.ok(!built.has(builder.id),
        `${builder.id} is built in both ${built.get(builder.id)} and ${file}`);
      built.set(builder.id, file);
    }
  }

  const corpus = JSON.parse(await fs.readFile(path.join(root, 'corpus/shapes.json'), 'utf8'));
  const inCorpus = new Set(corpus.shapes.map((s) => s.id));

  const orphans = [...built.keys()].filter((id) => !inCorpus.has(id)).sort();
  assert.deepEqual(orphans, [], 'these shapes have a builder and are not in the corpus');

  const unbuilt = [...inCorpus].filter((id) => !built.has(id)).sort();
  assert.deepEqual(unbuilt, [], 'these shapes are in the corpus and nothing here rebuilds them');
});

test('a builder outside its own group is named where it sits', async () => {
  // A1 belongs in a.mjs, and the capture reads every module and keys by id, so
  // a builder in the wrong file still works and nobody finds out. Two of them
  // are deliberately elsewhere: A2 and F7 need the contract machinery that
  // lives in g.mjs, and moving them would mean moving that with them. The rule
  // is therefore not that every builder sits under its own letter, but that one
  // which does not is named at the top of the file it is in, so somebody
  // searching f.mjs for F7 finds it by searching instead of by reading all nine.
  for (const { group, file, mod } of await builderModules()) {
    const text = await fs.readFile(path.join(root, file), 'utf8');
    const header = text.slice(0, text.indexOf('\nimport ') + 1);

    for (const builder of mod.default) {
      if (builder.id[0].toLowerCase() === group) continue;
      assert.match(header, new RegExp(`\\b${builder.id}\\b`),
        `${builder.id} is built in ${file}, which belongs to another group, `
        + 'and the top of that file does not say so');
    }
  }
});

test('every builder runs its own code as far as its first request', async () => {
  // The rehearsal, from the suite. generate/rehearse.mjs points the chain
  // helper at a closed port and calls every build(): each one fails, and what
  // matters is where. A builder that reaches its first call to friendbot or
  // Horizon has resolved its imports and run its own code up to that point. One
  // that fails earlier fails on something nobody would see until the next
  // capture, which is the thing this whole file exists to bring forward.
  //
  // It runs in a process of its own because the endpoints are read when the
  // chain helper is imported, and the tests above have already imported it.
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');

  const dead = 'https://127.0.0.1:9';
  const ran = await promisify(execFile)('node', ['generate/rehearse.mjs', '--json'], {
    cwd: root,
    maxBuffer: 16e6,
    env: {
      ...process.env,
      READBACK_CAPTURE_DRY: '1',
      READBACK_CAPTURE_HORIZON: dead,
      READBACK_CAPTURE_FRIENDBOT: dead,
    },
  }).catch((e) => e);

  const report = JSON.parse(ran.stdout);
  assert.equal(report.rehearsed, 54, `${report.rehearsed} builders were rehearsed`);
  assert.equal(report.fell_short, 0,
    `${report.fell_short} builders failed on their own code: ${report.results
      .filter((r) => r.reached === 'nothing')
      .map((r) => `${r.id} ${r.kind}: ${r.detail}`)
      .join('; ')}`);
  assert.equal(report.reached_the_network, 0,
    'a builder reached for a network this mode does not cover');
  assert.equal(report.without_a_hash, 0);

  // All of them, including the three that assemble their own authorization out
  // of a simulation: the stand-in answers those with an empty simulation of the
  // right shape, so they build an envelope with no authorization in it, which
  // is not the envelope the corpus holds and is every line of the builder that
  // decides what that envelope is.
  assert.equal(report.needs_a_host, 0,
    `${report.needs_a_host} builders need something this mode has not: ${report.results
      .filter((r) => r.reached === 'what this mode cannot reach')
      .map((r) => `${r.id} ${r.detail}`).join('; ')}`);
  assert.equal(report.ran_to_the_end, 54);

  // And the scripts that write to the corpus refuse while this mode is on,
  // which is what makes it safe to have in the suite and in the chain.
  for (const script of ['generate/build.mjs', 'generate/capture.mjs']) {
    const refused = await promisify(execFile)('node', [script], {
      cwd: root,
      env: { ...process.env, READBACK_CAPTURE_DRY: '1' },
    }).catch((e) => e);
    assert.equal(refused.code, 2, `${script} ran with the send-nothing mode on`);
    assert.match(`${refused.stderr}`, /never submitted/);
  }
});

test('the rehearsal refuses to run against a real network', async () => {
  // The safety that makes the test above acceptable to have in a suite. Without
  // the override it exits rather than calling anything, because a rehearsal
  // that submitted fifty-four transactions to testnet to prove the builders
  // still load would be a worse cure than the disease.
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');

  const env = { ...process.env };
  delete env.READBACK_CAPTURE_HORIZON;
  delete env.READBACK_CAPTURE_FRIENDBOT;

  delete env.READBACK_CAPTURE_DRY;

  const ran = await promisify(execFile)('node', ['generate/rehearse.mjs'], { cwd: root, env })
    .catch((e) => e);
  assert.equal(ran.code, 2, 'the rehearsal ran without the send-nothing mode');
  assert.match(`${ran.stderr}`, /send-nothing mode/);
});
