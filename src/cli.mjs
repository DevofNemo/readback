#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// readback: ask a piece of software to read the Stellar ledger back, and check
// the readback against what the ledger itself recorded.

import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { isLocal, localReport } from './local.mjs';
import { guardProcess, loadCorpus, loadSubjects, run, resultHash } from './runner.mjs';
import { buildReport } from './report.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

const MARK = {
  handled: 'ok  ',
  wrong: 'WRONG',
  crashed: 'crash',
  undefined: '-   ',
  unmeasured: 'n/m  ',
};

/**
 * Text from a reader or a service, made safe to print.
 *
 * A newline or an escape code in it could write lines of its own into a log,
 * a summary that was never measured among them.
 */
const clean = (text, limit = 400) => {
  const t = String(text).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ');
  return t.length > limit ? `${t.slice(0, limit)}...` : t;
};

/**
 * Reading the command line.
 *
 * A kit whose subject is software that fails quietly should not fail quietly
 * itself. A flag with no value, an unknown flag and a filter that matches
 * nothing all stop here with a message, rather than running zero shapes and
 * printing a confident "measured 0 of 0".
 */
function parse(argv) {
  const args = { command: argv[0] ?? 'help', shapes: null, subjects: null, out: null, json: false };
  const fail = (message) => { console.error(`readback: ${message}`); process.exit(2); };

  // An empty value is refused, not taken. `--out ''` used to pass the
  // undefined-and-dash test, and then every guard downstream reads `args.out`
  // for truth: the misplaced-option checks let it through because '' is falsy,
  // and `path.resolve('')` is the current directory, so `report --out ''`
  // wrote index.html and result.json into whatever directory it was run from.
  // `-g ''` dropped the group filter and printed all fifty-four.
  const takeValue = (flag, i) => {
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('-')) fail(`${flag} needs a value`);
    if (!value.trim()) fail(`${flag} was given an empty value`);
    return value;
  };

  // A flag given twice is a contradiction, not a preference for one of them.
  const seen = new Set();
  const once = (flag) => {
    if (seen.has(flag)) fail(`${flag} was given twice`);
    seen.add(flag);
  };

  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i];
    once(a === '-s' ? '--shape' : a === '-o' ? '--out' : a === '-g' ? '--group' : a);
    if (a === '--shape' || a === '-s') {
      args.shapes = takeValue(a, i).split(',').map((s) => s.trim()).filter(Boolean);
      i += 1;
      if (!args.shapes.length) fail(`${a} needs at least one shape id`);
    } else if (a === '--subject') {
      args.subjects = takeValue(a, i).split(',').map((s) => s.trim()).filter(Boolean);
      i += 1;
      if (!args.subjects.length) fail('--subject needs at least one subject id');
    } else if (a === '--out' || a === '-o') {
      args.out = takeValue(a, i);
      i += 1;
    } else if (a === '--group' || a === '-g') {
      args.group = takeValue(a, i);
      i += 1;
    } else if (a === '--json') {
      args.json = true;
    } else {
      fail(`unknown option ${a}. Run \`readback help\` for the list.`);
    }
  }
  return args;
}

const HELP = `readback - a conformance test kit for software that reads the Stellar ledger

  readback list                     the shapes in the corpus
  readback subjects                 the readers this kit can test
  readback run [options]            run subjects against the corpus
  readback report [options]         run, then write an HTML and JSON report

Options                                                 where it applies
  -s, --shape A1,H1       only these shapes             list, run, report
      --subject js-sdk    only these subjects           subjects, run, report
  -g, --group H           only this group               list, run, report
  -o, --out DIR           where the report is written   report
      --json              print a document, not a table list, subjects, run, report

An option given to a command that cannot act on it is refused rather than
ignored, because an option quietly dropped answers a different question and
says nothing about it.

The corpus is static and needs no network and no testnet account. The horizon subject is the
exception: it asks a live Horizon, so a run that includes it does need the network. Offline it
reports every shape as not measured rather than guessing. READBACK_HORIZON points it somewhere
else, or at an unreachable address for a deterministic offline run. Regenerating the corpus
does need both, and that is what generate/capture.mjs is for.
`;

const args = parse(process.argv.slice(2));

// With --json the document is the only thing on stdout. An adapter that prints
// runs in this process, so everything else is sent to stderr.
const toStdout = process.stdout.write.bind(process.stdout);
if (args.json) process.stdout.write = process.stderr.write.bind(process.stderr);
const printDocument = (doc) => toStdout(`${JSON.stringify(doc, null, 2)}\n`);

if (args.command === 'help' || args.command === '--help' || args.command === '-h') {
  process.stdout.write(HELP);
  process.exit(0);
}

let corpus;
try {
  corpus = await loadCorpus();
} catch (e) {
  // A corpus this kit cannot read is the kit being broken, so it exits 2 and
  // says so in a sentence. It used to arrive as a stack trace out of
  // src/runner.mjs, which reads as a bug in the reader being measured.
  if (e?.corpusFault) {
    console.error(e.message);
    process.exit(2);
  }
  console.error(`the corpus could not be read: ${e?.message ?? e}`);
  process.exit(2);
}
if (corpus.missing.length) {
  const unusable = Object.entries(corpus.unusable ?? {});
  const absent = corpus.missing.filter((id) => !(id in (corpus.unusable ?? {})));
  if (absent.length) {
    console.error(`corpus incomplete, no fixture for: ${absent.join(', ')}`);
  }
  // Named apart from the files that are simply not there. A fixture that parses
  // and holds nothing is the worse of the two, because it is the one that used
  // to travel through as a measurement.
  for (const [id, why] of unusable) {
    console.error(`corpus incomplete, the fixture for ${id} ${why}`);
  }
  console.error('bring it back with `git checkout -- corpus`. generate/capture.mjs makes a new one, '
    + 'which needs the network and the Stellar CLI.');
  // 2, not 1: the kit is broken, no reader was judged. Exiting 1 here made a
  // corrupted corpus indistinguishable from a conformance failure, which is
  // the distinction this exit code exists to make.
  process.exit(2);
}

// Before `list`, not after it. The guard used to sit below the list branch,
// which returns, so `list -g Z` printed an empty corpus and exited zero while
// `run -g Z` correctly refused. A group is upper-cased on the way in, because
// the groups are single upper-case letters and -g b is a typo, not a filter
// that matches nothing.
if (args.group) {
  args.group = args.group.toUpperCase();
  if (!corpus.groups[args.group]) {
    console.error(`readback: no such group: ${args.group}`);
    console.error(`groups: ${Object.keys(corpus.groups).join(', ')}`);
    process.exit(2);
  }
}

// Here for the same reason as the group check above, and it was overlooked when
// the group check moved. `list --shape NOPE` printed "0 shapes of 54" and
// exited zero, which reads as an answer, while `run --shape NOPE` refused.
// An empty table is the one output a filter must never produce silently.
if (args.shapes) {
  const known = new Set(corpus.shapes.map((s) => s.id));
  const unknown = args.shapes.filter((id) => !known.has(id));
  if (unknown.length) {
    console.error(`readback: no such shape: ${unknown.join(', ')}`);
    console.error('run `readback list` for the corpus.');
    process.exit(2);
  }
}

if (args.command === 'list') {
  // Listing shapes has nothing to do with the readers, and it writes nothing,
  // so neither of these is a question this command can answer. Both used to be
  // accepted and ignored, which answers a different question with a success
  // code.
  const misplaced = [args.subjects && '--subject', args.out && '--out'].filter(Boolean);
  if (misplaced.length) {
    console.error(`readback: ${misplaced.join(' and ')} `
      + `${misplaced.length === 1 ? 'does' : 'do'} not apply to \`list\`, `
      + 'which lists the corpus');
    console.error('run `readback run --subject <id>` to put the corpus to a reader, '
      + 'or `readback report --out <dir>` to write a report.');
    process.exit(2);
  }

  // Both filters, not just the group. --shape was accepted and ignored too, so
  // `list --shape A1` printed all fifty-four and said so, which reads as a
  // complete answer to the question that was asked.
  const shown = corpus.shapes.filter((s) => (!args.group || s.group === args.group)
    && (!args.shapes || args.shapes.includes(s.id)));

  // Each filter is valid on its own and the two can still cross at nothing:
  // `list -g A -s B1` names a real group and a real shape that is not in it.
  // Printing the empty table reads as "group A holds no B1", which is true and
  // is not what was asked.
  if (!shown.length) {
    console.error('readback: that combination of filters selects no shapes.');
    console.error('run `readback list` for the corpus.');
    process.exit(2);
  }

  if (args.json) {
    // The same list the table shows, in the shape a script can read. The flag
    // was accepted here and printed the table, so `readback list --json | jq`
    // failed to parse with nothing to say why.
    printDocument({
      corpus_version: corpus.version ?? null,
      // The digest, because a list of shapes means nothing without saying
      // which corpus it came from: it is what ties a run to its attestation.
      corpus_digest: corpus.corpus_digest ?? null,
      count: shown.length,
      of: corpus.shapes.length,
      shapes: shown.map((s) => ({
        id: s.id,
        group: s.group,
        group_name: s.group_name,
        name: s.name,
        basis: s.basis,
        question: s.question,
        truth: s.truth,
        severity_if_wrong: s.severity_if_wrong,
        primary: s.primary,
        partial: Boolean(corpus.fixtures[s.id].truth.gap),
        gap: corpus.fixtures[s.id].truth.gap ?? null,
        transactions: corpus.fixtures[s.id].transactions.map((t) => ({
          hash: t.hash, ledger: t.ledger,
        })),
      })),
    });
    process.exit(0);
  }

  for (const s of shown) {
    const gap = corpus.fixtures[s.id].truth.gap ? '  [partial]' : '';
    console.log(`${s.id.padEnd(4)} ${s.basis.padEnd(16)} ${s.name}${gap}`);
  }
  // The footer counts what was printed. It used to report the whole corpus
  // whatever the filter, so `list -g B` showed five shapes and then said 54.
  const whole = shown.length === corpus.shapes.length;
  const noun = shown.length === 1 ? 'shape' : 'shapes';
  console.log(whole
    ? `\n${shown.length} ${noun} in ${Object.keys(corpus.groups).length} groups`
    : `\n${shown.length} ${noun} of ${corpus.shapes.length}`
      + `${args.group ? ` in group ${args.group}` : ''}`);
  process.exit(0);
}

const runIsOver = guardProcess('readback');
const { subjects, skipped } = await loadSubjects(args.subjects);

if (args.subjects) {
  const found = subjects.map((s) => s.id);
  const unknown = args.subjects.filter(
    (id) => !found.includes(id) && !skipped.some((s) => s.id === id));
  if (unknown.length) {
    console.error(`readback: no such subject: ${unknown.join(', ')}`);
    // Loaded again without the filter, because `subjects` and `skipped` above
    // were already narrowed by the name that does not exist, so both are
    // empty here and the message offered an empty list of alternatives.
    const all = await loadSubjects();
    const names = all.subjects.map((s) => s.id).concat(all.skipped.map((s) => s.id)).sort();
    console.error(`available: ${names.join(', ')}`);
    process.exit(2);
  }
}

if (args.command === 'subjects') {
  runIsOver();
  // Which shapes exist has nothing to do with which readers exist, and these
  // were accepted and dropped: `subjects --shape A1` listed all six and said
  // nothing about the shape it was handed.
  const misplaced = [
    args.shapes && '--shape',
    args.group && '--group',
    args.out && '--out',
  ].filter(Boolean);
  if (misplaced.length) {
    console.error(`readback: ${misplaced.join(' and ')} `
      + `${misplaced.length === 1 ? 'does' : 'do'} not apply to \`subjects\`, `
      + 'which lists the readers');
    console.error('run `readback run` to put the corpus to them.');
    process.exit(2);
  }

  if (args.json) {
    // Accepted and ignored before this, so `readback subjects --json` printed
    // a table and a script reading it got a parse error with no explanation.
    printDocument({
      count: subjects.length + skipped.length,
      subjects: [
        ...subjects.map((s) => ({
          id: s.id,
          subject_class: s.subject_class ?? null,
          describe: s.describe ?? null,
          version: s.version ?? null,
          available: true,
        })),
        ...skipped.map((s) => ({
          id: s.id,
          subject_class: null,
          describe: null,
          version: null,
          available: false,
          // Why it cannot run, and the command that would fix it: a document
          // that says only "skipped" leaves a script no way to report it.
          reason: s.reason ?? null,
        })),
      ],
    });
    process.exit(0);
  }

  // Widths from the names, not typed in. A pad of 12 fitted every subject until
  // wallet-backend arrived at fourteen characters, and from then on its row ran
  // a column wide of the other five. A table whose columns are a constant is a
  // table that lines up until the day it does not.
  const idWidth = Math.max(...[...subjects, ...skipped].map((s) => s.id.length), 4);
  const classWidth = Math.max(
    ...subjects.map((s) => String(s.subject_class).length),
    skipped.length ? 'skipped'.length : 0,
  );
  for (const s of subjects) {
    console.log(`${s.id.padEnd(idWidth)}  ${String(s.subject_class).padEnd(classWidth)}  ${s.describe}`);
  }
  for (const s of skipped) {
    console.log(`${s.id.padEnd(idWidth)}  ${'skipped'.padEnd(classWidth)}  ${clean(s.reason)}`);
  }
  process.exit(0);
}

if (args.command !== 'run' && args.command !== 'report') {
  console.error(`unknown command: ${args.command}\n`);
  process.stdout.write(HELP);
  process.exit(2);
}

// `run` writes nothing to disk, so a directory to write it to was accepted
// and dropped: `run --out somewhere` left somewhere empty and exited 0, which
// reads as a report written there.
if (args.command === 'run' && args.out) {
  console.error('readback: --out does not apply to `run`, which writes nothing');
  console.error('run `readback report --out <dir>` to write the report there.');
  process.exit(2);
}

// Before the run, not after it. The report used to make its directory on the
// way out, so `report --out <a file>` did every measurement, took the minutes
// it takes, and then threw EEXIST out of fs/promises with the whole run
// discarded. Where the output is going is knowable before any of that.
if (args.command === 'report') {
  const target = path.resolve(args.out ?? path.join(root, 'out'));
  try {
    await fs.mkdir(target, { recursive: true });
    // mkdir succeeds on a directory that is there and read-only.
    const probe = path.join(target, `.${process.pid}.${randomUUID()}.tmp`);
    await fs.writeFile(probe, '', { flag: 'wx' });
    await fs.rm(probe);
  } catch (e) {
    const why = e?.code === 'EEXIST' ? 'it is a file, not a directory'
      : e?.code === 'ENOTDIR' ? 'part of that path is a file, not a directory'
        : e?.code === 'EACCES' || e?.code === 'EPERM' ? 'that path cannot be written to'
          : (e?.message ?? String(e));
    console.error(`readback: cannot write the report to ${target}: ${why}`);
    process.exit(2);
  }
}

if (!subjects.length) {
  console.error('no subjects to run');
  // With the reason for each, which this exit used to withhold: a run that
  // measured nothing said only that it measured nothing, and the one line
  // explaining why was printed further down, after this exit.
  for (const s of skipped) console.error(`  ${clean(s.id)}: ${clean(s.reason)}`);
  // Also the tool failing rather than a reader being wrong: an adapter that
  // would not build leaves nothing to measure.
  process.exit(2);
}

let shapeIds = args.shapes;
if (args.group) {
  const inGroup = corpus.shapes.filter((s) => s.group === args.group).map((s) => s.id);
  shapeIds = shapeIds ? shapeIds.filter((id) => inGroup.includes(id)) : inGroup;
}

const printing = !args.json;
let lastShape = null;

// Say which readers are not in this run, and how to build each.
//
// The README promised this and the code did not do it: on a fresh clone four
// of the six readers simply were not in the matrix, with nothing on screen to
// say they existed. The reasons were in --json and in the HTML report and
// under the `subjects` subcommand, which is everywhere except the first
// command anybody runs.
if (printing && skipped.length && args.command !== 'subjects') {
  for (const s of skipped) {
    console.error(`skipped ${clean(s.id)}: ${clean(s.reason)}`);
  }
  console.error('');
}

if (shapeIds && shapeIds.length === 0) {
  console.error('readback: that combination of filters selects no shapes.');
  process.exit(2);
}

const result = await run({
  subjects,
  corpus,
  shapeIds,
  skipped,
  onResult: printing ? (cell, shape) => {
    if (cell.shape !== lastShape) {
      console.log(`\n${shape.id}  ${shape.name}`);
      console.log(`    asks: ${shape.question}`);
      lastShape = cell.shape;
    }
    const detail = cell.detail ? `  ${clean(cell.detail)}` : '';
    // A crash this kit caused is named as such here too, so that somebody
    // watching a run is not left thinking the subject fell over.
    const mark = cell.adapter_fault ? 'KIT  ' : MARK[cell.verdict];
    console.log(`    ${mark} ${clean(cell.subject).padEnd(10)}${detail}`);
    if (cell.verdict === 'wrong') {
      console.log(`          ledger: ${clean(JSON.stringify(cell.expected))}`);
      console.log(`          reader: ${clean(JSON.stringify(cell.actual))}`);
    }
  } : null,
});
runIsOver();

result.result_hash = await resultHash(result);

if (args.json) {
  printDocument(result);
} else {
  const t = result.tally;
  console.log('\n--------------------------------------------------');
  console.log(`handled ${t.handled}   wrong ${t.wrong}   crashed ${t.crashed}`
    + `   not covered ${t.undefined}`
    + (t.unmeasured ? `   not measured ${t.unmeasured}` : '')
    // Named, because a crash caused by this kit misreading a reply is not a
    // reading of anybody's software, and the summary line is where a CI log
    // gets looked at. The exit code stays 1: something is wrong either way.
    + (t.adapter_fault ? `   (of which ${t.adapter_fault} this kit's own fault)` : ''));
  console.log(`measured ${t.measured} of ${t.cells} cells`);
  console.log(`result hash ${result.result_hash}`);
}

if (args.command === 'report') {
  const outDir = path.resolve(args.out ?? path.join(root, 'out'));
  await fs.mkdir(outDir, { recursive: true });
  // The two files this writes, result.json and index.html, are a pair: the page
  // asks a reader to check its hash against the ledger, and that hash is the
  // hash of the document beside it. They were written straight to their final
  // names, tens of milliseconds apart, with nothing serialising two reports
  // into one directory. Two overlapping runs could leave an index.html from one
  // and a result.json from the other, both exiting 0, with the page describing
  // figures the document does not hold.
  //
  // Written to a temporary name and renamed, so the pair swaps in at once per
  // file and a run that dies halfway leaves the previous pair intact rather
  // than half of a new one. The temporary name cannot be guessed and must not
  // exist, so nothing planted under it is followed.
  const staged = [];
  const stage = async (name, contents) => {
    const tmp = path.join(outDir, `.${name}.${process.pid}.${randomUUID()}.tmp`);
    staged.push([tmp, path.join(outDir, name)]);
    await fs.writeFile(tmp, contents, { flag: 'wx' });
  };
  const commit = async () => {
    for (const [tmp, final] of staged) await fs.rename(tmp, final);
    staged.length = 0;
  };
  const discard = async () => {
    for (const [tmp] of staged) await fs.rm(tmp, { force: true });
    staged.length = 0;
  };

  // The sightings are run separately, because they are about SDK builds rather
  // than about the corpus. If a run exists, the report shows it.
  let sightings = null;
  try {
    sightings = JSON.parse(await fs.readFile(path.join(root, 'out', 'sightings.json'), 'utf8'));
  } catch { /* no sightings run yet */ }
  // The public-network cross-check is likewise run separately, because it needs
  // the network and the corpus does not. If a measurement exists, the report
  // shows it; if not, the page simply makes no claim about the public network.
  let crosscheck = null;
  try {
    crosscheck = JSON.parse(
      await fs.readFile(path.join(root, 'crosscheck', 'result.json'), 'utf8'));
  } catch { /* no cross-check run yet */ }
  const local = isLocal(result);
  const names = local ? ['local-result.json', 'local-report.html'] : ['result.json', 'index.html'];
  try {
    await stage(names[0], `${JSON.stringify(result, null, 2)}\n`);
    await stage(names[1], local
      ? localReport(result, Object.fromEntries(corpus.shapes.map((s) => [s.id, s.question])))
      : buildReport(result, corpus, sightings, crosscheck));
    await commit();
  } catch (e) {
    // The staged document goes too: a report that could not build its page
    // should leave the directory as it found it, not a fresh document beside a
    // stale page.
    await discard();
    // A fault in the report's own code keeps its stack trace.
    if (!e?.reportFault && !e?.syscall) throw e;
    console.error(`readback: ${e.reportFault ? '' : 'the report could not be written: '}${e.message}`);
    process.exit(2);
  }
  // To stderr when the document has gone to stdout, or the document stops
  // being parseable: --json is documented as printing the result document,
  // and it printed the document followed by two sentences, so piping it into
  // anything that reads JSON failed on the first line after the closing brace.
  const say = args.json ? console.error : console.log;
  say('');
  if (local) {
    say('this run holds wrong answers nobody has reported, so it is written as a local report,');
    say('for you to work from and not for publication.');
  }
  say(`wrote ${path.join(outDir, names[1])}`);
  say(`wrote ${path.join(outDir, names[0])}`);
}

// `run` is the test command, so a disagreement makes it fail: that is what CI
// and a pre-commit hook want. `report` is a build command, and a report that
// contains findings is a report that did its job, so it exits zero and can be
// chained with the steps that publish it.
//
// A crash counts as a failure too. It did not, and so a run in which every
// subject threw on every shape exited zero, which is the one outcome nobody
// could mistake for success and the exit code called it fine. The README said
// CI checks that no subject crashed; nothing did.
if (args.command === 'run' && (result.tally.wrong > 0 || result.tally.crashed > 0)) {
  process.exitCode = 1;
}
