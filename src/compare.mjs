// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Comparing one run's verdicts with an earlier run's.
//
// Kept apart from the script that reads the files and prints the result,
// because what counts as a regression is a judgement this project has to be
// able to defend, and a judgement buried in a command line tool is one nobody
// can test.
//
// The judgement itself: a cell that agreed with the ledger and has stopped
// agreeing is a regression, and nothing else is. Losing coverage, where a
// subject that answered now reports no surface for the question, is reported
// separately and fails only when asked to, because an adapter admitting it
// never really supported a shape is an improvement wearing the clothes of a
// loss. A cell that could not be measured fails nothing at all: the
// measurement did not happen, and a missed measurement is not evidence about
// anybody's software.

const AGREED = 'handled';
const NOT_COVERED = 'undefined';
const NOT_MEASURED = 'unmeasured';
const BROKEN = new Set(['wrong', 'crashed']);

/** Verdicts of a run, as shape -> subject -> verdict. */
export function verdictsOf(result) {
  const out = {};
  for (const cell of result.cells) {
    out[cell.shape] ??= {};
    out[cell.shape][cell.subject] = cell.verdict;
  }
  return out;
}

/**
 * What changed between two sets of verdicts.
 *
 * @param {object} before  the baseline's verdicts
 * @param {object} after   this run's verdicts
 */
export function compare(before, after) {
  const regressions = [];
  const coverageLost = [];
  const coverageGained = [];
  const fixed = [];
  const changed = [];
  const added = [];
  const missing = [];
  const unmeasurable = [];

  for (const shape of Object.keys(after)) {
    for (const subject of Object.keys(after[shape])) {
      const was = before[shape]?.[subject];
      const now = after[shape][subject];

      if (was === undefined) {
        if (now !== NOT_COVERED) added.push({ shape, subject, now });
        continue;
      }
      if (was === now) continue;

      if (now === NOT_MEASURED) { unmeasurable.push({ shape, subject, was }); continue; }
      if (was === AGREED && BROKEN.has(now)) { regressions.push({ shape, subject, was, now }); continue; }
      if (was === AGREED && now === NOT_COVERED) { coverageLost.push({ shape, subject }); continue; }
      if (BROKEN.has(was) && now === AGREED) { fixed.push({ shape, subject, was }); continue; }
      if (was === NOT_COVERED && now !== NOT_COVERED) { coverageGained.push({ shape, subject, now }); continue; }
      changed.push({ shape, subject, was, now });
    }
  }

  for (const shape of Object.keys(before)) {
    for (const subject of Object.keys(before[shape])) {
      if (after[shape]?.[subject] === undefined) missing.push({ shape, subject });
    }
  }

  return { regressions, coverageLost, coverageGained, fixed, changed, added, missing, unmeasurable };
}

/** Whether a comparison should stop a build. */
export function failed(comparison, { strict = false } = {}) {
  if (comparison.regressions.length > 0) return true;
  return strict && comparison.coverageLost.length > 0;
}
