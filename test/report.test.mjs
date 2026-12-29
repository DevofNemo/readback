// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// What the report pages say about a run, for runs other than today's.

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { renderMarkdown } from '../scripts/markdown.mjs';
import { buildPages, buildReport } from '../src/report.mjs';
import { loadCorpus } from '../src/runner.mjs';
import { STYLE } from '../src/shell.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFile(path.join(root, p), 'utf8');

const corpus = await loadCorpus();
const run = JSON.parse(await read('docs/result.json'));

/** The published run with some of its cells changed. */
const altered = (change) => {
  const cells = run.cells.map((c, i) => change(c, i) ?? c);
  const count = (v) => cells.filter((c) => c.verdict === v).length;
  return {
    ...run,
    cells,
    tally: { ...run.tally, handled: count('handled'), crashed: count('crashed') },
  };
};

const text = (html) => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, '')
  .replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');

test('the first screen does not say all is well over a crash', () => {
  assert.match(text(buildReport(run, corpus)), /all of them agreed with the ledger/);

  const first = run.cells.findIndex((c) => c.verdict === 'handled');
  const crashed = altered((c, i) => (i === first ? { ...c, verdict: 'crashed' } : null));
  const page = text(buildReport(crashed, corpus));
  assert.doesNotMatch(page, /all of them agreed/);
  assert.match(page, /1 question made a reader stop with an error/);

  const ours = altered((c, i) => (i === first
    ? { ...c, verdict: 'crashed', adapter_fault: true } : null));
  assert.match(text(buildReport(ours, corpus)), /1 cell failed inside this kit/);
});

test('a lost record stops the page, and is not published as a clean one', () => {
  for (const [what, damaged] of [
    ['withdrawn', { ...corpus, withdrawn: [] }],
    ['one retraction', { ...corpus, withdrawn: corpus.withdrawn.slice(1) }],
    ['limits', { ...corpus, limits: [] }],
    ['sources', { ...corpus, provenance: null }],
  ]) {
    assert.throws(() => buildReport(run, damaged), (e) => e.reportFault === true, what);
  }
});

test('every cell without a verdict says which kind it is, and why, without a mouse', () => {
  const page = buildReport(run, corpus);
  const empty = run.cells.filter((c) => c.verdict === 'undefined');
  const buttons = [...page.matchAll(/<button class="v undefined[^>]*id="v-([^"]+)" data-why="([^"]+)">([\s\S]*?)<\/button>/g)];
  assert.equal(buttons.length, empty.length);

  const counts = { 'not asked': 0, 'raw XDR only': 0, 'no surface': 0 };
  for (const [, , why, inside] of buttons) {
    const kind = Object.keys(counts).find((k) => why.startsWith(`${k}: `));
    assert.ok(kind, `a cell gives no kind: ${why}`);
    assert.ok(inside.includes(kind), 'the kind is not said to a screen reader');
    counts[kind] += 1;
  }
  assert.equal(counts['not asked'], empty.filter((c) => c.adapter_scope).length);
  assert.equal(counts['raw XDR only'],
    empty.filter((c) => c.served_elsewhere && !c.adapter_scope).length);
  assert.doesNotMatch(page, /\bhover a cell|when you hover/);
});

test('the pages carry no age, which would be false from the next day on', () => {
  const pages = [buildReport(run, corpus), ...Object.values(buildPages(run, corpus))];
  for (const page of pages) assert.doesNotMatch(page, /\b(?:days?|hours?) ago\b|within the hour/);
});

test('the sections other texts link to are still on the home page', () => {
  const page = buildReport(run, corpus, null, { cases: [] });
  for (const id of ['findings', 'withdrawn', 'public', 'limits', 'ungraded', 'provenance', 'linter']) {
    assert.ok(page.includes(`id="${id}"`), `index.html#${id} goes nowhere`);
  }
});

test('the corpus page holds the answer to every graded field', async () => {
  const page = await read('docs/corpus.md');
  const entries = page.split(/^### /m).slice(1);
  for (const shape of corpus.shapes) {
    const entry = entries.find((e) => e.startsWith(`${shape.id}. `));
    assert.ok(entry, `${shape.id} is not on the corpus page`);
    for (const key of shape.primary) {
      const value = JSON.stringify(corpus.fixtures[shape.id].truth.answer[key]);
      assert.ok(entry.includes(`| \`${key}\` | \`${value}\` |`), `${shape.id} does not show ${key}`);
    }
  }
});

test('a shape id set as code links to that shape, and not inside another link', () => {
  const shapes = new Set(['A1']);
  assert.match(renderMarkdown('See `A1`.', { shapes }),
    /<a href="corpus\.html#A1"><code>A1<\/code><\/a>/);
  assert.equal(renderMarkdown('[about `A1`](x.html)', { shapes }).match(/<a /g).length, 1);
  assert.match(renderMarkdown('### A1. Name', { anchor: (h) => h.slice(0, 2) }), /<h3 id="A1">/);
});

test('every colour the stylesheet uses is one it defines', () => {
  for (const [, name] of STYLE.matchAll(/var\((--[\w-]+)\)/g)) {
    assert.ok(STYLE.includes(`${name}:`), `${name} is used and never defined`);
  }
});

test('every npm command a page names exists', async () => {
  const { scripts } = JSON.parse(await read('package.json'));
  const pages = (await fs.readdir(path.join(root, 'docs'))).filter((f) => f.endsWith('.html'));
  for (const file of pages) {
    const page = await read(path.join('docs', file));
    for (const [, name] of page.matchAll(/<code>[^<]*?\bnpm (?:run )?([a-z][\w:-]*)/g)) {
      assert.ok(name === 'ci' || name === 'install' || scripts[name], `${file} names npm ${name}`);
    }
  }
});

test('every package inside the SDK bundle has its licence beside the bundle', async () => {
  const notices = await read('docs/stellar-sdk.THIRD-PARTY.txt');
  let map;
  try {
    map = JSON.parse(await read('node_modules/@stellar/stellar-sdk/dist/stellar-sdk.min.js.map'));
  } catch {
    return; // no install in this checkout
  }
  const inside = new Set(map.sources
    .map((s) => s.match(/\.pnpm\/[^/]+\/node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1]).filter(Boolean));
  assert.ok(inside.size > 0);
  for (const name of inside) {
    assert.match(notices, new RegExp(`^${name} \\d[^\\n]*\\(`, 'm'), `${name} has no notice`);
  }
});
