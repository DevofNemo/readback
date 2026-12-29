// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// What nothing in this project ever runs.
//
// Every defect found in this kit so far was found by running something and
// pushing it to an edge, and not one by reading the code. That makes the
// useful question "what has never been run", and until this script there was
// no answer to it: the test suite's own coverage had never been measured, and
// a coverage figure from the suite alone would have missed everything the
// release chain runs as a separate command, which is most of the project.
//
// So the measurement is taken over the whole chain. `npm run cold` sets
// NODE_V8_COVERAGE for one command, `npm run release`, and every node process
// the chain starts inherits it and writes its own profile. This script merges
// them and reports the lines no process reached.
//
// Two things it reports are worth separating. Cold lines in generate/ are code
// that ran when the corpus was captured and has not run since, because
// capturing needs the network and rewrites the fixtures; they are not dead,
// they are dormant until the next shape is added. Cold lines in scripts/ are
// mostly the paths a check takes when it has something to complain about, and
// that is exactly where this project's own defects were: a check whose failure
// path never runs is a check nobody has seen work.
//
// With --require it fails on one rule, the sharpest the measurement supports:
// an export in src/ that no process entered and that nothing in the project
// names. Both halves are needed. Entered by nothing on its own is not dead
// code: CanonicalDecoderMissing is constructed only when the decoder is
// absent, which a successful chain run never does, and five files depend on
// it. Named by nothing on its own is not proof either, since a name can be
// reached through a re-export. Together they are conclusive, and together
// they find `decode` in src/canonical.mjs: superseded by `decodeStdin`
// because the mechanism it used was found unreliable, left exported for
// someone to pick up, called by nothing and entered by nothing.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const require_ = argv.includes('--require');
// Which lines, for one file. The record keeps the counts rather than the line
// numbers, because the numbers are only useful while you are looking at the
// file, and this is how to look.
const linesAt = argv.indexOf('--lines');
const only = linesAt === -1 ? null : argv[linesAt + 1];

const dirAt = argv.indexOf('--from');
const dir = path.resolve(root, dirAt === -1 ? '.cold' : argv[dirAt + 1]);

const AREAS = [
  ['src/', 'the product and the instrument'],
  ['scripts/', 'the checks'],
  ['generate/', 'capture, dormant between shapes'],
  ['sightings/', 'the published-defect runs'],
  ['crosscheck/', 'the public-network runs'],
  ['corpus/', 'the expected answers'],
];

/** Which area a path belongs to, or null for anything outside them. */
const areaOf = (rel) => AREAS.find(([prefix]) => rel.startsWith(prefix))?.[0] ?? null;

let profiles;
try {
  profiles = (await fs.readdir(dir)).filter((f) => f.endsWith('.json'));
} catch {
  console.log(`no coverage in ${path.relative(root, dir)}/.`);
  console.log('Run `npm run cold`, which runs the release chain with NODE_V8_COVERAGE set');
  console.log('so that every process the chain starts writes a profile.');
  process.exit(require_ ? 1 : 0);
}
if (profiles.length === 0) {
  console.log(`${path.relative(root, dir)}/ holds no profiles.`);
  process.exit(require_ ? 1 : 0);
}

const sizes = new Map();
const hits = new Map();
const entered = new Map();
const declared = new Map();

const sizeOf = async (rel) => {
  if (!sizes.has(rel)) {
    try { sizes.set(rel, Buffer.byteLength(await fs.readFile(path.join(root, rel)))); }
    catch { sizes.set(rel, 0); }
  }
  return sizes.get(rel);
};

// A profile V8 could not finish writing, which is what a killed run leaves
// behind, used to be skipped with `continue` and still counted in `processes`.
// Truncating one profile took the published figure from "72 lines never run" to
// "0 lines of this project were never run by anything it runs", exit 0 even
// under --require, and overwrote corpus/cold.json with that. The record this
// replaced held 1152 lines across 2382 processes.
const unreadable = [];
for (const name of profiles) {
  let doc;
  try {
    doc = JSON.parse(await fs.readFile(path.join(dir, name), 'utf8'));
  } catch (e) {
    unreadable.push(`${name}: ${e.message.split('\n')[0]}`);
    continue;
  }

  for (const entry of doc.result ?? []) {
    if (!entry.url.startsWith('file://')) continue;
    const file = entry.url.slice('file://'.length);

    // A run from a copy of this project counts as a run of this project. The
    // guard suite copies the tree into a temporary directory so that a planted
    // defect cannot be left behind, and 495 of the profiles from one chain run
    // came from there. Dropping them made the figure for scripts/ worse than
    // the truth by counting every failure path as unreached when the guards
    // had just run every one of them. A plant is an edit in place, so the line
    // numbers line up; where a plant changes the length of a file, the lines
    // it shifts are the ones the plant is in, which the guard reaches by
    // definition.
    const copy = file.match(/\/readback-guards-[^/]*\//);
    const rel = copy
      ? file.slice(copy.index + copy[0].length)
      : file.startsWith(`${root}/`) ? file.slice(root.length + 1) : null;
    if (rel === null) continue;
    if (!rel.endsWith('.mjs') || rel.startsWith('node_modules/') || rel.startsWith('test/')) continue;
    if (!areaOf(rel)) continue;

    const size = await sizeOf(rel);
    if (!size) continue;

    // V8 nests its ranges: a function that ran carries a range with a count,
    // and a branch inside it that did not carries a narrower range with zero.
    // Widest first, so the narrower zero lands on top of the wider count;
    // doing it the other way round reports every file as fully covered, which
    // is how the first version of this measurement read.
    const local = new Uint8Array(size);
    const ranges = [];
    for (const fn of entry.functions ?? []) {
      const name_ = fn.functionName || '(top level)';
      if (!declared.has(rel)) { declared.set(rel, new Set()); entered.set(rel, new Set()); }
      declared.get(rel).add(name_);
      if ((fn.ranges?.[0]?.count ?? 0) > 0) entered.get(rel).add(name_);
      for (const r of fn.ranges ?? []) ranges.push(r);
    }
    ranges.sort((a, b) => (b.endOffset - b.startOffset) - (a.endOffset - a.startOffset));
    for (const r of ranges) {
      const v = r.count > 0 ? 1 : 0;
      for (let i = r.startOffset; i < Math.min(r.endOffset, size); i += 1) local[i] = v;
    }

    // Union across processes: a line one process never reached may be the
    // first thing another one does.
    if (!hits.has(rel)) hits.set(rel, new Uint8Array(size));
    const all = hits.get(rel);
    for (let i = 0; i < size; i += 1) if (local[i]) all[i] = 1;
  }
}

/** Lines of real code, skipping blanks, comments and lone brackets. */
const coldLines = (text, hit) => {
  const out = [];
  let off = 0;
  const lines = text.split('\n');
  for (let n = 0; n < lines.length; n += 1) {
    const len = Buffer.byteLength(lines[n]) + 1;
    const code = lines[n].trim();
    const skip = !code || code.startsWith('//') || code.startsWith('*') || code.startsWith('/*')
      || ['}', '};', '});', ');', '],', '},'].includes(code);
    if (!skip) {
      let any = false;
      for (let i = off; i < Math.min(off + len, hit.length); i += 1) if (hit[i]) { any = true; break; }
      if (!any) out.push(n + 1);
    }
    off += len;
  }
  return out;
};

const files = [];
for (const [rel, hit] of hits) {
  const text = await fs.readFile(path.join(root, rel), 'utf8');
  const cold = coldLines(text, hit);
  const never = [...(declared.get(rel) ?? [])]
    .filter((f) => f !== '(top level)' && !(entered.get(rel) ?? new Set()).has(f));

  // An exported name, as opposed to a helper the module keeps to itself. V8
  // reports the declared name, so this reads the source for the export.
  const exported = never.filter((f) => new RegExp(
    `export\\s+(?:async\\s+)?(?:function|class)\\s+${f}\\b|export\\s+(?:const|let)\\s+${f}\\s*=`,
  ).test(text));

  files.push({ file: rel, area: areaOf(rel), cold: cold.length, cold_lines: cold, never_entered: never, never_entered_exports: exported });
}
files.sort((a, b) => b.cold - a.cold || a.file.localeCompare(b.file));

const byArea = {};
for (const [prefix] of AREAS) {
  const mine = files.filter((f) => f.area === prefix);
  if (mine.length === 0) continue;
  byArea[prefix] = {
    files: mine.length,
    cold: mine.reduce((a, f) => a + f.cold, 0),
    never_entered: mine.reduce((a, f) => a + f.never_entered.length, 0),
  };
}

if (only) {
  const mine = files.find((f) => f.file === only || f.file.endsWith(`/${only}`));
  if (!mine) {
    console.error(`no coverage for ${only}. It may never have been loaded at all.`);
    process.exit(1);
  }
  const runs = [];
  for (const n of mine.cold_lines) {
    const last = runs.at(-1);
    if (last && n === last[1] + 1) last[1] = n;
    else runs.push([n, n]);
  }
  console.log(`${mine.file}: ${mine.cold} lines no process reached`);
  for (const [from, to] of runs) console.log(`  ${from === to ? from : `${from}-${to}`}`);
  process.exit(0);
}

// Refused rather than reported. A measurement taken over profiles that could
// not all be read is not a measurement of what was run, and the direction it
// fails in is the dangerous one: fewer readable profiles means fewer lines seen
// as run, which means fewer lines reported as cold, which reads as a better
// result. The record on disk is overwritten with it.
if (unreadable.length) {
  console.log(`${unreadable.length} of ${profiles.length} coverage profiles could not be read:\n`);
  for (const u of unreadable.slice(0, 10)) console.log(`  ${u}`);
  console.log('\nA partial set of profiles makes fewer lines look reached and so reports fewer');
  console.log('cold lines, which looks like an improvement. Nothing is reported and');
  console.log('corpus/cold.json is left as it was. Re-run the measurement:');
  console.log('  rm -rf .cold && NODE_V8_COVERAGE=.cold npm run release');
  process.exit(require_ ? 1 : 0);
}

const total = files.reduce((a, f) => a + f.cold, 0);
console.log(`${total} lines of this project were never run by anything it runs`);
console.log(`  across ${files.length} files, from ${profiles.length} processes\n`);
for (const [prefix, label] of AREAS) {
  const a = byArea[prefix];
  if (!a) continue;
  console.log(`  ${prefix.padEnd(12)} ${String(a.cold).padStart(5)} cold, `
    + `${a.never_entered} function${a.never_entered === 1 ? '' : 's'} never entered`
    + `   ${label}`);
}
console.log('\n  coldest files:');
for (const f of files.slice(0, 8)) {
  console.log(`    ${String(f.cold).padStart(4)}  ${f.file}`);
}

// Named anywhere in the project other than where it is defined. An export
// entered by nothing may simply be a failure path; one that nothing names
// either cannot be reached at all.
const named = async (name, home) => {
  // Used as an identifier, not merely present as a word. The first version
  // searched for the bare word and cleared `decode` because the string
  // 'decode' is an argument to the canonical decoder's command line and the
  // word appears in a dozen comments. A call or an import list is the thing
  // that makes a name reachable.
  const call = new RegExp(`(?<![\\w$.])${name}\\s*\\(`);
  const imported = new RegExp(`import[^;]*\\{[^}]*(?<![\\w$])${name}(?![\\w$])[^}]*\\}`, 's');
  const thrown = new RegExp(`new\\s+${name}\\s*\\(`);

  // The paren is required and not optional: written `\\(?` this matched
  // `export async function decode` inside `decodeStdin`, cut that prefix out
  // instead of the real declaration, and left the genuine `decode(` standing,
  // so the name read as reachable from its own file. A check with a bug of
  // that shape reports nothing and looks like good news.
  const declaration = new RegExp(
    `export\\s+(?:async\\s+)?(?:function|class)\\s+${name}\\s*\\(`);

  // This file is not a reference. It cannot be: it names the thing it looks
  // for, in its own regexes, in the comment above and in the example it
  // documents, so counting itself cleared every name it was asked about and
  // the rule reported nothing while the dead export sat in front of it. Any
  // check that searches the project for a name has to leave itself out.
  const self = path.relative(root, fileURLToPath(import.meta.url));

  for (const [prefix] of AREAS) {
    let entries;
    try { entries = await walk(path.join(root, prefix)); } catch { continue; }
    for (const file of entries) {
      const rel = path.relative(root, file);
      if (rel === self) continue;
      const text = await fs.readFile(file, 'utf8');
      if (rel === home) {
        // Its own file may use it below the definition, so the declaration
        // itself is taken out before looking.
        const rest = text.replace(declaration, '');
        if (call.test(rest) || thrown.test(rest)) return true;
        continue;
      }
      if (call.test(text) || imported.test(text) || thrown.test(text)) return true;
    }
  }
  return false;
};

async function walk(dir) {
  const out = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...await walk(p));
    else if (e.name.endsWith('.mjs')) out.push(p);
  }
  return out;
}

for (const f of files) {
  const unreachable = [];
  for (const name of f.never_entered_exports) {
    if (!(await named(name, f.file))) unreachable.push(name);
  }
  f.unreachable_exports = unreachable;
}

const traps = files.filter((f) => f.area === 'src/' && f.unreachable_exports.length);
if (traps.length) {
  console.log('\n  exported from src/, entered by nothing and named by nothing:');
  for (const f of traps) console.log(`    ${f.file}: ${f.unreachable_exports.join(', ')}`);
}

await fs.writeFile(path.join(root, 'corpus/cold.json'), `${JSON.stringify({
  note: 'Lines no process reached across a full release chain run, by scripts/check-cold.mjs. '
    + 'Cold code in generate/ is dormant between captures rather than dead; cold code in '
    + 'scripts/ is mostly the paths a check takes when it has something to complain about.',
  measured_at: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
  processes: profiles.length,
  total,
  areas: byArea,
  files: files.map(({ cold_lines, ...rest }) => rest),
}, null, 2)}\n`);

if (traps.length && require_) {
  console.log('\nAn export nothing enters is either dead or unreachable. Remove it, or give it');
  console.log('a caller; leaving it exported invites someone to use the path no run covers.');
  process.exit(1);
}
if (!require_) console.log('\nReported rather than failed. Pass --require to fail on an unreachable export.');
