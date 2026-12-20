// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Driving the published pages the way a visitor does.
//
// Every test written for the try page passed while two of its buttons did
// nothing. The section headings had been given anchors named grade and lint,
// the buttons under them were already called grade and lint, and
// getElementById hands back the first match, so both click handlers went to a
// heading. The tests passed because they exercised the one button whose name
// did not collide.
//
// The lesson is not about ids. It is that a page is only known to work when
// something has pressed its controls. This does that: it loads the pages in a
// real browser, presses the things a visitor presses, and checks that each one
// produced the effect it promises.
//
// Needs playwright, which is not a dependency of this kit. Without it the
// check says so and exits zero, and CI makes that a failure by checking for
// the line this prints on success.

import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// A skip is a failure when the chain demands one. `npm run release` used to
// accept three of its last four steps printing one line and exiting zero, so
// the final verdict was the same whether the pages had been checked in a
// browser or not. CI guarded this by grepping for each step's success line;
// the chain had no equivalent, and the chain is what a maintainer runs.
const REQUIRED = process.env.READBACK_REQUIRE_BROWSER === '1';
const docs = path.join(root, 'docs');

let chromium;
for (const where of [
  'playwright',
  'playwright-core',
  ...(process.env.READBACK_PLAYWRIGHT ? [process.env.READBACK_PLAYWRIGHT] : []),
  '/opt/npm-tools/node_modules/playwright/index.js',
]) {
  try {
    const mod = await import(where);
    chromium = (mod.default ?? mod).chromium;
    if (chromium) break;
  } catch { /* try the next */ }
}
if (!chromium) {
  if (REQUIRED) { console.error('playwright is required here and is not installed'); process.exit(1); }
  console.log('playwright is not installed, so the pages were not driven');
  process.exit(0);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
};

// Pointing these checks at a deployed site rather than a local copy.
//
// The published pages are the thing people actually use, and serving them from
// this directory tests the files rather than the deployment. A static host can
// get a file right and its headers wrong: this project has already been bitten
// once by a WebAssembly module served as octet-stream, which a browser refuses
// outright, with the file itself perfectly fine.
//
// So the same checks can be run against a real URL:
//
//   READBACK_BASE_URL=https://example.github.io/readback npm run check:interactions
//
// which is also how somebody verifying this project can check the site they are
// looking at instead of the repository they cloned.
const EXTERNAL = process.env.READBACK_BASE_URL?.replace(/\/+$/, '');

const server = EXTERNAL ? null : http.createServer(async (req, res) => {
  const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '');
  const file = path.join(docs, name);
  if (!file.startsWith(docs)) { res.writeHead(403).end(); return; }
  try {
    const body = await fs.readFile(file);
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
});
if (server) await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = EXTERNAL ?? `http://127.0.0.1:${server.address().port}`;
if (EXTERNAL) console.log(`checking the deployed site at ${EXTERNAL}`);

const browser = await chromium.launch();
const page = await browser.newPage();
const crashes = [];
page.on('pageerror', (e) => crashes.push(`uncaught: ${e.message}`));

const failures = [];
const check = (ok, what) => { if (!ok) failures.push(what); };

// Each section runs inside its own guard. All of this was one try around a
// hundred lines, so the first interaction that threw, a selector that moved
// being enough, collapsed every check below it into the single line "the run
// stopped" and about twenty assertions were reported as neither passing nor
// failing. A section that cannot run now says so by name, and the sections
// after it still run.
const sections = [];

sections.push(['the report', async () => {
    // ---- the report ---------------------------------------------------------
    await page.goto(`${base}/index.html`, { waitUntil: 'load' });
    await page.waitForTimeout(400);

    check(await page.locator('.ways .way').count() === 3,
      'the report does not offer the three ways in');

    // The band that tells a reader which of them they are. It was added after a
    // look at the live page found the tagline clear and the question "what do I
    // do with this" unanswered, so it is held to the same standard as the rest:
    // three entries, and every link in them going somewhere.
    check(await page.locator('.roles .role').count() === 3,
      'the report does not say who it is for');
    for (const href of await page.locator('.roles .role a').evaluateAll(
      (as) => as.map((a) => a.getAttribute('href')),
    )) {
      check(Boolean(href) && !href.startsWith('#'),
        `a link in the roles band goes nowhere: ${href}`);
    }
    check(await page.locator('.m .v').count() > 100, 'the matrix did not render');

    // The replay is the first thing a visitor watches, and it has to end.
    await page.locator('[data-act="end"]').click();
    await page.waitForTimeout(300);
    const unlit = await page.locator('.m .v:not(.lit)').count();
    check(unlit === 0, `skipping the replay left ${unlit} matrix cells dark`);

    await page.locator('[data-act="replay"]').click();
    await page.waitForTimeout(500);
    check(await page.locator('.m .v.lit').count() > 0, 'replay did not light any cell');

    // Every hash on the page should open the record it was measured from.
    const txLinks = await page.locator('a.hash.tx').count();
    check(txLinks > 0, 'no transaction hash on the report is a link');

}]);

sections.push(['the try page', async () => {
    // ---- the try page -------------------------------------------------------
    await page.goto(`${base}/try.html`, { waitUntil: 'load' });
    await page.waitForTimeout(400);

    // Grading: a wrong answer, then the ledger's own.
    await page.locator('#answer').fill('{"subaccount_id":"1"}');
    await page.locator('button#grade').click();
    await page.waitForTimeout(200);
    check(await page.locator('#out-grade').isVisible(), 'the grade button produced nothing');
    check((await page.locator('#out-grade .v').textContent()).includes('wrong'),
      'a wrong answer was not graded as wrong');

    const right = await page.evaluate(async () => {
      const truth = await (await fetch('truth.json')).json();
      const shape = truth[document.getElementById('shape').value];
      return JSON.stringify(Object.fromEntries(shape.primary.map((k) => [k, shape.answer[k]])));
    });
    await page.locator('#answer').fill(right);
    await page.locator('button#grade').click();
    await page.waitForTimeout(200);
    check((await page.locator('#out-grade .v').textContent()).includes('handled'),
      "the ledger's own answer was not graded as handled");

    // The two replies that are not values.
    await page.locator('#absent').click();
    await page.waitForTimeout(150);
    check((await page.locator('#out-grade .v').textContent()).includes('wrong'),
      'an absent field was not graded as wrong');
    await page.locator('#unsupported').click();
    await page.waitForTimeout(150);
    check(!(await page.locator('#out-grade .v').textContent()).includes('wrong'),
      'no surface for a question was graded as a defect');

    // Bad input says what is wrong rather than failing quietly.
    await page.locator('#answer').fill('{not json');
    await page.locator('button#grade').click();
    await page.waitForTimeout(150);
    check((await page.locator('#out-grade').textContent()).includes('not JSON'),
      'invalid JSON did not say so');

    // Changing the shape reloads the question.
    const before = await page.locator('#asks .q').textContent();
    await page.locator('#shape').selectOption({ index: 5 });
    await page.waitForTimeout(200);
    check(before !== await page.locator('#asks .q').textContent(),
      'choosing another shape did not change the question');

    // The linter, pressed rather than called.
    await page.locator('#gosrc').fill('');
    await page.locator('button#lint').click();
    await page.waitForTimeout(200);
    check((await page.locator('#out-lint').textContent()).includes('paste some Go'),
      'linting nothing did not say so');

    await page.locator('button#lintdemo').click();
    await page.waitForFunction(() => document.documentElement.dataset.lintRun === 'done',
      null, { timeout: 120000 });
    check(await page.evaluate(() => window.readbackLintCount) > 0,
      'the example produced no findings');

    // Several files at once, which the control invites: its input is multiple
    // and its button says files. Choosing more than one leaves the textarea
    // empty, because several files do not fit in one box, and the button read
    // that empty box and answered "paste some Go first, or choose a file" to
    // somebody who had just chosen two, wiping the findings it had shown a
    // moment before.
    const two = [
      { name: 'one.go', body: 'package a\n\nfunc ReadOne(e LedgerEntry) int64 { return e.Data.MustAccount().Balance }\n' },
      { name: 'two.go', body: 'package b\n\nfunc ReadTwo(e LedgerEntry) string { return e.Data.MustTrustLine().AssetCode }\n' },
    ];
    // Cleared before the files are chosen, not after. The flag still said
    // 'done' from the example lint a few lines above, so the wait below
    // returned at once, read the previous output and reported that choosing
    // two files had not named them: a check failing on its own timing, on a
    // page that was working. The second press further down cleared it first
    // and was never flaky, which is what made the cause findable.
    await page.evaluate(() => { document.documentElement.dataset.lintRun = ''; });
    await page.setInputFiles('#gofile', two.map((f) => ({
      name: f.name, mimeType: 'text/plain', buffer: Buffer.from(f.body),
    })));
    await page.waitForFunction(() => document.documentElement.dataset.lintRun === 'done',
      null, { timeout: 120000 });
    const chosen = await page.locator('#out-lint').textContent();
    for (const f of two) {
      check(chosen.includes(f.name), `choosing two files did not name ${f.name}`);
    }

    // And pressing the button again lints the same files rather than throwing
    // them away.
    await page.evaluate(() => { document.documentElement.dataset.lintRun = ''; });
    await page.locator('button#lint').click();
    await page.waitForFunction(() => document.documentElement.dataset.lintRun === 'done',
      null, { timeout: 120000 });
    const again = await page.locator('#out-lint').textContent();
    check(!again.includes('paste some Go'),
      'pressing lint after choosing files said there was nothing to lint');
    for (const f of two) {
      check(again.includes(f.name), `linting again lost ${f.name}`);
    }

    // The live run.
    await page.locator('#live').click();
    await page.waitForFunction(() => document.documentElement.dataset.liveRun === 'done',
      null, { timeout: 120000 });
    const verdicts = await page.evaluate(() => window.readbackLiveVerdicts);
    check(Object.keys(verdicts ?? {}).length > 40,
      `the run in the page answered ${Object.keys(verdicts ?? {}).length} shapes`);

}]);

sections.push(['keyboard', async () => {
    // ---- keyboard -----------------------------------------------------------
    await page.goto(`${base}/corpus.html`, { waitUntil: 'load' });
    await page.waitForTimeout(200);
    await page.keyboard.press('Tab');
    check(await page.evaluate(() => document.activeElement.classList.contains('skip')),
      'the first thing a keyboard reaches is not the skip link');

    // At phone width the panel moves below the pane, so without a second skip
    // link the next tab stop was 43,322px down the document and reaching the
    // navigation meant tabbing past the whole report. Checked at that width,
    // because at desktop width the panel is beside the pane and the defect
    // does not appear.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/index.html`, { waitUntil: 'load' });
    await page.waitForTimeout(600);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    const second = await page.evaluate(() => ({
      skip: document.activeElement.classList.contains('skip'),
      href: document.activeElement.getAttribute('href'),
    }));
    check(second.skip && second.href === '#sitenav',
      `the second thing a keyboard reaches is not the navigation skip link (${second.href})`);

    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    check(await page.evaluate(() => document.activeElement.id === 'sitenav'),
      'the navigation skip link does not move focus to the navigation');

    await page.keyboard.press('Tab');
    await page.waitForTimeout(200);
    const onScreen = await page.evaluate(() => {
      const r = document.activeElement.getBoundingClientRect();
      return Math.round(r.top);
    });
    check(onScreen >= 0 && onScreen < 844,
      `after the navigation skip link the next stop is ${onScreen}px from the top of the screen`);
}]);

for (const [name, body] of sections) {
  try {
    await body();
  } catch (e) {
    failures.push(`${name} could not be checked: ${e.message.split('\n')[0]}`);
  }
}

await browser.close();
server?.close();

if (failures.length || crashes.length) {
  for (const f of failures) console.error(`  ${f}`);
  for (const c of crashes) console.error(`  ${c}`);
  console.error('\nSomething on a published page does not do what it says it does.');
  process.exit(1);
}

console.log('every control on the published pages does what it says');
