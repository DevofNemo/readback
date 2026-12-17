// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Subject: the Go SDK.
//
// A separate program, built from readers/go, decoding the same stored XDR with
// github.com/stellar/go-stellar-sdk. It covers the groups where the answer
// depends on how a language carries numbers, and says so plainly for the rest.
//
// The point of having it is not coverage. It is that an expected answer which
// three decoders in three languages all agree on is an expected answer, and a
// disagreement between them is a finding that matters more than any single
// reading.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ask, requestFor, binaryExists } from '../external.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BINARY = process.env.READBACK_GO_BINARY
  ?? path.join(root, 'readers', 'go', 'readback-go');

export default {
  id: 'go-sdk',
  subject_class: 'sdk',
  describe: 'github.com/stellar/go-stellar-sdk reading stored XDR, as a separate program',
  version: 'go-stellar-sdk v0.9.0',

  async available() {
    if (await binaryExists(BINARY)) return true;
    return { reason: 'readers/go is not built; run `npm run build:readers` or `go build` in readers/go' };
  },

  async answer(shape, fixture) {
    return ask(BINARY, requestFor(shape, fixture));
  },
};
