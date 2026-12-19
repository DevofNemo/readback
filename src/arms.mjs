// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Reading the XDR definitions, and counting what is in them.
//
// Two scripts need this now: the coverage report, which asks how much of the
// protocol a corpus of fifty-four transactions reaches, and the protocol diff,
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
  // Which files this count came from. A denominator read off a directory
  // shrinks when a file goes missing, and a coverage ratio whose denominator
  // shrinks improves: deleting Stellar-contract-meta.x took the unions from
  // 115 to 114 and nothing in the figure said so. The protocol diff in the
  // release chain catches it, but the figure is quotable on its own, so it
  // carries the file count with it.
  arms.files = files;

  for (const file of files) {
    const raw = await fs.readFile(path.join(dir, file), 'utf8');
    const text = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

    // Each `union ... switch (...)` opens a block; take it to its matching
    // brace, whether or not the union is named, and read the cases inside it.
    const opener = /union\s*([A-Za-z0-9_]*)\s*switch\s*\(([^)]*)\)\s*\{/g;
    // Unions nest, and two nested anonymous ones can be declared under the
    // same field name inside the same named struct: TrustLineEntry holds an
    // ext whose case 0 holds an inline struct that holds another ext. The
    // enclosing named definition is the same for both, so the name has to
    // carry the chain. Openers arrive in source order, so a stack of the
    // spans still open gives it.
    const open = [];
    for (const match of text.matchAll(opener)) {
      let depth = 1;
      let i = match.index + match[0].length;
      const start = i;
      while (i < text.length && depth > 0) {
        if (text[i] === '{') depth += 1;
        else if (text[i] === '}') depth -= 1;
        i += 1;
      }
      // Running off the end means the brace that opened this union is never
      // closed, and the body below would be whatever was left of the file,
      // parsed as if it were one union. That is a schema this parser cannot
      // read, and reading it wrongly in silence is the failure mode this file
      // was rewritten to avoid: every figure downstream rests on the arm set.
      if (depth > 0) {
        throw new Error(`${file}: a union opened at offset ${match.index} is never closed`);
      }
      const body = text.slice(start, i - 1);

      // Naming an anonymous union after its discriminant type alone put every
      // extension point in the schema under anonymous(int), so one file held
      // fourteen different unions with the same name and the same case 0, and
      // seventy-seven arms shared an id with another arm. Whatever reads this
      // then counts them once, and a count that is short is a count that
      // cannot be checked.
      //
      // The field the union is declared as, under the nearest enclosing
      // definition, names it instead: AccountEntry.ext, Operation.body. That
      // pair survives a protocol revision, which an occurrence number would
      // not: insert one union earlier in the file and every number below it
      // shifts, and the diff reports arms added and removed that nobody
      // touched.
      while (open.length && open[open.length - 1].end <= match.index) open.pop();
      // An identifier AND a semicolon, which is what a field declaration is.
      // Taking any identifier that followed the closing brace meant a union
      // declared with no field at all was named after the next keyword in the
      // file: OperationResult's inline union came out as OperationResult.case.
      const declaredAs = text.slice(i).match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*;/)?.[1];
      const enclosing = [...text.slice(0, match.index)
        // `union switch` is an anonymous union's own opener, not a name, so
        // skip it and take the nearest enclosing definition that has one.
        .matchAll(/\b(?:struct|union)\s+(?!switch\b)([A-Za-z0-9_]+)/g)].pop()?.[1];
      const within = open.length ? open[open.length - 1].name : enclosing;
      // Both parts or neither. With only one of them the template below builds
      // a name with the word undefined in it, which is not a name and which no
      // figure would reveal, because the count of unions stays the same while
      // one of them is called Parent.undefined. Writing it as a pair that is
      // taken together or not at all makes that name unconstructable rather
      // than merely unobserved.
      const contextual = within && declaredAs ? `${within}.${declaredAs}` : null;
      const name = match[1]
        || contextual
        || `anonymous(${match[2].trim().split(/\s+/)[0]})`;
      if (name.includes('undefined')) {
        throw new Error(`${file}: a union at offset ${match.index} could not be named`);
      }
      open.push({ end: i, name });

      // Only cases at this union's own depth, not ones inside a nested union.
      //
      // The declaration is almost never on the case line. The schema writes
      //
      //     case PAYMENT:
      //         PaymentOp paymentOp;
      //
      // and reading only the rest of the case line found nothing, so every one
      // of these arms was recorded as void. That is not a cosmetic slip: an
      // arm with no field is identified by its own name alone, so arms that
      // differ only by field collapsed onto one id, the protocol diff labelled
      // the whole protocol "(void)", and the number of distinct arms the corpus
      // reaches was counted against a denominator built the same wrong way.
      // Stacked cases share one declaration, so a pending case is a list.
      let nested = 0;
      let pending = [];
      // An inline aggregate puts its field name after the closing brace:
      //
      //     case ACCOUNT:
      //         struct
      //         {
      //             AccountID accountID;
      //         } account;
      //
      // Reading the first line alone gave every one of these a field called
      // "struct", so ten of LedgerKey's arms were named alike and the diff
      // printed "(struct)" where the field is `account`. When the declaration
      // opens an aggregate, the name is taken from the line that closes it.
      let awaitingClose = false;
      // Set when the aggregate has closed and its field name, if it has one,
      // is expected on a line of its own below the brace.
      let awaitingName = false;
      const settle = (decl) => {
        const field = !decl || decl === 'void'
          ? null
          // Strip the array or length suffix, and nothing else. Stripping
          // every trailing digit turned u32, u64 and u128 all into u, so
          // SCVal's four numeric arms shared one name.
          : decl.split(/\s+/).pop().replace(/[[<].*$/, '');
        for (const c of pending) arms.push({ union: name, case: c, field, file });
        pending = [];
      };
      for (const line of body.split('\n')) {
        const opens = (line.match(/\{/g) ?? []).length;
        const closes = (line.match(/\}/g) ?? []).length;
        const caseAt = nested === 0 ? line.match(/^\s*case\s+([A-Za-z0-9_]+)\s*:(.*)$/) : null;
        const defaultAt = nested === 0 && /^\s*default\s*:/.test(line);
        if (caseAt) {
          const inline = caseAt[2].replace(/;.*$/, '').trim();
          // A case that carries its own declaration settles the ones stacked
          // above it too, because they share whatever this one names.
          if (inline) {
            pending.push(caseAt[1]);
            settle(inline);
          } else {
            pending.push(caseAt[1]);
          }
        } else if (awaitingClose) {
          // The aggregate closes either with a field name, as a struct under a
          // case does, or bare, as the inline union under OperationResult's
          // opINNER does. Only the named form was handled, so the bare one
          // fell through to the branch below and took its field from the
          // `union switch (OperationType type)` line, which is how that arm
          // came to carry a field called "type)".
          if (nested + opens - closes === 0 && /\}/.test(line)) {
            const named = line.match(/\}\s*([A-Za-z_][A-Za-z0-9_]*)\s*;/)?.[1];
            awaitingClose = false;
            if (named) settle(named);
            // OperationResult puts the brace and the field on separate lines:
            //
            //     }
            //     tr;
            //
            // so a closing line with no name is not necessarily a field with
            // no name, and settling here gave opINNER no field at all.
            else awaitingName = true;
          }
        } else if (awaitingName) {
          const alone = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*;/);
          if (alone) {
            awaitingName = false;
            settle(alone[1]);
          } else if (line.trim()) {
            // Anything else means the aggregate really had no field.
            awaitingName = false;
            settle('');
          }
        } else if (pending.length && nested === 0) {
          const decl = line.replace(/;.*$/, '').trim();
          // Blank lines sit between a case and its declaration; a default
          // ends the run without giving the cases above it a field.
          if (defaultAt) settle('');
          // An inline aggregate opens with the keyword alone, with the brace
          // on the same line, or, for a union, with its switch clause. The
          // third was not recognised, so the switch line was read as a
          // declaration and its last token taken for a field name.
          else if (/^(?:struct|union)\b(?!\s*[A-Za-z_])/.test(decl)
            || /^union\s+switch\b/.test(decl)) {
            awaitingClose = true;
          } else if (decl) settle(decl);
        }
        nested += opens - closes;
      }
      if (pending.length) settle('');
      awaitingName = false;
    }
  }
  attachRenderedNames(arms);
  return arms;
}

/**
 * Work out, per union, how the canonical decoder names each void arm.
 *
 * A void arm has no field to be met under, so it is met under its own name
 * with the union's shared prefix removed: MuxedAccount's cases are
 * KEY_TYPE_ED25519 and KEY_TYPE_MUXED_ED25519, and the decoder renders the
 * second as muxed_ed25519. The prefix is not guessable from one arm, which is
 * why it is computed here across all of a union's cases rather than stripped
 * with a pattern.
 *
 * It used to be stripped with a pattern, and the pattern removed exactly one
 * leading segment. That made BEGIN_SPONSORING_FUTURE_RESERVES, whose union is
 * OperationType and which therefore has no prefix to remove at all, look for
 * sponsoring_future_reserves in the decoder's output and never find it. Six
 * protocol changes were reported as reaching none of their arms when the
 * corpus reaches all of them, and the published coverage figure was lower than
 * the truth. A kit whose argument is that measurements should be checkable had
 * an unchecked measurement at the top of its own page.
 */
function attachRenderedNames(arms) {
  const byUnion = new Map();
  for (const arm of arms) {
    const key = `${arm.file}:${arm.union}`;
    if (!byUnion.has(key)) byUnion.set(key, []);
    byUnion.get(key).push(arm);
  }

  for (const group of byUnion.values()) {
    const segments = group.map((a) => a.case.split('_'));
    let shared = 0;
    if (segments.length > 1) {
      const first = segments[0];
      // Never strip every segment: an arm has to keep a name.
      const most = Math.min(...segments.map((s) => s.length)) - 1;
      while (shared < most && segments.every((s) => s[shared] === first[shared])) shared += 1;
    }
    for (let i = 0; i < group.length; i += 1) {
      // Two renderings turn up in the decoder's own output and neither can be
      // predicted from the arm alone, so both are candidates. MemoType's
      // MEMO_NONE is rendered "none", with the union's prefix removed, while
      // TransactionResultCode's txFEE_BUMP_INNER_SUCCESS is rendered
      // "tx_fee_bump_inner_success", with nothing removed. Checking both is
      // what a name-based match can honestly do; see the note on this method's
      // limits in scripts/coverage.mjs.
      // An anonymous union switching on int names its cases with the number
      // itself, so the candidates computed above come out as the bare strings
      // "0", "1", "2". Those match anything in the decoder's output that
      // happens to render as that number, and an account with a zero liability
      // balance renders "0", so every extension point in the schema counted as
      // reached on the strength of somebody's empty balance. The decoder names
      // these arms v0, v1, v2, which is what to look for; the bare digit is
      // kept out of the candidates entirely rather than merely deprioritised,
      // because a value can never be evidence that an arm was taken.
      group[i].rendered = /^\d+$/.test(group[i].case)
        ? [`v${group[i].case}`]
        : [
          segments[i].slice(shared).join('_').toLowerCase(),
          snake(group[i].case).toLowerCase(),
        ];
    }
  }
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
  if (field !== null && observed.has(field)) return true;
  // The rendered name is computed per union by attachRenderedNames. The
  // fallback covers an arm record built by hand in a test.
  const names = arm.rendered ?? [arm.case.toLowerCase()];
  return names.some((n) => observed.has(n));
}
