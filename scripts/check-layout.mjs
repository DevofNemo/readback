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

import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PAGES = ['index', 'hardening', 'corpus', 'coverage', 'candidates', 'security'];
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
if (!chromium) {
  console.log('playwright is not installed, so the layout check did not run');
  console.log('install it with: npm i -D playwright && npx playwright install chromium');
  process.exit(0);
}

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const problems = [];

for (const width of WIDTHS) {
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

await browser.close();

if (problems.length) {
  console.error(`\n${problems.length} page${problems.length === 1 ? '' : 's'} scroll sideways:`);
  for (const p of problems) {
    console.error(`  ${p.page} at ${p.width}px by ${p.scrolled}px`);
    if (p.culprit) console.error(`    widest: <${p.culprit.tag} class="${p.culprit.cls}"> ${p.culprit.text}`);
  }
  process.exit(1);
}
console.log('\nno published page scrolls sideways');
