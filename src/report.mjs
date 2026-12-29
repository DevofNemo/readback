// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The report pages, generated from a run rather than written by hand.
//
// Every figure on them comes out of result.json or out of the file a
// measurement wrote, and every verdict carries the transaction hash it was
// measured from, so that a reader who distrusts the page can go and check the
// ledger instead.
//
// buildReport makes the home page. buildPages makes the three pages it links
// to for the detail: limits, withdrawn findings and evidence.

import {
  ALL_PAGES, REPO, esc, head, shellOpen, shellClose, panelState,
} from './shell.mjs';

const VERDICT_LABEL = {
  handled: 'handled',
  crashed: 'crashed',
  wrong: 'wrong',
  undefined: 'not covered',
  unmeasured: 'not measured',
};

/**
 * Why a cell holds no verdict. Three different claims about a reader, so they
 * are marked apart: only the last says anything about what it can do.
 */
const NOT_COVERED = {
  gap: {
    mark: '&ndash;',
    klass: '',
    says: 'not asked',
    means: 'this kit does not put the question to that reader in full',
  },
  raw: {
    mark: 'raw',
    klass: ' raw',
    says: 'raw XDR only',
    means: 'the reader hands over the bytes that hold the answer and does not decode them',
  },
  none: {
    mark: 'n/a',
    klass: ' none',
    says: 'no surface',
    means: 'the reader offers nothing that answers the question',
  },
};

const notCoveredKind = (c) => (c.adapter_scope ? 'gap' : (c.served_elsewhere ? 'raw' : 'none'));

/** How many cells were not covered, for each of the three reasons. */
function notCovered(result) {
  const count = { gap: 0, raw: 0, none: 0 };
  for (const c of result.cells) {
    if (c.verdict === 'undefined') count[notCoveredKind(c)] += 1;
  }
  return count;
}

// Small numbers are spelled out in prose, so a figure read from a file is too.
const spell = (n) => ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven',
  'eight', 'nine', 'ten', 'eleven', 'twelve'][n] ?? String(n);

// Reasons, gaps and limits are written as clauses. This is how one reads where
// it opens a paragraph.
const opening = (text) => text.charAt(0).toUpperCase() + text.slice(1);

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Text from a data file, with its backticks set as code. */
const prose = (text) => esc(text).replace(/`([^`]+)`/g, '<code>$1</code>');

// A time to the minute and never an age: these pages are static, and "7 days
// ago" is false from the next day on.
const stamp = (iso) => `${esc(String(iso).slice(0, 16).replace('T', ' '))}Z`;

const shapeLink = (id) => `<a href="corpus.html#${esc(id)}">${esc(id)}</a>`;

/**
 * A transaction hash, linked to the network's own Horizon record of it rather
 * than to a third-party explorer.
 */
function hashLink(hash, network = 'testnet') {
  const base = network === 'public' || network === 'mainnet'
    ? 'https://horizon.stellar.org'
    : 'https://horizon-testnet.stellar.org';
  return `<a class="hash tx" href="${base}/transactions/${esc(hash)}"
    rel="noreferrer noopener" target="_blank"
    title="open this transaction's record on ${esc(network)} Horizon">${esc(hash)}</a>`;
}

/** Refuse to build, naming the file at fault, rather than publish a claim nobody measured. */
function refuse(message) {
  const e = new Error(message);
  e.reportFault = true;
  throw e;
}

/** What has to hold before any page is built. */
function checkInputs(result, corpus, sightings, crosscheck) {
  const needs = (doc, name, keys) => {
    if (doc === null || doc === undefined) return;
    const missing = keys.filter((k) => !Array.isArray(doc?.[k]));
    if (typeof doc !== 'object' || Array.isArray(doc) || missing.length) {
      refuse(`${name} ${missing.length && typeof doc === 'object' && !Array.isArray(doc)
        ? `carries no ${missing.join(' and no ')}` : 'is not a document'}, so the page cannot be `
        + 'built from it; re-run the measurement that writes it');
    }
  };
  needs(sightings, 'out/sightings.json', ['builds', 'sightings']);
  needs(crosscheck, 'crosscheck/result.json', ['cases']);

  // A wrong cell is an accusation, and SECURITY.md promises it reaches the
  // maintainers before it reaches this page. This is what enforces the order.
  const undisclosed = (result.cells ?? [])
    .filter((c) => c.verdict === 'wrong' && !c.adapter_fault)
    .filter((c) => {
      const status = corpus.disclosures?.[`${c.shape}/${c.subject}`]?.status;
      return !status || status === 'none';
    });
  if (undisclosed.length) {
    refuse('this run grades '
      + `${undisclosed.length === 1 ? 'a cell' : `${undisclosed.length} cells`} wrong with `
      + 'nothing in corpus/disclosures.json to say the maintainers have been told: '
      + `${undisclosed.map((c) => `${c.shape}/${c.subject}`).join(', ')}. `
      + 'SECURITY.md promises a report before publication. Report it and record the status, or '
      + 'withdraw the finding, before the page is built.');
  }

  // A lost file must not turn into the claim that nothing was withdrawn or that
  // the kit has no limits. The register of findings says what has to be there.
  const listed = new Set((corpus.withdrawn ?? []).map((w) => w.id));
  const lost = Object.values(corpus.findingIds ?? {})
    .filter((f) => f.status === 'withdrawn' && !listed.has(f.id)).map((f) => f.id);
  if (lost.length) {
    refuse(`corpus/findings.json says ${lost.sort().join(', ')} ${lost.length === 1 ? 'was' : 'were'} `
      + 'withdrawn and corpus/withdrawn.json does not hold '
      + `${lost.length === 1 ? 'it' : 'them'}, so the page would hide a retraction`);
  }
  if (!corpus.limits?.length) {
    refuse('corpus/limits.json records no limits, so the page would claim to have none');
  }
  if (!corpus.provenance?.transactions) {
    refuse('corpus/sources.json names no transactions, so the page cannot say where the corpus '
      + 'came from');
  }
  if (corpus.linterRuns !== undefined && corpus.linterRuns < 1) {
    refuse('linter/MEASURED.md holds no correction table, so the page cannot say how many times '
      + 'the linter was corrected; re-check that file');
  }
}

/** Wrap a page's content in the shell every published page shares. */
function document({ href, title, heading, window: win, result, body }) {
  const page = ALL_PAGES.find((p) => p.href === href);
  return `<!doctype html>
<html lang="en">
${head({ title, description: page?.description ?? '', href })}
${shellOpen({
    title,
    window: win,
    meta: `corpus ${esc(result.corpus_version)}`,
    current: href,
    state: panelState(result),
  })}
<h1>${heading}</h1>
${body}
${shellClose(panelState(result))}
</html>
`;
}

/** The answer to "what did this run find", for whatever it found. */
function outcome(result) {
  const t = result.tally;
  const kitFaults = result.cells.filter((c) => c.adapter_fault).length;
  const wrong = result.cells.filter((c) => c.verdict === 'wrong' && !c.adapter_fault);
  const crashed = result.cells.filter((c) => c.verdict === 'crashed' && !c.adapter_fault);
  const readers = result.subjects.length;
  const by = notCovered(result);

  const said = [`We put <b>${plural(new Set(result.cells.map((c) => c.shape)).size, 'shape')}</b> to `
    + `<b>${plural(readers, 'reader')}</b>.`];
  if (!wrong.length && !crashed.length) {
    said.push(t.handled
      ? `<b>${Number(t.handled)}</b> answers were graded and all of them agreed with the ledger.`
      : 'No answer could be graded in this run.');
  } else {
    const at = new Set([...wrong, ...crashed].map((c) => c.subject));
    said.push(`<b>${plural(t.handled, 'answer')}</b> agreed with the ledger, <b>${wrong.length}</b> `
      + `did not, and <b>${plural(crashed.length, 'question')}</b> made a reader stop with an error. `
      + `${opening(spell(readers - at.size))} of the ${spell(readers)} readers did neither.`);
  }
  if (kitFaults) {
    said.push(`${plural(kitFaults, 'cell')} failed inside this kit and `
      + `${kitFaults === 1 ? 'says' : 'say'} nothing about a reader.`);
  }
  if (t.unmeasured) {
    said.push(`${plural(t.unmeasured, 'question')} could not be put to a live service.`);
  }
  if (t.undefined) {
    said.push(`The other ${Number(t.undefined)} combinations are not covered: ${by.gap} this kit does not `
      + `ask yet, ${by.raw} where the reader serves the answer only as raw XDR, and ${by.none} it `
      + 'has no surface for.');
  }
  return `<p class="result${wrong.length || crashed.length ? ' bad' : ''}">${said.join(' ')}</p>`;
}

/** The recorded run as console lines, so the replay can show nothing the matrix does not. */
function runLog(result) {
  const short = (s, n = 76) => {
    const one = String(s ?? '').replace(/\s+/g, ' ').trim();
    return one.length > n ? `${one.slice(0, n - 1)}\u2026` : one;
  };
  return result.cells
    .filter((c) => c.verdict !== 'undefined')
    .map((c) => {
      const ev = String(c.evidence ?? '').slice(0, 12);
      let said = c.detail ?? c.verdict;
      if (c.verdict === 'handled') said = summarise(c.shape, c.actual);
      else if (c.verdict === 'wrong') said = c.detail ?? 'does not match the ledger';
      return {
        u: c.subject,
        v: c.verdict,
        q: c.source === 'live'
          ? `GET /transactions/${ev}\u2026`
          : `decode ${c.shape} \u00b7 ${ev}\u2026`,
        a: short(said),
        k: `${c.shape}-${c.subject}`,
        // The kit's own fault is not a measurement of the reader, so the replay
        // leaves it out of its count the way runner.isMeasurement does.
        ...(c.adapter_fault ? { f: 1 } : {}),
      };
    });
}

function consoleHtml(result, entries) {
  const TONE = { handled: 'ok', wrong: 'no', crashed: 'hi', unmeasured: 'hi' };
  const SAID = { handled: 'ok', wrong: 'WRONG', crashed: 'crash', unmeasured: 'skipped' };
  const t = result.tally;
  const line = (e, i) => `<div class="l req"><span class="ix">${String(i + 1).padStart(3, '0')}</span>`
    + `<span class="su">${esc(e.u)}</span><span class="ms">&rarr; ${esc(e.q)}</span>`
    + '<span class="vd"></span></div>'
    + `<div class="l res ${TONE[e.v] ?? ''}"><span class="ix"></span><span class="su"></span>`
    + `<span class="ms">&larr; ${esc(e.a)}</span>`
    + `<span class="vd">${esc(SAID[e.v] ?? e.v)}</span></div>`;
  const sys = (text, cls = '') => `<div class="l sys${cls}"><span class="ix"></span>`
    + `<span class="su"></span><span class="ms">${text}</span><span class="vd"></span></div>`;
  const elapsed = ((new Date(result.finished) - new Date(result.started)) / 1000).toFixed(3);

  return `<div class="console">
  <div class="tb">
    <span class="tt">$ readback run &middot; replaying the run of ${esc(panelState(result).started)}, nothing is fetched now</span>
    <button class="btn" type="button" data-act="replay">&#9654; replay</button>
    <button class="btn" type="button" data-act="end">skip</button>
  </div>
  <div class="out" id="out" role="log" aria-label="the recorded run, replayed" aria-live="off">
${entries.map(line).join('\n')}
${sys(`${Number(result.shape_count)} shapes &times; ${result.subjects.length} subjects &middot; `
    + `${entries.filter((e) => e.v !== 'unmeasured').length} measured in ${elapsed}s`)}${
  sys(`handled ${Number(t.handled)} &middot; wrong ${Number(t.wrong)} &middot; crashed ${Number(t.crashed)} &middot; `
    + `not covered ${Number(t.undefined)}`, ' done')}${sys(`result ${esc(result.result_hash)}`)}
  </div>
</div>`;
}

function matrixCell(c, shape, subject) {
  const id = `v-${esc(shape.id)}-${esc(subject.id)}`;
  if (c?.adapter_fault) {
    return `<button class="v unmeasured why" type="button" id="${id}" data-why="${
      esc(`a fault in this kit, not in the reader: ${c.detail ?? 'no detail was recorded'}`)}"`
      + '>kit fault</button>';
  }
  const verdict = c?.verdict ?? 'undefined';
  if (verdict !== 'undefined') {
    return `<span class="v ${esc(verdict)}" id="${id}">${esc(VERDICT_LABEL[verdict])}</span>`;
  }
  const kind = NOT_COVERED[c ? notCoveredKind(c) : 'gap'];
  const why = `${kind.says}: ${c?.detail ?? kind.means}`;
  return `<button class="v undefined${kind.klass} why" type="button" id="${id}" data-why="${esc(why)}">`
    + `<span aria-hidden="true">${kind.mark}</span>`
    + `<span class="visually-hidden">${esc(kind.says)}</span></button>`;
}

function matrix(result, corpus) {
  const { subjects } = result;
  const cells = new Map(result.cells.map((c) => [`${c.shape}/${c.subject}`, c]));
  const shapes = corpus.shapes.filter((s) => result.cells.some((c) => c.shape === s.id));
  const t = result.tally;
  const by = notCovered(result);
  const mark = (k) => `<span class="v undefined${NOT_COVERED[k].klass}">${NOT_COVERED[k].mark}</span>`;

  const rows = [...new Set(shapes.map((s) => s.group))].map((g) => {
    const inGroup = shapes.filter((s) => s.group === g).map((s) => {
      const partial = corpus.fixtures[s.id]?.truth?.gap
        ? ` <a class="hash" href="limits.html#partial-${esc(s.id)}">partial</a>` : '';
      return `    <tr><th scope="row" class="sid">${shapeLink(s.id)}</th>`
        + `<td class="sname">${esc(s.name)}${partial}</td>${
          subjects.map((sub) => `<td>${matrixCell(cells.get(`${s.id}/${sub.id}`), s, sub)}</td>`).join('')}</tr>`;
    }).join('\n');
    return `    <tr class="grp"><td colspan="${2 + subjects.length}">${esc(g)} &middot; ${
      esc(corpus.groups[g])}</td></tr>\n${inGroup}`;
  }).join('\n');

  return `<h2 id="matrix">Conformance matrix</h2>
${(result.subjects_skipped ?? []).length === 0 ? '' : `<p class="small">
  Left out of this run: ${result.subjects_skipped.map((s) => `<code>${esc(s.id)}</code> (${esc(s.reason)})`).join(', ')}.
</p>`}
<div class="legend">
  <span><span class="v handled">handled</span> agrees with the ledger</span>
  <span><span class="v wrong">wrong</span> disagrees, and says nothing</span>
  <span><span class="v crashed">crashed</span> raised an error</span>
  ${t.unmeasured ? '<span><span class="v unmeasured">not measured</span> the question could not be put</span>' : ''}
  ${!by.gap ? '' : `<span>${mark('gap')} not asked by this kit (${by.gap})</span>`}
  ${!by.raw ? '' : `<span>${mark('raw')} the reader serves it only as raw XDR (${by.raw})</span>`}
  ${!by.none ? '' : `<span>${mark('none')} the reader has no surface for it (${by.none})</span>`}
</div>
${!by.gap ? '' : `<p class="small">
  A dash is this kit's gap and not the reader's: most of these libraries can answer more than this
  kit asks. <span class="narrow">Scroll the table sideways to see all ${subjects.length} readers.</span>
</p>`}
<div class="card m"><div class="cbody flush"><div class="mwrap">
<table class="matrix">
  <caption class="visually-hidden">Verdict of each reader on each shape</caption>
  <thead>
    <tr><th scope="col">Shape</th><th scope="col">Name</th>${subjects.map((s) => `<th scope="col">${esc(s.id)}</th>`).join('')}</tr>
  </thead>
  <tbody>
${rows}
  </tbody>
</table>
</div>
<p class="whybar" id="why" role="status">Press a cell without a verdict to read the reason. The arrow keys move between them.</p>
</div></div>`;
}

/** The kit against defects other people found and fixed. */
function knownDefects(sightings, regressions) {
  if (!sightings && !regressions.length) return '';
  const klass = {
    mishandled: 'wrong', crashed: 'crashed', unavailable: 'undefined', refused: 'refused',
  };
  return `<h2 id="defects">Does it catch a real defect?</h2>
<p>
  These are published defects that somebody else found and fixed. Each is put to the build that
  had it and to the build that fixed it, with the same adapter and the same bytes.
</p>
${!regressions.length ? '' : `<ul>
${regressions.map((r) => `  <li><b>${shapeLink(r.shape)}</b> reproduces ${esc(r.issue)} on the commit
    before its fix and passes on the fix, <code>${esc(r.fix_commit)}</code>.</li>`).join('\n')}
</ul>
<p>To run them yourself, with Go installed: <code>npm run build:wallet-backend</code>, then
  <code>npm run regression -- --all</code>.</p>`}
${!sightings ? '' : `<p>
  In the JavaScript SDK, by release. <b class="v wrong">mishandled</b> is the defect;
  <b class="v refused">refused</b> means the build rejects the input instead of misreading it.
</p>
<div class="mwrap">
<table class="matrix">
  <caption class="visually-hidden">What each SDK release does with each published defect</caption>
  <thead><tr><th scope="col">Defect</th><th scope="col">Fixed in</th>${sightings.builds.map((b) => `<th scope="col">${esc(b.id)}</th>`).join('')}</tr></thead>
  <tbody>
  ${sightings.sightings.map((s) => `<tr><th scope="row" class="sid">${esc(s.id)}</th><td class="sid">${esc(s.fixed_in)}</td>${
    sightings.builds.map((b) => {
      const v = s.results[b.id]?.verdict ?? 'unavailable';
      return `<td><span class="v ${klass[v] ?? 'handled'}">${esc(v)}</span></td>`;
    }).join('')}</tr>`).join('\n  ')}
  </tbody>
</table>
</div>
<p>${Number(sightings.reproduced)} of ${Number(sightings.total)} reproduced as published${sightings.unverified
    ? `, and ${Number(sightings.unverified)} not checked because a pinned build would not load` : ''}.
  <a href="evidence.html#sightings">What each one does</a>, and
  <a href="sightings-catalogue.html">every sighting the request for proposals names</a>.</p>`}`;
}

function findingCards(result, corpus) {
  const rank = (s) => ['critical', 'high', 'medium', 'low', 'none'].indexOf(s);
  const findings = result.cells.filter((c) => c.verdict === 'wrong')
    .sort((a, b) => rank(a.severity) - rank(b.severity));
  if (!findings.length) return '<p>No graded answer in this run disagreed with the ledger.</p>';
  return findings.map((c) => {
    const shape = corpus.shapes.find((s) => s.id === c.shape);
    // From the register, never from this list's order. One that is not
    // registered is shown by its shape and reader.
    const registered = corpus.findingIds?.[`${c.shape}/${c.subject}`]?.id;
    return `<div class="finding alert">
  <div class="top">
    <span class="fid">${esc(registered ?? `${c.shape}/${c.subject}`)}</span>
    <span class="ftitle">${esc(shape.name)}</span>
    <span class="tags">${esc(c.shape)} &middot; ${esc(c.subject)} &middot; ${esc(c.severity)}</span>
  </div>
  <dl>
    <dt>asked</dt><dd>${esc(shape.question)}</dd>
    <dt>the ledger says</dt><dd>${esc(JSON.stringify(c.expected))}</dd>
    <dt>the subject says</dt><dd class="bad">${esc(Object.keys(c.actual ?? {}).length
      ? JSON.stringify(c.actual) : (c.detail ?? 'nothing'))}</dd>
    <dt>truth from</dt><dd>${esc(shape.truth)}</dd>
    <dt>evidence</dt><dd>${hashLink(c.evidence, result.network)}</dd>
    <dt>reproduce</dt><dd class="hash">${esc(c.reproduce)}</dd>
    <dt>measured</dt><dd>${c.source === 'live'
      ? `against a running service at ${stamp(result.finished)}; true of it then, not necessarily now`
      : 'against bytes frozen in this repository, so it does not go stale'}</dd>
    <dt>disclosure</dt><dd>${esc(c.disclosure ?? 'none')}${c.disclosure_note ? ` &middot; ${esc(c.disclosure_note)}` : ''}</dd>
  </dl>
</div>`;
  }).join('\n');
}

/** Whether any mechanism behind a finding occurs outside the corpus. */
const crosscheckCounts = (crosscheck) => ({
  held: crosscheck.cases.filter((c) => c.reproduced === true).length,
  fixed: crosscheck.cases.filter((c) => c.reproduced === false).length,
  broken: crosscheck.cases.filter((c) => c.error).length,
  open: crosscheck.summary?.reproduced_and_open ?? 0,
});

/** What the ledger holds about this run, read from the file attest.mjs writes. */
function attested(result, attestation) {
  if (!attestation) {
    return 'No run has been recorded on the ledger, so the hashes above are a claim this '
      + 'page makes about itself and nothing more.';
  }
  // Both the hash and the adapters. An adapter can change without moving the
  // result, and the run id the contract holds is derived from both.
  const sameHash = attestation.result_hash === result.result_hash;
  const sameAdapters = attestation.adapters === undefined
    || result.adapters === undefined
    || attestation.adapters === result.adapters;
  let caveat = '';
  if (!sameHash) {
    caveat = `<br><br>
  <b>This record is not for the run on this page.</b> It holds
  <code>${esc(String(attestation.result_hash).slice(0, 16))}\u2026</code> and this run produced
  <code>${esc(String(result.result_hash).slice(0, 16))}\u2026</code>. That is what happens when fewer
  readers were measured than when the record was written, usually because one was not built. Build
  them with <code>npm run build:readers</code> and run again.`;
  } else if (!sameAdapters) {
    caveat = `<br><br>
  <b>This record was written for a different set of adapters.</b> The run id is derived from the
  adapters as well as the corpus, and one has changed since, so <code>npm run verify</code> will
  report this run as not attested although the result hash is the same.`;
  }
  return `recorded on ${esc(attestation.network)}, in contract <b>${esc(attestation.contract)}</b><br>
  run_id &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; <b>${esc(attestation.run_id)}</b><br>
  transaction &nbsp;&nbsp;&nbsp; ${hashLink(attestation.transaction, attestation.network)}<br>
  ledger &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; ${esc(attestation.ledger)}, ${esc(attestation.closed_at)}<br>
  <br>
  The contract refuses to overwrite a run id it already holds, so this result hash existed at that
  ledger close and has not been edited since. <code>npm run verify</code> reads it back with no key
  and no signature. It shows when these figures existed, not that they are right and not who
  produced them.${caveat}`;
}

export function buildReport(result, corpus, sightings = null, crosscheck = null) {
  checkInputs(result, corpus, sightings, crosscheck);

  const t = result.tally;
  const { subjects } = result;
  const entries = runLog(result);
  const by = notCovered(result);
  const regressions = corpus.regressions?.results ?? [];
  const sdkDefects = sightings?.reproduced ?? 0;
  const known = sdkDefects + regressions.length;
  const { limits, withdrawn = [], provenance, attestation, roundtrip, goldens } = corpus;
  const partial = corpus.shapes.filter((s) => corpus.fixtures[s.id]?.truth?.gap).length;
  const cross = crosscheck ? crosscheckCounts(crosscheck) : null;

  return `<!doctype html>
<html lang="en">
${head({
    title: 'Readback: a conformance test kit for Stellar ledger readers',
    description: ALL_PAGES.find((p) => p.href === 'index.html')?.description ?? '',
    href: 'index.html',
  })}
${shellOpen({
    title: 'Readback',
    window: `<b>readback</b> &middot; conformance run &middot; ${esc(result.network)}`,
    meta: `corpus ${esc(result.corpus_version)}`,
    current: 'index.html',
    state: panelState(result),
  })}
<h1>Read the ledger back, and check the readback.</h1>
<p class="pitch">
  A conformance test kit for software that reads the Stellar ledger: indexers, wallet backends,
  explorers and SDKs. It holds ${Number(result.shape_count)} rare but valid transactions, built on
  ${esc(result.network)}, each with a question and the answer the ledger holds. The failure it looks
  for is not the crash. <b>It is the confident wrong number</b>, which tells nobody.
</p>
${outcome(result)}
${!known ? '' : `<p>
  Can it catch a real bug? It reproduces ${known} that other people found and fixed${
  sdkDefects && regressions.length
    ? `, ${sdkDefects} in the JavaScript SDK and ${regressions.length} in wallet-backend` : ''}:
  <a href="#defects">wrong before each fix, right after it</a>.
</p>`}
<pre class="cmd"><code>git clone ${REPO} &amp;&amp; cd readback &amp;&amp; npm ci &amp;&amp; npm run run</code></pre>
<p class="go">
  <a class="btn" href="${REPO}">Source on GitHub</a>
  <a class="btn" href="try.html#grade-an-answer">Grade an answer in the browser</a>
</p>
<p class="small">&ldquo;Stellar&rdquo; is a trademark of the Stellar Development Foundation. This
  is independent software, not affiliated with or endorsed by it.</p>

${matrix(result, corpus)}

<h2 id="replay">The run, line by line</h2>
${consoleHtml(result, entries)}
<p class="figcap">Every line is a cell of the run: the question put to a reader, and what came
back. The matrix above lights up as the replay reaches each cell. There is also a
<a href="film.mp4">short film of this page</a>. It shows the run it was filmed
on; the figures here are the current ones.</p>

<div class="ways">
  <div class="way">
    <b>Grade an answer</b>
    <span>Paste what your indexer said for any of the ${Number(result.shape_count)} shapes and get the
    verdict this kit would give it, with the ledger's own answer beside yours.</span>
    <a href="try.html#grade-an-answer">grade an answer &rarr;</a>
  </div>
  <div class="way">
    <b>Lint your Go source</b>
    <span>Drop a file on the page. It is read inside your browser for three ingestion mistakes and
    uploaded nowhere.</span>
    <a href="try.html#lint-go-source">lint Go source &rarr;</a>
  </div>
  <div class="way">
    <b>Put your reader on this matrix</b>
    <span>A short adapter, no network and no account: the fixtures carry the bytes and the answer.
    Your column joins these ${subjects.length}.</span>
    <a href="adapters.html">measure your own &rarr;</a>
  </div>
</div>

<h2>Where to start</h2>
<div class="roles">
  <div class="role">
    <b>You run an indexer or a wallet backend</b>
    <span>Read the <a href="hardening.html">hardening guide</a>: how readers go wrong, with the
    shape behind each claim. To feed the whole corpus to your pipeline, run
    <code>npm run serve</code>.</span>
  </div>
  <div class="role">
    <b>You maintain an SDK</b>
    <span><a href="adapters.html">Wire your reader in</a>, and see the
    <a href="sightings-catalogue.html">defects already published</a> against SDKs.</span>
  </div>
  <div class="role">
    <b>You work on the protocol</b>
    <span>The <a href="manifest.html">manifest</a> says which shapes cover each protocol change,
    and <a href="coverage.html">coverage</a> what no shape reaches.</span>
  </div>
</div>

${knownDefects(sightings, regressions)}

<h2 id="findings">Findings</h2>
${findingCards(result, corpus)}
<p>A disagreement that is known and not graded is described with
  <a href="limits.html#no-defect-found">the limits</a>.</p>

<h2 id="withdrawn">Withdrawn findings</h2>
${!withdrawn.length ? '<p>Nothing published by this project has been withdrawn.</p>' : `<p>
  ${plural(withdrawn.length, 'finding')} published by this project ${withdrawn.length === 1 ? 'was' : 'were'}
  wrong. A false accusation is the worst thing this kit can produce, so each stays on the record
  with the measurement that disproved it:
  ${[...withdrawn].sort((a, b) => a.id.localeCompare(b.id)).map((w) => `<a href="withdrawn.html#${esc(w.id)}">${esc(w.id)}</a>`).join(', ')}.
</p>`}
${!cross ? '' : `<p id="public">
  The mechanisms behind them were also looked for in ordinary public-network traffic: ${cross.held}
  of ${crosscheck.cases.length} still occur there, and ${cross.open} belong${cross.open === 1 ? 's' : ''}
  to a finding that is still open. <a href="withdrawn.html#public">What was measured</a>.
</p>`}

<h2 id="limits">What this does not do</h2>
<p>${plural(limits.length, 'limit')}, each with where to check it:</p>
<ul>
${limits.map((l) => `  <li><a href="limits.html#${esc(l.id)}">${esc(l.heading)}</a></li>`).join('\n')}
</ul>
<p id="ungraded">
  This run left ${plural(t.undefined, 'cell')} without a verdict, ${by.gap} of them because this kit
  does not ask, and ${plural(partial, 'shape')} ${partial === 1 ? 'is' : 'are'} captured in part.
  <a href="limits.html#ungraded">Every reason is listed</a>.
</p>

<h2 id="verdict">How a verdict is reached</h2>
<p>
  In aviation a readback is the instruction repeated to the controller, so that a misunderstanding
  surfaces before it matters. Here each reader is asked a question about a stored transaction, and
  its reply is compared with the ledger's answer.
</p>
<p>
  Every expected answer comes from Stellar's own <code>stellar-xdr</code> Rust crate, run through
  the Stellar CLI, and is stored beside the raw XDR. The crate is generated from the schema files
  stellar-core builds from. It is not the code the network runs. No reader is its own authority.
  <a href="evidence.html">What the answers rest on</a>.
</p>
<p>
  <span class="v crashed">crashed</span> tells somebody. <span class="v wrong">wrong</span> tells
  nobody: the reader gave an answer the ledger contradicts, or left out the value asked for.
  <span class="v undefined">Not covered</span> is no judgement on the reader.
</p>

<h2 id="subjects">Readers measured</h2>
<div class="mwrap">
<table class="matrix">
  <caption class="visually-hidden">The readers in this run</caption>
  <thead><tr><th scope="col">Reader</th><th scope="col">Class</th><th scope="col">What it is</th></tr></thead>
  <tbody>
  ${subjects.map((s) => `<tr><th scope="row" class="sid">${esc(s.id)}</th><td class="sid">${esc(s.subject_class)}</td><td class="sname">${esc(s.describe)}${s.version ? ` <span class="hash">${esc(s.version)}</span>` : ''}</td></tr>`).join('\n  ')}
  </tbody>
</table>
</div>
${!result.measurement ? '' : `<p class="small">
  ${Number(result.measurement.frozen)} answers were read from bytes stored in this repository and stay true
  as long as those bytes do. ${Number(result.measurement.live)} were taken from a running service${
  result.measurement.live_subjects.length
    ? ` (<code>${result.measurement.live_subjects.map(esc).join('</code>, <code>')}</code>)` : ''}
  at ${stamp(result.finished)} and say nothing about it afterwards.
</p>`}

<h2 id="linter">A linter for the same mistakes in source code</h2>
<p>
  It reads Go for the three mistakes the request for proposals names: a union arm read without
  testing the discriminant, a walk over a structure whose depth the sender chose, and a list of
  participants built from who was asked and not from whose balance moved. A finding is a question
  and not a defect, so it is emitted in SARIF at note level.
</p>
${!corpus.linterRuns ? '' : `<p>
  Pointed at stellar/wallet-backend it first reported ${corpus.linterFirst} findings and now
  reports ${corpus.linterLast}, after the ${spell(corpus.linterRuns - 1)} rounds of being proved
  wrong by real code. The request for proposals asks for a clean run there, and this is
  ${corpus.linterLast === 0 ? 'one' : 'not one'}.
  <a href="linter.html">Every correction is published</a>.
</p>`}

<h2 id="provenance">Where the transactions came from</h2>
<p>
  This repository built them. ${plural(provenance.transactions, 'transaction')} on
  ${esc(provenance.network ?? 'the test network')} carry the ${corpus.shapes.length} shapes, and
  each was read back from the ledger before a fixture was written.
  <a href="evidence.html#provenance">When, how, and what a network reset removes</a>.
</p>

<div class="attest">
  corpus_version &nbsp;&nbsp; <b>${esc(result.corpus_version)}</b><br>
  corpus_digest &nbsp;&nbsp;&nbsp; <b>${esc(result.corpus_digest ?? 'unknown')}</b><br>
  result_hash &nbsp;&nbsp;&nbsp;&nbsp;&nbsp; <b>${esc(result.result_hash ?? 'not computed')}</b><br>
  derived_by &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; ${esc(result.derived_by)}<br>
  <br>
  The result hash covers, for every cell, the verdict, severity, expected and actual answer,
  evidence transaction, source and coverage marks, with no timestamps, so two runs of the same
  corpus against the same software produce the same hash. It does not cover the explanatory
  text, the run times or the decoder name.
  <br><br>
  ${roundtrip
    ? `bytes round-tripped &nbsp; <b>${esc(roundtrip.blobs)}</b> blobs across <b>${esc(roundtrip.shapes)}</b> shapes`
    : 'The stored bytes have not been checked against the canonical Rust implementation here.'}<br>
  ${goldens
    ? `core goldens &nbsp; <b>${esc(goldens.files)}</b> files, <b>${esc(goldens.records)}</b> LedgerCloseMeta records, <b>${esc(goldens.failed)}</b> failed to decode`
    : 'stellar-core\'s own goldens have not been checked against this decoder here.'}<br>
  <a href="evidence.html#bytes">What those two checks establish</a>, and
  <a href="evidence.html#measured">when each figure was measured</a>.
  <br><br>
  ${attested(result, attestation)}
</div>

<footer>
  Readback is released under the Apache License 2.0. Copy it, change it, build on it: the licence
  asks that the notices in <code>NOTICE</code> travel with any redistribution, and it grants no
  rights to the name Readback or to the marks on these pages. Written in the open on
  <a href="${REPO}">github.com/DevofNemo/readback</a>.
</footer>

${shellClose(panelState(result))}
<script type="application/json" id="runlog">${JSON.stringify(entries).replace(/</g, '\\u003c')}</script>
<script>${PAGE_SCRIPT}</script>
</html>
`;
}

/** The replay and the reasons behind the empty cells, for the home page. */
const PAGE_SCRIPT = `
(function () {
  // Why a cell holds no verdict. One tab stop for all of them, and the arrow
  // keys move inside the table, so a keyboard does not walk every cell.
  var whys = Array.prototype.slice.call(document.querySelectorAll('.why'));
  var bar = document.getElementById('why');
  function reason(b) {
    whys.forEach(function (w) { w.setAttribute('aria-pressed', w === b ? 'true' : 'false'); });
    var row = b.closest('tr');
    var name = b.closest('table').tHead.rows[0].cells[b.closest('td').cellIndex].textContent;
    var strong = document.createElement('b');
    strong.textContent = row.cells[0].textContent + ' / ' + name;
    bar.replaceChildren(strong, ' ' + b.getAttribute('data-why'));
  }
  function reach(b) {
    whys.forEach(function (w) { w.tabIndex = w === b ? 0 : -1; });
  }
  if (whys.length) reach(whys[0]);
  whys.forEach(function (b, i) {
    b.addEventListener('click', function () { reach(b); reason(b); });
    b.addEventListener('keydown', function (e) {
      var step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      var column = b.closest('td').cellIndex;
      var vertical = e.key === 'ArrowDown' || e.key === 'ArrowUp';
      for (var n = i + step; whys[n]; n += step) {
        if (vertical && whys[n].closest('td').cellIndex !== column) continue;
        reach(whys[n]);
        whys[n].focus();
        return;
      }
    });
  });
}());
(function () {
  // Replays the run the page was built from. The whole log is in the page
  // before this runs, so without it nothing is missing.
  var out = document.getElementById('out');
  var data = document.getElementById('runlog');
  if (!out || !data) return;
  var rows;
  try { rows = JSON.parse(data.textContent); } catch (e) { return; }

  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var cells = document.querySelectorAll('.m .v');
  var matrix = document.querySelector('.m');
  var lines = Array.prototype.slice.call(out.children);
  var perRow = 2;
  var timer = null;
  // Set once anything has started or skipped it, so scrolling does not.
  var begun = false;

  function finish() {
    if (timer) { clearInterval(timer); timer = null; }
    lines.forEach(function (l) { l.hidden = false; });
    if (matrix) matrix.classList.remove('replaying');
    for (var i = 0; i < cells.length; i++) {
      cells[i].classList.add('lit');
      cells[i].classList.remove('hit');
    }
    out.scrollTop = out.scrollHeight;
  }

  // The figures are the run's result and stand still while the log moves: a
  // partial count on screen would be a number nobody measured.
  function play() {
    if (timer) clearInterval(timer);
    if (matrix) matrix.classList.add('replaying');
    lines.forEach(function (l) { l.hidden = true; });
    for (var i = 0; i < cells.length; i++) cells[i].classList.remove('lit', 'hit');
    var n = 0;
    timer = setInterval(function () {
      if (n >= rows.length) { finish(); return; }
      lines[n * perRow].hidden = false;
      lines[n * perRow + 1].hidden = false;
      var cell = document.getElementById('v-' + rows[n].k);
      if (cell) {
        cell.classList.add('lit', 'hit');
        setTimeout(function () { cell.classList.remove('hit'); }, 260);
      }
      n++;
      out.scrollTop = out.scrollHeight;
    }, 26);
  }

  document.querySelectorAll('[data-act]').forEach(function (b) {
    b.addEventListener('click', function () {
      begun = true;
      if (b.getAttribute('data-act') === 'end') finish(); else play();
    });
  });

  if (still) { finish(); return; }
  // It starts when the console is on screen, so nobody arrives at a finished log.
  if (!('IntersectionObserver' in window)) { play(); return; }
  var io = new IntersectionObserver(function (es) {
    if (begun) { io.disconnect(); return; }
    if (es[0].isIntersecting) { begun = true; io.disconnect(); play(); }
  }, { threshold: 0.25 });
  io.observe(out);
}());
`;

/** The pages the home page links to for detail, by file name. */
export function buildPages(result, corpus, sightings = null, crosscheck = null) {
  checkInputs(result, corpus, sightings, crosscheck);
  return {
    'limits.html': limitsPage(result, corpus),
    'withdrawn.html': withdrawnPage(result, corpus, crosscheck),
    'evidence.html': evidencePage(result, corpus, sightings),
  };
}

function limitsPage(result, corpus) {
  const answered = new Set(result.cells
    .filter((c) => c.verdict === 'handled' || c.verdict === 'wrong').map((c) => c.shape));
  const unanswered = corpus.shapes.filter((s) => !answered.has(s.id));
  const partial = corpus.shapes.filter((s) => corpus.fixtures[s.id]?.truth?.gap);
  const by = notCovered(result);

  // One entry for each reason an adapter gave, with every cell it was given for.
  const reasons = new Map();
  for (const c of result.cells.filter((x) => x.verdict === 'undefined')) {
    const kind = notCoveredKind(c);
    const key = `${kind}\n${c.subject}\n${(c.detail ?? NOT_COVERED[kind].means).trim()}`;
    reasons.set(key, [...(reasons.get(key) ?? []), c.shape]);
  }
  const rows = (kinds) => [...reasons].map(([key, shapes]) => [...key.split('\n'), shapes])
    .filter(([kind]) => kinds.includes(kind))
    .map(([kind, subject, reason, shapes]) => `<div class="finding">
  <div class="top">
    <span class="fid">${esc(subject)}</span>
    <span class="tags">${NOT_COVERED[kind].says} &middot; ${shapes.map(shapeLink).join(', ')}</span>
  </div>
  <p>${prose(opening(reason))}</p>
</div>`).join('\n');

  const where = (w) => {
    if (w.startsWith('#')) return `<a href="evidence.html${esc(w)}">${esc(w.slice(1))}</a>`;
    if (/^[\w-]+\.html(#[\w-]+)?$/.test(w)) return `<a href="${esc(w)}">${esc(w)}</a>`;
    return `<a class="hash" href="${REPO}/blob/main/${esc(w)}">${esc(w)}</a>`;
  };

  return document({
    href: 'limits.html',
    title: 'Limits - Readback',
    heading: 'What this does not do',
    window: '<b>readback</b> &middot; limits',
    result,
    body: `<p class="pitch">The weak points, in one place. Each says where it can be checked.</p>
<div class="tally">
  <div><b>${corpus.limits.length}</b><small>limits recorded</small></div>
  <div><b class="${unanswered.length ? 'bad' : ''}">${unanswered.length}</b><small>shape${unanswered.length === 1 ? '' : 's'} no reader answers</small></div>
  <div><b>${partial.length}</b><small>shape${partial.length === 1 ? '' : 's'} captured in part</small></div>
  <div><b>${result.tally.undefined}</b><small>cells without a verdict</small></div>
</div>
${!unanswered.length ? '' : `<p>No reader in this run answered
  ${unanswered.map((s) => shapeLink(s.id)).join(', ')}. A shape nothing answers measures nothing;
  it is kept because the question is real.</p>`}
${corpus.limits.map((l) => `<h2 id="${esc(l.id)}">${esc(l.heading)}</h2>
<p>${prose(opening(l.detail))}</p>
<p class="small">Check it: ${where(l.where)}</p>`).join('\n')}

<h2 id="ungraded">Cells without a verdict</h2>
<p>
  Not covered means nothing was graded. Of ${result.tally.undefined}, ${by.raw + by.none} are about
  the reader, and these are the reasons the adapters gave. If one is wrong, it is wrong in
  <a href="${REPO}/tree/main/src/subjects">src/subjects/</a> and not in the software it describes.
</p>
${rows(['raw', 'none'])}
${!by.gap ? '' : `<h3>Questions this kit does not ask</h3>
<p>The other ${by.gap} are this kit's own gap.</p>
${rows(['gap'])}`}

<h2 id="partial">Shapes captured in part</h2>
${!partial.length ? '<p>Every shape in this run is captured in full.</p>'
    : partial.map((s) => `<div class="finding" id="partial-${esc(s.id)}">
  <div class="top"><span class="fid">${shapeLink(s.id)}</span><span class="ftitle">${esc(s.name)}</span></div>
  <p>${prose(opening(corpus.fixtures[s.id].truth.gap))}</p>
</div>`).join('\n')}
`,
  });
}

function withdrawnPage(result, corpus, crosscheck) {
  const withdrawn = corpus.withdrawn ?? [];
  return document({
    href: 'withdrawn.html',
    title: 'Withdrawn findings - Readback',
    heading: 'Withdrawn findings',
    window: '<b>readback</b> &middot; withdrawn findings',
    result,
    body: `${!withdrawn.length ? '<p>Nothing published by this project has been withdrawn.</p>'
      : `<p class="pitch">A finding this project published and then withdrew stays here. A false
  accusation against somebody else's software is the worst thing this kit can produce, and hiding
  one is worse than making it.</p>
${withdrawn.map((w) => `<div class="finding" id="${esc(w.id)}">
  <div class="top">
    <span class="fid">${esc(w.id)}</span>
    <span class="ftitle">withdrawn ${esc(w.withdrawn_on)}</span>
    <span class="tags">${shapeLink(w.shape)} &middot; ${esc(w.subject)}</span>
  </div>
  <dl>
    <dt>claimed</dt><dd>${prose(w.claimed)}</dd>
    <dt>measured</dt><dd>${prose(w.measured)}</dd>
    <dt>why it was wrong</dt><dd>${prose(w.why_it_was_wrong)}</dd>
    <dt>evidence</dt><dd class="hash">${(w.evidence ?? []).map(esc).join('<br>')}</dd>
    <dt>reported</dt><dd>${prose(w.reported_note ?? (w.reported_to_maintainers ? 'yes' : 'no'))}</dd>
  </dl>
</div>`).join('\n')}`}
${crosscheck ? publicNetwork(crosscheck, corpus) : ''}`,
  });
}

function publicNetwork(crosscheck, corpus) {
  const builds = crosscheck.builds ?? {};
  const { held, fixed, broken, open } = crosscheckCounts(crosscheck);
  const listed = new Set((corpus.withdrawn ?? []).map((w) => w.id));
  return `<h2 id="public">Do the mechanisms occur on the public network?</h2>
<p>
  The corpus is testnet: building ${corpus.shapes.length} edge cases on the public network would
  spend real money and write junk into a ledger other people depend on. So two things were measured
  there, at ${stamp(crosscheck.measured_at)}, with <code>npm run crosscheck</code>.
</p>
<p>
  First, whether the two networks run the same Horizon.
  ${crosscheck.same_build
    ? 'They reported one build, so a behaviour of the code is a behaviour of both.'
    : 'They reported different builds, so nothing measured on one transfers to the other by '
      + 'assumption.'}
</p>
<div class="mwrap">
<table class="matrix">
  <caption class="visually-hidden">The Horizon build on each network</caption>
  <thead><tr><th scope="col">Network</th><th scope="col">Horizon build</th><th scope="col">Core</th><th scope="col">Protocol</th></tr></thead>
  <tbody>
  ${Object.entries(builds).map(([name, d]) => `<tr><th scope="row" class="sid">${esc(name)}</th><td class="sname"><span class="hash">${esc(d.horizon_version)}</span></td><td class="sname">${esc(d.core_version)}</td><td class="sid">${esc(String(d.current_protocol_version))}</td></tr>`).join('\n  ')}
  </tbody>
</table>
</div>
<p>
  Second, whether the mechanism behind each finding occurs in ordinary traffic. The transactions
  below were picked from the public ledger and built by nobody here. That a mechanism occurs does
  not make the finding stand: ${open} of the ${held} belong to a finding that is still open.
</p>
<div class="tally">
  <div><b>${held}</b><small>mechanisms still occur</small></div>
  <div><b>${fixed}</b><small>no longer reproduce</small></div>
  <div><b class="${broken ? 'bad' : ''}">${broken}</b><small>could not be measured</small></div>
</div>
${crosscheck.cases.map((c) => (c.error
    ? `<div class="finding"><div class="top"><span class="fid">${esc(c.shape)}</span><span class="ftitle">could not be measured</span></div><dl><dt>reason</dt><dd>${esc(c.error)}</dd></dl></div>`
    : `<div class="finding">
  <div class="top">
    <span class="fid">${shapeLink(c.shape)}</span>
    <span class="ftitle">${esc(c.asks)}</span>
    <span class="tags">public network &middot; ledger ${esc(String(c.ledger))} &middot; ${esc(String(c.created_at).slice(0, 10))}${
  c.finding_status ? ` &middot; ${esc(c.finding)} ${esc(c.finding_status)}` : ''}</span>
  </div>
  <dl>
    <dt>transaction</dt><dd>${hashLink(c.hash, 'public')}</dd>
    <dt>the ledger says</dt><dd>${esc(summarise(c.shape, c.ledger_answer))}</dd>
    <dt>the record serves</dt><dd${c.reproduced && c.finding_status !== 'withdrawn' ? ' class="bad"' : ''}>${esc(c.horizon_answer.absent ?? JSON.stringify(c.horizon_answer.value))}</dd>
    ${c.finding_status !== 'withdrawn' ? '' : `<dt>finding</dt><dd>${listed.has(c.finding)
    ? `<a href="#${esc(c.finding)}">${esc(c.finding)}</a>` : esc(c.finding)} was withdrawn. This is
      kept as the mechanism and not as a defect.</dd>`}
    ${c.horizon_answer.record_fields ? `<dt>fields on that record</dt><dd><span class="hash">${esc(c.horizon_answer.record_fields.join(', '))}</span></dd>` : ''}
    <dt>why it happens</dt><dd>${prose(c.mechanism)}</dd>
    <dt>reproduce</dt><dd><span class="hash">curl -s ${esc(builds.public?.base ?? 'https://horizon.stellar.org')}/transactions/${esc(c.hash)}</span></dd>
  </dl>
</div>`)).join('\n')}
${(crosscheck.not_reproduced ?? []).map((n) => `<p class="small"><b>${shapeLink(n.shape)}</b> has no
  public-network case. ${prose(n.reason)}</p>`).join('\n')}`;
}

function evidencePage(result, corpus, sightings) {
  return document({
    href: 'evidence.html',
    title: 'What the answers rest on - Readback',
    heading: 'What the answers rest on',
    window: '<b>readback</b> &middot; evidence',
    result,
    body: [
      provenanceHtml(result, corpus),
      decodersHtml(result),
      bytesHtml(result, corpus),
      sightings ? sightingCards(sightings) : '',
      measuredHtml(corpus.measured ?? {}),
    ].join('\n'),
  });
}

function provenanceHtml(result, corpus) {
  const p = corpus.provenance;
  const fx = Object.values(corpus.fixtures);
  const all = (pick) => fx.flatMap(pick).filter(Boolean).sort();
  const created = all((f) => f.transactions.map((t) => t.created_at));
  const captured = all((f) => [f.captured_at]);
  const ledgers = fx.flatMap((f) => f.transactions.map((t) => t.ledger)).filter(Number.isFinite);
  const day = (iso) => String(iso).slice(0, 10);
  const span = (times) => (day(times[0]) === day(times.at(-1))
    ? `on ${day(times[0])}` : `between ${day(times[0])} and ${day(times.at(-1))}`);
  const service = result.subjects.filter((s) => s.subject_class === 'api').map((s) => s.id);

  return `<h2 id="provenance">Where the transactions came from</h2>
<p>
  This repository made them, because shapes worth testing almost never occur on their own.
  <code>generate/build.mjs</code> creates and funds the accounts each shape needs on
  ${esc(p.network ?? 'the test network')} and submits the transactions that carry it:
  ${plural(p.transactions, 'transaction')} in all${created.length ? `, written ${esc(span(created))}` : ''}${
  ledgers.length ? `, into ledgers ${Math.min(...ledgers)} to ${Math.max(...ledgers)}` : ''}${
  captured.length ? `, and stored as fixtures ${esc(span(captured))}` : ''}.
</p>
<p>
  The builder does not decide whether it succeeded. The transaction is read back from the network,
  and a fixture is written only after the shape&rsquo;s own check has found the shape in the bytes.
  Anybody can rebuild all of it.
</p>
${!p.epoch ? '' : `<p>
  ${p.network === 'testnet' ? 'Testnet' : 'The test network'} is cleared to the genesis ledger from
  time to time, which removes every transaction named here from Stellar Core, Horizon and the RPC.
  The current epoch began <b>${esc(day(p.epoch.began))}</b>. The fixtures survive, because they hold
  the bytes. After a reset the ${esc(service.join(' and ') || 'service')} column reports every shape
  as <span class="v unmeasured">not measured</span> and not as a finding.
</p>`}`;
}

/**
 * Shapes answered by more than one decoder, and whether they agreed.
 *
 * A reader built on the canonical decoder's own crate cannot disagree with it,
 * so it is no witness here.
 */
function crossLanguage(result) {
  const decoders = result.subjects
    .filter((s) => s.subject_class === 'sdk' && !/^stellar-xdr\b/.test(s.version ?? ''))
    .map((s) => s.id);
  if (decoders.length < 2) return null;

  const byShape = new Map();
  for (const cell of result.cells) {
    if (!decoders.includes(cell.subject)) continue;
    if (cell.verdict === 'undefined' || cell.verdict === 'unmeasured') continue;
    byShape.set(cell.shape, [...(byShape.get(cell.shape) ?? []), cell]);
  }
  const multi = [...byShape].filter(([, cells]) => cells.length >= 2);
  return {
    decoders,
    shapes: multi.length,
    disagreed: multi.filter(([, cells]) => new Set(cells.map((c) => c.verdict)).size > 1)
      .map(([shape, cells]) => ({
        shape,
        verdicts: cells.map((c) => `${c.subject} ${VERDICT_LABEL[c.verdict]}`).join(', '),
      })),
  };
}

function decodersHtml(result) {
  const x = crossLanguage(result);
  if (!x) return '';
  return `<h2 id="decoders">Do other decoders agree?</h2>
<p>
  The expected answers come from one decoder. ${opening(spell(x.decoders.length))} decoders in this
  run are independent of it, ${x.decoders.map((d) => `<code>${esc(d)}</code>`).join(' and ')}, and
  read the same stored bytes. ${plural(x.shapes, 'shape')} ${x.shapes === 1 ? 'was' : 'were'} answered
  by more than one of them, and ${x.disagreed.length
    ? `they disagreed on ${x.disagreed.length}: a question about this corpus before it is one about anybody's software.`
    : 'they gave the same verdict on every one.'}
</p>
${!x.disagreed.length ? '' : `<ul>${x.disagreed.map((d) => `<li>${shapeLink(d.shape)}: ${esc(d.verdicts)}</li>`).join('')}</ul>`}`;
}

/** Written by scripts/check-roundtrip.mjs and scripts/check-goldens.mjs. */
function bytesHtml(result, corpus) {
  const { roundtrip, goldens } = corpus;
  const stale = roundtrip?.corpus_digest && roundtrip.corpus_digest !== result.corpus_digest;
  const decoders = roundtrip?.decoders ?? [roundtrip?.crate].filter(Boolean);
  const arms = goldens?.arms;
  return `<h2 id="bytes">Are the bytes and the decoder right?</h2>
${!roundtrip ? '<p>The stored bytes have not been checked against the canonical Rust implementation for this corpus.</p>' : `<p>
  <b>${esc(roundtrip.blobs)}</b> stored blobs across <b>${esc(roundtrip.shapes)}</b> shapes decode and
  encode again to the same bytes, through ${spell(decoders.length)} implementations:
  ${decoders.map(esc).join(', ')}. Trailing bytes and unknown arms are refused, and the
  implementations have to agree on how many blobs there were. This says the recording is faithful,
  not that the reading of it is right.${stale
    ? ' <b>It was last run against a different corpus digest</b>, so re-run'
      + ' <code>npm run check:roundtrip</code> before relying on it.' : ''}
</p>`}
${!goldens ? '<p>stellar-core\'s own goldens have not been checked against this decoder here.</p>' : `<p>
  stellar-core keeps the test data its own <code>--check-lcm</code> mode verifies. The decoder used
  here reads all of it: <b>${esc(goldens.files)}</b> files, <b>${esc(goldens.records)}</b>
  LedgerCloseMeta records, <b>${esc(goldens.failed)}</b> failed to decode. If the network's own
  implementation contradicted this decoder, this is where it would show.
</p>
${arms?.compared_with_corpus !== true ? '' : `<p>
  By decoded type, that data reaches <b>${esc(arms.goldens_names)}</b> union arms, this corpus
  <b>${esc(arms.corpus_names)}</b>, and both reach <b>${esc(arms.both_names)}</b>.
  <b>${esc(arms.only_goldens?.length ?? 0)}</b> are reached by theirs alone and
  <b>${esc(arms.only_corpus?.length ?? 0)}</b> by this corpus alone; the list is in
  <code>corpus/goldens.json</code>.
</p>`}`}`;
}

function sightingCards(sightings) {
  return `<h2 id="sightings">The SDK defects, one by one</h2>
${sightings.sightings.map((s) => `<div class="finding">
  <div class="top">
    <span class="fid">${esc(s.id)}</span>
    <span class="ftitle">${esc(s.title)}</span>
    <span class="tags">affects ${esc(s.affects)} &middot; fixed in ${esc(s.fixed_in)}</span>
  </div>
  <dl>
    <dt>why it matters</dt><dd>${esc(s.why_it_matters)}</dd>
    ${sightings.builds.filter((b) => s.results[b.id]?.detail).map((b) => `<dt>${esc(b.id)}</dt><dd${s.results[b.id].verdict === 'mishandled' ? ' class="bad"' : ''}>${esc(s.results[b.id].detail)}</dd>`).join('\n    ')}
  </dl>
</div>`).join('\n')}`;
}

function measuredHtml(measured) {
  const rows = Object.entries(measured);
  if (!rows.length) return '';
  return `<h2 id="measured">When each of these was measured</h2>
<div class="mwrap"><table class="matrix">
  <caption class="visually-hidden">When each measurement was taken</caption>
  <tbody>
  ${rows.map(([what, when]) => `<tr><th scope="row" class="sname">${esc(what)}</th><td class="sid">${
    when ? stamp(when) : 'not measured in this checkout'}</td></tr>`).join('\n  ')}
  </tbody>
</table></div>
<p>Each date is read from the file that measurement writes. A finding can be fixed and a schema can
  gain an arm between one run and the next.</p>`;
}

/**
 * The ledger's answer, in a sentence, for the public-network cross-check.
 *
 * Only the shapes with a cross-check case get prose. Anything else falls back
 * to the raw object, because inventing a phrasing for an answer this function
 * has not been taught would be worse than showing the data.
 */
export function summarise(shape, answer) {
  if (!answer || typeof answer !== 'object') return String(answer);

  if (shape === 'H1' && answer.amount_stroops !== undefined) {
    const stroops = BigInt(answer.amount_stroops);
    const units = `${stroops / 10000000n}.${String(stroops % 10000000n).padStart(7, '0')}`;
    return `${units} XLM was transferred (${answer.amount_stroops} stroops), from the operation result`;
  }

  if (shape === 'H6' && answer.balance_id !== undefined) {
    return `the balance was assigned the identity ${answer.balance_id}, by the operation result`;
  }

  if (shape === 'D5' && Array.isArray(answer.failed_operations)) {
    const parts = answer.failed_operations.map((f) => (f.operation
      ? `operation ${f.index} (${f.operation}) failed with ${f.code}`
      : `operation ${f.index} failed with ${f.code}`));
    const total = (answer.operation_results ?? []).length;
    return `${parts.join('; ')}, out of ${total} operation${total === 1 ? '' : 's'} in the transaction`;
  }

  return JSON.stringify(answer);
}
