// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// What the live subject does when the service answers badly.
//
// The split this file holds is the one the adapter was written around: a
// failure on the wire is about this run, and a failure in the service is about
// the service. Getting it wrong in one direction publishes a defect against
// software that did nothing wrong; in the other it hides one.

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** A stand-in Horizon that answers every request the same way. */
const serving = (handler) => new Promise((resolve) => {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    resolve({
      base: `http://127.0.0.1:${port}`,
      close: () => new Promise((done) => server.close(done)),
    });
  });
});

const tally = async (base) => {
  const ran = await promisify(execFile)('node',
    ['src/cli.mjs', 'run', '--subject', 'horizon', '--json'],
    { cwd: root, maxBuffer: 64e6, env: { ...process.env, READBACK_HORIZON: base } })
    .catch((e) => e);
  const result = JSON.parse(ran.stdout);
  const counts = {};
  for (const cell of result.cells) counts[cell.verdict] = (counts[cell.verdict] ?? 0) + 1;
  return { counts, cells: result.cells };
};

test('a body this kit cannot read is not the subject crashing', async () => {
  // res.json() threw a SyntaxError past the adapter's own handling, so a
  // proxy's error page served with a 200, a truncated response or anything
  // else that is not JSON arrived at the grader as the software under test
  // raising an error. It is the same kind of answer as the 502 the adapter
  // already treats as this run's problem: it says nothing about how that
  // software reads XDR.
  const server = await serving((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('<html><body>Gateway Error</body></html>');
  });
  try {
    const { counts, cells } = await tally(server.base);
    assert.equal(counts.crashed ?? 0, 0,
      'an unreadable body was recorded as a crash in the software under test');
    assert.ok((counts.unmeasured ?? 0) > 0, 'nothing was recorded as unmeasured');

    const why = cells.find((c) => c.verdict === 'unmeasured');
    const said = `${why.detail ?? ''}${why.gap ?? ''}`;
    assert.match(said, /could not read as JSON/);
    assert.match(said, /Gateway Error/, 'the reason does not say what arrived');
  } finally {
    await server.close();
  }
});

test('a gateway failure is this run and a service failure is the service', async () => {
  // The line the adapter draws, held in both directions at once so that
  // widening either one shows up here.
  const ours = await serving((req, res) => { res.writeHead(502); res.end('{}'); });
  try {
    const { counts } = await tally(ours.base);
    assert.equal(counts.crashed ?? 0, 0, 'a bad gateway was blamed on the subject');
    assert.ok((counts.unmeasured ?? 0) > 0);
  } finally {
    await ours.close();
  }

  const theirs = await serving((req, res) => {
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end('{"detail":"internal"}');
  });
  try {
    const { counts } = await tally(theirs.base);
    assert.ok((counts.crashed ?? 0) > 0,
      'a 500 from the service itself stopped being recorded against it');
  } finally {
    await theirs.close();
  }
});
