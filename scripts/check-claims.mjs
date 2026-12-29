// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Every figure this project publishes, against the file that produces it.
//
// It starts from the facts, each read from the file that measures it, and then
// searches everything published for a sentence that should carry that fact. A
// figure beside the words "shapes" or "readers" has to be the measured one, in
// digits or in words, because "fifty-four" goes stale the same way "54" does.
// Addresses, hashes, links, file names and commands are held to their source in
// the second half.
//
// A fact or an identifier that no page carries is a failure too: it means the
// sentence was reworded and nothing is reading it any more.
//
// What this cannot do is notice a claim that names no unit. --verbose lists what
// it holds and the figures it saw and did not know how to check.
//
//   node scripts/check-claims.mjs            what this clone can check
//   node scripts/check-claims.mjs --require  fail unless every input is here

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const verbose = process.argv.includes('--verbose');
const required = process.argv.includes('--require');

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
  ...(n === 0 ? ['no', 'none'] : []),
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

// A clone without the compiled readers measures two of six. Its figures are not
// the published ones, so the sentences are held to the published run instead.
// Under --require only a local run will do.
const local = await readJSON('out/result.json');
const published = required ? null : await readJSON('docs/result.json');
const readersOf = (r) => (r?.subjects ?? []).map((s) => s.id).sort().join();
const unasked = (local?.cells ?? []).filter((c) => c.verdict === 'unmeasured');
const result = published && (unasked.length || readersOf(local) !== readersOf(published))
  ? published : local;
if (required && unasked.length) {
  // The figures of such a run are not the published ones, and holding the pages
  // to them would blame a page for a service that was down.
  console.error(`${unasked.length} cells of this run could not be measured `
    + `(${[...new Set(unasked.map((c) => c.subject))].join(', ')}), so no published figure was held`);
  console.error('to it. This says nothing about the pages. Run `npm run report` again.');
  process.exit(1);
}
if (result === published && published) {
  console.log(local
    ? 'your run did not measure every reader the published one did; '
      + 'checking against the published run, docs/result.json'
    : 'no local run; checking against the published run, docs/result.json');
}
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
const reproduced = await readJSON('out/sightings.json');
const linterRuns = [...((await read('linter/MEASURED.md')) ?? '')
  .matchAll(/^\| \w+ \| (\d+) \|/gm)].map((m) => Number(m[1]));
const linterCorrections = new Set([...((await read('linter/MEASURED.md')) ?? '')
  .matchAll(/The (\w+(?:st|nd|rd|th))\s+correction/g)].map((m) => m[1])).size;
const hashesOf = new Map();
for (const shape of shapesDoc?.shapes ?? []) {
  const fixture = await readJSON(`corpus/fixtures/${shape.id}.json`);
  hashesOf.set(shape.id, (fixture?.transactions ?? []).map((t) => t.hash));
}
const transactions = new Set([...hashesOf.values()].flat());

// How many shapes how many readers answered, and which were captured in part.
const answerers = {};
for (const c of cells) answerers[c.shape] = (answerers[c.shape] ?? 0) + (c.verdict === 'handled' ? 1 : 0);
const answeredTimes = (test) => Object.values(answerers).filter(test).length;
const partial = [];
for (const shape of shapesDoc?.shapes ?? []) {
  if ((await readJSON(`corpus/fixtures/${shape.id}.json`))?.truth?.gap) partial.push(shape.id);
}

/** What `npm run run` prints on a clone, where only these two readers need no build. */
const freshClone = cells.filter((c) => ['horizon', 'js-sdk'].includes(c.subject));
const fresh = (verdict) => freshClone.filter((c) => c.verdict === verdict).length;

// The files the facts are read from, and what writes the ones a clone lacks.
const INPUTS = {
  'out/result.json': [result, 'npm run report'],
  'out/coverage.json': [coverage, 'npm run coverage'],
  'out/tests.json': [tests, 'npm test'],
  'out/sightings.json': [reproduced, 'npm run sightings'],
  'corpus/goldens.json': [goldens, 'npm run check:goldens'],
  'corpus/roundtrip.json': [roundtrip, 'npm run check:roundtrip'],
  'corpus/shapes.json': [shapesDoc, null],
  'corpus/limits.json': [limits, null],
  'linter/measured.json': [measured, null],
};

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
 *
 * Every fact has to be found on some page, or the sentence that carried it was
 * reworded and is no longer read. `optional` marks a figure the texts may leave
 * out: it is held wherever it appears, and named when it appears nowhere.
 */
const DEFINITE = /\b(?:the|all|every one of the|each of the|this corpus of|these|its)\s*$/i;

const DECLARED = [
  {
    from: 'out/result.json',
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
  {
    from: 'out/result.json',
    name: 'readers', value: new Set(cells.map((c) => c.subject)).size,
    unit: /^\s*(?:independent )?(?:readers|subjects)\b/i,
  },
  {
    from: 'out/result.json',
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
  {
    from: 'out/result.json',
    // The other side of the matrix. The agreed figure was checked and the not
    // covered figure beside it was not, though the two are written in the same
    // sentence and go stale together.
    name: 'not covered', value: verdicts.undefined ?? 0,
    unit: /^\s*(?:are not covered\b|not-covered cells\b|, \d+ are questions\b)/i, always: true,
  },
  {
    from: 'corpus/shapes.json',
    // The corpus is divided into groups and so is the mutation table, and a
    // unit of "groups" alone matched both: a sentence about fifteen table
    // rows was read as a claim about the nine the corpus has. Pinned to the
    // phrasing the corpus uses, which is always "in N groups".
    name: 'groups', value: new Set((shapesDoc?.shapes ?? []).map((x) => x.group)).size,
    definiteOverride: /\bin\s*$/i,
    unit: /^\s*groups\b/i,
  },
  {
    from: 'linter/measured.json',
    // What the linter reports at the revision this project pins. The number of
    // files it read was checked and the number of findings it produced was
    // not, which is the figure a reader of that page actually cares about.
    name: 'linter findings', value: measured?.findings,
    // Pinned to the three phrasings that carry it. A looser unit that took any
    // following "are" read "three of the eighteen are not taken on anyone's
    // word" as a claim about this figure, which is a defect this check would
    // have invented.
    unit: /^\s*(?:across wallet-backend|are a pattern|are what is left)\b/i, always: true,
  },
  {
    from: 'corpus/limits.json',
    name: 'recorded limits', value: limits?.limits?.length,
    unit: /^\s*recorded limits\b/i, always: true,
  },
  {
    from: 'out/result.json',
    name: 'handled', value: verdicts.handled ?? 0,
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
    from: 'out/result.json',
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
      + `(?:\\s+and\\s+[a-z0-9-]+)?(?:\\s+(?:now\\s+)?(?:answers?|answered))?\\s*$`, 'i'),
    unit: /^(?:\s*(?:of 54|shapes?|cells?|each)\b|\s*[,.])/i,
  })),
  {
    from: 'corpus/roundtrip.json',
    name: 'blobs', value: roundtrip?.blobs,
    unit: /^\s*(?:stored )?(?:XDR )?blobs\b/i,
    scope: /^\s*blobs (?:across|through|decode)/i,
  },
  {
    from: 'corpus/goldens.json',
    name: 'golden files', value: goldens?.files,
    scope: /^\s*(?:golden )?files (?:across|of framed|,)/i,
    unit: /^\s*(?:golden )?files\b/i,
  },
  {
    from: 'corpus/goldens.json',
    name: 'golden records', value: goldens?.records,
    unit: /^\s*(?:LedgerCloseMeta )?records\b/i,
    scope: /^\s*(?:LedgerCloseMeta )?records(?:,| in| decod)/i,
  },
  {
    from: 'linter/measured.json',
    name: 'Go files scanned', value: measured?.files_scanned,
    unit: /^\s*Go files\b/i, always: true,
  },
  {
    from: 'out/coverage.json',
    name: 'declared arms', value: coverage?.ledger_declared,
    definiteOverride: /\bof\s*$/i,
    unit: /^\s*(?:ledger-reachable )?(?:union )?arms\b/i,
  },
  {
    from: 'out/tests.json',
    // Real: the submission document said the chain runs 112 tests while the
    // suite was running 163, because that figure was typed once from a
    // terminal and never read again. The suite records its own count now.
    name: 'tests', value: tests?.tests,
    unit: /^\s*tests\b/i,
    scope: /^\s*tests(?:,| that| and)/i,
  },
  {
    from: 'out/coverage.json',
    // The same figure again, written as the end of a sentence rather than in
    // front of its noun: "XDRProof publishes 499 ... This one counts 493." The
    // unit above looks for the word arms after the number and there is a full
    // stop there instead, so that one was published unchecked on the coverage
    // page while the identical figure two paragraphs away was checked.
    //
    // Pinned to the phrase that carries it. If that sentence is reworded this
    // fact matches nothing, and a fact that matches nothing fails this check
    // by name rather than passing quietly, which is the behaviour wanted.
    name: 'declared arms, counted in prose', value: coverage?.ledger_declared,
    definiteOverride: /\bthis one counts\s*$/i,
    unit: /^\s*[.,]/,
  },
  {
    from: 'out/coverage.json',
    // Real: the submission document said 226 of 493 arms and 70 of 87 unions
    // long after the arm walker was fixed and the figures became 230 of 493
    // and 101 of 115. The denominator was checked, because it is written
    // after the word of, and the number in front of it was not, so the
    // document a judge reads carried two stale figures and every check passed.
    name: 'reached arms', value: coverage?.ledger_reached,
    unit: /^\s*of \d+ ledger-reachable union arms\b/i, always: true,
  },
  {
    from: 'scripts/check-layout.mjs',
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
    from: 'out/result.json',
    name: 'cells this kit does not ask', value: result?.tally?.adapter_scope,
    unit: /^\s*(?:of (?:the )?\d+ (?:cells|questions)(?: in the published run)? )?are (?:questions|this kit's own gap|not asked)\b/i,
    always: true,
  },
  {
    from: 'out/result.json',
    name: 'cells served only as raw XDR', value: cells.filter((c) => c.served_elsewhere).length,
    definiteOverride: /\bin\s*$/i, unit: /^\s*the reader serves\b/i,
  },
  {
    from: 'out/result.json',
    name: 'cells where the reader has nothing',
    value: cells.filter((c) => c.verdict === 'undefined' && !c.adapter_scope && !c.served_elsewhere).length,
    definiteOverride: /\bin\s*$/i, unit: /^\s*(?:it|the reader) has nothing\b/i,
  },
  {
    from: 'out/result.json',
    name: 'answers graded wrong', value: verdicts.wrong ?? 0,
    unit: /^\s*(?:graded answers? (?:is|are|was|were) wrong|disagreed)\b/i, always: true,
  },
  {
    from: 'out/result.json',
    name: 'crashes', value: verdicts.crashed ?? 0,
    unit: /^\s*crashed\b/i, always: true,
  },
  {
    from: 'out/result.json',
    optional: true,
    name: 'shapes three or more readers answer', value: answeredTimes((n) => n >= 3),
    unit: /^\s*shapes are answered by three or more\b/i, always: true,
  },
  {
    from: 'out/result.json',
    optional: true,
    name: 'shapes two readers answer', value: answeredTimes((n) => n === 2),
    definiteOverride: /\bthree or more readers,\s*$/i, unit: /^\s*by two\b/i,
  },
  {
    from: 'out/result.json',
    optional: true,
    name: 'shapes one reader answers', value: answeredTimes((n) => n === 1),
    definiteOverride: /\bby two,\s*$/i, unit: /^\s*by one\b/i,
  },
  {
    from: 'corpus/shapes.json',
    name: 'shapes captured in part', value: partial.length,
    unit: /^\s*shapes are captured only in part\b/i, always: true,
  },
  {
    from: 'corpus/shapes.json',
    name: 'transactions', value: transactions.size,
    definiteOverride: /\b(?:all|from|the)\s*$/i,
    unit: /^\s*transactions\b/i, scope: /^\s*transactions, every one/i,
  },
  {
    from: 'linter/measured.json',
    name: 'linter corrections', value: linterCorrections,
    definiteOverride: /\bcorrected\s*$/i, unit: /^\s*times\b/i,
  },
  {
    from: 'linter/measured.json',
    name: 'linter rounds', value: linterRuns.length - 1,
    definiteOverride: /\btimes, in\s*$/i, unit: /^\s*rounds\b/i,
  },
  {
    from: 'linter/measured.json',
    optional: true,
    name: 'findings on the linter\'s first run', value: linterRuns[0],
    unit: /^\s*findings on the first run\b/i, always: true,
  },
  {
    from: 'linter/measured.json',
    optional: true,
    name: 'linter findings today', value: measured?.findings,
    definiteOverride: /\bstellar\/wallet-backend,\s*$/i, unit: /^\s*now\b/i,
  },
];

// An input that is not here takes its facts with it, and that has to be said: a
// check that quietly holds fewer figures looks the same as one that held them all.
const absent = Object.keys(INPUTS).filter((name) => !INPUTS[name][0]);
const FACTS = DECLARED.filter((f) => !absent.includes(f.from));
const unread = DECLARED.length - FACTS.length;
for (const f of FACTS) {
  if (!Number.isInteger(f.value)) {
    console.error(`${f.from} is here and holds no figure for "${f.name}"`);
    process.exit(1);
  }
}

// ---- where to look ----------------------------------------------------------

const DOCUMENTS = ['README.md', 'submission.md', 'SECURITY.md', 'CONTRIBUTING.md',
  ...(await read('AGENTS.md') === null ? [] : ['AGENTS.md'])];
const SURFACES = [...DOCUMENTS, 'linter/MEASURED.md'];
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
  if (raw === null) {
    console.error(`${file} is missing, and it carries figures this check holds`);
    process.exit(1);
  }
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
      `(?<![\\w-])(no|none|${[...big, ...compound].join('|')}|${WORDS.join('|')}|` +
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
  console.log('and by name: addresses, hashes, links, commands, file names and the settings the README states');
  console.log(`surfaces: ${SURFACES.length}`);
  const top = [...unchecked.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25);
  console.log('\nfigures this check does not know how to verify, by the word after them:');
  for (const [word, n] of top) console.log(`  ${String(n).padStart(3)}  ${word}`);
}

// ---- strings that have one right value --------------------------------------
//
// An address, a hash or a version either is the recorded one or is not. Only
// labelled occurrences are read: a corpus digest and a transaction are both
// sixty-four hex characters, and a pattern that took either for the other would
// report the wrong thing confidently.
const attestation = await readJSON('corpus/attestation.json');
const crosscheck = await readJSON('crosscheck/result.json');
const pkg = await readJSON('package.json');
const answerTimeout = /return (\d{4,});/.exec((await read('src/runner.mjs')) ?? '');
const video = /https:\/\/youtu\.be\/([\w-]+)/.exec((await read('README.md')) ?? '')?.[1];

// `on` names the documents that have to carry it; elsewhere it is held to its
// source wherever it appears.
const LABELLED = [
  { what: 'result hash', find: /result hash\s*`?([0-9a-f]{64})`?/gi,
    is: attestation?.result_hash, on: ['README.md'] },
  { what: 'attested ledger', find: /(?:written at|,)\s*ledger\s+(\d{5,})/gi, is: attestation?.ledger },
  { what: 'attesting transaction', find: /\| Transaction \|\s*`([0-9a-f]{64})`/gi, is: attestation?.transaction },
  { what: 'attestation close time', is: attestation?.closed_at, on: ['README.md'],
    find: /(?:ledger\s+\d{5,}(?:,\s*closed)?|closed)\s*,?\s*(\d{4}-\d{2}-\d{2}T[\d:]+Z)/gi },
  { what: 'contract address', find: /`(C[A-Z2-7]{55})`/g, within: DOCUMENTS,
    is: attestation?.contract, on: ['README.md', 'submission.md'] },
  { what: 'contract code hash', find: /code at that address (?:\||is)\s*`([0-9a-f]{64})`/gi,
    is: attestation?.code_hash, on: ['README.md', 'submission.md'] },
  { what: 'contract size in bytes', find: /`[0-9a-f]{64}`, (\d+) bytes/g, is: attestation?.code_bytes },
  { what: 'video link', find: /https:\/\/youtu\.be\/([\w-]+)/g, is: video },
  { what: 'Node version', find: /\bNode (\d+(?:\.\d+)*) or newer\b/g, on: ['README.md'],
    is: pkg?.engines?.node.replace(/^>=/, '').replace(/(\.0)+$/, '') },
  { what: 'answer time limit', find: /READBACK_ANSWER_TIMEOUT_MS` \|[^|]*?Default (\d+)/g,
    is: answerTimeout?.[1], on: ['README.md'] },
  { what: 'recorded same_build', find: /same_build: (true|false)/g, is: crosscheck?.same_build, within: DOCUMENTS },
  { what: 'recorded same_core', find: /same_core: (true|false)/g, is: crosscheck?.same_core, within: DOCUMENTS },
  { what: 'sightings reproduced', find: /reproduces (\d+ of \d+)/g,
    is: reproduced && `${reproduced.sightings.filter((x) => x.as_claimed).length} of ${reproduced.sightings.length}` },
  { what: 'shapes captured in part', find: /captured only in part: ([A-Z]\d(?:(?:, | and )[A-Z]\d)*)/g,
    is: partial.join(', ').replace(/, (\w+)$/, ' and $1'), on: ['submission.md'] },
  // What this check itself can hold before anything is built.
  { what: 'facts a fresh clone checks', find: /(\d+ of \d+) on a fresh clone/g, within: DOCUMENTS,
    is: `${DECLARED.filter((f) => !['out/coverage.json', 'out/tests.json', 'out/sightings.json']
      .includes(f.from)).length} of ${DECLARED.length}` },
  // The first command a reader runs, and what it should print.
  ...[['handled', 'handled'], ['wrong', 'wrong'], ['crashed', 'crashed'], ['not covered', 'undefined']]
    .map(([word, verdict]) => ({
      what: `"${word}" on a fresh clone`, is: freshClone.length ? fresh(verdict) : null,
      within: ['README.md', 'submission.md', 'AGENTS.md'], on: ['README.md'],
      find: new RegExp(`\\b${word} (\\d+)\\b|two readers over all \\d+ shapes:[^\\n]*?(\\d+) ${word}`, 'g'),
    })),
  // The README's table of readers, whose last column is what each one answers.
  ...perSubject.map(([id, answered]) => ({
    what: `shapes in the ${id} row`, is: answered, within: ['README.md'],
    find: new RegExp(`\\| \`${id}\` \\|[^|]*\\| (\\d+) \\|`, 'g'),
  })),
];

const short = (v) => (String(v).length > 20 ? `${String(v).slice(0, 20)}\u2026` : String(v));
const problemAt = (file, fact, says, should, text, at) => problems.push({
  file, fact, says: short(says), should: short(should),
  context: text.slice(Math.max(0, at - 30), at + 90).replace(/\s+/g, ' ').trim(),
});

const held = new Map();
for (const file of SURFACES) {
  const text = strip(await read(file), file);
  for (const { what, find, is, within } of LABELLED) {
    if (is === undefined || is === null || (within && !within.includes(file))) continue;
    for (const m of text.matchAll(find)) {
      const says = m[1] ?? m[2];
      held.set(`${what} ${file}`, true);
      if (says !== String(is)) problemAt(file, what, says, is, text, m.index);
    }
  }
}
for (const { what, is, on = [] } of LABELLED) {
  if (is === undefined || is === null) continue;
  for (const file of on) {
    if (!held.has(`${what} ${file}`)) {
      problems.push({ file, fact: what, says: 'no', should: short(is),
        context: 'the sentence that carried it is gone or reworded, so nothing reads it' });
    }
  }
}

// ---- links, names and commands ------------------------------------------------

for (const file of ['README.md', 'submission.md']) {
  const text = await read(file);
  let links = 0;
  for (const line of text.split('\n')) {
    for (const m of line.matchAll(/\/transactions\/([0-9a-f]+)/g)) {
      links += 1;
      const shape = /\bshape ([A-Z]\d)\b/.exec(line)?.[1];
      const allowed = shape ? hashesOf.get(shape) ?? [] : [...transactions];
      if (!allowed.includes(m[1])) {
        problemAt(file, 'transaction link', m[1], shape ? `one of ${shape}'s own` : 'one of the corpus', line, m.index);
      }
    }
  }
  if (!links) {
    problems.push({ file, fact: 'transaction link', says: 'no', should: 'one or more', context: 'none is left' });
  }
}

// The table of published defects, build by build.
if (reproduced) {
  const readme = await read('README.md');
  for (const x of reproduced.sightings) {
    const id = x.id.split('#')[1];
    const row = readme.split('\n').find((l) => l.startsWith(`| [#${id}]`));
    const says = row?.split('|').slice(2, -1).map((c) => c.trim()).join(', ');
    const should = Object.values(x.results).map((r) => r.verdict).join(', ');
    if (row && says !== should) {
      problems.push({ file: 'README.md', fact: `in the #${id} row`, says, should, context: row });
    }
  }
}

const exists = (rel) => fs.access(path.join(root, rel)).then(() => true, () => false);
for (const file of SURFACES.filter((f) => f.endsWith('.md'))) {
  const text = await read(file);
  for (const m of text.matchAll(/\bnpm run ([a-z][a-z0-9:-]*)/g)) {
    if (!pkg.scripts[m[1]]) problemAt(file, 'command', `npm run ${m[1]}`, 'a script in package.json', text, m.index);
  }
  for (const m of text.matchAll(/\bnode ((?:scripts|src|generate|sightings|crosscheck)\/[\w./-]+\.mjs)/g)) {
    if (!await exists(m[1])) problemAt(file, 'command', `node ${m[1]}`, 'a file here', text, m.index);
  }
}
{
  // The Layout block names files and folders, one line each.
  const text = await read('README.md');
  const block = /^## Layout\s+```\n([\s\S]*?)```/m.exec(text)?.[1] ?? '';
  const names = block.split('\n').filter((l) => /^\S/.test(l))
    .flatMap((l) => l.split(/\s{2,}/)[0].split(/,\s*/));
  if (!names.length) problemAt('README.md', 'layout entries', 'no', 'a list', text, 0);
  for (const name of names) {
    if (!await exists(name)) problemAt('README.md', 'in Layout', name, 'a path here', text, text.indexOf(name));
  }
}

// ---- the result ---------------------------------------------------------------

const unseen = FACTS.filter((f) => !confirmed.has(f.name) && !problems.some((p) => p.fact === f.name));
const silent = unseen.filter((f) => !f.optional);

if (problems.length) {
  console.error(`\n${problems.length} published figure${problems.length === 1 ? '' : 's'} disagree with what was measured:\n`);
  for (const p of problems) {
    console.error(`  ${p.file}`);
    console.error(`    says ${p.says} ${p.fact}, measured ${p.should}`);
    console.error(`    ...${p.context}...`);
  }
}
if (silent.length) {
  // Either no page publishes the figure, or it is worded in a way this does not
  // read. Both mean nothing is holding it.
  console.error('\nfacts that matched no published figure anywhere:\n');
  for (const f of silent) console.error(`  ${f.name} (expects ${f.value}, unit ${f.unit})`);
}
if (absent.length) {
  const say = required ? console.error : console.log;
  say(`\n${unread} of ${DECLARED.length} facts could not be read here:`);
  for (const name of absent) {
    say(`  ${name} is missing${INPUTS[name][1] ? `; \`${INPUTS[name][1]}\` writes it` : ''}`);
  }
}
if (problems.length || silent.length || (required && absent.length)) process.exit(1);
if (unseen.length) console.log(`\non no page in a wording this reads: ${unseen.map((f) => f.name).join(', ')}`);

const total = [...confirmed.values()].reduce((a, b) => a + b, 0) + held.size;
console.log(`\n${absent.length ? `the figures this clone can check agree with the files that measure them`
  : 'every published figure agrees with the file that measures it'} `
  + `(${FACTS.length} of ${DECLARED.length} facts, ${LABELLED.length} identifiers, `
  + `${SURFACES.length} surfaces, ${total} figures read)`);
