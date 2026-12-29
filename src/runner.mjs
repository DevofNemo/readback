// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The runner. Loads the frozen corpus, asks each subject each shape's
// question, and grades the answer against the canonical truth in the fixture.
//
// No network, no testnet account, no funding. The corpus is static by design,
// so that the cost of testing a reader is reading files from disk.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { answerTimeoutMs, ask, requestFor } from './external.mjs';
import { HASH_FORMAT, adapterDigest } from './runid.mjs';
import { VERDICTS, crashed, grade } from './verdict.mjs';
import { pathToFileURL } from 'node:url';

// The tool's own version, read from its manifest so the two cannot drift.
const TOOL_VERSION = JSON.parse(
  await fs.readFile(new URL('../package.json', import.meta.url), 'utf8')).version;

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

/**
 * The corpus identity: a digest over every byte a verdict can rest on.
 *
 * The capture timestamp is left out, because no verdict rests on it, so
 * re-running an unchanged corpus is the same corpus while a re-capture of
 * different transactions is a different one.
 *
 * It used to cover the shape id, the transaction hashes and the answer, and
 * nothing else. That left the stored XDR outside the identity the ledger
 * record is built from: replacing a blob with unrelated base64 and setting
 * the network to mainnet left corpus_digest, result_hash and the attestation
 * all unchanged, so the hash recorded on chain was never bound to the bytes
 * it was published as evidence for. Nothing else re-derives a transaction
 * hash from its envelope either, so the hash beside a verdict is a label
 * until something checks it; what makes it evidence now is that changing any
 * of these bytes changes the hash the contract holds.
 *
 * Takes the fixtures rather than reading them, so that a test can ask what a
 * changed corpus would hash to without writing a changed corpus to disk. The
 * first version of that test mutated a tracked fixture in place, and the test
 * files run in parallel processes: another check read A1 mid-edit and failed
 * on ground truth that was true a moment earlier and would be true a moment
 * later. A killed run would have left the falsified fixture behind.
 */
/**
 * An optional corpus record: absent is absent, damaged is a fault.
 *
 * These records are genuinely optional. A fresh clone has not run the goldens
 * check or recorded a ledger attestation, and the page is supposed to say so
 * rather than imply a result. But every one of them was read inside a
 * `try { JSON.parse(await readFile(...)) } catch { /* not measured yet *\/ }`,
 * which collapses two different things into one: a file that is not there, and
 * a file that is there and will not parse.
 *
 * The second is how the page came to publish a positive false claim. Truncate
 * corpus/withdrawn.json and the report replaced its record of five withdrawn
 * findings with the sentence "Nothing published by this project has been
 * withdrawn." Truncate corpus/limits.json and the entire "what this does not
 * do" section vanished, fourteen limits and all, and `readback report` exited
 * 0 without a word. For a project whose stated worst outcome is a false
 * accusation, quietly dropping the record of the accusations it has already
 * withdrawn is the wrong direction to fail in.
 *
 * So: ENOENT is absence and returns the fallback. Anything else -- a parse
 * error, a permission error, a directory where a file should be -- is a fault
 * that names the file.
 */
async function optionalRecord(file, fallback = null) {
  let raw;
  try {
    raw = await fs.readFile(path.join(root, file), 'utf8');
  } catch (e) {
    if (e?.code === 'ENOENT') return fallback;
    const fault = new Error(`${file} could not be read: ${e.message}`);
    fault.corpusFault = true;
    throw fault;
  }
  try {
    return JSON.parse(raw);
  } catch (e) {
    const fault = new Error(`${file} is present but does not parse as JSON: ${e.message}. `
      + 'This record is optional, and a file that is there and damaged is not the same thing as '
      + 'a measurement that was never taken, so nothing is published from it.');
    fault.corpusFault = true;
    throw fault;
  }
}

/** A record the page cannot do without: missing is a fault, never an empty list. */
async function requiredRecord(file) {
  const record = await optionalRecord(file);
  if (record) return record;
  const fault = new Error(`${file} is missing. The page would silently say less without it, so nothing is published.`);
  fault.corpusFault = true;
  throw fault;
}

export async function corpusDigest(shapes, fixtures) {
  const { createHash } = await import('node:crypto');
  const digest = createHash('sha256');
  for (const shape of shapes) {
    const fx = fixtures[shape.id];
    if (!fx) continue;
    digest.update(`${shape.id}\n`);
    // What the run compares, and how hard it grades a disagreement. These
    // decide what is being asked, and they were outside the digest: narrowing
    // a shape from two compared keys to one changed the question and left the
    // digest where it was, so two runs that measured different things could
    // each claim this corpus, and the attestation on the ledger would bind a
    // result to a corpus description that did not distinguish them. The
    // baseline comparison reads the same digest to say whether the corpus
    // moved, and would have said it had not.
    digest.update(`primary:${shape.primary.join(',')}\n`);
    digest.update(`severity:${shape.severity_if_wrong}\n`);
    // Where in the decoded bytes the answer lives. Rewriting this points the
    // shape at a different field, which is a different question even when the
    // prose above it is untouched.
    //
    // The question's own words are deliberately NOT here. They are how the
    // shape reads to a person, and a typo fixed in them should not cost a
    // testnet re-attestation. What stops a reworded question from becoming a
    // materially different one is that the reader is asked for the fields in
    // primary, at the path in truth, over the bytes below: all three are in
    // this digest, and a question that genuinely asks something else has to
    // move at least one of them to be gradeable at all.
    digest.update(`truth-path:${shape.truth ?? ''}\n`);
    digest.update(`${fx.network}\n`);
    digest.update(`${fx.derived_by}\n`);
    for (const tx of fx.transactions) {
      digest.update(`${tx.hash}\n`);
      digest.update(`${tx.ledger}\n`);
      // Named in a fixed order rather than JSON.stringify'd, so that a key
      // reordered by a rewrite is not mistaken for different bytes.
      for (const key of ['envelope', 'result', 'meta', 'fee_meta']) {
        digest.update(`${key}:${tx.xdr?.[key] ?? ''}\n`);
      }
    }
    if (fx.ledger_header) {
      digest.update(`header:${fx.ledger_header.sequence}:${fx.ledger_header.xdr}\n`);
    }
    digest.update(`${JSON.stringify(fx.truth.answer)}\n`);
    digest.update(`gap:${JSON.stringify(fx.truth.gap ?? null)}\n`);
    digest.update(`evidence:${fx.truth.evidence ?? ''}\n`);
  }
  return digest;
}

/**
 * Whether a parsed fixture is one this kit can measure anything from.
 *
 * A file that parses is not a fixture. `{}`, `null` and `[]` all parse, and
 * each of them used to travel through the loader as a usable fixture: the
 * digest read fields off them, the subjects iterated a transaction list that
 * was not there, and a corpus of empty files reported `measured 0 of 0 cells`
 * and exited 0. A kit whose subject is the confident wrong answer cannot
 * publish a confident zero, so an unusable fixture is counted with the missing
 * ones, which is what it is.
 */
function unusableFixture(fx) {
  if (!fx || typeof fx !== 'object' || Array.isArray(fx)) return 'is not a fixture document';
  if (!Array.isArray(fx.transactions)) return 'names no transactions';
  if (!fx.transactions.length) return 'names an empty transaction list';
  // Without these a reader is handed nothing and fails on it, which would be
  // recorded as the reader failing.
  if (!fx.transactions.every((t) => t?.xdr?.envelope && t.xdr.result)) {
    return 'names a transaction without its envelope or its result';
  }
  if (!fx.truth || typeof fx.truth !== 'object' || Array.isArray(fx.truth)) {
    return 'carries no answer';
  }
  return null;
}

export async function loadCorpus() {
  const doc = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'shapes.json'), 'utf8'));
  // Same reasoning as unusableFixture, one level up. A shapes.json of `{}`
  // parses, and every loop below then ran over undefined: the first thing a
  // reader saw was a TypeError out of this file rather than a word about the
  // corpus.
  if (!Array.isArray(doc.shapes) || !doc.shapes.length) {
    const e = new Error(
      'corpus/shapes.json carries no shapes, so there is nothing to measure. The file parses, '
      + 'which is why this is reported here rather than as a parse error; re-check it against '
      + 'the repository.');
    e.corpusFault = true;
    throw e;
  }
  // Findings this project published and then withdrew. They travel with the
  // corpus so that the report cannot forget them.
  let withdrawn = [];
  let disclosures = {};
  withdrawn = (await requiredRecord('corpus/withdrawn.json')).withdrawn ?? [];
  disclosures = (await optionalRecord('corpus/disclosures.json', {})).disclosures ?? {};
  // What the ledger holds about the published run, written by attest.mjs only
  // after it has read its own record back from the network. Absent until a run
  // has been recorded, and the page says so rather than guessing.
  let attestation = null;
  attestation = await optionalRecord('corpus/attestation.json');
  // What the byte-level check found, written by scripts/check-roundtrip.mjs
  // after it has actually decoded and re-encoded every stored blob. Absent
  // until that check has run, and the page says so rather than implying it.
  const roundtrip = await optionalRecord('corpus/roundtrip.json');
  // The linter's correction history, from the table it keeps, so the report's
  // prose about it cannot drift from the table the linter page shows.
  let linterRuns = 0; let linterFirst = 0; let linterLast = 0;
  try {
    const whole = await fs.readFile(path.join(root, 'linter', 'MEASURED.md'), 'utf8');
    // Scoped to the corrections table, which is the only table in that file
    // whose rows are runs of this check. The parse used to run over the whole
    // document, and the moment a second table arrived, the one recording the
    // three other repositories the linter was pointed at, it read four more
    // rows and the page was ready to say the linter had been corrected eleven
    // times and now reports 219 findings, which is a file count. A figure read
    // from the wrong table is the drift this parse exists to prevent, so it
    // reads between that heading and the next one.
    //
    // The row label was also `(?:\w+)`, one word and no more, so a row headed
    // `| Run 8 |` was dropped without a word.
    const section = whole.split(/^## /m).find((part) => /^The \w+ runs\b/.test(part)) ?? '';
    const rows = [...section.matchAll(/^\|\s*(?!-)([^|]+?)\s*\|\s*(\d+)\s*\|/gm)]
      .filter((m) => !/^(?:run|findings?|what)$/i.test(m[1].trim()))
      .map((m) => Number(m[2]));
    if (rows.length) {
      linterRuns = rows.length; [linterFirst] = rows; linterLast = rows[rows.length - 1];
    }
  } catch { /* the report says nothing about the linter's history without it */ }

  // stellar-core's own captured goldens, written by scripts/check-goldens.mjs.
  // Absent until that check has run, and the page says so rather than letting
  // a reader assume the comparison happened.
  const goldens = await optionalRecord('corpus/goldens.json');
  // Defects in a real indexer, reproduced on the commit before each fix.
  // Written by scripts/regression.mjs from runs it has just made; absent until
  // it has been run, and the page says so rather than implying the work.
  const regressions = await optionalRecord('corpus/regressions.json');
  // When each kind of evidence was last measured. Read from the files the
  // measurements themselves write, so the page reports freshness it can show
  // rather than a date somebody typed. A missing file means that measurement
  // has not been made in this checkout, and the page says so.
  const measured = {};
  for (const [name, file] of [
    ['the findings against the public network', 'crosscheck/result.json'],
    ['the published defects reproduced', 'out/sightings.json'],
    ['coverage of the schema', 'out/coverage.json'],
    ['the stored bytes, through both decoders', 'corpus/roundtrip.json'],
    ['defects reproduced before and after their fix', 'corpus/regressions.json'],
    ["stellar-core's own goldens", 'corpus/goldens.json'],
  ]) {
    // A damaged file here would otherwise print as "not measured in this
    // checkout", which is a claim about when something was last done, made out
    // of a file nobody could read.
    const d = await optionalRecord(file);
    measured[name] = d ? (d.measured_at ?? d.checked_at ?? null) : null;
  }
  // What this project does not do, kept as data so that the published page and
  // the repository cannot drift apart.
  const limits = (await requiredRecord('corpus/limits.json')).limits ?? [];
  // The permanent register of finding identifiers. Kept out of the report's
  // hands on purpose: an identifier counted off the page moves whenever a
  // finding above it is fixed, and a reader who cited the old number is left
  // pointing at a different defect.
  let findingIds = {};
  try {
    const raw = await fs.readFile(path.join(root, 'corpus', 'findings.json'), 'utf8');
    findingIds = JSON.parse(raw).assigned ?? {};
  } catch { /* nothing registered yet */ }
  // Where the transactions came from, and how long the network will keep them.
  // Provenance belongs on the page beside the numbers, not only in a file a
  // reader has to go looking for.
  let provenance = null;
  try {
    const raw = JSON.parse(
      await fs.readFile(path.join(root, 'corpus', 'sources.json'), 'utf8'));
    provenance = {
      network: raw.network ?? null,
      note: raw.note ?? null,
      epoch: raw.testnet_epoch ?? null,
      transactions: new Set(Object.values(raw.sources ?? {}).flat()).size,
    };
  } catch { /* the corpus check reports a missing sources file */ }
  const fixtures = {};
  const missing = [];
  const unusable = {};

  for (const shape of doc.shapes) {
    const file = path.join(root, 'corpus', 'fixtures', `${shape.id}.json`);
    let parsed;
    try {
      parsed = JSON.parse(await fs.readFile(file, 'utf8'));
    } catch {
      missing.push(shape.id);
      continue;
    }
    const why = unusableFixture(parsed);
    if (why) {
      missing.push(shape.id);
      unusable[shape.id] = why;
      continue;
    }
    fixtures[shape.id] = parsed;
  }
  const digest = await corpusDigest(doc.shapes, fixtures);

  return {
    ...doc,
    fixtures,
    withdrawn,
    disclosures,
    findingIds,
    limits,
    provenance,
    attestation,
    roundtrip,
    goldens,
    linterRuns,
    linterFirst,
    linterLast,
    regressions,
    measured,
    missing,
    unusable,
    corpus_digest: missing.length ? null : digest.digest('hex').slice(0, 16),
  };
}

export async function loadSubjects(names) {
  const dir = path.join(root, 'src', 'subjects');
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.mjs') && f !== 'index.mjs');

  // Which files to import, decided BEFORE importing any of them, so that
  // --subject is a containment boundary and not only a display filter.
  //
  // The import ran first and the name test came three lines later, so every
  // .mjs in src/subjects/ had its top-level code executed on every run,
  // whatever --subject said. Any file dropped into that directory ran.
  //
  // A subject's id lives inside its module, so a filter cannot read it without
  // loading the file. What it can read is the file name, and every adapter here
  // is named for its id. So: when the caller names subjects, import the files
  // whose names match, and fall back to importing the rest only if some
  // requested name was not found that way. An unrelated file is then never
  // loaded for a filtered run, and an adapter whose file name differs from its
  // id still resolves.
  const wanted = new Set(
    names?.length
      ? files.filter((f) => names.includes(f.replace(/\.mjs$/, '')))
      : files,
  );
  if (names?.length) {
    const found = new Set([...wanted].map((f) => f.replace(/\.mjs$/, '')));
    if (names.some((n) => !found.has(n))) for (const f of files) wanted.add(f);
  }

  const loaded = [];
  const skipped = [];
  for (const file of files) {
    if (!wanted.has(file)) continue;
    // An absolute path has to be a file URL, or this fails on Windows.
    //
    // Wrapped, because an adapter that throws while loading took every command
    // down with a raw stack trace out of node's internals: `run`, `report` and
    // `subjects` all died with exit 1, measured nothing for the readers that
    // work, and named no adapter as the cause. Exit 1 is this CLI's code for
    // "a reader disagrees with the ledger", so a broken adapter in this kit was
    // reported in the register reserved for a defect in somebody else's
    // software. The twenty lines below are careful to skip an unavailable
    // subject honestly; this line was not.
    let mod;
    try {
      mod = await import(pathToFileURL(path.join(dir, file)).href);
    } catch (e) {
      const why = String(e?.message ?? e).split('\n')[0];
      skipped.push({
        id: file.replace(/\.mjs$/, ''),
        reason: `this adapter could not be loaded: ${why}`
          + `${/^Cannot find package/.test(why) ? '; run `npm ci` first' : ''}`,
      });
      continue;
    }
    const subject = mod.default;
    // Recorded rather than dropped. A file in src/subjects/ that exports no id
    // is a broken adapter, and it used to leave the matrix without a word: the
    // run reported five readers where six were installed and nothing said
    // which one went missing or why.
    if (!subject?.id) {
      skipped.push({
        id: file.replace(/\.mjs$/, ''),
        reason: 'this file is in src/subjects/ and exports no subject with an id, so it was '
          + 'not run; see docs/adapters.md for the shape of one',
      });
      continue;
    }
    if (names?.length && !names.includes(subject.id)) continue;

    // A subject may need something that is not there, such as a binary that
    // has not been built. Skipping it is honest; filling the matrix with
    // not-covered cells for a reader nobody ran is not.
    if (typeof subject.available === 'function') {
      let state;
      try {
        state = await subject.available();
      } catch (e) {
        state = { reason: String(e?.message ?? e).split('\n')[0] };
      }
      if (state !== true) {
        skipped.push({ id: subject.id, reason: state?.reason ?? 'not available' });
        continue;
      }
    }
    loaded.push(subject);
  }
  loaded.sort((a, b) => a.id.localeCompare(b.id));
  // Returned as a pair rather than as a property hung on the array, so that a
  // caller filtering the list does not silently drop the skipped record.
  return { subjects: loaded, skipped };
}

/**
 * Run subjects over shapes.
 * Returns a result document, which is what the report and the attestation hash
 * are both built from.
 */

// What is being asked now, for the message when an adapter ends the process.
let asking = null;

/**
 * Keep an adapter from ending the process with a code that means something else.
 *
 * Adapters run in this process. One that calls process.exit(0) would leave a
 * green step with nothing measured, and an error thrown from its timer would
 * end the run with the code for a wrong answer. Both become 2, the code for the
 * tool failing. Returns the function to call once the run is over.
 */
export function guardProcess(name) {
  let over = false;
  const during = () => (asking ? ` while ${asking} was being answered` : '');
  const onError = (e) => {
    over = true;
    console.error(`${name}: an error was raised outside an adapter's answer${during()}: `
      + `${String(e?.message ?? e).slice(0, 300)}`);
    process.exit(2);
  };
  process.on('uncaughtException', onError);
  process.on('unhandledRejection', onError);
  process.on('exit', (code) => {
    if (over || code > 1) return;
    console.error(`${name}: an adapter ended the process${during()}, so nothing was measured`);
    process.exitCode = 2;
  });
  return () => {
    over = true;
    process.off('uncaughtException', onError);
    process.off('unhandledRejection', onError);
  };
}

/**
 * A subject's answer, or a reply saying it did not give one in time.
 *
 * Not graded against the subject: a measurement that could not be taken is
 * exactly what `unmeasured` is for, and the same thing the live reader reports
 * when the network is gone. Calling it wrong would be this kit inventing a
 * defect out of its own patience running out.
 */
async function answerWithin(subject, shape, fixture) {
  // An adapter outside this repository cannot import from it by path, so the
  // bridge to a separate program is handed to it.
  const kit = { ask: (program) => ask(program, requestFor(shape, fixture)) };
  const limit = answerTimeoutMs();
  if (limit === 0) {
    return subject.answer(shape, fixture, kit);
  }
  let timer;
  const seconds = Math.max(1, Math.round(limit / 1000));
  try {
    return await Promise.race([
      subject.answer(shape, fixture, kit),
      new Promise((resolve) => {
        timer = setTimeout(
          () => resolve({
            unmeasured: `${subject.id} did not answer ${shape.id} within ${seconds} seconds`,
          }),
          limit,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * One cell: the question put, and the reply graded.
 *
 * The subject gets copies, so an adapter that sorts or edits what it was given
 * cannot change the answer the readers after it are graded against.
 */
async function measure(subject, shape, fixture) {
  asking = `${shape.id} by ${subject.id}`;
  let reply;
  try {
    reply = await answerWithin(subject, structuredClone(shape), structuredClone(fixture));
  } catch (e) {
    return crashed(e);
  } finally {
    asking = null;
  }
  try {
    const outcome = grade(shape, fixture.truth.answer, reply);
    if (outcome.actual) outcome.actual = plain(outcome.actual);
    return outcome;
  } catch (e) {
    // Thrown by this kit while reading the reply, not by the reader.
    return crashed(Object.assign(
      new Error(`the reply could not be graded: ${e?.message ?? e}`), { adapter_fault: true }));
  }
}

export async function run({ subjects, corpus, shapeIds = null, skipped = [], onResult = null }) {
  const started = new Date().toISOString();
  const cells = [];

  const shapes = corpus.shapes.filter(
    (s) => (!shapeIds || shapeIds.includes(s.id)) && corpus.fixtures[s.id]);

  for (const shape of shapes) {
    const fixture = corpus.fixtures[shape.id];
    for (const subject of subjects) {
      const outcome = await measure(subject, shape, fixture);
      const cell = {
        shape: shape.id,
        group: shape.group,
        subject: subject.id,
        subject_class: subject.subject_class,
        ...outcome,
        evidence: fixture.transactions[0]?.hash ?? null,
        // A measurement against frozen bytes stays true for as long as the
        // bytes do, which is forever. A measurement against a running service
        // is true of that service at that moment and no longer, so the two are
        // marked apart rather than averaged into one timestamp.
        source: subject.needs_network ? 'live' : 'frozen',
        // A finding nobody can re-run is an assertion. This is the command.
        reproduce: `readback run --shape ${shape.id} --subject ${subject.id}`,
        gap: fixture.truth.gap ?? null,
      };
      if (outcome.verdict === 'wrong') {
        const key = `${shape.id}/${subject.id}`;
        cell.disclosure = corpus.disclosures?.[key]?.status ?? 'none';
        cell.disclosure_note = corpus.disclosures?.[key]?.note ?? null;
      }
      cells.push(cell);
      if (onResult) onResult(cell, shape, subject);
    }
  }

  // Two verdicts are not measurements and must not be counted as such.
  // `undefined` means the subject has no surface for the shape, so there was
  // nothing to measure; `unmeasured` means the question could not be put at all.
  // Counting either would inflate every figure on the page, and after a testnet
  // reset it would inflate them by the whole of the Horizon column.
  const tally = cells.reduce((acc, c) => {
    acc[c.verdict] = (acc[c.verdict] ?? 0) + 1;
    return acc;
  }, {});

  return {
    kit: 'readback',
    tool_version: TOOL_VERSION,
    corpus_version: corpus.version,
    corpus_digest: corpus.corpus_digest,
    // The same digest the attester folds into a run id. Recorded here so the
    // report page can tell a record written for these adapters from one
    // written for an earlier set; without it the page compared result hashes
    // only, and a hash is unchanged by an adapter edit that does not change
    // any answer, which is how a stale record stayed on the page.
    adapters: await adapterDigest(root),
    shape_count: corpus.shapes.length,
    network: Object.values(corpus.fixtures)[0]?.network ?? null,
    derived_by: Object.values(corpus.fixtures)[0]?.derived_by ?? null,
    started,
    finished: new Date().toISOString(),
    subjects: subjects.map((s) => ({
      id: s.id, subject_class: s.subject_class, describe: s.describe, version: s.version ?? null,
      endpoint: s.endpoint ?? null,
    })),
    subjects_skipped: skipped,
    measurement: {
      ...measurementSplit(cells),
      live_subjects: subjects.filter((s) => s.needs_network).map((s) => s.id),
      note: 'Frozen measurements read bytes captured once and stored in this repository; they '
        + 'stay true as long as the bytes do. Live measurements were taken against a running '
        + 'service at the time stated, and say nothing about that service afterwards.',
    },
    tally: tallyOf(cells),
    cells,
  };
}

/**
 * The counts the page prints, from the cells alone.
 *
 * These were assembled inline in run(), which needs subjects, a corpus and in
 * one case a network, so nothing could reach them without a full measurement
 * and nothing tested them. `node scripts/mutate.mjs src/runner.mjs` changed
 * every one of these counts in turn and twenty-seven of those changes went
 * unnoticed: the result hash covers the cells rather than the counts over
 * them, so a wrong total sat beside a right table.
 *
 * Pure, and exported, so the arithmetic can be checked against cells written
 * out by hand.
 */
export function tallyOf(cells) {
  const count = (verdict) => cells.filter((c) => c.verdict === verdict).length;
  // Counted from the vocabulary rather than from a list written out again
  // here. VERDICTS was declared in src/verdict.mjs and read by nothing, not
  // even by the file that declares it, so it was a canonical list of the five
  // verdicts that nothing was canonical about: the engine could grow a sixth
  // and these counts would quietly not include it, leaving the five short of
  // the cell count with no sign of where the difference went.
  const byVerdict = Object.fromEntries(VERDICTS.map((v) => [v, count(v)]));
  // A verdict the vocabulary does not name is this kit having broken its own
  // contract, and it must not be absorbed silently by a sum that is short.
  const unknown = [...new Set(cells.map((c) => c.verdict))].filter((v) => !VERDICTS.includes(v));
  if (unknown.length) {
    throw new Error(`the run produced verdicts that are not in VERDICTS: ${unknown.join(', ')}`);
  }
  return {
    ...byVerdict,
    // Counted separately, and inside crashed as well, so a reader of the
    // document can tell a reader that fell over from a reply this kit could
    // not parse. The report had to recount the cells to find this out.
    adapter_fault: cells.filter((c) => c.adapter_fault).length,
    // How much of the not-covered column is this kit's gap rather than the
    // reader's. It is the largest figure on the page and most of it is this:
    // an adapter written for part of the corpus, published under a library's
    // name, where it reads as something the library cannot do.
    adapter_scope: cells.filter((c) => c.adapter_scope).length,
    measured: cells.filter(isMeasurement).length,
    cells: cells.length,
  };
}

/** How many of the measurements read stored bytes, and how many a live service. */
export function measurementSplit(cells) {
  return {
    frozen: cells.filter((c) => c.source === 'frozen' && isMeasurement(c)).length,
    live: cells.filter((c) => c.source === 'live' && isMeasurement(c)).length,
  };
}

/** A cell that actually put a question to the subject and got an answer. */
export function isMeasurement(cell) {
  // An adapter fault is this kit failing to understand a reply, not a reading
  // of anybody's software. src/verdict.mjs says such a reply "has told us
  // nothing"; the tally counted it as a measurement anyway, so a bug here
  // inflated the measured figure and put a crash under the subject's name.
  return cell.verdict !== 'undefined' && cell.verdict !== 'unmeasured' && !cell.adapter_fault;
}

const TEXT = ['shape', 'subject', 'severity', 'source', 'evidence', 'disclosure'];
const MARKS = ['adapter_fault', 'adapter_scope', 'served_elsewhere', 'says_nothing_about_subject'];

/**
 * Refuse a cell whose fields are not of the kind a run writes.
 *
 * The hash turns each field into text, so a verdict of ["handled"] hashes like
 * "handled" while the page, which compares exactly, leaves the cell out.
 */
function refuseMalformed(c) {
  const where = `the cell for ${c?.shape}/${c?.subject}`;
  if (!VERDICTS.includes(c?.verdict)) throw new Error(`${where} holds no verdict this kit knows`);
  for (const k of TEXT) {
    if (c[k] !== undefined && c[k] !== null && typeof c[k] !== 'string') {
      throw new Error(`${where} holds a ${k} that is not text`);
    }
  }
  for (const k of MARKS) {
    if (c[k] !== undefined && typeof c[k] !== 'boolean') {
      throw new Error(`${where} holds a mark ${k} that is not true or false`);
    }
  }
}

/**
 * The hash a run is attested by.
 *
 * Deliberately computed over the verdicts alone, sorted, with no timestamps:
 * two runs of the same corpus against the same software must produce the same
 * hash, or the attestation would record the clock rather than the result.
 */
export async function resultHash(result) {
  const { createHash } = await import('node:crypto');

  // What a cell claims, not just how it was graded.
  //
  // This covered the shape, the subject, the verdict and the severity, and
  // nothing else. So the figure a reader got wrong, the transaction a finding
  // points at, whether a finding has been disclosed, whether the answer came
  // from stored bytes or a live service, and whether a crash was this kit's
  // own fault were all outside the hash that this project asks people to
  // check its page against. A run could publish a different wrong amount
  // under a different transaction link and still match the hash written on
  // the ledger, which is the one thing the attestation exists to prevent.
  //
  // detail stays out on purpose. It is prose, it quotes whatever a service
  // happened to say, and holding it would make the hash change when a wording
  // changes without any claim changing. Everything a reader could check
  // against the ledger is in.
  // Each field is length-prefixed, and that is not decoration. The fields used
  // to be joined with tabs and the rows with newlines, and neither separator
  // was escaped: severity comes from corpus/shapes.json and disclosure from
  // corpus/disclosures.json, both of them text somebody writes. A severity of
  // "high\t-\tfrozen\te\tnone\t-\t-\nB1\ts\thandled\tnone" makes one row
  // encode as two, so a two-cell result and a one-cell result with a crafted
  // severity hash identically. That means a cell can be deleted from a
  // published result while the hash recorded on the ledger still verifies,
  // which is the single thing the attestation exists to prevent.
  //
  // With a length in front of every field there is exactly one way to read the
  // encoding back, so no field's contents can imitate the structure around it.
  const field = (v) => {
    const t = v === undefined || v === null ? '-' : String(v);
    return `${t.length}:${t}`;
  };
  for (const c of result.cells) refuseMalformed(c);
  const canonical = result.cells
    .map((c) => [
      c.shape,
      c.subject,
      c.verdict,
      c.severity,
      c.adapter_fault ? 'kit-fault' : '-',
      c.source ?? '-',
      c.evidence ?? '-',
      c.disclosure ?? '-',
      // The three marks that say whose gap a not-covered cell is and whether a
      // reader handed the answer over in another form. verdict.mjs calls these
      // distinctions the whole point of the file and the page publishes
      // adapter_scope as its largest figure, and all three sat outside the
      // hash: every unsupported cell could be relabelled unasked, moving the
      // reader's gap onto this kit or the reverse, without the attestation
      // noticing.
      c.adapter_scope ? 'kit-scope' : '-',
      c.served_elsewhere ? 'elsewhere' : '-',
      c.says_nothing_about_subject ? 'no-claim' : '-',
      stableJson(c.expected),
      stableJson(c.actual),
    ].map(field).join('\t'))
    .sort()
    .join('\n');
  // A run over an incomplete corpus has no digest, and the prefix used to fold
  // in the literal string "null" when that happened: any two partial corpora
  // with the same cells then hashed identically, and the result still said
  // shape_count 54. Nothing refused to record that on the ledger. A hash that
  // binds a result to no corpus at all is not a hash worth attesting, so it
  // says what it is and the attester can refuse it.
  const corpus = result.corpus_digest
    ?? `incomplete:${result.cells.length}:${new Set(result.cells.map((c) => c.shape)).size}`;
  return createHash('sha256')
    .update(`readback/${HASH_FORMAT}/${result.corpus_version}/${corpus}\n${canonical}\n`)
    .digest('hex');
}

/**
 * A value as JSON can hold it, so that a result can always be written down.
 *
 * A BigInt becomes its digits. A cycle is marked rather than followed. A
 * function, a symbol and a number JSON has no word for are named, because
 * JSON.stringify would drop them and two different answers would read the same.
 */
function plain(v, { sort = false } = {}) {
  const above = new Set();
  const walk = (x) => {
    if (typeof x === 'bigint') return String(x);
    if (typeof x === 'function') return '[readback:function]';
    if (typeof x === 'symbol') return `[readback:symbol:${String(x.description ?? '')}]`;
    if (typeof x === 'number' && !Number.isFinite(x)) return `[readback:${String(x)}]`;
    if (x === null || typeof x !== 'object') return x;
    if (above.has(x)) return '[readback:cycle]';
    above.add(x);
    const keys = Array.isArray(x) ? null : Object.keys(x);
    const out = keys
      ? Object.fromEntries((sort ? keys.sort() : keys).map((k) => [k, walk(x[k])]))
      : x.map(walk);
    above.delete(x);
    return out;
  };
  return walk(v);
}

/**
 * A value as one line, with object keys in a fixed order.
 *
 * Two readers can answer the same thing with the keys in a different order,
 * and that is not a different answer, so the hash must not say it is.
 */
function stableJson(v) {
  if (v === undefined) return '-';
  const out = JSON.stringify(plain(v, { sort: true }));
  return out === undefined ? '[readback:unencodable]' : out;
}
