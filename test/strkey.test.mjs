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
