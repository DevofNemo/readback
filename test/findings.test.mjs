// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The finding register.
//
// A finding that cannot be cited is not evidence. These tests hold the register
// to the one property that makes a citation worth anything: an identifier means
// the same thing tomorrow as it does today, whoever fixes what in between.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = async (p) => JSON.parse(await fs.readFile(path.join(root, p), 'utf8'));

const register = (await read('corpus/findings.json')).assigned;
const shapes = (await read('corpus/shapes.json')).shapes;
const shapeIds = new Set(shapes.map((s) => s.id));
const withdrawn = (await read('corpus/withdrawn.json')).withdrawn ?? [];

test('no identifier is used twice', () => {
  const seen = new Map();
  for (const [key, entry] of Object.entries(register)) {
    const clash = seen.get(entry.id);
    assert.equal(clash, undefined,
      `${entry.id} is assigned to both ${clash} and ${key}`);
    seen.set(entry.id, key);
  }
});

test('every registered key names a shape that exists', () => {
  for (const key of Object.keys(register)) {
    const [shape, subject] = key.split('/');
    assert.ok(shapeIds.has(shape), `${key} names no shape in the corpus`);
    assert.ok(subject && subject.length > 0, `${key} names no subject`);
  }
});

test('identifiers are well formed and sequential with no gaps', () => {
  const numbers = Object.values(register)
    .map((e) => {
      assert.match(e.id, /^F-\d{3}$/, `${e.id} is not of the form F-nnn`);
      return Number(e.id.slice(2));
    })
    .sort((a, b) => a - b);
  assert.deepEqual(numbers, numbers.map((_, i) => i + 1),
    'the register has a gap or starts somewhere other than F-001');
});

test('a withdrawn finding keeps its identifier', () => {
  for (const w of withdrawn) {
    const key = `${w.shape}/${w.subject}`;
    const entry = register[key];
    assert.ok(entry, `${w.id} (${key}) was withdrawn but is not in the register`);
    assert.equal(entry.id, w.id,
      `${key} was published as ${w.id} and the register now calls it ${entry.id}`);
    assert.equal(entry.status, 'withdrawn',
      `${key} is withdrawn but the register does not say so`);
  }
});

test('a withdrawn identifier is never handed to another finding', () => {
  const withdrawnIds = new Set(withdrawn.map((w) => w.id));
  for (const [key, entry] of Object.entries(register)) {
    if (!withdrawnIds.has(entry.id)) continue;
    const owner = withdrawn.find((w) => w.id === entry.id);
    assert.equal(key, `${owner.shape}/${owner.subject}`,
      `${entry.id} belongs to the withdrawn ${owner.shape}/${owner.subject} and is now on ${key}`);
  }
});

test('the register covers every finding the latest run published', async () => {
  let result;
  try {
    result = await read('docs/result.json');
  } catch {
    return; // no published run in this checkout
  }
  const unregistered = result.cells
    .filter((c) => c.verdict === 'wrong')
    .map((c) => `${c.shape}/${c.subject}`)
    .filter((key) => !register[key]);
  assert.deepEqual(unregistered, [],
    `the published run reports findings with no registered identifier: ${unregistered.join(', ')}`);
});

test('SECURITY.md counts the findings that still stand', async () => {
  // The section said "every one of them reads none", written when five
  // findings stood. Four were withdrawn, and a withdrawn finding leaves the
  // disclosure register, so the sentence described a page that no longer
  // existed. The count comes from the register here.
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

  const register = JSON.parse(
    await fs.readFile(path.join(root, 'corpus/findings.json'), 'utf8'));
  const standing = Object.values(register.assigned).filter((f) => f.status !== 'withdrawn');
  const withdrawn = Object.values(register.assigned).filter((f) => f.status === 'withdrawn');

  const words = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
  const security = await fs.readFile(path.join(root, 'SECURITY.md'), 'utf8');

  // Written for the state the register is actually in. It has been three
  // states now: five standing, one standing and four withdrawn, and all five
  // withdrawn, and the sentence has had to be rewritten for each. It is
  // derived here rather than counted by eye for that reason.
  const raised = Object.keys(register.assigned).length;
  if (!standing.length) {
    assert.ok(
      security.includes(
        `published ${words[raised]} findings and withdrawn all ${words[raised]}`),
      `all ${raised} findings were withdrawn and SECURITY.md does not say so`);
  } else {
    const Word = (n) => words[n][0].toUpperCase() + words[n].slice(1);
    assert.ok(
      security.includes(`${Word(standing.length)} finding stands on the report`)
      || security.includes(`${Word(standing.length)} findings stand on the report`),
      `${standing.length} findings stand and SECURITY.md does not say so`);
    assert.ok(
      security.includes(`The other ${words[withdrawn.length]} were withdrawn`),
      `${withdrawn.length} findings were withdrawn and SECURITY.md does not say so`);
  }

  // And the one that stands is in the disclosure register, which is where the
  // promise is kept or visibly not kept.
  const disclosures = JSON.parse(
    await fs.readFile(path.join(root, 'corpus/disclosures.json'), 'utf8'));
  for (const [key, finding] of Object.entries(register.assigned)) {
    const listed = disclosures.disclosures[key] !== undefined;
    assert.equal(listed, finding.status !== 'withdrawn',
      finding.status === 'withdrawn'
        ? `${key} was withdrawn and is still in the disclosure register`
        : `${key} stands and is not in the disclosure register`);
  }
});

test('a wrong cell cannot be published without a disclosure beside it', async () => {
  // SECURITY.md promises that a finding reaches the maintainers before it
  // reaches the page. That promise was kept by hand, and by hand it was broken:
  // five findings went onto the page and to nobody, and four of the five were
  // wrong. The page refuses to carry one now, and this is the test that holds
  // the refusal, because a rule nothing enforces is a sentence in a document.
  const { buildReport } = await import('../src/report.mjs');
  const corpus = await (await import('../src/runner.mjs')).loadCorpus();
  // docs/result.json, not out/: the published run is committed and a fresh
  // clone has no out/ at all, where this read used to fail with ENOENT and
  // take the test with it. The published run is also the right fixture:
  // whatever it carries is what the rule has to hold.
  const real = await read('docs/result.json');

  // The same run with one cell turned from agreement into an accusation.
  const accusing = {
    ...real,
    cells: real.cells.map((c, i) => (i === real.cells.findIndex((x) => x.verdict === 'handled')
      ? { ...c, verdict: 'wrong', severity: 'medium' }
      : c)),
    tally: { ...real.tally, handled: real.tally.handled - 1, wrong: real.tally.wrong + 1 },
  };
  const accused = accusing.cells.find((c) => c.verdict === 'wrong');
  assert.ok(accused, 'the fixture needs a wrong cell to be a test of anything');
  assert.ok(
    !(corpus.disclosures ?? {})[`${accused.shape}/${accused.subject}`],
    'this cell must have no disclosure, or the test proves nothing',
  );

  assert.throws(
    () => buildReport(accusing, corpus, null, null),
    (e) => e.reportFault === true && /disclosures\.json/.test(e.message),
    'a wrong cell with no disclosure must stop the page being built',
  );

  // And the real run, which accuses nobody, still builds.
  assert.doesNotThrow(() => buildReport(real, corpus, null, null));
});
