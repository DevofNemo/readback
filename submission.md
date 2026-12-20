# Readback

## The problem

Indexers, wallet backends, accounting systems and block explorers all answer questions about the Stellar ledger. Most of them are tested against the transactions they expect.

The failure worth catching is not the crash. It is the confident wrong number. Software that raises an error tells somebody. Software that reports a balance short by the amount of a fee, or an asset conflated with a different asset of the same code, tells nobody, and the error travels downstream into balances, reports and reconciliations.

Nothing existed to measure that. A reader could pass every test it had and still misread a muxed account, a sponsored reserve, a clawback, or an amount that only the meta carries.

## How it works

Readback is a conformance test kit. It holds 54 rare but entirely valid transaction shapes, each captured from the real network, each carrying one question and the canonical answer to it, derived from the canonical decoder rather than from another library.

A reader is pointed at the corpus and asked each question. Its reply is graded into one of five verdicts: handled, wrong, crashed, not covered, or unmeasured. Adapter faults are counted apart, so a broken harness can never be reported as a defect in the software under test.

The distinction that matters is between "this reader answered wrongly" and "this reader does not claim to answer". The second is not a defect, and a kit that conflates them floods maintainers with noise.

## What this run found

54 shapes put to 6 readers: go-sdk, horizon, ingest-sdk, js-sdk, rust-xdr and wallet-backend. 324 cells, 126 answers agreed with the ledger, 1 did not, 0 crashed, 197 are not covered by the reader in question.

Five findings were raised during development. Four were withdrawn after checking every endpoint the subject's own model offers: Horizon served on `/effects` what the adapter had claimed was missing because it read only `/operations`. The withdrawal record is kept in the repository with the disproving transaction hash for each. One finding is open, and the published page counts it as not yet reported, because the project promises a report before publication and that promise has not been kept yet.

Withdrawing four of five findings is the result, not an embarrassment hidden behind one. A tool for telling maintainers they have a bug is only useful if it is wrong less often than they are.

## Key features

**The corpus.** 54 shapes in 9 groups: identity, amounts, assets, authorization, sponsorship, transaction-level, Soroban, values hidden in the result, and compositions of several at once. 240 stored XDR blobs. Every shape carries the hash of the real transaction it came from.

**Two independent decoders.** All 240 blobs decode and re-encode byte for byte through the Rust `stellar-xdr` crate and through the Go SDK, strictly, with trailing bytes and unknown arms refused rather than skipped, and the two must agree on how many blobs there were to check.

**stellar-core's own goldens.** The golden LedgerCloseMeta data that stellar-core's `--check-lcm` mode verifies is read directly from its repository: 866 files across ten test suites, 15,306 records, every one decoding cleanly under this kit's canonical decoder. Compared by arm name, with the files no transaction corpus reaches removed from both sides, their goldens reach 277 names, this corpus reaches 230, and 211 are reached by both. 66 arm names their tests reach and this corpus does not, and 19 this corpus reaches that their goldens do not.

**Regression harness.** Two real wallet-backend defects are reproduced on the commit before their fix and shown to pass on the fix itself: `stellar/wallet-backend#716` and `#729` through shape D7, `#731` through shape G6. The same adapter is built against both revisions and fed the same bytes, so the defect is shown rather than described.

**A static linter.** A Go source checker for the pattern behind most of these defects: reading a union arm without testing its discriminant. It follows call sites and guard clauses, because most of what it first reported was correct code whose guard it could not see. 136 findings on its first run, then 130, 29, 27, 18, 10, and 11 across wallet-backend's 219 Go files at the revision this project pins. Every correction is documented with what it got wrong, including the seventh, where three of the rules turned out to be going silent on the cases they were written for.

**Coverage against the schema.** 230 of 493 ledger-reachable union arms, 101 of 115 unions, computed from the schema rather than asserted.

**A hardening guide.** Per protocol change, what the corpus covers and what it misses, generated from the manifest so the prose cannot drift from the measurement.

**On-chain attestation.** The result hash of a run is written to a contract on testnet, keyed by a run id derived from the corpus digest and the subject versions. The contract refuses to overwrite a run id it already holds, so a published figure either matches what the ledger recorded or the page says it does not. Its source is in `contract/`, it rebuilds byte for byte to the code the network serves for that address, and `npm run check:contract` checks that in one command, so the refusal is something a reader can read rather than something this page asserts.

**Every check is shown to be able to fail.** A check that has quietly stopped checking looks
exactly like a check with nothing to complain about, and two of these had in fact stopped. So
the release chain ends by planting, one at a time, the defect each of its checks exists to
catch, asserting that the check fails, putting the file back and verifying the restore. 33
guards, including one against the suite itself: it weakens a check into passing anything and
requires the suite to report its own guards asleep.

**And the checks are measured against the code they watch.** `scripts/mutate.mjs` changes one
operator or one literal in the measuring code, re-measures, and reports what nothing noticed.
Every source file in the project is either in that measurement or named on the page as
deliberately left out, with the reason: the corpus builders, because the corpus is frozen; the
public-network crosscheck, because its answer depends on somebody else's service; and the two
instruments, because a measuring tool cannot measure itself. The figures are on
[the mutation page](docs/mutation.md), generated from what the instrument wrote rather than
typed in, and dated, because that is the one measurement here the release chain does not run.

**Run it in your browser.** The live site replays the corpus in WebAssembly, grades an answer you type, and runs the linter on a Go file you drop in. Nothing is uploaded.

## Verify it without running anything

| What | Where |
| --- | --- |
| Attestation contract | `CD2JEREWXPUMFY47U6A5RJ3PW7GZCNSKW222BHB7ZCFDF4TL3FZSC5GN` on testnet |
| The run it holds | result hash `1080da5fb42f772c72c9f33d235e430133645c5105be703fe5f0c91aadf7ba8d`, ledger 6337762 |
| The code at that address | `1e3f13dea29886cc1164f76e5310be5f1186e9f3fa2d64ddd94146c7b9ff5be6`, which `contract/` rebuilds to |
| A fixture, end to end | [`d0e3338d…`](https://horizon-testnet.stellar.org/transactions/d0e3338dd5d42c4e693c6936d8c14767cb4bde9a0a79aa5813a4af9c143f389a), the CAP-40 signed-payload signer behind shape D7 |
| Another | [`95401d6b…`](https://horizon-testnet.stellar.org/transactions/95401d6ba2ed205c9f7f39c0c24b49f34d7d2baaa60b9def85d619a48a5313f6), the SAC `trust()` call behind shape G6 |

Reading the record back needs no key and no account:

```
npm run verify
```

It falls back to the public address the record was read with, so there is nothing to set
up; `READBACK_ATTEST_READER=<any G... address>` overrides it. The read is simulated rather
than submitted. Nothing is spent and nothing is signed.

## Tech stack

Node.js for the runner, report and release chain. Rust (`stellar-xdr`) and Go (`go-stellar-sdk`) for the two independent decoders, both compiled and run. Go compiled to WebAssembly for the in-browser linter. Soroban for the attestation contract. The Stellar CLI as the canonical decoder. Testnet for every fixture. The site is static, generated from the same data the measurements write, and published from the repository.

## Run it

```
git clone https://github.com/DevofNemo/readback && cd readback && npm ci
npm run list      # the 54 shapes
npm run run       # every subject over every shape
npm run report    # run, then write the page
```

Running the corpus needs no testnet account, and no network for five of the six readers. `horizon` is the exception: it asks a live Horizon, which is what makes it the one reader whose answers can change under you. Offline it reports every shape as not measured rather than guessing, so a clone with no network measures `js-sdk` alone and produces a different result hash. The fixtures are frozen, so testing a reader costs a read from disk.

`npm run run` exits 1 when a reader answers wrongly, because it is the test command and a disagreement is what it exists to report. On a fresh clone it exits 1 for a real finding, not a broken install. A fresh clone measures `horizon` and `js-sdk`, which need nothing built; the other four name the one command that builds each.

## Honesty, as a feature

Everything above is computed and republished by a release chain that runs 217 tests, both decoders, the goldens, the regressions, coverage, the manifest, the layout at three screen widths, every internal link, and every control on every published page.

The page carries what the kit does not do, as data rather than prose: shapes no subject answers, shapes captured only in part, findings not yet reported, and 11 recorded limits. Measurements carry the time they were taken, so they age visibly.

The limits say so plainly. stellar-core's goldens are its own test scenarios, not captures of the exact testnet ledgers this corpus names, so they establish that the decoder agrees with the implementation that produced them, not that these particular fixtures were verified by core. A run recorded on a ledger is a run that has not been edited, not a run that is right.
