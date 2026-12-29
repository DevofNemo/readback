// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// What a protocol added, and whether this corpus reaches any of it.
//
//   node scripts/protocol-diff.mjs [--from v28.0] [--to v30.0] [--verify] [--write]
//
// A corpus is a photograph. Protocols keep arriving, each one adding union
// arms that no existing fixture has ever met, and a kit that cannot say what
// just landed is a kit that quietly goes out of date while still reporting a
// confident coverage number. This answers the only question worth asking when
// a protocol ships: what is new, and does anything here touch it.
//
// It also checks the denominator itself. The coverage number rests on the .x
// files vendored in schema-xdr/, and nothing until now compared them with the
// release they claim to be. --verify does, file by file, because a denominator
// taken from a directory nobody checked is a number with a story rather than a
// source.
//
// Schemas are fetched by cloning the tag, which needs the network once per tag
// and never again: clones are kept in .schema-cache/, which is not committed.

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { declaredArms, armId, UNREACHABLE_FILES } from '../src/arms.mjs';
import { writeWhole } from '../src/write.mjs';
import { isReleaseTag } from './release-tag.mjs';

const exec = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(root, '.schema-cache');
const REPO = 'https://github.com/stellar/stellar-xdr';

function parse(argv) {
  const args = { from: 'v28.0', to: null, verify: false, write: false, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--verify') { args.verify = true; continue; }
    if (a === '--write') { args.write = true; continue; }
    if (a === '--json') { args.json = true; continue; }
    if (a === '--from' || a === '--to') {
      const v = argv[i + 1];
      if (!v || v.startsWith('--')) { console.error(`protocol-diff: ${a} needs a tag`); process.exit(2); }
      if (!isReleaseTag(v)) { console.error(`protocol-diff: ${a} ${v} is not a release tag`); process.exit(2); }
      args[a.slice(2)] = v;
      i += 1;
      continue;
    }
    console.error(`protocol-diff: unknown argument ${a}`);
    process.exit(2);
  }
  return args;
}

const args = parse(process.argv.slice(2));

/** A tag's .x files, cloned once and kept. */
// How many .x files a complete schema has. Taken from the copy in this
// repository, which protocol-diff --verify itself checks against upstream file
// by file, so the two cannot drift.
const SCHEMA_FILES = (await fs.readdir(path.join(root, 'schema-xdr')))
  .filter((f) => f.endsWith('.x')).length;

async function schemaFor(tag) {
  if (!isReleaseTag(tag)) throw new Error(`${tag} is not a release tag`);
  const dir = path.join(CACHE, tag);
  try {
    const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.x'));
    // A count, not merely "at least one". An interrupted clone leaves some .x
    // files in place, and any number of them counted as a complete cache: with
    // 3 of 13 files present this reported "382 union arms before, 583 after,
    // 201 arms added, 111 of them reachable" against the true "581 before, 583
    // after, 2 added", exit 0, and --write put those figures into the published
    // page. The missing files can only make the older side look smaller, so the
    // error is always in the direction of claiming more new protocol surface
    // than exists.
    if (files.length >= SCHEMA_FILES) return dir;
    if (files.length) {
      console.error(`the cached schema for ${tag} holds ${files.length} of ${SCHEMA_FILES} files, `
        + 'so it is a partial clone; re-fetching it');
      await fs.rm(dir, { recursive: true, force: true });
    }
  } catch { /* not cached yet */ }

  await fs.mkdir(CACHE, { recursive: true });
  await fs.rm(dir, { recursive: true, force: true });
  try {
    await exec('git', ['clone', '--quiet', '--depth', '1', '--branch', tag, REPO, dir]);
  } catch (e) {
    console.error(`protocol-diff: could not fetch ${tag} from ${REPO}`);
    console.error(`  ${String(e.stderr || e.message).split('\n')[0]}`);
    console.error('  this step needs the network once per tag; the result is cached afterwards.');
    process.exit(2);
  }
  return dir;
}

const fromDir = await schemaFor(args.from);
const toDir = args.to ? await schemaFor(args.to) : path.join(root, 'schema-xdr');
const toName = args.to ?? 'schema-xdr (vendored here)';

// ---- the denominator's own provenance -------------------------------------

let verification = null;
if (args.verify) {
  if (!args.to) {
    console.error('protocol-diff: --verify needs --to, the release the vendored files claim to be');
    process.exit(2);
  }
  const theirs = (await fs.readdir(toDir)).filter((f) => f.endsWith('.x')).sort();
  const ours = (await fs.readdir(path.join(root, 'schema-xdr'))).filter((f) => f.endsWith('.x')).sort();
  const missing = theirs.filter((f) => !ours.includes(f));
  const extra = ours.filter((f) => !theirs.includes(f));
  const differing = [];
  for (const f of theirs.filter((x) => ours.includes(x))) {
    const a = await fs.readFile(path.join(toDir, f));
    const b = await fs.readFile(path.join(root, 'schema-xdr', f));
    if (!a.equals(b)) differing.push(f);
  }
  verification = { tag: args.to, missing, extra, differing };
}

// ---- what changed ----------------------------------------------------------

const before = await declaredArms(fromDir);
const after = await declaredArms(args.verify ? path.join(root, 'schema-xdr') : toDir);

const beforeIds = new Map(before.map((a) => [armId(a), a]));
const afterIds = new Map(after.map((a) => [armId(a), a]));

const added = [...afterIds.keys()].filter((id) => !beforeIds.has(id)).map((id) => afterIds.get(id));
const removed = [...beforeIds.keys()].filter((id) => !afterIds.has(id)).map((id) => beforeIds.get(id));

const unionsBefore = new Set(before.map((a) => a.union));
const unionsAfter = new Set(after.map((a) => a.union));
const newUnions = [...unionsAfter].filter((u) => !unionsBefore.has(u)).sort();
const goneUnions = [...unionsBefore].filter((u) => !unionsAfter.has(u)).sort();

// Which of the new arms this corpus already meets. Read from the coverage
// report rather than recomputed, so the two cannot disagree, and absent rather
// than guessed when no coverage report has been written.
let reached = null;
try {
  const coverage = JSON.parse(await fs.readFile(path.join(root, 'out', 'coverage.json'), 'utf8'));
  reached = new Set(coverage.union_arms.reached_arms ?? []);
} catch { reached = null; }

const reachable = (a) => !UNREACHABLE_FILES.has(a.file);
const addedReachable = added.filter(reachable);
const addedReached = reached ? addedReachable.filter((a) => reached.has(armId(a))) : [];
const addedUnreached = reached ? addedReachable.filter((a) => !reached.has(armId(a))) : [];

// ---- saying it -------------------------------------------------------------

const byFile = (list) => {
  const out = new Map();
  for (const a of list) {
    if (!out.has(a.file)) out.set(a.file, []);
    out.get(a.file).push(a);
  }
  return [...out.entries()].sort();
};

if (args.json) {
  process.stdout.write(`${JSON.stringify({
    from: args.from,
    to: toName,
    verification,
    arms: { before: before.length, after: after.length },
    added: added.map(armId),
    removed: removed.map(armId),
    new_unions: newUnions,
    gone_unions: goneUnions,
    added_reachable: addedReachable.map(armId),
    added_reached_by_corpus: addedReached.map(armId),
  }, null, 2)}\n`);
} else {
  console.log(`\n${args.from} -> ${toName}`);
  console.log(`${before.length} union arms before, ${after.length} after`);

  if (verification) {
    console.log(`\nthe vendored schema against ${verification.tag}`);
    if (!verification.missing.length && !verification.extra.length && !verification.differing.length) {
      console.log('  every file is present and identical');
    } else {
      for (const f of verification.missing) console.log(`  MISSING  ${f}`);
      for (const f of verification.extra) console.log(`  EXTRA    ${f}`);
      for (const f of verification.differing) console.log(`  DIFFERS  ${f}`);
      console.log('  the coverage denominator is computed from these files, so a difference '
        + 'here is a difference in every coverage number this project publishes.');
    }
  }

  if (newUnions.length) {
    console.log(`\nnew unions: ${newUnions.join(', ')}`);
  }
  if (goneUnions.length) {
    console.log(`unions gone: ${goneUnions.join(', ')}`);
  }

  console.log(`\n${added.length} arm${added.length === 1 ? '' : 's'} added`
    + `, ${addedReachable.length} of them reachable from a transaction corpus`);
  for (const [file, list] of byFile(addedReachable)) {
    console.log(`\n  ${file}`);
    for (const a of list) {
      const mark = reached === null ? ' ' : (reached.has(armId(a)) ? '+' : ' ');
      console.log(`    ${mark} ${armId(a)}${a.field ? `  (${a.field})` : '  (void)'}`);
    }
  }
  if (removed.length) {
    console.log(`\n${removed.length} arm${removed.length === 1 ? '' : 's'} removed`);
    for (const a of removed) console.log(`    - ${armId(a)}`);
  }

  console.log('');
  if (reached === null) {
    console.log('no coverage report in out/, so whether the corpus reaches any of these is unknown.');
    console.log('run `npm run coverage` first.');
  } else if (!addedReachable.length) {
    console.log('nothing reachable was added, so the corpus is no further behind than it was.');
  } else {
    console.log(`the corpus reaches ${addedReached.length} of the ${addedReachable.length} `
      + `reachable arms this protocol added, marked + above.`);
    if (addedUnreached.length) {
      console.log(`${addedUnreached.length} are not reached by any fixture. Each is a shape `
        + 'this corpus could be given, and none of them is a defect in anybody\'s software '
        + 'until somebody measures one.');
    }
  }
}

if (args.write) {
  const lines = [];
  lines.push(`# What ${toName === 'schema-xdr (vendored here)' ? 'this protocol' : toName} added`);
  lines.push('');
  lines.push(`Union arms declared in the XDR at ${args.from}, against the schema this corpus is`);
  lines.push(`built on. A corpus is a photograph; this is how it finds out what moved.`);
  lines.push('');
  // Named rather than blank: an empty th is read out as nothing.
  lines.push('| what | value |');
  lines.push('| --- | --- |');
  lines.push(`| from | ${args.from} |`);
  lines.push(`| to | ${toName} |`);
  lines.push(`| arms before | ${before.length} |`);
  lines.push(`| arms after | ${after.length} |`);
  lines.push(`| added | ${added.length} |`);
  lines.push(`| added and reachable from a transaction | ${addedReachable.length} |`);
  if (reached !== null) lines.push(`| of those, reached by this corpus | ${addedReached.length} |`);
  lines.push('');

  if (verification) {
    lines.push('## Where the denominator comes from');
    lines.push('');
    lines.push(`Every coverage number this project publishes is computed from the \`.x\` files`);
    lines.push(`vendored in \`schema-xdr/\`. Against \`${verification.tag}\`:`);
    lines.push('');
    if (!verification.missing.length && !verification.extra.length && !verification.differing.length) {
      lines.push('every file is present and byte for byte identical.');
    } else {
      for (const f of verification.missing) lines.push(`- missing here: \`${f}\``);
      for (const f of verification.extra) lines.push(`- here and not in the release: \`${f}\``);
      for (const f of verification.differing) lines.push(`- differs from the release: \`${f}\``);
    }
    lines.push('');
  }

  if (newUnions.length) {
    lines.push('## New unions');
    lines.push('');
    for (const u of newUnions) lines.push(`- \`${u}\``);
    lines.push('');
  }

  lines.push('## Arms added, and whether anything here meets them');
  lines.push('');
  if (!addedReachable.length) {
    lines.push('Nothing reachable from a transaction was added.');
    lines.push('');
  } else {
    lines.push('| arm | carries | reached |');
    lines.push('| --- | --- | --- |');
    for (const a of addedReachable) {
      const mark = reached === null ? '?' : (reached.has(armId(a)) ? 'yes' : 'no');
      lines.push(`| \`${armId(a)}\` | ${a.field ? `\`${a.field}\`` : 'void'} | ${mark} |`);
    }
    lines.push('');
    lines.push('An arm nothing reaches is a shape this corpus could be given. It is not a defect');
    lines.push('in anybody\'s software, and it will not become one until somebody measures it.');
    lines.push('');
  }

  if (removed.length) {
    lines.push('## Arms removed');
    lines.push('');
    for (const a of removed) lines.push(`- \`${armId(a)}\``);
    lines.push('');
  }

  const out = path.join(root, 'docs', 'protocol.md');
  await writeWhole(out, `${lines.join('\n')}\n`);
  console.log(`wrote docs/protocol.md`);
}

// A mismatch has to stop the chain. The verification was computed, printed and
// then dropped: the release step ran, said DIFFERS, and exited zero. An edit
// that changes the arm count is caught indirectly, because coverage recomputes
// and the claim check then sees a stale figure; an edit that leaves the count
// alone, a renamed type or a substituted file, was caught by nothing at all,
// while the coverage script's own comment says a denominator from a directory
// nobody checked is a number with a story rather than a source.
if (verification
  && (verification.missing.length || verification.extra.length || verification.differing.length)) {
  console.error('\nthe vendored schema does not match ' + verification.tag + '.');
  process.exit(1);
}
