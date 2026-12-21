# Measuring your own reader

The six readers on the report are the ones wired up here. They are not the point. The point
is the software you maintain, and this page is how you put it on the matrix beside them.

Nothing in the corpus needs a network or an account. The fixtures carry the raw XDR and the
answer the ledger recorded, frozen into the repository, so a run against your reader is a
local run you can do on a laptop with no credentials.

One subject is the exception, and it is not yours: `horizon` asks a live Horizon, so a default
run that includes it does touch the network. Measuring your own reader does not. Point
`READBACK_HORIZON` at an unreachable address for a run that cannot touch anything.

```
git clone https://github.com/DevofNemo/readback && cd readback
npm ci
node src/cli.mjs subjects          # the readers currently wired up
node src/cli.mjs list              # the 54 shapes and what each one asks
```

## Before you write anything

If you only want to know whether this is worth an afternoon, you do not have to clone it.
Run your indexer, take what it answered for one shape, and paste it into
[the try page](try.html): it grades the answer with this kit's own grader, in your browser,
and shows you what the ledger recorded beside it. The same page will run the JavaScript
subject over the frozen corpus in front of you, which is the quickest way to see what a
subject actually does.

## Two ways in

If your reader is reachable from JavaScript, write a subject file. Copy
`src/subjects/template.mjs.example` to `src/subjects/<your-id>.mjs`, drop the `.example`
suffix, and fill in the shapes you care about. The runner picks up every `.mjs` file in that
directory on its own.

If it is not, your reader is a separate program and stays one. It receives one fixture as
JSON on standard input and prints one reply as JSON on standard output. That is the whole
protocol, and it is deliberately small: adding a reader in a fourth language should be an
afternoon, not a project. It is also how the Go, Rust and ingestion subjects already on the
report are measured, so the language boundary stays a real process boundary and the Go
decoder is measured as the Go decoder rather than as something a Node library did on its
behalf.

## What a reader may say

Four replies, and a crash.

| reply | means | graded |
| --- | --- | --- |
| `{ value: { ... } }` | here is my answer | compared against the ledger |
| `{ absent: 'reason' }` | I serve a record here, and the field is not in it | wrong |
| `{ unsupported: 'reason' }` | I have no surface for this question at all | not graded |
| `{ unmeasured: 'reason' }` | the measurement could not be taken | not graded, and says nothing about you |
| throw, or exit non-zero | crash | recorded separately from a wrong answer |

`absent` is graded as wrong on purpose, and it is worth understanding before you use it. An
omission nobody is told about is the failure this kit exists to find: whoever reads your
output gets a record that looks complete and is not, and nothing downstream can detect it.
`unsupported` is the honest answer when you have no endpoint, no column and no claim here,
and it costs you nothing.

A crash is a better outcome than a wrong answer, and is counted apart from one. A decoder
that falls over is telling its operator something.

## Answering

Answer with the keys named in the shape's `primary` field. Those are the ones compared, and
anything else you return is ignored rather than held against you.

The fixture also carries `truth.answer`. Do not read it. Reading the answer and handing it
back tests nothing, and the one thing this kit cannot survive is a subject that appears to
agree because it was told what to say.

```js
export default {
  id: 'my-indexer',
  subject_class: 'indexer',
  describe: 'our ledger indexer, reading from its own database',

  async answer(shape, fixture) {
    if (shape.id === 'H1') {
      const row = await myIndexer.getOperation(fixture.transactions[0].hash);
      if (row.amount === undefined) {
        return { absent: 'our operation row has no amount column for account merges' };
      }
      return { value: { amount_stroops: row.amount } };
    }
    return { unsupported: 'no adapter written for this shape' };
  },
};
```

Six replies, and which one you choose is the whole of this kit's judgment:

| reply | what it means | how it is graded |
| --- | --- | --- |
| `{ value: { ... } }` | your reader answered | handled, or wrong if it disagrees with the ledger |
| `{ absent: 'reason' }` | your reader serves a record here, the field belongs in it, and it is not there | **wrong**, because the omission is silent |
| `{ elsewhere: 'reason' }` | the answer is in what you serve, in a form that costs a decode to read | not covered, because a representation that hands over bytes is not a wrong answer |
| `{ unsupported: 'reason' }` | your reader has no surface for this question at all | not covered |
| `{ unasked: 'reason' }` | this kit's adapter does not put this question to your reader | not covered, and marked as this kit's gap rather than yours |
| `{ unmeasured: 'reason' }` | the question could not be put: a service was down, a build was missing | unmeasured, and it counts against nobody |

`absent` and `elsewhere` are the two to think hardest about, and the difference between them is
what this project exists to measure. `absent` is an accusation and is published as one.
`elsewhere` says the answer is reachable and reading it costs something, which belongs in a
hardening guide and not on a defect report. The one finding this kit carried longest was graded
`absent` and should have been `elsewhere`, and it was withdrawn for exactly that.

There is an eighth case, and it is the one to get right if you are extending an adapter rather
than writing one: **a `value` document that does not mention one of the shape's compared keys is
graded as this kit's gap, not as a wrong answer.** You are this kit's code. You decide which
fields to pull out of the reader, so a key missing from your reply says that you did not extract
it and says nothing about whether the reader could have answered. The cell comes out as not
covered, marked `adapter_scope`, naming the keys you left out.

That rule exists because of a measurement. When the questions in `corpus/shapes.json` were
widened to ask what they claimed to ask -- twenty of them had been comparing a count where the
question asked which, or a hand-written sentence where it asked who -- 48 cells turned wrong
overnight, every one of them because an adapter here had not been taught the new field. Grading
those would have been 48 false accusations, which is the one outcome this project treats as
worse than measuring nothing.

So if your reader really was asked and really has nothing to say, use `absent` and say so: that
is the accusation, and it is graded as one. Leaving the key out is the other statement, and it
is about you.

There is a third case between those two, and it comes up as soon as a question has more than one
compared key: the reader answers one of them and genuinely cannot answer the other. Half an
answer to a two-part question is not an answer, and returning the half leaves the missing key
looking like your omission when it is the reader's limit. Return `unsupported` instead, and name
both parts: what the reader did report, and what it has no surface for. Two cells in the
published run are exactly this. wallet-backend reports how much left a balance but keeps one
balance book, so it cannot place a movement on either side of the classic and contract seam; and
its state change vocabulary has no reserve or sponsorship entry, so it cannot distinguish a
reserve that held still from one it never looked at. Both decline in wallet-backend's own terms,
which is a different fact from this kit never having asked.

Throwing is the seventh thing, and it is graded as a crash.

`unsupported` and `unasked` both land on not covered and they say different things. The first is
about your software, the second about the harness. Of the 202 not-covered cells in the published
run, 178 are this kit's own gap: adapters written for part of the corpus, or asked for a field
they were never taught to extract. Marking them apart is what keeps the biggest number on the
page from reading as a verdict on six libraries.

Start with one shape. A subject that answers one question honestly is worth more than a
subject that answers all of them by guessing.

### What the fixture holds

A JavaScript subject gets the parsed fixture, and an external reader gets a request built from
it, and the two name the same bytes differently. In a JavaScript subject the envelope is at
`fixture.transactions[0].xdr.envelope`, with `xdr.result`, `xdr.meta` and `xdr.fee_meta` beside
it; over the stdin protocol below it arrives as `transactions[].envelope`. The example above
only touches `.hash`, which is why this is worth stating.

The `truth` path in the shape register, such as
`result.tx_success[0].op_inner.account_merge.success`, is the canonical decoder's notation. It
reads like a property path in `@stellar/stellar-sdk` and it is not one: the same value in the
JavaScript SDK is at `result.results[0].tr.value.value`. The register says where the ledger keeps
the answer, not how your library spells it.

## The protocol, for a reader in another language

One request in, one reply out.

```
in   { shape, primary, transactions: [{ hash, envelope, result, meta, fee_meta, ledger }] }
out  { value } | { absent } | { unsupported } | { unmeasured }
```

`envelope`, `result`, `meta` and `fee_meta` are base64 XDR. `ledger` is the sequence number
of the ledger the transaction closed in. A reader working on raw bytes ignores the last two;
a reader working at the ingestion layer needs them, because that layer reads the enclosing
ledger for its sequence and close time and charges fees out of the fee meta.

The reply is read as the whole of standard output when that parses as JSON, and otherwise as
its last line. So you may print your reply pretty-printed, and you may log ahead of it. What
you may not do is log after it. A non-zero exit, or output that is none of the four replies,
is recorded as a crash.

## Running it

```
node src/cli.mjs run --subject my-indexer           # your reader, every shape
node src/cli.mjs run --subject my-indexer --shape H1 # one shape, while you are writing it
node src/cli.mjs report                              # the page and result.json
```

You get a verdict per shape, each carrying the transaction hash it was measured from, and a
`result.json` you can keep. The result hash covers the verdicts alone, sorted, with no
timestamps, so two runs of the same corpus against the same software produce the same hash
and a change in it means a change in behaviour.

## Keeping it from coming back

A run tells you where you stand today. A baseline turns the same measurement
into something that keeps working: record the verdicts once, and every later
run is compared against them.

```
node scripts/baseline.mjs write --subject my-indexer --file my-baseline.json
node scripts/baseline.mjs check --subject my-indexer --file my-baseline.json
```

`--file` matters: without it both commands use `baseline.json` at the repository root, which is
this project's own baseline for `js-sdk` and is what its workflow checks against. Writing over it
leaves a modified tracked file and replaces a published measurement with yours.

`check` exits 1 when a cell that agreed with the ledger has stopped agreeing, which
is the only thing it treats as a regression. Two other kinds of change are reported
and do not fail on their own:

- **Coverage lost**, where your subject used to answer and now reports no surface for
  the question. An adapter admitting it never really supported a shape is an
  improvement wearing the clothes of a loss, so this fails only under `--strict`.
- **Not measured**, where the measurement could not be taken at all. This never fails
  anything. A service that was down is not evidence about your software, and a kit
  that turned it into one would be making exactly the mistake it exists to find.

Fixed disagreements and newly covered shapes are printed too. A check that only ever
reports bad news gets read as a complaint rather than as a measurement.

### On a pull request

There is an action in this repository, so the whole of it is a few lines in a
workflow:

```yaml
- uses: DevofNemo/readback@cc846def7b9ff0d10b5793d54391a09bca82373e
  with:
    ref: cc846def7b9ff0d10b5793d54391a09bca82373e
    adapter: ci/readback-subject.mjs
    baseline: ci/readback-baseline.json
```

`adapter` is the subject file in your repository and `baseline` is optional: without
one the run reports, with one a regression fails the build.

Both the `uses` line and `ref` name a commit, and that is on purpose. This repository
publishes no tags yet, so a commit hash is the only thing there is to pin to, and the
advice here used to be "pin the action to a tag rather than to `main`", which could not
be followed: there was no tag, and `ref` defaulted to `main`. A workflow that follows a
branch of somebody else's repository fetches and runs whatever is at its tip on the
morning of every build. `ref` is required now and has no default, so a pipeline cannot
end up following a branch by leaving it out.

## Feeding the corpus to your pipeline

Everything above measures what your reader answers when asked. The deeper question is what
your pipeline wrote while ingesting, and nobody can answer that from outside.

So the corpus can be served to it instead:

```
npm run serve            # http://127.0.0.1:8899
```

It answers these, and the root lists them too:

```
/                        what it is, and what it serves
/transactions            every transaction, in ledger order, paged
/transactions/{hash}     one transaction, as Horizon serves it
/ledgers/{sequence}      the transactions that closed in one ledger
/shapes                  all 54 shapes, with the transaction behind each
/shapes/{id}             one shape, with every transaction that belongs to it
```

That is the fifty-four shapes over HTTP, in the shape Horizon serves a transaction, in ledger
order, with no network and no accounts. Point your ingestion pipeline at it, let it run, then
look at what your tables hold and compare it with what the ledger recorded, which is on the
[corpus page](corpus.html) beside every shape.

It serves transactions and ledgers and nothing else: no accounts, no operations, no effects,
no streaming. An indexer that ingests from captive core rather than from the REST API cannot
use it. And it does not look at your database; that comparison is still yours to make.

## What this does not measure

It measures what your reader returns when asked. It does not measure what your pipeline
wrote to its database, and the difference matters: a reader can answer correctly here and
still store the answer in a column that truncates it.

There is no replay harness yet, so the corpus cannot be fed into a running indexer and the
result read back out of its tables. That is the deepest version of this question and it is
not built. It is written down on the report, with everything else this kit does not do,
rather than left to be discovered.

The repository does contain `adapters/wallet-backend/harness.go`, and that is a different
thing with the same word on it. It is a program that hands one fixture to wallet-backend's
own derivation code and prints what came back: no database, no running service, nothing
written to a table. The `ingest-sdk` subject is the nearest this kit gets to a replay, and
it is not one either; it drives the ingestion library an indexer calls rather than the
indexer itself. Both answer what a reader returns. Neither answers what a pipeline stored,
which is what the paragraph above says is missing.

## If a run turns something up

A finding in software you do not own needs a single transaction hash, a minimal
reproduction, and an expected answer derived from the canonical decoder rather than from
another library. Report it to the maintainers before publishing it. Anything that looks
exploitable is held until it has been reported and acknowledged. The full policy is on the
[reporting page](security.html), including where this project stands on its own findings.

If what you find is a wrong expected answer in this corpus, that is the most serious kind of
defect this project can have, because it produces a false accusation against somebody else's
software. Open an issue with the shape id and what the canonical decoder actually says. The
fixture carries the raw XDR, so the disagreement can be settled by decoding it.
