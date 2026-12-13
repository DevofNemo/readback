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
// Needs playwright, which is not a dependency of this kit. Without it the
// check says so and exits zero, the same way the layout check does: a check
// nobody can run should not block a build.

import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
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
  console.log('playwright is not installed, so the browser run was not compared');
  process.exit(0);
}

let result;
try {
  result = JSON.parse(await fs.readFile(path.join(root, 'out', 'result.json'), 'utf8'));
} catch {
  console.log('no run in out/ to compare against; run `readback report` first');
  process.exit(0);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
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
