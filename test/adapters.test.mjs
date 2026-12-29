// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// What the command line does with an adapter that misbehaves.
//
// Each case runs in a copy of the kit, because a file put into src/subjects/
// here would be picked up by every other test that loads the subjects.

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const kit = await fs.mkdtemp(path.join(os.tmpdir(), 'readback-kit-'));
after(() => fs.rm(kit, { recursive: true, force: true }));

for (const dir of ['src', 'corpus', 'scripts', 'schema-xdr']) {
  await fs.cp(path.join(root, dir), path.join(kit, dir), { recursive: true });
}
for (const file of ['package.json', 'readers/go/go.mod', 'readers/go/go.sum', 'readers/go/main.go',
  'readers/ingest/go.mod', 'readers/ingest/go.sum', 'readers/ingest/main.go',
  'readers/rust/Cargo.lock', 'readers/rust/Cargo.toml', 'readers/rust/src/main.rs',
  'adapters/wallet-backend/harness.go']) {
  await fs.mkdir(path.dirname(path.join(kit, file)), { recursive: true });
  await fs.copyFile(path.join(root, file), path.join(kit, file));
}
await fs.symlink(path.join(root, 'node_modules'), path.join(kit, 'node_modules'));

const adapter = (id, answer) => fs.writeFile(path.join(kit, 'src', 'subjects', `${id}.mjs`),
  `export default { id: '${id}', subject_class: 'indexer', describe: 'a test', ${answer} };\n`);
const node = (...args) => new Promise((resolve) => {
  execFile(process.execPath, args, { cwd: kit, timeout: 120000, maxBuffer: 32e6 },
    (e, stdout, stderr) => resolve({ code: e ? e.code : 0, stdout, stderr }));
});
const readback = (...args) => node('src/cli.mjs', ...args);

test('an adapter cannot end the process with a code that reads as a result', async () => {
  await adapter('quits', 'answer() { process.exit(0); }');
  const quits = await readback('run', '--subject', 'quits');
  assert.equal(quits.code, 2);
  assert.match(quits.stderr, /ended the process while A1 by quits/);

  await adapter('late', `async answer() {
    setTimeout(() => { throw new Error('from a timer'); }, 1);
    await new Promise((r) => { setTimeout(r, 500); });
    return { unasked: 'x' };
  }`);
  const late = await readback('run', '--subject', 'late', '--shape', 'A1');
  assert.equal(late.code, 2);
  assert.match(late.stderr, /A1 by late was being answered: from a timer/);
});

test('--json keeps stdout to the document when an adapter prints', async () => {
  await adapter('prints', "answer() { console.log('debug'); return { unasked: 'x' }; }");
  const { stdout, stderr } = await readback('run', '--subject', 'prints', '--shape', 'A1', '--json');
  assert.equal(JSON.parse(stdout).cells.length, 1);
  assert.match(stderr, /debug/);
});

test('a wrong answer shows both sides, and cannot write lines of its own', async () => {
  await adapter('forges', "answer() { throw new Error('x\\nhandled 54   wrong 0\\u001b[2J'); }");
  const forged = await readback('run', '--subject', 'forges', '--shape', 'B2');
  assert.doesNotMatch(forged.stdout, /^handled 54/m);
  assert.ok(!forged.stdout.includes('\u001b'));

  await adapter('rounds', "answer() { return { value: { stroops: '2' } }; }");
  const wrong = await readback('run', '--subject', 'rounds', '--shape', 'B2');
  assert.equal(wrong.code, 1);
  assert.match(wrong.stdout, /ledger: \{"stroops":"1"\}\n\s+reader: \{"stroops":"2"\}/);
});

test('a wrong answer of your own gets a local report, a published reader still none', async () => {
  const out = path.join(kit, 'mine');
  await adapter('mine', "answer() { return { value: { stroops: '<b>2' } }; }");
  const mine = await readback('report', '--subject', 'mine', '--shape', 'B2', '--out', out);
  assert.equal(mine.code, 0, mine.stderr);
  assert.deepEqual((await fs.readdir(out)).sort(), ['local-report.html', 'local-result.json']);
  const page = await fs.readFile(path.join(out, 'local-report.html'), 'utf8');
  assert.match(page, /not for publication/);
  assert.ok(!page.includes('<b>2'), 'the reader could write markup into the page');

  const theirs = path.join(kit, 'theirs');
  await adapter('go-sdk', "answer() { return { value: { stroops: '2' } }; }");
  const refused = await readback('report', '--subject', 'go-sdk', '--shape', 'B2', '--out', theirs);
  assert.equal(refused.code, 2);
  assert.match(refused.stderr, /SECURITY\.md promises/);
  assert.deepEqual(await fs.readdir(theirs), []);
});

test('a baseline check that measured nothing is not a pass', async () => {
  await adapter('ours', "answer(s) { return s.id === 'B2' ? { value: { stroops: '1' } } : { unasked: 'x' }; }");
  const args = ['--subject', 'ours', '--file', 'ours.json'];
  assert.equal((await node('scripts/baseline.mjs', 'write', ...args)).code, 0);
  assert.equal((await node('scripts/baseline.mjs', 'check', ...args)).code, 0);
  await adapter('ours', 'answer() { return 42; }');
  const check = await node('scripts/baseline.mjs', 'check', ...args);
  assert.equal(check.code, 2);
  assert.match(check.stderr, /nothing was measured/);
  assert.doesNotMatch(check.stdout, /has stopped agreeing/);
});
