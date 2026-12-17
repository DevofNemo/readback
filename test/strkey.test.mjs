// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The strkey decoder is written out in this repository rather than imported,
// so it needs tests of its own. The byte order it handles is the one that
// produced a wrong-looking-but-valid address during development, which is
// exactly the kind of mistake a test should pin down.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeStrkey, encodeStrkey, muxedParts, isMuxed } from '../src/strkey.mjs';

const ACCOUNT = 'GBL5PBR4JJYYDPMJHVKS6I23FTPATYUCRXH4TG3Y5QA4KIEFE6BFBOFF';
const CONTRACT = 'CD2JEREWXPUMFY47U6A5RJ3PW7GZCNSKW222BHB7ZCFDF4TL3FZSC5GN';

test('an account address round trips', () => {
  const { kind, payload } = decodeStrkey(ACCOUNT);
  assert.equal(kind, 'ed25519PublicKey');
  assert.equal(payload.length, 32);
  assert.equal(encodeStrkey('ed25519PublicKey', payload), ACCOUNT);
});

test('a contract address round trips', () => {
  const { kind, payload } = decodeStrkey(CONTRACT);
  assert.equal(kind, 'contract');
  assert.equal(payload.length, 32);
  assert.equal(encodeStrkey('contract', payload), CONTRACT);
});

test('a muxed account yields its subaccount number and its base address', () => {
  const parts = muxedParts(
    'MDMZKJ265KXLPVEAV4JVWAE7C3GV5UBBXSSOAB2CF2L25BWND6VJUAAAAABEZMAW5L2CE');
  assert.equal(parts.kind, 'muxedAccount');
  assert.equal(parts.id, '9876543210');
  // Cross-checked against what Horizon serves as the plain destination of the
  // A1 transaction, so the expectation does not come from this decoder alone.
  assert.equal(parts.base_address, 'GDMZKJ265KXLPVEAV4JVWAE7C3GV5UBBXSSOAB2CF2L25BWND6VJV2IW');
});

test('a subaccount number above the signed 64-bit range survives', () => {
  // The identifier is unsigned, so a value past the signed ceiling has to come
  // back intact rather than wrapping to a negative number.
  const parts = muxedParts(
    'MDQZPLFQMHEBZUTX2FUDLFQIOI5C3QANTI7PR4CVNUWMSZZRPFTAKGMZTGMZTGMZTFLE4');
  assert.equal(parts.id, '1844674407370955161');
});

test('a muxed contract address yields its identifier and its base contract', () => {
  const parts = muxedParts(
    'WD2JEREWXPUMFY47U6A5RJ3PW7GZCNSKW222BHB7ZCFDF4TL3FZSDAAAAAAAAAAAAGOWA');
  assert.equal(parts.kind, 'muxedContract');
  assert.equal(parts.id, '9223372036854775809');
  assert.equal(parts.base_address, CONTRACT);
});

test('the strkey payload puts the body before the identifier', () => {
  // The XDR struct is the other way round. Encoding the XDR byte order instead
  // of the strkey byte order yields a well-formed address that names something
  // else, with no error anywhere, so the order is asserted rather than assumed.
  const body = decodeStrkey(CONTRACT).payload;
  const id = Buffer.alloc(8);
  id.writeBigUInt64BE(9223372036854775809n);

  const right = encodeStrkey('muxedContract', Buffer.concat([body, id]));
  const wrong = encodeStrkey('muxedContract', Buffer.concat([id, body]));

  assert.equal(right, 'WD2JEREWXPUMFY47U6A5RJ3PW7GZCNSKW222BHB7ZCFDF4TL3FZSDAAAAAAAAAAAAGOWA');
  assert.notEqual(right, wrong);
  // Both decode cleanly, which is the whole danger.
  assert.equal(decodeStrkey(wrong).kind, 'muxedContract');
});

test('a corrupted address fails its checksum instead of decoding', () => {
  const broken = `${ACCOUNT.slice(0, -1)}${ACCOUNT.at(-1) === 'A' ? 'B' : 'A'}`;
  assert.throws(() => decodeStrkey(broken), /checksum/);
});

test('a plain address is not treated as muxed', () => {
  assert.equal(isMuxed(ACCOUNT), false);
  assert.equal(isMuxed(CONTRACT), false);
  assert.equal(isMuxed('MDMZKJ265KXLPVEAV4JVWAE7C3GV5UBBXSSOAB2CF2L25BWND6VJUAAAAABEZMAW5L2CE'), true);
  assert.throws(() => muxedParts(ACCOUNT), /not a muxed address/);
});

test('a payload of the wrong length is refused in both directions', () => {
  // The checksum covers whatever bytes are present, so a short payload yields
  // an address that looks perfectly well formed. Nothing but a length check
  // catches it.
  assert.throws(() => encodeStrkey('ed25519PublicKey', Buffer.alloc(31)),
    /carries 32 payload bytes, not 31/);
  assert.throws(() => encodeStrkey('contract', Buffer.alloc(33)),
    /carries 32 payload bytes, not 33/);
  assert.throws(() => encodeStrkey('muxedAccount', Buffer.alloc(32)),
    /carries 40 payload bytes, not 32/);

  // A claimable balance carries a type byte ahead of its hash.
  const balance = encodeStrkey('claimableBalance',
    Buffer.concat([Buffer.from([0]), Buffer.alloc(32, 7)]));
  assert.equal(balance[0], 'B');
  assert.equal(decodeStrkey(balance).payload.length, 33);
});

test('an address of valid checksum but wrong length does not decode', () => {
  // Built the way a careless implementation would build it: the checksum is
  // computed over the short payload, so every check except the length passes.
  // The checksum is written out here rather than imported, which also makes the
  // module's own CRC answerable to a second implementation.
  const xmodem = (buf) => {
    let crc = 0;
    for (const byte of buf) {
      crc ^= byte << 8;
      for (let i = 0; i < 8; i += 1) {
        crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
      }
    }
    return crc & 0xffff;
  };
  const b32 = (buf) => {
    const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    let bits = 0; let value = 0; let out = '';
    for (const byte of buf) {
      value = (value << 8) | byte; bits += 8;
      while (bits >= 5) { bits -= 5; out += A[(value >> bits) & 31]; }
    }
    if (bits > 0) out += A[(value << (5 - bits)) & 31];
    return out;
  };

  // First, the two checksums must agree on an address the module accepts.
  const legal = encodeStrkey('ed25519PublicKey', Buffer.alloc(32, 1));
  const body = Buffer.concat([Buffer.from([6 << 3]), Buffer.alloc(32, 1)]);
  const sum = Buffer.alloc(2);
  sum.writeUInt16LE(xmodem(body));
  assert.equal(b32(Buffer.concat([body, sum])), legal,
    'the independent checksum disagrees with the one in the module');

  // Now the same construction with twenty payload bytes instead of thirty-two.
  const shortBody = Buffer.concat([Buffer.from([6 << 3]), Buffer.alloc(20, 1)]);
  const shortSum = Buffer.alloc(2);
  shortSum.writeUInt16LE(xmodem(shortBody));
  const forged = b32(Buffer.concat([shortBody, shortSum]));
  assert.equal(forged[0], 'G', 'the forged address still reads as an account');
  assert.throws(() => decodeStrkey(forged), /payload bytes/,
    'a checksum-valid address of the wrong length decoded anyway');
});

test('the base32 coder survives payloads long enough to overflow a 32-bit accumulator', () => {
  // Both coders shift a running accumulator, and JavaScript bitwise operators
  // work on 32 bits. Only the low bits are ever read back, so the wrap is
  // harmless, and a round trip over the longest payload is what says so.
  const long = Buffer.alloc(40);
  for (let i = 0; i < long.length; i += 1) long[i] = (i * 37 + 11) & 0xff;
  const address = encodeStrkey('muxedAccount', long);
  assert.deepEqual([...decodeStrkey(address).payload], [...long]);
});
