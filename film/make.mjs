// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Films the published site into a two minute piece, at 25 frames a second.
//
// Nothing here is a mockup. Every frame is the real page, served from docs/,
// driven by real clicks and typing, with its own replay animation stepped by a
// fake clock so the result is frame-accurate rather than whatever the machine
// managed that second.
//
// Run: node film/make.mjs   (needs playwright and ffmpeg)

import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FRAMES = path.join(root, 'film', 'frames');
const CHROME = process.env.READBACK_CHROME
  ?? '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome';

// How much longer than the first cut each caption stays, so it can be read twice.
const HOLD = 1.35;
const FPS = 25;
const MS = 1000 / FPS;
// The page is filmed at a smaller viewport and scaled up, because at full
// desktop width the site's text is unreadable in a video. 1200x675 at 1.6
// comes out at 1920x1080 with everything half again as large.
const W = 1200;
const H = 675;
const SCALE = 1.6;

let frame = 0;
const MARKS = [];
const mark = (name) => MARKS.push({ name, frame });
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2);

const read = async (p) => JSON.parse(await fs.readFile(path.join(root, p), 'utf8'));

/** try.html loads a module and fetches JSON, and a browser refuses both over file://. */
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png' };
async function serveDocs() {
  const docs = path.join(root, 'docs');
  const server = http.createServer(async (req, res) => {
    const file = path.join(docs, path.normalize(decodeURIComponent(req.url.split('?')[0])));
    try {
      const body = await fs.readFile(file);
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
      res.end(body);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

/** Wait in real time, with the page's clock still stopped, for something the page loads. */
async function until(page, what, fn) {
  for (let i = 0; i < 200; i += 1) {
    if (await page.evaluate(fn)) return;
    await new Promise((ok) => { setTimeout(ok, 50); });
  }
  throw new Error(`never happened: ${what}`);
}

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
    /* The caption normally sits at the bottom. When the beat points at
       something low on the page, it goes to the top instead: a ring drawn
       around a panel the caption is covering points at nothing. The sidebar
       grew taller when the readers gained their from-frozen-bytes labels, and
       the coverage meters moved down behind the band. */
    #film-cap.top{top:0;bottom:auto;padding:46px 64px 120px;
      background:linear-gradient(to bottom,#08090b 0%,rgba(8,9,11,.985) 58%,rgba(8,9,11,.93) 78%,rgba(8,9,11,0) 100%)}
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


/**
 * Where a phrase sits on the page.
 *
 * Several of the bands this films have no element of their own: the report
 * writes them as text inside a much larger block, so the smallest enclosing
 * element is most of the page. A range around the text node itself gives the
 * position the element cannot.
 */
const textY = (page, phrase) => page.evaluate((needle) => {
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const i = n.nodeValue.indexOf(needle);
    if (i === -1) continue;
    const r = document.createRange();
    r.setStart(n, i);
    r.setEnd(n, Math.min(n.nodeValue.length, i + needle.length));
    const box = r.getBoundingClientRect();
    if (box.height) return document.documentElement.scrollTop + box.top;
  }
  throw new Error('not on the page: ' + needle);
}, phrase);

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
/** Put the caption at the top of the frame, or back at the bottom. */
const capAt = (page, where) => page.evaluate(
  (w) => { document.getElementById('film-cap').classList.toggle('top', w === 'top'); },
  where,
);

async function say(page, html, holdFrames, where = 'bottom') {
  await capAt(page, where);
  await caption(page, html, 0);
  for (let i = 0; i < 8; i += 1) { await caption(page, null, ease((i + 1) / 8)); await shoot(page); }
  await shoot(page, Math.round(holdFrames * HOLD));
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
  // install() alone leaves the clock running in real time beside runFor().
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 60_000));

  const { server, base } = await serveDocs();
  const index = `${base}/index.html`;
  const tryPage = `${base}/try.html`;
  const { tally } = await read('docs/result.json');
  const { arms } = await read('corpus/goldens.json');
  const gapNames = arms.only_goldens.length;
  const ownNames = arms.only_corpus.length;
  const linter = await fs.readFile(path.join(root, 'docs', 'linter.md'), 'utf8');
  const runs = [...linter.matchAll(/^\| (?:First|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth|Ninth|Tenth) \| (\d+) \|/gm)].map((m) => m[1]);
  const corrections = /corrected (\w+) times/.exec(linter)[1];

  // ---- 1. the problem ----------------------------------------------------
  mark('1');
  await page.goto(index);
  await page.evaluate(OVERLAY);
  await page.clock.runFor(400);
  await shoot(page, 14);
  await say(page,
    'Indexers, wallets, explorers and accounting systems all answer questions'
    + ' about the ledger.'
    + '<small>Most of them are tested against the transactions they expect.</small>', 68);
  await say(page,
    'The failure worth catching is not the crash. '
    + 'It is the <b>confident wrong number</b>.'
    + '<small>Software that raises an error tells somebody.</small>', 74);
  await say(page,
    'A balance short by the amount of a fee. An asset conflated with another of'
    + ' the same code.'
    + '<small>Nobody is told, and the error travels downstream into reports and reconciliations.</small>', 80);

  // ---- 2. the run ---------------------------------------------------------
  mark('2');
  const termY = await page.evaluate(() => {
    const el = document.querySelector('#out');
    return el ? window.scrollY + el.getBoundingClientRect().top : 0;
  });
  await glide(page, Math.max(0, termY - 190), 26);
  mark('click:replay');
  await press(page, '[data-act="replay"]');
  // A beat of just watching it run, before anything is said over it.
  await shoot(page, 84);
  await say(page,
    '<b>54</b> rare but entirely valid transaction shapes, put to <b>6</b> readers.'
    + '<small>Each carries one question, and the answer the ledger itself recorded.</small>', 82);
  await say(page,
    'Every answer is graded against the canonical decoder.'
    + '<small>Never against another library, which could share the same misreading.</small>', 74);

  const meters = await page.evaluate(() => {
    const el = document.querySelector('[data-meter="measured"]');
    if (!el) return null;
    const host = el.closest('div')?.parentElement ?? el;
    const r = host.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
  mark('ring:on');
  if (meters) { await ring(page, meters, 0); for (let i = 0; i < 7; i += 1) { await ring(page, null, ease((i + 1) / 7) * 0.9); await shoot(page); } }
  // Both of these are said while the coverage meters are ringed, so the
  // caption moves out of their way.
  await say(page,
    `<i>${tally.handled}</i> answers agreed with the ledger. <b>${tally.wrong}</b> did not.`
    + `<small>The other ${tally.undefined} cells are not covered yet, and are never counted as agreement.</small>`, 66, 'top');
  await say(page,
    'Five findings were raised here. <b>All five were withdrawn.</b>'
    + '<small>Each was checked again and did not survive. The record of why is published.</small>',
    84, 'top');
  if (meters) { for (let i = 0; i < 7; i += 1) { await ring(page, null, 0.9 * (1 - ease((i + 1) / 7))); await shoot(page); } }

  await shoot(page, 16);

  // ---- 3. defects in real software, reproduced ---------------------------
  mark('3');
  const regY = await textY(page, 'reproduces stellar/wallet-backend');
  await glide(page, Math.max(0, regY - 210), 24);
  await say(page,
    'Two defects in a real indexer, reproduced on the commit <b>before</b> their fix.'
    + '<small>wallet-backend #716 and #729 through shape D7, #731 through shape G6.</small>', 88);
  await say(page,
    'The same adapter is built against both revisions and fed the same bytes.'
    + '<small>So the defect is <i>shown</i> rather than described, and passes on the fix itself.</small>', 84);

  await shoot(page, 16);

  // ---- 4. two authorities on the bytes -----------------------------------
  mark('4');
  const rtY = await textY(page, 'bytes round-tripped');
  await glide(page, Math.max(0, rtY - 150), 24);
  await press(page, '[data-act="end"]');
  await say(page,
    '<b>240</b> stored blobs, through two independent decoders, byte for byte.'
    + '<small>Rust and Go, strictly: trailing bytes and unknown arms refused rather than skipped.</small>', 82);

  const goldY = await textY(page, 'core goldens');
  await glide(page, Math.max(0, goldY - 120), 20);
  await press(page, '[data-act="end"]');
  await shoot(page, 3);
  await say(page,
    "<b>866</b> of stellar-core's own test files. <b>15,306</b> records. Every one decoding."
    + '<small>The decoder every expected answer rests on reads what stellar-core wrote.</small>', 88);
  await say(page,
    `<b>${gapNames}</b> parts of the schema their tests reach and this corpus does not.`
    + `<small>And <i>${ownNames}</i> it reaches that theirs do not. The whole list is published.</small>`, 84);

  // ---- 5. grade a reader yourself ----------------------------------------
  mark('5');
  await page.goto(tryPage);
  await page.evaluate(OVERLAY);
  await until(page, 'the first shape', () => document.querySelector('#asks')?.textContent.trim());
  await page.clock.runFor(700);
  await page.evaluate(() => {
    const el = document.querySelector('#shape');
    if (el) document.documentElement.scrollTop += el.getBoundingClientRect().top - 40;
  });
  await shoot(page, 10);
  await say(page,
    'Point it at your own reader, or answer by hand here.'
    + '<small>The same corpus and the same grading, running in this page.</small>', 56);

  mark('type:start');
  const typed = '{"subaccount_id":"42"}';
  await typeInto(page, '#answer', '');
  for (let i = 1; i <= typed.length; i += 1) {
    await typeInto(page, '#answer', typed.slice(0, i));
    await shoot(page, 2);
  }
  mark('type:end');
  await shoot(page, 8);
  mark('click:grade');
  await press(page, '#grade');
  await until(page, 'a verdict', () => /wrong/.test(document.querySelector('#out-grade')?.textContent ?? ''));
  await shoot(page, 6);
  await say(page, 'A wrong answer is <b>wrong</b>.', 58, 'top');
  mark('click:unsupported');
  await press(page, '#unsupported');
  await shoot(page, 6);
  await say(page,
    'A reader with no surface for a question is <i>not covered</i>, and is never a defect.'
    + '<small>A kit that conflates the two floods maintainers with noise.</small>', 82, 'top');

  await shoot(page, 14);

  // ---- 6. the linter ------------------------------------------------------
  mark('6');
  await press(page, '#lintdemo');
  await until(page, 'the example', () => document.querySelector('#gosrc').value.length > 0);
  await page.clock.runFor(200);
  const lintY = await page.evaluate(() => {
    const el = document.querySelector('#lint');
    return el ? window.scrollY + el.getBoundingClientRect().top : 0;
  });
  await glide(page, Math.max(0, lintY - 270), 20);
  mark('click:lint');
  await press(page, '#lint');
  await until(page, 'a lint result', () => /to look at/.test(document.querySelector('#out-lint').textContent));
  await page.clock.runFor(900);
  await shoot(page, 8);
  await say(page,
    'A linter for the pattern behind these defects: reading a field without checking which kind of record it is.'
    + '<small>Compiled to WebAssembly. Your Go source is read inside this page and sent nowhere.</small>', 84, 'top');
  await say(page,
    `<b>${runs[0]}</b> findings on its first run over a real indexer. <i>${runs.at(-1)}</i> now, after ${corrections} corrections.`
    + '<small>Most of what it first reported was correct code whose guard it could not see. Each correction is written down.</small>', 88, 'top');

  await shoot(page, 14);

  // ---- 7. on the ledger ---------------------------------------------------
  mark('7');
  await page.goto(index);
  await page.evaluate(OVERLAY);
  await page.clock.runFor(300);
  const attY = await textY(page, 'result hash existed at');
  await glide(page, Math.max(0, attY - 190), 22);
  await press(page, '[data-act="end"]');
  await shoot(page, 3);
  await say(page,
    'The result hash of this run is written to a contract on testnet.'
    + '<small>Reading it back needs a public address and no key. The contract refuses to overwrite a run it holds.</small>', 84);
  await say(page,
    'What that establishes is narrow, and the page says so.'
    + '<small>A wrong measurement recorded on a ledger is a wrong measurement with a timestamp.</small>', 78);

  // ---- 8. end -------------------------------------------------------------
  mark('8');
  await caption(page, '', 0);
  for (let i = 0; i < 14; i += 1) {
    await page.evaluate((o) => {
      document.getElementById('film-end').style.opacity = String(o);
      document.getElementById('film-cap').style.opacity = '0';
    }, ease((i + 1) / 14));
    await shoot(page);
  }
  await shoot(page, 86);

  await browser.close();
  server.close();
  console.log(`${frame} frames, ${(frame / FPS).toFixed(1)}s`);
  await fs.writeFile(path.join(root, 'film', 'marks.json'),
    JSON.stringify({ fps: FPS, frames: frame, marks: MARKS }, null, 2));
}

await main();
