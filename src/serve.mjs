// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Serving the corpus the way the network would, so an indexer can ingest it.
//
//   node src/serve.mjs [--port 8899]
//
// Everything else in this kit measures what a reader answers when it is asked.
// That leaves the deeper question untouched: not what your software says when
// queried, but what it wrote to its database while ingesting. Nobody can
// answer that from outside, and nobody should have to fund testnet accounts
// and wait for a network to find out.
//
// So the corpus is served instead. This is a small HTTP server that speaks
// enough of Horizon's shape to feed the fifty-four frozen transactions to an
// ingestion pipeline pointed at localhost. It serves the same bytes the
// fixtures hold, in ledger order, with no network and no accounts. Point your
// indexer at it, let it ingest, then look at what your tables hold and compare
// it with what the ledger recorded, which is on the corpus page beside every
// shape.
//
// What this is not: it is not Horizon. It serves transactions and ledgers and
// nothing else, it does not stream, and an indexer that ingests from captive
// core rather than from the REST API cannot use it. Those are real limits and
// they are recorded rather than papered over. What it removes is the reason
// most people never try: the setup.

import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ledgerSequence } from './validate.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const args = process.argv.slice(2);

const USAGE = `readback serve - serve the frozen corpus over HTTP, as Horizon would

  node src/serve.mjs [--port 8899]

  --port N   the port to listen on, 1 to 65535. Default 8899.
  --help     this text

Nothing is fetched and no account is needed: every record comes from
corpus/fixtures, which is frozen in this repository.
`;

if (args.includes('--help') || args.includes('-h')) {
  // It used to start a server, because every unrecognised argument was
  // ignored. Asking a program what it does should not leave a process behind.
  process.stdout.write(USAGE);
  process.exit(0);
}

// Each of these arrived as a RangeError with a node:net frame stack: --port
// with no value, --port abc, --port 3.7, --port -1, --port 99999. A port is
// knowable before anything is read from disk, and a kit about silent coercion
// cannot coerce its own arguments: Number('') is 0 and Number('1e3') is 1000.
const PORT = (() => {
  const at = args.indexOf('--port');
  if (at < 0) return 8899;
  const raw = args[at + 1];
  if (raw === undefined || raw.startsWith('-')) {
    console.error('serve: --port needs a value between 1 and 65535');
    process.exit(2);
  }
  if (!/^[0-9]+$/.test(raw.trim())) {
    console.error(`serve: --port ${raw} is not a whole number`);
    process.exit(2);
  }
  const n = Number(raw.trim());
  if (n < 1 || n > 65535) {
    console.error(`serve: --port ${raw} is outside 1 to 65535`);
    process.exit(2);
  }
  if (args.indexOf('--port', at + 1) >= 0) {
    console.error('serve: --port was given twice');
    process.exit(2);
  }
  return n;
})();

{
  const known = new Set(['--port', '--help', '-h']);
  const at = args.indexOf('--port');
  const unknown = args.filter((a, i) => !known.has(a) && !(at >= 0 && i === at + 1));
  if (unknown.length) {
    console.error(`serve: unknown ${unknown.length === 1 ? 'option' : 'options'} ${unknown.join(', ')}`);
    process.stderr.write(`\n${USAGE}`);
    process.exit(2);
  }
}

// A missing or unreadable shapes file used to arrive as a raw ENOENT or a
// TypeError on `shapesDoc.shapes` before the server had printed a word.
let shapesDoc;
try {
  shapesDoc = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'shapes.json'), 'utf8'));
} catch (e) {
  console.error(`serve: corpus/shapes.json could not be read: ${e?.message ?? e}`);
  console.error('build the corpus first:  node generate/build.mjs --all');
  process.exit(2);
}
if (!Array.isArray(shapesDoc?.shapes) || !shapesDoc.shapes.length) {
  console.error('serve: corpus/shapes.json carries no shapes, so there is nothing to serve.');
  console.error('build the corpus first:  node generate/build.mjs --all');
  process.exit(2);
}

/** Every transaction in the corpus, in ledger order, with the shape it carries. */
const transactions = [];
const byHash = new Map();
for (const shape of shapesDoc.shapes) {
  let fx;
  try {
    fx = JSON.parse(await fs.readFile(
      path.join(root, 'corpus', 'fixtures', `${shape.id}.json`), 'utf8'));
  } catch {
    continue;
  }
  // A fixture that parses is not a fixture: `null` threw on .transactions and
  // `{}` threw on iterating undefined, both before the first line of output. A
  // file this server cannot read is one it does not serve, which is the same
  // answer it already gives for a file that is not there.
  if (!fx || typeof fx !== 'object' || !Array.isArray(fx.transactions)) continue;
  if (!fx.transactions.every((t) => t?.xdr?.envelope && t.xdr.result)) continue;
  for (const tx of fx.transactions) {
    const record = {
      shape: shape.id,
      shape_name: shape.name,
      hash: tx.hash,
      ledger: tx.ledger,
      successful: tx.successful,
      created_at: tx.created_at,
      envelope_xdr: tx.xdr.envelope,
      result_xdr: tx.xdr.result,
      result_meta_xdr: tx.xdr.meta ?? '',
      fee_meta_xdr: tx.xdr.fee_meta ?? '',
    };
    if (!byHash.has(tx.hash)) {
      byHash.set(tx.hash, record);
      transactions.push(record);
    }
  }
}
transactions.sort((a, b) => (a.ledger - b.ledger) || a.hash.localeCompare(b.hash));
transactions.forEach((tx, i) => { tx.paging_token = String(i + 1); });

if (!transactions.length) {
  console.error('no fixtures to serve. Build the corpus first: node generate/build.mjs --all');
  process.exit(1);
}

/**
 * A transaction in the shape Horizon serves one.
 *
 * The fields a reader actually ingests are the four XDR blobs, the hash, the
 * ledger and whether it succeeded. The rest of Horizon's record is derived
 * from those, and deriving it here would mean this server deciding what the
 * transaction says, which is the one thing it must not do: the corpus exists
 * because readers disagree about exactly that.
 */
function asHorizon(tx) {
  return {
    id: tx.hash,
    paging_token: tx.paging_token,
    successful: tx.successful,
    hash: tx.hash,
    ledger: tx.ledger,
    created_at: tx.created_at,
    envelope_xdr: tx.envelope_xdr,
    result_xdr: tx.result_xdr,
    result_meta_xdr: tx.result_meta_xdr,
    fee_meta_xdr: tx.fee_meta_xdr,
    // Named so that nobody mistakes this for a Horizon field.
    _readback: { shape: tx.shape, name: tx.shape_name },
  };
}

const json = (res, status, body) => {
  const text = JSON.stringify(body, null, 2);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
  });
  res.end(text);
};

const notFound = (res, what) => json(res, 404, {
  type: 'https://stellar.org/horizon-errors/not_found',
  title: 'Resource Missing',
  status: 404,
  detail: `${what} is not in this corpus. This server holds the fifty-four shapes and nothing `
    + 'else: it is not a copy of the network.',
});

const server = http.createServer((req, res) => {
  // A request line is somebody else's input, and an invalid percent escape
  // makes decodeURIComponent throw. An exception out of this handler is not an
  // error page, it is the process: node's http server does not catch one. So
  // the whole of the routing runs inside a try, and anything unexpected
  // becomes a 400 rather than the end of the server.
  try {
    return route(req, res);
  } catch (e) {
    return json(res, 400, {
      title: 'Bad Request',
      status: 400,
      detail: `that request could not be read: ${e.message}`,
    });
  }
});

function route(req, res) {
  let url;
  try {
    url = new URL(req.url, `http://localhost:${PORT}`);
  } catch {
    return json(res, 400, { title: 'Bad Request', status: 400, detail: 'unreadable request path' });
  }
  const parts = decodeURIComponent(url.pathname).split('/').filter(Boolean);

  // Every route here reads; none of them writes. DELETE /transactions used to
  // be answered 200 with the full record list, which tells a client its delete
  // succeeded.
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return json(res, 405, {
      title: 'Method Not Allowed',
      status: 405,
      detail: `this serves the corpus for reading, so ${req.method} is not answered here`,
    });
  }

  // The first value of a repeated key used to win and the rest were dropped, so
  // limit=5&limit=abc was answered with five records while limit=abc&limit=5
  // was refused: the same pair of values, accepted or refused by their order.
  // Two answers to one question is a question nobody can answer.
  for (const key of new Set(url.searchParams.keys())) {
    if (url.searchParams.getAll(key).length > 1) {
      return json(res, 400, {
        title: 'Bad Request',
        status: 400,
        detail: `${key} was given more than once, and which one applies is not for this to guess`,
      });
    }
  }

  if (parts.length === 0) {
    return json(res, 200, {
      _readback: 'the corpus, served the way the network would serve it',
      transactions: transactions.length,
      shapes: new Set(transactions.map((t) => t.shape)).size,
      ledgers: [transactions[0].ledger, transactions.at(-1).ledger],
      serves: ['/transactions', '/transactions/{hash}', '/ledgers/{sequence}', '/ledgers/{sequence}/transactions',
        '/shapes', '/shapes/{id}'],
      does_not_serve: ['accounts', 'operations', 'effects', 'streaming', 'anything not in the corpus'],
    });
  }

  const asShape = (t) => ({
    shape: t.shape, name: t.shape_name, hash: t.hash, ledger: t.ledger,
  });

  // The whole list. Every other route here checks how many path segments it
  // was given and this one did not, so /shapes/A1 answered with all 54 and a
  // 200: a client asking about one shape was handed a confident answer to a
  // different question, which is the failure this kit exists to measure in
  // other people's software.
  if (parts[0] === 'shapes' && parts.length === 1) {
    return json(res, 200, { _embedded: { records: transactions.map(asShape) } });
  }

  // One shape, by id. A shape can carry more than one transaction, so this
  // answers with every transaction that belongs to it rather than the first.
  if (parts[0] === 'shapes' && parts.length === 2) {
    const id = parts[1].toUpperCase();
    const mine = transactions.filter((t) => String(t.shape).toUpperCase() === id);
    if (!mine.length) return notFound(res, `shape ${parts[1]}`);
    return json(res, 200, {
      shape: mine[0].shape,
      name: mine[0].shape_name,
      _embedded: { records: mine.map(asShape) },
    });
  }

  if (parts[0] === 'transactions' && parts.length === 2) {
    const tx = byHash.get(parts[1]);
    return tx ? json(res, 200, asHorizon(tx)) : notFound(res, parts[1]);
  }

  if (parts[0] === 'transactions' && parts.length === 1) {
    // Horizon's three, read the way Horizon reads them. These were taken with
    // `Number(...) || 200` and `=== 'desc' ? ... : 'asc'`, which turns every
    // value it does not understand into the default: limit=abc answered with
    // all sixty, order=sideways answered ascending, and both came back 200. A
    // pipeline with a typo in its query got a complete, well-formed answer to
    // a question it did not ask, which is the failure this whole kit is about.
    const asked = (name) => url.searchParams.get(name);
    const refuse = (detail) => json(res, 400, { title: 'Bad Request', status: 400, detail });

    const limitText = asked('limit');
    if (limitText !== null && !/^\d+$/.test(limitText)) {
      return refuse(`limit must be a number between 1 and 200, got ${JSON.stringify(limitText).slice(0, 30)}`);
    }
    const limit = limitText === null ? 200 : Number(limitText);
    if (limitText !== null && (limit < 1 || limit > 200)) {
      return refuse(`limit must be between 1 and 200, got ${limit}`);
    }

    const cursorText = asked('cursor');
    if (cursorText !== null && !/^\d+$/.test(cursorText)) {
      return refuse(`cursor must be a paging token, got ${JSON.stringify(cursorText).slice(0, 30)}`);
    }
    // Digits are not enough. A cursor of twenty-six digits passed the test above
    // and then Number() turned it into 1e+26, which was written into _links.next
    // and refused by this same route on the next request: the server handed out
    // a link it would not accept.
    if (cursorText !== null && !Number.isSafeInteger(Number(cursorText))) {
      return refuse(`cursor is larger than any paging token this serves, got ${cursorText.slice(0, 30)}`);
    }
    const cursor = cursorText === null ? 0 : Number(cursorText);

    const orderText = asked('order');
    if (orderText !== null && orderText !== 'asc' && orderText !== 'desc') {
      return refuse(`order must be asc or desc, got ${JSON.stringify(orderText).slice(0, 30)}`);
    }
    const order = orderText === 'desc' ? 'desc' : 'asc';
    const all = order === 'desc' ? [...transactions].reverse() : transactions;
    const page = all
      .filter((t) => (order === 'desc'
        ? (cursor ? Number(t.paging_token) < cursor : true)
        : Number(t.paging_token) > cursor))
      .slice(0, limit);
    // No next link on the last page. It used to repeat the cursor it was given,
    // so next equalled self once the records ran out and a client following
    // next walked the same empty page for ever. Horizon's own clients stop
    // when the records stop; this says so in the document as well.
    const self = `/transactions?cursor=${cursor}&limit=${limit}&order=${order}`;
    return json(res, 200, {
      _links: {
        self: { href: self },
        ...(page.length ? {
          next: {
            href: `/transactions?cursor=${page.at(-1).paging_token}`
              + `&limit=${limit}&order=${order}`,
          },
        } : {}),
      },
      _embedded: { records: page.map(asHorizon) },
    });
  }

  if (parts[0] === 'ledgers' && (parts.length === 2
    || (parts.length === 3 && parts[2] === 'transactions'))) {
    // src/validate.mjs was written for this and this route did not call it, so
    // /ledgers/6251757.0, /ledgers/+6251757, /ledgers/6251757e0, /ledgers/06251757
    // and a sequence wrapped in whitespace were all answered 200 with a full
    // record, while limit=abc was refused three routes above. A reader that
    // coerces its own input is the thing this kit is about.
    let sequence;
    try {
      sequence = ledgerSequence(parts[1], 'ledger');
    } catch (e) {
      return json(res, 400, { status: 400, title: 'Bad Request', detail: e.message });
    }
    const inLedger = transactions.filter((t) => t.ledger === sequence);
    if (!inLedger.length) return notFound(res, `ledger ${parts[1]}`);
    if (parts.length === 3) {
      return json(res, 200, { _embedded: { records: inLedger.map(asHorizon) } });
    }
    return json(res, 200, {
      id: String(sequence),
      paging_token: String(sequence),
      sequence,
      closed_at: inLedger[0].created_at,
      successful_transaction_count: inLedger.filter((t) => t.successful).length,
      failed_transaction_count: inLedger.filter((t) => !t.successful).length,
      _readback: { shapes: [...new Set(inLedger.map((t) => t.shape))] },
    });
  }

  return notFound(res, url.pathname);
}

// Starting it twice is the ordinary mistake, and it used to end in Node's
// "Unhandled 'error' event" with a stack trace and no hint of what to do.
server.on('error', (e) => {
  if (e?.code === 'EADDRINUSE') {
    console.error(`serve: port ${PORT} is already in use, so nothing is being served.`);
    console.error(`try another one:  node src/serve.mjs --port ${PORT < 65535 ? PORT + 1 : 8899}`);
    process.exit(2);
  }
  if (e?.code === 'EACCES') {
    console.error(`serve: port ${PORT} cannot be opened without more privilege than this has.`);
    console.error('ports above 1024 need none:  node src/serve.mjs --port 8899');
    process.exit(2);
  }
  console.error(`serve: the server stopped: ${e?.message ?? e}`);
  process.exit(2);
});

server.listen(PORT, '127.0.0.1', () => {
  const ledgers = new Set(transactions.map((t) => t.ledger));
  console.log(`the corpus is being served at http://127.0.0.1:${PORT}`);
  console.log(`${transactions.length} transactions across ${ledgers.size} ledgers, `
    + `no network and no accounts`);
  console.log('');
  console.log('point your indexer at it, let it ingest, then compare what your tables hold');
  console.log('with what the ledger recorded, which is on the corpus page beside every shape.');
  console.log('');
  console.log(`  curl http://127.0.0.1:${PORT}/transactions?limit=5`);
  console.log(`  curl http://127.0.0.1:${PORT}/transactions/${transactions[0].hash}`);
});
