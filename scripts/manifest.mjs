// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Generate the per-change manifest: corpus/manifest.json and docs/manifest.md.
//
// The corpus already says which protocol change each shape rests on, and the
// coverage report already says which union arms the corpus reached. Neither
// answers the question a protocol engineer actually asks, which is: for this
// change, what does the corpus cover and what does it miss? This joins the two
// so that the answer is per change rather than per total, and writes it as data
// a reader in any language can consume without running this project's code.
//
// The join is also a check. corpus/caps.json is editorial, since nothing in the
// schema records which change introduced an arm, and editorial data in a kit
// whose argument is verifiability has to be the most heavily checked thing in
// it. This script fails when an arm named there does not exist in the schema,
// when a shape rests on a change the file does not describe, or when a change is
// described but no shape covers it.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { declaredArms, armId } from '../src/arms.mjs';
import { loadCorpus } from '../src/runner.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// A basis is written as a single change or as a composition of two.
const basesOf = (basis) => String(basis).split('+').map((s) => s.trim()).filter(Boolean);

async function main() {
  const caps = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'caps.json'), 'utf8'));
  const corpus = await loadCorpus();

  let reached = [];
  try {
    const cov = JSON.parse(await fs.readFile(path.join(root, 'out', 'coverage.json'), 'utf8'));
    reached = cov.union_arms?.reached_arms ?? [];
  } catch {
    console.log('cannot run: out/coverage.json is missing. Run `npm run coverage` first.');
    process.exit(2);
  }
  const reachedSet = new Set(reached);

  const declared = new Set((await declaredArms(path.join(root, 'schema-xdr'))).map(armId));

  const problems = [];

  // Every arm attributed to a change has to exist in the schema this project
  // pins. An arm named from memory is the failure this whole file exists to
  // prevent in others.
  for (const [cap, entry] of Object.entries(caps.caps)) {
    const named = [
      ...(entry.arms ?? []),
      ...(entry.arms_not_observable ?? []).map((a) => a.arm),
    ];
    for (const arm of named) {
      if (!declared.has(arm)) {
        problems.push(`${cap} names an arm that is not declared in schema-xdr: ${arm}`);
      }
    }
    // An arm listed as invisible to the measurement had better actually be
    // invisible to it, or the list is hiding a real gap behind an excuse.
    for (const a of entry.arms_not_observable ?? []) {
      if (reachedSet.has(a.arm)) {
        problems.push(`${cap} calls ${a.arm} unobservable, but the coverage report reached it`);
      }
    }
  }

  // Every shape's basis has to be described, or the manifest has a hole where a
  // reader expects an explanation.
  const shapesByCap = new Map();
  for (const shape of corpus.shapes) {
    for (const cap of basesOf(shape.basis)) {
      if (!caps.caps[cap]) {
        problems.push(`shape ${shape.id} rests on ${cap}, which corpus/caps.json does not describe`);
        continue;
      }
      if (!shapesByCap.has(cap)) shapesByCap.set(cap, []);
      shapesByCap.get(cap).push(shape.id);
    }
  }

  // And every described change has to be covered, or the file is describing
  // something this corpus does not actually test.
  for (const cap of Object.keys(caps.caps)) {
    if (!shapesByCap.has(cap)) {
      problems.push(`corpus/caps.json describes ${cap}, but no shape covers it`);
    }
  }

  if (problems.length) {
    console.log(`the manifest does not hold together (${problems.length}):`);
    for (const p of problems) console.log(`  ${p}`);
    process.exit(1);
  }

  // The manifest proper.
  const changes = {};
  for (const [cap, entry] of Object.entries(caps.caps)) {
    const arms = entry.arms ?? [];
    const armsReached = arms.filter((a) => reachedSet.has(a));
    const armsMissed = arms.filter((a) => !reachedSet.has(a));
    changes[cap] = {
      title: entry.title,
      why_it_matters: entry.why_it_matters,
      shapes: shapesByCap.get(cap) ?? [],
      arms_attributed: arms.length,
      arms_reached: armsReached,
      arms_not_reached: armsMissed,
      arms_not_observable: entry.arms_not_observable ?? [],
      // Said plainly rather than left to be inferred from two empty lists.
      gap: (() => {
        if (armsMissed.length > 0) {
          return `${armsMissed.length} of ${arms.length} attributed arms are not reached by any shape`;
        }
        if (arms.length > 0) return null;
        if ((entry.arms_not_observable ?? []).length > 0) {
          return 'the arms this change introduced are rendered as strkey strings by the canonical '
            + 'decoder, so arm coverage cannot see them either way; this is a limit of the '
            + 'measurement and not a gap in the corpus, and the shapes above exercise the change '
            + 'on the ledger regardless';
        }
        return 'no union arm is attributed to this change here, so arm coverage says nothing about '
          + 'it; the shapes above are what covers it';
      })(),
    };
  }

  // One entry per shape, carrying its provenance and the answer a reader is
  // expected to produce. This is the part another project can consume: it needs
  // no JavaScript, names its own transactions, and states the expected output
  // rather than pointing at code that computes it.
  const entries = corpus.shapes.map((shape) => {
    const fixture = corpus.fixtures[shape.id];
    return {
      shape: shape.id,
      group: shape.group,
      name: shape.name,
      question: shape.question,
      rests_on: basesOf(shape.basis),
      severity_if_wrong: shape.severity_if_wrong,
      fields_asked_for: shape.primary,
      expected: fixture?.truth?.answer ?? null,
      located_at: fixture?.truth?.located_at ?? null,
      provenance: {
        network: fixture?.network ?? null,
        captured_at: fixture?.captured_at ?? null,
        derived_by: fixture?.derived_by ?? null,
        transactions: (fixture?.transactions ?? []).map((t) => ({
          hash: t.hash,
          ledger: t.ledger ?? null,
        })),
      },
    };
  });

  const manifest = {
    corpus_version: corpus.corpus_version,
    corpus_digest: corpus.corpus_digest,
    generated_from: 'corpus/caps.json, corpus/shapes.json, corpus/fixtures, out/coverage.json',
    schema: 'schema-xdr, pinned to the release scripts/protocol-diff.mjs verifies',
    changes,
    entries,
  };

  await fs.writeFile(
    path.join(root, 'corpus', 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );

  // The readable half.
  const lines = [
    '# Manifest',
    '',
    'Every protocol change this corpus rests on, what covers it, and what it misses. Generated by',
    '`npm run manifest` from the corpus, the schema and the coverage report; `corpus/manifest.json`',
    'is the same thing as data, with each shape\'s transactions and expected answer, for a reader in',
    'another language to consume without running any of this.',
    '',
    'The arm attribution is editorial. Nothing in the schema records which change introduced a given',
    'arm, so that mapping was written by hand in `corpus/caps.json` and is the weakest data here. The',
    'generator refuses to run if an arm named there is absent from the schema, if a shape rests on a',
    'change the file does not describe, or if a change is described with nothing covering it. No',
    'protocol number is claimed: the cached schema tags reach back only to v28, which is later than',
    'most of these changes, and a version recalled rather than checked is a claim a reviewer cannot',
    'confirm.',
    '',
    '| change | what it is | shapes | arms attributed | reached | gap |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  for (const [cap, c] of Object.entries(changes)) {
    let gap;
    if (c.arms_not_reached.length > 0) {
      gap = `${c.arms_not_reached.length} not reached`;
    } else if (c.arms_attributed > 0) {
      gap = 'none';
    } else if (c.arms_not_observable.length > 0) {
      gap = 'not measurable this way';
    } else {
      gap = 'no arms attributed';
    }
    lines.push(`| ${cap} | ${c.title} | ${c.shapes.join(', ')} `
      + `| ${c.arms_attributed} | ${c.arms_reached.length} | ${gap} |`);
  }
  lines.push('');
  lines.push('## Why some changes have no arms attributed');
  lines.push('');
  lines.push('A protocol change does not always add a union arm. Some add a flag, a struct field or a');
  lines.push('new meaning for an existing arm, and arm coverage is silent about all three. Where that is');
  lines.push('the case the row says so rather than showing a zero that reads like a gap. What covers');
  lines.push('those changes is the shapes beside them, each with its own transaction on the ledger.');
  lines.push('');

  await fs.writeFile(path.join(root, 'docs', 'manifest.md'), `${lines.join('\n')}\n`);

  const withGaps = Object.values(changes).filter((c) => c.arms_not_reached.length > 0).length;
  console.log(`manifest: ${Object.keys(changes).length} changes, ${entries.length} entries`);
  console.log(`arm gaps: ${withGaps} change(s) have an attributed arm no shape reaches`);
  console.log('wrote corpus/manifest.json and docs/manifest.md');
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
