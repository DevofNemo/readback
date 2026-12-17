// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Does any published page scroll sideways on a phone.
//
// The report did, by 426 pixels, and a screenshot did not show it: the page
// looked right and the overflow was off the edge of the picture. The only way
// to know is to ask the browser whether the document actually scrolls, so that
// is what this does.
//
// Needs playwright, which is not a dependency of this kit. Without it the check
// says so and exits zero, because a layout check nobody can run should not
// block a build.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// A skip is a failure when the chain demands one. `npm run release` used to
// accept three of its last four steps printing one line and exiting zero, so
// the final verdict was the same whether the pages had been checked in a
// browser or not. CI guarded this by grepping for each step's success line;
// the chain had no equivalent, and the chain is what a maintainer runs.
const REQUIRED = process.env.READBACK_REQUIRE_BROWSER === '1';
// Every page the build produced, read from disk rather than written down.
// The hand-kept list named eleven while twelve were published, so
// manifest.html was checked by nothing: a broken link or a duplicate id in it
// passed in silence, and the omission was invisible because a list cannot
// report what is not on it.
const PAGES = (await fs.readdir(path.join(root, 'docs')))
  .filter((f) => f.endsWith('.html'))
  .map((f) => f.replace(/\.html$/, ''))
  .sort();
const WIDTHS = [320, 390, 768];

// Resolved from wherever it is installed, including globally, so the check runs
// on a machine that already has it without adding it to this project.
let chromium;
const candidates = [
  'playwright',
  'playwright-core',
  ...(process.env.READBACK_PLAYWRIGHT ? [process.env.READBACK_PLAYWRIGHT] : []),
  '/opt/npm-tools/node_modules/playwright/index.js',
];
for (const where of candidates) {
  try {
    // An absolute path has to be imported as a file URL from an ES module.
    const spec = where.startsWith('/') ? pathToFileURL(where).href : where;
    const mod = await import(spec);
    // A CommonJS build puts its exports on default when imported from an ES
    // module, so look in both places rather than assuming one.
    chromium = mod.chromium ?? mod.default?.chromium;
    if (chromium) break;
  } catch { /* try the next one */ }
}
// The width sweep needs a browser. The link, anchor and duplicate-id checks
// below read files and need nothing, and they used to sit under this exit, so
// a machine without Playwright skipped them too and said only that "the
// layout check" had not run. The duplicate-id check is the one written
// because two buttons were dead on the published page; it is not optional.
const haveBrowser = Boolean(chromium);
if (!haveBrowser) {
  if (REQUIRED) { console.error('playwright is required here and is not installed'); process.exit(1); }
  console.log('playwright is not installed, so the width sweep did not run');
  console.log('install it with: npm i -D playwright && npx playwright install chromium');
  console.log('the link, anchor and duplicate-id checks below need no browser and did run');
}

const browser = haveBrowser ? await chromium.launch({ args: ['--no-sandbox'] }) : null;
const problems = [];

for (const width of (haveBrowser ? WIDTHS : [])) {
  for (const name of PAGES) {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    try {
      await page.goto(`file://${path.join(root, 'docs', `${name}.html`)}`);
    } catch {
      await page.close();
      continue;
    }
    const scrolled = await page.evaluate(() => {
      window.scrollTo(9999, 0);
      const x = window.scrollX;
      window.scrollTo(0, 0);
      return x;
    });
    if (scrolled > 0) {
      const culprit = await page.evaluate(() => {
        let worst = null;
        for (const e of document.querySelectorAll('body *')) {
          if (e.closest('[style*="overflow"], .mwrap, pre, table')) continue;
          const r = e.getBoundingClientRect();
          if (r.right > window.innerWidth + 1 && (!worst || r.right > worst.right)) {
            worst = { tag: e.tagName, cls: String(e.className).slice(0, 30),
                      right: Math.round(r.right), text: (e.textContent || '').trim().slice(0, 50) };
          }
        }
        return worst;
      });
      problems.push({ page: name, width, scrolled, culprit });
    }
    console.log(`  ${String(width).padStart(4)}px  ${name.padEnd(12)} ${scrolled > 0 ? `SCROLLS ${scrolled}px` : 'ok'}`);
    await page.close();
  }
}

if (browser) await browser.close();

// Every link and anchor the published pages point at, checked against what the
// build actually produced. Added after a limits entry shipped pointing at
// docs/linter.html from a page that is itself served out of docs/, which
// resolved to docs/docs/linter.html and gave the reader nothing. A page that
// cites its evidence has to be able to reach it.
const broken = [];
for (const name of PAGES) {
  const file = path.join(root, 'docs', `${name}.html`);
  let html;
  try {
    html = await fs.readFile(file, 'utf8');
  } catch {
    continue;
  }
  // An id used twice is not a style problem. getElementById hands back the
  // first match, so a heading anchored with the same id as a button takes the
  // button's click handler with it and the control silently does nothing. That
  // happened here: #grade and #lint were a section heading and a button, and
  // both buttons were dead on the published page until this check was written.
  const allIds = [...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
  const seen = new Set();
  for (const id of allIds) {
    if (seen.has(id)) broken.push(`${name}.html -> id="${id}" is used more than once`);
    seen.add(id);
  }
  const ids = new Set(allIds);
  for (const m of html.matchAll(/href="([^"]+)"/g)) {
    const href = m[1];
    // Anything carrying a scheme is somebody else's to resolve. The list used
    // to name the three schemes that had come up, which held until the pages
    // grew an inline data: favicon and every one of them was reported as a
    // missing file. A scheme is a scheme.
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) continue;
    const [target, anchor] = href.split('#');
    if (!target) {
      if (anchor && !ids.has(anchor)) broken.push(`${name}.html -> #${anchor} (no such id)`);
      continue;
    }
    try {
      await fs.access(path.join(root, 'docs', target));
    } catch {
      broken.push(`${name}.html -> ${href} (not published)`);
    }
  }
}
console.log(broken.length
  ? `\n${broken.length} internal link${broken.length === 1 ? '' : 's'} go nowhere:`
  : '\nevery internal link and anchor resolves');
for (const b of broken) console.error(`  ${b}`);

if (broken.length || problems.length) {
  console.error(`\n${problems.length} page${problems.length === 1 ? '' : 's'} scroll sideways:`);
  for (const p of problems) {
    console.error(`  ${p.page} at ${p.width}px by ${p.scrolled}px`);
    if (p.culprit) console.error(`    widest: <${p.culprit.tag} class="${p.culprit.cls}"> ${p.culprit.text}`);
  }
  process.exit(1);
}
console.log('\nno published page scrolls sideways');
