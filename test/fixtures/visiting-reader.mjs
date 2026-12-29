// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
//
// A reader nobody here ships, for the workflow job that uses this project's
// action the way another repository does. It answers one shape from the raw
// bytes, with no library, and says it does not ask the others.

export default {
  id: 'visiting-reader',
  subject_class: 'indexer',
  describe: 'a reader brought in from outside, answering one shape',

  async answer(shape, fixture) {
    if (shape.id !== 'B1') return { unasked: 'this reader answers B1 only' };
    const envelope = Buffer.from(fixture.transactions[0].xdr.envelope, 'base64');
    // The end of a one-payment envelope with one signature: the amount, the
    // transaction's extension point, the signature count, then the signature.
    const tail = 8 + 4 + 4 + 72;
    return { value: { stroops: envelope.readBigInt64BE(envelope.length - tail).toString() } };
  },
};
