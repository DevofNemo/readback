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
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { ask, binaryExists, requestFor } from '../src/external.mjs';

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
  await assert.rejects(() => ask(p, {}, { timeoutMs: 20000 }), /no reply this side can read/);
});

test('a reply of null is refused rather than thrown over', async () => {
  const p = await mk(`process.stdin.resume();console.log('null');`);
  await assert.rejects(() => ask(p, {}), /no reply this side can read/);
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


test('a log line after the reply is accepted too', async () => {
  // A prelude was accepted and a postscript was not, because the fallback read
  // only the last line. A reader that prints its answer and then anything at
  // all, a blank line included, had the answer thrown away and reached the
  // grader as the subject crashing: this kit publishing a crash in software
  // that exited cleanly with the right answer on its stdout.
  const p = await mk(`process.stdin.resume();console.log(JSON.stringify({value:{a:1}}));console.log('done');`);
  assert.deepEqual(await ask(p, {}), { value: { a: 1 } });

  const both = await mk(`process.stdin.resume();console.log('start');console.log(JSON.stringify({value:{a:2}}));console.log('end');`);
  assert.deepEqual(await ask(both, {}), { value: { a: 2 } });
});

test('a reader that prints nothing at all says so, as the bridge\'s fault', async () => {
  // It exited zero, so nothing it did says how it reads XDR, and the message
  // used to trail off after a colon with nothing behind it.
  const p = await mk(`process.stdin.resume();process.exit(0);`);
  await assert.rejects(() => ask(p, {}), (e) => {
    assert.match(e.message, /exited cleanly without printing anything/);
    assert.equal(e.adapter_fault, true, 'an empty answer was blamed on the decoder');
    return true;
  });
});

test('a reader cut off for taking too long is not measured, not crashed', async () => {
  // The runner's own per-cell limit reports this as unmeasured. This bridge
  // rejected, which the grader records as a crash, so the same event was two
  // different findings depending on which limit ran out first. A reader this
  // side cut off has not been measured: its operator saw no error.
  const p = await mk(`process.stdin.resume();setTimeout(() => {}, 60000);`);
  const reply = await ask(p, {}, { timeoutMs: 700 });
  assert.deepEqual(Object.keys(reply), ['unmeasured']);
  assert.match(reply.unmeasured, /did not answer within 700ms/);
});

test('a program that never started was not measured', async () => {
  const shell = `/tmp/reader_${Math.random().toString(36).slice(2)}.sh`;
  await fs.writeFile(shell, '#!/bin/sh\nno-such-program-here\n', { mode: 0o755 });
  for (const program of ['/tmp/there-is-no-reader-here', shell]) {
    const reply = await ask(program, {});
    assert.match(reply.unmeasured, /could not be started/);
  }
});

test('a binary that is there and does not run is unavailable, not crashing', async () => {
  assert.equal(await binaryExists('/tmp/there-is-no-reader-here'), false);
  const broken = await mk(`process.exit(3);`);
  await assert.rejects(() => binaryExists(broken), /does not run on this machine/);
  const works = await mk(`process.stdin.resume();console.log('{"unasked":"unknown shape"}');`);
  assert.equal(await binaryExists(works), true);
});

test('a binary built from other sources is refused', async () => {
  const p = await mk(`process.stdin.resume();console.log('{"unasked":"x"}');`);
  await fs.writeFile(`${p}.built`, JSON.stringify({ reader: 'readers/go', sources: 'older' }));
  await assert.rejects(() => binaryExists(p), /built from other sources/);
});

test('a child in a session of its own does not keep the run open past the limit', async () => {
  const p = `/tmp/reader_${Math.random().toString(36).slice(2)}.sh`;
  await fs.writeFile(p, '#!/bin/sh\nsetsid sleep 20 &\necho \'{"unasked":"x"}\'\n', { mode: 0o755 });
  const url = new URL('../src/external.mjs', import.meta.url).href;
  const started = Date.now();
  await promisify(execFile)(process.execPath, ['--input-type=module', '-e',
    `import { ask } from ${JSON.stringify(url)}; await ask(${JSON.stringify(p)}, {}, { timeoutMs: 500 });`]);
  assert.ok(Date.now() - started < 10000, 'the process waited for the detached child');
});

test('an interrupted run takes its readers with it', async () => {
  const p = `/tmp/reader_${Math.random().toString(36).slice(2)}.cjs`;
  const beat = `${p}.beat`;
  await fs.writeFile(p, '#!/usr/bin/env node\nsetInterval(() => require("fs")'
    + `.appendFileSync(${JSON.stringify(beat)}, "."), 20);\n`, { mode: 0o755 });
  const url = new URL('../src/external.mjs', import.meta.url).href;
  const run = spawn(process.execPath, ['--input-type=module', '-e',
    `import { ask } from ${JSON.stringify(url)}; await ask(${JSON.stringify(p)}, {});`]);
  const beats = async () => (await fs.readFile(beat, 'utf8').catch(() => '')).length;
  const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
  for (let i = 0; i < 100 && !(await beats()); i += 1) await pause(100);
  assert.ok(await beats(), 'the reader never started');
  const ended = new Promise((r) => { run.on('exit', r); });
  run.kill('SIGINT');
  assert.equal(await ended, 130);
  await pause(200);
  const then = await beats();
  await pause(400);
  assert.equal(await beats(), then, 'the reader outlived the run');
});

test('the request carries the ledger header where the fixture has one', async () => {
  const fixture = async (id) => JSON.parse(await fs.readFile(
    new URL(`../corpus/fixtures/${id}.json`, import.meta.url), 'utf8'));
  const shape = (id) => ({ id, primary: [] });
  const f6 = await fixture('F6');
  assert.deepEqual(requestFor(shape('F6'), f6).ledger_header,
    { sequence: f6.ledger_header.sequence, xdr: f6.ledger_header.xdr });
  assert.equal('ledger_header' in requestFor(shape('B1'), await fixture('B1')), false);
});
