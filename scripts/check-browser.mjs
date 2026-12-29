// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Does the subject that runs in the browser agree with the one that ran here.
//
// The try page claims something specific: that it runs the same subject file
// that produced the js-sdk column of the report, over the same frozen bytes,
// and gets the same answers. That is a claim about two pieces of software
// agreeing, which is the one kind of claim this project is not allowed to make
// without measuring it. So it is measured.
//
// The browser copy differs from the original in two ways, both forced and both
// visible: the import specifier is pointed at a shim, because a browser cannot
// resolve a bare package name, and a small Buffer stands in for Node's,
// because the SDK's browser build hands bytes back as plain Uint8Array. Either
// of those could quietly change an answer. This is what would catch it.
//
// The linter on that page makes the same kind of claim and gets the same
// treatment: the WebAssembly build is run over the same fixtures the command
// line linter is run over, and the findings have to match, file for file and
// line for line. That one needs Go as well as a browser, and is skipped when
// Go is not there.
//
// Needs playwright, and Go for the second half. A machine without them skips
// and says so; with READBACK_REQUIRE_BROWSER=1 whatever could not be compared is
// a failure.

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { BROWSER_REQUIRED, findChromium, serveDirectory } from './lib/browser.mjs';

const exec = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Something was not compared, which is a pass only where nobody asked for it. */
const skip = (...lines) => {
  for (const line of lines) (BROWSER_REQUIRED ? console.error : console.log)(line);
  process.exit(BROWSER_REQUIRED ? 1 : 0);
};

const chromium = await findChromium();
if (!chromium) skip('no playwright with a Chromium was found, so the browser run was not compared');

let result;
try {
  result = JSON.parse(await fs.readFile(path.join(root, 'out', 'result.json'), 'utf8'));
} catch {
  skip('NOTHING WAS COMPARED: there is no run in out/ to hold the browser against.',
    'run `npm run report` first.');
}

const site = await serveDirectory(path.join(root, 'docs'));

const browser = await chromium.launch();
const page = await browser.newPage();
const failures = [];
page.on('pageerror', (e) => failures.push(`page error: ${e.message}`));

try {
  await page.goto(`${site.base}/try.html`, { waitUntil: 'load' });
  await page.click('#live');
  await page.waitForFunction(
    () => document.documentElement.dataset.liveRun === 'done',
    null,
    { timeout: 120000 },
  );
} catch (e) {
  const tail = await page.locator('#live-out').textContent().catch(() => '');
  console.error(`the run in the browser did not finish: ${e.message}`);
  if (tail) console.error(tail.slice(-400));
  for (const f of failures) console.error(f);
  await browser.close();
  site.close();
  process.exit(1);
}

const inBrowser = await page.evaluate(() => window.readbackLiveVerdicts);
await browser.close();

const here = {};
for (const cell of result.cells) {
  if (cell.subject === 'js-sdk') here[cell.shape] = cell.verdict;
}

const shapes = Object.keys(here).sort();
const disagreements = shapes.filter((s) => here[s] !== inBrowser[s]);
const missing = shapes.filter((s) => inBrowser[s] === undefined);

if (missing.length) {
  console.error(`the browser did not answer ${missing.length} shape(s): ${missing.join(', ')}`);
}
for (const s of disagreements) {
  console.error(`${s}: this run says ${here[s]}, the browser says ${inBrowser[s]}`);
}
if (failures.length) for (const f of failures) console.error(f);

if (disagreements.length || missing.length || failures.length) {
  console.error('\nThe page says it runs the same subject over the same bytes. On this '
    + 'evidence it does not, and either the shim or the page is changing an answer.');
  process.exit(1);
}

console.log(`the browser run agrees with this one on all ${shapes.length} shapes`);

// ---------------------------------------------------------------------------
// The linter, compiled to WebAssembly, against the linter on the command line.

await exec('go', ['version']).catch(() => {
  skip('go is not installed, so the browser linter was not compared');
});

const fixtures = (await fs.readdir(path.join(root, 'linter', 'testdata')))
  .filter((f) => f.endsWith('.go')).sort();
if (!fixtures.length) {
  console.error('linter/testdata holds no Go file, so there is nothing to compare');
  process.exit(1);
}

// What the command line linter says about each fixture, which is the answer
// the browser has to reproduce.
const expected = {};
for (const name of fixtures) {
  const file = path.join('testdata', name);
  let out;
  try {
    out = (await exec('go', ['run', '.', '--json', file], { cwd: path.join(root, 'linter') })).stdout;
  } catch (e) {
    // The command exits 1 when it finds something, which is not an error here.
    // Anything it could not print a report for is, and says why itself.
    out = e.stdout;
    if (!out?.trim()) {
      console.error(`the command line linter did not run on ${name}:\n${e.stderr}`);
      process.exit(1);
    }
  }
  const report = JSON.parse(out);
  expected[name] = (report.findings ?? []).map((f) => `${f.check}@${f.line}:${f.function}`).sort();
}

const browser2 = await chromium.launch();
const page2 = await browser2.newPage();
const lintFailures = [];
page2.on('pageerror', (e) => lintFailures.push(`page error: ${e.message}`));

const sources = {};
for (const name of fixtures) {
  sources[name] = await fs.readFile(path.join(root, 'linter', 'testdata', name), 'utf8');
}

let inPage;
try {
  await page2.goto(`${site.base}/try.html`, { waitUntil: 'load' });
  // The example is the cheapest way to make the page fetch and start the
  // WebAssembly build; what it reports is replaced immediately afterwards.
  await page2.click('#lintdemo');
  await page2.waitForFunction(
    () => document.documentElement.dataset.lintRun === 'done', null, { timeout: 120000 });
  inPage = await page2.evaluate((files) => {
    const out = {};
    for (const [name, source] of Object.entries(files)) {
      const report = JSON.parse(globalThis.readbackLint(`testdata/${name}`, source));
      out[name] = report.error
        ? [`error:${report.error}`]
        : (report.findings ?? []).map((f) => `${f.check}@${f.line}:${f.function}`).sort();
    }
    return out;
  }, sources);
} catch (e) {
  console.error(`the linter in the browser did not run: ${e.message}`);
  for (const f of lintFailures) console.error(f);
  await browser2.close();
  site.close();
  process.exit(1);
}

await browser2.close();
site.close();

const lintDiff = [];
for (const name of fixtures) {
  const a = expected[name].join(' | ');
  const b = (inPage[name] ?? []).join(' | ');
  if (a !== b) lintDiff.push(`${name}\n    command line: ${a || '(nothing)'}\n    browser:      ${b || '(nothing)'}`);
}

if (lintDiff.length || lintFailures.length) {
  for (const d of lintDiff) console.error(d);
  for (const f of lintFailures) console.error(f);
  console.error('\nThe page says it runs the same checks. On this evidence it does not, '
    + 'and the WebAssembly build is probably out of date: rebuild it with '
    + 'node scripts/build-try.mjs.');
  process.exit(1);
}

const found = Object.values(expected).reduce((n, list) => n + list.length, 0);
console.log(`the linter in the browser agrees with the command line on all ${fixtures.length} `
  + `fixtures (${found} findings)`);
