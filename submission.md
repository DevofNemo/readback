# Readback

Wallets, indexers and explorers can misread the Stellar ledger without anyone noticing. A crash gets reported. A balance that is wrong by one fee does not.

Readback is a test kit for that second kind of failure. It holds 54 unusual but valid transactions, which we call shapes. This project built each one on Stellar's testnet and read it back from the network. Each comes with a question, such as "how much did this account merge move?", and an answer derived from the recorded bytes. You connect your software with one adapter file, and every answer is graded.

- **Try it in your browser:** https://devofnemo.github.io/readback/try.html
- **Site:** https://devofnemo.github.io/readback/
- **Two minute video:** https://devofnemo.github.io/readback/film.mp4
- **Repository:** https://github.com/DevofNemo/readback
- **The run, on testnet:** contract `CD2JEREWXPUMFY47U6A5RJ3PW7GZCNSKW222BHB7ZCFDF4TL3FZSC5GN`

## Run it

Node 22.12 or newer, git and a network connection. No account, no key, no environment variables.

```
git clone https://github.com/DevofNemo/readback && cd readback && npm ci && npm run run
```

This puts all 54 shapes to Horizon and to the JavaScript SDK. The last lines should say `handled 100`, `wrong 0`, `crashed 0` and `not covered 8`. The other four readers need a build, and the output names the command for each.

## Who it is for

Teams that maintain an SDK, indexer, wallet backend or explorer on Stellar. They already test against the transactions they expect. This kit gives them the ones they do not:

- an account merge, whose amount is not in the operation;
- a signer that is not an account;
- two assets with the same code;
- a trustline created by a contract, with no operation that says so.

You write an adapter, start with one shape, and get a verdict. If you do not want to install anything, paste one answer into the try page and it is graded there. The GitHub action can repeat the run on every pull request and fail the build when an answer you used to get right changes.

The need is not our idea. The Stellar Community Fund published a [request for a kit like this](https://stellar.gitbook.io/scf-handbook/scf-awards/build-award/rfp-track), and several other projects answer it, some with larger collections. The README names three of them.

## What works today

**The run.** 54 shapes put to 6 readers make 324 cells. 143 answers agreed with the ledger, no graded answer was wrong and none crashed. 181 are not covered. By reader: js-sdk answers 54 of 54, horizon 46, go-sdk and rust-xdr 11 each, wallet-backend 11, ingest-sdk 10.

**It catches real defects.** Five defects that other people found and fixed are reproduced here, on the version that had each one and on the version that fixed it, with the same input:

- three in the published JavaScript SDK: assets in the wrong order, invalid muxed ids accepted, and map entries dropped without an error (`npm run sightings`);
- two in wallet-backend: a signed-payload signer that could not be stored, and a trustline created by a contract that left no record (`npm run regression -- --all`).

**Other parts that work:**

- a linter for Go indexers that looks for three common mistakes, on the command line and in the browser;
- a server that replays the corpus over HTTP for software that reads transactions from Horizon;
- a hardening guide that ties each mistake to a transaction you can run, with a table of what stellar-core checks and a checklist.

## What is new in it

Test collections for the ledger exist. This one adds four things:

1. **It says whose gap an empty cell is.** Of the 181 empty cells, 171 are questions our own adapters do not ask yet. In 6 the reader serves the answer only as raw XDR, and in 4 it has nothing that answers. Without that line, an empty cell reads as a fault in somebody's library.
2. **It reports before it grades.** The kit refuses to publish a cell graded wrong until its finding has been disclosed to the maintainers.
3. **It keeps its own mistakes.** We raised five findings against Horizon and withdrew all five. In three, Horizon served the value on an endpoint we had not read. One had never been measured. The fifth treated the cost of decoding an answer as a wrong answer. Each is listed with the transaction behind it.
4. **Its result can be checked without trusting us.** The hash of the run is in a contract on testnet, and anyone can read it back with no key.

**One disagreement is known and not graded.** After the sponsorship of a data entry is revoked (shape E2), Horizon's effect names the sponsor as the account, while the ledger and Horizon's own operation record name the owner. It is written up in `sightings/F-006-report.md` and has not been filed with the maintainers yet, so it is not counted above.

## Evidence

**The corpus.** 54 shapes in 9 groups, from 60 transactions. Every envelope is hashed offline and compared with the transaction it claims to come from. Two you can open now:

- the signed-payload signer behind shape D7: https://horizon-testnet.stellar.org/transactions/d0e3338dd5d42c4e693c6936d8c14767cb4bde9a0a79aa5813a4af9c143f389a
- the contract `trust()` call behind shape G6: https://horizon-testnet.stellar.org/transactions/95401d6ba2ed205c9f7f39c0c24b49f34d7d2baaa60b9def85d619a48a5313f6

**The answers.** They come from Stellar's `stellar-xdr` crate, never from the library being tested. All 240 blobs also decode and re-encode byte for byte through the Go SDK. The same decoder reads stellar-core's own test data: 866 files, 15,306 records, none failing.

**The reach.** Counted by decoded type, the corpus reaches 177 of 493 ledger-reachable union arms. The coverage page lists the rest.

**The record on the ledger.** `npm run verify` recomputes the hash of the published run and compares it with the one in the contract. The run id is derived from the corpus, the network, the reader versions and a digest of the adapter and reader sources, and the contract refuses to overwrite a run id it holds. The code at that address is `1e3f13dea29886cc1164f76e5310be5f1186e9f3fa2d64ddd94146c7b9ff5be6`, and the source in `contract/` rebuilds to the same bytes.

## How it is built

Node.js runs the kit, with one dependency, the Stellar SDK. Three readers are separate Rust and Go programs, and the wallet-backend reader is built inside wallet-backend's own source. The contract is Soroban. The site is static and is generated from the files the measurements write.

The release chain runs 300 tests, derives every stored answer again, opens each page at three screen widths and presses the controls on the two pages that have them. For most of its checks it also plants the defect that the check exists to catch, and fails if the check stays silent. A script compares the main published figures with the files that measured them.

On 29 December we found that the last stage of our mutation test had counted every survivor as caught. It has been repaired, and its page says what the older figures are worth. Measured again, 216 of 562 sampled changes went unnoticed.

## Known limits

- 171 of 324 questions are not asked yet. Four of the six readers answer about a fifth of the shapes.
- Seven shapes are captured only in part: B4, E1, F2, F5, G1, G3 and G5.
- The corpus is from testnet, which is reset from time to time. A reset would remove the transactions and the record. The stored bytes and the offline checks would still work.
- The replay server has no operations, effects, accounts or `getLedgers`, so wallet-backend cannot ingest from it.
- The linter still reports correct code on wallet-backend. The request asks for a clean run.
- The generator needs testnet. The request asks for one that works offline.
- The hardening guide has not been reviewed by a Stellar engineer.
- The record shows that a hash existed at a given time. It does not show who wrote it or that the results are right. It expires about June 2027 unless somebody extends it.
- There is no tagged release or package yet, so you run it from a clone.

The site lists all 16 recorded limits.

## What was built when

Submissions opened on 14 December at 16:00 UTC. The first commit is dated 13 December, and 41 commits are earlier than the opening. They hold a first version: 51 shapes, five readers, the linter, the three JavaScript SDK reproductions, a first hardening guide, the public-network cross-check, the baseline check, the site, the GitHub action and a script that recorded a run in the contract, which was already deployed.

Built since the opening:

- all 60 transactions, built again from nothing by a generator that is now in the repository;
- three more shapes;
- the wallet-backend reader, and the two wallet-backend regressions;
- the replay server;
- the hardening guide's checks, tables and checklist;
- the mutation and planted-defect suites;
- the contract's published source, with the check that rebuilds it, and the record of the present run;
- wider answers: Horizon now answers 46 shapes and the JavaScript SDK all of them.

The later work: https://github.com/DevofNemo/readback/compare/3df62dc...main

The repository has been public since 15 December. Three force pushes on 15 and 18 December rewrote the metadata or messages of early commits and dropped three commits. No commit date was changed.

"Stellar" is a trademark of the Stellar Development Foundation. Readback is independent and is not affiliated with or endorsed by it.
