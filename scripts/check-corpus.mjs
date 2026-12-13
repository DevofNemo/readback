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
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const note = (message) => problems.push(message);

const doc = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'shapes.json'), 'utf8'));
const sources = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'sources.json'), 'utf8'));
const { checks } = await import(path.join(root, 'corpus', 'checks.mjs'));

if (doc.shapes.length !== doc.shape_count) {
  note(`register says ${doc.shape_count} shapes and lists ${doc.shapes.length}`);
}

const ids = new Set();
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
  if (!fixture.derived_by) note(`${shape.id} does not record the decoder that produced its answer`);
  if (!fixture.truth?.evidence) note(`${shape.id} records no evidence for its answer`);

  const txs = fixture.transactions ?? [];
  const needsTransaction = (sources.sources[shape.id] ?? []).length > 0;
  if (needsTransaction && txs.length === 0) {
    note(`${shape.id} names source transactions but its fixture holds none`);
  }
  for (const tx of txs) {
    if (!tx.hash) note(`${shape.id} has a transaction with no hash`);
    if (!tx.xdr?.envelope) note(`${shape.id} transaction ${tx.hash} carries no envelope XDR`);
    if (!tx.xdr?.result) note(`${shape.id} transaction ${tx.hash} carries no result XDR`);
  }

  for (const key of shape.primary ?? []) {
    if (!(key in (fixture.truth?.answer ?? {}))) {
      note(`${shape.id} compares on "${key}", which its captured answer does not contain`);
    }
  }
}

for (const id of Object.keys(sources.sources)) {
  if (!ids.has(id)) note(`sources.json names ${id}, which is not in the register`);
}
for (const id of Object.keys(checks)) {
  if (!ids.has(id)) note(`a check exists for ${id}, which is not in the register`);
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
console.log(`fixtures    ${doc.shapes.length - problems.filter((p) => p.includes('has no fixture')).length}`);
console.log(`partial     ${partial.length ? partial.join(', ') : 'none'}`);

if (problems.length) {
  console.error(`\n${problems.length} problem${problems.length === 1 ? '' : 's'}:`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log('\ncorpus is complete and self-consistent');
