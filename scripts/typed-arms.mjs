// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Which union arms a value really holds, by type.
//
// The canonical decoder prints JSON, and JSON has lost the types: "success" in
// it could be the arm of any of many results. The JavaScript SDK's decoded
// values keep them, so each union in one says which union it is and which arm
// was taken.
//
// That SDK is also a reader under test here. It grades nobody in this file: a
// wrong count of what the corpus contains is not an answer about a transaction,
// and the count is held to the schema below.

import { xdr } from '@stellar/stellar-sdk';
import { armId } from '../src/arms.mjs';

const plain = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

// One nested extension that the schema names by its position and the SDK by its
// version.
const SDK_NAME = { trustlineentryextext: 'trustlineentryv1ext' };

/**
 * A reader of arms for one parsed schema.
 *
 * @param {object[]} arms  what declaredArms returned
 * @returns {(type: string, bytes: Buffer, into: Set<string>) => void}
 *   decodes one value and adds the id of every arm in it to `into`
 */
export function armReader(arms) {
  const byUnion = new Map();
  for (const arm of arms) {
    const union = SDK_NAME[plain(arm.union)] ?? plain(arm.union);
    if (!byUnion.has(union)) byUnion.set(union, new Map());
    byUnion.get(union).set(plain(arm.case), armId(arm));
  }

  // Every arm is looked up once per union and kept, and one that the schema
  // does not declare stops the count instead of being left out of it.
  const known = new Map();
  const idOf = (value) => {
    const schema = Object.getPrototypeOf(value.constructor)?.schema;
    if (schema?.kind !== 'union') return null;
    const key = `${schema.name}/${value.type}`;
    if (!known.has(key)) {
      const taken = schema.cases.find((c) => c.name === value.type);
      const declared = byUnion.get(plain(schema.name));
      // An extension point switches on a number, which the SDK renders as v0.
      const id = declared?.get(plain(value.type)) ?? declared?.get(String(taken?.discriminant));
      if (!id) throw new Error(`the schema declares no arm for ${key}`);
      known.set(key, id);
    }
    return known.get(key);
  };

  const walk = (value, into) => {
    if (value === null || typeof value !== 'object' || value instanceof Uint8Array) return;
    if (Array.isArray(value)) { for (const v of value) walk(v, into); return; }
    if (typeof value.type === 'string') {
      const id = idOf(value);
      if (id) into.add(id);
    }
    for (const k of Object.keys(value)) walk(value[k], into);
  };
  return (type, bytes, into) => walk(xdr[type].fromXDR(bytes), into);
}

/** The records of a file framed as stellar-core frames its goldens (RFC 1831). */
export function framedRecords(bytes) {
  const out = [];
  let at = 0;
  while (at < bytes.length) {
    const length = bytes.readUInt32BE(at) & 0x7fffffff;
    if (at + 4 + length > bytes.length) throw new Error('the last record is cut short');
    out.push(bytes.subarray(at + 4, at + 4 + length));
    at += 4 + length;
  }
  return out;
}
