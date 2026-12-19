// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The verdict model.
//
// Five verdicts, and the distinction between two of them is the whole reason
// this kit exists.
//
//   handled     the subject's answer matches the ledger
//   crashed     the subject raised an error, which at least its operator sees
//   wrong       the subject answered, the answer disagrees with the ledger, and
//               nothing anywhere says so
//   undefined   the subject has no way to see this at all, so there is nothing
//               to grade
//   unmeasured  the measurement could not be taken, and this says nothing
//               whatever about the subject
//
// A crash is a better outcome than a wrong answer. Software that stops tells
// somebody. Software that returns a confident wrong number tells nobody, and
// the error travels downstream into balances, reports and reconciliations. The
// kit is built to separate those two cases rather than lump them as failures.
//
// The fifth verdict is the one that keeps the other four honest. Four of them
// are statements about the subject; a kit that cannot take a measurement has no
// statement to make and must say so. Without it, a network this project does
// not control gets to put words in the subject's mouth: testnet history is
// cleared to the genesis ledger a few times a year, and on the morning after
// such a reset every transaction in this corpus is simply gone. Reported as
// anything but unmeasured, that morning would publish dozens of findings
// against software that did nothing wrong, which is precisely the silent,
// confident, wrong answer the rest of this file is about. The same applies to a
// connection that never arrived or a request refused for coming too fast.
//
// A subject reports its own situation and the runner grades it:
//
//   { value }                it produced an answer -> handled or wrong
//   { absent: reason }       it serves a record here, and the field is simply
//                            not in it -> wrong, because the omission is silent
//   { unsupported: reason }  it has no surface for this at all -> undefined
//   { unmeasured: reason }   the question could not be put -> unmeasured
//   throws                   -> crashed

export const VERDICTS = ['handled', 'crashed', 'wrong', 'undefined', 'unmeasured'];
export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'none'];

/** Whether a value is one of the four shapes a subject may reply with. */
export function isReply(reply) {
  return Boolean(reply) && typeof reply === 'object'
    && ('value' in reply || 'absent' in reply || 'unsupported' in reply
      || 'unmeasured' in reply);
}

/** Values are compared as text, so that a BigInt, a number and a string agree. */
export function sameValue(a, b) {
  if (a === null || a === undefined || b === null || b === undefined) {
    return a === b;
  }
  // Arrays are objects, and null has already been returned above, so the two
  // Array.isArray calls that used to open this condition could never decide
  // it. scripts/mutate.mjs reported five mutations of this line that no check
  // noticed, and they were not test gaps: inverting a term that cannot change
  // the result is not a change. A condition with terms that cannot fail is a
  // condition nobody can reason about.
  if (typeof a === 'object' || typeof b === 'object') {
    return JSON.stringify(normalise(a)) === JSON.stringify(normalise(b));
  }
  // Numbers and strings are interchangeable on purpose: the whole reason this
  // kit exists is that a large integer arrives as a string from one reader and
  // a number from another, and calling that a disagreement would bury the real
  // ones. Booleans are not part of that bargain. Comparing them as text let a
  // reader answer the string "false" where the ledger says the boolean false
  // and be graded correct, and a yes/no field returned as text is exactly the
  // type confusion a conformance kit is supposed to catch.
  if (typeof a === 'boolean' || typeof b === 'boolean') return a === b;

  return String(a) === String(b);
}

function normalise(v) {
  if (Array.isArray(v)) return v.map(normalise);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, normalise(v[k])]));
  }
  if (typeof v === 'bigint' || typeof v === 'number') return String(v);
  return v;
}

/**
 * Grade one subject's reply about one shape.
 *
 * @param {object} shape    the shape record, carrying primary and severity
 * @param {object} truth    the fixture's canonical answer
 * @param {object} reply    what the subject reported
 */
export function grade(shape, truth, reply) {
  // A reply names exactly one of the four states. The checks below are a
  // first-match chain, so a reply naming two let the adapter pick which one
  // applied: set unmeasured beside a wrong value and the wrong value is never
  // looked at, which is an opt-out from grading that the measured subject
  // never agreed to. A reason that is present but empty is the same fault in
  // reverse, because an empty string is falsy and falls through into grading.
  //
  // Both are the kit misreporting itself, so both are its own fault.
  if (reply && typeof reply === 'object') {
    const STATES = ['value', 'absent', 'unsupported', 'unmeasured'];
    const named = STATES.filter((k) => k in reply);
    if (named.length > 1) {
      return {
        verdict: 'crashed',
        severity: 'none',
        detail: `the adapter named ${named.join(' and ')} in one reply, so which one applies `
          + 'is the adapter\'s choice rather than the ledger\'s; name exactly one',
        adapter_fault: true,
      };
    }
    const reason = named.find((k) => k !== 'value');
    if (reason && (typeof reply[reason] !== 'string' || !reply[reason].trim())) {
      return {
        verdict: 'crashed',
        severity: 'none',
        detail: `the adapter reported ${reason} with no reason, which reads as no answer at `
          + 'all and would have been graded against the subject; give a reason',
        adapter_fault: true,
      };
    }
    // An answer is a document keyed by the names in the shape's primary list.
    // A value that is not one cannot carry those keys, so every key read off
    // it is missing and the subject was graded wrong on all of them: a reader
    // that answered perfectly well appeared on the report as a defect because
    // its adapter handed the grader a number, a string, a list or a null.
    //
    // The kit promises that a broken harness is never reported against the
    // software under test, and this was the hole in it.
    if ('value' in reply
      && (reply.value === null
        || typeof reply.value !== 'object'
        || Array.isArray(reply.value))) {
      const was = reply.value === null ? 'null'
        : Array.isArray(reply.value) ? 'a list'
          : `a ${typeof reply.value}`;
      return {
        verdict: 'crashed',
        severity: 'none',
        detail: `the adapter answered with ${was} rather than an object keyed by `
          + `${shape.primary.join(', ')}, so there was nothing to compare and the subject `
          + 'would have been graded wrong on every key',
        adapter_fault: true,
      };
    }
  }

  // Checked before everything else on purpose. A measurement that could not be
  // taken must never fall through into a branch that grades the subject, and
  // putting it first means no later condition can claim it by accident.
  if (reply?.unmeasured) {
    return {
      verdict: 'unmeasured',
      severity: 'none',
      detail: reply.unmeasured,
      // Named so that nothing downstream can read this as a finding: the page,
      // the tally and the result hash all key off the verdict, and a reader of
      // the raw result should not have to infer that this says nothing about
      // the subject.
      says_nothing_about_subject: true,
    };
  }

  if (reply?.unsupported) {
    return {
      verdict: 'undefined',
      severity: 'none',
      detail: reply.unsupported,
    };
  }

  if (reply?.absent) {
    return {
      verdict: 'wrong',
      severity: shape.severity_if_wrong,
      detail: reply.absent,
      expected: pick(truth, shape.primary),
      actual: null,
    };
  }

  // A reply that names none of the three is an adapter fault, not an answer.
  // Grading it as wrong would turn a mistake in this kit into an accusation
  // against somebody else's software, which is the failure this project exists
  // to describe. It is reported as a fault of the adapter instead.
  if (!reply || typeof reply !== 'object' || !('value' in reply)) {
    return {
      verdict: 'crashed',
      severity: 'low',
      detail: 'the adapter returned a reply naming none of value, absent, unsupported '
        + 'or unmeasured: '
        + `${JSON.stringify(reply)?.slice(0, 120)}`,
      adapter_fault: true,
    };
  }

  // A shape that grades on nothing grades everything as correct: with an empty
  // primary the filter below returns an empty list and every answer, including
  // nonsense, comes back handled. The corpus check guards this, but it runs in
  // a script the measuring commands do not call, and the engine should not be
  // able to hand out a pass for a question it never asked.
  if (!shape.primary?.length) {
    return {
      verdict: 'crashed',
      severity: 'none',
      detail: 'this shape compares on nothing, so it cannot grade anybody; give it a primary key',
      adapter_fault: true,
    };
  }

  const expected = pick(truth, shape.primary);

  // A key the corpus does not answer cannot grade anybody. pick() fills a
  // missing key with null, and a null never equals a real answer, so a fixture
  // with no ground truth graded every reader wrong on it: deleting one
  // fixture's answer produced five wrong verdicts at critical severity, each
  // rendered as a finding against somebody else's software with a transaction
  // link and a reproduction line beside it. docs/adapters.md calls a false
  // accusation the most serious defect this project can produce, and the only
  // guard against it ran in a separate script that the measuring commands do
  // not call.
  //
  // This is the kit failing, not the reader, so it is reported the way every
  // other kit fault is.
  const ungraded = shape.primary.filter((k) => truth?.[k] === undefined);
  if (ungraded.length) {
    return {
      verdict: 'crashed',
      severity: 'none',
      detail: `the corpus has no answer for ${ungraded.join(', ')}, so this shape cannot grade `
        + 'anybody; re-capture the fixture',
      adapter_fault: true,
    };
  }


  const actual = reply.value ?? {};
  const disagreements = shape.primary.filter((k) => !sameValue(expected[k], actual[k]));

  if (disagreements.length === 0) {
    return { verdict: 'handled', severity: 'none', expected, actual };
  }

  return {
    verdict: 'wrong',
    severity: shape.severity_if_wrong,
    detail: `disagrees on ${disagreements.join(', ')}`,
    expected,
    actual: Object.fromEntries(shape.primary.map((k) => [k, actual[k] ?? null])),
  };
}

export function crashed(error) {
  const out = {
    verdict: 'crashed',
    // A crash is visible, so it does not carry the shape's silent-failure
    // severity. It is still a defect, but one its operator can see.
    severity: 'low',
    detail: String(error?.message ?? error).slice(0, 300),
  };
  // A failure this kit caused, carried through from wherever raised it, so that
  // the page does not put the kit's own mistake on the subject's name.
  if (error?.adapter_fault) out.adapter_fault = true;
  return out;
}

function pick(answer, keys) {
  return Object.fromEntries(keys.map((k) => [k, answer?.[k] ?? null]));
}
