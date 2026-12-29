// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Is every published page readable on a phone, and does everything it points at exist.
//
// Two ways a page fails at a width, and only the browser can tell. The document
// scrolls sideways, or a box that clips its overflow hides the end of a line:
// then nothing scrolls, and the text is simply gone.
//
// The width sweep needs Playwright, which is not a dependency of this kit.
// Without it the sweep says so and does not run; the link, anchor and
// duplicate-id checks need no browser and always do.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { BROWSER_REQUIRED, findChromium, serveDirectory } from './lib/browser.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const docs = path.join(root, 'docs');

// Read from disk, because a list written here cannot report what is not on it.
const PAGES = (await fs.readdir(docs))
  .filter((f) => f.endsWith('.html'))
  .map((f) => f.replace(/\.html$/, ''))
  .sort();
const WIDTHS = [320, 390, 768];

if (!PAGES.length) {
  console.error('docs/ holds no page, so there is nothing to check');
  process.exit(1);
}

const chromium = await findChromium();
if (!chromium) {
  if (BROWSER_REQUIRED) {
    console.error('playwright and its Chromium are required here and were not found;\n'
    + 'READBACK_PLAYWRIGHT can name the package');
    process.exit(1);
  }
  console.log('no playwright with a Chromium was found, so the width sweep did not run');
  console.log('install it with: npm i -D playwright && npx playwright install chromium');
  console.log('the link, anchor and duplicate-id checks below need no browser and did run');
}

const problems = [];

/** Runs in the page: how far it scrolls sideways, and the text a clipping box hides. */
function look() {
  window.scrollTo(9999, 0);
  const scrolled = window.scrollX;
  window.scrollTo(0, 0);

  let widest = null;
  if (scrolled > 0) {
    for (const e of document.querySelectorAll('body *')) {
      if (e.closest('[style*="overflow"], .mwrap, pre, table')) continue;
      const { right } = e.getBoundingClientRect();
      if (right > window.innerWidth + 1 && (!widest || right > widest.right)) {
        widest = { right, what: `<${e.tagName} class="${String(e.className).slice(0, 30)}"> `
          + (e.textContent || '').trim().slice(0, 50) };
      }
    }
  }

  // A line is cut when it passes the edge of an ancestor that clips, before any
  // ancestor that scrolls. An ellipsis is a cut made on purpose and shown, and a
  // box one pixel wide is text meant for a screen reader only.
  let cut = null;
  const lines = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (lines.nextNode()) {
    const text = lines.currentNode;
    if (!text.data.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(text);
    const right = Math.max(0, ...[...range.getClientRects()].map((b) => b.right));
    if (!right) continue;
    for (let e = text.parentElement; e && e !== document.documentElement; e = e.parentElement) {
      const style = getComputedStyle(e);
      if (/auto|scroll/.test(style.overflowX)) break;
      if (!/hidden|clip/.test(style.overflowX)) continue;
      if (style.textOverflow === 'ellipsis' || e.clientWidth <= 1) break;
      const by = Math.round(right - (e.getBoundingClientRect().left + e.clientLeft + e.clientWidth));
      if (by > 1 && by > (cut?.by ?? 0)) cut = { by, text: text.data.trim().slice(0, 60) };
    }
  }
  return { scrolled, widest: widest?.what, cut };
}

if (chromium) {
  const site = await serveDirectory(docs);
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  for (const width of WIDTHS) {
    for (const name of PAGES) {
      const page = await browser.newPage({ viewport: { width, height: 844 } });
      let said = 'ok';
      try {
        const reply = await page.goto(`${site.base}/${name}.html`);
        if (!reply?.ok()) throw new Error(`it answered ${reply?.status()}`);
        const seen = await page.evaluate(look);
        if (seen.scrolled > 0) {
          said = `SCROLLS ${seen.scrolled}px`;
          problems.push(`${name} at ${width}px scrolls sideways by ${seen.scrolled}px`
            + `${seen.widest ? `\n    widest: ${seen.widest}` : ''}`);
        }
        if (seen.cut) {
          said = `CUTS TEXT ${seen.cut.by}px`;
          problems.push(`${name} at ${width}px: ${seen.cut.by}px of text is cut off\n    ${seen.cut.text}`);
        }
      } catch (e) {
        said = 'DID NOT OPEN';
        problems.push(`${name} at ${width}px did not open: ${e.message.split('\n')[0]}`);
      }
      console.log(`  ${String(width).padStart(4)}px  ${name.padEnd(12)} ${said}`);
      await page.close();
    }
  }
  await browser.close();
  site.close();
}

// Everything the published pages point at, against what the build produced.
const broken = [];
const html = new Map();
const ids = new Map();
for (const name of PAGES) {
  const text = await fs.readFile(path.join(docs, `${name}.html`), 'utf8');
  html.set(`${name}.html`, text);
  // getElementById returns the first match, so a heading that shares an id with
  // a button takes the button's click handler and the button does nothing.
  const all = [...text.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  for (const id of new Set(all.filter((x, i) => all.indexOf(x) !== i))) {
    broken.push(`${name}.html -> id="${id}" is used more than once`);
  }
  ids.set(`${name}.html`, new Set(all));
}

const exists = (file) => fs.access(file).then(() => true, () => false);
// Anything carrying a scheme is somebody else's to resolve.
const external = (href) => /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href);

for (const [name, text] of html) {
  // Not inside a script, where an attribute is part of a string being built.
  for (const m of text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, (t) => t.slice(0, t.indexOf('>') + 1))
    .matchAll(/\b(?:href|src)="([^"]+)"/g)) {
    if (external(m[1])) continue;
    const [target, anchor] = m[1].split('#');
    const at = target || name;
    if (target && !await exists(path.join(docs, target.split('?')[0]))) {
      broken.push(`${name} -> ${m[1]} (not published)`);
    } else if (anchor && ids.has(at) && !ids.get(at).has(anchor)) {
      broken.push(`${name} -> ${m[1]} (no such id)`);
    }
  }
}

// The documents read in the repository rather than on the site.
const DOCUMENTS = [...(await fs.readdir(root)).filter((f) => f.endsWith('.md')),
  ...(await fs.readdir(docs)).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)];
for (const doc of DOCUMENTS) {
  const text = (await fs.readFile(path.join(root, doc), 'utf8'))
    .replace(/^```[\s\S]*?^```/gm, '').replace(/`[^`\n]*`/g, '');
  for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (external(m[1]) || m[1].startsWith('#')) continue;
    const target = path.join(root, path.dirname(doc), m[1].split('#')[0]);
    // docs/*.md is written for the site, where its neighbours are pages.
    if (await exists(target) || await exists(target.replace(/\.html$/, '.md'))) continue;
    broken.push(`${doc} -> ${m[1]} (no such file)`);
  }
}

console.log(broken.length
  ? `\n${broken.length} link${broken.length === 1 ? '' : 's'} or id${broken.length === 1 ? '' : 's'} to fix:`
  : '\nevery internal link, anchor, image and script resolves');
for (const b of broken) console.error(`  ${b}`);

if (problems.length) {
  console.error('\npages that cannot be read at a width:');
  for (const p of problems) console.error(`  ${p}`);
}
if (broken.length || problems.length) process.exit(1);
if (chromium) console.log('\nno published page scrolls sideways or cuts text off');
