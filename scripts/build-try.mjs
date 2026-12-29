// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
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

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { ALL_PAGES, esc, head, shellOpen, shellClose, panelState } from '../src/shell.mjs';

const run = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const docs = path.join(root, 'docs');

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
    network: fx.network,
    ...(fx.ledger_header ? { ledger_header: fx.ledger_header } : {}),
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

/**
 * The licence of every package inside the SDK bundle, in one file beside it.
 *
 * MIT and BSD ask for their notice to travel with copies, and the minified
 * bundle leaves most of them out. The list comes from the bundle's own source
 * map, so a package a new version adds is named without anybody remembering to.
 */
async function bundledLicences() {
  const { sources } = JSON.parse(await fs.readFile(`${sdkFrom}.map`, 'utf8'));
  const found = new Map();
  for (const source of sources) {
    const at = source.match(/\.pnpm\/[^/]+\/node_modules\/((?:@[^/]+\/)?[^/]+)\//);
    if (at) found.set(at[1], source.match(/\.pnpm\/@?[^@/]+@([^_/]+)/)?.[1]);
  }
  if (!found.size) throw new Error('the bundle source map names no packages');

  const parts = [`Third-party code inside stellar-sdk.min.js\n\n`
    + `The bundle is the browser build of @stellar/stellar-sdk, whose own licence is in\n`
    + `stellar-sdk.LICENSE.txt. It also contains the ${found.size} packages below, each under the\n`
    + `licence printed with it. Written by scripts/build-try.mjs from the bundle's\n`
    + `source map and the licence file each package ships.\n`];
  for (const [name, version] of [...found].sort()) {
    const dir = path.join(root, 'node_modules', name);
    const file = (await fs.readdir(dir)).find((f) => /^licen[cs]e/i.test(f));
    if (!file) throw new Error(`${name} is in the bundle and ships no licence file`);
    const { license } = JSON.parse(await fs.readFile(path.join(dir, 'package.json'), 'utf8'));
    // Quotes and the copyright sign in ASCII, like every file here.
    const text = (await fs.readFile(path.join(dir, file), 'utf8')).trim()
      .replaceAll('\r\n', '\n').replace(/[\u201c\u201d]/g, '"').replace(/\u00a9/g, '(c)');
    parts.push(`${'='.repeat(78)}\n${name} ${version} (${license})\n${'='.repeat(78)}\n\n${text}\n`);
  }
  return { count: found.size, text: parts.join('\n') };
}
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
  const others = await bundledLicences();
  await fs.writeFile(path.join(docs, 'stellar-sdk.THIRD-PARTY.txt'), others.text);
  await fs.writeFile(path.join(docs, 'stellar-sdk.VENDORED.md'),
    `# stellar-sdk.min.js is not this project's code\n\n`
    + `It is the browser build of @stellar/stellar-sdk ${pkg.version}, published by the\n`
    + `Stellar Development Foundation under the Apache License 2.0, a copy of which is\n`
    + `beside it in stellar-sdk.LICENSE.txt. It also contains code from ${others.count} other packages,\n`
    + `whose licences are in stellar-sdk.THIRD-PARTY.txt. It is copied here from node_modules by\n`
    + `scripts/build-try.mjs rather than loaded from a CDN, so that the try page keeps\n`
    + `working when a CDN does not and so that what runs in a visitor's browser is a\n`
    + `version this repository can name. Do not edit it: run the build.\n`);
} catch (e) {
  console.log(`could not copy the browser SDK (${e.message}); the live run will not work`);
}

// The linter, compiled for the browser. Built here when Go is installed and
// left alone when it is not: the built file is committed, because the pages
// are served straight out of this directory and a visitor cannot run a
// toolchain. Anyone changing the checks runs this script to rebuild it, and
// the comparison in scripts/check-browser.mjs is what notices if they forget.
let lintVersion = null;
try {
  const { stdout } = await run('go', ['version']);
  lintVersion = stdout.trim();
  // -trimpath and an empty -buildid make this byte-reproducible. Without them
  // Go embeds the build path and a build id, so every docs build produced a
  // different 4 MB binary: `npm run release` left a dirty tree, and each
  // release wrote a 4 MB diff into the history for a file whose behaviour had
  // not changed. Two builds of the same source now produce the same bytes,
  // which also means a reviewer can rebuild the published WASM and compare.
  //
  // -buildvcs=false, because neither of those two flags suppresses Go's VCS
  // stamp. The published binary recorded `vcs.modified=true` at a commit that
  // is not in the history, so a reviewer who rebuilt it got different bytes and
  // the reproducibility claim above could not actually be exercised by anyone.
  // The generated code was identical; only the stamp differed. Without the
  // stamp the output depends on the source and nothing else.
  await run('go', ['build', '-trimpath', '-buildvcs=false', '-ldflags=-buildid=',
    '-o', path.join(docs, 'readback-lint.wasm'), '.'], {
    cwd: path.join(root, 'linter'),
    env: { ...process.env, GOOS: 'js', GOARCH: 'wasm' },
  });
  const goroot = (await run('go', ['env', 'GOROOT'])).stdout.trim();
  await fs.copyFile(path.join(goroot, 'lib', 'wasm', 'wasm_exec.js'),
    path.join(docs, 'wasm_exec.js'));
  await fs.copyFile(path.join(goroot, 'LICENSE'), path.join(docs, 'wasm_exec.LICENSE.txt'));
  await fs.writeFile(path.join(docs, 'readback-lint.VENDORED.md'),
    `# readback-lint.wasm is built, not written\n\n`
    + `It is linter/ compiled with GOOS=js GOARCH=wasm by scripts/build-try.mjs, so that\n`
    + `Go source dropped on the try page is read in the visitor's browser and never\n`
    + `leaves it. Rebuild it by running that script with Go installed; do not edit it.\n\n`
    + `wasm_exec.js beside it is part of the Go distribution (${lintVersion}), published\n`
    + `by the Go authors under the BSD 3-clause licence in wasm_exec.LICENSE.txt. It is\n`
    + `the runtime shim every Go WebAssembly build needs, and is copied from GOROOT\n`
    + `rather than written here.\n`);
  const size = (await fs.stat(path.join(docs, 'readback-lint.wasm'))).size;
  console.log(`built docs/readback-lint.wasm (${(size / 1024 / 1024).toFixed(1)} MB) with ${lintVersion}`);
} catch (e) {
  console.log(`did not rebuild the linter for the browser (${e.message.split('\n')[0]}); `
    + 'the committed build is still served');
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
${head({
  title: 'Try it - Readback',
  description: ALL_PAGES.find((p) => p.href === 'try.html')?.description ?? '',
  href: 'try.html',
})}
${shellOpen({
  title: 'Try it',
  window: '<b>readback</b> &middot; try it',
  meta: runState ? `corpus ${esc(runState.corpus)}` : '',
  current: 'try.html',
  state: runState,
})}
<h1>Try it here, before installing anything</h1>
<p class="pitch">
  All three tools run in this page, on your machine. Nothing is sent anywhere, and there is no
  service behind them: the corpus is static, the grader is the kit's own, and the ledger's
  answers are published alongside it.
</p>

<noscript>
  <p class="pitch nojs">
    Everything on this page runs in the browser, so with scripts off the three tools below
    are inert. The report, the corpus shape by shape, and every figure behind them are
    plain pages and need nothing: <a href="index.html">the report</a> and
    <a href="corpus.html">the corpus</a>. To run the kit instead of this page,
    <code>npm ci</code> then <code>npm run run</code>.
  </p>
</noscript>

<h2 id="grade-an-answer">Grade an answer your software gave</h2>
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
    <textarea id="answer" spellcheck="false" autocapitalize="off" autocorrect="off" rows="5"></textarea>
    <div class="row">
      <button class="btn" type="button" id="grade">grade it</button>
      <button class="btn" type="button" id="absent">it has no such field</button>
      <button class="btn" type="button" id="unsupported">no surface for this</button>
    </div>
    <div id="out-grade" class="graded" hidden></div>
  </div>
</div>
<p id="say" role="status" class="visually-hidden"></p>

<h2 id="run-it-here">Run the JavaScript subject here</h2>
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
    <span class="tt">$ readback run --subject js-sdk &middot; in this browser, over the frozen corpus</span>
    <button class="btn" type="button" id="live">&#9654; run it here</button>
  </div>
  <div class="out" id="live-out" role="log" aria-live="off" aria-label="the JavaScript subject, running here">
    <div class="l sys"><span class="ix"></span><span class="su"></span><span class="ms">press run. the SDK and the fixtures are fetched then, and not before.</span><span class="vd"></span></div>
  </div>
</div>
<p class="figcap" id="live-note">The verdicts this produces are compared against the report's
own by <code>npm run check:browser</code>, which fails the release if the two disagree. The
browser copy of the subject differs from the original in two forced and visible ways, the import
specifier and a small stand-in for Node's Buffer, and that check is what stops either of them
quietly changing an answer.</p>

<h2 id="lint-go-source">Lint Go source here, without it leaving your machine</h2>
<p>
  The linter looks for the three ingestion mistakes the request for proposals names: an XDR
  union arm read without testing the discriminant, a walk over a structure whose depth the
  sender chose and nothing bounds, and a list of who took part built from who was asked rather
  than from whose balance moved. Drop a Go file on it and read what it says.
</p>
<p>
  It is the same checks compiled to WebAssembly, so your code is read inside this page. There
  is no upload and nothing to install, and <b>a finding is a question rather than a verdict</b>:
  each one carries what it would take to be sure, because this tool reads one function at a time
  with no type information and cannot know that a program is wrong.
</p>

<div class="card">
  <div class="chead">
    <p class="t">Your Go source</p>
    <p class="d">nothing is sent anywhere; the file is read in this page</p>
  </div>
  <div class="cbody">
    <div class="drop" id="drop">
      <input type="file" id="gofile" accept=".go" multiple hidden
    aria-label="Go source files to lint in this browser">
      <button class="btn" type="button" id="pick">choose .go files</button>
      <span class="dhint"><span class="drag">or drag them here, </span>or paste below</span>
    </div>
    <label class="flab" for="gosrc">Go source</label>
    <textarea id="gosrc" spellcheck="false" autocapitalize="off" autocorrect="off" rows="8" placeholder="package main&#10;&#10;func participantsOf(tx Envelope) []string { ... }"></textarea>
    <div class="row">
      <button class="btn" type="button" id="lint">lint it</button>
      <button class="btn" type="button" id="lintdemo">use an example</button>
    </div>
    <div id="out-lint" class="graded" hidden></div>
  </div>
</div>

${shellClose(runState && { ...runState, label: 'the published run' })}
<script type="module" src="try.js"></script>
</html>
`;

await fs.writeFile(path.join(docs, 'try.html'), page);
console.log(`wrote docs/try.html, docs/truth.json (${shapes.shapes.length} shapes), `
  + `docs/fixtures.json, docs/verdict.mjs, docs/js-sdk.mjs`);
