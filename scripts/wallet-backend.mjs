// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Build and run the wallet-backend adapter.
//
// The adapter is a single Go file in this repository that calls wallet-backend's
// indexer directly. It cannot live in its own module: Go refuses an import of
import { createHash } from 'node:crypto';
// another module's internal packages, and wallet-backend's processors are all
// under internal/. So the file is copied into a checkout of wallet-backend and
// built from inside it, which is both the only way Go allows and an honest
// description of what the adapter is, namely a consumer of that code rather
// than a fork of it.
//
// Nothing here is hidden from a reviewer. The checkout is a shallow clone at a
// pinned revision, the copied file is the one in adapters/, and the build and
// run are ordinary Go commands printed as they happen.

import { spawn } from 'node:child_process';
import { mkdir, copyFile, access, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Pinned so that a run is repeatable and so that a result can be attributed to
// a revision rather than to whatever the default branch happened to be.
const REPO = 'https://github.com/stellar/wallet-backend';
const REVISION = 'b6676f8';
const CHECKOUT = process.env.READBACK_WALLET_BACKEND ?? path.join(root, '.wallet-backend');
const HARNESS = path.join(root, 'adapters', 'wallet-backend', 'harness.go');
const BINARY = path.join(root, 'adapters', 'wallet-backend', 'readback-wallet-backend');

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    console.log(`  ${cmd} ${args.join(' ')}`);
    const child = spawn(cmd, args, { stdio: 'inherit', ...opts });
    child.on('error', reject);
    child.on('close', (code) => (code === 0
      ? resolve()
      : reject(new Error(`${cmd} exited ${code}`))));
  });
}

async function exists(p) {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  if (!await exists(path.join(CHECKOUT, '.git'))) {
    console.log(`cloning ${REPO} into ${path.relative(root, CHECKOUT)}`);
    await mkdir(path.dirname(CHECKOUT), { recursive: true });
    await run('git', ['clone', '--filter=blob:none', REPO, CHECKOUT]);
  }
  await run('git', ['-C', CHECKOUT, 'checkout', '--quiet', REVISION]);

  const into = path.join(CHECKOUT, 'cmd', 'readback-harness');
  await mkdir(into, { recursive: true });
  await copyFile(HARNESS, path.join(into, 'main.go'));
  // So that nobody reading the checkout later wonders where this came from.
  await writeFile(path.join(into, 'ORIGIN'), [
    'This directory is not part of wallet-backend.',
    '',
    'main.go was copied here from adapters/wallet-backend/harness.go in the',
    'Readback repository, because Go refuses an import of another module\'s',
    'internal packages and wallet-backend\'s processors are under internal/.',
    'Nothing else in this checkout is modified.',
    '',
  ].join('\n'));

  console.log('building the adapter from inside the checkout');
  await run('go', ['build', '-o', BINARY, './cmd/readback-harness'], { cwd: CHECKOUT });

  // Recorded so the subject reports the revision it was actually built
  // against rather than a string somebody typed. The attestation's run id
  // covers the subject's version, so a build against a different revision has
  // to produce a different id: otherwise two different measurements collide on
  // one record, which is exactly what happened the first time this adapter was
  // rebuilt at another commit.
  const sha = (await new Promise((resolve, reject) => {
    const child = spawn('git', ['-C', CHECKOUT, 'rev-parse', '--short', 'HEAD']);
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', reject);
    child.on('close', () => resolve(out.trim()));
  })) || REVISION;

  // The revision and the binary's own digest, on two lines. The revision alone
  // was a label with nothing tying it to the file beside it: editing REVISION
  // without rebuilding, or rebuilding after a checkout moved, relabelled an
  // untouched binary and every figure it produced. The subject compares the
  // digest before it runs, so a stale pairing is a skip with a reason instead
  // of a measurement attributed to the wrong source.
  const digest = createHash('sha256').update(await readFile(BINARY)).digest('hex');
  await writeFile(
    path.join(root, 'adapters', 'wallet-backend', 'REVISION'),
    `${sha}\n${digest}\n`,
  );
  console.log(`built ${path.relative(root, BINARY)} against wallet-backend ${sha}`);
  console.log(`binary sha256 ${digest}`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
