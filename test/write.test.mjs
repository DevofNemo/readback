// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// A write that fails must leave the file it was replacing as it was.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { writeJson, writeWhole, writeWholeSync } from '../src/write.mjs';

test('a file is replaced whole, and a failed write leaves nothing behind', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'readback-write-'));
  try {
    const file = path.join(dir, 'a.json');
    await writeJson(file, { a: 1 });
    assert.equal(await fs.readFile(file, 'utf8'), '{\n  "a": 1\n}\n');

    // The contents cannot be written, so the old text has to survive.
    await assert.rejects(writeWhole(file, { not: 'text' }));
    assert.throws(() => writeWholeSync(file, { not: 'text' }));
    // The rename cannot succeed, so the staged copy has to go.
    await fs.mkdir(path.join(dir, 'taken', 'inside'), { recursive: true });
    await assert.rejects(writeWhole(path.join(dir, 'taken'), 'x'));

    assert.equal(await fs.readFile(file, 'utf8'), '{\n  "a": 1\n}\n');
    assert.deepEqual((await fs.readdir(dir)).sort(), ['a.json', 'taken']);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
