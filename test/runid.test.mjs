// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The run id is the key a record is held under on the ledger. Two different
// runs under one id would be one record vouching for both.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { READER_SOURCES, adapterDigest, filesDigest, runIdFor } from '../src/runid.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const doc = (over = {}) => ({
  corpus_version: '0.1.0', corpus_digest: 'abc', network: 'net',
  subjects: [{ id: 'a', version: '1' }, { id: 'b', version: '2' }], ...over,
});

test('the id of the published run is the one the record names', async () => {
  const read = async (p) => JSON.parse(await fs.readFile(path.join(root, p), 'utf8'));
  const record = await read('corpus/attestation.json');
  assert.equal(runIdFor(await read('docs/result.json'), record.adapters), record.run_id);
});

test('every part of a run reaches its id', () => {
  const ids = [
    runIdFor(doc(), 'x'),
    runIdFor(doc(), 'y'),
    runIdFor(doc({ corpus_version: '0.2.0' }), 'x'),
    runIdFor(doc({ corpus_digest: 'abd' }), 'x'),
    runIdFor(doc({ network: 'other' }), 'x'),
    runIdFor(doc({ subjects: [{ id: 'a', version: '1' }] }), 'x'),
    runIdFor(doc({ subjects: [{ id: 'a', version: '1' }, { id: 'b', version: '3' }] }), 'x'),
  ];
  assert.equal(new Set(ids).size, ids.length);
});

test('the order the readers were loaded in does not reach it', () => {
  const { subjects } = doc();
  assert.equal(runIdFor(doc({ subjects: [...subjects].reverse() }), 'x'), runIdFor(doc(), 'x'));
});

test('a field cannot imitate the text around it', () => {
  const two = doc({ subjects: [{ id: 'a', version: '1' }, { id: 'b', version: '2' }] });
  for (const version of ['1\nsubject:1:b@1:2', '1\nsubject:b@2']) {
    assert.notEqual(runIdFor(doc({ subjects: [{ id: 'a', version }] }), 'x'), runIdFor(two, 'x'));
  }
});

test('a missing value is not the same as a word for it, and null and undefined are both missing', () => {
  const of = (version) => runIdFor(doc({ subjects: [{ id: 'a', version }] }), 'x');
  assert.equal(of(null), of(undefined));
  for (const word of ['', '-', 'null', 'undefined', 'unversioned']) assert.notEqual(of(null), of(word), word);
  assert.notEqual(runIdFor(doc({ corpus_digest: undefined }), 'x'), runIdFor(doc({ corpus_digest: 'undefined' }), 'x'));
});

test('a document with no list of readers has no id', () => {
  for (const bad of [null, undefined, {}, { subjects: 'a' }]) {
    assert.throws(() => runIdFor(bad, 'x'), /names no subjects/);
  }
  assert.match(runIdFor(doc({ subjects: [null] }), 'x'), /^[0-9a-f]{64}$/);
});

test('moving text from one file to the next moves the digest', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'readback-digest-'));
  try {
    const of = async (a, b) => {
      await fs.writeFile(path.join(dir, 'a'), a);
      await fs.writeFile(path.join(dir, 'b'), b);
      return filesDigest(dir, ['b', 'a']);
    };
    const first = await of('one', 'two');
    assert.notEqual(await of('onet', 'wo'), first);
    assert.notEqual(await of('', 'onetwo'), first);
    assert.equal(await of('one', 'two'), first);
    assert.equal(await filesDigest(dir, ['a', 'b']), first);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('changing any source that decides an answer moves the adapter digest', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'readback-adapters-'));
  try {
    const files = [
      ...(await fs.readdir(path.join(root, 'src/subjects'))).map((f) => `src/subjects/${f}`)
        .filter((f) => f.endsWith('.mjs')),
      ...Object.entries(READER_SOURCES).flatMap(([d, names]) => names.map((f) => `${d}/${f}`)),
      'adapters/wallet-backend/harness.go',
      ...['canonical', 'external', 'runner', 'strkey', 'validate', 'verdict', 'xdrpath'].map((f) => `src/${f}.mjs`),
    ];
    for (const f of files) {
      await fs.mkdir(path.dirname(path.join(dir, f)), { recursive: true });
      await fs.copyFile(path.join(root, f), path.join(dir, f));
    }
    const whole = await adapterDigest(dir);
    assert.equal(whole, await adapterDigest(root));
    for (const f of files) {
      const was = await fs.readFile(path.join(dir, f));
      await fs.appendFile(path.join(dir, f), '\n');
      assert.notEqual(await adapterDigest(dir), whole, f);
      await fs.writeFile(path.join(dir, f), was);
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
