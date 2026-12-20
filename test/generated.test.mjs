// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// The pure functions, against input nobody chose.
//
// Everything else in this suite tests these with cases somebody thought of,
// which is the same person who wrote the code and therefore the same blind
// spot twice. This file generates the input instead.
//
// It does not know what any of these functions should return, so it checks the
// one contract they all share and that the code itself establishes: every
// throw in validate.mjs, strkey.mjs, xdrpath.mjs, verdict.mjs and compare.mjs
// is `new Error` with a message. So for any input at all, each of them either returns something or
// throws a plain Error that says what was wrong. A TypeError escaping one of
// them means an unguarded property access, which is precisely the defect this
// kit found in its own grader: a reply whose `value` was null read as the
// subject's mistake because `'value' in null` was never going to work.
//
// The generator is seeded, so a failure names the seed and the value that
// produced it and can be put straight into a test of its own.

import test from 'node:test';
import assert from 'node:assert/strict';

import * as validate from '../src/validate.mjs';
import * as strkey from '../src/strkey.mjs';
import * as xdrpath from '../src/xdrpath.mjs';
import * as verdict from '../src/verdict.mjs';
import * as compare from '../src/compare.mjs';

/** A small deterministic generator, so a failure is reproducible. */
function source(seed) {
  let state = seed >>> 0;
  const next = () => {
    state ^= state << 13; state >>>= 0;
    state ^= state >> 17;
    state ^= state << 5; state >>>= 0;
    return state / 0x100000000;
  };
  const pick = (list) => list[Math.floor(next() * list.length)];
  const int = (n) => Math.floor(next() * n);
  return { next, pick, int };
}

const SCALARS = [
  null, undefined, true, false, 0, -0, 1, -1, NaN, Infinity, -Infinity,
  Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 2, Number.MIN_SAFE_INTEGER,
  1e308, 5e-324, 0.1, -7.5, 2 ** 53,
  '', ' ', '\n', '\u0000', '\uFFFD', '\uD800', 'null', 'undefined', 'NaN',
  '0', '7', ' 7 ', '+7', '-7', '07', '1e3', '0x10', '1_000',
  'G'.repeat(56), 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF5',
  'MAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  'abcdef0123456789'.repeat(4), 'ZZ'.repeat(32),
];

/** One generated value: a scalar, a container, or something awkward. */
function value(rng, depth = 0) {
  const kind = rng.int(depth > 2 ? 6 : 10);
  switch (kind) {
    case 0: case 1: case 2: case 3: case 4: case 5:
      return rng.pick(SCALARS);
    case 6:
      return Array.from({ length: rng.int(4) }, () => value(rng, depth + 1));
    case 7: {
      const out = {};
      for (let i = 0; i < rng.int(4); i += 1) {
        out[rng.pick(['type', 'value', 'arm', 'v0', 'v1', 'tx', 'operations', '0', 'length'])] = value(rng, depth + 1);
      }
      return out;
    }
    case 8:
      return Buffer.alloc(rng.int(40));
    default: {
      // A value that misbehaves when looked at: a getter that throws is how a
      // real decoder's lazily-built object fails, and a toString that throws
      // catches a message built by interpolating the input.
      const out = {};
      Object.defineProperty(out, 'type', { get() { throw new Error('getter'); }, enumerable: true });
      return out;
    }
  }
}

/** Every exported function, with the module it came from. */
const functions = [];
for (const [where, mod] of [['validate', validate], ['strkey', strkey], ['xdrpath', xdrpath],
  ['verdict', verdict], ['compare', compare]]) {
  for (const [name, fn] of Object.entries(mod)) {
    if (typeof fn === 'function') functions.push({ where, name, fn });
  }
}

test('every exported function has something to say about any input', () => {
  assert.ok(functions.length >= 18, `found ${functions.length} functions to try`);

  const broken = [];
  for (let seed = 1; seed <= 1500; seed += 1) {
    const rng = source(seed * 2654435761);
    for (const { where, name, fn } of functions) {
      const args = [value(rng), value(rng)].slice(0, Math.max(1, fn.length));
      try {
        fn(...args);
      } catch (e) {
        // A getter that throws is the input misbehaving, not the function, and
        // the message is the one this file planted.
        if (e instanceof Error && e.message === 'getter') continue;

        const wrong = !(e instanceof Error)
          || e.constructor === TypeError
          || e.constructor === RangeError
          || typeof e.message !== 'string'
          || e.message.length === 0;
        if (wrong) {
          broken.push(`${where}.${name}(${args.map((a) => {
            try { return JSON.stringify(a) ?? String(a); } catch { return '<unprintable>'; }
          }).join(', ')}) threw ${e?.constructor?.name ?? typeof e}: ${e?.message ?? e} [seed ${seed}]`);
        }
      }
    }
  }

  assert.deepEqual(broken.slice(0, 6), [],
    `${broken.length} of these refused their input with the wrong kind of error`);
});

test('a strkey that decodes encodes back to itself', () => {
  // The round trip, over generated addresses rather than the handful written
  // into the other file. Anything that decodes has to encode back exactly: an
  // address this kit builds that differs by one character from the one it read
  // would be compared against a subject's correct answer and called a defect.
  let round = 0;
  for (let seed = 1; seed <= 600; seed += 1) {
    const rng = source(seed * 40503);
    const kind = rng.pick(['ed25519PublicKey', 'contract', 'muxedAccount', 'ed25519SecretSeed']);

    let made;
    try {
      const sizes = { ed25519PublicKey: 32, contract: 32, muxedAccount: 40, ed25519SecretSeed: 32 };
      const payload = Buffer.from(Array.from({ length: sizes[kind] ?? 32 }, () => rng.int(256)));
      made = strkey.encodeStrkey(kind, payload);
    } catch {
      continue; // a kind this build does not carry
    }

    const back = strkey.decodeStrkey(made);
    assert.equal(back.kind, kind, `${made.slice(0, 10)} decoded as ${back.kind}`);
    assert.equal(strkey.encodeStrkey(back.kind, back.payload), made,
      `${made.slice(0, 12)}... did not survive a round trip`);
    round += 1;
  }
  assert.ok(round > 100, `only ${round} addresses made it through the round trip`);
});

test('a strkey with one character changed is refused, not accepted', () => {
  // Every published address in this corpus is compared character by character.
  // An address that fails its checksum must be refused rather than read as a
  // different valid address, which is what a checksum is for and what nothing
  // here was checking over generated input.
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let tried = 0;
  let accepted = 0;

  for (let seed = 1; seed <= 300; seed += 1) {
    const rng = source(seed * 2246822519);
    const payload = Buffer.from(Array.from({ length: 32 }, () => rng.int(256)));
    const good = strkey.encodeStrkey('ed25519PublicKey', payload);

    const at = 1 + rng.int(good.length - 1);
    let replacement = alphabet[rng.int(alphabet.length)];
    if (replacement === good[at]) replacement = alphabet[(alphabet.indexOf(replacement) + 1) % alphabet.length];
    const bad = good.slice(0, at) + replacement + good.slice(at + 1);
    if (bad === good) continue;
    tried += 1;

    try {
      const out = strkey.decodeStrkey(bad);
      // Accepting it is only wrong if it decoded to something else: a changed
      // character that happens to re-encode to the same address is the same
      // address written another way, which base32 padding can do.
      if (strkey.encodeStrkey(out.kind, out.payload) !== good) accepted += 1;
    } catch (e) {
      assert.ok(e instanceof Error && e.message.length > 0,
        `a corrupted address was refused with ${e}`);
    }
  }

  assert.ok(tried > 100, `only ${tried} corruptions were tried`);
  assert.equal(accepted, 0, `${accepted} corrupted addresses decoded to a different address`);
});

test('the renderer that makes every page survives any markdown', async () => {
  // Every published page goes through this function, and it had the lowest
  // branch coverage in the project: 39 per cent, on the code that produces the
  // deliverable. The pages it renders today are the ones somebody wrote, so
  // the branches nothing reaches are the ones no page happens to use, which is
  // exactly where a page written next month lands.
  //
  // Two properties, neither needing a view on what the output should look
  // like. It must return a string for any input rather than throw, because a
  // page that fails to build takes the whole chain with it. And it must not
  // pass markup through: a page is built from files in this repository, so
  // this is about what a document can do to its own page rather than about an
  // attacker, but a < that arrives as a < is a renderer that will eventually
  // put one somewhere it breaks the page around it.
  const { renderMarkdown } = await import('../scripts/markdown.mjs');

  const PIECES = [
    '# h', '## h', '###### h', '####### too deep', '#nospace',
    '- a', '  - b', '* c', '1. d', '10. e', '- [ ] f', '|a|b|', '|---|---|',
    '> quote', '>> nested', '    indented code', '```', '```go', '~~~',
    '`code`', '``code with ` inside``', '**bold**', '*em*', '***both***',
    '[text](url)', '[text](<url>)', '![img](src)', '[ref][1]', '[1]: url',
    '<script>alert(1)</script>', '<b>raw</b>', '<!-- comment -->', '<!--marker-->',
    '&amp;', '&', '<', '>', '"', "'", '\\*escaped\\*', '\t', '   ', '',
    '---', '***', '___', 'a | b', '\\', '|', '{}', '$', '%', '\u0000',
    'http://example.com', 'a'.repeat(300),
  ];

  let rendered = 0;
  for (let seed = 1; seed <= 500; seed += 1) {
    const rng = source(seed * 1103515245);
    const lines = Array.from({ length: 1 + rng.int(14) }, () => rng.pick(PIECES));
    const md = lines.join('\n');

    let html;
    try {
      html = renderMarkdown(md);
    } catch (e) {
      assert.fail(`renderMarkdown threw on seed ${seed}: ${e?.message ?? e}\n${JSON.stringify(md)}`);
    }
    assert.equal(typeof html, 'string', `renderMarkdown returned ${typeof html} on seed ${seed}`);

    // A script tag that arrived in the source must not leave as one. The
    // renderer is allowed to pass through the HTML comments the build uses as
    // markers, and it is allowed to drop things; what it must not do is hand a
    // live tag to the page.
    assert.ok(!/<script\b/i.test(html),
      `a script tag survived rendering on seed ${seed}\n${JSON.stringify(md)}`);
    rendered += 1;
  }
  assert.equal(rendered, 500);
});
