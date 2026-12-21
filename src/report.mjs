// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The report page, generated from a run rather than written by hand.
//
// Every figure on it comes out of result.json, and every row carries the
// transaction hash its verdict was measured from, so that a reader who
// distrusts the page can go and check the ledger instead.

import { ALL_PAGES, head, shellOpen, shellClose, panelState } from './shell.mjs';

const ESCAPE = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESCAPE[c]);

const VERDICT_LABEL = {
  handled: 'handled',
  crashed: 'crashed',
  wrong: 'wrong',
  undefined: 'not covered',
  // Deliberately not phrased as a shortcoming of anything. The cell is empty
  // because the question could not be put, and the wording has to carry that on
  // its own: a reader scanning the matrix sees the word before the explanation.
  unmeasured: 'not measured',
};

/**
 * A transaction hash, linked to the record a reader can check it against.
 *
 * The page is full of hashes and none of them was clickable, so anyone wanting
 * to verify a finding had to copy sixty-four characters into an explorer. The
 * link goes to the network's own Horizon record rather than to a third-party
 * explorer, which is the better target here for a reason: for three of the
 * four findings, the record the link opens is the one with the field missing
 * from it. The claim and the evidence are the same page.
 */
function hashLink(hash, network = 'testnet') {
  const base = network === 'public' || network === 'mainnet'
    ? 'https://horizon.stellar.org'
    : 'https://horizon-testnet.stellar.org';
  return `<a class="hash tx" href="${base}/transactions/${esc(hash)}"
    rel="noreferrer noopener" target="_blank"
    title="open this transaction's record on ${esc(network)} Horizon">${esc(hash)}</a>`;
}

export function buildReport(result, corpus, sightings = null, crosscheck = null) {
  // Both of these are read from disk by the caller inside a try that forgives a
  // parse error, which left the structurally wrong file as the dangerous case:
  // a sightings document with no builds list, or a crosscheck with no cases,
  // threw a TypeError out of the middle of this function after the whole run
  // had been measured, and the trace named a line of HTML rather than the file
  // that was wrong. These files are written by the project's own measurements,
  // so one that is present and unreadable means a measurement broke, and the
  // right answer is to say which file and stop.
  const needs = (doc, name, keys) => {
    if (doc === null || doc === undefined) return;
    const bad = !doc || typeof doc !== 'object' || Array.isArray(doc)
      ? 'is not a document'
      : keys.filter((k) => !Array.isArray(doc[k])).length
        ? `carries no ${keys.filter((k) => !Array.isArray(doc[k])).join(' and no ')}`
        : null;
    if (bad) {
      const e = new Error(`${name} ${bad}, so the page cannot be built from it; `
        + 're-run the measurement that writes it');
      e.reportFault = true;
      throw e;
    }
  };
  needs(sightings, 'out/sightings.json', ['builds', 'sightings']);
  needs(crosscheck, 'crosscheck/result.json', ['cases']);

  // A wrong cell is an accusation, and SECURITY.md promises it reaches the
  // maintainers before it reaches this page. That promise was kept by hand and
  // broken: five findings were published first and reported never, and four of
  // the five turned out to be wrong. So the page refuses to carry one.
  //
  // This is the check that makes the order real rather than stated. It is the
  // last thing between a mistake in an adapter and somebody else's name on a
  // defect, which this project calls the most serious output it can produce.
  const undisclosed = (result.cells ?? [])
    .filter((c) => c.verdict === 'wrong' && !c.adapter_fault)
    .filter((c) => {
      const status = corpus.disclosures?.[`${c.shape}/${c.subject}`]?.status;
      return !status || status === 'none';
    });
  if (undisclosed.length) {
    const e = new Error('this run grades '
      + `${undisclosed.length === 1 ? 'a cell' : `${undisclosed.length} cells`} wrong with `
      + 'nothing in corpus/disclosures.json to say the maintainers have been told: '
      + `${undisclosed.map((c) => `${c.shape}/${c.subject}`).join(', ')}. `
      + 'SECURITY.md promises a report before publication. Report it and record the status, or '
      + 'withdraw the finding, before the page is built.');
    e.reportFault = true;
    throw e;
  }

  // What the ledger holds about this run, if anything does. Passed in with the
  // corpus rather than read here, so that the page has no way to assert a
  // record of its own.
  const attestation = corpus.attestation ?? null;
  const roundtrip = corpus.roundtrip ?? null;
  const goldens = corpus.goldens ?? null;
  // Small numbers are spelled out in this page's prose, so a figure read from
  // a file has to be spelled too, or it reads as a different voice.
  const spell = (n) => ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven',
    'eight', 'nine', 'ten', 'eleven', 'twelve'][n] ?? String(n);
  // The same text as it is written at the start of a sentence. Reasons,
  // gaps and limits are all written as clauses, which is right where they are
  // quoted mid-sentence and wrong where a paragraph opens with one: the
  // ungraded section published "wallet-backend documents that ingestion
  // normalises..." as a paragraph of its own, lowercase, and so did every
  // coverage gap and every limit.
  const opening = (word) => word.charAt(0).toUpperCase() + word.slice(1);
  // The linter's own history, read from the file it writes rather than typed
  // into this paragraph. It said "three times" and "then 27" long after the
  // check had been corrected five times and come down to ten.
  const linterRuns = (corpus.linterRuns ?? 0);
  const linterFirst = (corpus.linterFirst ?? 0);
  const linterLast = (corpus.linterLast ?? 0);
  // With no table to read, the paragraph below rendered "the -1 times a real
  // indexer proved them wrong" and "reported 0 findings and now reports 0":
  // spell() falls through to String(n) for anything past twelve, so a negative
  // number went straight onto the page. A figure that cannot be read is not a
  // figure to print, and this page's own rule is that prose must not assert
  // what no file measured.
  if (corpus.linterRuns !== undefined && linterRuns < 1) {
    const e = new Error('linter/MEASURED.md holds no correction table, so the page cannot say '
      + 'how many times the linter was corrected; re-check that file');
    e.reportFault = true;
    throw e;
  }
  const regressions = corpus.regressions?.results ?? [];
  const measured = corpus.measured ?? {};
  const subjects = result.subjects;
  const byShape = new Map();
  for (const cell of result.cells) {
    if (!byShape.has(cell.shape)) byShape.set(cell.shape, new Map());
    byShape.get(cell.shape).set(cell.subject, cell);
  }

  const findings = result.cells
    .filter((c) => c.verdict === 'wrong')
    .sort((a, b) => severityRank(a.severity) - severityRank(b.severity));

  const shapes = corpus.shapes.filter((s) => byShape.has(s.id));
  const groups = [...new Set(shapes.map((s) => s.group))];
  const t = result.tally;
  // Crashes this kit caused rather than observed. Counted separately because a
  // page that lumps them in is overstating what it found.
  const kitFaults = result.cells.filter((c) => c.adapter_fault).length;

  return `<!doctype html>
<html lang="en">
${head({
    title: 'Readback',
    description: ALL_PAGES.find((p) => p.href === 'index.html')?.description ?? '',
    href: 'index.html',
  })}
${(() => {
  // The console replays the run that produced this page. Every line in it is
  // built from a cell of result.json, so it cannot show a request that was
  // never made or an answer nobody gave, and the toolbar says plainly that it
  // is a replay rather than something happening now. The whole log is written
  // into the page, so a reader with no script still sees all of it.
  const st = panelState(result);
  const short = (s, n = 76) => {
    const one = String(s ?? '').replace(/\s+/g, ' ').trim();
    return one.length > n ? `${one.slice(0, n - 1)}\u2026` : one;
  };
  const entries = result.cells
    .filter((c) => c.verdict !== 'undefined')
    .map((c) => {
      const ev = String(c.evidence ?? '').slice(0, 12);
      const live = c.source === 'live';
      const ask = live
        ? `GET /transactions/${ev}\u2026`
        : `decode ${c.shape} \u00b7 ${ev}\u2026`;
      let said;
      if (c.verdict === 'handled') said = short(summarise(c.shape, c.actual));
      else if (c.verdict === 'wrong') said = short(c.detail ?? 'does not match the ledger');
      else said = short(c.detail ?? c.verdict);
      return {
        u: c.subject, v: c.verdict, q: ask, a: said, k: `${c.shape}-${c.subject}`,
        // Whether this cell is the kit's own fault rather than the subject's,
        // so the replay's "measured" tally can exclude it the way
        // runner.isMeasurement does.
        ...(c.adapter_fault ? { f: 1 } : {}),
      };
    });

  const TONE = { handled: 'ok', wrong: 'no', crashed: 'hi', unmeasured: 'hi' };
  const SAID = { handled: 'ok', wrong: 'WRONG', crashed: 'crash', unmeasured: 'skipped' };
  const line = (e, i) => {
    const n = String(i + 1).padStart(3, '0');
    return `<div class="l req"><span class="ix">${n}</span><span class="su">${esc(e.u)}</span>`
      + `<span class="ms">&rarr; ${esc(e.q)}</span><span class="vd"></span></div>`
      + `<div class="l res ${TONE[e.v] ?? ''}"><span class="ix"></span><span class="su"></span>`
      + `<span class="ms">&larr; ${esc(e.a)}</span>`
      + `<span class="vd">${esc(SAID[e.v] ?? e.v)}</span></div>`;
  };

  const elapsed = ((new Date(result.finished) - new Date(result.started)) / 1000).toFixed(3);
  const summary = `<div class="l sys"><span class="ix"></span><span class="su"></span>`
    + `<span class="ms">${result.shape_count} shapes &times; ${result.subjects.length} subjects`
    + ` &middot; ${entries.filter((e) => e.v !== 'unmeasured').length} measured in ${elapsed}s`
    + `</span><span class="vd"></span></div>`
    + `<div class="l sys done"><span class="ix"></span><span class="su"></span>`
    + `<span class="ms">handled ${t.handled} &middot; wrong ${t.wrong} &middot; crashed ${t.crashed}`
    + ` &middot; not covered ${t.undefined}</span><span class="vd"></span></div>`
    + `<div class="l sys"><span class="ix"></span><span class="su"></span>`
    + `<span class="ms">result ${esc(result.result_hash)}</span><span class="vd"></span></div>`;

  return `${shellOpen({
    title: 'Readback',
    // Published as an em dash, which this project does not use, and the
    // guard that forbids them only looked for the literal character and never
    // the HTML entity, so three of them sat on the front page.
    window: `<b>readback</b> &middot; conformance run &middot; ${esc(result.network)}`,
    meta: `corpus ${esc(result.corpus_version)}`,
    current: 'index.html',
    state: st,
  })}
<h1>Read the ledger back, and check the readback.</h1>
<p class="pitch">
  A conformance test kit for software that reads the Stellar ledger.
  ${result.shape_count} rare but entirely valid transactions, each carrying the answer the ledger
  itself recorded. The failure it looks for is not the crash.
  <b>It is the confident wrong number</b>, which tells nobody.
</p>

<div class="who">
  <p class="found">
    This run put <b>${result.shape_count}</b> of them to <b>${result.subjects.length}</b> readers.
    ${(() => {
      const wrong = result.cells.filter((c) => c.verdict === 'wrong').length;
      const handled = result.cells.filter((c) => c.verdict === 'handled').length;
      if (wrong === 0) {
        return `All ${handled} answers that could be graded agreed with the ledger, which is the `
          + 'result this kit is built to be able to state rather than assume.';
      }
      // Counted, not written down. This read "Five of the six readers" as a
      // constant, which was true of the run in front of it and would have
      // printed the same words for any tally in any size of matrix. In a kit
      // whose claim is that every published figure is measured, the lead
      // paragraph was the counterexample.
      const disagreeing = new Set(result.cells
        .filter((c) => c.verdict === 'wrong' || c.verdict === 'crashed')
        .map((c) => c.subject));
      const clean = subjects.length - disagreeing.size;
      return `${handled} answers agreed with the ledger and <b>${wrong}</b> did not. `
        // Capitalised, because it opens a sentence. spell() gives the form a
        // word takes mid-sentence, and interpolating it after a full stop
        // published "1 did not. five of the six readers" on the front page.
        + `${opening(spell(clean))} of the ${spell(subjects.length)} readers disagreed with it `
        + 'nowhere, '
        + 'which is a finding of its own: being able to say that is the point, and it needs the '
        + 'same evidence as a defect.';
    })()}
  </p>

  ${regressions.length ? `<p class="found">
    ${opening(spell(regressions.length))} of these shapes also separate two builds of a real
    indexer.
    ${regressions.map((r) => `<b>${esc(r.shape)}</b> reproduces ${esc(r.issue)} on the commit
    before its fix and passes on the fix itself`).join('; ')}. The same adapter is built against
    both revisions and fed the same bytes, so the defect is shown rather than described:
    <code>npm run regression -- --all</code>.
  </p>` : ''}

  <div class="roles">
    <div class="role">
      <b>You run an indexer or a wallet backend</b>
      <span>Start with the <a href="hardening.html">hardening guide</a>: every claim in it cites
      the shape that produced it and every shape has a transaction on the ledger. Then
      <a href="try.html#grade-an-answer">grade your own answers</a> against the same bytes, or serve the
      whole corpus to your pipeline with <code>npm run serve</code>.</span>
    </div>
    <div class="role">
      <b>You maintain an SDK</b>
      <span>Wire your reader in with about twenty lines and it joins the matrix beside the
      ${result.subjects.length} already there. The
      <a href="sightings-catalogue.html">sightings</a> are defects
      already published against SDKs, each reproduced here on the release before its fix.</span>
    </div>
    <div class="role">
      <b>You work on the protocol</b>
      <span>The <a href="manifest.html">manifest</a> says, per protocol change, which shapes
      cover it and which of its union arms nothing reaches. The
      <a href="coverage.html">coverage</a> page says the same across the whole schema, and names
      what the measurement itself cannot see.</span>
    </div>
  </div>
</div>

<div class="console">
  <div class="tb">
    <span class="tt">$ readback run &middot; replaying the run of ${esc(st.started)}, nothing is fetched now</span>
    <button class="btn" type="button" data-act="replay">&#9654; replay</button>
    <button class="btn" type="button" data-act="end">skip</button>
  </div>
  <div class="out" id="out" role="log" aria-label="the recorded run, replayed">
${entries.map(line).join('\n')}
${summary}
  </div>
</div>
<p class="figcap">Every line is a cell of the run: the question put to a reader, and what came
back. Each line says <code>ok</code> or <code>WRONG</code>; the colour repeats that and is not the only way to read it. The matrix below fills in as the replay
reaches each cell. There is also
<a href="https://www.youtube.com/watch?v=MAmKS79Iu5A">ninety seconds of this page working</a>,
filmed from the site itself rather than mocked up, on the corpus above: the digest in the
sidebar of the film is the digest on this page. Nothing in it is a mockup, and the replay is
stepped by a fake clock so the cut is frame-accurate rather than whatever the machine managed
that second.</p>

<div class="ways">
  <div class="way">
    <b>Grade an answer</b>
    <span>Run your indexer, paste what it said for any of the ${result.shape_count} shapes, and
    get the verdict this kit would have given it, with the ledger's own figure beside yours.</span>
    <a href="try.html#grade-an-answer">grade an answer &rarr;</a>
  </div>
  <div class="way">
    <b>Lint your Go source</b>
    <span>Drop a file on the page. The three ingestion mistakes the request for proposals names,
    read inside your browser, with nothing uploaded anywhere.</span>
    <a href="try.html#lint-go-source">lint Go source &rarr;</a>
  </div>
  <div class="way">
    <b>Put your reader on this matrix</b>
    <span>About twenty lines for the first shape, and no network or account, because the fixtures
    carry the bytes and the answer. Then your column sits beside these
    ${subjects.length}.</span>
    <a href="adapters.html">measure your own &rarr;</a>
  </div>
</div>
<script type="application/json" id="runlog">${JSON.stringify(entries).replace(/</g, '\\u003c')}</script>
`;
})()}


<p style="color:var(--dim);max-width:46rem;margin-top:0">
  In aviation a readback is the instruction repeated back to the controller, so that a
  misunderstanding surfaces before it matters. This asks each piece of ledger-reading software to
  read the Stellar ledger back, and checks the readback against what the ledger itself recorded.
  Everything below comes out of the latest run, and every figure carries the transaction it was
  measured from.
</p>

<div class="stats">
  <div class="stat"><span class="k">Shapes</span><span class="n">${result.shape_count}</span>
       <span class="s">corpus ${esc(result.corpus_version)}</span></div>
  <div class="stat"><span class="k">Measured</span><span class="n">${t.measured}</span>
       <span class="s">of ${t.cells} cells</span></div>
  <div class="stat"><span class="k">Subjects</span><span class="n">${result.subjects.length}</span>
       <span class="s">${esc(result.subjects.map((x) => x.id).join(', '))}</span></div>
  <div class="stat"><span class="k">Disagreements</span><span class="n ${t.wrong ? 'bad' : ''}">${t.wrong}</span>
       <span class="s">${t.handled} agreed, ${t.crashed} crashed${kitFaults ? ` (${kitFaults} this kit)` : ''}, ${t.undefined} not covered${t.unmeasured ? `, ${t.unmeasured} not measured` : ''}</span></div>
  <div class="stat"><span class="k">Network</span><span class="n" style="font-size:1.05rem">${esc(result.network)}</span>
       <span class="s">${esc(result.finished.slice(0, 10))} ${esc(result.finished.slice(11, 19))}Z</span></div>
</div>

${!result.measurement ? '' : `<p style="color:var(--dim);font-size:.86rem;max-width:44rem">
  ${result.measurement.frozen} of these measurements read bytes frozen into this repository, and
  stay true for as long as those bytes do. ${result.measurement.live} were taken against a
  running service
  ${result.measurement.live_subjects.length ? `(<code>${result.measurement.live_subjects.map(esc).join('</code>, <code>')}</code>)` : ''}
  at the time above, and say nothing about that service afterwards. If a maintainer fixes
  something tomorrow, this page will not know. Re-run it to find out.
  ${crosscheck ? 'The corpus is testnet; whether the findings hold on the public network is'
    + ' <a href="#public">measured separately</a> rather than assumed.' : ''}
</p>`}

${(() => {
  // One shape, told as a story, before any table. A visitor who reads nothing
  // else should still leave knowing what this project is for.
  const cells = result.cells.filter((c) => c.shape === 'H1');
  if (!cells.length) return '';
  const truth = corpus.fixtures.H1?.truth;
  const shape = corpus.shapes.find((s) => s.id === 'H1');
  const agreed = cells.filter((c) => c.verdict === 'handled');
  const failed = cells.filter((c) => c.verdict === 'wrong');
  // The ingestion layer is called out by itself. A decoder getting this right
  // says the bytes are readable; the layer the ecosystem's own indexers are
  // built on getting it right says the answer was available all along to the
  // very organisation whose API omits it, which is a different argument.
  const pipeline = cells.filter((c) => c.subject_class === 'pipeline' && c.verdict === 'handled');
  const decoders = agreed.filter((c) => c.subject_class === 'sdk');
  if (!truth || !failed.length) return '';
  const stroops = BigInt(truth.answer.amount_stroops ?? '0');
  const units = `${stroops / 10000000n}.${String(stroops % 10000000n).padStart(7, '0')}`;
  return `<h2>The clearance, and the readback</h2>
<div class="card">
  <div class="chead">
    <p class="t">${esc(shape.question)}</p>
    <p class="d hash">${esc(cells[0].evidence)}</p>
  </div>
  <div class="cbody flush"><div class="echo">
    <div class="row origin">
      <div class="who">the ledger</div>
      <div>
        <div class="said">${esc(units)}</div>
        <div class="note">XLM, read from the transaction result with the canonical decoder. This
          is the value every reader below is repeating back.</div>
      </div>
    </div>
    <div class="row">
      <div class="who">${esc(decoders.map((c) => c.subject).join(' · '))}</div>
      <div>
        <div class="said">${esc(units)}</div>
        <div class="note"><span class="mark">matches</span> &middot; ${decoders.length}
          decoder${decoders.length === 1 ? '' : 's'} in ${`${spell(decoders.length)} language${decoders.length === 1 ? '' : 's'}`},
          ${decoders.length === 1 ? 'it reaches' : 'all reaching'} the amount in the result.</div>
      </div>
    </div>
    ${!pipeline.length ? '' : `<div class="row">
      <div class="who">${esc(pipeline.map((c) => c.subject).join(' · '))}</div>
      <div>
        <div class="said">${esc(units)}</div>
        <div class="note"><span class="mark">matches</span> &middot; the ingestion layer the
          ecosystem's own indexers are built on, deriving the transfer with its amount.</div>
      </div>
    </div>`}
    <div class="row">
      <div class="who">${esc(failed[0].subject)}</div>
      <div>
        <div class="said off">no amount at all</div>
        <div class="note"><span class="mark off">no readback</span> &middot; the record names an
          account and a destination. There is no amount field on it to disagree with.</div>
      </div>
    </div>
  </div></div>
</div>
<p>
  An account merge moves an entire balance and the operation never says how much. The figure
  exists only in the transaction result. Software that walks operations and stops there reports
  this transfer as zero, and the error is the whole balance of the account that closed. Nothing
  crashes. Nothing warns. That is the kind of failure this corpus is built to find, fifty-four
  times over.
</p>
${!pipeline.length ? '' : `<p>
  The third line is the one worth a second look. ${esc(pipeline.map((c) => c.subject).join(', '))}
  is not a third-party decoder: it is the ingestion library the same organisation publishes, the
  one wallet-backend and stellar-etl and most of the ecosystem's pipelines are built on. It
  derives this merge as a transfer and puts the amount in it. So the figure was never
  unavailable, and this is not a reading of ours against theirs. It is one of their surfaces
  against another.
</p>`}`;
})()}

${/* Outside the block above. The heading used to be the last line of a
     template that returns an empty string when H1 has no wrong cell, so when
     F-001 was withdrawn the heading vanished and the two paragraphs that
     belong under it were left on the page with nothing above them. A heading
     is not part of the story it introduces. */ ''}<h2>Where to start</h2>
<p>
  If you maintain something that reads the Stellar ledger, there are two ways in and they lead
  to different places.
</p>
<p>
  <b>Read what this run found.</b> The <a href="hardening.html">hardening guide</a> is organised
  the way the mistakes happen rather than the way the protocol is documented, and every item
  names the shape that produced it, so you can reproduce the failure before changing anything.
</p>
<p>
  <b>Put your own reader on this matrix.</b> The corpus needs no network and no account, because
  the fixtures carry the raw XDR and the answer the ledger recorded. So measuring your own
  software is a local run on a laptop, and the first shape is about twenty lines:
  <a href="adapters.html">measuring your own reader</a> is the whole of what it takes. Your
  verdicts come back carrying the transaction hash each one was measured from, the same as the
  ones below.
</p>
<p>
  <b>Or try it without installing anything.</b> Run your indexer, paste what it answered for one
  shape, and <a href="try.html">get the verdict this kit would have given it</a>, from this
  page's copy of the same grader. The JavaScript subject will also run in your browser over the
  frozen corpus, so you can watch what a subject does before writing one.
</p>

<h2>How a verdict is reached</h2>
<p>
  Every expected answer comes from the canonical decoder, the same Rust implementation the network
  runs, and is frozen into the corpus alongside the raw XDR. No subject is ever its own authority.
  A subject is then asked the shape's question and graded on its reply.
</p>
<p>
  The distinction that matters is between <span class="v crashed">crashed</span> and
  <span class="v wrong">wrong</span>. Software that stops tells somebody. Software that returns a
  confident wrong number tells nobody, and the error travels downstream into balances and
  reconciliations. A field that a service simply does not carry counts as wrong, because the
  omission is silent. <span class="v undefined">not covered</span> means the subject has no surface
  for the question at all, so there is nothing to grade.
  ${!t.unmeasured ? '' : `<span class="v unmeasured">not measured</span> is the one verdict that is
  not about the subject: the question could not be put, so the kit has nothing to say. On this run
  that applies to ${t.unmeasured} cell${t.unmeasured === 1 ? '' : 's'}.`}
</p>

<h2>Subjects</h2>
<div class="mwrap">
<table class="matrix">
  <thead><tr><th>Subject</th><th scope="col">Class</th><th scope="col">What it is</th></tr></thead>
  <tbody>
  ${subjects.map((s) => `<tr><th scope="row" class="sid">${esc(s.id)}</th><td class="sid">${esc(s.subject_class)}</td><td class="sname">${esc(s.describe)}${s.version ? ` <span class="hash">${esc(s.version)}</span>` : ''}</td></tr>`).join('\n  ')}
  </tbody>
</table>
</div>

<p>
  These are the readers wired up here, and they are not the point. The software you maintain is:
  <a href="adapters.html">put it on this matrix</a>.
</p>

${(() => {
  const x = crossLanguage(result);
  if (!x) return '';
  return `${!sightings ? '' : `<h2>Does the kit catch defects anyone has confirmed</h2>
<p>
  A conformance kit that finds nothing anyone has confirmed is hard to trust. These are published
  defects of the JavaScript SDK, each checked against the release it was in and the release that
  fixed it. The thing to look for is the diagonal: present where the changelog says it was
  present, gone from the fix onwards.
</p>
<p class="note">
  The three words in this table are what each build does with the input, and not the five verdicts
  the matrix above uses: <b class="v handled">ok</b> reads it correctly,
  <b class="v refused">refused</b> rejects it with an error rather than reading it wrongly, and
  <b class="v wrong">mishandled</b> reads it and gets it wrong. Only the last is the defect.
</p>
<div class="mwrap">
<table class="matrix">
  <thead><tr><th scope="col">Sighting</th><th scope="col">Fixed in</th>${sightings.builds.map((b) => `<th scope="col">${esc(b.id)}</th>`).join('')}</tr></thead>
  <tbody>
  ${sightings.sightings.map((s) => `<tr><th scope="row" class="sid">${esc(s.id)}</th><td class="sid">${esc(s.fixed_in)}</td>${
    sightings.builds.map((b) => {
      const v = s.results[b.id]?.verdict ?? 'unavailable';
      // ok and refused both came out as handled green, so two different
      // behaviours looked identical in the one place a reader scans.
      const klass = v === 'mishandled' ? 'wrong'
        : v === 'crashed' ? 'crashed'
          : v === 'unavailable' ? 'undefined'
            : v === 'refused' ? 'refused'
              : 'handled';
      return `<td><span class="v ${klass}">${esc(v)}</span></td>`;
    }).join('')}</tr>`).join('\n  ')}
  </tbody>
</table>
</div>
<div class="tally">
  <div><b class="${sightings.reproduced === sightings.total ? '' : 'bad'}">${sightings.reproduced} of ${sightings.total}</b><small>reproduced as published</small></div>
  ${sightings.unverified ? `<div><b class="bad">${sightings.unverified}</b><small>not checked, because a pinned build would not load</small></div>` : ''}
</div>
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
</div>`).join('\n')}

`}<h2>Do the decoders agree with each other</h2>
<p>
  The expected answers in this corpus come from the canonical decoder, and the obvious question
  is whether that decoder is right. ${esc(String(x.decoders.length))} independent decoders in this
  run read the same stored bytes in different languages:
  ${x.decoders.map((d) => `<code>${esc(d)}</code>`).join(', ')}.
  ${esc(String(x.shapes))} shapes were answered by at least two of them.
</p>
<div class="tally">
  <div><b>${x.agreed}</b><small>agreed</small></div>
  <div><b class="${x.disagreed.length ? 'bad' : ''}">${x.disagreed.length}</b><small>disagreed</small></div>
</div>
${x.disagreed.length === 0
    ? `<p>Every shape read by more than one decoder produced the same verdict in each of them. An
       expected answer that several implementations reproduce independently is an expected answer
       rather than one library's opinion.</p>`
    : `<p>These shapes were read differently depending on the decoder, which is a question about
       this corpus before it is a question about anybody's software:</p>
       <div class="mwrap"><table class="matrix"><tbody>${x.disagreed.map((d) => `<tr><td class="sid">${esc(d.shape)}</td><td class="sname">${esc(JSON.stringify(d.verdicts))}</td></tr>`).join('')}</tbody></table></div>`}

<h2 id="linter">A linter, for the mistakes that are in the code rather than in the bytes</h2>
<p>
  Some ingestion defects do not need a transaction to find them. They are visible in the source:
  a union arm read without testing the discriminant, a walk over a structure whose depth the
  sender chose and nothing bounds, a list of who took part built from who was asked rather than
  from whose balance moved. This repository carries a linter for exactly those three, which are
  the three the request for proposals names, and no others.
</p>
<p>
  It writes SARIF as well as text, so the findings arrive on the pull request that introduced the
  line, beside the line, without anybody installing anything. Every one of them is emitted at
  note level rather than warning, and that is a decision rather than modesty: this tool cannot
  know a program is wrong, and a linter that puts red marks on correct code in somebody else's
  repository is switched off, after which it finds nothing at all.
</p>
<p>
  It reads Go with the standard library alone, so it needs no build, no module resolution and no
  network, and it runs over a repository it has never seen or over code that does not compile. A
  finding is a place where correctness rests on an assumption the tool cannot see established.
  It is not a defect, and every finding carries what it would take to be sure.
</p>
<p>
  What is worth reading is not the checks but the ${spell(linterRuns - 1)} rounds of being proved
  wrong by real code. Pointed at stellar/wallet-backend it reported ${linterFirst} findings and
  now reports ${linterLast}, after it turned out not to know that a discriminant is not always
  spelled the same way, that a package constructor is not a union read, that a function which
  only tests an outcome or delegates is not a read, that an arm can be established by whoever
  calls the function rather than only inside it, and that a guard clause establishes it as
  firmly as a switch case.
  <a href="linter.html">Every correction is published</a>, with what each cost.
</p>

<h2>Conformance matrix</h2>`;
})()}
${(result.subjects_skipped ?? []).length === 0 ? '' : `<p style="color:var(--dim);font-size:.86rem">
  Left out of this run: ${result.subjects_skipped.map((s) => `<code>${esc(s.id)}</code> (${esc(s.reason)})`).join(', ')}.
  A reader nobody could run is left out rather than filling the matrix with cells nobody measured.
</p>`}
<div class="legend">
  <span><span class="v handled">handled</span> agrees with the ledger</span>
  <span><span class="v crashed">crashed</span> raised an error</span>
  <span><span class="v wrong">wrong</span> disagrees, and says nothing</span>
  <span><span class="v undefined">&ndash;</span> not covered: this kit did not ask, or the reader has no surface for it &middot; hover a cell for which</span>
  ${t.unmeasured ? '<span><span class="v unmeasured">not measured</span> the question could not be put</span>' : ''}
</div>
${!t.adapter_scope ? '' : `<p class="note">
  Not covered is the largest number here, and ${t.adapter_scope} of those ${t.undefined} are this
  kit's gap rather than the reader's: the adapter was written for part of the corpus and has
  never put those questions. The rest are the reader's own: a surface that carries no trace of
  the question at all. The difference matters because a sparse column under a library's name
  reads as a sparse library, and most of these libraries can answer more than this kit asks.
  Each cell says which it is when you hover it, and the run document marks them
  <code>adapter_scope</code>.
</p>`}
<div class="card m"><div class="cbody flush"><div class="mwrap">
<table class="matrix">
  <thead>
    <tr><th>Shape</th><th scope="col">Name</th>${subjects.map((s) => `<th>${esc(s.id)}</th>`).join('')}</tr>
  </thead>
  <tbody>
${groups.map((g) => {
    const rows = shapes.filter((s) => s.group === g).map((s) => {
      const cells = subjects.map((sub) => {
        const c = byShape.get(s.id).get(sub.id);
        // A crash this kit caused is labelled as this kit's, not the
        // subject's. The flag was being set and never shown, which left a
        // defect of ours sitting on somebody else's row.
        const verdict = c?.verdict ?? 'undefined';
        const label = c?.adapter_fault
          ? 'kit fault'
          // A cell with nothing to report is a dash, the way a test matrix
          // shows absent data. Spelling it out filled the grid with the same
          // two words two hundred times and buried the cells that matter.
          : (verdict === 'undefined' ? '&ndash;' : VERDICT_LABEL[verdict]);
        const klass = c?.adapter_fault ? 'unmeasured' : (c?.verdict ?? 'undefined');
        const why = c?.adapter_fault ? ' title="a fault in this kit, not in the subject"' : '';
        // Which kind of not-covered, because the two are not the same claim and
        // this said the harsher one about both. 188 of the 210 uncovered cells
        // are this kit's adapter never putting the question; a reader hovering
        // one of those was told the library has no surface for it, about
        // libraries that answer it perfectly well. The page body draws the
        // distinction and the tooltip contradicted it.
        const title = verdict === 'undefined' && !c?.adapter_fault
          ? (c?.adapter_scope
            ? ' title="not covered: this kit\'s adapter does not put this question to this '
              + 'reader. It is this project\'s gap, not the reader\'s"'
            : ' title="not covered: this reader has no surface for this question"')
          : why;
        return `<td><span class="v ${esc(klass)}" id="v-${esc(s.id)}-${esc(sub.id)}"${title}>${label === '&ndash;' ? label : esc(label)}</span></td>`;
      }).join('');
      const partial = corpus.fixtures[s.id]?.truth?.gap ? ' <span class="hash">partial</span>' : '';
      return `    <tr><td class="sid">${esc(s.id)}</td><td class="sname">${esc(s.name)}${partial}</td>${cells}</tr>`;
    }).join('\n');
    return `    <tr class="grp"><td colspan="${2 + subjects.length}">${esc(g)} &middot; ${esc(corpus.groups[g])}</td></tr>\n${rows}`;
  }).join('\n')}
  </tbody>
</table>
</div></div></div>

${(() => {
  // Provenance, stated before the findings rather than left to be asked about.
  // The first question anyone sensible asks of a corpus is where it came from,
  // and the answer here is unusual enough to be worth saying plainly: these
  // transactions were not found, they were made.
  const p = corpus.provenance;
  if (!p) return '';
  const fx = Object.values(corpus.fixtures);
  if (!fx.length) return '';
  const captured = fx.map((f) => f.captured_at).filter(Boolean).sort();
  const created = fx.flatMap((f) => f.transactions.map((t) => t.created_at)).filter(Boolean).sort();
  const ledgers = fx.flatMap((f) => f.transactions.map((t) => t.ledger)).filter(Number.isFinite);
  const day = (iso) => String(iso).slice(0, 10);
  const time = (iso) => String(iso).slice(11, 16);
  const span = created.length && day(created[0]) === day(created.at(-1))
    ? `on ${day(created[0])} between ${time(created[0])} and ${time(created.at(-1))} UTC`
    : `between ${day(created[0] ?? '')} and ${day(created.at(-1) ?? '')}`;
  // This said "at HH:MM UTC the same day", taking the last capture time and
  // asserting the day. Neither held: the transactions were written across two
  // days and the fixtures were frozen across four, one of them re-captured
  // later to correct it. A provenance paragraph is the one place in the kit
  // where a tidy sentence is worth least.
  const frozenSpan = (caps, made) => {
    if (!caps.length) return 'immediately afterwards';
    const first = caps[0];
    const last = caps.at(-1);
    if (day(first) === day(last)) {
      return day(first) === day(made[0] ?? '')
        ? `at ${time(last)} UTC the same day`
        : `on ${day(last)}`;
    }
    return `between ${day(first)} and ${day(last)}, as each shape's check passed`;
  };

  return `<h2 id="provenance">Where this data came from</h2>
<p>
  These transactions were not found, they were made. Nothing here was selected out of existing
  traffic, because the shapes worth testing almost never occur on their own: that is what makes
  them worth testing. For each of the ${corpus.shapes.length} shapes an account was created and
  funded on ${esc(p.network ?? 'the test network')}, and a transaction was built to produce
  exactly that shape and nothing else. ${p.transactions} transactions in all, written
  ${esc(span)}${ledgers.length ? `, into ledgers ${Math.min(...ledgers)} to ${Math.max(...ledgers)}` : ''},
  and frozen into fixtures ${esc(frozenSpan(captured, created))}.
</p>
<p>
  A fixture is written only after the transaction has been read back and the shape&rsquo;s own
  check has found the shape in it. That is the one guarantee this corpus makes about itself: no
  fixture asserts something the ledger does not carry.
</p>
<p>
  Nothing here was found. Every transaction named on this page was constructed by this
  repository, by <code>generate/build.mjs</code>, which creates and funds the accounts each shape
  needs and submits the transactions that carry it. The builder does not get to decide whether it
  succeeded: the hash goes to capture, capture re-reads the transaction from the network and runs
  the shape&rsquo;s own check against the bytes, and a build that fails leaves the corpus exactly
  as it was. So the generator can produce a corpus that is wrong only by producing one that is
  empty. It also means a reader can rebuild all of this rather than take it on trust, and that a
  network reset is something to re-run rather than something to fear.
</p>
${!p.epoch ? '' : `<p>
  One consequence is worth stating before anyone discovers it the hard way. ${esc(p.network === 'testnet' ? 'Testnet' : 'The test network')}
  is cleared to the genesis ledger a few times a year, which removes every transaction named here
  from Stellar Core, Horizon and the RPC. The current epoch began
  <b>${esc(String(p.epoch.began).slice(0, 10))}</b>, read from the oldest ledger the network still
  served. The fixtures survive a reset, because they hold the bytes. What does not survive is the
  ability to ask the network about these transactions, so after a reset the
  ${esc(result.subjects.filter((s) => s.subject_class === 'api').map((s) => s.id).join(' and ') || 'service')}
  column reports every shape as <span class="v unmeasured">not measured</span> rather than as a
  finding. A kit that blamed a service for a network it does not control would be committing the
  exact fault it was built to describe.
</p>`}

`;
})()}
${!crosscheck ? '' : (() => {
  const b = crosscheck.builds ?? {};
  const held = crosscheck.cases.filter((c) => c.reproduced === true);
  const fixed = crosscheck.cases.filter((c) => c.reproduced === false);
  const broken = crosscheck.cases.filter((c) => c.error);
  return `<h2 id="public">Does this hold on the public network?</h2>
<p>
  Everything above was measured on testnet. That is a deliberate choice: constructing fifty-four
  edge cases on the public network would mean spending real money and writing junk into a ledger
  other people depend on. It also invites a fair objection, which is that a defect seen on testnet
  might already be fixed on the network that matters. Two measurements answer it.
</p>
<p>
  First, whether the two networks are served by the same software, which decides what a case
  measured on one says about the other. Each Horizon deployment publishes the commit it was
  built from at its own root, and on
  ${esc(String(crosscheck.measured_at).slice(0, 10))} they reported this:
  ${crosscheck.same_build
    ? 'one build serving two ledgers, so a behaviour of the code is a behaviour of both.'
    : 'two different builds, so nothing measured on one network transfers to the other by '
      + 'assumption and each case below stands on the traffic it was found in.'}
</p>
<div class="mwrap">
<table class="matrix">
  <thead><tr><th>Network</th><th scope="col">Horizon build</th><th scope="col">Core</th><th scope="col">Protocol</th></tr></thead>
  <tbody>
  ${Object.entries(b).map(([name, d]) => `<tr><td class="sid">${esc(name)}</td><td class="sname"><span class="hash">${esc(d.horizon_version)}</span></td><td class="sname">${esc(d.core_version)}</td><td class="sid">${esc(String(d.current_protocol_version))}</td></tr>`).join('\n  ')}
  </tbody>
</table>
</div>
<p>
  ${crosscheck.same_build
    ? 'The build identifiers match down to the commit, so the two deployments are not two versions'
      + ' of Horizon. They are one build serving two ledgers. A behaviour of the code is therefore'
      + ' a behaviour of both, and the only thing testnet changes is which transactions exist.'
    : 'The build identifiers differ, so nothing measured on one network transfers to the other by'
      + ' assumption. Each case below is measured on the public network directly.'}
</p>
<p>
  Second, the mechanism behind each finding was looked for in real public-network traffic. These
  are transactions nobody constructed: ordinary activity, picked out of recent ledgers. For each
  one the ledger&rsquo;s own answer comes from the canonical decoder, and the public Horizon is
  then asked the same question the same way.
</p>
<div class="tally">
  <div><b class="${held.length ? 'bad' : ''}">${held.length}</b><small>mechanisms still occur</small></div>
  <div><b>${fixed.length}</b><small>no longer reproduce</small></div>
  <div><b class="${broken.length ? 'bad' : ''}">${broken.length}</b><small>could not be measured</small></div>
</div>
<p>
  A case here shows that a mechanism occurs in ordinary public traffic. Whether the finding
  built on it still stands is a separate question, and the two were conflated: this block read
  &ldquo;still hold&rdquo; over cases whose findings had been retracted, because the check asks
  Horizon&rsquo;s operations endpoint and the retraction was about its effects endpoint. Each
  case now carries the status of its finding, and
  ${crosscheck.summary?.reproduced_and_open ?? 0} of the
  ${esc(held.length)} belong to a finding that is still open.
</p>
${crosscheck.cases.map((c) => c.error
    ? `<div class="finding"><div class="top"><span class="fid">${esc(c.shape)}</span><span class="ftitle">could not be measured</span></div><dl><dt>reason</dt><dd>${esc(c.error)}</dd></dl></div>`
    : `<div class="finding">
  <div class="top">
    <span class="fid">${esc(c.shape)}</span>
    <span class="ftitle">${esc(c.asks)}</span>
    <span class="tags">public network &middot; ledger ${esc(String(c.ledger))} &middot; ${esc(String(c.created_at).slice(0, 10))}${
  c.finding_status ? ` &middot; ${esc(c.finding)} ${esc(c.finding_status)}` : ''}</span>
  </div>
  <dl>
    <dt>transaction</dt><dd>${hashLink(c.hash, 'public')}</dd>
    <dt>the ledger says</dt><dd>${esc(summarise(c.shape, c.ledger_answer))}</dd>
    <dt>Horizon serves</dt><dd${c.reproduced && c.finding_status !== 'withdrawn' ? ' class="bad"' : ''}>${esc(c.horizon_answer.absent ?? JSON.stringify(c.horizon_answer.value))}</dd>
    ${c.finding_status === 'withdrawn' ? `<dt>finding</dt><dd>${esc(c.finding)} was withdrawn. The mechanism above still occurs, and the question was asked of the operations endpoint, which is the reading the retraction corrected. It is kept here as the mechanism it demonstrates, not as a defect.</dd>` : ''}
    ${c.horizon_answer.record_fields ? `<dt>fields on that record</dt><dd><span class="hash">${esc(c.horizon_answer.record_fields.join(', '))}</span></dd>` : ''}
    <dt>why it happens</dt><dd>${esc(c.mechanism)}</dd>
    <dt>reproduce</dt><dd><span class="hash">curl -s ${esc(b.public?.base ?? 'https://horizon.stellar.org')}/transactions/${esc(c.hash)}</span></dd>
  </dl>
</div>`).join('\n')}
${(crosscheck.not_reproduced ?? []).length === 0 ? '' : `<p>
  Not every finding has a naturally occurring counterpart, and the honest thing is to name the
  gaps rather than let the count above speak for all of them:
</p>
<div class="mwrap"><table class="matrix"><tbody>
  ${crosscheck.not_reproduced.map((n) => `<tr><td class="sid">${esc(n.shape)}</td><td class="sname">${esc(n.reason)}</td></tr>`).join('\n  ')}
</tbody></table></div>`}
<p style="color:var(--dim);font-size:.86rem;max-width:42rem">
  These cases reproduce the mechanism a finding rests on, not the whole shape. A shape pins down a
  precise combination, and most of the fifty-four exist because somebody built them on purpose.
  Measured ${esc(String(crosscheck.measured_at).slice(0, 19))}Z against the public network with
  <code>npm run crosscheck</code>, which rewrites these figures from scratch.
</p>

`;
})()}
<h2 id="findings">Findings</h2>
${findings.length === 0
    ? '<p>No subject disagreed with the ledger in this run.</p>'
    : findings.map((c) => {
      const shape = corpus.shapes.find((s) => s.id === c.shape);
      // From the register, never from this list's order. An unregistered
      // finding is shown by the only name that is certainly its own rather than
      // given a number that may belong to something else.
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
    <dt>the subject says</dt><dd class="bad">${esc(
      // The number, not the complaint. A value disagreement always sets detail
      // to "disagrees on <keys>", so the fallback was dead and the figure the
      // runner had already stored was never printed. The page's own thesis is
      // that the danger is the confident wrong number, which tells nobody;
      // this is where that number belongs.
      c.actual !== undefined && c.actual !== null && Object.keys(c.actual).length
        ? JSON.stringify(c.actual)
        : (c.detail ?? 'nothing'),
    )}</dd>
    <dt>truth from</dt><dd>${esc(shape.truth)}</dd>
    <dt>evidence</dt><dd>${hashLink(c.evidence, result.network)}</dd>
    <dt>reproduce</dt><dd class="hash">${esc(c.reproduce)}</dd>
    <dt>measured</dt><dd>${c.source === 'live'
      ? `against a running service on ${esc(result.finished.slice(0, 10))}; true of it then, not necessarily now`
      : 'against bytes frozen in this repository, so it does not go stale'}</dd>
    <dt>disclosure</dt><dd>${esc(c.disclosure ?? 'none')}${c.disclosure_note ? ` &middot; ${esc(c.disclosure_note)}` : ''}</dd>
  </dl>
</div>`;
    }).join('\n')}

<h2>What to do about it</h2>
<p>
  Everything this run turned up, and everything the corpus is built to catch, is written up as a
  hardening guide: <a href="hardening.html">the hardening guide</a>. It is organised the way the
  mistakes happen rather than the way the protocol is documented, and every item names the shape
  that produced it so you can reproduce the failure before you fix it. Shapes considered and not
  yet added are in <a href="candidates.html">the candidate queue</a>, and what the corpus does and
  does not reach is measured in <a href="coverage.html">the coverage report</a>.
</p>

<h2>Withdrawn findings</h2>
${(corpus.withdrawn ?? []).length === 0
    ? '<p>Nothing published by this project has been withdrawn.</p>'
    : `<p>A finding this project published and then withdrew stays here rather than being deleted.
       A false accusation against somebody else's software is the worst thing this kit can
       produce, and hiding one is worse than making it.</p>\n${(corpus.withdrawn ?? []).map((w) => `<div class="finding">
  <div class="top">
    <span class="fid">${esc(w.id)}</span>
    <span class="ftitle">withdrawn ${esc(w.withdrawn_on)}</span>
    <span class="tags">${esc(w.shape)} &middot; ${esc(w.subject)}</span>
  </div>
  <dl>
    <dt>claimed</dt><dd>${esc(w.claimed)}</dd>
    <dt>measured</dt><dd>${esc(w.measured)}</dd>
    <dt>why it was wrong</dt><dd>${esc(w.why_it_was_wrong)}</dd>
    <dt>evidence</dt><dd class="hash">${(w.evidence ?? []).map(esc).join('<br>')}</dd>
    <dt>reported</dt><dd>${esc(w.reported_note ?? (w.reported_to_maintainers ? 'yes' : 'no'))}</dd>
  </dl>
</div>`).join('\n')}`}

${(() => {
  // Where this kit decided not to grade.
  //
  // An ungraded cell is this kit excusing the subject, and the decision is
  // made in the adapter, by whoever wrote it, one call site at a time. H2 is
  // the clearest case: Horizon omits an inner fee the specification defines as
  // always zero, the adapter calls that unsupported rather than absent, and
  // the whole argument for doing so lived in a code comment. That is a
  // judgement about somebody else's software, taken by this project, recorded
  // where only this project would read it.
  //
  // Most ungraded cells are scope rather than judgement: a reader that covers
  // the amount group says so once and it applies to eighty-six cells. Those
  // are not listed. The ones that reason about a particular shape are, so that
  // the excuses can be read together and argued with.
  const ungraded = result.cells.filter((c) => c.verdict === 'undefined' && c.detail);
  const byReason = new Map();
  for (const c of ungraded) {
    const key = c.detail.trim();
    byReason.set(key, (byReason.get(key) ?? []).concat([c]));
  }
  // A reason given for a whole group of shapes is a scope statement; one given
  // for a handful is a decision about those shapes.
  const decisions = [...byReason].filter(([, cells]) => cells.length <= 8)
    .sort((a, b) => a[1][0].shape.localeCompare(b[1][0].shape));
  if (!decisions.length) return '';
  const cells = decisions.reduce((n, [, c]) => n + c.length, 0);

  return `<h2 id="ungraded">Where this kit decided not to grade</h2>
<p>
  This run left ${ungraded.length} cells ungraded. ${cells} of those were left so for a reason
  about that particular shape, rather than because the reader does not cover that part of the
  corpus. Each one is this project deciding that a missing answer is not a defect, which
  is a judgement about software it does not own, so each is printed with the reason it was
  made. The rest carry a reader's scope and are not repeated here.
</p>
${decisions.map(([reason, group]) => `<div class="finding">
  <div class="top">
    <span class="fid">${esc(group.map((c) => `${c.shape}/${c.subject}`).join(', '))}</span>
    <span class="tags">not graded</span>
  </div>
  <p>${esc(opening(reason))}</p>
</div>`).join('\n')}
<p class="note">
  If one of these is wrong, it is wrong in this repository and not in the software it describes:
  the reason is written at the call site in <code>src/subjects/</code>, and changing
  <code>unsupported</code> to <code>absent</code> there turns the cell into a graded answer.
</p>`;
})()}

<h2>Shapes with partial coverage</h2>
${shapes.filter((s) => corpus.fixtures[s.id]?.truth?.gap).length === 0
    ? '<p>Every shape in this run is captured in full.</p>'
    : shapes.filter((s) => corpus.fixtures[s.id]?.truth?.gap).map((s) => `<div class="finding">
  <div class="top"><span class="fid">${esc(s.id)}</span><span class="ftitle">${esc(s.name)}</span></div>
  <p>${esc(opening(corpus.fixtures[s.id].truth.gap))}</p>
</div>`).join('\n')}

${(() => {
  // Everything this project does not do, in one place, on the page people
  // actually read. A gap recorded only in a file in the repository is a gap
  // nobody sees, and a project whose argument is honesty cannot keep its
  // honesty in a folder.
  const limits = corpus.limits ?? [];
  if (!limits.length) return '';

  // The derived figures, computed from this run rather than written down, so
  // they cannot go stale while the prose around them stays the same.
  const answeredBySomething = new Set(result.cells
    .filter((c) => c.verdict === 'handled' || c.verdict === 'wrong')
    .map((c) => c.shape));
  const unanswered = corpus.shapes.filter((sh) => !answeredBySomething.has(sh.id));
  const undisclosed = findings.filter((c) => (c.disclosure ?? 'none') === 'none').length;
  const partial = corpus.shapes.filter((sh) => corpus.fixtures[sh.id]?.truth?.gap).length;

  return `<h2 id="limits">What this does not do</h2>
<p>
  Read this part first if you are looking for the weak points, because it is where they are.
  Everything below is either computed from the run above or kept as data in the repository
  beside the thing it describes, so it cannot quietly fall out of step with the rest of the
  page. Nothing here is phrased as a plan.
</p>
<div class="tally">
  <div><b class="${unanswered.length ? 'bad' : ''}">${unanswered.length}</b><small>shape${unanswered.length === 1 ? '' : 's'} no subject answers</small></div>
  <div><b>${partial}</b><small>shape${partial === 1 ? '' : 's'} captured in part</small></div>
  <div><b class="${undisclosed ? 'bad' : ''}">${undisclosed}</b><small>finding${undisclosed === 1 ? '' : 's'} not reported</small></div>
  <div><b>${limits.length}</b><small>limits recorded below</small></div>
</div>
${unanswered.length === 0 ? '' : `<p>
  ${unanswered.length === 1 ? 'One' : unanswered.length} of the ${corpus.shapes.length} shapes
  ${unanswered.length === 1 ? 'was' : 'were'} answered by no subject at all in this run:
  ${unanswered.map((sh) => `<span class="hash">${esc(sh.id)}</span>`).join(', ')}. A shape nothing
  answers measures nothing. They are kept because the question is real and because
  a corpus that quietly dropped them would report a better score for having less in it.
</p>`}
${limits.map((l) => `<div class="finding">
  <div class="top">
    <span class="fid">${esc(l.id)}</span>
    <span class="ftitle">${esc(l.heading)}</span>
  </div>
  <p>${esc(opening(l.detail))}</p>
  <dl><dt>check it</dt><dd>${l.where.startsWith('#')
    ? `<a href="${esc(l.where)}">on this page</a>`
    : (l.where.endsWith('.html')
      ? `<a href="${esc(l.where)}">${esc(l.where)}</a>`
      : `<span class="hash">${esc(l.where)}</span>`)}</dd></dl>
</div>`).join('\n')}

`;
})()}
<div class="attest">
  corpus_version &nbsp;&nbsp; <b>${esc(result.corpus_version)}</b><br>
  corpus_digest &nbsp;&nbsp;&nbsp; <b>${esc(result.corpus_digest ?? 'unknown')}</b><br>
  result_hash &nbsp;&nbsp;&nbsp;&nbsp;&nbsp; <b>${esc(result.result_hash ?? 'not computed')}</b><br>
  derived_by &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; ${esc(result.derived_by)}<br>
  <br>
  The result hash covers the verdicts alone, sorted, with no timestamps, so two runs of the same
  corpus against the same software produce the same hash. Every figure above is traceable to the
  transaction hash beside it.
  <br><br>
  ${(() => {
    // The bytes come before the verdicts. This block is written by
    // scripts/check-roundtrip.mjs, which decodes and re-encodes every stored
    // blob through the canonical Rust implementation, so the page reports a
    // check that ran rather than a property asserted beside it.
    if (!roundtrip) {
      return 'The stored bytes have not been checked against the canonical Rust implementation for '
        + 'this corpus, so their fidelity is assumed here rather than shown.';
    }
    const stale = roundtrip.corpus_digest && roundtrip.corpus_digest !== result.corpus_digest;
    const decoders = roundtrip.decoders ?? [roundtrip.crate].filter(Boolean);
    return `bytes round-tripped &nbsp; <b>${esc(roundtrip.blobs)}</b> blobs across `
      + `<b>${esc(roundtrip.shapes)}</b> shapes, through ${esc(decoders.length)} `
      + `independent implementations<br>
  ${decoders.map((d) => `&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; ${esc(d)}`).join('<br>\n  ')}<br>
  <br>
  Every stored envelope, result, meta and fee meta decodes and encodes again to the same bytes,
  strictly: trailing bytes and unknown union arms are refused rather than skipped. Both decoders
  also have to agree on how many blobs there were to check, so one of them quietly skipping what
  the other reads cannot pass as two confirmations. That is the earlier claim this page rests on,
  before any verdict. It says the recording is faithful, not that the reading of it is right, and
  two SDKs agreeing is still weaker than agreement with the implementation that produced the
  ledger.${stale
    ? ' <b>This check was last run against a different corpus digest</b>, so re-run'
      + ' <code>npm run check:roundtrip</code> before relying on it.'
    : ''}`;
  })()}
  <br><br>
  ${(() => {
    // The other authority. Two SDKs agreeing is weaker than agreement with the
    // implementation that produced the ledger, and the paragraph above says so,
    // so this is where that gap gets closed as far as it can be. Written by
    // scripts/check-goldens.mjs from stellar-core's own captured goldens.
    if (!goldens) {
      return 'stellar-core\'s own goldens have not been checked against this decoder here, so '
        + 'the paragraph above is the whole of what the bytes rest on.';
    }
    const compared = goldens.arms?.compared_with_corpus === true;
    const only = goldens.arms?.only_goldens?.length ?? null;
    const ours = goldens.arms?.only_corpus?.length ?? null;
    return `core goldens &nbsp; <b>${esc(goldens.files)}</b> files, `
      + `<b>${esc(goldens.records)}</b> LedgerCloseMeta records, `
      + `<b>${esc(goldens.failed)}</b> failed to decode<br>
  <br>
  stellar-core commits the golden data its own <code>--check-lcm</code> mode verifies, written by
  the people who wrote the protocol to exercise their own implementation. Every one of them
  decodes under the decoder this page calls canonical. That is the stronger authority the
  paragraph above says two SDKs cannot supply, and it is the half of this check that can fail:
  if stellar-core's own output disagreed with this decoder, every expected answer here would
  rest on a decoder the network's implementation contradicts.
  ${compared
    ? `<br><br>The comparison is the useful half, and it is made by arm name, because one
  name can stand for more than one arm record and the two sides do not duplicate alike.
  Their goldens reach <b>${esc(goldens.arms.goldens_names)}</b> distinct arm names, this
  corpus reaches <b>${esc(goldens.arms.corpus_names)}</b>, and <b>${esc(goldens.arms.both_names)}</b>
  are reached by both, which is a figure that adds up in both directions rather than
  comparing one side's records against the other side's names.
  <b>${esc(only)}</b> arm names their tests reach and this corpus does not, which
  is a gap list written by somebody with no interest in making this kit look finished, and
  <b>${esc(ours)}</b> this corpus reaches that their goldens do not, so it is not a subset of their
  test data. The whole list is in <code>corpus/goldens.json</code>.`
    : '<br><br>What this corpus reaches was not available when that check ran, so no comparison '
      + 'is reported rather than one being assumed.'}`;
  })()}
  <br><br>
  ${(() => {
    // How fresh each claim on this page is. A conformance kit's figures are
    // statements about software and a network at a moment, and both move: a
    // finding can be fixed, a release can be made, a schema can gain an arm.
    // The dates come from the files the measurements themselves write, so a
    // reader can tell a figure taken today from one taken a month ago without
    // taking anybody's word for it.
    const rows = Object.entries(measured);
    if (!rows.length) return '';
    const now = Date.now();
    const age = (iso) => {
      if (!iso) return 'not measured in this checkout';
      const hours = (now - Date.parse(iso)) / 3600000;
      if (!Number.isFinite(hours)) return esc(iso);
      if (hours < 1) return `${esc(iso.slice(0, 16).replace('T', ' '))}Z, within the hour`;
      if (hours < 48) return `${esc(iso.slice(0, 16).replace('T', ' '))}Z, `
        + `${Math.round(hours)} hours ago`;
      return `${esc(iso.slice(0, 10))}, ${Math.round(hours / 24)} days ago`;
    };
    return `<div class="sect"><h2>When each of these was measured</h2>
  <p>
  ${rows.map(([what, when]) => `${esc(what)} &nbsp; <b>${age(when)}</b>`).join('<br>\n  ')}
  </p>
  <p>Every date above is read from the file that measurement writes, not written here. A kit
  that reports on other people's software has to say how old its own reading is, because a
  finding can be fixed and a schema can gain an arm between one run and the next.</p>
  </div>`;
  })()}

  ${(() => {
    // Read rather than written down here, so that the page cannot claim a
    // record the ledger does not hold. generate/attest.mjs writes this file
    // after reading its own record back from the network.
    if (!attestation) {
      return 'No run has been recorded on the ledger, so the hashes above are a claim this '
        + 'page makes about itself and nothing more.';
    }
    // The record is for a particular result hash. If this page's run produced a
    // different one, the record does not cover this page, and saying so is the
    // whole point: a partial run, with some readers not built, produces fewer
    // cells and a different hash, and that is exactly the state a reviewer
    // reaches by cloning and running before building anything. Presenting the
    // record anyway would be this page claiming something untrue about itself.
    // Both the hash and the id. Comparing the hash alone let a stale record
    // sail through: a commit changed an adapter, the id the contract holds
    // stopped matching, `npm run verify` reported the run as not attested, and
    // this page went on presenting the record as covering it, because the
    // measurement itself had not changed and so neither had its hash.
    const sameHash = attestation.result_hash === result.result_hash;
    const sameAdapters = attestation.adapters === undefined
      || result.adapters === undefined
      || attestation.adapters === result.adapters;
    const covers = sameHash && sameAdapters;
    const caveat = covers ? '' : (!sameHash ? `<br>
  <br>
  <b>This record is not for the run on this page.</b> It holds
  <code>${esc(String(attestation.result_hash).slice(0, 16))}…</code> and this run produced
  <code>${esc(String(result.result_hash).slice(0, 16))}…</code>, which happens when fewer
  subjects were measured than when the record was written, usually because a reader was not
  built. Build them with <code>npm run build:readers</code> and run again, or read the record as
  what it is: a different run, not this one.` : `<br>
  <br>
  <b>This record was written for a different set of adapters.</b> The run id the contract
  holds is derived from the adapters as well as the corpus, and an adapter here has changed
  since the record was written, so <code>npm run verify</code> will report this run as not
  attested even though the result hash is the same. Record the current run with
  <code>node generate/attest.mjs</code>, or read the record as covering the earlier set.`);

    return `recorded on ${esc(attestation.network)}, in contract <b>${esc(attestation.contract)}</b><br>
  run_id &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; <b>${esc(attestation.run_id)}</b><br>
  transaction &nbsp;&nbsp;&nbsp; ${hashLink(attestation.transaction, attestation.network)}<br>
  ledger &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; ${esc(attestation.ledger)}, ${esc(attestation.closed_at)}<br>
  <br>
  The contract refuses to overwrite a run id it already holds, so this result hash existed at
  that ledger close and has not been edited since. Reading it back needs no key and no
  signature: <code>npm run verify</code> with any account that exists on the network, given as
  a public address. The read is simulated rather than submitted, so nothing is spent and
  nothing is signed. What it establishes is narrow. It says the figures have not changed, not
  that they are right, and a wrong measurement recorded on a ledger is a wrong measurement with
  a timestamp.${caveat}`;
  })()}
</div>

<footer>
  Readback is released under the Apache License 2.0. The corpus, the generated fixtures and the
  findings above carry the same terms as the code. Copy it, change it, build on it: the licence
  asks that the notices in <code>NOTICE</code> travel with any redistribution, and it grants no
  rights to the name Readback or to the marks on these pages, so a fork needs a name of its own.
  <br><br>
  Written in the open on <a href="https://github.com/DevofNemo/readback">github.com/DevofNemo/readback</a>,
  where the commit history and the workflow runs are the record of when each figure here
  arrived. The run on this page is also recorded on the Stellar testnet, at ledger
  ${esc(String(attestation?.ledger ?? ''))}, which is a timestamp the network issued and nobody
  here can move. That is what tells an original from a copy.
</footer>

${shellClose(panelState(result))}
<script>
(function () {
  // Replays the run the page was built from. It reads the same cells the page
  // already shows, so the console cannot say anything the matrix does not, and
  // the whole log is in the page before this runs: if it never runs, nothing
  // is missing. Pressing replay rewinds it; skip jumps to the end.
  var out = document.getElementById('out');
  var data = document.getElementById('runlog');
  if (!out || !data) return;
  var rows;
  try { rows = JSON.parse(data.textContent); } catch (e) { return; }

  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var cells = document.querySelectorAll('.m .v');
  // The matrix is only dimmed while the replay is running, so the class goes
  // on when it starts and comes off the moment it ends or is skipped.
  var matrix = document.querySelector('.m');
  var counts = {};
  // 'undefined' among them, because the status bar shows four chips and three
  // of them counted up while the fourth stood still. For the three seconds of
  // the replay the bar read handled 23, wrong 0, crashed 0, not covered 197:
  // 220 of 324, while the sticky sidebar beside it read measured 23/324. Two
  // figures on one screen that cannot both be true is the thing this page is
  // about, on this page.
  ['handled', 'wrong', 'crashed', 'undefined'].forEach(function (k) {
    counts[k] = document.querySelector('[data-count="' + k + '"]');
  });
  var meters = {
    measured: document.querySelector('[data-meter="measured"]'),
    agreed: document.querySelector('[data-meter="agreed"]'),
  };
  var labels = {
    measured: document.querySelector('[data-meter-label="measured"]'),
    agreed: document.querySelector('[data-meter-label="agreed"]'),
  };
  var totalCells = ${result.tally.cells};
  // The published not-covered figure. The replay has no rows of this verdict to
  // count, so it holds this rather than counting up from zero.
  var notCovered = ${result.tally.undefined ?? 0};
  var lines = Array.prototype.slice.call(out.children);
  var perRow = 2;
  var tail = lines.slice(rows.length * perRow);
  var timer = null;

  function lightAll() {
    if (matrix) matrix.classList.remove('replaying');
    for (var i = 0; i < cells.length; i++) {
      cells[i].classList.add('lit');
      cells[i].classList.remove('hit');
    }
  }

  function show(upto) {
    for (var i = 0; i < lines.length; i++) lines[i].hidden = i >= upto * perRow;
  }

  function setCounts(n) {
    // The undefined chip holds its published total rather than counting up,
    // because the runlog cannot count up to it: the rows are built with a
    // filter that drops that verdict, so no row in this replay ever carries
    // it. Starting it at zero and writing every key back counted that chip
    // DOWN to zero as the animation ran, which erased the largest figure on
    // the page. (The filter is on the server side, in this file.)
    var tallied = { handled: 0, wrong: 0, crashed: 0, undefined: notCovered };
    // A cell nothing could be asked about is not a measurement. The runner
    // says so in its own comment, and the replay counted them anyway: after a
    // testnet reset it would have moved the sidebar from 89/324 to 140/324
    // the moment the animation ran, inflating the page by the whole of the
    // Horizon column, with the static figure and the scripted one disagreeing
    // on the same screen.
    var measured = 0;
    for (var i = 0; i < n; i++) {
      if (tallied[rows[i].v] !== undefined) tallied[rows[i].v]++;
      // Matches runner.isMeasurement, which excludes an adapter fault as well:
      // a cell this kit broke on is not something the subject was measured on.
      // This tested the verdict alone, so the sidebar and the static label
      // disagreed by the number of kit-fault cells.
      if (rows[i].v !== 'unmeasured' && !rows[i].f) measured++;
    }
    Object.keys(counts).forEach(function (k) {
      if (counts[k]) counts[k].textContent = tallied[k];
    });
    if (meters.measured) meters.measured.style.width = (measured / totalCells * 100) + '%';
    if (labels.measured) labels.measured.textContent = measured + '/' + totalCells;
    if (meters.agreed) meters.agreed.style.width = (measured ? tallied.handled / measured * 100 : 0) + '%';
    if (labels.agreed) labels.agreed.textContent = tallied.handled + '/' + measured;
  }

  function finish() {
    if (timer) { clearInterval(timer); timer = null; }
    for (var i = 0; i < lines.length; i++) lines[i].hidden = false;
    lightAll();
    setCounts(rows.length);
    out.scrollTop = out.scrollHeight;
  }

  function cellFor(key) { return document.getElementById('v-' + key); }

  function play() {
    if (timer) clearInterval(timer);
    if (matrix) matrix.classList.add('replaying');
    show(0);
    tail.forEach(function (el) { el.hidden = true; });
    for (var i = 0; i < cells.length; i++) cells[i].classList.remove('lit', 'hit');
    // The summary chips are NOT wound back to zero.
    //
    // They used to be, and the replay starts on its own as soon as the console
    // scrolls into view, which on most screens is immediately. So the first
    // frame of this page read "handled 0" and then climbed to the real figure
    // over about three seconds. Anyone who glanced at it, screenshotted it, or
    // had a slow connection saw a headline figure that was not the
    // measurement.
    //
    // For a project whose whole subject is the confident wrong number, a page
    // that states one about itself for three seconds is not a detail. The log
    // and the matrix animate, which is the part worth watching; the figures
    // stand still and stay true from the first frame.
    var n = 0;
    timer = setInterval(function () {
      if (n >= rows.length) { finish(); return; }
      lines[n * perRow].hidden = false;
      lines[n * perRow + 1].hidden = false;
      var cell = cellFor(rows[n].k);
      if (cell) {
        cell.classList.add('lit', 'hit');
        (function (c) { setTimeout(function () { c.classList.remove('hit'); }, 260); }(cell));
      }
      n++;
      // The figures are deliberately not rewritten per step: see play(). They
      // are the run's result, not a running total, and a partial one on screen
      // is a number nobody measured.
      out.scrollTop = out.scrollHeight;
    }, 26);
  }

  document.querySelectorAll('[data-act]').forEach(function (b) {
    b.addEventListener('click', function () {
      if (b.getAttribute('data-act') === 'end') finish(); else play();
    });
  });

  if (still) { finish(); return; }
  // The run only starts once the console is actually on screen, so a reader
  // who lands further down the page does not arrive at a finished log.
  if (!('IntersectionObserver' in window)) { play(); return; }
  var seen = false;
  var io = new IntersectionObserver(function (es) {
    if (!seen && es[0].isIntersecting) { seen = true; io.disconnect(); play(); }
  }, { threshold: 0.25 });
  io.observe(out);
}());
</script>
</html>
`;
}

/**
 * Shapes answered by more than one decoder, and whether they agreed.
 *
 * This is the kit's own evidence about itself. An expected answer that three
 * decoders in three languages independently reproduce is an expected answer. A
 * disagreement between them means the ground truth needs looking at before
 * anybody else's software does.
 */
function crossLanguage(result) {
  const decoders = result.subjects.filter((s) => s.subject_class === 'sdk').map((s) => s.id);
  if (decoders.length < 2) return null;

  const byShape = new Map();
  for (const cell of result.cells) {
    if (!decoders.includes(cell.subject)) continue;
    if (cell.verdict === 'undefined' || cell.verdict === 'unmeasured') continue;
    if (!byShape.has(cell.shape)) byShape.set(cell.shape, []);
    byShape.get(cell.shape).push(cell);
  }

  const multi = [...byShape.entries()].filter(([, cells]) => cells.length >= 2);
  const disagreed = multi.filter(([, cells]) => new Set(cells.map((c) => c.verdict)).size > 1);

  return {
    decoders,
    shapes: multi.length,
    agreed: multi.length - disagreed.length,
    disagreed: disagreed.map(([shape, cells]) => ({
      shape,
      verdicts: Object.fromEntries(cells.map((c) => [c.subject, c.verdict])),
    })),
  };
}

function severityRank(s) {
  return ['critical', 'high', 'medium', 'low', 'none'].indexOf(s);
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
