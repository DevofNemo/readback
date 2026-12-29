// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The format table in docs/adapters.md, held to the corpus.
//
// Whoever writes an adapter cannot see the expected spelling anywhere else, so
// a missing row or an example of the wrong form costs them a false "wrong".

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { ANY_ORDER, grade } from '../src/verdict.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => fs.readFile(path.join(root, ...p), 'utf8');
const { shapes } = JSON.parse(await read('corpus', 'shapes.json'));
const answerTo = async (id) => JSON.parse(await read('corpus', 'fixtures', `${id}.json`)).truth.answer;

const rows = [...(await read('docs', 'adapters.md'))
  .matchAll(/^\| ([A-HX]\d) \| `(\w+)` \| (.+?) \| `(.+)` \|$/gm)]
  .map(([, shape, key, format, example]) => ({ shape, key, format, example }));

/** A value with its content taken out: what is left is the form it is written in. */
function form(v) {
  if (Array.isArray(v)) return [...new Set(v.map((x) => JSON.stringify(form(x))))].sort();
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, form(v[k])]));
  if (typeof v !== 'string') return typeof v;
  if (/^([0-9a-f]{64}|[0-9a-f]+\.\.\.[0-9a-f]+)$/.test(v)) return '<hash>';
  if (/^(?=.*[a-f])(?=.*\d)[0-9a-f]+$/.test(v)) return '<hex>';
  return v
    .replace(/\b([A-Z])(?:[A-Z2-7]{55,}|\.\.\.)/g, '<$1>')
    .replace(/(?<!<)\b[A-Za-z]\w*\b(?!>)/g, 'w')
    .replace(/\d+/g, '1');
}

test('every compared key has one row, and its example has the form of the answer', async () => {
  const wanted = shapes.flatMap((s) => s.primary.map((k) => `${s.id}.${k}`));
  assert.deepEqual(rows.map((r) => `${r.shape}.${r.key}`), wanted);
  for (const { shape, key, example } of rows) {
    const truth = (await answerTo(shape))[key];
    assert.deepEqual(form(JSON.parse(example)), form(truth), `${shape}.${key}: ${example}`);
  }
});

test('a list says any order exactly where the grader ignores the order', async () => {
  for (const { shape, key, format } of rows) {
    if (!Array.isArray((await answerTo(shape))[key])) continue;
    assert.equal(/any order/.test(format), (ANY_ORDER[shape] ?? []).includes(key), `${shape}.${key}`);
  }
});

test('the answer the template gives for C3 is complete and handled', async () => {
  const source = (await read('src', 'subjects', 'template.mjs.example'))
    .replace(/^const myIndexer = \{[\s\S]*$/m, '');
  const truth = await answerTo('C3');
  const myIndexer = {
    payments: async () => truth.distinct_assets.map((a) => {
      const [asset_code, asset_issuer] = a.split(':');
      return { asset_code, asset_issuer };
    }),
  };
  const template = new Function('myIndexer', source.replace('export default', 'return'))(myIndexer);
  const shape = shapes.find((s) => s.id === 'C3');
  const reply = await template.answer(shape, { transactions: [{ hash: 'x' }] });
  assert.equal(grade(shape, truth, reply).verdict, 'handled');
  assert.deepEqual(Object.keys(await template.answer({ id: 'A1' }, { transactions: [{}] })), ['unasked']);
});
