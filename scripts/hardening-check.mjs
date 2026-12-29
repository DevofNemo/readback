// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Hold the hardening guide to the manifest, and gate its publication.
//
// The guide is the one deliverable here written for a human rather than
// produced by a machine, which makes it the one most able to drift. Every claim
// in it cites the shape that produced it, so those citations are the join: this
// script checks that every shape the guide cites exists, that every shape in
// the corpus is cited somewhere, and that the table of what the guide covers is
// generated from the manifest rather than typed.
//
// It also enforces the publication gate. The guide is addressed to the Stellar
// developer documentation, and nothing written here belongs there until someone
// who works on stellar-core or the platform has read it. That review is
// recorded in docs/hardening-review.json, and until it names a reviewer this
// script refuses to produce the submission bundle and the guide carries a
// banner saying so. The gate is not advisory: --export exits non-zero while the
// guide is unreviewed.
//
// Run with no arguments to check and regenerate. Run with --export to try to
// produce the bundle for the documentation site.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCorpus } from '../src/runner.mjs';
import { writeWhole } from '../src/write.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GUIDE = path.join(root, 'docs', 'hardening.md');
const REVIEW = path.join(root, 'docs', 'hardening-review.json');

const TABLE_START = '<!-- generated: coverage table, by scripts/hardening-check.mjs -->';
const TABLE_END = '<!-- end generated -->';
const BANNER_START = '<!-- generated: review status, by scripts/hardening-check.mjs -->';
const BANNER_END = '<!-- end generated -->';

/** Every shape the guide cites, in the order the sections appear. */
function citationsBySection(markdown) {
  const sections = [];
  let current = null;
  for (const line of markdown.split('\n')) {
    const heading = /^##\s+(.*)$/.exec(line);
    if (heading) {
      current = { heading: heading[1].trim(), shapes: [] };
      sections.push(current);
      continue;
    }
    if (!current) continue;
    // Anything written as a shape id, not only the ones that exist. The
    // pattern used to be /`([A-HX][0-9])`/, so a citation to `Z9` or `H12`
    // was not seen as a citation at all and the "the guide cites a shape that
    // is not in the corpus" branch could never fire, while this script writes
    // into the published guide that every citation names a shape that exists
    // and that `npm run hardening` fails otherwise.
    for (const m of line.matchAll(/`([A-Z][0-9]{1,2})`/g)) {
      if (!current.shapes.includes(m[1])) current.shapes.push(m[1]);
    }
  }
  return sections;
}

function replaceBlock(text, start, end, body) {
  const from = text.indexOf(start);
  if (from === -1) return null;
  const to = text.indexOf(end, from);
  if (to === -1) return null;
  return text.slice(0, from) + start + '\n' + body + '\n' + end + text.slice(to + end.length);
}

async function main() {
  const exporting = process.argv.includes('--export');

  let manifest;
  try {
    manifest = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'manifest.json'), 'utf8'));
  } catch {
    console.log('cannot run: corpus/manifest.json is missing. Run `npm run manifest` first.');
    process.exit(2);
  }

  // The manifest carries the digest of the corpus it was generated from, and
  // this printed that digest into the guide without ever comparing it with the
  // corpus on disk. The chain regenerates the manifest first, so inside a
  // release the two always agreed; run on its own against a stale manifest,
  // this would have published a guide describing a corpus that is not here and
  // stamped it with the old corpus's digest as though it were current.
  const corpus = await loadCorpus();
  if (manifest.corpus_digest && corpus.corpus_digest
    && manifest.corpus_digest !== corpus.corpus_digest) {
    console.error('the manifest was generated from a different corpus:');
    console.error(`  manifest  ${manifest.corpus_digest}`);
    console.error(`  corpus    ${corpus.corpus_digest}`);
    console.error('Run `npm run manifest` before this, or the guide describes a corpus');
    console.error('that is not the one in this repository.');
    process.exit(1);
  }

  const review = JSON.parse(await fs.readFile(REVIEW, 'utf8'));
  const guide = await fs.readFile(GUIDE, 'utf8');

  const byShape = new Map(manifest.entries.map((e) => [e.shape, e]));
  const sections = citationsBySection(guide);
  const cited = new Set(sections.flatMap((s) => s.shapes));

  const problems = [];
  for (const shape of cited) {
    if (!byShape.has(shape)) {
      problems.push(`the guide cites ${shape}, which is not in the corpus`);
    }
  }
  for (const shape of byShape.keys()) {
    if (!cited.has(shape)) {
      problems.push(`${shape} is in the corpus but no section of the guide cites it, so a reader `
        + 'of the guide never learns what it found');
    }
  }

  if (problems.length) {
    console.log(`the guide and the corpus disagree (${problems.length}):`);
    for (const p of problems) console.log(`  ${p}`);
    process.exit(1);
  }

  // The table, built from the manifest so it cannot be typed wrong.
  const rows = ['| section | shapes behind it | protocol changes |', '| --- | --- | --- |'];
  for (const section of sections) {
    if (section.shapes.length === 0) continue;
    const changes = [...new Set(
      section.shapes.flatMap((id) => byShape.get(id).rests_on),
    )].sort();
    rows.push(`| ${section.heading} | ${section.shapes.join(', ')} | ${changes.join(', ')} |`);
  }
  rows.push('');
  rows.push(`Generated from \`corpus/manifest.json\` at corpus digest \`${manifest.corpus_digest}\`.`);
  rows.push(`Every one of the ${byShape.size} shapes in the corpus is cited by some section above,`);
  rows.push('and every citation names a shape that exists; `npm run hardening` fails otherwise.');

  const reviewed = Boolean(review.reviewed_by);
  const banner = reviewed
    ? [
      `> **Reviewed.** ${review.reviewed_by}, ${review.role}, reviewed this guide on`,
      `> ${review.reviewed_on}. ${review.note ?? ''}`.trimEnd(),
    ].join('\n')
    : [
      '> **Not yet reviewed, and not ready for the Stellar developer documentation.**',
      '>',
      '> This guide is written to be published on developers.stellar.org, and it should not be',
      '> until someone who works on stellar-core or the platform has read it. Nobody has. Each',
      '> lesson below cites the shape that shows it and every shape has a transaction on the',
      '> ledger, so each one is checkable, but checkable is not the same as checked by the people',
      '> who maintain the implementation. Treat it as a reading of the corpus, not as guidance',
      '> from the protocol team. `npm run hardening -- --export` refuses to produce a submission',
      '> bundle while this notice stands.',
    ].join('\n');

  let next = replaceBlock(guide, BANNER_START, BANNER_END, banner);
  if (next === null) {
    console.log(`cannot run: ${path.relative(root, GUIDE)} has no review-status block. `
      + `Add ${BANNER_START} and ${BANNER_END} near the top.`);
    process.exit(2);
  }
  next = replaceBlock(next, TABLE_START, TABLE_END, rows.join('\n'));
  if (next === null) {
    console.log(`cannot run: ${path.relative(root, GUIDE)} has no coverage-table block.`);
    process.exit(2);
  }

  if (next !== guide) await writeWhole(GUIDE, next);

  console.log(`guide: ${sections.filter((s) => s.shapes.length).length} sections, `
    + `${cited.size} shapes cited, all ${byShape.size} corpus shapes covered`);
  console.log(next === guide ? 'the generated blocks were already current' : 'rewrote the generated blocks');

  if (!exporting) {
    console.log(reviewed
      ? `review: ${review.reviewed_by} (${review.role}) on ${review.reviewed_on}`
      : 'review: none recorded, so the guide is marked not ready for publication');
    return;
  }

  if (!reviewed) {
    console.log('');
    console.log('refusing to export: no reviewer is recorded in docs/hardening-review.json.');
    console.log('A guide addressed to the protocol\'s own documentation does not get published');
    console.log('because its author is confident. Record the review first.');
    process.exit(1);
  }

  const out = path.join(root, 'out', 'hardening-submission.md');
  await fs.mkdir(path.dirname(out), { recursive: true });
  await writeWhole(out, next);
  console.log(`wrote ${path.relative(root, out)} for submission`);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
