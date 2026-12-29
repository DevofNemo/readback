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
//
// A cell this kit's own adapter broke on is the same thing wearing a worse
// disguise. The run records it as a crash, because a crash is what happened,
// and marks it as our fault. Compared against a baseline where the subject
// agreed, an unmarked crash reads as a regression in the subject: this kit
// publishing a defect in someone else's library that belongs to the adapter in
// front of it. So the fault travels with the verdict here, and lands in a list
// of its own that stops nothing.

const AGREED = 'handled';
const NOT_COVERED = 'undefined';
const NOT_MEASURED = 'unmeasured';
/** Not a verdict: a cell this kit's own adapter broke on. */
export const KIT_FAULT = 'kit-fault';
const BROKEN = new Set(['wrong', 'crashed']);

/** Verdicts of a run, as shape -> subject -> verdict. */
export function verdictsOf(result) {
  // A result document, or a plain sentence saying it is not one. Both of these
  // read a file the person named on the command line, and a file that parses as
  // JSON without being a result used to come back as `result.cells is not
  // iterable`, which names neither the file nor what was expected of it.
  if (result === null || typeof result !== 'object' || !Array.isArray(result.cells)) {
    throw new Error('not a result document: it carries no cells'
      + `${result === null || typeof result !== 'object'
        ? ` (${result === null ? 'null' : typeof result})` : ''}`);
  }
  // Through a Map, because a plain object takes a shape named __proto__ as an
  // instruction rather than as a key.
  const rows = new Map();
  for (const cell of result.cells) {
    if (!rows.has(cell.shape)) rows.set(cell.shape, new Map());
    rows.get(cell.shape).set(cell.subject, cell.adapter_fault ? KIT_FAULT : cell.verdict);
  }
  return Object.fromEntries([...rows].map(([shape, row]) => [shape, Object.fromEntries(row)]));
}

/**
 * What changed between two sets of verdicts.
 *
 * @param {object} before  the baseline's verdicts
 * @param {object} after   this run's verdicts
 */
export function compare(before, after) {
  // Two maps of shape to subject to verdict. Anything else is said plainly
  // here rather than reached for and found missing several lines down.
  for (const [what, side] of [['baseline', before], ['this run', after]]) {
    if (side === null || typeof side !== 'object' || Array.isArray(side)) {
      throw new Error(`the ${what} is ${side === null ? 'null'
        : Array.isArray(side) ? 'a list' : `a ${typeof side}`}`
        + ', not a map of shape to subject to verdict');
    }
  }
  const regressions = [];
  const coverageLost = [];
  const coverageGained = [];
  const fixed = [];
  const changed = [];
  const added = [];
  const missing = [];
  const unmeasurable = [];
  const kitFaults = [];

  for (const shape of Object.keys(after)) {
    // Each shape holds a map of subject to verdict. A shape holding null, a
    // string or a list broke the loop below with a message naming none of
    // them, and both of these documents are files a person names on the
    // command line.
    if (after[shape] === null || typeof after[shape] !== 'object' || Array.isArray(after[shape])) {
      throw new Error(`shape ${shape} in this run holds `
        + `${after[shape] === null ? 'null' : Array.isArray(after[shape]) ? 'a list' : `a ${typeof after[shape]}`}`
        + ', not a map of subject to verdict');
    }
    for (const subject of Object.keys(after[shape])) {
      const was = before[shape]?.[subject];
      const now = after[shape][subject];

      if (was === undefined) {
        if (now !== NOT_COVERED) added.push({ shape, subject, now });
        continue;
      }
      if (was === now) continue;

      if (now === KIT_FAULT) { kitFaults.push({ shape, subject, was }); continue; }
      if (now === NOT_MEASURED) { unmeasurable.push({ shape, subject, was }); continue; }
      if (was === AGREED && BROKEN.has(now)) { regressions.push({ shape, subject, was, now }); continue; }
      if (was === AGREED && now === NOT_COVERED) { coverageLost.push({ shape, subject }); continue; }
      if (BROKEN.has(was) && now === AGREED) { fixed.push({ shape, subject, was }); continue; }
      if (was === NOT_COVERED && now !== NOT_COVERED) { coverageGained.push({ shape, subject, now }); continue; }
      changed.push({ shape, subject, was, now });
    }
  }

  for (const shape of Object.keys(before)) {
    // The same again for the baseline. The generated-input test reached the
    // loop above and not this one, which is the ordinary reason a second
    // instance of a fixed defect survives: nothing went looking for it.
    if (before[shape] === null || typeof before[shape] !== 'object'
      || Array.isArray(before[shape])) {
      throw new Error(`shape ${shape} in the baseline holds `
        + `${before[shape] === null ? 'null' : Array.isArray(before[shape]) ? 'a list' : `a ${typeof before[shape]}`}`
        + ', not a map of subject to verdict');
    }
    for (const subject of Object.keys(before[shape])) {
      if (after[shape]?.[subject] === undefined) missing.push({ shape, subject });
    }
  }

  return {
    regressions, coverageLost, coverageGained, fixed, changed, added, missing,
    unmeasurable, kitFaults,
  };
}

/**
 * Whether a run put nothing to a reader the baseline has agreeing with the ledger.
 *
 * One fault or one missing answer stops nothing, as above. When every cell is
 * one, there was no measurement to compare, and saying that nothing regressed
 * would be true of any adapter that returns nothing at all.
 */
export function nothingMeasured(before, after) {
  const pairs = (rows) => Object.values(rows ?? {}).flatMap((row) => Object.entries(row ?? {}));
  const now = pairs(after);
  if (now.some(([, v]) => v === AGREED || BROKEN.has(v))) return false;
  const subjects = new Set(now.map(([subject]) => subject));
  return pairs(before).some(([subject, v]) => v === AGREED && subjects.has(subject));
}

/** Whether a comparison should stop a build. */
export function failed(comparison, { strict = false } = {}) {
  if (comparison === null || typeof comparison !== 'object'
    || !Array.isArray(comparison.regressions) || !Array.isArray(comparison.coverageLost)) {
    throw new Error('not a comparison: it carries no regressions and no lost coverage');
  }
  if (comparison.regressions.length > 0) return true;
  return strict && comparison.coverageLost.length > 0;
}
