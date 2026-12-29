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
/**
 * A port nothing else on this machine is listening on.
 *
 * This was the constant 8911. The port does not depend on which copy of the
 * tree the suite runs in, and scripts/check-guards.mjs runs the whole suite
 * inside a fresh copy for every guard, so two guards at once, or a guard suite
 * beside a maintainer's own `npm test`, broke each other: the loser stalled ten
 * seconds and failed with "the server did not start", which names neither the
 * port nor the collision. serve.mjs prints a clear "port N is already in use"
 * and exits 2, and withServer watched only stdout for the success line, so both
 * were discarded.
 */
async function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

let base = '';

async function withServer(run) {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const child = spawn('node', [path.join(root, 'src', 'serve.mjs'), '--port', String(port)], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let said = '';
  child.stderr.on('data', (chunk) => { said += chunk; });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`the server did not start on port ${port}: ${said.trim() || 'it said nothing'}`)),
        10000);
      // Cleared on this path too. It was left running when the spawn itself
      // failed, which held the test process open for the rest of the timeout.
      child.on('error', (e) => { clearTimeout(timer); reject(e); });
      child.on('exit', (code) => {
        if (code === null) return;
        clearTimeout(timer);
        reject(new Error(`the server exited ${code} before serving: ${said.trim() || 'it said nothing'}`));
      });
      child.stdout.on('data', (chunk) => {
        if (String(chunk).includes('being served')) { clearTimeout(timer); resolve(); }
      });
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
      const socket = net.connect(Number(new URL(base).port), '127.0.0.1', () => {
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

// Every route here checks how many path segments it was handed, and /shapes
// did not. So /shapes/A1 answered with all 54 of them and a 200: a client
// asking about one shape got a confident, complete, well-formed answer to a
// different question, which is the exact failure this kit was built to measure
// in other people's software.
test('one shape is one shape, and an unknown one is a 404', async () => {
  await withServer(async () => {
    const all = await fetch(`${base}/shapes`);
    assert.equal(all.status, 200);
    const list = await all.json();
    assert.ok(list._embedded.records.length > 50,
      `expected the whole corpus, got ${list._embedded.records.length}`);

    const one = await fetch(`${base}/shapes/A1`);
    assert.equal(one.status, 200);
    const body = await one.json();
    assert.equal(body.shape, 'A1');
    assert.ok(body.name, 'a shape served on its own carries its name');
    assert.ok(body._embedded.records.length >= 1);
    assert.ok(body._embedded.records.every((r) => r.shape === 'A1'),
      'a shape served on its own carries only its own transactions');
    assert.ok(body._embedded.records.length < list._embedded.records.length,
      'asking for one shape returned the whole corpus');

    // A shape id is written in upper case everywhere this corpus is published,
    // and a client that lower-cases its path should not be told the shape does
    // not exist.
    const lower = await fetch(`${base}/shapes/a1`);
    assert.equal(lower.status, 200);
    assert.equal((await lower.json()).shape, 'A1');

    for (const bad of ['/shapes/ZZ', '/shapes/A1/x', '/shapes/']) {
      const res = await fetch(`${base}${bad}`);
      assert.ok(res.status === 404 || (bad === '/shapes/' && res.status === 200),
        `${bad} answered ${res.status}`);
    }
  });
});

test('the root advertises every route it actually serves', async () => {
  // The root lists what the server answers, and that list is what a pipeline
  // author reads before writing any code against it. A route missing from it
  // is a route nobody finds.
  await withServer(async () => {
    const root = await (await fetch(`${base}/`)).json();
    assert.ok(Array.isArray(root.serves), 'the root no longer lists what it serves');
    for (const route of ['/shapes', '/shapes/{id}', '/transactions', '/transactions/{hash}',
      '/ledgers/{sequence}']) {
      assert.ok(root.serves.includes(route), `the root does not advertise ${route}`);
    }
    for (const route of root.serves) {
      const probe = route.replace('{hash}', '0'.repeat(64)).replace('{sequence}', '1')
        .replace('{id}', 'A1');
      const res = await fetch(`${base}${probe}`);
      assert.notEqual(res.status, 400, `${route} is advertised and answers 400`);
      assert.ok(res.status === 200 || res.status === 404,
        `${route} is advertised and answers ${res.status}`);
    }
  });
});

test('the page that tells a pipeline author about the server lists its routes', async () => {
  // The routes are published in two places: the root, which a client sees, and
  // the adapters page, which a person reads before writing any client at all.
  // A route added to one and not the other leaves one of those two readers
  // with a wrong picture, and neither of them has any way to tell.
  const page = await fs.readFile(path.join(root, 'docs/adapters.md'), 'utf8');
  await withServer(async () => {
    const serves = (await (await fetch(`${base}/`)).json()).serves ?? [];
    assert.ok(serves.length, 'the root no longer lists what it serves');
    const missing = serves.filter((r) => !page.includes(r));
    assert.deepEqual(missing, [],
      `the server answers these and the adapters page does not mention them:\n  ${missing.join('\n  ')}`);
  });
});

test('a query it cannot honour is refused rather than quietly ignored', async () => {
  // limit, cursor and order were read with Number(...) || 200 and a ternary on
  // 'desc', so every value they did not understand became the default:
  // limit=abc answered with all sixty, order=sideways answered ascending, and
  // both came back 200. A pipeline with a typo got a complete, well-formed
  // answer to a question it had not asked.
  await withServer(async () => {
    for (const [query, why] of [
      ['?limit=abc', 'a limit that is not a number'],
      ['?limit=0', 'a limit below the range'],
      ['?limit=201', 'a limit above the range'],
      ['?limit=-1', 'a negative limit'],
      ['?order=sideways', 'an order that is neither'],
      ['?order=ASC', 'an order in the wrong case, which Horizon also refuses'],
      ['?cursor=zzz', 'a cursor that is not a paging token'],
    ]) {
      const res = await fetch(`${base}/transactions${query}`);
      assert.equal(res.status, 400, `${why} answered ${res.status}`);
      const body = await res.json();
      assert.ok(body.detail, `${why} was refused with no reason`);
      // The reason names what arrived, or the caller is left guessing which of
      // their parameters it was.
      assert.match(body.detail, /limit|cursor|order/, `${why}: ${body.detail}`);
    }

    // And the ones it can honour still work, including together.
    const five = await (await fetch(`${base}/transactions?limit=5`)).json();
    assert.equal(five._embedded.records.length, 5);

    const desc = await (await fetch(`${base}/transactions?limit=5&order=desc`)).json();
    assert.equal(desc._embedded.records.length, 5);
    const ledgers = desc._embedded.records.map((r) => r.ledger);
    assert.deepEqual([...ledgers].sort((a, b) => b - a), ledgers,
      'order=desc did not come back in descending ledger order');

    const all = await (await fetch(`${base}/transactions`)).json();
    assert.ok(all._embedded.records.length > 5, 'no limit should mean the whole page');
  });
});

test('paging reaches every transaction exactly once, in ledger order', async () => {
  // What an ingestion pipeline actually does with this server. A cursor that
  // repeated or skipped would leave somebody's database quietly short, and
  // nothing in the kit would say so.
  await withServer(async () => {
    const seen = [];
    const ledgers = [];
    let url = `${base}/transactions?limit=7`;
    for (let page = 0; page < 50 && url; page += 1) {
      const res = await fetch(url);
      assert.equal(res.status, 200);
      const doc = await res.json();
      const records = doc._embedded?.records ?? [];
      if (!records.length) break;
      for (const r of records) { seen.push(r.hash); ledgers.push(r.ledger); }
      const next = doc._links?.next?.href;
      assert.ok(next, 'a page with records offers no next link');
      url = next.startsWith('http') ? next : base + next;
    }
    assert.ok(seen.length >= 60, `paging reached ${seen.length} transactions`);
    assert.equal(new Set(seen).size, seen.length, 'paging returned the same transaction twice');
    assert.deepEqual([...ledgers].sort((a, b) => a - b), ledgers,
      'paging did not come back in ledger order');

    // The unpaged list and the paged walk agree on the whole set.
    const whole = await (await fetch(`${base}/transactions`)).json();
    assert.deepEqual(new Set(whole._embedded.records.map((r) => r.hash)), new Set(seen),
      'paging and the unpaged list disagree about what the corpus holds');
  });
});

test('no generated request makes the server answer with a failure of its own', async () => {
  // The server replays fixtures and reads nothing per request, so there is no
  // input it should fail on: every request is either something it serves, or
  // something it refuses with a reason. A 5xx would mean it fell over, and a
  // body that is not JSON would mean it answered with something no client of a
  // Horizon-shaped API can read.
  //
  // The paths and queries here are generated rather than chosen, because the
  // ones somebody chooses are the ones already handled: this file's other
  // tests cover the traversal attempts and the bad parameters that were found
  // by hand, and found four defects in the paging when they were written.
  let state = 20260220;
  const next = () => {
    state ^= state << 13; state >>>= 0;
    state ^= state >> 17;
    state ^= state << 5; state >>>= 0;
    return state / 0x100000000;
  };
  const pick = (list) => list[Math.floor(next() * list.length)];

  const SEGMENTS = [
    'transactions', 'shapes', 'ledgers', 'accounts', '', '.', '..', '%2e%2e',
    'A1', 'a1', 'ZZ9', 'null', 'undefined', '0', '-1', 'NaN',
    '%00', '%', '%zz', 'a b', 'a+b', 'a%2Fb', '\u00e7', 'x'.repeat(200),
    'transactions.json', 'index.html', 'package.json', 'corpus',
  ];
  const PARAMS = [
    '', 'limit=10', 'limit=0', 'limit=-1', 'limit=abc', 'limit=1e3', 'limit=201',
    'order=asc', 'order=desc', 'order=sideways', 'order=', 'cursor=', 'cursor=zzz',
    'cursor=-1', 'cursor=99999999999999999999', 'limit=10&limit=20', 'a=1&a=2',
    'limit=%00', '=', '&&', '?', 'limit[]=1',
  ];

  await withServer(async () => {
    const complaints = [];
    for (let i = 0; i < 400; i += 1) {
      const depth = Math.floor(next() * 4);
      const segs = Array.from({ length: depth }, () => pick(SEGMENTS));
      const query = pick(PARAMS);
      const url = `${base}/${segs.join('/')}${query ? `?${query}` : ''}`;

      let res;
      try {
        res = await fetch(url);
      } catch (e) {
        complaints.push(`${url} could not be fetched: ${e?.message ?? e}`);
        continue;
      }

      if (res.status >= 500) {
        complaints.push(`${url} answered ${res.status}`);
        continue;
      }
      const body = await res.text();
      if (body.length === 0) continue;
      try {
        JSON.parse(body);
      } catch {
        complaints.push(`${url} answered ${res.status} with a body that is not JSON: ${body.slice(0, 60)}`);
      }
    }
    assert.deepEqual(complaints.slice(0, 5), [],
      `${complaints.length} generated requests were answered badly`);
  });
});

test('a ledger serves its transactions, as the root says', async () => {
  await withServer(async () => {
    const all = (await (await fetch(`${base}/transactions`)).json())._embedded.records;
    const { ledger } = all[0];
    const res = await fetch(`${base}/ledgers/${ledger}/transactions`);
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json())._embedded.records, all.filter((t) => t.ledger === ledger));
    assert.equal((await fetch(`${base}/ledgers/1/transactions`)).status, 404);
    assert.equal((await fetch(`${base}/ledgers/${ledger}/effects`)).status, 404);
  });
});
