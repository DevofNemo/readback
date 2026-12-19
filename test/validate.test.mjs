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

test('a ledger sequence is checked rather than coerced into one', () => {
  // Number() converts where it should refuse. With it alone, true arrived as
  // ledger 1, "1e3" as 1000 and " 7 " as 7: a validator that coerces cannot
  // turn anything away, which is the only thing it is there to do.
  for (const good of [1, 7, 6251757, '7', '6251757']) {
    assert.equal(ledgerSequence(good), Number(good), `${JSON.stringify(good)} should be a ledger`);
  }

  for (const bad of [
    true, false,          // a boolean is not a sequence, and Number made it one
    ' 7 ', '1e3', '0x10', '7abc', '+7', '7.0',
    0, -1, 1.5, '', null, undefined, NaN, Infinity, -Infinity,
    [], {}, [7],          // Number([7]) is 7, which is the same coercion again
    2 ** 53,              // past the point where integers stay exact
    '9007199254740993',
  ]) {
    assert.throws(() => ledgerSequence(bad), /positive integer/,
      `${JSON.stringify(bad) ?? String(bad)} was accepted as a ledger sequence`);
  }

  // The message carries what arrived, or whoever is reading the failure has
  // to guess what they passed.
  assert.throws(() => ledgerSequence('nope', 'startLedger'), /startLedger .*nope/);
});

test('an identifier has to arrive as text or a number, not as something shaped like one', () => {
  // String() makes text out of anything, so a digits-only pattern applied to
  // String(value) read [7] and { toString: () => '7' } as the number seven.
  // Nothing in this kit ever passes those on purpose, which is the point: a
  // validator that accepts them is not checking what it claims to check.
  for (const bad of [[7], ['7'], [[7]], { toString: () => '7' }, new String('7')]) {
    assert.throws(() => numericId(bad), /digits/,
      `${Object.prototype.toString.call(bad)} was accepted as an id`);
    assert.throws(() => ledgerSequence(bad), /positive integer/,
      `${Object.prototype.toString.call(bad)} was accepted as a ledger sequence`);
  }

  // And the two that do arrive still work.
  assert.equal(numericId('1234567890123456789'), '1234567890123456789',
    'a uint64 id must come back as text, or it loses digits as a number');
  assert.equal(numericId(7), '7');
});
