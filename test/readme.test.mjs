// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The README may not promise a command that does not exist, and the release
// chain may not contain a step the README never mentions.
//
// Both directions had drifted. The README listed the test suite and the corpus
// check as things that run before a release, and neither was in the chain, so
// `npm run release` passed without running a single unit test. The chain, for
// its part, had grown five steps the README never named, one of them the replay
// server, which is the piece another project is most likely to want. Every other
// check passed throughout, because nothing in the project compared the two.
//
// This is the same failure as the stale shape count in counts.test.mjs and it
// gets the same treatment: a test, not a resolution to be careful. A judge
// reading the README and running what it says is the most likely first contact
// anyone has with this repository, and the two have to agree.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function load() {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const readme = await fs.readFile(path.join(root, 'README.md'), 'utf8');
  return { scripts: pkg.scripts, readme };
}

/** The chain's steps, with `npm run x` expanded to what x actually runs. */
function expand(scripts, line, seen = new Set()) {
  return line.split('&&').flatMap((part) => {
    const step = part.trim();
    // A step may be prefixed with environment assignments, as the chain's
    // check-syntax and test steps are. Matching the npm name from the raw step
    // missed those, so an expanded chain lost whatever the prefixed step would
    // have expanded to, and the assertions below looked for flags that were
    // one indirection away behind an env var.
    const bare = step.replace(/^(?:[A-Z_][A-Z_0-9]*=\S*\s+)+/, '');
    // Both spellings: `npm run coverage` and the bare `npm test`, which npm
    // defines without the run. Matching only the first left `npm test` in the
    // chain unexpanded, and the assertion below looked for a flag that was one
    // indirection away.
    const named = /^npm (?:run )?([a-z:0-9-]+)/.exec(bare);
    if (named && scripts[named[1]] && !seen.has(named[1])) {
      seen.add(named[1]);
      return expand(scripts, scripts[named[1]], seen);
    }
    return step ? [step] : [];
  });
}

test('every command the README promises exists', async () => {
  const { scripts, readme } = await load();
  const promised = [...readme.matchAll(/npm run ([a-z:0-9-]+)/g)].map((m) => m[1]);
  const missing = [...new Set(promised)].filter((name) => !scripts[name]);
  assert.deepEqual(missing, [], `the README promises commands that do not exist: ${missing.join(', ')}`);
});

test('every step of the release chain is named in the README', async () => {
  const { scripts, readme } = await load();
  const steps = expand(scripts, scripts.release);

  // A step is named if the README mentions the file it runs. Matching on the
  // file rather than the whole command line keeps the test from failing over a
  // flag, while still catching a step nobody documented at all.
  const undocumented = [];
  for (const step of steps) {
    const file = /(?:scripts|src|generate|sightings|crosscheck)\/[a-z.-]+\.mjs/.exec(step)?.[0];
    if (!file) continue; // `node --test test/` and the like
    if (!readme.includes(file)) undocumented.push(step);
  }

  assert.deepEqual(
    undocumented,
    [],
    `the release chain runs steps the README never mentions:\n  ${undocumented.join('\n  ')}`,
  );
});

test('the release chain runs the tests and the corpus check', async () => {
  const { scripts } = await load();
  const chain = expand(scripts, scripts.release).join(' ');

  // Named explicitly because these are the two that were missing, and because
  // a release that publishes pages without having run the tests is not a
  // release, whatever else the chain does.
  // Either spelling: the suite is now started through a wrapper that records
  // how many tests it ran, so the chain no longer says --test in so many
  // words. What has to stay true is that it runs them.
  assert.match(chain, /--test|run-tests\.mjs/,
    'the release chain does not run the kit\'s own tests');
  assert.match(chain, /check-corpus\.mjs/, 'the release chain does not check the corpus');
});

/**
 * The exit codes the README promises.
 *
 * A judge's first command is `npm run run`, and on a fresh clone it exits 1,
 * for a real finding rather than a broken install. That convention was only in
 * a code comment until it was written into the README, so it is held here: a
 * later change that made a disagreement exit 0 would quietly turn the test
 * command into something CI cannot use, and a change that made `report` exit
 * non-zero would break the release chain it sits in.
 *
 * Run against the CLI's argument handling rather than a full measurement, so
 * the test costs milliseconds: a bad command must be 2, and `help` must be 0.
 */
test('the CLI uses the exit codes the README documents', async () => {
  const readme = await fs.readFile(path.join(root, 'README.md'), 'utf8');
  for (const claim of [
    '`npm run run` exits 1 when a reader answers a shape wrongly',
    'Exit 2 is\nreserved for the tool itself failing',
  ]) {
    assert.ok(readme.includes(claim.replace(/\n/g, '\n')), `README no longer states: ${claim}`);
  }

  const cli = path.join(root, 'src', 'cli.mjs');
  const code = (argv) => new Promise((resolve) => {
    const p = spawn(process.execPath, [cli, ...argv], { stdio: 'ignore' });
    p.on('exit', (c) => resolve(c));
  });

  /** A run, with what it reported as well as what it exited with. */
  const ran = (argv) => new Promise((resolve) => {
    const p = spawn(process.execPath, [cli, ...argv, '--json'], {
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    let out = '';
    p.stdout.on('data', (c) => { out += c; });
    p.on('exit', (c) => {
      let doc = null;
      try { doc = JSON.parse(out); } catch { /* not a document */ }
      resolve({ code: c, doc });
    });
  });

  assert.equal(await code(['help']), 0, 'help must exit 0');
  assert.equal(await code(['nosuchcommand']), 2, 'an unknown command must exit 2');

  // Run it, rather than match its source. The source pattern this used to
  // assert was written around one spelling of the condition and went stale the
  // moment a crash was added to it, so a check that existed to protect the
  // documented exit codes failed over a rephrasing while the codes themselves
  // were right. The subjects below are fixed by the corpus: horizon answers D5
  // wrongly and js-sdk answers everything it covers correctly, so one of each
  // case is available without building anything.
  // The rule, not one of its outcomes. This asserted that horizon exits 1,
  // which holds only while horizon can be reached: offline its shapes come
  // back as not measured, there is no wrong answer to report, and `run`
  // exits 0, which is the documented behaviour and was failing this test. A
  // network outage would have stopped the release chain over something that
  // has nothing to do with the code.
  const horizon = await ran(['run', '--subject', 'horizon']);
  const wrong = (horizon.doc?.cells ?? []).filter((c) => c.verdict === 'wrong').length;
  assert.ok(horizon.doc, '`run --json` did not produce a document');
  assert.equal(horizon.code, wrong ? 1 : 0,
    wrong
      ? `horizon answered ${wrong} shape(s) wrongly and \`run\` exited ${horizon.code}`
      : 'horizon answered nothing wrongly, so `run` must exit 0');
  assert.equal(await code(['run', '--subject', 'js-sdk']), 0,
    'a clean run must exit 0');
  assert.equal(await code(['run', '--subject', 'nosuchreader']), 2,
    'a reader that does not exist is the tool failing, not a wrong answer');
  assert.equal(await code(['list', '--group', 'Z']), 2,
    'a group that does not exist is the tool failing');

  // `report` writes the page and must not fail the release chain over the
  // findings it is reporting: `release` runs it mid-chain with &&, so a
  // non-zero status there stops the build at a point where the page has been
  // written and nothing after it has run.
  //
  // This was asserted with a regex over the source, `[^\n]*`, which cannot
  // cross a line, and the real assignment sits on the line after the
  // condition. Adding exactly the code it forbade left the test passing while
  // `report` exited 1. So it runs it. The corpus guarantees the interesting
  // case: horizon answers D5 wrongly, so a report built over it is a report
  // with a finding in it.
  // Into a directory of its own. Without --out this wrote over out/result.json,
  // which other tests read, so running the suite replaced the published run
  // with whatever this one measured: offline that is a different result hash,
  // and a test comparing the attested hash with the latest run then failed
  // for a reason that was this test's doing.
  const where = await fs.mkdtemp(path.join(os.tmpdir(), 'readback-report-'));
  try {
    assert.equal(await code(['report', '--out', where]), 0,
      '`report` must exit 0 even with a finding in the matrix; the release chain depends on it');
    for (const wrote of ['result.json', 'index.html']) {
      await fs.access(path.join(where, wrote));
    }
  } finally {
    await fs.rm(where, { recursive: true, force: true });
  }
});

test('the README promises no release step the chain stopped running', () => {
  // The test above asks whether every step is documented. This asks the other
  // direction, which is the one that makes a document lie: a check gets taken
  // out of the chain, the README keeps listing it, and a reader is told
  // something runs before a release that has not run in months. Nothing was
  // looking that way.
  return load().then(({ scripts, readme }) => {
    const chain = expand(scripts, scripts.release).join('\n');

    const section = readme.split('## What is checked before a release')[1];
    assert.ok(section, 'the README no longer has the section that lists the release chain');
    const block = section.split('```')[1];
    assert.ok(block, 'that section no longer holds a block of steps');

    const promised = [];
    for (const line of block.split('\n')) {
      const file = /(?:scripts|src|generate|sightings|crosscheck)\/[a-z.-]+\.mjs/.exec(line)?.[0];
      if (file) { promised.push(file); continue; }
      // The lines that are npm scripts rather than files.
      const npm = /^(npm (?:run )?[a-z:-]+)/.exec(line.trim())?.[1];
      if (npm) promised.push(npm);
    }
    assert.ok(promised.length > 15,
      `expected the release chain listed in that block, read ${promised.length} steps`);

    const stale = promised.filter((step) => !chain.includes(step)
      && !scripts.release.includes(step));
    assert.deepEqual(stale, [],
      `the README says these run before a release and the chain does not run them:\n  ${stale.join('\n  ')}`);
  });
});
