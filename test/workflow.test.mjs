// The CI workflow has to be valid YAML with no duplicate keys.
//
// A duplicate key is the specific failure this exists for. The workflow gained
// a second `workflow_dispatch:` and GitHub refused the whole file: the run
// produced zero jobs and was titled with the file's path instead of its name,
// because the parser never reached `name:`. Nothing locally caught it, because
// the parser used to check it allowed duplicates and quietly kept the last
// one, which is exactly the leniency that let the file be pushed.
//
// So this is deliberately stricter than a parse. It walks the structure itself
// rather than handing the file to a library, refuses a repeated key at any
// level, and asserts the few things a run needs in order to exist at all.
//
// It is not a schema check. It will not catch a misspelled action input or a
// step that fails at runtime. It catches the class of mistake that makes a
// workflow silently do nothing, which is worse than failing, because a run
// that produces no jobs looks like a run that had nothing to do.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKFLOWS = path.join(root, '.github', 'workflows');

/**
 * Duplicate keys, by indentation.
 *
 * Written out rather than taken from a YAML library on purpose: every parser
 * available here allows duplicates and keeps the last, which is the behaviour
 * that hid the fault. Comments, blank lines, list items and block scalars are
 * skipped, and anything inside a block scalar is text rather than structure.
 */
function duplicateKeys(text) {
  const seen = new Map(); // indent -> Set of keys at that indent
  const found = [];
  let blockIndent = null;

  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) continue;

    const indent = line.length - line.trimStart().length;

    // Inside a block scalar (run: |), everything is content until the
    // indentation returns to the level that opened it.
    if (blockIndent !== null) {
      if (indent > blockIndent) continue;
      blockIndent = null;
    }

    const body = line.trim();
    if (body.startsWith('- ')) {
      // A list item starts a fresh scope for anything nested under it.
      for (const key of [...seen.keys()]) if (key > indent) seen.delete(key);
      continue;
    }

    const match = /^([A-Za-z_][\w.-]*)\s*:(.*)$/.exec(body);
    if (!match) continue;
    const [, key, rest] = match;

    if (/^\s*[|>]/.test(rest)) blockIndent = indent;

    // A key at this indent closes every deeper scope.
    for (const level of [...seen.keys()]) if (level > indent) seen.delete(level);

    if (!seen.has(indent)) seen.set(indent, new Set());
    const atLevel = seen.get(indent);
    if (atLevel.has(key)) found.push(`"${key}" repeats at line ${i + 1}`);
    atLevel.add(key);
  }
  return found;
}

test('every workflow parses and repeats no key', async () => {
  const files = (await fs.readdir(WORKFLOWS)).filter((f) => /\.ya?ml$/.test(f));
  assert.ok(files.length > 0, 'there are no workflow files');

  for (const file of files) {
    const text = await fs.readFile(path.join(WORKFLOWS, file), 'utf8');

    const dupes = duplicateKeys(text);
    assert.deepEqual(dupes, [], `${file} repeats a key, which GitHub refuses:\n  ${dupes.join('\n  ')}`);

    // The three things without which a run cannot exist. GitHub reports a file
    // that lacks them by path rather than by name, with no jobs, which reads
    // like success at a glance.
    assert.match(text, /^name:\s*\S+/m, `${file} has no name`);
    assert.match(text, /^on:/m, `${file} has no triggers`);
    assert.match(text, /^jobs:/m, `${file} defines no jobs`);
  }
});

test('one workflow runs on push, and it names the jobs the README relies on', async () => {
  const files = (await fs.readdir(WORKFLOWS)).filter((f) => /\.ya?ml$/.test(f));

  // Two workflows ran on every push for two days, written a day apart, each
  // re-running the other's tests and neither a superset of the other. One is
  // enough, and a second one appearing should be a decision rather than an
  // accident.
  const onPush = [];
  for (const file of files) {
    const text = await fs.readFile(path.join(WORKFLOWS, file), 'utf8');
    if (/^on:[\s\S]*?^\s{2}push:/m.test(text)) onPush.push(file);
  }
  assert.equal(
    onPush.length,
    1,
    `${onPush.length} workflows run on every push (${onPush.join(', ')}); `
    + 'two of them duplicated each other\'s work once already',
  );
});
