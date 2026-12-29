// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
//
// A throwaway copy of this repository, for scripts that break it on purpose.
//
// .git comes along, because the licence test and the page check ask it what is
// tracked. Left out is what nothing here reads and what weighs most: rendered
// film, coverage profiles and the per-revision regression builds. The contract's
// build cache is linked where there is one, or every rebuild starts cold.

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const LEFT_OUT = [
  'node_modules', '.cold', 'contract/target',
  'film/frames', 'film/*.mp4', 'film/*.wav',
  'adapters/wallet-backend/readback-[0-9a-f]*',
];

export async function copyTree(from, to, { modules = path.join(from, 'node_modules') } = {}) {
  const ends = (child) => new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`tar exited ${code}`))));
  });
  const pack = spawn('tar', ['-C', from, ...LEFT_OUT.map((p) => `--exclude=./${p}`), '-cf', '-', '.'],
    { stdio: ['ignore', 'pipe', 'inherit'] });
  const unpack = spawn('tar', ['-C', to, '-xf', '-'], { stdio: ['pipe', 'inherit', 'inherit'] });
  pack.stdout.pipe(unpack.stdin);
  await Promise.all([ends(pack), ends(unpack)]);

  await fs.symlink(modules, path.join(to, 'node_modules'));
  const cache = await fs.realpath(path.join(from, 'contract', 'target')).catch(() => null);
  if (cache) await fs.symlink(cache, path.join(to, 'contract', 'target'));
  // The ignore rules name directories, and these are links.
  await fs.appendFile(path.join(to, '.git', 'info', 'exclude'), '\nnode_modules\ncontract/target\n')
    .catch(() => { /* not a clone, so there is nothing to keep clean */ });
}
