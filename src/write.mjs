// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Replacing a file whole or not at all.
//
// Writing in place empties the file first, so a full disk or an interrupt
// leaves it cut. The new text goes beside the old file and is renamed over it,
// which either happens or does not.

import fs from 'node:fs/promises';
import { renameSync, rmSync, writeFileSync } from 'node:fs';

const stagedName = (file) => `${file}.${process.pid}.tmp`;

/** Write `contents` to `file`, leaving the old file untouched on any failure. */
export async function writeWhole(file, contents) {
  const staged = stagedName(file);
  try {
    await fs.writeFile(staged, contents);
    await fs.rename(staged, file);
  } catch (e) {
    await fs.rm(staged, { force: true }).catch(() => {});
    throw e;
  }
}

/** The same for a signal handler, which cannot wait. */
export function writeWholeSync(file, contents) {
  const staged = stagedName(file);
  try {
    writeFileSync(staged, contents);
    renameSync(staged, file);
  } catch (e) {
    try { rmSync(staged, { force: true }); } catch { /* the first failure is the one to report */ }
    throw e;
  }
}

/** A document in the form every committed JSON file here has. */
export const writeJson = (file, doc) => writeWhole(file, `${JSON.stringify(doc, null, 2)}\n`);
