#!/usr/bin/env node
// readback: ask a piece of software to read the Stellar ledger back, and check
// the readback against what the ledger itself recorded.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCorpus, loadSubjects, run, resultHash } from './runner.mjs';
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

  const takeValue = (flag, i) => {
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('-')) fail(`${flag} needs a value`);
    return value;
  };

  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i];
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

Options
  -s, --shape A1,H1       only these shapes
      --subject js-sdk    only these subjects
  -g, --group H           only this group
  -o, --out DIR           where the report is written (default: ./out)
      --json              print the result document instead of a table

The corpus is static. Running it needs no network and no testnet account.
Regenerating it does, and that is what generate/capture.mjs is for.
`;

const args = parse(process.argv.slice(2));

if (args.command === 'help' || args.command === '--help' || args.command === '-h') {
  process.stdout.write(HELP);
  process.exit(0);
}

const corpus = await loadCorpus();
if (corpus.missing.length) {
  console.error(`corpus incomplete, no fixture for: ${corpus.missing.join(', ')}`);
  console.error('run generate/capture.mjs to rebuild it.');
  process.exit(1);
}

if (args.command === 'list') {
  for (const s of corpus.shapes) {
    if (args.group && s.group !== args.group) continue;
    const gap = corpus.fixtures[s.id].truth.gap ? '  [partial]' : '';
    console.log(`${s.id.padEnd(4)} ${s.basis.padEnd(16)} ${s.name}${gap}`);
  }
  console.log(`\n${corpus.shapes.length} shapes in ${Object.keys(corpus.groups).length} groups`);
  process.exit(0);
}

const { subjects, skipped } = await loadSubjects(args.subjects);

if (args.subjects) {
  const found = subjects.map((s) => s.id);
  const unknown = args.subjects.filter(
    (id) => !found.includes(id) && !skipped.some((s) => s.id === id));
  if (unknown.length) {
    console.error(`readback: no such subject: ${unknown.join(', ')}`);
    console.error(`available: ${found.concat(skipped.map((s) => s.id)).join(', ')}`);
    process.exit(2);
  }
}

if (args.command === 'subjects') {
  for (const s of subjects) {
    console.log(`${s.id.padEnd(12)} ${String(s.subject_class).padEnd(9)} ${s.describe}`);
  }
  for (const s of skipped) {
    console.log(`${s.id.padEnd(12)} ${'skipped'.padEnd(9)} ${s.reason}`);
  }
  process.exit(0);
}

if (args.command !== 'run' && args.command !== 'report') {
  console.error(`unknown command: ${args.command}\n`);
  process.stdout.write(HELP);
  process.exit(2);
}

if (!subjects.length) {
  console.error('no subjects to run');
  process.exit(1);
}

if (args.shapes) {
  const known = new Set(corpus.shapes.map((s) => s.id));
  const unknown = args.shapes.filter((id) => !known.has(id));
  if (unknown.length) {
    console.error(`readback: no such shape: ${unknown.join(', ')}`);
    console.error('run `readback list` for the corpus.');
    process.exit(2);
  }
}

if (args.group && !corpus.groups[args.group]) {
  console.error(`readback: no such group: ${args.group}`);
  console.error(`groups: ${Object.keys(corpus.groups).join(', ')}`);
  process.exit(2);
}

let shapeIds = args.shapes;
if (args.group) {
  const inGroup = corpus.shapes.filter((s) => s.group === args.group).map((s) => s.id);
  shapeIds = shapeIds ? shapeIds.filter((id) => inGroup.includes(id)) : inGroup;
}

const printing = !args.json;
let lastShape = null;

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
    const detail = cell.detail ? `  ${cell.detail}` : '';
    // A crash this kit caused is named as such here too, so that somebody
    // watching a run is not left thinking the subject fell over.
    const mark = cell.adapter_fault ? 'KIT  ' : MARK[cell.verdict];
    console.log(`    ${mark} ${cell.subject.padEnd(10)}${detail}`);
  } : null,
});

result.result_hash = await resultHash(result);

if (args.json) {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} else {
  const t = result.tally;
  console.log('\n--------------------------------------------------');
  console.log(`handled ${t.handled}   wrong ${t.wrong}   crashed ${t.crashed}`
    + `   not covered ${t.undefined}`
    + (t.unmeasured ? `   not measured ${t.unmeasured}` : ''));
  console.log(`measured ${t.measured} of ${t.cells} cells`);
  console.log(`result hash ${result.result_hash}`);
}

if (args.command === 'report') {
  const outDir = path.resolve(args.out ?? path.join(root, 'out'));
  await fs.mkdir(outDir, { recursive: true });
  await fs.writeFile(path.join(outDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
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
  const html = buildReport(result, corpus, sightings, crosscheck);
  await fs.writeFile(path.join(outDir, 'index.html'), html);
  console.log(`\nwrote ${path.join(outDir, 'index.html')}`);
  console.log(`wrote ${path.join(outDir, 'result.json')}`);
}

// `run` is the test command, so a disagreement makes it fail: that is what CI
// and a pre-commit hook want. `report` is a build command, and a report that
// contains findings is a report that did its job, so it exits zero and can be
// chained with the steps that publish it.
if (args.command === 'run' && result.tally.wrong > 0) process.exitCode = 1;
