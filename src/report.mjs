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
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inconsolata:wght@400;500;600&family=Inter:wght@400;500;600;700&display=swap">
<style>
  /* Built on the Stellar Design System's own palette and type, the tokens SDF
     publishes for its web projects and ships on npm for anyone to use. Inter
     and Inconsolata are the faces it asks for; the grays, the lilac and the
     green, amber and red scales are its values, copied rather than guessed at.
     Using the open design system is not the same as using the logo, and
     nothing here claims to be an official Stellar project. */
  :root {
    color-scheme: light;
    --gray-01: #fcfcfc; --gray-02: #f8f8f8; --gray-03: #f3f3f3; --gray-04: #ededed;
    --gray-06: #e2e2e2; --gray-08: #c7c7c7; --gray-09: #8f8f8f; --gray-11: #6f6f6f;
    --gray-12: #171717;
    --lilac-03: #f5f2ff; --lilac-06: #d7cff9; --lilac-09: #6e56cf; --lilac-11: #5746af;
    --green-03: #e9f9ee; --green-09: #30a46c; --green-11: #18794e;
    --amber-03: #fff4d5; --amber-09: #ffb224; --amber-11: #ad5700;
    --red-03: #ffefef; --red-09: #e5484d; --red-11: #cd2b31;
    --base-00: #ffffff;

    --page: var(--gray-01); --card: var(--base-00); --sunken: var(--gray-02);
    --line: var(--gray-06); --line-soft: var(--gray-04);
    --ink: var(--gray-12); --muted: var(--gray-11); --faint: var(--gray-09);
    --brand: var(--lilac-09); --brand-ink: var(--lilac-11); --brand-soft: var(--lilac-03);
    --hero: var(--gray-12); --hero-ink: #fafafa; --hero-muted: #a8a8a8;
    --hero-line: #2e2e2e; --hero-sunken: #1f1f1f;

    --shadow: 0 1px 2px rgba(0, 0, 0, .04), 0 1px 3px rgba(0, 0, 0, .05);
    --r: 10px; --r-sm: 6px;
    --mono: Inconsolata, ui-monospace, SFMono-Regular, Menlo, monospace;
    --sans: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      color-scheme: dark;
      --gray-01: #161616; --gray-02: #1c1c1c; --gray-03: #232323; --gray-04: #282828;
      --gray-06: #343434; --gray-08: #505050; --gray-09: #707070; --gray-11: #a0a0a0;
      --gray-12: #ededed;
      --lilac-03: #251e40; --lilac-06: #3c2e69; --lilac-09: #6e56cf; --lilac-11: #9e8cfc;
      --green-03: #0f291e; --green-09: #30a46c; --green-11: #4cc38a;
      --amber-03: #341c00; --amber-09: #ffb224; --amber-11: #f1a10d;
      --red-03: #3c181a; --red-09: #e5484d; --red-11: #ff6369;
      --base-00: #000000;
      --page: var(--gray-01); --card: var(--gray-02); --sunken: var(--gray-03);
      --brand: var(--lilac-11); --brand-ink: var(--lilac-11);
      --hero: #000000; --hero-ink: #ededed; --hero-muted: #a0a0a0;
      --hero-line: #2a2a2a; --hero-sunken: #161616;
      --shadow: none;
    }
  }
  :root[data-theme="dark"] {
    color-scheme: dark;
    --gray-01: #161616; --gray-02: #1c1c1c; --gray-03: #232323; --gray-04: #282828;
    --gray-06: #343434; --gray-08: #505050; --gray-09: #707070; --gray-11: #a0a0a0;
    --gray-12: #ededed;
    --lilac-03: #251e40; --lilac-06: #3c2e69; --lilac-09: #6e56cf; --lilac-11: #9e8cfc;
    --green-03: #0f291e; --green-09: #30a46c; --green-11: #4cc38a;
    --amber-03: #341c00; --amber-09: #ffb224; --amber-11: #f1a10d;
    --red-03: #3c181a; --red-09: #e5484d; --red-11: #ff6369;
    --base-00: #000000;
    --page: var(--gray-01); --card: var(--gray-02); --sunken: var(--gray-03);
    --brand: var(--lilac-11); --brand-ink: var(--lilac-11);
    --hero: #000000; --hero-ink: #ededed; --hero-muted: #a0a0a0;
    --hero-line: #2a2a2a; --hero-sunken: #161616;
    --shadow: none;
  }

  body {
    background: var(--page); color: var(--ink); font-family: var(--sans);
    line-height: 1.6; -webkit-font-smoothing: antialiased;
    font-variant-numeric: tabular-nums;
  }
  .bar {
    padding-left: max(20px, env(safe-area-inset-left, 0px));
    padding-right: max(20px, env(safe-area-inset-right, 0px));
  }
  .bar > .in { max-width: 70rem; margin: 0 auto; }

  /* The landing block an open source project opens with: what it is, what it
     claims, and the two or three things you would actually click. */
  .hero { background: var(--hero); color: var(--hero-ink); }
  .hero .in { padding: 3.2rem 0 2.8rem; }
  .hero .eyebrow {
    font-family: var(--mono); font-size: .8rem; letter-spacing: .04em;
    color: var(--lilac-11); margin: 0 0 .9rem;
  }
  h1 {
    font-size: 2.6rem; font-weight: 700; letter-spacing: -0.04em; line-height: 1.1;
    margin: 0 0 .9rem; max-width: 20ch; text-wrap: balance;
  }
  .hero .pitch {
    font-size: 1.08rem; color: var(--hero-muted); max-width: 40rem; margin: 0 0 1.6rem;
  }
  .hero .pitch b { color: var(--hero-ink); font-weight: 500; }
  @media (max-width: 34rem) {
    .hero .in { padding: 2.4rem 0 2.2rem; }
    h1 { font-size: 1.95rem; max-width: none; }
    .hero .pitch { font-size: 1rem; }
    .actions .btn { flex: 1 1 auto; text-align: center; }
  }
  .actions { display: flex; flex-wrap: wrap; gap: .6rem; margin-bottom: 1.8rem; }
  .btn {
    display: inline-block; font-size: .88rem; font-weight: 500; text-decoration: none;
    border-radius: var(--r-sm); padding: .55rem 1rem; border: 1px solid transparent;
  }
  .btn.primary { background: var(--lilac-09); color: #ffffff; }
  .btn.primary:hover { background: var(--lilac-11); }
  .btn.ghost { border-color: var(--hero-line); color: var(--hero-ink); }
  .btn.ghost:hover { border-color: var(--hero-muted); }
  .badges { display: flex; flex-wrap: wrap; gap: .4rem; }
  .badge {
    display: inline-flex; align-items: center; gap: .4rem;
    font-family: var(--mono); font-size: .76rem; color: var(--hero-muted);
    background: var(--hero-sunken); border: 1px solid var(--hero-line);
    border-radius: 999px; padding: .2rem .7rem;
  }
  .badge b { color: var(--hero-ink); font-weight: 500; }
  .badge.alert b { color: var(--red-11); }

  /* The section links, as a quiet rail under the hero. */
  .nav { background: var(--card); border-bottom: 1px solid var(--line); }
  .nav .in {
    display: flex; flex-wrap: wrap; gap: .1rem .2rem; padding: .5rem 0;
  }
  .nav a {
    font-size: .84rem; color: var(--muted); text-decoration: none;
    padding: .35rem .65rem; border-radius: var(--r-sm);
  }
  .nav a:hover { color: var(--ink); background: var(--sunken); }

  .wrap {
    max-width: 70rem; margin: 0 auto;
    padding-left: max(20px, env(safe-area-inset-left, 0px));
    padding-right: max(20px, env(safe-area-inset-right, 0px));
    padding-block: 2.6rem 4rem;
  }

  h2 {
    font-size: 1.35rem; font-weight: 600; letter-spacing: -0.02em;
    margin: 3rem 0 .8rem;
  }
  p { margin: .75rem 0; color: var(--ink); max-width: 44rem; }
  a { color: var(--brand-ink); text-underline-offset: 3px; }
  code { font-family: var(--mono); font-size: .9em; }

  .stats {
    display: grid; gap: .8rem; margin: 1.3rem 0;
    grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
  }
  .stat {
    background: var(--card); border: 1px solid var(--line); border-radius: var(--r);
    padding: .9rem 1rem; box-shadow: var(--shadow); min-width: 0;
  }
  .stat .k { font-size: .76rem; color: var(--muted); display: block; }
  .stat .n {
    font-size: 1.6rem; font-weight: 600; letter-spacing: -0.025em;
    display: block; margin-top: .2rem; line-height: 1.15;
  }
  .stat .n.bad { color: var(--red-11); }
  .stat .s { font-size: .76rem; color: var(--faint); display: block; margin-top: .15rem;
             overflow-wrap: anywhere; }

  .runline { display: flex; flex-wrap: wrap; gap: .35rem .5rem; margin: 0; font-size: .78rem;
             color: var(--muted); }
  .runline span { background: var(--sunken); border: 1px solid var(--line);
                  border-radius: 999px; padding: .2rem .65rem; white-space: nowrap; }

  .card {
    background: var(--card); border: 1px solid var(--line); border-radius: var(--r);
    box-shadow: var(--shadow); margin: 1rem 0; overflow: hidden;
  }
  .card > .chead { padding: .95rem 1.15rem; border-bottom: 1px solid var(--line-soft); }
  .card > .chead .t { font-weight: 600; font-size: .98rem; margin: 0; }
  .card > .chead .d { color: var(--muted); font-size: .82rem; margin: .2rem 0 0; }
  .card > .cbody { padding: 1.05rem 1.15rem; }
  .card > .cbody.flush { padding: 0; }

  .echo .row {
    display: grid; grid-template-columns: minmax(8rem, 13rem) minmax(0, 1fr);
    gap: .2rem 1.3rem; padding: .95rem 1.15rem;
    border-bottom: 1px solid var(--line-soft); align-items: baseline;
  }
  .echo .row:last-child { border-bottom: 0; }
  .echo .row.origin { background: var(--sunken); }
  .echo .who { font-size: .84rem; color: var(--muted); font-weight: 500; overflow-wrap: anywhere; }
  .echo .row.origin .who { color: var(--ink); }
  .echo .said { font-family: var(--mono); font-size: 1.15rem; font-weight: 600;
                overflow-wrap: anywhere; }
  .echo .row.origin .said { font-size: 1.5rem; color: var(--brand-ink); }
  .echo .said.off { color: var(--red-11); }
  .echo .note { grid-column: 2; font-size: .83rem; color: var(--muted); margin-top: .3rem; }
  @media (max-width: 38rem) {
    .echo .row { grid-template-columns: minmax(0, 1fr); gap: .3rem; }
    .echo .note { grid-column: 1; }
    .echo .said { font-size: 1rem; }
    .echo .row.origin .said { font-size: 1.2rem; }
  }

  .v { display: inline-block; font-size: .74rem; font-weight: 500;
       padding: .13rem .55rem; border-radius: 999px; white-space: nowrap; }
  .v.handled { color: var(--green-11); background: var(--green-03); }
  .v.wrong { color: var(--red-11); background: var(--red-03); font-weight: 600; }
  .v.crashed { color: var(--amber-11); background: var(--amber-03); }
  .v.undefined { color: var(--faint); background: transparent; padding-left: 0; }
  .v.unmeasured { color: var(--muted); background: var(--gray-03); font-style: italic; }
  .mark { color: var(--green-11); font-weight: 500; }
  .mark.off { color: var(--red-11); font-weight: 500; }
  .legend { display: flex; flex-wrap: wrap; gap: .4rem 1.2rem; font-size: .82rem;
            color: var(--muted); margin: .2rem 0 .9rem; }

  .mwrap { overflow-x: auto; max-width: 100%; }
  table.matrix { border-collapse: collapse; width: 100%; font-size: .85rem; }
  table.matrix th, table.matrix td { padding: .55rem .9rem; text-align: left;
    border-bottom: 1px solid var(--line-soft); }
  table.matrix thead th { background: var(--sunken); border-bottom: 1px solid var(--line);
    font-weight: 500; font-size: .78rem; color: var(--muted); position: sticky; top: 0; }
  td.sid { font-family: var(--mono); font-size: .82rem; white-space: nowrap; color: var(--brand-ink); }
  td.sname { color: var(--ink); }
  tr.grp td { background: var(--sunken); border-bottom: 1px solid var(--line);
    font-weight: 600; font-size: .8rem; color: var(--muted); }
  tbody tr:hover td { background: var(--sunken); }

  .finding {
    background: var(--card); border: 1px solid var(--line); border-radius: var(--r);
    box-shadow: var(--shadow); padding: 1.05rem 1.15rem; margin: .9rem 0;
  }
  .finding.alert { border-left: 3px solid var(--red-09); }
  .finding .top { display: flex; flex-wrap: wrap; gap: .4rem .75rem; align-items: baseline;
                  margin-bottom: .75rem; }
  .fid { font-family: var(--mono); font-size: .78rem; font-weight: 600; color: var(--muted);
         background: var(--sunken); border-radius: 999px; padding: .1rem .55rem; }
  .finding.alert .fid { color: var(--red-11); background: var(--red-03); }
  .ftitle { font-weight: 600; font-size: 1rem; }
  .tags { font-size: .79rem; color: var(--faint); }
  .finding dl { display: grid; grid-template-columns: minmax(6.5rem, max-content) minmax(0, 1fr);
    gap: .4rem 1.1rem; margin: 0; font-size: .87rem; }
  .finding dt { color: var(--faint); font-size: .79rem; padding-top: .1rem; }
  .finding dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
  .finding p { max-width: 46rem; margin: .4rem 0; }
  .hash { font-family: var(--mono); font-size: .8rem; word-break: break-all;
          overflow-wrap: anywhere; color: var(--muted); }
  .bad { color: var(--red-11); }

  .tally { display: grid; gap: .7rem; margin: 1rem 0 1.3rem;
           grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr)); }
  .tally div { background: var(--card); border: 1px solid var(--line);
               border-radius: var(--r-sm); padding: .7rem .9rem; min-width: 0; }
  .tally b { display: block; font-size: 1.3rem; font-weight: 600; line-height: 1.2;
             letter-spacing: -0.02em; }
  .tally b.bad { color: var(--red-11); }
  .tally small { display: block; font-size: .78rem; color: var(--muted); margin-top: .1rem; }

  .attest { background: var(--sunken); border: 1px solid var(--line); border-radius: var(--r);
            padding: 1.05rem 1.15rem; margin-top: 2.6rem; font-family: var(--mono);
            font-size: .82rem; color: var(--muted); overflow-wrap: anywhere; line-height: 1.95; }
  .attest b { color: var(--ink); font-weight: 600; }
  footer { margin-top: 1.4rem; font-size: .82rem; color: var(--faint); }
</style>
<header class="hero bar"><div class="in">
  <p class="eyebrow">Readback</p>
  <h1>A conformance test kit for software that reads the Stellar ledger.</h1>
  <p class="pitch">
    ${result.shape_count} rare but entirely valid transactions, each carrying the answer the
    ledger itself recorded. The failure it looks for is not the crash.
    <b>It is the confident wrong number</b>, which tells nobody.
  </p>
  <div class="actions">
    <a class="btn primary" href="#findings">See what it found</a>
    <a class="btn ghost" href="hardening.html">Hardening guide</a>
    <a class="btn ghost" href="https://github.com/DevofNemo/readback">Source</a>
  </div>
  <div class="badges">
    <span class="badge">corpus <b>${esc(result.corpus_version)}</b></span>
    <span class="badge">shapes <b>${result.shape_count}</b></span>
    <span class="badge">subjects <b>${result.subjects.length}</b></span>
    <span class="badge${t.wrong ? ' alert' : ''}">findings <b>${t.wrong}</b></span>
    <span class="badge">licence <b>Apache&#8209;2.0</b></span>
  </div>
</div></header>

<div class="nav bar"><div class="in">
  <a href="hardening.html">Hardening guide</a>
  <a href="corpus.html">The corpus, shape by shape</a>
  <a href="coverage.html">Coverage</a>
  <a href="sightings-catalogue.html">The eighteen sightings</a>
  <a href="linter.html">The linter</a>
  <a href="#limits">What this does not do</a>
  <a href="candidates.html">Next version</a>
  <a href="security.html">Reporting a finding</a>
  <a href="result.json">result.json</a>
</div></div>

<div class="wrap">

<p style="color:var(--muted);max-width:46rem;margin-top:0">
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

${!result.measurement ? '' : `<p style="color:var(--muted);font-size:.86rem;max-width:44rem">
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
  </div></div>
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
${(result.subjects_skipped ?? []).length === 0 ? '' : `<p style="color:var(--muted);font-size:.86rem">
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
<div class="card"><div class="cbody flush"><div class="mwrap">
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
<p style="color:var(--muted);font-size:.86rem;max-width:42rem">
  These cases reproduce the mechanism a finding rests on, not the whole shape. A shape pins down a
  precise combination, and most of the fifty-one exist because somebody built them on purpose.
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
