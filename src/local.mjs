// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The report for a reader you are still working on.
//
// The published page refuses a wrong answer nobody has reported, because there
// it is an accusation. For your own reader the wrong answers are what you came
// for. So a run that finds some is written under names of its own, which no
// script here publishes, and the page says at the top what it is.

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** The readers this repository publishes figures about. */
const PUBLISHED = ['go-sdk', 'horizon', 'ingest-sdk', 'js-sdk', 'rust-xdr', 'wallet-backend'];

/** Wrong answers with nothing recorded to say the maintainers were told. */
export function undisclosed(result) {
  return result.cells.filter(
    (c) => c.verdict === 'wrong' && !c.adapter_fault && (c.disclosure ?? 'none') === 'none');
}

/**
 * Whether this run gets a local report in place of the page.
 *
 * Only when every undisclosed wrong answer belongs to a reader this repository
 * does not publish. One about a published reader still stops the report.
 */
export function isLocal(result) {
  const open = undisclosed(result);
  return open.length > 0 && !open.some((c) => PUBLISHED.includes(c.subject));
}

export function localReport(result, questions) {
  const order = ['wrong', 'crashed', 'unmeasured', 'undefined', 'handled'];
  const said = { handled: 'agrees', undefined: 'not covered', unmeasured: 'not measured' };
  const show = (v) => (v === undefined ? '' : `<pre>${esc(JSON.stringify(v, null, 1))}</pre>`);
  const rows = [...result.cells]
    .sort((a, b) => order.indexOf(a.verdict) - order.indexOf(b.verdict))
    .map((c) => {
      const open = c.verdict === 'wrong' || c.verdict === 'crashed';
      const verdict = c.adapter_fault ? 'adapter fault' : (said[c.verdict] ?? c.verdict);
      return `<tr class="${open ? 'open' : ''}"><td>${esc(c.shape)}</td><td>${esc(c.subject)}</td>`
        + `<td>${esc(verdict)}</td><td>${esc(questions[c.shape])}`
        + `${c.detail ? `<br><small>${esc(c.detail)}</small>` : ''}</td>`
        + `<td>${open ? show(c.expected) : ''}</td><td>${open ? show(c.actual) : ''}</td></tr>`;
    });
  const t = result.tally;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Local report, not for publication</title>
<style>
body { font: 15px/1.5 system-ui, sans-serif; margin: 2rem auto; max-width: 75rem; padding: 0 1rem; }
.notice { border: 2px solid #b00; padding: .8rem 1rem; }
.scroll { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; }
th, td { border-bottom: 1px solid #ccc; padding: .4rem .6rem; text-align: left; vertical-align: top; }
.open td { background: #fff1f0; }
pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
</head>
<body>
<h1>Local report</h1>
<p class="notice"><strong>For your own use, not for publication.</strong> This run holds wrong
answers that nobody has been told about. Before you publish one about software you do not
maintain, report it to the people who do.</p>
<p>${Number(t.handled)} agree, ${Number(t.wrong)} wrong, ${Number(t.crashed)} crashed,
${Number(t.undefined)} not covered, ${Number(t.unmeasured)} not measured.
Result hash <code>${esc(result.result_hash)}</code>.</p>
<div class="scroll"><table>
<thead><tr><th>shape</th><th>reader</th><th>verdict</th><th>question</th><th>the ledger</th><th>your reader</th></tr></thead>
<tbody>
${rows.join('\n')}
</tbody>
</table></div>
</body>
</html>
`;
}
