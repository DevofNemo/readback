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
  const res = await fetch('truth.json');
  truth = await res.json();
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
    const dd = el('dd', null, v);
    dl.append(dd);
  };
  row('compared on', shape.primary.join(', '));
  row('the ledger keeps it in', shape.where);
  row('if a reader gets this wrong', shape.severity_if_wrong);
  if (shape.hashes.length) row('captured from', shape.hashes[0]);
  if (shape.gap) row('partial coverage', shape.gap);
  asks.append(dl);

  // A starting point rather than an answer: the keys that are compared, each
  // left empty, so nobody has to guess the shape of the reply.
  const template = Object.fromEntries(shape.primary.map((k) => [k, '']));
  $('answer').value = JSON.stringify(template, null, 2);
  $('out-grade').hidden = true;
}

function readReply() {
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
    return parsed;
  }
  return { value: parsed };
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
  const data = await loadTruth();
  const picker = $('shape');
  const current = () => data[picker.value];

  picker.addEventListener('change', () => describe(current()));
  describe(current());

  $('grade').addEventListener('click', () => {
    try {
      showVerdict(current(), readReply());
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

function logLine(out, cls, subject, message, verdict) {
  const line = el('div', `l ${cls}`);
  line.append(el('span', 'ix', ''));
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
      said, SAID[result.verdict] ?? result.verdict);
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

// ---------------------------------------------------------------- start

setUpGrading().catch((e) => fail(`could not load the corpus: ${e.message}`));
$('live').addEventListener('click', () => { runHere(); });
