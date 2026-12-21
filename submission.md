# Readback

A conformance test kit for software that reads the Stellar ledger.

- **Live, in your browser:** https://devofnemo.github.io/readback/
- **Repository:** https://github.com/DevofNemo/readback
- **Ninety seconds of it running:** https://youtu.be/bIZzDLyhN0o
- **The run, on testnet:** contract `CD2JEREWXPUMFY47U6A5RJ3PW7GZCNSKW222BHB7ZCFDF4TL3FZSC5GN`

Three things a judge can check in five minutes, from a clone, with no account and no key. Clone the repository linked above, then, inside it:

```
npm ci
npm run verify                  # the ledger's copy of this run's hash
node scripts/check-claims.mjs   # every published figure against the file that measured it
npm test                        # the kit's own tests
```

## The problem

Indexers, wallet backends, accounting systems and block explorers all answer questions about the Stellar ledger. Most of them are tested against the transactions they expect.

The failure worth catching is not the crash. It is the confident wrong number. Software that raises an error tells somebody. Software that reports a balance short by the amount of a fee, or an asset conflated with a different asset of the same code, tells nobody, and the error travels downstream into balances, reports and reconciliations.

A reader can pass every test it has and still misread a muxed account, a sponsored reserve, a clawback, or an amount that only the meta carries. Other projects are answering the same request; what this one brings is how it grades, what it refuses to publish, and what it records about its own failures.

## How it works

Readback holds 54 rare but entirely valid transaction shapes, each captured from the real network, each carrying one question and the canonical answer to it, derived from the canonical decoder rather than from another library. Every stored envelope is hashed and compared with the transaction it claims to come from, offline, so "captured from a real transaction" is a computation a reader can repeat rather than something this page asserts.

A reader is pointed at the corpus and asked each question. Its reply is graded into one of five verdicts: handled, wrong, crashed, not covered, or unmeasured. Adapter faults are counted apart, so a broken harness can never be reported as a defect in the software under test.

The distinction that matters is between "this reader answered wrongly" and "this reader does not claim to answer". The second is not a defect, and a kit that conflates them floods maintainers with noise.

## What it catches

Five defects somebody else confirmed, reproduced here rather than described. Each one runs against the release that carried it and against the fix, with the same bytes fed to both, so the difference between the two builds is shown and not asserted.

**Three published JavaScript SDK defects**, against four separate pinned versions: asset issuers ordered as text rather than as the network orders them, and two others. `npm run sightings` reproduces 3 of 3.

**Two real wallet-backend defects**, reproduced on the commit before their fix and shown to pass on the fix: `stellar/wallet-backend#716` and `#729` through shape D7, `#731` through shape G6. The same adapter is built against both revisions and fed the same bytes, so the defect is shown rather than described.

**A static linter** for the pattern behind most of these defects: reading a union arm without testing its discriminant. It follows call sites and guard clauses, because most of what it first reported was correct code whose guard it could not see. Against wallet-backend's 219 Go files it has been corrected eight times, and every correction is documented with what it got wrong. The eighth came from pointing it at three repositories that are not wallet-backend: all 32 findings in stellar/stellar-rpc were one idiom the check could not see, and recognising it took that repository to zero while changing nothing in the other three.

**A replay server.** `npm run serve` serves the frozen corpus over HTTP the way Horizon serves it, so you can point your own indexer at it, let it ingest, and compare your tables with what the ledger recorded.

**A documented adapter interface.** One file in `src/subjects/`, four replies, and your reader is on the matrix beside the other six. `docs/adapters.md` is the page, and it is the point of the project: the six readers here are a demonstration, not the audience.

**A composite GitHub action**, so the corpus runs in your own CI against your own baseline.

## What this run found, and what it did not

Against the six readers wired up here, on the fifty-four shapes, it found nothing wrong. That is the result and it is worth reading in full rather than past.

54 shapes put to 6 readers: go-sdk, horizon, ingest-sdk, js-sdk, rust-xdr and wallet-backend. 324 cells, 122 answers agreed with the ledger, none disagreed, none crashed, 202 are not covered by the reader in question.

That last figure is most of the matrix, and the honest thing to say about it is that 178 of those 202 cells are this kit's gap and not the reader's. The adapters were written for part of the corpus and have never put the other questions; 24 cells are a reader that genuinely has no surface for what was asked.

The agreed figure moved twice, and both moves are worth stating. It first went down, not up. An audit of all 54 shapes found that in twenty of them the key being compared was not the answer to the question printed above it: a shape that asked which transfers happened compared a count of them, one that asked who holds a reserve compared a hand-written sentence, and one that asked how much came back out of a pool compared the shares that went in. Two stored answers were false outright. Those questions now ask what they say and the answers are derived from the bytes, which meant the adapters had to be taught fields they had never extracted. Where that has been done the cell still agrees; where it has not, the cell is marked as this kit's gap rather than counted as agreement. A smaller number that measures what it claims is worth more than a larger one that does not. The run document marks the difference per cell, and the page states it under the matrix, because a sparse column under a library's name reads as a sparse library and most of these libraries can answer more than this kit asks them.

Then it went back up, by teaching the four compiled readers the fields the audit had exposed: the Go and Rust decoders now name the contract function a call invokes and list the trades that filled an offer rather than counting them, and the ingestion pipeline names both result arms of a refused trustline close, lists the transfers it derives, and splits a movement between the classic ledger and the contract world. Two of those cells went the other way. wallet-backend can say how much left a balance but keeps one book, so it cannot say which side of the seam the movement happened on, and its state change vocabulary has no reserve or sponsorship entry at all, so it cannot say whether the reserve accounting moved. Both now decline in the reader's own words instead of being counted against this kit, because a gap that belongs to the reader and a gap that belongs to the kit are different facts and the matrix should not spell them the same.

One of those extensions nearly published a defect that was not one. The Go SDK returns an asset code from a fixed-width field, so a six-character code inside a twelve-byte array arrives with six NULs attached; left on, the answer differs from every other reader's and reads as a disagreement in this one. It was caught by running the reader against the stored answer before grading anything, which is the order this kit insists on for the readers it measures and now applies to itself.

The spread: js-sdk answers 51 of 54, horizon 35, go-sdk and rust-xdr 11 each, ingest-sdk 9, wallet-backend 5.

**Five findings were raised during development, and all five were withdrawn.** Four went because Horizon served on `/effects` what the adapter had claimed was missing after reading only `/operations`. The fifth, the one that stood longest, went because the claim was about what decoding `result_xdr` costs rather than about a wrong answer: this kit's whole argument is that a reader which does not claim to answer is not a reader answering wrongly, and that cell was on the wrong side of its own rule. Each withdrawal is recorded with the transaction hash that disproved it.

Withdrawing five of five is the result, not an embarrassment hidden behind one. A tool for telling maintainers they have a bug is only useful if it is wrong less often than they are, and the honest reading of this run is that fifty-four shapes put to six readers have not yet found a case where one of them answers wrongly.

So the report order has been reversed, and enforced rather than promised: a cell graded wrong now has to name a finding whose disclosure status is something other than "not reported", and the page refuses to be built if it does not. The next finding this kit raises cannot reach a web page ahead of the people who maintain the software it names.

## The corpus and what backs it

**54 shapes in 9 groups:** identity, amounts, assets, authorization, sponsorship, transaction-level, Soroban, values hidden in the result, and compositions of several at once. 240 stored XDR blobs. 60 transactions, every one of them hashed against the envelope stored under it.

**Two independent decoders.** All 240 blobs decode and re-encode byte for byte through the Rust `stellar-xdr` crate and through the Go SDK, strictly, with trailing bytes and unknown arms refused rather than skipped, and the two must agree on how many blobs there were to check.

**stellar-core's own goldens.** The golden LedgerCloseMeta data that stellar-core's `--check-lcm` mode verifies is read directly from its repository: 866 files across ten test suites, 15,306 records, every one decoding cleanly under this kit's canonical decoder. Compared by arm name, their goldens reach 277 names, this corpus reaches 230, and 211 are reached by both. 66 arm names their tests reach and this corpus does not.

**Coverage against the schema.** 230 of 493 ledger-reachable union arms, 101 of 115 unions, computed from the schema rather than asserted.

**A hardening guide**, per protocol change, generated from the manifest so the prose cannot drift from the measurement. It is written to be published on developers.stellar.org and has not been reviewed by anyone who maintains the implementation, which is the gate it has to pass and has not passed: `npm run hardening -- --export` refuses while that is true.

**On-chain attestation.** The result hash of a run is written to a contract on testnet, keyed by a run id derived from the corpus digest and the subject versions. The contract refuses to overwrite a run id it already holds. Its source is in `contract/`, it rebuilds byte for byte to the code the network serves for that address, and `npm run check:contract` checks that in one command.

## How the kit is checked on itself

**Every check is shown to be able to fail.** A check that has quietly stopped checking looks exactly like a check with nothing to complain about, and two of these had in fact stopped. So the release chain ends by planting, one at a time, the defect each of its checks exists to catch, asserting the check fails, putting the file back and verifying the restore. One of those guards is aimed at the suite itself: it weakens a check into passing anything and requires the suite to report its own guards asleep.

**And the checks are measured against the code they watch.** `scripts/mutate.mjs` changes one operator or one literal in the measuring code, re-measures, and reports what nothing noticed. Every source file is either in that measurement or named on the page as deliberately left out, with the reason. The figures are on the mutation page, generated from what the instrument wrote rather than typed in, and dated, because it is the one measurement the release chain does not run.

**And what no process reaches is counted.** The release chain runs under coverage and reports every line nothing executed, by area, on its own page, with the figure stated as what it is: not a score.

## Verify it without running anything

| What | Where |
| --- | --- |
| Attestation contract | `CD2JEREWXPUMFY47U6A5RJ3PW7GZCNSKW222BHB7ZCFDF4TL3FZSC5GN` on testnet |
| The code at that address | `1e3f13dea29886cc1164f76e5310be5f1186e9f3fa2d64ddd94146c7b9ff5be6`, which `contract/` rebuilds to |

And two fixtures end to end, each one a transaction on testnet that anyone can open:

- The CAP-40 signed-payload signer behind shape D7: https://horizon-testnet.stellar.org/transactions/d0e3338dd5d42c4e693c6936d8c14767cb4bde9a0a79aa5813a4af9c143f389a
- The SAC `trust()` call behind shape G6: https://horizon-testnet.stellar.org/transactions/95401d6ba2ed205c9f7f39c0c24b49f34d7d2baaa60b9def85d619a48a5313f6

Reading the record back needs no key and no account: `npm run verify`. It falls back to a public address, the read is simulated rather than submitted, nothing is spent and nothing is signed. On a fresh clone that command checks the published run; once you have made a run of your own it checks that instead, which will have a different run id if you have not built all six readers.

## Tech stack

Node.js for the runner, report and release chain. Rust (`stellar-xdr`) and Go (`go-stellar-sdk`) for the two independent decoders, both compiled and run. Go compiled to WebAssembly for the in-browser linter. Soroban for the attestation contract. The Stellar CLI as the canonical decoder. Testnet for every fixture. The site is static, generated from the same data the measurements write, and published from the repository.

## Run it

Clone the repository, then, inside it:

```
npm ci
npm run list      # the 54 shapes
npm run run       # every subject over every shape
npm run report    # run, then write the page
```

Running the corpus needs no testnet account, and no network for five of the six readers. `horizon` is the exception: it asks a live Horizon, which is what makes it the one reader whose answers can change under you. Offline it reports every shape as not measured rather than guessing, so a clone with no network measures `js-sdk` alone and produces a different result hash. The fixtures are frozen, so testing a reader costs a read from disk.

A fresh clone measures `horizon` and `js-sdk`, which need nothing built; the other four name the one command that builds each.

## Honesty, as a feature

Everything above is computed and republished by a release chain that runs 222 tests, both decoders, the goldens, the regressions, coverage, the manifest, the layout at three screen widths, every internal link, and every control on every published page.

The page carries what the kit does not do, as data rather than prose: shapes no subject answers, shapes captured only in part, and 15 recorded limits, including the plainest one, that this kit has not yet found a defect in any of the six readers it measures. Measurements carry the time they were taken, so they age visibly.

The limits say so plainly. stellar-core's goldens are its own test scenarios, not captures of the exact testnet ledgers this corpus names, so they establish that the decoder agrees with the implementation that produced them, not that these particular fixtures were verified by core. A run recorded on a ledger is a run that has not been edited, not a run that is right.

The repository was opened on 13 December 2026 and nothing in its history is backdated or relabelled; `git log` is the record.
