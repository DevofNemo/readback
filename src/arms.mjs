// Reading the XDR definitions, and counting what is in them.
//
// Two scripts need this now: the coverage report, which asks how much of the
// protocol a corpus of fifty-one transactions reaches, and the protocol diff,
// which asks what a new protocol added and whether the corpus reaches any of
// it. Keeping one parser means the two cannot answer differently, which they
// would, because the first version of this got it wrong in a way nobody would
// have noticed twice.
//
// That first version matched `union NAME switch` with a regular expression,
// which silently skipped every anonymous union, including the one that holds
// every operation type. It reported 292 arms where there are 582. A
// denominator that is wrong is worse than no denominator, so this walks the
// braces.

import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Every union arm declared in a directory of .x files, as
 * {union, case, field, file}.
 */
export async function declaredArms(dir) {
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.x')).sort();
  const arms = [];

  for (const file of files) {
    const raw = await fs.readFile(path.join(dir, file), 'utf8');
    const text = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

    // Each `union ... switch (...)` opens a block; take it to its matching
    // brace, whether or not the union is named, and read the cases inside it.
    const opener = /union\s*([A-Za-z0-9_]*)\s*switch\s*\(([^)]*)\)\s*\{/g;
    for (const match of text.matchAll(opener)) {
      const name = match[1] || `anonymous(${match[2].trim().split(/\s+/)[0]})`;
      let depth = 1;
      let i = match.index + match[0].length;
      const start = i;
      while (i < text.length && depth > 0) {
        if (text[i] === '{') depth += 1;
        else if (text[i] === '}') depth -= 1;
        i += 1;
      }
      const body = text.slice(start, i - 1);

      // Only cases at this union's own depth, not ones inside a nested union.
      let nested = 0;
      for (const line of body.split('\n')) {
        const opens = (line.match(/\{/g) ?? []).length;
        const closes = (line.match(/\}/g) ?? []).length;
        const caseAt = nested === 0 ? line.match(/^\s*case\s+([A-Za-z0-9_]+)\s*:(.*)$/) : null;
        if (caseAt) {
          const decl = caseAt[2].replace(/;.*$/, '').trim();
          const field = !decl || decl === 'void'
            ? null
            : decl.split(/\s+/).pop().replace(/[<>\[\]0-9]+$/, '');
          arms.push({ union: name, case: caseAt[1], field, file });
        }
        nested += opens - closes;
      }
    }
  }
  return arms;
}

/**
 * How an arm is named when one run of this is compared with another.
 *
 * The file is part of the name because the union's is not enough. Anonymous
 * unions are named after the type they switch on, and the same type is
 * switched on in more than one file: anonymous(OperationType)::PAYMENT is both
 * the operation body and the operation result, which are different arms that
 * happen to generate the same name. Without the file they collapse into one,
 * a coverage count loses the difference, and a protocol diff reports an arm as
 * unchanged when one of its two namesakes has moved.
 */
export const armId = (a) => `${a.file}:${a.union}::${a.case}`;

/** snake_case, as the canonical decoder renders field names. */
export const snake = (s) => String(s).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

/**
 * Definitions no corpus of transactions can reach: overlay messages between
 * peers, consensus messages, network configuration, contract spec metadata.
 * Counting their arms makes a coverage number look worse than it is in a way
 * that tells the reader nothing, so they are excluded from the narrower
 * denominator and the exclusion is stated wherever the number appears.
 */
export const UNREACHABLE_FILES = new Set([
  'Stellar-overlay.x',
  'Stellar-SCP.x',
  'Stellar-internal.x',
  'Stellar-exporter.x',
  'Stellar-contract-config-setting.x',
  'Stellar-contract-spec.x',
  'Stellar-contract-meta.x',
  'Stellar-contract-env-meta.x',
]);

/**
 * Whether the keys a decoder actually produced include this arm.
 *
 * An arm carrying a field is met under that field's name; a void arm is
 * rendered as the arm's own name, lowercased and without its prefix. This is
 * how a reader meets an arm in practice, which is the thing worth counting.
 */
export function armReached(arm, observed) {
  const field = arm.field ? snake(arm.field) : null;
  const voidName = arm.case.replace(/^[A-Z0-9_]*?_(?=[A-Z])/, '').toLowerCase();
  return (field !== null && observed.has(field)) || observed.has(voidName);
}
