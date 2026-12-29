// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
//
// Run a command and make sure nothing it started outlives it.
//
// The child leads a process group of its own and the group is what gets killed.
// The commands here are npm scripts and test runners, so killing the child alone
// leaves the work under it running at a full core. `detached` is an option of
// spawn: execFile drops it without a word.

import { spawn } from 'node:child_process';

const running = new Set();

const stopGroup = (child) => {
  try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
  try { child.kill('SIGKILL'); } catch { /* already gone */ }
};

/** For a caller that is itself being stopped. */
export const stopEverything = () => { for (const child of running) stopGroup(child); };

/**
 * Resolves with what the command printed and whether it passed, never rejects.
 *
 * `failsOn` stops it at the first output that matches, which is how a test file
 * ends at its first failure rather than its last test.
 */
export function runGroup(cmd, argv, { cwd, env = {}, timeout = 600_000, failsOn = null }) {
  return new Promise((resolve) => {
    const child = spawn(cmd, argv, {
      cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env },
    });
    running.add(child);
    const began = Date.now();
    let out = '';
    let failed = null;
    let timedOut = false;
    const take = (chunk) => {
      if (out.length < 64 * 1024 * 1024) out += chunk;
      if (failsOn && !failed) {
        // From the start of an earlier line, because output arrives in pieces.
        failed = failsOn.exec(out.slice(Math.max(0, out.length - chunk.length - 400)))?.[0] ?? null;
        if (failed) stopGroup(child);
      }
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    const timer = setTimeout(() => { timedOut = true; stopGroup(child); }, timeout);
    const settle = (code) => {
      clearTimeout(timer);
      stopGroup(child);
      running.delete(child);
      // A null code is a death by signal, which is not a pass.
      resolve({ ok: code === 0 && !timedOut && !failed, out, timedOut, failed, ms: Date.now() - began });
    };
    child.on('close', settle);
    child.on('error', () => settle(-1));
  });
}
