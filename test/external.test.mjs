// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The bridge to a reader in another language.
//
// The protocol is small on purpose, which puts the weight on this file reading
// it exactly: a reply misread as a crash is a false accusation against the
// decoder, and a crash misread as a reply is worse.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { ask } from '../src/external.mjs';

const mk = async (body) => {
  const p = `/tmp/reader_${Math.random().toString(36).slice(2)}.mjs`;
  await fs.writeFile(p, `#!/usr/bin/env node\n${body}\n`);
  await fs.chmod(p, 0o755);
  return p;
};

test('a pretty-printed reply is accepted', async () => {
  const p = await mk(`process.stdin.resume();process.stdout.write(JSON.stringify({value:{a:1}},null,2));`);
  assert.deepEqual(await ask(p, {}), { value: { a: 1 } });
});

test('a log line ahead of the reply is accepted', async () => {
  const p = await mk(`process.stdin.resume();console.error('warming up');console.log('note: hello');console.log(JSON.stringify({unsupported:'nope'}));`);
  assert.deepEqual(await ask(p, {}), { unsupported: 'nope' });
});

test('an unmeasured reply is accepted', async () => {
  const p = await mk(`process.stdin.resume();console.log(JSON.stringify({unmeasured:'could not ask'}));`);
  assert.deepEqual(await ask(p, {}), { unmeasured: 'could not ask' });
});

test('one enormous chunk does not defeat the cap', async () => {
  // A single write far past the cap, which the previous length-before-append
  // test let through whole.
  const p = await mk(`process.stdin.resume();process.stdout.write('x'.repeat(9*1024*1024));process.stdout.write('\\n');`);
  await assert.rejects(() => ask(p, {}, { timeoutMs: 20000 }), /not a reply/);
});

test('a reply of null is refused rather than thrown over', async () => {
  const p = await mk(`process.stdin.resume();console.log('null');`);
  await assert.rejects(() => ask(p, {}), /names none of value/);
});

test('a reply the bridge cannot read is marked as the bridge\'s fault', async () => {
  // The commonest way a reader lands here is a struct field that serialises to
  // nothing when empty. That is a bug in the reader's glue, not in the SDK it
  // is measuring, and the verdict has to say so or the page puts the kit's own
  // mistake on somebody else's name.
  const { crashed } = await import('../src/verdict.mjs');
  const p = await mk(`process.stdin.resume();console.log('{}');`);
  await assert.rejects(
    () => ask(p, {}),
    (e) => {
      assert.equal(e.adapter_fault, true, 'the rejection is not marked as an adapter fault');
      const graded = crashed(e);
      assert.equal(graded.verdict, 'crashed');
      assert.equal(graded.adapter_fault, true, 'the verdict does not carry the fault through');
      return true;
    });
});

test('a reader that genuinely fails is still the subject\'s crash', async () => {
  const { crashed } = await import('../src/verdict.mjs');
  const p = await mk(`process.stdin.resume();console.error('decode failed: bad discriminant');process.exit(2);`);
  await assert.rejects(() => ask(p, {}), (e) => {
    assert.equal(e.adapter_fault, undefined, 'a real decoder failure was blamed on the bridge');
    assert.equal(crashed(e).adapter_fault, undefined);
    return true;
  });
});
