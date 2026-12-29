// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The SDK, reached the way a browser reaches it.
//
// The subject imports '@stellar/stellar-sdk' because that is what it is: under
// Node the package resolves, and the report's js-sdk column comes from it. In
// the browser the same library arrives as a script tag that leaves a global
// behind, so the copy of the subject published here has that one import
// specifier pointed at this file and nothing else about it changed.
//
// This file does not implement anything. It hands back the library the page
// loaded, and says so plainly if the page has not loaded it yet, because a
// missing global is otherwise reported as a missing field three calls later.

function sdk() {
  const S = globalThis.StellarSdk;
  if (!S) {
    throw new Error('the Stellar SDK has not been loaded into this page yet');
  }
  return S;
}

/** One export of the library, looked up when it is used rather than on load. */
const late = (name) => new Proxy({}, {
  get: (_, key) => {
    const value = sdk()[name][key];
    return typeof value === 'function' && name !== 'xdr' ? value.bind(sdk()[name]) : value;
  },
  has: (_, key) => key in sdk()[name],
});

export const xdr = late('xdr');
export const StrKey = late('StrKey');
export const SignerKey = late('SignerKey');
export const TransactionBuilder = late('TransactionBuilder');
export const Networks = late('Networks');
