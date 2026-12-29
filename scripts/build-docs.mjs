// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Builds the published pages: the corpus reference and the latest report.
//
// The reference is generated from the register rather than written beside it,
// so the two cannot drift apart. Running this is part of preparing a release.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderMarkdown, page } from './markdown.mjs';
import { SITE, head, panelState } from '../src/shell.mjs';
import { buildPages } from '../src/report.mjs';
import { loadCorpus } from '../src/runner.mjs';

// A clause as it is written where a sentence begins.
const opener = (text) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);

// Pages that failed to build, reported together and fatal at the end.
const failures = [];

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const docs = path.join(root, 'docs');
await fs.mkdir(docs, { recursive: true });

// The panel on every page reports the state of the last run. Without one the
// documents still build; the panel says there is no run loaded rather than
// showing numbers from nowhere.
let result = null;
try {
  result = JSON.parse(await fs.readFile(path.join(root, 'out', 'result.json'), 'utf8'));
} catch { /* no run in this checkout */ }
const runState = panelState(result);

const doc = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'shapes.json'), 'utf8'));
const sources = JSON.parse(await fs.readFile(path.join(root, 'corpus', 'sources.json'), 'utf8'));

const fixtures = {};
for (const shape of doc.shapes) {
  fixtures[shape.id] = JSON.parse(await fs.readFile(
    path.join(root, 'corpus', 'fixtures', `${shape.id}.json`), 'utf8'));
}

const lines = [];
lines.push('# The corpus');
lines.push('');
lines.push(`${doc.shapes.length} transaction shapes in ${Object.keys(doc.groups).length} groups.`);
lines.push('Every one is valid, every one has been constructed on a live network, and every one is');
lines.push('a place where a reasonable assumption about the ledger turns out to be false.');
lines.push('');
lines.push('This page is generated from `corpus/shapes.json` and the captured fixtures. Each entry');
lines.push('gives the question a reader is asked, the answer the ledger holds, where it lives,');
lines.push('and the transaction it was captured from. A reader is graded on the fields listed');
lines.push('under the answer and on nothing else. The same answers are in `docs/truth.json`.');
lines.push('');
// An empty header cell announces nothing to a screen reader, and these are
// label-and-value tables whose first column is the label.
lines.push('| what | value |');
lines.push('| --- | --- |');
lines.push(`| shapes | ${doc.shapes.length} |`);
lines.push(`| network | ${sources.network} |`);
lines.push(`| decoder | ${fixtures[doc.shapes[0].id].derived_by} |`);
lines.push('');
lines.push('These bytes are what the network served when the corpus was captured, and that');
lines.push('is not quite the same as what it serves now. Re-running the capture returns');
lines.push('different meta for a handful of transactions, and not the same handful each');
lines.push('time, even though every one of them had closed before the capture ran. The answer the');
lines.push('canonical decoder derives from those bytes does not change, which is why the');
lines.push('corpus is pinned to the stored bytes rather than re-fetched: a re-capture would');
lines.push('move the corpus digest, and with it the result hash the attestation names,');
lines.push('without moving a single answer. The capture script reports this when it');
lines.push('happens rather than writing it in quietly.');
lines.push('');

// One value of an answer, as it has to be given: a string in quotes, a number
// without. A pipe would end the table cell.
const shown = (value) => `\`${JSON.stringify(value).replaceAll('|', '\\u007c')}\``;

for (const [letter, title] of Object.entries(doc.groups)) {
  const inGroup = doc.shapes.filter((s) => s.group === letter);
  if (!inGroup.length) continue;
  lines.push(`## ${letter}. ${title}`);
  lines.push('');
  for (const shape of inGroup) {
    const fx = fixtures[shape.id];
    lines.push(`### ${shape.id}. ${shape.name}`);
    lines.push('');
    lines.push(`*${shape.basis}*`);
    lines.push('');
    lines.push(`**Asks.** ${shape.question}`);
    lines.push('');
    lines.push("**The ledger's answer.**");
    lines.push('');
    lines.push('| graded field | value |');
    lines.push('| --- | --- |');
    for (const key of shape.primary) lines.push(`| \`${key}\` | ${shown(fx.truth.answer[key])} |`);
    lines.push('');
    const others = Object.keys(fx.truth.answer).filter((key) => !shape.primary.includes(key));
    if (others.length) {
      lines.push(`Recorded and not graded: ${others.map((key) => `\`${key}\``).join(', ')}.`);
      lines.push('');
    }
    // The fixtures hold these as clauses, so the capital is added here.
    lines.push(`**What makes it unusual.** ${opener(fx.truth.evidence)}.`);
    lines.push('');
    lines.push(`**Found at.** \`${shape.truth}\``);
    lines.push('');
    lines.push(`**Severity of a wrong answer.** ${opener(shape.severity_if_wrong)}.`);
    lines.push('');
    if (fx.truth.gap) {
      lines.push(`**Partial coverage.** ${fx.truth.gap}`);
      lines.push('');
    }
    const hashes = (sources.sources[shape.id] ?? []);
    if (hashes.length) {
      lines.push('**Captured from.**');
      lines.push('');
      // Linked to the record on the network, so a reader checking a shape is
      // one click from the bytes rather than sixty-four characters of copying.
      const horizon = sources.network === 'public'
        ? 'https://horizon.stellar.org'
        : 'https://horizon-testnet.stellar.org';
      for (const h of hashes) lines.push(`- [\`${h}\`](${horizon}/transactions/${h})`);
      lines.push('');
    } else {
      lines.push('**Captured from.** the ledger header, not a transaction.');
      lines.push('');
    }
  }
}

await fs.writeFile(path.join(docs, 'corpus.md'), `${lines.join('\n')}\n`);
console.log(`wrote docs/corpus.md (${lines.length} lines)`);

// GitHub Pages is served with .nojekyll, so nothing converts markdown there.
// A link from the report to a .md file would hand the visitor raw text, so each
// document is rendered to HTML beside its source. The .md stays for the
// repository view, which renders it on GitHub itself.
// SECURITY.md lives at the repository root because that is where GitHub looks
// for it, and is copied in here because only docs/ is published.
await fs.copyFile(path.join(root, 'SECURITY.md'), path.join(docs, 'security.md'));
// The linter's measurements are kept beside its code and published from there,
// so the page and the repository cannot drift apart.
await fs.copyFile(path.join(root, 'linter', 'MEASURED.md'), path.join(docs, 'linter.md'));

const shapeIds = new Set(doc.shapes.map((s) => s.id));

const PAGES = [
  ['hardening.md', 'Indexer hardening guide'],
  ['adapters.md', 'Measuring your own reader'],
  ['mutation.md', 'Whether the checks would notice'],
  ['cold.md', 'What nothing here runs'],
  ['candidates.md', 'Next version candidates'],
  ['sightings-catalogue.md', 'The eighteen sightings the RFP names'],
  ['protocol.md', 'What the last protocol added'],
  ['linter.md', 'The linter, and what it got wrong'],
  ['corpus.md', 'The corpus'],
  ['coverage.md', 'Coverage'],
  ['manifest.md', 'Manifest'],
  ['security.md', 'Reporting what this kit finds'],
];
/**
 * The mutation table, rendered from what the instrument wrote.
 *
 * It used to be typed into the page by hand, which is how a row came to say
 * nine check scripts while there were fourteen of them, and how a file could
 * be changed without the figure beside it moving. The groups are file lists in
 * corpus/mutation-groups.json and the figures come from corpus/mutation.json,
 * so a row is a measurement or it says plainly that it has not been taken.
 */
async function mutationTable() {
  const groups = JSON.parse(await fs.readFile(
    path.join(root, 'corpus', 'mutation-groups.json'), 'utf8'));
  const record = JSON.parse(await fs.readFile(
    path.join(root, 'corpus', 'mutation.json'), 'utf8'));

  // Whether each figure still describes the file it was taken from. The record
  // carries a digest of that file, because a date says when a measurement
  // happened and not what it measured: a figure taken before a rewrite went on
  // being published beside the rewritten file as though it still applied.
  const { createHash } = await import('node:crypto');
  const moved = async (rel) => {
    const taken = record.files?.[rel]?.of_file;
    if (!taken) return false;
    const now = createHash('sha256')
      .update(await fs.readFile(path.join(root, rel))).digest('hex').slice(0, 16);
    return now !== taken;
  };

  const rows = ['| files | mutations run | not noticed |', '| --- | --- | --- |'];
  let run = 0;
  let unnoticed = 0;
  let unmeasured = 0;
  let stale = 0;
  let sampled = 0;
  for (const group of groups.groups) {
    const taken = group.files.map((f) => record.files?.[f]).filter(Boolean);
    if (taken.length !== group.files.length) {
      unmeasured += 1;
      rows.push(`| ${group.label} | not measured yet | not taken |`);
      continue;
    }
    const since = [];
    for (const f of group.files) if (await moved(f)) since.push(f);
    const ran = taken.reduce((a, f) => a + f.run, 0);
    const loose = taken.reduce((a, f) => a + f.unnoticed, 0);
    if (since.length) {
      stale += 1;
      rows.push(`| ${group.label} | ${ran}, before ${since.length === 1 ? 'a change' : 'changes'}`
        + ` to ${since.join(', ')} | ${loose}, then |`);
      continue;
    }
    run += ran;
    unnoticed += loose;

    // A row where some file was sampled rather than run whole says so with
    // both numbers. A sample is a measurement as long as the page says it was
    // one; printing 4 where the file holds 83 sites, with nothing to mark it,
    // would be the worse of the two things available here.
    if (taken.some((f) => f.sampled !== undefined)) {
      sampled += 1;
      const of = taken.reduce((a, f) => a + f.sites, 0);
      rows.push(`| ${group.label} | ${ran} sampled, of ${of} | ${loose} |`);
      continue;
    }
    rows.push(`| ${group.label} | ${ran} | ${loose} |`);
  }
  // The breakdowns the page shows inside its sections: the same record, cut
  // differently, so that a reader of one section does not have to go back to
  // the summary table to find the figure it is talking about.
  const sections = {};
  for (const [name, rows_] of Object.entries(groups.sections ?? {})) {
    if (!Array.isArray(rows_)) continue;
    const lines = ['| files | mutations run | not noticed |', '| --- | --- | --- |'];
    for (const row of rows_) {
      const taken = row.files.map((f) => record.files?.[f]).filter(Boolean);
      lines.push(taken.length === row.files.length
        ? `| ${row.label} | ${taken.reduce((a, f) => a + f.run, 0)} `
          + `| ${taken.reduce((a, f) => a + f.unnoticed, 0)} |`
        : `| ${row.label} | not measured yet | not taken |`);
    }
    sections[name] = lines.join('\n');
  }

  const left = groups.unmeasured.files.length;
  return {
    table: rows.join('\n'),
    run,
    unnoticed,
    unmeasured,
    stale,
    sampled,
    measured_at: record.measured_at,
    sections,
    // Spelled out, because the page reads as prose there.
    outside: `${['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
      'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen',
      'Eighteen', 'Nineteen', 'Twenty'][left] ?? String(left)} files`,
  };
}

let mutation = null;
try {
  mutation = await mutationTable();
} catch (e) {
  failures.push(`the mutation table could not be built: ${e.message}`);
}

// The cold-code record, written by scripts/check-cold.mjs. It is taken by a run
// of its own rather than by the chain, because collecting it means running the
// chain itself under coverage. So the page says when it was taken, and says
// plainly when it has not been taken in this checkout rather than leaving a
// marker where a figure should be.
let cold = null;
try {
  cold = JSON.parse(await fs.readFile(path.join(root, 'corpus/cold.json'), 'utf8'));
} catch { /* not measured in this checkout */ }

for (const [file, title] of PAGES) {
  try {
    let md = await fs.readFile(path.join(docs, file), 'utf8');
    if (file === 'cold.md') {
      if (!md.includes('<!--cold-table-->')) {
        failures.push('docs/cold.md has no place to put the measured table');
      }
      if (cold) {
        const rows = ['| where | lines never run | functions never entered |', '| --- | --- | --- |'];
        for (const [area, counts] of Object.entries(cold.areas)) {
          rows.push(`| \`${area}\` | ${counts.cold} | ${counts.never_entered} |`);
        }
        md = md.replace('<!--cold-table-->', rows.join('\n'))
          .replace('<!--cold-total-->',
            `${cold.total} lines of this project were never run by anything it runs, across `
            + `${cold.files.length} files and ${cold.processes} processes, measured on `
            + `${cold.measured_at.slice(0, 10)}.`);
      } else {
        md = md.replace('<!--cold-table-->', '_Not measured in this checkout._')
          .replace('<!--cold-total-->',
            'This has not been measured in this checkout. Run `npm run cold`.');
      }
    }
    if (file === 'mutation.md' && mutation) {
      if (!md.includes('<!--mutation-table-->')) {
        failures.push('docs/mutation.md has no place to put the measured table');
      }
      for (const [name, table] of Object.entries(mutation.sections)) {
        md = md.replace(`<!--mutation-section:${name}-->`, table);
      }
      // The date the instrument last wrote, rather than a date typed here
      // and held to the record by a test that failed after every run.
      md = md.replace('<!--mutation-date-->', mutation.measured_at?.slice(0, 10) ?? 'no run')
        .replace('<!--mutation-unmeasured-->', mutation.outside)
        .replace('<!--mutation-table-->', mutation.table)
        .replace('<!--mutation-total-->', `${mutation.unmeasured
          ? `${mutation.run} mutations across what has been measured so far, `
            + `${mutation.unnoticed} of them unnoticed, with `
            + `${mutation.unmeasured} row${mutation.unmeasured === 1 ? '' : 's'} of the table `
            + 'not yet taken'
          : `${mutation.run} mutations, ${mutation.unnoticed === 0 ? 'none of them unnoticed'
            : `${mutation.unnoticed} of them unnoticed`}`}${mutation.sampled
          ? `. ${mutation.sampled} of the rows that have been taken `
            + `${mutation.sampled === 1 ? 'is a sample' : 'are samples'}: mutations spread `
            + 'across the files the row names rather than one at every site in them'
          : ''}${mutation.stale
          ? `. ${mutation.stale} further row${mutation.stale === 1 ? '' : 's'} `
            + `${mutation.stale === 1 ? 'was' : 'were'} measured before a file in `
            + `${mutation.stale === 1 ? 'it' : 'them'} changed, and ${mutation.stale === 1
              ? 'its figure is' : 'their figures are'} left out of the total above `
            + 'until the measurement is taken again'
          : ''}`);
    }
    // A note for somebody reading the markdown, which the page answers.
    md = md.replace(/^(?:> .*filled in when the site is built[^]*?)\n(?!>)/m, '\n');
    const html = page(`${title} - Readback`, renderMarkdown(md, {
      shapes: file === 'corpus.md' ? undefined : shapeIds,
      // corpus.html#A1 is that shape's own place on the page.
      anchor: (heading) => (file === 'corpus.md' ? heading.match(/^([A-Z]\d+)\. /)?.[1] : null),
    }), {
      current: file.replace(/\.md$/, '.html'),
      state: runState,
    });
    await fs.writeFile(path.join(docs, file.replace(/\.md$/, '.html')), html);
    console.log(`wrote docs/${file.replace(/\.md$/, '.html')}`);
  } catch (e) {
    // This printed the failure and carried on with exit 0, so a document that
    // stopped rendering simply stopped being published and the release chain
    // said nothing. check-layout reads the pages that exist, so a page that
    // was never written is not a page it finds missing. Every failure is
    // collected, so one run shows all of them, and the script exits non-zero
    // at the end.
    failures.push(`${file}: ${e.message}`);
    console.log(`could not render ${file}: ${e.message}`);
  }
}

// What GitHub Pages serves for a wrong address, at any depth, so its links are
// absolute.
await fs.writeFile(path.join(docs, '404.html'), `<!doctype html>
<html lang="en">
${head({ title: 'Page not found - Readback' })}
<div class="desk"><main class="win pane">
<h1>There is no page at this address</h1>
<p>It may have moved. These have not:</p>
<ul>
  <li><a href="${SITE}/index.html">The conformance run</a></li>
  <li><a href="${SITE}/try.html">Grade an answer in the browser</a></li>
  <li><a href="${SITE}/corpus.html">The corpus</a></li>
</ul>
</main></div>
</html>
`);

const measurement = async (file) => {
  try {
    return JSON.parse(await fs.readFile(path.join(root, file), 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
};
if (result) {
  try {
    const pages = buildPages(result, await loadCorpus(),
      await measurement('out/sightings.json'), await measurement('crosscheck/result.json'));
    for (const [file, html] of Object.entries(pages)) {
      await fs.writeFile(path.join(docs, file), html);
      console.log(`wrote docs/${file}`);
    }
  } catch (e) {
    failures.push(`limits, withdrawn findings and evidence: ${e.message}`);
  }
}

// The report, if one has been generated, becomes the published page.
try {
  const report = await fs.readFile(path.join(root, 'out', 'index.html'), 'utf8');
  await fs.writeFile(path.join(docs, 'index.html'), report);
  await fs.writeFile(path.join(docs, '.nojekyll'), '');
  const result = await fs.readFile(path.join(root, 'out', 'result.json'), 'utf8');
  await fs.writeFile(path.join(docs, 'result.json'), result);
  console.log('wrote docs/index.html, docs/result.json, docs/.nojekyll');
} catch (e) {
  // The report is a build output and a clean checkout has none, so its
  // absence is tolerated. Anything else here is a failure: an unreadable or
  // unwritable report used to print the same reassuring line.
  if (e.code === 'ENOENT') {
    console.log('no report in out/ yet; run `readback report` first to publish one');
  } else {
    failures.push(`publishing the report: ${e.message}`);
    console.log(`could not publish the report: ${e.message}`);
  }
}

// The try page is built from the same corpus and shares the shell, so it is
// part of building the docs rather than a separate command somebody has to
// remember.
await import('./build-try.mjs');

if (failures.length) {
  console.log(`\n${failures.length} page${failures.length === 1 ? '' : 's'} did not build:`);
  for (const f of failures) console.log(`  ${f}`);
  process.exit(1);
}
