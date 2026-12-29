// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Readback
//
// A published page with everything that moves on its own taken out.
//
// Two builds of the same sources differ in when they ran, how long that took
// and which Go compiled the linter. None of those is a change to the page.
// scripts/check-built.mjs compares pages with this, and so does the mutation
// run: a digest of the raw page differs every time it is built.

const TIMES = /\d{4}-\d\d-\d\d[ T]\d\d:\d\d(?::\d\d(?:\.\d+)?)?Z?/g;
// Every count on these pages is a whole number, so a decimal with a unit of
// seconds is always an elapsed time.
const ELAPSED = /\b\d+\.\d+\s?s\b/g;
const SINCE = /(?:within the hour|\d+ hours? ago|\d+ days? ago|not measured in this checkout)/g;
// A bare date is blanked only where the text around it says it is the time of a
// run. One standing alone in the prose is a claim, and a claim that moved is
// what the comparison is for.
const DATED = /\d{4}-\d\d-\d\d(?:[ T]\d\d:\d\dZ?)?, (?:within the hour|\d+ hours? ago|\d+ days? ago)/g;
// The rows under "When each of these was measured" carry the day alone.
const MEASURED = /&nbsp; <b>\d{4}-\d\d-\d\d<\/b>/g;
const LIVE_ON = /against a running service on \d{4}-\d\d-\d\d/g;
const TOOLCHAIN = /go version go\d+(?:\.\d+)+ \w+\/\w+/g;

export const blank = (text) => text
  .replace(DATED, '<time>')
  .replace(MEASURED, '&nbsp; <b><time></b>')
  .replace(LIVE_ON, 'against a running service on <time>')
  .replace(TIMES, '<time>')
  .replace(SINCE, '<since>')
  .replace(ELAPSED, '<elapsed>')
  .replace(TOOLCHAIN, '<toolchain>');

/**
 * The run's totals and its hash, which every page repeats in its frame.
 *
 * Taken out only when the live reader has answered differently: on any other
 * day a total that differs from the commit is a page nobody rebuilt.
 */
export const blankRunState = (line) => (
  /data-meter|data-count="|<i class="dot"><\/i>[0-9a-f]{16}&hellip;|>result [0-9a-f]{64}</.test(line)
    ? '<run state>' : line);
