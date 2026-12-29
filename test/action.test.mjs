// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The steps of action.yml that other people's pipelines run, run here.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const action = await fs.readFile(path.join(root, 'action.yml'), 'utf8');

/** The shell script of one named step. */
function script(name) {
  const step = action.split(/^ {4}- name: /m).find((s) => s.startsWith(`${name}\n`));
  assert.ok(step, `action.yml has no step named ${name}`);
  return step.split(/^ {6}run: \|\n/m)[1].replace(/^ {8}/gm, '');
}

const bash = (text, cwd, env) => new Promise((resolve) => {
  execFile('bash', ['-c', text], { cwd, env: { ...process.env, ...env } },
    (e, stdout, stderr) => resolve({ code: e ? e.code : 0, stdout, stderr }));
});

test('the action refuses a ref that is not a full commit', async () => {
  const text = script('Require a pinned commit');
  for (const [ref, code] of [['', 2], ['main', 2], ['v1.0.0', 2], ['a'.repeat(39), 2], ['a'.repeat(40), 0]]) {
    assert.equal((await bash(text, root, { READBACK_REF: ref })).code, code, `ref "${ref}"`);
  }
});

test('the action loads an adapter with its own imports, and a copy when it cannot', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'readback-action-'));
  try {
    const subjects = path.join(dir, '.readback', 'src', 'subjects');
    await fs.mkdir(subjects, { recursive: true });
    await fs.mkdir(path.join(dir, 'ci'));
    await fs.writeFile(path.join(dir, '.readback', 'src', 'inside.mjs'), 'export const from = "kit";\n');
    await fs.writeFile(path.join(dir, 'ci', 'own.mjs'), 'export const from = "yours";\n');
    await fs.writeFile(path.join(dir, 'ci', 'a.mjs'),
      'import { from } from "./own.mjs";\nexport default { id: "a", from };\n');
    await fs.writeFile(path.join(dir, 'ci', 'b.mjs'),
      'import { from } from "../inside.mjs";\nexport default { id: "b", from };\n');
    const env = { GITHUB_ENV: path.join(dir, 'env'), READBACK_SUBJECT: '' };
    const add = (adapter) => bash(script('Add your subject'), dir, { ...env, READBACK_ADAPTER: adapter });

    const yours = await add('ci/a.mjs');
    assert.equal(yours.code, 0, yours.stderr);
    assert.equal((await import(pathToFileURL(path.join(subjects, 'a.mjs')).href)).default.from, 'yours');

    const copied = await add('ci/b.mjs');
    assert.equal(copied.code, 0, copied.stderr);
    assert.match(copied.stderr, /a copy inside the kit is used/);
    assert.equal((await import(pathToFileURL(path.join(subjects, 'b.mjs')).href)).default.from, 'kit');

    assert.equal((await add('ci/none.mjs')).code, 2);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
