# Whether the checks would notice

Every other document here answers whether this kit measures correctly. None of
them answers whether the checks would catch it if it stopped. A suite can pass
on a hundred and forty assertions and be blind to the line that decides a
verdict, and the only way to find out is to break that line on purpose and see
whether anything says so.

This is the one measurement here that the release chain does not run, because
a full sweep takes hours. So it is the likeliest of them to be stale, and it
was the only one carrying no date at all while this project's front page
promises that its measurements age visibly. Every run now writes what it
measured and when into `corpus/mutation.json`. The most recent run was on
2026-12-19; that file says, per file, when each of the figures it covers was
taken, and a figure it does not cover was measured before it started keeping
the record.

`node scripts/mutate.mjs` changes one operator or one literal in the measuring
code, re-runs the measurement, and reports what nothing noticed. It works in a
copy of the repository rather than in the repository itself, because the first
version mutated the tree in place, and a test being written at the time
reported a function throwing on every input, which was the mutation and not the
function.

A mutation is caught in one of three ways, tried in order so that the cheap
check runs first:

| stage | what it is | cost |
| --- | --- | --- |
| the fingerprint | the run hash, the re-derived ground truth and the coverage counts | about thirteen seconds |
| the module's own test file | `test/<module>.test.mjs`, when there is one | about one second |
| the full suite | everything in `test/` | about nineteen seconds |

The fingerprint grew twice, and both times because it was asking the wrong
question of a file. It began as the result hash alone, which covers what the
readers answered: a mutation in `src/arms.mjs` could not move it, because that
file reads the XDR definitions and drives the coverage figures rather than the
run, so every one of its mutations reached the slow stage and several were
reported as unnoticed when the thing that would have noticed was never asked.
Then `corpus/checks.mjs`, where every fixture's answer is derived: the run
compares readers against the stored answer, so a mutation there changes how an
answer is derived while the stored answer, and therefore the whole run, stays
as it was. `scripts/check-truth.mjs` re-derives all fifty-four from their own
bytes in a second and a half, and that is the question to ask of that file.

A mutation can also hang rather than answer wrongly. Inverting a comparison in
the brace walker in `src/arms.mjs` leaves it reading past the end of the file,
and with no timeout the whole run stopped on it, which is what happened once: a
run that stops reports nothing about the mutations it never reached. A hang is
a behaviour change like any other, so it counts as caught.

A mutation that gets past all three is reported as a path and a line. It is not
reported as a score, and the script exits 0 whatever it finds: a gate at zero
survivors would be met by deleting mutation operators, which is the one change
that improves the number without improving anything else.

## src/verdict.mjs

This is the file that decides what a verdict is, so it was measured first.

| run | sites | caught by hash | caught by suite | not noticed |
| --- | --- | --- | --- | --- |
| First | 62 | 23 | 21 | 15 |
| After removing two terms that could not decide a condition | 60 | 24 | 23 | 11 |
| After `test/verdict.test.mjs` | 58 | 24 | 34 | 0 |

Two mutations in each run do not parse, and are set aside rather than counted
as caught: counting them would flatter the result.

The first run is the useful one to read. Twenty-three of its mutations changed
an answer and the hash said so immediately, which is the engine working as
intended. The fifteen that survived divided into two kinds, and only one kind
was a missing test.

Four were not changes at all. `sameValue` opened its structure branch with
`Array.isArray(a) || Array.isArray(b) || typeof a === 'object' || ...`, and
arrays are objects, and null has already returned a line above, so neither
`Array.isArray` call could ever decide that condition. Inverting a term that
cannot change the result is not a change, and the tool was right to report it:
a condition carrying terms that cannot fail is a condition nobody can reason
about. They were removed, and the result hash did not move.

The other eleven were branches no test entered. Every optional chain in `grade`
guards against a malformed reply, and a run only reaches the paths the corpus
contains: the corpus contains well-formed replies about real values. So an
adapter returning `null`, or a bare string, would have thrown inside the
measurement and taken the run down with it, rather than being reported as this
kit's own fault, which is what it is. The same held for a shape missing the
fields it grades by, for a thrown value that is not an `Error`, for a `BigInt`
nested in an answer rather than standing on its own, and for an object compared
against the literal text a careless stringify produces.

Writing those tests turned up a real defect rather than a hypothetical one. The
guard that refuses to grade a shape with an empty list of compared keys sat
after two places that already walk that list, so it was unreachable for exactly
the case it was written for, and such a shape threw instead of being reported.
It runs first now.

## src/arms.mjs

Every coverage figure rests on the arm set this file derives, and it had only
ever been run against the real schema: 583 arms across nine files, which nobody
can check by reading.

| run | sites | not noticed |
| --- | --- | --- |
| First | 46 | 10 |
| After `test/arms.test.mjs` | 46 | 9 |

Two of the survivors were defects rather than gaps, and both were invisible to
every figure this project publishes, because a field is descriptive while an
arm's identity is its union and its case. Leaving the inline-aggregate flag set
swallows every plain declaration after one, and four arms in the real schema
came out void with no count moving. And the contextual name was built from two
parts tested separately, so one part alone produced a union called
`Parent.undefined` while the number of unions stayed the same.

Writing a test for a nested declaration then turned up a third, which is the
one worth reading. `OperationResult` declares `opINNER` as an inline union
whose closing brace and field name are on separate lines, and only the one-line
form was recognised, so the `union switch (OperationType type)` line was read as
the declaration and its last token became the field: that arm carried a field
called `type)` through every published figure.

The nine that remain are boundary conditions in the brace walker that the
schema never reaches: reading one character past the end of a file, or popping
a nesting stack on `<` where `<=` would do. Inverting them changes nothing
because no input stands on that boundary. They are left, and said so here,
rather than killed with a test written to the mutation instead of to the
schema.

## src/runner.mjs

| run | sites | not noticed |
| --- | --- | --- |
| First | 37 | 27 |
| After `test/runner.test.mjs` | 39 | 11 |

Twenty-seven of thirty-seven is the worst result here, and it has one cause.
The result hash covers the cells, so changing an answer moves it; it does not
cover the counts taken over those cells. Every count the page prints, including
`measured`, which is the figure that says how much of somebody else's software
was actually read, was assembled inside `run()`, which needs subjects, a corpus
and in one case a live network. Nothing could reach them without a full
measurement, so nothing checked them, and a wrong total could have sat beside a
right table.

They are a pure function of the cells now, and the tests check the arithmetic
on cells written out by hand: that the five verdicts account for every cell,
that an adapter fault stays inside `crashed` while being excluded from
`measured`, that frozen and live add up to `measured`, that an empty run is
zeros and not `NaN`, and that an unknown verdict leaves the sum short rather
than landing in the wrong bucket.

It also found something larger than a missing test. The hash this project asks
people to check its page against, and writes onto the ledger, covered only the
shape, the subject, the verdict and the severity of each cell. The figure a
reader got wrong, the transaction a finding points at, whether it has been
disclosed and whether the answer came from stored bytes or a live service were
all outside it, so a run could publish a different wrong amount under a
different transaction link and still match the hash on chain. All of those are
in it now.

## corpus/checks.mjs

This is where every fixture's answer comes from, so a mistake in it is a wrong
ground truth, which is the one defect this project cannot survive: a wrong
answer here becomes a finding against somebody else's software.

| run | sites | caught by the fingerprint | caught by the suite | not noticed |
| --- | --- | --- | --- | --- |
| First | 249 | 134 | 115 | 0 |

Nothing in it survived. Two mutations do not parse and are set aside. The
reason this file does so much better than the three above it is not that it is
better written; it is that `scripts/check-truth.mjs` re-derives all fifty-four
answers from their own bytes on every release, so a check that stops agreeing
with the bytes it reads is caught in a second and a half. The others above
had no equivalent until their own tests were written, because the result hash
answers a different question.

## The six subject adapters

These are the code that puts the corpus to each reader, so a mistake in one is
an accusation against software this project does not own. The run hash is the
right question for all six: a mutation changes what that reader answers, which
changes a cell.

| files | mutations run | not noticed |
| --- | --- | --- |
| `js-sdk`, `rust-xdr`, `go-sdk` | 111 | 0 |
| `horizon`, `ingest-sdk`, `wallet-backend` | 114 | 0 |

## The report and the pages

| files | mutations run | not noticed |
| --- | --- | --- |
| `src/report.mjs`, `src/shell.mjs`, `src/cli.mjs` | 309 | 0 |
| `coverage`, `manifest`, `protocol-diff`, `hardening-check` | 128 | 0 |

## Where it stands

| file | mutations run | not noticed |
| --- | --- | --- |
| `src/report.mjs`, `src/shell.mjs`, `src/cli.mjs` | 309 | 0 |
| `corpus/checks.mjs` | 249 | 0 |
| the six subject adapters | 225 | 0 |
| the four figure-producing scripts | 128 | 0 |
| `strkey`, `canonical`, `compare`, `validate`, `xdrpath`, `external` | 137 | 0 |
| `src/verdict.mjs` | 58 | 0 |
| the three page builders | 50 | 0 |
| `src/arms.mjs` | 50 | 0 |
| `fetch`, `runid`, `serve` | 51 | 0 |
| `src/runner.mjs` | 44 | 0 |
| the Go linter | 189 | 0 |
| nine check scripts | 196 | 0 |
| the remaining scripts and tools | 122 | 0 |
| the sightings and the attestation | 42 | 0 |
| `generate/lib/drift.mjs` | 12 | 0 |

Every file in `src/` is in that list. One thousand eight hundred and
sixty-two mutations, none of them unnoticed.

For most of this page's history the last two rows read nine and eleven, and the
twenty were described here as boundary conditions in the two parts that walk
something: reading one character past the end of a file, popping a nesting
stack on `<` where `<=` would do, optional chains guarding values the real
input never leaves empty. The argument was that each was a change that could
not alter the result on any input this kit has, and that killing them with
tests written to the mutation rather than to the schema would raise the number
and measure nothing.

They are gone, and not because the argument was acted on. Nothing was written
for them. What happened is that the instruments grew for other reasons: the
fingerprint gained the re-derived ground truth and the coverage counts, those
two files got test files of their own, and the suite roughly doubled. Measured
again against all of that, every one of the twenty is caught. The argument that
they could not matter was wrong, or at least unprovable, and the honest
conclusion is that a survivor is a question that has not been asked yet rather
than a line that does not matter.

## The Go linter

The linter produces findings published against somebody else's software, and
until it was measured it was covered only by its own Go tests. None of the
three things in the fingerprint reads Go at all, and the operator list was
written for JavaScript: run against `linter/checks.go` it found 41 sites, every
one of them in `true`, `false` or `.length`, and not a single comparison the
checks actually make. With Go's own operators it finds 178 in that file alone.

The question to ask of it is its own Go tests plus the findings it makes on the
pinned wallet-backend revision, compared by file, line and check rather than by
count, because a mutation that drops one finding and invents another keeps the
count and is not the same linter. Four tenths of a second and one tenth.

| files | mutations run | not noticed |
| --- | --- | --- |
| `checks.go`, `main.go`, `sarif.go` | 189 | 0 |

Seventy of those changed the linter without changing its own tests or its
findings on real code, and were caught further out, by the check that compares
the browser build against the command line. `go test` alone would not have
seen them.

## The checks themselves

A check cannot be measured by running itself after mutating it: that is a
question with no fixed point. It can be measured by running every defect it is
supposed to catch. Each check has two or three planted defects of different
kinds in `scripts/check-guards.mjs`, so a weakening has to leave all of them
caught rather than one.

| files | mutations run | not noticed |
| --- | --- | --- |
| nine check scripts | 196 | 0 |

Seventy-nine of those were caught by a guard that stopped firing, which is the
question nothing was asking before, and the rest by the suite.

## What is not measured this way

Thirteen files are outside it, and naming them is part of the number meaning
anything.

Eleven are the corpus builders under `generate/`. Not everything under that
directory is exempt: `generate/lib/drift.mjs` decides what a re-capture reports
about a difference, it is a function of two fixtures and nothing else, and it
is in the table above.

The eleven wrote the corpus once.
It is frozen into this repository and every published figure is measured
against the stored bytes, so a mutation in the code that produced them cannot
change a figure: there is nothing for it to move. Re-running them would write a
different corpus, which is a different question from whether this one is
measured correctly. `generate/attest.mjs` is the exception and is in the table
above, because it is also what verifies the attestation, and that half can be
measured without spending a ledger write. The half that writes a record cannot
be, and is not claimed to be.

`crosscheck/run.mjs` asks the public network whether the findings still
reproduce. Its answer depends on somebody else's live service, so a difference
between two runs is not evidence about this code.

The last two are the instruments: this script and the guard suite. A measuring
tool cannot be measured by itself, and the guard suite carries the one guard it
can have, described below.

## What this does not answer

A mutation measure asks whether the checks notice a change in the code they
check. It cannot ask whether a check notices a change in itself, because
mutating a check and then running that check is a question with no fixed point.

That is a real gap and it is answered separately, by
`scripts/check-guards.mjs`, which runs on every release. For each of sixteen
checks it plants the defect that check exists to catch, asserts the check
fails, restores the file, and verifies the restore before going on. Every
defect is one this repository has actually had or one its own documentation
calls impossible. It exists because two checks had in fact stopped checking,
and a check that has stopped looks exactly like a check with nothing to
complain about: both print a reassuring line and exit 0.

That was the standing gap for a while: a change that weakens a check without
stopping it from firing on its canonical defect would pass both. It is now
narrowed rather than merely named. Each check carries two or three defects of
different kinds instead of one, the check scripts are mutated with "do all of
this check's guards still fire" as the question, and 196 mutations across nine
of them went unnoticed by nothing.

The suite also has the one guard it can have for itself. A check is weakened
until it passes whatever it is given, and the suite has to come back saying
that check's guards are asleep. If it said they fired, every line it prints
would be worthless.

What is left after all of that is narrower again, and is a statement about the
list rather than about the instrument: a weakening that leaves every planted
defect caught and loses some defect nobody has planted. The only way to narrow
it further is more defects.

## How to repeat it

    npm run mutate                               the measuring core
    node scripts/mutate.mjs                      the same thing
    node scripts/mutate.mjs src/verdict.mjs      one file
    node scripts/mutate.mjs --quick              the hash stage only, no suite
    node scripts/mutate.mjs --limit 20           stop after twenty mutations
    node scripts/mutate.mjs --line 57            only the mutations on one line
    node scripts/mutate.mjs --verbose            print each fingerprint as it goes

The copy it works in is removed when it exits. The repository is compared
against what it held at the start, and the script fails rather than reports if
anything in it changed.
