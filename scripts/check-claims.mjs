// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Every figure this project publishes, against the file that produces it.
//
// Until now each stale number was caught by somebody reading the page and
// noticing, and then a test was added for that one number. Five were found in
// a single evening that way, which is five more than the method deserves
// credit for: a check that only covers the mistakes already made is a record
// of the past, not a guard on the future.
//
// This works the other way round. It starts from the facts, each read from the
// file that measures it, and then searches everything published for a sentence
// that should carry that fact. A figure sitting next to the words "shapes" or
// "readers" or "Go files" has to be the measured one. Prose is checked in both
// its forms, digits and words, because "fifty-four" and "54" go stale in
// exactly the same way and a check that reads only digits misses half of them.
//
// What it cannot do is notice a claim that names no unit. That limit is
// reported rather than hidden: --verbose lists the figures it saw and did not
// know how to check, so the gap is visible and can be closed deliberately.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const verbose = process.argv.includes('--verbose');

const read = async (p) => {
  try { return await fs.readFile(path.join(root, p), 'utf8'); } catch { return null; }
};
const readJSON = async (p) => {
  const t = await read(p);
  if (!t) return null;
  try { return JSON.parse(t); } catch { return null; }
};

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen',
  'eighteen', 'nineteen', 'twenty'];
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

/** "fifty-four" and "54" are the same claim and go stale the same way. */
function spell(n) {
  if (n < WORDS.length) return [WORDS[n]];
  const ten = Math.floor(n / 10) * 10;
  const unit = n % 10;
  const tenWord = Object.entries(TENS).find(([, v]) => v === ten)?.[0];
  if (!tenWord) return [];
  return unit === 0 ? [tenWord] : [`${tenWord}-${WORDS[unit]}`, `${tenWord} ${WORDS[unit]}`];
}

/**
 * The hundreds forms of a figure: "five hundred", "two hundred and twenty-five".
 *
 * Without these the pattern read "five hundred arms" as the word five, found
 * "hundred arms" after it where it wanted "arms", and passed over the figure
 * without a word. A form this check cannot read is worse than a figure it has
 * no fact for, because the second is listed under --verbose and the first
 * looks like agreement.
 */
function spellHundreds(n) {
  if (n < 100 || n > 9999) return [];
  const out = [];
  const hundreds = Math.floor((n % 1000) / 100);
  const rest = n % 100;
  if (n < 1000 && hundreds) {
    const head = `${WORDS[hundreds]} hundred`;
    if (rest === 0) out.push(head);
    else for (const tail of spell(rest)) out.push(`${head} and ${tail}`, `${head} ${tail}`);
  }
  if (n >= 1000) {
    const thousands = Math.floor(n / 1000);
    if (thousands < WORDS.length) {
      const head = `${WORDS[thousands]} thousand`;
      const mid = hundreds ? `${head} ${WORDS[hundreds]} hundred` : head;
      if (rest === 0) out.push(mid);
      else for (const tail of spell(rest)) out.push(`${mid} and ${tail}`, `${mid} ${tail}`);
    }
  }
  return out;
}

const forms = (n) => [
  String(n),
  n >= 1000 ? String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',') : null,
  ...spell(n),
  ...spellHundreds(n),
].filter(Boolean);

// A figure the text itself calls approximate. "roughly five hundred arms"
// states an order of magnitude on purpose, and reading it as a claim about the
// exact figure would make the check report a defect where the page is being
// careful. Comparing it to the measurement is the error, not the sentence.
const HEDGED = /\b(?:roughly|about|around|approximately|some|nearly|almost|over|under|more than|fewer than|at least|at most|upwards of|close to)\s*$/i;

// ---- the facts, each from the file that measures it -------------------------

const result = await readJSON('out/result.json');
const cells = result?.cells ?? [];
const verdicts = {};
for (const c of cells) verdicts[c.verdict] = (verdicts[c.verdict] ?? 0) + 1;

// What each reader answered, highest first, for the per-reader facts below.
const answeredBy = {};
for (const c of cells) if (c.verdict === 'handled') answeredBy[c.subject] = (answeredBy[c.subject] ?? 0) + 1;
const perSubject = Object.entries(answeredBy).sort((a, b) => b[1] - a[1]);

const limits = await readJSON('corpus/limits.json');
const shapesDoc = await readJSON('corpus/shapes.json');
const goldens = await readJSON('corpus/goldens.json');
const roundtrip = await readJSON('corpus/roundtrip.json');
const coverage = (await readJSON('out/coverage.json'))?.union_arms;

// Two figures that live in source rather than in a measurement file: the
// widths the layout sweep opens each page at, read from that script, and the
// count of recorded limits. Both appear in sentences nothing was reading.
const layoutWidths = (await fs.readFile(path.join(root, 'scripts/check-layout.mjs'), 'utf8'))
  .match(/const WIDTHS = \[([^\]]*)\]/)?.[1]?.split(',').filter((x) => x.trim()).length ?? 0;
const limitCount = Array.isArray(limits?.limits) ? limits.limits.length
  : Object.keys(limits ?? {}).length;
const tests = await readJSON('out/tests.json');
const measured = await readJSON('linter/measured.json');
const findings = (await readJSON('corpus/findings.json'))?.assigned ?? {};
const findingStates = {};
for (const v of Object.values(findings)) findingStates[v.status] = (findingStates[v.status] ?? 0) + 1;

/**
 * A fact, and the shapes of sentence that must carry it.
 *
 * `unit` is matched after the number, `before` ahead of it. Both are regular
 * expressions over a small window, not over the whole document, so a figure
 * elsewhere in the same paragraph cannot satisfy or break the check.
 */
/**
 * A fact, and the sentences that must carry it.
 *
 * `unit` is matched just after the number. That alone is far too loose: "it
 * answers five shapes" and "a fresh clone measures two subjects" are both true
 * sentences about something other than the size of the corpus, and the first
 * draft of this check reported thirty-six such lines, which is the volume at
 * which a check stops being read. So a match also needs `definite`, a marker
 * just before the number that makes the claim about the whole set, or `scope`,
 * a phrase just after it that does the same. Narrow and right beats broad and
 * ignored; what this cannot check it reports under --verbose instead.
 */
const DEFINITE = /\b(?:the|all|every one of the|each of the|this corpus of|these|its)\s*$/i;

const FACTS = [
  cells.length && {
    name: 'shapes', value: new Set(cells.map((c) => c.shape)).size,
    unit: /^\s*(?:rare but [a-z ]+ )?(?:transaction )?shapes?\b/i,
    scope: /^\s*shapes? (?:in \w+ groups|over HTTP|and what each)/i,
    // "all seven shapes it reaches" is one adapter's coverage, not the corpus.
    // "answers" too: the limit was reworded to say what the adapter answers
    // rather than what it reaches, because the two stopped being the same
    // number once the questions were widened.
    // It has its own check in the test suite, against that subject's cells.
    skip: /^\s*shapes? (?:it reaches|it answers|this corpus|that no)/i,
  },
  cells.length && {
    name: 'readers', value: new Set(cells.map((c) => c.subject)).size,
    unit: /^\s*(?:independent )?(?:readers|subjects)\b/i,
  },
  cells.length && {
    name: 'cells', value: cells.length,
    unit: /^\s*cells\b/i,
    // The matrix is only ever written as a total reached through "of":
    // "127 of 324 cells", "a table of 324 cells". The shared list of definite
    // openers has no "of" in it, so this fact matched nothing on any surface
    // and reported success while checking no figure at all. The number right
    // before "cells" is always the whole matrix; a part is written before the
    // "of", where this unit does not look.
    definiteOverride: /\b(?:the|all|every one of the|each of the|this corpus of|these|its|of)\s*$/i,
  },
  verdicts.undefined && {
    // The other side of the matrix. The agreed figure was checked and the not
    // covered figure beside it was not, though the two are written in the same
    // sentence and go stale together.
    name: 'not covered', value: verdicts.undefined,
    unit: /^\s*are not covered\b/i, always: true,
  },
  shapesDoc && {
    // The corpus is divided into groups and so is the mutation table, and a
    // unit of "groups" alone matched both: a sentence about fifteen table
    // rows was read as a claim about the nine the corpus has. Pinned to the
    // phrasing the corpus uses, which is always "in N groups".
    name: 'groups', value: new Set((shapesDoc.shapes ?? shapesDoc).map((x) => x.group)).size,
    definiteOverride: /\bin\s*$/i,
    unit: /^\s*groups\b/i,
  },
  measured?.findings && {
    // What the linter reports at the revision this project pins. The number of
    // files it read was checked and the number of findings it produced was
    // not, which is the figure a reader of that page actually cares about.
    name: 'linter findings', value: measured.findings,
    // Pinned to the three phrasings that carry it. A looser unit that took any
    // following "are" read "three of the eighteen are not taken on anyone's
    // word" as a claim about this figure, which is a defect this check would
    // have invented.
    unit: /^\s*(?:across wallet-backend|are a pattern|are what is left)\b/i, always: true,
  },
  limits?.limits?.length && {
    name: 'recorded limits', value: limits.limits.length,
    unit: /^\s*recorded limits\b/i, always: true,
  },
  verdicts.handled && {
    name: 'handled', value: verdicts.handled,
    unit: /^\s*answers agreed with the ledger\b/i, always: true,
  },
  // What each reader answers, one fact per reader.
  //
  // These were covered by nothing. The submission said horizon 37 and
  // wallet-backend 7 while the run said 35 and 4, and the README said
  // wallet-backend answers seven shapes: three published figures that had
  // walked away from the measurement in the two documents a reader opens
  // first, with the totals and the hashes all checked and agreeing around
  // them. A per-subject count only moves when the matrix moves, which is
  // exactly when prose about it goes stale.
  //
  // The unit is the reader's own name, so "horizon 35" and "wallet-backend
  // answers four shapes" are both reachable, and `before` keeps a bare number
  // beside the name from matching something else in the sentence.
  ...perSubject.map(([id, answered]) => ({
    name: `${id} answers`, value: answered,
    // The name has to sit immediately before the number, with nothing but an
    // "answers" between them. A looser window matched any reader named earlier
    // in the same sentence, so "it holds on all four shapes it answers" was
    // read as a claim about rust-xdr because rust-xdr appeared two clauses
    // back. Narrow and right beats broad and ignored, which is this file's own
    // rule a few lines up.
    // definiteOverride, not `before`: this file has no `before` hook, and a
    // fact that sets one gets the default DEFINITE test instead, which any
    // "all" or "the" satisfies. That is how "it holds on all four shapes"
    // was read as a claim about rust-xdr.
    //
    // Two readers that share a figure are written "go-sdk and rust-xdr 9
    // each", which is how a person writes it, so the name may be followed by
    // "and <other reader>" and the number by "each".
    definiteOverride: new RegExp(
      `\\b${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`
      + `(?:\\s+and\\s+[a-z0-9-]+)?(?:\\s+(?:answers?|answered))?\\s*$`, 'i'),
    unit: /^(?:\s*(?:of 54|shapes?|cells?|each)\b|\s*[,.])/i,
  })),
  roundtrip?.blobs && {
    name: 'blobs', value: roundtrip.blobs,
    unit: /^\s*(?:stored )?(?:XDR )?blobs\b/i,
    scope: /^\s*blobs (?:across|through|decode)/i,
  },
  goldens?.files && {
    name: 'golden files', value: goldens.files,
    scope: /^\s*(?:golden )?files (?:across|of framed|,)/i,
    unit: /^\s*(?:golden )?files\b/i,
  },
  goldens?.records && {
    name: 'golden records', value: goldens.records,
    unit: /^\s*(?:LedgerCloseMeta )?records\b/i,
    scope: /^\s*(?:LedgerCloseMeta )?records(?:,| in| decod)/i,
  },
  measured?.files_scanned && {
    name: 'Go files scanned', value: measured.files_scanned,
    unit: /^\s*Go files\b/i, always: true,
  },
  coverage?.ledger_declared && {
    name: 'declared arms', value: coverage.ledger_declared,
    definiteOverride: /\bof\s*$/i,
    unit: /^\s*(?:ledger-reachable )?(?:union )?arms\b/i,
  },
  goldens?.arms?.goldens_names && {
    // Real: the arm walker was fixed, every arm-derived figure moved, and the
    // goldens comparison was left reading 213, 172, 156, 57 and 16 on both the
    // README and the document a judge reads. Five figures, two surfaces, no
    // check. They are facts now, each pinned to the phrasing that means it.
    name: 'goldens names', value: goldens.arms.goldens_names,
    // Pinned to the phrase in front of it rather than the word after it. A
    // first attempt matched on the following word alone and read "one of the
    // seven names a repository that could not be reached" as a claim about
    // this figure, which is the check inventing a defect.
    definiteOverride: /\bgoldens reach\s*$/i,
    unit: /^\s*(?:names\b|[,.])/i,
    // The same phrase carries the other figure: "the goldens reach 66 arm
    // names nothing here reaches" is the list of what only they reach.
    skip: /^\s*arm names\b/i,
  },
  goldens?.arms?.corpus_names && {
    name: 'corpus names', value: goldens.arms.corpus_names,
    unit: /^\s*,? and \d+ are reached by both\b/i, always: true,
  },
  goldens?.arms?.both_names && {
    name: 'names reached by both', value: goldens.arms.both_names,
    unit: /^\s*are reached by both\b/i, always: true,
  },
  goldens?.arms?.only_goldens?.length && {
    name: 'names only the goldens reach', value: goldens.arms.only_goldens.length,
    unit: /^\s*arm names\b/i, always: true,
  },
  goldens?.arms?.only_corpus?.length && {
    name: 'names only this corpus reaches', value: goldens.arms.only_corpus.length,
    unit: /^\s*this corpus reaches\b/i, always: true,
  },
  tests?.tests && {
    // Real: the submission document said the chain runs 112 tests while the
    // suite was running 163, because that figure was typed once from a
    // terminal and never read again. The suite records its own count now.
    name: 'tests', value: tests.tests,
    unit: /^\s*tests\b/i,
    scope: /^\s*tests(?:,| that| and)/i,
  },
  coverage?.ledger_declared && {
    // The same figure again, written as the end of a sentence rather than in
    // front of its noun: "XDRProof publishes 499 ... This one counts 493." The
    // unit above looks for the word arms after the number and there is a full
    // stop there instead, so that one was published unchecked on the coverage
    // page while the identical figure two paragraphs away was checked.
    //
    // Pinned to the phrase that carries it. If that sentence is reworded this
    // fact matches nothing, and a fact that matches nothing fails this check
    // by name rather than passing quietly, which is the behaviour wanted.
    name: 'declared arms, counted in prose', value: coverage.ledger_declared,
    definiteOverride: /\bthis one counts\s*$/i,
    unit: /^\s*[.,]/,
  },
  coverage?.ledger_reached && {
    // Real: the submission document said 226 of 493 arms and 70 of 87 unions
    // long after the arm walker was fixed and the figures became 230 of 493
    // and 101 of 115. The denominator was checked, because it is written
    // after the word of, and the number in front of it was not, so the
    // document a judge reads carried two stale figures and every check passed.
    name: 'reached arms', value: coverage.ledger_reached,
    unit: /^\s*of \d+ ledger-reachable union arms\b/i, always: true,
  },
  coverage?.unions_touched && {
    name: 'unions reached', value: coverage.unions_touched,
    unit: /^\s*of \d+ unions\b/i, always: true,
  },
  coverage?.unions_declared && {
    name: 'declared unions', value: coverage.unions_declared,
    definiteOverride: /\bof\s*$/i,
    unit: /^\s*unions\b/i,
  },
  coverage?.declared && {
    // The wider arm set, which the ledger-reachable figure above is a part of.
    // Both are written as a number and the word arms, so this one is pinned to
    // the only phrasing that means the whole schema. The pages also record
    // what this figure used to be, in quoted notes, and a looser unit would
    // have read those as the current claim and reported a defect that is not
    // one.
    name: 'schema arms', value: coverage.declared,
    scope: /^\s*arms across \w+ files\b/i,
    unit: /^\s*arms\b/i,
  },
  {
    // The widths the layout sweep opens each page at. Three of them, in a
    // sentence in the submission that nothing was reading.
    name: 'layout widths', value: layoutWidths,
    // "screen widths" rather than "widths": shape C2's description says asset
    // codes come in two widths, and a looser unit read that as a claim about
    // this one and reported a defect that is not one.
    unit: /^\s*screen widths\b/i,
    // The sentence puts no determiner before the figure.
    always: true,
  },
  {
    // The limits the page carries as data. Eleven, likewise in a sentence.
    name: 'recorded limits', value: limitCount,
    unit: /^\s*recorded limits\b/i,
  },
].filter(Boolean);

// How many facts exist, and how many could be read. Five of the nine are gated
// on out/result.json and out/coverage.json, and `release` runs this step
// before the report that writes them, so on a machine that has never built
// them this printed "every published figure agrees with the file that measures
// it (4 facts, 28 surfaces)" and exited 0, having checked less than half of
// what that sentence claims. The wording did not distinguish the two cases.
const FACTS_DECLARED = 26;
const GATED_ON_RESULTS = FACTS_DECLARED - FACTS.length;


// ---- where to look ----------------------------------------------------------

// submission.md is untracked on purpose, and it carries every headline figure
// this project publishes, which is exactly why it is checked: it is the text
// that goes to a judge, and nothing was reading it. Skipped without complaint
// when it is not there, since a clone will not have it.
const SURFACES = ['README.md', 'SECURITY.md', 'linter/MEASURED.md', 'submission.md'];
for (const dir of ['docs']) {
  for (const f of await fs.readdir(path.join(root, dir))) {
    if (/\.(md|html)$/.test(f)) SURFACES.push(path.join(dir, f));
  }
}
SURFACES.push('corpus/limits.json');

const strip = (text, file) => (file.endsWith('.html')
  ? text.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<[^>]*>/g, ' ').replace(/&[a-z]+;/g, ' ')
  : text).replace(/\s+/g, ' ');

const problems = [];
// Per fact, how many published figures it actually read and agreed with.
const confirmed = new Map();
const unchecked = new Map();

for (const file of SURFACES) {
  const raw = await read(file);
  if (raw === null) continue;
  const text = strip(raw, file);

  for (const fact of FACTS) {
    // The compound forms come first in the alternation and the match may not
    // start mid-word: otherwise "fifty-four" matches as "four" and the check
    // reports a document for saying four where it says fifty-four, which is
    // the check inventing a defect.
    const compound = Object.keys(TENS)
      .flatMap((t) => WORDS.slice(1, 10).map((u) => `${t}[- ]${u}`));
    // Any hundreds or thousands form, not only the correct ones. Built from
    // the fact values it would recognise a wrong figure nowhere, which is the
    // failure this is here to stop: "five hundred arms" would be read as the
    // word five, fail the unit test on "hundred arms", and pass as agreement.
    // Longest first, so "one thousand eight hundred and fifty-three" is read
    // whole rather than as "one".
    const unit = WORDS.slice(1, 10).join('|');
    const small = `(?:${compound.join('|')}|${WORDS.join('|')}|${Object.keys(TENS).join('|')})`;
    const hundreds = `(?:${unit})[- ]hundred(?:[- ]and)?(?:[- ]${small})?`;
    const thousands = `(?:${unit})[- ]thousand`
      + `(?:(?:[- ](?:${unit})[- ]hundred)?(?:[- ]and)?(?:[- ]${small})?)?`;
    const big = [thousands, hundreds];
    const pattern = new RegExp(
      `(?<![\\w-])(${[...big, ...compound].join('|')}|${WORDS.join('|')}|` +
      // A digit run may carry thousands separators and may not end on one:
      // "15,306" is a figure, and the comma after "230," in a sentence belongs
      // to the sentence. Without the second half of this, a number at the end
      // of a clause was read as "230," which matches no spelling of 230, and
      // the check reported a figure as disagreeing with itself.
      `${Object.keys(TENS).join('|')}|\\d(?:[\\d,]*\\d)?)(?![\\w-])`,
      'gi',
    );
    for (const m of text.matchAll(pattern)) {
      const after = text.slice(m.index + m[0].length, m.index + m[0].length + 60);
      const before = text.slice(Math.max(0, m.index - 40), m.index);
      if (!fact.unit.test(after)) continue;
      // The claim has to be about the whole set, not about a part of it.
      if (HEDGED.test(before)) continue;
      const definite = (fact.definiteOverride ?? DEFINITE).test(before);
      const scoped = fact.scope?.test(after) ?? false;
      if (fact.skip?.test(after)) continue;
      if (!fact.always && !definite && !scoped) continue;
      const found = m[0].toLowerCase().replace(/\s+/g, ' ');
      if (forms(fact.value).map((f) => f.toLowerCase()).includes(found)) {
        // A figure this fact checked and agreed with. Counted, because until
        // now only disagreements were recorded, which made a fact that matches
        // nothing look exactly like a fact that matches and passes. One of the
        // nine matched nothing anywhere and nobody could tell.
        confirmed.set(fact.name, (confirmed.get(fact.name) ?? 0) + 1);
        continue;
      }
      problems.push({
        file,
        fact: fact.name,
        says: m[0],
        should: fact.value,
        context: `${before.slice(-34)}[${m[0]}]${after.slice(0, 34)}`.trim(),
      });
    }
  }

  if (verbose) {
    // Figures that look like claims and that no fact knows how to check. Not a
    // failure: a list of where this check is blind.
    for (const m of text.matchAll(/\b(\d{2,6})\s+([a-z][a-z-]{2,20})/gi)) {
      if (/^(19|20)\d\d$/.test(m[1])) continue;
      const known = FACTS.some((f) => f.unit.test(` ${m[2]}`));
      if (!known) {
        const key = `${m[2].toLowerCase()}`;
        unchecked.set(key, (unchecked.get(key) ?? 0) + 1);
      }
    }
  }
}

if (verbose) {
  console.log(`\nfacts checked: ${FACTS.map((f) => `${f.name}=${f.value}`).join(', ')}`);
  console.log(`surfaces: ${SURFACES.length}`);
  const top = [...unchecked.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25);
  console.log('\nfigures this check does not know how to verify, by the word after them:');
  for (const [word, n] of top) console.log(`  ${String(n).padStart(3)}  ${word}`);
}

// ---- the attested run, which is a string and not a count ------------------
//
// The facts above are counts, matched by a unit. The attestation's figures are
// neither: a result hash is sixty-four characters that either are or are not
// the ones on the ledger, and no amount of counting catches a stale one.
// Nothing was checking them outside the README, and submission.md, which is
// the document that goes to a judge, spent several revisions naming a result
// hash from two attestations earlier beside a ledger it never belonged to.
//
// Only labelled occurrences count. The corpus digest, the evidence
// transactions and the goldens are all sixty-four hex characters too, and a
// pattern that matched any of them would report the wrong thing confidently,
// which is this project's own definition of the worst kind of failure.
let attestation = null;
try {
  attestation = JSON.parse(
    await fs.readFile(path.join(root, 'corpus', 'attestation.json'), 'utf8'));
} catch { /* a clone without an attestation has nothing to disagree with */ }

if (attestation) {
  const labelled = [
    { what: 'result hash', find: /result hash\s*`?([0-9a-f]{64})`?/gi, is: attestation.result_hash },
    { what: 'attested ledger', find: /(?:written at|,)\s*ledger\s+(\d{5,})/gi, is: String(attestation.ledger) },
    { what: 'attesting transaction', find: /\| Transaction \|\s*`([0-9a-f]{64})`/gi, is: attestation.transaction },
    // The close time beside the ledger. The hash and the ledger were both
    // checked and the timestamp next to them was not, so a re-attestation
    // moved two of the three and left the date of the run before it standing
    // in two places in the README.
    {
      what: 'attestation close time',
      find: /(?:ledger\s+\d{5,}(?:,\s*closed)?|closed)\s*,?\s*(\d{4}-\d{2}-\d{2}T[\d:]+Z)/gi,
      is: attestation.closed_at,
    },
  ];
  for (const file of SURFACES) {
    const raw = await read(file);
    if (raw === null) continue;
    const text = strip(raw, file);
    for (const { what, find, is } of labelled) {
      for (const m of text.matchAll(find)) {
        if (m[1] !== is) {
          const at = text.indexOf(m[0]);
          problems.push({
            file,
            fact: what,
            says: m[1].length > 20 ? `${m[1].slice(0, 20)}…` : m[1],
            should: is.length > 20 ? `${is.slice(0, 20)}…` : is,
            context: text.slice(Math.max(0, at - 30), at + m[0].length + 20).trim(),
          });
        }
      }
    }
  }
}

if (!problems.length) {
  if (GATED_ON_RESULTS > 0) {
    console.log(`\n${FACTS.length} of ${FACTS_DECLARED} published figures agree with the file `
      + `that measures each (${SURFACES.length} surfaces). ${GATED_ON_RESULTS} could not be `
      + 'checked: they are read from out/result.json and out/coverage.json, which this clone '
      + 'has not built. Run `npm run report` and '
      + '`node scripts/coverage.mjs` first, or pass --require to make this a failure.');
    if (process.argv.includes('--require')) {
      console.error('\n--require was given and this clone cannot check every figure.');
      process.exit(1);
    }
  } else {
    // A fact that confirmed nothing is not a passing check, it is a check that
  // never ran. Either no page publishes that figure, in which case the fact is
  // dead weight, or its unit pattern does not match the wording anybody
  // actually used, in which case this script is blind exactly where it claims
  // to be looking. Both are defects, and both read as success before this.
  const silent = FACTS.filter((f) => !confirmed.has(f.name));
  if (silent.length) {
    console.error('facts that matched no published figure anywhere:\n');
    for (const f of silent) {
      console.error(`  ${f.name} (expects ${f.value}, unit ${f.unit})`);
    }
    console.error('\nEach either checks a figure no page publishes, or its unit pattern does');
    console.error('not match how that figure is written. A check that never runs cannot fail,');
    console.error('and this one reported success while one of its nine facts did nothing.');
    process.exit(1);
  }

  const total = [...confirmed.values()].reduce((a, b) => a + b, 0);
  console.log(`\nevery published figure agrees with the file that measures it `
    + `(${FACTS.length} facts, ${SURFACES.length} surfaces, ${total} figures read)`);
  }
  process.exit(0);
}

console.error(`\n${problems.length} published figure${problems.length === 1 ? '' : 's'} disagree with what was measured:\n`);
for (const p of problems) {
  console.error(`  ${p.file}`);
  console.error(`    says ${p.says} ${p.fact}, measured ${p.should}`);
  console.error(`    ...${p.context}...`);
}
process.exit(1);
