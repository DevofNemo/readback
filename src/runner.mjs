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
  try {
    const raw = await fs.readFile(path.join(root, 'corpus', 'withdrawn.json'), 'utf8');
    withdrawn = JSON.parse(raw).withdrawn ?? [];
  } catch { /* nothing withdrawn yet */ }
  try {
    const raw = await fs.readFile(path.join(root, 'corpus', 'disclosures.json'), 'utf8');
    disclosures = JSON.parse(raw).disclosures ?? {};
  } catch { /* nothing disclosed yet */ }
  // What the ledger holds about the published run, written by attest.mjs only
  // after it has read its own record back from the network. Absent until a run
  // has been recorded, and the page says so rather than guessing.
  let attestation = null;
  try {
    const raw = await fs.readFile(path.join(root, 'corpus', 'attestation.json'), 'utf8');
    attestation = JSON.parse(raw);
  } catch { /* nothing recorded on the ledger yet */ }
  // What the byte-level check found, written by scripts/check-roundtrip.mjs
  // after it has actually decoded and re-encoded every stored blob. Absent
  // until that check has run, and the page says so rather than implying it.
  let roundtrip = null;
  try {
    const raw = await fs.readFile(path.join(root, 'corpus', 'roundtrip.json'), 'utf8');
    roundtrip = JSON.parse(raw);
  } catch { /* the byte-level check has not been run against this corpus */ }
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
  let goldens = null;
  try {
    goldens = JSON.parse(
      await fs.readFile(path.join(root, 'corpus', 'goldens.json'), 'utf8'),
    );
  } catch { /* the goldens check has not been run against this corpus */ }
  // Defects in a real indexer, reproduced on the commit before each fix.
  // Written by scripts/regression.mjs from runs it has just made; absent until
  // it has been run, and the page says so rather than implying the work.
  let regressions = null;
  try {
    regressions = JSON.parse(
      await fs.readFile(path.join(root, 'corpus', 'regressions.json'), 'utf8'),
    );
  } catch { /* the regression runs have not been made in this checkout */ }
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
    try {
      const d = JSON.parse(await fs.readFile(path.join(root, file), 'utf8'));
      measured[name] = d.measured_at ?? d.checked_at ?? null;
    } catch { measured[name] = null; }
  }
  // What this project does not do, kept as data so that the published page and
  // the repository cannot drift apart.
  let limits = [];
  try {
    const raw = await fs.readFile(path.join(root, 'corpus', 'limits.json'), 'utf8');
    limits = JSON.parse(raw).limits ?? [];
  } catch { /* the page simply makes no claim about its own limits */ }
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
  const loaded = [];
  const skipped = [];
  for (const file of files) {
    // An absolute path has to be a file URL, or this fails on Windows.
    const mod = await import(pathToFileURL(path.join(dir, file)).href);
    const subject = mod.default;
    if (!subject?.id) continue;
    if (names?.length && !names.includes(subject.id)) continue;

    // A subject may need something that is not there, such as a binary that
    // has not been built. Skipping it is honest; filling the matrix with
    // not-covered cells for a reader nobody ran is not.
    if (typeof subject.available === 'function') {
      const state = await subject.available();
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
/**
 * A digest of every adapter in src/subjects/, computed exactly as
 * generate/attest.mjs computes it. Kept in step with that file by
 * scripts/check-attestation.mjs, which derives a run id from both and compares
 * it to the record on the ledger.
 */
async function adapterDigest() {
  const { createHash } = await import('node:crypto');
  const dir = path.join(root, 'src', 'subjects');
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.mjs')).sort();
  const h = createHash('sha256');
  for (const file of files) {
    h.update(file);
    h.update(await fs.readFile(path.join(dir, file)));
  }
  return h.digest('hex').slice(0, 16);
}

// How long one adapter may take over one shape before the run gives up on it.
//
// This kit runs other people's code: that is the whole point of an adapter,
// and the contributing guide invites it. An adapter that throws is recorded as
// crashed, and an adapter that never returns was recorded as nothing at all,
// because `await` waits forever. The run stopped with no output, no cell, and
// nothing to say which of 324 it was stuck on, which is the worst failure a
// measuring tool can have.
//
// Generous, because a slow adapter is not a broken one, and overridable for a
// slower one still. The live reader has its own, shorter, inside fetch.mjs.
// Read when it is used rather than when this file loads, so setting it takes
// effect for the next run instead of for the next process.
const answerTimeoutMs = () => Number(process.env.READBACK_ANSWER_TIMEOUT_MS ?? 120000);

/**
 * A subject's answer, or a reply saying it did not give one in time.
 *
 * Not graded against the subject: a measurement that could not be taken is
 * exactly what `unmeasured` is for, and the same thing the live reader reports
 * when the network is gone. Calling it wrong would be this kit inventing a
 * defect out of its own patience running out.
 */
async function answerWithin(subject, shape, fixture) {
  const limit = answerTimeoutMs();
  if (!Number.isFinite(limit) || limit <= 0) {
    return subject.answer(shape, fixture);
  }
  let timer;
  const seconds = Math.max(1, Math.round(limit / 1000));
  try {
    return await Promise.race([
      subject.answer(shape, fixture),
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

export async function run({ subjects, corpus, shapeIds = null, skipped = [], onResult = null }) {
  const started = new Date().toISOString();
  const cells = [];

  const shapes = corpus.shapes.filter(
    (s) => (!shapeIds || shapeIds.includes(s.id)) && corpus.fixtures[s.id]);

  for (const shape of shapes) {
    const fixture = corpus.fixtures[shape.id];
    for (const subject of subjects) {
      let outcome;
      try {
        const reply = await answerWithin(subject, shape, fixture);
        outcome = grade(shape, fixture.truth.answer, reply);
      } catch (e) {
        outcome = crashed(e);
      }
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
    adapters: await adapterDigest(),
    shape_count: corpus.shapes.length,
    network: Object.values(corpus.fixtures)[0]?.network ?? null,
    derived_by: Object.values(corpus.fixtures)[0]?.derived_by ?? null,
    started,
    finished: new Date().toISOString(),
    subjects: subjects.map((s) => ({
      id: s.id, subject_class: s.subject_class, describe: s.describe, version: s.version ?? null,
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
      stableJson(c.expected),
      stableJson(c.actual),
    ].join('\t'))
    .sort()
    .join('\n');
  return createHash('sha256')
    .update(`readback/2/${result.corpus_version}/${result.corpus_digest}\n${canonical}\n`)
    .digest('hex');
}

/**
 * A value as one line, with object keys in a fixed order.
 *
 * Two readers can answer the same thing with the keys in a different order,
 * and that is not a different answer, so the hash must not say it is.
 */
function stableJson(v) {
  if (v === undefined) return '-';
  const order = (x) => {
    if (Array.isArray(x)) return x.map(order);
    if (x && typeof x === 'object') {
      return Object.fromEntries(Object.keys(x).sort().map((k) => [k, order(x[k])]));
    }
    if (typeof x === 'bigint') return String(x);
    return x;
  };
  return JSON.stringify(order(v));
}
