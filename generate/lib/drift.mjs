// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Where a re-captured fixture differs from the stored one.
//
// Its own module rather than a function inside capture.mjs, because capture
// runs on import and a test that imported it would re-fetch the corpus.

/**
 * What differs between a stored fixture and a freshly captured one.
 *
 * Returns 'the meta bytes' when every difference outside the capture timestamp
 * is in a transaction's meta, and otherwise the paths that differ. The
 * comparison is on the stored shape and not on decoded XDR, so it says where
 * the bytes differ and claims nothing about which field inside them moved: a
 * corpus builder that read the bytes with a subject's decoder would be letting
 * a subject into the corpus, and the canonical decoder has already given its
 * reading in the same pass, as truth.answer.
 */
export function describeDrift(was, now) {
  const paths = [];
  const walk = (a, b, at) => {
    if (paths.length > 4) return;
    if (a === b) return;
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
      paths.push(at);
      return;
    }
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      walk(a[k], b[k], at ? `${at}.${k}` : k);
    }
  };
  walk(was, now, '');
  const real = paths.filter((at) => at !== 'captured_at');
  if (!real.length) return 'the capture timestamp';
  if (real.every((at) => /\.xdr\.meta$/.test(at))) return 'the meta bytes';
  return real.join(', ');
}
