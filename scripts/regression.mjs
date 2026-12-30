// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Run one corpus entry against a subject before and after a named fix.
//
// Everything else in this kit measures software as it is today. This measures a
// fix: it builds the same adapter against the commit that fixed a defect and
// against that commit's parent, feeds both the same bytes, and reports what
// each said. A corpus entry that cannot tell those two builds apart is not
// evidence that the defect existed, whatever the issue tracker says.
//
// That is the strict version of the claim this kit makes. Saying "wallet-backend
// missed SAC-created trustlines" is a claim about the past that a reader has to
// take on trust. Showing the same entry answered one way at 764a4f5 and another
// at c152783 is a claim they can re-run.
//
//   node scripts/regression.mjs --shape G6 --fix c152783
//   node scripts/regression.mjs --all      every defect listed below
//   node scripts/regression.mjs --check    does the record still describe this
//                                          adapter and this corpus? Builds nothing
//
// The checkout, the two builds and both answers are printed as they happen.
// Nothing is cached and nothing is asserted that was not just measured.

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, copyFile, access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCorpus } from '../src/runner.mjs';
import { requestFor } from '../src/external.mjs';
import { sameValue } from '../src/verdict.mjs';
import { writeJson } from '../src/write.mjs';
import { REVISION } from './wallet-backend.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHECKOUT = process.env.READBACK_WALLET_BACKEND ?? path.join(root, '.wallet-backend');
const HARNESS = path.join(root, 'adapters', 'wallet-backend', 'harness.go');
const RECORD = path.join(root, 'corpus', 'regressions.json');
// Set once the checkout has been taken off the pinned revision.
let moved = false;

// The defects this kit can demonstrate rather than assert. Each names the
// commit that fixed it; the parent of that commit is the build that still has
// it. Kept here rather than passed on the command line so that a reader can see
// what has been shown and what has only been claimed.
const KNOWN = {
  D7: {
    fix: '2c87335',
    issue: 'stellar/wallet-backend#716 and #729',
    fixed_by: 'stellar/wallet-backend#729',
    what: 'a CAP-40 signed-payload signer is written into a column sized for 32-byte account '
      + 'keys, so, in the fix\'s own words, the row can never be encoded and the whole ledger '
      + 'fails to persist',
  },
  G6: {
    fix: 'c152783',
    issue: 'stellar/wallet-backend#731',
    fixed_by: 'stellar/wallet-backend#734',
    what: 'a Stellar Asset Contract\'s trust(address) creates a trustline for a classic '
      + 'account, and nothing recorded it: no change_trust operation to key on, and for a '
      + 'classic account no contract event either',
  },
};

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit', ...opts });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}`))));
  });
}

function ask(binary, request) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, []);
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0
      ? resolve(out)
      : reject(new Error(`the adapter exited ${code}: ${err.trim()}`))));
    // A child that exits before reading its input breaks this pipe. A stream
    // error event bypasses the surrounding try/catch and takes the process down
    // with a stack trace, in place of the handled message this code was written
    // to produce. src/external.mjs had this handler; its five siblings did not.
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(request));
  });
}

// Web pages often print two hyphens as one long dash. A command copied from such
// a page should still run.
process.argv = process.argv.map((given) => given.replace(/^[\u2013\u2014]+(?=[a-z])/, '--'));

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? fallback : process.argv[i + 1];
}

/** Build the adapter inside the checkout at one revision, and answer one shape. */
async function answerAt(revision, shape, fixture) {
  console.log('');
  console.log(`--- ${revision} ---`);
  moved = true;
  await run('git', ['-C', CHECKOUT, 'checkout', '--quiet', revision]);
  await run('git', ['-C', CHECKOUT, 'log', '--oneline', '-1']);

  const into = path.join(CHECKOUT, 'cmd', 'readback-harness');
  await mkdir(into, { recursive: true });
  await copyFile(HARNESS, path.join(into, 'main.go'));

  const binary = path.join(root, 'adapters', 'wallet-backend', `readback-${revision}`);
  await run('go', ['build', '-o', binary, './cmd/readback-harness'], { cwd: CHECKOUT });

  const reply = JSON.parse(await ask(binary, requestFor(shape, fixture)));
  console.log(`  answered: ${JSON.stringify(reply)}`);
  return reply;
}

/** Which adapter gave the recorded answers: both builds use the one harness. */
const harnessDigest = async () => createHash('sha256')
  .update(await readFile(HARNESS)).digest('hex').slice(0, 16);

/** Every way corpus/regressions.json has stopped describing what is here. */
async function recordProblems() {
  const { results = [] } = JSON.parse(await readFile(RECORD, 'utf8'));
  const { fixtures } = await loadCorpus();
  const harness = await harnessDigest();
  const problems = [];
  for (const [id, known] of Object.entries(KNOWN)) {
    const got = results.find((x) => x.shape === id);
    if (!got) { problems.push(`${id} has no recorded run`); continue; }
    const holds = (what, found, wanted) => {
      if (JSON.stringify(found) !== JSON.stringify(wanted)) {
        problems.push(`${id}: ${what} is recorded as ${JSON.stringify(found)}, and it is ${JSON.stringify(wanted)}`);
      }
    };
    holds('the adapter', got.harness ?? null, harness);
    holds('the fix', got.fix_commit, known.fix);
    holds('the issue', got.issue, known.issue);
    holds('the fixing change', got.fixed_by, known.fixed_by);
    holds('the transaction', got.transaction, fixtures[id].transactions[0].hash);
    for (const [k, v] of Object.entries(got.expected)) {
      holds(`the ledger's ${k}`, v, fixtures[id].truth.answer[k]);
      if (!sameValue(got.after?.[k], v)) problems.push(`${id}: the fixed build is not recorded as right on ${k}`);
    }
  }
  for (const x of results) if (!KNOWN[x.shape]) problems.push(`${x.shape} is recorded and not listed here`);
  return problems;
}

async function main() {
  if (process.argv.includes('--check')) {
    const problems = await recordProblems();
    for (const p of problems) console.error(p);
    if (problems.length) {
      console.error('\nrun `npm run regression -- --all` to measure again.');
      process.exit(1);
    }
    console.log(`corpus/regressions.json describes this adapter and this corpus (${Object.keys(KNOWN).length} defects)`);
    return;
  }

  // The linter and the build both read this checkout, so it goes back to the
  // pinned revision however this ends.
  process.on('exit', () => {
    if (moved) spawnSync('git', ['-C', CHECKOUT, 'checkout', '--quiet', REVISION], { stdio: 'inherit' });
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(130));

  if (process.argv.includes('--all')) {
    for (const shape of Object.keys(KNOWN)) {
      console.log('');
      console.log('='.repeat(72));
      await one(shape, KNOWN[shape].fix);
    }
    return;
  }

  const id = arg('shape');
  // Asking for the usage is not a mistake, so it is not an error. Being given
  // no shape is, and both printed the same text and exited 2.
  const asked = process.argv.includes('--help') || process.argv.includes('-h');
  if (!id || asked) {
    const say = asked ? console.log : console.error;
    say('usage: node scripts/regression.mjs --shape <id> [--fix <commit>]');
    say(`shapes with a known fix: ${Object.keys(KNOWN).join(', ')}`);
    process.exit(asked ? 0 : 2);
  }

  await one(id, arg('fix', KNOWN[id]?.fix));
}

/** One shape, against the commit that fixed its defect and that commit's parent. */
async function one(id, fixArg) {
  const known = KNOWN[id];
  const fix = fixArg;
  if (!fix) {
    console.log(`cannot run: no fix commit for ${id}. Pass --fix <commit>.`);
    process.exit(2);
  }

  try {
    await access(path.join(CHECKOUT, '.git'));
  } catch {
    console.log(`cannot run: no checkout at ${path.relative(root, CHECKOUT)}.`);
    console.log('run `npm run build:wallet-backend` first, which clones it.');
    process.exit(2);
  }

  const corpus = await loadCorpus();
  const shape = corpus.shapes.find((s) => s.id === id);
  const fixture = corpus.fixtures[id];
  if (!shape || !fixture) {
    console.log(`cannot run: ${id} is not in the corpus.`);
    process.exit(2);
  }

  console.log(`${id}: ${shape.name}`);
  if (known) {
    console.log(`  ${known.issue}, fixed by ${known.fixed_by}`);
    console.log(`  ${known.what}`);
  }
  console.log(`  transaction ${fixture.transactions[0].hash}`);
  console.log(`  the ledger's answer: ${JSON.stringify(
    Object.fromEntries(shape.primary.map((k) => [k, fixture.truth.answer[k]])),
  )}`);

  // The fix, and the build that still has the defect.
  const after = await answerAt(fix, shape, fixture);
  const before = await answerAt(`${fix}^`, shape, fixture);

  console.log('');
  // A measurement that could not be taken is not a defect reproduced. The test
  // below reads "anything that is not the right answer", and `{unmeasured}` and
  // `{}` both satisfy it: `before.value?.[k]` is undefined, which never equals
  // the ledger's answer. So a pre-fix build that timed out, failed to start, or
  // printed a reply the bridge could not read was published as "the parent of
  // this commit answers wrongly", beside the issue number, on the page. That is
  // a defect attributed to somebody's software for an event in this harness.
  if (before.unmeasured !== undefined) {
    console.log(`  the build before the fix could not be measured: ${before.unmeasured}`);
    console.log('  nothing is reproduced, because nothing was measured. Run it again, or look');
    console.log('  at why that build would not answer; it is not a defect either way.');
    return;
  }
  const brokeBefore = before.absent !== undefined || before.unsupported !== undefined
    || before.elsewhere !== undefined
    || shape.primary.some((k) => !sameValue(before.value?.[k], fixture.truth.answer[k]));
  // This returned false whenever the old build answered with anything at all,
  // so the only regression it could ever confirm was one where the old build
  // served nothing. A build that answered with a wrong number, which is the
  // failure this kit cares about most, could not be separated from its fix:
  // brokeBefore was true, holdsAfter was forced false, and the script said the
  // two builds do not differ. Whether the fix holds is a question about the
  // fix, and has nothing to do with the shape the old failure took.
  const holdsAfter = shape.primary
    .every((k) => sameValue(after.value?.[k], fixture.truth.answer[k]));

  if (brokeBefore && holdsAfter) {
    console.log(`${id} separates the two builds: the parent of ${fix} answers wrongly and ${fix} `
      + 'answers as the ledger does.');
    let existing = [];
    try {
      existing = JSON.parse(await readFile(RECORD, 'utf8')).results ?? [];
    } catch { /* the first run writes the file */ }
    const results = [
      ...existing.filter((r) => r.shape !== id),
      {
        shape: id,
        issue: known?.issue ?? null,
        fixed_by: known?.fixed_by ?? null,
        fix_commit: fix,
        harness: await harnessDigest(),
        transaction: fixture.transactions[0].hash,
        before: before.absent ?? before.value ?? before,
        after: after.value ?? after,
        expected: Object.fromEntries(shape.primary.map((k) => [k, fixture.truth.answer[k]])),
      },
    ].sort((a, b) => a.shape.localeCompare(b.shape));

    await writeJson(RECORD, {
      note: 'Defects in a real indexer, reproduced on the commit before each fix and shown to '
        + 'pass on the fix itself. Written by scripts/regression.mjs, which builds the same '
        + 'adapter against both revisions and feeds both the same bytes. harness is a digest of '
        + 'that adapter, and `node scripts/regression.mjs --check` fails when it has changed since.',
      checked_at: new Date().toISOString(),
      results,
    });
    console.log('wrote corpus/regressions.json');
    return;
  }

  console.log(`${id} does NOT separate the two builds.`);
  console.log(`  before the fix: ${JSON.stringify(before)}`);
  console.log(`  after the fix:  ${JSON.stringify(after)}`);
  console.log('Either the entry does not exercise the defect, or the adapter is not reading the');
  console.log('processor the fix changed. Both are reasons not to claim the defect was caught.');
  process.exit(1);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(2);
});
