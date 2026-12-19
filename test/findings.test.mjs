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

  const words = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight'];
  const security = await fs.readFile(path.join(root, 'SECURITY.md'), 'utf8');

  assert.ok(
    security.includes(`${words[standing.length]} finding stands on the report`)
    || security.includes(`${words[standing.length]} findings stand on the report`),
    `${standing.length} findings stand and SECURITY.md does not say so`);
  assert.ok(
    security.includes(`The other ${words[withdrawn.length].toLowerCase()} were withdrawn`),
    `${withdrawn.length} findings were withdrawn and SECURITY.md does not say so`);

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
