// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Buffer, as much of it as one subject uses, for the browser.
//
// The SDK's browser build hands byte fields back as plain Uint8Array rather
// than as Node buffers, and a plain Uint8Array ignores the argument to
// toString: ask for hex and you get "206,192,110". The subject wraps every
// byte value in B() before touching it, so one small Buffer is enough to make
// the same subject file produce the same answers here as it does under Node,
// and the page checks that claim by comparing its own verdicts with the run's.
//
// Deliberately not a Buffer implementation. It covers from, alloc, isBuffer,
// concat and toString in utf8 and hex, because that is everything the subject
// asks for. Anything else should fail loudly rather than quietly return
// something plausible.

class Bytes extends Uint8Array {
  toString(encoding = 'utf8') {
    if (encoding === 'hex') {
      let out = '';
      for (const b of this) out += b.toString(16).padStart(2, '0');
      return out;
    }
    if (encoding === 'utf8' || encoding === 'utf-8') {
      return new TextDecoder('utf-8').decode(this);
    }
    throw new Error(`buffer-shim: no encoding ${encoding}`);
  }
}

function from(value, encoding) {
  if (typeof value === 'string') {
    if (encoding === 'hex') {
      const out = new Bytes(Math.floor(value.length / 2));
      for (let i = 0; i < out.length; i++) out[i] = parseInt(value.substr(i * 2, 2), 16);
      return out;
    }
    if (encoding === 'base64') {
      const raw = atob(value);
      const out = new Bytes(raw.length);
      for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
      return out;
    }
    return new Bytes(new TextEncoder().encode(value));
  }
  if (value instanceof Uint8Array || Array.isArray(value)) {
    return new Bytes(Uint8Array.from(value));
  }
  if (value && typeof value === 'object' && typeof value.length === 'number') {
    return new Bytes(Uint8Array.from(value));
  }
  throw new Error('buffer-shim: cannot make bytes out of that');
}

const Buffer = {
  from,
  alloc: (n) => new Bytes(n),
  isBuffer: (v) => v instanceof Uint8Array,
  concat: (list) => {
    const total = list.reduce((n, b) => n + b.length, 0);
    const out = new Bytes(total);
    let at = 0;
    for (const b of list) { out.set(b, at); at += b.length; }
    return out;
  },
};

export default Buffer;
export { Bytes };
