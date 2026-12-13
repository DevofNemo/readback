// The page where somebody measures their own reader without installing anything.
//
// Two things happen on it, and both run in the visitor's browser with no
// service behind them.
//
// The first is grading. A maintainer runs their own indexer, pastes what it
// answered for one shape, and gets the verdict the kit would have given. The
// grader is not reimplemented for the browser: src/verdict.mjs is copied into
// docs/ and imported as a module, so the page and the run share one grader and
// cannot drift apart.
//
// The second is a live run of the JavaScript subject. The corpus is static and
// the SDK has a browser build, so the same subject file that produced the
// js-sdk column of the report runs again on the visitor's machine, over the
// same frozen bytes. It is loaded only when asked for, because the SDK and the
// fixtures together are about a megabyte and nobody should pay that to read a
// page.
//
// Both halves need the truth, so the truth is published. Handing out the
// answers is safe here and would not be in the corpus: a reader that returns
// the answer because the page showed it to the person typing is a person
// fooling themselves, not a kit fooled.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STYLE, shellOpen, shellClose, panelState } from '../src/shell.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const docs = path.join(root, 'docs');

const ESCAPE = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESCAPE[c]);

const shapes = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'shapes.json'), 'utf8'));
const sources = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'sources.json'), 'utf8'));

let runState = null;
try {
  runState = panelState(JSON.parse(await fs.readFile(path.join(root, 'out', 'result.json'), 'utf8')));
} catch { runState = null; }

// What the browser needs to grade a pasted answer: the question, the keys that
// are compared, the severity a wrong answer carries, and the ledger's own
// answer. Nothing else, and in particular not the XDR, which is an order of
// magnitude larger and is fetched only by the live run.
const truth = {};
const bytes = {};
for (const shape of shapes.shapes) {
  const fx = JSON.parse(await fs.readFile(
    path.join(root, 'corpus', 'fixtures', `${shape.id}.json`), 'utf8'));
  truth[shape.id] = {
    id: shape.id,
    name: shape.name,
    group: shape.group,
    question: shape.question,
    primary: shape.primary,
    severity_if_wrong: shape.severity_if_wrong,
    where: shape.truth,
    answer: fx.truth.answer,
    evidence: fx.truth.evidence,
    gap: fx.truth.gap ?? null,
    hashes: sources.sources[shape.id] ?? [],
  };
  bytes[shape.id] = {
    transactions: fx.transactions.map((t) => ({
      hash: t.hash,
      ledger: t.ledger ?? 0,
      xdr: {
        envelope: t.xdr.envelope,
        result: t.xdr.result,
        meta: t.xdr.meta ?? '',
        fee_meta: t.xdr.fee_meta ?? '',
      },
    })),
  };
}

await fs.writeFile(path.join(docs, 'truth.json'), `${JSON.stringify(truth)}\n`);
await fs.writeFile(path.join(docs, 'fixtures.json'), `${JSON.stringify(bytes)}\n`);

// One grader, copied rather than rewritten. A second implementation in the
// page would be a second thing to be wrong, and the page's whole claim is that
// it grades the way the kit grades.
await fs.copyFile(path.join(root, 'src', 'verdict.mjs'), path.join(docs, 'verdict.mjs'));
// The same subject file that produced the js-sdk column of the report, with
// one line changed: the import specifier, which the browser cannot resolve,
// is pointed at the shim that hands back the library the page loaded. The
// rewrite is asserted rather than assumed, so that a change to how the subject
// imports the SDK stops this build instead of silently publishing a copy that
// imports nothing.
const subjectSource = await fs.readFile(
  path.join(root, 'src', 'subjects', 'js-sdk.mjs'), 'utf8');
const BARE = "from '@stellar/stellar-sdk'";
if (!subjectSource.includes(BARE)) {
  throw new Error(`build-try: the js-sdk subject no longer imports ${BARE}, so the browser `
    + 'copy cannot be produced. Fix this script rather than the subject.');
}
const subjectForBrowser = subjectSource
  .replace(BARE, "from './stellar-shim.mjs'")
  .replace('// Subject: the JavaScript SDK.', '// Subject: the JavaScript SDK.\n//\n'
    + '// Published copy, written by scripts/build-try.mjs. The only difference from\n'
    + "// src/subjects/js-sdk.mjs is the import specifier on the line below, which the\n"
    + '// browser cannot resolve and which is pointed at a shim instead. Edit the\n'
    + '// original, never this.');
await fs.writeFile(path.join(docs, 'js-sdk.mjs'), subjectForBrowser);
// The SDK's own browser build, carried here rather than loaded from a CDN, so
// the page keeps working when a CDN does not and so what runs is a version
// this repository can name.
const sdkFrom = path.join(root, 'node_modules', '@stellar', 'stellar-sdk', 'dist', 'stellar-sdk.min.js');
let sdkVersion = 'unknown';
try {
  const pkg = JSON.parse(await fs.readFile(
    path.join(root, 'node_modules', '@stellar', 'stellar-sdk', 'package.json'), 'utf8'));
  sdkVersion = pkg.version;
  await fs.copyFile(sdkFrom, path.join(docs, 'stellar-sdk.min.js'));
  // Somebody else's code, carried here, so its licence is carried with it and
  // a note says whose it is and which version. A vendored bundle with no
  // provenance is the sort of thing this project exists to complain about.
  await fs.copyFile(
    path.join(root, 'node_modules', '@stellar', 'stellar-sdk', 'LICENSE'),
    path.join(docs, 'stellar-sdk.LICENSE.txt'));
  await fs.writeFile(path.join(docs, 'stellar-sdk.VENDORED.md'),
    `# stellar-sdk.min.js is not this project's code\n\n`
    + `It is the browser build of @stellar/stellar-sdk ${pkg.version}, published by the\n`
    + `Stellar Development Foundation under the Apache License 2.0, a copy of which is\n`
    + `beside it in stellar-sdk.LICENSE.txt. It is copied here from node_modules by\n`
    + `scripts/build-try.mjs rather than loaded from a CDN, so that the try page keeps\n`
    + `working when a CDN does not and so that what runs in a visitor's browser is a\n`
    + `version this repository can name. Do not edit it: run the build.\n`);
} catch (e) {
  console.log(`could not copy the browser SDK (${e.message}); the live run will not work`);
}

const groups = [...new Set(shapes.shapes.map((s) => s.group))];
const options = groups.map((g) => {
  const inGroup = shapes.shapes.filter((s) => s.group === g);
  return `<optgroup label="${esc(g)} &middot; ${esc(shapes.groups[g])}">`
    + inGroup.map((s) => `<option value="${esc(s.id)}">${esc(s.id)}. ${esc(s.name)}</option>`).join('')
    + '</optgroup>';
}).join('\n      ');

const page = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Try it - Readback</title>
${STYLE}
<script>document.documentElement.className = 'js';</script>
${shellOpen({
  title: 'Try it',
  window: '<b>readback</b> &mdash; try it',
  meta: runState ? `corpus ${esc(runState.corpus)}` : '',
  current: 'try.html',
  state: runState,
})}
<h1>Try it here, before installing anything</h1>
<p class="pitch">
  Both of these run in this page, on your machine. Nothing is sent anywhere, and there is no
  service behind them: the corpus is static, the grader is the kit's own, and the ledger's
  answers are published alongside it.
</p>

<h2>Grade an answer your software gave</h2>
<p>
  Pick a shape, read what it asks, and paste what your indexer answered. You get the verdict
  this kit would have given it, from the same grader the report runs. This is the shortest way
  to find out whether writing an adapter is worth your afternoon.
</p>

<div class="card">
  <div class="chead">
    <p class="t"><label for="shape">Shape</label></p>
  </div>
  <div class="cbody">
    <select id="shape" class="sel">
      ${options}
    </select>
    <div id="asks" class="ask"></div>
    <label class="flab" for="answer">What your software answered</label>
    <textarea id="answer" spellcheck="false" rows="5"></textarea>
    <div class="row">
      <button class="btn" type="button" id="grade">grade it</button>
      <button class="btn" type="button" id="absent">it has no such field</button>
      <button class="btn" type="button" id="unsupported">no surface for this</button>
    </div>
    <div id="out-grade" class="graded" hidden></div>
  </div>
</div>

<h2>Run the JavaScript subject here</h2>
<p>
  This is the same subject file that produced the <code>js-sdk</code> column of the report,
  running over the same frozen bytes, in your browser. It loads the SDK's own browser build
  (version ${esc(sdkVersion)}) and the fixtures only when you ask for it, because together they
  are about a megabyte.
</p>
<p>
  What it is for: you can see that the verdicts on the report are reproducible without taking
  this project's word for it, and you can watch what a subject does before writing one.
</p>

<div class="console">
  <div class="tb">
    <span class="tt">$ readback run --subject js-sdk &mdash; in this browser, over the frozen corpus</span>
    <button class="btn" type="button" id="live">&#9654; run it here</button>
  </div>
  <div class="out" id="live-out">
    <div class="l sys"><span class="ix"></span><span class="su"></span><span class="ms">press run. the SDK and the fixtures are fetched then, and not before.</span><span class="vd"></span></div>
  </div>
</div>
<p class="figcap" id="live-note">The verdicts this produces are compared against the report's
own by <code>npm run check:browser</code>, which fails the release if the two disagree. The
browser copy of the subject differs from the original in two forced and visible ways, the import
specifier and a small stand-in for Node's Buffer, and that check is what stops either of them
quietly changing an answer.</p>

${shellClose(runState)}
<script type="module" src="try.js"></script>
</html>
`;

await fs.writeFile(path.join(docs, 'try.html'), page);
console.log(`wrote docs/try.html, docs/truth.json (${shapes.shapes.length} shapes), `
  + `docs/fixtures.json, docs/verdict.mjs, docs/js-sdk.mjs`);
