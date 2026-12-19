// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// What makes the try page work. Everything here runs in the visitor's browser.
//
// Nothing is sent anywhere. The grader is the kit's own module, copied into
// this directory at build time rather than rewritten for the page, and the
// live run loads the SDK's browser build and the frozen fixtures only when
// somebody asks for them.

import { grade } from './verdict.mjs';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};

let truth = null;

// ---------------------------------------------------------------- grading

async function loadTruth() {
  if (truth) return truth;
  // res.ok was never looked at, so a 404 or a proxy's error page went into
  // res.json() and came back as a parse error that says nothing about what
  // went wrong. The page is served from the same directory as this file, so
  // the only way this fails is that the deploy is incomplete, and that is
  // worth saying in those words.
  const res = await fetch('truth.json');
  if (!res.ok) {
    throw new Error(`truth.json came back ${res.status}; this page was published without it`);
  }
  try {
    truth = await res.json();
  } catch {
    throw new Error('truth.json did not parse as JSON; this page was published with a broken copy');
  }
  if (!truth || typeof truth !== 'object' || !Object.keys(truth).length) {
    throw new Error('truth.json carries no shapes');
  }
  return truth;
}

function describe(shape) {
  const asks = $('asks');
  asks.replaceChildren();

  const q = el('p', 'q', shape.question);
  asks.append(q);

  const dl = el('dl', 'meta');
  const row = (k, v) => {
    dl.append(el('dt', null, k));
    const dd = el('dd');
    if (v instanceof Node) dd.append(v); else dd.textContent = v;
    dl.append(dd);
  };
  row('compared on', shape.primary.join(', '));
  row('the ledger keeps it in', shape.where);
  row('if a reader gets this wrong', shape.severity_if_wrong);
  if (shape.hashes.length) {
    // One click to the record this shape was captured from, rather than
    // sixty-four characters to copy out of a definition list.
    const link = el('a', 'txlink');
    link.href = `https://horizon-testnet.stellar.org/transactions/${shape.hashes[0]}`;
    link.target = '_blank';
    link.rel = 'noreferrer noopener';
    link.textContent = shape.hashes[0];
    row('captured from', link);
  }
  if (shape.gap) row('partial coverage', shape.gap);
  asks.append(dl);

  // A starting point rather than an answer: the keys that are compared, each
  // left empty, so nobody has to guess the shape of the reply.
  // The template is a starting point, not an eraser. Changing the shape used
  // to overwrite whatever had been typed, with no warning and no way back, so
  // reading a neighbouring question cost you your answer. An answer that is
  // still the untouched template of another shape is safe to replace; one that
  // somebody edited is not.
  const template = JSON.stringify(Object.fromEntries(shape.primary.map((k) => [k, ''])), null, 2);
  const current = $('answer').value.trim();
  const untouched = current === '' || TEMPLATES.has(current);
  TEMPLATES.add(template);
  if (untouched) $('answer').value = template;
  $('out-grade').hidden = true;
}

// Every template this page has offered, so a shape change can tell an
// untouched one from an answer somebody wrote.
const TEMPLATES = new Set();

function readReply(shape) {
  const raw = $('answer').value.trim();
  if (!raw) throw new Error('nothing to grade yet');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new Error(`that is not JSON: ${e.message}`);
  }
  // Either a full reply, the way an adapter returns one, or just the value,
  // which is what somebody pasting from their own output actually has.
  if (parsed && typeof parsed === 'object'
    && ('value' in parsed || 'absent' in parsed || 'unsupported' in parsed
      || 'unmeasured' in parsed)) {
    return named(shape, parsed);
  }
  return named(shape, { value: parsed });
}

/**
 * Give a bare value the key the shape grades on.
 *
 * Grading reads `value[key]` for each key the shape compares, so a scalar
 * value had no key and read as null for every one of them. Pasting the
 * correct answer to a single-key shape, which is what the page invites and
 * what 37 of the 54 shapes are, came back "wrong, severity critical,
 * disagrees on stroops" with "your software: null" beside it. The page told
 * people their software returned nothing when it had returned the right
 * answer, under the most alarming label on the site.
 *
 * Only done where it is unambiguous: one key to grade on, and a value that is
 * not already an object. Anything else is left exactly as pasted.
 */
function named(shape, reply) {
  const keys = shape?.primary ?? [];
  if (keys.length !== 1) return reply;
  const v = reply.value;
  if (v === undefined || (v !== null && typeof v === 'object')) return reply;
  return { ...reply, value: { [keys[0]]: v } };
}

const VERDICT_WORD = {
  handled: 'handled',
  wrong: 'wrong',
  crashed: 'kit fault',
  undefined: 'not covered',
  unmeasured: 'not measured',
};

function showVerdict(shape, reply) {
  const out = $('out-grade');
  out.replaceChildren();
  out.hidden = false;

  const result = grade(shape, shape.answer, reply);
  const head = el('div', 'vhead');
  head.append(el('span', `v ${result.verdict}`, VERDICT_WORD[result.verdict] ?? result.verdict));
  if (result.verdict === 'wrong' && result.severity !== 'none') {
    head.append(el('span', 'tags', `severity ${result.severity}`));
  }
  if (result.adapter_fault) {
    head.append(el('span', 'tags', 'a fault in the reply, not in your software'));
  }
  out.append(head);

  if (result.detail) out.append(el('p', 'detail', result.detail));

  if (result.verdict === 'handled') {
    out.append(el('p', 'detail', 'This agrees with what the ledger recorded, on every key '
      + 'that is compared.'));
  }

  const table = el('div', 'cmp');
  const line = (label, value, cls) => {
    table.append(el('span', 'cmpk', label));
    table.append(el('span', `cmpv ${cls ?? ''}`,
      value === null || value === undefined ? '(nothing)' : JSON.stringify(value)));
  };
  line('the ledger', pick(shape.answer, shape.primary), 'hi');
  if (result.verdict !== 'undefined') {
    line('your software', result.actual ?? null, result.verdict === 'wrong' ? 'no' : 'ok');
  }
  out.append(table);

  const where = el('p', 'detail');
  where.append(document.createTextNode('The ledger\'s answer is derived from the canonical '
    + 'decoder, not from any library: '));
  where.append(el('em', null, shape.evidence));
  out.append(where);
}

function pick(answer, keys) {
  return Object.fromEntries(keys.map((k) => [k, answer?.[k] ?? null]));
}

function fail(message) {
  const out = $('out-grade');
  out.replaceChildren();
  out.hidden = false;
  out.append(el('p', 'detail bad', message));
}

async function setUpGrading() {
  // This awaited without a guard. When truth.json failed, the function threw
  // before wiring anything, so the shape picker stayed empty and the grade
  // button kept its enabled look while its listener had never been attached:
  // a control that does nothing and says nothing, on a page whose argument is
  // that a measurement should explain itself.
  let data;
  try {
    data = await loadTruth();
  } catch (e) {
    for (const id of ['shape', 'grade', 'answer']) {
      const node = document.getElementById(id);
      if (node) node.disabled = true;
    }
    fail(`grading is unavailable: ${e.message}`);
    return;
  }
  const picker = $('shape');
  const current = () => data[picker.value];

  picker.addEventListener('change', () => describe(current()));
  describe(current());

  $('grade').addEventListener('click', () => {
    try {
      showVerdict(current(), readReply(current()));
    } catch (e) {
      fail(e.message);
    }
  });
  $('absent').addEventListener('click', () => {
    showVerdict(current(), { absent: 'our record carries no such field' });
  });
  $('unsupported').addEventListener('click', () => {
    showVerdict(current(), { unsupported: 'we have no surface for this question' });
  });
}

// ---------------------------------------------------------------- live run

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = src;
    tag.onload = resolve;
    tag.onerror = () => reject(new Error(`could not load ${src}`));
    document.head.append(tag);
  });
}

// index is the row number in the console's first column. It was always passed
// as nothing, so that column, 3.6rem of it, was blank on every line of this
// page while the front page's console numbers the same column. Every row was
// indented past an empty space for no reason, and a reader could not refer to
// a line by number.
function logLine(out, cls, subject, message, verdict, index) {
  const line = el('div', `l ${cls}`);
  line.append(el('span', 'ix', index === undefined ? '' : String(index).padStart(3, '0')));
  line.append(el('span', 'su', subject ?? ''));
  line.append(el('span', 'ms', message));
  line.append(el('span', 'vd', verdict ?? ''));
  out.append(line);
  out.scrollTop = out.scrollHeight;
  return line;
}

const TONE = { handled: 'ok', wrong: 'no', crashed: 'hi', undefined: '', unmeasured: 'hi' };
const SAID = { handled: 'ok', wrong: 'WRONG', crashed: 'crash', undefined: '-', unmeasured: 'skipped' };

async function runHere() {
  const out = $('live-out');
  out.replaceChildren();
  $('live').disabled = true;

  logLine(out, 'sys', '', 'loading the SDK browser build and the frozen fixtures');
  let subject;
  let fixtures;
  try {
    const { default: BufferShim } = await import('./buffer-shim.mjs');
    // The subject is written for Node and reaches for the global Buffer. This
    // is the only thing the page puts in its way.
    globalThis.Buffer = BufferShim;
    await loadScript('stellar-sdk.min.js');
    [subject, fixtures] = await Promise.all([
      import('./js-sdk.mjs').then((m) => m.default),
      fetch('fixtures.json').then((r) => r.json()),
      loadTruth(),
    ]);
  } catch (e) {
    logLine(out, 'res no', '', `could not start: ${e.message}`, 'stopped');
    $('live').disabled = false;
    return;
  }

  const ids = Object.keys(truth);
  logLine(out, 'sys', '', `${subject.id} ${subject.version ?? ''} against ${ids.length} shapes`);

  const tally = { handled: 0, wrong: 0, crashed: 0, undefined: 0, unmeasured: 0 };
  const verdicts = {};
  const started = performance.now();

  let row = 0;
  for (const id of ids) {
    const shape = truth[id];
    let result;
    try {
      const reply = await subject.answer(shape, { ...fixtures[id], truth: { answer: shape.answer } });
      result = grade(shape, shape.answer, reply);
    } catch (e) {
      result = { verdict: 'crashed', severity: 'low', detail: String(e && e.message ? e.message : e) };
    }
    tally[result.verdict] = (tally[result.verdict] ?? 0) + 1;
    verdicts[id] = result.verdict;

    const said = result.verdict === 'handled'
      ? JSON.stringify(result.actual ?? {}).slice(0, 72)
      : (result.detail ?? result.verdict).slice(0, 72);
    logLine(out, `res ${TONE[result.verdict] ?? ''}`, `${id} ${subject.id}`,
      said, SAID[result.verdict] ?? result.verdict, ++row);
    // Yielding keeps the page answering while it runs, and makes the run
    // readable rather than a block of text appearing at once.
    await new Promise((r) => setTimeout(r, 0));
  }

  const took = ((performance.now() - started) / 1000).toFixed(3);
  logLine(out, 'sys done', '',
    `handled ${tally.handled} · wrong ${tally.wrong} · crashed ${tally.crashed}`
    + ` · not covered ${tally.undefined} · in ${took}s`);
  logLine(out, 'sys', '', 'the same subject file, the same bytes, on your machine');

  window.readbackLiveVerdicts = verdicts;
  document.documentElement.dataset.liveRun = 'done';
  $('live').disabled = false;
}

// ---------------------------------------------------------------- linting

// The runtime shim and the build are both several megabytes, so neither is
// fetched until somebody actually asks for a file to be read.
let lintReady = null;
function startLinter() {
  if (lintReady) return lintReady;
  lintReady = (async () => {
    await loadScript('wasm_exec.js');
    const go = new globalThis.Go();
    // Streaming is the right way and refuses anything not served as
    // application/wasm, which not every host does. Falling back to the bytes
    // costs a little memory and works everywhere.
    let source;
    try {
      source = await WebAssembly.instantiateStreaming(
        fetch('readback-lint.wasm'), go.importObject);
    } catch {
      const bytes = await (await fetch('readback-lint.wasm')).arrayBuffer();
      source = await WebAssembly.instantiate(bytes, go.importObject);
    }
    // run() does not resolve: the Go side parks in a select so its exported
    // functions stay alive. Awaiting it would wait forever.
    go.run(source.instance);
    const until = Date.now() + 10000;
    while (!globalThis.readbackLintReady) {
      if (Date.now() > until) throw new Error('the linter did not start');
      await new Promise((r) => setTimeout(r, 15));
    }
  })();
  // A failed start must not be remembered as the answer. The rejected promise
  // used to be kept forever, so one dropped fetch of a four megabyte download
  // meant every later click reported the same "could not start the linter"
  // without asking the network again, and the only way back was reloading the
  // page. Nothing in the interface said so.
  lintReady.catch(() => { lintReady = null; });
  return lintReady;
}

const EXAMPLE = `package indexer

// Every one of the three checks has something to say about this, which is the
// point of it. None of it is a defect on its own: each is a place where being
// right depends on something this file does not show.

func participantsOf(tx Envelope) []string {
\tvar who []string
\tfor _, op := range tx.Tx.Operations {
\t\twho = append(who, op.SourceAccount.Address())
\t}
\treturn who
}

func amountOf(op xdr.Operation) int64 {
\treturn op.Body.MustPaymentOp().Amount
}

func walk(v xdr.ScVal) int {
\tn := 1
\tfor _, entry := range v.MustMap() {
\t\tn += walk(entry.Val)
\t}
\treturn n
}
`;

function renderLint(out, name, report) {
  if (report.error) {
    out.append(el('p', 'detail bad', `${name}: ${report.error}`));
    return 0;
  }
  const byCheck = {};
  const findings = report.findings ?? [];
  for (const f of findings) (byCheck[f.check] ??= []).push(f);

  if (!findings.length) {
    out.append(el('p', 'detail', `${name}: nothing to look at. That is not the same as `
      + 'nothing being wrong: these three checks are the three the request for proposals '
      + 'names, and they are all this tool knows about.'));
    return 0;
  }

  const head = el('div', 'vhead');
  head.append(el('span', 'v crashed', `${findings.length} to look at`));
  head.append(el('span', 'tags', name));
  out.append(head);

  for (const check of report.checks) {
    const hits = byCheck[check.id] ?? [];
    for (const f of hits) {
      const item = el('div', 'lf');
      const where = el('div');
      where.append(el('span', 'lwhere', `${f.file}:${f.line}  in ${f.function}`));
      where.append(el('span', 'lcheck', check.id));
      item.append(where);
      item.append(el('div', 'lsnip', f.snippet));
      item.append(el('p', 'lsays', f.says));
      const sure = el('p', 'lsure');
      sure.append(el('b', null, 'to be sure: '));
      sure.append(document.createTextNode(f.to_be_sure));
      item.append(sure);
      out.append(item);
    }
  }
  return findings.length;
}

async function lintSources(files) {
  const out = $('out-lint');
  out.replaceChildren();
  out.hidden = false;
  out.append(el('p', 'detail', 'starting the linter, which is about four megabytes and is '
    + 'fetched only now'));

  try {
    await startLinter();
  } catch (e) {
    out.replaceChildren();
    out.append(el('p', 'detail bad', `could not start the linter: ${e.message}`));
    return;
  }

  out.replaceChildren();
  let total = 0;
  for (const { name, source } of files) {
    let report;
    try {
      report = JSON.parse(globalThis.readbackLint(name, source));
    } catch (e) {
      report = { error: e.message };
    }
    total += renderLint(out, name, report);
  }

  const note = el('p', 'lsure');
  note.append(document.createTextNode('A finding is a place where correctness depends on an '
    + 'assumption this tool cannot see established. It is not a defect, and it should not be '
    + 'reported to a maintainer as one without reading the code first. Your source was read '
    + 'in this page and was not sent anywhere.'));
  out.append(note);
  window.readbackLintCount = total;
  document.documentElement.dataset.lintRun = 'done';
}

function setUpLinting() {
  const drop = $('drop');
  const input = $('gofile');
  if (!drop || !input) return;

  // What was last chosen, so pressing the button again lints the same thing.
  // Several files do not fit in one textarea, so choosing them left it empty,
  // and the button read an empty textarea and answered "paste some Go first,
  // or choose a file" to somebody who had just chosen two: it wiped the
  // findings it had shown a moment earlier and told them nothing was there.
  let chosen = [];

  const readFiles = async (list) => {
    const files = [];
    for (const file of list) {
      files.push({ name: file.name, source: await file.text() });
    }
    if (files.length) {
      chosen = files;
      $('gosrc').value = files.length === 1 ? files[0].source : '';
      lintSources(files);
    }
  };

  $('pick').addEventListener('click', () => input.click());
  input.addEventListener('change', () => readFiles([...input.files]));

  for (const type of ['dragenter', 'dragover']) {
    drop.addEventListener(type, (e) => { e.preventDefault(); drop.classList.add('over'); });
  }
  for (const type of ['dragleave', 'drop']) {
    drop.addEventListener(type, (e) => { e.preventDefault(); drop.classList.remove('over'); });
  }
  drop.addEventListener('drop', (e) => {
    const list = [...(e.dataTransfer?.files ?? [])].filter((f) => f.name.endsWith('.go'));
    if (!list.length) {
      const out = $('out-lint');
      out.replaceChildren();
      out.hidden = false;
      out.append(el('p', 'detail bad', 'it reads Go source and nothing else'));
      return;
    }
    readFiles(list);
  });

  $('lint').addEventListener('click', () => {
    const source = $('gosrc').value;
    if (!source.trim()) {
      if (chosen.length) { lintSources(chosen); return; }
      const out = $('out-lint');
      out.replaceChildren();
      out.hidden = false;
      out.append(el('p', 'detail bad', 'paste some Go first, or choose a file'));
      return;
    }
    lintSources([{ name: 'pasted.go', source }]);
  });

  // Typing into the box means the box is what they want linted now.
  $('gosrc').addEventListener('input', () => { chosen = []; });

  $('lintdemo').addEventListener('click', () => {
    $('gosrc').value = EXAMPLE;
    lintSources([{ name: 'example.go', source: EXAMPLE }]);
  });
}

// ---------------------------------------------------------------- start

setUpGrading().catch((e) => fail(`could not load the corpus: ${e.message}`));
$('live').addEventListener('click', () => { runHere(); });
setUpLinting();
