#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
// Does every published page declare a link-preview image that is actually there?
//
// A shared link opens a card built by somebody else's server: Slack, Discord,
// X, DoraHacks. That server fetches the page, reads its og: tags, and fetches
// the image by the URL it finds. Two things break it silently. A relative path
// cannot be resolved by a server that has no page to resolve it against, and a
// missing file leaves the card with an empty frame. Neither shows on the site,
// and nobody notices except the person who pasted the link.
//
// This runs after the pages are built, with the other checks on published
// output, because it reads what was written rather than what wrote it.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const docs = path.join(root, 'docs');

const pages = (await fs.readdir(docs)).filter((f) => f.endsWith('.html'));
if (!pages.length) {
  console.error('no pages were built, so there is nothing to check.');
  process.exit(1);
}

const cardPath = path.join(docs, 'social.png');
let bytes;
try {
  bytes = await fs.readFile(cardPath);
} catch {
  console.error('docs/social.png is missing, so every shared link opens a card with an');
  console.error('empty image. Draw it with `python3 generate/social-card.py`.');
  process.exit(1);
}

// The IHDR chunk carries the real dimensions. The pages advertise numbers of
// their own, and a preview lays the card out from those before the image
// arrives, so a page that advertises the wrong size reserves the wrong space.
if (bytes.readUInt32BE(12) !== 0x49484452) {
  console.error('docs/social.png is not a PNG.');
  process.exit(1);
}
const width = bytes.readUInt32BE(16);
const height = bytes.readUInt32BE(20);

const problems = [];
for (const file of pages) {
  const html = await fs.readFile(path.join(docs, file), 'utf8');
  const image = html.match(/<meta property="og:image" content="([^"]+)">/);
  if (!image) { problems.push(`${file}: declares no og:image`); continue; }
  if (!/^https:\/\//.test(image[1])) {
    problems.push(`${file}: og:image is ${image[1]}, which is relative and cannot be fetched`);
  }
  if (!image[1].endsWith('/social.png')) {
    problems.push(`${file}: og:image points at ${image[1]}, not the card`);
  }
  if (!html.includes(`<meta property="og:image:width" content="${width}">`)) {
    problems.push(`${file}: advertises a width that is not the file's ${width}`);
  }
  if (!html.includes(`<meta property="og:image:height" content="${height}">`)) {
    problems.push(`${file}: advertises a height that is not the file's ${height}`);
  }
  if (!html.includes('<meta name="twitter:card" content="summary_large_image">')) {
    problems.push(`${file}: asks for a small card while giving a ${width}x${height} image`);
  }
  if (!/<meta property="og:image:alt" content="[^"]+">/.test(html)) {
    problems.push(`${file}: the card image has no alt text`);
  }
}

if (problems.length) {
  console.error('link previews that would not work:\n');
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}

console.log(`every page points at a ${width}x${height} card that is in docs/ (${pages.length} pages)`);
