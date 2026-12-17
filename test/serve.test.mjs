// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The replay server has to serve the corpus, not a version of it.
//
// It exists so that an indexer can ingest the fifty-four shapes without a
// network, which is only worth anything if the bytes it hands out are the
// bytes the fixtures hold. A server that re-encoded, reordered or quietly
// dropped a field would send a team hunting for a defect in their own code
// that this kit had introduced.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8911;
const base = `http://127.0.0.1:${PORT}`;

async function withServer(run) {
  const child = spawn('node', [path.join(root, 'src', 'serve.mjs'), '--port', String(PORT)], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the server did not start')), 10000);
      child.stdout.on('data', (chunk) => {
        if (String(chunk).includes('being served')) { clearTimeout(timer); resolve(); }
      });
      child.on('error', reject);
    });
    await run();
  } finally {
    child.kill();
  }
}

const shapes = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'shapes.json'), 'utf8'));

test('every transaction is served exactly as the fixture holds it', async () => {
  await withServer(async () => {
    let checked = 0;
    for (const shape of shapes.shapes) {
      const fx = JSON.parse(await fs.readFile(
        path.join(root, 'corpus', 'fixtures', `${shape.id}.json`), 'utf8'));
      for (const tx of fx.transactions) {
        const res = await fetch(`${base}/transactions/${tx.hash}`);
        assert.equal(res.status, 200, `${shape.id}: ${tx.hash} was not served`);
        const served = await res.json();
        assert.equal(served.envelope_xdr, tx.xdr.envelope, `${shape.id}: envelope differs`);
        assert.equal(served.result_xdr, tx.xdr.result, `${shape.id}: result differs`);
        assert.equal(served.result_meta_xdr, tx.xdr.meta ?? '', `${shape.id}: meta differs`);
        assert.equal(served.hash, tx.hash);
        assert.equal(served.ledger, tx.ledger);
        assert.equal(served.successful, tx.successful);
        checked += 1;
      }
    }
    assert.ok(checked >= shapes.shapes.length, `only ${checked} transactions were checked`);
  });
});

test('the transaction list pages through all of them in ledger order', async () => {
  await withServer(async () => {
    const seen = [];
    let cursor = 0;
    for (let page = 0; page < 20; page += 1) {
      const res = await fetch(`${base}/transactions?limit=10&cursor=${cursor}`);
      const body = await res.json();
      const records = body._embedded.records;
      if (!records.length) break;
      for (const r of records) seen.push(r);
      cursor = Number(records.at(-1).paging_token);
    }
    assert.ok(seen.length >= shapes.shapes.length,
      `paging found ${seen.length} transactions`);
    const ledgers = seen.map((t) => t.ledger);
    assert.deepEqual(ledgers, [...ledgers].sort((a, b) => a - b),
      'the list is not in ledger order, which is the order an indexer ingests in');
    assert.equal(new Set(seen.map((t) => t.hash)).size, seen.length,
      'the same transaction was served twice while paging');
  });
});

// A reader that asks for something outside the corpus must be told so, rather
// than be handed an empty record it will treat as an answer.
test('anything not in the corpus is a 404 and says why', async () => {
  await withServer(async () => {
    const res = await fetch(`${base}/transactions/${'0'.repeat(64)}`);
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.match(body.detail, /not in this corpus/);
  });
});

// An exception out of the request handler is not an error page, it is the end
// of the process. A malformed percent escape makes decodeURIComponent throw,
// and a server that an indexer is ingesting from must not be killable by one
// bad request.
test('a malformed request path is a 400 and the server survives it', async () => {
  await withServer(async () => {
    const malformed = await new Promise((resolve, reject) => {
      const socket = net.connect(PORT, '127.0.0.1', () => {
        socket.write('GET /%ZZ HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n');
      });
      let data = '';
      socket.on('data', (chunk) => { data += chunk; });
      socket.on('end', () => resolve(data));
      socket.on('error', reject);
    });
    assert.match(malformed, /^HTTP\/1\.1 400 /, `the server answered: ${malformed.slice(0, 40)}`);

    const after = await fetch(`${base}/`);
    assert.equal(after.status, 200, 'the server did not survive a malformed request');
  });
});

test('it does not pretend to be Horizon', async () => {
  await withServer(async () => {
    const body = await (await fetch(`${base}/`)).json();
    assert.ok(body.does_not_serve.length > 0, 'the server makes no statement of its limits');
    const accounts = await fetch(`${base}/accounts/GABC`);
    assert.equal(accounts.status, 404);
  });
});
