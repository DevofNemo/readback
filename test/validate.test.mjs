// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Validation at the boundaries. These values travel into a URL and into
// subprocess arguments, and the tests exist because nothing in normal use would
// ever exercise the rejecting path.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { transactionHash, hexDigest, ledgerSequence, numericId } from '../src/validate.mjs';
import { renderMarkdown } from '../scripts/markdown.mjs';
import { readFile } from 'node:fs/promises';

// Taken from a fixture rather than typed, because a hand-typed hash is how the
// first version of this test came out sixty-five characters long.
const REAL = JSON.parse(
  await readFile(new URL('../corpus/fixtures/H1.json', import.meta.url), 'utf8'),
).transactions[0].hash;

test('a real hash passes', () => {
  assert.equal(transactionHash(REAL), REAL);
  assert.equal(hexDigest(REAL), REAL);
});

test('a path traversal in a hash is refused before it reaches a URL', () => {
  assert.throws(() => transactionHash('../accounts/GABC'), /64 lowercase hex/);
  assert.throws(() => transactionHash(`${REAL}/../../x`), /64 lowercase hex/);
  assert.throws(() => transactionHash(`${REAL}?limit=1`), /64 lowercase hex/);
});

test('a flag-shaped digest is refused before it reaches a subprocess', () => {
  assert.throws(() => hexDigest('--help'), /64 lowercase hex/);
  assert.throws(() => hexDigest('--result_hash=x'), /64 lowercase hex/);
});

test('uppercase and short hex are refused, because the format is exact', () => {
  assert.throws(() => transactionHash(REAL.toUpperCase()), /64 lowercase hex/);
  assert.throws(() => transactionHash(REAL.slice(0, 63)), /64 lowercase hex/);
  assert.throws(() => transactionHash(''), /64 lowercase hex/);
  assert.throws(() => transactionHash(null), /64 lowercase hex/);
});

test('a ledger sequence must be a positive integer', () => {
  assert.equal(ledgerSequence('6227010'), 6227010);
  assert.throws(() => ledgerSequence('0'), /positive integer/);
  assert.throws(() => ledgerSequence('-1'), /positive integer/);
  assert.throws(() => ledgerSequence('1; rm -rf /'), /positive integer/);
});

test('an operation id must be digits', () => {
  assert.equal(numericId('26749524470927361'), '26749524470927361');
  assert.throws(() => numericId('1/../ledgers'), /must be digits/);
});

test('the markdown renderer does not turn a script URL into a link', () => {
  const html = renderMarkdown('[click](javascript:alert(1))');
  assert.ok(!html.includes('href="javascript:'));
  assert.ok(html.includes('javascript:alert(1)'), 'the text is kept, just not as a link');

  const data = renderMarkdown('[x](data:text/html,<script>)');
  assert.ok(!data.includes('href="data:'));

  const fine = renderMarkdown('[docs](https://example.org/a) and [next](other.md)');
  assert.ok(fine.includes('href="https://example.org/a"'));
  assert.ok(fine.includes('href="other.html"'), 'a sibling document points at its rendered page');
});

test('the markdown renderer escapes HTML in the source', () => {
  const html = renderMarkdown('a <script>alert(1)</script> b');
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
});
