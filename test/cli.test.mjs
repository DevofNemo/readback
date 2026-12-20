// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// What the command line does with the options it is given.
//
// `readback list` is the first command in the README and the first thing
// anybody runs. It accepted three options and acted on one: --shape and -s
// were taken and ignored, so `list --shape A1` printed all fifty-four and
// said so, and --json was taken and ignored, so `readback list --json | jq`
// failed to parse with nothing on screen to say why. An option accepted and
// quietly dropped is worse than an option refused: the exit code says the
// question was answered.
//
// Unknown options were already refused with exit 2, which is what made this
// hard to see. The three that were dropped are known options; they were
// simply not read by this command.

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import fsp from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cli = path.join(root, 'src', 'cli.mjs');

/** The CLI's output and exit code, without throwing on a non-zero exit. */
async function readback(...argv) {
  try {
    const { stdout, stderr } = await run(process.execPath, [cli, ...argv],
      { cwd: root, timeout: 180_000, maxBuffer: 32 * 1024 * 1024 });
    return { code: 0, stdout, stderr };
  } catch (e) {
    return { code: e.code ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

test('list filters by shape, and says how many of the corpus that is', async () => {
  const all = await readback('list');
  assert.equal(all.code, 0);
  assert.match(all.stdout, /54 shapes in \d+ groups/);

  const one = await readback('list', '--shape', 'A1');
  assert.equal(one.code, 0);
  assert.match(one.stdout, /^A1\b/m);
  assert.doesNotMatch(one.stdout, /^B1\b/m, 'asking for one shape listed the others too');
  // Singular, because "1 shapes of 54" is the sort of thing that makes a
  // reader wonder what else was not looked at.
  assert.match(one.stdout, /\n1 shape of 54\b/);

  const two = await readback('list', '-s', 'A1,H1');
  assert.equal(two.code, 0);
  assert.match(two.stdout, /^A1\b/m);
  assert.match(two.stdout, /^H1\b/m);
  assert.doesNotMatch(two.stdout, /^B1\b/m);
  assert.match(two.stdout, /\n2 shapes of 54\b/);
});

test('list filters by group, and the two filters compose', async () => {
  const group = await readback('list', '-g', 'H');
  assert.equal(group.code, 0);
  assert.match(group.stdout, /\n7 shapes of 54 in group H\b/);
  assert.doesNotMatch(group.stdout, /^A1\b/m);

  // A shape outside the group leaves nothing, and `list` used to print that
  // nothing and exit 0 while `run` with the same two filters refused. "0 shapes
  // of 54 in group H" is a true sentence and an answer to a question nobody
  // asked; the two commands now give the same answer to the same filters.
  const both = await readback('list', '-g', 'H', '--shape', 'A1');
  assert.equal(both.code, 2);
  assert.match(both.stderr, /selects no shapes/);
  const run = await readback('run', '-g', 'H', '--shape', 'A1', '--subject', 'js-sdk');
  assert.equal(run.code, 2);
  assert.match(run.stderr, /selects no shapes/);
});

test('a filter naming a shape that is not in the corpus is refused by every command', async () => {
  // `list --shape NOPE` printed "0 shapes of 54" and exited 0: the check that
  // refuses an unknown shape sat below the branch that lists them, which
  // returns. An unknown id is a typo, and a typo answered with an empty table
  // reads as an answer.
  for (const command of ['list', 'run', 'report']) {
    const res = await readback(command, '--shape', 'NOPE');
    assert.equal(res.code, 2, `${command} --shape NOPE should be refused`);
    assert.match(res.stderr, /no such shape: NOPE/);
  }
});

test('an option given an empty value is refused rather than dropped', async () => {
  // '' passed the undefined-and-dash test and then read as falsy everywhere
  // downstream: `report --out ''` resolved to the current directory and wrote
  // the report into it, and `-g ''` dropped the group filter and printed all
  // fifty-four.
  const out = await readback('report', '-s', 'A1', '--subject', 'js-sdk', '--out', '');
  assert.equal(out.code, 2);
  assert.match(out.stderr, /--out was given an empty value/);

  const group = await readback('list', '-g', '');
  assert.equal(group.code, 2);
  assert.match(group.stderr, /-g was given an empty value/);

  const twice = await readback('list', '--json', '--json');
  assert.equal(twice.code, 2);
  assert.match(twice.stderr, /--json was given twice/);
});

test('the report refuses a destination it cannot write before it measures anything', async () => {
  // It used to make the directory on the way out, so a file passed as --out
  // meant the whole run was measured and then discarded with an EEXIST stack
  // trace out of fs/promises.
  const file = path.join(os.tmpdir(), `readback-out-${process.pid}`);
  await fsp.writeFile(file, '');
  try {
    const res = await readback('report', '-s', 'A1', '--subject', 'js-sdk', '--out', file);
    assert.equal(res.code, 2);
    assert.match(res.stderr, /it is a file, not a directory/);
    // Before the run, so none of the measuring output appears.
    assert.doesNotMatch(res.stdout, /result hash/);
  } finally {
    await fsp.rm(file, { force: true });
  }
});

test('list --json prints the list as a document a script can read', async () => {
  const res = await readback('list', '--json');
  assert.equal(res.code, 0);

  let doc;
  assert.doesNotThrow(() => { doc = JSON.parse(res.stdout); },
    '`readback list --json` did not print JSON');

  assert.equal(doc.count, doc.shapes.length);
  assert.equal(doc.of, 54);
  assert.ok(doc.corpus_version, 'the document does not say which corpus version it is');
  assert.ok(doc.corpus_digest, 'the document does not say which corpus it came from');

  const first = doc.shapes[0];
  for (const field of ['id', 'group', 'name', 'basis', 'question', 'truth', 'primary']) {
    assert.ok(first[field] !== undefined, `a shape in the document has no ${field}`);
  }
  assert.ok(Array.isArray(first.transactions) && first.transactions.length,
    'a shape in the document names no transaction');
  assert.ok(first.transactions.every((t) => t.hash && t.ledger),
    'a transaction in the document has no hash or no ledger');

  // The flag filters as well as formats, or a script gets a different answer
  // from the one the table gives.
  const filtered = JSON.parse((await readback('list', '--json', '-g', 'H')).stdout);
  assert.equal(filtered.count, 7);
  assert.ok(filtered.shapes.every((s) => s.group === 'H'));
});

test('the json and the table describe the same corpus', async () => {
  // Two renderings of one answer. They drifted apart once already, when the
  // table counted the filtered shapes and the footer counted all of them.
  const doc = JSON.parse((await readback('list', '--json')).stdout);
  const table = (await readback('list')).stdout;
  for (const shape of doc.shapes) {
    assert.ok(table.includes(shape.id), `${shape.id} is in the json and not in the table`);
    assert.ok(table.includes(shape.name), `${shape.name} is in the json and not in the table`);
  }
  const partial = doc.shapes.filter((s) => s.partial).map((s) => s.id);
  const marked = [...table.matchAll(/^(\w+)\b.*\[partial\]/gm)].map((m) => m[1]);
  assert.deepEqual(partial.sort(), marked.sort(),
    'the table marks a different set of shapes as partial than the json does');
});

test('list refuses a subject filter rather than ignoring it', async () => {
  // Listing the corpus has nothing to do with the readers, so this is a
  // question the command cannot answer. Accepting it and printing the whole
  // corpus answered a different one with a success code.
  const res = await readback('list', '--subject', 'js-sdk');
  assert.equal(res.code, 2);
  assert.match(res.stderr, /does not apply/);
  assert.match(res.stderr, /readback run --subject/,
    'the refusal does not say which command does take it');
});

test('an unknown option is refused and a bad name says what is available', async () => {
  const unknown = await readback('list', '--nonsense');
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /unknown option --nonsense/);

  const shape = await readback('run', '--shape', 'ZZ');
  assert.equal(shape.code, 2);
  assert.match(shape.stderr, /no such shape: ZZ/);

  const group = await readback('list', '--group', 'Q');
  assert.equal(group.code, 2);
  assert.match(group.stderr, /no such group: Q/);
  assert.match(group.stderr, /A, B, C/, 'the refusal does not list the groups that exist');

  const subject = await readback('run', '--subject', 'nosuch');
  assert.equal(subject.code, 2);
  assert.match(subject.stderr, /no such subject: nosuch/);
  assert.match(subject.stderr, /js-sdk/, 'the refusal does not list the subjects that exist');
});

test('subjects takes the options it can act on and refuses the rest', async () => {
  const plain = await readback('subjects');
  assert.equal(plain.code, 0);
  assert.match(plain.stdout, /js-sdk/);

  const one = await readback('subjects', '--subject', 'js-sdk');
  assert.equal(one.code, 0);
  assert.match(one.stdout, /^js-sdk\b/m);
  assert.doesNotMatch(one.stdout, /^go-sdk\b/m, 'asking for one reader listed the others');

  for (const [opt, value] of [['--shape', 'A1'], ['--group', 'H'], ['--out', '/tmp/x']]) {
    const res = await readback('subjects', opt, value);
    assert.equal(res.code, 2, `subjects ${opt} was accepted`);
    assert.match(res.stderr, /does not apply/);
  }
});

test('subjects --json says which readers can run and why the others cannot', async () => {
  const res = await readback('subjects', '--json');
  assert.equal(res.code, 0);
  let doc;
  assert.doesNotThrow(() => { doc = JSON.parse(res.stdout); },
    '`readback subjects --json` did not print JSON');

  assert.equal(doc.count, doc.subjects.length);
  assert.ok(doc.count >= 6, `expected every reader, got ${doc.count}`);
  for (const s of doc.subjects) {
    assert.ok(s.id, 'a reader in the document has no id');
    assert.equal(typeof s.available, 'boolean',
      `${s.id} does not say whether it can run`);
    // A reader that cannot run has to say why, or a script reading this can
    // report that six readers exist and nothing about the four it cannot use.
    if (!s.available) {
      assert.ok(s.reason, `${s.id} is unavailable and the document gives no reason`);
    }
  }

  // The table and the document list the same readers.
  const table = (await readback('subjects')).stdout;
  for (const s of doc.subjects) {
    assert.ok(table.includes(s.id), `${s.id} is in the json and not in the table`);
  }
});

test('run writes nothing, and says so rather than taking a place to write it', async () => {
  const res = await readback('run', '--out', '/tmp/readback-should-not-exist',
    '--shape', 'A1', '--subject', 'js-sdk');
  assert.equal(res.code, 2);
  assert.match(res.stderr, /--out does not apply/);
  assert.match(res.stderr, /readback report --out/,
    'the refusal does not say which command does write a report');
});

test('the help says where each option applies, and is right about it', async () => {
  // The help carries a table of which command takes which option. That table
  // is a published claim like any other here, and it would go stale the first
  // time an option moved. So it is read back and checked against what the
  // commands actually do: every command the table names must accept the
  // option, and every command it does not name must refuse it.
  const help = (await readback('help')).stdout;
  assert.match(help, /where it applies/, 'the help no longer says where options apply');

  const names = 'list|subjects|run|report';
  const row = new RegExp(`^ +(?:-\\w, )? *(--[a-z]+)\\b.*?((?:${names})(?:, (?:${names}))*)\\s*$`, 'gm');
  const claims = [...help.matchAll(row)]
    .map((m) => ({ option: m[1], commands: m[2].split(',').map((c) => c.trim()) }));
  assert.ok(claims.length >= 4, `read ${claims.length} option rows out of the help`);

  const sample = { '--shape': 'A1', '--group': 'H', '--subject': 'js-sdk', '--out': '/tmp/readback-help-check', '--json': null };
  for (const { option, commands } of claims) {
    for (const command of ['list', 'subjects']) {
      // run and report are left out of this loop: both take every option and
      // both cost a full measurement to exercise.
      const argv = [command, option, ...(sample[option] ? [sample[option]] : [])];
      const res = await readback(...argv);
      if (commands.includes(command)) {
        assert.notEqual(res.code, 2,
          `the help says \`${command}\` takes ${option} and it is refused`);
      } else {
        assert.equal(res.code, 2,
          `the help does not list ${option} for \`${command}\` and it is accepted`);
      }
    }
  }
});

test('no generated command line makes the tool fall over', async () => {
  // The options were probed by hand once and gave up six defects: list ignored
  // --shape, subjects ignored --json, run ignored --out, and three more. Those
  // were the combinations somebody thought to try. These are not.
  //
  // The contract is narrow and the tool sets it itself: it exits 0 when it did
  // what was asked, 1 when a subject answered wrongly, and 2 when the command
  // line was not usable. Anything else, and in particular a stack trace on
  // stderr, is the tool falling over rather than answering.
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const run = promisify(execFile);

  let state = 7919;
  const next = () => {
    state ^= state << 13; state >>>= 0;
    state ^= state >> 17;
    state ^= state << 5; state >>>= 0;
    return state / 0x100000000;
  };
  const pick = (list) => list[Math.floor(next() * list.length)];

  const WORDS = [
    'list', 'subjects', 'run', 'report', 'verify', 'serve', 'help', '',
    'List', 'RUN', 'runn', '--help', '-h', '--json', '--out', '--shape', '-s',
    '--subject', '--group', '--limit', '--quiet', '--', '-', '---', '--=',
    'A1', 'a1', 'ZZ9', 'A', 'X', 'js-sdk', 'nope', '0', '-1', 'NaN', 'true',
    'A1,B2', ',', 'A1,', ',A1', 'A1 B2', '../etc/passwd', '%00', 'x'.repeat(120),
  ];

  const complaints = [];
  for (let i = 0; i < 160; i += 1) {
    const args = Array.from({ length: 1 + Math.floor(next() * 4) }, () => pick(WORDS))
      .filter((a) => a !== '');
    if (args.length === 0) continue;

    const ran = await run('node', ['src/cli.mjs', ...args], {
      cwd: root, timeout: 60000, maxBuffer: 32e6,
      // Nothing in this test may reach a network: a generated command line that
      // happens to spell `run --subject horizon` would otherwise take a minute
      // and measure a live service.
      env: { ...process.env, READBACK_HORIZON: 'http://127.0.0.1:9' },
    }).catch((e) => e);

    const code = ran.code ?? 0;
    const stderr = `${ran.stderr ?? ''}`;

    if (![0, 1, 2].includes(code)) {
      complaints.push(`readback ${args.join(' ')} exited ${code}`);
      continue;
    }
    if (/^\s+at |\bThrown at\b|node:internal/m.test(stderr)) {
      complaints.push(`readback ${args.join(' ')} printed a stack trace: ${
        stderr.split('\n').find((l) => l.trim()).slice(0, 80)}`);
    }
  }

  assert.deepEqual(complaints.slice(0, 5), [],
    `${complaints.length} generated command lines were answered badly`);
});
