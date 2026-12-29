# Readback

A conformance test kit for software that reads the Stellar ledger.

Wallets, indexers and explorers can misread the ledger without anyone noticing. A crash gets
reported. A balance that is wrong by one fee does not. Readback tests for the second kind of failure.
It holds 54 unusual but valid transactions, called shapes. Each comes with one question, such as "how
much did this account merge move?", and an answer derived from the recorded bytes.

It is for teams that maintain an SDK, an indexer, a wallet backend or an explorer on Stellar. You
write one adapter file and get a verdict for every shape. A GitHub action can then fail your build
when an answer you used to get right changes.

[Latest report](https://devofnemo.github.io/readback/) &middot;
[Try it in the browser](https://devofnemo.github.io/readback/try.html) &middot;
[Measure your own reader](docs/adapters.md) &middot;
[Hardening guide](docs/hardening.md) &middot;
[Every shape](docs/corpus.md) &middot;
[Known limits](corpus/limits.json) &middot;
[Video](https://devofnemo.github.io/readback/film.mp4)

## How to run

Needs Node 22.12 or newer, git and a network connection. No account, no key, no environment
variables.

```
git clone https://github.com/DevofNemo/readback && cd readback && npm ci && npm run run
```

That puts all 54 shapes to `horizon` and `js-sdk`, which need nothing built. The last lines should say
`handled 100`, `wrong 0`, `crashed 0` and `not covered 8`. The other four readers are listed as
skipped, each with the command that builds it.

Then, if you like:

```
npm run verify                   # this run's hash, read back from the Stellar testnet
npm run report                   # run again and write out/index.html
npm run list                     # each shape, by id and name
npm run serve                    # replay the corpus over HTTP for your own indexer
```

## Results

The published run puts 54 shapes to 6 readers, which makes a table of 324 cells. 143 answers agreed
with the ledger. No graded answer was wrong and none crashed. 181 are not covered.

| reader | what it is | shapes answered |
| --- | --- | --- |
| `js-sdk` | `@stellar/stellar-sdk`, decoding the stored XDR | 54 |
| `horizon` | the Horizon REST API, asked live | 46 |
| `go-sdk` | `github.com/stellar/go-stellar-sdk`, decoding the stored XDR | 11 |
| `rust-xdr` | the `stellar-xdr` crate, decoding the stored XDR | 11 |
| `wallet-backend` | the Go packages of `stellar/wallet-backend` that turn a transaction into its records | 11 |
| `ingest-sdk` | `go-stellar-sdk/ingest`, the layer indexers are built on | 10 |

Of the 181 empty cells, 171 are questions our adapters do not ask yet. In 6 the reader serves the
answer only as raw XDR. In 4 the reader has nothing that answers. So a short column does not mean a
weak library.

`rust-xdr` is the same crate that produces the expected answers. Its column shows that the bridge to
it works, and nothing more.

**Known defects it reproduces.** Five, all found and fixed by other people. Each is run on the version
that had it and on the version that fixed it, with the same input.

- Three in the JavaScript SDK, by `npm run sightings`:
  [#1766](https://github.com/stellar/js-stellar-sdk/issues/1766) (assets and map keys in the wrong
  order), [#1785](https://github.com/stellar/js-stellar-sdk/issues/1785) (invalid muxed ids accepted)
  and [#1789](https://github.com/stellar/js-stellar-sdk/issues/1789) (map entries dropped). These use
  small API inputs and not shapes from the corpus.
- Two in wallet-backend, by `npm run regression -- --all`: a signed-payload signer that could not be
  stored (`#729`, and that half of `#716`), and a trustline created by a contract that left no record
  (`#731`).

**One open disagreement, not graded.** After the sponsorship of a data entry is revoked (shape E2),
Horizon's effect names the sponsor as the account. The ledger and Horizon's own operation record name
the owner. It is written up in `sightings/F-006-report.md` and has not been filed with the maintainers
yet.

**Five earlier findings were withdrawn.** `corpus/withdrawn.json` says what each one claimed and what
the measurement showed.

## What is not finished

- Seven shapes are captured only in part: B4, E1, F2, F5, G1, G3 and G5. [The corpus
  page](docs/corpus.md) says what is missing in each.
- The hardening guide has not been reviewed by a Stellar engineer.
- The replay server serves transactions and ledgers only: no operations, effects or `getLedgers`.
- The corpus comes from testnet, which is reset from time to time. The generator needs testnet too.
- There is no tagged release and no package. The name `readback` on npm belongs to an unrelated
  project, so do not run `npx readback`.
- The ledger record expires about June 2027 unless somebody extends it.

The full list is in [corpus/limits.json](corpus/limits.json) and on the report page.

## What a verdict means

| verdict | meaning |
| --- | --- |
| `handled` | the answer matches the ledger |
| `wrong` | the reader answered, the answer disagrees, and nothing says so |
| `crashed` | the reader raised an error, which at least its operator sees |
| `not covered` | there is nothing to grade: the reader has no answer to give, or our adapter does not ask |
| `unmeasured` | the question could not be put, for example because the network was down |

A field that is missing from a record where it belongs counts as `wrong`, because the omission is
silent. If the software has no endpoint for the question, the cell is `not covered`.

`npm run run` exits 1 when a reader answers a shape wrongly, so CI and a pre-commit hook can use it.
On a fresh clone it exits 0, because no graded answer is wrong. `npm run report` writes the page and
exits 0. It stops when one of the six published readers has a wrong answer that no disclosed
finding covers. For your own reader it writes a local report instead, marked as not for publication. Exit 2 is
reserved for the tool itself failing: a bad argument, a missing fixture, an adapter that does not
load. A reader that cannot be reached is `unmeasured` and does not change the exit code.

## The corpus

54 shapes in nine groups. Every transaction was built for this project and accepted into a testnet
ledger. Some of them failed there on purpose.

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

Three examples:

- **H1.** An account merge moves a whole balance, and the operation names no amount. The amount is in
  the transaction result. Software that reads the operation alone reports the transfer as zero.
- **C3.** Two assets with the same four-character code and different issuers, in one transaction.
  Software that keys on the code alone merges them, and can credit someone with the wrong money.
- **B5.** One hundred valid payments whose total passes the signed 64-bit limit. No balance can pass
  it, but nothing stores a transaction's total, so nothing checks that.

Each shape cites what it rests on: a CAP, a SEP, the Stellar Asset Contract, Soroban, or `core` for
older behaviour. Some `core` shapes do have a CAP: strict send is CAP-24 and bump sequence is CAP-1.

By decoded type, the corpus reaches 177 of 493 ledger-reachable union arms in the XDR schema. [The
coverage page](docs/coverage.md) lists what it does not reach, and [the candidates
page](docs/candidates.md) lists the shapes to add next.

## Where the expected answers come from

From the `stellar-xdr` Rust crate, run through the Stellar CLI, and never from the library being
tested. The network runs stellar-core, which is C++. Both are generated from the same schema files, so
three checks stand between that decoder and a wrong answer:

- Every stored answer is derived again from its own bytes: `npm run check:truth`.
- All 240 blobs decode and re-encode byte for byte through the Rust crate and through the Go SDK:
  `npm run check:roundtrip`.
- stellar-core's own test data decodes under it: 866 files across ten test suites, 15,306
  LedgerCloseMeta records. That checks the decoder. It does not mean stellar-core verified this
  corpus. `npm run check:goldens` needs a stellar-core checkout:

```
git clone --depth 1 https://github.com/stellar/stellar-core /tmp/stellar-core
READBACK_CORE_GOLDENS=/tmp/stellar-core/test-lcm-current npm run check:goldens
```

The envelope of all 60 transactions is hashed offline and compared with the transaction it names:
`npm run check:hashes`. The transaction hash does not cover the result or the signatures. For those,
the corpus digest shows only that they have not changed since the run was recorded.

## Measuring your own reader

A reader is one file in `src/subjects/`, or a separate program in any language that reads one JSON
request and prints one JSON reply. [The adapter page](docs/adapters.md) has the details.

| reply | what it means | how it is graded |
| --- | --- | --- |
| `{ value: { ... } }` | your reader answered | handled, or wrong if it disagrees with the ledger |
| `{ absent: 'reason' }` | your reader serves this record, the field belongs in it, and it is not there | **wrong** |
| `{ elsewhere: 'reason' }` | the answer is served, in a form that has to be decoded | not covered |
| `{ unsupported: 'reason' }` | your reader has nothing that answers this | not covered |
| `{ unasked: 'reason' }` | your adapter does not ask this yet | not covered, and counted as the adapter's gap |
| `{ unmeasured: 'reason' }` | the question could not be put | unmeasured |

An adapter that throws is graded as a crash.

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
    return { unasked: 'no adapter written for this shape' };
  },
};
```

Answer with the keys in the shape's `primary` field, and give amounts as strings. While you are
working, use `node src/cli.mjs run --subject my-indexer --json`, which prints the expected and the
actual answer. An adapter has two minutes for one shape, after which the cell is unmeasured.

To keep a reader from getting worse, record a baseline and check against it:

```
node scripts/baseline.mjs write --subject my-indexer --file my-baseline.json
node scripts/baseline.mjs check --subject my-indexer --file my-baseline.json
```

The check fails when a cell that agreed with the ledger stops agreeing. Losing coverage is reported,
and fails only with `--strict`. `action.yml` runs the same check in a GitHub workflow. This repository
runs that action on itself on every push.

### Replaying the corpus into your indexer

`npm run serve` serves the corpus over HTTP the way Horizon serves transactions and ledgers. Point your
indexer at it, let it ingest, and compare your tables with `docs/truth.json`. It suits only software
that reads transactions from Horizon. An indexer that uses captive core, `getLedgers` or a Galexie data
lake cannot use it, and that includes wallet-backend.

## The linter

`linter/` reads Go source and looks for the three mistakes the request names: trusting unvalidated
fields, missing depth limits on recursive structures, and taking participants from the envelope. It
needs Go to build, and does not need your code to compile.

```
npm run build:lint
linter/readback-lint ./path/to/your/indexer
linter/readback-lint --sarif ./path/to/your/indexer > readback.sarif
npm run lint:checks            # what each check sees, and what it cannot
```

It exits 0 when it found nothing, 1 when it found something and 2 when it could not run. The same
checks run in the browser on the try page, where your file never leaves the machine.

A finding is a place to look at, not a defect. Some findings are correct code whose guard the linter
cannot see. The request asks for a clean run on wallet-backend, and this is not one. What it reports
there, and on three other repositories, is in [linter/MEASURED.md](linter/MEASURED.md).

## On the ledger

The result hash of the published run is written to a contract on testnet. The contract refuses to
overwrite a run id it already holds.

| What | Where |
| --- | --- |
| The attestation contract | `CD2JEREWXPUMFY47U6A5RJ3PW7GZCNSKW222BHB7ZCFDF4TL3FZSC5GN` on testnet |
| The run it holds | result hash `3b3d0da3cdcc44a9b3821480e1aae5bad72bb4f990482c1ad355ed2b67508a7c`, written at ledger 6508123, 2026-12-29T17:11:16Z |
| The code at that address | `1e3f13dea29886cc1164f76e5310be5f1186e9f3fa2d64ddd94146c7b9ff5be6`, which [`contract/`](contract/src/lib.rs) rebuilds to, byte for byte |
| A fixture, end to end | [`d0e3338d…`](https://horizon-testnet.stellar.org/transactions/d0e3338dd5d42c4e693c6936d8c14767cb4bde9a0a79aa5813a4af9c143f389a), the signed-payload signer behind shape D7 |
| Another | [`95401d6b…`](https://horizon-testnet.stellar.org/transactions/95401d6ba2ed205c9f7f39c0c24b49f34d7d2baaa60b9def85d619a48a5313f6), the contract `trust()` call behind shape G6 |

```
npm run verify                                    # read the record back; no key, no cost
node generate/attest.mjs --verify docs/result.json  # the same, always for the published run
npm run check:contract                            # rebuild the contract and compare the code
```

`npm run verify` checks `out/result.json` when there is one, and the published run otherwise. After
`npm run report` on a clone with two readers, that is a different run, which the contract does not
hold, so the command says "not attested". Use the second command to check the published run.

**What the record shows.** These figures existed when that ledger closed, and have not been edited
since. **What it does not show.** That the figures are right, or who wrote them: the contract accepts a
write from anyone. The run id is computed from the corpus, the network, the reader versions and a
digest of the adapter and reader sources. It covers sources, not the compiled binaries.

A testnet reset would remove the record and the transactions. The stored bytes and every offline check
would still work. The signed transaction that wrote the record is kept in
`corpus/attestation-evidence.json`, so what it says can still be checked. That does not prove when it
was written.

## On the public network

The corpus is from testnet. `npm run crosscheck` asks whether the mechanisms behind three withdrawn
findings also occur in ordinary public traffic:

| case | finding | occurs on the public network | why the finding was withdrawn |
| --- | --- | --- | --- |
| `H1` | `F-001` | yes | Horizon serves the amount in `/effects` |
| `H6` | `F-003` | yes | Horizon serves the balance id in `/effects` |
| `D5` | `F-005` | yes | the answer is in `result_xdr`, and decoding it is not a defect |

On 22 December the two networks were running different builds of Horizon. `npm run crosscheck` gives
today's answer.

## Other answers to the same request

The Stellar Community Fund published a [request for a coverage audit tool and an indexer hardening
guide](https://stellar.gitbook.io/scf-handbook/scf-awards/build-award/rfp-track), and several projects
answer it. [xdrcheck](https://github.com/tolgayayci/xdrcheck),
[istravex](https://github.com/hackcat29/istravex) and
[shapecov](https://github.com/ABS-gmbh/shapecov) all have larger collections than this one, by what
their own pages said in November and December 2026.

What Readback puts its effort into: it keeps "this reader cannot answer" apart from "our kit has not
asked"; it refuses to publish a cell graded wrong until the finding has been disclosed; the result
hash of its run is on testnet for anyone to read back; and the findings it withdrew stay listed.

## Checks on the kit itself

- **Can each check fail?** `scripts/check-guards.mjs` plants a defect for most of the checks below, and
  requires the check to fail on it.
- **Would the suite notice a change?** `scripts/mutate.mjs` changes the measuring code one operator at a
  time. On 29 December the last stage of this instrument was found to count every survivor as caught.
  It has been repaired, and [the mutation
  page](https://devofnemo.github.io/readback/mutation.html) says what the older figures are worth.
- **What does nothing run?** [The cold page](https://devofnemo.github.io/readback/cold.html) counts code
  that no step of the release chain reached when it was last measured.
- **Do the published figures match the files behind them?** The figures listed by
  `node scripts/check-claims.mjs --verbose` are read back out of the files that produced them, and one
  that no longer agrees stops the chain. The rest are not checked.

CI runs the tests, the corpus checks, all six readers and the page checks on every push. A weekly run
repeats the live checks. GitHub stops weekly runs after 60 days without activity in the repository.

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
node scripts/check-goldens.mjs     stellar-core's own goldens decode
node scripts/check-claims.mjs      published figures against the files that measure them
node scripts/check-attestation.mjs the ledger record still names this run
node generate/attest.mjs --verify  the ledger still holds the hash this run produces
node scripts/check-contract.mjs    the contract on the ledger is the source published here
node sightings/run.mjs             the published defects still reproduce
node crosscheck/run.mjs            the mechanisms still occur on the public network
node scripts/coverage.mjs          what the corpus reaches of the XDR definitions
node scripts/manifest.mjs          the per-change manifest, and the corpus agrees with it
node scripts/hardening-check.mjs   the guide agrees with the manifest
node scripts/protocol-diff.mjs     the pinned schema matches the release
node src/cli.mjs report            the run, and the pages it writes
node scripts/build-docs.mjs        the published pages
node scripts/check-preview.mjs     every page points at a link-preview card that is there
node scripts/check-layout.mjs      links, anchors, duplicate ids, nothing scrolls sideways
node scripts/check-browser.mjs     the page's own run agrees with the recorded one
node scripts/check-interactions.mjs the controls on the report and the try page do what they say
node scripts/check-built.mjs       the published pages are what the sources produce
node scripts/check-guards.mjs      the planted defects, each of which has to be caught
```

`npm run release` runs all of it and stops at the first tool that is missing, Go first. It needs:

| for | you need |
| --- | --- |
| the linter's tests | Go |
| the contract's tests, and rebuilding the contract | Rust 1.97.0 with the `wasm32v1-none` target |
| deriving the answers, coverage, the goldens, the cross-check, the contract check | the Stellar CLI, version 30 or newer |
| the round trip | the Go and Rust readers, by `npm run build:readers` |
| the full run | also wallet-backend, by `npm run build:wallet-backend` |
| the goldens | a stellar-core checkout, named in `READBACK_CORE_GOLDENS` |
| the layout, browser and interaction checks | Playwright |

## Settings

None is needed for the demo. These are the `READBACK_*` variables somebody running the kit might set.

| variable | what it does |
| --- | --- |
| `READBACK_HORIZON` | where the `horizon` reader asks. `http://127.0.0.1:9` gives a run that cannot touch the network |
| `READBACK_ANSWER_TIMEOUT_MS` | how long a reader has for one shape. Default 120000; `0` removes the limit |
| `READBACK_CORE_GOLDENS` | the `test-lcm-current` directory of a stellar-core checkout |
| `READBACK_ATTEST_READER` | any `G…` address to read the ledger record with. Reading is free and needs no key |
| `READBACK_ATTEST_SOURCE` | the name of a key in the Stellar CLI's own store, to write a new record. Never put a key in this repository |
| `READBACK_NETWORK` | `testnet`, or a network name configured in your Stellar CLI together with `READBACK_ATTEST_CONTRACT` |
| `READBACK_BASE_URL` | the site's address, for the published-page checks |
| `READBACK_REQUIRE_BROWSER` | `1` makes the browser checks fail when Playwright is missing |
| `READBACK_REQUIRE_BUILD` | `1` makes the tests fail when a reader is not built |

## Rebuilding the corpus

```
node generate/build.mjs B2        build one shape on testnet
node generate/build.mjs --all     build all fifty-four
node generate/capture.mjs         fetch the transactions again and derive the answers again
```

A build that fails the shape's own check writes no fixture. Building needs testnet, friendbot and the
Stellar CLI. `capture.mjs` works only within about seven days of the transactions being built, because
that is how long the RPC service keeps their meta. A new corpus gets a new digest, so the run has to
be recorded on the ledger again.

When the protocol changes, `npm run protocol -- --from vA --to vB` lists the union arms that appeared
or disappeared, and `npm run coverage` shows which of them the corpus reaches. Somebody still has to
build the new shapes. [CONTRIBUTING.md](CONTRIBUTING.md) has the steps.

## Layout

```
corpus/                 the shapes, the frozen fixtures, the checks and the records
src/canonical.mjs       the canonical decoder, the only source of expected answers
src/verdict.mjs         the verdict model
src/runner.mjs          loads the corpus, runs the readers, grades the replies
src/subjects/           one file for each piece of software under test
src/subjects/template.mjs.example  a starting point for your own adapter
readers/, adapters/     readers built as separate programs
sightings/              published defects, checked against the builds they were in
generate/               builds and captures the corpus, and records a run on the ledger
contract/               the attestation contract, with its tests
linter/                 the Go linter
crosscheck/             the public-network cases
scripts/, test/         the checks and the tests
docs/                   the published site
```

## Reporting what you find

If a run turns up a defect in software you do not own, report it to its maintainers before you publish
it. [SECURITY.md](SECURITY.md) says what a report needs, and what to do when something looks
exploitable.

## Licence

Apache License 2.0, for the code, the corpus and the findings. Keep the notices in `NOTICE` when you
redistribute, and give your version its own name: the licence grants no rights to the name Readback or
to the project's marks.

"Stellar" is a trademark of the Stellar Development Foundation. All rights reserved. This is
independent software, not affiliated with, sponsored or endorsed by the Stellar Development
Foundation. Horizon and the other products are named here only to say what was measured.

## Provenance

The commits date from 13 December 2026. The repository has been public since 15 December, and pushes
since then run the workflow in `.github/workflows/check.yml`. Submissions to the hackathon it was
entered in opened on 14 December at 16:00 UTC. 41 commits are earlier than that, and
`git log --before=2026-12-14T16:00:00Z` lists them.

| | |
|---|---|
| Contract | `CD2JEREWXPUMFY47U6A5RJ3PW7GZCNSKW222BHB7ZCFDF4TL3FZSC5GN` |
| Network | testnet |
| Transaction | `100302dc7d42a94834763003b97821f3f560702baa85c6f7c80a378ccbab7a8d` |
| Ledger | 6508123, closed 2026-12-29T17:11:16Z |
| Result hash | `3b3d0da3cdcc44a9b3821480e1aae5bad72bb4f990482c1ad355ed2b67508a7c` |
| Contract code | `1e3f13dea29886cc1164f76e5310be5f1186e9f3fa2d64ddd94146c7b9ff5be6`, 6404 bytes |

The time of that ledger was set by the network, not by this project. The record cannot be overwritten
for as long as this testnet lasts. A reset clears it, and the deployer could then create the same
address again.
