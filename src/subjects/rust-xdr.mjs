// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Subject: the Rust XDR crate.
//
// A separate program, built from readers/rust, decoding the same stored XDR
// with the stellar-xdr crate. This is the closest subject to the canonical
// decoder, which makes it the most interesting one to disagree with: the
// canonical decoder is the Stellar CLI, which wraps this same crate, so a
// disagreement here would mean the kit's own ground truth needs looking at
// before anybody else's software does.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ask, requestFor, binaryExists } from '../external.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BINARY = process.env.READBACK_RUST_BINARY
  ?? path.join(root, 'readers', 'rust', 'target', 'release', 'readback-rust');

export default {
  id: 'rust-xdr',
  subject_class: 'sdk',
  describe: 'the stellar-xdr crate reading stored XDR, as a separate program',
  version: 'stellar-xdr 30.0.0',

  async available() {
    if (await binaryExists(BINARY)) return true;
    return { reason: 'readers/rust is not built; run `npm run build:readers` or `cargo build --release` in readers/rust' };
  },

  async answer(shape, fixture) {
    return ask(BINARY, requestFor(shape, fixture));
  },
};
