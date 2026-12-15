// Films the published site into a 35 second piece, at 25 frames a second.
//
// Nothing here is a mockup. Every frame is the real page, served from docs/,
// driven by real clicks and typing, with its own replay animation stepped by a
// fake clock so the result is frame-accurate rather than whatever the machine
// managed that second.
//
// Run: node film/make.mjs   (needs playwright and ffmpeg)

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FRAMES = path.join(root, 'film', 'frames');
const CHROME = process.env.READBACK_CHROME
  ?? '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';

const FPS = 25;
const MS = 1000 / FPS;
// The page is filmed at a smaller viewport and scaled up, because at full
// desktop width the site's text is unreadable in a video. 1200x675 at 1.6
// comes out at 1920x1080 with everything half again as large.
const W = 1200;
const H = 675;
const SCALE = 1.6;

let frame = 0;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2);

/** The caption layer, styled to belong to the page rather than sit on it. */
const OVERLAY = `
(() => {
  if (document.getElementById('film-cap')) return;
  const s = document.createElement('style');
  s.textContent = \`
    /* Smooth scrolling is an animation, and with a frozen clock an animation
       never advances, so every scrollTo did nothing at all. */
    html,body{scroll-behavior:auto!important}
    #film-cap{position:fixed;left:0;right:0;bottom:0;z-index:99999;
      padding:120px 64px 46px;pointer-events:none;
      background:linear-gradient(to top,#08090b 0%,rgba(8,9,11,.985) 58%,rgba(8,9,11,.93) 78%,rgba(8,9,11,0) 100%);
      font:500 34px/1.34 ui-monospace,SFMono-Regular,Menlo,monospace;
      color:#e6e8ea;letter-spacing:-.01em;opacity:0;transition:none}
    #film-cap b{color:#f08c33;font-weight:600}
    #film-cap i{color:#5ac86b;font-style:normal}
    #film-cap small{display:block;font-size:23px;color:#9aa0a6;margin-top:10px;font-weight:400}
    #film-end{position:fixed;inset:0;z-index:99998;background:#08090b;opacity:0;
      display:flex;flex-direction:column;align-items:center;justify-content:center;
      font:600 96px/1.1 ui-monospace,SFMono-Regular,Menlo,monospace;color:#e6e8ea}
    #film-end .u{font-size:34px;font-weight:500;color:#f08c33;margin-top:34px;letter-spacing:.01em}
    #film-end .r{font-size:27px;font-weight:400;color:#9aa0a6;margin-top:13px}
    #film-end .d{font-size:30px;font-weight:400;color:#9aa0a6;margin-top:26px;max-width:1180px;text-align:center;line-height:1.45}
    #film-ring{position:fixed;z-index:99997;border:3px solid #f08c33;border-radius:12px;
      box-shadow:0 0 0 9999px rgba(8,9,11,.62);opacity:0;pointer-events:none}
  \`;
  document.head.appendChild(s);
  const c = document.createElement('div'); c.id = 'film-cap'; document.body.appendChild(c);
  const r = document.createElement('div'); r.id = 'film-ring'; document.body.appendChild(r);
  const e = document.createElement('div'); e.id = 'film-end';
  e.innerHTML = '<div>readback</div>'
    + '<div class="d">A conformance test kit for software that reads the Stellar ledger.</div>'
    + '<div class="u">devofnemo.github.io/readback</div>'
    + '<div class="r">github.com/DevofNemo/readback</div>';
  document.body.appendChild(e);
})()`;


/**
 * Click and type from inside the page.
 *
 * Playwright's own click waits for the element to stop moving between animation
 * frames, and with a fake clock installed nothing ever advances on its own, so
 * that wait never ends. These dispatch directly, which is what the fake clock
 * leaves available.
 */
const press = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  if (el) el.click();
}, sel);

const typeInto = (page, sel, value) => page.evaluate(([s, v]) => {
  const el = document.querySelector(s);
  if (!el) return;
  el.value = v;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, [sel, value]);

async function shoot(page, n = 1, tickMs = MS) {
  for (let i = 0; i < n; i += 1) {
    if (tickMs) await page.clock.runFor(tickMs);
    const buf = await page.screenshot({ type: 'jpeg', quality: 88 });
    await fs.writeFile(path.join(FRAMES, `f${String(frame).padStart(5, '0')}.jpg`), buf);
    frame += 1;
  }
}

const caption = (page, html, opacity = 1) => page.evaluate(
  ([h, o]) => {
    const c = document.getElementById('film-cap');
    if (h !== null) c.innerHTML = h;
    c.style.opacity = String(o);
  },
  [html, opacity],
);

/** Fade the caption in, hold it, fade it out, filming throughout. */
async function say(page, html, holdFrames) {
  await caption(page, html, 0);
  for (let i = 0; i < 8; i += 1) { await caption(page, null, ease((i + 1) / 8)); await shoot(page); }
  await shoot(page, holdFrames);
  for (let i = 0; i < 8; i += 1) { await caption(page, null, 1 - ease((i + 1) / 8)); await shoot(page); }
}

const ring = (page, box, opacity) => page.evaluate(
  ([b, o]) => {
    const r = document.getElementById('film-ring');
    if (b) {
      r.style.left = `${b.x - 14}px`; r.style.top = `${b.y - 12}px`;
      r.style.width = `${b.width + 28}px`; r.style.height = `${b.height + 24}px`;
    }
    r.style.opacity = String(o);
  },
  [box, opacity],
);

/** Scroll from here to there over n frames, eased, filming each one. */
async function glide(page, to, n) {
  const from = await page.evaluate(() => window.scrollY);
  for (let i = 1; i <= n; i += 1) {
    const y = from + (to - from) * ease(i / n);
    await page.evaluate((v) => { document.documentElement.scrollTop = v; }, y);
    await shoot(page);
  }
}

async function main() {
  await fs.rm(FRAMES, { recursive: true, force: true });
  await fs.mkdir(FRAMES, { recursive: true });

  const browser = await chromium.launch({ executablePath: CHROME });
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: SCALE });
  await page.clock.install();

  const index = `file://${path.join(root, 'docs', 'index.html')}`;
  const tryPage = `file://${path.join(root, 'docs', 'try.html')}`;

  // ---- 1. the thesis ------------------------------------------------------
  await page.goto(index);
  await page.evaluate(OVERLAY);
  await page.clock.runFor(400);
  await shoot(page, 10);
  await say(page,
    'Indexers, wallets and explorers all answer questions about the ledger.'
    + '<small>Most are tested against the transactions they expect.</small>', 42);
  await say(page,
    'The failure worth catching is not the crash. '
    + 'It is the <b>confident wrong number</b>.'
    + '<small>Software that raises an error tells somebody. A balance short by a fee tells nobody.</small>', 52);

  // ---- 2. the run, replayed ----------------------------------------------
  const termY = await page.evaluate(() => {
    const el = document.querySelector('#out');
    return el ? window.scrollY + el.getBoundingClientRect().top : 0;
  });
  await glide(page, Math.max(0, termY - 190), 22);
  await page.evaluate(() => {
    const b = document.querySelector('[data-act="replay"]');
    if (b) b.click();
  });
  await caption(page,
    '<b>54</b> rare but entirely valid transaction shapes, put to <b>6</b> readers.'
    + '<small>Every answer graded against the canonical decoder, not against another library.</small>', 0);
  for (let i = 0; i < 8; i += 1) { await caption(page, null, ease((i + 1) / 8)); await shoot(page); }
  await shoot(page, 86);
  for (let i = 0; i < 8; i += 1) { await caption(page, null, 1 - ease((i + 1) / 8)); await shoot(page); }

  // ---- 3. what it found ---------------------------------------------------
  const meters = await page.evaluate(() => {
    const el = document.querySelector('[data-meter="measured"]');
    if (!el) return null;
    const host = el.closest('div')?.parentElement ?? el;
    const r = host.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
  if (meters) { await ring(page, meters, 0); for (let i = 0; i < 6; i += 1) { await ring(page, null, ease((i + 1) / 6) * 0.9); await shoot(page); } }
  await say(page,
    '<i>126</i> answers agreed with the ledger. <b>1</b> did not.'
    + '<small>Five findings were raised. Four were withdrawn after checking every endpoint the reader offers.</small>', 48);
  if (meters) { for (let i = 0; i < 6; i += 1) { await ring(page, null, 0.9 * (1 - ease((i + 1) / 6))); await shoot(page); } }

  // ---- 4. grade a reader yourself ----------------------------------------
  await page.goto(tryPage);
  await page.evaluate(OVERLAY);
  await page.clock.runFor(700);
  await page.evaluate(() => {
    const el = document.querySelector('#shape');
    if (el) document.documentElement.scrollTop += el.getBoundingClientRect().top - 150;
  });
  await shoot(page, 8);
  await say(page,
    'Point it at your own reader, or answer by hand here.'
    + '<small>The same corpus, the same grading, running in this page.</small>', 24);

  const typed = '{"subaccount_id":"42"}';
  await typeInto(page, '#answer', '');
  for (let i = 1; i <= typed.length; i += 1) {
    await typeInto(page, '#answer', typed.slice(0, i));
    await shoot(page);
  }
  await shoot(page, 6);
  await press(page, '#grade');
  await shoot(page, 5);
  await say(page, 'A wrong answer is <b>wrong</b>.'
    + '<small>And a reader that does not claim to answer is not a defect. The two are never conflated.</small>', 30);

  await press(page, '#unsupported');
  await shoot(page, 4);
  await say(page, 'No surface for it is <i>not covered</i>, and is never reported as a bug.', 28);

  // ---- 5. the linter ------------------------------------------------------
  await press(page, '#lintdemo');
  await page.clock.runFor(200);
  const lintY = await page.evaluate(() => {
    const el = document.querySelector('#lint');
    return el ? window.scrollY + el.getBoundingClientRect().top : 0;
  });
  await glide(page, Math.max(0, lintY - 430), 18);
  await press(page, '#lint');
  await page.clock.runFor(900);
  await shoot(page, 6);
  await say(page,
    'A linter for the pattern behind these defects: reading a union arm without testing it.'
    + '<small>Compiled to WebAssembly. Your Go source is read inside this page and sent nowhere.</small>', 58);

  // ---- 6. the other authority --------------------------------------------
  await page.goto(index);
  await page.evaluate(OVERLAY);
  await page.clock.runFor(400);
  // The smallest element that still contains the band, so the scroll lands on
  // the band itself rather than on whatever ancestor also happens to contain
  // it. An earlier version took the first match and filmed the hero instead.
  // The band has no element of its own: the report writes it as text inside a
  // much larger block, so the smallest enclosing element is 75,000 characters
  // of page. A range around the text node itself gives the position the
  // element cannot.
  const gold = await page.evaluate(() => {
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const i = n.nodeValue.indexOf('core goldens');
      if (i === -1) continue;
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, Math.min(n.nodeValue.length, i + 12));
      const box = r.getBoundingClientRect();
      if (box.height) return { y: document.documentElement.scrollTop + box.top };
    }
    return null;
  });
  if (!gold) throw new Error('the goldens band was not found on the page');
  await glide(page, Math.max(0, gold.y - 120), 20);
  // The page restarts its replay whenever the console comes back into view, so
  // the counters were still climbing under the closing captions, which reads as
  // the run being redone rather than reported. Emulating reduced motion did not
  // stop it. Pressing skip once the scroll has landed does, and it is pressed
  // here rather than before the glide because the glide is what re-triggers it.
  await press(page, '[data-act="end"]');
  await page.clock.runFor(80);
  await shoot(page, 3);
  await say(page,
    "<b>866</b> of stellar-core's own goldens, <b>15,306</b> records, every one decoding."
    + '<small>The implementation that produced the ledger, agreeing with the decoder every answer here rests on.</small>', 50);
  await say(page,
    'The result hash is written to a contract on testnet.'
    + '<small>Reading it back needs a public address and no key. The contract refuses to overwrite a run it holds.</small>', 44);

  // ---- 7. end -------------------------------------------------------------
  await caption(page, '', 0);
  for (let i = 0; i < 12; i += 1) {
    await page.evaluate((o) => {
      document.getElementById('film-end').style.opacity = String(o);
      document.getElementById('film-cap').style.opacity = '0';
    }, ease((i + 1) / 12));
    await shoot(page);
  }
  await shoot(page, 74);

  await browser.close();
  console.log(`${frame} frames, ${(frame / FPS).toFixed(1)}s`);
}

await main();
