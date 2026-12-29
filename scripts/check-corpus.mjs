// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Corpus integrity check.
//
// This runs in CI and is the thing that stops the corpus from quietly making
// claims it cannot support. It needs no network: everything it checks is
// already frozen into the repository.
//
//   every shape in the register has a fixture
//   every fixture names the shape it is filed under
//   every fixture carries at least one transaction, with envelope and result
//   every compared key exists in the captured answer
//   every citation is a CAP, a SEP, SAC, Soroban, or core
//   the group counts in the register add up to the shape count

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const note = (message) => problems.push(message);

const doc = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'shapes.json'), 'utf8'));
const sources = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'sources.json'), 'utf8'));
// pathToFileURL, as the other dynamic import in this file already does. An
// absolute path is not a module specifier on Windows, where it begins with a
// drive letter and reads as a protocol.
const { checks } = await import(pathToFileURL(path.join(root, 'corpus', 'checks.mjs')).href);

if (doc.shapes.length !== doc.shape_count) {
  note(`register says ${doc.shape_count} shapes and lists ${doc.shapes.length}`);
}

if (!doc.shapes.length) note('the register lists no shapes');

const ids = new Set();
// The severities the verdict model knows. A shape graded with anything else
// reaches the report as a severity nothing defines.
const GRADED_SEVERITIES = ['critical', 'high', 'medium', 'low'];

const CITATION = /^(CAP-\d+( \+ CAP-\d+)*|SEP-\d+|SAC|Soroban|core)$/;

for (const shape of doc.shapes) {
  if (ids.has(shape.id)) note(`${shape.id} appears twice in the register`);
  ids.add(shape.id);

  for (const field of ['name', 'question', 'truth', 'basis', 'severity_if_wrong']) {
    if (!shape[field]) note(`${shape.id} has no ${field}`);
  }
  if (!Array.isArray(shape.primary) || shape.primary.length === 0) {
    note(`${shape.id} names no compared keys`);
  }
  // A severity outside the set the verdict model knows is carried through to
  // the report and rendered as whatever it says, so a typo becomes a severity
  // on the page that nothing anywhere defines. Presence was checked and the
  // value was not.
  if (shape.severity_if_wrong && !GRADED_SEVERITIES.includes(shape.severity_if_wrong)) {
    note(`${shape.id} is graded "${shape.severity_if_wrong}", `
      + `which is not one of ${GRADED_SEVERITIES.join(', ')}`);
  }
  if (!CITATION.test(shape.basis)) {
    note(`${shape.id} cites "${shape.basis}", which is not a CAP, a SEP, SAC, Soroban or core`);
  }
  if (!doc.groups[shape.group]) note(`${shape.id} is in group ${shape.group}, which the register does not describe`);
  if (!(shape.id in sources.sources)) note(`${shape.id} has no entry in sources.json`);
  if (!checks[shape.id]) note(`${shape.id} has no check`);

  let fixture;
  try {
    fixture = JSON.parse(await fs.readFile(
      path.join(root, 'corpus', 'fixtures', `${shape.id}.json`), 'utf8'));
  } catch {
    note(`${shape.id} has no fixture`);
    continue;
  }

  if (fixture.shape !== shape.id) {
    note(`fixture ${shape.id}.json is filed under ${shape.id} but names ${fixture.shape}`);
  }
  if (fixture.name !== shape.name) {
    note(`${shape.id} is named "${shape.name}" in the register and "${fixture.name}" in its fixture`);
  }
  // The fixture repeats what the register says about it, and a reader who opens
  // one file should not be told something else than a reader of the other.
  if (fixture.question !== shape.question) {
    note(`${shape.id} asks one question in the register and another in its fixture`);
  }
  if (fixture.truth?.located_at !== shape.truth) {
    note(`${shape.id} finds its answer at "${shape.truth}" in the register and at `
      + `"${fixture.truth?.located_at}" in its fixture`);
  }
  for (const field of ['group', 'basis']) {
    if (fixture[field] !== shape[field]) {
      note(`${shape.id} has ${field} "${shape[field]}" in the register and "${fixture[field]}" in its fixture`);
    }
  }
  // sources.json is what the site lists as the shape's transactions.
  const listed = sources.sources[shape.id] ?? [];
  const captured = (fixture.transactions ?? []).map((t) => t.hash);
  if (JSON.stringify(listed) !== JSON.stringify(captured)) {
    note(`${shape.id} was captured from other transactions than sources.json lists`);
  }
  if (!fixture.derived_by) note(`${shape.id} does not record the decoder that produced its answer`);
  if (!fixture.truth?.evidence) note(`${shape.id} records no evidence for its answer`);

  const txs = fixture.transactions ?? [];
  const needsTransaction = (sources.sources[shape.id] ?? []).length > 0;
  if (needsTransaction && txs.length === 0) {
    note(`${shape.id} names source transactions but its fixture holds none`);
  }
  for (const tx of txs) {
    if (!tx.hash) note(`${shape.id} has a transaction with no hash`);
    // The hash is what a reader checks this fixture against on a block
    // explorer, so a truncated or mistyped one is a provenance claim that
    // leads nowhere. Presence was checked and the shape of it was not.
    else if (!/^[0-9a-f]{64}$/.test(tx.hash)) {
      note(`${shape.id} names transaction "${String(tx.hash).slice(0, 20)}", `
        + 'which is not 64 hex characters');
    }
    if (!tx.xdr?.envelope) note(`${shape.id} transaction ${tx.hash} carries no envelope XDR`);
    if (!tx.xdr?.result) note(`${shape.id} transaction ${tx.hash} carries no result XDR`);
  }

  // The brace that closes this loop used to be missing, so everything below ran
  // inside it: for a shape comparing N keys the null check ran N times over, and
  // each offending key was reported N times. Every shape in this corpus compares
  // on one key, where N squared is one, which is why it went unseen.
  for (const key of shape.primary ?? []) {
    if (!(key in (fixture.truth?.answer ?? {}))) {
      note(`${shape.id} compares on "${key}", which its captured answer does not contain`);
    }
  }

  // A compared field's expected value may not be null, and the reason is in the
  // verdict model. This kit deliberately distinguishes a subject that reports
  // null from one that omits the field: the first answers, the second omits
  // silently, and separating those two is most of the point. That distinction
  // only works while the ledger's own answer is a value. If a shape expected
  // null, a subject that correctly left the field out would be graded wrong for
  // it, and the kit would be manufacturing exactly the kind of false finding it
  // withdrew three of in December. No shape does this today; this is here so
  // that none can start.
  for (const key of shape.primary ?? []) {
    if (fixture?.truth?.answer?.[key] === null) {
      note(`${shape.id} expects null for "${key}"; a compared field needs a value, `
        + 'because a subject that omits the field would otherwise be graded wrong for agreeing');
    }
  }
}

for (const id of Object.keys(sources.sources)) {
  if (!ids.has(id)) note(`sources.json names ${id}, which is not in the register`);
}
for (const id of Object.keys(checks)) {
  if (!ids.has(id)) note(`a check exists for ${id}, which is not in the register`);
}

// A shape also has to be rebuildable. The register, the fixtures, the sources
// and the checks were all cross-referenced here, and the builders were not, so
// a shape could have had an entry everywhere a reader looks and still have had
// no code able to produce it again. That is the one thing a corpus cannot do
// without: a fixture nobody can regenerate is a number on a page.
const builders = new Set();
for (const file of (await fs.readdir(path.join(root, 'generate', 'shapes')))
  .filter((f) => f.endsWith('.mjs'))
  .sort()) {
  const mod = await import(pathToFileURL(path.join(root, 'generate', 'shapes', file)).href);
  for (const shape of mod.default ?? []) {
    if (builders.has(shape.id)) {
      note(`two builders claim to produce ${shape.id}`);
    }
    builders.add(shape.id);
    if (!ids.has(shape.id)) {
      note(`generate/shapes/${file} builds ${shape.id}, which is not in the register`);
    }
  }
}
for (const id of ids) {
  if (!builders.has(id)) note(`${id} has no builder, so it cannot be produced again`);
}

// The hardening guide cites shapes by id. A citation to a shape that does not
// exist, or to one that was removed, turns the guide into a page nobody can
// check, so the references are verified rather than trusted.
try {
  const guide = await fs.readFile(path.join(root, 'docs', 'hardening.md'), 'utf8');
  const cited = new Set([...guide.matchAll(/`([A-Z]\d+)`/g)].map((m) => m[1]));
  for (const id of cited) {
    if (!ids.has(id)) note(`the hardening guide cites ${id}, which is not in the register`);
  }
  const uncited = [...ids].filter((id) => !cited.has(id));
  console.log(`guide cites ${cited.size} shapes, ${uncited.length} uncited`);
  if (cited.size < ids.size / 2) {
    note(`the hardening guide cites only ${cited.size} of ${ids.size} shapes`);
  }
} catch {
  note('docs/hardening.md is missing, and the RFP this project answers names a hardening guide');
}

const extra = (await fs.readdir(path.join(root, 'corpus', 'fixtures')))
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace(/\.json$/, ''))
  .filter((id) => !ids.has(id));
for (const id of extra) note(`fixture ${id}.json has no shape in the register`);

const partial = [];
for (const shape of doc.shapes) {
  try {
    const fx = JSON.parse(await fs.readFile(
      path.join(root, 'corpus', 'fixtures', `${shape.id}.json`), 'utf8'));
    if (fx.truth?.gap) partial.push(shape.id);
  } catch { /* already reported above */ }
}

console.log(`shapes      ${doc.shapes.length}`);
console.log(`groups      ${Object.keys(doc.groups).length}`);
// The findings this project published and then took back. Four of five were
// withdrawn, and the submission says the record keeps the disproving
// transaction hash for each, which is the single thing that makes a
// withdrawal checkable rather than a change of mind. Nothing was holding it:
// a withdrawal added with no evidence would have left that claim false and
// every check passing.
try {
  const raw = await fs.readFile(path.join(root, 'corpus', 'withdrawn.json'), 'utf8');
  const withdrawn = JSON.parse(raw).withdrawn ?? [];
  for (const w of withdrawn) {
    const where = `withdrawn finding ${w.id ?? '(no id)'}`;
    for (const field of ['id', 'shape', 'subject', 'claimed', 'measured', 'why_it_was_wrong']) {
      if (!String(w[field] ?? '').trim()) problems.push(`${where} has no ${field}`);
    }
    const hashes = [...String(w.evidence ?? '').matchAll(/\b[0-9a-f]{64}\b/g)];
    if (!hashes.length) {
      problems.push(`${where} cites no transaction, so the withdrawal cannot be checked`);
    }
    if (w.shape && !doc.shapes.some((x) => x.id === w.shape)) {
      problems.push(`${where} names shape ${w.shape}, which the register does not hold`);
    }
  }
  console.log(`withdrawn   ${withdrawn.length}, each citing a transaction`);
} catch (e) {
  if (e.code !== 'ENOENT') problems.push(`corpus/withdrawn.json could not be read: ${e.message}`);
}

// The defects reproduced on the commit before their fix. The page says the
// defect is shown rather than described, and what makes that true is that the
// fixed answer is the corpus answer: if those two drift apart, the harness is
// demonstrating agreement with something other than the ledger. Read by the
// report and checked by nothing.
try {
  const raw = await fs.readFile(path.join(root, 'corpus', 'regressions.json'), 'utf8');
  const results = JSON.parse(raw).results ?? [];
  for (const r of results) {
    const where = `regression ${r.shape ?? '(no shape)'}`;
    const shape = doc.shapes.find((x) => x.id === r.shape);
    if (!shape) { problems.push(`${where} names a shape the register does not hold`); continue; }
    if (!String(r.issue ?? '').trim()) problems.push(`${where} names no issue`);
    if (!String(r.fix_commit ?? '').trim()) problems.push(`${where} names no fixing commit`);

    let fixture = null;
    try {
      fixture = JSON.parse(await fs.readFile(
        path.join(root, 'corpus', 'fixtures', `${r.shape}.json`), 'utf8'));
    } catch { /* the missing fixture is already a problem above */ }
    if (fixture && !fixture.transactions.some((t) => t.hash === r.transaction)) {
      problems.push(`${where} was run against a transaction that is not in its fixture`);
    }
    // The answer after the fix has to be the corpus answer, on the keys the
    // shape compares. A harness that agrees with itself proves nothing.
    const after = r.after ?? r.fixed;
    if (after && typeof after === 'object' && fixture) {
      for (const key of shape.primary ?? []) {
        if (!(key in after)) { problems.push(`${where} does not answer ${key} after the fix`); continue; }
        if (JSON.stringify(after[key]) !== JSON.stringify(fixture.truth.answer[key])) {
          problems.push(`${where} answers ${key} after the fix with something `
            + 'other than what the ledger recorded');
        }
      }
    }
  }
  console.log(`regressions ${results.length}, each agreeing with the ledger after its fix`);
} catch (e) {
  if (e.code !== 'ENOENT') problems.push(`corpus/regressions.json could not be read: ${e.message}`);
}

console.log(`fixtures    ${doc.shapes.length - problems.filter((p) => p.includes('has no fixture')).length}`);
console.log(`partial     ${partial.length ? partial.join(', ') : 'none'}`);

if (problems.length) {
  console.error(`\n${problems.length} problem${problems.length === 1 ? '' : 's'}:`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log('\ncorpus is complete and self-consistent');
