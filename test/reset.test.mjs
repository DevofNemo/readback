// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// What the kit does on the morning after a testnet reset.
//
// Testnet history is cleared to the genesis ledger a few times a year, and
// every transaction this corpus names lives there. The danger is not that the
// kit stops working; it is that it carries on and reports the network's absence
// as the subject's fault, publishing dozens of findings against software that
// did nothing. These tests stand a service in front of the adapter that behaves
// exactly as a freshly reset Horizon does, and require that not one cell comes
// back as a finding.

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { grade } from '../src/verdict.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** A server that answers like whichever failure we are standing in for. */
async function serve(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * The adapter reads its endpoint once, at import. Each scenario therefore gets
 * its own module instance, which also keeps the module-level response cache
 * from leaking one scenario's answers into the next.
 */
async function adapterFor(base) {
  process.env.READBACK_HORIZON = base;
  const mod = await import(
    `${new URL('../src/subjects/horizon.mjs', import.meta.url).href}?case=${encodeURIComponent(base)}`);
  return mod.default;
}

const shapesDoc = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'shapes.json'), 'utf8'));
const fixtures = {};
for (const shape of shapesDoc.shapes) {
  fixtures[shape.id] = JSON.parse(
    await fs.readFile(path.join(root, 'corpus', 'fixtures', `${shape.id}.json`), 'utf8'));
}

test('a reset produces no finding against the subject, on any shape', async () => {
  // A reset does not take Horizon down. It comes back up serving a genesis
  // ledger and 404 for every hash anyone remembers, which is the hard case: the
  // service is healthy and answering, and every answer is "no such thing".
  let asked = 0;
  const srv = await serve((req, res) => {
    asked += 1;
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 404, title: 'Resource Missing' }));
  });

  try {
    const subject = await adapterFor(srv.base);
    const verdicts = {};
    const offenders = [];

    for (const shape of shapesDoc.shapes) {
      const fixture = fixtures[shape.id];
      let outcome;
      try {
        const reply = await subject.answer(shape, fixture);
        outcome = grade(shape, fixture.truth.answer, reply);
      } catch (e) {
        outcome = { verdict: 'crashed', detail: String(e.message ?? e) };
      }
      verdicts[outcome.verdict] = (verdicts[outcome.verdict] ?? 0) + 1;
      if (outcome.verdict === 'wrong' || outcome.verdict === 'crashed') {
        offenders.push(`${shape.id}: ${outcome.verdict} (${outcome.detail})`);
      }
    }

    assert.deepEqual(offenders, [],
      `a reset must accuse nobody, but it produced:\n  ${offenders.join('\n  ')}`);
    assert.equal(verdicts.wrong ?? 0, 0);
    assert.equal(verdicts.crashed ?? 0, 0);
    assert.ok((verdicts.unmeasured ?? 0) > 0, 'nothing was reported as unmeasured');
    assert.ok(asked > 0, 'the adapter never contacted the service');
  } finally {
    await srv.close();
  }
});

test('an unmeasured verdict says so in the record itself', () => {
  const shape = shapesDoc.shapes[0];
  const out = grade(shape, {}, { unmeasured: 'the ledger no longer holds it' });
  assert.equal(out.verdict, 'unmeasured');
  assert.equal(out.severity, 'none');
  assert.equal(out.says_nothing_about_subject, true);
  // Nothing a reader could mistake for a finding.
  assert.equal(out.expected, undefined);
  assert.equal(out.actual, undefined);
});

test('a refusal to serve us is ours; a server error is the subject\'s', async () => {
  const shape = shapesDoc.shapes.find((s) => s.id === 'H1');
  const fixture = fixtures[shape.id];

  for (const [status, expected] of [[429, 'unmeasured'], [503, 'unmeasured'], [500, 'crashed']]) {
    const srv = await serve((req, res) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end('{}');
    });
    try {
      const subject = await adapterFor(`${srv.base}/s${status}`);
      let outcome;
      try {
        const reply = await subject.answer(shape, fixture);
        outcome = grade(shape, fixture.truth.answer, reply);
      } catch (e) {
        outcome = { verdict: 'crashed', detail: String(e.message ?? e) };
      }
      assert.equal(outcome.verdict, expected,
        `HTTP ${status} should be ${expected}, got ${outcome.verdict}`);
    } finally {
      await srv.close();
    }
  }
});

test('a connection that never arrives is not the subject\'s fault', async () => {
  // Nothing is listening on this port, so the connection is refused outright.
  const srv = await serve(() => {});
  const base = srv.base;
  await srv.close();

  const shape = shapesDoc.shapes.find((s) => s.id === 'H1');
  const subject = await adapterFor(`${base}/gone`);
  const reply = await subject.answer(shape, fixtures[shape.id]);
  const outcome = grade(shape, fixtures[shape.id].truth.answer, reply);
  assert.equal(outcome.verdict, 'unmeasured');
});

test('a shape measuring absence still measures it when only one hash is gone', async () => {
  // H5 asks whether a fee-bumped transaction answers under both of its hashes.
  // One missing hash is its subject matter, not a reason to stand down, so the
  // all-gone rule must not swallow it.
  const shape = shapesDoc.shapes.find((s) => s.id === 'H5');
  const fixture = fixtures[shape.id];
  assert.ok(fixture.transactions.length > 1, 'H5 should name more than one transaction');
  const [outer, inner] = fixture.transactions;

  const srv = await serve((req, res) => {
    if (req.url.includes(inner.hash)) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end('{}');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ hash: outer.hash, successful: true }));
  });

  try {
    const subject = await adapterFor(`${srv.base}/partial`);
    const reply = await subject.answer(shape, fixture);
    assert.ok(!('unmeasured' in reply),
      'one missing hash is what H5 measures, so it must not stand the shape down');
    assert.ok('value' in reply);
    assert.equal(reply.value.inner_hash, null);
  } finally {
    await srv.close();
  }
});
