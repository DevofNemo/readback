#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
//
// Whether the contract in this repository is the one on the ledger.
//
// The attestation rests on one promise about the contract: a run id can be
// recorded once and never overwritten. That promise was published while the
// contract's source was not, so a reader was asked to take on faith both that
// the code refuses a second write and that the code doing the refusing is the
// code being described. Neither could be checked from the repository.
//
// The source is published now, and this holds it to the deployment. It fetches
// the code the network actually serves for that contract and compares its hash
// with the one recorded beside the attestation. It also reads the deployed
// interface and checks that the two entry points and the two error codes the
// pages describe are the ones the contract declares.
//
// It needs the network and the Stellar CLI, so it reports and passes where
// either is missing, and fails with --require, which the release chain passes.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EVIDENCE, networkState } from '../generate/lib/evidence.mjs';

const run = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REQUIRED = process.argv.includes('--require');

const stop = (lines, ok) => {
  for (const line of lines) console.log(line);
  process.exit(ok || !REQUIRED ? 0 : 1);
};

const record = JSON.parse(await fs.readFile(path.join(root, 'corpus/attestation.json'), 'utf8'));
if (!record.code_hash) {
  stop(['the attestation record names no code hash, so there is nothing to hold it to'], false);
}

const network = record.network ?? 'testnet';
const id = record.contract;

// What the pages say the contract does. Named here rather than read from the
// prose, so this check fails when the contract changes under the prose, which
// is the direction that matters.
const DECLARES = [
  { what: 'a record entry point', find: /fn record\s*\(/ },
  { what: 'a get entry point', find: /fn get\s*\(/ },
  { what: 'the refusal to record a run id twice', find: /AlreadyRecorded\s*=\s*1\b/ },
  { what: 'a not-found error for an unrecorded run', find: /NotFound\s*=\s*2\b/ },
];

let wasm;
const at = path.join(os.tmpdir(), `readback-contract-${process.pid}.wasm`);
try {
  await run('stellar', ['contract', 'fetch', '--network', network, '--id', id, '--out-file', at],
    { timeout: 180_000 });
  wasm = await fs.readFile(at);
} catch (e) {
  await fs.rm(at, { force: true });
  // The CLI's last line is the reason; the first is only the command.
  const noCli = e.code === 'ENOENT' && String(e.syscall).startsWith('spawn');
  const why = noCli ? 'the Stellar CLI is not installed'
    : String(e.stderr || e.message).trim().split('\n').pop();
  const kept = await fs.readFile(path.join(root, EVIDENCE), 'utf8').then(JSON.parse).catch(() => null);
  const state = noCli ? 'unknown'
    : await networkState(kept, process.env.READBACK_HORIZON?.replace(/\/+$/, '') || undefined);
  stop([
    `the deployed contract could not be fetched: ${why}`,
    ...(state === 'reset'
      ? [`${network} has been reset since ledger ${kept.ledger}, so the contract is no longer on it.`,
        'contract/README.md says how to deploy it at the same address again.']
      : state === 'same'
        ? [`${network} is the network the contract was deployed on, and it does not serve it now.`]
        : ['This needs the Stellar CLI and a route to the network. Nothing is concluded.']),
  ], false);
}
await fs.rm(at, { force: true });

const problems = [];
const hash = createHash('sha256').update(wasm).digest('hex');
if (hash !== record.code_hash) {
  problems.push(`the deployed code hashes to ${hash}`);
  problems.push(`and this repository records   ${record.code_hash}`);
  problems.push('so the contract published here is not the contract on the ledger.');
}
if (record.code_bytes && wasm.length !== record.code_bytes) {
  problems.push(`the deployed code is ${wasm.length} bytes and the record says ${record.code_bytes}`);
}

let spec = '';
try {
  ({ stdout: spec } = await run('stellar',
    ['contract', 'info', 'interface', '--network', network, '--id', id],
    { timeout: 180_000, maxBuffer: 8 * 1024 * 1024 }));
} catch (e) {
  problems.push(`the deployed interface could not be read: ${String(e.message).split('\n')[0]}`);
}

if (spec) {
  for (const d of DECLARES) {
    if (!d.find.test(spec)) problems.push(`the deployed contract no longer declares ${d.what}`);
  }
}

// Rebuilding it closes the last link. The hash above says the deployed code is
// the code this repository records; building the source says the code this
// repository records is the source anyone can read. Without both, a reader is
// still trusting one step. The toolchain is not a dependency of this kit, so a
// clone without it gets the first link and a line saying so.
//
// A missing toolchain and a source that does not build are told apart by asking
// first whether the toolchain is there.
let rebuilt = null;
let buildRefused = null;
// rustup, because `rustc --print target-list` names every target rustc knows
// about and not the ones that are installed.
const haveToolchain = await run('stellar', ['version'], { timeout: 60_000 })
  .then(() => run('rustup', ['target', 'list', '--installed'],
    { timeout: 60_000, maxBuffer: 4 * 1024 * 1024 })
    .then((r) => String(r.stdout ?? r).split('\n').some((l) => l.trim() === 'wasm32v1-none'))
    .catch(() => false))
  .catch(() => false);

if (haveToolchain) {
  try {
    await run('stellar', ['contract', 'build'],
      { cwd: path.join(root, 'contract'), timeout: 900_000, maxBuffer: 16 * 1024 * 1024 });
    const built = path.join(root, 'contract/target/wasm32v1-none/release/attest.wasm');
    const bytes = await fs.readFile(built);
    rebuilt = createHash('sha256').update(bytes).digest('hex');
  } catch (e) {
    // The toolchain is here and the build still failed, so this is the source,
    // not the machine.
    buildRefused = String(e.stderr ?? e.message ?? e).trim().split('\n')
      .filter((l) => /error|cannot|failed/i.test(l)).slice(0, 4).join('\n    ')
      || String(e.message ?? e).slice(0, 200);
  }
}

if (buildRefused) {
  problems.push('the contract source in this repository does not build, on a machine that has');
  problems.push('the toolchain to build it:');
  problems.push(`    ${buildRefused}`);
  problems.push('so nothing here can show that the published source is what is on the ledger.');
}

if (rebuilt && rebuilt !== hash) {
  problems.push(`the source here builds to ${rebuilt}`);
  problems.push(`and the ledger serves       ${hash}`);
  // The toolchain, before the conclusion. A contract built on a different
  // compiler produces different bytes, and reporting that as "the published
  // source is not what produced the deployed contract" is true of the bytes and
  // wrong about the cause: it sends a reader to audit a source file when what
  // differs is rustc. corpus/attestation.json records the version the deployed
  // bytes were built with and nothing compared it until now.
  const recorded = String(record.built_with?.rust ?? '').trim();
  let local = '';
  try {
    local = (String((await run('rustc', ['--version'], { timeout: 60_000 })).stdout ?? '')
      .match(/\b(\d+\.\d+\.\d+)\b/) ?? [])[1] ?? '';
  } catch { /* reported as unknown below */ }
  if (recorded && local && recorded !== local) {
    problems.push('');
    problems.push(`This machine has rustc ${local} and the deployed bytes were built with `
      + `${recorded}, which is very likely the whole of the difference: the contract is built`);
    problems.push('reproducibly for one compiler, not across compilers. Build with that version');
    problems.push('before concluding anything about the source.');
  } else {
    problems.push('so the published source is not what produced the deployed contract.');
  }
}

if (problems.length) {
  stop([
    'the contract in this repository and the one on the ledger do not agree:',
    ...problems.map((p) => `  ${p}`),
    '',
    'Every published figure that names this contract rests on that agreement.',
  ], false);
}

console.log(`the deployed contract is the one published here `
  + `(${wasm.length} bytes, ${hash.slice(0, 16)}\u2026, on ${network})`);
// What the interface check establishes is that the entry points and the error
// codes are declared, which is what reading an interface can establish. It
// used to say the contract "refuses a run id it already holds", which is a
// claim about a code path, from a regex over `contract info interface` that
// only matched the declaration of AlreadyRecorded. The refusal is real and
// contract/src/lib.rs's own tests exercise it; this line was not the thing
// showing it.
console.log('it declares both entry points, and an AlreadyRecorded code for a run id it holds');
if (rebuilt) {
  console.log('and the source in contract/ rebuilds to those same bytes');
} else {
  // Without the rebuild nothing ties the published source to those bytes, so
  // --require does not accept it.
  stop(['the source was not rebuilt here: that needs rustup with the wasm32v1-none target'], false);
}
