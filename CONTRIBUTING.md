<!--
SPDX-License-Identifier: Apache-2.0
Copyright 2026 Readback
-->

# Contributing

Three things are worth contributing here, in rising order of how much they change: an
adapter for software this kit does not yet read, a shape the corpus does not yet contain,
and a check the release chain does not yet make. Each has a different bar, and this file
is about those bars rather than about branch names.

The README is the reference for what the kit does. This file assumes you have read it.

## Before anything

```bash
npm ci
npm test
npm run build:readers          # the Rust and Go decoders, for the round trip
npm run release
```

`npm run release` is the whole chain, ending with the guard suite, and it takes a few minutes.
It has to pass before a change is worth reviewing.

Two of its steps need something `npm ci` does not install, so a clean checkout does not finish
the chain on its own, and this is not a bug in the repository: the byte-level round trip needs
the two decoders, which is what `npm run build:readers` above is for, and the goldens check
needs a clone of stellar-core, which the README's goldens section gives the command for. Without
them the chain stops at those steps rather than skipping them, which is deliberate: each decides
a figure that gets published. This block used to say the chain was 22 steps and that any failure
on a clean checkout was a bug in the repository, and on a clean checkout it failed at the round
trip, which made the first thing a contributor read untrue. The step count is in the README's
release section, counted from `package.json` rather than typed here.

## What the chain leaves behind

`npm run release` rewrites the files it measures, which is the point of it, so expect a dirty
tree afterwards: `docs/*.html`, `docs/result.json`, `corpus/roundtrip.json`,
`corpus/goldens.json`, `crosscheck/result.json` and `out/`. `npm run build:wallet-backend`
rewrites the binary hash in `adapters/wallet-backend/REVISION`. None of that is a change you
made; review it, and commit it when it belongs with your change.

The clone is also not small. The repository is about 94 MB on GitHub and a clone with history
comes to roughly 450 MB, because four compiled readers of about 56 MB each are in the history.
`.gitignore` keeps them out now. A shallow clone is enough for everything in this file:
`git clone --depth 1`.

## Adding an adapter

An adapter is one file in `src/subjects/`. `src/subjects/template.mjs.example` is the
starting point and the README section on writing one describes the four things it may
answer. Beyond that:

Answer with the keys the shape's `primary` field lists. Those are the ones compared;
extra keys are ignored and a missing one is a wrong answer rather than a partial one.

Say `unsupported` when your software has no surface for the question at all, and
`absent` when it has one and the field is not in it. The difference matters: `absent`
is graded as wrong, `unsupported` is not graded, and conflating them either flatters
your software or libels it.

Do not reach for another library to work out what the answer should be. The expected
answer is already in the fixture, derived by the canonical decoder; an adapter that
consults a second library is measuring agreement between two libraries.

An adapter that needs a build step says so when it is unbuilt, with the command, rather
than throwing. Four of the six here do that; copy one.

Two minutes per shape, after which the run gives up on that cell and records it as not
measured rather than as a wrong answer: an adapter that never returns says nothing about
the software behind it. `READBACK_ANSWER_TIMEOUT_MS` moves that, and `0` removes it.

## Adding a shape

A shape earns its place by being a question where a reasonable assumption about the
ledger is false. Fifty-four is not a target and a fifty-fifth that merely varies an
existing one makes the corpus longer without making it say more.

A new shape needs a transaction on a live network, a question stated so that a wrong
answer is identifiable, and an expected answer located in the canonical decoder's output
by path. `generate/shapes/` holds the builders and `generate/capture.mjs` captures. Run
`npm run check`, `npm run check:truth` and `npm run check:hashes` after: the first reads the
register, the second re-derives the answer from the bytes, and the third hashes the bytes and
compares them with the transaction you say they came from.

Capturing writes a new corpus digest, which changes the result hash, which means the
attestation on the ledger no longer names the corpus until `npm run attest` runs again.
That is expected and the capture script says so. A pull request that adds a shape does
not need to re-attest; say in the description that the attestation is stale and it will
be re-recorded.

Three other things make the record stale, for the same reason and with the same answer.
Changing which keys a shape is compared on, or the severity a disagreement is graded at,
changes the corpus digest, because both decide what is being asked rather than describe
it. Changing an adapter in `src/subjects/` changes the adapters digest. Either way the
run id moves and `node scripts/check-attestation.mjs` says the record no longer names
this run, which is the check doing its job and not something to work around. Rewording a
question or renaming a shape changes nothing, so prose can be fixed without touching a
record on a public ledger.

## Adding a check

A check that cannot fail is worse than no check, because it reads as coverage. So every
check in `scripts/` has a guard in `scripts/check-guards.mjs`: the guard plants the
defect the check exists to catch, asserts the check fails, puts the file back, and
verifies the restore. A new check comes with its guard in the same change.

```bash
node scripts/check-guards.mjs --list
node scripts/check-guards.mjs --for scripts/check-yours.mjs
```

The suite also carries one guard against itself: it weakens a check into passing
anything and asserts that the suite reports its guards asleep. If you are changing the
suite rather than adding to it, run that one.

## What gets measured

`scripts/mutate.mjs` changes one operator or literal at a time, re-measures, and reports
what nothing noticed. It works in a copy of the repository, so it does not touch your
tree.

```bash
node scripts/mutate.mjs src/yourfile.mjs
```

A file whose mutations go unnoticed has code nothing is checking. That is worth fixing
before review rather than after. `docs/mutation.md` records the standing numbers and
names the files deliberately left out, with the reason for each.

## Reporting a defect in somebody else's software

This is the one that needs care, because the output is a claim about software other
people maintain and rely on.

A finding needs all of:

- one transaction hash, on a named network
- a reproduction that is as small as it can be made
- the expected answer derived from the canonical decoder, not from another library
- evidence that the subject's own model offers no endpoint that gets it right

That last one is what separates a defect from a shape nobody implemented. If the
software answers correctly somewhere else and the adapter asked the wrong place, the
finding is about the adapter.

Report it to the maintainers of that software before publishing it here. Anything that
looks exploitable is held until it has been reported and acknowledged. There is a
template for this under `.github/ISSUE_TEMPLATE/`, and `SECURITY.md` covers the
exploitable case.

## Style

Code, comments, commit messages, documentation and interface text are in English.

Commit messages say what changed and why it was wrong before, in prose, not as a list of
files. The log is part of what a reader of this repository is reading.

The release chain checks its own style rules, including a licence header on every source
file and no em dashes, so a style mistake fails the chain rather than the review.
