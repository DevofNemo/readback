// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
//
// What the three page checks share: finding a browser, and serving docs/ to it.
//
// Playwright is not a dependency of this kit, so it is looked for where it may
// already be: this project, READBACK_PLAYWRIGHT, NODE_PATH, and the global
// install whose command is on PATH.

import fs from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// The release chain and CI set this. Without it a machine that has no browser
// skips these checks; with it a skip is a failure.
export const BROWSER_REQUIRED = process.env.READBACK_REQUIRE_BROWSER === '1';

async function* places() {
  if (process.env.READBACK_PLAYWRIGHT) yield path.resolve(process.env.READBACK_PLAYWRIGHT);
  const require = createRequire(import.meta.url);
  for (const name of ['playwright', 'playwright-core']) {
    try { yield require.resolve(name); } catch { /* not in this project */ }
  }
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    // The command is a link into the package it belongs to.
    const command = await fs.realpath(path.join(dir, 'playwright')).catch(() => null);
    if (command) yield path.join(path.dirname(command), 'index.js');
  }
}

/** Playwright's Chromium, or null when no Playwright here has one installed. */
export async function findChromium() {
  for await (const at of places()) {
    try {
      const mod = await import(pathToFileURL(at).href);
      const chromium = mod.chromium ?? mod.default?.chromium;
      // Playwright without its browser is as good as none, and another copy may
      // have one.
      await fs.access(chromium.executablePath());
      return chromium;
    } catch { /* try the next place */ }
  }
  return null;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  // A browser refuses to stream a WebAssembly module served as anything else.
  '.wasm': 'application/wasm',
};

/** Serve a directory the way the site is served. A page cannot fetch from file://. */
export async function serveDirectory(dir) {
  const server = http.createServer(async (req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '');
    const file = path.join(dir, name);
    if (!file.startsWith(dir + path.sep)) { res.writeHead(403).end(); return; }
    try {
      const body = await fs.readFile(file);
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}
