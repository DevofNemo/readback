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
//   { absent: reason }       it serves a record here, the field belongs to its
//                            own model, and the field is simply not in it ->
//                            wrong, because the omission is silent
//   { elsewhere: reason }    it serves the answer in another form, and reading
//                            it costs a decode -> undefined, because a
//                            representation that does not carry an answer is
//                            not a reader that answers wrongly
//   { unsupported: reason }  it has no surface for this at all -> undefined
//   { unasked: reason }      this kit's adapter does not put this question to
//                            it -> undefined, marked as this kit's gap rather
//                            than the reader's
//   { unmeasured: reason }   the question could not be put -> unmeasured
//   throws                   -> crashed
//
// unsupported and unasked both land on not covered and they are not the same
// statement. unsupported is about the software: it has no surface for the
// question. unasked is about this kit: the adapter was written for part of the
// corpus and has never asked. Nearly two hundred of the three hundred and
// twenty-four cells here are not covered, which is the largest figure on the
// page, and most of it was the second kind published in the shape of the first:
// under a library's name, in a grid, "this reader covers the amount and result
// groups only" reads as a gap in the library, when the library can decode a
// muxed address perfectly well and nobody has asked it to. A kit built to catch
// a confident wrong impression cannot make one about its own coverage.
//
// absent and elsewhere look alike from inside an adapter and are not alike at
// all on a published page. The one open finding of this project's first run
// was graded from absent, and the adapter's own comment beside it read "nothing
// is missing from Horizon; what is missing is a decoded reason ... an
// observation about what reading this record costs, not an accusation that
// Horizon withheld anything". A kit whose headline distinction is between
// answering wrongly and not claiming to answer had published the cost of a
// decode as somebody else's defect, at medium severity, in the only wrong cell
// it had. The split is the fix: absent keeps its accusation and now carries the
// burden that goes with one, and elsewhere says what that finding was actually
// about.

export const VERDICTS = ['handled', 'crashed', 'wrong', 'undefined', 'unmeasured'];
export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'none'];

/** Whether a value is one of the shapes a subject may reply with. */
export function isReply(reply) {
  return Boolean(reply) && typeof reply === 'object'
    && ('value' in reply || 'absent' in reply || 'elsewhere' in reply
      || 'unsupported' in reply || 'unasked' in reply || 'unmeasured' in reply);
}

/**
 * JSON.parse that keeps the digits of an integer no JavaScript number can hold.
 *
 * A Go int64 or a Rust i64 serialises as a bare number. Parsed the ordinary
 * way 9223372036854775807 becomes 9223372036854776000, so a right answer was
 * graded wrong and a wrong one beside it right. An engine that does not hand
 * the reviver its source text gets a refusal rather than a rounded figure.
 */
export function parseExact(text) {
  return JSON.parse(text, (key, v, context) => {
    if (typeof v !== 'number' || !Number.isInteger(v) || Number.isSafeInteger(v)) return v;
    const source = context?.source;
    if (source === undefined) {
      throw new RangeError(`${key || 'a value'} is an integer above 2^53, which JSON numbers do `
        + 'not carry exactly here; send it as a string');
    }
    return /^-?\d+$/.test(source) ? source : v;
  });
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
 * The compared lists whose order says nothing, by shape.
 *
 * Each entry of these names itself, so a reader that returns the right entries
 * in another order is right. Every other list is compared in order, because
 * there the order is part of the answer: the states a trustline passed through,
 * the hops of a route, two lists that are read side by side.
 */
export const ANY_ORDER = {
  A3: ['operation_sources'],
  C3: ['distinct_assets'],
  C5: ['asset_codes'],
  F5: ['states'],
  G4: ['created_entries'],
  H4: ['balances_moved'],
  H7: ['amounts_returned'],
};

const sorted = (v) => (Array.isArray(v)
  ? v.map((x) => JSON.stringify(normalise(x)) ?? 'undefined').sort() : v);

/** An object JSON cannot carry as itself: a promise, a Set, a class instance. */
function isForeign(v) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto !== null && proto !== Object.prototype;
}

/**
 * Grade one subject's reply about one shape.
 *
 * @param {object} shape    the shape record, carrying primary and severity
 * @param {object} truth    the fixture's canonical answer
 * @param {object} reply    what the subject reported
 */
export function grade(shape, truth, reply) {
  // First, before anything reads it. A shape that grades on nothing grades
  // everything as correct: with an empty primary the filter further down
  // returns an empty list and every answer, including nonsense, comes back
  // handled. The corpus check guards this, but it runs in a script the
  // measuring commands do not call, and the engine should not be able to hand
  // out a pass for a question it never asked.
  //
  // It sat two branches lower until a cold read found that the reply-shape
  // checks below name shape.primary in their messages. A shape with no primary
  // and any reply of the form { value: 5 } threw out of grade() on
  // primary.join, and src/runner.mjs wraps the subject call and the grading in
  // one try, so the kit's own TypeError was recorded as the subject crashing,
  // with no adapter_fault beside it: on the subject's row, in the tally, in
  // the result hash and on the page. The guard belongs ahead of every line
  // that touches the field it checks.
  if (!Array.isArray(shape?.primary) || !shape.primary.length) {
    return {
      verdict: 'crashed',
      severity: 'none',
      detail: 'this shape compares on nothing, so it cannot grade anybody; give it a primary key',
      adapter_fault: true,
    };
  }

  // A reply names exactly one of the four states. The checks below are a
  // first-match chain, so a reply naming two let the adapter pick which one
  // applied: set unmeasured beside a wrong value and the wrong value is never
  // looked at, which is an opt-out from grading that the measured subject
  // never agreed to. A reason that is present but empty is the same fault in
  // reverse, because an empty string is falsy and falls through into grading.
  //
  // Both are the kit misreporting itself, so both are its own fault.
  if (reply && typeof reply === 'object') {
    const STATES = ['value', 'absent', 'elsewhere', 'unsupported', 'unasked', 'unmeasured'];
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

  // The same verdict, about this kit rather than about the reader. Counted
  // apart so the page can say how much of its own grid it has never filled in,
  // which is a fact about this corpus's coverage and not about anybody's
  // software.
  if (reply?.unasked) {
    return {
      verdict: 'undefined',
      severity: 'none',
      detail: reply.unasked,
      adapter_scope: true,
      says_nothing_about_subject: true,
    };
  }

  // The answer is in the record, in a form this surface does not decode. The
  // reader is not wrong and it is not silent either: it hands over the bytes
  // and leaves the decoding to whoever wants the answer. That is a cost, and a
  // guide can tell a reader to expect it, but it is not a defect and must not
  // be published as one. It is marked so the page can count these apart from
  // the surfaces that carry no trace of the question at all.
  if (reply?.elsewhere) {
    return {
      verdict: 'undefined',
      severity: 'none',
      detail: reply.elsewhere,
      served_elsewhere: true,
    };
  }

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
  // It sits above the two branches that grade rather than between them. It
  // used to run after the absent branch had already returned, so a reader
  // replying `absent` against a fixture with no answer was still published as
  // wrong at the shape's full severity, which is the accusation this guard
  // exists to stop. A stored null counts as no answer too, because null is how
  // JSON says "nothing" and a verdict derived from it rendered as wrong with
  // its own expected and actual printed identically.
  //
  // This is the kit failing, not the reader, so it is reported the way every
  // other kit fault is.
  // `in` throws on a primitive, and `reply ?? {}` only catches null and
  // undefined: a reader that answered with a bare string or a number reached
  // this line and took the measurement down with a TypeError.
  const replyIsObject = typeof reply === 'object' && reply !== null;
  if (reply?.absent !== undefined || (replyIsObject && 'value' in reply)) {
    const ungraded = shape.primary.filter((k) => {
      const v = has(truth, k) ? truth[k] : undefined;
      return v === undefined || v === null;
    });
    if (ungraded.length) {
      return {
        verdict: 'crashed',
        severity: 'none',
        detail: `the corpus has no answer for ${ungraded.join(', ')}, so this shape cannot grade `
          + 'anybody; re-capture the fixture',
        adapter_fault: true,
      };
    }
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
      detail: 'the adapter returned a reply naming none of value, absent, elsewhere, '
        + `unsupported, unasked or unmeasured: ${describe(reply)}`,
      adapter_fault: true,
    };
  }

  const expected = pick(truth, shape.primary);

  // The compared keys and nothing else. Extra keys are ignored, so they must
  // not reach the result document or the hash over it: a timing or a cyclic
  // object beside a right answer would change one and break the other.
  const given = reply.value;
  const actual = Object.fromEntries(
    shape.primary.filter((k) => has(given, k)).map((k) => [k, given[k] ?? null]));

  // A key the reply does not mention at all is a key this kit did not ask for.
  //
  // The adapter is OUR code. It decides which fields to pull out of the reader
  // and put in the reply, so a primary key absent from the reply says that the
  // adapter never extracted it: it says nothing about whether the reader could
  // have answered. Comparing an absent key against the corpus and calling the
  // difference a wrong answer publishes this kit's gap as a defect in somebody
  // else's software, which is the one outcome this project treats as worse than
  // measuring nothing.
  //
  // This is the same distinction as `unasked`, reached a different way: there
  // the adapter says outright that it did not put the question, here it answers
  // some of the question and is silent on the rest. Both are adapter_scope.
  //
  // A reader's own silence is not this: an adapter reports that as `absent`,
  // which is graded wrong above, because a reader that was asked and had
  // nothing to say is a reader that failed to answer.
  const unaddressed = shape.primary.filter((k) => !has(actual, k));
  if (unaddressed.length) {
    return {
      verdict: 'undefined',
      severity: 'none',
      detail: `this kit's adapter does not extract ${unaddressed.join(', ')} from this reader, `
        + 'so the shape was not fully put to it',
      adapter_scope: true,
      says_nothing_about_subject: true,
      expected,
      actual,
    };
  }

  // A missing await or a library's own number type, one level down. Comparing
  // it as text would call the reader wrong for a slip in the adapter.
  const foreign = shape.primary.find((k) => isForeign(actual[k]));
  if (foreign) {
    return {
      verdict: 'crashed',
      severity: 'none',
      detail: `the adapter returned a ${actual[foreign].constructor?.name ?? 'special object'} for `
        + `${foreign}, which cannot be compared; return text, a number, a boolean, a list or a `
        + 'plain object',
      adapter_fault: true,
    };
  }

  const anyOrder = has(ANY_ORDER, shape.id) ? ANY_ORDER[shape.id] : [];
  const disagreements = shape.primary.filter((k) => (anyOrder.includes(k)
    ? !sameValue(sorted(expected[k]), sorted(actual[k]))
    : !sameValue(expected[k], actual[k])));

  if (disagreements.length === 0) {
    return { verdict: 'handled', severity: 'none', expected, actual };
  }

  return {
    verdict: 'wrong',
    severity: shape.severity_if_wrong,
    detail: `disagrees on ${disagreements.join(', ')}`,
    expected,
    actual,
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
  return Object.fromEntries(keys.map((k) => [k, (has(answer, k) ? answer[k] : null) ?? null]));
}

/**
 * Whether an object carries a key itself, rather than inheriting it.
 *
 * Grading used to read through the prototype chain, which handed out two
 * different wrong verdicts. A shape comparing on `toString` or `constructor`
 * graded an empty answer as correct, because every object inherits those. And
 * any code in this process that writes to Object.prototype, which the adapters
 * cannot rule out since they load third-party SDKs into it, could give every
 * reader an answer it never produced: setting Object.prototype.subaccount_id
 * turned a wrong cell into a handled one. An answer is what a reader put in
 * the object, not what JavaScript left there.
 */
function has(o, k) {
  return o !== null && o !== undefined && Object.hasOwn(Object(o), k);
}

/**
 * A reply as a short string, for a message, whatever it holds.
 *
 * JSON.stringify throws on a BigInt and on a cycle. It was called inside the
 * branch that reports an unreadable reply as this kit's fault, so a reply
 * holding either threw out of grade() instead, and the runner recorded that as
 * the subject crashing, with no adapter_fault on it: the kit's own failure, on
 * somebody else's row, counted as a measurement.
 */
function describe(reply) {
  try {
    return String(JSON.stringify(reply)).slice(0, 120);
  } catch {
    return `a ${typeof reply} this kit could not render`;
  }
}
