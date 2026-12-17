// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Strkey decoding, written out rather than imported.
//
// The canonical decoder renders a muxed account as its strkey, so the
// subaccount number has to be read back out of the address. Doing that here,
// with no library, keeps capture free of the very dependencies it is meant to
// test, and keeps the byte order written down where it can be checked.
//
// The payload order is worth stating plainly, because getting it backwards
// produces a valid-looking address that points somewhere else:
//
//   muxed account   ed25519 (32 bytes) then id (8 bytes, big endian)
//   muxed contract  contract id (32 bytes) then id (8 bytes, big endian)
//
// The XDR structs put the id first. The strkey puts it last, so that the
// address reads as an extension of the plain G- or C-address.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

const VERSION_BYTES = {
  ed25519PublicKey: 6 << 3,     // G
  muxedAccount: 12 << 3,        // M
  contract: 2 << 3,             // C
  claimableBalance: 1 << 3,     // B
  liquidityPool: 11 << 3,       // L
  muxedContract: 22 << 3,       // W
  signedPayload: 15 << 3,       // P
};

/**
 * How many payload bytes each kind carries.
 *
 * Checked in both directions, because a strkey of the wrong length is the
 * failure this file opens by warning about: the checksum covers whatever bytes
 * are there, so a short or long payload still produces an address that looks
 * entirely well formed and passes every test a reader is likely to apply to it.
 * A claimable balance is 33 rather than 32 because its payload carries a type
 * byte ahead of the hash, which is the detail that makes the two encodings of
 * one balance identity disagree in the first place.
 */
const PAYLOAD_BYTES = {
  ed25519PublicKey: 32,
  muxedAccount: 40,
  contract: 32,
  claimableBalance: 33,
  liquidityPool: 32,
  muxedContract: 40,
  // CAP-40 is the one kind whose payload is not a fixed size: 32 bytes of
  // account key, a four-byte declared length, and one to sixty-four bytes of
  // payload padded out to a multiple of four. Every other kind here can be
  // checked against a number; this one has to be checked against its own
  // declared length, which is done in decodeStrkey.
  signedPayload: null,
};

function base32Decode(input) {
  let bits = 0;
  let value = 0;
  const out = [];
  for (const char of input.replace(/=+$/, '')) {
    const index = ALPHABET.indexOf(char);
    if (index === -1) throw new Error(`invalid base32 character ${char}`);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >> bits) & 0xff);
    }
  }
  return Buffer.from(out);
}

// The checksum is CRC16-XModem over the version byte and the payload, stored
// little endian.
function crc16(buffer) {
  let crc = 0x0000;
  for (const byte of buffer) {
    let code = (crc >>> 8) & 0xff;
    code ^= byte & 0xff;
    code ^= code >>> 4;
    crc = ((crc << 8) & 0xffff) ^ ((code << 12) & 0xffff) ^ ((code << 5) & 0xffff) ^ code;
  }
  return crc & 0xffff;
}

/** Decode any strkey to { kind, payload }, verifying its checksum. */
export function decodeStrkey(address) {
  if (typeof address !== 'string' || address.length < 5) {
    throw new Error('not a strkey');
  }
  const bytes = base32Decode(address);
  const version = bytes[0];
  const payload = bytes.subarray(1, bytes.length - 2);
  const checksum = bytes.readUInt16LE(bytes.length - 2);
  if (crc16(bytes.subarray(0, bytes.length - 2)) !== checksum) {
    throw new Error(`strkey ${address.slice(0, 8)}... fails its checksum`);
  }
  const kind = Object.keys(VERSION_BYTES).find((k) => VERSION_BYTES[k] === version);
  if (!kind) throw new Error(`unknown strkey version byte ${version}`);
  const expected = PAYLOAD_BYTES[kind];
  if (expected === null) {
    // 32 bytes of key, four of declared length, then the payload padded to a
    // multiple of four. A length that disagrees with the padding is the defect
    // this kind is famous for, so it is rejected rather than rounded.
    if (payload.length < 36) {
      throw new Error(`${address.slice(0, 8)}... is too short for a signed payload`);
    }
    const declared = payload.readUInt32BE(32);
    if (declared < 1 || declared > 64) {
      throw new Error(`${address.slice(0, 8)}... declares a ${declared}-byte payload, `
        + 'and CAP-40 allows one to sixty-four');
    }
    const padded = Math.ceil(declared / 4) * 4;
    if (payload.length !== 36 + padded) {
      throw new Error(`${address.slice(0, 8)}... declares ${declared} payload bytes, `
        + `which pad to ${padded}, but carries ${payload.length - 36}`);
    }
    return { kind, payload, declared };
  }
  if (payload.length !== expected) {
    throw new Error(`${address.slice(0, 8)}... decodes to a ${kind} of ${payload.length} `
      + `payload bytes, and a ${kind} carries ${expected}`);
  }
  return { kind, payload };
}

/**
 * The subaccount number carried by a muxed account or muxed contract address,
 * as a decimal string, together with the plain address underneath it.
 */
export function muxedParts(address) {
  const { kind, payload } = decodeStrkey(address);
  if (kind !== 'muxedAccount' && kind !== 'muxedContract') {
    throw new Error(`${address.slice(0, 2)}... is a ${kind}, not a muxed address`);
  }
  if (payload.length !== 40) {
    throw new Error(`muxed payload is ${payload.length} bytes, expected 40`);
  }
  const body = payload.subarray(0, 32);
  const id = payload.readBigUInt64BE(32);
  return {
    kind,
    id: id.toString(),
    base_hex: body.toString('hex'),
    base_address: encodeStrkey(kind === 'muxedAccount' ? 'ed25519PublicKey' : 'contract', body),
  };
}

export function encodeStrkey(kind, payload) {
  const version = VERSION_BYTES[kind];
  if (version === undefined) throw new Error(`unknown strkey kind ${kind}`);
  const bytes = Buffer.from(payload);
  const expected = PAYLOAD_BYTES[kind];
  if (bytes.length !== expected) {
    // Refused rather than encoded. An address built from the wrong number of
    // bytes is still checksum-valid, so letting it out would mean this kit
    // comparing somebody's correct answer against an address of its own
    // invention and calling them different.
    throw new Error(`a ${kind} carries ${expected} payload bytes, not ${bytes.length}`);
  }
  const body = Buffer.concat([Buffer.from([version]), bytes]);
  const sum = Buffer.alloc(2);
  sum.writeUInt16LE(crc16(body));
  const full = Buffer.concat([body, sum]);

  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of full) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(value >> bits) & 31];
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function isMuxed(address) {
  return typeof address === 'string' && (address[0] === 'M' || address[0] === 'W');
}
