# The eighteen sightings, checked one at a time

The request for proposals lists eighteen public sightings across the Stellar ecosystem as
supporting signals. This is what each one turned out to be, and how that was established.

Nothing here is copied from an issue page or from another project's list. Each entry was looked for
in the repository's own history, by cloning it and finding the commit that names the number. What
could not be established that way is listed as not established.

GitHub numbers issues and pull requests in one sequence. The number of a merged pull request shows up
in the commit that merged it. The number of an issue shows up only if the fixing commit cites it, and
several of these projects do not. So a sighting that is not established here may still be real.

Some sightings appear in more than one table, because each table records a different kind of
evidence. The distinct count is eighteen.

## Established from the repository's own history

| Sighting | Commit | Date | What it was |
| --- | --- | --- | --- |
| `stellar-core#5435` | `1b9d421f` | 2026-09-25 | `--check-lcm` mode, to verify captured LedgerCloseMeta golden data in CI |
| `rs-stellar-xdr#581` | `7b7d39f` | 2026-09-10 | capacity reserved when decoding a `VecM` was taken from the declared length |
| `rs-stellar-xdr#598` | `a7018f6` | 2026-09-29 | the same class again, on the serde path: `VecM` max length not enforced on deserialize (fixes `#594`) |
| `rs-soroban-sdk#2099` | `5ad4708` | 2026-09-29 | `MuxedAddress` panicked on an `ScVal` that is not an address |
| `js-stellar-sdk#1766` | `c103c9b` | 2026-09-30 | asset issuers and `ScVal` map keys ordered as text rather than as the network orders them |
| `wallet-backend#729` | `2c87335` | 2026-09-08 | CAP-40 signed-payload signers not handled in ingestion |
| `js-xdr#165` | `96862ad` | 2026-10-16 | `Writer` primitive methods coerced invalid input through `DataView` instead of refusing it. Established through pull request `#173`, whose body opens "Closes `#165`" |
| `js-stellar-sdk#1823` | `c997839` | 2026-10-20 | the `.value` getter on `string<N>` union arms decodes leniently and can change bytes. Established through pull request `#1824`, which closes it by **documenting** the behaviour rather than changing it, so the lenient decode is still there and a reader still meets it |
| `wallet-backend#731` | `c152783` | 2026-09-18 | a trustline created by a Stellar Asset Contract's `trust()` recorded no state change. The number is in the body of the commit message |
| `wallet-backend#753` | `bb0b162b` | 2026-09-25 | a muxed source account in a contract operation was not reduced to its base account. The head of the pull request carries the same patch as this commit. The pull request belongs to a set of four fixes, and only this one was matched |

`stellar-core#5435` is not a defect. It is stellar-core gaining a mode that verifies golden
LedgerCloseMeta data. Those goldens are committed in stellar-core's own repository, 866 files across
ten test suites, and `npm run check:goldens` reads them without a core binary. All 866 decode under
this kit's canonical decoder. That shows the decoder agrees with stellar-core's test data. The
request asks for the corpus entries themselves to agree with such goldens, which is not done.

## A related fix that is not on the list

`wallet-backend` commit `9538b3c`, 2026-09-25, `fix(indexer): derive Soroban participants from
executed meta, not the auth tree`, is not one of the eighteen. It matters here because it fixes the
mistake the linter's third check looks for. Its message says that the declared authorization tree is
submitter input, and that an address placed in it could be written into somebody else's history for a
fraction of a cent. It also stops a failed payment from being attributed to every account it named.

The linter first reported two functions in the file that commit touched. Both reports were against
the fix, not the defect. [linter/MEASURED.md](https://github.com/DevofNemo/readback/blob/main/linter/MEASURED.md)
says how the check was corrected.

## Reproduced on the commit before the fix, and after it

`scripts/regression.mjs` builds the same adapter
against the commit that fixed a defect and against that commit's parent, feeds both the same
bytes from this corpus, and reports what each said.

| Sighting | Corpus entry | Before the fix | After |
| --- | --- | --- | --- |
| `wallet-backend#716`, `#729` | `D7` | the account column refuses a 100-byte key payload, so the row cannot be encoded | the signer is stored, and its kind and payload length read back |
| `wallet-backend#731` | `G6` | no trustline creation reported at all | one, as the ledger says |

Of `#716`, only the signed-payload half is reproduced. The muxed half is not.

## Reproduced rather than read

Three of the eighteen are defects in the published JavaScript SDK. They are reproduced on pinned
builds, on the release before each fix and on the release that carries
it, and the output is compared against the behaviour the issue describes.

| Sighting | Affected through | Fixed in | Reproduced |
| --- | --- | --- | --- |
| `js-stellar-sdk#1766` | 17.2.0 | 17.2.1 | yes |
| `js-stellar-sdk#1785` | 17.2.1 | 17.3.0 | yes |
| `js-stellar-sdk#1789` | 17.2.1 | 17.3.0 | yes |

These are the three the request for proposals names in its conformance-runner acceptance
check. `npm run sightings` re-runs them from scratch.

## Not established

Six sightings could not be verified first-hand.

| Sighting | Why not |
| --- | --- |
| `rs-stellar-xdr#604` | no commit in the repository references it; the project does cite pull request numbers, so this is an issue number |
| `stellar-etl#454` | as above |
| `stellar-etl#460` | as above |
| `stellar-etl#470` | as above |
| `wallet-backend#716` | no commit references it. Its own issue page describes it: `AddressBytea` stores a version byte and exactly 32 payload bytes, so muxed and signed-payload addresses are truncated into rows that cannot be decoded. `2c87335` fixes the signed-payload half of that, and this project reproduces it |
| `henyey#3941` | the repository is `stellar-experimental/henyey`, an experimental Rust version of stellar-core. The issue itself was not read, so the sighting is not claimed |

## What this says about the corpus

Each class of defect, against what this corpus does and does not reach.

| Class of defect | Sightings | In this corpus |
| --- | --- | --- |
| A value read from the wrong place, so the number is wrong and nothing says so | `#1766`, `#5435` as a check on it | covered. This is what the fifty-four shapes are for |
| An arm read without its discriminant tested | `rs-soroban-sdk#2099` | covered as a hazard, and now also by the linter's first check |
| Length or depth taken from the input | `rs-stellar-xdr#581`, `#598` | **not covered by any shape.** The corpus holds valid transactions, and these are defects against hostile ones. The linter's second check looks for the pattern in source, which is not the same as exercising it |
| Participants derived from the envelope | `wallet-backend` `9538b3c` | **not covered by any shape**, because a shape measures what a reader returns and this is about what it attributes. The linter's third check looks for it |
| A signer type not handled in ingestion | `wallet-backend#729` | covered by `D7` |

The corpus is built from valid transactions, so it cannot reach defects that need hostile input.

## How to repeat any of this

```
git clone --filter=blob:none https://github.com/stellar/rs-stellar-xdr /tmp/x
git -C /tmp/x log --all --format="%h %ad %s" --date=short --grep="#581"
```

The rows in the first table were found that way, with the repository and number substituted, except
where the row names a pull request. The three reproduced rows come from `npm run sightings`.
