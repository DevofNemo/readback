# Readback

A conformance test kit for software that reads the Stellar ledger.

[Latest report](https://devofnemo.github.io/readback/) &middot;
[Ninety seconds of it running](https://youtu.be/bIZzDLyhN0o) &middot;
[Measuring your own reader](docs/adapters.md) &middot;
[The hardening guide](docs/hardening.md) &middot;
[The corpus, shape by shape](docs/corpus.md) &middot;
[Coverage](docs/coverage.md) &middot;
[Next version candidates](docs/candidates.md) &middot;
[The eighteen sightings, three of them reproduced on pinned builds](docs/sightings-catalogue.md) &middot;
[Reporting what this kit finds](SECURITY.md) &middot;
[Adding a subject, a shape or a check](CONTRIBUTING.md) &middot;
[The attestation contract](contract/src/lib.rs) &middot;
[What this does not do](corpus/limits.json)

## On the ledger

Everything below is checkable by somebody who has never run this kit, with no account and no
key, which is the point: a conformance claim nobody can check is a claim nobody should accept.

| What | Where |
| --- | --- |
| The attestation contract | `CD2JEREWXPUMFY47U6A5RJ3PW7GZCNSKW222BHB7ZCFDF4TL3FZSC5GN` on testnet |
| The run it holds | result hash `68e17928cf384920b1c6c25646d7815c9fe5d25c903d66984807bc74ff5cc097`, written at ledger 6373545, 2026-12-21T22:16:22Z |
| The code at that address | `1e3f13dea29886cc1164f76e5310be5f1186e9f3fa2d64ddd94146c7b9ff5be6`, which the source in [`contract/`](contract/src/lib.rs) rebuilds to, byte for byte |
| A fixture, end to end | [`d0e3338d…`](https://horizon-testnet.stellar.org/transactions/d0e3338dd5d42c4e693c6936d8c14767cb4bde9a0a79aa5813a4af9c143f389a), the CAP-40 signed-payload signer that shape D7 is built from |
| Another | [`95401d6b…`](https://horizon-testnet.stellar.org/transactions/95401d6ba2ed205c9f7f39c0c24b49f34d7d2baaa60b9def85d619a48a5313f6), the Stellar Asset Contract `trust()` call behind shape G6 |

Every one of the 54 shapes carries the hash of the transaction it was captured from, listed in
[the corpus page](docs/corpus.md), and each of those is a real transaction on testnet rather
than a constructed example. The contract refuses to overwrite a run id it already holds, so the
figures on the report page either match what the ledger recorded or the page says they do not.
That refusal is a single storage check in `contract/`, which `npm run check:contract` builds
and compares with the code the network serves for that address, so it is something to read
rather than something to take on trust.

To check the record yourself:

```
npm run verify
```

That read is simulated rather than submitted. It spends nothing, signs nothing, and needs no
key. What it proves is narrow and worth stating plainly: that these figures have not been
edited since that ledger closed, not that they are right.

One thing to know before you run the rest of this page: `npm run verify` checks `out/result.json`
when there is one, and your own run otherwise. A run with four of the six readers unbuilt is a
different run, with a run id of its own that the contract has never heard of, so after
`npm run report` the same command says "not attested: the contract holds no record under this run
id" and exits 1. That is correct and it reads like a failure. To check the published claim
again, name the published run:

```
node generate/attest.mjs --verify docs/result.json
```

Indexers, wallet backends, accounting systems and block explorers all answer questions about
the ledger. Most of them are tested against the transactions they expect. Readback tests them
against the ones they do not: 54 rare but entirely valid transaction shapes, each captured from
a real network, each carrying the canonical answer to a specific question.

The failure this is built to catch is not the crash. It is the confident wrong number. Software
that raises an error tells somebody. Software that reports a balance short by the amount of a
fee, or an asset conflated with a different asset of the same code, tells nobody, and the error
travels downstream into balances, reports and reconciliations.

It runs from a clone. There is no package to install: this kit is not published to any
registry, and the name `readback` on npm belongs to an unrelated project, so an `npx readback`
would fetch somebody else's code rather than this.

## What it does

```
git clone https://github.com/DevofNemo/readback && cd readback && npm ci

npm run list                   # the 54 shapes
node src/cli.mjs subjects      # the readers this kit can test
npm run run                    # run every subject over every shape
npm run report                 # run, then write out/index.html and out/result.json
npm run sightings              # published SDK defects, on the release before each fix
npm run crosscheck             # do the findings hold on the public network
npm run coverage               # what the corpus reaches of the XDR definitions
npm run manifest               # per protocol change: what covers it, what it misses
npm run protocol               # what changed in the schema since the last release
npm run hardening              # the guide against the manifest, and its publication gate
npm run serve                  # replay the corpus over HTTP, for your own indexer
npm run regression -- --all    # real indexer defects, before and after their fixes
                               #   after: npm run build:wallet-backend
npm run check:hashes           # every stored envelope, hashed against the transaction it names
npm run check:truth            # every stored answer, re-derived from its own bytes
npm run check:roundtrip        # every stored transaction blob, through two independent decoders
                               #   after: npm run build:readers
npm run check:goldens          # the corpus against stellar-core's own captured goldens
                               #   needs a stellar-core checkout: READBACK_CORE_GOLDENS=<path>/test-lcm-current
npm test                       # the kit's own tests
```

Not on npm yet, so these run from a clone. `npm link` puts `readback` on your path if you
prefer the short form.

`npm run run` exits 1 when a reader answers a shape wrongly, because it is the test command and
a disagreement is what it exists to report: CI and a pre-commit hook both want that. On a fresh
clone it exits 1 for a real finding, not a broken install. `npm run report` is a build command,
so a report carrying findings still exits 0 and chains into the steps that publish it. Exit 2 is
reserved for the tool itself failing: a bad argument, a missing fixture, an adapter that would
not build. A reader that cannot be reached at all is recorded as unmeasured rather than wrong,
and does not change the exit code.

A fresh clone measures two subjects, `horizon` and `js-sdk`, because they need nothing built.
The other four say so and name the one command that builds each; nothing fails quietly.

Running the corpus needs no testnet account, and no network for five of the six readers. `horizon` is the exception: it asks a live Horizon, which is what makes it the one subject whose answers can change under you. Without network it reports every shape as not measured rather than guessing, so a clone offline measures `js-sdk` alone, produces a different result hash, and exits 0 because a shape nothing could ask about is not a reader answering wrongly. The fixtures are frozen: each one
carries the raw XDR of a real transaction together with the canonical answer, so testing a
reader costs a read from disk.

Regenerating the corpus does need the network, and that is a separate step:

```
node generate/capture.mjs      # re-fetch, re-derive, re-verify and report what moved
```

## Does it catch anything anyone has confirmed

A conformance kit that finds nothing already known is hard to trust. The three defects the
Stellar Community Fund's RFP names for a conformance runner are checked here against the
release each was in and the release that fixed it:

```
npm run sightings
```

| sighting | 17.2.0 | 17.2.1 | 17.3.0 | 17.5.0 |
| --- | --- | --- | --- | --- |
| [#1766](https://github.com/stellar/js-stellar-sdk/issues/1766) asset issuers and map keys ordered as text | mishandled | ok | ok | ok |
| [#1785](https://github.com/stellar/js-stellar-sdk/issues/1785) a muxed id accepted any string BigInt parses | mishandled | mishandled | refused | refused |
| [#1789](https://github.com/stellar/js-stellar-sdk/issues/1789) map entries dropped when keys print the same | mishandled | mishandled | refused | refused |

Each is present where the changelog says it was present and gone from the release that fixed it
onwards. `#1789` returns `{"1":20}` from a two-entry map on the affected builds, which is the
value the issue itself reports. CI fails if that diagonal ever stops holding.

These are API-level vectors rather than stored ledger bytes, because that is what these three
defects are: a comparison, an identifier parser and a conversion. They are kept in `sightings/`
and reported apart from the corpus for that reason.

## The linter

The RFP names three mistakes a linter of indexer source should catch, and `linter/` catches
those three and no others: trusting unvalidated fields, missing depth and size caps on
recursive structures, and deriving participants from the envelope instead of the meta.

```
npm run build:lint
linter/readback-lint ./path/to/your/indexer
linter/readback-lint --sarif ./path/to/your/indexer > readback.sarif
npm run lint:checks            # what each check sees, and what it cannot
```

The same checks run in a browser on the try page, compiled to WebAssembly, so a Go file
dropped on the page is read there and never leaves the machine. `npm run check:browser`
runs the WebAssembly build and the command line build over the same fixtures and fails if
their findings differ.

The SARIF file is what puts a finding on the pull request that introduced the line, beside
the line. Run it from the root of the repository being scanned so the paths line up, and
hand the file to `github/codeql-action/upload-sarif`. Findings are emitted at level `note`,
never `warning`: this tool cannot know a program is wrong, and a linter that puts red marks
on correct code gets switched off.

Its exit code says the opposite of its severity, and that is worth knowing before you put it in
a pipeline: it exits 0 when it found nothing, 1 when it found something, and 2 when it could not
run. A `note` that fails a build is a `note` nobody reads, so in CI either take the SARIF file
and let the exit code pass, or decide deliberately that a finding should block.

It reads Go source with the standard library and nothing else: no build, no module
resolution, no network, no dependency, so it runs over a repository it has never seen and
over code that does not compile.

A finding is a place where correctness depends on an assumption the tool cannot see
established. It is not a defect, and every finding carries what it would take to be sure.
Two of the checks are structural and one rests on naming, which each finding says of
itself.

It was corrected eight times, in seven rounds, by being pointed at real code: 136 findings on the first
run against stellar/wallet-backend, 11 now. The tool turned out not to know that a
discriminant is not always called `Type`, that a package constructor is not a union read,
that a guard written on an ancestor counts, that a recover wrapper establishes an arm as
firmly as a discriminant test, and that the one finding which looked like a real defect was
a reading of the maintainers' own fix for exactly that defect, committed three months before
this tool existed.

The last of those came from pointing it at three repositories that are not wallet-backend:
stellar/stellar-rpc, stellar/stellar-etl and stellar/go. All 32 of stellar-rpc's findings
were one idiom, `xdr.Try` around a block of `Must` calls, where the panic comes back as an
error and nothing downstream sees a value read off the wrong arm. Teaching the check that
shape took stellar-rpc to zero and changed nothing in the other three. The 52 that remain in
stellar-etl and stellar/go are unconfirmed and are two named shapes, one of which this
project had written into its own adapter.

Those runs, what the remaining findings are, and what the tool still cannot see are in
[linter/MEASURED.md](linter/MEASURED.md).

## Checked against stellar-core's own goldens

Every expected answer here is derived from one canonical decoder, which is a single authority,
and a corpus that rests on one authority is only as right as that authority. stellar-core
commits the captured LedgerCloseMeta goldens its own `--check-lcm` mode verifies: 866 files
across ten test suites, written by the people who wrote the protocol, to exercise their own
implementation.

All 866 decode cleanly under this kit's canonical decoder, 15,306 LedgerCloseMeta records in
total, none failing. That is the agreement half of the check, and it is the half that can fail.

The useful half is the comparison, and it is made by arm name. Both sides have the same files
removed first, the ones no transaction corpus reaches: overlay, SCP, internal, exporter,
contract spec and the meta envelopes. By name the goldens reach 277, this corpus reaches 230,
and 211 are reached by both, which adds up in both directions.
66 arm names stellar-core's own tests reach and this corpus does
not, which is a list of what a reader could meet that nothing here tests, produced by somebody
with no interest in making this kit look finished. 19 this corpus reaches and their goldens do
not, mostly the composed shapes in group X, so this corpus is not a
subset of stellar-core's test data.

The record counts match the name counts on both sides, 277 and 230. They did not always:
until every arm was given an id of its own, arms that differed only by the field they carry
collapsed onto one name, the two sides collapsed differently, and the record counts could not
be compared at all. The comparison is still made by name, because a name is what the schema
calls the thing and what the lists in `corpus/goldens.json` are written in.

The whole list is in `corpus/goldens.json`. Re-measuring it needs no stellar-core binary and no
`--check-lcm` run, because the goldens are committed in stellar-core's own repository as
ordinary files: clone it and point `READBACK_CORE_GOLDENS` at its `test-lcm-current` directory. A clone beside
this one, at `../stellar-core`, is found without the variable. They are not
in this repository, and the sentence here used to say "the goldens are in the repository", which
reads as this one; `npm run check:goldens` then exits 1 asking for a checkout, which is a poor
way to learn it.

```
git clone --depth 1 https://github.com/stellar/stellar-core /tmp/stellar-core
READBACK_CORE_GOLDENS=/tmp/stellar-core/test-lcm-current npm run check:goldens
```

## Does this hold on the public network

The corpus is built on testnet. Constructing fifty-four deliberate edge cases on the public
network would mean spending real money and writing junk into a ledger other people depend on.
The fair objection is that a defect seen on testnet might already be fixed where it matters,
so that objection is measured rather than argued:

```
npm run crosscheck
```

Two measurements. First, each Horizon deployment publishes at its own root the commit it was
built from, and the kit compares them, recording the answer in `crosscheck/result.json` as
`same_build` and `same_core`. The comparison exists because the inference depends on it: when
the two networks run one build, a behaviour measured on either is a behaviour of the code, and
when they do not, nothing transfers by assumption and each case has to stand on the traffic it
was found in. They were identical when this was first written and they are not now, which is
why the page reports the comparison rather than its answer: a conclusion that was true on the
day it was typed is not a measurement.

Second, the mechanism behind each finding is looked for in real public-network traffic:
transactions nobody constructed, picked out of recent ledgers. The ledger's answer comes from
the canonical decoder, the public Horizon is asked the same question the same way, and the
result is written to `crosscheck/result.json` with the transaction hash of each case.

Five findings were raised in this project's first run, and all five were withdrawn. Each
retraction is recorded in `corpus/withdrawn.json` with the transaction that disproved it. Three
of them are kept here as cases, because the mechanism each one rests on still occurs even where
the accusation did not hold:

| case | finding | reproduced on the public network | why it was withdrawn |
| --- | --- | --- | --- |
| `H1` | `F-001` | yes | Horizon serves the value on `/effects`, which the adapter had not read |
| `H6` | `F-003` | yes | the same, for the id of a claimable balance |
| `D5` | `F-005` | yes | the answer is in `result_xdr`; reading it costs a decode, and a cost is not a defect |
| `X3` | `F-004` | no case claimed | the combination was built on testnet because it is rare, and nothing here scans the public network for it |
| `H5` | `F-002` | not attempted | no public-network case |

A case reproduces the mechanism a finding rests on, not the whole shape; a shape pins a precise
combination, and most of the fifty-four exist because somebody built them on purpose.

The two networks are not running the same build. `crosscheck/result.json` records
`same_build: false` and `same_core: false`, and by this section's own argument that means a case
reproducing on both says the mechanism survives two different builds, not that the two agree.

## Where the expected answers come from

From the canonical decoder, the `stellar-xdr` Rust crate, invoked through the Stellar CLI.
Never from a convenience library.

This line used to read "the same Rust implementation the network runs", and that was false. The
network runs stellar-core, whose XDR layer is C++; the crate is Stellar's own Rust
implementation, generated from the same `.x` schema files that stellar-core builds from. What
the two share is the schema, not the code. The sentence mattered more than most, because it is
the one the ground truth rests on, and the gap it papered over is the reason the goldens section
further down exists at all: that section is where this kit asks a second implementation whether
the first one reads the ledger the way the network wrote it.

The rule itself is what the kit is built around. A library cannot be both the subject under test
and the authority that decides whether it is right. During development this rule caught a bug in
our own test harness that would otherwise have been published as a defect in someone else's
library, which is exactly the mistake it exists to prevent.

One subject is closer to that authority than the others, and the page should say so rather than
leave it to be worked out: `rust-xdr` is the same crate the Stellar CLI uses, pinned to the same
version. On the shapes it answers it cannot disagree with the ground truth, so its column
measures that the bridge to it works, and nothing more.

Each fixture records the decoder version that produced its answer.

## What a verdict means

| verdict | meaning |
| --- | --- |
| `handled` | the subject's answer matches the ledger |
| `crashed` | the subject raised an error, which at least its operator sees |
| `wrong` | the subject answered, the answer disagrees, and nothing says so |
| `not covered` | the subject has no surface for the question, so there is nothing to grade |
| `unmeasured` | the measurement could not be taken, so nothing about the subject follows |

A field a service simply does not carry counts as `wrong`, because the omission is silent. A
service that has no endpoint for the question at all counts as `not covered`, because grading
it would be unfair.

`unmeasured` is the one that says nothing about the software at all: the live reader reports it
for every shape when the network is gone, and the runner reports it for an adapter that does not
answer within its two minutes. Counting either as wrong would be this kit inventing a defect out
of its own circumstances, which is the one thing it must never do.

## The corpus

54 shapes in nine groups. Every one of them is valid, every one has been constructed on a live
network, and every one is a place where a reasonable assumption about the ledger turns out to
be false.

| group | subject | shapes |
| --- | --- | --- |
| A | Identity and address | 6 |
| B | Amount and precision | 5 |
| C | Asset identity | 5 |
| D | Authorization and trustlines | 7 |
| E | Sponsorship and set-aside balances | 6 |
| F | Transaction level and new protocol | 8 |
| G | The Soroban seam | 6 |
| H | What the operation does not say | 7 |
| X | Compositions | 4 |

Three examples, to show the kind of thing this is:

- **H1.** An account merge moves an entire balance. The operation names a destination and no
  amount. The amount exists only in the transaction result. Software that walks operations and
  never opens the result reports the transfer as zero.
- **C3.** Two assets with the same four-character code and different issuers, in one
  transaction. They are two assets. Software keyed on the code alone merges them, which is not
  a display bug but a way to credit someone with the wrong money.
- **B5.** One hundred payments, each individually valid, whose total passes the signed 64-bit
  ceiling. No single balance can exceed that limit and the ledger checks it, but nothing stores
  a transaction's total, so nothing checks that.

Every shape carries a citation: a CAP number, a SEP, or `core` for behaviour that has been in
the protocol from the start. The CAP status of each was checked against Stellar's own protocol
repository, which is how two earlier shapes were removed: one rested on a rejected CAP and one
on a draft.

## Building the corpus

Nothing in the corpus was found. Every transaction is constructed by this repository:

```
node generate/build.mjs B2        one shape
node generate/build.mjs B         one group
node generate/build.mjs --all     all fifty-four
```

A builder creates and funds the accounts its shape needs, submits the transactions that carry
it, and hands back the hashes. It does not get to decide whether it succeeded. The hash goes
into `corpus/sources.json`, capture re-reads the transaction from the network, decodes it with
the canonical decoder and runs the shape's own check against the bytes, and a build that fails
the check writes no fixture and leaves the corpus exactly as it was. The generator can
therefore produce a corpus that is wrong only by producing one that is empty.

Two consequences are worth stating. A reader can rebuild all of this instead of trusting it.
And a testnet reset, which removes every transaction the corpus names from the network, becomes
something to re-run rather than something to fear.

The builders encode one way of reaching each shape, chosen by the author. A different
construction of the same shape might exercise a reader differently, and that residue is
recorded with the other limits rather than left implied.

## Subjects in this repository

| subject | class | what it is |
| --- | --- | --- |
| `horizon` | api | the Horizon REST API, read as an application developer reads it |
| `js-sdk` | sdk | `@stellar/stellar-sdk` decoding the stored XDR |
| `go-sdk` | sdk | `github.com/stellar/go-stellar-sdk`, as a separate program |
| `rust-xdr` | sdk | the `stellar-xdr` crate, as a separate program |
| `ingest-sdk` | pipeline | `go-stellar-sdk/ingest`, the layer indexers are built on |
| `wallet-backend` | indexer | `stellar/wallet-backend`'s own participants and token transfer processors |

`wallet-backend` is the one that is not a library at all but a service, and it is the audience
this kit's hardening guide is addressed to. It is driven through the two processors its
ingestion calls on every transaction, so it needs no database, no RPC endpoint and no
credentials. wallet-backend answers five shapes here and declines the rest with a reason, which
is the point: the adapter reports what wallet-backend itself derives rather than stretching to
produce an answer.
An earlier draft of that adapter did stretch, and reported amounts exactly twice the truth,
which is why every shape it keeps was checked against the canonical answer afterwards. On the
five it reaches, including an amount that exists only in the transaction result and the
transfers it derives from a contract event, it agrees with the ledger. On two more it answers
half the question and says so: it reports how much moved but keeps one balance book, so it
cannot place a movement on either side of the classic and contract seam, and it has no reserve
or sponsorship state change, so it cannot say whether the reserve accounting moved. Build it
with `npm run build:wallet-backend`, which clones wallet-backend at a pinned revision and builds `adapters/wallet-backend/harness.go`
from inside that checkout, because Go refuses an import of another module's internal packages.

`ingest-sdk` is the one between the two. The four above it read XDR and report what the
bytes say; this one drives the ingestion layer that wallet-backend, stellar-etl and most of the
ecosystem's own pipelines call, and reports what that layer *derives*: entry changes paired
into befores and afters, contract events, the fee actually charged, and the token transfer
events that answer who paid whom what. A question answered correctly by the decoder and wrongly
by the layer above it is the shape of nearly every ingestion defect ever filed.

It also changes what three of the four findings meant, and is part of why all four were
withdrawn. Horizon's operation record for an account
merge carries no amount; the ingestion library from the same organisation derives the transfer
with the amount in it. So the figure was never unavailable, and the comparison is no longer this
kit's reading against theirs. It is one of their surfaces against another.

It is the nearest thing here to replaying the corpus into an indexer, and it is not that. A
replay harness feeds ledgers to a running indexer and reads the rows it wrote; this feeds
transactions to the library that indexer calls and reads what it returned. Narrower, and it
needs no database, no service and no credentials, which is why it runs in CI.

The three external readers live in `readers/` and are built with
`npm run build:readers`. Each is a program that takes one fixture as JSON on stdin and prints
one reply on stdout, so the language boundary is a real process boundary and the Go decoder is
measured as the Go decoder. A reader that is not built is skipped rather than filling the matrix
with cells nobody ran.

They cover the groups where the answer depends on how a language carries numbers: 64-bit
amounts, a price held as two integers, a sum that overflows, a 128-bit contract amount. That is
deliberate. Having three decoders in three languages read the same bytes is how this project
checks its own ground truth: an expected answer that several implementations reproduce
independently is an expected answer, and a disagreement between them is a question about this
corpus before it is a question about anybody's software.

## Settings

Twenty-five `READBACK_*` variables exist; these are the ones somebody running this kit would
set. The rest are internal to the release chain and the capture.

| variable | what it does |
| --- | --- |
| `READBACK_HORIZON` | where the `horizon` subject asks. Point it at `http://127.0.0.1:9` for a run that cannot touch the network, which is the only way to get a deterministic offline result hash |
| `READBACK_ANSWER_TIMEOUT_MS` | how long a subject has to answer one shape. Default 120000; `0` removes the limit |
| `READBACK_CORE_GOLDENS` | the `test-lcm-current` directory of a stellar-core checkout, for `npm run check:goldens` |
| `READBACK_ATTEST_READER` | any `G…` address to read the ledger record with. The read is simulated, so no key is needed and this needs setting only if the default address has gone |
| `READBACK_ATTEST_SOURCE` | the key in the Stellar CLI's own store to sign a new record with. Only needed to write one; never a key in this repository |
| `READBACK_NETWORK` | `testnet` or `public`, for the attestation commands |
| `READBACK_BASE_URL` | the site's own address, for the published-page checks |
| `READBACK_REQUIRE_BROWSER` | set to `1` to make the browser checks fail rather than skip when Playwright is missing |
| `READBACK_REQUIRE_BUILD` | set to `1` to make the tests fail rather than skip when a reader is unbuilt |

## Writing an adapter for your own software

A subject is one file in `src/subjects/` exporting an object with an `answer` method. It
receives the shape and the fixture.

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

Throwing is the seventh thing, and it is graded as a crash.

`unsupported` and `unasked` both land on not covered and they say different things. The first is
about your software, the second about the harness. Of the 202 not-covered cells in the published
run, 178 are this kit's own gap: adapters written for part of the corpus, or asked for a field
they were never taught to extract. Marking them apart is what keeps the biggest number on the
page from reading as a verdict on six libraries.

The example:

```js
export default {
  id: 'my-indexer',
  subject_class: 'indexer',
  describe: 'what this is',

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

`value` is graded against the fixture. `absent` means you serve a record here and the field is
not in it. `unsupported` means you have no surface for this at all. Throwing is recorded as a
crash.

Answer with the keys listed in the shape's `primary` field; those are the ones compared.

An adapter has two minutes to answer one shape before the run gives up on that cell and
records it as not measured, with the adapter and the shape named. It is not graded against
the software under test: an adapter that never returns says nothing about whether the reader
behind it is right. `READBACK_ANSWER_TIMEOUT_MS` moves the limit, and `0` removes it. A reply
that is not an object keyed by those names is counted as an adapter fault for the same
reason, rather than as a wrong answer.

## Keeping a reader from regressing

A report is read once. A baseline is the same measurement turned into something that
keeps working.

```
node scripts/baseline.mjs write --subject my-indexer --file my-baseline.json
node scripts/baseline.mjs check --subject my-indexer --file my-baseline.json
```

A regression is narrow on purpose: a cell that agreed with the ledger and has stopped
agreeing. Losing coverage is reported and fails only under `--strict`, because an
adapter admitting it never supported a shape is an improvement that looks like a loss.
A cell that could not be measured fails nothing at all, because a missed measurement is
not evidence about anybody's software.

`action.yml` makes that a few lines in a GitHub workflow; see
[the adapter page](https://devofnemo.github.io/readback/adapters.html) for the
shape of it. This repository runs it on itself: the `action` job in `.github/workflows/check.yml`
points the action at `src/subjects/js-sdk.mjs` and `baseline.json`, pinned to the commit being
pushed, so the piece other people are meant to copy is exercised end to end on every push rather
than only described.

## Reporting what you find

If a run turns up a defect in software you do not own, the finding needs a single transaction
hash, a minimal reproduction, and an expected answer derived from the canonical decoder rather
than from another library. Report it to the maintainers before publishing. Anything that looks
exploitable is held until it has been reported and acknowledged.

## Recording a run on the ledger

A conformance claim that lives only on a web page can be edited afterwards. The result hash of a
run can therefore be written into a contract on testnet, keyed by a run id derived from the
corpus digest, the subject versions and a digest of every source that decides an answer, and the
contract refuses to overwrite a run id it already holds. That last term is there because it was
missing: the digest covered the JavaScript adapters and left out every reader that runs as a
separate program, which is four of the six. Teaching one of them a field it had never extracted
changed the measurement and left the id exactly where it was, and the contract was then asked to
hold one id over two different results.

Writing needs a key. Checking does not, and the two are kept apart deliberately: a verifier told
they need a signing key to check somebody else's claim will reasonably decline, and the claim
then goes unchecked.

```
npm run verify                                    # read the record back; needs no account
node generate/attest.mjs --holdings               # the contract itself, with no account
READBACK_ATTEST_SOURCE=<key> npm run attest       # writes, and only this needs a key
```

A read is simulated rather than submitted, so no key and no account of your own are involved. The address it reads with is the one the record was written from, published in `corpus/attestation.json` beside the transaction it paid for, so a fresh clone can run the command with nothing set. `READBACK_ATTEST_READER` overrides it with any other `G...` address, which is worth doing if you would rather not take ours on trust: any account that exists on the network will do, and the record reads the same from all of them.

`--holdings` needs no account at all, and does less than that. It reports that the contract is
deployed, with the code hash and ledger anyone can check, and stops there. It used to claim
more: that it could say whether the contract held an entry carrying a given result hash, by
listing the contract's persistent entries. That listing returns the contract instance and
nothing else, because the records sit under keys it cannot name and the Stellar CLI cannot
enumerate a contract's storage without them. So it reported zero records every time and exited
non-zero, which reads as "nothing is attested" while the record is there and `--verify` finds
it. The claim was wrong rather than the storage, and the command now says only what it can
show.

A run is attested. `corpus/attestation.json` carries the run id, the result hash, the
transaction and the ledger it closed in, and the report page says so and shows a caveat when
the page's own figures and the attested ones do not match. What that establishes is on the
ledger: that these figures existed at that close and have not been edited since, not that
they are right.

## Tests

```
npm test
```

Node's own test runner, no test framework. The suite covers the parts whose mistakes would be
expensive: the strkey byte order, which produced a valid-looking wrong address during
development; the verdict model, which decides what gets published about somebody else's
software; and the corpus, which must carry the raw XDR behind every answer it claims.

## How this kit is checked on itself

A kit that publishes defects in other people's software has to answer the same question about its
own: how would anyone know if it were wrong? Four measurements answer four different halves of
that, and each is a figure rather than an assurance.

**Would a check fail if it had something to complain about?** The release chain ends by planting,
one at a time, the defect each of its checks exists to catch, asserting the check fails, putting
the file back and verifying the restore. A check that has quietly stopped looking reads exactly
like a check with nothing to find, and two of them had stopped.

**Would the suite notice if the code changed?** Every file is mutated a site at a time and the
suite has to object. The count, and which files were run whole rather than sampled, are on
[the mutation page](https://devofnemo.github.io/readback/mutation.html); each figure carries a
digest of the file it measured, so a figure cannot outlive the code it describes.

**What does nothing here ever run?** `npm run cold` runs the whole release chain under V8's
coverage collection, merges a profile from every process it starts, and reports the lines no
process reached, with the three areas kept apart because they mean different things:
[the cold page](https://devofnemo.github.io/readback/cold.html). It fails on one rule, a name
exported from `src/` that nothing enters and nothing names, which is how a superseded decoder
entry point was found still exported.

**Do the published figures still say what they measured?** Every number on every surface is read
back out of the file that produced it, and a figure that no longer agrees stops the chain.
`node scripts/check-claims.mjs --verbose` goes further and lists what it cannot check: every
figure on every page whose unit no fact recognises, which is how to find a claim that slipped in
without one.

The first draft of that paragraph said how many facts the check holds and across how many
surfaces. The surface count was wrong by the time it was written, because writing it added two
surfaces, which is the whole argument for not typing a figure anywhere a measurement can print
it instead.

None of these says the kit is correct. What they say is where it has been looked at, how hard,
and when, which is the most any of them can say and more than an assurance can.

## Continuous integration

The offline subject needs no network, so CI runs the whole corpus against it on a clean runner
and checks four things: that the unit tests pass, that the corpus is complete and
self-consistent, that no subject crashed, and that the result hash is the same on two
consecutive runs. A verdict that changes shows up as a changed hash.

## What is checked before a release

```
node scripts/check-syntax.mjs      every JavaScript file parses
node scripts/check-language.mjs    every shipped file is in English
node scripts/check-mutation-record.mjs  every mutation figure describes the file as it stands
node scripts/check-sightings.mjs   no withdrawn finding reads as ready to file
npm test                           the kit's own tests, through scripts/run-tests.mjs
npm run test:lint                  the Go linter's own tests
npm run test:contract              the attestation contract's own tests
node scripts/check-corpus.mjs      the corpus is complete and self-consistent
node generate/rehearse.mjs         every capture builder builds its transactions, sending none
node scripts/check-truth.mjs       every stored answer re-derives from its own stored bytes
node scripts/check-hashes.mjs      every stored envelope hashes to the transaction it names
node scripts/check-roundtrip.mjs   all 240 stored transaction blobs survive both decoders
node scripts/check-goldens.mjs     stellar-core's own goldens decode, and what they reach
node scripts/check-claims.mjs      every published figure against the file that measures it
node scripts/check-attestation.mjs the ledger record still names this run
node generate/attest.mjs --verify  the ledger still holds the hash this run produces
node scripts/check-contract.mjs    the contract on the ledger is the source published here
node sightings/run.mjs             the published defects still reproduce
node crosscheck/run.mjs            the findings still hold on the public network
node scripts/coverage.mjs          what the corpus reaches of the XDR definitions
node scripts/manifest.mjs          the per-change manifest, and the corpus agrees with it
node scripts/hardening-check.mjs   the guide agrees with the manifest
node scripts/protocol-diff.mjs     the pinned schema matches the release
node src/cli.mjs report            the run, and the pages it writes
node scripts/build-docs.mjs        the published pages
node scripts/check-preview.mjs    every page points at a link-preview card that is there
node scripts/check-layout.mjs      links, anchors, duplicate ids, nothing scrolls sideways
node scripts/check-browser.mjs     the page's own run agrees with the recorded one
node scripts/check-interactions.mjs every control on every page does what it says
node scripts/check-built.mjs       the published pages are what the sources produce
node scripts/check-guards.mjs       every check above fails on the defect it exists to catch
```

The last step is there because a check that has quietly stopped checking looks exactly like a
check with nothing to complain about: both print a reassuring line and exit 0. Two of these had
in fact stopped. The guard against em dashes read the top level of six directories and none of
the files below them, and tested for the literal character and not the HTML entity, so five of
them sat on the published pages while it reported them clean. The syntax check had two
identical branches where it meant to parse browser modules under module rules, so it was
parsing the browser module as a script, where a construct that throws in a browser is legal.
Neither was found by reading the check. Both were found by breaking what the check guards and
noticing that nothing happened. So `check-guards.mjs` does that on every release: for each
check above it plants the defect that check exists to catch, asserts the check fails, restores
the file, and verifies the restore before going on. A guard that does not fail on its own
defect is named, and the release stops.

`npm run release` runs all of it in order, and it is not a chain a fresh clone can finish. Four
steps need something a clone does not have, and `npm run release` gives three of them
`--require`, which turns the absence into a failure rather than a skip:

| step | needs | in `npm run release` |
| --- | --- | --- |
| the byte-level round trip | the Rust and Go readers built | required, so it fails |
| the goldens check | a stellar-core checkout and the Stellar CLI | required, so it fails |
| the re-derivation of every stored answer | the Stellar CLI | required, so it fails |
| the layout, browser and interaction checks | Playwright | required by the workflow, skipped locally |

So on a clean checkout the chain stops at the round trip, and after `npm run build:readers` it
stops at the goldens check, unless `READBACK_CORE_GOLDENS` points at a stellar-core checkout.
This paragraph used to say that five steps "skip rather than fail", list the goldens check among
them, and then say four sentences later that the goldens check is one of two that "will not skip
at all". Both sentences were in one paragraph and one of them was wrong; what is above is what
`package.json` actually runs.

Skipping is right on a laptop and wrong in CI, so the workflow also checks for the line each
browser step prints on success. A partial round trip leaves `corpus/roundtrip.json` alone, so a
run with one decoder cannot quietly replace a published claim of two.

The interaction check exists because every test written for the try page once passed while
two of its buttons did nothing: a section heading and a button shared an id, and
`getElementById` returns the first match. Tests that call the code cannot see that. Something
has to press the button.

## Layout

```
corpus/shapes.json      the shape register: question, citation, severity, compared keys
corpus/sources.json     which transactions each shape was captured from
corpus/checks.mjs       one check per shape, proving the shape is present in the capture
corpus/fixtures/        54 frozen fixtures, raw XDR plus canonical answer
src/canonical.mjs       the canonical decoder, the only source of expected answers
src/verdict.mjs         the verdict model
src/runner.mjs          loads the corpus, runs subjects, grades replies
sightings/              published defects, checked against the builds they were in
src/subjects/           one file per piece of software under test
readers/go, readers/rust  the external readers, built as separate programs
src/subjects/template.mjs.example  a starting point for your own adapter
test/                   unit tests, run with node --test
generate/capture.mjs    rebuilds the corpus from the network
generate/attest.mjs     records a run's result hash on the ledger
contract/               the attestation contract, source and its own tests
scripts/check-corpus.mjs  corpus integrity, run in CI
scripts/build-docs.mjs    regenerates docs/ from the register and the latest run
docs/                   the published report and the generated corpus reference
```

## Keeping it current

A conformance kit that stops tracking the protocol becomes a kit that measures last year, and
most of the work of following a protocol upgrade is already mechanical here rather than left to
somebody's memory.

`npm run protocol -- --from vA --to vB` diffs the vendored `.x` schema files between two releases
and reports every union arm that appeared or disappeared. `npm run coverage` recomputes what the
corpus reaches of the schema as it stands, so a new arm shows up immediately as coverage the
corpus does not have. `docs/candidates.md` is the standing list of shapes that would close those
gaps, written from the diff rather than from a wish list. `npm run manifest` and
`npm run hardening` regenerate the per-change guide from the manifest, so the prose cannot keep
describing a protocol that moved.

What a person still has to do, for each upgrade: build the new shapes on testnet with
`generate/build.mjs`, capture them, and re-record the run. Capturing writes a new corpus digest,
which changes the result hash, which means the ledger record has to be written again; the
contract refuses to overwrite a run id, so a new digest gets a new id and the old record stays
where it is as the history of what was measured before. `CONTRIBUTING.md` has the order of those
steps.

Two things about this kit's own continuity should be said rather than implied. It is not
published to a package registry, so there is no version to depend on and no release cadence to
rely on; a consumer pins a commit. And the ledger record has a shelf life nobody is renewing,
which `corpus/limits.json` records under `attestation-expires`.

## Requirements

Node 20 or newer. Regenerating the corpus also needs the Stellar CLI, version 30 or newer, on
`PATH`.

## Licence

Apache License 2.0. The corpus, the generated fixtures and the findings carry the same terms as
the code. Copy it, change it, build on it, sell it. Two things the licence asks in return, and
they are in `NOTICE`: keep the attribution notices, which section 4(d) makes a condition of
redistribution, and pick your own name, because section 6 grants no rights to the name
Readback or to the project's marks.

## Provenance

This section exists because a project that asks to be trusted about its figures should be
checkable about its own history too.

Everything here was written between 2026-12-13 and now, in the open, on
`github.com/DevofNemo/readback`. The commit history is the record: every figure on the site
arrived in a commit that says what changed and why, each one built and checked by the workflow
in `.github/workflows/check.yml`, whose runs are public under the repository's Actions tab.
Nothing was backdated and nothing was imported from earlier work.

The strongest piece of that record is not on GitHub. The run this site publishes is recorded
on the Stellar testnet, in a contract nobody here controls the clock of:

| | |
|---|---|
| Contract | `CD2JEREWXPUMFY47U6A5RJ3PW7GZCNSKW222BHB7ZCFDF4TL3FZSC5GN` |
| Network | testnet |
| Transaction | `2fdef0c687e582dc6825f4338fd0c178be0f2b06bcad85b490e79a654ed082d6` |
| Ledger | 6373545, closed 2026-12-21T22:16:22Z |
| Result hash | `68e17928cf384920b1c6c25646d7815c9fe5d25c903d66984807bc74ff5cc097` |
| Contract code | `1e3f13dea29886cc1164f76e5310be5f1186e9f3fa2d64ddd94146c7b9ff5be6`, 6404 bytes |

The contract's source is in `contract/`, and the record above rests on one thing it does:
a run id can be recorded once and never overwritten. That was published for a while as a
promise about code nobody could read, which is not a claim anyone can check. Three links hold
it together now, and `npm run check:contract` walks all three. The code the network serves
for that address hashes to the figure in the table. The source in `contract/` rebuilds to
those same bytes, so the code on the ledger is the code you can read. And the contract's own
tests, `npm run test:contract`, record a run id and then try to record it again, which fails.


That ledger close is a timestamp issued by the network, not by this project. It cannot be
moved, and the record cannot be overwritten, because the contract refuses to write twice under
one run id. Anybody can read it back with `npm run verify`, with no account and no key.

What that establishes, and what it does not. It establishes WHEN: a hash of these figures
existed at that close, and `npm run verify` recomputes the hash from the figures in the document
rather than reading the hash the document declares, so a figure edited afterwards no longer
matches. It does not establish WHO. The contract takes a write from any account, without
authorization of any kind, so the record proves that somebody recorded this hash and not that
this project did. The only thing tying the record to an author is the transaction named in
`corpus/attestation.json`, which is a file in this repository: exactly the thing the record is
supposed to let you check without trusting. An earlier version of this section claimed the
question "who measured this" had an answer that did not depend on anybody's word. That was
wrong, and it is recorded as a limit rather than quietly dropped.

The run id is also derived from public inputs, so anyone who can compute it before a release
does can record something else under it first and deny this project the key. That is cheap to
do and permanent, and the recovery is to change an adapter byte and record a new run id.

If you find this work republished without the notices in `NOTICE`, or under the name Readback
by someone else, the record above says only that this hash was recorded at that close: a copier
inherits `corpus/attestation.json` and `npm run verify` passes in the copy too.
