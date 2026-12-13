// The verdict model.
//
// Four verdicts, and the distinction between two of them is the whole reason
// this kit exists.
//
//   handled    the subject's answer matches the ledger
//   crashed    the subject raised an error, which at least its operator sees
//   wrong      the subject answered, the answer disagrees with the ledger, and
//              nothing anywhere says so
//   undefined  the subject has no way to see this at all, so there is nothing
//              to grade
//
// A crash is a better outcome than a wrong answer. Software that stops tells
// somebody. Software that returns a confident wrong number tells nobody, and
// the error travels downstream into balances, reports and reconciliations. The
// kit is built to separate those two cases rather than lump them as failures.
//
// A subject reports its own situation and the runner grades it:
//
//   { value }               it produced an answer -> handled or wrong
//   { absent: reason }      it serves a record here, and the field is simply
//                           not in it -> wrong, because the omission is silent
//   { unsupported: reason } it has no surface for this at all -> undefined
//   throws                  -> crashed

export const VERDICTS = ['handled', 'crashed', 'wrong', 'undefined'];
export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'none'];

/** Whether a value is one of the three shapes a subject may reply with. */
export function isReply(reply) {
  return Boolean(reply) && typeof reply === 'object'
    && ('value' in reply || 'absent' in reply || 'unsupported' in reply);
}

/** Values are compared as text, so that a BigInt, a number and a string agree. */
export function sameValue(a, b) {
  if (a === null || a === undefined || b === null || b === undefined) {
    return a === b;
  }
  if (Array.isArray(a) || Array.isArray(b) || typeof a === 'object' || typeof b === 'object') {
    return JSON.stringify(normalise(a)) === JSON.stringify(normalise(b));
  }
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
      detail: 'the adapter returned a reply naming none of value, absent or unsupported: '
        + `${JSON.stringify(reply)?.slice(0, 120)}`,
      adapter_fault: true,
    };
  }

  const expected = pick(truth, shape.primary);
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
  return {
    verdict: 'crashed',
    // A crash is visible, so it does not carry the shape's silent-failure
    // severity. It is still a defect, but one its operator can see.
    severity: 'low',
    detail: String(error?.message ?? error).slice(0, 300),
  };
}

function pick(answer, keys) {
  return Object.fromEntries(keys.map((k) => [k, answer?.[k] ?? null]));
}
