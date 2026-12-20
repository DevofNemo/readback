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
// Needs playwright, which is not a dependency of this kit. Without it the
// check says so and exits zero, the same way the layout check does: a check
// nobody can run should not block a build.

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// A skip is a failure when the chain demands one. `npm run release` used to
// accept three of its last four steps printing one line and exiting zero, so
// the final verdict was the same whether the pages had been checked in a
// browser or not. CI guarded this by grepping for each step's success line;
// the chain had no equivalent, and the chain is what a maintainer runs.
const REQUIRED = process.env.READBACK_REQUIRE_BROWSER === '1';
const docs = path.join(root, 'docs');

let chromium;
const candidates = [
  'playwright',
  'playwright-core',
  ...(process.env.READBACK_PLAYWRIGHT ? [process.env.READBACK_PLAYWRIGHT] : []),
  '/opt/npm-tools/node_modules/playwright/index.js',
];
for (const where of candidates) {
  try {
    const mod = await import(where);
    chromium = (mod.default ?? mod).chromium;
    if (chromium) break;
  } catch { /* try the next one */ }
}
if (!chromium) {
  if (REQUIRED) { console.error('playwright is required here and is not installed'); process.exit(1); }
  console.log('playwright is not installed, so the browser run was not compared');
  process.exit(0);
}

let result;
try {
  result = JSON.parse(await fs.readFile(path.join(root, 'out', 'result.json'), 'utf8'));
} catch {
  // Said quietly and exited 0, which reads as a check that found nothing to
  // complain about rather than a check that compared nothing at all. This file
  // exists because that is the failure mode the whole project is about.
  console.log('check-browser: NOTHING WAS COMPARED. There is no run in out/ to compare the');
  console.log('browser build against, so this check made zero comparisons and is not evidence.');
  console.log('run `npm run report` first. It also needs Playwright: npx playwright install chromium');
  process.exit(0);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  // instantiateStreaming refuses anything but this one, which is how the
  // linter failed to start here the first time: the file was served, and the
  // browser would not take it.
  '.wasm': 'application/wasm',
};

// The page fetches its data, and a browser refuses to fetch from file://, so
// the files are served the way they will be served in public.
const server = http.createServer(async (req, res) => {
  const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '');
  const file = path.join(docs, name);
  if (!file.startsWith(docs)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const body = await fs.readFile(file);
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();

const browser = await chromium.launch();
const page = await browser.newPage();
const failures = [];
page.on('pageerror', (e) => failures.push(`page error: ${e.message}`));

try {
  await page.goto(`http://127.0.0.1:${port}/try.html`, { waitUntil: 'load' });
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
  server.close();
  process.exit(1);
}

const inBrowser = await page.evaluate(() => window.readbackLiveVerdicts);
await browser.close();
server.close();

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

let goVersion = null;
try {
  goVersion = (await exec('go', ['version'])).stdout.trim();
} catch {
  console.log('go is not installed, so the browser linter was not compared');
  process.exit(0);
}

const fixtures = (await fs.readdir(path.join(root, 'linter', 'testdata')))
  .filter((f) => f.endsWith('.go')).sort();
if (!fixtures.length) {
  console.log('no linter fixtures to compare');
  process.exit(0);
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
    out = e.stdout;
  }
  const report = JSON.parse(out);
  expected[name] = (report.findings ?? []).map((f) => `${f.check}@${f.line}:${f.function}`).sort();
}

const server2 = http.createServer(server.listeners('request')[0]);
await new Promise((resolve) => server2.listen(0, '127.0.0.1', resolve));
const port2 = server2.address().port;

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
  await page2.goto(`http://127.0.0.1:${port2}/try.html`, { waitUntil: 'load' });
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
  server2.close();
  process.exit(1);
}

await browser2.close();
server2.close();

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
