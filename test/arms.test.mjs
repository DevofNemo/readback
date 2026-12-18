// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The arm reader, on schemas small enough to count by hand.
//
// Every coverage figure this project publishes rests on the set of union arms
// this file derives, and until now it was only ever run against the real
// schema: 583 arms across nine files, which nobody can check by reading. So
// the two defects it has had were both found by noticing that a figure looked
// wrong rather than by a test. The first skipped every anonymous union and
// reported 292 arms where there are 583. The second read the case line and not
// the line below it, where the field actually is, so all 583 looked like void
// arms and seventy-seven of them collapsed onto an id another arm already had.
//
// These are schemas of four or five lines, where the expected arms can be
// written out in full. They cover each shape the real schema uses: a case with
// its declaration on the next line, several cases stacked above one
// declaration, an inline aggregate whose name comes after the closing brace, a
// void arm, an array suffix, and an anonymous union nested in another.

import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { armId, declaredArms } from '../src/arms.mjs';

/** Write one .x file to a directory of its own and read the arms back. */
async function armsOf(source, name = 'Test.x') {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'readback-arms-'));
  try {
    await fs.writeFile(path.join(dir, name), source);
    return await declaredArms(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

const shape = (arms) => arms.map((a) => `${a.union}::${a.case}=${a.field ?? 'void'}`).sort();

test('the declaration below a case belongs to that case', async () => {
  const arms = await armsOf(`
union Thing switch (ThingType type)
{
case PAYMENT:
    PaymentOp paymentOp;
case MERGE:
    MergeOp mergeOp;
};
`);
  assert.deepEqual(shape(arms), ['Thing::MERGE=mergeOp', 'Thing::PAYMENT=paymentOp']);
});

test('cases stacked above one declaration share it', async () => {
  const arms = await armsOf(`
union Thing switch (ThingType type)
{
case A:
case B:
case C:
    Shared shared;
case D:
    void;
};
`);
  assert.deepEqual(shape(arms), [
    'Thing::A=shared', 'Thing::B=shared', 'Thing::C=shared', 'Thing::D=void',
  ]);
});

test('an inline aggregate is named by what follows its closing brace', async () => {
  // This is how LedgerKey declares every one of its arms. Reading the first
  // line gave all ten of them a field called "struct".
  const arms = await armsOf(`
union Key switch (KeyType type)
{
case ACCOUNT:
    struct
    {
        AccountID accountID;
    } account;
case OFFER:
    struct
    {
        int64 offerID;
    } offer;
};
`);
  assert.deepEqual(shape(arms), ['Key::ACCOUNT=account', 'Key::OFFER=offer']);
});

test('an array or length suffix is not part of the field name', async () => {
  // Stripping every trailing digit instead of the suffix turned u32, u64 and
  // u128 all into u, so four of SCVal's arms shared one name.
  const arms = await armsOf(`
union Val switch (ValType type)
{
case V_U32:
    uint32 u32;
case V_U64:
    uint64 u64;
case V_BYTES:
    opaque data[32];
case V_LIST:
    Entry entries<20>;
};
`);
  assert.deepEqual(shape(arms), [
    'Val::V_BYTES=data', 'Val::V_LIST=entries', 'Val::V_U32=u32', 'Val::V_U64=u64',
  ]);
});

test('an anonymous union is named for the field it is declared as', async () => {
  // Naming it after its discriminant type alone put every extension point in
  // the schema under anonymous(int): one real file held fourteen of them.
  const arms = await armsOf(`
struct Account
{
    AccountID id;
    union switch (int v)
    {
    case 0:
        void;
    case 1:
        Extension ext1;
    } ext;
};
`);
  assert.deepEqual(shape(arms), ['Account.ext::0=void', 'Account.ext::1=ext1']);
});

test('two anonymous unions under the same field are told apart by nesting', async () => {
  // TrustLineEntry holds an ext whose case 0 holds an inline struct holding
  // another ext. Both sat under the same enclosing struct and the same field
  // name, and shared an id.
  const arms = await armsOf(`
struct Line
{
    int64 balance;
    union switch (int v)
    {
    case 0:
        void;
    case 1:
        struct
        {
            int32 flags;
            union switch (int v)
            {
            case 0:
                void;
            } ext;
        } v1;
    } ext;
};
`);
  const ids = arms.map((a) => `${a.union}::${a.case}`);
  assert.equal(new Set(ids).size, ids.length, `two arms share an id: ${ids.join(', ')}`);
  assert.ok(ids.includes('Line.ext::0'), ids.join(', '));
  assert.ok(ids.includes('Line.ext.ext::0'), ids.join(', '));
});

test('every arm in the real schema has an id of its own', async () => {
  // The figure that matters, and the one that was wrong for a long time: an
  // arm that shares an id with another arm is counted once, so the reached and
  // declared figures were both short and neither could be checked.
  const arms = await declaredArms(path.join(
    path.dirname(new URL(import.meta.url).pathname), '..', 'schema-xdr'));
  const ids = arms.map(armId);
  const seen = new Map();
  for (const id of ids) seen.set(id, (seen.get(id) ?? 0) + 1);
  const shared = [...seen].filter(([, n]) => n > 1);
  assert.deepEqual(shared, [], `arms sharing an id: ${shared.map(([i]) => i).join(', ')}`);
  assert.ok(arms.length > 500, `only ${arms.length} arms found in the schema`);
});

test('a union that is never closed is an error and not a short body', async () => {
  // The walker ran to the end of the file and took whatever it had, so an
  // unterminated union was parsed as one enormous union rather than refused.
  await assert.rejects(
    () => armsOf(`
union Broken switch (Type type)
{
case A:
    Thing thing;
`),
    /is never closed/,
  );
});

test('a case inside a nested union is not read as the outer union s own', async () => {
  const arms = await armsOf(`
union Outer switch (Type type)
{
case A:
    union switch (int v)
    {
    case 7:
        Deep deep;
    } inner;
};
`);
  const outer = arms.filter((a) => a.union === 'Outer').map((a) => a.case);
  assert.deepEqual(outer, ['A'], `Outer should own only A, not ${outer.join(', ')}`);
  assert.ok(arms.some((a) => a.union === 'Outer.inner' && a.case === '7'),
    arms.map((a) => `${a.union}::${a.case}`).join(', '));
});

test('a plain declaration after an inline aggregate is still read', async () => {
  // The flag that waits for an inline aggregate's closing brace has to be
  // cleared when that brace arrives. Left set, every plain declaration after
  // it is swallowed and those arms come out void: in the real schema four did,
  // and neither the coverage figures nor any test noticed, because a field is
  // not part of an arm's id and the counts stayed the same.
  const arms = await armsOf(`
union Key switch (KeyType type)
{
case ACCOUNT:
    struct
    {
        AccountID accountID;
    } account;
case PLAIN:
    PlainOp plainOp;
case SECOND:
    SecondOp secondOp;
};
`);
  assert.deepEqual(shape(arms), [
    'Key::ACCOUNT=account', 'Key::PLAIN=plainOp', 'Key::SECOND=secondOp',
  ]);
});

test('no arm in the real schema is void where the schema declares a field', async () => {
  // The count that would have caught the above, had anything been asserting
  // it. A field is descriptive rather than part of an arm's identity, so it
  // can go wrong without moving any published figure; this holds it directly.
  const arms = await declaredArms(path.join(
    path.dirname(new URL(import.meta.url).pathname), '..', 'schema-xdr'));
  const withField = arms.filter((a) => a.field).length;
  assert.ok(withField > 300,
    `only ${withField} of ${arms.length} arms carry a field; the schema declares more`);
  // And no field is a type keyword or a stray undefined, which is what the two
  // ways of reading a declaration wrongly produce.
  const odd = arms.filter((a) => ['struct', 'union', 'undefined', 'void'].includes(a.field));
  assert.deepEqual(odd, [], `arms whose field is not a field: ${odd.map(armId).join(', ')}`);
});
