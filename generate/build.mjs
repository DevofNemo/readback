// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Building the corpus, rather than only verifying it.
//
//   node generate/build.mjs B2            one shape
//   node generate/build.mjs B             a group
//   node generate/build.mjs --all         everything there is a builder for
//
// Until now the repository could check the corpus and not produce it, and the
// limits page said so: the scripts that constructed the shapes were not here.
// This is where they live. Each builder creates accounts, funds them and
// submits the transactions that carry one shape, and hands back the hashes.
//
// A hash only reaches corpus/sources.json if capture can read the transaction
// back from the network, decode it canonically, and satisfy the shape's own
// check. A builder that produced the wrong thing therefore leaves the corpus
// exactly as it was, which matters more than it sounds: a fixture asserting a
// shape the bytes do not carry would make this kit accuse other people's
// software of a defect that is really ours.

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

// Nothing written from a transaction that was never submitted. The chain
// helper's send-nothing mode invents accounts, sequence numbers and answers,
// and a fixture built from any of that would be this kit inventing the ledger
// it claims to read. The rehearsal is the only thing that mode is for.
if (process.env.READBACK_CAPTURE_DRY === '1') {
  console.error('build: READBACK_CAPTURE_DRY is set, and nothing may be written'
    + ' from a transaction that was never submitted.');
  process.exit(2);
}

const exec = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const SOURCES = path.join(root, 'corpus', 'sources.json');

const GROUPS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'x'];

const args = process.argv.slice(2);
const all = args.includes('--all');
const wanted = args.filter((a) => !a.startsWith('-')).map((a) => a.toUpperCase());

if (!all && !wanted.length) {
  console.error('name shapes (B2), a group (B), or --all');
  process.exit(2);
}

/** Every builder this repository has, by shape id. */
const builders = {};
for (const group of GROUPS) {
  let mod;
  try {
    mod = await import(`./shapes/${group}.mjs`);
  } catch (e) {
    if (e.code === 'ERR_MODULE_NOT_FOUND') continue;
    throw e;
  }
  for (const builder of mod.default) builders[builder.id] = builder;
}

const ids = Object.keys(builders).sort();
const selected = all
  ? ids
  : ids.filter((id) => wanted.includes(id) || wanted.includes(id[0]));

if (!selected.length) {
  console.error(`no builder for ${wanted.join(', ')}.`);
  console.error(`builders exist for: ${ids.join(', ') || 'nothing yet'}`);
  process.exit(2);
}

console.log(`building ${selected.length} shape${selected.length === 1 ? '' : 's'}: `
  + `${selected.join(', ')}\n`);

const built = [];
const failed = [];

for (const id of selected) {
  const builder = builders[id];
  process.stdout.write(`${id}  ${builder.name}\n`);

  let hashes;
  try {
    hashes = await builder.build();
  } catch (e) {
    console.log(`    could not build: ${e.message}\n`);
    failed.push({ id, stage: 'build', why: e.message });
    continue;
  }
  for (const hash of hashes) console.log(`    ${hash}`);

  // The corpus is only changed once the new transaction has passed the shape's
  // own check, so a half-built shape never half-replaces a working one.
  const doc = JSON.parse(await fs.readFile(SOURCES, 'utf8'));
  const previous = doc.sources[id];
  doc.sources[id] = hashes;
  await fs.writeFile(SOURCES, `${JSON.stringify(doc, null, 2)}\n`);

  try {
    const { stdout } = await exec('node', [path.join(here, 'capture.mjs'), id, '--quiet'],
      { cwd: root, maxBuffer: 16 * 1024 * 1024 });
    const tail = stdout.trim().split('\n').pop() ?? '';
    console.log(`    captured: ${tail}\n`);
    built.push({ id, hashes });
  } catch (e) {
    const why = String(e.stdout || e.stderr || e.message).trim().split('\n').slice(-3).join(' ');
    console.log(`    capture refused it: ${why}\n`);
    const back = JSON.parse(await fs.readFile(SOURCES, 'utf8'));
    if (previous === undefined) delete back.sources[id];
    else back.sources[id] = previous;
    await fs.writeFile(SOURCES, `${JSON.stringify(back, null, 2)}\n`);
    failed.push({ id, stage: 'capture', why });
  }
}

console.log(`built and captured ${built.length} of ${selected.length}`);
if (failed.length) {
  console.log('\nnot built:');
  for (const f of failed) console.log(`  ${f.id}  ${f.stage}: ${f.why.slice(0, 160)}`);
  process.exit(1);
}
