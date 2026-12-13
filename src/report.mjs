// The report page, generated from a run rather than written by hand.
//
// Every figure on it comes out of result.json, and every row carries the
// transaction hash its verdict was measured from, so that a reader who
// distrusts the page can go and check the ledger instead.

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

export function buildReport(result, corpus, sightings = null, crosscheck = null) {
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
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Readback</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500;600&display=swap">
<style>
  /* An instrument panel, because the page is instrument output and because the
     colours on one are a grammar rather than a decoration. Flight decks reserve
     magenta for the commanded value, the thing the crew is flying towards;
     cyan for data the system reports; amber for caution; red for warning; and
     everything normal stays white and quiet.
     That grammar maps onto this kit exactly. The ledger's own answer is the
     commanded value and is the only magenta on the page. A reading that
     matches it is white, and says nothing. A reading that disagrees is red,
     because a confident wrong number is the warning this whole project exists
     to raise. A crash is amber: a caution, visible to its operator, and by
     this kit's argument the better failure. */
  :root {
    color-scheme: dark;
    --panel: #0b0f15;
    --raised: #121923;
    --inset: #0e141c;
    --rule: #1e2834;
    --rule-bright: #2f3f52;
    --fg: #dbe4ef;
    --dim: #7a8a9d;
    --faint: #4d5c6e;

    --target: #e59ae0;   /* the ledger: the commanded value */
    --data: #6cc9dd;     /* a figure a subject reported */
    --normal: #cfe0d6;   /* a reading that agrees */
    --caution: #f0a93c;  /* crashed */
    --warning: #ff5f52;  /* wrong: the silent confident error */

    --mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    --sans: "IBM Plex Sans", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  }
  /* A panel has one look. Readers who ask for light get a legible paper
     version of the same grammar rather than a second design. */
  @media (prefers-color-scheme: light) {
    :root:not([data-theme="dark"]) {
      color-scheme: light;
      --panel: #f6f7f9; --raised: #ffffff; --inset: #eef1f5;
      --rule: #dde3ea; --rule-bright: #b9c4d0;
      --fg: #11161d; --dim: #5a6673; --faint: #8b97a5;
      --target: #a4329b; --data: #1a6f85; --normal: #2f4a3a;
      --caution: #a1620a; --warning: #c0271c;
    }
  }
  :root[data-theme="light"] {
    color-scheme: light;
    --panel: #f6f7f9; --raised: #ffffff; --inset: #eef1f5;
    --rule: #dde3ea; --rule-bright: #b9c4d0;
    --fg: #11161d; --dim: #5a6673; --faint: #8b97a5;
    --target: #a4329b; --data: #1a6f85; --normal: #2f4a3a;
    --caution: #a1620a; --warning: #c0271c;
  }

  body {
    background: var(--panel); color: var(--fg); font-family: var(--sans);
    line-height: 1.6; font-variant-numeric: tabular-nums;
  }
  .wrap {
    max-width: 70rem; margin: 0 auto;
    padding-left: max(16px, env(safe-area-inset-left, 0px));
    padding-right: max(16px, env(safe-area-inset-right, 0px));
    padding-block: 2rem 4rem;
  }

  /* Panel legend: the small tracked capitals an instrument uses to name what
     it is showing. Used for every section heading and every field label, so
     the page reads as one device rather than as a document with headings. */
  .legendtype {
    font-family: var(--mono); font-size: .68rem; font-weight: 500;
    letter-spacing: .16em; text-transform: uppercase; color: var(--dim);
  }

  /* The masthead is the panel's identification block. */
  .mast {
    border: 1px solid var(--rule); border-top: 2px solid var(--rule-bright);
    background: var(--raised); padding: 1.4rem 1.5rem 1.2rem; margin-bottom: 1.3rem;
  }
  .mast .ident {
    display: flex; flex-wrap: wrap; align-items: baseline; gap: .4rem 1rem;
    margin-bottom: .9rem;
  }
  h1 {
    font-size: 1.9rem; font-weight: 600; letter-spacing: -0.03em; margin: 0;
    text-wrap: balance;
  }
  .mast .sub {
    font-family: var(--mono); font-size: .7rem; letter-spacing: .14em;
    text-transform: uppercase; color: var(--target);
  }
  .lede { color: var(--dim); font-size: .95rem; max-width: 44rem; margin: 0; }

  /* The data block: the run's vitals, in labelled cells with rules between
     them, the way a flight deck groups a set of related readings. */
  .vitals {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr));
    border: 1px solid var(--rule); background: var(--inset);
    margin: 1.3rem 0;
  }
  .vitals div {
    padding: .7rem .9rem; border-right: 1px solid var(--rule);
    border-bottom: 1px solid var(--rule); min-width: 0;
  }
  .vitals div:last-child { border-right: 0; }
  .vitals .k {
    font-family: var(--mono); font-size: .62rem; letter-spacing: .14em;
    text-transform: uppercase; color: var(--faint); display: block;
  }
  .vitals .n {
    font-family: var(--mono); font-size: 1.5rem; font-weight: 500; line-height: 1.25;
    display: block; margin-top: .15rem; color: var(--fg);
  }
  .vitals .n.warn { color: var(--warning); }
  .vitals .n.cau { color: var(--caution); }
  .vitals .n.idle { color: var(--dim); }
  .vitals .s {
    font-family: var(--mono); font-size: .72rem; color: var(--dim);
    display: block; margin-top: .2rem; overflow-wrap: anywhere;
  }

  h2 {
    font-family: var(--mono); font-size: .76rem; font-weight: 600;
    letter-spacing: .16em; text-transform: uppercase; color: var(--fg);
    margin: 3rem 0 1rem; padding-bottom: .5rem;
    border-bottom: 1px solid var(--rule-bright);
  }
  p { margin: .8rem 0; max-width: 42rem; color: var(--fg); }
  .runline {
    display: flex; flex-wrap: wrap; gap: .25rem 1.3rem; margin: 0;
    font-family: var(--mono); font-size: .7rem; color: var(--dim);
  }
  .runline span { white-space: nowrap; }

  nav.pages { display: flex; flex-wrap: wrap; gap: .4rem; margin: 1.1rem 0 0; }
  nav.pages a {
    font-family: var(--mono); font-size: .68rem; letter-spacing: .08em;
    text-transform: uppercase; text-decoration: none; color: var(--dim);
    border: 1px solid var(--rule); padding: .3rem .65rem; background: var(--inset);
  }
  nav.pages a:hover { color: var(--fg); border-color: var(--rule-bright); }

  /* The readback readout. The commanded value on top in magenta, each echo
     beneath it on the same column, and the one that cannot answer in red. */
  .case { border: 1px solid var(--rule); background: var(--raised); margin: 1.2rem 0 0; }
  .case .head { padding: 1rem 1.2rem; border-bottom: 1px solid var(--rule-bright); }
  .case .q { font-size: 1.05rem; font-weight: 500; margin: 0 0 .35rem; max-width: 44rem; }
  .case .tx {
    font-family: var(--mono); font-size: .67rem; color: var(--faint);
    word-break: break-all; overflow-wrap: anywhere;
  }
  .echo .row {
    display: grid; grid-template-columns: minmax(8rem, 12rem) minmax(0, 1fr);
    gap: .2rem 1.4rem; padding: .85rem 1.2rem; border-bottom: 1px solid var(--rule);
    align-items: baseline;
  }
  .echo .row:last-child { border-bottom: 0; }
  .echo .row.origin { background: var(--inset); border-bottom: 1px solid var(--rule-bright); }
  .echo .who {
    font-family: var(--mono); font-size: .68rem; letter-spacing: .1em;
    text-transform: uppercase; color: var(--faint); overflow-wrap: anywhere;
  }
  .echo .row.origin .who { color: var(--target); }
  .echo .said {
    font-family: var(--mono); font-size: 1.15rem; font-weight: 500;
    overflow-wrap: anywhere; color: var(--normal);
  }
  .echo .row.origin .said { font-size: 1.55rem; color: var(--target); }
  .echo .said.off { color: var(--warning); }
  .echo .note { grid-column: 2; font-size: .8rem; color: var(--dim); margin-top: .25rem; }
  .echo .mark {
    font-family: var(--mono); font-size: .66rem; letter-spacing: .1em;
    text-transform: uppercase; color: var(--faint);
  }
  .echo .mark.off { color: var(--warning); }
  @media (max-width: 36rem) {
    .echo .row { grid-template-columns: minmax(0, 1fr); gap: .3rem; }
    .echo .note { grid-column: 1; }
    .echo .said { font-size: 1rem; }
    .echo .row.origin .said { font-size: 1.25rem; }
  }

  /* The matrix is the instrument's main display and is given the weight. */
  .mwrap {
    overflow-x: auto; max-width: 100%; border: 1px solid var(--rule);
    background: var(--raised);
  }
  table.matrix { border-collapse: collapse; width: 100%; font-size: .78rem; }
  table.matrix th, table.matrix td {
    padding: .4rem .7rem; text-align: left; border-bottom: 1px solid var(--rule);
    border-right: 1px solid var(--rule);
  }
  table.matrix th:last-child, table.matrix td:last-child { border-right: 0; }
  table.matrix thead th {
    background: var(--inset); border-bottom: 1px solid var(--rule-bright);
    font-family: var(--mono); font-weight: 500; font-size: .64rem;
    color: var(--dim); text-transform: uppercase; letter-spacing: .12em;
    position: sticky; top: 0;
  }
  td.sid { font-family: var(--mono); font-size: .72rem; white-space: nowrap; color: var(--data); }
  td.sname { color: var(--fg); }
  tr.grp td {
    background: var(--inset); border-bottom: 1px solid var(--rule-bright);
    border-right: 0; font-family: var(--mono); font-weight: 500; font-size: .64rem;
    letter-spacing: .14em; text-transform: uppercase; color: var(--dim);
  }
  tbody tr:hover td { background: color-mix(in srgb, var(--rule) 45%, transparent); }

  /* Verdicts in the panel grammar. Normal is quiet; only a warning is loud. */
  .v {
    font-family: var(--mono); font-size: .68rem; letter-spacing: .06em;
    text-transform: uppercase; white-space: nowrap;
  }
  .v.handled { color: var(--normal); }
  .v.wrong {
    color: var(--warning); font-weight: 600;
    border-bottom: 2px solid var(--warning); padding-bottom: 1px;
  }
  .v.crashed { color: var(--caution); font-weight: 500; }
  .v.undefined { color: var(--faint); }
  .v.unmeasured { color: var(--faint); font-style: italic; }
  .legend {
    display: flex; flex-wrap: wrap; gap: .4rem 1.4rem; font-size: .74rem;
    color: var(--dim); margin: .8rem 0 1rem;
  }

  /* A finding is a warning annunciator: a panel with a bar down its edge. */
  .finding {
    border: 1px solid var(--rule); border-left: 3px solid var(--rule-bright);
    background: var(--raised); padding: .95rem 1.1rem; margin: 1rem 0;
  }
  .finding.alert { border-left-color: var(--warning); }
  .finding .top {
    display: flex; flex-wrap: wrap; gap: .35rem .9rem; align-items: baseline;
    margin-bottom: .65rem;
  }
  .fid {
    font-family: var(--mono); font-size: .72rem; font-weight: 600;
    letter-spacing: .08em; color: var(--data);
  }
  .finding.alert .fid { color: var(--warning); }
  .ftitle { font-weight: 600; }
  .tags {
    font-family: var(--mono); font-size: .66rem; letter-spacing: .08em;
    text-transform: uppercase; color: var(--faint);
  }
  .finding dl {
    display: grid; grid-template-columns: minmax(6rem, max-content) minmax(0, 1fr);
    gap: .35rem 1.1rem; margin: 0; font-size: .85rem;
  }
  .finding dt {
    font-family: var(--mono); font-size: .62rem; letter-spacing: .13em;
    text-transform: uppercase; color: var(--faint); padding-top: .25rem;
  }
  .finding dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
  .finding p { max-width: 44rem; }
  .hash {
    font-family: var(--mono); font-size: .7rem; word-break: break-all;
    overflow-wrap: anywhere; color: var(--dim);
  }
  .bad { color: var(--warning); }
  a { color: var(--data); text-underline-offset: 3px; }

  .tally {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr));
    border: 1px solid var(--rule); background: var(--inset); margin: 1.2rem 0;
  }
  .tally div {
    padding: .65rem .9rem; border-right: 1px solid var(--rule); min-width: 0;
  }
  .tally div:last-child { border-right: 0; }
  .tally b {
    display: block; font-family: var(--mono); font-size: 1.35rem; font-weight: 500;
    line-height: 1.2;
  }
  .tally b.bad { color: var(--warning); }
  .tally small {
    display: block; font-family: var(--mono); font-size: .62rem; color: var(--faint);
    letter-spacing: .1em; text-transform: uppercase; margin-top: .2rem;
  }

  .attest {
    border: 1px solid var(--rule); border-top: 2px solid var(--rule-bright);
    background: var(--inset); padding: 1.1rem 1.2rem; margin-top: 3rem;
    font-family: var(--mono); font-size: .72rem; color: var(--dim);
    overflow-wrap: anywhere; line-height: 1.9;
  }
  .attest b { color: var(--data); font-weight: 500; }
  footer {
    margin-top: 1.5rem; font-family: var(--mono); font-size: .66rem;
    letter-spacing: .08em; color: var(--faint);
  }
</style>
<div class="wrap">

<div class="mast">
<div class="ident">
  <h1>Readback</h1>
  <span class="sub">ledger conformance readout</span>
</div>
<p class="lede">
  In aviation a readback is the instruction repeated back to the controller, so that a
  misunderstanding surfaces before it matters. This asks each piece of ledger-reading software to
  read the Stellar ledger back, and checks the readback against what the ledger itself recorded.
  The ledger's own answer is the commanded value and is the only magenta here. A reading that
  matches it stays quiet. A reading that disagrees is in red, because a confident wrong number is
  the warning this exists to raise.
</p>
<nav class="pages">
  <a href="hardening.html">Hardening guide</a>
  <a href="corpus.html">The corpus, shape by shape</a>
  <a href="coverage.html">Coverage</a>
  <a href="sightings-catalogue.html">The eighteen sightings</a>
  <a href="linter.html">The linter</a>
  <a href="#limits">What this does not do</a>
  <a href="candidates.html">Next version</a>
  <a href="security.html">Reporting a finding</a>
  <a href="result.json">result.json</a>
</nav>
</div>

<div class="vitals">
  <div><span class="k">shapes</span><span class="n">${result.shape_count}</span>
       <span class="s">corpus ${esc(result.corpus_version)}</span></div>
  <div><span class="k">measured</span><span class="n">${t.measured}</span>
       <span class="s">of ${t.cells} cells</span></div>
  <div><span class="k">subjects</span><span class="n">${result.subjects.length}</span>
       <span class="s">${esc(result.subjects.map((x) => x.id).join(' '))}</span></div>
  <div><span class="k">network</span><span class="n" style="font-size:1rem">${esc(result.network)}</span>
       <span class="s">digest ${esc(result.corpus_digest ?? 'unknown')}</span></div>
  <div><span class="k">run at</span><span class="n" style="font-size:1rem">${esc(result.finished.slice(11, 19))}Z</span>
       <span class="s">${esc(result.finished.slice(0, 10))}</span></div>
</div>

${!result.measurement ? '' : `<p style="color:var(--dim);font-size:.86rem;max-width:42rem">
  ${result.measurement.frozen} of these measurements read bytes frozen into this repository, and
  stay true for as long as those bytes do. ${result.measurement.live} were taken against a
  running service
  ${result.measurement.live_subjects.length ? `(<code>${result.measurement.live_subjects.map(esc).join('</code>, <code>')}</code>)` : ''}
  at the time above, and say nothing about that service afterwards. If a maintainer fixes
  something tomorrow, this page will not know. Re-run it to find out.
  ${crosscheck ? 'The corpus is testnet; whether the findings hold on the public network is'
    + ' <a href="#public">measured separately</a> rather than assumed.' : ''}
</p>`}

<div class="tally">
  <div><b>${t.handled}</b><small>handled</small></div>
  <div><b class="${t.wrong ? 'bad' : ''}">${t.wrong}</b><small>wrong</small></div>
  <div><b>${t.crashed}</b><small>crashed${kitFaults ? `, ${kitFaults} of them this kit` : ''}</small></div>
  <div><b>${t.undefined}</b><small>not covered</small></div>
  ${t.unmeasured ? `<div><b>${t.unmeasured}</b><small>not measured</small></div>` : ''}
</div>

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
<div class="case">
  <div class="head">
    <p class="q">${esc(shape.question)}</p>
    <div class="tx">${esc(cells[0].evidence)}</div>
  </div>
  <div class="echo">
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
          decoder${decoders.length === 1 ? '' : 's'} in ${decoders.length === 1 ? 'one language' : 'three languages'},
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
  </div>
</div>
<p>
  An account merge moves an entire balance and the operation never says how much. The figure
  exists only in the transaction result. Software that walks operations and stops there reports
  this transfer as zero, and the error is the whole balance of the account that closed. Nothing
  crashes. Nothing warns. That is the kind of failure this corpus is built to find, fifty-one
  times over.
</p>
${!pipeline.length ? '' : `<p>
  The third line is the one worth a second look. ${esc(pipeline.map((c) => c.subject).join(', '))}
  is not a third-party decoder: it is the ingestion library the same organisation publishes, the
  one wallet-backend and stellar-etl and most of the ecosystem's pipelines are built on. It
  derives this merge as a transfer and puts the amount in it. So the figure was never
  unavailable, and this is not a reading of ours against theirs. It is one of their surfaces
  against another.
</p>`}

<h2>Where to start</h2>`;
})()}
<p>
  If you maintain something that reads the Stellar ledger, the
  <a href="hardening.html">hardening guide</a> is the page to read: every item in it came out of
  running this corpus and names the shape that produced it, so you can reproduce the failure
  before changing anything. If you want to measure your own software instead, the corpus is
  static and an adapter is about twenty lines.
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
  <thead><tr><th>Subject</th><th>Class</th><th>What it is</th></tr></thead>
  <tbody>
  ${subjects.map((s) => `<tr><td class="sid">${esc(s.id)}</td><td class="sid">${esc(s.subject_class)}</td><td class="sname">${esc(s.describe)}${s.version ? ` <span class="hash">${esc(s.version)}</span>` : ''}</td></tr>`).join('\n  ')}
  </tbody>
</table>
</div>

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
<div class="mwrap">
<table class="matrix">
  <thead><tr><th>Sighting</th><th>Fixed in</th>${sightings.builds.map((b) => `<th>${esc(b.id)}</th>`).join('')}</tr></thead>
  <tbody>
  ${sightings.sightings.map((s) => `<tr><td class="sid">${esc(s.id)}</td><td class="sid">${esc(s.fixed_in)}</td>${
    sightings.builds.map((b) => {
      const v = s.results[b.id]?.verdict ?? 'unavailable';
      const klass = v === 'mishandled' ? 'wrong' : v === 'crashed' ? 'crashed' : v === 'unavailable' ? 'undefined' : 'handled';
      return `<td><span class="v ${klass}">${esc(v)}</span></td>`;
    }).join('')}</tr>`).join('\n  ')}
  </tbody>
</table>
</div>
<div class="tally">
  <div><b class="${sightings.reproduced === sightings.total ? '' : 'bad'}">${sightings.reproduced} of ${sightings.total}</b><small>reproduced as published</small></div>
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
  It reads Go with the standard library alone, so it needs no build, no module resolution and no
  network, and it runs over a repository it has never seen or over code that does not compile. A
  finding is a place where correctness rests on an assumption the tool cannot see established.
  It is not a defect, and every finding carries what it would take to be sure.
</p>
<p>
  What is worth reading is not the checks but the three times a real indexer proved them wrong.
  Pointed at stellar/wallet-backend it reported 136 findings, then 27, after it turned out not
  to know that a discriminant is not always spelled the same way, that a package constructor is
  not a union read, that a guard written on an ancestor counts, and that its one finding which
  looked like a real defect was a reading of the maintainers' own fix for that very defect,
  committed three months before the tool existed.
  <a href="linter.html">All three corrections are published</a>, with what each cost.
</p>

<h2>Conformance matrix</h2>`;
})()}
${(result.subjects_skipped ?? []).length === 0 ? '' : `<p style="color:var(--soft);font-size:.86rem">
  Left out of this run: ${result.subjects_skipped.map((s) => `<code>${esc(s.id)}</code> (${esc(s.reason)})`).join(', ')}.
  A reader nobody could run is left out rather than filling the matrix with cells nobody measured.
</p>`}
<div class="legend">
  <span><span class="v handled">handled</span> agrees with the ledger</span>
  <span><span class="v crashed">crashed</span> raised an error</span>
  <span><span class="v wrong">wrong</span> disagrees, and says nothing</span>
  <span><span class="v undefined">&ndash;</span> not covered: no surface for the question</span>
  ${t.unmeasured ? '<span><span class="v unmeasured">not measured</span> the question could not be put</span>' : ''}
</div>
<div class="mwrap">
<table class="matrix">
  <thead>
    <tr><th>Shape</th><th>Name</th>${subjects.map((s) => `<th>${esc(s.id)}</th>`).join('')}</tr>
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
        const title = verdict === 'undefined' && !c?.adapter_fault
          ? ' title="not covered: this subject has no surface for the question"'
          : why;
        return `<td><span class="v ${esc(klass)}"${title}>${label === '&ndash;' ? label : esc(label)}</span></td>`;
      }).join('');
      const partial = corpus.fixtures[s.id]?.truth?.gap ? ' <span class="hash">partial</span>' : '';
      return `    <tr><td class="sid">${esc(s.id)}</td><td class="sname">${esc(s.name)}${partial}</td>${cells}</tr>`;
    }).join('\n');
    return `    <tr class="grp"><td colspan="${2 + subjects.length}">${esc(g)} &middot; ${esc(corpus.groups[g])}</td></tr>\n${rows}`;
  }).join('\n')}
  </tbody>
</table>
</div>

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
  return `<h2 id="provenance">Where this data came from</h2>
<p>
  These transactions were not found, they were made. Nothing here was selected out of existing
  traffic, because the shapes worth testing almost never occur on their own: that is what makes
  them worth testing. For each of the ${corpus.shapes.length} shapes an account was created and
  funded on ${esc(p.network ?? 'the test network')}, and a transaction was built to produce
  exactly that shape and nothing else. ${p.transactions} transactions in all, written
  ${esc(span)}${ledgers.length ? `, into ledgers ${Math.min(...ledgers)} to ${Math.max(...ledgers)}` : ''},
  and frozen into fixtures ${captured.length ? `at ${esc(time(captured.at(-1)))} UTC the same day` : 'immediately afterwards'}.
</p>
<p>
  A fixture is written only after the transaction has been read back and the shape&rsquo;s own
  check has found the shape in it. That is the one guarantee this corpus can make about itself:
  no fixture asserts something the ledger does not carry. The scripts that built the transactions
  are not in this repository, so it cannot claim to regenerate the corpus from nothing, and it
  does not.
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
  Everything above was measured on testnet. That is a deliberate choice: constructing fifty-one
  edge cases on the public network would mean spending real money and writing junk into a ledger
  other people depend on. It also invites a fair objection, which is that a defect seen on testnet
  might already be fixed on the network that matters. Two measurements answer it.
</p>
<p>
  First, both networks are served by the same software. Each Horizon deployment publishes the
  commit it was built from at its own root, and on
  ${esc(String(crosscheck.measured_at).slice(0, 10))} they reported this:
</p>
<div class="mwrap">
<table class="matrix">
  <thead><tr><th>Network</th><th>Horizon build</th><th>Core</th><th>Protocol</th></tr></thead>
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
  <div><b class="${held.length ? 'bad' : ''}">${held.length}</b><small>still hold</small></div>
  <div><b>${fixed.length}</b><small>no longer reproduce</small></div>
  <div><b class="${broken.length ? 'bad' : ''}">${broken.length}</b><small>could not be measured</small></div>
</div>
${crosscheck.cases.map((c) => c.error
    ? `<div class="finding"><div class="top"><span class="fid">${esc(c.shape)}</span><span class="ftitle">could not be measured</span></div><dl><dt>reason</dt><dd>${esc(c.error)}</dd></dl></div>`
    : `<div class="finding">
  <div class="top">
    <span class="fid">${esc(c.shape)}</span>
    <span class="ftitle">${esc(c.asks)}</span>
    <span class="tags">public network &middot; ledger ${esc(String(c.ledger))} &middot; ${esc(String(c.created_at).slice(0, 10))}</span>
  </div>
  <dl>
    <dt>transaction</dt><dd><span class="hash">${esc(c.hash)}</span></dd>
    <dt>the ledger says</dt><dd>${esc(summarise(c.shape, c.ledger_answer))}</dd>
    <dt>Horizon serves</dt><dd${c.reproduced ? ' class="bad"' : ''}>${esc(c.horizon_answer.absent ?? JSON.stringify(c.horizon_answer.value))}</dd>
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
<p style="color:var(--soft);font-size:.86rem;max-width:42rem">
  These cases reproduce the mechanism a finding rests on, not the whole shape. A shape pins down a
  precise combination, and most of the fifty-one exist because somebody built them on purpose.
  Measured ${esc(String(crosscheck.measured_at).slice(0, 19))}Z against the public network with
  <code>npm run crosscheck</code>, which rewrites these figures from scratch.
</p>

`;
})()}
<h2>Findings</h2>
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
    <dt>the subject says</dt><dd class="bad">${esc(c.detail ?? JSON.stringify(c.actual))}</dd>
    <dt>truth from</dt><dd>${esc(shape.truth)}</dd>
    <dt>evidence</dt><dd class="hash">${esc(c.evidence)}</dd>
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
       A false accusation against somebody else\u2019s software is the worst thing this kit can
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

<h2>Shapes with partial coverage</h2>
${shapes.filter((s) => corpus.fixtures[s.id]?.truth?.gap).length === 0
    ? '<p>Every shape in this run is captured in full.</p>'
    : shapes.filter((s) => corpus.fixtures[s.id]?.truth?.gap).map((s) => `<div class="finding">
  <div class="top"><span class="fid">${esc(s.id)}</span><span class="ftitle">${esc(s.name)}</span></div>
  <p>${esc(corpus.fixtures[s.id].truth.gap)}</p>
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
  <p>${esc(l.detail)}</p>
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
</div>

<footer>
  Readback is released under the Apache License 2.0. The corpus, the generated fixtures and the
  findings above carry the same terms as the code.
</footer>

</div>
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
    return `${parts.join('; ')} — out of ${total} operation${total === 1 ? '' : 's'} in the transaction`;
  }

  return JSON.stringify(answer);
}
